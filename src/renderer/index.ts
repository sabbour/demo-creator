import { resetReviewState } from "../shared/drafts.js";
import { restoreChatModelSelection } from "./chat-model-selection.js";
import {
  conversationDeliveryError,
  conversationStatusLabel,
  conversationTaskStatusClass,
  conversationTaskStatusLabel,
  parentConversationTasks,
  selectedConversationRecipient,
} from "./conversation-model.js";
import type {
  ConversationListError,
  ConversationListResult,
  ConversationRecord,
  ConversationTranscript,
} from "../shared/conversation.js";
import type { ChatModelPreference } from "../shared/app-settings.js";
import {
  browserPageArea,
  fitBrowserViewport,
  type BrowserRect,
} from "./reference-browser-layout.js";
import { browserViewportPresets } from "../shared/browser-agent.js";
import { ReferenceBrowserCleanup } from "./reference-browser-cleanup.js";
import { ReferenceBrowserDialogs } from "./reference-browser-dialogs.js";
import { navigationNotice } from "./reference-browser-navigation.js";
import { normalizeBrowserAddress } from "./browser-address.js";
import { rendererErrorText } from "./renderer-error-text.js";
import {
  BrowserCanvas,
  browserAgentActionStatus,
  browserDriverStatusText,
} from "./browser-canvas.js";
import { videoToolsSettings } from "./video-tools-settings.js";
import { isAllowedPublicReferenceUrl } from "../shared/reference-browser.js";
import { permissionsSettings } from "./permissions-settings.js";
import {
  getPackSlashCommandSuggestions,
  parsePackSlashCommand,
  type PackSlashCommand,
  type PackSlashCommandSuggestion,
} from "./pack-browser-access.js";
import type { PackChatExecutionMode } from "../shared/pack-chat.js";
import type { SandboxStatus } from "../shared/sandbox-status.js";
import type {
  BrowserAgentState,
  BrowserOriginApprovalRequest,
} from "../shared/browser-agent.js";
import { BrowserVoiceCaptureProvider } from "./voice-capture.js";
import {
  LocalVoiceController,
  type VoiceComposerPort,
  type VoiceComposerSnapshot
} from "./voice-controller.js";
import {
  createVoiceSettingsLayout,
  formatVoiceShortcut,
  renderVoiceSetupLoadError,
  renderVoiceSetupStatus,
  testMicrophoneInput,
  voiceShortcutAction,
  type VoiceSettingsControls,
  type VoiceSettingsLayoutElements
} from "./voice-settings.js";
import {
  defaultVoicePreferences,
  parseVoicePreferences,
  voiceShortcutSchema,
  type VoicePreferences
} from "../shared/voice.js";
import { renderChatMarkdown } from "./chat-markdown.js";
import { imageMarkupEditor } from "./image-markup.js";
import { reviewAndPersistImageMarkup } from "./image-markup-workflow.js";
import {
  mountPackCreator,
  type PackCreatorDisposer,
  type PackDemoTarget,
} from "./pack-creator.js";
import { createPackPreviewSettingsControl } from "./pack-preview.js";
import type { PackComponentRef } from "../shared/model.js";
import type {
  PackWorkspaceBindingV1,
  PackWorkspaceSnapshotV1,
} from "../shared/pack-creator.js";
import type {
  PackChoiceCardV1,
  PackChoiceOwnerV1,
  PackChatChangeSetRequestV1,
  PackChatMessageV1,
  PackChatReviewV1,
  PackChatStateV1,
  PackChatPackReferenceV1,
  ResolvePackChoiceResultV1,
} from "../shared/pack-chat.js";
import type {
  PackIconCollectionDraftListItemV2,
  PackIconCollectionWorkspaceSnapshotV2,
} from "../shared/pack-icon-collection.js";
import type { PackLibraryRecordV1 } from "../shared/packs.js";
import { comparePackVersionPrecedence } from "../shared/pack-validation.js";
import type { PackWorkspaceListItemV1 } from "../shared/pack-creator-api.js";
import type { PackWorkspaceOwner } from "../shared/pack-workspace-ipc.js";
import type {
  PackIntakeAnswerRequestV1,
  PackIntakeA2UISurfaceV1,
  PackIntakeCreateRequestV1,
  PackIntakeReferenceRequestV1,
  PackIntakeReviewV1,
  PackIntakeScopeUpdateRequestV1,
  PackIntakeStateV1,
} from "../shared/pack-intake.js";
import { composePackAnswerDraft } from "../shared/pack-intake.js";
import type {
  PackLibraryChatReviewV1,
  PackLibraryChatStateV1,
} from "../shared/pack-library-chat.js";
import {
  applyPackChatActivityEvent,
  endsAdoptedPackChatRequest,
  createPackChatActivityState,
  finalizePackChatActivity,
  type PackChatActivityState,
} from "../shared/pack-chat-activity.js";
import {
  sameChatTaskBinding,
  sameStringSet,
  type ChatStreamEvent,
  type ChatTaskBinding,
} from "../shared/chat-stream.js";
import type { StagedImageAnnotations } from "../shared/image-annotations.js";
import type { AutosaveState } from "../shared/autosave.js";
import {
  acceptDirectorProjection,
  expireDirectorProjection,
  type DirectorPreparedSend,
  type DirectorProjection,
  type DirectorOwner,
  type DirectorTimelineEntry,
  type DirectorTimelineSnapshot,
  type DirectorWorkRow,
} from "../shared/director.js";
import type {
  DirectorWorkerAttempt,
  DirectorWorkerSnapshot,
} from "../shared/director-workers.js";
import {
  buildDirectorTargetOptions,
  DirectorCreationController,
  DirectorDraftStore,
  recipientDraftKey,
  directorRetryDraft,
  directorProjectCandidateCurrent,
  directorProjectActionBlocker,
  directorTimelineTerminalChanged,
  applyDirectorProjectCandidate,
  authorizeDirectorA2UIAction,
  runDirectorCandidateAction,
  type DirectorCandidateRetirementState,
  directorTimelineStatusLabel,
  directorTimelineActivityView,
  directorTimelineMessageUpdates,
  insertDirectorVoiceText,
  directorCreationKind,
  directorExplicitCreationKind,
  directorCreationIsInformation,
  directorUsesCreationRoute,
  prepareDirectorComposerMessage,
  shouldSendOnComposerKeydown,
} from "./director-composer.js";
import type {
  DirectorCreationPrepareResult,
  DirectorCreationProposal,
  DirectorCreationState,
} from "../shared/director-creation.js";
import {
  applyWorkspaceSaveResult,
  createWorkspaceFilesViewState,
  renderWorkspaceFilesView,
  shouldAcceptWorkspaceFileResponse,
  switchWorkspaceFilesOwner,
  workspaceFileDraftKey,
} from "./workspace-files.js";
import type { WorkspaceFileOwnerRef } from "../shared/workspace-files.js";
import {
  directorActiveWork,
  directorNavigation,
  directorOwnerForRow,
  directorStateLabel,
  type DirectorDestination,
} from "./director-shell.js";
import {
  acceptDirectorBoardSnapshot,
  directorBoardActionKey,
  renderDirectorBoardQueue,
  requestDirectorBoardStart,
} from "./director-board.js";
import type {
  DirectorBoardActionResult,
  DirectorBoardRunDetails,
  DirectorBoardSnapshot,
  DirectorBoardTicket,
} from "../shared/director-board.js";
import {
  renderDirectorDecisionCard,
  renderDirectorDecisionInbox,
  type DirectorDecisionRendererActions,
} from "./director-decisions.js";
import {
  isDirectorDecisionPending,
  type DirectorDecisionAction,
  type DirectorDecisionListResult,
  type DirectorDecisionRecord,
} from "../shared/director-decisions.js";
import {
  createFluentDropdown,
  createFluentMentionList,
  fluentBadge,
  fluentBadgeElement,
  fluentButton,
  fluentCheckbox,
  fluentCopilotIcon,
  fluentCopilotIconElement,
  fluentComposerSettings,
  fluentChatProgress,
  fluentPackChatActivity,
  fluentPackChatToolStatus,
  fluentDialogFromElement,
  fluentDocumentMenu,
  bindFluentDocumentMenu,
  updateFluentDocumentMenu,
  fluentChatError,
  fluentField,
  fluentIcon,
  fluentIconContainerElement,
  fluentIconElement,
  fluentInput,
  fluentWarningCallout,
  updateFluentButton,
  fluentText,
  fluentTextElement,
  fluentTextarea,
  fluentSwitch,
  fluentResourceError,
  installFluentProvider,
  setFluentOverlayVisibilityHandler,
  type FluentDropdownElement,
  type FluentMentionListElement,
  type FluentMentionOption,
  type FluentDialogElement,
  type FluentIconName
} from "./fluent.js";
import {
  selectPackChatToolStatus,
  type PackChatToolStatusV1,
} from "../shared/pack-chat-tool-status.js";
import { settingsRow, settingsSection } from "./settings-layout.js";
import type {
  A2UIChatAction,
  A2UIChatComponent,
  A2UIWelcomeComponent,
  A2UIWelcomeSurface
} from "../shared/a2ui.js";
import type { ResourceBatch, ResourceRequestDetails, ResourceTransfer } from "../shared/resources.js";
import type {
  ReferenceBrowserStateV3,
  ReferencePageEvidenceV3,
  PageReviewPreviewV3,
  FrozenPageRequestV3
} from "../shared/reference-browser.js";
import type { ImageAnnotationBinding, ResourcePreview } from "../shared/reference-preview.js";
import { applyResourceMetadata, supportsNativeDocx } from "../shared/resources.js";
import {
  defaultChatUiState,
  validateCanvasState,
  type CanvasContext,
  type ChatApplyResult,
  type ChatBatchCandidate,
  type ChatBatchRequestDetails,
  type ChatCandidate,
  type ChatExecutionMode,
  type ChatHistoryEntry,
  type ChatReferenceContext,
  type ChatRequestDetails,
  type ChatRequestPreview,
  type ChatUiState,
  type StoryDiffEntry
} from "../shared/chat.js";
import {
  actionKinds,
  type Cue,
  type DemoProject,
  type DemoReference,
  type Edition,
  type ProjectPackDependency,
  type PlannedAction,
  type Story
} from "../shared/model.js";
import type {
  ProjectDeletePlan,
  ProjectDeleteResult,
  PrepareProjectDeleteResult,
  ProjectMigrationResult,
  PrepareProjectMigrationResult,
  ProjectPackDependencyInspection,
  ProjectSettingsState,
  ProjectImportResult
} from "../shared/project-ipc.js";
import { validateReviewedPlan } from "../shared/validation.js";
import type {
  OpenProjectResponse,
  ProjectSnapshot,
  RecentProject,
  RecentProjectsResult,
  CopilotStatus,
  CopilotUsageSnapshot,
  CopilotQuotaBucket,
  ModelChoice,
  ReviewScriptPayload,
  CreateProjectResult
} from "../shared/ipc.js";
import type {
  SdkCanvasNavigation,
  SdkCanvasStatus,
  SdkSessionEventFact
} from "../shared/sdk-canvas.js";
import type { LocalVoiceStatus } from "../shared/voice.js";
import {
  defaultWelcomeChatState,
  type WelcomeChatMessage,
  type WelcomeChatRequestStarted,
  type WelcomeChatRequestDetails,
  type WelcomeChatState
} from "../shared/welcome-chat.js";

type View =
  | { kind: "project" }
  | { kind: "references" }
  | { kind: "edition"; id: string };

const root = document.querySelector<HTMLElement>("#app");
if (!root) {
  throw new Error("The app view could not be loaded.");
}

function scheduleDirectorBoardRefresh(): void {
  if (directorBoardRefreshTimer) return;
  const boardVisible = isHomeDestination() &&
    (directorDestination === "task-board" || directorDestination === "active-work");
  const taskVisible = Boolean(selectedProjectBoardTicketId);
  if (!boardVisible && !taskVisible) return;
  directorBoardRefreshTimer = setTimeout(() => {
    directorBoardRefreshTimer = null;
    void refreshDirectorBoard().finally(scheduleDirectorBoardRefresh);
  }, 2000);
}

function renderChatRecipient(): void {
  const recipient = document.getElementById("chat-recipient");
  if (!recipient) return;
  const isPackChild = Boolean(packChatWorkspaceSnapshot || packIntakeState);
  const recipientLabel = packScreen
    ? isPackChild
      ? (() => {
          const name = packChatWorkspaceSnapshot?.brief.product.name?.trim() ||
            packIntakeState?.scope.productName.trim();
          return name ? `${name} Pack chat` : "Pack chat";
        })()
      : "Packs chat"
    : isHomeDestination() ? "Setup chat"
      : `${project?.name || "Project"} chat`;
  recipient.replaceChildren();
  recipient.append(
    textElement("span", "To", "chat-recipient-label"),
    textElement(
      "strong",
      replyToSelectedTask && selectedProjectConversation
        ? selectedProjectConversation.label
        : recipientLabel,
      "chat-recipient-name",
    ),
  );
  if (!packScreen && !isHomeDestination() && selectedProjectConversation?.kind === "agent-task") {
    recipient.append(
      button(
        replyToSelectedTask ? "Replying to task" : "Reply to task",
        async () => {
          const task = selectedProjectConversation;
          const canvasInstanceId = chatState?.activeCanvasInstanceId;
          if (!task || !task.projectFilePath || !task.projectVersion || !canvasInstanceId) return;
          try {
            const route = await window.demoCreator.setConversationRoute({
              owner: {
                ownerType: "project",
                ownerId: task.ownerId,
                projectFilePath: task.projectFilePath,
              },
              conversationId: task.id,
              recipientId: replyToSelectedTask
                ? task.parentChatId
                : selectedConversationRecipient(task, true),
              canvasInstanceId,
              expectedProjectVersion: task.projectVersion,
              expectedConversationRevision: selectedProjectConversationRevision(),
            });
            replyToSelectedTask = route.recipientId === task.sessionId;
            if (chatState) {
              chatState.selectedConversationId = route.conversationId;
              chatState.recipientId = route.recipientId;
              chatState.conversationRevision = route.conversationRevision;
            }
            selectedProjectTranscriptError = "";
            renderChatRecipient();
          } catch (error) {
            selectedProjectTranscriptError = rendererErrorText(
              error,
              "The reply recipient could not be changed.",
            );
            renderChatPanel();
          }
        },
        { className: "button button-quiet chat-recipient-action" },
      ),
      button("Back to Project chat", () => { void selectProjectParentConversation(); }, {
        className: "button button-quiet chat-recipient-action",
      }),
    );
  }
}

root.innerHTML = `
  <div class="app-shell">
    <header class="app-topbar" aria-label="Demo Creator window">
      <div class="titlebar-drag-region topbar-brand">
        <a class="brand" href="#" aria-label="Demo Creator Chief Director">
          <svg class="brand-mark" aria-hidden="true" viewBox="0 0 18 18">
            <path d="M3 2.25 15.75 9 3 15.75Z" fill="none" stroke="currentColor" stroke-width="1.5"/>
          </svg>
          <span>Demo Creator</span>
        </a>
        <button id="toggle-sidebar" class="button icon-button sidebar-toggle-button" type="button" aria-label="Collapse sidebar" title="Collapse sidebar" aria-controls="sidebar" aria-expanded="true"></button>
      </div>
      <div class="window-controls" role="group" aria-label="Window controls">
        <button id="window-minimize" class="window-control" type="button" aria-label="Minimize window" title="Minimize">
          <svg class="window-control-fallback-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M3 8h10"/></svg>
        </button>
        <button id="window-maximize" class="window-control" type="button" aria-label="Maximize window" title="Maximize">
          <svg class="window-control-fallback-icon" aria-hidden="true" viewBox="0 0 16 16"><rect x="3.25" y="3.25" width="9.5" height="9.5" rx=".5"/></svg>
        </button>
        <button id="window-close" class="window-control window-control-close" type="button" aria-label="Close window" title="Close">
          <svg class="window-control-fallback-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg>
        </button>
      </div>
    </header>
    <div id="workspace" class="workspace">
      <nav id="sidebar" class="sidebar" aria-label="Main navigation"></nav>
      <div
        id="projects-splitter"
        class="panel-splitter panel-splitter-projects projects-splitter"
        role="separator"
        tabindex="0"
        aria-label="Resize Projects panel"
        aria-orientation="vertical"
        aria-valuemin="180"
        aria-valuemax="320"
        aria-valuenow="220"
      ></div>
      <div class="main-panel">
        <div class="workspace-commandbar">
          <div class="workspace-command-status">
            <button id="workspace-back" class="button icon-button" type="button" aria-label="Back" title="Back" hidden></button>
            <nav id="canvas-breadcrumb" class="workspace-breadcrumb" aria-label="Breadcrumb" hidden></nav>
            <span id="project-label" class="visually-hidden">No project open</span>
            <span id="save-state" class="save-state"></span>
            <button id="retry-project-save" class="button button-quiet" type="button" hidden>Retry</button>
            <span id="notice" class="notice" role="status" aria-live="polite"></span>
          </div>
          <div class="workspace-command-actions" role="group" aria-label="Workspace controls">
            <button id="open-project-button" class="button" type="button" aria-label="Open project" title="Open project">Open</button>
            <button id="retry-imported-project-button" class="button button-quiet" type="button" hidden>Open imported Project</button>
            <button id="retry-imported-pack-button" class="button button-quiet" type="button" hidden>Open imported Pack</button>
            <button id="reload-project-button" class="button button-quiet icon-button hidden" type="button" aria-label="Reload project" title="Reload project">Reload</button>
            <span id="project-history-menu"></span>
          </div>
          <dialog id="workspace-picker" class="dialog workspace-picker" aria-labelledby="workspace-picker-title">
            <header class="dialog-header">
              <h2 id="workspace-picker-title">Open or add a workspace</h2>
              <button id="workspace-picker-close" class="button icon-button" type="button" aria-label="Close" title="Close"></button>
            </header>
            <div class="workspace-picker-groups">
              <section data-workspace-group="projects" aria-labelledby="workspace-picker-projects">
                <h3 id="workspace-picker-projects">Projects</h3>
                <div id="workspace-picker-project-owners" class="workspace-picker-owners"></div>
                <button id="workspace-picker-project-open" class="button workspace-picker-action" type="button">Open</button>
                <button id="workspace-picker-project-import" class="button workspace-picker-action" type="button">Import</button>
                <button id="workspace-picker-project-new" class="button workspace-picker-action" type="button">New</button>
              </section>
              <section data-workspace-group="library" aria-labelledby="workspace-picker-library">
                <h3 id="workspace-picker-library">Library</h3>
                <div id="workspace-picker-pack-owners" class="workspace-picker-owners"></div>
                <button id="workspace-picker-pack-open" class="button workspace-picker-action" type="button">Open</button>
                <button id="workspace-picker-pack-import" class="button workspace-picker-action" type="button">Import</button>
                <button id="workspace-picker-pack-new" class="button workspace-picker-action" type="button">New</button>
              </section>
            </div>
          </dialog>
        </div>
        <div class="workspace-body">
          <section id="canvas-host" class="canvas-host" aria-label="Project canvases">
            <div id="pack-workspace-notice" class="pack-workspace-notice" hidden></div>
            <div id="canvas-tabs" class="canvas-tabs" role="tablist" aria-label="Workspace tabs"></div>
            <div class="canvas-work-area">
              <header id="canvas-header" class="canvas-header">
                <h2 id="canvas-title">Project canvas</h2>
                <div class="canvas-header-actions">
                  <button id="collapse-canvas" class="text-button icon-button panel-collapse-button panel-toggle-button" type="button" aria-label="Collapse canvas panel" title="Collapse canvas panel" aria-controls="canvas-host" aria-expanded="true"></button>
                  <button id="maximize-canvas" class="button icon-button" type="button" aria-label="Maximize canvas panel" title="Maximize canvas panel" aria-controls="canvas-host" aria-pressed="false"></button>
                  <button id="close-canvas" class="text-button icon-button" type="button" aria-label="Close editor" title="Close editor"></button>
                </div>
              </header>
              <section id="content" class="content"></section>
            </div>
            <aside id="browser-host" class="browser-host" aria-label="Shared browser" hidden></aside>
          </section>
          <div id="canvas-rail" class="panel-rail canvas-rail" aria-label="Canvas panel" hidden>
            <button id="show-canvas" class="button icon-button panel-toggle-button" type="button" aria-label="Show canvas panel" title="Show canvas panel" aria-controls="canvas-host" aria-expanded="false"></button>
          </div>
          <div
            id="chat-splitter"
            class="panel-splitter panel-splitter-chat"
            role="separator"
            tabindex="0"
            aria-label="Resize Chat panel"
            aria-orientation="vertical"
            aria-valuemin="280"
            aria-valuemax="480"
            aria-valuenow="480"
          ></div>
          <aside id="chat-panel" class="chat-panel" aria-label="Chat">
            <header class="chat-header">
              <div class="chat-header-title">
                <h2>Chat</h2>
                <span id="pack-chat-tool-status" class="pack-chat-tool-status-slot" hidden></span>
                <span id="chat-sandbox-status" class="chat-sandbox-status" hidden></span>
              </div>
              <div class="chat-header-actions">
                <button id="new-chat" class="button button-quiet" type="button" aria-label="New chat" title="New chat">New chat</button>
                <button id="collapse-chat" class="button icon-button panel-collapse-button" type="button" aria-label="Collapse Chat panel" title="Collapse Chat panel" aria-controls="chat-panel" aria-expanded="true"></button>
                <button id="maximize-chat" class="button icon-button" type="button" aria-label="Maximize Chat panel" title="Maximize Chat panel" aria-controls="chat-panel" aria-pressed="false"></button>
                <button
                  id="chat-connection-status"
                  class="chat-connection-status"
                  type="button"
                  aria-label="Copilot status: Not checked. Open Settings to check."
                  aria-haspopup="dialog"
                  aria-controls="settings-dialog"
                  title="Copilot status: Not checked. Select to open Settings."
                ></button>
              </div>
            </header>
            <div id="chat-history" class="chat-history" role="log" aria-live="polite" aria-relevant="additions text" aria-busy="false"></div>
            <p id="chat-request-status" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></p>
            <div id="chat-live-card" class="chat-live-card" hidden></div>
            <div id="chat-recipient" class="chat-recipient" role="status" aria-live="polite"></div>
            <details id="chat-preview" class="chat-preview" hidden>
              <summary>Request details</summary>
              <p id="chat-preview-context" class="chat-card-context"></p>
              <label class="field">
                <span>Exact message and story prompt</span>
                <textarea id="chat-prompt-preview" rows="6" readonly></textarea>
              </label>
              <details>
                <summary>Fixed app instructions</summary>
                <pre id="chat-instructions-preview"></pre>
              </details>
              <details>
                <summary>Story response schema</summary>
                <pre id="chat-schema-preview"></pre>
              </details>
            </details>
            <form id="chat-form" class="chat-form" novalidate>
              <p id="chat-model-capability-description" class="visually-hidden" role="status" aria-live="polite"></p>
              <div id="chat-composer" class="chat-composer">
                <div id="chat-context-summary" class="chat-context-summary" role="group" aria-label="Message context"></div>
                <p id="chat-scope-disclosure" class="chat-scope-disclosure" role="status" aria-live="polite" hidden></p>
                <button id="chat-discard-mismatched-proposal" class="text-button" type="button" hidden>Discard proposal</button>
                <div id="chat-mention-tokens" class="chat-mention-tokens" role="list" aria-label="Selected mentions"></div>
                <div id="chat-image-tiles" class="chat-image-tiles" role="list" aria-label="Selected image References"></div>
                <div id="chat-page-snapshot"></div>
                <label class="field" for="chat-message">
                  <span class="visually-hidden">Message</span>
                  <textarea id="chat-message" name="message" rows="2" maxlength="12000" placeholder="Write a message…" required aria-autocomplete="list" aria-controls="chat-command-picker"></textarea>
                </label>
                <div id="chat-command-picker" class="chat-command-picker" role="listbox" aria-label="Slash commands" hidden>
                  <button id="chat-command-clear" class="chat-command-option" type="button" role="option" aria-selected="true">
                    <span class="chat-command-name">/clear</span>
                    <span class="chat-command-description">Clear the chat and start a new session</span>
                  </button>
                </div>
                <div id="chat-mention-picker" class="chat-mention-picker" role="group" aria-label="Insert chat context mention" hidden>
                  <p class="chat-mention-picker-title">Choose chat context</p>
                  <div id="chat-mention-control"></div>
                  <p id="chat-mention-empty" class="chat-mention-empty" hidden>No matching chat context.</p>
                  <p id="chat-mention-help" class="visually-hidden">Use the Up and Down arrow keys to move. Press Enter to add a mention or Escape to close.</p>
                </div>
                <div class="chat-composer-toolbar" role="group" aria-label="Message controls">
                  <span id="chat-agent-label" class="chat-agent-label">Demo agent</span>
                  <div class="chat-context-picker">
                    <button id="chat-context-button" class="button button-quiet icon-button" type="button" aria-label="Choose context and draft actions" title="Choose context and draft actions"></button>
                    <div id="chat-context-menu" class="chat-context-menu" role="dialog" aria-label="Message context" hidden>
                      <button id="chat-mention-action" class="button composer-menu-action" type="button">Mention chat context…</button>
                      <button id="chat-references-action" class="button composer-menu-action" type="button">Project references…</button>
                      <details class="composer-context-details">
                        <summary>Target edition</summary>
                        <p id="chat-context-menu-summary"></p>
                        <label class="field" for="chat-edition">
                        <span>Target edition</span>
                        <select id="chat-edition"></select>
                        </label>
                      </details>
                      <div id="chat-description-draft" class="chat-description-draft" hidden>
                        <button id="generate-description-draft" class="button composer-menu-action" type="button" title="Generate a draft from the saved project description only">Draft from project description…</button>
                        <p>Saved description only. Review before sending.</p>
                      </div>
                    </div>
                  </div>
                  <div id="chat-settings-controls"></div>
                  <div class="chat-legacy-controls" hidden>
                  <label class="chat-toolbar-control chat-mode-control" for="chat-mode"><span class="visually-hidden">Mode</span><select id="chat-mode">
                    <option value="interactive">Interactive</option>
                    <option value="plan" disabled>Plan — unavailable: Plan mode does not produce a reviewable candidate</option>
                    <option value="autopilot" disabled>Autopilot — Not available: multi-step execution is not implemented</option>
                  </select></label>
                  <label class="chat-toolbar-control chat-model-control" for="chat-model"><span class="visually-hidden">Copilot model</span><select id="chat-model"></select></label>
                  <label id="chat-effort-field" class="chat-toolbar-control chat-effort-control" for="chat-effort"><span class="visually-hidden">Reasoning effort</span><select id="chat-effort"></select></label>
                  </div>
                  <div class="copilot-usage-control">
                    <button id="copilot-usage-button" class="button button-quiet icon-button copilot-usage-trigger" type="button" aria-label="Premium requests" title="Premium requests" aria-haspopup="dialog" aria-expanded="false" aria-controls="copilot-usage-popover"></button>
                    <span id="copilot-usage-ring" class="copilot-usage-ring" aria-hidden="true"></span>
                    <section id="copilot-usage-popover" class="copilot-usage-popover" role="dialog" aria-labelledby="copilot-usage-title" hidden>
                      <header class="copilot-usage-header">
                        <h2 id="copilot-usage-title">Premium requests</h2>
                        <button id="copilot-usage-close" class="button button-quiet composer-text-trigger copilot-usage-close" type="button">Close</button>
                      </header>
                      <p id="copilot-usage-status" class="copilot-usage-status" role="status" aria-live="polite"></p>
                      <div id="copilot-usage-buckets" class="copilot-usage-buckets"></div>
                      <p id="copilot-usage-last-checked" class="copilot-usage-last-checked" hidden></p>
                      <button id="copilot-usage-refresh" class="button button-quiet" type="button">Refresh</button>
                    </section>
                  </div>
                  <button id="chat-microphone" class="button button-quiet icon-button" type="button" aria-label="Dictate" title="Dictate"></button>
                  <button id="chat-send" class="button button-primary chat-send-button" type="submit" aria-label="Send message" title="Send message">Send</button>
                </div>
              </div>
              <div class="chat-voice-status-row" hidden>
                <p id="chat-voice-status" class="chat-state-status" aria-hidden="true" hidden></p>
                <button id="chat-voice-cancel" class="button button-quiet icon-button" type="button" aria-label="Cancel voice input" title="Cancel voice input" hidden></button>
              </div>
              <p id="chat-voice-announcement" class="visually-hidden" role="status" aria-live="polite"></p>
              <section id="chat-voice-review" class="settings-results" aria-label="Dictation review" hidden>
                <label class="field" for="chat-voice-transcript">
                  <span>Review transcript. It has not been sent.</span>
                  <textarea id="chat-voice-transcript" rows="4" maxlength="16000" readonly></textarea>
                </label>
                <div class="dialog-actions">
                  <button id="chat-voice-insert" class="button button-primary icon-button" type="button" aria-label="Insert transcript" title="Insert transcript"></button>
                  <button id="chat-voice-discard" class="button button-quiet icon-button" type="button" aria-label="Discard transcript" title="Discard transcript"></button>
                </div>
              </section>
              <p id="chat-state-status" class="chat-state-status" role="status" aria-live="polite"></p>
              <button id="retry-chat-state" class="text-button hidden" type="button">Retry saving chat and canvas state</button>
            </form>
          </aside>
          <div id="chat-rail" class="panel-rail chat-rail" aria-label="Chat panel" hidden>
            <button id="show-chat" class="button icon-button panel-toggle-button" type="button" aria-label="Show Chat panel" title="Show Chat panel" aria-controls="chat-panel" aria-expanded="false"></button>
          </div>
        </div>
      </div>
    </div>
  </div>
  <dialog id="settings-dialog" class="dialog settings-dialog" aria-labelledby="settings-title">
    <div class="settings-layout">
      <nav class="settings-nav" aria-label="Settings sections">
        <p class="settings-nav-title">Settings</p>
        <label class="settings-search" for="settings-search">
          <span id="settings-search-icon" aria-hidden="true"></span>
          <span class="visually-hidden">Search settings</span>
          <input id="settings-search" type="search" aria-label="Search settings" placeholder="Search settings…" autocomplete="off">
        </label>
        <div id="settings-category-copilot" class="settings-nav-item nav-item active" role="button" tabindex="0" aria-current="page">
          <span id="settings-category-icon" class="nav-icon" aria-hidden="true"></span>
          <span class="nav-label">Copilot</span>
        </div>
        <div id="settings-category-voice" class="settings-nav-item nav-item" role="button" tabindex="0">
          <span id="settings-category-voice-icon" class="nav-icon" aria-hidden="true"></span>
          <span class="nav-label">Voice input</span>
        </div>
        <div id="settings-category-pack-preview" class="settings-nav-item nav-item" role="button" tabindex="0">
          <span id="settings-category-pack-preview-icon" class="nav-icon" aria-hidden="true"></span>
          <span class="nav-label">Pack preview</span>
        </div>
        <div id="settings-category-video" class="settings-nav-item nav-item" role="button" tabindex="0">
          <span id="settings-category-video-icon" class="nav-icon" aria-hidden="true"></span>
          <span class="nav-label">Video tools</span>
        </div>
        <div id="settings-category-permissions" class="settings-nav-item nav-item" role="button" tabindex="0">
          <span id="settings-category-permissions-icon" class="nav-icon" aria-hidden="true"></span>
          <span class="nav-label">Permissions</span>
        </div>
        <p id="settings-projects-heading" class="settings-nav-heading">Projects</p>
        <div id="settings-project-list" class="settings-project-list" role="list"></div>
      </nav>
      <section class="settings-panel" aria-labelledby="settings-title">
        <header class="settings-header">
          <nav id="settings-breadcrumb" class="workspace-breadcrumb" aria-label="Breadcrumb"></nav>
          <h2 id="settings-title" class="visually-hidden">Copilot</h2>
        </header>
        <div class="settings-content">
          <section id="settings-copilot-results" class="settings-results" aria-label="Copilot settings">
            <p class="settings-section-description">App-wide. Uses your stored sign-in to check available models. Status checks do not send project data.</p>
            <div class="settings-connection-row settings-copilot-card">
              <div id="copilot-card-mark" class="settings-copilot-mark" aria-hidden="true"></div>
              <div class="settings-connection-copy">
                <h3 id="settings-copilot-title">GitHub Copilot</h3>
                <p id="copilot-status" class="settings-status" role="status" aria-live="polite" aria-busy="false">Copilot status: Not checked.</p>
                <p id="copilot-account" class="settings-account" hidden></p>
              </div>
              <button id="check-copilot-button" class="button button-quiet" type="button" hidden>Retry</button>
            </div>
            <section class="settings-results" aria-label="Chat diagnostics">
              <h3>Chat diagnostics</h3>
              <p class="settings-section-description">App-wide. This preference saves automatically.</p>
              <div id="settings-request-diagnostics-control"></div>
              <p>Show model prompts, instructions, and response schemas in Welcome and Story chat.</p>
              <p id="settings-request-diagnostics-status" class="settings-status" role="status" aria-live="polite"></p>
            </section>
          </section>
          <section id="settings-local-voice" class="settings-results" aria-label="Voice input settings" hidden>
            <p id="settings-local-voice-status" class="settings-status" role="status" aria-live="polite">Checking voice input…</p>
            <div id="settings-local-voice-actions" class="section-actions">
              <button id="settings-local-voice-retry" class="button button-quiet" type="button" aria-label="Retry status check" title="Retry status check" hidden>Retry</button>
              <button id="settings-local-voice-install-zip" class="button button-quiet" type="button" aria-label="Install model ZIP" title="Install model ZIP">Install from ZIP</button>
              <button id="settings-local-voice-install-folder" class="button button-quiet" type="button" aria-label="Install model folder" title="Install model folder">Install from folder</button>
              <button id="settings-local-voice-install-cancel" class="button button-quiet" type="button" aria-label="Cancel installation" title="Cancel installation" hidden>Cancel</button>
            </div>
            <p id="settings-local-voice-install-status" class="settings-status" role="status" aria-live="polite" hidden></p>
            <details id="settings-local-voice-details">
              <summary><span id="settings-local-voice-details-icon" class="settings-disclosure-icon" aria-hidden="true"></span>Voice setup details</summary>
              <p id="settings-local-voice-engine"></p>
              <p id="settings-local-voice-model"></p>
              <p id="settings-local-voice-verification"></p>
              <p id="settings-local-voice-policy"></p>
              <p id="settings-local-voice-destination"></p>
              <h4>License and dependency notes</h4>
              <ul id="settings-local-voice-licenses"></ul>
            </details>
          </section>
          <section id="settings-pack-preview-results" class="settings-results" aria-label="Pack preview settings" hidden>
            <div id="settings-pack-preview-control"></div>
          </section>
          <section id="settings-project-results" class="settings-results" aria-label="Project settings" hidden>
            <p id="settings-project-empty" class="settings-section-description" hidden>Select a project to view its settings.</p>
            <div id="settings-project-path" class="settings-project-path"></div>
            <div id="settings-project-controls"></div>
          </section>
          <div id="settings-search-no-results" class="settings-search-no-results" role="status" hidden>
            No settings match your search.
          </div>
        </div>
      </section>
    </div>
  </dialog>
  <dialog id="project-delete-dialog" class="dialog dialog-wide" aria-labelledby="project-delete-title">
    <div class="dialog-heading">
      <h2 id="project-delete-title">Delete project</h2>
      <p id="project-delete-description"></p>
    </div>
    <div id="project-delete-details" class="project-delete-details"></div>
    <p id="project-delete-error" class="error-text" role="alert" hidden></p>
    <div class="dialog-actions">
      <button id="project-delete-cancel" class="button button-quiet" type="button">Cancel</button>
      <button id="project-delete-copy" class="button button-quiet" type="button" hidden>Copy to a dedicated folder</button>
      <button id="project-delete-discard" class="button button-danger" type="button" hidden>Discard and delete</button>
      <button id="project-delete-save" class="button button-primary" type="button" hidden>Save and delete</button>
    </div>
  </dialog>
  <dialog id="new-chat-dialog" class="dialog" aria-labelledby="new-chat-title" aria-describedby="new-chat-description">
    <div class="dialog-heading">
      <h2 id="new-chat-title">Start a new chat?</h2>
      <p id="new-chat-description">The draft will clear and the pending proposal will be discarded. The old conversation stays saved.</p>
    </div>
    <div class="dialog-actions">
      <button id="new-chat-cancel" class="button button-quiet" type="button" autofocus>Cancel</button>
      <button id="new-chat-confirm" class="button button-primary" type="button">New chat</button>
    </div>
  </dialog>
  <dialog id="default-edition-delete-dialog" class="dialog dialog-wide" aria-labelledby="default-edition-delete-title">
    <div class="dialog-heading">
      <h2 id="default-edition-delete-title">Remove the default edition</h2>
      <p id="default-edition-delete-description"></p>
    </div>
    <div id="default-edition-delete-options" class="dialog-actions"></div>
    <div class="dialog-actions">
      <button id="default-edition-delete-cancel" class="button button-quiet" type="button">Cancel</button>
    </div>
  </dialog>
  <dialog id="project-migration-complete-dialog" class="dialog dialog-wide" aria-labelledby="project-migration-complete-title">
    <div class="dialog-heading">
      <h2 id="project-migration-complete-title">Project copy created</h2>
      <p id="project-migration-complete-description"></p>
    </div>
    <div class="dialog-actions">
      <button id="stay-on-source-project" class="button button-quiet" type="button">Stay on the source</button>
      <button id="open-migrated-project" class="button button-primary" type="button">Open copy</button>
    </div>
  </dialog>
  <dialog id="new-project-dialog" class="dialog" aria-labelledby="new-project-title">
    <form id="new-project-form">
      <div class="dialog-heading">
        <h2 id="new-project-title">Create a project</h2>
        <p>Name your demo and describe the story you want to tell. Next, choose where to save it.</p>
      </div>
      <label class="field">
        <span>Project name</span>
        <input id="new-project-name" name="name" required maxlength="120" autocomplete="off">
      </label>
      <label class="field">
        <span>Project description</span>
        <textarea id="new-project-description" name="description" rows="5" required maxlength="12000"></textarea>
      </label>
      <div class="dialog-actions">
        <button id="cancel-new-project" class="button button-quiet" type="button">Cancel</button>
        <button class="button button-primary" type="submit">Choose folder</button>
      </div>
    </form>
  </dialog>
  <dialog id="preview-dialog" class="dialog preview-dialog" aria-labelledby="preview-title">
    <div class="dialog-heading">
      <h2 id="preview-title">Resource preview</h2>
    </div>
    <div id="preview-content" class="preview-content"></div>
    <p id="preview-error" class="error-text" role="alert"></p>
    <div class="dialog-actions">
      <button id="close-preview" class="button button-primary" type="button">Close</button>
    </div>
  </dialog>
  <dialog id="browser-safety-dialog" class="reference-browser-safety-dialog" aria-labelledby="browser-safety-title">
    <header class="dialog-heading">
      <h2 id="browser-safety-title">Browser access information</h2>
      <button id="browser-safety-close" class="button icon-button" type="button" aria-label="Close browser access information" title="Close browser access information"></button>
    </header>
    <ul>
      <li>While the browser is open, its local debugging port stays active. Other local processes that can reach the port can control the page.</li>
      <li>Stop sharing ends Demo Creator's agent access. It does not close that port. Close the browser to end the browser's local debugging endpoint.</li>
      <li>While sharing is on, the agent can read and act without asking. HTTP or HTTPS redirects do not stop sharing.</li>
      <li>Sharing alone does not send page content. A later Chat request can send page observations to the selected model.</li>
      <li>An action can change page data or send data to an external service. Revocation cannot undo an action that already ran.</li>
      <li>The tools block password fields and fields marked for common credentials, sign-in codes, or payment details. These checks cannot detect every secret field.</li>
    </ul>
  </dialog>
`;

installFluentProvider(root);
upgradeStaticControls(document.body);
const copilotSettingsIcon = fluentCopilotIcon("nav-icon");
copilotSettingsIcon.id = "settings-category-icon";
mustGet<HTMLElement>("#settings-category-icon").replaceWith(copilotSettingsIcon);
for (const [id, iconName, className] of [
  ["settings-search-icon", "search", "settings-search-icon"],
  ["settings-category-voice-icon", "microphone", "nav-icon"],
  ["settings-category-pack-preview-icon", "document", "nav-icon"],
  ["settings-category-video-icon", "video", "nav-icon"],
  ["settings-category-permissions-icon", "shield", "nav-icon"],
  ["settings-local-voice-details-icon", "chevron-right", "settings-disclosure-icon"]
] as const) {
  const slot = mustGet<HTMLElement>(`#${id}`);
  const icon = fluentIcon(iconName, className);
  icon.id = id;
  slot.replaceWith(icon);
}

function isHomeDestination(): boolean {
  return !project || homeSelected;
}

async function selectDirectorDestination(
  destination: DirectorDestination = "chief-director",
  rememberHistory = true,
): Promise<void> {
  if (directorDestination === "chief-director" && destination !== "chief-director" &&
      !cancelVoiceBeforeComposerSwitch()) return;
  if (packScreen) {
    if (packBusy) return;
    await runPackOperation(async () => { await closePackWorkspace(); });
    if (packScreen) return;
  }
  void refreshLibraryConversationItems();
  if (isHomeDestination()) {
    welcomeSetupOpen = false;
    if (rememberHistory && directorDestination !== destination) {
      if (rememberHistory) directorHistory.push({ destination: directorDestination });
    }
    directorDestination = destination;
    void refreshConversationRecords();
    void refreshDirectorProjection();
    if (destination === "task-board" || destination === "active-work") void refreshDirectorBoard();
    scheduleDirectorBoardRefresh();
    setNotice("");
    render();
    return;
  }
  if (isWorkspaceBusy()) return;
  if (!(await flushBeforeProjectSwitch())) return;
  if (!chatMetadataRestoreFailure) {
    try {
      await flushChatMetadataBeforeProjectSwitch();
    } catch (error) {
      setNotice(rendererErrorText(error, "Chat and canvas state could not be saved."), true);
      return;
    }
  }
  projectChatDraft = chatMessageInput.value;
  projectChatSelection = {
    start: chatMessageInput.selectionStart ?? projectChatDraft.length,
    end: chatMessageInput.selectionEnd ?? projectChatDraft.length
  };
  chatMessageInput.value = welcomeChatState.draft;
  composerValueBeforeInput = welcomeChatState.draft;
  homeSelected = true;
  welcomeSetupOpen = false;
  welcomeChatLoadGeneration += 1;
  welcomeChatContextId = "";
  welcomeChatLoading = false;
  welcomeChatLoadError = "";
  if (welcomeSaveTimer) {
    clearTimeout(welcomeSaveTimer);
    welcomeSaveTimer = null;
  }
  directorHistory.push({ destination: directorDestination });
  directorDestination = destination;
  welcomeChatLoading = true;
  welcomeChatLoadError = "";
  render();
  void refreshConversationRecords();
  void refreshDirectorProjection();
  if (destination === "task-board" || destination === "active-work") void refreshDirectorBoard();
  scheduleDirectorBoardRefresh();
}

async function selectHomeDestination(): Promise<void> {
  await selectDirectorDestination("chief-director");
}

async function refreshDirectorProjection(): Promise<void> {
  const generation = ++directorLoadGeneration;
  directorLoading = true;
  directorLoadError = "";
  if (isHomeDestination()) renderContent();
  try {
    const incoming = expireDirectorProjection(await window.demoCreator.loadDirectorProjection());
    if (generation !== directorLoadGeneration) return;
    directorProjection = acceptDirectorProjection(directorProjection, incoming);
    setNotice(
      "",
    );
  } catch (error) {
    if (generation !== directorLoadGeneration) return;
    directorLoadError = rendererErrorText(
      error,
      "Chief Director work could not be loaded.",
    );
  } finally {
    if (generation === directorLoadGeneration) {
      directorLoading = false;
      if (isHomeDestination()) renderContent();
    }
  }
}

async function refreshDirectorBoard(retry = false): Promise<void> {
  if (directorBoardLoading) return;
  const generation = ++directorBoardLoadGeneration;
  directorBoardLoading = true;
  if (isHomeDestination() && directorDestination === "task-board") renderContent();
  try {
    const incoming = await window.demoCreator.listDirectorBoard(retry);
    if (generation !== directorBoardLoadGeneration) return;
    directorBoard = acceptDirectorBoardSnapshot(directorBoard, incoming);
    if (selectedProjectBoardTicketId && selectedProjectBoardRunId) {
      const selectedTicket = directorBoard.tickets.find((ticket) =>
        ticket.id === selectedProjectBoardTicketId);
      if (selectedTicket && project?.id === selectedTicket.owner.id) {
        const latestRun = [...directorBoard.runs]
          .filter((run) => run.ticketId === selectedTicket.id)
          .sort((left, right) => right.attempt - left.attempt)[0];
        if (latestRun && latestRun.id !== selectedProjectBoardRunId) {
          selectedProjectBoardRunId = latestRun.id;
          selectedProjectBoardDetails = null;
          selectedProjectBoardError = "";
        }
        renderContent();
      }
    }
  } catch (error) {
    if (generation !== directorBoardLoadGeneration) return;
    directorBoard = {
      revision: directorBoard?.revision ?? 0,
      queueRevisions: directorBoard?.queueRevisions ?? {},
      tickets: directorBoard?.tickets ?? [],
      runs: directorBoard?.runs ?? [],
      error: rendererErrorText(error, "The Task board could not be loaded."),
      retryable: true,
    };
  } finally {
    if (generation === directorBoardLoadGeneration) {
      directorBoardLoading = false;
      if (isHomeDestination() && directorDestination === "task-board") renderContent();
      if (selectedProjectBoardTicketId && selectedProjectBoardRunId &&
          !selectedProjectBoardDetails && !selectedProjectBoardLoading) {
        const selectedRun = directorBoard?.runs.find((run) =>
          run.id === selectedProjectBoardRunId);
        if (selectedRun?.state === "completed") void loadSelectedDirectorBoardRun();
      }
    }
  }
}

async function mutateDirectorBoard(
  operation: () => Promise<DirectorBoardSnapshot | DirectorBoardActionResult>,
  announcement: string | ((result: DirectorBoardSnapshot | DirectorBoardActionResult) => string),
  pendingKey = "",
): Promise<void> {
  if (pendingKey) directorBoardPendingActions.add(pendingKey);
  const active = document.activeElement instanceof HTMLElement
    ? document.activeElement : null;
  const actionKey = active?.dataset.boardAction ?? "";
  renderContent();
  try {
    const result = await operation();
    const incoming = "snapshot" in result ? result.snapshot : result;
    directorBoard = acceptDirectorBoardSnapshot(directorBoard, incoming);
    const selectedTicket = directorBoard.tickets.find((ticket) =>
      ticket.id === selectedProjectBoardTicketId);
    if (selectedTicket) {
      const latestRun = [...directorBoard.runs]
        .filter((run) => run.ticketId === selectedTicket.id)
        .sort((left, right) => right.attempt - left.attempt)[0];
      if (latestRun && latestRun.id !== selectedProjectBoardRunId) {
        selectedProjectBoardRunId = latestRun.id;
        selectedProjectBoardDetails = null;
        selectedProjectBoardError = "";
      }
    }
    directorBoardLoadGeneration += 1;
    directorBoardLoading = false;
    const outcome = "outcome" in result ? result.outcome : "";
    if (outcome === "blocked" && "blocker" in result && result.blocker?.message) {
      setNotice(result.blocker.message, true);
    } else {
      setNotice(typeof announcement === "function" ? announcement(result) : announcement);
    }
    renderContent();
    requestAnimationFrame(() => {
      if (actionKey) {
        const replacement = content.querySelector<HTMLElement>(
            `[data-board-action="${actionKey.replace(/\\/gu, "\\\\").replace(/"/gu, "\\\"")}"]`,
        );
        replacement?.focus();
      }
    });
  } catch (error) {
    setNotice(rendererErrorText(error, "The Task board operation failed."), true);
    await refreshDirectorBoard();
  } finally {
    if (pendingKey) {
      directorBoardPendingActions.delete(pendingKey);
      renderContent();
    }
  }
}

async function refreshDirectorDecisions(): Promise<void> {
  if (directorDecisionsLoading || typeof window.demoCreator.listDirectorDecisions !== "function") return;
  directorDecisionsLoading = true;
  try {
    directorDecisions = await window.demoCreator.listDirectorDecisions();
  } catch (error) {
    directorDecisions = {
      decisions: directorDecisions?.decisions ?? [],
      historyError: rendererErrorText(error, "Decisions could not be loaded."),
    };
  } finally {
    directorDecisionsLoading = false;
    renderSidebar();
    if (isHomeDestination() && directorDestination === "decision-inbox") renderContent();
    if (!isHomeDestination() && project) renderChatLiveCard();
  }
}

function confirmDirectorDecisionAction(
  decision: DirectorDecisionRecord,
  action: DirectorDecisionAction,
  onConfirm: () => void,
): void {
  const dialog = document.createElement("dialog");
  dialog.className = "dialog";
  const titleId = `decision-confirm-title-${decision.id}`;
  const descId = `decision-confirm-desc-${decision.id}`;
  dialog.setAttribute("aria-labelledby", titleId);
  dialog.setAttribute("aria-describedby", descId);
  dialog.setAttribute("data-initial-focus-container", "");

  const heading = document.createElement("div");
  heading.className = "dialog-heading";
  const title = document.createElement("h2");
  title.id = titleId;
  title.textContent = `${action.label}?`;
  const desc = document.createElement("p");
  desc.id = descId;
  desc.textContent = `${decision.question} Owner: ${decision.owner.label}.`;
  heading.append(title, desc);

  const actionsEl = document.createElement("div");
  actionsEl.className = "dialog-actions";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "button button-quiet";
  cancelBtn.textContent = "Cancel";
  const confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "button button-primary";
  if (action.tone === "positive") confirmBtn.classList.add("decision-success");
  if (action.tone === "negative") confirmBtn.classList.add("decision-danger");
  confirmBtn.textContent = action.label;

  let settled = false;
  const closeDialog = (confirmed: boolean) => {
    if (settled) return;
    settled = true;
    host.close();
    host.remove();
    if (confirmed) onConfirm();
  };
  cancelBtn.addEventListener("click", () => closeDialog(false));
  confirmBtn.addEventListener("click", () => closeDialog(true));
  actionsEl.append(cancelBtn, confirmBtn);
  dialog.append(heading, actionsEl);
  document.body.append(dialog);
  const host = fluentDialogFromElement(dialog);
  m1dDialogs.guard(host, () => closeDialog(false));
  host.addEventListener("close", () => closeDialog(false));
  host.showModal();
  cancelBtn.focus();
}

function confirmDirectorBoardStart(
  ticket: DirectorBoardTicket,
): Promise<boolean> {
  const running = directorBoard?.runs.some((run) =>
    run.state === "starting" || run.state === "running" || run.state === "stopping") ?? false;
  if (!running) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "dialog";
    const titleId = `board-start-${safeDomId(ticket.id)}`;
    dialog.setAttribute("aria-labelledby", titleId);
    dialog.setAttribute("data-initial-focus-container", "");
    const heading = document.createElement("div");
    heading.className = "dialog-heading";
    const title = document.createElement("h2");
    title.id = titleId;
    title.textContent = "Start in parallel?";
    const description = document.createElement("p");
    description.textContent =
      `Work is already running. Start ${ticket.title} in ${ticket.owner.label} alongside it?`;
    heading.append(title);
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const cancel = button("Cancel", () => dialog.close("cancel"), {
      className: "button button-quiet",
    });
    const confirm = button("Start in parallel", () => dialog.close("confirm"), {
      className: "button button-primary",
    });
    actions.append(cancel, confirm);
    dialog.append(heading, description, actions);
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "confirm");
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

function safeDomId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/gu, "-");
}

function directorDecisionActions(): DirectorDecisionRendererActions {
  return {
    resolve: (decision, action) => {
      void (async () => {
        try {
          const result = await window.demoCreator.resolveDirectorDecision({
            decisionId: decision.id,
            sourceKind: decision.sourceKind,
            sourceId: decision.sourceId,
            ownerId: decision.owner.id,
            expectedRevision: decision.revision,
            actionId: action.id,
          });
          if (result.error) {
            setNotice(result.error, true);
          } else {
            setNotice(`Decision recorded: ${result.decision.redactedOutcome ?? action.label}.`);
          }
          await refreshDirectorDecisions();
        } catch (error) {
          setNotice(rendererErrorText(error, "The decision could not be recorded."), true);
          await refreshDirectorDecisions();
        }
      })();
    },
    openOwner: (decision) => {
      const owner = directorProjection?.owners.find((item) => item.id === decision.owner.id) ?? {
        id: decision.owner.id,
        kind: decision.owner.kind,
        label: decision.owner.label,
        routeKey: decision.owner.routeKey,
        source: decision.owner.kind === "pack" ? "packs" as const : "projects" as const,
        lifecycle: decision.owner.kind === "pack" ? "draft" as const : "open" as const,
        state: "needs-you" as const,
        availability: "current" as const,
        lastUpdatedAt: decision.updatedAt,
      };
      void openDirectorOwner(owner);
    },
    openInbox: () => {
      void selectDirectorDestination("decision-inbox");
    },
    refresh: () => {
      void refreshDirectorDecisions();
    },
    confirm: confirmDirectorDecisionAction,
  };
}

async function openDirectorOwner(owner: DirectorOwner): Promise<void> {
  if (owner.kind === "pack") {
    if (owner.lifecycle !== "accepted") {
      const load = owner.id.startsWith("icon-workspace-")
        ? window.demoCreator.loadPackIconCollection(owner.id)
        : window.demoCreator.loadPackWorkspace(owner.id);
      await load.catch(() => null);
      await refreshLibraryConversationItems();
    }
    const rows = sidebarPackRows();
    const row = owner.lifecycle === "accepted"
      ? rows.find((item) => item.packId === owner.id)
      : rows.find((item) => item.drafts.some((draft) =>
        draft.item.workspaceId === owner.id));
    if (row) await openSidebarPack(
      row,
      false,
      owner.lifecycle === "accepted" ? null : owner.id,
      owner.lifecycle === "accepted" ? owner.packVersion ?? null : null,
    );
    else setNotice(`Pack ${owner.label} is not available.`, true);
    return;
  }
  if (project?.id === owner.id) {
    await openProjectOverview();
    return;
  }
  const record = conversationRecords.find((item) =>
    item.ownerType === "project" && item.ownerId === owner.id);
  if (!record?.projectFilePath) {
    setNotice(`Project ${owner.label} is not available to open.`, true);
    return;
  }
  await openRecentProject(record.projectFilePath);
}

async function openDirectorWork(row: DirectorWorkRow): Promise<void> {
  const owner = directorOwnerForRow(directorProjection, row);
  if (!owner) return;
  await openDirectorOwner(owner);
  if (owner.kind === "project" && row.parentLogicalConversationId) {
    const record = conversationRecords.find((item) =>
      item.ownerType === "project" &&
      item.ownerId === owner.id &&
      (item.id === row.parentLogicalConversationId || item.id === row.taskId));
    if (record) {
      if (record.kind === "agent-task") await selectProjectConversation(record);
      else await selectProjectParentConversation();
    }
  }
}

async function openDirectorBoardTicket(ticket: DirectorBoardTicket): Promise<void> {
  const owner: DirectorOwner = {
    id: ticket.owner.id,
    kind: "project",
    label: ticket.owner.label,
    routeKey: ticket.owner.routeKey,
    source: "projects",
    lifecycle: "open",
    state: "running",
    availability: "current",
    lastUpdatedAt: ticket.createdAt,
  };
  await openDirectorOwner(owner);
  if (!project || project.id !== ticket.owner.id) {
    setNotice(`Project ${ticket.owner.label} is not available to open.`, true);
    return;
  }
  if (isDirty() && !(await flushBeforeProjectSwitch())) return;
  selectedProjectBoardTicketId = ticket.id;
  selectedProjectBoardRunId = ticket.currentRunId ??
    [...(directorBoard?.runs ?? [])]
      .filter((run) => run.ticketId === ticket.id)
      .sort((left, right) => right.attempt - left.attempt)[0]?.id ?? null;
  selectedProjectBoardDetails = null;
  selectedProjectBoardError = "";
  openCanvas("project", undefined, undefined, undefined, "nav-project-overview");
  scheduleDirectorBoardRefresh();
  if (selectedProjectConversation) {
    selectedProjectConversation = null;
    selectedProjectTranscript = null;
    selectedProjectTranscriptError = "";
    selectedProjectTranscriptLoading = false;
    replyToSelectedTask = false;
  }
  await loadSelectedDirectorBoardRun();
}

function clearSelectedDirectorBoardRun(): void {
  selectedProjectBoardGeneration += 1;
  selectedProjectBoardTicketId = null;
  selectedProjectBoardRunId = null;
  selectedProjectBoardDetails = null;
  selectedProjectBoardError = "";
  selectedProjectBoardLoading = false;
}

async function loadSelectedDirectorBoardRun(): Promise<void> {
  const ticket = directorBoard?.tickets.find((item) =>
    item.id === selectedProjectBoardTicketId &&
    item.owner.id === project?.id);
  const runId = selectedProjectBoardRunId;
  const generation = ++selectedProjectBoardGeneration;
  selectedProjectBoardDetails = null;
  selectedProjectBoardError = "";
  selectedProjectBoardLoading = Boolean(ticket && runId);
  renderContent();
  if (!ticket || !runId) {
    selectedProjectBoardLoading = false;
    renderContent();
    return;
  }
  try {
    const result = await window.demoCreator.getDirectorRun({
      ownerId: ticket.owner.id,
      runId,
    });
    if (generation !== selectedProjectBoardGeneration ||
        selectedProjectBoardTicketId !== ticket.id ||
        selectedProjectBoardRunId !== runId ||
        project?.id !== ticket.owner.id) return;
    directorBoard = acceptDirectorBoardSnapshot(directorBoard, result.snapshot);
    selectedProjectBoardDetails = result.snapshot.details ?? null;
    if (!selectedProjectBoardDetails) {
      selectedProjectBoardError = "This run result is not available.";
    }
  } catch (error) {
    if (generation !== selectedProjectBoardGeneration) return;
    selectedProjectBoardError = rendererErrorText(error, "The task result could not be loaded.");
  } finally {
    if (generation === selectedProjectBoardGeneration) {
      selectedProjectBoardLoading = false;
      renderContent();
    }
  }
}

async function refreshConversationRecords(
  request?: Parameters<typeof window.demoCreator.listConversationRecords>[0],
): Promise<void> {
  if (conversationRecordsLoading) {
    conversationRecordsRefreshQueued = true;
    return;
  }
  const activeElement = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null;
  const activeId = activeElement?.id ?? "";
  const activeAriaLabel = activeElement?.getAttribute("aria-label") ?? "";
  conversationRecordsLoading = true;
  try {
    const result: ConversationListResult = await window.demoCreator
      .listConversationRecords(request);
    if (request?.ownerType === "project") {
      conversationRecords = [
        ...conversationRecords.filter((record) =>
          record.ownerType !== "project" ||
          record.projectFilePath !== request.projectFilePath),
        ...result.records,
      ];
      conversationRecordErrors = [
        ...conversationRecordErrors.filter((error) =>
          error.ownerType !== "project" ||
          error.projectFilePath !== request.projectFilePath),
        ...result.errors,
      ];
    } else if (request?.ownerType === "library") {
      conversationRecords = [
        ...conversationRecords.filter((record) =>
          record.ownerType !== "library" && record.ownerType !== "pack"),
        ...result.records,
      ];
      conversationRecordErrors = [
        ...conversationRecordErrors.filter((error) => error.ownerType !== "library"),
        ...result.errors,
      ];
    } else {
      conversationRecords = result.records;
      conversationRecordErrors = result.errors;
    }
  } catch (error) {
    conversationRecordErrors = [{
      ownerType: request?.ownerType ?? "recent",
      ownerId: null,
      ownerLabel: request?.ownerType === "project" ? request.ownerLabel : "Recent work",
      projectFilePath: request?.ownerType === "project" ? request.projectFilePath : null,
      message: safeConversationError(error),
      retry: request ?? { ownerType: "recent" },
    }];
  } finally {
    conversationRecordsLoading = false;
    conversationRecordsError = conversationRecordErrors.map((error) =>
      `${error.ownerLabel}: ${safeConversationError(error.message)}`).join(" ");
    if (selectedProjectConversation) {
      selectedProjectConversation = conversationRecords.find((record) =>
        record.id === selectedProjectConversation?.id) ?? selectedProjectConversation;
    }
    if (isHomeDestination() && !welcomeSetupOpen) renderContent();
    else {
      renderSidebarPreservingFocus();
      if (!packScreen) renderChatPanel();
    }
    if (activeElement && !activeElement.isConnected) {
      const replacement = activeId
        ? document.getElementById(activeId)
        : activeAriaLabel
          ? document.querySelector<HTMLElement>(`[aria-label="${CSS.escape(activeAriaLabel)}"]`)
          : null;
      if (replacement) replacement.focus({ preventScroll: true });
    }
    if (conversationRecordsRefreshQueued) {
      conversationRecordsRefreshQueued = false;
      void refreshConversationRecords();
    }
  }
}

function safeConversationError(error: unknown): string {
  const text = rendererErrorText(error, "Work could not be loaded.")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 240 ? `${text.slice(0, 237)}…` : text;
}

function renderConversationErrors(
  host: HTMLElement,
  errors: readonly ConversationListError[],
): void {
  for (const error of errors) {
    const row = document.createElement("div");
    row.className = "conversation-load-error";
    row.setAttribute("role", "alert");
    row.append(
      textElement("p", `${error.ownerLabel}: ${safeConversationError(error.message)}`),
      button("Retry", () => { void refreshConversationRecords(error.retry); }, {
        className: "button button-quiet",
        ariaLabel: `Retry loading ${error.ownerLabel}`,
      }),
    );
    host.append(row);
  }
}

function projectConversationRecords(): ConversationRecord[] {
  if (!project || !activeProjectFilePath) return [];
  return conversationRecords.filter((record) =>
    record.ownerType === "project" && record.ownerId === project?.id);
}

async function selectProjectConversation(
  record: ConversationRecord,
  replyToTask = false,
): Promise<void> {
  if (!project || !activeProjectFilePath || !record.projectVersion) return;
  clearSelectedDirectorBoardRun();
  selectedProjectTranscriptError = "";
  selectedProjectTranscriptLoading = true;
  selectedProjectConversation = record;
  replyToSelectedTask = replyToTask;
  selectedProjectTranscript = null;
  renderChatPanel();
  try {
    const transcript = await window.demoCreator.loadConversationTranscript({
      owner: {
        ownerType: "project",
        ownerId: record.ownerId,
        projectFilePath: activeProjectFilePath,
      },
      conversationId: record.id,
      expectedProjectVersion: record.projectVersion,
    });
    selectedProjectTranscript = transcript;
    const canvasInstanceId = chatState?.activeCanvasInstanceId;
    if (!canvasInstanceId) throw new Error("Select a Canvas before opening a task.");
    const route = await window.demoCreator.setConversationRoute({
      owner: {
        ownerType: "project",
        ownerId: record.ownerId,
        projectFilePath: activeProjectFilePath,
      },
      conversationId: record.id,
      recipientId: selectedConversationRecipient(record, replyToTask),
      canvasInstanceId,
      expectedProjectVersion: transcript.projectVersion,
      expectedConversationRevision: transcript.conversationRevision,
    });
    if (chatState) {
      chatState.selectedConversationId = route.conversationId;
      chatState.recipientId = route.recipientId;
      chatState.conversationRevision = route.conversationRevision;
    }
  } catch (error) {
    selectedProjectTranscriptError = rendererErrorText(
      error,
      "The task transcript could not be loaded.",
    );
  } finally {
    selectedProjectTranscriptLoading = false;
    render();
  }
}

async function selectProjectParentConversation(): Promise<void> {
  clearSelectedDirectorBoardRun();
  const task = selectedProjectConversation;
  const canvasInstanceId = chatState?.activeCanvasInstanceId;
  if (task?.kind === "agent-task" && task.projectFilePath &&
      task.projectVersion && canvasInstanceId) {
    try {
      const route = await window.demoCreator.setConversationRoute({
        owner: {
          ownerType: "project",
          ownerId: task.ownerId,
          projectFilePath: task.projectFilePath,
        },
        conversationId: task.id,
        recipientId: task.parentChatId,
        canvasInstanceId,
        expectedProjectVersion: task.projectVersion,
        expectedConversationRevision: selectedProjectConversationRevision(),
      });
      if (chatState) {
        chatState.selectedConversationId = route.conversationId;
        chatState.recipientId = route.recipientId;
        chatState.conversationRevision = route.conversationRevision;
      }
    } catch (error) {
      selectedProjectTranscriptError = rendererErrorText(
        error,
        "The Project chat recipient could not be restored.",
      );
      renderChatPanel();
      return;
    }
  }
  selectedProjectConversation = projectConversationRecords().find(
    (record) => record.kind === "parent",
  ) ?? null;
  selectedProjectTranscript = null;
  selectedProjectTranscriptError = "";
  replyToSelectedTask = false;
  if (chatState && chatState.parentChatId) chatState.recipientId = chatState.parentChatId;
  render();
}

function selectedProjectConversationRevision(): number {
  return selectedProjectTranscript?.conversationRevision ??
    selectedProjectConversation?.conversationRevision ??
    chatState?.conversationRevision ?? 0;
}

async function selectProjectDestination(): Promise<void> {
  if (!project || isWorkspaceBusy()) return;
  if (homeSelected) {
    if (!cancelVoiceBeforeComposerSwitch()) return;
    if (welcomeSaveTimer) {
      clearTimeout(welcomeSaveTimer);
      welcomeSaveTimer = null;
    }
    await welcomeSaveQueue;
    if (welcomeChatContextId && !(await persistWelcomeChatState())) return;
    welcomeRequestGeneration += 1;
    try {
      await window.demoCreator.leaveWelcomeChat();
    } catch {
      setNotice("Home Chat could not be closed. Select Home and retry.", true);
      return;
    }
    welcomeChatContextId = "";
    homeSelected = false;
    welcomeChatLoadGeneration += 1;
    welcomeChatLoading = false;
    welcomeChatLoadError = "";
    chatMessageInput.value = projectChatDraft;
    composerValueBeforeInput = projectChatDraft;
    const start = Math.min(projectChatSelection.start, projectChatDraft.length);
    const end = Math.min(projectChatSelection.end, projectChatDraft.length);
    chatMessageInput.setSelectionRange(start, end);
    lastComposerSelection = { start, end };
  }
  render();
  void refreshLibraryConversationItems();
}

async function refreshLibraryConversationItems(): Promise<void> {
  const generation = ++libraryConversationGeneration;
  libraryConversationLoading = true;
  libraryIconLoading = true;
  libraryAcceptedLoading = true;
  libraryConversationError = "";
  libraryIconError = "";
  libraryAcceptedError = "";
  renderSidebarPreservingFocus();
  const pending = [
    refreshPackWorkspaceInventory(),
    refreshPackIconInventory(),
    refreshAcceptedPackInventory(),
  ];
  await Promise.allSettled(pending);
  if (generation === libraryConversationGeneration) {
    renderSidebarPreservingFocus();
    if (isHomeDestination()) renderContent();
  }
}

function renderSidebarPreservingFocus(): void {
  const active = sidebar.contains(document.activeElement)
    ? document.activeElement as HTMLElement | null
    : null;
  const id = active?.id;
  const focusKey = active?.getAttribute("data-sidebar-focus-key");
  renderSidebar();
  if (!id && !focusKey) return;
  const replacement = Array.from(sidebar.querySelectorAll<HTMLElement>("button")).find((button) =>
    id ? button.id === id : button.getAttribute("data-sidebar-focus-key") === focusKey);
  replacement?.focus();
}

async function refreshPackWorkspaceInventory(): Promise<void> {
  const generation = ++packWorkspaceInventoryGeneration;
  try {
    const items = await window.demoCreator.listPackWorkspaces();
    if (generation !== packWorkspaceInventoryGeneration) return;
    libraryConversationItems = items;
    libraryConversationError = "";
  } catch (error) {
    if (generation === packWorkspaceInventoryGeneration) {
      libraryConversationError = rendererErrorText(error, "Saved Pack drafts could not be loaded.");
    }
  } finally {
    if (generation === packWorkspaceInventoryGeneration) {
      libraryConversationLoading = false;
      renderSidebarPreservingFocus();
    }
  }
}

async function refreshPackIconInventory(): Promise<void> {
  const generation = ++packIconInventoryGeneration;
  try {
    const items = await window.demoCreator.listPackIconCollectionDrafts();
    if (generation !== packIconInventoryGeneration) return;
    libraryIconItems = items;
    libraryIconError = "";
  } catch (error) {
    if (generation === packIconInventoryGeneration) {
      libraryIconError = rendererErrorText(error, "Saved icon Pack drafts could not be loaded.");
    }
  } finally {
    if (generation === packIconInventoryGeneration) {
      libraryIconLoading = false;
      renderSidebarPreservingFocus();
    }
  }
}

async function refreshAcceptedPackInventory(): Promise<void> {
  const generation = ++acceptedPackInventoryGeneration;
  try {
    const items = await window.demoCreator.listAcceptedPacks();
    if (generation !== acceptedPackInventoryGeneration) return;
    libraryAcceptedItems = items;
    libraryAcceptedError = "";
  } catch (error) {
    if (generation === acceptedPackInventoryGeneration) {
      libraryAcceptedError = rendererErrorText(error, "Accepted Packs could not be loaded.");
    }
  } finally {
    if (generation === acceptedPackInventoryGeneration) {
      libraryAcceptedLoading = false;
      renderSidebarPreservingFocus();
    }
  }
}

type SidebarPackDraft =
  | { kind: "component"; item: Extract<PackWorkspaceListItemV1, { kind: "draft" | "invalid" }> }
  | { kind: "icon"; item: PackIconCollectionDraftListItemV2 }
  | { kind: "setup"; item: Extract<PackWorkspaceListItemV1, { kind: "intake" }> };

type SidebarPackRow = {
  key: string;
  packId: string | null;
  name: string;
  drafts: SidebarPackDraft[];
  accepted: typeof libraryAcceptedItems;
};

function sidebarPackRows(): SidebarPackRow[] {
  const rows: SidebarPackRow[] = [];
  const rowsByPackId = new Map<string, SidebarPackRow>();
  const drafts: SidebarPackDraft[] = [
    ...libraryConversationItems.map((item): SidebarPackDraft => item.kind === "intake"
      ? { kind: "setup", item }
      : { kind: "component", item }),
    ...libraryIconItems.map((item): SidebarPackDraft => ({ kind: "icon", item })),
  ];
  for (const draft of drafts) {
    const packId = "packId" in draft.item ? draft.item.packId ?? null : null;
    const workspaceId = draft.item.workspaceId;
    const name = draft.kind === "component"
      ? draft.item.kind === "draft"
        ? draft.item.candidate?.name ?? draft.item.name
        : draft.item.name || "Unreadable Pack"
      : draft.kind === "icon"
        ? draft.item.candidateName ?? draft.item.name
        : draft.item.name;
    const existing = packId ? rowsByPackId.get(packId) : undefined;
    if (existing) {
      existing.drafts.push(draft);
      continue;
    }
    const row: SidebarPackRow = {
      key: packId ? `pack:${packId}` : `workspace:${workspaceId}`,
      packId,
      name: name || "Pack",
      drafts: [draft],
      accepted: [],
    };
    rows.push(row);
    if (packId) rowsByPackId.set(packId, row);
  }
  for (const record of libraryAcceptedItems) {
    const existing = rowsByPackId.get(record.packId);
    if (existing) {
      existing.accepted.push(record);
      continue;
    }
    const row: SidebarPackRow = {
      key: `pack:${record.packId}`,
      packId: record.packId,
      name: record.name || `Pack version ${record.version}`,
      drafts: [],
      accepted: [record],
    };
    rows.push(row);
    rowsByPackId.set(record.packId, row);
  }
  for (const row of rows) {
    row.accepted.sort((left, right) =>
      comparePackVersionPrecedence(right.version, left.version));
  }
  return rows;
}

async function openLibraryChat(): Promise<void> {
  if (!packScreen) {
    await openPackWorkspace();
    return;
  }
  await leavePackForList();
}

async function openLibraryConversation(item: PackWorkspaceListItemV1): Promise<void> {
  if (item.kind === "invalid") return;
  if (
    packScreen && (
      (item.kind === "intake" && packIntakeState?.intakeId === item.intakeId) ||
      (item.kind === "draft" && packChatWorkspaceSnapshot?.workspaceId === item.workspaceId)
    )
  ) return;
  await runPackOperation(async () => {
    if (!packScreen) {
      await openPackWorkspaceAction();
      if (!packScreen) return false;
    }
    packLibraryChatLoadGeneration += 1;
    if (!await leavePackForListAction()) return false;
    try {
      if (item.kind === "intake") {
        packIntakeState = await window.demoCreator.openPackIntake(item.intakeId);
        packChatWorkspaceSnapshot = null;
        disposePackCreator?.openIntake();
      } else {
        const snapshot = await window.demoCreator.loadPackWorkspace(item.workspaceId);
        if (!snapshot) throw new Error("The Pack session could not be loaded.");
        await updatePackWorkspace(snapshot);
        disposePackCreator?.openWorkspace(snapshot);
      }
      render();
    } catch (error) {
      packChatNotice = rendererErrorText(error, "The Pack session could not be opened.");
      renderChatPanel();
      return false;
    }
  });
}

async function openSidebarPack(
  row: SidebarPackRow,
  preserveActive = true,
  workspaceId: string | null | undefined = undefined,
  packVersion: string | null = null,
): Promise<boolean> {
  if (preserveActive && row.key === activeSidebarPackKey()) return true;
  const previousDestination = isHomeDestination() ? directorDestination : null;
  packLibraryChatLoadGeneration += 1;
  const opened = await runPackOperation(async () => {
    if (!packScreen) {
      await openPackWorkspaceAction();
      if (!packScreen) return false;
    }
    if (!await leavePackForListAction()) return false;
    try {
      const firstDraft = workspaceId === undefined
        ? row.drafts[0]
        : workspaceId === null
          ? undefined
          : row.drafts.find((draft) => draft.item.workspaceId === workspaceId);
      if (firstDraft?.kind === "setup") {
        packIntakeState = await window.demoCreator.openPackIntake(firstDraft.item.intakeId);
        packChatWorkspaceSnapshot = null;
        disposePackCreator?.openIntake();
      } else if (firstDraft?.kind === "component") {
        if (firstDraft.item.kind !== "draft") throw new Error("This Pack draft is unreadable.");
        const snapshot = await window.demoCreator.loadPackWorkspace(firstDraft.item.workspaceId);
        if (!snapshot) throw new Error("The Pack draft could not be loaded.");
        await updatePackWorkspace(snapshot);
        disposePackCreator?.openWorkspace(snapshot);
      } else if (firstDraft?.kind === "icon" && firstDraft.item.status === "draft") {
        const snapshot = await window.demoCreator.loadPackIconCollection(firstDraft.item.workspaceId);
        if (!snapshot) throw new Error("The icon Pack draft could not be loaded.");
        await updateIconPackChat(snapshot);
        disposePackCreator?.openWorkspace(snapshot);
      } else if (firstDraft) {
        throw new Error("This Pack draft is unreadable.");
      } else {
        const accepted = packVersion
          ? row.accepted.find((record) => record.version === packVersion)
          : row.accepted[0];
        if (!accepted || !await disposePackCreator?.openAccepted(accepted)) {
          throw new Error("The accepted Pack could not be opened.");
        }
      }
      packSidebarNavigationErrors.delete(row.key);
      render();
      return true;
    } catch (error) {
      const message = rendererErrorText(error, "The Pack could not be opened.");
      packSidebarNavigationErrors.set(row.key, message);
      renderSidebar();
      return false;
    }
  });
  if (opened && previousDestination) directorHistory.push({ destination: previousDestination });
  return opened;
}

async function openSidebarPackChat(row: SidebarPackRow): Promise<void> {
  const draft = row.drafts.find((item) =>
    item.kind === "component" && item.item.kind === "draft" ||
    item.kind === "icon" && item.item.status === "draft");
  if (!draft) return;
  const activeWorkspaceId = packChatWorkspaceSnapshot?.workspaceId;
  if (activeSidebarPackKey() === row.key && activeWorkspaceId) {
    chatMessageInput.focus();
    return;
  }
  const opened = await openSidebarPack(row, false);
  if (opened) requestAnimationFrame(() => chatMessageInput.focus());
}

function activeSidebarPackKey(): string | null {
  const activeAccepted = disposePackCreator?.activeAcceptedPack();
  if (activeAccepted) return `pack:${activeAccepted.packId}`;
  const snapshot = packChatWorkspaceSnapshot;
  if (snapshot) {
    const packId = "kind" in snapshot
      ? snapshot.candidate?.output.identity.packId
      : snapshot.candidate?.output.identity.packId;
    return packId ? `pack:${packId}` : `workspace:${snapshot.workspaceId}`;
  }
  const intakeId = packIntakeState?.intakeId;
  if (!intakeId) return null;
  const row = sidebarPackRows().find((item) =>
    item.drafts.some((draft) =>
      draft.kind === "setup" && draft.item.intakeId === intakeId));
  return row?.key ?? `workspace:${intakeId}`;
}

async function startNewPackFromSidebar(): Promise<void> {
  await runPackOperation(async () => {
    if (!packScreen) {
      await openPackWorkspaceAction();
      if (!packScreen) return false;
    }
    packLibraryChatLoadGeneration += 1;
    if (!await leavePackForListAction()) return false;
    return disposePackCreator?.startNew("components") ?? false;
  });
}

async function openProjectOverview(): Promise<void> {
  if (packScreen) {
    if (packBusy) return;
    await runPackOperation(async () => { await closePackWorkspace(); });
    if (packScreen) return;
  }

  await selectProjectDestination();
  if (!homeSelected) openCanvas("project", undefined, undefined, undefined, "nav-project");
}

async function openWelcomeSetup(): Promise<void> {
  if (packScreen) {
    if (packBusy) return;
    await runPackOperation(async () => { await closePackWorkspace(); });
    if (packScreen) return;
  }
  if (!homeSelected) await selectHomeDestination();
  welcomeSetupOpen = true;
  homeSelected = true;
  render();
  if (!welcomeChatContextId || welcomeChatLoadError) await retryWelcomeChatLoad();
  requestAnimationFrame(() => chatMessageInput.focus());
}

const sidebar = mustGet<HTMLElement>("#sidebar");
const workspace = mustGet<HTMLElement>("#workspace");
const workspaceBody = mustGet<HTMLElement>(".workspace-body");
const canvasHost = mustGet<HTMLElement>("#canvas-host");
const browserHost = mustGet<HTMLElement>("#browser-host");
const canvasWorkArea = mustGet<HTMLElement>(".canvas-work-area");
const content = mustGet<HTMLElement>("#content");
const chatPanel = mustGet<HTMLElement>("#chat-panel");
const projectsSplitter = mustGet<HTMLElement>("#projects-splitter");
const chatSplitter = mustGet<HTMLElement>("#chat-splitter");
const projectLabel = mustGet<HTMLElement>("#project-label");
const saveState = mustGet<HTMLElement>("#save-state");
const notice = mustGet<HTMLElement>("#notice");
const reloadButton = mustGet<HTMLButtonElement>("#reload-project-button");
const settingsDialog = mustGet<FluentDialogElement>("#settings-dialog");
const settingsSearchInput = mustGet<HTMLInputElement>("#settings-search");
const settingsCategory = mustGet<HTMLElement>("#settings-category-copilot");
const settingsVoiceCategory = mustGet<HTMLElement>("#settings-category-voice");
const settingsPackPreviewCategory = mustGet<HTMLElement>("#settings-category-pack-preview");
const settingsProjectsHeading = mustGet<HTMLElement>("#settings-projects-heading");
const settingsProjectList = mustGet<HTMLElement>("#settings-project-list");
const settingsTitle = mustGet<HTMLElement>("#settings-title");
const settingsCopilotResults = mustGet<HTMLElement>("#settings-copilot-results");
const settingsVoiceResults = mustGet<HTMLElement>("#settings-local-voice");
const settingsPackPreviewResults = mustGet<HTMLElement>("#settings-pack-preview-results");
const settingsProjectResults = mustGet<HTMLElement>("#settings-project-results");
const settingsProjectPath = mustGet<HTMLElement>("#settings-project-path");
const settingsProjectEmpty = mustGet<HTMLElement>("#settings-project-empty");
const settingsProjectControls = mustGet<HTMLElement>("#settings-project-controls");
const settingsSearchNoResults = mustGet<HTMLElement>("#settings-search-no-results");
const settingsVideoCategory = mustGet<HTMLElement>("#settings-category-video");
const settingsPermissionsCategory = mustGet<HTMLElement>("#settings-category-permissions");
const localVoiceRetryButton = mustGet<HTMLButtonElement>("#settings-local-voice-retry");
const voiceInstallZipButton = mustGet<HTMLButtonElement>("#settings-local-voice-install-zip");
const voiceInstallFolderButton = mustGet<HTMLButtonElement>("#settings-local-voice-install-folder");
const voiceInstallCancelButton = mustGet<HTMLButtonElement>("#settings-local-voice-install-cancel");
const voiceInstallSettingsStatus = mustGet<HTMLElement>("#settings-local-voice-install-status");
const voiceSettingsElements: VoiceSettingsLayoutElements = {
  status: mustGet<HTMLElement>("#settings-local-voice-status"),
  engine: mustGet<HTMLElement>("#settings-local-voice-engine"),
  model: mustGet<HTMLElement>("#settings-local-voice-model"),
  verification: mustGet<HTMLElement>("#settings-local-voice-verification"),
  policy: mustGet<HTMLElement>("#settings-local-voice-policy"),
  destination: mustGet<HTMLElement>("#settings-local-voice-destination"),
  licenseNotes: mustGet<HTMLElement>("#settings-local-voice-licenses"),
  installStatus: voiceInstallSettingsStatus,
  actions: mustGet<HTMLElement>("#settings-local-voice-actions"),
  details: mustGet<HTMLElement>("#settings-local-voice-details")
};
const voiceSettingsControls: VoiceSettingsControls = createVoiceSettingsLayout(voiceSettingsElements);
settingsVoiceResults.replaceChildren(voiceSettingsControls.element);
const copilotMark = mustGet<HTMLElement>("#copilot-card-mark");
const copilotTitle = mustGet<HTMLElement>("#settings-copilot-title");
copilotTitle.classList.add("settings-row-label");
const settingsCopilotStatus = mustGet<HTMLElement>("#copilot-status");
const settingsCopilotAccount = mustGet<HTMLElement>("#copilot-account");
const copilotRetry = mustGet<HTMLButtonElement>("#check-copilot-button");
const copilotDescription = settingsCopilotResults.querySelector(".settings-section-description")?.textContent ?? "";
const copilotConnection = settingsSection("Connection", copilotDescription);
const copilotRow = settingsRow(copilotTitle);
copilotRow.element.classList.add("settings-copilot-card");
copilotRow.copy.prepend(copilotMark);
copilotRow.copy.append(settingsCopilotStatus, settingsCopilotAccount);
copilotRow.controls.append(copilotRetry.closest<HTMLElement>(".fluent-react-root") ?? copilotRetry);
copilotConnection.append(copilotRow.element);
const diagnosticsMarkup = settingsCopilotResults.querySelector<HTMLElement>('[aria-label="Chat diagnostics"]');
const diagnosticsDescription = diagnosticsMarkup?.querySelector(".settings-section-description")?.textContent ?? "";
const diagnosticsSection = settingsSection("Chat diagnostics", diagnosticsDescription);
const diagnosticsRow = settingsRow(
  "Request diagnostics",
  "Show model prompts, instructions, and response schemas in Welcome and Story chat."
);
diagnosticsRow.controls.append(mustGet<HTMLElement>("#settings-request-diagnostics-control"));
diagnosticsRow.copy.append(mustGet<HTMLElement>("#settings-request-diagnostics-status"));
diagnosticsSection.append(diagnosticsRow.element);
settingsCopilotResults.replaceChildren(copilotConnection, diagnosticsSection);
const videoToolsPane = videoToolsSettings(window.demoCreator);
settingsSearchNoResults.before(videoToolsPane.host);
videoToolsPane.host.hidden = true;
type SettingsSection = "copilot" | "voice" | "pack-preview" | "video" | "permissions" | "project";
let activeSettingsSection: SettingsSection = "copilot";
const permissionPane = permissionsSettings(window.demoCreator);
settingsSearchNoResults.before(permissionPane.host);
permissionPane.host.hidden = true;
const packPreviewSettingsControl = createPackPreviewSettingsControl(window.demoCreator);
mustGet<HTMLElement>("#settings-pack-preview-control").append(packPreviewSettingsControl.host);
let showRequestDiagnostics = false;
const chatSandboxStatus = mustGet<HTMLElement>("#chat-sandbox-status");
const packChatToolStatusSlot = mustGet<HTMLElement>("#pack-chat-tool-status");
let packChatToolStatus: PackChatToolStatusV1 | null = null;
let packChatToolTaskId: string | null = null;
const packChatToolStatusIndicator = fluentPackChatToolStatus("idle");
packChatToolStatusSlot.append(packChatToolStatusIndicator.host);
function renderPackChatToolStatus(): void {
  const workspaceId = packChatWorkspaceSnapshot?.workspaceId ??
    packChatRequestBinding?.workspaceId ?? null;
  const taskId = packChatRequestId ?? packChatToolTaskId;
  const status = selectPackChatToolStatus(packChatToolStatus, workspaceId, taskId);
  packChatToolStatusSlot.hidden = !packScreen || !packChatWorkspaceSnapshot;
  packChatToolStatusIndicator.update(status);
}
window.demoCreator.onPackChatToolStatusChanged((status) => {
  const previousStatus = packChatToolStatus;
  packChatToolStatus = status;
  packChatToolTaskId = status.taskId;
  if (previousStatus?.status !== "running" && status.status === "running") {
    showAgentBrowserCanvasWhenActive();
  }
  if (status.status === "running" && packChatWorkspaceSnapshot &&
      status.workspaceId === packChatWorkspaceSnapshot.workspaceId &&
      (!packChatRequestActive || packChatRequestId !== status.taskId)) {
    const binding = packChatWorkspaceBinding(packChatWorkspaceSnapshot);
    if (packChoiceResolutionInFlight) packChoiceActiveRequestId = status.taskId;
    markPackChoiceResultActive({ kind: "pack-workspace", binding }, status.taskId);
    if (!packChoiceResolutionInFlight) packChatAdoptedRequestId = status.taskId;
  }
  renderPackChatToolStatus();
  renderChatPanel();
});
void window.demoCreator.getPackChatToolStatus().then((status) => {
  packChatToolStatus = status;
  packChatToolTaskId = status?.taskId ?? null;
  renderPackChatToolStatus();
}).catch((error: unknown) => {
  console.error("Could not read Pack Chat tool status:", error);
});
const chatSandboxButton = fluentButton("", {
  appearance: "transparent",
  type: "button",
  className: "chat-sandbox-status-button",
  "aria-label": "Pack sandbox status",
}, "shield");
chatSandboxStatus.append(chatSandboxButton);
function sandboxStatusTooltip(status: SandboxStatus): string {
  const prefix = "Pack builds and previews run in a sandbox (Windows isolated process).";
  const details: Record<SandboxStatus, string> = {
    idle: "",
    launching: " Status: starting.",
    active: " Status: running.",
    cleaning: " Status: stopping.",
    "cleanup-unconfirmed": " The sandbox did not confirm cleanup.",
  };
  return prefix + details[status];
}
function renderChatSandboxStatus(status: SandboxStatus): void {
  chatSandboxStatus.hidden = status === "idle";
  if (status === "idle") return;
  const tooltip = sandboxStatusTooltip(status);
  updateFluentButton(chatSandboxButton, { ariaLabel: tooltip, tooltip });
}
let sandboxStatusReceived = false;
window.demoCreator.onSandboxStatus((status) => {
  sandboxStatusReceived = true;
  renderChatSandboxStatus(status);
});
void window.demoCreator.getSandboxStatus().then((status) => {
  if (!sandboxStatusReceived) renderChatSandboxStatus(status);
}).catch((error: unknown) => {
  console.error("Could not read sandbox status:", error);
});
const copilotStatus = mustGet<HTMLElement>("#copilot-status");
const copilotAccount = mustGet<HTMLElement>("#copilot-account");
const copilotCardMark = mustGet<HTMLElement>("#copilot-card-mark");
const copilotReadyMark = fluentIcon("check", "settings-copilot-ready-mark");
copilotCardMark.replaceChildren(
  fluentCopilotIcon("settings-copilot-product-mark"),
  copilotReadyMark
);
const checkCopilotButton = mustGet<HTMLButtonElement>("#check-copilot-button");
const copilotCheckingSpinner = fluentChatProgress("Checking Copilot");
copilotCheckingSpinner.classList.add("settings-checking");
copilotCheckingSpinner.hidden = true;
copilotStatus.after(copilotCheckingSpinner);
const newProjectDialog = mustGet<FluentDialogElement>("#new-project-dialog");
const newProjectForm = mustGet<HTMLFormElement>("#new-project-form");
const projectDeleteDialog = mustGet<FluentDialogElement>("#project-delete-dialog");
const projectDeleteDescription = mustGet<HTMLElement>("#project-delete-description");
const projectDeleteDetails = mustGet<HTMLElement>("#project-delete-details");
const projectDeleteError = mustGet<HTMLElement>("#project-delete-error");
const projectDeleteCancel = mustGet<HTMLButtonElement>("#project-delete-cancel");
const projectDeleteCopy = mustGet<HTMLButtonElement>("#project-delete-copy");
const projectDeleteDiscard = mustGet<HTMLButtonElement>("#project-delete-discard");
const projectDeleteSave = mustGet<HTMLButtonElement>("#project-delete-save");
const defaultEditionDeleteDialog = mustGet<FluentDialogElement>("#default-edition-delete-dialog");
const defaultEditionDeleteDescription = mustGet<HTMLElement>("#default-edition-delete-description");
const defaultEditionDeleteOptions = mustGet<HTMLElement>("#default-edition-delete-options");
const migrationCompleteDialog = mustGet<FluentDialogElement>("#project-migration-complete-dialog");
const migrationCompleteDescription = mustGet<HTMLElement>("#project-migration-complete-description");
const migrationCompleteCancel = mustGet<HTMLButtonElement>("#stay-on-source-project");
const migrationCompleteOpen = mustGet<HTMLButtonElement>("#open-migrated-project");
const previewDialog = mustGet<FluentDialogElement>("#preview-dialog");
const browserSafetyDialog = mustGet<FluentDialogElement>("#browser-safety-dialog");
const previewTitle = mustGet<HTMLElement>("#preview-title");
const previewContent = mustGet<HTMLElement>("#preview-content");
const previewError = mustGet<HTMLElement>("#preview-error");
const canvasTabs = mustGet<HTMLElement>("#canvas-tabs");
const canvasTitle = mustGet<HTMLElement>("#canvas-title");
const chatHistory = mustGet<HTMLElement>("#chat-history");
const chatLiveCard = mustGet<HTMLElement>("#chat-live-card");
const chatRequestStatus = mustGet<HTMLElement>("#chat-request-status");
const newChatButton = mustGet<HTMLButtonElement>("#new-chat");
const newChatDialog = mustGet<FluentDialogElement>("#new-chat-dialog");
const newChatDescription = mustGet<HTMLElement>("#new-chat-description");
const newChatCancelButton = mustGet<HTMLButtonElement>("#new-chat-cancel");
const newChatConfirmButton = mustGet<HTMLButtonElement>("#new-chat-confirm");
const discardMismatchedProposalButton = mustGet<HTMLButtonElement>("#chat-discard-mismatched-proposal");
const chatPreview = mustGet<HTMLElement>("#chat-preview");
const chatStateStatus = mustGet<HTMLElement>("#chat-state-status");
const retryChatStateButton = mustGet<HTMLButtonElement>("#retry-chat-state");
const chatMessageInput = mustGet<HTMLTextAreaElement>("#chat-message");
const chatCommandPicker = mustGet<HTMLElement>("#chat-command-picker");
const chatCommandClearOption = mustGet<HTMLButtonElement>("#chat-command-clear");
const chatMicrophone = mustGet<HTMLButtonElement>("#chat-microphone");
const chatVoiceCancelButton = mustGet<HTMLButtonElement>("#chat-voice-cancel");
const chatVoiceStatusRow = mustGet<HTMLElement>(".chat-voice-status-row");
const chatVoiceStatus = mustGet<HTMLElement>("#chat-voice-status");
const chatVoiceAnnouncement = mustGet<HTMLElement>("#chat-voice-announcement");
const chatVoiceDownloadButton = voiceSettingsControls.downloadButton;
const chatVoiceDownloadCancelButton = voiceSettingsControls.cancelDownloadButton;
const chatVoiceInstallSourceButton = voiceSettingsControls.installSourceButton;
const chatVoiceInstallOptions = voiceSettingsControls.installOptions;
const chatVoiceInstallZipTextButton = voiceSettingsControls.installZipButton;
const chatVoiceInstallFolderTextButton = voiceSettingsControls.installFolderButton;
const chatVoiceReview = mustGet<HTMLElement>("#chat-voice-review");
const chatVoiceTranscript = mustGet<HTMLTextAreaElement>("#chat-voice-transcript");
const chatVoiceInsertButton = mustGet<HTMLButtonElement>("#chat-voice-insert");
const chatVoiceDiscardButton = mustGet<HTMLButtonElement>("#chat-voice-discard");
const chatEditionSelect = mustGetFluentDropdown("#chat-edition");
const chatModelSelect = mustGetFluentDropdown("#chat-model");
const chatModelCombobox = chatModelSelect.querySelector<HTMLElement>('[role="combobox"]');
if (!chatModelCombobox) {
  throw new Error("The Copilot model dropdown is missing its Fluent control.");
}
chatModelCombobox.setAttribute("aria-describedby", "chat-model-capability-description");
const chatModeSelect = mustGetFluentDropdown("#chat-mode");
const chatEffortSelect = mustGetFluentDropdown("#chat-effort");
const chatModelCapabilityDescription = mustGet<HTMLElement>("#chat-model-capability-description");
const chatComposer = mustGet<HTMLElement>("#chat-composer");
const copilotUsageButton = mustGet<HTMLButtonElement>("#copilot-usage-button");
const copilotUsageRing = mustGet<HTMLElement>("#copilot-usage-ring");
const copilotUsagePopover = mustGet<HTMLElement>("#copilot-usage-popover");
const copilotUsageStatus = mustGet<HTMLElement>("#copilot-usage-status");
const copilotUsageLastChecked = mustGet<HTMLElement>("#copilot-usage-last-checked");
const copilotUsageBuckets = mustGet<HTMLElement>("#copilot-usage-buckets");
const copilotUsageRefreshButton = mustGet<HTMLButtonElement>("#copilot-usage-refresh");
const copilotUsageCloseButton = mustGet<HTMLButtonElement>("#copilot-usage-close");
const copilotUsageControlElement = copilotUsageButton.closest<HTMLElement>(".copilot-usage-control");
const chatComposerToolbar = mustGet<HTMLElement>(".chat-composer-toolbar");
const chatSendButton = mustGet<HTMLButtonElement>("#chat-send");
if (!copilotUsageControlElement) throw new Error("The Copilot usage control is missing.");
const copilotUsageControl = copilotUsageControlElement;
const chatContextMenu = mustGet<HTMLElement>("#chat-context-menu");
const chatContextButton = mustGet<HTMLButtonElement>("#chat-context-button");
const chatMentionPicker = mustGet<HTMLElement>("#chat-mention-picker");
const chatMentionTokensContainer = mustGet<HTMLElement>("#chat-mention-tokens");
const chatImageTiles = mustGet<HTMLElement>("#chat-image-tiles");
const chatMentionEmpty = mustGet<HTMLElement>("#chat-mention-empty");
const chatScopeDisclosure = mustGet<HTMLElement>("#chat-scope-disclosure");
const chatMentionList = createFluentMentionList(
  [],
  "",
  insertChatMention
);
mustGet<HTMLElement>("#chat-mention-control").append(chatMentionList);
chatMessageInput.setAttribute("aria-controls", "chat-mention-listbox");
chatMessageInput.setAttribute("aria-expanded", "false");
chatMessageInput.setAttribute("aria-describedby", "chat-mention-help");
const chatContextSummary = mustGet<HTMLElement>("#chat-context-summary");
const chatContextEdition = fluentBadge(
  "No edition selected",
  "subtle",
  "chat-context-chip chat-context-edition-chip"
);
chatContextSummary.append(chatContextEdition);
const chatSettingsControls = mustGet<HTMLElement>("#chat-settings-controls");
const composerSettings = fluentComposerSettings({
  models: [], modelId: "", effort: "", disabled: false,
  onModel: selectComposerModel, onEffort: selectComposerEffort,
  onMenuOpenChange: (token, open) => setRendererOverlayOpen(token, open)
});
chatSettingsControls.append(composerSettings.host);

let project: DemoProject | null = null;
let savedProject: DemoProject | null = null;
let activeProjectFilePath: string | null = null;
let activeProjectLayoutVersion: 1 | 2 | undefined;
let homeSelected = false;
let welcomeSetupOpen = false;
let directorDestination: DirectorDestination = "chief-director";
let directorProjection: DirectorProjection | null = null;
let directorLoadGeneration = 0;
let directorLoading = false;
let directorLoadError = "";
let directorBoard: DirectorBoardSnapshot | null = null;
let directorBoardLoading = false;
let directorBoardLoadGeneration = 0;
const directorBoardPendingActions = new Set<string>();
let directorBoardRefreshTimer: ReturnType<typeof setTimeout> | null = null;
const directorBoardWaitActions = new Map<string, string>();
let selectedProjectBoardTicketId: string | null = null;
let selectedProjectBoardRunId: string | null = null;
let selectedProjectBoardDetails: DirectorBoardRunDetails | null = null;
let selectedProjectBoardError = "";
let selectedProjectBoardLoading = false;
let selectedProjectBoardGeneration = 0;
let directorDecisions: DirectorDecisionListResult | null = null;
let directorDecisionsLoading = false;
let directorTimeline: DirectorTimelineSnapshot | null = null;
let directorWorkers: DirectorWorkerSnapshot = { plans: [], attempts: [], approvals: [] };
const directorDrafts = new DirectorDraftStore();
let directorSelectedTargetKey: string | null = null;
let directorPreparedSend: DirectorPreparedSend | null = null;
let directorSendError = "";
let directorSendPending = false;
let directorPrepareGeneration = 0;
let directorCreationResultMessage = "";
let directorCreationRouteMessage = "";
const directorCreation = new DirectorCreationController({
  load: () => window.demoCreator.loadDirectorCreation(),
  prepare: (request) => window.demoCreator.prepareDirectorCreation(request),
  send: (request) => window.demoCreator.sendDirectorCreation(request),
  edit: (request) => window.demoCreator.editDirectorCreation(request),
  confirm: (request) => window.demoCreator.confirmDirectorCreation(request),
  stop: (request) => window.demoCreator.stopDirectorCreation(request),
}, async (state) => {
  await openDirectorCreationResult(state);
});
const directorCreationFieldDrafts = new Map<string, Record<string, string>>();

async function openDirectorCreationResult(state: DirectorCreationState): Promise<void> {
  const result = state.result;
  if (!result) return;
  if (result.kind === "project" && result.projectFilePath) {
    await openRecentProject(result.projectFilePath);
    directorCreationResultMessage = "Project created and opened.";
  } else if (result.kind === "pack" && result.workspaceId) {
    await refreshLibraryConversationItems();
    const row = sidebarPackRows().find((item) =>
      item.drafts.some((draft) =>
        ("workspaceId" in draft.item && draft.item.workspaceId === result.workspaceId)));
    if (row) await openSidebarPack(row, false, result.workspaceId);
    directorCreationResultMessage = row
      ? "Pack created and opened."
      : "Pack created.";
  }
}
const directorCandidateActions = new Map<string, DirectorCandidateRetirementState<
  import("../shared/chat.js").ChatApplyResult | void
>>();
let directorComposerComposing = false;
let directorMessageInput: HTMLTextAreaElement | null = null;
let directorVoiceDraftKey: string | null = null;
let directorVoiceDraftRevision = 0;
let directorVoiceSelectionRevision = 0;
const directorReferenceSelections = new Map<string, Set<string>>();
const directorPackReferenceSelections = new Map<string, Set<string>>();
const workspaceFilesState = createWorkspaceFilesViewState();
const directorHistory: Array<{
  destination: DirectorDestination;
}> = [];
let projectChatDraft = "";
let projectChatSelection = { start: 0, end: 0 };
let savedFingerprint = "";
let version = "";
let m1dReferenceBrowserState: ReferenceBrowserStateV3 | null = null;
let m1dBrowserAgentState: BrowserAgentState = {
  browserId: null, sharing: false, error: null
};
const m1dInitializedViewports = new Set<string>();
const m1dBrowserCleanup = new ReferenceBrowserCleanup();
const m1dOpeningClosePending = new Set<string>();
let m1dBrowserViewportObserver: ResizeObserver | null = null;
let m1dBrowserViewportBounds: BrowserRect | null = null;
let m1dBrowserOpening: Promise<void> | null = null;
let m1dReferenceId: string | null = null;
let m1dAddressValue = "";
let m1dPageEvidence: ReferencePageEvidenceV3 | null = null;
let m1dPageReview: PageReviewPreviewV3 | null = null;
let m1dFrozenPageRequest: FrozenPageRequestV3 | null = null;
let m1dPageAcquisitionRequest: FrozenPageRequestV3 | null = null;
let m1dCancelledPageRequestId: string | null = null;
let m1dReviewImageUrl: { payloadSha256: string; url: string } | null = null;
let m1dPageRepresentation: "text" | "viewport" | "text-and-viewport" = "text-and-viewport";
let m1dReviewTextSelected = true;
let m1dReviewImageSelected = true;
let m1dPageReviewDirty = false;
let m1dTextRangesValue = "";
let m1dReviewImageRedactionValue = "";
let m1dBrowserNotice = "";
let m1dBrowserOperationPending = false;
let m1dBrowserPaneOpen = false;
let m1dBrowserTabActive = false;
let canvasTabSelectionSequence = 0;
let m1dPageAcquisitionPending = false;
let m1dLayoutSequence = 0;
let packScreen = false;
let packExitGuard: ((appExit?: boolean) => Promise<boolean>) | null = null;
let packCreatorHost: HTMLElement | null = null;
let disposePackCreator: PackCreatorDisposer | null = null;
let packBusy = false;
let packOperation: Promise<void> | null = null;
let packNotice = "";
let packSnapshot: PackWorkspaceSnapshotV1 | null = null;
let packOwner: PackWorkspaceOwner | null = null;
let packReferences: Array<{ referenceId: string; url: string }> = [];
let packView: "editor" = "editor";
let packComponentName: string | null = null;
let packReferenceGeneration = 0;
let packReferencePanel: HTMLElement | null = null;
let libraryConversationItems: PackWorkspaceListItemV1[] = [];
let libraryConversationLoading = false;
let libraryConversationError = "";
let libraryConversationGeneration = 0;
let packWorkspaceInventoryGeneration = 0;
let packIconInventoryGeneration = 0;
let acceptedPackInventoryGeneration = 0;
let libraryIconItems: PackIconCollectionDraftListItemV2[] = [];
let libraryIconLoading = false;
let libraryIconError = "";
let libraryAcceptedItems: Array<PackLibraryRecordV1 & {
  usedByProjectCount?: number;
  name?: string;
  kind?: "components" | "icons";
}> = [];
let libraryAcceptedLoading = false;
let libraryAcceptedError = "";
const packSidebarNavigationErrors = new Map<string, string>();
let conversationRecords: ConversationRecord[] = [];
let conversationRecordsLoading = false;
let conversationRecordsError = "";
let conversationRecordErrors: ConversationListError[] = [];
let conversationRecordsRefreshQueued = false;
let selectedProjectConversation: ConversationRecord | null = null;
let selectedProjectTranscript: ConversationTranscript | null = null;
let selectedProjectTranscriptError = "";
let selectedProjectTranscriptLoading = false;
let replyToSelectedTask = false;
let packEditorPanel: HTMLElement | null = null;
let packChatState: PackChatStateV1 | null = null;
const usedPackChatA2UIActions = new Set<string>();
let packIntakeState: PackIntakeStateV1 | null = null;
let packIntakeReview: PackIntakeReviewV1 | null = null;
let packIntakeRequestId: string | null = null;
let packIntakeRequestActive = false;
let packChatWorkspaceId = "";
let packChatReview: PackChatReviewV1 | null = null;
let packChatRequestId: string | null = null;
let packChatRequestBinding: PackWorkspaceBindingV1 | null = null;
let packChatWorkspaceSnapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2 | null = null;
let packChatRequestActive = false;
/** The Pack Chat request that main started and the renderer adopted from a tool status update. */
let packChatAdoptedRequestId: string | null = null;
let packChatBusy = false;
let packChatNotice = "";
let packChatActivityState: PackChatActivityState | null = null;
type ChatActivityWidget = {
  host: HTMLElement;
  update(state: PackChatActivityState): void;
  isMounted?(): boolean;
};
let packChatStreamText = "";
let packChatStreamNode: {
  requestId: string;
  node: HTMLElement;
  body: HTMLElement;
  widget: ChatActivityWidget | null;
} | null = null;
let packChatActivityUnsubscribe: (() => void) | null = null;
let packChatActivityWidget: (ChatActivityWidget & { requestId: string }) | null = null;
let packChatDraftSaveTimer: number | null = null;
let packChatDraftGeneration = 0;
let packChatDraftSaveOperation: Promise<void> | null = null;
let packReturnComposer: {
  value: string;
  start: number;
  end: number;
  mentions: ChatMention[];
} | null = null;
let packIntakeStartPromise: Promise<PackIntakeStateV1> | null = null;
let packLibraryChatState: PackLibraryChatStateV1 | null = null;
let packLibraryChatLoadGeneration = 0;
let packLibraryChatReview: PackLibraryChatReviewV1 | null = null;
let packLibraryChatRequestActive = false;
let packLibraryChatRequestId: string | null = null;
let packChoiceResolutionInFlight = false;
let packChoiceActiveRequestId: string | null = null;
let packChoiceFocusId: string | null = null;
const failedPackChoiceIds = new Set<string>();
let packLandingChatDraft = "";
let view: View = { kind: "project" };
const unavailableProjects = new Set<string>();

const m1dDialogs = new ReferenceBrowserDialogs<{
  browserId: string; ownerGeneration: number; overlayEpoch: number;
}>({
  waitForOpening: async () => {
    const opening = m1dBrowserOpening;
    if (!opening) return;
    const pending = await window.demoCreator.referenceBrowser.pendingCleanup();
    if (!pending.length || !await window.demoCreator.referenceBrowser.canShowOverlay(null)) {
      await opening;
    }
  },
  hide: async () => {
    const tryHide = async (state: ReferenceBrowserStateV3 | null): Promise<{
      browserId: string;
      ownerGeneration: number;
      overlayEpoch: number;
    } | null> => {
      if (!await window.demoCreator.referenceBrowser.canShowOverlay(
        state?.kind === "ready" && !state.overlayHidden ? state.browserId : null
      )) {
        throw new Error("The browser could not be hidden for the dialog.");
      }
      if (!state || state.kind !== "ready" || state.overlayHidden) {
        return null;
      }
      const hidden = await window.demoCreator.referenceBrowser.hideForOverlay(
        state.browserId, state.overlayEpoch
      );
      const current = m1dReferenceBrowserState;
      if (hidden.kind !== "ready" || !hidden.overlayHidden ||
          hidden.browserId !== state.browserId || hidden.ownerGeneration !== state.ownerGeneration ||
          hidden.overlayEpoch <= state.overlayEpoch || !current || current.kind !== "ready" ||
          current.browserId !== state.browserId || current.ownerGeneration !== state.ownerGeneration ||
          current.overlayEpoch > hidden.overlayEpoch) {
        throw new Error("The browser could not be hidden for the dialog.");
      }
      m1dReferenceBrowserState = {
        ...current, visible: false, overlayHidden: true, overlayEpoch: hidden.overlayEpoch
      };
      return {
        browserId: state.browserId,
        ownerGeneration: state.ownerGeneration,
        overlayEpoch: hidden.overlayEpoch
      };
    };
    try {
      return await tryHide(m1dReferenceBrowserState);
    } catch (error) {
      const synced = await window.demoCreator.referenceBrowser.activeState?.();
      if (synced === undefined) throw error;
      if (!synced || synced.kind !== "ready") {
        if (synced === null && m1dReferenceBrowserState?.kind === "ready") {
          m1dReferenceBrowserState = null;
          if (await window.demoCreator.referenceBrowser.canShowOverlay(null)) {
            return null;
          }
        }
        throw error;
      }
      if ("protocolVersion" in synced && synced.protocolVersion === 3) {
        m1dReferenceBrowserState = synced;
        return await tryHide(synced);
      }
      if (!await window.demoCreator.referenceBrowser.canShowOverlay(
        !synced.overlayHidden ? synced.browserId : null
      )) {
        throw error;
      }
      if (synced.overlayHidden) return null;
      const hidden = await window.demoCreator.referenceBrowser.hideForOverlay(
        synced.browserId, synced.overlayEpoch
      );
      if (hidden.kind !== "ready" || !hidden.overlayHidden ||
          hidden.browserId !== synced.browserId ||
          hidden.ownerGeneration !== synced.ownerGeneration ||
          hidden.overlayEpoch <= synced.overlayEpoch) {
        throw error;
      }
      return {
        browserId: synced.browserId,
        ownerGeneration: synced.ownerGeneration,
        overlayEpoch: hidden.overlayEpoch
      };
    }
  },
  release: async (held) => {
    const matchesHeld = (candidate: {
      kind: string;
      browserId: string;
      ownerGeneration: number;
    } | null | undefined): boolean => Boolean(
      candidate && candidate.kind === "ready" &&
      candidate.browserId === held.browserId &&
      candidate.ownerGeneration === held.ownerGeneration
    );
    let syncedFallback = false;
    if (!matchesHeld(m1dReferenceBrowserState)) {
      const synced = await window.demoCreator.referenceBrowser.activeState?.();
      if (!matchesHeld(synced)) return;
      if (synced && "protocolVersion" in synced && synced.protocolVersion === 3) {
        m1dReferenceBrowserState = synced;
      } else {
        syncedFallback = true;
      }
    }
    const released = await window.demoCreator.referenceBrowser.releaseOverlay(
      held.browserId, held.overlayEpoch
    );
    const current = m1dReferenceBrowserState;
    if (released.kind !== "ready" || released.overlayHidden ||
        released.browserId !== held.browserId || released.ownerGeneration !== held.ownerGeneration ||
        released.overlayEpoch <= held.overlayEpoch) {
      throw new Error("The browser could not be restored after the dialog.");
    }
    if (syncedFallback || !current || current.kind !== "ready" ||
        current.browserId !== held.browserId ||
        current.ownerGeneration !== held.ownerGeneration ||
        current.overlayEpoch > released.overlayEpoch) return;
    m1dReferenceBrowserState = {
      ...current, overlayHidden: false, overlayEpoch: released.overlayEpoch
    };
    await layoutM1dReferenceBrowser();
  },
  onError: (error) => {
    setNotice(rendererErrorText(error, "The browser dialog is unavailable."), true);
  }
});
const m1dViewportMenuOverlayTokens = new Set<object>();
let m1dViewportMenuOpenAttempt = 0;
let m1dViewportMenuSnapshot: {
  token: object;
  attempt: number;
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  url: string;
} | null = null;
function syncM1dViewportMenuSnapshot(): void {
  const state = m1dReferenceBrowserState;
  if (m1dViewportMenuSnapshot && (
    !state ||
    state.kind !== "ready" ||
    !m1dViewportMenuOverlayTokens.has(m1dViewportMenuSnapshot.token) ||
    state.browserId !== m1dViewportMenuSnapshot.browserId ||
    state.ownerGeneration !== m1dViewportMenuSnapshot.ownerGeneration ||
    state.navigationGeneration !== m1dViewportMenuSnapshot.navigationGeneration ||
    state.navigationStatus === "loading"
  )) {
    URL.revokeObjectURL(m1dViewportMenuSnapshot.url);
    m1dViewportMenuSnapshot = null;
  }
  const img = document.querySelector<HTMLImageElement>(
    "#m1d-reference-browser-viewport .reference-browser-overlay-snapshot"
  );
  if (!img) return;
  if (m1dViewportMenuSnapshot && state?.kind === "ready" && state.overlayHidden) {
    if (img.src !== m1dViewportMenuSnapshot.url) {
      img.src = m1dViewportMenuSnapshot.url;
    }
    img.hidden = false;
  } else {
    img.hidden = true;
    if (img.hasAttribute("src")) img.removeAttribute("src");
  }
}
function clearM1dViewportMenuSnapshot(token?: object): void {
  if (!m1dViewportMenuSnapshot || (token && m1dViewportMenuSnapshot.token !== token)) return;
  URL.revokeObjectURL(m1dViewportMenuSnapshot.url);
  m1dViewportMenuSnapshot = null;
  syncM1dViewportMenuSnapshot();
}
function setRendererOverlayOpen(token: object, open: boolean): Promise<void> | void {
  if (open) return m1dDialogs.openOverlay(token);
  m1dDialogs.closeOverlay(token);
}
for (const dialog of [
  settingsDialog, newProjectDialog, projectDeleteDialog, defaultEditionDeleteDialog,
  migrationCompleteDialog, previewDialog, browserSafetyDialog
]) m1dDialogs.guard(dialog);
setFluentOverlayVisibilityHandler(setRendererOverlayOpen);

let browserAgentRenderFrame: number | null = null;

let canvasAutoFollowTurn = "";
let canvasAutoFollowSuppressed = false;
let canvasAutoFollowLastBrowserAction = "";
const canvasAutoFollowPackStates = new Map<string, string>();
const canvasAutoFollowCompletedTasks = new Set<string>();

function activeCanvasTurnId(): string {
  return (packChatRequestId ?? packIntakeRequestId ??
    (chatRequestActive ? activeChatMessageId : "")) ||
    (packChatToolStatus?.status === "running" ? packChatToolTaskId ?? "" : "");
}

function beginCanvasAutoFollowTurn(): void {
  const turnId = activeCanvasTurnId();
  if (!turnId) return;
  if (turnId !== canvasAutoFollowTurn) {
    canvasAutoFollowTurn = turnId;
    canvasAutoFollowSuppressed = false;
    canvasAutoFollowLastBrowserAction = "";
  }
}

function suppressCanvasAutoFollow(): void {
  if (activeCanvasTurnId()) {
    beginCanvasAutoFollowTurn();
    canvasAutoFollowSuppressed = true;
  }
}

function showAgentBrowserCanvasWhenActive(): void {
  const browserId = m1dReferenceBrowserState?.browserId;
  const actionSequence = m1dBrowserAgentState.action
    ? String(m1dBrowserAgentState.action.sequence)
    : "";
  const agentUsingCurrentBrowser = Boolean(
    m1dBrowserAgentState.sharing &&
    m1dBrowserAgentState.error === null &&
    browserId &&
    m1dBrowserAgentState.browserId === browserId &&
    actionSequence &&
    m1dReferenceBrowserState?.kind === "ready"
  );
  if (!agentUsingCurrentBrowser) return;
  beginCanvasAutoFollowTurn();
  if (canvasAutoFollowSuppressed || actionSequence === canvasAutoFollowLastBrowserAction) return;
  canvasAutoFollowLastBrowserAction = actionSequence;
  m1dBrowserPaneOpen = true;
  m1dBrowserTabActive = canvasAutoFollowSuppressed
    ? m1dBrowserTabActive
    : true;
  render();
}

function showBuiltPackCanvas(snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2): void {
  if (!packScreen) return;
  const taskState = snapshot.creationTask
    ? `task:${snapshot.creationTask.taskId}:${snapshot.creationTask.sequence}:${snapshot.creationTask.status}`
    : "task:none";
  const buildState = "kind" in snapshot
    ? "build:none"
    : `build:${snapshot.build?.status ?? "none"}:preview:${snapshot.preview.status}`;
  const state = `${taskState}:${buildState}`;
  const previousState = canvasAutoFollowPackStates.get(snapshot.workspaceId);
  canvasAutoFollowPackStates.set(snapshot.workspaceId, state);
  const completed = snapshot.creationTask
    ? snapshot.creationTask.status === "completed"
    : !("kind" in snapshot) && snapshot.build?.status === "succeeded";
  if (!completed || previousState === state) return;
  const completionKey = snapshot.creationTask
    ? `${snapshot.workspaceId}:${snapshot.creationTask.taskId}`
    : snapshot.workspaceId;
  if (canvasAutoFollowCompletedTasks.has(completionKey)) return;
  canvasAutoFollowCompletedTasks.add(completionKey);
  if (canvasAutoFollowSuppressed) return;
  m1dBrowserTabActive = false;
  packView = "editor";
  render();
}

let handledVisibleBrowserActionSequence = 0;

// Opening a tab needs the Browser tab on screen; an explicit agent tab open overrides auto-follow suppression once per action.
function showBrowserForAgentTabOpen(): void {
  const action = m1dBrowserAgentState.action;
  if (!action?.requiresVisibleBrowser ||
      action.sequence === handledVisibleBrowserActionSequence) return;
  handledVisibleBrowserActionSequence = action.sequence;
  if (!m1dBrowserPaneOpen || !m1dBrowserTabActive) {
    m1dBrowserPaneOpen = true;
    m1dBrowserTabActive = true;
    render();
  }
  void keepAgentBrowserVisible(action.sequence);
  requestAnimationFrame(() => { void layoutM1dReferenceBrowser(); });
}

async function keepAgentBrowserVisible(sequence: number): Promise<void> {
  const actionIsCurrent = () => {
    const action = m1dBrowserAgentState.action;
    return action?.requiresVisibleBrowser && action.sequence === sequence;
  };
  for (let attempt = 0; attempt < 300 && actionIsCurrent(); attempt++) {
    const state = await window.demoCreator.referenceBrowser.activeState?.();
    if (!actionIsCurrent()) return;
    if (state?.kind === "ready" && state.protocolVersion === 3) {
      receiveM1dReferenceBrowserState(state);
      await layoutM1dReferenceBrowser();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function receiveBrowserAgentState(state: BrowserAgentState): void {
  m1dBrowserAgentState = state;
  if (typeof showAgentBrowserCanvasWhenActive === "function") {
    showAgentBrowserCanvasWhenActive();
  }
  showBrowserForAgentTabOpen();
  if (!m1dBrowserPaneOpen || browserAgentRenderFrame !== null) return;
  browserAgentRenderFrame = requestAnimationFrame(() => {
    browserAgentRenderFrame = null;
    if (m1dBrowserPaneOpen) render();
  });
}

window.demoCreator.browserAgent.onStateChanged(receiveBrowserAgentState);
void window.demoCreator.browserAgent.state().then(receiveBrowserAgentState).catch((error: unknown) => {
  console.error("Could not read browser agent state:", error);
});

type InlineBrowserOriginApproval = {
  request: BrowserOriginApprovalRequest;
  status: "pending" | "approved" | "blocked" | "open-myself" | "skipped";
};
const pendingBrowserOriginApprovals = new Map<string, () => void>();
const inlineBrowserOriginApprovals = new Map<string, InlineBrowserOriginApproval>();

function currentPackOriginApprovalScope(): string | null {
  if (packChatWorkspaceSnapshot) return `pack:${packChatWorkspaceSnapshot.workspaceId}`;
  if (packIntakeState) return `intake:${packIntakeState.intakeId}`;
  return null;
}

function clearInlineBrowserOriginApprovals(): void {
  for (const requestId of inlineBrowserOriginApprovals.keys()) {
    inlineBrowserOriginApprovals.delete(requestId);
    pendingBrowserOriginApprovals.delete(requestId);
    void window.demoCreator.browserAgent.resolveOriginApproval(requestId, {
      approved: false,
      reason: "ui-unavailable",
    }).catch(() => undefined);
  }
}

function queueInlineBrowserOriginApproval(
  request: BrowserOriginApprovalRequest,
): "added" | "duplicate" | "stale" {
  if (inlineBrowserOriginApprovals.has(request.requestId)) return "duplicate";
  if (request.packScopeKey !== currentPackOriginApprovalScope()) return "stale";
  inlineBrowserOriginApprovals.set(request.requestId, { request, status: "pending" });
  return "added";
}

window.demoCreator.browserAgent.onOriginApprovalRequested((request) => {
  const packOwned = "ownerKind" in request && request.ownerKind === "pack";
  if (packOwned) {
    const result = queueInlineBrowserOriginApproval(request);
    if (result === "duplicate") return;
    if (result === "stale") {
      void window.demoCreator.browserAgent.resolveOriginApproval(request.requestId, {
        approved: false,
        reason: "ui-unavailable",
      }).catch(() => undefined);
      return;
    }
    pendingBrowserOriginApprovals.set(request.requestId, () => {
      inlineBrowserOriginApprovals.delete(request.requestId);
      renderChatPanel();
    });
    renderChatPanel();
    requestAnimationFrame(() => {
      const card = chatHistory.querySelector<HTMLElement>(
        `[data-origin-approval="${CSS.escape(request.requestId)}"]`,
      );
      if (card) focusInlineBrowserOriginApproval(card);
    });
    return;
  }
  const dialog = document.createElement("dialog");
  dialog.className = "dialog";
  const titleId = `browser-origin-approval-title-${request.requestId}`;
  const descriptionId = `browser-origin-approval-desc-${request.requestId}`;
  dialog.setAttribute("aria-labelledby", titleId);
  dialog.setAttribute("aria-describedby", descriptionId);
  dialog.setAttribute("data-initial-focus-container", "");

  const isComponentAction = request.kind === "component-action" && Boolean(request.componentAction);
  const heading = document.createElement("div");
  heading.className = "dialog-heading";
  const title = document.createElement("h2");
  title.id = titleId;
  title.textContent = isComponentAction
    ? "Allow one browser input?"
    : "Allow browser access?";
  const description = document.createElement("p");
  description.id = descriptionId;
  if (isComponentAction && request.componentAction) {
    const action = request.componentAction;
    description.textContent =
      `Site: ${action.site}. Control: ${action.controlLabel}. ` +
      `Action: ${action.inputKind} (${action.action}). ${action.reason}`;
  } else {
    description.textContent =
      `The Pack agent wants to open ${request.origin} in the browser. ` +
      "The browser uses your Windows sign-in on sites that ask for it.";
  }
  heading.append(title, description);

  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  let resolved = false;
  const finish = (
    approved: boolean,
    reason: "denied" | "ui-unavailable" = "denied",
    choice?: "approve-once" | "open-myself" | "skip",
  ) => {
    if (resolved) return;
    resolved = true;
    pendingBrowserOriginApprovals.delete(request.requestId);
    host.close();
    host.remove();
    void window.demoCreator.browserAgent.resolveOriginApproval(
      request.requestId,
      choice ? { choice } : approved ? true : { approved: false, reason },
    );
  };
  if (isComponentAction) {
    const skip = document.createElement("button");
    skip.className = "button button-quiet";
    skip.type = "button";
    skip.textContent = "Skip";
    const openMyself = document.createElement("button");
    openMyself.className = "button button-quiet";
    openMyself.type = "button";
    openMyself.textContent = "Open it myself";
    const approveOnce = document.createElement("button");
    approveOnce.className = "button button-primary";
    approveOnce.type = "button";
    approveOnce.textContent = "Approve once";
    skip.addEventListener("click", () => finish(false, "denied", "skip"));
    openMyself.addEventListener("click", () => finish(false, "denied", "open-myself"));
    approveOnce.addEventListener("click", () => finish(true, "denied", "approve-once"));
    actions.append(skip, openMyself, approveOnce);
  } else {
    const deny = document.createElement("button");
    deny.className = "button button-quiet";
    deny.type = "button";
    deny.textContent = "Deny";
    const allow = document.createElement("button");
    allow.className = "button button-primary";
    allow.type = "button";
    allow.textContent = packScreen ? "Allow for this Pack" : "Allow once for this session";
    deny.addEventListener("click", () => finish(false, "denied"));
    allow.addEventListener("click", () => finish(true));
    actions.append(deny, allow);
  }

  dialog.append(heading, actions);
  document.body.append(dialog);
  let host: ReturnType<typeof fluentDialogFromElement>;
  try {
    host = fluentDialogFromElement(dialog);
  } catch {
    dialog.remove();
    void window.demoCreator.browserAgent.resolveOriginApproval(request.requestId, {
      approved: false,
      reason: "ui-unavailable",
    });
    return;
  }
  const cancelWithoutResolve = () => {
    if (resolved) return;
    resolved = true;
    pendingBrowserOriginApprovals.delete(request.requestId);
    host.close();
    host.remove();
  };
  pendingBrowserOriginApprovals.set(request.requestId, cancelWithoutResolve);
  m1dDialogs.guard(host, () => finish(false, "ui-unavailable"));
  host.addEventListener("close", () => finish(false, "ui-unavailable"));
  host.showModal();
});

function focusInlineBrowserOriginApproval(card: HTMLElement): void {
  card.scrollIntoView({ block: "nearest" });
  card.querySelector<HTMLButtonElement>("[data-origin-approval-allow]")?.focus({
    preventScroll: true,
  });
}

window.demoCreator.browserAgent.onOriginApprovalCancelled((requestId) => {
  inlineBrowserOriginApprovals.delete(requestId);
  const cancel = pendingBrowserOriginApprovals.get(requestId);
  pendingBrowserOriginApprovals.delete(requestId);
  cancel?.();
});

function renderInlineBrowserOriginApprovals(): HTMLElement[] {
  const cards: HTMLElement[] = [];
  for (const approval of inlineBrowserOriginApprovals.values()) {
    if (approval.request.packScopeKey !== currentPackOriginApprovalScope()) continue;
    const card = document.createElement("section");
    card.className = "pack-chat-origin-approval chat-card";
    card.dataset.originApproval = approval.request.requestId;
    card.setAttribute("role", "group");
    const isComponentAction = approval.request.kind === "component-action" &&
      Boolean(approval.request.componentAction);
    let host = approval.request.origin;
    try { host = new URL(approval.request.origin).host; } catch {}
    const heading = textElement(
      "h3",
      isComponentAction && approval.request.componentAction
        ? `Allow ${approval.request.componentAction.inputKind} on ${approval.request.componentAction.controlLabel}?`
        : `Allow access to ${host}?`,
    );
    heading.id = `origin-approval-${approval.request.requestId}`;
    card.setAttribute("aria-labelledby", heading.id);
    if (isComponentAction && approval.request.componentAction) {
      const action = approval.request.componentAction;
      card.append(
        heading,
        textElement(
          "p",
          `Site: ${action.site} · Control: ${action.controlLabel} · Action: ${action.inputKind} (${action.action}). ${action.reason}`,
          "chat-card-context",
        ),
      );
    } else {
      card.append(
        heading,
        textElement("p", `Allow Demo Creator to open ${approval.request.origin}, load its assets, and download files for this Pack.`, "chat-card-context"),
      );
    }
    const actions = document.createElement("div");
    actions.className = "chat-card-actions";
    if (approval.status === "pending") {
      if (isComponentAction) {
        const resolveChoice = (
          choice: "approve-once" | "open-myself" | "skip",
          nextStatus: InlineBrowserOriginApproval["status"],
        ) => {
          void window.demoCreator.browserAgent.resolveOriginApproval(
            approval.request.requestId,
            { choice },
          ).then(() => {
            approval.status = nextStatus;
            pendingBrowserOriginApprovals.delete(approval.request.requestId);
            renderChatPanel();
          }).catch(() => {
            approval.status = "pending";
            renderChatPanel();
          });
        };
        const approveOnce = button("Approve once", () => resolveChoice("approve-once", "approved"), {
          className: "button button-primary",
        });
        approveOnce.dataset.originApprovalAllow = "";
        actions.append(
          approveOnce,
          button("Open it myself", () => resolveChoice("open-myself", "open-myself"), {
            className: "button button-quiet",
          }),
          button("Skip", () => resolveChoice("skip", "skipped"), {
            className: "button button-quiet",
          }),
        );
      } else {
        const allow = button("Allow for this Pack", () => {
            void window.demoCreator.browserAgent.resolveOriginApproval(
              approval.request.requestId,
              { approved: true },
            ).then(() => {
              approval.status = "approved";
              pendingBrowserOriginApprovals.delete(approval.request.requestId);
              renderChatPanel();
                }).catch(() => {
                  approval.status = "pending";
                  renderChatPanel();
                });
          }, { className: "button button-primary" });
        allow.dataset.originApprovalAllow = "";
        actions.append(
          allow,
          button("Do not allow", () => {
            void window.demoCreator.browserAgent.resolveOriginApproval(
              approval.request.requestId,
              { approved: false, reason: "denied" },
            ).then(() => {
              approval.status = "blocked";
              pendingBrowserOriginApprovals.delete(approval.request.requestId);
              renderChatPanel();
            }).catch(() => {
              approval.status = "pending";
              renderChatPanel();
            });
          }, { className: "button button-quiet" }),
        );
      }
    } else {
      const outcomeText = approval.status === "approved"
        ? (isComponentAction ? "Approved once" : "Approved for this Pack")
        : approval.status === "open-myself"
          ? "Opening manually — open the state, select Share again, and request a new capture."
          : approval.status === "skipped"
            ? "Skipped"
            : "Blocked";
      actions.append(textElement("p", outcomeText, "chat-message-outcome"));
    }
    card.append(actions);
    cards.push(card);
  }
  return cards;
}

window.demoCreator.referenceBrowser.onStateChangedV3(receiveM1dReferenceBrowserState);
window.demoCreator.onPackIntakeChanged((state) => {
  if (!packScreen || packIntakeState?.intakeId !== state.intakeId ||
      state.revision < packIntakeState.revision) return;
  packIntakeState = state;
  disposePackCreator?.refresh();
  render();
});

function receiveM1dReferenceBrowserState(state: ReferenceBrowserStateV3): void {
  const previous = m1dReferenceBrowserState;
  const agentOpenedCurrentBrowser = state.kind === "ready" &&
    state.browserId === m1dBrowserAgentState.browserId &&
    m1dBrowserAgentState.sharing && Boolean(m1dBrowserAgentState.action);
  if (state.kind === "ready" && state.active === false) {
    if (previous && previous.browserId === state.browserId &&
        state.ownerGeneration === previous.ownerGeneration &&
        state.navigationGeneration >= previous.navigationGeneration &&
        state.pageRevision >= previous.pageRevision &&
        state.controlEpoch >= previous.controlEpoch &&
        state.overlayEpoch >= previous.overlayEpoch) {
      m1dReferenceBrowserState = state;
      updateM1dReferenceBrowserPanel();
    }
    return;
  }
  if (agentOpenedCurrentBrowser) {
    showAgentBrowserCanvasWhenActive();
  }
  const switchedActiveBrowser = state.kind === "ready" &&
    (!previous || state.browserId !== previous.browserId);
  if (switchedActiveBrowser &&
      (!previous || state.ownerGeneration >= previous.ownerGeneration)) {
    if (typeof clearM1dViewportMenuSnapshot === "function") clearM1dViewportMenuSnapshot();
    if (previous) {
      clearM1dPageData();
    }
    m1dReferenceBrowserState = state;
    m1dBrowserPaneOpen = true;
    beginCanvasAutoFollowTurn();
    if (!activeCanvasTurnId() || !canvasAutoFollowSuppressed ||
        m1dBrowserAgentState.action?.requiresVisibleBrowser) {
      m1dBrowserTabActive = true;
    }
    m1dAddressValue = state.address ?? "";
    if (typeof m1dBrowserAgentState !== "undefined" &&
        m1dBrowserAgentState.error && !m1dBrowserAgentState.sharing) {
      m1dBrowserAgentState = { ...m1dBrowserAgentState, error: null };
    }
    m1dBrowserCleanup.activate(state.browserId);
    if (!m1dInitializedViewports.has(state.browserId) &&
        !m1dBrowserAgentState.viewport) {
      m1dInitializedViewports.add(state.browserId);
      void window.demoCreator.browserAgent.selectViewport(
        browserViewportPresets[0].id,
      ).then(receiveBrowserAgentState).catch((error: unknown) => {
        m1dInitializedViewports.delete(state.browserId);
        m1dBrowserNotice = rendererErrorText(error);
        updateM1dReferenceBrowserPanel();
      });
    }
    render();
    requestAnimationFrame(() => { void layoutM1dReferenceBrowser(); });
    return;
  }
  if (!previous || state.browserId !== previous.browserId ||
      state.ownerGeneration !== previous.ownerGeneration ||
      state.navigationGeneration < previous.navigationGeneration ||
      state.pageRevision < previous.pageRevision ||
      state.controlEpoch < previous.controlEpoch ||
      state.overlayEpoch < previous.overlayEpoch) {
    return;
  }
  const pageChanged = state.navigationGeneration !== previous.navigationGeneration ||
    state.pageRevision !== previous.pageRevision ||
    state.connection?.connectionRevision !== previous.connection?.connectionRevision;
  const authorityChanged = state.connection?.connectionRevision !== previous.connection?.connectionRevision;
  const popupChanged = state.popupStatus !== previous.popupStatus ||
    state.popupGeneration !== previous.popupGeneration;
  const visibilityChanged = state.kind === "ready" && previous.kind === "ready" &&
    (state.visible !== previous.visible || state.overlayHidden !== previous.overlayHidden);
  const startedLoading = state.kind === "ready" &&
    state.navigationStatus === "loading" &&
    (previous.kind !== "ready" || previous.navigationStatus !== "loading");
  m1dReferenceBrowserState = state;
  if (state.kind === "ready" && state.navigationStatus === "loaded" && state.address) {
    m1dAddressValue = state.address;
  }
  if (state.kind === "stopped" || pageChanged || startedLoading) {
    if (typeof clearM1dViewportMenuSnapshot === "function") clearM1dViewportMenuSnapshot();
  }
  if (state.kind === "stopped" || authorityChanged) {
    clearM1dPageData();
  }
  if (state.kind === "stopped") {
    m1dBrowserCleanup.remember(state.browserId);
    updateM1dCleanupButton();
    m1dBrowserNotice = "The reference browser stopped. Open it again to continue.";
  } else if (state.navigationStatus !== previous.navigationStatus ||
      state.navigationGeneration !== previous.navigationGeneration) {
    m1dBrowserNotice = navigationNotice(state) ?? m1dBrowserNotice;
  }
  if (state.popupNotice === "limit") {
    m1dBrowserNotice = "Only one sign-in window can be open at a time.";
  } else if (state.popupNotice === "failed") {
    m1dBrowserNotice = "The sign-in window could not open or load. Try again.";
  }
  if (state.kind === "stopped" || pageChanged || authorityChanged || popupChanged ||
      (startedLoading && typeof m1dViewportMenuOverlayTokens !== "undefined" &&
        m1dViewportMenuOverlayTokens.size > 0) ||
      (visibilityChanged && (typeof m1dViewportMenuOverlayTokens === "undefined" ||
        m1dViewportMenuOverlayTokens.size === 0)) ||
      switchedActiveBrowser) render();
  else updateM1dReferenceBrowserPanel();
}
window.demoCreator.referenceBrowser.onPageEvidenceStateChanged((event) => {
  if (event.requestId !== m1dPageEvidence?.requestId) return;
  if (event.state === "stale" || event.state === "cancelled") {
    clearM1dPageData();
    m1dBrowserNotice = "The page changed. Read and review it again.";
  } else if (m1dPageReview && event.reviewId === m1dPageReview.reviewId && !event.maySend) {
    m1dPageReview = { ...m1dPageReview, maySend: false };
    if (event.state === "failed") m1dBrowserNotice = "The reviewed-page request failed. Review it again before sending.";
  }
  render();
});
window.addEventListener("resize", () => { void layoutM1dReferenceBrowser(); });
content.addEventListener("scroll", () => { void layoutM1dReferenceBrowser(); });
new ResizeObserver(() => { void layoutM1dReferenceBrowser(); }).observe(content);
new ResizeObserver(() => { void layoutM1dReferenceBrowser(); }).observe(canvasHost);
let chatFailure: { messageId: string; requestId: string; retry(): Promise<void> } | null = null;
let chatStream: {
  requestId: string;
  sequence: number;
  text: string;
  terminal: boolean;
  incomplete: boolean;
  messageId: string;
  node: HTMLElement;
  body: HTMLElement;
  activityState: PackChatActivityState | null;
  activityWidget: ChatActivityWidget | null;
} | null = null;
let visibleChatMentionOptions: FluentMentionOption[] = [];
let activeChatMentionValue = "";
let projectAutosaveState: AutosaveState = {
  status: "saved", savedAt: null, error: null, version: null,
  pending: false, canUndo: false, canRedo: false
};
let reviewCopyInFlight = false;
let reviewCopyStatus: { projectId: string; editionId: string; message: string } | null = null;
let projectHistoryMenu: HTMLElement | null = null;
let autosaveQueue: Promise<void> = Promise.resolve();
let autosaveQueued = 0;
let lastQueuedFingerprint = "";
let copilotReady = false;
let copilotStatusMessage = "Copilot status: Not checked.";
let copilotStatusIsError = false;
let checkingCopilot = false;
let copilotAccountIdentity: CopilotStatus["account"] | undefined;
let copilotUsage: CopilotUsageSnapshot = {
  state: "unknown",
  message: "Copilot usage: Not checked.",
  buckets: [],
  generation: 0,
  accountEpoch: 0,
  source: "none"
};
let copilotUsageGeneration = 0;
let copilotUsageAccountEpoch = 0;
let copilotUsageRequestGeneration = 0;
let copilotUsageRefreshing = false;
let copilotUsageRefreshError = "";
let modelChoices: ModelChoice[] = [];
let selectedModelId = "";
let selectedReasoningEffort = "";
let savedChatModelPreference: ChatModelPreference | null = null;
let chatModelPreferenceLoadPromise: Promise<boolean> | undefined;
let chatModelSelectionExplicit = false;
let chatModelSelectionRestored = false;
let chatModelSaveGeneration = 0;
let chatModelSavePromise: Promise<boolean> | undefined;
let projectConflict = false;
let generating = false;
let saving = false;
let projectTransitioning = false;
let resourceBusy = false;
let resourceEnriching = false;
let resourceRefreshingMetadata = false;
let resourceEnrichmentFailed = false;
let resourceTargetState: "idle" | "unsupported" | "error" = "idle";
let previewDialogGeneration = 0;
let resourcePolicy: ProjectSettingsState | null = null;
let resourcePolicyPath = "";
let resourcePolicyError = "";
let resourceNotice = "";
let resourceIntakeDraft = "";
let projectPackInspections: ProjectPackDependencyInspection[] = [];
let projectPackChoices: Awaited<ReturnType<typeof window.demoCreator.listAcceptedPacks>> = [];
let projectPackLoading = false;
let projectPackBusy = false;
let projectPackError = "";
let projectPackGeneration = 0;
let projectPackLoadedVersion = "";
let resourceFocusGeneration = 0;
document.addEventListener("focusin", () => { resourceFocusGeneration++; });
let imageMarkupOpen = false;
let imageMarkupViewerInstance = 0;
const referencePreviews = new Map<string, Promise<ResourcePreview>>();
let resourceBatch: ResourceBatch | null = null;
let resourceDetails: ResourceRequestDetails | null = null;
const selectedResourceContent = new Set<string>();
let activeSave: Promise<unknown> | null = null;
let closeRequestActive = false;
let chatState: ChatUiState | null = null;
const sdkCanvasAvailability = new Map<string, {
  status: "opening" | "available" | "unavailable";
  ownerEpoch: number;
}>();
const sdkCanvasEpochs = new Map<string, number>();
let chatRequestDetails: ChatRequestDetails | null = null;
let chatBatchRequestDetails: ChatBatchRequestDetails | null = null;
let chatCandidate: ChatCandidate | null = null;
let chatAppliedChange: { projectId: string; editionId: string; changes: StoryDiffEntry[] } | null = null;
let chatBatchCandidate: ChatBatchCandidate | null = null;
let chatBatchAppliedChange: {
  projectId: string;
  editions: Array<{ editionId: string; changes: StoryDiffEntry[] }>;
} | null = null;
let chatEditorDiffIndex = 0;
let chatUndoId: string | null = null;
let chatBatchUndoId: string | null = null;
let chatBusy = false;
let chatRequestActive = false;
let chatRequestGeneration = 0;
let activeChatMessageId = "";
let chatCommandPickerDismissed = false;
let chatCommandActiveIndex = 0;
let packChatExecutionMode: PackChatExecutionMode = "interactive";
let directorExecutionMode: PackChatExecutionMode = "interactive";
let storyChatExecutionMode: ChatExecutionMode = "interactive";
let packBrowserAllSitesEnabled = false;
let packBrowserAllSitesBusy = false;
let packBrowserAllSitesError: string | null = null;
let chatRequestDispatched = false;
let chatTranscriptQuiet = false;
let metadataNeedsRetry = false;
let metadataSavePendingCount = 0;
let newChatResetPending = false;
let metadataSaveQueue: Promise<void> = Promise.resolve();
let canvasReturnFocusId = "";
const canvasOpeners = new Map<string, string>();
let chatSelectedEditionId = "";
let chatSessionScopeOverride: string[] | null = null;
let currentChatSessionId = "";
const chatRenderedMessageNodes = new Map<string, { node: HTMLElement; signature: string }>();
const chatCompletedActivity = new Map<string, {
  state: PackChatActivityState;
  widget: ChatActivityWidget;
}>();
const chatProposalHistory = new Map<string, ChatCandidate | ChatBatchCandidate>();
let welcomeChatState: WelcomeChatState = defaultWelcomeChatState();
let welcomeChatContextId = "";
let welcomeChatLoading = true;
let welcomeChatLoadError = "";
let welcomeChatLoadGeneration = 0;
let welcomeChatLoadPromise: Promise<void> = Promise.resolve();
let welcomeRequestActive = false;
let welcomeStopping = false;
let welcomeRequestGeneration = 0;
let activeWelcomeRequest: {
  contextId: string;
  generation: number;
  messageId: string;
  requestId?: string;
  cancelSent?: boolean;
} | null = null;
let welcomeProposal: {
  creationIntentId: string;
  messageId: string;
  reviewing: boolean;
  fromSaved?: boolean;
  surface?: A2UIWelcomeSurface;
} | null = null;
let welcomeProjectFieldErrors: { name: string; description: string } = {
  name: "",
  description: ""
};
let welcomeSetupSubmissionInFlight = false;
let welcomeSetupContinuationInFlight = false;
let welcomeSetupReviewExitInFlight = false;
let welcomeRequestDetails: WelcomeChatRequestDetails | null = null;
let welcomeChatStream: {
  requestId: string;
  contextId: string;
  sequence: number;
  text: string;
  terminal: boolean;
  activity: PackChatActivityState;
  generation: number;
  node: HTMLElement;
  body: HTMLElement;
  widget: ChatActivityWidget | null;
} | null = null;
const welcomeCompletedActivity = new Map<string, {
  state: PackChatActivityState;
  widget: ChatActivityWidget;
}>();
const welcomeRenderedMessageNodes = new Map<string, { node: HTMLElement; signature: string }>();
let welcomeMetadataNeedsRetry = false;
let chatMetadataRestoreFailure = false;
let welcomeSaveQueue: Promise<void> = Promise.resolve();
let welcomeSaveTimer: ReturnType<typeof setTimeout> | null = null;
type ChatMention =
  | { kind: "edition"; editionId: string; label: string; start: number; end: number }
  | { kind: "reference"; referenceId: string; label: string; start: number; end: number }
  | {
      kind: "browser";
      browserId: string;
      ownerGeneration: number;
      navigationGeneration: number;
      pageRevision: number;
      address: string;
      label: string;
      start: number;
      end: number;
    }
  | {
      kind: "pack";
      packId: string;
      version: string;
      contentHash: string;
      packName: string;
      label: string;
      start: number;
      end: number;
    };
const chatMentions: ChatMention[] = [];
let packMentionChoices: Array<{
  packId: string; version: string; contentHash: string; name: string; iconCount: number;
}> = [];
let packMentionChoicesLoaded = false;
let voiceMentionState: {
  projectId: string | null;
  contextId: string;
  order: ChatMention[];
  suspended: Array<{ mention: ChatMention; startOffset: number; endOffset: number }>;
} | null = null;
let voiceTextEdit: { kind: "live" | "restore"; start: number } | null = null;
let mentionInsertionRange: { start: number; end: number } | null = null;
let changesFilter = "";
const editionReviewExpanded = new Set<string>();
let projectsPanelCollapsed = false;
let canvasPanelCollapsed = false;
let chatPanelCollapsed = false;
let maximizedPanel: "canvas" | "chat" | undefined;
let panelLayoutBeforeMaximize: { projects: boolean; canvas: boolean; chat: boolean } | undefined;
const panelFocus = new Map<string, HTMLElement>();
let projectsPanelWidth = 260;
let projectsPanelHeight = 112;
let chatPanelWidth = 480;
let chatPanelHeight = 320;
let recentProjects: RecentProject[] = [];
let recentProjectsLoading = true;
let recentProjectsError: string | null = null;
let settingsProjectFilePath: string | null = null;
let settingsProjectState: ProjectSettingsState | null = null;
let settingsProjectError = "";
let settingsWorkBusy = false;
let settingsSearchQuery = "";
let voiceSetupStatusGeneration = 0;
let localVoiceModelInstalled: boolean | null = null;
let voiceModelDownloadPending = false;
let voicePreferences: VoicePreferences = {
  ...defaultVoicePreferences,
  shortcut: { ...defaultVoicePreferences.shortcut }
};
let voiceShortcutRecording = false;
let voiceShortcutHeld = false;
let voiceDeviceNote = "";
let voiceMicrophoneTestPending = false;
let voiceInputDevices: MediaDeviceInfo[] = [];
let voicePreferencesSaveGeneration = 0;
let voiceModelInstallPending = false;
let voiceModelInstallMessage = "";
let pendingDeletePlan: ProjectDeletePlan | null = null;
let pendingDeletePath: string | null = null;
let pendingMigrationConfirmationId: string | null = null;
let pendingDefaultEditionRemoval: string | null = null;
let pendingDeleteAction: "delete" | "migration" = "delete";

function mustGet<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`The app view is missing ${selector}.`);
  }
  return element;
}

function mustGetFluentDropdown(selector: string): FluentDropdownElement {
  const dropdown = mustGet<HTMLElement>(selector).closest<FluentDropdownElement>(".fluent-dropdown-host");
  if (!dropdown) {
    throw new Error(`The app view is missing a Fluent dropdown for ${selector}.`);
  }
  return dropdown;
}

function bindFluentControl<T extends HTMLElement>(wrapper: HTMLElement, control: T): T {
  const nativeSetAttribute = wrapper.setAttribute.bind(wrapper);
  const forwardedProperties = ["placeholder", "maxLength", "name", "required", "readOnly"];
  if (control instanceof HTMLInputElement) {
    forwardedProperties.push("type", "autoComplete");
  } else if (control instanceof HTMLTextAreaElement) {
    forwardedProperties.push("rows");
  }
  const controlAttributes = new Set([
    "aria-label",
    "aria-describedby",
    "autocomplete",
    "disabled",
    "id",
    "maxlength",
    "name",
    "placeholder",
    "readonly",
    "required",
    "rows",
    "type"
  ]);
  Object.defineProperties(wrapper, {
    id: {
      configurable: true,
      get: () => control.id,
      set: (value: string) => {
        control.id = value;
      }
    },
    className: {
      configurable: true,
      get: () => control.className,
      set: (value: string) => {
        control.className = value;
      }
    },
    value: {
      configurable: true,
      get: () => (control as unknown as HTMLInputElement | HTMLTextAreaElement).value,
      set: (value: string) => {
        (control as unknown as HTMLInputElement | HTMLTextAreaElement).value = value;
      }
    },
    disabled: {
      configurable: true,
      get: () => (control as unknown as HTMLInputElement | HTMLTextAreaElement).disabled,
      set: (value: boolean) => {
        (control as unknown as HTMLInputElement | HTMLTextAreaElement).disabled = value;
      }
    },
    ...Object.fromEntries(forwardedProperties.map((property) => [
      property,
      {
        configurable: true,
        get: () => Reflect.get(control, property),
        set: (value: unknown) => Reflect.set(control, property, value)
      }
    ])),
    focus: {
      configurable: true,
      value: () => control.focus()
    },
    setAttribute: {
      configurable: true,
      value: (name: string, value: string) => {
        if (controlAttributes.has(name.toLowerCase())) {
          control.setAttribute(name, value);
        } else {
          nativeSetAttribute(name, value);
        }
      }
    }
  });
  return wrapper as T;
}

function upgradeStaticControls(container: HTMLElement): void {
  const dialogs = Array.from(container.querySelectorAll<HTMLDialogElement>("dialog"));
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
  const inputs = Array.from(container.querySelectorAll<HTMLInputElement>("input"));
  const textareas = Array.from(container.querySelectorAll<HTMLTextAreaElement>("textarea"));
  const selects = Array.from(container.querySelectorAll<HTMLSelectElement>("select"));
  const labels = Array.from(container.querySelectorAll<HTMLLabelElement>("label.field, label.chat-toolbar-control"));
  for (const original of dialogs) {
    upgradeStaticControls(original);
    fluentDialogFromElement(original);
  }
  const iconById: Record<string, FluentIconName> = {
    "new-project-button": "add",
    "open-project-button": "folder",
    "workspace-picker-close": "dismiss",
    "retry-imported-project-button": "folder",
    "retry-imported-pack-button": "folder",
    "reload-project-button": "sync",
    "window-minimize": "subtract",
    "window-maximize": "maximize",
    "window-close": "dismiss",
    "browser-safety-close": "dismiss",
    "close-settings": "dismiss",
    "chat-context-button": "add",
    "chat-mention-action": "link",
    "chat-references-action": "folder",
    "generate-description-draft": "edit",
    "chat-microphone": "microphone",
    "chat-voice-cancel": "dismiss",
    "chat-voice-insert": "check",
    "chat-voice-discard": "dismiss",
    "settings-local-voice-retry": "sync",
    "settings-local-voice-install-zip": "document",
    "settings-local-voice-install-folder": "folder",
    "settings-local-voice-install-cancel": "dismiss",
    "chat-send": "send",
    "toggle-sidebar": "panel-left",
    "collapse-canvas": "panel-left-contract",
    "close-canvas": "dismiss",
    "collapse-chat": "panel-right-contract",
    "show-canvas": "panel-left-expand",
    "show-chat": "panel-right-expand",
    "maximize-canvas": "panel-maximize",
    "maximize-chat": "panel-maximize"
  };
  for (const original of buttons) {
    // The Fluent button keeps only text, so buttons with live child elements stay native.
    if (!original.isConnected || original.hasAttribute("data-native-button")) {
      continue;
    }
    const className = original.className;
    const appearance = className.includes("button-primary")
      ? "primary"
      : className.includes("button-quiet")
        ? "secondary"
        : "subtle";
    const props: Record<string, unknown> = {
      className,
      type: original.type,
      disabled: original.disabled,
      hidden: original.hidden,
      appearance,
      ...(iconById[original.id] ? { size: "small" } : {}),
      ...(original.id === "chat-send" ? { shape: "circular" } : {}),
      ...(className.includes("window-control") || className.includes("settings-close")
        ? { size: "small" }
        : {})
    };
    for (const attribute of Array.from(original.attributes)) {
      const name = attribute.name === "tabindex"
        ? "tabIndex"
        : attribute.name;
      if (name === "class" || name === "type" || name === "disabled") {
        continue;
      }
      if (name === "id" || name === "title" || name === "role" ||
          name.startsWith("aria-") || name.startsWith("data-")) {
        props[name] = attribute.value;
      }
    }
    const showLabel = original.id === "new-project-button" ||
      original.id === "open-project-button" || className.includes("composer-menu-action");
    const replacement = fluentButton(
      iconById[original.id] && !showLabel ? "" : original.textContent?.trim() ?? "",
      props,
      iconById[original.id]
    );
    const toolbarGridClass = original.id === "chat-microphone"
      ? "chat-toolbar-microphone-grid-item"
      : original.id === "chat-send"
        ? "chat-toolbar-send-grid-item"
        : undefined;
    if (toolbarGridClass) {
      replacement.querySelector<HTMLElement>(".fui-FluentProvider")?.classList.add(toolbarGridClass);
    }
    original.replaceWith(replacement);
  }

  for (const original of inputs) {
    if (!original.isConnected) {
      continue;
    }
    const props: Record<string, unknown> = {
      type: original.type,
      value: original.value,
      ...(original.id ? { id: original.id } : {}),
      ...(original.name ? { name: original.name } : {}),
      ...(original.required ? { required: true } : {}),
      ...(original.maxLength >= 0 ? { maxLength: original.maxLength } : {}),
      ...(original.autocomplete ? { autoComplete: original.autocomplete } : {}),
      ...(original.placeholder ? { placeholder: original.placeholder } : {}),
      ...(original.disabled ? { disabled: true } : {}),
      ...(original.readOnly ? { readOnly: true } : {})
    };
    for (const attribute of Array.from(original.attributes)) {
      if (attribute.name.startsWith("aria-")) {
        props[attribute.name] = attribute.value;
      }
    }
    const replacement = fluentInput(props);
    const control = replacement.querySelector<HTMLInputElement>("input");
    if (!control) {
      throw new Error("Fluent UI did not render an input control.");
    }
    bindFluentControl(replacement, control);
    original.replaceWith(replacement);
  }

  for (const original of textareas) {
    if (!original.isConnected) {
      continue;
    }
    const props: Record<string, unknown> = {
      rows: original.rows,
      value: original.value,
      ...(original.id ? { id: original.id } : {}),
      ...(original.name ? { name: original.name } : {}),
      ...(original.required ? { required: true } : {}),
      ...(original.maxLength >= 0 ? { maxLength: original.maxLength } : {}),
      ...(original.placeholder ? { placeholder: original.placeholder } : {}),
      ...(original.disabled ? { disabled: true } : {}),
      ...(original.readOnly ? { readOnly: true } : {})
    };
    for (const attribute of Array.from(original.attributes)) {
      if (attribute.name.startsWith("aria-")) {
        props[attribute.name] = attribute.value;
      }
    }
    const replacement = fluentTextarea(props);
    const control = replacement.querySelector<HTMLTextAreaElement>("textarea");
    if (!control) {
      throw new Error("Fluent UI did not render a text area.");
    }
    bindFluentControl(replacement, control);
    original.replaceWith(replacement);
  }

  for (const original of selects) {
    if (!original.isConnected) {
      continue;
    }
    const choices = Array.from(original.options).map((option) => ({
      value: option.value,
      label: option.textContent ?? "",
      disabled: option.disabled
    }));
    const replacement = createFluentDropdown(
      choices,
      original.value,
      () => undefined,
      original.getAttribute("aria-label") ?? "",
      original.id === "chat-model"
    );
    replacement.id = original.id;
    replacement.disabled = original.disabled;
    original.replaceWith(replacement);
  }

  for (const label of labels) {
    if (!label.isConnected) {
      continue;
    }
    const control = label.querySelector<HTMLElement>(".fluent-dropdown-host") ??
      Array.from(label.querySelectorAll<HTMLElement>(".fluent-react-root"))
        .find((host) => host.querySelector(".fui-Input, .fui-Textarea"));
    const caption = label.querySelector<HTMLElement>(":scope > span:not(.fui-Input):not(.fui-Textarea)");
    if (!control || !caption) {
      continue;
    }
    const hint = label.querySelector<HTMLElement>(":scope > small")?.textContent ?? undefined;
    const field = fluentField(caption.textContent ?? "", control, hint);
    if (caption.classList.contains("visually-hidden")) {
      field.querySelector<HTMLElement>(".fui-Field__label")?.classList.add("visually-hidden");
    }
    field.classList.add(...Array.from(label.classList).filter((name) => name !== "field"));
    const toolbarGridClass = label.classList.contains("chat-mode-control")
      ? "chat-toolbar-mode-grid-item"
      : label.classList.contains("chat-model-control")
        ? "chat-toolbar-model-grid-item"
        : label.classList.contains("chat-effort-control")
          ? "chat-toolbar-effort-grid-item"
          : undefined;
    if (toolbarGridClass) {
      field.querySelector<HTMLElement>(".fui-FluentProvider")?.classList.add(toolbarGridClass);
    }
    for (const attribute of Array.from(label.attributes)) {
      if (attribute.name !== "class" && attribute.name !== "for") {
        field.setAttribute(attribute.name, attribute.value);
      }
    }
    label.replaceWith(field);
  }

  const settingsIcon = Array.from(container.querySelectorAll<HTMLElement>(".settings-nav .nav-icon"))
    .find((icon) => !icon.closest(".fui-DialogSurface"));
  if (settingsIcon) {
    settingsIcon.replaceChildren(fluentIcon("settings"));
  }
}

function newId(): string {
  return crypto.randomUUID();
}

function isDirty(): boolean {
  return project !== null && JSON.stringify(project) !== savedFingerprint;
}

function createReviewScriptPayload(project: DemoProject, edition: Edition): ReviewScriptPayload {
  return {
    projectName: project.name,
    editionName: edition.name,
    cues: edition.story.cues.map((cue) => ({
      narration: cue.narration,
      actions: cue.actions.map((action) => ({
        kind: action.kind,
        summary: action.summary,
        ...(action.target !== undefined ? { target: action.target } : {})
      }))
    }))
  };
}

function updateReviewCopyControls(): void {
  const copyButton = content.querySelector<HTMLButtonElement>("#copy-review-button");
  const status = content.querySelector<HTMLElement>("#copy-review-status");
  const editionId = copyButton?.dataset.editionId;
  const activeProject = project;
  const edition = activeProject?.editions.find((item) => item.id === editionId);
  if (!copyButton || !status || !activeProject || !edition) return;

  const busy = isWorkspaceBusy();
  const actionFormOpen = Boolean(actionFormDraft);
  copyButton.disabled = edition.story.cues.length === 0 || busy || reviewCopyInFlight || actionFormOpen;
  const messages = [];
  if (reviewCopyInFlight) {
    messages.push("Copying script…");
  } else if (reviewCopyStatus?.projectId === activeProject.id &&
      reviewCopyStatus.editionId === edition.id) {
    messages.push(reviewCopyStatus.message);
  }
  if (edition.story.cues.length === 0) messages.push("Add a cue to copy the script.");
  if (actionFormOpen) messages.push("Save or cancel the open action before copying the script.");
  if (busy) messages.push("Wait for the current operation to finish.");
  status.textContent = messages.join(" ");
  status.hidden = messages.length === 0;
  status.classList.toggle(
    "copy-review-status-error",
    reviewCopyStatus?.projectId === activeProject.id &&
      reviewCopyStatus.editionId === edition.id &&
      reviewCopyStatus.message.startsWith("Could not copy")
  );
}

async function copyActiveScriptForReview(edition: Edition): Promise<void> {
  const activeProject = project;
  if (!activeProject || reviewCopyInFlight || edition.story.cues.length === 0 ||
      isWorkspaceBusy() || actionFormDraft) return;

  const payload = createReviewScriptPayload(activeProject, edition);
  const editsMayBeUnsaved = isDirty() ||
    autosaveQueued > 0 ||
    projectAutosaveState.pending ||
    projectAutosaveState.status !== "saved";
  const projectId = activeProject.id;
  reviewCopyInFlight = true;
  reviewCopyStatus = { projectId, editionId: edition.id, message: "Copying script…" };
  updateReviewCopyControls();

  try {
    const result = await window.demoCreator.copyReviewScript(payload);
    if (result.kind !== "formatted" && result.kind !== "plain") {
      throw new Error("The clipboard response is invalid.");
    }
    const message = result.kind === "plain"
      ? "Script copied as plain text for review."
      : "Script copied for review.";
    reviewCopyStatus = {
      projectId,
      editionId: edition.id,
      message: editsMayBeUnsaved ? `${message} Some project edits are not saved.` : message
    };
  } catch {
    reviewCopyStatus = {
      projectId,
      editionId: edition.id,
      message: "Could not copy the script. Try again."
    };
  } finally {
    reviewCopyInFlight = false;
    updateReviewCopyControls();
  }
}

function setNotice(text: string, isError = false): void {
  notice.replaceChildren();
  notice.textContent = rendererErrorText(text, "");
  notice.classList.toggle("notice-error", isError);
}

function updateHeader(): void {
  projectLabel.textContent = project?.name ?? "No project open";
  saveState.textContent = project
    ? projectAutosaveState.status === "error"
      ? `Couldn't save. ${projectAutosaveState.error || "The project could not be saved."}`
      : projectAutosaveState.pending || autosaveQueued > 0 || isDirty() ? "Saving…"
      : projectAutosaveState.savedAt ? `Saved at ${new Date(projectAutosaveState.savedAt).toLocaleTimeString()}` : "Saved"
    : "";
  saveState.classList.toggle("save-state-dirty", projectAutosaveState.status === "error");
  const saveDetail = projectAutosaveState.status === "error"
    ? `Couldn't save. ${projectAutosaveState.error || "The project could not be saved."}`
    : saveState.textContent ?? "";
  saveState.setAttribute("aria-label", saveDetail);
  saveState.title = saveDetail;
  mustGet<HTMLButtonElement>("#retry-project-save").hidden =
    !project || projectAutosaveState.status !== "error";
  const historyActions = [
    { label: "Undo", disabled: !projectAutosaveState.canUndo || isWorkspaceBusy(), onClick: () => run(() => changeProjectHistory("undo")) },
    { label: "Redo", disabled: !projectAutosaveState.canRedo || isWorkspaceBusy(), onClick: () => run(() => changeProjectHistory("redo")) }
  ];
  if (projectHistoryMenu) {
    updateFluentDocumentMenu(projectHistoryMenu, historyActions);
  } else {
    projectHistoryMenu = fluentDocumentMenu("Project actions", historyActions);
    mustGet<HTMLElement>("#project-history-menu").replaceChildren(projectHistoryMenu);
  }
  const workspaceBusy = isWorkspaceBusy();
  reloadButton.classList.toggle("hidden", !projectConflict && projectAutosaveState.status !== "error");
  const newProjectButton = sidebar.querySelector<HTMLButtonElement>("#new-project-button");
  if (newProjectButton) {
    updateFluentButton(newProjectButton, { disabled: workspaceBusy });
  }
  updateFluentButton(mustGet<HTMLButtonElement>("#open-project-button"), { disabled: workspaceBusy });
  const retryImport = mustGet<HTMLButtonElement>("#retry-imported-project-button");
  retryImport.hidden = importedProjectRetry === null;
  updateFluentButton(retryImport, { disabled: workspaceBusy });
  const retryPackImport = mustGet<HTMLButtonElement>("#retry-imported-pack-button");
  retryPackImport.hidden = importedPackRetry === null;
  updateFluentButton(retryPackImport, { disabled: workspaceBusy });
  const sidebarNewPack = sidebar.querySelector<HTMLButtonElement>("#new-pack-sidebar-button");
  if (sidebarNewPack) updateFluentButton(sidebarNewPack, { disabled: workspaceBusy || packBusy });
  updateFluentButton(reloadButton, { disabled: workspaceBusy });
  updateFluentButton(checkCopilotButton, { disabled: checkingCopilot });
  const back = mustGet<HTMLButtonElement>("#workspace-back");
  back.hidden = false;
  updateFluentButton(back, {
    icon: "arrow-left",
    disabled: isWorkspaceBusy() || directorHistory.length === 0,
    ariaLabel: "Back",
    tooltip: directorHistory.length ? "Back to the previous Chief Director view" : "Back",
  });
  for (const action of Array.from(document.querySelectorAll<HTMLButtonElement>("button.description-draft-action"))) {
    updateFluentButton(action, { disabled: Boolean(descriptionDraftDisabledReason()) });
  }
  for (const reason of Array.from(document.querySelectorAll<HTMLElement>(".fluent-react-root.description-draft-reason"))) {
    reason.textContent = descriptionDraftDisabledReason() || "Sends only the saved project description.";
  }
  updateReviewCopyControls();
  lockWorkspace();
}

function isWorkspaceBusy(): boolean {
  return saving || generating || chatBusy || welcomeRequestActive || welcomeStopping ||
    resourceBusy || projectPackBusy || projectTransitioning || imageMarkupOpen;
}

function lockWorkspace(): void {
  const locked = isWorkspaceBusy();
  sidebar.inert = locked;
  workspaceBody.inert = saving || generating || projectTransitioning;
  chatPanel.inert = locked && !chatRequestActive && !welcomeRequestActive;
  content.inert = locked && !resourceEnriching && !resourceBusy;
  workspaceBody.setAttribute("aria-busy", String(locked));
  chatPanel.setAttribute("aria-busy", String(locked));
}

function updateWindowMaximized(maximized: boolean): void {
  const control = mustGet<HTMLButtonElement>("#window-maximize");
  updateFluentButton(control, {
    ariaLabel: maximized ? "Restore window" : "Maximize window",
    tooltip: maximized ? "Restore" : "Maximize",
    icon: maximized ? "restore" : "maximize"
  });
}

function run(action: () => void | Promise<void>): void {
  setNotice("");
  void Promise.resolve().then(action).catch((error: unknown) => {
    const text = rendererErrorText(error);
    if (text.includes("changed outside Demo Creator")) {
      projectConflict = true;
      updateHeader();
    }
    setNotice(text, true);
  }).finally(refreshEditorProposalDisplay);
}

function button(
  label: string,
  action: () => void | Promise<void>,
  options: {
    className?: string;
    disabled?: boolean;
    ariaLabel?: string;
    title?: string;
    iconName?: FluentIconName;
    appearance?: "primary" | "secondary" | "subtle" | "transparent";
    type?: "button" | "submit";
  } = {}
): HTMLButtonElement {
  const className = options.className ?? "button button-quiet";
  const element = fluentButton(label, {
    className,
    type: options.type ?? "button",
    disabled: options.disabled ?? false,
    appearance: options.appearance ?? (
      className.includes("nav-item")
        ? "transparent"
        : className.includes("button-primary")
          ? "primary"
          : className.includes("button-quiet")
            ? "secondary"
            : "subtle"
    ),
    ...(className.includes("icon-button") ? { size: "small" } : {}),
    ...(className.includes("chat-send-button") ? { shape: "circular" } : {}),
    ...(options.ariaLabel ? {
      "aria-label": options.ariaLabel,
      ...(!className.includes("nav-item") && !className.includes("settings-project-row") ? { title: options.ariaLabel } : {})
    } : {}),
    ...(options.title ? { title: options.title } : {})
  }, options.iconName);
  element.addEventListener("click", () => run(action));
  return element;
}

function iconButton(
  iconName: "add" | "chevron-up" | "chevron-down",
  action: () => void | Promise<void>,
  ariaLabel: string,
  disabled = false
): HTMLButtonElement {
  const element = button("", action, {
    className: "icon-button",
    disabled,
    ariaLabel,
    iconName
  });
  return element;
}

function textElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text: string,
  className = ""
): HTMLElementTagNameMap[K] {
  if (className.split(/\s+/).some((name) => name.includes("badge"))) {
    const color = className.includes("reviewed")
      ? "success"
      : className.includes("error") || className.includes("danger")
        ? "danger"
        : className.includes("warning")
          ? "warning"
          : "subtle";
    const badge = fluentBadge(text, color, className);
    return badge as HTMLElementTagNameMap[K];
  }
  const element = fluentText(tag, text, className);
  return element;
}

function labelFor(text: string, control: HTMLElement, hint?: string): HTMLElement {
  return fluentField(text, control, hint);
}

function inputField(
  value: string,
  onChange: (value: string) => void,
  options: { multiline: true; rows?: number; placeholder?: string }
): HTMLTextAreaElement;
function inputField(
  value: string,
  onChange: (value: string) => void,
  options?: { multiline?: false; rows?: number; placeholder?: string }
): HTMLInputElement;
function inputField(
  value: string,
  onChange: (value: string) => void,
  options: { multiline?: boolean; rows?: number; placeholder?: string } = {}
): HTMLInputElement | HTMLTextAreaElement {
  const wrapper = options.multiline
    ? fluentTextarea({
        rows: options.rows ?? 3,
        value,
        ...(options.placeholder ? { placeholder: options.placeholder } : {})
      })
    : fluentInput({
        type: "text",
        value,
        ...(options.placeholder ? { placeholder: options.placeholder } : {})
      });
  const control = wrapper.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    options.multiline ? "textarea" : "input"
  );
  if (!control) {
    throw new Error("Fluent UI did not render the requested text control.");
  }
  control.addEventListener("input", () => onChange(control.value));
  return bindFluentControl(wrapper, control);
}

function selectField(
  choices: Array<{ value: string; label: string }>,
  value: string,
  onChange: (value: string) => void
): FluentDropdownElement {
  return createFluentDropdown(choices, value, onChange, "Choose an option");
}

function makeSection(title: string, description?: string): HTMLElement {
  const section = document.createElement("section");
  section.className = "panel-section";
  section.append(textElement("h2", title));
  if (description) {
    section.append(textElement("p", description, "section-description"));
  }
  return section;
}

function emptyState(icon: FluentIconName | "copilot", title: string, description: string): HTMLElement {
  const state = document.createElement("section");
  state.className = "empty-state";
  state.append(icon === "copilot" ? fluentCopilotIcon("empty-state-icon") : fluentIcon(icon, "empty-state-icon"), textElement("h2", title),
    textElement("p", description));
  return state;
}

function changed(edition?: Edition, resetReview = false): void {
  if (resetReview && edition) {
    resetReviewState(edition);
  }
  if (chatUndoId) {
    chatUndoId = null;
    chatAppliedChange = null;
    setChatStateMessage("Undo is no longer available because the project changed.");
  }
  if (chatBatchUndoId) {
    chatBatchUndoId = null;
    chatBatchAppliedChange = null;
    setChatStateMessage("Batch Undo is no longer available because the project changed.");
  }
  queueProjectEdit();
  updateHeader();
  updateReviewBadge(resetReview);
  renderChatPanel();
  refreshEditorProposalDisplay();
}

function updateReviewBadge(updateMenu = false): void {
  if (view.kind !== "edition" || !project) {
    return;
  }
  const edition = findEdition(view.id);
  const badge = document.querySelector<HTMLElement>("#review-state-badge");
  const storySection = document.querySelector<HTMLElement>(".edition-story-section");
  if (badge) {
    badge.textContent = reviewSavePendingEditionId === edition.id
      ? "Saving review…"
      : edition.reviewState === "reviewed" ? "Reviewed" : "Draft";
    badge.className = `state-badge ${
      reviewSavePendingEditionId === edition.id ? "saving" : edition.reviewState
    }`;
  }
  const reviewNote = storySection?.querySelector(".review-note");
  if (edition.reviewState === "reviewed" && reviewSavePendingEditionId !== edition.id && !reviewNote) {
    storySection?.querySelector(".section-actions")?.before(editionReviewNote());
  } else if (edition.reviewState !== "reviewed" || reviewSavePendingEditionId === edition.id) {
    reviewNote?.remove();
  }
  if (updateMenu) {
    const menu = document.querySelector<HTMLElement>(".edition-heading .document-block-menu");
    if (menu) updateFluentDocumentMenu(menu, editionMenuActions(edition));
  }
  const reviewButton = document.querySelector<HTMLButtonElement>("#mark-plan-reviewed");
  if (reviewButton) {
    reviewButton.textContent = edition.reviewState === "reviewed" ? "Plan reviewed" : "Mark reviewed";
  }
  updatePlanReviewControls();
  updateReviewCopyControls();
}

type PlanReviewBlocker = {
  message: string;
  actionLabel?: string;
  targetId?: string;
  action?: () => void;
};

function planReviewBlockers(edition: Edition): PlanReviewBlocker[] {
  if (reviewSavePendingEditionId === edition.id) {
    return [{ message: "Saving the review state." }];
  }
  if (edition.reviewState === "reviewed") return [];
  if (actionFormDraft) {
    return [{
      message: "Save or cancel the open action before you review the plan.",
      actionLabel: "Return to action form",
      targetId: `action-summary-${actionFormDraft.actionId}`
    }];
  }

  const blockers: PlanReviewBlocker[] = [];
  if (!edition.story.cues.length) {
    blockers.push({
      message: "Add at least one cue before you review the plan.",
      actionLabel: "Add cue",
      targetId: "add-cue-button"
    });
  }
  for (const [cueIndex, cue] of edition.story.cues.entries()) {
    if (!cue.narration.trim()) {
      blockers.push({
        message: `Cue ${cueIndex + 1} needs narration.`,
        actionLabel: `Go to cue ${cueIndex + 1} narration`,
        targetId: `cue-narration-${cue.id}`,
        action: () => {
          collapsedCueIds.delete(cue.id);
          render();
          document.getElementById(`cue-narration-${cue.id}`)?.focus();
        }
      });
    }
    for (const [actionIndex, action] of cue.actions.entries()) {
      if (!action.summary.trim()) {
        blockers.push({
          message: `Action ${actionIndex + 1} in cue ${cueIndex + 1} needs a summary.`,
          actionLabel: `Edit action ${actionIndex + 1} in cue ${cueIndex + 1}`,
          targetId: `edit-action-${action.id}`,
          action: () => {
            collapsedCueIds.delete(cue.id);
            beginActionEdit(edition, cue, action, actionIndex);
          }
        });
      }
    }
  }

  const currentCandidate = chatCandidate && chatCandidate.projectId === project?.id &&
    chatCandidate.editionId === edition.id
    ? chatCandidate
    : null;
  const batchCandidate = chatBatchCandidate && chatBatchCandidate.projectId === project?.id
    ? chatBatchCandidate.editions.find((item) => item.editionId === edition.id) ?? null
    : null;
  if ((currentCandidate?.diff.length ?? batchCandidate?.diff.length ?? 0) > 0) {
    blockers.push({
      message: "Apply or discard proposed changes before you review the plan.",
      actionLabel: "Open proposed changes",
      targetId: `all-changes-${edition.id}`,
      action: () => {
        editionReviewExpanded.add(edition.id);
        render();
        document.getElementById(`all-changes-${edition.id}`)?.focus();
      }
    });
  }
  if (projectConflict) {
    blockers.push({
      message: "Resolve the project conflict before you review the plan.",
      actionLabel: "Reload project",
      targetId: "reload-project-button"
    });
  }
  if (projectAutosaveState.status === "error") {
    blockers.push({
      message: "Fix the save error before you review the plan.",
      actionLabel: "Retry save",
      targetId: "retry-project-save"
    });
  } else if (isDirty() || saving || autosaveQueued > 0 || projectAutosaveState.pending) {
    blockers.push({ message: "Wait for project changes to save before you review the plan." });
  }
  if (isWorkspaceBusy() && !saving && !projectTransitioning) {
    blockers.push({ message: "Wait for the current operation to finish before you review the plan." });
  }
  return blockers;
}

function updatePlanReviewControls(): void {
  const reviewButton = content.querySelector<HTMLButtonElement>("#mark-plan-reviewed");
  const readiness = content.querySelector<HTMLElement>("#plan-review-readiness");
  const editionId = reviewButton?.dataset.editionId;
  const edition = project?.editions.find((item) => item.id === editionId);
  if (!reviewButton || !readiness || !edition) return;

  const blockers = planReviewBlockers(edition);
  const signature = JSON.stringify({
    state: edition.reviewState,
    pending: reviewSavePendingEditionId === edition.id,
    blockers: blockers.map(({ message, actionLabel, targetId }) => ({ message, actionLabel, targetId }))
  });
  if (readiness.dataset.signature !== signature) {
    readiness.dataset.signature = signature;
    readiness.replaceChildren();
    if (reviewSavePendingEditionId === edition.id) {
      readiness.append(textElement("p", "Saving the review state.", "plan-review-ready"));
    } else if (edition.reviewState === "reviewed") {
      readiness.append(textElement("p", "Plan reviewed.", "plan-review-ready"));
    } else if (!blockers.length) {
      readiness.append(textElement("p", "Plan is ready for review.", "plan-review-ready"));
    } else {
      readiness.append(textElement("p", "Complete these steps before you review the plan:", "plan-review-blocker-intro"));
      const list = document.createElement("ul");
      list.className = "plan-review-blockers";
      for (const blocker of blockers) {
        const item = document.createElement("li");
        item.append(textElement("span", blocker.message));
        if (blocker.actionLabel) {
          item.append(button(blocker.actionLabel, () => {
            if (blocker.action) {
              blocker.action();
            } else if (blocker.targetId) {
              document.getElementById(blocker.targetId)?.focus();
            }
          }, { className: "button button-quiet plan-review-blocker-action" }));
        }
        list.append(item);
      }
      readiness.append(list);
    }
  }
  reviewButton.textContent = reviewSavePendingEditionId === edition.id
    ? "Saving review…"
    : edition.reviewState === "reviewed"
      ? "Plan reviewed"
      : "Mark reviewed";
  reviewButton.disabled = Boolean(
    reviewSavePendingEditionId === edition.id ||
    edition.reviewState === "reviewed" ||
    blockers.length
  );
}

function findEdition(id: string): Edition {
  const edition = project?.editions.find((item) => item.id === id);
  if (!edition) {
    throw new Error("This edition is no longer in the project.");
  }
  return edition;
}

function applySnapshot(
  snapshot: ProjectSnapshot,
  preserveCandidate = false,
  projectFilePath?: string
): void {
  const previewSourceChanged = snapshot.version !== version ||
    Boolean(projectFilePath && projectFilePath !== activeProjectFilePath);
  if (previewSourceChanged && previewDialog.open) closePreviewDialog();
  const projectChanged = project?.id !== snapshot.project.id;
  const projectPathChanged = projectFilePath !== undefined &&
    (!activeProjectFilePath ||
      projectPathIdentity(projectFilePath) !== projectPathIdentity(activeProjectFilePath));
  if (projectChanged || projectPathChanged) {
    actionFormDraft = null;
    reviewSavePendingEditionId = null;
    homeSelected = false;
    welcomeChatLoadGeneration += 1;
    welcomeChatLoading = false;
    welcomeChatLoadError = "";
    projectChatDraft = "";
    projectPackInspections = [];
    projectPackChoices = [];
    projectPackError = "";
    projectPackLoadedVersion = "";
    projectPackLoading = false;
    projectPackBusy = false;
    projectPackGeneration += 1;
  }
  if ((projectChanged || projectPathChanged) && m1dReferenceBrowserState) {
    m1dBrowserCleanup.remember(m1dReferenceBrowserState.browserId);
    m1dReferenceBrowserState = null;
    clearM1dPageData();
    updateM1dCleanupButton();
  }
  if (snapshot.layoutVersion === 1 || snapshot.layoutVersion === 2) {
    activeProjectLayoutVersion = snapshot.layoutVersion;
  } else if (projectChanged || projectPathChanged || snapshot.layoutVersion !== undefined) {
    activeProjectLayoutVersion = undefined;
  }
  resourceBatch = null;
  resourceDetails = null;
  referencePreviews.clear();
  if (projectFilePath && projectFilePath !== activeProjectFilePath) {
    resourcePolicy = null;
    resourcePolicyPath = "";
    resourcePolicyError = "";
    resourceBatch = null;
    resourceDetails = null;
    resourceNotice = "";
    resourceIntakeDraft = "";
    referencePreviews.clear();
    selectedResourceContent.clear();
  }
  project = structuredClone(snapshot.project);
  savedProject = structuredClone(snapshot.project);
  savedFingerprint = JSON.stringify(project);
  if (projectFilePath) {
    activeProjectFilePath = projectFilePath;
  }
  version = snapshot.version;
  lastQueuedFingerprint = savedFingerprint;
  projectAutosaveState = { ...projectAutosaveState, status: "saved", pending: false, error: null, version };
  projectConflict = false;
  if (projectChanged) {
    editionReviewExpanded.clear();
    chatAppliedChange = null;
    chatBatchAppliedChange = null;
    chatBatchCandidate = null;
    chatBatchUndoId = null;
    chatMentions.splice(0);
    composerDraftRevision += 1;
    composerSelectionRevision += 1;
    composerValueBeforeInput = chatMessageInput.value;
    lastComposerSelection = {
      start: chatMessageInput.selectionStart,
      end: chatMessageInput.selectionEnd
    };
  }
  const activeEditionId = view.kind === "edition" ? view.id : null;
  if (activeEditionId && !project.editions.some((edition) => edition.id === activeEditionId)) {
    view = { kind: "project" };
  }
  updateHeader();
  renderCopilotConnectionCard();
  renderCopilotUsage();
  render();
}

function saveWhileLocked<T>(action: () => Promise<T>): Promise<T> {
  if (activeSave) {
    return Promise.reject(new Error("A save is already in progress."));
  }
  if (isWorkspaceBusy()) {
    return Promise.reject(new Error("Wait for the current operation to finish."));
  }
  saving = true;
  updateHeader();
  let operation: Promise<T>;
  operation = Promise.resolve()
    .then(action)
    .finally(() => {
      saving = false;
      activeSave = null;
      render();
    });
  activeSave = operation;
  return operation;
}

function saveProject(): Promise<void> {
  if (isHomeDestination()) {
    return Promise.resolve();
  }
  queueProjectEdit();
  return flushProjectEdits();
}

function receiveAutosaveState(state: AutosaveState): void {
  const wasDirty = isDirty();
  const previousVersion = version;
  projectAutosaveState = state;
  if (state.version) version = state.version;
  const proposalVersionChanged = version !== previousVersion && Boolean(chatCandidate || chatBatchCandidate);
  if (project && state.status === "saved" && !state.pending && autosaveQueued === 0 &&
      JSON.stringify(project) === lastQueuedFingerprint) {
    savedProject = structuredClone(project);
    savedFingerprint = lastQueuedFingerprint;
  }
  updateHeader();
  updatePlanReviewControls();
  updateReviewCopyControls();
  refreshEditorProposalDisplay();
  if ((wasDirty && !isDirty()) || proposalVersionChanged) {
    const uiState = captureChatActionUiState();
    renderChatPanel();
    restoreChatActionUiState(uiState);
  }
}

function queueProjectEdit(): void {
  if (!project || !activeProjectFilePath) return;
  const draft = structuredClone(project);
  const fingerprint = JSON.stringify(draft);
  lastQueuedFingerprint = fingerprint;
  autosaveQueued++;
  autosaveQueue = autosaveQueue.then(async () => {
    if (project?.id !== draft.id) return;
    const state = await window.demoCreator.queueProjectAutosave(draft, version);
    projectAutosaveState = state;
    if (state.version) version = state.version;
  }).catch(error => {
    projectAutosaveState = { ...projectAutosaveState, status: "error", pending: true,
      error: rendererErrorText(error) };
  }).finally(() => {
    autosaveQueued--;
    receiveAutosaveState(projectAutosaveState);
  });
}

async function flushProjectEdits(): Promise<void> {
  await autosaveQueue;
  const fingerprint = project ? JSON.stringify(project) : "";
  const result = await window.demoCreator.flushProjectAutosave();
  receiveAutosaveState(result.state);
  if (result.state.status === "error") throw new Error(result.state.error || "The project could not be saved.");
  if (result.snapshot && project?.id === result.snapshot.project.id && JSON.stringify(project) === fingerprint) {
    savedProject = structuredClone(result.snapshot.project);
    savedFingerprint = JSON.stringify(savedProject);
    version = result.snapshot.version;
    projectConflict = false;
  }
  await persistChatState(true);
  updateHeader();
}

async function flushBeforeProjectSwitch(): Promise<boolean> {
  if (!cancelVoiceBeforeComposerSwitch()) return false;
  if (!project) return true;
  if (actionFormDraft) {
    setNotice("Save or cancel the open action before changing projects.", true);
    document.getElementById(`action-summary-${actionFormDraft.actionId}`)?.focus();
    return false;
  }
  try { await flushProjectEdits(); return true; }
  catch { updateHeader(); return false; }
}

async function changeProjectHistory(direction: "undo" | "redo"): Promise<void> {
  if (!project || isWorkspaceBusy()) return;
  await flushProjectEdits();
  const result = await (direction === "undo" ? window.demoCreator.undoProjectEdit() : window.demoCreator.redoProjectEdit());
  receiveAutosaveState(result.state);
  if (result.state.status === "error") throw new Error(result.state.error || "The project could not be restored.");
  if (result.snapshot) {
    chatCandidate = null;
    chatBatchCandidate = null;
    chatUndoId = null;
    chatBatchUndoId = null;
    applySnapshot(result.snapshot);
    await persistChatState(true);
  }
}

function render(): void {
  workspace.classList.toggle("pack-creator-open", packScreen);
  renderSidebar();
  renderCanvasHost();
  renderContent();
  renderSharedBrowserPane();
  renderChatPanel();
  updateHeader();
  syncPanelLayout();
}

function boundedSize(value: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, value)));
}

function syncPanelLayout(): void {
  const isInbox = workspaceBody.classList.contains("home-inbox");
  const canvasCollapsed = canvasPanelCollapsed && !isInbox;
  const chatCollapsed = chatPanelCollapsed && !isInbox;
  const narrow = window.matchMedia("(max-width: 720px)").matches;
  const projectsMax = narrow ? 180 : 320;
  const chatMax = narrow
    ? Math.min(520, Math.round(window.innerHeight * 0.7))
    : Math.min(480, Math.round(window.innerWidth * 0.4));
  projectsPanelWidth = boundedSize(projectsPanelWidth, 180, 320);
  projectsPanelHeight = boundedSize(projectsPanelHeight, 84, 180);
  chatPanelWidth = boundedSize(chatPanelWidth, 280, 480);
  chatPanelHeight = boundedSize(chatPanelHeight, 220, 520);

  workspace.style.setProperty("--projects-width", `${projectsPanelWidth}px`);
  workspace.style.setProperty("--projects-height", `${Math.min(projectsPanelHeight, projectsMax)}px`);
  workspaceBody.style.setProperty("--chat-width", `${Math.min(chatPanelWidth, chatMax)}px`);
  workspaceBody.style.setProperty("--chat-height", `${Math.min(chatPanelHeight, chatMax)}px`);
  workspace.classList.toggle("projects-collapsed", projectsPanelCollapsed);
  workspaceBody.classList.toggle("canvas-collapsed", canvasCollapsed);
  workspaceBody.classList.toggle("chat-collapsed", chatCollapsed);

  syncSidebarCollapseMode(projectsPanelCollapsed);
  canvasHost.hidden = canvasCollapsed;
  chatSplitter.hidden = isInbox || canvasCollapsed || chatCollapsed;
  chatPanel.hidden = isInbox || chatCollapsed;
  mustGet<HTMLElement>("#canvas-rail").hidden = !canvasPanelCollapsed;
  mustGet<HTMLElement>("#chat-rail").hidden = !chatPanelCollapsed;
  for (const panel of ["canvas", "chat"] as const) {
    const maximized = maximizedPanel === panel;
    const control = mustGet<HTMLButtonElement>(`#maximize-${panel}`);
    const label = `${maximized ? "Restore" : "Maximize"} ${panel === "chat" ? "Chat" : "canvas"} panel`;
    updateFluentButton(control, {
      ariaLabel: label,
      tooltip: label,
      icon: maximized ? "panel-restore" : "panel-maximize"
    });
    control.setAttribute("aria-pressed", String(maximized));
  }

  const projectsSize = projectsPanelCollapsed
    ? narrow ? Math.min(projectsPanelHeight, projectsMax) : projectsPanelWidth
    : narrow ? sidebar.getBoundingClientRect().height : sidebar.getBoundingClientRect().width;
  const chatSize = chatPanelCollapsed
    ? narrow ? Math.min(chatPanelHeight, chatMax) : Math.min(chatPanelWidth, chatMax)
    : narrow ? chatPanel.getBoundingClientRect().height : chatPanel.getBoundingClientRect().width;
  updateSplitterValue(projectsSplitter, projectsSize, narrow ? 84 : 180, projectsMax);
  updateSplitterValue(chatSplitter, chatSize, narrow ? 220 : 280, chatMax);
  projectsSplitter.setAttribute("aria-orientation", narrow ? "horizontal" : "vertical");
  chatSplitter.setAttribute("aria-orientation", narrow ? "horizontal" : "vertical");

  const sidebarToggle = mustGet<HTMLButtonElement>("#toggle-sidebar");
  const sidebarLabel = projectsPanelCollapsed ? "Expand sidebar" : "Collapse sidebar";
  updateFluentButton(sidebarToggle, {
    ariaLabel: sidebarLabel,
    tooltip: sidebarLabel,
    icon: "panel-left"
  });
  sidebarToggle.setAttribute("aria-expanded", String(!projectsPanelCollapsed));
  sidebarToggle.setAttribute("aria-controls", "sidebar");
  mustGet<HTMLButtonElement>("#show-canvas").hidden = !canvasPanelCollapsed;
  mustGet<HTMLButtonElement>("#show-chat").hidden = !chatPanelCollapsed;
  mustGet<HTMLButtonElement>("#collapse-canvas").hidden = canvasPanelCollapsed;
  mustGet<HTMLButtonElement>("#collapse-chat").hidden = chatPanelCollapsed;
  mustGet<HTMLButtonElement>("#collapse-canvas").setAttribute("aria-expanded", String(!canvasPanelCollapsed));
  mustGet<HTMLButtonElement>("#collapse-chat").setAttribute("aria-expanded", String(!chatPanelCollapsed));
  resizeChatComposer();
  void layoutM1dReferenceBrowser();
}

function syncSidebarCollapseMode(collapsed: boolean): void {
  const changed = workspace.classList.contains("compact-rail") !== collapsed;
  sidebar.hidden = false;
  projectsSplitter.hidden = collapsed;
  workspace.classList.toggle("compact-rail", collapsed);
  if (changed) {
    for (const flyout of Array.from(sidebar.querySelectorAll<HTMLElement>(".flyout-open"))) {
      closeSidebarFlyout(flyout);
    }
  }
}

function updateSplitterValue(
  splitter: HTMLElement,
  size: number,
  min: number,
  max: number
): void {
  splitter.setAttribute("aria-valuemin", String(min));
  splitter.setAttribute("aria-valuemax", String(max));
  splitter.setAttribute("aria-valuenow", String(Math.round(size)));
  splitter.setAttribute("aria-valuetext", `${Math.round(size)} pixels`);
}

function setPanelCollapsed(panel: "projects" | "canvas" | "chat", collapsed: boolean): void {
  const host = panel === "projects" ? sidebar : panel === "canvas" ? canvasHost : chatPanel;
  if (collapsed && document.activeElement instanceof HTMLElement && host.contains(document.activeElement) &&
      !document.activeElement.id.startsWith("collapse-")) {
    panelFocus.set(panel, document.activeElement);
  }
  restorePanelLayout();
  if (panel === "projects") {
    projectsPanelCollapsed = collapsed;
  } else if (panel === "canvas") {
    canvasPanelCollapsed = collapsed;
  } else {
    chatPanelCollapsed = collapsed;
  }
  syncPanelLayout();
  const focusId = panel === "projects"
    ? "toggle-sidebar"
    : panel === "canvas"
      ? collapsed ? "show-canvas" : "collapse-canvas"
      : collapsed ? "show-chat" : "collapse-chat";
  const previous = panelFocus.get(panel);
  if (!collapsed && previous?.isConnected && !previous.closest("[hidden]")) {
    previous.focus();
  } else {
    document.getElementById(focusId)?.focus();
  }
}

function toggleSidebar(): void {
  setPanelCollapsed("projects", !projectsPanelCollapsed);
}

function restorePanelLayout(): void {
  if (panelLayoutBeforeMaximize) {
    projectsPanelCollapsed = panelLayoutBeforeMaximize.projects;
    canvasPanelCollapsed = panelLayoutBeforeMaximize.canvas;
    chatPanelCollapsed = panelLayoutBeforeMaximize.chat;
  }
  maximizedPanel = undefined;
  panelLayoutBeforeMaximize = undefined;
}

function togglePanelMaximized(panel: "canvas" | "chat"): void {
  const restore = maximizedPanel === panel;
  restorePanelLayout();
  if (!restore) {
    panelLayoutBeforeMaximize = {
      projects: projectsPanelCollapsed, canvas: canvasPanelCollapsed, chat: chatPanelCollapsed
    };
    maximizedPanel = panel;
    projectsPanelCollapsed = true;
    canvasPanelCollapsed = panel !== "canvas";
    chatPanelCollapsed = panel !== "chat";
  }
  syncPanelLayout();
  const previous = panelFocus.get(panel);
  if (previous?.isConnected && !previous.closest("[hidden]")) {
    previous.focus();
  } else {
    mustGet<HTMLButtonElement>(`#maximize-${panel}`).focus();
  }
}

function configurePanelSplitter(splitter: HTMLElement, panel: "projects" | "chat"): void {
  const currentConfig = () => {
    const narrow = window.matchMedia("(max-width: 720px)").matches;
    if (panel === "projects") {
      return {
        axis: narrow ? "y" as const : "x" as const,
        direction: 1,
        min: narrow ? 84 : 180,
        max: narrow ? 180 : 320,
        get: () => narrow ? projectsPanelHeight : projectsPanelWidth,
        set: (value: number) => {
          if (narrow) {
            projectsPanelHeight = value;
          } else {
            projectsPanelWidth = value;
          }
        }
      };
    }
    return {
      axis: narrow ? "y" as const : "x" as const,
      direction: -1,
      min: narrow ? 220 : 280,
      max: narrow
        ? Math.min(520, Math.round(window.innerHeight * 0.7))
        : Math.min(480, Math.round(window.innerWidth * 0.4)),
      get: () => narrow ? chatPanelHeight : chatPanelWidth,
      set: (value: number) => {
        if (narrow) {
          chatPanelHeight = value;
        } else {
          chatPanelWidth = value;
        }
      }
    };
  };
  let drag: { pointerId: number; coordinate: number; size: number; config: ReturnType<typeof currentConfig> } | null = null;
  splitter.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }
    const config = currentConfig();
    drag = {
      pointerId: event.pointerId,
      coordinate: config.axis === "x" ? event.clientX : event.clientY,
      size: config.get(),
      config
    };
    splitter.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  splitter.addEventListener("pointermove", (event) => {
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const coordinate = drag.config.axis === "x" ? event.clientX : event.clientY;
    drag.config.set(boundedSize(
      drag.size + (coordinate - drag.coordinate) * drag.config.direction,
      drag.config.min,
      drag.config.max
    ));
    syncPanelLayout();
    event.preventDefault();
  });
  const stopDrag = (event: PointerEvent) => {
    if (drag?.pointerId === event.pointerId) {
      drag = null;
    }
  };
  splitter.addEventListener("pointerup", stopDrag);
  splitter.addEventListener("pointercancel", stopDrag);
  splitter.addEventListener("keydown", (event) => {
    const config = currentConfig();
    const expandKey = config.axis === "x"
      ? panel === "projects" ? "ArrowRight" : "ArrowLeft"
      : panel === "projects" ? "ArrowDown" : "ArrowUp";
    const shrinkKey = config.axis === "x"
      ? panel === "projects" ? "ArrowLeft" : "ArrowRight"
      : panel === "projects" ? "ArrowUp" : "ArrowDown";
    let next: number | null = null;
    if (event.key === expandKey) {
      next = config.get() + 16;
    } else if (event.key === shrinkKey) {
      next = config.get() - 16;
    } else if (event.key === "Home") {
      next = config.min;
    } else if (event.key === "End") {
      next = config.max;
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    config.set(boundedSize(next, config.min, config.max));
    syncPanelLayout();
  });
}

function isM1dBrowserVisible(): boolean {
  const browserOpen = m1dBrowserPaneOpen || m1dReferenceBrowserState !== null;
  const homeView = isHomeDestination() && !packScreen;
  return browserOpen && !homeView && !canvasPanelCollapsed && m1dBrowserTabActive;
}

function renderCanvasHost(): void {
  const active = chatState?.canvases.find((canvas) =>
    canvas.instanceId === chatState?.activeCanvasInstanceId
  );
  canvasTabs.replaceChildren();
  const selectedEditionId = view.kind === "edition" ? view.id : undefined;
  const selectedEdition = project && selectedEditionId
    ? project.editions.find((edition) => edition.id === selectedEditionId)
    : undefined;
  const browserOpen = m1dBrowserPaneOpen || m1dReferenceBrowserState !== null;
  const canvasHeader = mustGet<HTMLElement>("#canvas-header");
  canvasHeader.classList.toggle("pack-mode", packScreen);
  canvasTitle.hidden = packScreen || (!welcomeSetupOpen && isHomeDestination());
  renderWorkspaceBreadcrumb();
  const ownsActiveCanvas = Boolean(
    selectedEdition &&
    active?.type === "edition" &&
    active.editionId === selectedEdition.id
  );
  const showEditionTabs = Boolean(selectedEdition && ownsActiveCanvas && !packScreen);
  if (packScreen) {
    canvasTabs.setAttribute("aria-label", "Pack workspace views");
    const editorActive = !(browserOpen && m1dBrowserTabActive);
    const packEditorLabel = packChatWorkspaceSnapshot || packIntakeState || packSnapshot
      ? "Editor"
      : "Packs";
    const editorTab = button(packEditorLabel, () => selectPackViewTab("editor"), {
      className: `canvas-tab${editorActive ? " active" : ""}`,
    });
    editorTab.id = "canvas-tab-pack-editor";
    editorTab.dataset.packView = "editor";
    editorTab.setAttribute("role", "tab");
    editorTab.setAttribute("aria-selected", String(editorActive));
    editorTab.setAttribute("tabindex", editorActive ? "0" : "-1");
    editorTab.setAttribute("aria-controls", "content");
    if (editorActive) editorTab.setAttribute("aria-current", "page");
    canvasTabs.append(editorTab);
    if (!browserOpen) {
      const tab = button("Browser", selectBrowserCanvasTab, {
        className: "canvas-tab",
        disabled: Boolean(packChatWorkspaceSnapshot && !packOwner),
      });
      updateFluentButton(tab, { children: fluentTextElement("span", "Browser", "canvas-tab-label") });
      tab.id = "canvas-tab-browser";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", "false");
      tab.setAttribute("tabindex", "-1");
      tab.setAttribute("aria-controls", "browser-host");
      canvasTabs.append(tab);
    }
  } else if (showEditionTabs && selectedEdition) {
    canvasTabs.setAttribute("aria-label", "Workspace tabs");
    const tab = button("Editor", () => {
      leaveBrowserBeforeCanvasChange(() => {
        m1dBrowserTabActive = false;
        render();
        document.getElementById("canvas-tab-editor")?.focus();
      });
    }, { className: `canvas-tab${m1dBrowserTabActive ? "" : " active"}` });
    updateFluentButton(tab, {
      children: fluentTextElement("span", "Editor", "canvas-tab-label")
    });
    tab.id = "canvas-tab-editor";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(!m1dBrowserTabActive));
    tab.setAttribute("tabindex", m1dBrowserTabActive ? "-1" : "0");
    tab.setAttribute("aria-controls", "content");
    if (!m1dBrowserTabActive) tab.setAttribute("aria-current", "page");
    canvasTabs.append(tab);
  } else if (browserOpen) {
    canvasTabs.setAttribute("aria-label", "Workspace tabs");
    const workspaceLabel = packScreen ? "Pack workspace"
      : active ? canvasLabel(active)
        : "Workspace";
    const tab = button(workspaceLabel, selectWorkspaceCanvasTab, {
      className: `canvas-tab${m1dBrowserTabActive ? "" : " active"}`
    });
    updateFluentButton(tab, {
      children: fluentTextElement("span", workspaceLabel, "canvas-tab-label")
    });
    tab.id = "canvas-tab-workspace";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(!m1dBrowserTabActive));
    tab.setAttribute("tabindex", m1dBrowserTabActive ? "-1" : "0");
    tab.setAttribute("aria-controls", "content");
    if (!m1dBrowserTabActive) tab.setAttribute("aria-current", "page");
  }
  if (browserOpen) {
    const group = document.createElement("div");
    group.className = `canvas-tab canvas-browser-tab${m1dBrowserTabActive ? " active" : ""}`;
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "canvas-browser-tab-control";
    const label = document.createElement("span");
    label.className = "canvas-tab-label";
    label.textContent = "Browser";
    tab.append(label);
    tab.id = "canvas-tab-browser";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(m1dBrowserTabActive));
    tab.setAttribute("tabindex", m1dBrowserTabActive ? "0" : "-1");
    tab.setAttribute("aria-controls", "browser-host");
    if (m1dBrowserTabActive) tab.setAttribute("aria-current", "page");
    tab.addEventListener("click", selectBrowserCanvasTab);
    tab.addEventListener("keydown", (event) => {
      if (event.target !== tab || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      selectBrowserCanvasTab();
    });

    const close = browserIconButton(
      "Close browser",
      "dismiss",
      () => { void closeM1dReferenceBrowser(); },
      m1dBrowserOperationPending,
      "close-browser-tab"
    );
    close.classList.add("canvas-tab-close");
    group.append(tab, close);
    canvasTabs.append(group);
  }
  content.setAttribute("role", "tabpanel");
  if (packScreen) {
    content.setAttribute("aria-labelledby", "canvas-tab-pack-editor");
  } else if (showEditionTabs) {
    content.setAttribute("aria-labelledby", "canvas-tab-editor");
  } else {
    content.removeAttribute("aria-labelledby");
  }
  browserHost.setAttribute("role", "tabpanel");
  browserHost.setAttribute("aria-labelledby", "canvas-tab-browser");
  const homeView = isHomeDestination() && !packScreen;
  const browserVisible = isM1dBrowserVisible();
  canvasTabs.hidden = !packScreen && (homeView || (!showEditionTabs && !browserOpen));
  canvasTabs.classList.toggle("has-browser-tab", browserOpen);
  canvasWorkArea.hidden = browserVisible;
  browserHost.hidden = !browserVisible;
  const title = packScreen ? "Pack workspace" : homeView ? (project ? "Home" : "Welcome") : selectedEdition
    ? getMentionDisplayLabel("edition", selectedEdition.id) ?? selectedEdition.name
    : active ? canvasLabel(active) : "No editor open";
  canvasTitle.textContent = active && sdkCanvasAvailability.get(active.instanceId)?.status === "unavailable"
    ? `${title} — SDK unavailable; local editor remains open`
    : title;
  mustGet<HTMLButtonElement>("#close-canvas").hidden = active?.type !== "edition";
  mustGet<HTMLButtonElement>("#close-canvas").disabled = (chatState?.canvases.length ?? 0) === 0;
  mustGet<HTMLElement>("#canvas-host").setAttribute(
    "aria-label",
    showEditionTabs ? `${canvasTitle.textContent} canvases` : `${canvasTitle.textContent} view`
  );
}

type WorkspaceBreadcrumbPart = {
  label: string;
  destination?: () => void | Promise<void>;
};

function renderBreadcrumb(
  breadcrumb: HTMLElement,
  parts: WorkspaceBreadcrumbPart[],
): void {
  breadcrumb.replaceChildren();
  const list = document.createElement("ol");
  for (const [index, part] of parts.entries()) {
    if (index > 0) {
      const separator = document.createElement("li");
      separator.className = "workspace-breadcrumb-separator";
      separator.setAttribute("aria-hidden", "true");
      separator.textContent = "›";
      list.append(separator);
    }
    const item = document.createElement("li");
    if (index === parts.length - 1) {
      item.className = "workspace-breadcrumb-current";
      item.setAttribute("aria-current", "page");
      item.textContent = part.label;
    } else if (part.destination) {
      const link = document.createElement("a");
      link.href = `#${part.label.toLowerCase().replace(/\s+/gu, "-")}`;
      link.className = "workspace-breadcrumb-link";
      link.textContent = part.label;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        void part.destination?.();
      });
      item.append(link);
    } else {
      item.textContent = part.label;
    }
    list.append(item);
  }
  breadcrumb.append(list);
}

function renderWorkspaceBreadcrumb(): void {
  const breadcrumb = mustGet<HTMLElement>("#canvas-breadcrumb");
  breadcrumb.hidden = false;
  if (packScreen) {
    const savedTitle = packChatWorkspaceSnapshot?.brief.product.name;
    const currentTitle = savedTitle ??
      (packIntakeState ? packIntakeState.scope.productName.trim() || "New Pack" : "");
    if (!currentTitle) {
      renderBreadcrumb(breadcrumb, [{ label: "Packs" }]);
      return;
    }
    const parts: WorkspaceBreadcrumbPart[] = [
      {
        label: "Packs",
        destination: async () => { await leavePackForList(); },
      },
    ];
    if (packComponentName) {
      parts.push(
        { label: currentTitle, destination: () => disposePackCreator?.openOverview() },
        { label: packComponentName },
      );
    } else {
      parts.push({ label: currentTitle });
    }
    renderBreadcrumb(breadcrumb, parts);
    return;
  }
  if (isHomeDestination() || !project) {
    renderBreadcrumb(breadcrumb, [
      { label: "Workspace", destination: () => selectDirectorDestination("chief-director") },
      { label: welcomeSetupOpen
        ? "New project"
        : directorNavigation.find((item) => item.id === directorDestination)?.label ??
          "Chief Director" },
    ]);
    return;
  }
  const projectName = project.name || "Untitled project";
  if (view.kind === "project") {
    renderBreadcrumb(breadcrumb, [
      { label: "Projects" },
      { label: projectName },
    ]);
  } else if (view.kind === "references") {
    renderBreadcrumb(breadcrumb, [
      { label: "Projects" },
      { label: projectName, destination: openProjectOverview },
      { label: "References" },
    ]);
  } else {
    const editionId = view.id;
    const edition = project.editions.find((item) => item.id === editionId);
    renderBreadcrumb(breadcrumb, [
      { label: "Projects" },
      { label: projectName, destination: openProjectOverview },
      { label: "Editions" },
      { label: edition ? getMentionDisplayLabel("edition", edition.id) ?? edition.name : "Missing edition" },
    ]);
  }
}

async function leavePackForListAction(): Promise<boolean> {
  const trigger = document.activeElement as HTMLElement | null;
  const left = disposePackCreator?.openList
    ? await disposePackCreator.openList()
    : await closePackWorkspace();
  if (!left) {
    requestAnimationFrame(() => trigger?.focus());
    return false;
  }
  packView = "editor";
  packComponentName = null;
  render();
  requestAnimationFrame(() => packCreatorHost?.querySelector<HTMLElement>("h1")?.focus());
  return true;
}

async function leavePackForList(): Promise<boolean> {
  return runPackOperation(leavePackForListAction);
}

function setPackWorkspaceNotice(content: HTMLElement | null): void {
  const host = mustGet<HTMLElement>("#pack-workspace-notice");
  host.hidden = content === null;
  host.replaceChildren();
  if (content) host.append(content);
}

function selectBrowserCanvasTab(): void {
  suppressCanvasAutoFollow();
  canvasTabSelectionSequence += 1;
  if (packScreen && !m1dBrowserPaneOpen && m1dReferenceBrowserState === null) {
    void openSharedBrowser()
      .then(() => document.getElementById("canvas-tab-browser")?.focus());
    return;
  }
  m1dBrowserTabActive = true;
  render();
  document.getElementById("canvas-tab-browser")?.focus();
}

function selectWorkspaceCanvasTab(): void {
  suppressCanvasAutoFollow();
  leaveBrowserBeforeCanvasChange(() => {
    canvasTabSelectionSequence += 1;
    m1dBrowserTabActive = false;
    render();
    document.getElementById("canvas-tab-workspace")?.focus();
  });
}

function selectPackViewTab(target: "editor"): void {
  suppressCanvasAutoFollow();
  leaveBrowserBeforeCanvasChange(() => {
    canvasTabSelectionSequence += 1;
    m1dBrowserTabActive = false;
    packView = target;
    render();
    document.getElementById(`canvas-tab-pack-${target}`)?.focus();
  });
}

function openPackReferences(): void {
  selectPackViewTab("editor");
}

function returnFromPackReferences(): void {
  if (!packScreen) return;
  selectPackViewTab("editor");
}

function handlePackReferenceBackKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || !packScreen) return;
}

function leaveBrowserBeforeCanvasChange(changeCanvas: () => void): void {
  if (packScreen) {
    changeCanvas();
    return;
  }
  const browserId = m1dReferenceBrowserState?.browserId;
  if (!m1dBrowserTabActive || !browserId || !m1dBrowserAgentState.sharing ||
      m1dBrowserAgentState.browserId !== browserId) {
    changeCanvas();
    return;
  }
  void stopSharingBrowserAgent(browserId).then(() => {
    if (!m1dBrowserAgentState.sharing) changeCanvas();
  });
}

function handleEditionCanvasTabKeydown(event: KeyboardEvent): void {
  if (!(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "tab" ||
      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
    return;
  }
  const tabs = Array.from(canvasTabs.querySelectorAll<HTMLElement>('[role="tab"]'));
  const current = tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
  if (tabs.length < 2 || current < 0) return;
  const next = event.key === "Home"
    ? 0
    : event.key === "End"
      ? tabs.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault();
  const selectedTab = tabs[next];
  if (packScreen && selectedTab?.dataset.packView === "editor") {
    selectPackViewTab("editor");
  } else if (selectedTab?.id === "canvas-tab-browser") {
    selectBrowserCanvasTab();
  } else if (selectedTab?.id === "canvas-tab-workspace") {
    selectWorkspaceCanvasTab();
  } else if (view.kind === "edition" && selectedTab?.id === "canvas-tab-editor") {
    selectedTab.focus();
  }
}

function canvasLabel(canvas: CanvasContext): string {
  if (canvas.type === "project") {
    return "Project canvas";
  }
  if (canvas.type === "references") {
    return "References";
  }
  const edition = project?.editions.find((item) => item.id === canvas.editionId);
  return edition ? getMentionDisplayLabel("edition", edition.id) ?? edition.name : "Missing edition";
}

function openCanvas(
  type: CanvasContext["type"],
  editionId?: string,
  selectedCueId?: string,
  selectedActionId?: string,
  returnFocusId = "",
  allowWhileBusy = false,
  persist = true,
  rememberOpener = true,
  instanceIdOverride?: string
): void {
  if (packScreen) {
    void runPackOperation(async () => {
      if (!await closePackWorkspace()) return;
      openCanvas(
        type,
        editionId,
        selectedCueId,
        selectedActionId,
        returnFocusId,
        allowWhileBusy,
        persist,
        rememberOpener,
        instanceIdOverride
      );
    });
    return;
  }
  if (!project || !chatState || (isWorkspaceBusy() && !allowWhileBusy)) {
    return;
  }
  if (actionFormDraft && type === "edition" && editionId !== actionFormDraft.editionId) {
    setNotice("Save or cancel the open action before you open another edition.", true);
    document.getElementById(`action-summary-${actionFormDraft.actionId}`)?.focus();
    return;
  }
  if (type === "edition" && (!editionId || !project.editions.some((edition) => edition.id === editionId))) {
    setNotice("This edition is no longer in the project.", true);
    return;
  }
  clearChatRequestDetails();
  let canvas = chatState.canvases.find((item) =>
    item.type === type && (type !== "edition" || item.editionId === editionId)
  );
  if (!canvas) {
    canvas = {
      instanceId: instanceIdOverride ?? newId(),
      type,
      projectId: project.id,
      ...(type === "edition" && editionId ? { editionId } : {})
    };
    chatState.canvases.push(canvas);
  }
  if (selectedCueId) {
    const edition = type === "edition" && editionId
      ? project.editions.find((item) => item.id === editionId)
      : undefined;
    const cue = edition?.story.cues.find((item) => item.id === selectedCueId);
    if (!cue) {
      setNotice("That cue is no longer in the selected edition.", true);
      return;
    }
    canvas.selectedCueId = cue.id;
    if (selectedActionId && cue.actions.some((action) => action.id === selectedActionId)) {
      canvas.selectedActionId = selectedActionId;
    } else {
      delete canvas.selectedActionId;
    }
  }
  chatState.activeCanvasInstanceId = canvas.instanceId;
  if (type === "edition" && editionId) {
    chatState.selectedEditionId = editionId;
    chatSelectedEditionId = editionId;
    view = { kind: "edition", id: editionId };
  } else if (type === "project" || type === "references") {
    view = { kind: type };
  } else {
    return;
  }
  if (returnFocusId) {
    canvasReturnFocusId = returnFocusId;
    if (rememberOpener) {
      canvasOpeners.set(canvas.instanceId, returnFocusId);
    }
  }
  render();
  if (persist) {
    void persistChatState();
  }
  if (canvasReturnFocusId) {
    document.getElementById(canvasReturnFocusId)?.focus();
    canvasReturnFocusId = "";
  }
}

function renderSharedBrowserPane(): void {
  const isOpen = m1dBrowserPaneOpen || m1dReferenceBrowserState !== null;
  const active = browserHost.contains(document.activeElement)
    ? document.activeElement as HTMLElement
    : null;
  const activeId = active?.id;
  const selection = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
    ? [active.selectionStart, active.selectionEnd] as const
    : null;
  const browserVisible = isM1dBrowserVisible();
  browserHost.hidden = !browserVisible;
  const viewportMenu = browserHost.querySelector?.<HTMLDetailsElement>("#m1d-browser-viewport");
  if (viewportMenu?.open) viewportMenu.open = false;
  if (typeof m1dViewportMenuOpenAttempt === "number") m1dViewportMenuOpenAttempt++;
  for (const token of m1dViewportMenuOverlayTokens) {
    if (typeof clearM1dViewportMenuSnapshot === "function") clearM1dViewportMenuSnapshot(token);
    setRendererOverlayOpen(token, false);
  }
  m1dViewportMenuOverlayTokens.clear();
  if (typeof clearM1dViewportMenuSnapshot === "function") clearM1dViewportMenuSnapshot();
  if (!isOpen) {
    browserHost.replaceChildren();
    return;
  }
  browserHost.replaceChildren(createM1dReferenceBrowserPanel());
  if (typeof layoutM1dReferenceBrowser === "function") {
    void layoutM1dReferenceBrowser();
  }
  updateM1dReferenceBrowserPanel();
  if (activeId) {
    const replacement = document.getElementById(activeId);
    if (replacement instanceof HTMLElement) {
      replacement.focus();
      if (selection && (replacement instanceof HTMLInputElement || replacement instanceof HTMLTextAreaElement)) {
        replacement.setSelectionRange(selection[0], selection[1]);
      }
    }
  }
}

async function openSharedBrowser(): Promise<void> {
  if (packScreen && !packChatWorkspaceSnapshot && !packIntakeState) {
    if (!packLibraryChatState) packLibraryChatState = await window.demoCreator.getPackLibraryChat();
  }
  if (m1dBrowserOperationPending || m1dBrowserOpening || m1dDialogs.busy) {
    m1dBrowserNotice = "Wait for the current browser operation to finish.";
    render();
    return;
  }
  if (!packScreen && !project) {
    m1dBrowserNotice = "";
    render();
    return;
  }
  const hadPaneOpen = m1dBrowserPaneOpen;
  const hadTabActive = m1dBrowserTabActive;
  m1dBrowserPaneOpen = true;
  m1dBrowserTabActive = true;
  if (canvasPanelCollapsed) setPanelCollapsed("canvas", false);

  m1dBrowserOperationPending = true;
  m1dBrowserNotice = "Opening the app browser…";
  let finishOpening!: () => void;
  const openingPromise = new Promise<void>((resolve) => { finishOpening = resolve; });
  m1dBrowserOpening = openingPromise;
  render();
  const projectPath = activeProjectFilePath;
  const projectId = project?.id;
  const projectVersion = version;
  const previousBrowserId = m1dReferenceBrowserState?.browserId;
  let expectedOwnerGeneration: number;
  let openedBrowserId: string | null = null;
  let succeeded = false;
  const retireOpening = async (browserId: string): Promise<void> => {
    try {
      m1dBrowserCleanup.complete(browserId, await window.demoCreator.referenceBrowser.close(browserId));
      m1dOpeningClosePending.delete(browserId);
    } catch {
      m1dOpeningClosePending.add(browserId);
    }
    updateM1dCleanupButton();
  };
  try {
    const api = window.demoCreator.referenceBrowser;
    let request: Parameters<typeof api.openOwned>[0];
    if (packScreen) {
      const owner = await api.packOwner();
      let intake = packIntakeState && !packChatWorkspaceSnapshot ? packIntakeState : null;
      if (owner.kind === "pack-intake") {
        if (!intake || owner.intakeId !== intake.intakeId ||
            owner.revision !== intake.revision) {
          const current = await window.demoCreator.getPackIntake();
          if (current?.intakeId === owner.intakeId) {
            intake = current;
            packIntakeState = current;
            disposePackCreator?.refresh();
          }
        }
        if (!intake || owner.intakeId !== intake.intakeId ||
            owner.revision !== intake.revision) {
          throw new Error("The Pack intake owner changed.");
        }
      } else if (owner.kind === "pack-library") {
        if (packIntakeState || packChatWorkspaceSnapshot) {
          throw new Error("The Pack workspace owner changed.");
        }
      } else if (!packChatWorkspaceSnapshot ||
          owner.workspaceId !== packChatWorkspaceSnapshot.workspaceId ||
          owner.revision !== packChatWorkspaceSnapshot.revision) {
        throw new Error("The Pack workspace owner changed.");
      }
      expectedOwnerGeneration = owner.ownerGeneration;
      request = owner.kind === "pack-library"
        ? {
            kind: "pack-library",
            expectedRevision: 0,
            expectedOwnerGeneration: owner.ownerGeneration,
          }
        : {
            kind: owner.kind === "pack-intake" ? "pack-intake" : "pack",
            expectedRevision: owner.revision,
            expectedOwnerGeneration: owner.ownerGeneration,
          };
    } else {
      const owner = await api.projectOwner();
      if (owner.projectVersion !== projectVersion) {
        throw new Error("The project browser owner changed.");
      }
      expectedOwnerGeneration = owner.ownerGeneration;
      request = {
        kind: "project",
        expectedOwnerVersion: owner.projectVersion,
        expectedOwnerGeneration: owner.ownerGeneration
      };
    }
    let opened: Awaited<ReturnType<typeof api.openOwned>>;
    try {
      opened = await api.openOwned(request);
    } catch (error) {
      if (!packScreen || rendererErrorText(error) !== "The Pack workspace owner changed." ||
          packChatWorkspaceSnapshot) {
        throw error;
      }
      const refreshed = await window.demoCreator.getPackIntake();
      const currentOwner = await api.packOwner();
      if (!refreshed || currentOwner.kind !== "pack-intake" ||
          refreshed.intakeId !== currentOwner.intakeId ||
          refreshed.revision !== currentOwner.revision) {
        throw error;
      }
      packIntakeState = refreshed;
      expectedOwnerGeneration = currentOwner.ownerGeneration;
      request = {
        kind: "pack-intake",
        expectedRevision: refreshed.revision,
        expectedOwnerGeneration: currentOwner.ownerGeneration,
      };
      opened = await api.openOwned(request);
    }
    if (opened.kind === "cleanup-pending") {
      m1dBrowserCleanup.remember(opened.browserId);
      const cleanup = await api.retryCleanup(opened.browserId);
      m1dBrowserCleanup.complete(opened.browserId, cleanup);
      if (cleanup.kind === "closed") opened = await api.openOwned(request);
    }
    if (opened.kind === "cleanup-pending") {
      m1dBrowserCleanup.remember(opened.browserId);
      m1dBrowserNotice = "Closed browser tabs are still shutting down. Try again in a few seconds.";
      return;
    }
    openedBrowserId = opened.browserId;
    m1dBrowserCleanup.remember(opened.browserId);
    updateM1dCleanupButton();
    const current = await api.stateV3(opened.browserId);
    let livePackOwner: Awaited<ReturnType<typeof api.packOwner>> | null = null;
    if (packScreen) livePackOwner = await api.packOwner();
    const ownerStillMatches = packScreen
      ? current.ownerGeneration === expectedOwnerGeneration &&
        livePackOwner?.ownerGeneration === expectedOwnerGeneration &&
        ((livePackOwner.kind === "pack-intake" &&
          packIntakeState?.intakeId === livePackOwner.intakeId &&
          !packChatWorkspaceSnapshot) ||
          (livePackOwner.kind === "pack-library" &&
            !packIntakeState && !packChatWorkspaceSnapshot) ||
          (livePackOwner.kind === "pack-workspace" &&
            Boolean(packChatWorkspaceSnapshot &&
              packChatWorkspaceSnapshot.workspaceId === livePackOwner.workspaceId)))
      : project?.id === projectId && activeProjectFilePath === projectPath &&
        version === projectVersion && current.ownerGeneration === expectedOwnerGeneration;
    const noNewerOwnerState = !m1dReferenceBrowserState ||
      m1dReferenceBrowserState.ownerGeneration <= expectedOwnerGeneration;
    if (!ownerStillMatches || !noNewerOwnerState || current.kind !== "ready") {
      await retireOpening(opened.browserId);
      m1dBrowserNotice = "The browser owner changed while it was opening.";
      return;
    }
    if (livePackOwner?.kind === "pack-workspace") {
      packOwner = livePackOwner;
    }
    m1dReferenceBrowserState = current;
    succeeded = true;
    if (previousBrowserId !== current.browserId) {
      m1dReferenceId = null;
      m1dAddressValue = current.address ?? "";
      clearM1dPageData();
    } else if (!m1dAddressValue) {
      m1dAddressValue = current.address ?? "";
    }
    m1dBrowserCleanup.activate(current.browserId);
    m1dBrowserNotice = navigationNotice(current) ?? "Browser opened.";
    render();
    requestAnimationFrame(() => { void layoutM1dReferenceBrowser(); });
  } catch (error) {
    if (openedBrowserId && openedBrowserId !== previousBrowserId &&
        openedBrowserId !== m1dReferenceBrowserState?.browserId) {
      await retireOpening(openedBrowserId);
    }
    m1dBrowserNotice = rendererErrorText(error);
  } finally {
    if (!succeeded && m1dBrowserOpening === openingPromise &&
        m1dReferenceBrowserState?.browserId === previousBrowserId) {
      m1dBrowserPaneOpen = hadPaneOpen;
      m1dBrowserTabActive = hadTabActive;
    }
    m1dBrowserOperationPending = false;
    finishOpening();
    if (m1dBrowserOpening === openingPromise) m1dBrowserOpening = null;
    updateM1dCleanupButton();
    render();
    if (m1dBrowserPaneOpen && m1dBrowserTabActive) {
      document.getElementById("m1d-reference-browser-address")?.focus();
    }
    requestAnimationFrame(() => { void layoutM1dReferenceBrowser(); });
  }
}

function closeActiveCanvas(): void {
  if (!chatState?.activeCanvasInstanceId || isWorkspaceBusy()) {
    return;
  }
  closeCanvasInstance(chatState.activeCanvasInstanceId);
}

function closeCanvasInstance(instanceId: string, fromSdk = false): void {
  if (!chatState || isWorkspaceBusy()) {
    return;
  }
  const closingCanvas = chatState.canvases.find((canvas) => canvas.instanceId === instanceId);
  if (actionFormDraft && closingCanvas?.type === "edition" &&
      closingCanvas.editionId === actionFormDraft.editionId) {
    setNotice("Save or cancel the open action before closing this editor.", true);
    document.getElementById(`action-summary-${actionFormDraft.actionId}`)?.focus();
    return;
  }
  const closingId = instanceId;
  const openerId = canvasOpeners.get(closingId);
  canvasOpeners.delete(closingId);
  const index = chatState.canvases.findIndex((canvas) => canvas.instanceId === closingId);
  if (index < 0) return;
  const wasActive = chatState.activeCanvasInstanceId === closingId;
  const sdkCanvasStatus = sdkCanvasAvailability.get(closingId)?.status;
  if (!fromSdk && (sdkCanvasStatus === "available" || sdkCanvasStatus === "opening")) {
    void window.demoCreator.closeChatEditionCanvas(closingId).catch(() =>
      markSdkCanvasUnavailable(closingId)
    );
  }
  sdkCanvasAvailability.delete(closingId);
  chatState.canvases = chatState.canvases.filter((canvas) => canvas.instanceId !== closingId);
  const next = wasActive ? chatState.canvases[Math.max(0, index - 1)] ?? chatState.canvases[0] : undefined;
  if (wasActive) {
    chatState.activeCanvasInstanceId = next?.instanceId ?? null;
    if (next?.type === "edition" && next.editionId) {
      view = { kind: "edition", id: next.editionId };
      chatState.selectedEditionId = next.editionId;
      chatSelectedEditionId = next.editionId;
    } else {
      view = { kind: next?.type === "references" ? "references" : "project" };
    }
  }
  render();
  void persistChatState();
  if (wasActive && openerId && document.getElementById(openerId)) {
    document.getElementById(openerId)?.focus();
  } else if (wasActive && next) {
    const nextTab = next.type === "edition"
      ? document.getElementById("canvas-tab-editor")
      : null;
    const nextNavigation = document.getElementById(
      `nav-${next.type === "edition" ? `edition-${next.editionId}` : next.type}`
    );
    (nextTab ?? nextNavigation)?.focus();
  }
  canvasReturnFocusId = "";
}

function selectCanvasItem(
  editionId: string,
  cueId: string,
  actionId?: string,
  returnFocusId?: string
): void {
  const canvas = chatState?.canvases.find((item) =>
    item.type === "edition" && item.editionId === editionId
  );
  openCanvas(
    "edition",
    editionId,
    cueId,
    actionId,
    returnFocusId ?? (actionId ? `select-action-${actionId}` : `select-cue-${cueId}`),
    false,
    true,
    Boolean(returnFocusId),
    canvas?.instanceId
  );
  if (canvas && sdkCanvasAvailability.get(canvas.instanceId)?.status === "available") {
    void window.demoCreator.selectChatEditionCanvasItem(
      canvas.instanceId,
      version,
      editionId,
      cueId,
      actionId
    ).catch(() => markSdkCanvasUnavailable(canvas.instanceId));
  }
}

function markSdkCanvasUnavailable(instanceId: string): void {
  const ownerEpoch = sdkCanvasEpochs.get(instanceId) ?? 0;
  sdkCanvasAvailability.set(instanceId, { status: "unavailable", ownerEpoch });
  renderCanvasHost();
}

function receiveSdkCanvasStatus(status: SdkCanvasStatus): void {
  const canvas = chatState?.canvases.find((item) => item.instanceId === status.instanceId);
  if (!canvas || canvas.projectId !== project?.id) return;
  const currentEpoch = sdkCanvasEpochs.get(status.instanceId) ?? 0;
  if (status.ownerEpoch < currentEpoch) return;
  sdkCanvasEpochs.set(status.instanceId, status.ownerEpoch);
  if (status.status === "closed") {
    if (isWorkspaceBusy()) {
      markSdkCanvasUnavailable(status.instanceId);
      return;
    }
    sdkCanvasAvailability.delete(status.instanceId);
    closeCanvasInstance(status.instanceId, true);
    return;
  }
  sdkCanvasAvailability.set(status.instanceId, {
    status: status.status,
    ownerEpoch: status.ownerEpoch
  });
  renderCanvasHost();
}

function receiveSdkCanvasNavigation(navigation: SdkCanvasNavigation): boolean {
  const currentEpoch = sdkCanvasEpochs.get(navigation.instanceId) ?? 0;
  if (navigation.ownerEpoch < currentEpoch) return false;
  sdkCanvasEpochs.set(navigation.instanceId, navigation.ownerEpoch);
  if (
    !project ||
    !chatState ||
    project.id !== navigation.projectId ||
    version !== navigation.projectVersion ||
    !project.editions.some((item) => item.id === navigation.editionId)
  ) {
    markSdkCanvasUnavailable(navigation.instanceId);
    setNotice("The SDK canvas is stale. The local editor remains open.", true);
    return false;
  }
  if (isWorkspaceBusy()) {
    markSdkCanvasUnavailable(navigation.instanceId);
    setNotice("The SDK canvas is unavailable while the workspace is busy. The local editor remains open.", true);
    return false;
  }
  if (navigation.type === "close") {
    if (!chatState.canvases.some((item) => item.instanceId === navigation.instanceId)) return false;
    closeCanvasInstance(navigation.instanceId, true);
    return !chatState.canvases.some((item) => item.instanceId === navigation.instanceId);
  }
  const editorCanvas = chatState.canvases.find((item) =>
    item.instanceId === navigation.instanceId &&
    item.type === "edition" &&
    item.editionId === navigation.editionId
  );
  if (!editorCanvas) {
    return false;
  }
  const edition = project.editions.find((item) => item.id === navigation.editionId);
  const cue = navigation.selectedCueId
    ? edition?.story.cues.find((item) => item.id === navigation.selectedCueId)
    : undefined;
  if (navigation.selectedCueId && (!cue ||
      (navigation.selectedActionId && !cue.actions.some((item) => item.id === navigation.selectedActionId)))) {
    markSdkCanvasUnavailable(navigation.instanceId);
    setNotice("The SDK canvas selection is stale. The local editor remains open.", true);
    return false;
  }
  openCanvas(
    "edition",
    navigation.editionId,
    navigation.selectedCueId,
    navigation.selectedActionId,
    "",
    false,
    true,
    false,
    navigation.instanceId
  );
  const selectedCanvas = chatState.canvases.find((item) => item.instanceId === navigation.instanceId);
  return chatState.activeCanvasInstanceId === navigation.instanceId &&
    view.kind === "edition" &&
    view.id === navigation.editionId &&
    (!navigation.selectedCueId || selectedCanvas?.selectedCueId === navigation.selectedCueId) &&
    (!navigation.selectedActionId || selectedCanvas?.selectedActionId === navigation.selectedActionId);
}

function receiveSdkSessionEvent(fact: SdkSessionEventFact): void {
  const currentRequestId = chatStream?.requestId || chatCandidate?.requestId;
  if (fact.requestId !== currentRequestId) return;
  chatPanel.dataset.sdkSessionEventId = fact.event.id;
  chatPanel.dataset.sdkSessionEventType = fact.event.type;
  chatPanel.dataset.sdkSessionEventTime = fact.event.timestamp;
}

function voiceControllerStatusText(): string {
  const state = localVoiceController?.state;
  if (!state || state.phase === "idle") {
    return state?.notice ?? "";
  }
  if (state.notice) return state.notice;
  if (state.phase === "requesting-permission") return "Waiting for microphone permission.";
  if (state.phase === "preparing") {
    if (state.preparation === "downloading") {
      return state.progress === undefined
        ? "Downloading the speech model."
        : `Downloading the speech model: ${Math.round(state.progress)}%.`;
    }
    return "Loading the speech model.";
  }
  if (state.phase === "recording") return "Recording. Select Stop when finished.";
  if (state.phase === "transcribing") return "Transcribing locally.";
  if (state.phase === "cancelling") return "Stopping voice input and confirming cleanup.";
  if (state.phase === "cancelled") return "Voice input was cancelled.";
  if (state.phase === "review") return "Review the transcript before you use it. It has not been sent.";
  switch (state.error) {
    case "permission-denied": return "Microphone permission was denied. Allow access in Windows settings, then try again.";
    case "device-lost": return "The microphone is not available. Check the device, then try again.";
    case "cleanup-failed": return localVoiceController?.sendBlocked
      ? "Voice cleanup needs confirmation. Voice input is blocked until cleanup succeeds."
      : "Voice cleanup failed. Close and reopen Demo Creator, then try again.";
    case "not-ready": return "Local voice input is unavailable. Close and reopen Demo Creator, then try again.";
    case "busy": return "Another voice operation is running. Wait for it to finish, then try again.";
    case "model-not-found": return "The speech model was not found. Try again.";
    case "network": return `Could not download the speech model. Check your connection.${state.detail ? ` ${state.detail}` : ""}`;
    case "disk": return `Could not save the speech model. Check your available disk space.${state.detail ? ` ${state.detail}` : ""}`;
    case "invalid-audio": return "The audio was not valid. Try again.";
    case "audio-limit": return "The recording reached its audio limit.";
    case "backpressure": return "Audio could not be sent in time. Try again.";
    case "invalid-output": return "The local engine returned invalid text.";
    case "output-limit": return "The local engine returned too much text.";
    case "timeout": return `${state.detail ?? "Local voice input timed out."} Try again.`;
    case "resource-limit": return "Local voice input reached a resource limit. Close other apps, then try again.";
    case "engine-failed": return `Local voice input failed.${state.detail ? ` ${state.detail}` : ""} Try again.`;
    case "capture-error": return "Audio capture failed. Check the microphone, then try again.";
    default: return "Local voice input failed. Try again.";
  }
}

let voiceAnnouncementPhase = "";
let voiceAnnouncementTimer: ReturnType<typeof setTimeout> | null = null;
let voiceAnnouncedProgress = -1;
let voiceModelDownloadSucceeded = false;
let voiceModelDownloadSuccessTimer: ReturnType<typeof setTimeout> | null = null;

function renderVoiceSettingsControlsUi(): void {
  const state = localVoiceController?.state;
  const downloadActive = voiceModelDownloadPending &&
    (state?.phase === "requesting-permission" || state?.phase === "preparing" || state?.phase === "cancelling");
  const progressAvailable = downloadActive && state?.phase === "preparing" &&
    state.preparation === "downloading" && typeof state.progress === "number" &&
    Number.isFinite(state.progress);
  voiceSettingsControls.modelRadio.checked =
    voicePreferences.selectedModel === voiceSettingsControls.modelRadio.value;
  voiceSettingsControls.modelStatus.textContent = downloadActive
    ? state?.phase === "cancelling" ? "Cancelling…"
      : progressAvailable ? `Downloading ${Math.round(state!.progress!)}%`
      : state?.preparation === "loading" ? "Loading…" : "Downloading…"
    : localVoiceModelInstalled === true ? "Installed"
    : localVoiceModelInstalled === false ? "Not installed · about 800 MB"
    : "Checking…";
  voiceSettingsControls.downloadButton.hidden = localVoiceModelInstalled === true;
  updateFluentButton(voiceSettingsControls.downloadButton, {
    icon: "download",
    disabled: downloadActive || voiceSetupAttemptPending || voiceModelInstallPending ||
      Boolean(localVoiceController?.sendBlocked) || (state?.phase === "error" && state.error === "cleanup-failed"),
    ariaLabel: "Download Nemotron 3.5 (Multilingual)",
    tooltip: "Download Nemotron 3.5 (Multilingual)",
    children: "Download"
  });
  voiceSettingsControls.cancelDownloadButton.hidden = !downloadActive;
  voiceSettingsControls.cancelDownloadButton.disabled = state?.phase === "cancelling";
  voiceSettingsControls.installSourceButton.disabled = downloadActive || voiceModelInstallPending;
  if (voiceModelInstallPending || downloadActive) {
    voiceSettingsControls.installOptions.hidden = true;
    voiceSettingsControls.installSourceButton.setAttribute("aria-expanded", "false");
  }
  voiceSettingsControls.installZipButton.disabled = voiceModelInstallPending || downloadActive;
  voiceSettingsControls.installFolderButton.disabled = voiceModelInstallPending || downloadActive;
  voiceSettingsControls.installCancelButton.hidden = !voiceModelInstallPending;
  voiceSettingsControls.deviceSelect.disabled = voiceMicrophoneTestPending;
  voiceSettingsControls.deviceSelect.value = voiceInputDevices.some((device) =>
    device.deviceId === voicePreferences.deviceId) ? voicePreferences.deviceId : "";
  voiceSettingsControls.deviceNote.textContent = voiceDeviceNote;
  voiceSettingsControls.deviceNote.hidden = !voiceDeviceNote;
  voiceSettingsControls.testButton.disabled = voiceMicrophoneTestPending;
  voiceSettingsControls.testStatus.hidden = !voiceSettingsControls.testStatus.textContent;
  voiceSettingsControls.pushToTalkSwitch.checked = voicePreferences.pushToTalk;
  voiceSettingsControls.pushToTalkSwitch.disabled = Boolean(localVoiceController?.sendBlocked);
  if (voiceShortcutRecording) {
    voiceSettingsControls.shortcutButton.textContent = "Press a shortcut, or Escape to cancel";
  } else {
    const keys = formatVoiceShortcut(voicePreferences.shortcut).split(" + ");
    voiceSettingsControls.shortcutButton.replaceChildren(...keys.flatMap((key, index) => {
      const chip = document.createElement("span");
      chip.className = "voice-shortcut-key";
      chip.textContent = key;
      if (index === 0) return [chip];
      const separator = document.createElement("span");
      separator.className = "voice-shortcut-joiner";
      separator.setAttribute("aria-hidden", "true");
      separator.textContent = "+";
      return [separator, chip];
    }));
  }
  voiceSettingsControls.shortcutButton.setAttribute("aria-label", voiceShortcutRecording
    ? "Press a keyboard shortcut, or Escape to cancel"
    : `Keyboard shortcut: ${formatVoiceShortcut(voicePreferences.shortcut)}`);
  voiceSettingsControls.shortcutStatus.hidden = !voiceSettingsControls.shortcutStatus.textContent;
}

async function refreshVoiceInputDevices(): Promise<void> {
  try {
    voiceInputDevices = (await navigator.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === "audioinput" && device.deviceId && device.deviceId !== "default");
    const select = voiceSettingsControls.deviceSelect;
    select.replaceChildren(new Option("System default", ""));
    voiceInputDevices.forEach((device, index) => {
      const option = new Option(device.label || `Microphone ${index + 1}`, device.deviceId);
      select.append(option);
    });
    const selectedExists = !voicePreferences.deviceId ||
      voiceInputDevices.some((device) => device.deviceId === voicePreferences.deviceId);
    if (!selectedExists) {
      voiceDeviceNote = "The selected microphone is unavailable. System default is in use.";
    } else if (voiceDeviceNote.startsWith("The selected microphone is unavailable.")) {
      voiceDeviceNote = "";
    }
    renderVoiceSettingsControlsUi();
  } catch {
    voiceInputDevices = [];
    voiceDeviceNote = "Could not list microphones. System default is in use.";
    renderVoiceSettingsControlsUi();
  }
}

async function saveVoicePreferences(value: unknown): Promise<boolean> {
  let next: VoicePreferences;
  try {
    next = parseVoicePreferences(value);
  } catch {
    setNotice("Voice settings are not valid.", true);
    return false;
  }
  const previous = voicePreferences;
  const generation = ++voicePreferencesSaveGeneration;
  voicePreferences = next;
  renderVoiceSettingsControlsUi();
  try {
    await window.demoCreator.setVoicePreferences(next);
    return true;
  } catch {
    if (generation === voicePreferencesSaveGeneration) {
      voicePreferences = previous;
      renderVoiceSettingsControlsUi();
      setNotice("Voice settings could not be saved.", true);
    }
    return false;
  }
}

async function loadVoicePreferences(): Promise<void> {
  try {
    voicePreferences = parseVoicePreferences(await window.demoCreator.getVoicePreferences());
  } catch {
    setNotice("Voice settings could not be loaded.", true);
  }
  renderVoiceSettingsControlsUi();
  await refreshVoiceInputDevices();
}

function renderVoiceControllerUi(): void {
  const state = localVoiceController?.state ?? { phase: "idle" as const };
  const recording = state.phase === "recording";
  const preparing = state.phase === "preparing";
  if (voiceModelDownloadPending && state.modelDownloaded) {
    invalidateVoiceSetupStatus();
    localVoiceModelInstalled = true;
    voiceModelDownloadPending = false;
    voiceModelDownloadSucceeded = true;
    voiceModelInstallMessage = "Speech model downloaded. Select Dictate to start.";
    if (voiceModelDownloadSuccessTimer) clearTimeout(voiceModelDownloadSuccessTimer);
    voiceModelDownloadSuccessTimer = setTimeout(() => {
      voiceModelDownloadSucceeded = false;
      voiceModelDownloadSuccessTimer = null;
      renderChatPanel();
    }, 3000);
  } else if (voiceModelDownloadPending && (state.phase === "error" || state.phase === "cancelled")) {
    if (state.phase === "error") {
      voiceModelInstallMessage = state.error === "cleanup-failed"
        ? localVoiceController?.sendBlocked
          ? "Voice cleanup failed. Close Settings and select Retry cleanup in Chat."
          : "Voice cleanup failed. Close and reopen Demo Creator, then try again."
        : voiceControllerStatusText();
    } else {
      voiceModelInstallMessage = "Model download cancelled. Select Download to try again.";
    }
    voiceModelDownloadPending = false;
  }
  if (!state.modelDownloaded && voiceModelDownloadSuccessTimer) {
    clearTimeout(voiceModelDownloadSuccessTimer);
    voiceModelDownloadSuccessTimer = null;
    voiceModelDownloadSucceeded = false;
  }
  if (state.phase === "error" && state.error === "model-not-found" && localVoiceModelInstalled !== false) {
    invalidateVoiceSetupStatus();
    localVoiceModelInstalled = false;
  }
  const downloadActive = voiceModelDownloadPending &&
    (state.phase === "requesting-permission" || preparing || state.phase === "cancelling");
  const preparingDictation = preparing && !downloadActive;
  chatVoiceDownloadCancelButton.disabled = state.phase === "cancelling";
  renderVoiceSettingsControlsUi();
  const microphoneUnavailable = chatRequestActive || chatBusy || packChatRequestActive || packChatBusy ||
    welcomeRequestActive || welcomeStopping || welcomeChatLoading || voiceModelInstallPending || downloadActive ||
    (isDirectorChatComposer() && directorSendPending) ||
    state.phase === "requesting-permission" ||
    state.phase === "transcribing" ||
    state.phase === "cancelling" ||
    state.phase === "review" ||
    (state.phase === "error" && state.error === "cleanup-failed");
  const microphoneAction = recording ? "stop"
    : preparingDictation ? "cancel-loading"
    : "";
  const microphoneLabel = recording ? "Stop"
    : preparingDictation ? "Cancel loading"
    : "";
  const microphoneAriaLabel = recording ? "Stop dictation"
    : preparingDictation ? "Cancel loading"
    : "Dictate";
  updateFluentButton(chatMicrophone, {
    icon: recording ? "stop" : preparingDictation ? "dismiss" : "microphone",
    disabled: microphoneUnavailable,
    ariaLabel: microphoneAriaLabel,
    tooltip: microphoneAriaLabel,
    children: microphoneLabel
  });
  if (microphoneAction) chatMicrophone.dataset.voiceAction = microphoneAction;
  else delete chatMicrophone.dataset.voiceAction;
  const cleanupFailed = state.phase === "error" && state.error === "cleanup-failed";
  chatVoiceCancelButton.hidden = !downloadActive && !localVoiceController?.sendBlocked;
  const cancelLabel = cleanupFailed ? "Retry cleanup" : downloadActive ? "Cancel download" : "Cancel voice input";
  chatVoiceCancelButton.dataset.voiceAction = cleanupFailed ? "retry-cleanup" : downloadActive ? "cancel-download" : "cancel";
  updateFluentButton(chatVoiceCancelButton, {
    icon: cleanupFailed ? "sync" : "dismiss",
    disabled: state.phase === "cancelling",
    ariaLabel: cancelLabel,
    tooltip: cancelLabel,
    children: cleanupFailed ? "Retry cleanup" : downloadActive ? "Cancel download" : "Cancel"
  });
  chatVoiceStatus.dataset.error = String(state.phase === "error");
  chatVoiceStatus.textContent = voiceModelDownloadSucceeded
    ? "Speech model downloaded. Select Dictate to start."
    : voiceControllerStatusText();
  chatVoiceStatus.title = chatVoiceStatus.textContent;
  chatVoiceStatus.hidden = chatVoiceStatus.textContent.length === 0;
  chatVoiceStatusRow.hidden = chatVoiceStatus.hidden && chatVoiceCancelButton.hidden;
  voiceInstallSettingsStatus.textContent = voiceModelInstallMessage;
  voiceInstallSettingsStatus.dataset.error = String(
    voiceModelInstallMessage.startsWith("Could not ") || (state.phase === "error" && Boolean(voiceModelInstallMessage))
  );
  voiceInstallSettingsStatus.hidden = !voiceModelInstallMessage;
  const announcementPhase = preparing ? `preparing-${state.preparation}` : `${state.phase}-${state.error ?? ""}`;
  if (announcementPhase !== voiceAnnouncementPhase) {
    const alreadyPreparing = voiceAnnouncementPhase.startsWith("preparing-");
    voiceAnnouncementPhase = announcementPhase;
    const announce = () => {
      voiceAnnouncementTimer = null;
      const current = localVoiceController?.state;
      if (current?.phase === "preparing" && current.preparation === "downloading") {
        voiceAnnouncedProgress = current.progress === undefined ? -1 : Math.floor(current.progress / 10);
        chatVoiceAnnouncement.textContent = current.progress === undefined
          ? "Downloading the speech model."
          : `Downloading the speech model: ${Math.round(current.progress)}%.`;
      } else {
        voiceAnnouncedProgress = -1;
        chatVoiceAnnouncement.textContent = current?.phase === "preparing"
          ? "Loading the speech model."
          : voiceModelDownloadSucceeded
            ? "Speech model downloaded. Select Dictate to start."
            : voiceControllerStatusText();
      }
    };
    if (preparing && !alreadyPreparing) {
      voiceAnnouncementTimer = setTimeout(announce, 500);
    } else if (!preparing || !voiceAnnouncementTimer) {
      if (voiceAnnouncementTimer) clearTimeout(voiceAnnouncementTimer);
      announce();
    }
  } else if (preparing && state.preparation === "downloading" && !voiceAnnouncementTimer &&
      state.progress !== undefined && Math.floor(state.progress / 10) > voiceAnnouncedProgress) {
    voiceAnnouncedProgress = Math.floor(state.progress / 10);
    chatVoiceAnnouncement.textContent = `Downloading the speech model: ${Math.round(state.progress)}%.`;
  }
  chatVoiceReview.hidden = state.phase !== "review";
  chatVoiceTranscript.value = state.phase === "review" ? state.transcript ?? "" : "";
  chatVoiceInsertButton.disabled = state.phase !== "review";
  chatVoiceDiscardButton.disabled = state.phase !== "review";
}

function chatAgentLabel(
  isPackWorkspace: boolean,
  isComponentPack = false,
): "Component Pack agent" | "Pack agent" | "Demo agent" {
  if (!isPackWorkspace) return "Demo agent";
  return isComponentPack ? "Component Pack agent" : "Pack agent";
}

function isDirectorChatComposer(): boolean {
  return isHomeDestination() && !welcomeSetupOpen && !packScreen &&
    directorDestination === "chief-director";
}

function restoreChatComposerControls(): void {
  if (composerSettings.host.parentElement !== chatSettingsControls) {
    chatSettingsControls.append(composerSettings.host);
  }
  if (copilotUsageControl.parentElement !== chatComposerToolbar) {
    chatSendButton.before(copilotUsageControl);
  }
  if (chatMicrophone.parentElement !== chatComposerToolbar) {
    chatSendButton.before(chatMicrophone);
  }
  if (chatVoiceStatusRow.parentElement !== chatForm) {
    chatVoiceAnnouncement.before(chatVoiceStatusRow);
  }
  if (chatVoiceReview.parentElement !== chatForm) {
    chatVoiceAnnouncement.after(chatVoiceReview);
  }
  directorMessageInput = null;
  directorVoiceDraftKey = null;
}

function renderChatPanel(): void {
  const isInbox = isHomeDestination() && !welcomeSetupOpen && !packScreen;
  const isWelcome = isHomeDestination() && welcomeSetupOpen && !packScreen;
  const isAcceptedPackView = Boolean(packScreen && disposePackCreator?.activeAcceptedPack());
  const isPackChat = packScreen && !isAcceptedPackView;
  chatPanel.hidden = isAcceptedPackView;
  chatPanel.inert = isAcceptedPackView;
  workspaceBody.classList.toggle("pack-accepted-detail", isAcceptedPackView);
  chatPanel.classList.toggle("chat-panel-inbox", isInbox);
  workspaceBody.classList.toggle("home-inbox", isInbox);
  renderChatRecipient();
  if (isInbox || isAcceptedPackView) {
    directorMessageInput = isInbox && directorDestination === "chief-director"
      ? directorMessageInput
      : null;
    return;
  }
  restoreChatComposerControls();
  mustGet<HTMLElement>(".chat-header h2").textContent = isWelcome
    ? "Welcome chat"
    : isPackChat
      ? (() => {
          const name = packChatWorkspaceSnapshot?.brief.product.name?.trim() ||
            packIntakeState?.scope.productName.trim();
          return name ? `${name} Pack chat` : "Packs chat";
        })()
      : selectedProjectConversation?.kind === "agent-task"
        ? selectedProjectConversation.label
        : `${project?.name || "Project"} chat`;
  updateM1dReferenceBrowserPanel();
  mustGet<HTMLElement>("#chat-agent-label").textContent = chatAgentLabel(isPackChat,
    Boolean(packChatWorkspaceSnapshot && !("kind" in packChatWorkspaceSnapshot)));
  chatPanel.classList.toggle("chat-panel-welcome", isWelcome);
  chatPanel.classList.toggle("chat-panel-pack", isPackChat);
  renderPackChatToolStatus();
  chatContextButton.hidden = isPackChat;
  chatMentionTokensContainer.hidden = !isPackChat && chatMentions.length === 0;
  chatImageTiles.hidden = isPackChat;
  chatStateStatus.hidden = isPackChat;
  newChatButton.hidden = isWelcome || isPackChat;
  const newChatDisabledReason = isPackChat ? "Pack Chat uses its Pack workspace history."
    : chatRequestActive ? "Stop the response before starting a new chat."
    : newChatResetPending ? "Starting a new chat…"
    : chatBusy ? "Wait for the current operation to finish."
    : m1dPageAcquisitionPending ? "Wait for the page snapshot to finish."
    : localVoiceController?.sendBlocked ? "Stop voice input before starting a new chat."
    : metadataNeedsRetry || metadataSavePendingCount > 0 ? "Wait for chat metadata saving to finish."
    : projectTransitioning ? "Wait for the project change to finish."
    : "";
  updateFluentButton(newChatButton, {
    disabled: isWelcome || isPackChat || !project || !getChatSelection().editionIds.length || Boolean(newChatDisabledReason),
    tooltip: newChatDisabledReason || "Start a new chat"
  });
  renderM1dPageSnapshotChip();
  if (isPackChat) mustGet<HTMLElement>("#chat-page-snapshot").replaceChildren();
  const messageLabel = chatMessageInput.closest("label")?.querySelector("span");
  const isPackIntake = isPackChat && !packChatWorkspaceSnapshot;
  if (messageLabel) messageLabel.textContent = isPackChat ? "Message Pack Chat" : isWelcome
    ? "Message to help set up a project"
    : "Describe the story change";
  chatMessageInput.placeholder = isPackIntake ? "Describe the Pack you want…"
    : isPackChat ? "Ask about this Pack or describe a change…"
    : isWelcome
    ? "Describe the project you want to create…"
    : "Describe the story change…";
  if (!isWelcome && !isPackChat) refreshChatMentions();
  renderChatCommandPicker();
  renderChatHistory();
  if (isPackChat) {
    renderPackChatLiveCard();
    chatPreview.hidden = true;
  } else {
    renderChatLiveCard();
    renderChatPreview();
  }

  renderCopilotStatus();
  const previousEdition = chatSelectedEditionId ||
    (view.kind === "edition" ? view.id : chatState?.selectedEditionId ?? "");
  const editionOptions: Array<{ value: string; label: string; disabled?: boolean }> = [];
  if (project?.editions.length) {
    for (const edition of project.editions) {
      editionOptions.push({
        value: edition.id,
        label: getMentionDisplayLabel("edition", edition.id) ?? edition.name
      });
    }

    chatSelectedEditionId = project.editions.some((edition) => edition.id === previousEdition)
      ? previousEdition
      : project.editions[0]?.id ?? "";
  } else {
    editionOptions.push({
      value: "",
      label: project ? "Add an edition to start" : "Open a project",
      disabled: true
    });
    chatSelectedEditionId = "";
  }
  chatEditionSelect.setOptions(editionOptions, chatSelectedEditionId);
  chatEditionSelect.disabled = !project || !project.editions.length || chatBusy;

  const modelOptions = modelChoices.length
    ? modelChoices.map((choice) => ({ value: choice.id, label: choice.name }))
    : [{
        value: "",
        label: checkingCopilot ? "Checking…" : "Check Copilot",
        disabled: true
      }];
  chatModelSelect.setOptions(modelOptions, selectedModelId);
  const welcomeBusy = welcomeRequestActive || welcomeStopping || welcomeChatLoading;
  chatModelSelect.disabled = !copilotReady || !modelChoices.length || chatBusy || (isWelcome && welcomeBusy);
  const activeModel = modelChoices.find((choice) => choice.id === selectedModelId);
  const supportedEfforts = activeModel?.supportsReasoningEffort
    ? activeModel.supportedReasoningEfforts
    : [];
  if (activeModel && !supportedEfforts.includes(selectedReasoningEffort)) {
    selectedReasoningEffort = "";
  }
  chatEffortSelect.setOptions([
    { value: "", label: "Default" },
    ...supportedEfforts.map((effort) => ({ value: effort, label: effort }))
  ], selectedReasoningEffort);
  chatEffortSelect.disabled = !activeModel?.supportsReasoningEffort || chatBusy ||
    (isWelcome && welcomeBusy) || checkingCopilot;
  const requestInFlight = chatBusy || (isWelcome && welcomeBusy) || checkingCopilot ||
    packChatBusy || packChatRequestActive || packIntakeRequestActive ||
    packLibraryChatRequestActive;
  composerSettings.update({
    models: modelChoices, modelId: selectedModelId, effort: selectedReasoningEffort,
    disabled: requestInFlight,
    onModel: selectComposerModel, onEffort: selectComposerEffort,
    onMenuOpenChange: (token, open) => setRendererOverlayOpen(token, open),
    ...(isPackChat || !isHomeDestination() ? {
      packControls: {
        mode: isPackChat ? packChatExecutionMode : storyChatExecutionMode,
        onMode: isPackChat ? setPackChatExecutionMode : setStoryChatExecutionMode,
      },
    } : {}),
    toolPermissions: {
      allSitesEnabled: packBrowserAllSitesEnabled,
      allSitesBusy: packBrowserAllSitesBusy,
      allSitesError: packBrowserAllSitesError,
      onAllSitesChange: (enabled) => { void setPackBrowserAllSitesEnabled(enabled); },
    },
  });
  const effortField = mustGet<HTMLElement>("#chat-effort-field");
  effortField.hidden = !activeModel?.supportsReasoningEffort;
  if (localVoiceController) {
    void localVoiceController.onTargetChanged().finally(renderVoiceControllerUi);
  }
  if (isPackChat) {
    renderPackChatControls();
    renderVoiceControllerUi();
    return;
  }

  chatModelCapabilityDescription.textContent = [
    ...(activeModel?.maxContextWindowTokens
      ? [`Context window: ${activeModel.maxContextWindowTokens.toLocaleString()} tokens.`]
      : []),
    ...(activeModel?.supportsReasoningEffort
      ? [`Reasoning effort: ${selectedReasoningEffort || "Default"}.`]
      : []),
    ...(isWelcome ? [] : imageCapabilityDescription(activeModel)),
    ...(!activeModel ? ["Check Copilot in Settings to see available models."] : [])
  ].filter(Boolean).join(" ");

  if (isWelcome) {
    chatEditionSelect.disabled = true;
    chatContextSummary.hidden = true;
    chatLiveCard.hidden = true;
    chatPreview.hidden = !showRequestDiagnostics || !welcomeRequestDetails;
    const allowRevokeInActive = welcomeRequestActive && packBrowserAllSitesEnabled;
    chatMessageInput.disabled = (welcomeBusy && !allowRevokeInActive) ||
      !welcomeChatContextId || Boolean(welcomeChatLoadError) ||
      welcomeChatLoading || welcomeStopping;
    const canSend = !localVoiceController?.sendBlocked && (
      isClearChatCommand(chatMessageInput.value) ||
      Boolean(parsePackSlashCommand(chatMessageInput.value))
      ? Boolean(
        !welcomeChatLoading &&
        welcomeChatContextId &&
        !welcomeChatLoadError &&
        !welcomeSetupContinuationInFlight &&
        !welcomeChatState.creationAttempt &&
        !welcomeStopping
      )
      : Boolean(
        !welcomeChatLoading &&
        welcomeChatContextId &&
        !welcomeChatLoadError &&
        !welcomeMetadataNeedsRetry &&
        !welcomeSetupContinuationInFlight &&
        !welcomeProposal &&
        !welcomeChatState.creationAttempt &&
        copilotReady &&
        selectedModelId &&
        welcomeChatState.draft.trim() &&
        !welcomeRequestActive &&
        !welcomeStopping
      ));
    const sendButton = mustGet<HTMLButtonElement>("#chat-send");
    updateFluentButton(sendButton, {
      icon: welcomeRequestActive ? "stop" : "send",
      disabled: welcomeRequestActive ? false : !canSend,
      ariaLabel: welcomeRequestActive ? "Stop response" : "Send message",
      tooltip: welcomeRequestActive ? "Stop response"
        : !welcomeChatContextId || welcomeChatLoading ? "Loading Welcome Chat"
        : welcomeChatLoadError ? "Retry loading Home Chat"
        : welcomeMetadataNeedsRetry ? "Retry saving Welcome Chat before sending"
        : welcomeChatState.creationAttempt ? "Retry or resolve the saved project creation first"
        : welcomeProposal ? "Review or discard the project proposal first"
        : localVoiceController?.sendBlocked ? "Stop local voice input before sending"
        : !copilotReady || !selectedModelId ? "Check Copilot and choose an available model"
        : !welcomeChatState.draft.trim() ? "Enter a message to send"
        : welcomeStopping ? "Wait for the stopped request to finish"
        : "Send message"
    });
    retryChatStateButton.textContent = "Retry saving Welcome Chat";
    retryChatStateButton.classList.toggle("hidden", !welcomeMetadataNeedsRetry);
    renderVoiceControllerUi();
    return;
  }

  const selectedEdition = project?.editions.find((edition) =>
    edition.id === chatSelectedEditionId
  );
  const selectedEditionName = selectedEdition
    ? getMentionDisplayLabel("edition", selectedEdition.id) ?? selectedEdition.name
    : "No edition selected";
  const selection = getChatSelection();
  const targetEdition = selection.editionIds.length === 1
    ? project?.editions.find((edition) => edition.id === selection.editionIds[0])
    : undefined;
  const targetEditionName = targetEdition
    ? getMentionDisplayLabel("edition", targetEdition.id) ?? targetEdition.name
    : selection.editionIds.length ? "Missing edition" : selectedEditionName;
  chatContextSummary.hidden = !project || !selection.editionIds.length;
  chatContextEdition.textContent = selection.editionIds.length > 1
    ? `${selection.editionIds.length} target editions`
    : targetEditionName;
  mustGet<HTMLElement>("#chat-description-draft").hidden = view.kind !== "edition";
  updateFluentButton(mustGet<HTMLButtonElement>("#chat-mention-action"), { disabled: !project || chatBusy });
  updateFluentButton(mustGet<HTMLButtonElement>("#chat-references-action"), { disabled: !project || chatBusy });
  const draftDisabledReason = !project ? "Open a project."
    : !copilotReady || !selectedModelId ? "Check Copilot and choose an available model."
    : !project.description.trim() ? "Add a project description."
    : project.description !== savedProject?.description ? "The project description is still saving."
    : isWorkspaceBusy() ? "Wait for the current operation." : "";
  updateFluentButton(mustGet<HTMLButtonElement>("#generate-description-draft"), {
    disabled: Boolean(draftDisabledReason),
    tooltip: draftDisabledReason || "Generate a draft from the saved project description only. Review the exact description before sending."
  });
  mustGet<HTMLButtonElement>("#generate-description-draft").setAttribute("aria-description", draftDisabledReason ||
    "Sends only the saved project description after your approval.");
  mustGet<HTMLElement>("#chat-context-menu-summary").textContent =
    selection.editionIds.length > 1
      ? `Included context: saved stories for ${selection.editionIds.length} target editions.`
      : selection.editionIds.length
        ? `Included context: saved story for ${targetEditionName}.`
        : "No edition story is included.";
  renderChatScopeDisclosure(selection);

  const replyingToTask = Boolean(
    replyToSelectedTask && selectedProjectConversation?.kind === "agent-task",
  );
  const canSend = replyingToTask ? Boolean(
      selectedProjectTranscript &&
      chatState?.activeCanvasInstanceId &&
      chatMessageInput.value.trim() &&
      !selectedProjectTranscriptLoading &&
      !selectedProjectTranscriptError &&
      !chatBusy &&
      !chatRequestActive &&
      !localVoiceController?.sendBlocked
    ) : (isClearChatCommand(chatMessageInput.value) ||
    Boolean(parsePackSlashCommand(chatMessageInput.value)))
    ? Boolean(
      project &&
      selection.editionIds.length > 0 &&
      !selection.error &&
      !metadataNeedsRetry &&
      metadataSavePendingCount === 0 &&
      !chatBusy &&
      !chatRequestActive &&
      !m1dBrowserOperationPending &&
      !m1dPageAcquisitionPending &&
      !localVoiceController?.sendBlocked &&
      !imageMarkupOpen &&
      !projectTransitioning
    )
    : Boolean(
      project &&
      selection.editionIds.length > 0 &&
      !selection.error &&
      (!chatCandidate && !chatBatchCandidate ||
        proposalMatchesChatScope(selection) &&
        !isPendingChatProposalStale() &&
        !isDirty() &&
        !projectConflict) &&
      chatModeSelect.value === "interactive" &&
      copilotReady &&
      selectedModelId &&
      !metadataNeedsRetry &&
      chatMessageInput.value.trim() &&
      !chatBusy &&
      !m1dBrowserOperationPending &&
      !localVoiceController?.sendBlocked &&
      !imageMarkupOpen &&
      !projectConflict
    );
  const sendButton = mustGet<HTMLButtonElement>("#chat-send");
  updateFluentButton(sendButton, {
    icon: chatRequestActive ? "stop" : "send",
    disabled: chatRequestActive ? false : !canSend,
    ariaLabel: chatRequestActive ? "Stop response" : "Send message",
    tooltip: chatRequestActive ? "Stop response" : getSendDisabledReason(canSend)
  });
  const allowRevokeInStory = chatRequestActive && packBrowserAllSitesEnabled;
  chatMessageInput.disabled = (chatRequestActive && !allowRevokeInStory) || m1dPageAcquisitionPending;
  chatModeSelect.disabled = chatBusy;
  if (metadataNeedsRetry) {
    retryChatStateButton.classList.remove("hidden");
  } else {
    retryChatStateButton.classList.add("hidden");
  }
  retryChatStateButton.textContent = chatMetadataRestoreFailure
    ? "Retry loading chat history" : "Retry saving chat and canvas state";
  chatPreview.hidden = !showRequestDiagnostics || (!chatRequestDetails && !chatBatchRequestDetails && !welcomeRequestDetails);
  renderChatMentionPicker();
  renderMentionTokens();
  renderSelectedImageTiles();
  renderVoiceControllerUi();
}

function getChatCommandSuggestion(value: string): "/clear" | null {
  return /^\/[^\s]*$/u.test(value) && "/clear".startsWith(value.toLowerCase())
    ? "/clear"
    : null;
}

function isClearChatCommand(value: string): boolean {
  return value.toLowerCase() === "/clear";
}

function renderChatCommandPicker(): void {
  const isPackChat = typeof packScreen !== "undefined" && Boolean(packScreen);
  const slashOptions: PackSlashCommandSuggestion[] = [];
  if (!isPackChat && typeof getChatCommandSuggestion === "function" &&
      getChatCommandSuggestion(chatMessageInput.value) === "/clear") {
    slashOptions.push({
      id: "chat-command-clear",
      command: "/clear",
      description: "Clear the chat and start a new session",
      insertValue: "/clear",
    });
  }
  const extraOptions = typeof getPackSlashCommandSuggestions === "function"
    ? getPackSlashCommandSuggestions(
        chatMessageInput.value,
        typeof packBrowserAllSitesEnabled !== "undefined" && packBrowserAllSitesEnabled,
        isPackChat,
      )
    : [];
  for (const option of extraOptions) {
    if (!slashOptions.some((existing) => existing.command === option.command)) {
      slashOptions.push(option);
    }
  }
  const visible = !chatCommandPickerDismissed && slashOptions.length > 0;
  chatCommandPicker.hidden = !visible;
  if (!visible) {
    chatMessageInput.removeAttribute("aria-activedescendant");
    chatCommandActiveIndex = 0;
    return;
  }
  if (chatCommandActiveIndex >= slashOptions.length || chatCommandActiveIndex < 0) {
    chatCommandActiveIndex = 0;
  }
  chatCommandPicker.replaceChildren();
  slashOptions.forEach((option, index) => {
    const selected = index === chatCommandActiveIndex;
    const buttonEl = document.createElement("button");
    buttonEl.id = option.id;
    buttonEl.className = "chat-command-option";
    buttonEl.type = "button";
    buttonEl.setAttribute("role", "option");
    buttonEl.setAttribute("aria-selected", String(selected));
    const nameSpan = document.createElement("span");
    nameSpan.className = "chat-command-name";
    nameSpan.textContent = option.command;
    const descSpan = document.createElement("span");
    descSpan.className = "chat-command-description";
    descSpan.textContent = option.description;
    buttonEl.append(nameSpan, descSpan);
    buttonEl.addEventListener("mousedown", (event) => event.preventDefault());
    buttonEl.addEventListener("click", () => {
      chatCommandActiveIndex = index;
      acceptChatCommandSuggestion(option.insertValue);
    });
    chatCommandPicker.append(buttonEl);
  });
  const activeOption = slashOptions[chatCommandActiveIndex];
  if (activeOption) {
    chatMessageInput.setAttribute("aria-activedescendant", activeOption.id);
  }
}

function acceptChatCommandSuggestion(insertValue?: string): void {
  if (chatCommandPicker.hidden) return;
  const activeId = typeof chatMessageInput.getAttribute === "function"
    ? chatMessageInput.getAttribute("aria-activedescendant")
    : null;
  const activeButton = activeId ? document.getElementById(activeId) : null;
  const commandText = insertValue ??
    activeButton?.querySelector(".chat-command-name")?.textContent ??
    "/clear";
  chatMessageInput.value = commandText;
  chatCommandPickerDismissed = true;
  chatMessageInput.dispatchEvent(new Event("input", { bubbles: true }));
  chatMessageInput.focus();
}

function handleChatSlashKeydown(event: KeyboardEvent): boolean {
  if (chatCommandPicker.hidden) return false;
  const optionCount = typeof chatCommandPicker.querySelectorAll === "function"
    ? chatCommandPicker.querySelectorAll('[role="option"]').length
    : 0;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    if (optionCount > 0) {
      chatCommandActiveIndex = (chatCommandActiveIndex + 1) % optionCount;
      renderChatCommandPicker();
    }
    return true;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    if (optionCount > 0) {
      chatCommandActiveIndex = (chatCommandActiveIndex - 1 + optionCount) % optionCount;
      renderChatCommandPicker();
    }
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    chatCommandPickerDismissed = true;
    renderChatCommandPicker();
    return true;
  }
  const exactCommand = isClearChatCommand(chatMessageInput.value) ||
    (typeof parsePackSlashCommand === "function" && Boolean(parsePackSlashCommand(chatMessageInput.value)));
  if (event.key === "Tab" || (event.key === "Enter" && !exactCommand)) {
    event.preventDefault();
    acceptChatCommandSuggestion();
    return true;
  }
  return false;
}

function confirmApproveAllToolPermissions(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "dialog";
    const titleId = "approve-all-tools-title";
    const descId = "approve-all-tools-desc";
    dialog.setAttribute("aria-labelledby", titleId);
    dialog.setAttribute("aria-describedby", descId);
    dialog.setAttribute("data-initial-focus-container", "");

    const heading = document.createElement("div");
    heading.className = "dialog-heading";
    const title = document.createElement("h2");
    title.id = titleId;
    title.textContent = "Allow all tool permissions?";
    const description = document.createElement("p");
    description.id = descId;
    description.textContent =
      "Allows tool requests (fetching public links, opening links, writing to the clipboard, " +
      "applying story proposals) and Pack browser access to all websites across all sessions until turned off. " +
      "The browser uses your Windows sign-in (SSO) and saved cookies on sites that ask for them. " +
      "URL, redirect, frame, download, credential-field, manual takeover, rights declaration, " +
      "and publishing approvals stay active.";
    heading.append(title, description);

    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const cancel = document.createElement("button");
    cancel.className = "button button-quiet";
    cancel.type = "button";
    cancel.textContent = "Cancel";
    const approve = document.createElement("button");
    approve.className = "button button-primary";
    approve.type = "button";
    approve.textContent = "Allow all";
    actions.append(cancel, approve);

    dialog.append(heading, actions);
    document.body.append(dialog);
    let host: ReturnType<typeof fluentDialogFromElement>;
    try {
      host = fluentDialogFromElement(dialog);
    } catch {
      dialog.remove();
      resolve(false);
      return;
    }
    let settled = false;
    const finish = (confirmed: boolean) => {
      if (settled) return;
      settled = true;
      host.close();
      host.remove();
      resolve(confirmed);
    };
    cancel.addEventListener("click", () => finish(false));
    approve.addEventListener("click", () => finish(true));
    m1dDialogs.guard(host, () => finish(false));
    host.addEventListener("close", () => finish(false));
    host.showModal();
  });
}

async function setPackBrowserAllSitesEnabled(enabled: boolean): Promise<void> {
  if (packBrowserAllSitesBusy) return;
  if (enabled && !packBrowserAllSitesEnabled) {
    const confirmed = await confirmApproveAllToolPermissions();
    if (!confirmed) return;
  }
  packBrowserAllSitesBusy = true;
  packBrowserAllSitesError = null;
  renderChatPanel();
  try {
    const status = await window.demoCreator.setPackBrowserAllSites(enabled);
    packBrowserAllSitesEnabled = status.enabled;
    packBrowserAllSitesError = status.storageError;
    const message = status.enabled
      ? "Tool permissions set to Allow all until turned off (uses signed-in browser sessions)."
      : "Tool permissions set to Ask before running. Saved per-Pack site decisions apply again.";
    if (packScreen) packChatNotice = message;
    else setNotice(message);
  } catch (error) {
    if (!enabled) packBrowserAllSitesEnabled = false;
    const message = rendererErrorText(error, "Tool permissions could not be saved.");
    packBrowserAllSitesError = message;
    if (packScreen) packChatNotice = message;
    else setNotice(message, true);
  } finally {
    packBrowserAllSitesBusy = false;
    renderChatPanel();
  }
}

function setStoryChatExecutionMode(mode: ChatExecutionMode): void {
  storyChatExecutionMode = mode;
  const label = mode === "plan" ? "Plan (read-only plan, no story changes)"
    : mode === "autopilot" ? "Autopilot (validate and apply story changes)"
      : "Interactive (step-by-step review before Apply)";
  setNotice(`Project Chat mode set to ${label}.`);
  renderChatPanel();
}

function setPackChatExecutionMode(mode: PackChatExecutionMode): void {
  packChatExecutionMode = mode;
  const label = mode === "plan" ? "Plan (plan first, execute when ready)"
    : mode === "autopilot" ? "Autopilot (end-to-end execution, accepts validated Packs)"
      : "Interactive (step-by-step collaboration)";
  packChatNotice = `Pack Chat mode set to ${label}.`;
  renderChatPanel();
}

async function runSlashToolOrModeCommand(command: PackSlashCommand): Promise<void> {
  chatCommandPickerDismissed = true;
  const activeRequest = Boolean(
    welcomeRequestActive || chatRequestActive || packIntakeRequestActive || packChatRequestActive,
  );
  if (packScreen && !activeRequest) {
    if (packChatWorkspaceSnapshot) {
      await window.demoCreator.savePackChatDraft(
        packChatWorkspaceBinding(packChatWorkspaceSnapshot),
        "",
        [],
      ).catch(() => undefined);
    } else if (packIntakeState) {
      packIntakeState = await window.demoCreator.savePackIntakeDraft(
        packIntakeState.intakeId,
        "",
      ).catch(() => packIntakeState);
    } else {
      packLandingChatDraft = "";
    }
  }
  const restoredDraft = activeRequest
    ? (packScreen
        ? (packChatWorkspaceSnapshot ? packChatState?.draft : packIntakeState?.draft ?? packLandingChatDraft) ?? ""
        : isHomeDestination() ? welcomeChatState.draft : "")
    : "";
  chatMessageInput.value = restoredDraft;
  composerValueBeforeInput = restoredDraft;
  resizeChatComposer();
  if (command.command === "allow-all") {
    const next = command.action === "toggle" ? !packBrowserAllSitesEnabled : command.action === "on";
    await setPackBrowserAllSitesEnabled(next);
    return;
  }
  if (packScreen) {
    setPackChatExecutionMode(command.mode);
  } else if (!isHomeDestination()) {
    setStoryChatExecutionMode(command.mode);
  } else {
    setNotice("Plan and Autopilot modes are available in Project and Pack Chat.", true);
    renderChatPanel();
  }
}

void window.demoCreator.getPackBrowserAllSites().then((status) => {
  packBrowserAllSitesEnabled = status.enabled;
  packBrowserAllSitesError = status.storageError;
  renderChatPanel();
}).catch((error) => {
  packBrowserAllSitesEnabled = false;
  packBrowserAllSitesError = rendererErrorText(error, "Tool permissions could not be loaded.");
  renderChatPanel();
});
window.demoCreator.onPackBrowserAllSitesChanged((status) => {
  packBrowserAllSitesEnabled = status.enabled;
  packBrowserAllSitesError = status.storageError;
  renderChatPanel();
});

async function clearCurrentChat(): Promise<void> {
  chatCommandPickerDismissed = true;
  if (!isHomeDestination()) {
    await startNewStoryChat();
    return;
  }
  if (welcomeChatState.creationAttempt) {
    setNotice("Retry or resolve the saved project creation before clearing Welcome Chat.", true);
    return;
  }
  if (welcomeChatLoading || welcomeSetupContinuationInFlight || !welcomeChatContextId) return;
  if (welcomeSaveTimer) {
    clearTimeout(welcomeSaveTimer);
    welcomeSaveTimer = null;
  }
  welcomeRequestGeneration += 1;
  await welcomeSaveQueue;
  const result = await window.demoCreator.clearWelcomeChat(welcomeChatContextId);
  welcomeChatContextId = result.contextId;
  welcomeRequestActive = false;
  welcomeStopping = false;
  activeWelcomeRequest = null;
  welcomeProposal = null;
  welcomeRequestDetails = null;
  welcomeChatState = defaultWelcomeChatState();
  welcomeProjectFieldErrors = { name: "", description: "" };
  chatMessageInput.value = "";
  composerValueBeforeInput = "";
  clearChatRequestDetails();
  render();
  chatMessageInput.focus();
  setNotice("Chat cleared.");
}

function hasPendingChatProposalForScope(selection = getChatSelection()): boolean {
  return Boolean((chatCandidate || chatBatchCandidate) && proposalMatchesChatScope(selection));
}

function openNewChatConfirmation(): void {
  if (!project || newChatButton.disabled) return;
  const hasDraft = Boolean(chatMessageInput.value.trim());
  const hasProposal = hasPendingChatProposalForScope();
  if (!hasDraft && !hasProposal) {
    void startNewStoryChat();
    return;
  }
  newChatDescription.textContent = hasDraft && hasProposal
    ? "The draft will clear and the pending proposal will be discarded. The old conversation stays saved."
    : hasDraft
      ? "The draft will clear. The old conversation stays saved."
      : "The pending proposal will be discarded. The old conversation stays saved.";
  newChatDialog.showModal();
}

async function startNewStoryChat(): Promise<void> {
  if (!project || newChatResetPending || chatBusy || chatRequestActive || metadataNeedsRetry ||
      metadataSavePendingCount > 0) return;
  const selection = getChatSelection();
  if (selection.error || !selection.editionIds.length) {
    setNotice(selection.error ?? "Choose a target edition before starting a new chat.", true);
    return;
  }
  const editionIds = [...selection.editionIds].sort();
  const clearProposal = hasPendingChatProposalForScope(selection);
  const pageRequestId = m1dPageEvidence?.requestId;
  if (newChatDialog.open) newChatDialog.close();
  newChatResetPending = true;
  renderChatPanel();
  try {
    chatState = await window.demoCreator.startNewChat(editionIds);
    chatSessionScopeOverride = editionIds;
    syncCurrentChatSession();
    if (clearProposal) {
      chatCandidate = null;
      chatBatchCandidate = null;
    }
    chatMessageInput.value = "";
    composerValueBeforeInput = "";
    chatMentions.splice(0);
    selectedResourceContent.clear();
    clearChatRequestDetails();
    chatFailure = null;
    chatStream = null;
    chatRequestStatus.textContent = "";
    clearM1dPageData();
    if (pageRequestId) {
      void window.demoCreator.referenceBrowser.cancelPageRead({ requestId: pageRequestId })
        .catch((error: unknown) => setNotice(rendererErrorText(error), true));
    }
    render();
    chatMessageInput.focus();
    setNotice("Started a new chat.");
  } catch (error) {
    metadataNeedsRetry = true;
    retryChatStateButton.classList.remove("hidden");
    setChatStateMessage("Chat and canvas state not saved. Retry metadata saving.", true);
    setNotice(rendererErrorText(error, "The new chat could not be saved."), true);
  } finally {
    newChatResetPending = false;
    renderChatPanel();
  }
}

function getSendDisabledReason(canSend: boolean): string {
  if (canSend) {
    return "Send message";
  }
  if (m1dBrowserOperationPending) {
    return "Wait for the browser operation to finish";
  }
  if (localVoiceController?.sendBlocked) {
    return "Stop local voice input before sending";
  }
  if (!project) {
    return "Open a project to send a message";
  }
  if (imageMarkupOpen) return "Review or cancel image markup before sending";
  const selection = getChatSelection();
  if (selection.error) {
    return selection.error;
  }
  if (!selection.editionIds.length) {
    return "Add or select an edition";
  }
  if (chatModeSelect.value !== "interactive") {
    return "Plan mode is not available; select Interactive";
  }
  if ((chatCandidate || chatBatchCandidate) && !proposalMatchesChatScope(selection)) {
    return "Return to the pending proposal’s targets or discard it";
  }
  if ((chatCandidate || chatBatchCandidate) &&
      (isPendingChatProposalStale() || isDirty() || projectConflict)) {
    return "Refresh or discard the stale proposal before sending";
  }
  if (!copilotReady || !selectedModelId) {
    return "Check Copilot and choose an available model";
  }
  if (!chatMessageInput.value.trim()) {
    return "Enter a message to send";
  }
  if (projectConflict) {
    return "Reload the project before sending";
  }
  return "Wait for the current operation to finish";
}

function resizeChatComposer(): void {
  chatMessageInput.rows = 1;
  const styles = getComputedStyle(chatMessageInput);
  const lineHeight = Number.parseFloat(styles.lineHeight);
  const padding = Number.parseFloat(styles.paddingTop) + Number.parseFloat(styles.paddingBottom);
  const contentRows = Math.max(1, Math.ceil((chatMessageInput.scrollHeight - padding) / lineHeight));
  const maxRows = 8;
  chatMessageInput.rows = Math.min(maxRows, contentRows);
  chatMessageInput.classList.toggle("chat-composer-overflow", contentRows > maxRows);
}

function resizeDirectorComposer(textarea: HTMLTextAreaElement): void {
  textarea.rows = 2;
  const styles = getComputedStyle(textarea);
  const lineHeight = Number.parseFloat(styles.lineHeight) || 21;
  const padding = Number.parseFloat(styles.paddingTop) + Number.parseFloat(styles.paddingBottom);
  const contentRows = Math.max(2, Math.ceil((textarea.scrollHeight - padding) / lineHeight));
  textarea.rows = Math.min(8, contentRows);
}

let composerValueBeforeInput = "";
let composerDraftRevision = 0;
let composerSelectionRevision = 0;
let chatImeComposing = false;
let lastComposerSelection = {
  start: chatMessageInput.selectionStart,
  end: chatMessageInput.selectionEnd
};
let localVoiceController: LocalVoiceController | null = null;

function cancelVoiceBeforeComposerSwitch(): boolean {
  if (localVoiceController?.sendBlocked && chatImeComposing && !voiceModelDownloadPending) {
    setNotice("Finish typing before switching chats.", true);
    return false;
  }
  const phase = localVoiceController?.state.phase;
  if (phase === "requesting-permission" || phase === "preparing" ||
      phase === "recording" || phase === "transcribing") {
    void localVoiceController?.cancel();
  }
  return true;
}

function markComposerDraftChange(previous: string, next: string): void {
  if (previous !== next) composerDraftRevision += 1;
}

function voiceComposerContextId(): string {
  if (isDirectorChatComposer() && directorVoiceDraftKey) {
    return `director:${directorVoiceDraftKey}`;
  }
  return packScreen
    ? `pack:${packChatWorkspaceSnapshot?.workspaceId ?? ""}`
    : isHomeDestination() ? "home" : `project:${project?.id ?? ""}`;
}

const voiceComposerPort: VoiceComposerPort = {
  snapshot: (): VoiceComposerSnapshot => {
    if (isDirectorChatComposer() && directorMessageInput && directorVoiceDraftKey) {
      return {
        projectId: null,
        editionIds: [],
        contextId: `director:${directorVoiceDraftKey}`,
        text: directorMessageInput.value,
        draftRevision: directorVoiceDraftRevision,
        selectionRevision: directorVoiceSelectionRevision,
        selectionStart: directorMessageInput.selectionStart,
        selectionEnd: directorMessageInput.selectionEnd,
        composing: directorComposerComposing,
      };
    }
    const selection = getChatSelection();
    const projectId = project?.id ?? null;
    return {
      projectId,
      editionIds: projectId ? [...selection.editionIds] : [],
      contextId: voiceComposerContextId(),
      text: chatMessageInput.value,
      draftRevision: composerDraftRevision,
      selectionRevision: composerSelectionRevision,
      selectionStart: chatMessageInput.selectionStart,
      selectionEnd: chatMessageInput.selectionEnd,
      composing: chatImeComposing
    };
  },
  insertPlainText: (text, start, end, selectionMode = "end", voiceEdit) => {
    if (isDirectorChatComposer() && directorMessageInput && directorVoiceDraftKey) {
      if (directorComposerComposing) return false;
      return insertDirectorVoiceText(
        directorMessageInput,
        directorDrafts,
        directorVoiceDraftKey,
        text,
        start,
        end,
        () => { directorPreparedSend = null; },
      );
    }
    if (chatImeComposing || start < 0 || end < start || end > chatMessageInput.value.length ||
        chatMessageInput.value.length - (end - start) + text.length > 12_000) {
      return false;
    }
    if (voiceEdit === "live" && !voiceMentionState) {
      voiceMentionState = {
        projectId: project?.id ?? null,
        contextId: voiceComposerContextId(),
        order: [...chatMentions],
        suspended: []
      };
    }
    voiceTextEdit = voiceEdit ? { kind: voiceEdit, start } : null;
    try {
      chatMessageInput.setRangeText(text, start, end, selectionMode);
      chatMessageInput.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        inputType: "insertReplacementText",
        data: text
      }));
    } finally {
      voiceTextEdit = null;
    }
    return true;
  },
  finishLiveText: () => { voiceMentionState = null; },
  focus: () => (isDirectorChatComposer() && directorMessageInput
    ? directorMessageInput
    : chatMessageInput).focus()
};

function recordComposerSelection(): void {
  const start = chatMessageInput.selectionStart;
  const end = chatMessageInput.selectionEnd;
  if (start === lastComposerSelection.start && end === lastComposerSelection.end) return;
  lastComposerSelection = { start, end };
  composerSelectionRevision += 1;
}

function updateMentionRanges(previousValue: string, nextValue: string): void {
  let prefix = 0;
  while (prefix < previousValue.length &&
      prefix < nextValue.length &&
      previousValue[prefix] === nextValue[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (suffix < previousValue.length - prefix &&
      suffix < nextValue.length - prefix &&
      previousValue[previousValue.length - suffix - 1] === nextValue[nextValue.length - suffix - 1]) {
    suffix += 1;
  }
  const oldEnd = previousValue.length - suffix;
  const newEnd = nextValue.length - suffix;
  const shift = newEnd - oldEnd;
  for (let index = chatMentions.length - 1; index >= 0; index -= 1) {
    const mention = chatMentions[index];
    if (!mention) {
      continue;
    }
    if (oldEnd <= mention.start) {
      mention.start += shift;
      mention.end += shift;
    } else if (prefix < mention.end && oldEnd > mention.start) {
      chatMentions.splice(index, 1);
      if (voiceTextEdit?.kind === "live" && voiceMentionState) {
        voiceMentionState.suspended.push({
          mention,
          startOffset: mention.start - voiceTextEdit.start,
          endOffset: mention.end - voiceTextEdit.start
        });
      }
    }
  }
}

function restoreVoiceMentions(text: string, start: number): void {
  const state = voiceMentionState;
  voiceMentionState = null;
  if (!state || state.projectId !== (project?.id ?? null) || state.contextId !== voiceComposerContextId()) return;
  for (const suspended of state.suspended) {
    const mentionStart = start + suspended.startOffset;
    const mentionEnd = start + suspended.endOffset;
    if (text.slice(mentionStart, mentionEnd) === `@${suspended.mention.label}`) {
      suspended.mention.start = mentionStart;
      suspended.mention.end = mentionEnd;
      chatMentions.push(suspended.mention);
    }
  }
  chatMentions.sort((left, right) => {
    const leftIndex = state.order.indexOf(left);
    const rightIndex = state.order.indexOf(right);
    return (leftIndex < 0 ? state.order.length : leftIndex) -
      (rightIndex < 0 ? state.order.length : rightIndex);
  });
}

function getReferenceRepresentation(
  reference: DemoReference
): ChatReferenceContext["representation"] | null {
  if (reference.notes?.trim()) {
    return { type: "text", content: reference.notes };
  }
  if (reference.kind !== "webPage" && reference.kind !== "figma") {
    return { type: "resource" };
  }
  try {
    const url = new URL(reference.uri);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password
    ) {
      return null;
    }
    return { type: "url", url: reference.uri };
  } catch {
    return null;
  }
}

function getMentionDisplayLabel(kind: "edition" | "reference", id: string): string | null {
  if (!project) {
    return null;
  }
  if (kind === "edition") {
    const matches = project.editions.filter((edition) => edition.id === id);
    if (matches.length !== 1) {
      return null;
    }
    const edition = matches[0]!;
    const duplicates = project.editions.filter((item) => item.name === edition.name);
    return duplicates.length > 1
      ? `${edition.name} (Edition ${project.editions.indexOf(edition) + 1})`
      : edition.name;
  }
  const matches = project.references.filter((reference) => reference.id === id);
  if (matches.length !== 1) {
    return null;
  }
  const reference = matches[0]!;
  const title = reference.title || reference.uri;
  const duplicates = project.references.filter((item) =>
    (item.title || item.uri) === title
  );
  return duplicates.length > 1
    ? `${title} (Reference ${project.references.indexOf(reference) + 1})`
    : title;
}

function validPackBrowserMention(): {
  browserId: string;
  ownerGeneration: number;
  navigationGeneration: number;
  pageRevision: number;
  address: string;
  label: string;
} | null {
  const state = m1dReferenceBrowserState;
  const hasPackOwner = Boolean(
    (packIntakeState && !packChatWorkspaceSnapshot) ||
    (packChatWorkspaceSnapshot && packOwner) ||
    (packLibraryChatState && !packIntakeState && !packChatWorkspaceSnapshot),
  );
  if (!packScreen || !hasPackOwner || !state || state.kind !== "ready" ||
      state.navigationStatus !== "loaded" || !state.address ||
      !isAllowedPublicReferenceUrl(state.address) ||
      !m1dBrowserAgentState.sharing ||
      m1dBrowserAgentState.error !== null ||
      m1dBrowserAgentState.browserId !== state.browserId) {
    return null;
  }
  try {
    const url = new URL(state.address);
    return {
      browserId: state.browserId,
      ownerGeneration: state.ownerGeneration,
      navigationGeneration: state.navigationGeneration,
      pageRevision: state.pageRevision,
      address: url.toString(),
      label: "Shared browser tab",
    };
  } catch {
    return null;
  }
}

function sameValidPackBrowserMention(mention: Extract<ChatMention, { kind: "browser" }>): boolean {
  const current = validPackBrowserMention();
  return Boolean(current &&
    current.browserId === mention.browserId &&
    current.ownerGeneration === mention.ownerGeneration);
}

function getPackBrowserMentionError(): string | null {
  const browserMentions = chatMentions.filter(
    (mention): mention is Extract<ChatMention, { kind: "browser" }> => mention.kind === "browser",
  );
  if (browserMentions.length === 0) return null;
  if (browserMentions.length > 1) {
    return "Choose only one shared browser tab for this message.";
  }
  const mention = browserMentions[0]!;
  if (mention.start > chatMessageInput.value.length ||
      (mention.end > mention.start &&
        chatMessageInput.value.slice(mention.start, mention.end) !== `@${mention.label}`)) {
    return "The shared browser mention changed. Choose the tab again.";
  }
  return sameValidPackBrowserMention(mention)
    ? null
    : "The shared page is closed, unshared, or changed. Share the current page again.";
}

function getPackBrowserMessageError(
  message: string,
  validatedBrowser?: Extract<ChatMention, { kind: "browser" }>,
): string | null {
  if (validatedBrowser) {
    return sameValidPackBrowserMention(validatedBrowser)
      ? null
      : "The shared page is closed, unshared, or changed. Share the current page again.";
  }
  const mentionError = getPackBrowserMentionError();
  if (mentionError) return mentionError;
  if (!message.includes("\n\nShared browser tab: ")) return null;
  const current = validPackBrowserMention();
  return current && message.includes(`\n\nShared browser tab: ${current.address}`)
    ? null
    : "The shared page is closed, unshared, or changed. Share the current page again.";
}

function currentPackReferences(message = chatMessageInput.value): PackChatPackReferenceV1[] {
  const offset = chatMessageInput.value.indexOf(message);
  const shift = offset >= 0 ? offset : 0;
  return chatMentions
    .filter((mention): mention is Extract<ChatMention, { kind: "pack" }> =>
      mention.kind === "pack")
    .map((mention) => {
      const start = Math.min(message.length, Math.max(0, mention.start - shift));
      const end = mention.end > mention.start
        ? Math.min(message.length, Math.max(start, mention.end - shift))
        : start;
      return {
        packId: mention.packId,
        version: mention.version,
        contentHash: mention.contentHash,
        name: mention.packName,
        label: mention.label,
        start,
        end,
      };
    });
}

function getPackReferenceMessageError(message: string): string | null {
  const source = chatMessageInput.value;
  const sourceOffset = source.indexOf(message);
  const references = chatMentions.filter(
    (mention): mention is Extract<ChatMention, { kind: "pack" }> => mention.kind === "pack",
  );
  const byPack = new Map<string, Extract<ChatMention, { kind: "pack" }>>();
  for (const mention of references) {
    const chipOnly = mention.start === mention.end;
    if (mention.start > source.length ||
        (!chipOnly && (sourceOffset < 0 ||
          mention.start < sourceOffset ||
          message.slice(mention.start - sourceOffset, mention.end - sourceOffset) !==
            `@${mention.label}`))) {
      return `The ${mention.packName} version ${mention.version} mention changed. Choose it again.`;
    }
    const previous = byPack.get(mention.packId);
    if (previous && (previous.version !== mention.version ||
        previous.contentHash !== mention.contentHash)) {
      return `Choose only one version of "${mention.packName}" for this message.`;
    }
    byPack.set(mention.packId, mention);
    if (packMentionChoicesLoaded && !packMentionChoices.some((choice) =>
      choice.packId === mention.packId && choice.version === mention.version &&
      choice.contentHash === mention.contentHash && choice.name === mention.packName)) {
      return `Accepted icon Pack "${mention.packName}" version ${mention.version} is no longer available. Choose it again.`;
    }
  }
  return null;
}

function getMentionOptions(): FluentMentionOption[] {
  if (packScreen) {
    const browser = validPackBrowserMention();
    const browserOption = browser ? [{
      value: `browser:${browser.browserId}`,
      label: browser.label,
      kind: "browser" as const,
      detail: "shared page",
    }] : [];
    const duplicateNameVersions = new Map<string, number>();
    for (const choice of packMentionChoices) {
      const key = `${choice.name}\0${choice.version}`;
      duplicateNameVersions.set(key, (duplicateNameVersions.get(key) ?? 0) + 1);
    }
    const componentWorkspace = Boolean(packChatWorkspaceSnapshot &&
      !("kind" in packChatWorkspaceSnapshot));
    return [
      ...browserOption,
      ...(componentWorkspace ? packMentionChoices.map((choice) => {
        const duplicate = (duplicateNameVersions.get(`${choice.name}\0${choice.version}`) ?? 0) > 1;
        return {
          value: `pack:${choice.packId}@${choice.version}:${choice.contentHash}`,
          label: duplicate
            ? `${choice.name} ${choice.version} (${choice.packId})`
            : `${choice.name} ${choice.version}`,
          kind: "pack" as const,
          detail: duplicate ? `${choice.packId} · ${choice.iconCount} icons` : `${choice.iconCount} icons`,
        };
      }) : []),
    ];
  }
  if (!project) {
    return [];
  }
  const editionOptions = project.editions.map((edition) => ({
    value: `edition:${edition.id}`,
    label: getMentionDisplayLabel("edition", edition.id) ?? edition.name,
    kind: "edition" as const,
    detail: "saved story"
  }));
  const referenceOptions = project.references.flatMap((reference) => {
    if (!getReferenceRepresentation(reference)) {
      return [];
    }
    return [{
      value: `reference:${reference.id}`,
      label: getMentionDisplayLabel("reference", reference.id) ?? reference.title ?? reference.uri,
      kind: "reference" as const,
      detail: `${reference.kind} · context only`
    }];
  });
  return [...editionOptions, ...referenceOptions];
}

function filterChatMentionOptions(options: FluentMentionOption[], query: string): FluentMentionOption[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return normalizedQuery
    ? options.filter((option) =>
        `${option.label} ${option.kind} ${option.detail}`.toLocaleLowerCase().includes(normalizedQuery)
      )
    : options;
}

function getChatSelection(): {
  editionIds: string[];
  referenceContexts: ChatReferenceContext[];
  error: string | null;
} {
  if (!project) {
    return { editionIds: [], referenceContexts: [], error: null };
  }
  const currentProject = project;
  const voiceMentions = voiceMentionState?.projectId === currentProject.id &&
      voiceMentionState.contextId === voiceComposerContextId()
    ? [
        ...voiceMentionState.order.filter((mention) => chatMentions.includes(mention) ||
          voiceMentionState?.suspended.some((entry) => entry.mention === mention)),
        ...chatMentions.filter((mention) => !voiceMentionState?.order.includes(mention))
      ]
    : chatMentions;
  const mentionedEditionIds = [...new Set(voiceMentions
    .filter((mention): mention is Extract<ChatMention, { kind: "edition" }> =>
      mention.kind === "edition")
    .map((mention) => mention.editionId))];
  const editionIds = mentionedEditionIds.length
    ? mentionedEditionIds
    : chatSessionScopeOverride?.filter((id) =>
      currentProject.editions.some((edition) => edition.id === id)
    ) ?? (chatSelectedEditionId ? [chatSelectedEditionId] : []);
  const referenceIds = [...new Set(voiceMentions
    .filter((mention): mention is Extract<ChatMention, { kind: "reference" }> =>
      mention.kind === "reference")
    .map((mention) => mention.referenceId).concat([...selectedResourceContent]))];
  for (const editionId of editionIds) {
    if (project.editions.filter((edition) => edition.id === editionId).length !== 1) {
      return {
        editionIds,
        referenceContexts: [],
        error: "A selected edition is missing or has an unclear ID. Remove its mention or select it again."
      };
    }
  }
  const referenceContexts: ChatReferenceContext[] = [];
  for (const referenceId of referenceIds) {
    const matches = project.references.filter((reference) => reference.id === referenceId);
    const representation = matches.length === 1
      ? selectedResourceContent.has(referenceId) ? { type: "resource" as const } : getReferenceRepresentation(matches[0]!)
      : null;
    if (!representation) {
      return {
        editionIds,
        referenceContexts: [],
        error: "A selected Reference is missing or its saved content is not available for chat. Remove its mention or choose another Reference."
      };
    }
    if (representation.type === "resource" &&
        (matches[0]!.kind === "walkthroughVideo" ||
          (matches[0]!.uri.toLowerCase().endsWith(".docx") && !supportsNativeDocx(selectedModelId)))) {
      return { editionIds, referenceContexts: [], error: "Content-aware Send cannot use this selection. Remove the selection to continue. Native DOCX input needs an available gpt-6.1-sol model. The imported file stays in your project." };
    }
    referenceContexts.push({ referenceId, representation });
  }
  return { editionIds, referenceContexts, error: null };
}

function currentChatEditionIds(): string[] {
  return [...getChatSelection().editionIds].sort();
}

function sameChatEditionScope(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function findCurrentChatSession(state = chatState): string {
  if (!state) return "";
  const scope = currentChatEditionIds();
  return state.sessions.find((session) =>
    !session.archived && sameChatEditionScope(session.editionIds, scope)
  )?.id ?? "";
}

function syncCurrentChatSession(): void {
  currentChatSessionId = findCurrentChatSession();
}

function displayedProjectSessionId(): string {
  return currentChatSessionId;
}

function proposalMatchesChatScope(selection = getChatSelection()): boolean {
  const scope = [...selection.editionIds].sort();
  if (chatCandidate) return sameChatEditionScope([chatCandidate.editionId], scope);
  if (chatBatchCandidate) {
    return sameChatEditionScope(
      chatBatchCandidate.editions.map(({ editionId }) => editionId).sort(),
      scope
    );
  }
  return true;
}

function refreshChatMentions(): void {
  if (!project || !chatMentions.length || chatMentions.every((mention) => mention.kind === "pack")) {
    return;
  }
  const replacements = chatMentions.flatMap((mention) => {
    if (mention.kind === "browser" || mention.kind === "pack") return [];
    const label = getMentionDisplayLabel(
      mention.kind,
      mention.kind === "edition" ? mention.editionId : mention.referenceId
    );
    return label && label !== mention.label ? [{ mention, label }] : [];
  }).sort((left, right) => right.mention.start - left.mention.start);
  for (const { mention, label } of replacements) {
    const previous = chatMessageInput.value;
    if (previous.slice(mention.start, mention.end) === `@${mention.label}`) {
      const nextToken = `@${label}`;
      const next = previous.slice(0, mention.start) + nextToken + previous.slice(mention.end);
      markComposerDraftChange(previous, next);
      const delta = nextToken.length - (mention.end - mention.start);
      for (const other of chatMentions) {
        if (other !== mention && other.start >= mention.end) {
          other.start += delta;
          other.end += delta;
        }
      }
      chatMessageInput.value = next;
      composerValueBeforeInput = next;
      mention.end = mention.start + nextToken.length;
    }
    mention.label = label;
  }
}

function renderChatScopeDisclosure(selection = getChatSelection()): void {
  const hasExplicitScope = chatMentions.length > 0 || selection.editionIds.length > 1 || selectedResourceContent.size > 0;
  const proposalPending = Boolean(chatCandidate || chatBatchCandidate);
  const proposalMatches = proposalMatchesChatScope(selection);
  chatScopeDisclosure.hidden = !hasExplicitScope && !proposalPending;
  chatScopeDisclosure.classList.toggle("notice-error", Boolean(selection.error));
  discardMismatchedProposalButton.hidden = !proposalPending || proposalMatches;
  discardMismatchedProposalButton.disabled = chatBusy;
  if (!hasExplicitScope && !proposalPending) {
    chatScopeDisclosure.textContent = "";
    return;
  }
  if (selection.error) {
    chatScopeDisclosure.textContent = selection.error;
    return;
  }
  const targets = selection.editionIds.map((id) => {
    const edition = project?.editions.find((item) => item.id === id);
    const name = edition
      ? getMentionDisplayLabel("edition", id) ?? edition.name
      : "Missing edition";
    return `${name} — saved story included (${edition?.story.cues.length ?? 0} cues)`;
  });
  const references = selection.referenceContexts.map(({ referenceId, representation }) => {
    const reference = project?.references.find((item) => item.id === referenceId);
    const name = reference?.title || reference?.uri || "Missing Reference";
    return representation.type === "url"
      ? `${name} — exact saved URL, not fetched; context only`
      : representation.type === "resource" ? `${name} — retained file content; context only`
      : `${name} — saved notes as text; context only`;
  });
  const model = modelChoices.find((choice) => choice.id === selectedModelId)?.name ?? "No model selected";
  if (proposalPending && !proposalMatches) {
    chatScopeDisclosure.textContent =
      "The pending proposal belongs to another target scope. Return to its targets or discard the proposal before sending.";
    return;
  }
  chatScopeDisclosure.textContent = [
    `Model: ${model}.`,
    `Update targets: ${targets.join("; ")}.`,
    references.length ? `Selected References: ${references.join("; ")}.` : "",
    proposalPending ? "Pending proposal included." : ""
  ].filter(Boolean).join(" ");
}

function isPendingChatProposalStale(): boolean {
  return Boolean(
    (chatCandidate && (chatCandidate.projectId !== project?.id ||
      chatCandidate.projectVersion !== version)) ||
    (chatBatchCandidate && (chatBatchCandidate.projectId !== project?.id ||
      chatBatchCandidate.projectVersion !== version))
  );
}

function openMentionPicker(start: number, end: number): void {
  const options = getMentionOptions();
  if (!options.length) {
    return;
  }
  mentionInsertionRange = { start, end };
  activeChatMentionValue = options[0]?.value ?? "";
  chatMentionPicker.hidden = false;
  chatMessageInput.setAttribute("aria-autocomplete", "list");
  chatMessageInput.setAttribute("aria-expanded", "true");
  renderChatMentionPicker();
}

function renderChatMentionPicker(): void {
  if (chatMentionPicker.hidden || !mentionInsertionRange) {
    return;
  }
  const { start } = mentionInsertionRange;
  const cursor = chatMessageInput.selectionStart;
  const value = chatMessageInput.value;
  const query = value.slice(start + 1, cursor);
  if (value[start] !== "@" || cursor < start + 1 || chatMessageInput.selectionStart !== chatMessageInput.selectionEnd ||
      /\s/.test(query)) {
    closeMentionPicker(false);
    return;
  }
  mentionInsertionRange.end = cursor;
  visibleChatMentionOptions = filterChatMentionOptions(getMentionOptions(), query);
  if (!visibleChatMentionOptions.some((option) => option.value === activeChatMentionValue)) {
    activeChatMentionValue = visibleChatMentionOptions[0]?.value ?? "";
  }
  chatMentionList.disabled = (!packScreen && !project) || chatBusy;
  chatMentionList.setOptions(visibleChatMentionOptions, activeChatMentionValue);
  chatMentionEmpty.hidden = visibleChatMentionOptions.length > 0;
  const activeOption = chatMentionList.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
  if (activeOption?.id) {
    chatMessageInput.setAttribute("aria-activedescendant", activeOption.id);
  } else {
    chatMessageInput.removeAttribute("aria-activedescendant");
  }
}

function setActiveChatMention(value: string): void {
  activeChatMentionValue = value;
  chatMentionList.setOptions(visibleChatMentionOptions, activeChatMentionValue);
  const activeOption = chatMentionList.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
  if (activeOption?.id) {
    chatMessageInput.setAttribute("aria-activedescendant", activeOption.id);
    activeOption.scrollIntoView({ block: "nearest" });
  } else {
    chatMessageInput.removeAttribute("aria-activedescendant");
  }
}

function moveChatMentionSelection(direction: -1 | 1): void {
  if (!visibleChatMentionOptions.length) {
    return;
  }
  const currentIndex = visibleChatMentionOptions.findIndex((option) =>
    option.value === activeChatMentionValue
  );
  const nextIndex = currentIndex < 0
    ? direction > 0 ? 0 : visibleChatMentionOptions.length - 1
    : (currentIndex + direction + visibleChatMentionOptions.length) % visibleChatMentionOptions.length;
  setActiveChatMention(visibleChatMentionOptions[nextIndex]!.value);
}

function handleChatMentionKeydown(event: KeyboardEvent): boolean {
  if (chatMentionPicker.hidden) {
    return false;
  }
  if (chatMentionList.disabled) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMentionPicker(false);
      return true;
    }
    if (event.key === "Tab") {
      closeMentionPicker(false);
      return false;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter") {
      event.preventDefault();
      return true;
    }
    return false;
  }
  if (event.key === "Tab") {
    closeMentionPicker(false);
    return false;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    moveChatMentionSelection(event.key === "ArrowDown" ? 1 : -1);
    return true;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    if (activeChatMentionValue) {
      insertChatMention(activeChatMentionValue);
    }
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    closeMentionPicker(false);
    return true;
  }
  return false;
}

function closeMentionPicker(returnFocus: boolean): void {
  chatMentionPicker.hidden = true;
  mentionInsertionRange = null;
  visibleChatMentionOptions = [];
  activeChatMentionValue = "";
  chatMentionEmpty.hidden = true;
  chatMentionList.setOptions([], "");
  chatMessageInput.removeAttribute("aria-autocomplete");
  chatMessageInput.setAttribute("aria-expanded", "false");
  chatMessageInput.removeAttribute("aria-activedescendant");
  if (returnFocus) {
    chatMessageInput.focus();
  }
}

function insertChatMention(value: string): void {
  const range = mentionInsertionRange;
  const separator = value.indexOf(":");
  const kind = separator >= 0 ? value.slice(0, separator) : "";
  const id = separator >= 0 ? value.slice(separator + 1) : "";
  if (!range || !id || (kind !== "edition" && kind !== "reference" &&
      kind !== "browser" && kind !== "pack")) {
    closeMentionPicker(true);
    return;
  }
  const browser = kind === "browser" ? validPackBrowserMention() : null;
  const [packIdentity = "", contentHash = ""] = kind === "pack" ? id.split(":", 2) : ["", ""];
  const packSeparator = packIdentity.lastIndexOf("@");
  const selectedPack = kind === "pack"
    ? packMentionChoices.find((choice) =>
        choice.packId === packIdentity.slice(0, packSeparator) &&
        choice.version === packIdentity.slice(packSeparator + 1) &&
        choice.contentHash === contentHash)
    : null;
  const packLabel = selectedPack
    ? (packMentionChoices.filter((choice) =>
        choice.name === selectedPack.name && choice.version === selectedPack.version).length > 1
      ? `${selectedPack.name} ${selectedPack.version} (${selectedPack.packId})`
      : `${selectedPack.name} ${selectedPack.version}`)
    : null;
  const label = browser && browser.browserId === id
    ? browser.label
    : packLabel ?? (kind === "edition" || kind === "reference"
      ? getMentionDisplayLabel(kind, id) : null);
  const reference = kind === "reference"
    ? project?.references.find((item) => item.id === id)
    : undefined;
  if (!label || (kind === "browser" && !browser) ||
      (kind === "reference" && (!reference || !getReferenceRepresentation(reference))) ||
      (kind === "pack" && !selectedPack)) {
    closeMentionPicker(true);
    setNotice(kind === "browser"
      ? "The shared page is no longer available. Share the page again."
      : kind === "pack"
        ? "That accepted icon Pack is no longer available. Choose it again."
      : "That edition or Reference is no longer available. Choose it again.", true);
    return;
  }
  const previous = chatMessageInput.value;
  const insertion = "";
  const next = previous.slice(0, range.start) + insertion + previous.slice(range.end);
  markComposerDraftChange(previous, next);
  if ((typeof packScreen !== "undefined" && packScreen) ||
      !isHomeDestination()) updateMentionRanges(previous, next);
  chatMessageInput.value = next;
  composerValueBeforeInput = next;
  if (kind === "browser") {
    for (let index = chatMentions.length - 1; index >= 0; index -= 1) {
      if (chatMentions[index]?.kind === "browser") chatMentions.splice(index, 1);
    }
  }
  chatMentions.push(kind === "edition"
    ? { kind, editionId: id, label, start: range.start, end: range.start }
    : kind === "reference"
      ? { kind, referenceId: id, label, start: range.start, end: range.start }
      : kind === "pack"
        ? {
            kind,
            packId: selectedPack!.packId,
            version: selectedPack!.version,
            contentHash: selectedPack!.contentHash,
            packName: selectedPack!.name,
            label,
            start: range.start,
            end: range.start,
          }
      : {
          kind,
          browserId: browser!.browserId,
          ownerGeneration: browser!.ownerGeneration,
          navigationGeneration: browser!.navigationGeneration,
          pageRevision: browser!.pageRevision,
          address: browser!.address,
          label,
          start: range.start,
          end: range.start,
        });
  closeMentionPicker(false);
  const cursor = range.start;
  chatMessageInput.focus();
  chatMessageInput.setSelectionRange(cursor, cursor);
  recordComposerSelection();
  resizeChatComposer();
  if (typeof packScreen !== "undefined" && packScreen &&
      typeof queuePackChatDraftSave === "function") queuePackChatDraftSave();
  renderChatPanel();
}

function removeChatMention(mention: ChatMention): void {
  const previous = chatMessageInput.value;
  if (previous.slice(mention.start, mention.end) !== `@${mention.label}`) {
    const mentionIndex = chatMentions.indexOf(mention);
    if (mentionIndex >= 0) {
      chatMentions.splice(mentionIndex, 1);
    }
    renderMentionTokens();
    if (typeof packScreen !== "undefined" && packScreen &&
        typeof queuePackChatDraftSave === "function") queuePackChatDraftSave();
    return;
  }
  const removeEnd = mention.end === mention.start
    ? mention.end
    : mention.end + (previous[mention.end] === " " ? 1 : 0);
  const next = previous.slice(0, mention.start) + previous.slice(removeEnd);
  const mentionIndex = chatMentions.indexOf(mention);
  if (mentionIndex >= 0) {
    const removedLength = removeEnd - mention.start;
    for (const other of chatMentions) {
      if (other !== mention && other.start >= removeEnd) {
        other.start -= removedLength;
        other.end -= removedLength;
      }
    }
    chatMentions.splice(mentionIndex, 1);
  }
  chatMessageInput.value = next;
  markComposerDraftChange(previous, next);
  composerValueBeforeInput = next;
  chatMessageInput.focus();
  chatMessageInput.setSelectionRange(mention.start, mention.start);
  recordComposerSelection();
  resizeChatComposer();
  if (typeof packScreen !== "undefined" && packScreen &&
      typeof queuePackChatDraftSave === "function") queuePackChatDraftSave();
  renderChatPanel();
}

function renderMentionTokens(): void {
  chatMentionTokensContainer.replaceChildren();
  for (const mention of chatMentions) {
    const item = document.createElement("span");
    item.className = "chat-mention-chip";
    item.setAttribute("role", "listitem");
    const unavailable = mention.kind === "pack"
      ? packMentionChoicesLoaded && !packMentionChoices.some((choice) =>
          choice.packId === mention.packId && choice.version === mention.version &&
          choice.contentHash === mention.contentHash && choice.name === mention.packName)
      : mention.kind === "browser"
      ? !sameValidPackBrowserMention(mention)
      : mention.kind === "edition"
        ? project?.editions.filter((entry) => entry.id === mention.editionId).length !== 1
        : project?.references.filter((entry) => entry.id === mention.referenceId).length !== 1 ||
          !getReferenceRepresentation(
            project?.references.find((entry) => entry.id === mention.referenceId) as DemoReference,
          );
    if (unavailable) {
      item.classList.add("chat-mention-unavailable");
      item.title = mention.kind === "browser"
        ? "The shared page is closed, unshared, or changed. Share the current page again."
        : mention.kind === "pack"
          ? "This accepted icon Pack version is missing or changed. Choose it again."
        : mention.kind === "reference"
          ? "Reference content is not available for chat."
          : "Edition is no longer available.";
    }
    const label = textElement("span", "", "chat-mention-label");
    label.title = mention.kind === "pack" ? mention.label : `@${mention.label}`;
    label.setAttribute("aria-label", label.title);
    if (mention.kind === "pack") {
      label.append(textElement("span", mention.packName, "chat-mention-name"));
      label.append(textElement("span", mention.version, "chat-mention-version"));
    } else {
      label.textContent = `@${mention.label}`;
    }
    item.append(label);
    item.append(button("", () => removeChatMention(mention), {
      className: "button button-quiet chat-mention-remove",
      ariaLabel: mention.kind === "pack"
        ? `Remove ${mention.packName} ${mention.version}`
        : `Remove @${mention.label}`,
      iconName: "dismiss"
    }));
    chatMentionTokensContainer.append(item);
  }
}

function renderSelectedImageTiles(): void {
  chatImageTiles.replaceChildren();
  if (!project) return;
  const selectedIds = new Set([
    ...chatMentions.flatMap(mention => mention.kind === "reference" ? [mention.referenceId] : []),
    ...selectedResourceContent
  ]);
  for (const reference of project.references) {
    if (reference.kind !== "screenshot" || !selectedIds.has(reference.id)) continue;
    const tile = document.createElement("article");
    tile.className = "chat-image-tile";
    tile.setAttribute("role", "listitem");
    tile.dataset.referenceId = reference.id;
    tile.dataset.previewState = "loading";
    const label = getMentionDisplayLabel("reference", reference.id) ?? reference.title ?? reference.uri;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "chat-image-open";
    open.dataset.referenceId = reference.id;
    open.dataset.imageViewerOrigin = "composer";
    open.setAttribute("aria-label", `Open ${label} image`);
    const image = document.createElement("img");
    image.alt = label;
    image.className = "chat-image-thumbnail";
    open.append(fluentIcon("image"), image);
    open.addEventListener("click", () => { void showImageMarkup(reference, open, "composer"); });
    const details = document.createElement("div");
    details.className = "chat-image-details";
    details.append(textElement("span", label, "chat-image-title"));
    const hasNotesOnlyMention = !selectedResourceContent.has(reference.id) &&
      chatMentions.some(mention => mention.kind === "reference" && mention.referenceId === reference.id) &&
      Boolean(reference.notes?.trim());
    details.append(textElement("span", hasNotesOnlyMention ? "Saved notes only" : "Image content selected",
      "chat-image-representation"));
    const previewStatus = textElement("span", "Loading image preview…", "chat-image-preview-status");
    previewStatus.setAttribute("role", "status");
    previewStatus.setAttribute("aria-live", "polite");
    details.append(previewStatus);
    const remove = button("Remove from Chat", () => removeReferenceFromChat(reference.id), {
      className: "button button-quiet chat-image-remove",
      ariaLabel: `Remove ${label} from Chat`
    });
    tile.append(open, details, remove);
    chatImageTiles.append(tile);

    const projectPath = activeProjectFilePath;
    const expectedVersion = version;
    const identity = resourcePreviewIdentity(reference);
    const cacheKey = JSON.stringify([projectPath, expectedVersion, identity]);
    let request = referencePreviews.get(cacheKey);
    if (!request) {
      request = window.demoCreator.getResourcePreview(reference.id, expectedVersion);
      referencePreviews.set(cacheKey, request);
      void request.catch(() => referencePreviews.delete(cacheKey));
    }
    void request.then(result => {
      const current = project?.references.find(item => item.id === reference.id);
      const stillSelected = chatMentions.some(mention =>
        mention.kind === "reference" && mention.referenceId === reference.id) ||
        selectedResourceContent.has(reference.id);
      if (!tile.isConnected || !stillSelected) return;
      if (!isCurrentResourcePreview(reference.id, projectPath, expectedVersion, identity) ||
          result.referenceId !== reference.id || result.projectVersion !== expectedVersion ||
          result.mode !== "image" || !result.dataUrl ||
          (current?.sha256 && result.sourceSha256 !== current.sha256)) {
        tile.dataset.previewState = "unavailable";
        previewStatus.textContent = "Image preview unavailable.";
        return;
      }
      image.addEventListener("error", () => {
        tile.dataset.previewState = "unavailable";
        previewStatus.textContent = "Image preview unavailable.";
      }, { once: true });
      image.src = result.dataUrl;
      tile.dataset.previewState = "ready";
      previewStatus.textContent = "Image preview ready";
    }).catch(() => {
      if (tile.isConnected) {
        tile.dataset.previewState = "unavailable";
        previewStatus.textContent = "Image preview unavailable.";
      }
    });
  }
}

function removeReferenceFromChat(referenceId: string): void {
  selectedResourceContent.delete(referenceId);
  syncReferenceImageSelectionButtons();
  const matching = chatMentions
    .filter((mention): mention is Extract<ChatMention, { kind: "reference" }> =>
      mention.kind === "reference" && mention.referenceId === referenceId)
    .sort((left, right) => right.start - left.start);
  const previous = chatMessageInput.value;
  let value = previous;
  for (const mention of matching) {
    const removeEnd = mention.end + (value[mention.end] === " " ? 1 : 0);
    if (value.slice(mention.start, mention.end) === `@${mention.label}`) {
      value = value.slice(0, mention.start) + value.slice(removeEnd);
      const removedLength = removeEnd - mention.start;
      for (const other of chatMentions) {
        if (other !== mention && other.start >= removeEnd) {
          other.start -= removedLength;
          other.end -= removedLength;
        }
      }
    }
    const index = chatMentions.indexOf(mention);
    if (index >= 0) chatMentions.splice(index, 1);
  }
  markComposerDraftChange(previous, value);
  chatMessageInput.value = value;
  composerValueBeforeInput = value;
  resizeChatComposer();
  renderChatPanel();
  chatMessageInput.focus();
}

function renderCopilotStatus(): void {
  const status = mustGet<HTMLButtonElement>("#chat-connection-status");
  const state = checkingCopilot
    ? "checking"
    : copilotReady
      ? "ready"
      : copilotStatusIsError
        ? "issue"
        : "unchecked";
  const labels = {
    checking: "Checking",
    ready: "Ready",
    issue: "Issue",
    unchecked: "Not checked"
  } as const;
  const label = labels[state];
  status.dataset.state = state;
  const children = [
    fluentCopilotIconElement("copilot-mark")
  ];
  if (state !== "unchecked") {
    const color = state === "ready" ? "success" : state === "issue" ? "warning" : "subtle";
    const icon = state === "ready"
      ? fluentIconElement("check", "copilot-badge-icon")
      : state === "issue"
        ? fluentIconElement("warning", "copilot-badge-icon")
        : fluentIconElement("sync", "copilot-badge-icon");
    const badge = fluentBadgeElement(
      "",
      color,
      `copilot-status-badge copilot-status-badge-${state}`,
      icon,
      {
        size: "small",
        shape: "circular",
        ...(state === "ready" ? { appearance: "filled" } : {})
      }
    );
    children.push(badge);
  }
  updateFluentButton(status, {
    icon: undefined,
    children,
    ariaLabel: `Copilot status: ${label}. Open Settings for details.`,
    tooltip: `Copilot status: ${label}. Select to open Settings${state === "issue" ? " for details and retry" : ""}.`
  });
}

function renderCopilotConnectionCard(): void {
  copilotStatus.textContent = copilotStatusMessage;
  copilotStatus.classList.toggle("settings-status-error", copilotStatusIsError);
  copilotStatus.setAttribute("aria-busy", String(checkingCopilot));
  copilotCheckingSpinner.hidden = !checkingCopilot;
  checkCopilotButton.hidden = !copilotStatusIsError || checkingCopilot;
  copilotReadyMark.hidden = !copilotReady;
  const identityDetails = [
    copilotAccountIdentity?.login ? `@${copilotAccountIdentity.login}` : "",
    copilotAccountIdentity?.host ? `on ${copilotAccountIdentity.host}` : ""
  ].filter(Boolean);
  copilotAccount.textContent = identityDetails.length
    ? `Provided by the GitHub account ${identityDetails.join(" ")}.`
    : copilotReady
      ? "Stored Copilot sign-in is ready."
      : "";
  copilotAccount.hidden = !Boolean(copilotAccount.textContent);
}

function renderCopilotUsage(): void {
  const hasValues = !copilotUsageRefreshError &&
    (copilotUsage.state === "available" || copilotUsage.state === "stale");
  const premium = hasValues ? premiumQuotaBucket(copilotUsage.buckets) : undefined;
  const used = premiumUsedPercentage(premium);
  const status = copilotUsageRefreshing
    ? "Checking premium requests."
    : copilotUsageRefreshError ||
      (copilotUsage.state === "available"
        ? premium ? "" : "This account does not report premium requests."
        : copilotUsage.message);
  copilotUsageStatus.textContent = status;
  copilotUsageStatus.hidden = !status;
  copilotUsageRefreshButton.disabled = copilotUsageRefreshing;
  copilotUsageRing.classList.toggle("is-unknown", used === null);
  copilotUsageRing.classList.toggle("is-high", used !== null && used >= 90);
  copilotUsageRing.style.setProperty("--copilot-usage-used", `${used ?? 0}%`);
  const summary = used !== null
    ? `${Math.round(used)}% used`
    : premium?.unlimited ? "unlimited" : "not available";
  copilotUsageButton.setAttribute("aria-label", `Premium requests: ${summary}. Open details.`);
  copilotUsageButton.setAttribute("title", `Premium requests: ${summary}`);
  copilotUsageLastChecked.textContent = copilotUsage.checkedAt
    ? `Last checked ${new Date(copilotUsage.checkedAt).toLocaleString()}.`
    : "";
  copilotUsageLastChecked.hidden = !copilotUsage.checkedAt;
  copilotUsageBuckets.replaceChildren(...(premium ? [renderPremiumUsage(premium, used)] : []));
}

function premiumQuotaBucket(buckets: CopilotQuotaBucket[]): CopilotQuotaBucket | undefined {
  return buckets.find((bucket) => /premium/i.test(bucket.name));
}

function premiumUsedPercentage(bucket: CopilotQuotaBucket | undefined): number | null {
  if (!bucket || bucket.unlimited !== false || bucket.remainingPercentage === null) return null;
  return Math.min(100, Math.max(0, 100 - bucket.remainingPercentage));
}

function renderPremiumUsage(bucket: CopilotQuotaBucket, used: number | null): HTMLElement {
  const section = document.createElement("section");
  section.className = "copilot-usage-premium";
  const headline = document.createElement("p");
  headline.className = "copilot-usage-percent";
  headline.textContent = used !== null
    ? `${Math.round(used)}% used`
    : bucket.unlimited ? "Unlimited" : "Usage not reported";
  section.append(headline);
  if (used !== null) {
    const meter = document.createElement("div");
    meter.className = `copilot-usage-meter${used >= 90 ? " is-high" : ""}`;
    meter.setAttribute("aria-hidden", "true");
    meter.style.setProperty("--copilot-usage-used", `${used}%`);
    section.append(meter);
  }
  const requests = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const details = [
    bucket.usedRequests !== null && bucket.entitlementRequests !== null
      ? `${requests(bucket.usedRequests)} of ${requests(bucket.entitlementRequests)} requests used`
      : bucket.usedRequests !== null ? `${requests(bucket.usedRequests)} requests used` : "",
    bucket.overage ? `${requests(bucket.overage)} additional requests` : "",
    bucket.resetDate ? `Resets ${new Date(bucket.resetDate).toLocaleDateString()}` : ""
  ].filter(Boolean);
  for (const detail of details) {
    const row = document.createElement("p");
    row.className = "copilot-usage-detail";
    row.textContent = detail;
    section.append(row);
  }
  return section;
}

function positionChatContextMenu(): void {
  const anchor = chatContextButton.parentElement;
  if (!anchor) {
    return;
  }
  const anchorRect = anchor.getBoundingClientRect();
  const triggerRect = chatContextButton.getBoundingClientRect();
  const menuWidth = chatContextMenu.getBoundingClientRect().width;
  const left = Math.max(16, Math.min(anchorRect.left, window.innerWidth - menuWidth - 16));
  chatContextMenu.style.left = `${left - anchorRect.left}px`;
  chatContextMenu.style.maxHeight = `${Math.max(0, triggerRect.top - 16)}px`;
}

function replacePackChatState(state: PackChatStateV1): void {
  if (state.workspaceId !== packChatWorkspaceId ||
      (packChatState && state.revision < packChatState.revision)) return;
  packChatState = state;
  if (state.draft === chatMessageInput.value &&
      typeof restorePackDraftReferences === "function") restorePackDraftReferences(state);
}

function queuePackChatDraftSave(): void {
  if (packScreen && !packIntakeState && !packChatWorkspaceSnapshot) {
    packLandingChatDraft = chatMessageInput.value;
    void window.demoCreator.savePackLibraryChatDraft(chatMessageInput.value).then((state) => {
      packLibraryChatState = state;
    }).catch((error: unknown) => {
      packChatNotice = rendererErrorText(error, "Pack library Chat draft could not be saved.");
      renderChatPanel();
    });
    return;
  }
  if (packIntakeState && packChatWorkspaceSnapshot &&
      packIntakeState.intakeId === packChatWorkspaceSnapshot.workspaceId) return;
  const intake = packIntakeState && !packChatWorkspaceSnapshot ? packIntakeState : null;
  if (!intake && (!packChatState || !packChatWorkspaceSnapshot ||
      packChatState.workspaceId !== packChatWorkspaceSnapshot.workspaceId)) return;
  if (intake) packIntakeState = { ...intake, draft: chatMessageInput.value };
  else packChatState = { ...packChatState!, draft: chatMessageInput.value };
  const generation = ++packChatDraftGeneration;
  if (packChatDraftSaveTimer !== null) window.clearTimeout(packChatDraftSaveTimer);
  packChatDraftSaveTimer = window.setTimeout(() => {
    packChatDraftSaveTimer = null;
    const snapshot = packChatWorkspaceSnapshot;
    const intakeId = packIntakeState && !snapshot ? packIntakeState.intakeId : null;
    const draft = intakeId ? packIntakeState?.draft : packChatState?.draft;
    if (draft === undefined || !packScreen) return;
    const save = intakeId
      ? window.demoCreator.savePackIntakeDraft(intakeId, draft)
      : snapshot ? window.demoCreator.savePackChatDraft(
          packChatWorkspaceBinding(snapshot), draft,
          typeof currentPackReferences === "function" ? currentPackReferences() : []) : null;
    if (!save) return;
    const operation = save.then((state) => {
      if (generation !== packChatDraftGeneration) return;
      if ("intakeId" in state) packIntakeState = state;
      else replacePackChatState(state);
    }).catch((error: unknown) => {
      if (generation !== packChatDraftGeneration) return;
      packChatNotice = rendererErrorText(error, "Pack Chat draft could not be saved.");
      renderChatPanel();
    });
    packChatDraftSaveOperation = operation;
    void operation.finally(() => {
      if (packChatDraftSaveOperation === operation) packChatDraftSaveOperation = null;
    });
  }, 300);
}

async function preparePackChatMessage(
  messageOverride?: string,
  preserveDraft = false,
  modelIdOverride?: string,
  validatedBrowser?: Extract<ChatMention, { kind: "browser" }>,
): Promise<void> {
  const modelId = modelIdOverride ?? selectedModelId;
  if (!packChatWorkspaceSnapshot || !packChatState ||
      packChatState.workspaceId !== packChatWorkspaceSnapshot.workspaceId ||
      packChatBusy || !copilotReady || !modelId || localVoiceController?.sendBlocked) return;
  if (packChatDraftSaveTimer !== null ||
      typeof packChatDraftSaveOperation !== "undefined" && packChatDraftSaveOperation) {
    await flushPackChatDraft();
  }
  if (disposePackCreator && !await disposePackCreator.flushCanvasEdits()) return;
  if (!packChatWorkspaceSnapshot || !packChatState ||
      packChatState.workspaceId !== packChatWorkspaceSnapshot.workspaceId ||
      packChatBusy || !copilotReady || !modelId || localVoiceController?.sendBlocked) return;
  const message = (messageOverride ?? chatMessageInput.value).trim();
  if (!message) return;
  const serializedBrowserContext = messageOverride !== undefined &&
    message.includes("\n\nShared browser tab: ");
  const mentionError = getPackBrowserMessageError(message, validatedBrowser);
  const packReferenceError = typeof getPackReferenceMessageError === "function"
    ? getPackReferenceMessageError(message) : null;
  if (mentionError || packReferenceError) {
    packChatNotice = mentionError ?? packReferenceError!;
    renderChatPanel();
    return;
  }
  const messageWithBrowser = serializedBrowserContext
    ? message
    : `${message}${packMessageBrowserContext()}`;
  packChatBusy = true;
  packChatNotice = "";
  packChatReview = null;
  if (packChatDraftSaveTimer !== null) {
    window.clearTimeout(packChatDraftSaveTimer);
    packChatDraftSaveTimer = null;
  }
  renderChatPanel();
  try {
    const binding = packChatWorkspaceBinding(packChatWorkspaceSnapshot);
    packChatReview = await window.demoCreator.preparePackChat({
      binding,
      message: messageWithBrowser,
      modelId,
      ...(typeof packChatExecutionMode !== "undefined"
        ? { mode: packChatExecutionMode } : {}),
      ...(typeof currentPackReferences === "function"
        ? { packReferences: currentPackReferences(message) } : {}),
      ...(preserveDraft ? { preserveDraft: true } : {}),
    });
    replacePackChatState(await window.demoCreator.loadPackChat(binding));
    packChatBusy = false;
    await sendReviewedPackChat(preserveDraft, validatedBrowser);
  } catch (error) {
    packChatNotice = rendererErrorText(error, "Pack Chat could not prepare this message.");
  } finally {
    if (!packChatRequestActive) packChatBusy = false;
    renderChatPanel();
  }
}

async function preparePackIntakeMessage(messageOverride?: string, preserveDraft = false): Promise<void> {
  if (!packIntakeState || packChatWorkspaceSnapshot || packChatBusy || !copilotReady ||
      !selectedModelId || localVoiceController?.sendBlocked) return;
  if (packChatDraftSaveTimer !== null ||
      typeof packChatDraftSaveOperation !== "undefined" && packChatDraftSaveOperation) {
    await flushPackChatDraft();
  }

  if (disposePackCreator && !await disposePackCreator.flushCanvasEdits()) return;
  const intake = packIntakeState;
  if (!intake || packChatWorkspaceSnapshot || packChatBusy || !copilotReady ||
      !selectedModelId || localVoiceController?.sendBlocked) return;
  const message = (messageOverride ?? chatMessageInput.value).trim();
  if (!message) return;
  const serializedBrowserContext = messageOverride !== undefined &&
    message.includes("\n\nShared browser tab: ");
  const mentionError = getPackBrowserMessageError(message);
  if (mentionError) {
    packChatNotice = mentionError;
    renderChatPanel();
    return;
  }
  const messageWithBrowser = serializedBrowserContext
    ? message
    : `${message}${packMessageBrowserContext()}`;
  packChatBusy = true;
  packChatNotice = "";
  packIntakeReview = null;
  if (packChatDraftSaveTimer !== null) {
    window.clearTimeout(packChatDraftSaveTimer);
    packChatDraftSaveTimer = null;
  }
  renderChatPanel();
  try {
    packIntakeReview = await window.demoCreator.preparePackIntake({
      intakeId: intake.intakeId,
      revision: intake.revision,
      message: messageWithBrowser,
      modelId: selectedModelId,
      ...(typeof packChatExecutionMode !== "undefined"
        ? { mode: packChatExecutionMode } : {}),
      ...(preserveDraft ? { preserveDraft: true } : {}),
    });
    packIntakeState = await window.demoCreator.getPackIntake() ?? packIntakeState;
    packChatBusy = false;
    await sendReviewedPackIntake(preserveDraft);
  } catch (error) {
    packChatNotice = rendererErrorText(error, "Pack Chat could not prepare this message.");
  } finally {
    if (!packIntakeRequestActive) packChatBusy = false;
    disposePackCreator?.refresh();
    renderChatPanel();
  }
}

  async function preparePackLibraryChatMessage(
    messageOverride?: string,
  ): Promise<void> {
    if (packChatWorkspaceSnapshot || packIntakeState || packChatBusy ||
        !copilotReady || !selectedModelId || localVoiceController?.sendBlocked) return;
    const state = packLibraryChatState ?? await window.demoCreator.getPackLibraryChat();
    packLibraryChatState = state;
    const message = (messageOverride ?? chatMessageInput.value).trim();
    if (!message) return;
    const browser = validPackBrowserMention();
    packChatBusy = true;
    packChatNotice = "";
    try {
      packLibraryChatReview = await window.demoCreator.preparePackLibraryChat({
        revision: state.revision,
        message,
        modelId: selectedModelId,
        mode: packChatExecutionMode,
        ...(browser ? { browser } : {}),
      });
      packChatBusy = false;
      await sendReviewedPackLibraryChat();
    } catch (error) {
      packChatNotice = rendererErrorText(error, "Pack library Chat could not prepare this message.");
    } finally {
      if (!packLibraryChatRequestActive) packChatBusy = false;
      renderChatPanel();
    }
  }

  async function sendReviewedPackLibraryChat(): Promise<void> {
    const review = packLibraryChatReview;
    if (!review || packChatBusy || localVoiceController?.sendBlocked) return;
    packChatBusy = true;
    packLibraryChatRequestActive = true;
    packLibraryChatRequestId = review.reviewId;
    const draft = chatMessageInput.value;
    try {
      const outcome = await window.demoCreator.sendPackLibraryChat({
        reviewId: review.reviewId,
        revision: review.revision,
      });
      packLibraryChatState = outcome.state;
      chatMessageInput.value = "";
      composerValueBeforeInput = "";
      if (outcome.admittedIntake) {
        packIntakeState = outcome.admittedIntake;
        chatMessageInput.value = outcome.admittedIntake.draft;
        composerValueBeforeInput = outcome.admittedIntake.draft;
        disposePackCreator?.openIntake();
        packChatBusy = false;
        await preparePackIntakeMessage();
      }
    } catch (error) {
      if (!packLibraryChatState?.messages.some((message) =>
        message.requestId === review.reviewId && message.role === "user" &&
        message.status === "sending") && chatMessageInput.value === "") {
        chatMessageInput.value = draft;
        composerValueBeforeInput = draft;
      }
      packChatNotice = rendererErrorText(error, "Pack library Chat could not send this message.");
    } finally {
      packChatBusy = false;
      packLibraryChatRequestActive = false;
      packLibraryChatRequestId = null;
      packLibraryChatReview = null;
      disposePackCreator?.refresh();
      renderChatPanel();
    }
  }
function packMessageBrowserContext(): string {
  const browser = chatMentions.find(
    (mention): mention is Extract<ChatMention, { kind: "browser" }> =>
      mention.kind === "browser",
  );
  if (!browser || !sameValidPackBrowserMention(browser)) return "";
  const current = validPackBrowserMention();
  return current ? `\n\nShared browser tab: ${current.address}` : "";
}

async function ensurePackIntake(): Promise<PackIntakeStateV1 | null> {
  if (!packScreen || packChatWorkspaceSnapshot) return null;
  if (packIntakeState) {
    disposePackCreator?.openIntake();
    return packIntakeState;
  }
  if (!copilotReady) {
    packChatNotice = "Connect Copilot to continue setup.";
    renderChatPanel();
    return null;
  }
  if (!packIntakeStartPromise) {
    if (typeof clearInlineBrowserOriginApprovals === "function") {
      clearInlineBrowserOriginApprovals();
    }
    packIntakeStartPromise = window.demoCreator.startPackIntake(`intake-${newId()}`, "components")
      .then(async (state) => {
        if (!packScreen || packChatWorkspaceSnapshot) return state;
        const pendingDraft = chatMessageInput.value || packLandingChatDraft;
        packIntakeState = state;
        if (pendingDraft && pendingDraft !== state.draft) {
          state = await window.demoCreator.savePackIntakeDraft(state.intakeId, pendingDraft);
        }
        const currentDraft = chatMessageInput.value;
        packIntakeState = currentDraft === state.draft
          ? state
          : { ...state, draft: currentDraft };
        composerValueBeforeInput = currentDraft;
        packLandingChatDraft = "";
        packIntakeReview = null;
        packChatNotice = "";
        disposePackCreator?.openIntake();
        render();
        if (currentDraft !== state.draft) queuePackChatDraftSave();
        return state;
      })
      .finally(() => {
        packIntakeStartPromise = null;
      });
  }
  try {
    return await packIntakeStartPromise;
  } catch (error) {
    packChatNotice = rendererErrorText(error, "Pack setup could not start.");
    renderChatPanel();
    return null;
  }
}

function startPackChatActivityTracking(
  requestId: string,
  scope: ChatTaskBinding,
): void {
  stopPackChatActivityTracking();
  packChatStreamText = "";
  const node = document.createElement("article");
  node.className = "chat-message chat-message-assistant chat-streaming";
  const body = document.createElement("div");
  body.className = "chat-message-body";
  packChatStreamNode = { requestId, node, body, widget: null };
  packChatActivityState = {
    ...createPackChatActivityState(requestId, scope),
    agent: "Pack",
  };
  packChatActivityUnsubscribe = window.demoCreator.onChatStream((event) => {
    // A request adopted from a tool status keeps the binding that it started with, which can be
    // older than the current workspace revision, so its events match by request ID only.
    const adopted = packChatAdoptedRequestId !== null && event.requestId === packChatAdoptedRequestId;
    if (event.agent !== "Pack" || !packChatActivityState ||
        event.requestId !== packChatActivityState.requestId ||
        (!adopted && !sameChatTaskBinding(event.binding, scope))) return;
    const next = applyPackChatActivityEvent(packChatActivityState, event);
    if (next !== packChatActivityState) {
      markPackChatMessageAccepted(event.requestId);
      packChatActivityState = next;
      if (event.type === "start") chatRequestStatus.textContent = "Pack agent working";
      if (event.type === "delta") {
        packChatStreamText = (packChatStreamText + event.delta).slice(0, 16_384);
      } else if (event.type === "complete") {
        packChatStreamText = event.message.slice(0, 16_384);
        chatRequestStatus.textContent = "Response complete";
      } else if (event.type === "cancelled") {
        chatRequestStatus.textContent = "Response stopped";
      }
      updatePackChatStreamNode();
      if (!packChatStreamNode?.node.isConnected) renderChatPanel();
    }
    if (endsAdoptedPackChatRequest(packChatAdoptedRequestId, event)) settleAdoptedPackChatRequest();
  });
}

/** Ends the busy state of a Pack Chat request that main started, once its stream ends. */
function settleAdoptedPackChatRequest(): void {
  const binding = packChatRequestBinding;
  packChatAdoptedRequestId = null;
  packChatRequestActive = false;
  packChatRequestId = null;
  packChatRequestBinding = null;
  stopPackChatActivityTracking();
  renderChatPanel();
  if (!binding) return;
  void window.demoCreator.loadPackChat(binding).then((state) => {
    if (packChatWorkspaceSnapshot?.workspaceId !== state.workspaceId) return;
    replacePackChatState(state);
    renderChatPanel();
  }).catch((error: unknown) => {
    console.error("Could not reload Pack Chat after the request ended:", error);
  });
}

function markPackChatMessageAccepted(requestId: string): void {
  if (typeof packChatState !== "undefined" &&
      packChatState && Array.isArray(packChatState.messages)) {
    let changed = false;
    const messages = packChatState.messages.map((message) => {
      if (message.role !== "user" || message.requestId !== requestId ||
          message.status !== "sending") return message;
      changed = true;
      return { ...message, status: "complete" as const };
    });
    if (changed) packChatState = { ...packChatState, messages };
  }
  if (typeof packIntakeState !== "undefined" &&
      packIntakeState && Array.isArray(packIntakeState.messages)) {
    let changed = false;
    const messages = packIntakeState.messages.map((message) => {
      if (message.role !== "user" || message.requestId !== requestId ||
          message.status !== "sending") return message;
      changed = true;
      return { ...message, status: "complete" as const };
    });
    if (changed) packIntakeState = { ...packIntakeState, messages };
  }
}

function updatePackChatStreamNode(): void {
  const stream = packChatStreamNode;
  const state = packChatActivityState;
  if (!stream || !state || stream.requestId !== state.requestId) return;
  const followBottom = isChatAtBottom();
  if (!stream.widget || !isActivityWidgetMounted(stream.widget)) {
    stream.widget = fluentPackChatActivity(state);
  } else {
    stream.widget.update(state);
  }
  if (stream.widget.host.parentElement !== stream.node) stream.node.prepend(stream.widget.host);
  if (stream.body.dataset.renderedText !== packChatStreamText) {
    stream.body.replaceChildren(renderChatMarkdown(packChatStreamText, (url) =>
      run(() => window.demoCreator.openExternalLink(url))));
    stream.body.dataset.renderedText = packChatStreamText;
  }
  if (stream.body.parentElement !== stream.node) stream.node.append(stream.body);
  followChatBottom(followBottom);
}

function isChatAtBottom(): boolean {
  return chatHistory.scrollHeight - chatHistory.scrollTop <= chatHistory.clientHeight + 20;
}

function followChatBottom(follow: boolean): void {
  if (follow) chatHistory.scrollTop = chatHistory.scrollHeight;
}

function captureActivityFocus(widget: ChatActivityWidget): HTMLElement | undefined {
  const active = document.activeElement;
  return active instanceof HTMLElement && widget.host.contains(active) ? active : undefined;
}

function restoreActivityFocus(control: HTMLElement | undefined): void {
  if (!control?.isConnected || document.activeElement === control) return;
  const current = document.activeElement;
  if (current && current !== document.body && current.isConnected) return;
  control.focus({ preventScroll: true });
}

function isActivityWidgetMounted(widget: ChatActivityWidget): boolean {
  return widget.isMounted?.() ?? widget.host.isConnected;
}

function stopPackChatActivityTracking(): void {
  packChatActivityUnsubscribe?.();
  packChatActivityUnsubscribe = null;
  packChatStreamNode = null;
}

function finishPackChatActivity(
  requestId: string,
  outcome: "complete" | "error" | "stopped",
): void {
  if (typeof packChatActivityState === "undefined" ||
      !packChatActivityState || packChatActivityState.requestId !== requestId) return;
  const next = finalizePackChatActivity(packChatActivityState, outcome);
  if (next === packChatActivityState) return;
  packChatActivityState = next;
  if (typeof packChatActivityWidget !== "undefined" && packChatActivityWidget) {
    if (isActivityWidgetMounted(packChatActivityWidget)) packChatActivityWidget.update(next);
    else packChatActivityWidget = {
      requestId: next.requestId,
      ...fluentPackChatActivity(next),
    };
  }
  if (typeof packChatStreamNode !== "undefined" && packChatStreamNode?.widget) {
    if (isActivityWidgetMounted(packChatStreamNode.widget)) packChatStreamNode.widget.update(next);
    else packChatStreamNode.widget = fluentPackChatActivity(next);
  }
}

function packChatActivityOutcome(
  requestId: string,
  messages: ReadonlyArray<{ requestId: string; role: string; status: string }>,
): "complete" | "error" | "stopped" | undefined {
  const message = [...messages].reverse().find((item) =>
    item.requestId === requestId && item.role === "assistant" && item.status !== "sending");
  if (message?.status === "complete") return "complete";
  if (message?.status === "failed") return "error";
  if (message?.status === "stopped") return "stopped";
  return undefined;
}

function clearPackChatActivityState(): void {
  stopPackChatActivityTracking();
  packChatActivityState = null;
  packChatActivityWidget = null;
  packChatStreamNode = null;
  packChatStreamText = "";
  packChatToolStatus = null;
  packChatToolTaskId = null;
  renderPackChatToolStatus();
}

async function sendReviewedPackIntake(preserveDraft = false): Promise<void> {
  const review = packIntakeReview;
  if (!review || packChatBusy || localVoiceController?.sendBlocked) return;
  const mentionError = getPackBrowserMessageError(review.message);
  if (mentionError) {
    packChatNotice = mentionError;
    renderChatPanel();
    return;
  }
  packChatBusy = true;
  packIntakeRequestActive = true;
  packIntakeRequestId = review.reviewId;
  packChatNotice = "";
  packIntakeReview = null;
  const draft = chatMessageInput.value;
  let admitted = false;
  let activityOutcome: "complete" | "error" | "stopped" | undefined;
  startPackChatActivityTracking(review.reviewId, {
    kind: "pack-intake",
    intakeId: review.intakeId,
    intakeRevision: review.revision,
  });
  renderChatPanel();
  packChatBusy = false;
  try {
    if (clearAcceptedPackComposerDraft(draft, preserveDraft)) chatMentions.splice(0);
    renderChatPanel();
    const sending = window.demoCreator.sendPackIntake({
      intakeId: review.intakeId,
      reviewId: review.reviewId,
    });
    const outcome = sending.then(
      (state) => ({ state, error: null as unknown }),
      (error: unknown) => ({ state: null, error }),
    );
    let completed: Awaited<typeof sending> | null = null;
    for (let attempt = 0; attempt < 200; attempt++) {
      const current = await window.demoCreator.getPackIntake();
      if (current?.messages.some((message) =>
        message.requestId === review.reviewId && message.role === "user")) {
        admitted = true;
        packIntakeState = current;
        markPackChatMessageAccepted(review.reviewId);
        renderChatPanel();
        break;
      }
      const settled = await Promise.race([
        outcome,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 10)),
      ]);
      if (settled) {
        if (settled.error) throw settled.error;
        const finalState = settled.state!;
        completed = finalState;
        if (finalState.messages.some((message) =>
          message.requestId === review.reviewId && message.role === "user")) {
          admitted = true;
        }
        break;
      }
    }
    const settled = completed
      ? { state: completed, error: null as unknown }
      : await outcome;
    if (settled.error) throw settled.error;
    const state = settled.state!;
    const remainingIntake = await window.demoCreator.getPackIntake();
    const promoted = packChatWorkspaceSnapshot !== null || remainingIntake === null;
    if (!promoted) {
      packIntakeState = state;
      activityOutcome = packChatActivityOutcome(review.reviewId, state.messages);
    } else {
      packIntakeState = null;
      packIntakeReview = null;
      if (packChatWorkspaceSnapshot) {
        packChatState = await window.demoCreator.loadPackChat(
          packChatWorkspaceBinding(packChatWorkspaceSnapshot));
        packChatWorkspaceId = packChatState.workspaceId;
        activityOutcome = packChatActivityOutcome(review.reviewId, packChatState.messages);
      }
    }
  } catch (error) {
    if (!admitted && !preserveDraft && chatMessageInput.value === "") {
      chatMessageInput.value = draft;
      composerValueBeforeInput = draft;
      resizeChatComposer();
    }
    packChatNotice = rendererErrorText(error, "Pack Chat could not send this message.");
    activityOutcome = "error";
  } finally {
    if (activityOutcome) finishPackChatActivity(review.reviewId, activityOutcome);
    stopPackChatActivityTracking();
    packChatBusy = false;
    packIntakeRequestActive = false;
    packIntakeRequestId = null;
    disposePackCreator?.refresh();
    renderChatPanel();
  }
}

async function stopPackIntakeRequest(): Promise<void> {
  const intake = packIntakeState;
  if (!intake || !packIntakeRequestId || packChatBusy) return;
  packChatBusy = true;
  renderChatPanel();
  try {
    const state = await window.demoCreator.stopPackIntake({
      intakeId: intake.intakeId,
      requestId: packIntakeRequestId,
    });
    packIntakeState = state;
    const outcome = packChatActivityOutcome(packIntakeRequestId, state.messages);
    if (outcome) finishPackChatActivity(packIntakeRequestId, outcome);
    chatMessageInput.value = state.draft;
    composerValueBeforeInput = state.draft;
    resizeChatComposer();
  } catch (error) {
    packChatNotice = rendererErrorText(error, "Pack Chat could not stop the request.");
  } finally {
    packChatBusy = false;
    packIntakeRequestActive = false;
    packIntakeRequestId = null;
    disposePackCreator?.refresh();
    renderChatPanel();
  }
}

async function answerPackIntakeQuestion(request: PackIntakeAnswerRequestV1): Promise<void> {
  if (!packIntakeState || packChatBusy || packIntakeRequestActive) return;
  try {
    if (packChatDraftSaveTimer !== null || packChatDraftSaveOperation ||
        packIntakeState.draft !== chatMessageInput.value) {
      await flushPackChatDraft();
    }
    const intake = packIntakeState;
    if (!intake || intake.intakeId !== request.intakeId || packChatBusy || packIntakeRequestActive) return;
    const state = await window.demoCreator.answerPackIntakeQuestion({ ...request, revision: intake.revision });
    const remaining = await window.demoCreator.getPackIntake();
    if (packChatWorkspaceSnapshot || !remaining) {
      packIntakeState = null;
      if (packChatWorkspaceSnapshot) {
        packChatState = await window.demoCreator.loadPackChat(
          packChatWorkspaceBinding(packChatWorkspaceSnapshot));
        packChatWorkspaceId = packChatState.workspaceId;
      }
    } else {
      packIntakeState = state;
    }
    packIntakeReview = null;
    chatMessageInput.value = state.draft;
    composerValueBeforeInput = state.draft;
    resizeChatComposer();
    renderChatPanel();
  } catch (error) {
    packChatNotice = rendererErrorText(error, "This Pack Chat answer is no longer available.");
    renderChatPanel();
  }
}

function clearAcceptedPackComposerDraft(submittedDraft: string, preserveDraft: boolean): boolean {
  if (preserveDraft || chatMessageInput.value !== submittedDraft) return false;
  chatMessageInput.value = "";
  composerValueBeforeInput = "";
  resizeChatComposer();
  return true;
}

async function sendReviewedPackChat(
  preserveDraft = false,
  validatedBrowser?: Extract<ChatMention, { kind: "browser" }>,
): Promise<void> {
  const review = packChatReview;
  if (!review || packChatBusy || localVoiceController?.sendBlocked) return;
  const mentionError = getPackBrowserMessageError(review.message, validatedBrowser);
  const packReferenceError = typeof getPackReferenceMessageError === "function"
    ? getPackReferenceMessageError(review.message) : null;
  if (mentionError || packReferenceError) {
    packChatNotice = mentionError ?? packReferenceError!;
    renderChatPanel();
    return;
  }
  packChatBusy = true;
  packChatRequestActive = true;
  packChatAdoptedRequestId = null;
  packChatRequestId = review.reviewId;
  packChatToolTaskId = review.reviewId;
  packChatToolStatus = null;
  packChatRequestBinding = review.binding;
  packChatNotice = "";
  packChatReview = null;
  const draft = chatMessageInput.value;
  const draftMentions = chatMentions.map((mention) => ({ ...mention }));
  let admitted = false;
  let activityOutcome: "complete" | "error" | "stopped" | undefined;
  const workspaceKind = packChatWorkspaceSnapshot && "kind" in packChatWorkspaceSnapshot ? "icons" : "components";
  startPackChatActivityTracking(review.reviewId, {
    kind: "pack-workspace",
    workspaceKind,
    binding: review.binding,
  });
  renderChatPanel();
  packChatBusy = false;
  try {
    if (clearAcceptedPackComposerDraft(draft, preserveDraft)) chatMentions.splice(0);
    renderChatPanel();
    const sending = window.demoCreator.sendPackChat({
      binding: review.binding,
      reviewId: review.reviewId,
    });
    const outcome = sending.then(
      (state) => ({ state, error: null as unknown }),
      (error: unknown) => ({ state: null, error }),
    );
    let completed: Awaited<typeof sending> | null = null;
    for (let attempt = 0; attempt < 200; attempt++) {
      const current = await window.demoCreator.loadPackChat(review.binding);
      if (current.messages.some((message) =>
        message.requestId === review.reviewId && message.role === "user")) {
        admitted = true;
        replacePackChatState(current);
        markPackChatMessageAccepted(review.reviewId);
        renderChatPanel();
        break;
      }
      const settled = await Promise.race([
        outcome,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 10)),
      ]);
      if (settled) {
        if (settled.error) throw settled.error;
        const finalState = settled.state!;
        completed = finalState;
        if (finalState.messages.some((message) =>
          message.requestId === review.reviewId && message.role === "user")) {
          admitted = true;
        }
        break;
      }
    }
    const settled = completed
      ? { state: completed, error: null as unknown }
      : await outcome;
    if (settled.error) throw settled.error;
    const state = settled.state!;
    replacePackChatState(state);
    activityOutcome = packChatActivityOutcome(review.reviewId, state.messages);
  } catch (error) {
    if (!admitted && !preserveDraft && chatMessageInput.value === "") {
      chatMessageInput.value = draft;
      composerValueBeforeInput = draft;
      chatMentions.splice(0, chatMentions.length, ...draftMentions);
      resizeChatComposer();
    }
    packChatNotice = rendererErrorText(error, "Pack Chat could not send this message.");
    activityOutcome = "error";
  } finally {
    if (activityOutcome) finishPackChatActivity(review.reviewId, activityOutcome);
    stopPackChatActivityTracking();
    packChatBusy = false;
    packChatRequestActive = false;
    packChatRequestId = null;
    packChatRequestBinding = null;
    renderChatPanel();
  }
}

async function stopPackChatRequest(): Promise<void> {
  if (!packChatRequestId || !packChatRequestBinding || packChatBusy) return;
  packChatBusy = true;
  renderChatPanel();
  try {
    const requestId = packChatRequestId;
    const state = await window.demoCreator.stopPackChat({
      binding: packChatRequestBinding,
      requestId: packChatRequestId,
    });
    replacePackChatState(state);
    const outcome = packChatActivityOutcome(requestId, state.messages);
    if (outcome) finishPackChatActivity(requestId, outcome);
    chatMessageInput.value = state.draft;
    composerValueBeforeInput = state.draft;
    resizeChatComposer();
  } catch (error) {
    packChatNotice = rendererErrorText(error, "Pack Chat could not stop the request.");
  } finally {
    packChatBusy = false;
    packChatRequestActive = false;
    packChatRequestId = null;
    packChatRequestBinding = null;
    renderChatPanel();
  }
}

async function updatePackChatChangeSet(
  request: PackChatChangeSetRequestV1,
  action: "accept" | "reject",
): Promise<void> {
  packChatBusy = true;
  packChatNotice = "";
  renderChatPanel();
  try {
    const state = action === "accept"
      ? await window.demoCreator.acceptPackChatChangeSet(request)
      : await window.demoCreator.rejectPackChatChangeSet(request);
    replacePackChatState(state);
    if (action === "accept") {
      if (packChatWorkspaceSnapshot && "kind" in packChatWorkspaceSnapshot) {
        const snapshot = await window.demoCreator.getPackIconCollection();
        if (snapshot) await updateIconPackChat(snapshot);
      } else {
        await updatePackWorkspace(await window.demoCreator.getPackWorkspace());
      }
      disposePackCreator?.refresh();
    }
  } catch (error) {
    packChatNotice = rendererErrorText(error, "The Pack change set could not be updated.");
    if (packChatWorkspaceSnapshot) {
      const binding = packChatWorkspaceBinding(packChatWorkspaceSnapshot);
      await window.demoCreator.loadPackChat(binding)
        .then(replacePackChatState)
        .catch(() => undefined);
    }
  } finally {
    packChatBusy = false;
    renderChatPanel();
  }
}

function packChoiceOwner(): PackChoiceOwnerV1 | null {
  if (packChatWorkspaceSnapshot) {
    return {
      kind: "pack-workspace",
      binding: packChatWorkspaceBinding(packChatWorkspaceSnapshot),
    };
  }
  if (packIntakeState) {
    return {
      kind: "pack-intake",
      intakeId: packIntakeState.intakeId,
      revision: packIntakeState.revision,
    };
  }
  return null;
}

function markPackChoiceResultActive(
  owner: PackChoiceOwnerV1,
  activeRequestId: string | null | undefined,
): void {
  if (!activeRequestId) {
    packIntakeRequestActive = false;
    packIntakeRequestId = null;
    packChatRequestActive = false;
    packChatRequestId = null;
    packChatRequestBinding = null;
    stopPackChatActivityTracking();
    return;
  }
  if (owner.kind === "pack-intake") {
    packIntakeRequestActive = true;
    packIntakeRequestId = activeRequestId;
    packChatRequestActive = false;
    startPackChatActivityTracking(activeRequestId, {
      kind: "pack-intake",
      intakeId: owner.intakeId,
      intakeRevision: owner.revision,
    });
  } else {
    const workspaceKind = packChatWorkspaceSnapshot && "kind" in packChatWorkspaceSnapshot
      ? "icons"
      : "components";
    packChatRequestActive = true;
    packChatRequestId = activeRequestId;
    packChatRequestBinding = owner.binding;
    packIntakeRequestActive = false;
    packIntakeRequestId = null;
    startPackChatActivityTracking(activeRequestId, {
      kind: "pack-workspace",
      workspaceKind,
      binding: owner.binding,
    });
  }
}

function synchronizePackChoiceWorkspaceHandoff(
  snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2,
): boolean {
  if (!packChoiceResolutionInFlight || !packChoiceActiveRequestId) return false;
  const binding = packChatWorkspaceBinding(snapshot);
  const bindingChanged = JSON.stringify(packChatRequestBinding) !== JSON.stringify(binding);
  const workspaceChanged = packChatWorkspaceSnapshot?.workspaceId !== snapshot.workspaceId;
  packIntakeState = null;
  packIntakeReview = null;
  packIntakeRequestActive = false;
  packIntakeRequestId = null;
  packChatWorkspaceSnapshot = snapshot;
  if (workspaceChanged || !packChatState) packChatWorkspaceId = snapshot.workspaceId;
  packChatRequestActive = true;
  packChatRequestId = packChoiceActiveRequestId;
  packChatRequestBinding = binding;
  disposePackCreator?.openWorkspace(snapshot);
  if (bindingChanged || workspaceChanged) {
    markPackChoiceResultActive(
      { kind: "pack-workspace", binding },
      packChoiceActiveRequestId,
    );
  }
  renderChatPanel();
  return true;
}

function applyPackChoiceResult(
  result: ResolvePackChoiceResultV1,
  resolvedChoiceId: string,
): void {
  packReferenceGeneration++;
  packChoiceFocusId = resolvedChoiceId;
  if (result.kind === "pack-intake") {
    packIntakeState = result.state;
    packIntakeReview = null;
    packChatWorkspaceSnapshot = null;
    markPackChoiceResultActive({
      kind: "pack-intake",
      intakeId: result.state.intakeId,
      revision: result.state.revision,
    }, result.activeRequestId);
    chatMessageInput.value = result.state.draft;
    composerValueBeforeInput = result.state.draft;
    resizeChatComposer();
    disposePackCreator?.refresh();
    return;
  }

  packIntakeState = null;
  packIntakeReview = null;
  packChatWorkspaceSnapshot = result.snapshot;
  packChatWorkspaceId = result.chat.workspaceId;
  packChatState = result.chat;
  packSnapshot = "kind" in result.snapshot ? null : result.snapshot;
  packOwner = null;
  packReferences = "kind" in result.snapshot ? result.snapshot.references : [];
  packChatReview = null;
  chatMessageInput.value = result.chat.draft;
  composerValueBeforeInput = result.chat.draft;
  resizeChatComposer();
  disposePackCreator?.openWorkspace(result.snapshot);
  markPackChoiceResultActive({
    kind: "pack-workspace",
    binding: packChatWorkspaceBinding(result.snapshot),
  }, result.activeRequestId);
  void window.demoCreator.packWorkspace.owner().then((owner) => {
    if (packChatWorkspaceSnapshot?.workspaceId !== owner.workspaceId ||
        packChatWorkspaceSnapshot.revision !== owner.revision) return;
    packOwner = owner;
    disposePackCreator?.refresh();
    renderChatPanel();
  }).catch(() => undefined);
}

function focusResolvedPackChoice(choiceId: string): void {
  window.setTimeout(() => {
    if (packChoiceFocusId !== choiceId) return;
    const card = chatHistory.querySelector<HTMLElement>(
      `[data-pack-choice-id="${CSS.escape(choiceId)}"]`,
    );
    if (card) card.focus({ preventScroll: true });
  }, 0);
}

async function resolvePackChoice(
  choice: PackChoiceCardV1,
  optionId: string,
): Promise<void> {
  if (packChoiceResolutionInFlight || packChatBusy ||
      choice.status !== "pending") return;
  const renderedHash = choice.contentHash?.trim() ?? "";
  const matchingChange = choice.changeSetId
    ? (packChatWorkspaceSnapshot ? packChatState?.changeSets : packIntakeState?.changeSets)
      ?.find((item) => item.changeSetId === choice.changeSetId)
    : null;
  const contentHash = /^[a-f0-9]{64}$/u.test(renderedHash) &&
    (!matchingChange || !("changeHash" in matchingChange) ||
      matchingChange.changeHash === renderedHash)
    ? renderedHash
    : null;
  if (!contentHash) {
    failedPackChoiceIds.add(choice.choiceId);
    choice.status = "stale";
    choice.staleReason = "This choice is out of date. Retry it in Pack Chat.";
    renderChatPanel();
    return;
  }
  const owner = packChoiceOwner();
  if (!owner) {
    choice.status = "stale";
    choice.staleReason = "This choice is out of date. Retry it in Pack Chat.";
    renderChatPanel();
    return;
  }
  packChoiceResolutionInFlight = true;
  packChatAdoptedRequestId = null;
  packChoiceActiveRequestId = choice.requestId;
  packChoiceFocusId = choice.choiceId;
  if (owner.kind === "pack-intake") {
    packIntakeRequestActive = true;
    packIntakeRequestId = choice.requestId;
  } else {
    packChatRequestActive = true;
    packChatRequestId = choice.requestId;
    packChatRequestBinding = owner.binding;
  }
  startPackChatActivityTracking(choice.requestId, owner.kind === "pack-intake"
    ? {
      kind: "pack-intake",
      intakeId: owner.intakeId,
      intakeRevision: owner.revision,
    }
    : {
      kind: "pack-workspace",
      workspaceKind: packChatWorkspaceSnapshot && "kind" in packChatWorkspaceSnapshot
        ? "icons"
        : "components",
      binding: owner.binding,
    });
  packChatNotice = "";
  renderChatPanel();
  try {
    const result = await window.demoCreator.resolvePackChoice({
      choiceId: choice.choiceId,
      optionId,
      contentHash,
      owner,
    });
    applyPackChoiceResult(result, choice.choiceId);
    focusResolvedPackChoice(choice.choiceId);
  } catch (error) {
    packChatNotice = rendererErrorText(error, "The Pack choice could not be resolved.");
    failedPackChoiceIds.add(choice.choiceId);
    choice.status = "stale";
    choice.staleReason = "This choice is no longer active. Continue in Chat.";
    packIntakeRequestActive = false;
    packChatRequestActive = false;
    packIntakeRequestId = null;
    packChatRequestId = null;
    packChatRequestBinding = null;
    packChoiceActiveRequestId = null;
    await refreshPackChoiceStateAfterError();
  } finally {
    packChoiceResolutionInFlight = false;
    packChoiceActiveRequestId = null;
    renderChatPanel();
  }
}

async function refreshPackChoiceStateAfterError(): Promise<void> {
  try {
    if (packChatWorkspaceSnapshot) {
      const state = await window.demoCreator.loadPackChat(
        packChatWorkspaceBinding(packChatWorkspaceSnapshot),
      );
      if (state.workspaceId !== packChatWorkspaceSnapshot.workspaceId) return;
      packChatState = state;
      packChatWorkspaceId = state.workspaceId;
      chatMessageInput.value = state.draft;
      composerValueBeforeInput = state.draft;
      resizeChatComposer();
    } else if (packIntakeState) {
      const state = await window.demoCreator.getPackIntake();
      if (!state || state.intakeId !== packIntakeState.intakeId) return;
      packIntakeState = state;
      packIntakeReview = null;
      chatMessageInput.value = state.draft;
      composerValueBeforeInput = state.draft;
      resizeChatComposer();
    }
    disposePackCreator?.refresh();
  } catch {}
}

function renderPackChoiceCard(choice: PackChoiceCardV1): HTMLElement {
  const renderedHash = choice.contentHash?.trim() ?? "";
  const matchingChange = choice.changeSetId
    ? (packChatWorkspaceSnapshot ? packChatState?.changeSets : packIntakeState?.changeSets)
      ?.find((item) => item.changeSetId === choice.changeSetId)
    : null;
  const locallyFailed = failedPackChoiceIds.has(choice.choiceId) ||
    !(/^[a-f0-9]{64}$/u.test(renderedHash) &&
      (!matchingChange || !("changeHash" in matchingChange) ||
        matchingChange.changeHash === renderedHash));
  const displayChoice = locallyFailed && choice.status !== "resolved" &&
    choice.status !== "stale"
    ? { ...choice, status: "stale" as const,
      staleReason: "This choice is out of date. Retry it in Pack Chat." }
    : choice;
  const card = document.createElement("section");
  card.className = `pack-chat-choice pack-chat-choice-${displayChoice.status}`;
  card.dataset.packChoiceId = choice.choiceId;
  card.setAttribute("role", "group");
  card.tabIndex = -1;
  const headingId = `pack-choice-${choice.choiceId}`;
  card.setAttribute("aria-labelledby", headingId);
  const heading = textElement("h3", choice.question);
  heading.id = headingId;
  card.append(heading);
  if (choice.details.length) {
    const details = document.createElement("ul");
    details.className = "pack-chat-choice-details";
    for (const detail of choice.details) details.append(textElement("li", detail));
    card.append(details);
  }
  const status = displayChoice.status === "resolved"
    ? `Selected: ${choice.options.find((option) => option.optionId === choice.selectedOptionId)?.label ??
      "Recorded choice"}.`
    : displayChoice.status === "superseded"
      ? "Answered in chat"
    : displayChoice.status === "stale"
      ? displayChoice.staleReason ?? "This choice is out of date. Send a new message to continue."
      : displayChoice.status === "resolving" ? "Applying this choice…" : "";
  if (status) card.append(textElement("p", status, "pack-chat-choice-status"));
  const actions = document.createElement("div");
  actions.className = "chat-card-actions";
  if (displayChoice.status !== "superseded") {
    for (const option of displayChoice.options) {
      actions.append(button(option.label, () => resolvePackChoice(choice, option.optionId), {
        className: option.effect === "approve-change" ? "button button-primary" : "button button-quiet",
        disabled: displayChoice.status !== "pending" || locallyFailed || packChoiceResolutionInFlight ||
          packChatBusy || packIntakeRequestActive || packChatRequestActive,
        ariaLabel: `${option.label}: ${option.effect.replaceAll("-", " ")}`,
      }));
    }
  }
  if (displayChoice.status === "stale") {
    actions.append(button("Retry in Chat", () => {
      chatMessageInput.value = "Continue building this Pack";
      composerValueBeforeInput = chatMessageInput.value;
      resizeChatComposer();
      void run(() => packChatWorkspaceSnapshot
        ? preparePackChatMessage()
        : preparePackIntakeMessage());
    }, { className: "button button-primary" }));
  }
  card.append(actions);
  return card;
}

function renderPackChatHistory(previousScrollTop: number, scrollToEnd: boolean): void {
  const active = document.activeElement as HTMLElement | null;
  const focusedActivityControl = active && packChatActivityWidget?.host.contains(active)
    ? active
    : undefined;
  const streaming = packChatRequestActive || packIntakeRequestActive;
  chatHistory.setAttribute("aria-busy", String(
    streaming || packChatBusy,
  ));
  chatHistory.setAttribute("aria-live", streaming ? "off" : "polite");
  const nodes: HTMLElement[] = [];
  const originApprovals = renderInlineBrowserOriginApprovals();
  const snapshot = packChatWorkspaceSnapshot;
  const intake = !snapshot ? packIntakeState : null;
  const messages: ReadonlyArray<
    PackChatMessageV1 | PackIntakeStateV1["messages"][number] | (PackLibraryChatStateV1["messages"][number] & {
      choice?: PackChoiceCardV1;
    })
  > = snapshot
    ? packChatState?.workspaceId === snapshot.workspaceId ? packChatState.messages : []
    : intake?.messages ?? packLibraryChatState?.messages ?? [];
  const activityState = packChatActivityState;
  const activeRequestId = packIntakeRequestActive ? packIntakeRequestId : packChatRequestId;
  const activeActivity = Boolean(
    activityState &&
    activeRequestId &&
    activityState.requestId === activeRequestId,
  );
  const completedActivity = Boolean(
    activityState &&
    !packChatRequestActive &&
    !packIntakeRequestActive &&
    (activityState.tools.length > 0 || Boolean(activityState.intent)) &&
    messages.some((message) =>
      message.role === "assistant" &&
      message.requestId === activityState.requestId),
  );
  const iconSnapshot = snapshot && "kind" in snapshot ? snapshot : null;
  const failedBuild = iconSnapshot?.creationTask?.status === "failed";
  const failedAssistant = [...messages].reverse().find((message) =>
    message.role === "assistant" && message.status === "failed");
  const failedBuildCause = failedBuild
    ? snapshot?.creationTask?.message ??
      failedAssistant?.text ??
      "The Pack build stopped before the icons were added."
    : iconSnapshot && failedAssistant
      ? failedAssistant.text
      : "";
  if (!snapshot && !intake && !messages.length) {
    const empty = emptyState("copilot", "Ask about Packs",
      "Ask about the library, or explicitly ask Pack Chat to create a Pack.");
    empty.classList.add("chat-empty");
    nodes.push(empty);
  } else if (snapshot && (!packChatState || packChatState.workspaceId !== snapshot.workspaceId)) {
    const progress = document.createElement("article");
    progress.className = "chat-message chat-message-assistant chat-progress";
    progress.append(fluentChatProgress("Loading Pack Chat…"));
    nodes.push(progress);
  } else if (!messages.length && !failedBuildCause) {
    const empty = emptyState("copilot", snapshot
      ? `Ask about ${snapshot.brief.product.name}`
      : "Describe the Pack",
      snapshot ? "" : "Describe the Pack you want. Pack Chat will ask for missing details.");
    empty.classList.add("chat-empty");
    if (snapshot) {
      const starters = snapshot && "kind" in snapshot && snapshot.assets.length === 0
        ? ["Try the download again", "Add a different source", "Review the icon source"]
        : snapshot && "kind" in snapshot
          ? ["Add more categories", "Rename icons", "Show icons without names"]
          : ["Refine the Pack brief", "Update this candidate", "Review the selected evidence"];
      const chips = document.createElement("div");
      chips.className = "chat-starter-chips";
      for (const starter of starters) {
        chips.append(button(starter, () => {
          chatMessageInput.value = starter;
          composerValueBeforeInput = starter;
          resizeChatComposer();
          queuePackChatDraftSave();
          chatMessageInput.focus();
        }, { className: "button button-quiet chat-starter-chip" }));
      }
      empty.append(chips);
    }
    nodes.push(empty);
  }
  if (activityState && (activeActivity || completedActivity)) {
    if (packChatStreamNode?.requestId === activityState.requestId &&
        packChatStreamNode.widget) {
      if (!(packChatStreamNode.widget.isMounted?.() ??
          packChatStreamNode.widget.host.isConnected)) {
        packChatStreamNode.widget = fluentPackChatActivity(activityState);
      } else {
        packChatStreamNode.widget.update(activityState);
      }
      packChatActivityWidget = { requestId: activityState.requestId, ...packChatStreamNode.widget };
    } else if (!packChatActivityWidget ||
        packChatActivityWidget.requestId !== activityState.requestId ||
        !(packChatActivityWidget.isMounted?.() ??
          packChatActivityWidget.host.isConnected)) {
      packChatActivityWidget = {
        requestId: activityState.requestId,
        ...fluentPackChatActivity(activityState),
      };
    } else {
      packChatActivityWidget.update(activityState);
    }
  } else {
    packChatActivityWidget = null;
  }
  let originApprovalsAdded = false;
  for (const entry of messages) {
    if (failedBuildCause && entry === failedAssistant) continue;
    const item = document.createElement("article");
    item.className = `chat-message chat-message-${entry.role}`;
    if (entry.status === "failed") item.classList.add("chat-message-failed");
    item.setAttribute("aria-label", entry.role === "user" ? "Pack Chat message" : "Pack Chat response");
    const body = document.createElement("div");
    body.className = "chat-message-body";
    if (entry.role === "user") {
      body.append(textElement("p", entry.text, "chat-message-text"));
    } else {
      if (!packChatRequestActive && !packIntakeRequestActive &&
          packChatActivityWidget && packChatActivityState &&
          entry.requestId === packChatActivityState.requestId &&
          (packChatActivityState.tools.length > 0 || Boolean(packChatActivityState.intent))) {
        body.append(packChatActivityWidget.host);
      }
      body.append(renderChatMarkdown(entry.text, (url) =>
        run(() => window.demoCreator.openExternalLink(url))));
      if (!snapshot && intake && "a2uiSurface" in entry && entry.a2uiSurface) {
        body.append(renderPackIntakeA2UISurface(entry.a2uiSurface as PackIntakeA2UISurfaceV1));
      }
      if (!snapshot && intake && "a2uiUnavailable" in entry && entry.a2uiUnavailable) {
        body.append(textElement("p", "Answer in Chat. The interactive choices are unavailable.",
          "chat-message-outcome"));
      }
      if (snapshot && "a2uiSurface" in entry && entry.a2uiSurface) {
        body.append(renderPackChatA2UISurface(
          entry.a2uiSurface as NonNullable<PackChatMessageV1["a2uiSurface"]>,
        ));
      }
      if (snapshot && "a2uiUnavailable" in entry && entry.a2uiUnavailable) {
        body.append(textElement("p", "Answer in Chat. The interactive choices are unavailable.",
          "chat-message-outcome"));
      }
      if (entry.choice) body.append(renderPackChoiceCard(entry.choice));
    }
    const acceptedWhileSending = entry.role === "user" &&
      entry.status === "sending" &&
      (Boolean(activityState &&
        activityState.requestId === entry.requestId &&
        activityState.lastSequence > 0) ||
        messages.some((message) =>
          message.role === "assistant" &&
          message.requestId === entry.requestId &&
          message.status !== "sending"));
    if (entry.status !== "complete" && !acceptedWhileSending) {
      const failedUserMessage = entry.role === "assistant" &&
        (entry.status === "failed" || entry.status === "stopped")
        ? messages.find((message) => message.role === "user" &&
          message.requestId === entry.requestId && message.status === "failed")
        : undefined;
      const replyShowsFailure = entry.role === "user" && entry.status === "failed" &&
        messages.some((message) => message.role === "assistant" &&
          message.requestId === entry.requestId &&
          (message.status === "failed" || message.status === "stopped"));
      const retryTarget = entry.role === "user" && entry.status === "failed" && !replyShowsFailure
        ? entry
        : failedUserMessage;
      if (replyShowsFailure) {
        // The assistant reply shows the reason and the one Retry action.
      } else if (retryTarget) {
        const status = document.createElement("div");
        status.className = "pack-chat-failure-status";
        const warning = fluentIcon("warning", "pack-chat-failure-icon");
        const outcome = entry.status === "stopped" ? "Stopped" : "Failed";
        warning.setAttribute("aria-label", outcome);
        status.append(
          warning,
          textElement("span", outcome, "chat-message-outcome"),
          button("Retry", () => void run(() => snapshot
            ? preparePackChatMessage(retryTarget.text, true)
            : intake ? preparePackIntakeMessage(retryTarget.text, true)
              : preparePackLibraryChatMessage(retryTarget.text)), {
            className: "button button-quiet",
            disabled: packChatBusy || packChatRequestActive || packIntakeRequestActive,
            ariaLabel: "Retry failed Pack Chat message",
          }),
        );
        body.append(status);
      } else {
        body.append(textElement("span",
          entry.status === "sending" ? "Sending"
            : entry.status === "stopped" ? "Stopped" : "Failed",
          "chat-message-outcome"));
      }
      const deniedSiteMatch = entry.status === "failed"
        ? /Access to (https?:\/\/[^\s]+) was previously denied for this Pack/u.exec(entry.text)
        : null;
      const deniedOrigin = deniedSiteMatch?.[1];
      const deniedScopeKey = currentPackOriginApprovalScope();
      if (deniedOrigin && deniedScopeKey) {
        const reallowBar = document.createElement("div");
        reallowBar.className = "pack-actions";
        reallowBar.append(button(`Allow ${deniedOrigin} for this Pack`, () => {
          void window.demoCreator.browserAgent.allowPackSite(deniedOrigin, deniedScopeKey).then(() => {
            packChatNotice = `Allowed ${deniedOrigin} for this Pack.`;
            renderChatPanel();
          }).catch((error) => {
            packChatNotice = rendererErrorText(error, `Could not allow ${deniedOrigin}.`);
            renderChatPanel();
          });
        }, {
          className: "button button-primary",
          disabled: packChatBusy || packChatRequestActive || packIntakeRequestActive,
        }));
        body.append(reallowBar);
      }
    }
    for (const changeSet of entry.role === "assistant"
      ? (snapshot ? packChatState?.changeSets : [])?.filter((item) =>
        item.requestId === entry.requestId &&
        !messages.some((message) =>
          message.role === "assistant" &&
          message.requestId === entry.requestId &&
          "choice" in message &&
          message.choice !== null && typeof message.choice === "object" &&
          "changeSetId" in message.choice &&
          message.choice.changeSetId === item.changeSetId &&
          ("status" in message.choice &&
            (message.choice.status === "pending" || message.choice.status === "resolving")),
        )) ?? []
      : []) {
      body.append(renderPackChatChangeSet(changeSet));
    }
    item.append(body);
    nodes.push(item);
    if (entry.role === "user" && !originApprovalsAdded) {
      nodes.push(...originApprovals);
      originApprovalsAdded = true;
    }
  }
  if (!originApprovalsAdded) {
    nodes.push(...originApprovals);
  }
  if (failedBuildCause) {
    const failure = document.createElement("section");
    failure.className = "pack-chat-failure-card";
    failure.setAttribute("role", "alert");
    failure.append(
      textElement("h3", "The Pack build stopped"),
      textElement("p", rendererErrorText(failedBuildCause, "The Pack build stopped before the icons were added.")),
      button("Try again", () => void run(() => snapshot
        ? preparePackChatMessage("Try the icon download again.")
        : preparePackIntakeMessage("Try the download again.")), {
        className: "button button-primary",
        disabled: packChatBusy || packChatRequestActive || packIntakeRequestActive,
      }),
    );
    nodes.push(failure);
  }
  if (packChatRequestActive || packIntakeRequestActive) {
    if (packChatStreamNode?.requestId === activeRequestId) {
      updatePackChatStreamNode();
      nodes.push(packChatStreamNode.node);
    } else {
      const progress = document.createElement("article");
      progress.className = "chat-message chat-message-assistant chat-progress";
      if (packChatActivityWidget?.requestId === activeRequestId) {
        progress.append(packChatActivityWidget.host);
      } else {
        progress.setAttribute("role", "status");
        progress.append(fluentChatProgress("Pack Chat is responding…"));
      }
      nodes.push(progress);
    }
  }
  const desired = new Set(nodes);
  for (const child of Array.from(chatHistory.children)) {
    if (!desired.has(child as HTMLElement)) child.remove();
  }
  nodes.forEach((node, index) => {
    const current = chatHistory.children[index];
    if (current !== node) chatHistory.insertBefore(node, current ?? null);
  });
  if (scrollToEnd) chatHistory.scrollTop = chatHistory.scrollHeight;
  else chatHistory.scrollTop = previousScrollTop;
  if (focusedActivityControl?.isConnected) {
    focusedActivityControl.focus({ preventScroll: true });
  }
}

function renderPackChatChangeSet(changeSet: PackChatStateV1["changeSets"][number]): HTMLElement {
  const card = document.createElement("section");
  card.className = "chat-proposal-summary";
  card.setAttribute("aria-label", "Pack change set");
  const currentBinding = packChatWorkspaceSnapshot
    ? packChatWorkspaceBinding(packChatWorkspaceSnapshot)
    : null;
  const messages = packChatState?.messages ?? [];
  const proposalMessageIndex = messages.findIndex((message) =>
    message.role === "user" && message.requestId === changeSet.requestId);
  const latestUserMessageIndex = messages.map((message) => message.role === "user").lastIndexOf(true);
  const contentHash = changeSet.contentHash?.trim() ?? "";
  const expectedContentHash = "change" in changeSet ? changeSet.changeHash
    : "brief" in changeSet ? changeSet.briefHash
      : changeSet.candidateHash;
  const stale = changeSet.status === "proposed" && (
    !currentBinding ||
    changeSet.binding.workspaceId !== currentBinding.workspaceId ||
    !/^[a-f0-9]{64}$/u.test(contentHash) ||
    contentHash !== expectedContentHash
  );
  if (stale || changeSet.status === "stale") card.classList.add("chat-proposal-summary-stale");
  card.append(
    textElement("h3", "Proposed Pack change"),
    textElement("p", changeSet.summary, "chat-card-context"),
    textElement("p", changeSet.status === "superseded"
      ? "Answered in chat"
      : changeSet.status === "proposed" && stale
      ? "This change is out of date."
      : `Status: ${changeSet.status}.`, "chat-message-outcome"),
  );
  const details = document.createElement("details");
  if ("change" in changeSet) {
    const snapshot = packChatWorkspaceSnapshot;
    const change = changeSet.change;
    const detail = change.kind === "update-brief"
      ? `Intent: ${change.intendedContents}. Version: ${change.version}. References: ${change.references.join(", ") || "none"}. Source: ${change.sourceLabel}.`
      : change.kind === "select-icons"
      ? snapshot && "kind" in snapshot
        ? `Select: ${change.assetIds.map((assetId) =>
          snapshot.assets.find((asset) => asset.assetId === assetId)?.name ?? assetId).join(", ") || "no icons"}`
        : "Select icons in this collection."
      : change.kind === "replace-source"
        ? `Replace the source for ${change.assetId} with originals from ${change.sourceLabel}.`
        : change.kind === "set-source-label"
          ? `Use ${change.sourceLabel} for the next icon files.`
          : change.kind === "acquire-browser-assets"
            ? `Acquire ${change.assets.length} reviewed page icon${change.assets.length === 1 ? "" : "s"} from ${change.sourceLabel}.`
            : change.kind === "acquire-browser-inventory"
              ? `Acquire all ${change.expectedCount} discovered icons from ${change.sourceLabel}.`
              : change.kind === "add-reference"
              ? `Add reference: ${change.url}`
              : change.kind === "remove-reference"
                ? `Remove reference ${change.referenceId} from the Pack scope.`
              : change.kind === "capture-setup"
                ? `Capture ${change.referenceId}, surface ${change.surfaceId}, profile ${change.profileId}. ${change.stateDescription}`
                : "Open the current Pack state.";
    details.append(
      textElement("summary", "View proposed icon change"),
      textElement("p", detail, "chat-card-context"),
    );
  } else if ("brief" in changeSet) {
    details.append(
      textElement("summary", "View proposed brief changes"),
      textElement("p", `Product: ${changeSet.brief.product.name}`, "chat-card-context"),
      textElement("p", `Request: ${changeSet.brief.request}`, "chat-card-context"),
      textElement("p", `Surfaces: ${changeSet.brief.surfaces.map((surface) => surface.description).join(", ")}`,
        "chat-card-context"),
    );
  } else {
    details.append(
      textElement("summary", "View candidate details"),
      textElement("p", `Pack: ${changeSet.candidate.identity.name}`, "chat-card-context"),
      textElement("p", `Components: ${changeSet.candidate.components.map((item) => item.name).join(", ")}`,
        "chat-card-context"),
    );
  }
  card.append(details);
  if (changeSet.status === "proposed" && currentBinding && !stale) {
    const request: PackChatChangeSetRequestV1 = {
      binding: currentBinding,
      changeSetId: changeSet.changeSetId,
      contentHash,
    };
    const actions = document.createElement("div");
    actions.className = "chat-card-actions";
    actions.append(
      button("Accept change", () => void run(() => updatePackChatChangeSet(request, "accept")), {
        className: "button button-primary",
        disabled: stale || packChatBusy || packChatRequestActive || packBusy,
      }),
      button("Reject change", () => void run(() => updatePackChatChangeSet(request, "reject")), {
        className: "button button-quiet",
        disabled: packChatBusy || packChatRequestActive,
      }),
    );
    card.append(actions);
  }
  if (changeSet.status === "stale" || stale) {
    const retry = document.createElement("div");
    retry.className = "chat-card-actions";
    retry.append(button("Retry in Chat", () => {
      chatMessageInput.value = "Retry the Pack change in Chat";
      composerValueBeforeInput = chatMessageInput.value;
      resizeChatComposer();
      void run(() => preparePackChatMessage());
    }, { className: "button button-primary" }));
    card.append(retry);
  }
  return card;
}

function renderPackChatA2UISurface(surface: NonNullable<PackChatMessageV1["a2uiSurface"]>): HTMLElement {
  const actionSurfaceKey = `${surface.binding.workspaceId}:${surface.requestId}:${surface.surfaceId}`;
  const isCurrent = () => {
    const snapshot = packChatWorkspaceSnapshot;
    const messages = packChatState?.messages ?? [];
    const surfaceIndex = messages.findIndex((message) =>
      message.requestId === surface.requestId &&
      message.a2uiSurface?.surfaceId === surface.surfaceId);
    const latestAssistant = [...(packChatState?.messages ?? [])].reverse()
      .find((message) => message.role === "assistant");
    return Boolean(snapshot && packChatState?.workspaceId === snapshot.workspaceId &&
      JSON.stringify(packChatWorkspaceBinding(snapshot)) === JSON.stringify(surface.binding) &&
      surfaceIndex >= 0 &&
      !messages.slice(surfaceIndex + 1).some((message) => message.role === "user") &&
      latestAssistant?.requestId === surface.requestId);
  };
  const host = renderA2UISurface(surface.root, surface.components, {
    ariaLabel: "Pack Chat choices",
    isActionCurrent: (action, componentId) =>
      action === "answerQuestion" && isCurrent() &&
      !usedPackChatA2UIActions.has(`${actionSurfaceKey}:${componentId}`),
    onAction: (action, componentId) => {
      const actionKey = `${actionSurfaceKey}:${componentId}`;
      if (action !== "answerQuestion" || !isCurrent() ||
          usedPackChatA2UIActions.has(actionKey)) return;
      const buttonComponent = surface.components.find((component) =>
        component.id === componentId && component.component === "Button");
      if (buttonComponent?.component !== "Button") return;
      const draft = composePackAnswerDraft(chatMessageInput.value, surface.components, componentId);
      if (draft === null) return;
      chatMessageInput.value = draft;
      composerValueBeforeInput = chatMessageInput.value;
      usedPackChatA2UIActions.add(actionKey);
      if (usedPackChatA2UIActions.size > 256) {
        usedPackChatA2UIActions.delete(usedPackChatA2UIActions.values().next().value!);
      }
      resizeChatComposer();
      queuePackChatDraftSave();
      renderChatPanel();
      if (!packChatBusy && !packIntakeRequestActive && !packChatRequestActive) {
        void preparePackChatMessage(draft);
      }
    },
  });
  if (!isCurrent()) {
    host.classList.add("a2ui-surface-stale");
    host.append(textElement("p", "This question is out of date.", "chat-message-outcome"));
  }
  return host;
}

function renderPackChatLiveCard(): void {
  chatLiveCard.replaceChildren();
  chatLiveCard.hidden = false;
  const iconBuildFailed = packChatWorkspaceSnapshot &&
    "kind" in packChatWorkspaceSnapshot &&
    (packChatWorkspaceSnapshot.creationTask?.status === "failed" ||
      packChatState?.workspaceId === packChatWorkspaceSnapshot.workspaceId &&
      packChatState.messages.some((message) =>
        message.role === "assistant" && message.status === "failed"));
  if (packChatNotice && !iconBuildFailed) {
    const notice = textElement("p", rendererErrorText(packChatNotice, ""), "chat-card-context");
    notice.setAttribute("role", "status");
    chatLiveCard.append(notice);
  }
  if (packIntakeRequestActive || packChatRequestActive) {
    if (!packChatNotice) chatLiveCard.hidden = true;
  } else if (!packChatState ||
      (packChatWorkspaceSnapshot && packChatState.workspaceId !== packChatWorkspaceSnapshot.workspaceId)) {
    if (packChatWorkspaceSnapshot) {
      chatLiveCard.append(fluentChatProgress("Loading Pack Chat…"));
    } else if (!packChatNotice) {
      chatLiveCard.hidden = true;
    }
  } else if (!packChatNotice) {
    chatLiveCard.hidden = true;
  }
}

function renderPackChatControls(): void {
  chatContextSummary.hidden = true;
  mustGet<HTMLElement>("#chat-scope-disclosure").hidden = true;
  chatContextButton.hidden = true;
  chatContextMenu.hidden = true;
  chatImageTiles.hidden = true;
  mustGet<HTMLElement>("#chat-page-snapshot").replaceChildren();
  mustGet<HTMLElement>("#chat-description-draft").hidden = true;
  retryChatStateButton.classList.add("hidden");
  chatStateStatus.hidden = true;
  chatPreview.hidden = true;
  chatRequestStatus.textContent = "";
  const intakeReady = Boolean(packIntakeState && !packChatWorkspaceSnapshot);
  const workspaceChatReady = Boolean(packChatWorkspaceSnapshot && packChatState &&
    packChatState.workspaceId === packChatWorkspaceSnapshot.workspaceId);
  const mentionError = getPackBrowserMessageError(chatMessageInput.value);
  const migrationPending = Boolean(packIntakeState && workspaceChatReady);
  const chatReady = intakeReady || workspaceChatReady || (!packIntakeState && !packChatWorkspaceSnapshot);
  const draft = intakeReady ? packIntakeState!.draft
    : workspaceChatReady ? packChatState!.draft
      : packLibraryChatState?.draft ?? packLandingChatDraft;
  const requestActive = packIntakeRequestActive || packChatRequestActive ||
    packLibraryChatRequestActive ||
    packChoiceResolutionInFlight;
  if (!requestActive && chatMessageInput.value !== draft) {
    markComposerDraftChange(chatMessageInput.value, draft);
    chatMessageInput.value = draft;
    composerValueBeforeInput = draft;
    resizeChatComposer();
  }
  const allowRevokeInActive = requestActive && packBrowserAllSitesEnabled &&
    !packChatBusy && !packChoiceResolutionInFlight;
  chatMessageInput.disabled = !chatReady || migrationPending || packChatBusy ||
    (requestActive && !allowRevokeInActive);
  chatModeSelect.disabled = true;
  const sendButton = mustGet<HTMLButtonElement>("#chat-send");
  const isSlashCommand = Boolean(parsePackSlashCommand(chatMessageInput.value));
  const canReview = isSlashCommand
    ? Boolean(!packChatBusy && !requestActive && !localVoiceController?.sendBlocked)
    : Boolean(
      chatReady && !migrationPending && chatMessageInput.value.trim() &&
      copilotReady && selectedModelId && !packChatBusy && !requestActive &&
      !localVoiceController?.sendBlocked && !mentionError
    );
  updateFluentButton(sendButton, {
    icon: requestActive ? "stop" : "send",
    disabled: requestActive ? packChatBusy : !canReview,
    ariaLabel: requestActive ? "Stop response" : "Send Pack Chat message",
    tooltip: requestActive ? "Stop response"
      : migrationPending ? "Save Pack Chat history before editing"
      : !chatReady ? "Open a Pack workspace"
      : !copilotReady || !selectedModelId ? "Check Copilot and choose a model"
      : !chatMessageInput.value.trim() ? "Enter a message"
      : mentionError ? mentionError
      : localVoiceController?.sendBlocked ? "Stop local voice input before sending"
      : packChatBusy ? "Wait for the current Pack Chat action"
      : "Send this message"
  });
  renderChatMentionPicker();
  renderMentionTokens();
  updateFluentButton(mustGet<HTMLButtonElement>("#chat-mention-action"), {
    disabled: !getMentionOptions().length || chatBusy || requestActive,
  });
}

function renderChatHistory(): void {
  const activeControl = document.activeElement;
  const activityFocus = activeControl &&
      typeof (activeControl as HTMLElement).closest === "function" &&
      (activeControl as HTMLElement).closest(".pack-chat-activity-host")
    ? activeControl as HTMLElement
    : undefined;
  const previousScrollTop = chatHistory.scrollTop;
  const scrollToEnd = chatHistory.scrollHeight - chatHistory.scrollTop <= chatHistory.clientHeight + 20;
  if (packScreen) {
    renderPackChatHistory(previousScrollTop, scrollToEnd);
    restoreActivityFocus(activityFocus);
    return;
  }
  if (isHomeDestination()) {
    const streaming = Boolean(welcomeRequestActive || welcomeStopping);
    chatHistory.setAttribute("aria-busy", String(streaming));
    chatHistory.setAttribute("aria-live", streaming ? "off" : "polite");
    if (welcomeChatStream?.node.isConnected) {
      updateWelcomeChatStreamNode();
      restoreActivityFocus(activityFocus);
      return;
    }
    renderWelcomeChatHistory(previousScrollTop, scrollToEnd);
    restoreActivityFocus(activityFocus);
    return;
  }
  if (selectedProjectConversation?.kind === "agent-task") {
    renderSelectedProjectTranscript();
    restoreActivityFocus(activityFocus);
    return;
  }
  syncCurrentChatSession();
  chatHistory.setAttribute("aria-busy", String(chatRequestActive || chatTranscriptQuiet));
  chatHistory.setAttribute("aria-live", chatTranscriptQuiet ? "off" : "polite");
  const entries = chatState?.messages.filter((message) =>
    displayedProjectSessionId() && message.sessionId === displayedProjectSessionId()
  ) ?? [];
  const nodes: HTMLElement[] = [];
  const parentTaskList = renderParentChatTaskList();
  if (parentTaskList) nodes.push(parentTaskList);
  if (!entries.length && !chatStream?.text && !chatBusy && !generating) {
    const selection = getChatSelection();
    const target = selection.editionIds.length === 1
      ? project?.editions.find((edition) => edition.id === selection.editionIds[0]) : undefined;
    const empty = emptyState("copilot", target ? `Shape “${target.name}”` : project ? "Choose an edition" : "Start with a project",
      project
        ? target ? "Describe what the audience should see and hear. Review the proposed story before you apply it."
          : "Choose one target edition in the composer before drafting a story."
        : "Create or open a project, then use Chat to refine an edition.");
    empty.classList.add("chat-empty");
    if (target) empty.append(storyPromptExamples());
    nodes.push(empty);
  }

  function renderSelectedProjectTranscript(): void {
    const previousScrollTop = chatHistory.scrollTop;
    chatHistory.replaceChildren();
    if (selectedProjectTranscriptLoading) {
      chatHistory.append(fluentChatProgress("Loading task transcript…"));
      return;
    }
    if (selectedProjectTranscriptError) {
      const error = emptyState(
        "warning",
        "Task transcript unavailable",
        selectedProjectTranscriptError,
      );
      error.setAttribute("role", "alert");
      chatHistory.append(error);
      return;
    }
    const task = selectedProjectConversation;
    if (task) {
      const header = document.createElement("header");
      header.className = "project-task-inspection-header";
      const heading = textElement("h3", task.label);
      const status = textElement("span", conversationTaskStatusLabel(task),
        `conversation-status status-${conversationTaskStatusClass(task)}`);
      const ownership = textElement(
        "p",
        `Task started by ${task.ownerLabel} chat.`,
        "project-task-inspection-owner",
      );
      const title = document.createElement("div");
      title.className = "project-task-inspection-title";
      title.append(heading, status);
      header.append(title, ownership);
      chatHistory.append(header);
    }
    const messages = selectedProjectTranscript?.messages ?? [];
    if (!messages.length) {
      chatHistory.append(emptyState(
        "copilot",
        selectedProjectConversation?.label ?? "Project task",
        "This task has no transcript messages yet.",
      ));
      return;
    }
    for (const message of messages) {
      const article = document.createElement("article");
      article.className = `chat-message chat-message-${message.role}`;
      article.setAttribute("aria-label", message.role === "user" ? "Your message" : "Task message");
      article.title = formatChatTime(message.createdAt);
      const meta = document.createElement("header");
      meta.className = "chat-message-meta";
      meta.append(
        fluentIcon(message.role === "user" ? "edit" : "sparkle", "chat-message-avatar"),
        textElement("strong", message.role === "user" ? "You" : "Demo agent", "chat-message-author"),
        textElement("time", formatChatTime(message.createdAt), "chat-message-time"),
      );
      const body = document.createElement("div");
      body.className = "chat-message-body";
      body.append(renderChatMarkdown(message.text, (url) =>
        run(() => window.demoCreator.openExternalLink(url))));
      article.append(meta, body);
      chatHistory.append(article);
    }
    chatHistory.scrollTop = previousScrollTop || chatHistory.scrollHeight;
  }
  for (const entry of entries) {
    let cached = chatRenderedMessageNodes.get(entry.id);
    if (!cached) {
        cached = { node: document.createElement("article"), signature: "" };
        chatRenderedMessageNodes.set(entry.id, cached);
    }
    const proposal = chatProposalHistory.get(entry.id);
    const signature = JSON.stringify([
        entry.role, entry.text,
        proposal && (entry.outcome === "applied" || entry.outcome === "discarded") ? "candidate" : entry.outcome,
        entry.cardKind,
        proposal && "candidateId" in proposal ? proposal.candidateId : "",
        proposal ? version : "",
        chatFailure?.messageId === entry.id ? chatFailure.requestId : ""
    ]);
    if (cached.signature !== signature) {
        renderChatHistoryEntry(entry, cached.node, proposal);
        cached.signature = signature;
    }
    attachCompletedChatActivity(entry.id, cached.node);
    for (const control of Array.from(cached.node.querySelectorAll<HTMLButtonElement>("[data-chat-busy-lock]"))) {
        control.disabled = isWorkspaceBusy() || control.dataset.chatBaseDisabled === "true";
    }
    if (proposal && (entry.outcome !== "candidate" ||
        (chatCandidate?.candidateId !== proposal.candidateId && chatBatchCandidate?.candidateId !== proposal.candidateId))) {
      for (const control of Array.from(cached.node.querySelectorAll<HTMLButtonElement>("button"))) {
        control.disabled = true;
      }
    }
    nodes.push(cached.node);
  }
  if (chatStream && (chatStream.text || !chatStream.incomplete)) {
    updateChatStreamNode(chatStream);
    nodes.push(chatStream.node);
  }
  const pendingLabel = chatPendingLabel();
  if (pendingLabel || (generating && !chatStream?.terminal)) {
    let progress = document.getElementById("chat-progress-message");
    if (!progress) {
        progress = document.createElement("article");
        progress.id = "chat-progress-message";
        progress.className = "chat-message chat-message-assistant chat-progress";
        progress.setAttribute("role", "status");
    }
    progress.replaceChildren(fluentChatProgress(pendingLabel ?? "Drafting the story…"));
    nodes.push(progress);
  }
  const desired = new Set(nodes);
  for (const child of Array.from(chatHistory.children)) {
    if (!desired.has(child as HTMLElement)) child.remove();
  }
  nodes.forEach((node, index) => {
    const current = chatHistory.children[index];
    if (current !== node) chatHistory.insertBefore(node, current ?? null);
  });
  if (scrollToEnd) {
    chatHistory.scrollTop = chatHistory.scrollHeight;
  } else chatHistory.scrollTop = previousScrollTop;
  restoreActivityFocus(activityFocus);
}

function renderParentChatTaskList(): HTMLElement | null {
  if (!chatState?.parentChatId) return null;
  const tasks = parentConversationTasks(
    conversationRecords.filter((record) =>
      record.ownerType === "project" && record.ownerId === project?.id),
    chatState.parentChatId,
    (record) => { void selectProjectConversation(record); },
  );
  if (!tasks.length) return null;
  const list = document.createElement("section");
  list.className = "parent-chat-task-list";
  list.setAttribute("aria-label", "Tasks in this chat");
  list.append(textElement("h3", "Tasks in this chat"));
  const rows = document.createElement("div");
  rows.className = "parent-chat-task-rows";
  for (const task of tasks) {
    const row = button(task.label, task.action, {
      className: "button button-quiet parent-chat-task-link",
      ariaLabel: `Open task ${task.label}, ${conversationTaskStatusLabel(task)}`,
    });
    row.append(textElement(
      "span",
      conversationTaskStatusLabel(task),
      `conversation-status status-${conversationTaskStatusClass(task)}`,
    ));
    rows.append(row);
  }
  list.append(rows);
  return list;
}

function renderChatHistoryEntry(
  entry: ChatHistoryEntry,
  item: HTMLElement,
  proposal?: ChatCandidate | ChatBatchCandidate
): void {
  item.className = `chat-message chat-message-${entry.role}`;
  item.setAttribute("aria-label", entry.role === "user" ? "Your message" : "Assistant message");
  item.title = formatChatTime(entry.createdAt);
  const meta = document.createElement("header");
  meta.className = "chat-message-meta";
  meta.append(
    fluentIcon(entry.role === "user" ? "edit" : "sparkle", "chat-message-avatar"),
    textElement(
      "strong",
      entry.role === "user" ? "You" : project?.name || "Demo agent",
      "chat-message-author",
    ),
    textElement("time", formatChatTime(entry.createdAt), "chat-message-time"),
  );
  const body = document.createElement("div");
  body.className = "chat-message-body";
  const disclosure = "\n\nSent: project description only";
  if (entry.role === "assistant" && entry.outcome === "failed") {
    const failure = chatFailure?.messageId === entry.id ? chatFailure : null;
    const resumeFailed = entry.text.endsWith("Retry or start a new session.");
    body.append(fluentChatError(entry.text, failure?.requestId ?? "",
        () => { if (failure) run(failure.retry); }, !failure || isWorkspaceBusy(),
        resumeFailed ? { run: () => run(startNewStoryChat), disabled: isWorkspaceBusy() } : undefined));
  } else if (entry.role === "assistant") {
    body.append(renderChatMarkdown(entry.text, url => run(() => window.demoCreator.openExternalLink(url))));
  } else {
    body.append(textElement("p", entry.text.endsWith(disclosure) ? entry.text.slice(0, -disclosure.length) : entry.text, "chat-message-text"));
  }
  if (entry.text.endsWith(disclosure)) body.append(textElement("p", "Sent: project description only", "chat-card-context"));
  if (proposal && entry.outcome === "candidate" && "editionId" in proposal) {
    const candidate = proposal;
    const candidateId = candidate.candidateId;
    const candidateProjectId = candidate.projectId;
    const candidateVersion = candidate.projectVersion;
    const editionId = candidate.editionId;
    body.classList.add("chat-proposal-summary");
    body.prepend(textElement("p", `${candidate.story.cues.length} cues · ${candidate.diff.length} changes · ${project?.editions.find(edition => edition.id === editionId)?.name ?? "Edition"}`, "chat-card-context"));
    const proposalStale = candidateProjectId !== project?.id ||
        candidateVersion !== version || isDirty() || projectConflict;
    const reviewDisabled = proposalStale || isWorkspaceBusy();
    const reviewChanges = button("Review changes", () => {
        if (chatCandidate?.candidateId !== candidateId || candidate.candidateId !== candidateId ||
            candidate.projectId !== candidateProjectId ||
            candidate.projectVersion !== candidateVersion ||
            candidateProjectId !== project?.id ||
            candidateVersion !== version || isDirty() || projectConflict || isWorkspaceBusy()) {
          setNotice("This proposal is out of date or the project has unsaved changes. Save the project if needed, then refresh or discard the proposal in Chat before review.", true);
          return;
        }
        const cursorOwner = candidate as ChatCandidate & {
          rendererReviewCursor?: {
            candidateId: string;
            projectId: string;
            editionId: string;
            projectVersion: string;
            changeId: string;
          };
        };
        if (candidate.diff[0]) {
          cursorOwner.rendererReviewCursor = {
            candidateId, projectId: candidateProjectId, editionId,
            projectVersion: candidateVersion, changeId: candidate.diff[0].id
          };
        }
        editionReviewExpanded.add(editionId);
        openCanvas("edition", editionId, undefined, undefined, "chat-review-changes");
    }, { disabled: reviewDisabled });
    reviewChanges.id = "chat-review-changes";
    reviewChanges.dataset.chatBusyLock = "true";
    reviewChanges.dataset.chatBaseDisabled = String(proposalStale);
    body.append(reviewChanges);
    if (candidateProjectId === project?.id &&
          (candidateVersion !== version || isDirty() || projectConflict)) {
        const refresh = button("Refresh comparison", () => {
          if (chatCandidate?.candidateId === candidateId) return refreshChatProposal();
        }, {
          disabled: isDirty() || projectConflict || isWorkspaceBusy()
        });
        refresh.dataset.chatBusyLock = "true";
        refresh.dataset.chatBaseDisabled = String(isDirty() || projectConflict);
        body.append(refresh);
    }
    if (proposalStale) {
        body.append(textElement(
          "p",
          "This proposal is out of date or the project has unsaved changes. Save the project if needed, then refresh or discard the proposal before review.",
          "chat-card-context chat-proposal-stale"
        ));
    }
    const actions = document.createElement("div");
    actions.className = "chat-card-actions";
    const discard = button("Discard proposal", () => {
        if (chatCandidate?.candidateId === candidateId) run(discardChatCandidate);
    }, {
        className: "button button-quiet",
        disabled: chatBusy
    });
    discard.dataset.chatBusyLock = "true";
    const apply = button("Apply changes", () => {
        if (chatCandidate?.candidateId === candidateId) run(applyChatProposal);
    }, {
        className: "button button-primary",
        disabled: reviewDisabled || !candidate.diff.length
    });
    apply.dataset.chatBusyLock = "true";
    apply.dataset.chatBaseDisabled = String(proposalStale || !candidate.diff.length);
    actions.append(discard, apply);
    body.append(actions);
    if (candidate.a2uiSurface && entry.outcome === "candidate") {
        try { body.append(renderA2UIChatSurface(candidate.a2uiSurface)); }
        catch { body.append(textElement("p", "Interactive content is unavailable.", "chat-card-context")); }
    }
  } else if (proposal && entry.outcome === "superseded") {
    const diffs = "editionId" in proposal
        ? [{ label: proposal.editionId, diff: proposal.diff }]
        : proposal.editions.map((edition) => ({ label: edition.editionName, diff: edition.diff }));
    body.append(textElement("p", "Superseded proposal. Controls are inactive.", "chat-message-outcome"));
    const details = document.createElement("details");
    details.append(textElement("summary", "View superseded diff"));
    for (const edition of diffs) {
        if ("editionId" in proposal || diffs.length > 1) details.append(textElement("h4", edition.label));
        for (const change of edition.diff) {
          const values = change.kind === "added" ? `Added: ${change.after}`
            : change.kind === "removed" ? `Removed: ${change.before}`
            : `Before: ${change.before} · After: ${change.after}`;
          details.append(textElement("p", `${change.label} — ${values}`, "chat-card-context"));
        }
    }
    body.append(details);
  }
  if (["not-sent", "interrupted", "historical", "superseded"].includes(entry.outcome)) {
    body.append(textElement("span", chatOutcomeLabel(entry.outcome), "chat-message-outcome"));
  }
  if (entry.role === "assistant" && entry.outcome === "interrupted") {
    body.append(textElement("p", "Incomplete response.", "chat-card-context"));
  }
  if (entry.cardKind && entry.outcome === "historical") {
    body.append(textElement(
        "p",
        `Historical ${entry.cardKind.replaceAll("-", " ")}. Controls are inactive.`,
        "historical-card-note"
    ));
  }
  item.replaceChildren(meta, body);
}

function updateChatProposalAfterSend(
  returnedCandidate: ChatCandidate | ChatBatchCandidate,
  priorCandidate: ChatCandidate | null,
  priorBatchCandidate: ChatBatchCandidate | null,
  priorProposalEntry?: ChatHistoryEntry
): { hasStoryChanges: boolean; keepPriorProposal: boolean } {
  const hasStoryChanges = "editionId" in returnedCandidate
    ? returnedCandidate.diff.length > 0
    : returnedCandidate.editions.some((edition) => edition.diff.length > 0);
  const hadPriorProposal = Boolean(priorCandidate || priorBatchCandidate);
  const keepPriorProposal = hadPriorProposal && !hasStoryChanges;
  if (keepPriorProposal) {
    chatCandidate = priorCandidate;
    chatBatchCandidate = priorBatchCandidate;
  } else {
    if (hadPriorProposal && hasStoryChanges && priorProposalEntry) {
      priorProposalEntry.outcome = "superseded";
    }
    if ("editionId" in returnedCandidate) {
      chatCandidate = returnedCandidate;
      chatBatchCandidate = null;
      chatAppliedChange = null;
      chatEditorDiffIndex = 0;
      if (!hadPriorProposal) chatUndoId = null;
    } else {
      chatBatchCandidate = returnedCandidate;
      chatCandidate = null;
      chatBatchAppliedChange = null;
      if (!hadPriorProposal) chatBatchUndoId = null;
    }
  }
  return { hasStoryChanges, keepPriorProposal };
}

function retireChatProposal(candidateId: string, outcome: "applied" | "discarded"): void {
  for (const entry of chatState?.messages ?? []) {
    if (chatProposalHistory.get(entry.id)?.candidateId !== candidateId) continue;
    entry.outcome = outcome;
    const node = chatRenderedMessageNodes.get(entry.id)?.node;
    if (!node) continue;
    for (const control of Array.from(node.querySelectorAll<HTMLButtonElement>("button"))) {
      control.disabled = true;
      control.dataset.chatBaseDisabled = "true";
      if (control.id === "chat-review-changes") control.removeAttribute("id");
    }
    node.append(textElement("p", outcome === "applied" ? "Proposal applied." : "Proposal discarded.", "chat-message-outcome"));
  }
}

function retainChatMetadataError(message: string): void {
  metadataNeedsRetry = true;
  retryChatStateButton.classList.remove("hidden");
  setChatStateMessage(message, true);
  setNotice(message, true);
}

function updateChatStreamNode(stream: NonNullable<typeof chatStream>): void {
  stream.node.className = `chat-message chat-message-assistant chat-streaming${stream.incomplete ? " chat-stream-incomplete" : ""}${stream.terminal && !stream.incomplete ? " chat-stream-complete" : ""}`;
  stream.node.setAttribute("aria-label", "Assistant response");
  if (stream.body.dataset.renderedText !== stream.text) {
    stream.body.replaceChildren(renderChatMarkdown(stream.text, url =>
        run(() => window.demoCreator.openExternalLink(url))));
    stream.body.dataset.renderedText = stream.text;
  }
  if (stream.body.parentElement !== stream.node) stream.node.prepend(stream.body);
  if (stream.activityState) {
    if (!stream.activityWidget || !isActivityWidgetMounted(stream.activityWidget)) {
      stream.activityWidget = fluentPackChatActivity(stream.activityState);
    } else {
      stream.activityWidget.update(stream.activityState);
    }
    if (stream.activityWidget.host.parentElement !== stream.node) {
      stream.node.prepend(stream.activityWidget.host);
    }
  } else {
    stream.activityWidget?.host.remove();
    stream.activityWidget = null;
  }
  let note = stream.node.querySelector<HTMLElement>(".chat-stream-incomplete-note");
  if (stream.incomplete && !note) {
    note = textElement("p", "Incomplete response.", "chat-card-context chat-stream-incomplete-note");
    stream.node.append(note);
  } else if (!stream.incomplete) note?.remove();
}

function renderWelcomeChatHistory(previousScrollTop: number, scrollToEnd: boolean): void {
  const nodes: HTMLElement[] = [];
  let proposalAttached = false;
  if (welcomeChatLoadError) {
    const empty = emptyState("warning", "Home Chat could not be loaded", "Retry to load your setup conversation.");
    empty.classList.add("chat-empty");
    empty.setAttribute("role", "alert");
    empty.append(button("Retry", () => run(retryWelcomeChatLoad), { className: "button button-primary" }));
    if (project) {
      empty.append(button("Return to project", () => run(openProjectOverview), {
        className: "button button-quiet"
      }));
    }
    nodes.push(empty);
    reconcileChatNodes(nodes);
    return;
  }
  if (welcomeChatLoading) {
    const loading = emptyState("copilot", "Loading Home Chat", "Loading the saved setup conversation.");
    loading.classList.add("chat-empty");
    loading.setAttribute("role", "status");
    nodes.push(loading);
    reconcileChatNodes(nodes);
    return;
  }
  if (!welcomeChatState.messages.length && !welcomeRequestActive && !welcomeStopping) {
    const empty = emptyState(
      "copilot",
      "Set up a project with Chat",
      "Copilot receives only your message. This setup request has no tools or project history."
    );
    empty.classList.add("chat-empty");
    nodes.push(empty);
  }
  for (const entry of welcomeChatState.messages) {
    const cached = welcomeRenderedMessageNodes.get(entry.id) ?? {
      node: document.createElement("article"),
      signature: "",
    };
    welcomeRenderedMessageNodes.set(entry.id, cached);
    const item = cached.node;
    const signature = JSON.stringify([
      entry.role, entry.text, entry.outcome, welcomeProposal?.messageId === entry.id,
    ]);
    if (cached.signature === signature) {
      attachWelcomeCompletedActivity(entry.id, item);
      nodes.push(item);
      if (welcomeProposal?.messageId === entry.id) proposalAttached = true;
      continue;
    }
    cached.signature = signature;
    item.className = `chat-message chat-message-${entry.role}`;
    item.setAttribute("aria-label", entry.role === "user" ? "Your message" : "Assistant message");
    item.title = formatChatTime(entry.createdAt);
    const body = document.createElement("div");
    body.className = "chat-message-body";
    body.append(entry.role === "assistant"
      ? renderChatMarkdown(entry.text, url => run(() => window.demoCreator.openExternalLink(url)))
      : textElement("p", entry.text, "chat-message-text"));
    if (["pending", "not-sent", "interrupted"].includes(entry.outcome)) {
      body.append(textElement("span", entry.outcome === "interrupted"
        ? "Interrupted; not sent again"
        : entry.outcome === "not-sent" ? "Not sent" : "Sending", "chat-message-outcome"));
    }
    if (welcomeProposal?.messageId === entry.id) {
      body.append(renderWelcomeProposalCard());
      proposalAttached = true;
    }
    item.replaceChildren(body);
    attachWelcomeCompletedActivity(entry.id, item);
    nodes.push(item);
  }

  if (welcomeProposal && !proposalAttached) {
    nodes.push(renderWelcomeProposalCard());
  }
  if (welcomeChatState.creationAttempt) {
    nodes.push(renderWelcomeCreationAttemptCard());
  }
  if (!welcomeProposal &&
      (welcomeChatState.a2uiForm || welcomeChatState.proposalMessageId ||
        welcomeChatState.projectName.trim() || welcomeChatState.projectDescription.trim())) {
    nodes.push(renderWelcomeSetupContinuation());
  }
  if (typeof welcomeChatStream !== "undefined" && welcomeChatStream &&
      (welcomeChatStream.text || !welcomeChatStream.terminal)) {
    updateWelcomeChatStreamNode();
    nodes.push(welcomeChatStream.node);
  }
  if ((welcomeRequestActive || welcomeStopping) &&
      (typeof welcomeChatStream === "undefined" || !welcomeChatStream)) {
    const progress = document.createElement("article");
    progress.className = "chat-message chat-message-assistant chat-progress";
    progress.setAttribute("role", "status");
    progress.append(fluentChatProgress(welcomeStopping
      ? "Stopping the setup request…"
      : "Preparing the project details…"));
    nodes.push(progress);
  }
  reconcileChatNodes(nodes);
  if (scrollToEnd) chatHistory.scrollTop = chatHistory.scrollHeight;
  else chatHistory.scrollTop = previousScrollTop;
}

function reconcileChatNodes(nodes: readonly HTMLElement[]): void {
  const desired = new Set(nodes);
  for (const child of Array.from(chatHistory.children)) {
    if (!desired.has(child as HTMLElement)) child.remove();
  }
  nodes.forEach((node, index) => {
    const current = chatHistory.children[index];
    if (current !== node) chatHistory.insertBefore(node, current ?? null);
  });
}

function attachWelcomeCompletedActivity(messageId: string, node: HTMLElement): void {
  const activity = welcomeCompletedActivity.get(messageId);
  if (!activity) return;
  if (!isActivityWidgetMounted(activity.widget)) {
    activity.widget = fluentPackChatActivity(activity.state);
    welcomeCompletedActivity.set(messageId, activity);
  } else {
    activity.widget.update(activity.state);
  }
  const body = node.querySelector<HTMLElement>(".chat-message-body");
  if (body && activity.widget.host.parentElement !== body) body.prepend(activity.widget.host);
}

function updateWelcomeChatStreamNode(): void {
  const stream = welcomeChatStream;
  if (!stream) return;
  const followBottom = isChatAtBottom();
  if (!stream.widget || !isActivityWidgetMounted(stream.widget)) {
    stream.widget = fluentPackChatActivity(stream.activity);
  } else {
    stream.widget.update(stream.activity);
  }
  stream.node.className = `chat-message chat-message-assistant chat-streaming${
    stream.terminal ? " chat-stream-complete" : ""
  }`;
  stream.node.setAttribute("aria-label", "Assistant response");
  if (stream.widget.host.parentElement !== stream.node) stream.node.prepend(stream.widget.host);
  if (stream.body.dataset.renderedText !== stream.text) {
    stream.body.replaceChildren(renderChatMarkdown(stream.text, (url) =>
      run(() => window.demoCreator.openExternalLink(url))));
    stream.body.dataset.renderedText = stream.text;
  }
  if (stream.body.parentElement !== stream.node) stream.node.append(stream.body);
  followChatBottom(followBottom);
}

function renderWelcomeSetupContinuation(): HTMLElement {
  const card = document.createElement("section");
  card.className = "welcome-project-proposal";
  card.setAttribute("aria-label", "Saved project setup");
  card.append(textElement("p", "Your project details are saved. Continue to review them before you create the project.", "chat-card-context"));
  const continueButton = button("Continue project setup", continueWelcomeProjectSetup, {
    className: "button button-primary",
  disabled: isWorkspaceBusy() || welcomeChatLoading || !welcomeChatContextId ||
    Boolean(welcomeChatLoadError)
  });
  continueButton.dataset.welcomeContinue = "true";
  card.append(continueButton);
  return card;
}

function renderWelcomeCreationAttemptCard(): HTMLElement {
  const attempt = welcomeChatState.creationAttempt!;
  const creating = isWorkspaceBusy() || welcomeChatLoading || !welcomeChatContextId ||
    Boolean(welcomeChatLoadError);
  const card = document.createElement("section");
  card.className = "welcome-project-proposal";
  card.setAttribute("aria-label", "Saved project creation attempt");
  card.append(textElement(
    "p",
    creating
      ? `Creating “${attempt.projectName}”…`
      : `Creation of “${attempt.projectName}” did not report a result. Retry checks the saved folder before it creates this attempt again.`,
    "chat-card-context"
  ));
  card.append(button(creating ? "Creating…" : "Retry creation", retryWelcomeProjectCreation, {
    className: "button button-primary",
    disabled: creating
  }));
  return card;
}

function focusWelcomeProjectName(): void {
  chatHistory.querySelector<HTMLInputElement>('.welcome-project-form input[name="projectName"]')?.focus();
}

function renderWelcomeProposalCard(): HTMLElement {
  const card = document.createElement("section");
  card.className = "welcome-project-proposal";
  card.setAttribute("aria-label", "Project proposal");
  card.append(textElement(
    "p",
    "Review these details before you create the project. Choose a folder when asked. Nothing is created if you cancel.",
    "chat-card-context"
  ));
  if (welcomeProposal?.surface) {
    card.append(renderWelcomeChatSurface(welcomeProposal.surface));
    const actions = document.createElement("div");
    actions.className = "welcome-project-proposal-actions";
    actions.append(button("Discard proposal", () => run(discardWelcomeProposal), {
      className: "button button-quiet",
      disabled: Boolean(welcomeChatState.creationAttempt) ||
        welcomeChatLoading || !welcomeChatContextId || Boolean(welcomeChatLoadError)
    }));
    card.append(actions);
    return card;
  }
  if (!welcomeProposal?.reviewing) {
    const review = button("Review project", () => {
      if (welcomeProposal) welcomeProposal.reviewing = true;
      renderChatHistory();
      focusWelcomeProjectName();
    }, {
      className: "button button-primary",
      disabled: welcomeChatLoading || !welcomeChatContextId || Boolean(welcomeChatLoadError)
    });
    review.dataset.welcomeReview = "true";
    card.append(review);
  } else {
    const form = document.createElement("form");
    form.className = "welcome-project-form form-stack";
    const name = document.createElement("input");
    name.type = "text";
    name.name = "projectName";
    name.maxLength = 120;
    name.required = true;
    name.value = welcomeChatState.projectName;
    const nameField = document.createElement("label");
    nameField.className = "field";
    nameField.append(textElement("span", "Project name"), name);
    const description = document.createElement("textarea");
    description.name = "projectDescription";
    description.rows = 5;
    description.maxLength = 12_000;
    description.required = true;
    description.value = welcomeChatState.projectDescription;
    const descriptionField = document.createElement("label");
    descriptionField.className = "field";
    descriptionField.append(textElement("span", "Project description"), description);
    form.append(nameField, descriptionField);
    const actions = document.createElement("div");
    actions.className = "welcome-project-proposal-actions";
    actions.append(button("Back", () => {
      const proposal = welcomeProposal;
      if (proposal?.fromSaved) {
        return leaveWelcomeProjectSetup(proposal.creationIntentId);
      }
      if (proposal) {
        proposal.reviewing = false;
      }
      renderChatHistory();
      chatHistory.querySelector<HTMLButtonElement>(
        "[data-welcome-review]"
      )?.focus();
    }, {
      className: "button button-quiet",
      disabled: welcomeChatLoading || !welcomeChatContextId || Boolean(welcomeChatLoadError)
    }));
    actions.append(button("Discard proposal", () => run(discardWelcomeProposal), {
      className: "button button-quiet",
      disabled: Boolean(welcomeChatState.creationAttempt) ||
        welcomeChatLoading || !welcomeChatContextId || Boolean(welcomeChatLoadError)
    }));
    const create = button("Create project", () => {}, {
      className: "button button-primary",
      type: "submit"
    });
    const updateFormState = (): void => {
      welcomeChatState.projectName = name.value;
      welcomeChatState.projectDescription = description.value;
      create.disabled = !name.value.trim() || !description.value.trim() ||
        isWorkspaceBusy() || Boolean(welcomeChatState.creationAttempt) ||
        welcomeChatLoading || !welcomeChatContextId || Boolean(welcomeChatLoadError);
      scheduleWelcomeChatSave();
    };
    if (welcomeChatState.creationAttempt) {
      form.append(textElement(
        "p",
        "Retry or resolve the saved creation attempt before you start another project.",
        "chat-card-context"
      ));
    }
    name.addEventListener("input", updateFormState);
    description.addEventListener("input", updateFormState);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      updateFormState();
      run(createWelcomeProjectFromProposal);
    });
    updateFormState();
    actions.append(create);
    form.append(actions);
    card.append(form);
  }
  if (!welcomeProposal?.reviewing) {
    const discard = button("Discard proposal", () => run(discardWelcomeProposal), {
      className: "button button-quiet",
      disabled: Boolean(welcomeChatState.creationAttempt)
    });
    const actions = document.createElement("div");
    actions.className = "welcome-project-proposal-actions";
    actions.append(discard);
    card.append(actions);
  }
  return card;
}

function chatPendingLabel(): string | null {
  if (!chatRequestActive || generating || chatStream?.terminal) {
    return null;
  }
  if (chatStream?.text) {
    return "Receiving response…";
  }
  return chatRequestDispatched ? "Waiting for a response…" : "Preparing the request…";
}

function markChatStreamIncomplete(): void {
  if (!chatStream) {
    return;
  }
  chatStream.terminal = true;
  chatStream.incomplete = Boolean(chatStream.text);
}

function beginChatStream(
  editionIds: string[],
  generation = chatRequestGeneration
): () => void {
  const projectId = project?.id;
  const projectVersion = version;
  const node = document.createElement("article");
  node.className = "chat-message chat-message-assistant chat-streaming";
  const body = document.createElement("div");
  body.className = "chat-message-body";
  const stream = {
    requestId: "",
    sequence: 0,
    text: "",
    terminal: false,
    incomplete: false,
    messageId: newId(),
    node,
    body,
    activityState: null as PackChatActivityState | null,
    activityWidget: null as ChatActivityWidget | null,
  };
  chatStream = stream;
  renderChatHistory();
  return window.demoCreator.onChatStream(event => {
    if (chatStream !== stream || generation !== chatRequestGeneration || stream.terminal ||
        event.agent !== "Demo" || event.binding.kind !== "demo-project" ||
        event.binding.projectId !== projectId ||
        project?.id !== projectId || event.binding.projectVersion !== projectVersion ||
        !sameStringSet(event.binding.editionIds, editionIds) ||
        event.sequence <= stream.sequence) return;
    if (event.type === "start" && !stream.requestId) stream.requestId = event.requestId;
    if (event.requestId !== stream.requestId) return;
    stream.sequence = event.sequence;
    stream.activityState ??= {
      ...createPackChatActivityState(event.requestId, event.binding),
      agent: "Demo",
    };
    stream.activityState = applyPackChatActivityEvent(stream.activityState, event);
      if (event.type === "delta") stream.text = (stream.text + event.delta).slice(0, 16_384);
      if (event.type === "complete") stream.text = event.message.slice(0, 16_384);
    if (["complete", "error", "cancelled"].includes(event.type)) {
      stream.terminal = true;
      stream.incomplete = event.type !== "complete";
    }
    renderChatHistory();
  });
}

function getActiveChatStream(): typeof chatStream {
  return chatStream;
}

function bindChatStreamNode(
  messageId: string,
  outcome: "complete" | "error" | "stopped" = "complete",
): void {
  if (!chatStream) return;
  if (chatStream.activityState) {
    chatStream.activityState = finalizePackChatActivity(chatStream.activityState, outcome);
    if (chatStream.activityWidget && isActivityWidgetMounted(chatStream.activityWidget)) {
      chatStream.activityWidget.update(chatStream.activityState);
    } else {
      chatStream.activityWidget = fluentPackChatActivity(chatStream.activityState);
    }
  }
  chatStream.terminal = true;
  chatStream.incomplete = outcome !== "complete";
  chatRenderedMessageNodes.delete(chatStream.messageId);
  chatRenderedMessageNodes.set(messageId, { node: chatStream.node, signature: "" });
  chatStream.node.dataset.messageId = messageId;
  if (chatStream.activityState && chatStream.activityWidget) {
    chatCompletedActivity.set(messageId, {
      state: chatStream.activityState,
      widget: chatStream.activityWidget,
    });
  }
}

function attachCompletedChatActivity(messageId: string, node: HTMLElement): void {
  const activity = chatCompletedActivity.get(messageId);
  if (!activity) return;
  if (!isActivityWidgetMounted(activity.widget)) {
    activity.widget = fluentPackChatActivity(activity.state);
    chatCompletedActivity.set(messageId, activity);
  } else {
    activity.widget.update(activity.state);
  }
  const body = node.querySelector<HTMLElement>(".chat-message-body");
  if (body && activity.widget.host.parentElement !== body) {
    body.prepend(activity.widget.host);
  }
}

function descriptionDraftDisabledReason(): string {
  return !project ? "Open a project first."
    : !project.description.trim() ? "Add a project description first."
    : project.description !== savedProject?.description
      ? projectAutosaveState.status === "error" ? "The description could not be saved. Retry saving first." : "Saving the description…"
    : chatCandidate || chatBatchCandidate ? "Apply or discard the current proposal first."
    : !copilotReady || !selectedModelId ? "Check Copilot in Settings and choose an available model."
    : isWorkspaceBusy() ? "Wait for the current operation to finish." : "";
}

function descriptionDraftAction(edition: Edition): HTMLElement {
  const action = document.createElement("div");
  action.className = "description-draft-entry";
  action.append(button("Draft the story from this description", () => {
    if (descriptionDraftDisabledReason()) return;
    openCanvas("edition", edition.id);
    return requestDraft(edition.id);
  }, { className: "button button-primary description-draft-action",
    disabled: Boolean(descriptionDraftDisabledReason()) }),
  textElement("p", descriptionDraftDisabledReason() || "Sends only the saved project description.",
    "next-step-note description-draft-reason"),
  textElement("p",
    "Copilot receives the saved description, the app’s instructions, and its output schema. References and existing stories are not sent.",
    "next-step-note"));
  return action;
}

function storyPromptExamples(): HTMLElement {
  const examples = document.createElement("div");
  examples.className = "story-prompt-examples";
  if (!project?.description.trim()) return examples;
  for (const [label, instruction] of [
    ["Draft a short demo story", "Draft a short demo story"],
    ["Build a three-cue opening", "Draft three opening cues with narration and planned actions"]
  ]) {
    examples.append(button(label!, () => {
      if (!project || isWorkspaceBusy()) return;
      const prompt = `${instruction} for this demo:\n\n${project.description}`;
      const prefix = chatMessageInput.value ? `${chatMessageInput.value}\n\n` : "";
      if (prefix.length + prompt.length > chatMessageInput.maxLength) {
        setNotice("The message is too long to add this example. Shorten it first.", true);
        return;
      }
      setPanelCollapsed("chat", false);
      if (maximizedPanel === "canvas") togglePanelMaximized("canvas");
      chatMessageInput.focus();
      chatMessageInput.setSelectionRange(chatMessageInput.value.length, chatMessageInput.value.length);
      chatMessageInput.setRangeText(`${prefix ? "\n\n" : ""}${prompt}`,
        chatMessageInput.value.length, chatMessageInput.value.length, "end");
      chatMessageInput.dispatchEvent(new Event("input", { bubbles: true }));
    }, { className: "button button-quiet", disabled: isWorkspaceBusy() }));
  }
  examples.append(textElement("p",
    "Examples add your description to the message without sending it. Review before Send. Chat also includes the selected saved story and any selected references.",
    "next-step-note"));
  return examples;
}

function renderChatLiveCard(): void {
  chatLiveCard.replaceChildren();
  chatLiveCard.hidden = false;
  if (project && directorDecisions) {
    const projectQuestions = directorDecisions.decisions.filter(
      (item) => item.sourceKind === "project-question" && item.owner.id === project?.id,
    );
    for (const question of projectQuestions) {
      chatLiveCard.append(renderDirectorDecisionCard(question, directorDecisionActions(), true));
    }
  }
  if (chatBatchCandidate) {
    const candidate = chatBatchCandidate;
    const scopeMatches = proposalMatchesChatScope();
    const batchIsStale = candidate.projectId === project?.id &&
      (candidate.projectVersion !== version || isDirty() || projectConflict);
    const changedEditions = candidate.editions.filter((edition) => edition.diff.length > 0);
    chatLiveCard.append(
      textElement(
        "h3",
        `Proposed changes for ${candidate.editions.length} ${candidate.editions.length === 1 ? "edition" : "editions"}`
      ),
      textElement(
        "p",
        "Each target has its own Editor and Changes view. Review every target before you apply the full batch.",
        "chat-card-context"
      )
    );
    if (!scopeMatches) {
      chatLiveCard.append(textElement(
        "p",
        "The pending batch belongs to another target scope. Discard it before sending to the selected targets.",
        "chat-card-context"
      ));
    }
    if (batchIsStale) {
      chatLiveCard.append(textElement(
        "p",
        "This batch is out of date or the project has unsaved changes. Save the project if needed, then refresh or discard the batch before review.",
        "chat-card-context chat-proposal-stale"
      ));
    }
    if (!changedEditions.length) {
      chatLiveCard.append(textElement("p", "No story changes.", "empty-inline"));
    }
    for (const edition of candidate.editions) {
      const item = document.createElement("section");
      item.className = "chat-batch-edition";
      const editionName = getMentionDisplayLabel("edition", edition.editionId) ?? edition.editionName;
      item.append(
        textElement("h4", editionName),
        textElement(
          "p",
          `${edition.diff.length} proposed changes · saved story included`,
          "chat-card-context"
        ),
        button(`Review ${editionName} changes`, () => openBatchEditionReview(edition.editionId), {
          className: "text-button",
          disabled: batchIsStale || isWorkspaceBusy()
        })
      );
      chatLiveCard.append(item);
    }
    const actions = document.createElement("div");
    actions.className = "chat-card-actions";
    if (batchIsStale) {
      actions.append(button("Refresh comparison", () => refreshChatProposal(true), {
        disabled: isDirty() || projectConflict || isWorkspaceBusy()
      }));
    }
    actions.append(button("Discard batch", discardChatBatchCandidate, {
      className: "button button-quiet",
      disabled: chatBusy
    }));
    actions.append(button("Apply changes", applyChatBatchProposal, {
      className: "button button-primary",
      disabled: batchIsStale || isDirty() || projectConflict || chatBusy || !changedEditions.length
    }));
    chatLiveCard.append(actions);
    return;
  }
  if (chatCandidate) {
    if (!proposalMatchesChatScope()) {
      const target = project?.editions.find((edition) => edition.id === chatCandidate?.editionId);
      chatLiveCard.append(
        textElement("h3", "Pending proposal"),
        textElement(
          "p",
          `This proposal belongs to ${target?.name ?? "another target"}. Return to that target or discard the proposal before sending.`,
          "chat-card-context"
        ),
        button("Discard proposal", () => run(discardChatCandidate), {
          className: "button button-quiet",
          disabled: chatBusy
        })
      );
      return;
    }
    chatLiveCard.hidden = true;
    return;
  }
  if (chatBatchUndoId) {
    chatLiveCard.append(
      textElement("h3", "Batch changes applied"),
      textElement(
        "p",
        "The full batch was saved. You can undo all target editions while the saved project stays unchanged.",
        "chat-card-context"
      ),
      button("Undo changes", undoChatBatchChange, {
        className: "button button-quiet",
        disabled: isDirty() || projectConflict || chatBusy
      })
    );
    return;
  }
  if (chatUndoId) {
    chatLiveCard.append(
      textElement("h3", "Story change applied"),
      textElement("p", "You can undo this change while the saved project stays unchanged.", "chat-card-context"),
      button("Undo changes", undoChatChange, {
        className: "button button-quiet",
        disabled: isDirty() || projectConflict || chatBusy
      })
    );
    return;
  }
  chatLiveCard.hidden = true;
}

function openBatchEditionReview(editionId: string): void {
  if (!chatBatchCandidate?.editions.some((edition) => edition.editionId === editionId)) {
    return;
  }
  openCanvas("edition", editionId, undefined, undefined, "", false, true);
  if (view.kind === "edition" && view.id === editionId) {
    editionReviewExpanded.add(editionId);
    render();
  }
}

function ensureBatchEditionCanvases(editionIds: string[]): void {
  if (!project || !chatState) {
    return;
  }
  for (const editionId of editionIds) {
    if (
      project.editions.some((edition) => edition.id === editionId) &&
      !chatState.canvases.some((canvas) => canvas.type === "edition" && canvas.editionId === editionId)
    ) {
      chatState.canvases.push({
        instanceId: newId(),
        type: "edition",
        projectId: project.id,
        editionId
      });
    }
  }
}

function renderA2UIChatSurface(surface: NonNullable<ChatCandidate["a2uiSurface"]>): HTMLElement {
  return renderA2UISurface(surface.root, surface.components, {
    ariaLabel: "Interactive response",
    isActionCurrent: (action) =>
      (action === "reviewStory" || action === "openCurrentEditor") &&
      isA2UIChatSurfaceCurrent(surface),
    onAction: (action) => {
      if (action === "reviewStory" || action === "openCurrentEditor") {
        void activateA2UIAction(surface, action);
      }
    }
  });
}

function renderPackIntakeA2UISurface(surface: PackIntakeA2UISurfaceV1): HTMLElement {
  const isCurrent = () => {
    if (packIntakeState?.intakeId !== surface.intakeId) return false;
    const index = packIntakeState.messages.findIndex((message) =>
      message.requestId === surface.requestId && message.a2uiSurface?.surfaceId === surface.surfaceId);
    return index >= 0 && !packIntakeState.messages.slice(index + 1).some((message) => message.role === "user");
  };
  return renderA2UISurface(surface.root, surface.components, {
    ariaLabel: "Pack Chat question",
    isActionCurrent: (action) => action === "answerQuestion" && isCurrent(),
    onAction: (action, componentId) => {
      if (action !== "answerQuestion" || !packIntakeState) return;
      const draft = composePackAnswerDraft(chatMessageInput.value, surface.components, componentId);
      if (draft === null) return;
      chatMessageInput.value = draft;
      composerValueBeforeInput = draft;
      resizeChatComposer();
      queuePackChatDraftSave();
      if (!packChatBusy && !packIntakeRequestActive && !packChatRequestActive) {
        void preparePackIntakeMessage(draft);
      }
    },
  });
}

function renderWelcomeChatSurface(surface: A2UIWelcomeSurface): HTMLElement {
  return renderA2UISurface(surface.root, surface.components, {
    ariaLabel: "Project setup form",
    isActionCurrent: (action) =>
      action === "submitProjectSetup" && isWelcomeA2UIFormCurrent(surface),
    onAction: (action) => {
      if (action === "submitProjectSetup") run(createWelcomeProjectFromProposal);
    },
    isFieldCurrent: () => isWelcomeA2UIFormCurrent(surface),
    fieldValue: (component) => component.label === "Project name"
      ? welcomeChatState.projectName
      : welcomeChatState.projectDescription,
    fieldError: (component) => component.label === "Project name"
      ? welcomeProjectFieldErrors.name
      : welcomeProjectFieldErrors.description,
    onFieldInput: (component, value, control) => {
      const nameField = component.label === "Project name";
      if (nameField) {
        welcomeChatState.projectName = value;
        welcomeProjectFieldErrors.name = "";
      } else {
        welcomeChatState.projectDescription = value;
        welcomeProjectFieldErrors.description = "";
      }
      control.removeAttribute("aria-invalid");
      control.removeAttribute("aria-describedby");
      control.closest(".field")?.querySelector(".a2ui-field-error")?.remove();
      scheduleWelcomeChatSave();
    }
  });
}

type DirectorCreationA2UIAction =
  | "directorSendSetup"
  | "directorCancelSetup"
  | "directorChooseProject"
  | "directorChoosePack"
  | "directorReviewDetails"
  | "directorConfirmCreation"
  | "directorEditCreation"
  | "directorStopCreation"
  | "directorRetryCreation";
type RenderableA2UIAction =
  | A2UIChatAction
  | "submitProjectSetup"
  | DirectorCreationA2UIAction;
type DirectorCreationA2UIComponent = {
  id: string;
  component: "TextField";
  label: string;
  variant: "shortText" | "longText";
  value: { "@path": string };
};
type RenderableA2UIComponent =
  | A2UIChatComponent
  | A2UIWelcomeComponent
  | DirectorCreationA2UIComponent
  | {
      id: string;
      component: "Button";
      child: string;
      variant?: "default" | "primary" | "borderless";
      action: {
        functionCall: {
          "@call": DirectorCreationA2UIAction;
          catalogId?: string;
          args: Record<string, never>;
        };
      };
    };

function renderA2UISurface(
  rootId: string,
  componentList: RenderableA2UIComponent[],
  options: {
    ariaLabel: string;
    isActionCurrent(action: RenderableA2UIAction, componentId: string): boolean;
    onAction(action: RenderableA2UIAction, componentId: string): void;
    isFieldCurrent?(): boolean;
    fieldValue?(component: Extract<RenderableA2UIComponent, { component: "TextField" }>): string;
    fieldError?(component: Extract<RenderableA2UIComponent, { component: "TextField" }>): string;
    onFieldInput?(
      component: Extract<RenderableA2UIComponent, { component: "TextField" }>,
      value: string,
      control: HTMLInputElement | HTMLTextAreaElement
    ): void;
  }
): HTMLElement {
  const components = new Map(componentList.map((component) => [component.id, component]));
  const host = document.createElement("section");
  host.className = "a2ui-surface";
  host.setAttribute("role", "group");
  host.setAttribute("aria-label", options.ariaLabel);

  const renderComponent = (id: string): HTMLElement => {
    const component = components.get(id);
    if (!component) {
      throw new Error("The interactive response contains an unknown component.");
    }
    if (component.component === "Text") {
      return fluentText(
        "p",
        component.text,
        `a2ui-text a2ui-text-${component.variant ?? "body"}`
      );
    }
    if (component.component === "TextField") {
      const nameField = component.label === "Project name";
      const control = component.variant === "longText"
        ? document.createElement("textarea")
        : document.createElement("input");
      control.name = nameField
        ? "projectName"
        : component.label === "Project description"
          ? "projectDescription"
          : component.id;
      if (control instanceof HTMLInputElement) control.type = "text";
      control.maxLength = nameField || component.variant === "shortText" ? 120 : 12_000;
      if (control instanceof HTMLTextAreaElement) control.rows = 5;
      control.value = options.fieldValue?.(component) ?? "";
      control.setAttribute("aria-required", "true");
      control.disabled = options.isFieldCurrent?.() === false;
      const field = document.createElement("label");
      field.className = "field";
      field.append(textElement("span", component.label), control);
      const errorText = options.fieldError?.(component);
      if (errorText) {
        const error = textElement("span", errorText, "a2ui-field-error chat-card-context");
        error.id = `${component.id}-error`;
        error.setAttribute("role", "alert");
        control.setAttribute("aria-invalid", "true");
        control.setAttribute("aria-describedby", error.id);
        field.append(error);
      }
      control.addEventListener("input", () => options.onFieldInput?.(component, control.value, control));
      return field;
    }
    if (component.component === "Button") {
      const label = components.get(component.child);
      if (label?.component !== "Text") {
        throw new Error("The interactive response contains an invalid button label.");
      }
      const appearance = component.variant === "primary"
        ? "primary"
        : component.variant === "borderless"
          ? "subtle"
          : "outline";
      const action = component.action.functionCall["@call"] as RenderableA2UIAction;
      const button = fluentButton(label.text, { appearance, type: "button" });
      button.disabled = !options.isActionCurrent(action, component.id);
      button.addEventListener("click", () => options.onAction(action, component.id));
      return button;
    }

    const container = document.createElement("div");
    container.className = component.component === "Row" ? "a2ui-row" : "a2ui-column";
    if (component.justify) {
    container.dataset.justify = component.justify;
    }
    if (component.align) {
    container.dataset.align = component.align;
    }
    for (const childId of component.children) {
      container.append(renderComponent(childId));
    }
    return container;
  };

  host.append(renderComponent(rootId));
  return host;
}

function refreshEditorProposalDisplay(): void {
  const proposal = chatCandidate;
  const batchProposal = chatBatchCandidate;
  const stale = Boolean(
    (proposal &&
      (proposal.projectId !== project?.id ||
        proposal.projectVersion !== version ||
        isDirty() ||
        projectConflict)) ||
    (batchProposal &&
      (batchProposal.projectId !== project?.id ||
        batchProposal.projectVersion !== version ||
        isDirty() ||
        projectConflict))
  );
  const staleMessage =
    "This proposal is out of date or the project has unsaved changes. Save the project if needed, then refresh or discard the proposal in Chat before review.";
  if (!stale) {
    return;
  }
  for (const addition of Array.from(content.querySelectorAll<HTMLElement>(".chat-editor-addition"))) {
    addition.remove();
  }
  const editorReview = content.querySelector<HTMLElement>(".edition-chat-diff");
  if (editorReview) {
    editorReview.replaceChildren(textElement("p", staleMessage, "section-description"));
  }
  const currentEditionId = view.kind === "edition" ? view.id : null;
  const currentEditionHasProposal = currentEditionId !== null && (
    Boolean(proposal && proposal.projectId === project?.id && proposal.editionId === currentEditionId) ||
    Boolean(batchProposal && batchProposal.projectId === project?.id &&
      batchProposal.editions.some((item) => item.editionId === currentEditionId))
  );
  const changesReview = currentEditionHasProposal
    ? content.querySelector<HTMLElement>(".changes-review")
    : null;
  if (changesReview) {
    changesReview.replaceChildren(textElement("p", staleMessage, "section-description"));
  }
  for (const entry of Array.from(content.querySelectorAll<HTMLElement>(".chat-diff-entry[data-candidate-id]"))) {
    entry.tabIndex = -1;
    entry.setAttribute("aria-disabled", "true");
    for (const action of Array.from(entry.querySelectorAll<HTMLButtonElement>("button"))) {
      action.disabled = true;
    }
  }
  for (const control of Array.from(content.querySelectorAll<HTMLButtonElement>(
    "#edition-chat-diff-previous, #edition-chat-diff-next, #chat-apply-candidate"
  ))) {
    control.disabled = true;
  }
  const historyReview = chatHistory.querySelector<HTMLButtonElement>("#chat-review-changes");
  if (historyReview) {
    historyReview.disabled = true;
    historyReview.title = staleMessage;
    const body = historyReview.parentElement;
    if (body && !body.querySelector(".chat-proposal-stale")) {
      body.append(textElement("p", staleMessage, "chat-card-context chat-proposal-stale"));
    }
  }
  for (const review of Array.from(chatLiveCard.querySelectorAll<HTMLButtonElement>(".chat-batch-edition button"))) {
    review.disabled = true;
  }
  for (const action of Array.from(chatHistory.querySelectorAll<HTMLButtonElement>(".a2ui-surface button"))) {
    action.disabled = true;
  }
}

function isA2UIChatSurfaceCurrent(
  surface: NonNullable<ChatCandidate["a2uiSurface"]>
): boolean {
  return Boolean(
    project &&
    chatCandidate?.a2uiSurface?.requestId === surface.requestId &&
    chatCandidate.a2uiSurface.projectVersion === surface.projectVersion &&
    chatCandidate.projectId === project.id &&
    version === surface.projectVersion &&
    project.editions.some((edition) => edition.id === chatCandidate?.editionId)
  );
}

function isWelcomeA2UIFormCurrent(surface: A2UIWelcomeSurface): boolean {
  return Boolean(
    !project &&
    surface.contextId === welcomeChatContextId &&
    welcomeProposal?.creationIntentId &&
    welcomeProposal.surface?.requestId === surface.requestId &&
    !welcomeChatState.creationAttempt &&
    !welcomeSetupSubmissionInFlight &&
    !isWorkspaceBusy()
  );
}

async function activateA2UIAction(
  surface: NonNullable<ChatCandidate["a2uiSurface"]>,
  action: A2UIChatAction
): Promise<void> {
  if (action === "answerQuestion" || !isA2UIChatSurfaceCurrent(surface)) {
    return;
  }
  try {
    const authorization = await window.demoCreator.authorizeChatA2UIAction(
      surface.requestId,
      surface.projectVersion,
      action
    );
    if (
      !isA2UIChatSurfaceCurrent(surface) || !project ||
      authorization.projectId !== project.id ||
      !project.editions.some((edition) => edition.id === authorization.editionId)
    ) {
      return;
    }
    const canvas = chatState?.canvases.find((item) =>
      item.type === "edition" && item.editionId === authorization.editionId
    );
    const instanceId = canvas?.instanceId ?? newId();
    openCanvas("edition", authorization.editionId, undefined, undefined, "", false, true, true, instanceId);
    if (action === "openCurrentEditor") {
      sdkCanvasAvailability.set(instanceId, {
        status: "opening",
        ownerEpoch: sdkCanvasEpochs.get(instanceId) ?? 0
      });
      void window.demoCreator.openChatEditionCanvas(
        surface.requestId,
        surface.projectVersion,
        instanceId
      ).catch(() => {
        if (chatState?.canvases.some((item) => item.instanceId === instanceId)) {
          markSdkCanvasUnavailable(instanceId);
          setNotice("The SDK canvas is unavailable. The local editor remains open.", true);
        }
      });
    }
  } catch {
    setNotice("This interactive action is no longer available. Review the current proposal.", true);
  }
}

function renderDiffEntry(
  change: StoryDiffEntry,
  editionId: string,
  includeOpenAction = true,
  afterLabel = "Proposed"
): HTMLElement {
  const article = document.createElement("article");
  article.className = `chat-diff-entry chat-diff-${change.kind}`;
  article.id = `chat-change-${editionId}-${encodeURIComponent(change.id)}`;
  article.tabIndex = 0;
  article.dataset.changeId = change.id;
  article.dataset.editionId = editionId;
  const edition = project?.editions.find((item) => item.id === editionId);
  const currentCandidate = chatCandidate && chatCandidate.projectId === project?.id &&
    chatCandidate.editionId === editionId
    ? chatCandidate
    : null;
  const batchCandidate = chatBatchCandidate && chatBatchCandidate.projectId === project?.id
    ? chatBatchCandidate.editions.find((item) => item.editionId === editionId) ?? null
    : null;
  const candidateBinding = currentCandidate
    ? currentCandidate
    : batchCandidate && chatBatchCandidate
      ? chatBatchCandidate
      : null;
  const renderedBinding = candidateBinding ? {
    candidateId: candidateBinding.candidateId,
    projectId: candidateBinding.projectId,
    projectVersion: candidateBinding.projectVersion,
    editionId
  } : null;
  const isAppliedChange = !candidateBinding &&
    chatAppliedChange &&
    chatAppliedChange.projectId === project?.id &&
    chatAppliedChange.editionId === editionId;
  const sourceIsCurrent = !candidateBinding ||
    (candidateBinding.projectId === project?.id &&
      candidateBinding.projectVersion === version &&
      !isDirty() &&
      !projectConflict);
  if (candidateBinding) {
    article.dataset.candidateId = candidateBinding.candidateId;
    article.dataset.projectId = candidateBinding.projectId;
    article.dataset.sourceRevision = candidateBinding.projectVersion;
  }
  const beforeStory = candidateBinding ? edition?.story : undefined;
  const afterStory = currentCandidate?.story ?? batchCandidate?.story ??
    (isAppliedChange ? edition?.story : undefined);
  const label = document.createElement("div");
  label.className = "chat-diff-heading";
  const kindLabels = {
    added: "Added",
    removed: "Removed",
    changed: "Changed",
    moved: "Moved"
  } as const;
  const kindIcons = {
    added: "add",
    removed: "delete",
    changed: "edit",
    moved: "move"
  } as const;
  const kind = textElement("span", kindLabels[change.kind], `chat-diff-kind chat-diff-kind-${change.kind}`);
  kind.prepend(fluentIcon(kindIcons[change.kind]));
  const changeLabel = change.id.endsWith(":component")
    ? "Component reference changed (value hidden)"
    : change.label;
  label.append(
    textElement("strong", changeLabel),
    kind
  );
  article.append(label);
  const describeSide = (
    story: Edition["story"] | undefined,
    side: "before" | "after"
  ): Array<[string, string]> => {
    if (!story) {
      const absent = (change.kind === "added" && side === "before") ||
        (change.kind === "removed" && side === "after");
      if (absent) {
        return [["Value", "Not present"]];
      }
      const value = side === "before" ? change.before : change.after;
      if (value === undefined) {
        return [[side === "before" ? "Before" : afterLabel, "Story snapshot unavailable"]];
      }
      const displayValue = change.id.endsWith(":component")
        ? value === "None" ? "No hidden data" : "Stored hidden data"
        : value === "" ? "(empty)" : value;
      return [[side === "before" ? "Before" : afterLabel, displayValue]];
    }
    const fields: Array<[string, string]> = [];
    const addField = (name: string, value: string): void => {
      fields.push([name, value === "" ? "(empty)" : value]);
    };
    if (change.subject === "cue") {
      const location = editorDiffLocation(story, change);
      if (!location) {
        return [["Value", "Not present"]];
      }
      addField("Cue ID", location.cue.id);
      addField("Cue order", `${location.cueIndex + 1} of ${story.cues.length}`);
      addField("Narration", location.cue.narration);
      location.cue.actions.forEach((action, index) => {
        addField("Action order", `${index + 1} of ${location.cue.actions.length}`);
        addField("Kind", action.kind);
        addField("Summary", action.summary);
        addField("Target", action.target === undefined ? "(not set)" : action.target);
      });
      return fields;
    }
    if (change.subject === "action" && change.actionId) {
      const location = editorDiffLocation(story, change);
      if (!location?.action || location.actionIndex === undefined) {
        return [["Value", "Not present"]];
      }
      addField("Cue ID", location.cue.id);
      addField("Cue order", `${location.cueIndex + 1} of ${story.cues.length}`);
      addField("Action ID", change.actionId);
      addField("Action order", `${location.actionIndex + 1} of ${location.cue.actions.length}`);
      addField("Kind", location.action.kind);
      addField("Summary", location.action.summary);
      addField("Target", location.action.target === undefined ? "(not set)" : location.action.target);
      return fields;
    }
    return [["Value", change.id.endsWith(":component") ? "Component reference value hidden" : "Story snapshot unavailable"]];
  };
  const renderSide = (
    side: "before" | "after",
    story: Edition["story"] | undefined
  ): { block: HTMLElement; announcement: string } => {
    const block = document.createElement("div");
    block.className = `chat-diff-${side}`;
    const sideLabel = side === "before" ? "Before" : afterLabel;
    block.append(textElement("strong", sideLabel, "chat-diff-value-label"));
    const fields = describeSide(story, side);
    for (const [fieldLabel, value] of fields) {
      const row = document.createElement("div");
      row.className = "chat-diff-field";
      row.append(
        textElement("strong", fieldLabel, "chat-diff-value-label"),
        textElement("p", value, "chat-diff-value-text")
      );
      block.append(row);
    }
    return {
      block,
      announcement: `${sideLabel}: ${fields.map(([name, value]) => `${name}: ${value}`).join("; ")}`
    };
  };
  const before = renderSide("before", beforeStory);
  const after = renderSide("after", afterStory);
  const values = document.createElement("div");
  values.className = "chat-diff-values";
  values.append(before.block, after.block);
  article.append(values);
  const cursorOwner = currentCandidate
    ? currentCandidate as ChatCandidate & {
        rendererReviewCursor?: {
          candidateId: string;
          projectId: string;
          editionId: string;
          projectVersion: string;
          changeId: string;
        };
      }
    : batchCandidate && chatBatchCandidate
      ? chatBatchCandidate as ChatBatchCandidate & {
          rendererReviewCursor?: {
            candidateId: string;
            projectId: string;
            editionId: string;
            projectVersion: string;
            changeId: string;
          };
        }
      : null;
  const cursor = cursorOwner?.rendererReviewCursor;
  const currentChangeId = cursor && candidateBinding &&
    cursor.candidateId === candidateBinding.candidateId &&
    cursor.projectId === candidateBinding.projectId &&
    cursor.editionId === editionId &&
    cursor.projectVersion === candidateBinding.projectVersion
    ? cursor.changeId
    : undefined;
  if (currentChangeId === change.id) {
    article.dataset.reviewCurrent = "true";
  }
  article.setAttribute(
    "aria-label",
    `${changeLabel}. ${kindLabels[change.kind]}. ${before.announcement}. ${after.announcement}.`
  );
  article.tabIndex = sourceIsCurrent ? 0 : -1;
  if (includeOpenAction) {
    const cueExists = edition?.story.cues.some((cue) => cue.id === change.cueId) ?? false;
    const actionExists = edition?.story.cues
      .find((cue) => cue.id === change.cueId)
      ?.actions.some((action) => action.id === change.actionId) ?? false;
    const openId = `chat-open-diff-${change.id}`;
    const open = button("Open in editor", () => {
      const currentBindingIsValid = !renderedBinding || (
        project?.id === renderedBinding.projectId &&
        version === renderedBinding.projectVersion &&
        !isDirty() &&
        !projectConflict &&
        (currentCandidate
          ? chatCandidate === currentCandidate &&
            currentCandidate.candidateId === renderedBinding.candidateId &&
            currentCandidate.projectVersion === renderedBinding.projectVersion
          : Boolean(
              batchCandidate &&
              chatBatchCandidate?.candidateId === renderedBinding.candidateId &&
              chatBatchCandidate.projectId === renderedBinding.projectId &&
              chatBatchCandidate.projectVersion === renderedBinding.projectVersion &&
              chatBatchCandidate.editions.find((item) => item.editionId === editionId) === batchCandidate
            ))
      );
      if (!sourceIsCurrent || !currentBindingIsValid) {
        setNotice("This proposal is out of date or the project has unsaved changes. Review it in Chat.", true);
        return;
      }
      if ((currentCandidate && chatCandidate !== currentCandidate) ||
          (batchCandidate &&
            chatBatchCandidate?.editions.find((item) => item.editionId === editionId) !== batchCandidate)) {
        setNotice("This proposal changed. Review the current proposal in Chat.", true);
        return;
      }
      if (cueExists) {
        editionReviewExpanded.add(editionId);
        selectCanvasItem(editionId, change.cueId, actionExists ? change.actionId : undefined);
      } else {
        const survivingCue = edition?.story.cues[0];
        editionReviewExpanded.add(editionId);
        if (survivingCue) selectCanvasItem(editionId, survivingCue.id);
        else {
          const canvas = chatState?.canvases.find((item) =>
            item.type === "edition" && item.editionId === editionId
          );
          if (canvas) {
            delete canvas.selectedCueId;
            delete canvas.selectedActionId;
          }
          openCanvas("edition", editionId);
        }
      }
    }, {
      className: "text-button",
      ariaLabel: `Open ${change.label} in the edition editor`,
      disabled: !sourceIsCurrent
    });
    open.id = openId;
    article.append(open);
  }
  return article;
}

function editorDiffLocation(
  story: Edition["story"],
  change: StoryDiffEntry
): {
  cue: Cue;
  cueIndex: number;
  action?: PlannedAction;
  actionIndex?: number;
} | undefined {
  if (change.subject === "cue") {
    const cueIndex = story.cues.findIndex((cue) => cue.id === change.cueId);
    const cue = story.cues[cueIndex];
    return cue ? { cue, cueIndex } : undefined;
  }
  if (change.subject !== "action" || !change.actionId) {
    return undefined;
  }
  for (let cueIndex = 0; cueIndex < story.cues.length; cueIndex += 1) {
    const cue = story.cues[cueIndex]!;
    const actionIndex = cue.actions.findIndex((action) => action.id === change.actionId);
    const action = cue.actions[actionIndex];
    if (action) {
      return { cue, cueIndex, action, actionIndex };
    }
  }
  return undefined;
}

function renderEditorDiffEntry(
  change: StoryDiffEntry,
  editionId: string,
  includeOpenAction = false,
  afterLabel = "Proposed"
): HTMLElement {
  return renderDiffEntry(change, editionId, includeOpenAction, afterLabel);
}

function getAddedCueChangesBySavedPosition(
  edition: Edition,
  candidateStory: Edition["story"],
  changes: StoryDiffEntry[]
): Map<number, StoryDiffEntry[]> {
  const savedCueIndices = new Map(edition.story.cues.map((cue, index) => [cue.id, index]));
  const candidateCueIndices = new Map(candidateStory.cues.map((cue, index) => [cue.id, index]));
  const positions = new Map<number, StoryDiffEntry[]>();
  const additions = changes
    .filter((change) => change.kind === "added" && change.subject === "cue")
    .sort((left, right) =>
      (candidateCueIndices.get(left.cueId) ?? Number.MAX_SAFE_INTEGER) -
      (candidateCueIndices.get(right.cueId) ?? Number.MAX_SAFE_INTEGER)
    );
  for (const change of additions) {
    const candidateIndex = candidateCueIndices.get(change.cueId);
    if (candidateIndex === undefined) {
      continue;
    }
    const priorSavedCue = candidateStory.cues
      .slice(0, candidateIndex)
      .reverse()
      .find((cue) => savedCueIndices.has(cue.id));
    const nextSavedCue = candidateStory.cues
      .slice(candidateIndex + 1)
      .find((cue) => savedCueIndices.has(cue.id));
    const position = priorSavedCue
      ? savedCueIndices.get(priorSavedCue.id)! + 1
      : nextSavedCue
        ? savedCueIndices.get(nextSavedCue.id)!
        : edition.story.cues.length;
    const group = positions.get(position) ?? [];
    group.push(change);
    positions.set(position, group);
  }
  return positions;
}

function renderEditorAddedCues(
  edition: Edition,
  changes: StoryDiffEntry[]
): HTMLElement[] {
  return changes.map((change) => {
    const entry = renderEditorDiffEntry(change, edition.id);
    entry.classList.add("chat-editor-addition", "chat-editor-added-cue");
    entry.dataset.proposedCueId = change.cueId;
    return entry;
  });
}

function renderEditorStoryCues(edition: Edition): HTMLElement[] {
  const currentCandidate = chatCandidate && chatCandidate.projectId === project?.id &&
    chatCandidate.editionId === edition.id
    ? chatCandidate
    : null;
  const currentBatchCandidate = chatBatchCandidate?.projectId === project?.id
    ? chatBatchCandidate
    : null;
  const batchEdition = currentBatchCandidate?.editions.find((item) => item.editionId === edition.id);
  const proposal = currentCandidate ?? (batchEdition && currentBatchCandidate ? {
    projectId: currentBatchCandidate.projectId,
    projectVersion: currentBatchCandidate.projectVersion,
    story: batchEdition.story,
    diff: batchEdition.diff
  } : null);
  const proposalIsCurrent = Boolean(
    proposal &&
    proposal.projectId === project?.id &&
    proposal.projectVersion === version &&
    !isDirty() &&
    !projectConflict
  );
  const additionsByPosition = proposalIsCurrent && proposal
    ? getAddedCueChangesBySavedPosition(edition, proposal.story, proposal.diff)
    : new Map<number, StoryDiffEntry[]>();
  const nodes: HTMLElement[] = [];
  for (let position = 0; position <= edition.story.cues.length; position += 1) {
    nodes.push(...renderEditorAddedCues(
      edition,
      additionsByPosition.get(position) ?? []
    ));
    if (position === edition.story.cues.length) {
      continue;
    }
    nodes.push(renderCue(edition, edition.story.cues[position]!, position));
  }
  return nodes;
}

function getAddedActionChangesBySavedPosition(
  edition: Edition,
  cue: Cue
): Map<number, StoryDiffEntry[]> {
  const currentCandidate = chatCandidate && chatCandidate.projectId === project?.id &&
    chatCandidate.editionId === edition.id
    ? chatCandidate
    : null;
  const currentBatchCandidate = chatBatchCandidate?.projectId === project?.id
    ? chatBatchCandidate
    : null;
  const batchEdition = currentBatchCandidate?.editions.find((item) => item.editionId === edition.id);
  const proposal = currentCandidate ?? (batchEdition && currentBatchCandidate ? {
    projectId: currentBatchCandidate.projectId,
    projectVersion: currentBatchCandidate.projectVersion,
    story: batchEdition.story,
    diff: batchEdition.diff
  } : null);
  if (!proposal ||
      proposal.projectId !== project?.id ||
      proposal.projectVersion !== version ||
      isDirty() ||
      projectConflict) {
    return new Map();
  }
  const candidateCue = proposal.story.cues.find((item) => item.id === cue.id);
  if (!candidateCue) {
    return new Map();
  }
  const savedActionIndices = new Map(cue.actions.map((action, index) => [action.id, index]));
  const candidateActionIndices = new Map(candidateCue.actions.map((action, index) => [action.id, index]));
  const positions = new Map<number, StoryDiffEntry[]>();
  const additions = proposal.diff
    .filter((change) =>
      change.kind === "added" &&
      change.subject === "action" &&
      change.cueId === cue.id &&
      Boolean(change.actionId)
    )
    .sort((left, right) =>
      (candidateActionIndices.get(left.actionId!) ?? Number.MAX_SAFE_INTEGER) -
      (candidateActionIndices.get(right.actionId!) ?? Number.MAX_SAFE_INTEGER)
    );
  for (const change of additions) {
    const candidateIndex = candidateActionIndices.get(change.actionId!);
    if (candidateIndex === undefined) {
      continue;
    }
    const priorSavedAction = candidateCue.actions
      .slice(0, candidateIndex)
      .reverse()
      .find((action) => savedActionIndices.has(action.id));
    const nextSavedAction = candidateCue.actions
      .slice(candidateIndex + 1)
      .find((action) => savedActionIndices.has(action.id));
    const position = priorSavedAction
      ? savedActionIndices.get(priorSavedAction.id)! + 1
      : nextSavedAction
        ? savedActionIndices.get(nextSavedAction.id)!
        : cue.actions.length;
    const group = positions.get(position) ?? [];
    group.push(change);
    positions.set(position, group);
  }
  return positions;
}

function renderEditorAddedActions(
  edition: Edition,
  changes: StoryDiffEntry[]
): HTMLElement[] {
  return changes.map((change) => {
    const entry = renderEditorDiffEntry(change, edition.id);
    entry.classList.add("chat-editor-addition", "chat-editor-added-action");
    const item = document.createElement("li");
    item.className = "proposed-action-list-item";
    item.dataset.proposedActionId = change.actionId ?? "";
    item.append(entry);
    return item;
  });
}

function renderEditionChanges(edition: Edition): HTMLElement | null {
  const currentCandidate = chatCandidate &&
    chatCandidate.projectId === project?.id &&
    chatCandidate.editionId === edition.id
    ? chatCandidate
    : null;
  const batchCandidateEdition = chatBatchCandidate &&
    chatBatchCandidate.projectId === project?.id
    ? chatBatchCandidate.editions.find((item) => item.editionId === edition.id) ?? null
    : null;
  const appliedChange = !currentCandidate && !batchCandidateEdition &&
    chatAppliedChange &&
    chatAppliedChange.projectId === project?.id &&
    chatAppliedChange.editionId === edition.id
    ? chatAppliedChange
    : null;
  const batchApplied = chatBatchAppliedChange;
  const batchAppliedEdition = !currentCandidate && !batchCandidateEdition &&
    batchApplied?.projectId === project?.id
    ? batchApplied?.editions.find((item) => item.editionId === edition.id) ?? null
    : null;
  const changes = currentCandidate?.diff ??
    batchCandidateEdition?.diff ??
    appliedChange?.changes ??
    batchAppliedEdition?.changes ??
    [];
  if (!changes.length) return null;
  const applied = Boolean(appliedChange || batchAppliedEdition);
  const candidateIsCurrent = currentCandidate
    ? currentCandidate.projectVersion === version && !isDirty() && !projectConflict
    : batchCandidateEdition
      ? chatBatchCandidate?.projectVersion === version && !isDirty() && !projectConflict
      : true;
  const panel = document.createElement("section");
  panel.className = "edition-review-panel";
  panel.setAttribute("aria-label", "Story change review");
  const heading = document.createElement("div");
  heading.className = "edition-review-heading";
  heading.append(textElement("h2", applied ? "Applied changes" : "Proposed changes"));
  const details = document.createElement("div");
  details.id = `edition-review-details-${edition.id}`;
  details.className = "edition-review-details";
  details.hidden = !editionReviewExpanded.has(edition.id);
  const allChanges = button("All changes", () => {
    const expanded = details.hidden;
    details.hidden = !expanded;
    allChanges.setAttribute("aria-expanded", String(expanded));
    if (expanded) editionReviewExpanded.add(edition.id);
    else editionReviewExpanded.delete(edition.id);
  }, { className: "button button-quiet" });
  allChanges.id = `all-changes-${edition.id}`;
  allChanges.setAttribute("aria-expanded", String(!details.hidden));
  allChanges.setAttribute("aria-controls", details.id);
  const section = makeSection(
    applied ? "Applied changes" : "Proposed changes",
    applied
      ? "These changes are saved. Undo restores the previous story."
      : "Review every story change before you apply it."
  );
  section.classList.add("changes-review");
  const counts = changes.reduce((result, change) => {
    result[change.kind] += 1;
    return result;
  }, { added: 0, changed: 0, removed: 0, moved: 0 });
  const countSummary = Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${count} ${kind}`)
    .join(" · ");
  const status = textElement(
    "p",
    changes.length
      ? `${applied ? "Applied" : "Proposed"} · ${changes.length} changes${countSummary ? ` · ${countSummary}` : ""}`
      : applied
        ? "Applied · No story changes"
        : "No proposed changes",
    "changes-summary"
  );
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  heading.append(status, allChanges);
  panel.append(heading);

  if ((currentCandidate || batchCandidateEdition) && !candidateIsCurrent) {
    section.replaceChildren(textElement(
      "p",
      "This proposal is out of date or the project has unsaved changes. Save the project if needed, then refresh or discard the proposal in Chat before review.",
      "section-description"
    ));
    details.append(section);
    if (currentCandidate) {
      const actions = document.createElement("div");
      actions.className = "changes-actions";
      const discard = button("Discard", discardChatCandidate, {
        className: "button button-quiet",
        disabled: isWorkspaceBusy()
      });
      discard.id = "chat-discard-candidate";
      actions.append(discard);
      details.append(actions);
    } else {
      details.append(textElement("p", "Apply or discard the full batch from Chat.", "section-description"));
    }
    panel.append(details);
    return panel;
  }

  const filter = inputField(changesFilter, (value) => {
    changesFilter = value;
    renderChangeGroups();
  }, { placeholder: "Filter changes" });
  filter.id = "changes-filter";
  filter.setAttribute("aria-label", "Filter changes");
  const filterField = labelFor("Filter changes", filter);
  section.append(filterField);
  const visibleCount = textElement("p", "", "changes-visible-count");
  visibleCount.setAttribute("role", "status");
  visibleCount.setAttribute("aria-live", "polite");
  section.append(visibleCount);
  const groups = document.createElement("div");
  groups.className = "changes-groups";
  section.append(groups);

  const reviewCandidate = currentCandidate ?? (
    batchCandidateEdition ? chatBatchCandidate : null
  );
  const cursorOwner = currentCandidate
    ? currentCandidate as ChatCandidate & {
        rendererReviewCursor?: {
          candidateId: string;
          projectId: string;
          editionId: string;
          projectVersion: string;
          changeId: string;
        };
      }
    : reviewCandidate as ChatBatchCandidate & {
        rendererReviewCursor?: {
          candidateId: string;
          projectId: string;
          editionId: string;
          projectVersion: string;
          changeId: string;
        };
      };
  if (reviewCandidate && changes.length) {
    const cursor = cursorOwner.rendererReviewCursor;
    const cursorMatches = cursor?.candidateId === reviewCandidate.candidateId &&
      cursor.projectId === reviewCandidate.projectId &&
      cursor.editionId === edition.id &&
      cursor.projectVersion === reviewCandidate.projectVersion;
    const currentIndex = cursorMatches
      ? changes.findIndex((change) => change.id === cursor.changeId)
      : -1;
    const currentChange = changes[currentIndex < 0 ? 0 : currentIndex]!;
    cursorOwner.rendererReviewCursor = {
      candidateId: reviewCandidate.candidateId,
      projectId: reviewCandidate.projectId,
      editionId: edition.id,
      projectVersion: reviewCandidate.projectVersion,
      changeId: currentChange.id
    };
    const navigation = document.createElement("div");
    navigation.className = "edition-chat-diff-navigation";
    const previous = button("Previous change", () =>
      moveEditionChatDiff(
        edition.id,
        -1,
        reviewCandidate.candidateId,
        reviewCandidate.projectId,
        reviewCandidate.projectVersion
      ), {
        className: "button button-quiet",
        disabled: isWorkspaceBusy() || changes.length < 2
      });
    previous.id = "edition-chat-diff-previous";
    const position = textElement(
      "p",
      `Change ${Math.max(0, currentIndex) + 1} of ${changes.length}`,
      "edition-chat-diff-position"
    );
    position.setAttribute("aria-live", "polite");
    const next = button("Next change", () =>
      moveEditionChatDiff(
        edition.id,
        1,
        reviewCandidate.candidateId,
        reviewCandidate.projectId,
        reviewCandidate.projectVersion
      ), {
        className: "button button-quiet",
        disabled: isWorkspaceBusy() || changes.length < 2
      });
    next.id = "edition-chat-diff-next";
    navigation.append(previous, position, next);
    section.insertBefore(navigation, filterField);
  }

  function renderChangeGroups(): void {
    groups.replaceChildren();
    const query = changesFilter.trim().toLocaleLowerCase();
    const matches = changes.filter((change) => {
      if (!query) {
        return true;
      }
      const cue = edition.story.cues.find((item) => item.id === change.cueId);
      return [
        change.kind,
        change.label,
        change.before,
        change.after,
        cue?.narration ?? ""
      ].join(" ").toLocaleLowerCase().includes(query);
    });
    visibleCount.textContent = `Showing ${matches.length} of ${changes.length} changes.`;
    if (!matches.length) {
      groups.append(textElement("p", "No changes match this filter.", "empty-inline"));
      return;
    }
    const grouped = new Map<string, StoryDiffEntry[]>();
    for (const change of matches) {
      const group = grouped.get(change.cueId) ?? [];
      group.push(change);
      grouped.set(change.cueId, group);
    }
    for (const [cueId, cueChanges] of grouped) {
      const cueIndex = edition.story.cues.findIndex((cue) => cue.id === cueId);
      const cue = edition.story.cues[cueIndex];
      const title = cue
        ? `${cueIndex + 1}. ${cue.narration.slice(0, 88) || "Untitled cue"}`
        : `Cue changes · ${cueChanges[0]?.label ?? cueId}`;
      const group = document.createElement("details");
      group.className = "changes-group";
      group.open = true;
      const summary = document.createElement("summary");
      summary.append(
        fluentIcon("chevron-down"),
        textElement("span", title, "changes-group-title"),
        textElement("span", String(cueChanges.length), "changes-group-count")
      );
      group.append(summary);
      for (const change of cueChanges) {
        group.append(renderDiffEntry(
          change,
          edition.id,
          true,
          applied ? "Saved" : "Proposed"
        ));
      }
      groups.append(group);
    }
  }
  renderChangeGroups();
  const actions = document.createElement("div");
  actions.className = "changes-actions";
  if (currentCandidate) {
    actions.append(button("Discard", discardChatCandidate, {
      className: "button button-quiet",
      disabled: isWorkspaceBusy()
    }));
    actions.append(button("Apply changes", applyChatProposal, {
      className: "button button-primary",
      disabled: isWorkspaceBusy() || isDirty() || projectConflict || Boolean(actionFormDraft)
    }));
  } else if (batchCandidateEdition) {
    actions.append(textElement("p", "Apply or discard the full batch from Chat.", "section-description"));
  } else if ((appliedChange && chatUndoId) || (batchAppliedEdition && chatBatchUndoId)) {
    actions.append(button("Undo changes", () => void (
      batchAppliedEdition ? undoChatBatchChange() : undoChatChange()
    ), {
      className: "button button-quiet",
      disabled: isWorkspaceBusy() || isDirty() || projectConflict
    }));
  }
  if (actions.childElementCount) {
    details.append(actions);
  }
  details.prepend(section);
  panel.append(details);
  return panel;
}

function moveEditionChatDiff(
  editionId: string,
  direction: -1 | 1,
  expectedCandidateId?: string,
  expectedProjectId?: string,
  expectedProjectVersion?: string
): void {
  const currentCandidate = chatCandidate && chatCandidate.projectId === project?.id &&
    chatCandidate.editionId === editionId
    ? chatCandidate
    : null;
  const currentBatchCandidate = chatBatchCandidate?.projectId === project?.id
    ? chatBatchCandidate
    : null;
  const batchEdition = currentBatchCandidate?.editions.find((item) => item.editionId === editionId);
  const candidate = currentCandidate ?? currentBatchCandidate;
  const changes = currentCandidate?.diff ?? batchEdition?.diff;
  if (!candidate || !changes) {
    return;
  }
  const sourceIsCurrent = Boolean(
    candidate.projectVersion === version &&
    !isDirty() &&
    !projectConflict &&
    (!expectedCandidateId || candidate.candidateId === expectedCandidateId) &&
    (!expectedProjectId || candidate.projectId === expectedProjectId) &&
    (!expectedProjectVersion || candidate.projectVersion === expectedProjectVersion)
  );
  if (!sourceIsCurrent || isWorkspaceBusy() || changes.length < 2) {
    if (!sourceIsCurrent) {
      setNotice("This proposal is out of date or the project has unsaved changes. Review it in Chat.", true);
    }
    return;
  }
  const cursorOwner = currentCandidate
    ? currentCandidate as ChatCandidate & {
        rendererReviewCursor?: {
          candidateId: string;
          projectId: string;
          editionId: string;
          projectVersion: string;
          changeId: string;
        };
      }
    : currentBatchCandidate as ChatBatchCandidate & {
        rendererReviewCursor?: {
          candidateId: string;
          projectId: string;
          editionId: string;
          projectVersion: string;
          changeId: string;
        };
      };
  const cursor = cursorOwner.rendererReviewCursor;
  const cursorMatches = cursor?.candidateId === candidate.candidateId &&
    cursor.projectId === candidate.projectId &&
    cursor.editionId === editionId &&
    cursor.projectVersion === candidate.projectVersion;
  const currentIndex = cursorMatches
    ? changes.findIndex((change) => change.id === cursor.changeId)
    : -1;
  const nextIndex = (Math.max(0, currentIndex) + direction + changes.length) % changes.length;
  const nextChange = changes[nextIndex];
  if (!nextChange) {
    return;
  }
  cursorOwner.rendererReviewCursor = {
    candidateId: candidate.candidateId,
    projectId: candidate.projectId,
    editionId,
    projectVersion: candidate.projectVersion,
    changeId: nextChange.id
  };
  const targetId = `chat-change-${editionId}-${encodeURIComponent(nextChange.id)}`;
  if (view.kind === "edition" && view.id === editionId &&
      editionReviewExpanded.has(editionId) && !document.getElementById(targetId)) {
    changesFilter = "";
  }
  editionReviewExpanded.add(editionId);
  render();
  const target = document.getElementById(targetId);
  target?.scrollIntoView({ block: "nearest" });
  target?.focus();
}

function chatOutcomeLabel(outcome: ChatHistoryEntry["outcome"]): string {
  return {
    pending: "Waiting for a response",
    sent: "Request sent",
    "not-sent": "Not sent",
    candidate: "Proposal ready",
    superseded: "Superseded by a newer proposal",
    applied: "Applied",
    discarded: "Discarded",
    undone: "Undone",
    failed: "Failed; project unchanged",
    interrupted: "Interrupted; not applied",
    historical: "Historical; controls inactive"
  }[outcome];
}

function renderChatPreview(): void {
  chatPreview.hidden = !showRequestDiagnostics || (!welcomeRequestDetails && !chatRequestDetails && !chatBatchRequestDetails);
  if (!showRequestDiagnostics) return;
  if (welcomeRequestDetails) {
    const prompt = mustGet<HTMLTextAreaElement>("#chat-prompt-preview");
    const label = prompt.closest("label")?.querySelector("span");
    const summary = mustGet<HTMLElement>("#chat-preview").querySelector("summary");
    if (summary) summary.textContent = "Welcome request details";
    mustGet<HTMLElement>("#chat-preview-context").textContent =
      `Mode: Welcome setup · Message and earlier setup turns · Tools: Off · Model: ${welcomeRequestDetails.modelId} · ` +
      `Reasoning: ${welcomeRequestDetails.reasoningEffort ?? "Default"}`;
    if (label) label.textContent = "Exact model input";
    prompt.value = welcomeRequestDetails.prompt;
    mustGet<HTMLElement>("#chat-instructions-preview").textContent = welcomeRequestDetails.instructions;
    mustGet<HTMLElement>("#chat-schema-preview").textContent =
      JSON.stringify(welcomeRequestDetails.responseSchema, null, 2);
    document.querySelector("#chat-resource-details")?.remove();
    return;
  }
  if (!chatRequestDetails && !chatBatchRequestDetails) {
    return;
  }
  const prompt = mustGet<HTMLTextAreaElement>("#chat-prompt-preview");
  const label = prompt.closest("label")?.querySelector("span");
  const summary = mustGet<HTMLElement>("#chat-preview").querySelector("summary");
  if (summary) summary.textContent = "Request details";
  const preview = chatRequestDetails ?? chatBatchRequestDetails!;
  const isBatch = Boolean(chatBatchRequestDetails);
  let promptContext: { history?: unknown; proposal?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(preview.prompt);
    if (parsed && typeof parsed === "object") promptContext = parsed as typeof promptContext;
  } catch {
    promptContext = {};
  }
  const historyTurnCount = Array.isArray(promptContext.history) ? promptContext.history.length : 0;
  const contextLabel = isBatch ? "Message + saved stories" : "Message + saved story";
  const requestContext = historyTurnCount
    ? `${contextLabel} + earlier chat turns (${historyTurnCount})`
    : contextLabel;
  mustGet<HTMLElement>("#chat-preview-context").textContent = isBatch
    ? `Context: ${requestContext}${promptContext.proposal ? " · Pending proposal included" : ""} · ` +
      `Mode: Interactive · Target editions: ${chatBatchRequestDetails!.editions.map((edition) =>
      getMentionDisplayLabel("edition", edition.editionId) ?? edition.editionName
    ).join(", ")} · ` +
      `References: ${chatBatchRequestDetails!.references?.length ?? 0} · Model: ${preview.modelId} · ` +
      `Reasoning: ${preview.reasoningEffort ?? "Default"} · ` +
      `Context window: ${preview.contextWindowTokens
        ? `${preview.contextWindowTokens.toLocaleString()} tokens`
        : "Not reported"}`
    : `Context: ${requestContext}${promptContext.proposal ? " · Pending proposal included" : ""} · ` +
    `Mode: Interactive · Edition: ${(preview as ChatRequestDetails).editionName} · Model: ${preview.modelId} · ` +
    `Reasoning: ${preview.reasoningEffort ?? "Default"} · ` +
    `Context window: ${preview.contextWindowTokens
      ? `${preview.contextWindowTokens.toLocaleString()} tokens`
      : "Not reported"}`;
  if (label) {
    label.textContent = isBatch ? "Exact message and batch prompt" : "Exact message and story prompt";
  }
  prompt.value = preview.prompt;
  mustGet<HTMLElement>("#chat-instructions-preview").textContent = preview.instructions;
  mustGet<HTMLElement>("#chat-schema-preview").textContent = JSON.stringify(preview.responseSchema, null, 2);
  document.querySelector("#chat-resource-details")?.remove();
  if (chatBatchRequestDetails?.resourceInputs?.length) {
    const details = document.createElement("div");
    details.id = "chat-resource-details";
    details.append(textElement("pre", JSON.stringify(chatBatchRequestDetails.resourceInputs, null, 2), "resource-request-details"));
    for (const blob of chatBatchRequestDetails.attachments ?? []) {
      if (!blob.mimeType.startsWith("image/")) {
        details.append(textElement("p", `Original DOCX bytes supplied: ${blob.displayName ?? "Document"}. No text extraction or conversion.`));
        continue;
      }
      const image = document.createElement("img");
      image.className = "resource-supplied-image";
      image.alt = `Actual supplied image: ${blob.displayName ?? "Resource"}`;
      image.src = `data:${blob.mimeType};base64,${blob.data}`;
      details.append(image);
    }
    mustGet<HTMLElement>("#chat-schema-preview").after(details);
  }
}

function formatChatTime(value: string): string {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime())
    ? ""
    : timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function setChatStateMessage(text: string, isError = false): void {
  chatStateStatus.textContent = text;
  chatStateStatus.dataset.error = String(isError && text.length > 0);
}

function appendChatMessage(
  role: ChatHistoryEntry["role"],
  text: string,
  outcome: ChatHistoryEntry["outcome"],
  cardKind?: ChatHistoryEntry["cardKind"],
  persist = true,
  id?: string,
  binding?: Pick<ChatHistoryEntry, "sessionId" | "targetEditionIds" | "requestId" | "deliveryOutcome">
): string | undefined {
  if (!chatState) {
    return undefined;
  }
  const messageId = id ?? newId();
  chatState.messages.push({
    id: messageId,
    role,
    text: text.slice(0, role === "user" ? 12000 : 16000),
    createdAt: new Date().toISOString(),
    outcome,
    ...(cardKind ? { cardKind } : {}),
    ...binding
  });
  if (chatState.messages.length > 200) {
    chatState.messages.splice(0, chatState.messages.length - 200);
  }
  renderChatHistory();
  if (persist) {
    void persistChatState();
  }
  return messageId;
}

function updateChatOutcome(id: string, outcome: ChatHistoryEntry["outcome"]): void {
  const entry = chatState?.messages.find((message) => message.id === id);
  if (entry) {
    entry.outcome = outcome;
    if (entry.role === "user") {
      if (outcome === "sent") entry.deliveryOutcome = "sent";
      else if (outcome === "failed") entry.deliveryOutcome = "failed";
      else if (outcome === "interrupted") entry.deliveryOutcome = "interrupted";
      else if (outcome === "not-sent") entry.deliveryOutcome = "not-sent";
    }
    renderChatHistory();
  }
}

function persistChatState(sourceCommitted = false): Promise<boolean> {
  if (!chatState || !project) {
    return Promise.resolve(true);
  }
  if (chatMetadataRestoreFailure) return Promise.resolve(false);
  const currentProjectId = project.id;
  const state = structuredClone(chatState);
  const operation = metadataSaveQueue.then(async () => {
    const saved = await window.demoCreator.saveChatState(state);
    if (chatState?.projectId === currentProjectId) {
      if (JSON.stringify(chatState) === JSON.stringify(state)) {
        chatState = saved;
      } else {
        chatState.projectVersion = saved.projectVersion;
      }
      metadataNeedsRetry = false;
      chatMetadataRestoreFailure = false;
      setChatStateMessage("");
      retryChatStateButton.classList.add("hidden");
      renderCanvasHost();
    }
    return true;
  });
  metadataSaveQueue = operation.then(() => undefined, () => undefined);
  metadataSavePendingCount += 1;
  const result = operation.catch((error: unknown) => {
    metadataNeedsRetry = true;
    retryChatStateButton.classList.remove("hidden");
    setChatStateMessage(sourceCommitted
      ? "Project saved; chat and canvas state not saved. Retry metadata saving."
      : "Chat and canvas state not saved. Retry metadata saving.", true);
    if (sourceCommitted) {
      setNotice("Project saved; chat and canvas state not saved.", true);
    }
    if (error instanceof Error && error.message.includes("changed outside Demo Creator")) {
      projectConflict = true;
      updateHeader();
    }
    return false;
  });
  return result.finally(() => {
    metadataSavePendingCount = Math.max(0, metadataSavePendingCount - 1);
    renderChatPanel();
  });
}

async function flushChatMetadataBeforeProjectSwitch(): Promise<void> {
  await metadataSaveQueue;
  if (metadataNeedsRetry && !(await persistChatState())) {
    throw new Error("Chat and canvas state is not saved. Retry metadata saving before you switch projects.");
  }
}

async function loadChatState(freshProject = false): Promise<string> {
  if (!project) {
    chatState = null;
    return "";
  }
  const restored = await window.demoCreator.loadChatState();
  chatState = restored.state;
  chatCandidate = null;
  chatBatchCandidate = null;
  chatUndoId = null;
  chatBatchUndoId = null;
  chatAppliedChange = null;
  chatBatchAppliedChange = null;
  chatRequestDetails = null;
  chatBatchRequestDetails = null;
  chatMetadataRestoreFailure = restored.status === "failed";
  metadataNeedsRetry = restored.needsRetry || chatMetadataRestoreFailure;
  chatSelectedEditionId = restored.state.selectedEditionId ?? project.editions[0]?.id ?? "";
  chatSessionScopeOverride = null;
  selectedProjectConversation = null;
  selectedProjectTranscript = null;
  selectedProjectTranscriptError = "";
  replyToSelectedTask = false;
  clearSelectedDirectorBoardRun();
  const active = restored.state.canvases.find((canvas) =>
    canvas.instanceId === restored.state.activeCanvasInstanceId
  );
  if (active?.type === "edition" && active.editionId) {
    view = { kind: "edition", id: active.editionId };
  } else {
    view = { kind: active?.type === "references" ? "references" : "project" };
  }
  const notice = freshProject && restored.status === "missing" ? "" : restored.notice;
  if (chatMetadataRestoreFailure) {
    const recovery = notice || "Saved chat and canvas state could not be loaded. Retry loading chat history.";
    setChatStateMessage(recovery, true);
    setNotice(recovery, true);
  } else if (notice) {
    setNotice(notice);
  } else {
    setChatStateMessage("");
  }
  render();
  if (restored.resumeError) {
    chatStateStatus.replaceChildren(fluentChatError(
      restored.resumeError, "", () => run(async () => { await loadChatState(); }),
      isWorkspaceBusy(), { run: () => run(startNewStoryChat), disabled: isWorkspaceBusy() },
    ));
  }
  return notice;
}

function restoreChatStateAfterReload(state: ChatUiState, projectVersion: string): boolean {
  if (!project) {
    return false;
  }
  chatCandidate = null;
  chatBatchCandidate = null;
  chatUndoId = null;
  chatBatchUndoId = null;
  chatAppliedChange = null;
  chatBatchAppliedChange = null;
  chatRequestDetails = null;
  chatBatchRequestDetails = null;
  const rebased = state.projectVersion !== projectVersion;
  let restored = validateCanvasState({
    ...state,
    projectVersion,
    messages: state.messages.map((entry) => ({
      ...entry,
      outcome: entry.outcome === "pending"
        ? "interrupted"
        : rebased
        ? "historical"
        : entry.outcome
    }))
  }, project);
  if (!restored.canvases.length) {
    const fallback = defaultChatUiState(project.id, projectVersion, newId());
    restored = {
      ...fallback,
      messages: restored.messages,
      selectedEditionId: restored.selectedEditionId
    };
  }
  chatState = restored;
  chatSelectedEditionId = restored.selectedEditionId ?? project.editions[0]?.id ?? "";
  chatSessionScopeOverride = null;
  selectedProjectConversation = null;
  selectedProjectTranscript = null;
  selectedProjectTranscriptError = "";
  replyToSelectedTask = false;
  clearSelectedDirectorBoardRun();
  const active = restored.canvases.find((canvas) =>
    canvas.instanceId === restored.activeCanvasInstanceId
  );
  view = active?.type === "edition" && active.editionId
    ? { kind: "edition", id: active.editionId }
    : { kind: active?.type === "references" ? "references" : "project" };
  render();
  return rebased;
}

function clearChatRequestDetails(): void {
  chatRequestDetails = null;
  chatBatchRequestDetails = null;
  welcomeRequestDetails = null;
  mustGet<HTMLElement>("#chat-preview").hidden = true;
}

async function loadWelcomeChatState(): Promise<void> {
  const generation = ++welcomeChatLoadGeneration;
  welcomeChatLoading = true;
  welcomeChatLoadError = "";
  welcomeChatContextId = "";
  render();
  try {
    const restored = await window.demoCreator.loadWelcomeChat();
    if (generation !== welcomeChatLoadGeneration || !isHomeDestination()) return;
    welcomeChatContextId = restored.contextId;
    welcomeChatState = restored.state;
    welcomeProposal = null;
    welcomeRequestDetails = null;
    welcomeMetadataNeedsRetry = false;
    chatMessageInput.value = restored.state.draft;
    composerValueBeforeInput = restored.state.draft;
    if (restored.notice) setNotice(restored.notice);
  } catch {
    if (generation === welcomeChatLoadGeneration && isHomeDestination()) {
      welcomeChatLoadError = "Home Chat could not be loaded. Retry to load it again.";
    }
  } finally {
    if (generation === welcomeChatLoadGeneration) {
      welcomeChatLoading = false;
      render();
    }
  }
}

async function retryWelcomeChatLoad(): Promise<void> {
  if (!welcomeChatContextId) {
    welcomeChatLoading = true;
    welcomeChatLoadError = "";
    render();
    try {
      await window.demoCreator.enterWelcomeChatHome();
    } catch {
      welcomeChatLoadError = "Home Chat could not be loaded. Retry to resolve the destination.";
      welcomeChatLoading = false;
      render();
      return;
    }
  }
  welcomeChatLoadPromise = loadWelcomeChatState();
  await welcomeChatLoadPromise;
}

function scheduleWelcomeChatSave(): void {
  if (!welcomeChatContextId || !isHomeDestination()) return;
  if (welcomeSaveTimer) clearTimeout(welcomeSaveTimer);
  welcomeSaveTimer = setTimeout(() => {
    welcomeSaveTimer = null;
    void persistWelcomeChatState();
  }, 250);
}

async function persistWelcomeChatState(): Promise<boolean> {
  const contextId = welcomeChatContextId;
  if (!contextId) return false;
  const state = structuredClone(welcomeChatState);
  const operation = welcomeSaveQueue.then(async () => {
    const saved = await window.demoCreator.saveWelcomeChat(contextId, state);
    if (welcomeChatContextId === contextId) {
      if (JSON.stringify(welcomeChatState) === JSON.stringify(state)) {
        welcomeChatState = saved;
      }
      welcomeMetadataNeedsRetry = false;
      setChatStateMessage("");
      retryChatStateButton.classList.add("hidden");
    }
    return true;
  });
  welcomeSaveQueue = operation.then(() => undefined, () => undefined);
  return operation.catch((error: unknown) => {
    if (welcomeChatContextId === contextId) {
      welcomeMetadataNeedsRetry = true;
      retryChatStateButton.classList.remove("hidden");
      setChatStateMessage(error instanceof Error
        ? `Welcome Chat not saved. Retry saving. ${rendererErrorText(error)}`
        : "Welcome Chat not saved. Retry saving.", true);
      updateFluentButton(mustGet<HTMLButtonElement>("#chat-send"), { disabled: true });
    }
    return false;
  });
}

async function flushWelcomeChatBeforeProjectSwitch(): Promise<void> {
  if (!isHomeDestination()) return;
  await welcomeChatLoadPromise.catch(() => undefined);
  if (!welcomeChatContextId) return;
  if (welcomeSaveTimer) {
    clearTimeout(welcomeSaveTimer);
    welcomeSaveTimer = null;
  }
  await welcomeSaveQueue;
  if (!(await persistWelcomeChatState())) {
    throw new Error("Welcome Chat is not saved. Retry saving it before you switch projects.");
  }
}

function appendWelcomeMessage(
  role: WelcomeChatMessage["role"],
  text: string,
  outcome: WelcomeChatMessage["outcome"]
): string {
  const id = newId();
  welcomeChatState.messages.push({
    id,
    role,
    text: text.slice(0, 16_000),
    createdAt: new Date().toISOString(),
    outcome
  });
  if (welcomeChatState.messages.length > 200) {
    welcomeChatState.messages.splice(0, welcomeChatState.messages.length - 200);
  }
  return id;
}

function updateWelcomeMessageOutcome(id: string, outcome: WelcomeChatMessage["outcome"]): void {
  const message = welcomeChatState.messages.find((entry) => entry.id === id);
  if (message) message.outcome = outcome;
}

function cancelActiveWelcomeRequest(): void {
  const active = activeWelcomeRequest;
  if (!active?.requestId || active.cancelSent) return;
  active.cancelSent = true;
  void window.demoCreator.cancelWelcomeChat(active.contextId, active.requestId).catch((error: unknown) => {
    setNotice(rendererErrorText(error), true);
  });
}

async function stopWelcomeChatRequest(): Promise<void> {
  const active = activeWelcomeRequest;
  if (!active || !welcomeRequestActive) return;
  welcomeRequestGeneration += 1;
  welcomeRequestActive = false;
  welcomeStopping = true;
  chatRequestStatus.textContent = "Stopping setup request";
  if (welcomeChatStream?.generation === active.generation) {
    welcomeChatStream.activity = applyPackChatActivityEvent(welcomeChatStream.activity, {
      agent: "Demo",
      requestId: welcomeChatStream.requestId,
      sequence: welcomeChatStream.sequence + 1,
      binding: { kind: "demo-welcome", contextId: active.contextId },
      type: "cancelled",
    });
    welcomeChatStream.sequence += 1;
    welcomeChatStream.terminal = true;
    updateWelcomeChatStreamNode();
  }
  updateWelcomeMessageOutcome(active.messageId, "interrupted");
  cancelActiveWelcomeRequest();
  setNotice("Setup request stopped. Your message is saved as a draft.");
  await persistWelcomeChatState();
  render();
}

async function sendWelcomeChatMessage(): Promise<void> {
  if (welcomeRequestActive) {
    await stopWelcomeChatRequest();
    return;
  }
  if (welcomeChatLoading || welcomeStopping || welcomeSetupContinuationInFlight ||
      !welcomeChatContextId || welcomeMetadataNeedsRetry) {
    return;
  }
  if (welcomeProposal) {
    throw new Error("Review or discard the current project proposal before sending another message.");
  }
  if (welcomeChatState.a2uiForm || welcomeChatState.proposalMessageId ||
      welcomeChatState.projectName.trim() || welcomeChatState.projectDescription.trim()) {
    throw new Error("Continue, create, or discard the saved project setup before sending another message.");
  }
  const message = chatMessageInput.value;
  if (!message.trim() || message.length > 12_000) {
    throw new Error("Enter a message of 1 to 12,000 characters.");
  }
  if (!copilotReady || !selectedModelId) {
    throw new Error("Check Copilot and choose an available model before you send.");
  }

  const contextId = welcomeChatContextId;
  const generation = ++welcomeRequestGeneration;
  const messageId = appendWelcomeMessage("user", message, "pending");
  activeWelcomeRequest = { contextId, generation, messageId };
  welcomeRequestActive = true;
  welcomeRequestDetails = null;
  setNotice("Sending your message to set up the project.");
  renderChatPanel();
  if (!(await persistWelcomeChatState())) {
    updateWelcomeMessageOutcome(messageId, "not-sent");
    welcomeRequestActive = false;
    activeWelcomeRequest = null;
    renderChatPanel();
    throw new Error("The message was not sent because Welcome Chat could not be saved. Retry saving it first.");
  }

  try {
    if (generation !== welcomeRequestGeneration) return;
    const result = await window.demoCreator.sendWelcomeChat(
      contextId,
      message,
      selectedModelId,
      selectedReasoningEffort || undefined
    );
    if (generation !== welcomeRequestGeneration) return;

    updateWelcomeMessageOutcome(messageId, "sent");
    if (welcomeChatStream?.requestId === result.requestId) {
      welcomeChatStream.text = result.response.message;
      welcomeChatStream.terminal = true;
      welcomeChatStream.activity = finalizePackChatActivity(
        welcomeChatStream.activity,
        "complete",
      );
    }
    const responseMessageId = appendWelcomeMessage("assistant", result.response.message, "sent");
    if (welcomeChatStream?.requestId === result.requestId &&
        welcomeChatStream.widget) {
      welcomeCompletedActivity.set(responseMessageId, {
        state: welcomeChatStream.activity,
        widget: welcomeChatStream.widget,
      });
    }
    welcomeRequestDetails = result.details;
    delete welcomeChatState.proposalMessageId;
    welcomeProjectFieldErrors = { name: "", description: "" };
    if (result.surface && result.creationIntentId) {
      welcomeChatState.a2uiForm = { components: result.surface.components };
      welcomeChatState.projectName = result.surface.dataModel.project.name;
      welcomeChatState.projectDescription = result.surface.dataModel.project.description;
      welcomeProposal = {
        creationIntentId: result.creationIntentId,
        messageId: responseMessageId,
        reviewing: false,
        surface: result.surface
      };
    } else {
      welcomeChatState.projectName = "";
      welcomeChatState.projectDescription = "";
      delete welcomeChatState.a2uiForm;
    }
    if (welcomeChatState.draft === message) {
      welcomeChatState.draft = "";
      chatMessageInput.value = "";
      composerValueBeforeInput = "";
    }
    await persistWelcomeChatState();
    setNotice(welcomeProposal
      ? "Review the project details before you create the project."
      : "Add any missing details in another message, or create a project from Projects.");
  } catch (error) {
    if (generation === welcomeRequestGeneration) {
      updateWelcomeMessageOutcome(messageId, "failed");
      const errorText = rendererErrorText(error);
      const responseMessageId = appendWelcomeMessage("assistant", errorText, "failed");
      if (welcomeChatStream?.generation === generation) {
        welcomeChatStream.activity = finalizePackChatActivity(
          welcomeChatStream.activity,
          "error",
        );
        if (welcomeChatStream.widget) {
          welcomeCompletedActivity.set(responseMessageId, {
            state: welcomeChatStream.activity,
            widget: welcomeChatStream.widget,
          });
        }
      }
      setNotice(errorText, true);
      await persistWelcomeChatState();
    }
  } finally {
    if (activeWelcomeRequest?.generation === generation) {
      welcomeChatStream = null;
    }
    if (activeWelcomeRequest?.generation === generation) {
      activeWelcomeRequest = null;
      welcomeRequestActive = false;
      welcomeStopping = false;
      render();
    }
  }
}

async function discardWelcomeProposal(): Promise<void> {
  const proposal = welcomeProposal;
  const contextId = welcomeChatContextId;
  if (!proposal || !contextId || isWorkspaceBusy()) return;
  await window.demoCreator.discardWelcomeProposal(contextId, proposal.creationIntentId);
  if (welcomeProposal?.creationIntentId === proposal.creationIntentId) {
    welcomeProposal = null;
    welcomeChatState.projectName = "";
    welcomeChatState.projectDescription = "";
    delete welcomeChatState.a2uiForm;
    delete welcomeChatState.proposalMessageId;
    welcomeProjectFieldErrors = { name: "", description: "" };
    await persistWelcomeChatState();
    setNotice("Project proposal discarded. Your Welcome chat remains saved.");
    renderChatPanel();
  }
}

async function continueWelcomeProjectSetup(): Promise<void> {
  const contextId = welcomeChatContextId;
  if (!contextId || isWorkspaceBusy() || welcomeSetupContinuationInFlight || welcomeProposal) return;
  welcomeSetupContinuationInFlight = true;
  try {
    const resumed = await window.demoCreator.continueWelcomeProjectSetup(contextId);
    if (contextId !== welcomeChatContextId) return;
    welcomeProposal = {
      creationIntentId: resumed.creationIntentId,
      messageId: resumed.messageId,
      reviewing: true,
      fromSaved: true,
      ...(resumed.surface ? { surface: resumed.surface } : {})
    };
    renderChatHistory();
    focusWelcomeProjectName();
  } finally {
    welcomeSetupContinuationInFlight = false;
  }
}

async function leaveWelcomeProjectSetup(creationIntentId: string): Promise<void> {
  const proposal = welcomeProposal;
  const contextId = welcomeChatContextId;
  if (!proposal?.fromSaved || proposal.creationIntentId !== creationIntentId ||
      !contextId || welcomeSetupReviewExitInFlight) {
    return;
  }
  welcomeSetupReviewExitInFlight = true;
  try {
    await window.demoCreator.retireWelcomeProposal(contextId, creationIntentId);
    if (contextId !== welcomeChatContextId ||
        welcomeProposal?.creationIntentId !== creationIntentId) {
      return;
    }
    welcomeProposal = null;
    renderChatHistory();
    chatHistory.querySelector<HTMLButtonElement>("[data-welcome-continue]")?.focus();
  } finally {
    welcomeSetupReviewExitInFlight = false;
  }
}

async function createWelcomeProjectFromProposal(): Promise<void> {
  const proposal = welcomeProposal;
  const contextId = welcomeChatContextId;
  const name = welcomeChatState.projectName.trim();
  const description = welcomeChatState.projectDescription.trim();
  if (!proposal || !contextId) throw new Error("Review a current project proposal first.");
  if (welcomeChatState.creationAttempt) {
    throw new Error("Retry or resolve the saved project creation before starting another.");
  }
  if (isWorkspaceBusy()) return;
  if (proposal.surface) {
    if (welcomeSetupSubmissionInFlight) return;
    welcomeProjectFieldErrors = {
      name: !name
        ? "Enter a project name."
        : welcomeChatState.projectName.length > 120
          ? "Use 120 characters or fewer."
          : "",
      description: !description
        ? "Enter a project description."
        : welcomeChatState.projectDescription.length > 12_000
          ? "Use 12,000 characters or fewer."
          : ""
    };
    if (welcomeProjectFieldErrors.name || welcomeProjectFieldErrors.description) {
      renderChatHistory();
      const invalidField = welcomeProjectFieldErrors.name
        ? 'input[name="projectName"]'
        : 'textarea[name="projectDescription"]';
      chatHistory.querySelector<HTMLInputElement | HTMLTextAreaElement>(invalidField)?.focus();
      return;
    }
    welcomeSetupSubmissionInFlight = true;
    renderChatHistory();
  }
  if (!name || !description) throw new Error("Enter a project name and description.");
  try {
    if (project) {
      if (!(await flushBeforeProjectSwitch())) return;
      await flushChatMetadataBeforeProjectSwitch();
    }
    await flushWelcomeChatBeforeProjectSwitch();
    await withProjectTransition(async () => {
      const creationId = newId();
      const projectId = newId();
      const savedAttempt = await window.demoCreator.beginWelcomeProjectCreation(
        contextId,
        proposal.creationIntentId,
        creationId,
        projectId,
        name,
        description
      );
      if (!savedAttempt) throw new Error("The project creation attempt was not saved.");
      welcomeChatState.creationAttempt = savedAttempt;
      renderChatHistory();
      const result = await window.demoCreator.createWelcomeProject(
        contextId,
        proposal.creationIntentId,
        creationId,
        name,
        description
      );
      if (!result) {
        delete welcomeChatState.creationAttempt;
        await persistWelcomeChatState();
        setNotice("Folder selection cancelled. Your project details are saved.");
        renderChatPanel();
        return;
      }
      await finishWelcomeProjectCreation(result, savedAttempt);
    });
  } finally {
    if (proposal.surface) {
      welcomeSetupSubmissionInFlight = false;
      if (!project && welcomeProposal?.creationIntentId === proposal.creationIntentId) {
        renderChatHistory();
      }
    }
  }
}

async function retryWelcomeProjectCreation(): Promise<void> {
  const contextId = welcomeChatContextId;
  const attempt = welcomeChatState.creationAttempt;
  if (!contextId || !attempt || isWorkspaceBusy()) return;
  if (project) {
    if (!(await flushBeforeProjectSwitch())) return;
    await flushChatMetadataBeforeProjectSwitch();
  }
  await flushWelcomeChatBeforeProjectSwitch();
  await withProjectTransition(async () => {
    const result = await window.demoCreator.retryWelcomeProjectCreation(
      contextId,
      attempt.creationId
    );
    if (!result) {
      delete welcomeChatState.creationAttempt;
      await persistWelcomeChatState();
      setNotice("Folder selection cancelled. The saved project details remain available.");
      renderChatPanel();
      return;
    }
    await finishWelcomeProjectCreation(result, attempt);
  });
}

async function finishWelcomeProjectCreation(
  result: CreateProjectResult,
  attempt: NonNullable<WelcomeChatState["creationAttempt"]>
): Promise<void> {
  if (welcomeChatState.creationAttempt?.creationId === attempt.creationId) {
    delete welcomeChatState.creationAttempt;
  }
  if (welcomeChatState.projectName.trim() === attempt.projectName &&
      welcomeChatState.projectDescription.trim() === attempt.projectDescription) {
    welcomeChatState.projectName = "";
    welcomeChatState.projectDescription = "";
    delete welcomeChatState.a2uiForm;
    delete welcomeChatState.proposalMessageId;
  }
  welcomeProjectFieldErrors = { name: "", description: "" };
  welcomeProposal = null;
  chatState = null;
  chatCandidate = null;
  chatUndoId = null;
  clearChatRequestDetails();
  chatMessageInput.value = "";
  composerValueBeforeInput = "";
  applySnapshot(result.snapshot, false, result.projectFilePath);
  view = { kind: "project" };
  await refreshRecentProjects();
  const recoveryNotice = await loadChatState(true);
  const metadataSaved = await persistChatState(true);
  const notices = [
    !metadataSaved ? "Project saved; chat and canvas state not saved." : "",
    ...result.warnings,
    recoveryNotice,
    metadataSaved && result.warnings.length === 0 && !recoveryNotice ? "Project created and saved." : ""
  ].filter(Boolean);
  setNotice(notices.join(" "), !metadataSaved || result.warnings.length > 0 || chatMetadataRestoreFailure);
}

async function sendSelectedTaskMessage(message: string): Promise<void> {
  const task = selectedProjectConversation;
  const transcript = selectedProjectTranscript;
  const canvasInstanceId = chatState?.activeCanvasInstanceId;
  if (!task || !transcript || !task.projectFilePath || !task.projectVersion || !canvasInstanceId) {
    setNotice("The selected task is no longer available. Inspect it again before sending.", true);
    return;
  }
  if (!message.trim()) {
    setNotice("Enter a message before you send.", true);
    return;
  }
  try {
    const route = await window.demoCreator.setConversationRoute({
      owner: {
        ownerType: "project",
        ownerId: task.ownerId,
        projectFilePath: task.projectFilePath,
      },
      conversationId: task.id,
      recipientId: task.sessionId!,
      canvasInstanceId,
      expectedProjectVersion: transcript.projectVersion,
      expectedConversationRevision: transcript.conversationRevision,
      message,
    });
    const deliveryError = conversationDeliveryError(route.delivery);
    if (deliveryError) throw new Error(deliveryError);
    chatMessageInput.value = "";
    composerValueBeforeInput = "";
    if (chatState) {
      chatState.selectedConversationId = route.conversationId;
      chatState.recipientId = route.recipientId;
      chatState.conversationRevision = route.conversationRevision;
    }
    setNotice("Message sent to the task.");
    await selectProjectConversation(task, true);
  } catch (error) {
    selectedProjectTranscriptError = rendererErrorText(
      error,
      "The message was not sent to the task.",
    );
    setNotice(selectedProjectTranscriptError, true);
    renderChatPanel();
  }
}

async function sendChatRequest(): Promise<void> {
  if (chatRequestActive) {
    await stopChatRequest();
    return;
  }
  if (localVoiceController?.sendBlocked) {
    setNotice("Stop local voice input before you send.", true);
    renderChatPanel();
    return;
  }
  if (localVoiceController && !localVoiceController.beforeSend()) {
    setNotice("Stop local voice input before you send.", true);
    renderChatPanel();
    return;
  }
  if (replyToSelectedTask && selectedProjectConversation?.kind === "agent-task") {
    await sendSelectedTaskMessage(chatMessageInput.value);
    return;
  }
  const message = chatMessageInput.value;
  if (!project || !chatState || isWorkspaceBusy() || !copilotReady || metadataNeedsRetry) {
    return;
  }

  if (!message.trim()) {
    throw new Error("Enter a message before you send.");
  }
  let selection = getChatSelection();
  if (selection.error) {
    setNotice(selection.error, true);
    return;
  }
  if ((chatCandidate || chatBatchCandidate) &&
      (!proposalMatchesChatScope(selection) || isPendingChatProposalStale())) {
    setNotice(!proposalMatchesChatScope(selection)
      ? "Return to the pending proposal’s targets or discard it before sending."
      : "Refresh or discard the stale proposal before sending.", true);
    return;
  }
  if (isDirty()) {
    try { await flushProjectEdits(); } catch { updateHeader(); return; }
  }
  if (projectConflict) {
    throw new Error("Reload the project before you send.");
  }
  selection = getChatSelection();
  if (selection.error) {
    setNotice(selection.error, true);
    return;
  }
  const editionIds = [...selection.editionIds];
  const editionId = editionIds[0];
  const modelId = selectedModelId;
  const currentProject = project;
  if (!editionId || !modelId || editionIds.some((id) =>
    currentProject.editions.filter((edition) => edition.id === id).length !== 1)) {
    throw new Error("Choose an edition and an available model before you send.");
  }
  if ((chatCandidate || chatBatchCandidate) &&
      (!proposalMatchesChatScope(selection) || isPendingChatProposalStale() || isDirty() || projectConflict)) {
    setNotice("Refresh or discard the pending proposal before sending.", true);
    return;
  }
  const isBatch = editionIds.length > 1 || selection.referenceContexts.length > 0;
  const priorCandidate = chatCandidate;
  const priorBatchCandidate = chatBatchCandidate;
  const hadPriorProposal = Boolean(priorCandidate || priorBatchCandidate);
  const generation = ++chatRequestGeneration;
  let sessionId = "";
  chatBusy = true;
  renderChatPanel();
  try {
    sessionId = await window.demoCreator.ensureChatSession(editionIds);
  } catch (error) {
    chatBusy = false;
    renderChatPanel();
    throw error;
  }
  const targetEditionIds = [...editionIds].sort();
  if (!chatState.sessions.some((session) => session.id === sessionId)) {
    chatState.sessions.push({ id: sessionId, editionIds: targetEditionIds, archived: false });
  }
  currentChatSessionId = sessionId;
  const priorProposalEntry = chatState.messages
    .filter((entry) => entry.sessionId === sessionId && entry.outcome === "candidate")
    .at(-1);
  if (priorProposalEntry && priorCandidate) {
    chatProposalHistory.set(priorProposalEntry.id, priorCandidate);
  } else if (priorProposalEntry && priorBatchCandidate) {
    chatProposalHistory.set(priorProposalEntry.id, priorBatchCandidate);
  }
  chatStream = null;
  let unsubscribeStream = (): void => {};
  chatFailure = null;
  chatRequestActive = true;
  chatRequestDispatched = false;
  clearChatRequestDetails();
  updateHeader();
  renderChatPanel();
  setNotice(isBatch
    ? `Sending one update to ${editionIds.length} ${editionIds.length === 1 ? "edition" : "editions"}…`
    : "Sending the message and saved story…");
  activeChatMessageId = appendChatMessage("user", message, "pending", undefined, false, undefined, {
    sessionId,
    targetEditionIds,
    deliveryOutcome: "pending"
  }) ?? "";
  if (!activeChatMessageId || !(await persistChatState())) {
    if (activeChatMessageId) {
      updateChatOutcome(activeChatMessageId, "not-sent");
      void persistChatState();
    }
    chatBusy = false;
    chatRequestActive = false;
    chatTranscriptQuiet = false;
    render();
    throw new Error("The request was not sent because chat state could not be saved. Retry saving chat state and send again.");
  }
  try {
    if (generation !== chatRequestGeneration) {
      updateChatOutcome(activeChatMessageId, "not-sent");
      await persistChatState();
      return;
    }
    const mode = storyChatExecutionMode;
    chatRequestDispatched = true;
    chatTranscriptQuiet = true;
    chatHistory.setAttribute("aria-live", "off");
    chatHistory.setAttribute("aria-busy", "true");
    chatRequestStatus.textContent = "Sending message";
    unsubscribeStream = beginChatStream(editionIds, generation);
    let returnedCandidate: ChatCandidate | ChatBatchCandidate;
    let assistantMessageId = "";
    let requestId = "";
    let metadataError: string | undefined;
    let appliedResult: ChatApplyResult | undefined;
    let responseMode: ChatExecutionMode = mode;
    if (isBatch) {
      const result = await window.demoCreator.sendChatBatchRequest(
        message,
        editionIds,
        modelId,
        version,
        selectedReasoningEffort || undefined,
        selection.referenceContexts.length ? selection.referenceContexts : undefined,
        sessionId,
        activeChatMessageId,
        mode
      );
      if (generation !== chatRequestGeneration) {
        return;
      }
      returnedCandidate = result.candidate;
      assistantMessageId = result.assistantMessageId;
      requestId = result.candidate.requestId;
      metadataError = result.metadataError;
      appliedResult = result.applied;
      responseMode = result.mode ?? mode;
      chatBatchRequestDetails = result.details;
      chatRequestDetails = null;
      if (responseMode !== "plan") {
        ensureBatchEditionCanvases(editionIds);
      }
    } else {
      const result = await window.demoCreator.sendChatRequest(
        message,
        editionId,
        modelId,
        selectedReasoningEffort || undefined,
        sessionId,
        activeChatMessageId,
        mode
      );
      if (generation !== chatRequestGeneration) {
        return;
      }
      returnedCandidate = result.candidate;
      assistantMessageId = result.assistantMessageId;
      requestId = result.candidate.requestId;
      metadataError = result.metadataError;
      appliedResult = result.applied;
      responseMode = result.mode ?? mode;
      chatRequestDetails = result.details;
      chatBatchRequestDetails = null;
      if (responseMode !== "plan") {
        openCanvas("edition", editionId, undefined, undefined, "", true, false);
      }
    }
    if (generation !== chatRequestGeneration) {
      return;
    }
    bindChatStreamNode(assistantMessageId);
    chatStream = null;
    updateChatOutcome(activeChatMessageId, "sent");
    if (responseMode === "plan") {
      const assistantText = returnedCandidate.message || "Plan ready.";
      appendChatMessage(
        "assistant",
        assistantText,
        "sent",
        undefined,
        false,
        assistantMessageId,
        {
          sessionId,
          targetEditionIds,
          requestId,
          deliveryOutcome: "sent"
        }
      );
      chatRequestStatus.textContent = "Response complete";
      markComposerDraftChange(chatMessageInput.value, "");
      chatMessageInput.value = "";
      composerValueBeforeInput = "";
      chatMentions.splice(0);
      chatSessionScopeOverride = targetEditionIds;
      chatRequestActive = false;
      renderChatPanel();
      const metadataSaved = metadataError ? false : await persistChatState();
      setNotice("Plan ready. Switch to Interactive or Autopilot to apply changes.");
      if (metadataError) retainChatMetadataError(metadataError);
      else if (!metadataSaved) setNotice("Response complete. Retry saving chat metadata before another Send.", true);
      return;
    }
    if (appliedResult) {
      if (isBatch) {
        chatBatchAppliedChange = {
          projectId: returnedCandidate.projectId,
          editions: (returnedCandidate as ChatBatchCandidate).editions.map((edition) => ({
            editionId: edition.editionId,
            changes: structuredClone(edition.diff)
          }))
        };
        chatBatchCandidate = null;
        chatBatchUndoId = appliedResult.undoId;
      } else {
        chatCandidate = null;
        chatUndoId = appliedResult.undoId;
      }
      applySnapshot({
        project: appliedResult.snapshot.project,
        version: appliedResult.snapshot.version
      });
      if (!isBatch) {
        openCanvas("edition", editionId, undefined, undefined, "", true, false);
      }
      const appliedMessage = returnedCandidate.message ||
        (isBatch ? "The full batch was applied and saved." : "Story changes applied and saved.");
      appendChatMessage(
        "assistant",
        appliedMessage,
        "applied",
        undefined,
        false,
        assistantMessageId,
        {
          sessionId,
          targetEditionIds,
          requestId,
          deliveryOutcome: "sent"
        }
      );
      chatRequestStatus.textContent = "Response complete";
      markComposerDraftChange(chatMessageInput.value, "");
      chatMessageInput.value = "";
      composerValueBeforeInput = "";
      chatMentions.splice(0);
      chatSessionScopeOverride = targetEditionIds;
      chatRequestActive = false;
      renderChatPanel();
      const metadataSaved = metadataError ? false : await persistChatState(true);
      setNotice(appliedResult.warnings.join(" ") ||
        (isBatch ? "The full batch was applied and saved." : "Story changes applied and saved."));
      if (metadataError) retainChatMetadataError(metadataError);
      else if (!metadataSaved) setNotice("Response complete. Retry saving chat metadata before another Send.", true);
      return;
    }
    const { hasStoryChanges, keepPriorProposal } = updateChatProposalAfterSend(
      returnedCandidate,
      priorCandidate,
      priorBatchCandidate,
      priorProposalEntry
    );
    const assistantOutcome: ChatHistoryEntry["outcome"] =
      keepPriorProposal ? "sent" : "candidate";
    const assistantText = returnedCandidate.message ||
      `Proposed ${"editionId" in returnedCandidate ? returnedCandidate.diff.length :
        returnedCandidate.editions.reduce((total, edition) => total + edition.diff.length, 0)} changes.`;
    const newAssistantId = appendChatMessage(
      "assistant",
      assistantText,
      assistantOutcome,
      assistantOutcome === "candidate" ? "candidate-diff" : undefined,
      false,
      assistantMessageId,
      {
        sessionId,
        targetEditionIds,
        requestId,
        deliveryOutcome: "sent"
      }
    );
    if (assistantOutcome === "candidate" && newAssistantId) {
      chatProposalHistory.set(newAssistantId, returnedCandidate);
    }
    chatRequestStatus.textContent = "Response complete";
    markComposerDraftChange(chatMessageInput.value, "");
    chatMessageInput.value = "";
    composerValueBeforeInput = "";
    chatMentions.splice(0);
    chatSessionScopeOverride = targetEditionIds;
    chatRequestActive = false;
    renderChatPanel();
    const metadataSaved = metadataError ? false : await persistChatState();
    if (!hasStoryChanges && hadPriorProposal) {
      setNotice("No changes to the pending proposal. It remains available for review.");
    } else if (!hasStoryChanges) {
      setNotice("No story changes. Discard the proposal to continue.");
    } else if (hadPriorProposal) {
      setNotice("The replacement proposal is ready. Review and apply it to accept these changes.");
    } else if (isBatch) {
      setNotice("The proposal is ready. Review and apply the batch to accept these changes.");
    } else {
      setNotice("The proposal is ready. Review and apply it to accept these changes.");
    }
    if (metadataError) retainChatMetadataError(metadataError);
    else if (!metadataSaved) setNotice("Response complete. Retry saving chat metadata before another Send.", true);
  } catch (error) {
    if (generation === chatRequestGeneration) {
      markChatStreamIncomplete();
      updateChatOutcome(activeChatMessageId, chatRequestDispatched ? "failed" : "not-sent");
      const errorText = rendererErrorText(error);
      setNotice(errorText, true);
      chatRequestStatus.textContent = errorText;
      const failedStream = getActiveChatStream();
      const requestId = failedStream?.requestId ||
        (isBatch ? chatBatchRequestDetails?.requestId : chatRequestDetails?.requestId) || "";
      const streamText = failedStream?.text ?? "";
      const streamMessageId = failedStream?.messageId ?? newId();
      bindChatStreamNode(streamMessageId, "error");
      chatStream = null;
      const id = appendChatMessage("assistant", streamText || errorText,
        streamText ? "interrupted" : "failed", undefined, false, streamMessageId, {
          sessionId,
          targetEditionIds,
          ...(requestId ? { requestId } : {}),
          deliveryOutcome: streamText ? "interrupted" : "failed"
        });
      if (id) chatFailure = { messageId: id, requestId, retry: async () => {
        if (chatMessageInput.value !== message) { chatMessageInput.focus(); return; }
        await sendChatRequest();
      } };
      renderChatHistory();
      await persistChatState();
    }
  } finally {
    unsubscribeStream();
    if (generation === chatRequestGeneration) {
      chatBusy = false;
      chatRequestActive = false;
      activeChatMessageId = "";
      render();
      chatTranscriptQuiet = false;
      chatHistory.setAttribute("aria-busy", "false");
      chatHistory.setAttribute("aria-live", "polite");
      if (chatRequestDispatched) void refreshCopilotUsage(true);
    }
  }
}

async function stopChatRequest(): Promise<void> {
  if (!chatRequestActive) {
    return;
  }
  const generation = chatRequestGeneration;
  chatRequestGeneration += 1;
  chatRequestActive = false;
  const dispatched = chatRequestDispatched;
  if (chatStream) {
    chatStream.terminal = true;
    chatStream.incomplete = Boolean(chatStream.text);
  }
  setNotice("Stopping the response. Data already sent cannot be recalled.");
  if (activeChatMessageId) {
    updateChatOutcome(activeChatMessageId, dispatched ? "interrupted" : "not-sent");
  }
  renderChatPanel();
  try {
    await window.demoCreator.cancelChatRequest();
    setNotice(dispatched
      ? "Response stopped. Data already sent cannot be recalled."
      : "Send stopped before the request was dispatched.");
  } finally {
    if (chatRequestGeneration !== generation) {
      if (chatStream?.text) {
        const partial = chatStream;
        bindChatStreamNode(partial.messageId, "stopped");
        chatStream = null;
        appendChatMessage("assistant", partial.text, "interrupted", undefined, false,
          partial.messageId, {
            sessionId: currentChatSessionId,
            targetEditionIds: currentChatEditionIds(),
            requestId: partial.requestId,
            deliveryOutcome: "interrupted"
          });
      } else {
        chatStream = null;
      }
      chatRequestStatus.textContent = "Response stopped";
      chatBusy = false;
      generating = false;
      chatRequestDispatched = false;
      activeChatMessageId = "";
      await persistChatState();
      render();
      chatTranscriptQuiet = false;
      chatHistory.setAttribute("aria-busy", "false");
      chatHistory.setAttribute("aria-live", "polite");
    }
  }
}

type ChatActionUiState = {
  projectId: string;
  projectFilePath: string;
  focusedElement: HTMLElement | null;
  focusedElementId: string;
  hadFocus: boolean;
  focusOwnerKind: "action" | "cue" | "";
  focusOwnerId: string;
  focusTagName: string;
  focusName: string;
  focusAriaLabel: string;
  focusTitle: string;
  contentScrollTop: number;
  chatHistoryScrollTop: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  selectionDirection: "forward" | "backward" | "none" | null;
};

function captureChatActionUiState(): ChatActionUiState {
  const activeElement = document.activeElement as HTMLElement | null;
  const selection = activeElement && "selectionStart" in activeElement
    ? activeElement as HTMLInputElement | HTMLTextAreaElement
    : null;
  const focusOwner = activeElement?.closest<HTMLElement>("[data-action-id], [data-cue-id]") ?? null;
  return {
    projectId: project?.id ?? "",
    projectFilePath: activeProjectFilePath ?? "",
    focusedElement: activeElement,
    focusedElementId: activeElement?.id ?? "",
    hadFocus: Boolean(activeElement && activeElement !== document.body),
    focusOwnerKind: focusOwner?.dataset.actionId ? "action" : focusOwner?.dataset.cueId ? "cue" : "",
    focusOwnerId: focusOwner?.dataset.actionId ?? focusOwner?.dataset.cueId ?? "",
    focusTagName: activeElement?.tagName ?? "",
    focusName: activeElement?.getAttribute("name") ?? "",
    focusAriaLabel: activeElement?.getAttribute("aria-label") ?? "",
    focusTitle: activeElement?.getAttribute("title") ?? "",
    contentScrollTop: content.scrollTop,
    chatHistoryScrollTop: chatHistory.scrollTop,
    selectionStart: selection?.selectionStart ?? null,
    selectionEnd: selection?.selectionEnd ?? null,
    selectionDirection: selection?.selectionDirection ?? null
  };
}

function restoreChatActionUiState(state: ChatActionUiState): void {
  if (!isChatActionOwnerCurrent(state.projectId, state.projectFilePath)) {
    return;
  }
  content.scrollTop = state.contentScrollTop;
  chatHistory.scrollTop = state.chatHistoryScrollTop;
  if (!state.hadFocus) {
    return;
  }
  let target = state.focusedElement?.isConnected ? state.focusedElement : null;
  if (!target && state.focusedElementId) {
    target = document.getElementById(state.focusedElementId);
  }
  if (!target && state.focusOwnerKind && state.focusOwnerId &&
      (state.focusName || state.focusAriaLabel || state.focusTitle)) {
    const ownerAttribute = state.focusOwnerKind === "action" ? "actionId" : "cueId";
    const ownerSelector = state.focusOwnerKind === "action" ? "[data-action-id]" : "[data-cue-id]";
    const owner = Array.from(content.querySelectorAll<HTMLElement>(ownerSelector))
      .find((element) => element.dataset[ownerAttribute] === state.focusOwnerId);
    if (owner) {
      target = Array.from(owner.querySelectorAll<HTMLElement>("*")).find((element) =>
        element.tagName === state.focusTagName &&
        (element.getAttribute("name") ?? "") === state.focusName &&
        (element.getAttribute("aria-label") ?? "") === state.focusAriaLabel &&
        (element.getAttribute("title") ?? "") === state.focusTitle
      ) ?? null;
    }
  }
  target ??= chatMessageInput;
  target.focus({ preventScroll: true });
  if ((target !== chatMessageInput || state.focusedElementId === chatMessageInput.id) &&
      state.selectionStart !== null && state.selectionEnd !== null &&
      "setSelectionRange" in target) {
    (target as HTMLInputElement | HTMLTextAreaElement).setSelectionRange(
      state.selectionStart,
      state.selectionEnd,
      state.selectionDirection ?? undefined
    );
  }
}

function isChatActionOwnerCurrent(projectId: string, projectFilePath: string): boolean {
  return Boolean(projectId && projectFilePath && project?.id === projectId &&
    activeProjectFilePath &&
    projectPathIdentity(activeProjectFilePath) === projectPathIdentity(projectFilePath));
}

function isChatCandidateContextCurrent(
  candidate: ChatCandidate | ChatBatchCandidate,
  current: ChatCandidate | ChatBatchCandidate | null,
  projectId: string,
  projectFilePath: string
): boolean {
  return current === candidate &&
    candidate.candidateId.length > 0 &&
    candidate.projectId === projectId &&
    isChatActionOwnerCurrent(projectId, projectFilePath);
}

function isCurrentChatProposal(
  candidate: ChatCandidate | ChatBatchCandidate,
  current: ChatCandidate | ChatBatchCandidate | null,
  projectId: string,
  projectVersion: string,
  projectFilePath: string
): boolean {
  return isChatCandidateContextCurrent(candidate, current, projectId, projectFilePath) &&
    candidate.projectVersion === projectVersion &&
    candidate.candidateId.length > 0 &&
    version === projectVersion &&
    !isDirty() &&
    !projectConflict;
}

async function discardChatCandidate(): Promise<void> {
  const candidate = chatCandidate;
  const projectId = candidate?.projectId ?? "";
  const projectFilePath = activeProjectFilePath ?? "";
  if (!candidate || isWorkspaceBusy() ||
      !isChatCandidateContextCurrent(candidate, chatCandidate, projectId, projectFilePath)) {
    return;
  }
  const projectVersion = candidate.projectVersion;
  const candidateId = candidate.candidateId;
  const uiState = captureChatActionUiState();
  chatBusy = true;
  updateHeader();
  try {
    await window.demoCreator.discardChatCandidate(candidate.candidateId);
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if (chatCandidate !== candidate ||
        candidate.candidateId !== candidateId || candidate.projectId !== projectId) {
      setNotice("The proposal was discarded, but the current project changed. Refresh Chat before continuing.", true);
      return;
    }
    chatCandidate = null;
    retireChatProposal(candidateId, "discarded");
    appendChatMessage("assistant", "Proposal discarded. The saved story was not changed.", "discarded");
    if (version !== projectVersion || candidate.projectVersion !== projectVersion) {
      setNotice("The proposal was discarded. The project changed while the request was in progress.", true);
    }
  } finally {
    chatBusy = false;
    render();
    restoreChatActionUiState(uiState);
  }
}

async function discardChatBatchCandidate(): Promise<void> {
  const candidate = chatBatchCandidate;
  const projectId = candidate?.projectId ?? "";
  const projectFilePath = activeProjectFilePath ?? "";
  if (!candidate || isWorkspaceBusy() ||
      !isChatCandidateContextCurrent(candidate, chatBatchCandidate, projectId, projectFilePath)) {
    return;
  }
  const projectVersion = candidate.projectVersion;
  const candidateId = candidate.candidateId;
  const uiState = captureChatActionUiState();
  chatBusy = true;
  updateHeader();
  try {
    await window.demoCreator.discardChatBatchCandidate(candidate.candidateId);
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if (chatBatchCandidate !== candidate ||
        candidate.candidateId !== candidateId || candidate.projectId !== projectId) {
      setNotice("The batch was discarded, but the current project changed. Refresh Chat before continuing.", true);
      return;
    }
    chatBatchCandidate = null;
    retireChatProposal(candidateId, "discarded");
    chatBatchRequestDetails = null;
    appendChatMessage("assistant", "Batch proposal discarded. The saved project was not changed.", "discarded");
    if (version !== projectVersion || candidate.projectVersion !== projectVersion) {
      setNotice("The batch was discarded. The project changed while the request was in progress.", true);
    }
  } finally {
    chatBusy = false;
    render();
    restoreChatActionUiState(uiState);
  }
}

async function refreshChatProposal(batch = false): Promise<void> {
  const candidate = batch ? chatBatchCandidate : chatCandidate;
  const projectId = candidate?.projectId ?? "";
  const projectFilePath = activeProjectFilePath ?? "";
  const currentCandidate = batch ? chatBatchCandidate : chatCandidate;
  if (!candidate || isWorkspaceBusy() || isDirty() || projectConflict ||
      !isChatCandidateContextCurrent(candidate, currentCandidate, projectId, projectFilePath)) {
    return;
  }
  const candidateId = candidate.candidateId;
  const uiState = captureChatActionUiState();
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    if (isDirty() || projectConflict ||
        !isChatCandidateContextCurrent(
          candidate,
          batch ? chatBatchCandidate : chatCandidate,
          projectId,
          projectFilePath
        )) {
      return;
    }
    const refreshed = batch
      ? await window.demoCreator.refreshChatBatchCandidate(candidateId)
      : await window.demoCreator.refreshChatCandidate(candidateId);
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if ((batch ? chatBatchCandidate : chatCandidate) !== candidate ||
        refreshed.candidateId !== candidateId ||
        refreshed.projectId !== projectId) {
      setNotice("The proposal changed while the comparison was refreshing. Review the current proposal in Chat.", true);
      return;
    }
    if (refreshed.projectVersion !== version || isDirty() || projectConflict) {
      setNotice("The project changed while the comparison was refreshing. Refresh the comparison again before review.", true);
      return;
    }
    if (batch) {
      chatBatchCandidate = refreshed as ChatBatchCandidate;
    } else {
      chatCandidate = refreshed as ChatCandidate;
    }
    setNotice("Comparison refreshed. Review it before applying changes.");
  } catch (error) {
    if (isChatActionOwnerCurrent(projectId, projectFilePath) &&
        (batch ? chatBatchCandidate : chatCandidate) === candidate &&
        candidate.candidateId === candidateId) {
      if (isInvalidChatProposalRefreshError(error, batch)) {
        if (batch) {
          chatBatchCandidate = null;
        } else {
          chatCandidate = null;
        }
      }
      setNotice(error instanceof Error
        ? `The comparison could not be refreshed. ${rendererErrorText(error)}`
        : "The comparison could not be refreshed.", true);
    }
  } finally {
    chatBusy = false;
    render();
    restoreChatActionUiState(uiState);
  }
}

function isInvalidChatProposalRefreshError(error: unknown, batch: boolean): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const invalidationMessages = batch
    ? [
        "This batch change proposal is no longer active.",
        "This project changed outside Demo Creator. Reload it before you save.",
        "A selected resource was removed.",
        "Selected resource bytes changed. Send again with the current context.",
        "This batch proposal is stale. Reload the project and prepare a new request.",
        "A target edition changed. Prepare a new batch request.",
        "The displayed batch proposal is invalid. Prepare a new consented request."
      ]
    : [
        "This change proposal is no longer active.",
        "This proposal is stale. Reload the project and prepare a new consented request.",
        "The project or its description changed. Prepare a new description-only draft.",
        "The selected story changed. Prepare a new consented request.",
        "The displayed change proposal is invalid. Prepare a new consented request."
      ];
  return invalidationMessages.includes(error.message);
}

async function applyChatProposal(): Promise<void> {
  const candidate = chatCandidate;
  const projectId = candidate?.projectId ?? "";
  const projectFilePath = activeProjectFilePath ?? "";
  if (!candidate || isWorkspaceBusy() ||
      !isCurrentChatProposal(candidate, chatCandidate, projectId, version, projectFilePath)) {
    return;
  }
  const projectVersion = candidate.projectVersion;
  const candidateId = candidate.candidateId;
  const uiState = captureChatActionUiState();
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if (!isCurrentChatProposal(candidate, chatCandidate, projectId, projectVersion, projectFilePath)) {
      setNotice("The proposal changed while Chat state was saving. Review the current proposal before applying it.", true);
      return;
    }
    const applied = await window.demoCreator.applyChatCandidate(
      candidate.candidateId
    );
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if (chatCandidate !== candidate ||
        candidate.candidateId !== candidateId || candidate.projectId !== projectId ||
        candidate.projectVersion !== projectVersion ||
        (version !== projectVersion && version !== applied.snapshot.version)) {
      projectConflict = true;
      updateHeader();
      setNotice("The proposal was applied, but the project changed before the result could be shown. Refresh the project.", true);
      return;
    }
    chatAppliedChange = {
      projectId: candidate.projectId,
      editionId: candidate.editionId,
      changes: structuredClone(candidate.diff)
    };
    chatCandidate = null;
    retireChatProposal(candidateId, "applied");
    chatUndoId = applied.undoId;
    applySnapshot({
      project: applied.snapshot.project,
      version: applied.snapshot.version
    });
    openCanvas("edition", candidate.editionId, undefined, undefined, "", true, false);
    appendChatMessage("assistant", "Story changes applied and saved.", "applied", undefined, false);
    setNotice(applied.warnings.join(" ") || "Story changes applied and saved.");
    await persistChatState(true);
  } catch (error) {
    if (!isCurrentChatProposal(candidate, chatCandidate, projectId, projectVersion, projectFilePath) ||
        candidate.candidateId !== candidateId) {
      throw error;
    }
    try {
      const refreshed = await window.demoCreator.refreshChatCandidate(candidate.candidateId);
      if (isChatActionOwnerCurrent(projectId, projectFilePath) && chatCandidate === candidate &&
          refreshed.candidateId === candidateId &&
          refreshed.projectId === projectId &&
          refreshed.projectVersion === version &&
          !isDirty() &&
          !projectConflict) {
        chatCandidate = refreshed;
      }
    } catch {
      if (isChatActionOwnerCurrent(projectId, projectFilePath) && chatCandidate === candidate &&
          candidate.candidateId === candidateId && candidate.projectVersion === projectVersion &&
          version === projectVersion) {
        chatCandidate = null;
      }
    }
    throw error;
  } finally {
    chatBusy = false;
    render();
    restoreChatActionUiState(uiState);
  }
}

async function applyChatBatchProposal(): Promise<void> {
  const candidate = chatBatchCandidate;
  const projectId = candidate?.projectId ?? "";
  const projectFilePath = activeProjectFilePath ?? "";
  if (!candidate || isWorkspaceBusy() ||
      !isCurrentChatProposal(candidate, chatBatchCandidate, projectId, version, projectFilePath)) {
    return;
  }
  const projectVersion = candidate.projectVersion;
  const candidateId = candidate.candidateId;
  const uiState = captureChatActionUiState();
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if (!isCurrentChatProposal(candidate, chatBatchCandidate, projectId, projectVersion, projectFilePath)) {
      setNotice("The batch changed while Chat state was saving. Review the current proposal before applying it.", true);
      return;
    }
    const applied = await window.demoCreator.applyChatBatchCandidate(
      candidate.candidateId
    );
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if (chatBatchCandidate !== candidate ||
        candidate.candidateId !== candidateId || candidate.projectId !== projectId ||
        candidate.projectVersion !== projectVersion ||
        (version !== projectVersion && version !== applied.snapshot.version)) {
      projectConflict = true;
      updateHeader();
      setNotice("The batch was applied, but the project changed before the result could be shown. Refresh the project.", true);
      return;
    }
    chatBatchAppliedChange = {
      projectId: candidate.projectId,
      editions: candidate.editions.map((edition) => ({
        editionId: edition.editionId,
        changes: structuredClone(edition.diff)
      }))
    };
    chatBatchCandidate = null;
    retireChatProposal(candidateId, "applied");
    chatBatchUndoId = applied.undoId;
    applySnapshot({
      project: applied.snapshot.project,
      version: applied.snapshot.version
    });
    appendChatMessage(
      "assistant",
      "The full batch was applied and saved.",
      "applied",
      undefined,
      false
    );
    setNotice(applied.warnings.join(" ") || "The full batch was applied and saved.");
    await persistChatState(true);
  } catch (error) {
    if (!isCurrentChatProposal(candidate, chatBatchCandidate, projectId, projectVersion, projectFilePath) ||
        candidate.candidateId !== candidateId) {
      throw error;
    }
    try {
      const refreshed = await window.demoCreator.refreshChatBatchCandidate(candidate.candidateId);
      if (isChatActionOwnerCurrent(projectId, projectFilePath) && chatBatchCandidate === candidate &&
          refreshed.candidateId === candidateId &&
          refreshed.projectId === projectId &&
          refreshed.projectVersion === version &&
          !isDirty() &&
          !projectConflict) {
        chatBatchCandidate = refreshed;
      }
    } catch {
      if (isChatActionOwnerCurrent(projectId, projectFilePath) && chatBatchCandidate === candidate &&
          candidate.candidateId === candidateId && candidate.projectVersion === projectVersion &&
          version === projectVersion) {
        chatBatchCandidate = null;
      }
    }
    throw error;
  } finally {
    chatBusy = false;
    render();
    restoreChatActionUiState(uiState);
  }
}

async function undoChatChange(): Promise<void> {
  if (!chatUndoId || isWorkspaceBusy() || isDirty() || projectConflict) {
    return;
  }
  const undoId = chatUndoId;
  const projectId = project?.id;
  const projectFilePath = activeProjectFilePath ?? "";
  if (!projectId || !isChatActionOwnerCurrent(projectId, projectFilePath)) {
    return;
  }
  const projectVersion = version;
  const uiState = captureChatActionUiState();
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if (chatUndoId !== undoId || version !== projectVersion || isDirty() || projectConflict) {
      setNotice("The project changed while Chat state was saving. Refresh before undoing this change.", true);
      return;
    }
    const result = await window.demoCreator.undoChatChange(undoId);
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if ((version !== projectVersion && version !== result.snapshot.version) || chatUndoId !== undoId) {
      projectConflict = true;
      updateHeader();
      setNotice("The change was undone, but the project changed before the result could be shown. Refresh the project.", true);
      return;
    }
    chatUndoId = null;
    chatAppliedChange = null;
    applySnapshot(result.snapshot);
    appendChatMessage("assistant", "The last story change was undone and saved.", "undone", undefined, false);
    setNotice(result.warnings.join(" ") || "The last story change was undone and saved.");
    await persistChatState(true);
  } catch (error) {
    if (isChatActionOwnerCurrent(projectId, projectFilePath) &&
        version === projectVersion && chatUndoId === undoId &&
        error instanceof Error && error.message.includes("Undo is no longer available")) {
      chatUndoId = null;
    }
    throw error;
  } finally {
    chatBusy = false;
    render();
    restoreChatActionUiState(uiState);
  }
}

async function undoChatBatchChange(): Promise<void> {
  if (!chatBatchUndoId || isWorkspaceBusy() || isDirty() || projectConflict) {
    return;
  }
  const undoId = chatBatchUndoId;
  const projectId = project?.id;
  const projectFilePath = activeProjectFilePath ?? "";
  if (!projectId || !isChatActionOwnerCurrent(projectId, projectFilePath)) {
    return;
  }
  const projectVersion = version;
  const uiState = captureChatActionUiState();
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if (chatBatchUndoId !== undoId || version !== projectVersion || isDirty() || projectConflict) {
      setNotice("The project changed while Chat state was saving. Refresh before undoing this batch.", true);
      return;
    }
    const result = await window.demoCreator.undoChatBatchChange(undoId);
    if (!isChatActionOwnerCurrent(projectId, projectFilePath)) {
      return;
    }
    if ((version !== projectVersion && version !== result.snapshot.version) || chatBatchUndoId !== undoId) {
      projectConflict = true;
      updateHeader();
      setNotice("The batch was undone, but the project changed before the result could be shown. Refresh the project.", true);
      return;
    }
    chatBatchUndoId = null;
    chatBatchAppliedChange = null;
    applySnapshot(result.snapshot);
    appendChatMessage(
      "assistant",
      "The full batch was undone and saved.",
      "undone",
      undefined,
      false
    );
    setNotice(result.warnings.join(" ") || "The full batch was undone and saved.");
    await persistChatState(true);
  } catch (error) {
    if (isChatActionOwnerCurrent(projectId, projectFilePath) &&
        version === projectVersion && chatBatchUndoId === undoId &&
        error instanceof Error && error.message.includes("Batch Undo is no longer available")) {
      chatBatchUndoId = null;
      chatBatchAppliedChange = null;
    }
    throw error;
  } finally {
    chatBusy = false;
    render();
    restoreChatActionUiState(uiState);
  }
}

function renderSettingsFooter(): void {
  const footer = document.createElement("div");
  footer.className = "sidebar-footer";
  const settingsButton = button("Settings", () => openSettings(), {
    className: "nav-item settings-nav-button"
  });
  settingsButton.id = "settings-button";
  settingsButton.setAttribute("aria-haspopup", "dialog");
  settingsButton.setAttribute("aria-controls", "settings-dialog");
  updateFluentButton(settingsButton, {
    children: [
      fluentIconContainerElement("settings", "nav-icon"),
      fluentTextElement("span", "Settings", "nav-label")
    ]
  });
  footer.append(settingsButton);
  sidebar.append(footer);
}

function projectPathIdentity(filePath: string): string {
  const normalized = filePath.replace(/[\\/]+$/, "");
  return navigator.platform.toLowerCase().includes("win")
    ? normalized.toLocaleLowerCase("en-US")
    : normalized;
}

function isActiveProjectPath(filePath: string): boolean {
  return Boolean(activeProjectFilePath &&
    projectPathIdentity(activeProjectFilePath) === projectPathIdentity(filePath));
}

function knownProjects(): RecentProject[] {
  const entries = structuredClone(recentProjects);
  const activePath = activeProjectFilePath;
  if (activePath && project &&
      !entries.some((entry) => projectPathIdentity(entry.projectFilePath) === projectPathIdentity(activePath))) {
    entries.unshift({ name: project.name, projectFilePath: activePath });
  }
  return entries;
}

function settingsWorkNeedsResolution(): boolean {
  return settingsWorkBusy || settingsProjectState?.status === "pending";
}

function blockProjectTransitionForSettings(): boolean {
  if (!settingsWorkNeedsResolution()) {
    return false;
  }
  setNotice(
    "Save or reverse the pending project setting before you switch projects, delete a project, or close Settings.",
    true
  );
  return true;
}

function renderSettingsProjectList(): void {
  settingsProjectList.replaceChildren();
  for (const entry of knownProjects()) {
    const row = button("", () => selectProjectSettings(entry.projectFilePath), {
      className: "settings-project-row",
      ariaLabel: `Settings for ${entry.name}`
    });
    row.setAttribute("data-project-path", entry.projectFilePath);
    row.setAttribute("aria-description", entry.projectFilePath);
    updateFluentButton(row, {
      children: [
        fluentIconContainerElement("folder", "settings-project-icon"),
        fluentTextElement("span", entry.name, "settings-project-name")
      ]
    });
    row.setAttribute("aria-description", entry.projectFilePath);
    if (settingsProjectFilePath &&
        projectPathIdentity(settingsProjectFilePath) === projectPathIdentity(entry.projectFilePath)) {
      row.setAttribute("aria-current", "page");
    }
    row.disabled = settingsWorkBusy || (settingsProjectState?.status === "pending" &&
      projectPathIdentity(settingsProjectFilePath ?? "") !== projectPathIdentity(entry.projectFilePath));
    settingsProjectList.append(row);
  }
  applySettingsSearch();
}

function applySettingsSearch(): void {
  const query = settingsSearchQuery;
  const copilotMatches = !query ||
    "copilot github stored sign in available models account chat diagnostics prompts instructions response schemas".includes(query);
  const voiceMatches = !query ||
    "voice input microphone local dictation foundry nemotron offline model download speech".includes(query);
  const packPreviewMatches = !query ||
    "pack preview isolation sandbox isolated non-isolated session".includes(query);
  const entries = knownProjects();
  const projectsMatch = !query ||
    "projects automatically generate resource titles descriptions default edition delete recent migration".includes(query) ||
    entries.some((entry) => `${entry.name} ${entry.projectFilePath}`.toLocaleLowerCase().includes(query));
  const videoMatches = !query || "video ffmpeg ffprobe decoder download binary path local tools".includes(query);
  const permissionsMatch = !query || "permissions grants allow session workspace always network browser clipboard revoke".includes(query);
  const matches: Record<SettingsSection, boolean> = {
    copilot: copilotMatches,
    voice: voiceMatches,
    "pack-preview": packPreviewMatches,
    video: videoMatches,
    permissions: permissionsMatch,
    project: projectsMatch
  };
  const previousSection = activeSettingsSection;
  if (!matches[activeSettingsSection]) {
    const firstMatch = (Object.keys(matches) as SettingsSection[]).find((section) => matches[section]);
    if (firstMatch) activeSettingsSection = firstMatch;
  }

  settingsCategory.hidden = !copilotMatches;
  settingsVoiceCategory.hidden = !voiceMatches;
  settingsPackPreviewCategory.hidden = !packPreviewMatches;
  settingsVideoCategory.hidden = !videoMatches;
  settingsPermissionsCategory.hidden = !permissionsMatch;
  settingsProjectsHeading.hidden = !projectsMatch;
  settingsProjectList.hidden = !projectsMatch;
  settingsCategory.classList.toggle("active", activeSettingsSection === "copilot");
  settingsCategory.setAttribute("aria-current", activeSettingsSection === "copilot" ? "page" : "false");
  settingsVoiceCategory.classList.toggle("active", activeSettingsSection === "voice");
  settingsVoiceCategory.setAttribute("aria-current", activeSettingsSection === "voice" ? "page" : "false");
  settingsPackPreviewCategory.classList.toggle("active", activeSettingsSection === "pack-preview");
  settingsPackPreviewCategory.setAttribute("aria-current", activeSettingsSection === "pack-preview" ? "page" : "false");
  settingsVideoCategory.classList.toggle("active", activeSettingsSection === "video");
  settingsVideoCategory.setAttribute("aria-current", activeSettingsSection === "video" ? "page" : "false");
  settingsPermissionsCategory.classList.toggle("active", activeSettingsSection === "permissions");
  settingsPermissionsCategory.setAttribute("aria-current", activeSettingsSection === "permissions" ? "page" : "false");
  settingsProjectsHeading.classList.toggle("active", activeSettingsSection === "project");
  if (activeSettingsSection === "project" && !settingsProjectFilePath) {
    settingsProjectsHeading.setAttribute("aria-current", "page");
  } else {
    settingsProjectsHeading.removeAttribute("aria-current");
  }
  if (activeSettingsSection === "project") {
    const entry = settingsProjectFilePath ? knownProjects().find((item) =>
      projectPathIdentity(item.projectFilePath) === projectPathIdentity(settingsProjectFilePath!)
    ) : undefined;
    settingsTitle.textContent = settingsProjectFilePath
      ? isActiveProjectPath(settingsProjectFilePath)
        ? project?.name ?? entry?.name ?? "Project"
        : entry?.name ?? "Project"
      : "Projects";
  } else {
    settingsTitle.textContent = ({
      copilot: "Copilot",
      voice: "Voice input",
      "pack-preview": "Pack preview",
      video: "Video tools",
      permissions: "Permissions"
    } as const)[activeSettingsSection];
  }
  settingsCopilotResults.hidden = activeSettingsSection !== "copilot" || !copilotMatches;
  settingsVoiceResults.hidden = activeSettingsSection !== "voice" || !voiceMatches;
  settingsPackPreviewResults.hidden = activeSettingsSection !== "pack-preview" || !packPreviewMatches;
  videoToolsPane.host.hidden = activeSettingsSection !== "video" || !videoMatches;
  permissionPane.host.hidden = activeSettingsSection !== "permissions" || !permissionsMatch;
  settingsProjectResults.hidden = activeSettingsSection !== "project" || !projectsMatch;
  settingsProjectEmpty.hidden = activeSettingsSection !== "project" || Boolean(settingsProjectFilePath);
  settingsSearchNoResults.hidden = Object.values(matches).some(Boolean);
  if (activeSettingsSection !== previousSection) {
    refreshSettingsSection(activeSettingsSection);
  }
  renderSettingsBreadcrumb();
}

function renderSettingsBreadcrumb(): void {
  const breadcrumb = mustGet<HTMLElement>("#settings-breadcrumb");
  if (activeSettingsSection === "project") {
    const entry = settingsProjectFilePath ? knownProjects().find((item) =>
      projectPathIdentity(item.projectFilePath) === projectPathIdentity(settingsProjectFilePath!)
    ) : undefined;
    const name = settingsProjectFilePath
      ? isActiveProjectPath(settingsProjectFilePath)
        ? project?.name ?? entry?.name ?? "Project"
        : entry?.name ?? "Project"
      : "Project";
    renderBreadcrumb(breadcrumb, [
      { label: "Settings", destination: () => selectSettingsSection("copilot") },
      { label: "Projects" },
      { label: name },
    ]);
    return;
  }
  const current = ({
    copilot: "Copilot",
    voice: "Voice input",
    "pack-preview": "Pack preview",
    video: "Video tools",
    permissions: "Permissions",
  } as const)[activeSettingsSection];
  renderBreadcrumb(breadcrumb, activeSettingsSection === "copilot"
    ? [{ label: "Settings" }, { label: current }]
    : [
        { label: "Settings", destination: () => selectSettingsSection("copilot") },
        { label: current },
      ]);
}

function refreshSettingsSection(section: SettingsSection): void {
  if (section === "copilot") void run(checkCopilot);
  else if (section === "voice") void refreshLocalVoiceSetupStatus();
  else if (section === "video") void videoToolsPane.refresh();
  else if (section === "permissions") void permissionPane.refresh();
}

function selectSettingsSection(section: Exclude<SettingsSection, "project">, refreshWhenSelected = true): void {
  activeSettingsSection = section;
  applySettingsSearch();
  renderSettingsProjectListSelection();
  if (activeSettingsSection === section && refreshWhenSelected) {
    refreshSettingsSection(activeSettingsSection);
  }
}

function updateSettingsCloseControl(): void {
  const closeButton = document.querySelector<HTMLButtonElement>("#close-settings");
  if (closeButton) {
    closeButton.setAttribute("aria-disabled", String(settingsWorkNeedsResolution()));
  }
}

function renderSettingsProjectPane(): void {
  settingsProjectControls.replaceChildren();
  settingsProjectPath.replaceChildren();
  if (!settingsProjectFilePath) {
    if (activeSettingsSection === "project") settingsTitle.textContent = "Projects";
    applySettingsSearch();
    return;
  }

  const entry = knownProjects().find((item) =>
    projectPathIdentity(item.projectFilePath) === projectPathIdentity(settingsProjectFilePath!)
  );
  const name = isActiveProjectPath(settingsProjectFilePath)
    ? project?.name ?? entry?.name ?? "Project"
    : entry?.name ?? "Project";
  if (activeSettingsSection === "project") settingsTitle.textContent = name;
  const projectPathInput = fluentInput({
    type: "text",
    value: settingsProjectFilePath,
    readOnly: true,
    autoComplete: "off",
    spellCheck: false,
    "aria-label": `Project file: ${settingsProjectFilePath}`
  });
  projectPathInput.querySelector<HTMLInputElement>("input")?.setAttribute(
    "aria-describedby",
    "settings-project-path-help"
  );
  const projectPathRow = settingsRow("Project file", "Select and copy the full project file path.");
  projectPathRow.copy.querySelector(".settings-row-description")?.setAttribute(
    "id",
    "settings-project-path-help"
  );
  projectPathRow.controls.append(projectPathInput);
  settingsProjectPath.replaceChildren(projectPathRow.element);

  const enrichment = settingsSection(
    "Resource metadata",
    "This project: changes save automatically. The setting is stored separately from the project file."
  );
  const state = settingsProjectState;
  if (settingsWorkBusy && !state) {
    const row = settingsRow("Automatic resource enrichment");
    row.copy.append(textElement("p", "Loading project settings…", "settings-status"));
    enrichment.append(row.element);
  } else if (settingsProjectError) {
    const row = settingsRow("Automatic resource enrichment");
    row.copy.append(textElement("p", settingsProjectError, "settings-status settings-status-error"));
    const retry = button("Retry settings read", retryProjectEnrichmentSetting, {
      className: "button button-quiet",
      disabled: settingsWorkBusy
    });
    retry.id = "retry-project-enrichment";
    row.controls.append(retry);
    enrichment.append(row.element);
  } else if (state) {
    const row = settingsRow(
      "Automatic resource enrichment",
      "Generate resource titles and descriptions after import. This setting saves immediately."
    );
    const checkboxField = fluentSwitch(
      "Automatically generate resource titles and descriptions",
      state.autoEnrichResources
    );
    const checkbox = checkboxField.querySelector<HTMLInputElement>("input");
    if (!checkbox) {
      throw new Error("Fluent UI did not render the project settings checkbox.");
    }
    checkbox.id = "project-enrichment-toggle";
    checkbox.disabled = settingsWorkBusy;
    checkbox.setAttribute("aria-describedby", "project-enrichment-status");
    checkbox.addEventListener("change", () => {
      void saveProjectEnrichmentSetting(checkbox.checked);
    });
    const status = textElement(
      "p",
      projectSettingsStatusText(state),
      `settings-status${state.status === "error" || state.status === "pending" ? " settings-status-error" : ""}`
    );
    status.id = "project-enrichment-status";
    status.setAttribute("role", state.status === "error" || state.status === "pending" ? "alert" : "status");
    status.setAttribute("aria-live", state.status === "error" || state.status === "pending" ? "assertive" : "polite");
    row.copy.append(status);
    if (settingsProjectError) {
      const error = textElement("p", settingsProjectError, "settings-status settings-status-error");
      error.setAttribute("role", "alert");
      error.setAttribute("aria-live", "assertive");
      row.copy.append(error);
    }
    if (state.status === "pending" || state.status === "error" || settingsProjectError) {
      const retry = button(
        state.status === "pending" ? "Retry save" : "Retry settings read",
        retryProjectEnrichmentSetting,
        { className: "button button-quiet", disabled: settingsWorkBusy }
      );
      retry.id = "retry-project-enrichment";
      row.controls.append(retry);
      if (state.status === "pending" && !state.autoEnrichResources) {
        row.controls.append(button(
          "Turn automatic enrichment back on",
          () => saveProjectEnrichmentSetting(true),
          { className: "button button-primary", disabled: settingsWorkBusy }
        ));
      }
    }
    row.controls.append(checkboxField);
    enrichment.append(row.element);
  }
  settingsProjectControls.append(enrichment);
  if (isActiveProjectPath(settingsProjectFilePath) && activeProjectLayoutVersion === 1) {
    const layout = settingsSection("Physical edition folders",
      "Explicitly migrate the saved project to a manifest and one story file per edition. Opening or saving an older project does not migrate it.");
    const row = settingsRow("Storage layout");
    row.controls.append(button("Migrate storage layout", migrateStorageLayout, {
      className: "button button-quiet", disabled: isWorkspaceBusy() || isDirty()
    }));
    layout.append(row.element);
    settingsProjectControls.append(layout);
  }

  const defaultSection = settingsSection(
    "Default edition",
    "This project: the default edition opens when the project opens. Changes save automatically."
  );
  if (!isActiveProjectPath(settingsProjectFilePath)) {
    const row = settingsRow("Opening behavior");
    row.controls.append(button(
      "Open project to choose its default edition",
      () => openSettingsProjectForDefault(settingsProjectFilePath!),
      { className: "button button-quiet" }
    ));
    defaultSection.append(row.element);
  } else if (!project || project.editions.length === 0) {
    const row = settingsRow("Opening behavior");
    row.copy.append(textElement("p", "This project has no editions.", "settings-status"));
    defaultSection.append(row.element);
  } else {
    const activeProject = project;
    const currentDefault = activeProject.editions.find((edition) => edition.id === activeProject.defaultEditionId);
    const row = settingsRow("Opening behavior");
    row.copy.append(textElement(
      "p",
      currentDefault
        ? `Current default: ${currentDefault.name}`
        : "No default is saved. Choose an edition to set one.",
      "settings-status"
    ));
    const editionSelect = createFluentDropdown(
      activeProject.editions.map((edition) => ({ value: edition.id, label: edition.name })),
      activeProject.defaultEditionId ?? "",
      setDefaultEdition,
      "Default edition"
    );
    editionSelect.id = "settings-default-edition";
    row.controls.append(editionSelect);
    defaultSection.append(row.element);
  }
  settingsProjectControls.append(defaultSection);
  const lifecycleSection = settingsSection(
    "Project lifecycle",
    "This project: remove it from the recent list or move its owned folder to the Recycle Bin after confirmation."
  );
  if (recentProjects.some((item) =>
    projectPathIdentity(item.projectFilePath) === projectPathIdentity(settingsProjectFilePath!)
  )) {
    const removeRow = settingsRow("Recent project list", "Remove this project from the list. Its files stay saved.");
    removeRow.controls.append(button(
      "Remove from recent projects",
      () => run(() => removeRecentProject(settingsProjectFilePath!)),
      { className: "button button-quiet", disabled: settingsWorkBusy }
    ));
    lifecycleSection.append(removeRow.element);
  }
  const deleteRow = settingsRow("Project deletion", "Move the project folder to the Recycle Bin after confirmation.");
  const deleteProject = button(
    "Delete project",
    () => run(() => requestProjectDelete(settingsProjectFilePath!)),
    {
      className: "button button-danger",
      disabled: settingsWorkBusy,
      appearance: "secondary",
      iconName: "delete"
    }
  );
  deleteProject.id = "settings-delete-project";
  deleteRow.controls.append(deleteProject);
  lifecycleSection.append(deleteRow.element);
  settingsProjectControls.append(lifecycleSection);
  applySettingsSearch();
  renderSettingsProjectListSelection();
}

function projectSettingsStatusText(state: ProjectSettingsState): string {
  if (state.status === "pending") {
    return state.autoEnrichResources
      ? "Project settings were not saved. Automatic enrichment is suspended. Retry the save."
      : "Project settings were not saved. Automatic enrichment is suspended. Retry the save or turn it back on.";
  }
  if (state.status === "error") {
    return state.error ?? "Settings could not be read. Automatic enrichment is suspended.";
  }
  return state.status === "default"
    ? `Using the default setting: ${state.autoEnrichResources ? "On" : "Off"}.`
    : `Saved: ${state.autoEnrichResources ? "On" : "Off"}.`;
}

function renderSettingsProjectListSelection(): void {
  for (const row of Array.from(settingsProjectList.querySelectorAll<HTMLButtonElement>(".settings-project-row"))) {
    const selected = settingsProjectFilePath !== null &&
      projectPathIdentity(row.dataset.projectPath ?? "") === projectPathIdentity(settingsProjectFilePath);
    if (selected) {
      row.setAttribute("aria-current", "page");
    } else {
      row.removeAttribute("aria-current");
    }
    row.disabled = settingsWorkBusy || (settingsProjectState?.status === "pending" && !selected);
  }
  updateSettingsCloseControl();
}

function setDefaultEdition(editionId: string): void {
  if (!project || !project.editions.some((edition) => edition.id === editionId)) {
    return;
  }
  project.defaultEditionId = editionId;
  changed();
  renderSettingsProjectPane();
  settingsProjectControls.querySelector<HTMLElement>("#settings-default-edition button")?.focus();
  setNotice("Default edition changed. Changes save automatically.");
}

async function requestProjectDelete(projectFilePath: string): Promise<void> {
  const isViewedSettingsProject = settingsProjectFilePath !== null &&
    projectPathIdentity(settingsProjectFilePath) === projectPathIdentity(projectFilePath);
  if (isWorkspaceBusy() ||
      ((isActiveProjectPath(projectFilePath) || isViewedSettingsProject) &&
        blockProjectTransitionForSettings())) {
    return;
  }
  if (isActiveProjectPath(projectFilePath) && !(await flushBeforeProjectSwitch())) return;
  pendingDeletePath = projectFilePath;
  pendingDeletePlan = null;
  pendingDeleteAction = "delete";
  projectDeleteError.hidden = true;
  projectDeleteDetails.replaceChildren();
  projectDeleteSave.hidden = true;
  projectDeleteDiscard.hidden = true;
  projectDeleteCopy.hidden = true;
  projectDeleteDiscard.textContent = "Delete project";
  const result = await window.demoCreator.prepareProjectDelete(projectFilePath);
  if (result.kind === "unavailable") {
    showProjectDeleteUnavailable(result);
    return;
  }
  showProjectDeletePlan(result.plan);
}

function showProjectDeleteUnavailable(result: Extract<PrepareProjectDeleteResult, { kind: "unavailable" }>): void {
  pendingDeleteAction = "migration";
  const needsSave = isActiveProjectPath(pendingDeletePath ?? "") && isDirty();
  projectDeleteDescription.textContent =
    needsSave
      ? "This project cannot be deleted from its current location. Save its changes before you create an app-owned copy."
      : "This project cannot be deleted from its current location. The source files will stay unchanged.";
  projectDeleteDetails.textContent = result.reason;
  projectDeleteError.hidden = true;
  projectDeleteSave.hidden = !needsSave;
  projectDeleteSave.textContent = "Save and create copy";
  projectDeleteDiscard.hidden = true;
  projectDeleteCopy.hidden = needsSave;
  projectDeleteCopy.textContent = "Copy to a dedicated folder";
  projectDeleteDialog.showModal();
}

function showProjectDeletePlan(plan: ProjectDeletePlan): void {
  pendingDeleteAction = "delete";
  pendingDeletePlan = plan;
  projectDeleteDescription.textContent =
    `Move "${plan.projectName}" to the Recycle Bin? Its files will not be permanently deleted.`;
  projectDeleteDetails.replaceChildren(
    textElement("p", plan.projectDirectory, "project-delete-path")
  );
  const list = document.createElement("ul");
  for (const item of plan.contents) {
    list.append(textElement("li", `${item.relativePath} · ${item.sizeBytes} bytes`));
  }
  projectDeleteDetails.append(list);
  projectDeleteError.hidden = true;
  projectDeleteCopy.hidden = true;
  const dirtyActiveProject = isActiveProjectPath(pendingDeletePath ?? "") && isDirty();
  projectDeleteDiscard.hidden = false;
  projectDeleteSave.hidden = !dirtyActiveProject;
  projectDeleteDiscard.textContent = dirtyActiveProject ? "Discard changes and delete" : "Delete project";
  projectDeleteSave.textContent = "Save and delete";
  projectDeleteDialog.showModal();
}

async function saveAndDeleteProject(): Promise<void> {
  const filePath = pendingDeletePath;
  if (!filePath) {
    return;
  }
  if (pendingDeleteAction === "migration") {
    if (isActiveProjectPath(filePath) && isDirty()) {
      await saveProject();
    }
    await copyProjectToDedicatedFolder();
    return;
  }
  if (isActiveProjectPath(filePath) && isDirty()) {
    await saveProject();
  }
  projectDeleteDialog.close();
  await deleteProject(filePath);
}

async function discardAndDeleteProject(): Promise<void> {
  const filePath = pendingDeletePath;
  const plan = pendingDeletePlan;
  if (!filePath || !plan) {
    return;
  }
  projectDeleteDialog.close();
  await finishProjectDelete(plan, filePath);
}

async function deleteProject(projectFilePath: string): Promise<void> {
  const prepared = await window.demoCreator.prepareProjectDelete(projectFilePath);
  if (prepared.kind === "unavailable") {
    showProjectDeleteUnavailable(prepared);
    return;
  }
  await finishProjectDelete(prepared.plan, projectFilePath);
}

async function finishProjectDelete(plan: ProjectDeletePlan, projectFilePath: string): Promise<void> {
  let result: ProjectDeleteResult;
  try {
    result = await window.demoCreator.confirmProjectDelete(plan.confirmationId);
  } catch (error) {
    projectDeleteError.textContent = rendererErrorText(error);
    projectDeleteError.hidden = false;
    projectDeleteDescription.textContent = "The project was not deleted. Review the error before you try again.";
    projectDeleteDetails.replaceChildren();
    projectDeleteSave.hidden = true;
    projectDeleteDiscard.hidden = true;
    projectDeleteCopy.hidden = false;
    projectDeleteCopy.textContent = "Try again";
    projectDeleteDialog.showModal();
    return;
  }
  if (result.kind === "cancelled") {
    return;
  }
  if (result.kind === "failed") {
    projectDeleteError.textContent = result.reason;
    projectDeleteError.hidden = false;
    projectDeleteDescription.textContent = result.partial
      ? "The delete did not finish. Check the project folder before you continue."
      : "The project was not deleted.";
    projectDeleteDetails.replaceChildren();
    projectDeleteSave.hidden = true;
    projectDeleteDiscard.hidden = true;
    projectDeleteCopy.hidden = false;
    projectDeleteCopy.textContent = "Try again";
    if (result.stopUsingProject && isActiveProjectPath(projectFilePath)) {
      clearDeletedProjectFromWorkspace();
    }
    projectDeleteDialog.showModal();
    return;
  }

  const wasActive = isActiveProjectPath(projectFilePath);
  if (wasActive) {
    clearDeletedProjectFromWorkspace();
  }
  const catalog = await refreshRecentProjects();
  if (settingsProjectFilePath &&
      projectPathIdentity(settingsProjectFilePath) === projectPathIdentity(projectFilePath)) {
    settingsProjectFilePath = null;
    settingsProjectState = null;
    settingsProjectError = "";
    renderSettingsProjectPane();
    renderSettingsProjectList();
  }
  projectDeleteDialog.close();
  const warnings = [...result.warnings, ...(catalog.error ? [catalog.error] : [])];
  setNotice(warnings.length ? warnings.join(" ") : "Project moved to the Recycle Bin.");
}

function clearDeletedProjectFromWorkspace(): void {
  if (m1dReferenceBrowserState) {
    m1dBrowserCleanup.remember(m1dReferenceBrowserState.browserId);
    m1dReferenceBrowserState = null;
    clearM1dPageData();
    updateM1dCleanupButton();
  }
  project = null;
  savedProject = null;
  activeProjectFilePath = null;
  activeProjectLayoutVersion = undefined;
  version = "";
  savedFingerprint = "";
  projectConflict = false;
  chatState = null;
  chatCandidate = null;
  chatUndoId = null;
  clearChatRequestDetails();
  view = { kind: "project" };
  render();
}

async function copyProjectToDedicatedFolder(): Promise<void> {
  const filePath = pendingDeletePath;
  if (!filePath) {
    return;
  }
  if (isActiveProjectPath(filePath) && isDirty()) {
    await saveProject();
  }
  projectDeleteDialog.close();
  let prepared: PrepareProjectMigrationResult;
  try {
    prepared = await window.demoCreator.prepareProjectMigration(filePath);
  } catch (error) {
    showProjectLifecycleError(error, "A project copy could not be prepared.");
    return;
  }
  if (prepared.kind === "unavailable") {
    projectDeleteError.textContent = prepared.reason;
    projectDeleteError.hidden = false;
    projectDeleteDescription.textContent = "A project copy could not be prepared.";
    projectDeleteDetails.replaceChildren();
    projectDeleteCopy.hidden = true;
    projectDeleteDialog.showModal();
    return;
  }
  pendingMigrationConfirmationId = prepared.confirmationId;
  let result: ProjectMigrationResult;
  try {
    result = await window.demoCreator.confirmProjectMigration(prepared.confirmationId);
  } catch (error) {
    pendingMigrationConfirmationId = null;
    showProjectLifecycleError(error, "A project copy was not created.");
    return;
  }
  if (result.kind === "cancelled") {
    pendingMigrationConfirmationId = null;
    return;
  }
  if (result.kind === "failed") {
    pendingMigrationConfirmationId = null;
    projectDeleteError.textContent = result.reason;
    projectDeleteError.hidden = false;
    projectDeleteDescription.textContent = "A project copy was not created.";
    projectDeleteDetails.replaceChildren();
    projectDeleteCopy.hidden = true;
    projectDeleteDialog.showModal();
    return;
  }
  migrationCompleteDescription.textContent = [
    `A copy of "${result.project.name}" was created at ${result.destinationDirectory}.`,
    ...result.warnings
  ].join(" ");
  projectDeleteDialog.close();
  migrationCompleteDialog.showModal();
  await refreshRecentProjects();
}

function showProjectLifecycleError(error: unknown, description: string): void {
  projectDeleteError.textContent = rendererErrorText(error);
  projectDeleteError.hidden = false;
  projectDeleteDescription.textContent = description;
  projectDeleteDetails.replaceChildren();
  projectDeleteSave.hidden = true;
  projectDeleteDiscard.hidden = true;
  projectDeleteCopy.hidden = false;
  projectDeleteCopy.textContent = "Try again";
  projectDeleteDialog.showModal();
}

async function openMigratedProject(): Promise<void> {
  const confirmationId = pendingMigrationConfirmationId;
  if (!confirmationId || isWorkspaceBusy() || !(await flushBeforeProjectSwitch())) {
    return;
  }
  await withProjectTransition(async () => {
    await flushChatMetadataBeforeProjectSwitch();
    const result = await window.demoCreator.switchToMigratedProject(confirmationId);
    pendingMigrationConfirmationId = null;
    migrationCompleteDialog.close();
    chatState = null;
    chatCandidate = null;
    chatUndoId = null;
    clearChatRequestDetails();
    applySnapshot(result.snapshot, false, result.projectFilePath);
    await refreshRecentProjects();
    const recoveryNotice = await loadChatState(true);
    setNotice([...result.warnings, recoveryNotice].filter(Boolean).join(" ") || "Project copy opened.",
      result.warnings.length > 0 || chatMetadataRestoreFailure);
  });
}

async function saveProjectEnrichmentSetting(value: boolean): Promise<void> {
  if (!settingsProjectFilePath || settingsWorkBusy) {
    return;
  }
  settingsWorkBusy = true;
  settingsProjectError = "";
  updateSettingsCloseControl();
  renderSettingsProjectListSelection();
  try {
    settingsProjectState = await window.demoCreator.setProjectAutoEnrichment(
      settingsProjectFilePath,
      value
    );
    if (isActiveProjectPath(settingsProjectFilePath)) resourcePolicy = settingsProjectState;
  } catch (error) {
    settingsProjectError = rendererErrorText(error);
  } finally {
    settingsWorkBusy = false;
    renderSettingsProjectPane();
  }
}

async function retryProjectEnrichmentSetting(): Promise<void> {
  if (!settingsProjectFilePath || settingsWorkBusy) {
    return;
  }
  settingsWorkBusy = true;
  settingsProjectError = "";
  renderSettingsProjectPane();
  renderSettingsProjectListSelection();
  try {
    settingsProjectState = await window.demoCreator.retryProjectSettings(settingsProjectFilePath);
    if (isActiveProjectPath(settingsProjectFilePath)) resourcePolicy = settingsProjectState;
  } catch (error) {
    settingsProjectError = rendererErrorText(error);
  } finally {
    settingsWorkBusy = false;
    renderSettingsProjectPane();
  }
}

async function selectProjectSettings(filePath: string): Promise<void> {
  const sameProject = settingsProjectFilePath !== null &&
    projectPathIdentity(settingsProjectFilePath) === projectPathIdentity(filePath);
  if (!sameProject && blockProjectTransitionForSettings()) {
    renderSettingsProjectListSelection();
    return;
  }
  activeSettingsSection = "project";
  settingsProjectFilePath = filePath;
  settingsProjectState = null;
  settingsProjectError = "";
  settingsWorkBusy = true;
  renderSettingsProjectPane();
  renderSettingsProjectList();
  try {
    settingsProjectState = await window.demoCreator.getProjectSettings(filePath);
  } catch (error) {
    settingsProjectError = rendererErrorText(error);
  } finally {
    settingsWorkBusy = false;
    renderSettingsProjectPane();
  }
}

function selectCopilotSettings(refresh = true): void {
  selectSettingsSection("copilot", refresh);
}

async function refreshLocalVoiceSetupStatus(): Promise<LocalVoiceStatus | null> {
  const generation = ++voiceSetupStatusGeneration;
  localVoiceRetryButton.disabled = true;
  voiceSettingsElements.status.textContent = "Checking voice input…";
  try {
    const status = await window.demoCreator.getLocalVoiceSetupStatus();
    if (generation === voiceSetupStatusGeneration) {
      localVoiceModelInstalled = status.modelInstalled;
      renderVoiceSetupStatus(status, voiceSettingsElements);
      localVoiceRetryButton.hidden = true;
      voiceSettingsElements.status.className =
        status.available ? "settings-status" : "settings-status settings-status-error";
      voiceSettingsElements.status.setAttribute(
        "role",
        status.available ? "status" : "alert"
      );
      voiceSettingsElements.status.setAttribute(
        "aria-live",
        status.available ? "polite" : "assertive"
      );
      renderVoiceControllerUi();
    }
    return status;
  } catch {
    if (generation === voiceSetupStatusGeneration) {
      renderVoiceSetupLoadError(voiceSettingsElements);
      localVoiceRetryButton.hidden = false;
      voiceSettingsElements.status.className = "settings-status settings-status-error";
      voiceSettingsElements.status.setAttribute("role", "alert");
      voiceSettingsElements.status.setAttribute("aria-live", "assertive");
    }
    return null;
  } finally {
    if (generation === voiceSetupStatusGeneration) localVoiceRetryButton.disabled = false;
  }
}

function invalidateVoiceSetupStatus(): void {
  voiceSetupStatusGeneration += 1;
  localVoiceRetryButton.disabled = false;
}

function openSettings(
  projectFilePath: string | null = activeProjectFilePath,
  checkCopilotStatus = true
): void {
  if (settingsWorkNeedsResolution()) {
    blockProjectTransitionForSettings();
    return;
  }
  settingsSearchInput.value = "";
  settingsSearchQuery = "";
  activeSettingsSection = projectFilePath ? "project" : "copilot";
  renderSettingsProjectList();
  if (!settingsDialog.open) {
    settingsDialog.showModal();
  }
  if (projectFilePath) {
    void selectProjectSettings(projectFilePath);
  } else {
    selectCopilotSettings(false);
    if (checkCopilotStatus) void run(checkCopilot);
  }
}

function requestCloseSettings(): void {
  if (settingsWorkNeedsResolution()) {
    blockProjectTransitionForSettings();
    return;
  }
  settingsDialog.close();
}

async function openSettingsProjectForDefault(filePath: string): Promise<void> {
  if (blockProjectTransitionForSettings()) {
    return;
  }
  requestCloseSettings();
  await openRecentProject(filePath);
  if (isActiveProjectPath(filePath) && project) {
    openCanvas("project", undefined, undefined, undefined, "nav-project");
  }
}

function bindTreeGroup(toggle: HTMLButtonElement, children: HTMLElement, key: string, initiallyOpen = true): void {
  let expanded = initiallyOpen;
  try { expanded = JSON.parse(localStorage.getItem(`project-tree:${key}`) ?? String(initiallyOpen)) === true; } catch { /* Local storage may be unavailable. */ }
  const update = (): void => {
    children.hidden = !expanded;
    const control = toggle.querySelector("button") ?? toggle;
    control.setAttribute("aria-expanded", String(expanded));
    if (!children.id) children.id = `tree-${key.replace(/[^a-z0-9]/gi, "-")}`;
    control.setAttribute("aria-controls", children.id);
    updateFluentButton(toggle, { icon: expanded ? "chevron-down" : "chevron-right" });
  };
  const set = (value: boolean): void => {
    expanded = value;
    try { localStorage.setItem(`project-tree:${key}`, String(expanded)); } catch { /* Keep the current session usable. */ }
    update();
  };
  toggle.addEventListener("click", () => set(!expanded));
  toggle.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "ArrowRight") {
      if (expanded) {
        Array.from(children.querySelectorAll<HTMLButtonElement>("button")).find((button) => !button.disabled)?.focus();
      }
      else set(true);
    } else if (expanded) {
      set(false);
    } else {
      focusParentTreeControl(children);
    }
  });
  update();
}

function focusParentTreeControl(children: HTMLElement): void {
  let ancestor = children.parentElement;
  while (ancestor) {
    if (ancestor.getAttribute("role") === "group" && ancestor.id) {
      const owner = ancestor.parentElement;
      const control = Array.from(owner?.querySelectorAll<HTMLButtonElement>("button") ?? [])
        .find((button) => button.getAttribute("aria-controls") === ancestor!.id);
      if (control) {
        control.focus();
        return;
      }
    }
    ancestor = ancestor.parentElement;
  }
}

function bindProjectTreeKeyboard(root: HTMLElement): void {
  const isTreeControl = (element: HTMLButtonElement): boolean =>
    element.classList.contains("nav-item") ||
    element.classList.contains("project-tree-toggle") ||
    element.classList.contains("project-nav-title-button") ||
    element.id === "toggle-references-tree" ||
    element.id === "toggle-editions-tree";
  const visibleControls = (): HTMLButtonElement[] =>
    Array.from(root.querySelectorAll<HTMLButtonElement>("button")).filter((control) => {
      if (!isTreeControl(control)) return false;
      let ancestor: HTMLElement | null = control;
      while (ancestor && ancestor !== root) {
        if (ancestor.hidden) return false;
        ancestor = ancestor.parentElement;
      }

      return true;
    });
  root.addEventListener("keydown", (event) => {
    const target = event.target as HTMLButtonElement | null;
    if (!target || target.tagName.toLowerCase() !== "button" || !isTreeControl(target)) return;
    if (event.key === "ArrowLeft" && !target.getAttribute("aria-controls")) {
      event.preventDefault();
      focusParentTreeControl(target);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const controls = visibleControls();
    const index = controls.indexOf(target);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? controls[0]
      : event.key === "End" ? controls.at(-1)
      : controls[(index + (event.key === "ArrowDown" ? 1 : -1) + controls.length) % controls.length];
    next?.focus();
  });
}

function closeSidebarFlyout(flyout: HTMLElement): void {
  flyout.classList.remove("flyout-open");
  const trigger = document.querySelector<HTMLElement>(
    `[aria-controls="${CSS.escape(flyout.id)}"]`,
  );
  trigger?.setAttribute("aria-expanded", "false");
  if (trigger) void setRendererOverlayOpen(trigger, false);
}

function explainTreeLabel(element: HTMLButtonElement, label: string, explanation: string): void {
  const control = element.querySelector("button") ?? element;
  control.setAttribute("data-label-title", label);
  control.setAttribute("data-label-tip", explanation);
}

function recentProjectTreeRow(entry: RecentProject): HTMLElement {
  const group = document.createElement("div");
  group.className = "nav-group recent-project-tree";
  group.setAttribute("data-project-path", entry.projectFilePath);
  const row = document.createElement("div");
  row.className = "project-nav-row";
  const open = button("", async () => {
    try {
      await openRecentProject(entry.projectFilePath);
      if (isActiveProjectPath(entry.projectFilePath)) {
        openCanvas("project");
      }
    } catch (error) {
      unavailableProjects.add(projectPathIdentity(entry.projectFilePath));
      renderSidebar();
      throw error;
    }
  }, { className: "nav-item", ariaLabel: `Open ${entry.name} chat and Canvas` });
  open.setAttribute("aria-description", entry.projectFilePath);
  open.setAttribute("data-sidebar-focus-key", `project:${entry.projectFilePath}:open`);
  updateFluentButton(open, { children: [
    fluentIconContainerElement("chevron-right", "nav-icon"),
    fluentIconContainerElement("folder", "nav-icon"),
    fluentTextElement("span", `${entry.name} chat`, "nav-label")
  ] });
  open.querySelector("button")?.setAttribute("aria-expanded", "false");
  open.addEventListener("keydown", event => {
    if (event.key === "ArrowRight") { event.preventDefault(); open.click(); }
  });
  const menu = fluentDocumentMenu(`Actions for ${entry.name}`, [{
    label: "Remove from list",
    iconName: "delete",
    onClick: () => removeRecentProject(entry.projectFilePath),
  }]);
  menu.classList.add("project-row-menu");
  bindFluentDocumentMenu(row, menu);
  row.append(open, menu);
  group.append(row);
  if (unavailableProjects.has(projectPathIdentity(entry.projectFilePath))) {
    const unavailable = document.createElement("div");
    unavailable.className = "project-unavailable";
    unavailable.append(textElement("p", "Project is unavailable.", "sidebar-empty"),
      button("Locate", openProject), button("Remove", () => removeRecentProject(entry.projectFilePath)));
    group.append(unavailable);
  }
  return group;
}

function stableSidebarProjectOrder(
  previous: RecentProject[],
  next: RecentProject[],
): RecentProject[] {
  if (!previous.length) return structuredClone(next);
  const incoming = new Map(next.map((entry) => [projectPathIdentity(entry.projectFilePath), entry]));
  const ordered = previous.flatMap((entry) => {
    const match = incoming.get(projectPathIdentity(entry.projectFilePath));
    if (!match) return [];
    incoming.delete(projectPathIdentity(entry.projectFilePath));
    return [match];
  });
  const added = next.filter((entry) => incoming.has(projectPathIdentity(entry.projectFilePath)));
  return [...added, ...ordered];
}

function renderSidebar(): void {
  sidebar.replaceChildren();
  const appNavigation = document.createElement("div");
  appNavigation.className = "nav-group sidebar-global-navigation";
  appNavigation.setAttribute("role", "group");
  appNavigation.setAttribute("aria-label", "App destinations");
  const workspaceHeading = document.createElement("div");
  workspaceHeading.className = "sidebar-workspace-heading";
  workspaceHeading.textContent = "Workspace";
  appNavigation.append(workspaceHeading);
  const decisionCount = directorDecisions
    ? directorDecisions.decisions.filter((item) => isDirectorDecisionPending(item)).length
    : (directorProjection?.work.filter((row) => row.state === "needs-you").length ?? 0);
  for (const destination of directorNavigation) {
    const active = isHomeDestination() && !packScreen &&
      !welcomeSetupOpen && directorDestination === destination.id;
    const item = button(destination.label, () => {
      void selectDirectorDestination(destination.id);
    }, {
      className: `nav-item sidebar-director-link${active ? " active" : ""}`,
      ariaLabel: destination.label,
    });
    item.dataset.sidebarRoute = destination.id;
    updateFluentButton(item, { children: [
      fluentIconContainerElement(destination.icon as FluentIconName, "nav-icon"),
      fluentTextElement("span", destination.label, "nav-label"),
      ...(destination.id === "decision-inbox" && decisionCount > 0
        ? [fluentTextElement("span", String(decisionCount), "nav-count director-decision-count")]
        : []),
    ] });
    if (active) item.setAttribute("aria-current", "page");
    appNavigation.append(item);
  }
  const packsHeading = document.createElement("div");
  packsHeading.className = "sidebar-header sidebar-section-header";
  const packsActions = document.createElement("div");
  packsActions.className = "sidebar-header-actions";
  const openPack = button("", () => openWorkspacePicker("library"), {
    className: "button icon-button sidebar-action-button workspace-section-action",
    ariaLabel: "Open or import Pack",
    iconName: "folder",
    appearance: "transparent",
    disabled: packBusy || isWorkspaceBusy(),
  });
  openPack.id = "open-pack-sidebar-button";
  const addPack = button("", startNewPackFromSidebar, {
    className: "button icon-button sidebar-action-button",
    ariaLabel: "New Pack",
    iconName: "add",
    appearance: "transparent",
    disabled: packBusy || isWorkspaceBusy(),
  });
  addPack.id = "new-pack-sidebar-button";
  packsActions.append(openPack, addPack);
  const packsList = document.createElement("div");
  packsList.className = "sidebar-pack-list";
  packsList.setAttribute("role", "group");
  packsList.setAttribute("aria-label", "Packs");
  const packsToggle = button("Packs", () => {}, {
    className: "sidebar-section-toggle",
    ariaLabel: "Packs",
    appearance: "transparent",
  });
  packsToggle.id = "toggle-packs-section";
  bindTreeGroup(packsToggle, packsList, "packs");
  updateFluentButton(packsToggle, { children: [
    fluentIconContainerElement("pack", "sidebar-section-type-icon"),
    fluentTextElement("span", "Packs", "nav-label"),
  ] });
  packsToggle.setAttribute("aria-controls", packsList.id = "sidebar-pack-flyout");
  packsToggle.setAttribute("aria-expanded", "true");
  packsToggle.addEventListener("click", () => {
    if (!projectsPanelCollapsed) return;
    packsList.hidden = false;
    const open = packsList.classList.toggle("flyout-open");
    packsToggle.setAttribute("aria-expanded", String(open));
    void setRendererOverlayOpen(packsToggle, open);
  });
  packsHeading.append(packsToggle, packsActions);
  const packRows = sidebarPackRows();
  for (const row of packRows) {
    const group = document.createElement("div");
    group.className = "nav-group sidebar-pack-row";
    const rowControl = document.createElement("div");
    rowControl.className = "project-nav-heading pack-nav-heading";
    const open = button(row.name, () => { void openSidebarPack(row); }, {
      className: `project-nav-title-button${activeSidebarPackKey() === row.key ? " active" : ""}`,
      ariaLabel: `Open ${row.name}`,
    });
    open.setAttribute("data-sidebar-focus-key", `${row.key}:open`);
    updateFluentButton(open, { children: [
      fluentIconContainerElement("pack", "nav-icon"),
      fluentTextElement("span", row.name, "project-nav-title"),
    ] });
    if (activeSidebarPackKey() === row.key) open.setAttribute("aria-current", "page");
    rowControl.append(open);
    const navigationError = packSidebarNavigationErrors.get(row.key);
    if (navigationError) {
      const error = document.createElement("div");
      error.className = "sidebar-inventory-error";
      error.append(textElement("p", navigationError, "sidebar-empty"), button("Retry", () => {
        void openSidebarPack(row);
      }));
      packsList.append(error);
    }
    group.append(rowControl);
    packsList.append(group);
  }
  const appendPackError = (message: string, retry: () => void): void => {
    const error = document.createElement("div");
    error.className = "sidebar-inventory-error";
    error.append(textElement("p", message, "sidebar-empty"), button("Retry", retry));
    packsList.append(error);
  };
  if (libraryConversationError) appendPackError(libraryConversationError, () => {
    libraryConversationLoading = true;
    libraryConversationError = "";
    renderSidebar();
    void refreshPackWorkspaceInventory();
  });
  if (libraryIconError) appendPackError(libraryIconError, () => {
    libraryIconLoading = true;
    libraryIconError = "";
    renderSidebar();
    void refreshPackIconInventory();
  });
  if (libraryAcceptedError) appendPackError(libraryAcceptedError, () => {
    libraryAcceptedLoading = true;
    libraryAcceptedError = "";
    renderSidebar();
    void refreshAcceptedPackInventory();
  });
  if ((libraryConversationLoading || libraryIconLoading || libraryAcceptedLoading) && packRows.length === 0) {
    packsList.append(textElement("p", "Loading Packs…", "sidebar-empty"));
  } else if (!packRows.length && !libraryConversationLoading && !libraryIconLoading &&
      !libraryAcceptedLoading && !libraryConversationError && !libraryIconError &&
      !libraryAcceptedError) {
    packsList.append(textElement("p", "No Packs yet.", "sidebar-empty"));
  }
  sidebar.append(appNavigation, packsHeading, packsList);

  const heading = document.createElement("div");
  heading.className = "sidebar-header";
  const headingActions = document.createElement("div");
  headingActions.className = "sidebar-header-actions";
  const openProjectAction = button("", () => openWorkspacePicker("projects"), {
    className: "button icon-button sidebar-action-button workspace-section-action",
    ariaLabel: "Open or import Project",
    iconName: "folder",
    appearance: "transparent",
  });
  openProjectAction.id = "open-project-sidebar-button";
  const addProject = button("", openNewProject, {
    className: "button icon-button sidebar-action-button",
    ariaLabel: "New project",
    iconName: "add",
    appearance: "transparent"
  });
  addProject.id = "new-project-button";
  headingActions.append(openProjectAction, addProject);
  const projectList = document.createElement("div");
  projectList.className = "sidebar-project-list";
  projectList.setAttribute("role", "group");
  projectList.setAttribute("aria-label", "Projects");
  const sectionToggle = button("Projects", () => {}, {
    className: "sidebar-section-toggle", ariaLabel: "Projects", appearance: "transparent"
  });
  sectionToggle.id = "toggle-projects-section";
  bindTreeGroup(sectionToggle, projectList, "projects");
  updateFluentButton(sectionToggle, { children: [
    fluentIconContainerElement("monitor", "sidebar-section-type-icon"),
    fluentTextElement("span", "Projects", "nav-label"),
  ] });
  sectionToggle.setAttribute("aria-controls", projectList.id = "sidebar-project-flyout");
  sectionToggle.setAttribute("aria-expanded", "true");
  sectionToggle.addEventListener("click", () => {
    if (!projectsPanelCollapsed) return;
    projectList.hidden = false;
    const open = projectList.classList.toggle("flyout-open");
    sectionToggle.setAttribute("aria-expanded", String(open));
    void setRendererOverlayOpen(sectionToggle, open);
  });
  heading.append(sectionToggle, headingActions);
  sidebar.append(heading);
  sidebar.append(projectList);
  const entries = recentProjects.filter(entry => !isActiveProjectPath(entry.projectFilePath));
  for (const entry of entries) projectList.append(recentProjectTreeRow(entry));
  if (recentProjectsLoading || recentProjectsError) projectList.append(textElement("p",
    recentProjectsLoading ? "Loading projects…" : recentProjectsError!, "sidebar-empty"));
  if (!project) {
    if (!recentProjects.length && !recentProjectsLoading) projectList.append(textElement("p", "No projects yet.", "sidebar-empty"));
    renderSettingsFooter();
    return;
  }
  const currentProject = project;

  const navIconNames = {
    project: "chat",
    references: "link",
    browser: "globe",
    edition: "edit"
  } as const;
  const navButton = (
    label: string,
    target: View,
    icon: keyof typeof navIconNames
  ): HTMLButtonElement => {
    const active = view.kind === target.kind &&
      (target.kind !== "edition" || (view.kind === "edition" && view.id === target.id));
    const element = button(label, () => {
      openCanvas(
        target.kind === "edition" ? "edition" : target.kind,
        target.kind === "edition" ? target.id : undefined,
        undefined,
        undefined,
        target.kind === "edition" ? `nav-edition-${target.id}` : `nav-${target.kind}`
      );
    }, {
      className: `nav-item${active ? " active" : ""}`,
      ariaLabel: label
    });
    const navigationId = target.kind === "edition" ? `nav-edition-${target.id}` : `nav-${target.kind}`;
    const children = [
      fluentIconContainerElement(navIconNames[icon], "nav-icon"),
      fluentTextElement("span", label, "nav-label")
    ];
    if (target.kind === "references") {
      children.push(fluentTextElement("span", String(currentProject.references.length), "nav-count"));
      updateFluentButton(element, { children });
      element.setAttribute("aria-label", `${label}, ${currentProject.references.length}`);
    } else {
      updateFluentButton(element, { children });
    }
    element.id = navigationId;
    if (active) {
      element.setAttribute("aria-current", "page");
    }
    return element;
  };

  const primary = document.createElement("div");
  primary.className = "nav-group";
  primary.setAttribute("role", "group");
  const projectName = currentProject.name || "Untitled project";
  primary.setAttribute("aria-label", projectName);
  primary.id = "project-nav-group";
  if (activeProjectFilePath) primary.setAttribute("data-project-path", activeProjectFilePath);
  const projectHeading = document.createElement("div");
  projectHeading.className = "project-nav-heading";
  const projectChildren = document.createElement("div");
  projectChildren.className = "project-tree-children";
  projectChildren.id = "project-children";
  projectChildren.setAttribute("role", "group");
  projectChildren.setAttribute("aria-label", `${projectName} items`);
  const projectToggle = button("", () => {}, {
    className: "button icon-button sidebar-action-button project-tree-toggle",
    ariaLabel: `Expand or collapse ${projectName}`,
    iconName: "chevron-down",
    appearance: "transparent"
  });
  projectToggle.id = "toggle-project-tree";
  bindTreeGroup(projectToggle, projectChildren, `${currentProject.id}:project`);
  const projectTitleActive = !homeSelected && !packScreen && view.kind === "project";
  const projectOwnsWorkspace = !homeSelected && !packScreen;
  const projectTitle = button(projectName, openProjectOverview, {
    className: `project-nav-title-button${projectOwnsWorkspace ? " active" : ""}`,
    ariaLabel: `Open ${projectName} overview`
  });
  projectTitle.id = "nav-project-overview";
  projectTitle.setAttribute("data-sidebar-focus-key", `project:${activeProjectFilePath ?? currentProject.id}:open`);
  updateFluentButton(projectTitle, {
    children: [fluentTextElement("span", projectName, "project-nav-title")]
  });
  if (projectTitleActive) projectTitle.setAttribute("aria-current", "page");
  const projectFolder = document.createElement("span");
  projectFolder.className = "nav-icon project-folder-icon active";
  projectFolder.setAttribute("aria-hidden", "true");
  projectFolder.append(fluentIcon("folder"));
  const addEditionButton = button("", addEdition, {
    className: "button icon-button sidebar-action-button",
    ariaLabel: "Add edition",
    iconName: "add",
    appearance: "transparent",
    disabled: isWorkspaceBusy()
  });
  addEditionButton.id = "add-edition-nav";
  const addReference = button("", () => {
    openCanvas("references", undefined, undefined, undefined, "add-reference-nav");
    focusReferenceInput();
  }, {
    className: "button icon-button sidebar-action-button",
    ariaLabel: "Add reference",
    iconName: "add",
    appearance: "transparent",
    disabled: isWorkspaceBusy()
  });
  addReference.id = "add-reference-nav";
  projectHeading.append(projectToggle, projectFolder, projectTitle);
  const projectChatRow = navButton(`${projectName} chat`, { kind: "project" }, "project");
  projectChatRow.id = "nav-project-chat";
  projectChatRow.addEventListener("click", () => { void selectProjectParentConversation(); });
  const projectChat = document.createElement("div");
  projectChat.className = "project-chat";
  projectChat.append(projectChatRow);
  projectChildren.append(projectChat);
  const taskList = document.createElement("div");
  taskList.className = "conversation-children project-task-list";
  taskList.setAttribute("role", "group");
  taskList.setAttribute("aria-label", `${projectName} agent tasks`);
  const records = projectConversationRecords();
  for (const task of records.filter((record) => record.kind === "agent-task")) {
    const row = button("", () => { void selectProjectConversation(task); }, {
      className: `nav-item conversation-child${
        selectedProjectConversation?.id === task.id ? " active" : ""
      }`,
      ariaLabel: `Open ${task.label}, ${conversationTaskStatusLabel(task)}`,
    });
    updateFluentButton(row, { children: [
      fluentIconContainerElement("chat", "nav-icon"),
      fluentTextElement("span", task.label, "nav-label"),
      fluentTextElement(
        "span",
        conversationTaskStatusLabel(task),
        `conversation-status status-${conversationTaskStatusClass(task)}`,
      ),
    ] });
    taskList.append(row);
  }
  const projectErrors = conversationRecordErrors.filter((error) =>
    error.ownerType === "project" &&
    error.projectFilePath === activeProjectFilePath);
  if (projectErrors.length) {
    const errors = document.createElement("div");
    errors.className = "sidebar-conversation-errors";
    renderConversationErrors(errors, projectErrors);
    taskList.append(errors);
  } else if (conversationRecordsLoading && records.length === 0) {
    taskList.append(textElement("p", "Loading Project tasks…", "sidebar-empty"));
  }
  projectChat.append(taskList);
  const references = document.createElement("div");
  references.className = "project-references";
  const referenceRow = document.createElement("div");
  referenceRow.className = "project-nav-row project-reference-group";
  const referenceList = document.createElement("div");
  referenceList.className = "project-reference-list";
  referenceList.setAttribute("role", "group");
  referenceList.setAttribute("aria-label", "Project references");
  const referenceToggle = button("", () => {}, { className: "button icon-button sidebar-action-button", ariaLabel: "Expand or collapse References", appearance: "transparent" });
  referenceToggle.id = "toggle-references-tree";
  bindTreeGroup(referenceToggle, referenceList, `${currentProject.id}:references`, currentProject.references.length <= 5);
  const referenceNav = navButton("References", { kind: "references" }, "references");
  explainTreeLabel(referenceNav, "References", "Files and links that give Copilot context. Your originals stay unchanged.");
  referenceRow.append(referenceNav, referenceToggle, addReference);
  references.append(referenceRow);
  for (const reference of currentProject.references) {
    const item = button(reference.title || reference.uri, () => {
      openCanvas("references");
    }, { className: "nav-item", ariaLabel: reference.title || reference.uri });
    updateFluentButton(item, { children: [fluentIconContainerElement("link", "nav-icon"),
      fluentTextElement("span", reference.title || reference.uri, "nav-label")] });
    referenceList.append(item);
  }
  references.append(referenceList);
  projectChildren.append(references);

  const editions = document.createElement("div");
  editions.className = "project-editions";
  const editionList = document.createElement("div");
  editionList.className = "project-edition-list";
  editionList.setAttribute("role", "group");
  editionList.setAttribute("aria-label", "Project editions");
  const editionRow = document.createElement("div");
  editionRow.className = "project-nav-row";
  const editionToggle = button("", () => {}, {
    className: "sidebar-section-toggle project-editions-heading nav-item",
    ariaLabel: "Editions",
    appearance: "transparent",
  });
  updateFluentButton(editionToggle, {
    children: [fluentTextElement("span", "Editions", "nav-label")],
  });
  editionToggle.id = "toggle-editions-tree";
  bindTreeGroup(editionToggle, editionList, `${currentProject.id}:editions`);
  explainTreeLabel(editionToggle, "Editions", "Versions of the demo story for different audiences or lengths. Each edition has its own story.");
  editionRow.append(editionToggle, addEditionButton);
  editions.append(editionRow);
  for (const edition of project.editions) {
    editionList.append(navButton(
      getMentionDisplayLabel("edition", edition.id) ?? edition.name,
      { kind: "edition", id: edition.id },
      "edition"
    ));
  }
  if (project.editions.length === 0) {
    editionList.append(textElement("p", "No editions yet.", "sidebar-empty"));
  }
  editions.append(editionList);
  projectChildren.append(editions);
  primary.append(projectHeading, projectChildren);
  bindProjectTreeKeyboard(primary);
  if (activeProjectFilePath && recentProjects.some(entry => isActiveProjectPath(entry.projectFilePath))) {
    const activePath = activeProjectFilePath;
    const menu = fluentDocumentMenu(`Actions for ${projectName}`, [{
      label: "Remove from list",
      iconName: "delete",
      onClick: () => removeRecentProject(activePath),
    }]);
    menu.classList.add("project-row-menu");
    projectHeading.append(menu);
    bindFluentDocumentMenu(projectHeading, menu);
  }
  const activeIndex = recentProjects.findIndex(entry => isActiveProjectPath(entry.projectFilePath));
  projectList.insertBefore(primary, activeIndex < 0 ? projectList.firstChild : projectList.children[activeIndex] ?? null);
  renderSettingsFooter();
}

function getPackDemoTarget(): PackDemoTarget | null {
  if (!project) return null;
  const activeView = view;
  const edition = activeView.kind === "edition"
    ? project.editions.find(item => item.id === activeView.id) : undefined;
  const blockedReason = !activeProjectFilePath ? "Open a saved Demo project first."
    : !edition ? "Open an edition in the active Demo first."
    : projectConflict ? "Resolve the project save conflict first."
    : projectAutosaveState.status === "error" ? projectAutosaveState.error || "Save the Demo project first."
    : saving || autosaveQueued > 0 || projectAutosaveState.pending || projectAutosaveState.status === "saving"
      ? "Wait for the Demo project save to finish."
    : isDirty() ? "Save the Demo project first."
    : !version ? "The saved Demo version is not available." : null;
  return {
    projectId: project.id, projectName: project.name, projectVersion: version,
    editionId: edition?.id ?? "", editionName: edition?.name ?? "",
    canSave: blockedReason === null, blockedReason,
    cues: edition?.story.cues.map((cue, index) => ({
      id: cue.id, label: cue.narration.trim().replace(/\s+/gu, " ").slice(0, 100) || `Cue ${index + 1}`,
      componentRef: cue.componentRef ?? null
    })) ?? []
  };
}

async function addPackToDemo(
  expectedProjectId: string, editionId: string, cueId: string,
  componentRef: PackComponentRef, expectedProjectVersion: string
): Promise<void> {
  const target = getPackDemoTarget();
  if (!target?.canSave || target.projectId !== expectedProjectId ||
      target.editionId !== editionId || target.projectVersion !== expectedProjectVersion) {
    throw new Error(target?.blockedReason ?? "The active Demo or edition changed. Select it again.");
  }
  const edition = findEdition(editionId);
  const cue = edition.story.cues.find(item => item.id === cueId);
  if (!cue) throw new Error("The selected Demo cue no longer exists.");
  if (cue.componentRef) throw new Error("This cue already has a Pack reference.");
  cue.componentRef = { ...componentRef };
  changed(edition, true);
  await flushProjectEdits();
  const savedCue = savedProject?.id === expectedProjectId
    ? savedProject.editions.find(item => item.id === editionId)?.story.cues.find(item => item.id === cueId)
    : undefined;
  if (JSON.stringify(savedCue?.componentRef) !== JSON.stringify(componentRef)) {
    throw new Error("The saved Demo does not match the selected Pack reference.");
  }
}

async function openPackWorkspace(): Promise<void> {
  if (isWorkspaceBusy() || packScreen || packBusy) return;
  await openPackWorkspaceAction();
}

async function openPackWorkspaceAction(): Promise<void> {
  if (isWorkspaceBusy() || packScreen) return;
  if (!(await flushBeforeProjectSwitch())) return;
  await m1dBrowserOpening;
  if (m1dReferenceBrowserState) {
    await closeM1dReferenceBrowser();
    if (m1dReferenceBrowserState) throw new Error("Close the browser before opening the Pack workspace.");
  }
  if (canvasPanelCollapsed) setPanelCollapsed("canvas", false);
  packReturnComposer = {
    value: chatMessageInput.value,
    start: chatMessageInput.selectionStart ?? chatMessageInput.value.length,
    end: chatMessageInput.selectionEnd ?? chatMessageInput.value.length,
    mentions: structuredClone(chatMentions),
  };
  chatMentions.splice(0);
  packChatWorkspaceSnapshot = null;
  packChatState = null;
  packChatReview = null;
  packChatNotice = "";
  packScreen = true;
  const libraryChatGeneration = ++packLibraryChatLoadGeneration;
  chatMessageInput.value = packLandingChatDraft;
  composerValueBeforeInput = packLandingChatDraft;
  void window.demoCreator.getPackLibraryChat().then((state) => {
    if (
      libraryChatGeneration !== packLibraryChatLoadGeneration ||
      !packScreen || packChatWorkspaceSnapshot || packIntakeState ||
      disposePackCreator?.activeAcceptedPack()
    ) return;
    packLibraryChatState = state;
    chatMessageInput.value = state.draft;
    composerValueBeforeInput = chatMessageInput.value;
    renderChatPanel();
  }).catch((error: unknown) => {
    if (libraryChatGeneration !== packLibraryChatLoadGeneration || !packScreen ||
        packChatWorkspaceSnapshot || packIntakeState ||
        disposePackCreator?.activeAcceptedPack()) return;
    packChatNotice = rendererErrorText(error, "Pack library Chat could not load.");
    renderChatPanel();
  });
  render();
}

async function runPackOperation(action: () => Promise<boolean | void>): Promise<boolean> {
  if (packBusy) return false;
  packBusy = true;
  packNotice = "";
  render();
  let succeeded = false;
  const operation = (async () => {
    try {
      succeeded = await action() !== false;
    } catch (error) {
      packNotice = rendererErrorText(error, "The Pack workspace could not complete the action.");
      disposePackCreator?.showNotice(packNotice, true);
    } finally {
      packBusy = false;
      render();
    }
  })();
  packOperation = operation;
  try { await operation; } finally {
    if (packOperation === operation) packOperation = null;
  }
  return succeeded;
}

async function closePackWorkspace(appExit = false): Promise<boolean> {
  packLibraryChatLoadGeneration += 1;
  let browserCloseHandled = false;
  if (packIntakeStartPromise) {
    await packIntakeStartPromise.catch(() => undefined);
  }
  if (packScreen && packExitGuard) {
    if (!await packExitGuard(appExit)) {
      return false;
    }
    browserCloseHandled = appExit;
  }
  if (packChatBusy && !packIntakeRequestActive) {
    throw new Error("Wait for Pack Chat to finish this action before leaving.");
  }
  if (packIntakeRequestActive) await stopPackIntakeRequest();
  if (packChatRequestActive) await stopPackChatRequest();
  if (!cancelVoiceBeforeComposerSwitch()) return false;
  if (!browserCloseHandled) {
    await flushPackChatDraft();
    await m1dBrowserOpening;
    if (m1dReferenceBrowserState) {
      await closeM1dReferenceBrowser();
      if (m1dReferenceBrowserState) throw new Error("Close the browser before leaving the Pack workspace.");
    }
  }
  const workspaceSnapshot = packChatWorkspaceSnapshot;
  if (workspaceSnapshot && "kind" in workspaceSnapshot) {
    const owner = await window.demoCreator.packWorkspace.owner();
    if (owner.workspaceId !== workspaceSnapshot.workspaceId ||
        owner.revision !== workspaceSnapshot.revision) {
      throw new Error("The Pack workspace owner changed.");
    }
    if (!await window.demoCreator.closePackIconCollection(iconWorkspaceBinding(workspaceSnapshot))) {
      throw new Error("The Pack workspace owner changed.");
    }
  } else {
    if (!packIntakeState) {
      const snapshot = await window.demoCreator.getPackWorkspace();
      const owner = snapshot ? await window.demoCreator.packWorkspace.owner() : null;
      if (snapshot && (!owner || owner.workspaceId !== snapshot.workspaceId ||
          owner.revision !== snapshot.revision)) {
        throw new Error("The Pack workspace owner changed.");
      }
      const closed = await window.demoCreator.packWorkspace.close(owner);
      if (!closed) throw new Error("The Pack workspace owner changed.");
    }
  }
  if (packIntakeState) {
    await window.demoCreator.cancelPackIntake(packIntakeState.intakeId);
    packIntakeState = null;
    packIntakeReview = null;
    packIntakeRequestActive = false;
    packIntakeRequestId = null;
  }
  disposePackCreator?.();
  disposePackCreator = null;
  packCreatorHost = null;
  setPackWorkspaceNotice(null);
  packEditorPanel = null;
  packReferencePanel = null;
  packReferenceGeneration++;
  packView = "editor";
  packComponentName = null;
  packSnapshot = null;
  packOwner = null;
  packReferences = [];
  if (packChatDraftSaveTimer !== null) {
    window.clearTimeout(packChatDraftSaveTimer);
    packChatDraftSaveTimer = null;
  }
  if (packReturnComposer) {
    chatMessageInput.value = packReturnComposer.value;
    composerValueBeforeInput = packReturnComposer.value;
    const start = Math.min(packReturnComposer.start, packReturnComposer.value.length);
    const end = Math.min(packReturnComposer.end, packReturnComposer.value.length);
    chatMessageInput.setSelectionRange(start, end);
    lastComposerSelection = { start, end };
    chatMentions.splice(0, chatMentions.length, ...packReturnComposer.mentions);
    packReturnComposer = null;
  }
  packChatState = null;
  packChatWorkspaceSnapshot = null;
  packChatWorkspaceId = "";
  packMentionChoices = [];
  packChatReview = null;
  packChatRequestActive = false;
  packChatRequestId = null;
  packChatToolTaskId = null;
  packChatRequestBinding = null;
  clearPackChatActivityState();
  packIntakeStartPromise = null;
  packChoiceResolutionInFlight = false;
  packChoiceActiveRequestId = null;
  packChoiceFocusId = null;
  packLibraryChatState = null;
  packLibraryChatReview = null;
  packLibraryChatRequestActive = false;
  packLibraryChatRequestId = null;
  packLandingChatDraft = "";
  packScreen = false;
  return true;
}

async function flushPackChatDraft(): Promise<void> {
  if (packChatDraftSaveTimer !== null) {
    window.clearTimeout(packChatDraftSaveTimer);
    packChatDraftSaveTimer = null;
  }
  await packChatDraftSaveOperation;
  while (true) {
    const generation = packChatDraftGeneration;
    const draft = chatMessageInput.value;
    const intake = packIntakeState && !packChatWorkspaceSnapshot ? packIntakeState : null;
    const snapshot = packChatWorkspaceSnapshot;
    const state = intake
      ? await window.demoCreator.savePackIntakeDraft(intake.intakeId, draft)
      : snapshot && packChatState
        ? await window.demoCreator.savePackChatDraft(
            packChatWorkspaceBinding(snapshot), draft,
            typeof currentPackReferences === "function" ? currentPackReferences() : [])
        : null;
    if (!state) return;
    if (generation === packChatDraftGeneration && draft === chatMessageInput.value) {
      if ("intakeId" in state) packIntakeState = state;
      else replacePackChatState(state);
      return;
    }
    if (packChatDraftSaveTimer !== null) {
      window.clearTimeout(packChatDraftSaveTimer);
      packChatDraftSaveTimer = null;
    }
    if ("intakeId" in state) packIntakeState = { ...state, draft: chatMessageInput.value };
    else replacePackChatState({ ...state, draft: chatMessageInput.value });
  }
}

async function savePackIntakeForReturn(intakeId: string): Promise<PackIntakeStateV1> {
  await flushPackChatDraft();
  const generation = packChatDraftGeneration;
  const draft = chatMessageInput.value;
  const saved = await window.demoCreator.savePackIntake(intakeId);
  if (generation !== packChatDraftGeneration || draft !== chatMessageInput.value) {
    packIntakeState = { ...saved, draft: chatMessageInput.value };
    throw new Error("Pack Chat changed during save. Save again before leaving.");
  }
  packIntakeState = saved;
  return saved;
}

async function openPackReference(referenceId: string): Promise<void> {
  if (m1dBrowserOperationPending || m1dBrowserOpening || m1dDialogs.busy) {
    throw new Error("Wait for the current browser operation to finish.");
  }
  m1dBrowserPaneOpen = true;
  m1dBrowserTabActive = true;
  if (canvasPanelCollapsed) setPanelCollapsed("canvas", false);
  const existingBrowserId = m1dReferenceBrowserState?.browserId;
  m1dBrowserOperationPending = true;
  m1dBrowserNotice = "Opening the saved Pack page…";
  let finishOpening!: () => void;
  m1dBrowserOpening = new Promise<void>((resolve) => { finishOpening = resolve; });
  let openedId: string | null = null;
  try {
    if (!packOwner || !packChatWorkspaceSnapshot ||
        packOwner.workspaceId !== packChatWorkspaceSnapshot.workspaceId) {
      throw new Error("The Pack workspace owner changed.");
    }
    const openingOwner = packOwner;
    const opened = await window.demoCreator.referenceBrowser.openOwned({
      kind: "pack",
      expectedRevision: openingOwner.revision,
      expectedOwnerGeneration: openingOwner.ownerGeneration
    });
    if (opened.kind === "cleanup-pending") {
      if (m1dReferenceBrowserState?.browserId === opened.browserId) {
        m1dReferenceBrowserState = null;
        clearM1dPageData();
      }
      m1dBrowserCleanup.remember(opened.browserId);
      m1dBrowserNotice = "Browser closed.";
      return;
    }
    openedId = opened.browserId;
    m1dBrowserCleanup.remember(opened.browserId);
    updateM1dCleanupButton();
    if (opened.ownerGeneration !== openingOwner.ownerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    m1dReferenceBrowserState = opened;
    const state = await window.demoCreator.packWorkspace.openReference(referenceId, openingOwner);
    if (state.kind === "cleanup-pending") {
      if (m1dReferenceBrowserState?.browserId === state.browserId) {
        m1dReferenceBrowserState = null;
        clearM1dPageData();
      }
      m1dBrowserCleanup.remember(state.browserId);
      m1dBrowserNotice = "Browser closed.";
      return;
    }
    m1dReferenceBrowserState = state;
    const current = await window.demoCreator.referenceBrowser.stateV3(state.browserId);
    if (current.kind !== "ready" || current.ownerGeneration !== state.ownerGeneration ||
        current.ownerGeneration !== openingOwner.ownerGeneration ||
        !packScreen || !packChatWorkspaceSnapshot ||
        packChatWorkspaceSnapshot.workspaceId !== openingOwner.workspaceId ||
        packChatWorkspaceSnapshot.revision !== openingOwner.revision ||
        !packOwner || packOwner.workspaceId !== openingOwner.workspaceId ||
        packOwner.revision !== openingOwner.revision ||
        packOwner.ownerGeneration !== openingOwner.ownerGeneration ||
        m1dReferenceBrowserState?.browserId !== state.browserId) {
      throw new Error("The Pack workspace changed while the browser was opening.");
    }
    m1dReferenceBrowserState = current;
    m1dBrowserCleanup.activate(state.browserId);
    m1dReferenceId = null;
    m1dAddressValue = current.address ?? "";
    clearM1dPageData();
    m1dBrowserNotice = navigationNotice(current) ?? "Browser opened.";
  } catch (error) {
    if (openedId && openedId !== existingBrowserId && m1dReferenceBrowserState?.browserId === openedId) {
      m1dReferenceBrowserState = null;
      try {
        m1dBrowserCleanup.complete(openedId, await window.demoCreator.referenceBrowser.close(openedId));
      } catch {
        m1dOpeningClosePending.add(openedId);
      }
    }
    throw error;
  } finally {
    m1dBrowserOperationPending = false;
    finishOpening();
    m1dBrowserOpening = null;
    updateM1dCleanupButton();
  }
}

async function openPackCreatorReference(referenceId: string): Promise<void> {
  const hadPaneOpen = m1dBrowserPaneOpen;
  const hadTabActive = m1dBrowserTabActive;
  const existingBrowserId = m1dReferenceBrowserState?.browserId;
  const selectionSequence = canvasTabSelectionSequence;
  try {
    await openPackReference(referenceId);
  } catch (error) {
    // Keep the Pack editor in view so its error notice is visible, unless a browser now exists or the user chose a tab.
    if (m1dBrowserPaneOpen && m1dBrowserTabActive && !m1dBrowserOpening &&
        canvasTabSelectionSequence === selectionSequence &&
        m1dReferenceBrowserState?.browserId === existingBrowserId) {
      m1dBrowserPaneOpen = hadPaneOpen;
      m1dBrowserTabActive = hadTabActive;
    }
    packNotice = rendererErrorText(error, "The Pack source site could not open.");
    disposePackCreator?.showNotice(packNotice, true);
    throw error;
  } finally {
    render();
  }
}

function packChatWorkspaceBinding(
  snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2,
): PackWorkspaceBindingV1 {
  if ("kind" in snapshot) {
    return iconWorkspaceBinding(snapshot);
  }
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

async function refreshPackMentionChoices(
  binding: PackWorkspaceBindingV1,
  generation: number,
): Promise<void> {
  if (!packScreen || !packChatWorkspaceSnapshot ||
      "kind" in packChatWorkspaceSnapshot ||
      packChatWorkspaceBinding(packChatWorkspaceSnapshot).workspaceId !== binding.workspaceId) {
    packMentionChoices = [];
    packMentionChoicesLoaded = false;
    return;
  }
  packMentionChoices = [];
  packMentionChoicesLoaded = false;
  try {
    const choices = await window.demoCreator.listPackDependencies("");
    if (!packScreen || generation !== packReferenceGeneration ||
        !packChatWorkspaceSnapshot || "kind" in packChatWorkspaceSnapshot ||
        JSON.stringify(packChatWorkspaceBinding(packChatWorkspaceSnapshot)) !==
          JSON.stringify(binding)) return;
    packMentionChoices = choices;
    packMentionChoicesLoaded = true;
    renderChatMentionPicker();
    renderMentionTokens();
    renderChatPanel();
  } catch (error) {
    if (!packScreen || generation !== packReferenceGeneration ||
        !packChatWorkspaceSnapshot || "kind" in packChatWorkspaceSnapshot ||
        packChatWorkspaceBinding(packChatWorkspaceSnapshot).workspaceId !== binding.workspaceId) return;
    packMentionChoices = [];
    packMentionChoicesLoaded = true;
    packChatNotice = rendererErrorText(error, "Accepted icon Packs could not be loaded.");
    renderChatPanel();
  }
}

function restorePackDraftReferences(state: PackChatStateV1): void {
  for (let index = chatMentions.length - 1; index >= 0; index--) {
    if (chatMentions[index]!.kind === "pack") chatMentions.splice(index, 1);
  }
  for (const reference of state.packReferences ?? []) {
    chatMentions.push({
      kind: "pack",
      packId: reference.packId,
      version: reference.version,
      contentHash: reference.contentHash,
      packName: reference.name,
      label: reference.label,
      start: reference.start,
      end: reference.end,
    });
  }
  renderMentionTokens();
}

function iconWorkspaceBinding(
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
): PackWorkspaceBindingV1 {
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

async function updatePackWorkspace(snapshot: PackWorkspaceSnapshotV1 | null): Promise<void> {
  const generation = ++packReferenceGeneration;
  packSnapshot = snapshot;
  packOwner = null;
  packReferences = [];
  if (!snapshot) {
    packView = "editor";
    packChatWorkspaceSnapshot = null;
    packChatState = null;
    packChatWorkspaceId = "";
    packChatReview = null;
    packChatToolStatus = null;
    packChatToolTaskId = null;
    if (packScreen) render();
    return;
  }
  if (packIntakeState) {
    packIntakeState = null;
    packIntakeReview = null;
    packIntakeRequestActive = false;
    packIntakeRequestId = null;
  }
  if (typeof synchronizePackChoiceWorkspaceHandoff === "function") {
    synchronizePackChoiceWorkspaceHandoff(snapshot);
  }
  if (packChatWorkspaceId !== snapshot.workspaceId) {
    packChatToolStatus = null;
    packChatToolTaskId = null;
    packChatWorkspaceSnapshot = snapshot;
    packChatState = null;
    packChatWorkspaceId = "";
    packChatReview = null;
  } else {
    packChatWorkspaceSnapshot = snapshot;
  }
  try {
    const owner = await window.demoCreator.packWorkspace.owner();
    if (owner.workspaceId !== snapshot.workspaceId || owner.revision !== snapshot.revision) {
      throw new Error("The Pack workspace owner changed.");
    }
    const references = await window.demoCreator.packWorkspace.references(owner);
    const currentOwner = await window.demoCreator.packWorkspace.owner();
    if (currentOwner.workspaceId !== owner.workspaceId ||
        currentOwner.revision !== owner.revision ||
        currentOwner.ownerGeneration !== owner.ownerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    if (generation !== packReferenceGeneration || !packScreen) return;
    packOwner = owner;
    packSnapshot = snapshot;
    packChatWorkspaceSnapshot = snapshot;
    packReferences = references;
    if (packChatWorkspaceId !== snapshot.workspaceId || !packChatState) {
      packChatState = null;
      packChatWorkspaceId = "";
      const state = await window.demoCreator.loadPackChat(packChatWorkspaceBinding(snapshot));
      if (generation !== packReferenceGeneration || !packScreen) return;
      packChatState = state;
      packChatWorkspaceId = snapshot.workspaceId;
      packChatReview = null;
      if (typeof restorePackDraftReferences === "function") restorePackDraftReferences(state);
      chatMessageInput.value = packChatState.draft;
      composerValueBeforeInput = packChatState.draft;
      resizeChatComposer();
    }
    if (typeof refreshPackMentionChoices === "function") {
      void refreshPackMentionChoices(packChatWorkspaceBinding(snapshot), generation);
    }
  } catch (error) {
    if (generation !== packReferenceGeneration || !packScreen) return;
    packNotice = rendererErrorText(error, "The references could not be loaded.");
    disposePackCreator?.showNotice(packNotice, true);
  }
  if (packScreen) render();
  if (typeof showBuiltPackCanvas === "function") showBuiltPackCanvas(snapshot);
}

async function updateIconPackChat(
  snapshot: PackIconCollectionWorkspaceSnapshotV2 | null,
): Promise<void> {
  const generation = ++packReferenceGeneration;
  if (!snapshot) {
    if (packChatWorkspaceSnapshot && "kind" in packChatWorkspaceSnapshot) {
      packChatWorkspaceSnapshot = null;
      packChatState = null;
      packChatWorkspaceId = "";
      packChatReview = null;
      packChatToolStatus = null;
      packChatToolTaskId = null;
    }
    if (packScreen) render();
    return;
  }
  if (packIntakeState) {
    packIntakeState = null;
    packIntakeReview = null;
    packIntakeRequestActive = false;
    packIntakeRequestId = null;
  }
  if (typeof synchronizePackChoiceWorkspaceHandoff === "function") {
    synchronizePackChoiceWorkspaceHandoff(snapshot);
  }
  packChatWorkspaceSnapshot = snapshot;
  if (packChatToolStatus && packChatToolStatus.workspaceId !== snapshot.workspaceId) {
    packChatToolStatus = null;
    packChatToolTaskId = null;
  }
  packSnapshot = null;
  packOwner = null;
  packReferences = [];
  try {
    const owner = await window.demoCreator.packWorkspace.owner();
    if (owner.workspaceId !== snapshot.workspaceId || owner.revision !== snapshot.revision) {
      throw new Error("The Pack workspace owner changed.");
    }
    if (generation !== packReferenceGeneration || !packScreen ||
        packChatWorkspaceSnapshot?.workspaceId !== snapshot.workspaceId) return;
    packOwner = owner;
    const references = await window.demoCreator.packWorkspace.references(owner);
    if (generation !== packReferenceGeneration || !packScreen ||
        packChatWorkspaceSnapshot?.workspaceId !== snapshot.workspaceId) return;
    packReferences = references;
    if (packChatWorkspaceId !== snapshot.workspaceId || !packChatState) {
      packChatState = null;
      packChatWorkspaceId = "";
      const state = await window.demoCreator.loadPackChat(packChatWorkspaceBinding(snapshot));
      if (generation !== packReferenceGeneration || !packScreen ||
          packChatWorkspaceSnapshot?.workspaceId !== snapshot.workspaceId) return;
      packChatState = state;
      packChatWorkspaceId = snapshot.workspaceId;
      packChatReview = null;
      chatMessageInput.value = state.draft;
      composerValueBeforeInput = state.draft;
      resizeChatComposer();
    }
  } catch (error) {
    if (generation !== packReferenceGeneration || !packScreen) return;
    const message = rendererErrorText(error, "");
    if (message.endsWith("The Pack workspace owner changed.")) return;
    packNotice = message || "Pack Chat could not load this icon draft.";
    disposePackCreator?.showNotice(packNotice, true);
  }
  if (packScreen) render();
  if (typeof showBuiltPackCanvas === "function") showBuiltPackCanvas(snapshot);
}

function renderPackReferencePanel(page: HTMLElement): void {
  page.replaceChildren();
  const heading = document.createElement("div");
  heading.className = "pack-reference-heading";
  heading.append(textElement("h2", "Sources and evidence"));
  page.append(heading);
  if (packNotice) {
    const notice = textElement("p", packNotice);
    notice.setAttribute("role", "status");
    page.append(notice);
  }
  const workspaceSnapshot = packSnapshot ?? packChatWorkspaceSnapshot;
  if (workspaceSnapshot && !packOwner) {
    page.append(button("Refresh references", () => {
      if (packSnapshot) void updatePackWorkspace(packSnapshot);
      else if (packChatWorkspaceSnapshot && "kind" in packChatWorkspaceSnapshot) {
        void updateIconPackChat(packChatWorkspaceSnapshot);
      }
    }));
  }
  if (!workspaceSnapshot) {
    const intake = packIntakeState;
    if (intake) {
      const references = makeSection("References");
      references.append(textElement("p", "Add reference URLs to Pack Chat as you define the Pack."));
      if (!intake.scope.references.length) references.append(textElement("p", "No references yet."));
      for (const url of intake.scope.references) {
        const row = document.createElement("div");
        row.className = "reference-row";
        row.append(textElement("span", url), textElement("span", "Added"));
        references.append(row);
      }
      page.append(references);
    } else {
      page.append(textElement("p", "Open a Pack workspace to manage references."));
    }
  } else {
    const selectedEvidence = packSnapshot?.selectedEvidence ?? [];
    if (!selectedEvidence.length) {
      page.append(textElement("p",
        "No Pack evidence is saved. Capture and save a reference page to add evidence.",
        "pack-panel-hint"));
    } else {
      const evidenceSection = makeSection(`Selected evidence (${selectedEvidence.length})`);
      for (const receipt of selectedEvidence) {
        const card = document.createElement("article");
        card.className = "pack-evidence-review-item";
        card.append(
          textElement("strong", `${receipt.representation} evidence`),
          textElement("span", `Review: ${receipt.review}`, "pack-muted"),
          textElement("span", `Captured: ${new Date(receipt.capturedAt).toLocaleString()}`, "pack-muted"),
        );
        const content = document.createElement("div");
        content.className = "pack-evidence-review-content";
        content.append(textElement("span", "Loading evidence…", "pack-muted"));
        card.append(content);
        evidenceSection.append(card);
        void window.demoCreator.readPackEvidence(receipt.evidenceId).then((result) => {
          if (!content.isConnected) return;
          if (result.mimeType.startsWith("image/")) {
            const image = document.createElement("img");
            let binary = "";
            for (let offset = 0; offset < result.bytes.length; offset += 0x8000) {
              binary += String.fromCharCode(...result.bytes.subarray(offset, offset + 0x8000));
            }
            image.src = `data:${result.mimeType};base64,${btoa(binary)}`;
            image.alt = `${receipt.representation} evidence`;
            content.replaceChildren(image);
          } else if (/^(text\/|application\/(json|xml|yaml))/u.test(result.mimeType)) {
            const text = document.createElement("pre");
            text.textContent = new TextDecoder().decode(result.bytes);
            content.replaceChildren(text);
          } else {
            content.replaceChildren(textElement(
              "span",
              `Saved evidence is ${result.mimeType || "an unknown format"}.`,
              "pack-muted",
            ));
          }
        }).catch(() => {
          if (content.isConnected) {
            content.replaceChildren(textElement(
              "span",
              "This saved evidence could not be loaded. Return to the editor and refresh evidence.",
              "pack-notice-warning",
            ));
          }
        });
      }
      page.append(evidenceSection);
    }
    const references = makeSection("References");
    references.append(textElement("p",
      "Add or remove reference URLs in Pack Chat. Accepted changes update this Canvas."));
    references.append(button("Add reference in Pack Chat", () => {
      packChatNotice = "Paste the reference URL in Pack Chat, then send it for review.";
      chatMessageInput.focus();
      renderChatPanel();
    }, { disabled: !packOwner || !packChatWorkspaceSnapshot }));
    if (!packReferences.length) references.append(textElement("p", "No references yet."));
    for (const item of packReferences) {
      const row = document.createElement("div");
      row.className = "reference-row";
      row.append(textElement("span", item.url), textElement("span", "Added"),
        button("Open in browser", () => {
          void runPackOperation(async () => { await openPackReference(item.referenceId); });
        }, { disabled: packBusy || !packOwner }));
      references.append(row);
    }
    page.append(references);
  }
}

function renderContent(): void {
  content.classList.remove("browser-focused");
  if (packScreen) {
    if (!packCreatorHost) {
      packCreatorHost = document.createElement("div");
      packCreatorHost.className = "pack-creator-host";
      const host = document.createElement("div");
      packEditorPanel = host;
      packReferencePanel = document.createElement("div");
      packReferencePanel.className = "page";
      packCreatorHost.append(host, packReferencePanel);
      disposePackCreator = mountPackCreator(host, {
        api: window.demoCreator,
        getPackIntakeState: () => packIntakeState,
        getPackChatState: () => packChatState,
        onPackChatStateChange: (state) => {
          replacePackChatState(state);
          renderChatPanel();
        },
        onPackDestinationOpening: () => {
          packLibraryChatLoadGeneration += 1;
        },
        onAcceptedPackChange: () => {
          renderSidebarPreservingFocus();
          renderChatPanel();
        },
        onPackLibraryChange: (source) => {
          if (source === "component" || source === "all") void refreshPackWorkspaceInventory();
          if (source === "icons" || source === "all") void refreshPackIconInventory();
          if (source === "accepted" || source === "all") void refreshAcceptedPackInventory();
        },
        onOpenPackReferences: () => {
          openPackReferences();
        },
        onComponentSelectionChange: (componentName) => {
          if (packComponentName === componentName) return;
          packComponentName = componentName;
          renderWorkspaceBreadcrumb();
        },
        setWorkspaceNotice: setPackWorkspaceNotice,
        onBeforeCanvasEdit: async () => {
          if (packChatRequestActive) await stopPackChatRequest();
          if (packIntakeRequestActive) await stopPackIntakeRequest();
        },
        onFocusPackChat: (context, submit = false) => {
          packChatNotice = context ??
            "Describe the Pack change in Chat. Review the proposed change before accepting it.";
          if (context) {
            chatMessageInput.value = context;
            composerValueBeforeInput = context;
            queuePackChatDraftSave();
            resizeChatComposer();
            if (submit && !packChatBusy && !packIntakeRequestActive && !packChatRequestActive) {
              if (packChatWorkspaceSnapshot) void preparePackChatMessage(context);
              else void preparePackIntakeMessage(context);
            }
          }
          chatMessageInput.focus();
          if (context) chatMessageInput.setSelectionRange(context.length, context.length);
          renderChatPanel();
        },
        onStartPackIntake: async (kind = "components") => {
          if (packIntakeState && !packChatWorkspaceSnapshot) {
            if (packIntakeState.kind === kind) return packIntakeState;
            await window.demoCreator.cancelPackIntake(packIntakeState.intakeId);
            packIntakeState = null;
            packIntakeReview = null;
          }
          clearInlineBrowserOriginApprovals();
          const state = await window.demoCreator.startPackIntake(`intake-${newId()}`, kind);
          packIntakeState = state;
          packIntakeReview = null;
          packChatNotice = "";
          chatMessageInput.value = state.draft;
          composerValueBeforeInput = state.draft;
          resizeChatComposer();
          disposePackCreator?.refresh();
          renderChatPanel();
          return state;
        },
        onOpenPackIntake: async (intakeId) => {
          clearInlineBrowserOriginApprovals();
          const state = await window.demoCreator.openPackIntake(intakeId);
          packIntakeState = state;
          packIntakeReview = null;
          packChatNotice = "";
          chatMessageInput.value = state.draft;
          composerValueBeforeInput = state.draft;
          resizeChatComposer();
          disposePackCreator?.refresh();
          renderChatPanel();
          return state;
        },
        onSavePackIntake: async (intakeId) => {
          const state = await savePackIntakeForReturn(intakeId);
          packIntakeState = state;
          packIntakeReview = null;
          packChatNotice = "";
          disposePackCreator?.refresh();
          renderChatPanel();
          return state;
        },
        onUpdatePackIntakeScope: async (request: PackIntakeScopeUpdateRequestV1) => {
          const state = await window.demoCreator.updatePackIntakeScope(request);
          packIntakeState = state;
          disposePackCreator?.refresh();
          renderChatPanel();
          return state;
        },
        onCancelPackIntake: async (intakeId) => {
          await window.demoCreator.cancelPackIntake(intakeId);
          if (packIntakeState?.intakeId === intakeId) packIntakeState = null;
          packIntakeReview = null;
          disposePackCreator?.refresh();
          renderChatPanel();
        },
        onAddPackIntakeReference: async (request: PackIntakeReferenceRequestV1) => {
          const state = await window.demoCreator.addPackIntakeReference(request);
          packIntakeState = state;
          disposePackCreator?.refresh();
          renderChatPanel();
          return state;
        },
        onCreatePackIntake: async (request: PackIntakeCreateRequestV1) => {
          await flushPackChatDraft();
          const intake = packIntakeState;
          if (!intake || intake.intakeId !== request.intakeId) {
            throw new Error("The Pack intake changed before creation.");
          }
          packChatBusy = true;
          renderChatPanel();
          let snapshot: PackWorkspaceSnapshotV1 | PackIconCollectionWorkspaceSnapshotV2;
          try {
            snapshot = await window.demoCreator.createPackWorkspaceFromIntake({
              ...request,
              revision: intake.revision,
            });
          } finally {
            packChatBusy = false;
            renderChatPanel();
          }
          packIntakeState = null;
          packIntakeReview = null;
          disposePackCreator?.refresh();
          renderChatPanel();
          if ("kind" in snapshot) void updateIconPackChat(snapshot);
          return snapshot;
        },
        getCopilotState: () => ({
          state: copilotStatusIsError ? "failed" : copilotReady ? "ready" : "unchecked",
          ready: copilotReady,
          message: copilotStatusMessage,
          models: modelChoices,
          ...(copilotAccountIdentity ? { account: copilotAccountIdentity } : {}),
          selectedModelId
        }),
        refreshCopilot: retryCopilotCheck,
        getDemoTarget: getPackDemoTarget,
        onWorkspaceChange: (snapshot) => {
          if (snapshot && "kind" in snapshot) void updateIconPackChat(snapshot);
          else if (snapshot) void updatePackWorkspace(snapshot);
          else void updatePackWorkspace(null);
        },
        beforeCloseWorkspace: async (appExit = false) => {
          await flushPackChatDraft();
          await m1dBrowserOpening;
          if (m1dReferenceBrowserState) await closeM1dReferenceBrowser();
          if (!appExit && m1dReferenceBrowserState) {
            throw new Error("Close the shared browser before closing the Pack workspace.");
          }
        },
        registerExitGuard: (guard) => { packExitGuard = guard; },
        getPackReferences: () => packReferences.map((item) => ({
          referenceId: item.referenceId,
          url: item.url,
        })),
        getPackBrowserId: () => m1dReferenceBrowserState?.browserId ?? null,
        openReference: openPackCreatorReference,
        addPackToDemo
      });
    }
    if (packCreatorHost.parentElement !== content) content.replaceChildren(packCreatorHost);
    if (packEditorPanel) packEditorPanel.hidden = false;
    if (packReferencePanel) {
      packReferencePanel.hidden = true;
    }
    requestAnimationFrame(() => { void layoutM1dReferenceBrowser(); });
    return;
  }
  content.replaceChildren();
  if (chatState && !chatState.activeCanvasInstanceId && !homeSelected) {
    const empty = emptyState("document", "Choose what to work on",
      "Open an edition, project details, or references from Projects. Your chat stays here.");
    empty.append(button("Open project details", () => openCanvas("project"), {
      className: "button button-quiet"
    }));
    content.append(empty);
    return;
  }
  if (isHomeDestination()) {
    if (welcomeSetupOpen) {
      const welcome = document.createElement("div");
      welcome.className = "welcome welcome-setup";
      welcome.append(
        fluentIcon("sparkle", "welcome-icon"),
        textElement("h1", "Create a project"),
        textElement("p", "Describe the demo in Setup Chat. The Canvas will show the project draft.", "welcome-copy"),
      );
      const actions = document.createElement("div");
      actions.className = "welcome-actions";
      actions.append(button("Back to Chief Director", selectHomeDestination, { className: "button button-quiet" }));
      welcome.append(actions);
      content.append(welcome);
      return;
    }
    renderHomeInbox(content);
    return;
  }

  if (view.kind === "project") {
    renderProject();
  } else if (view.kind === "references") {
    renderReferences();
  } else {
    renderEdition(findEdition(view.id));
  }

  function renderHomeInbox(host: HTMLElement): void {
    const page = document.createElement("div");
    page.className = "page director-page";
    const destination = directorNavigation.find((item) => item.id === directorDestination)!;
    if (directorLoadError) {
      const errors = document.createElement("div");
      errors.className = "director-load-error";
      errors.setAttribute("role", "alert");
      errors.append(textElement("p", directorLoadError), button("Retry", () => {
        void refreshDirectorProjection();
      }));
      page.append(errors);
    }
    if (directorLoading && !directorProjection) {
      page.append(textElement("p", "Loading work…", "director-empty"));
    } else if (directorDestination === "chief-director") {
      page.append(renderDirectorWelcome());
    } else {
      const header = document.createElement("header");
      header.className = "director-page-header";
      header.append(
        textElement("h1", destination.label),
        textElement("p", directorDestinationDescription(directorDestination)),
      );
      page.append(header);
      if (directorDestination === "active-work") page.append(renderDirectorActiveWork());
      else if (directorDestination === "decision-inbox") page.append(renderDirectorDecisions());
      else if (directorDestination === "task-board") page.append(renderDirectorBoard());
      else page.append(renderDirectorHierarchy());
    }
    host.append(page);
  }

  function directorDestinationDescription(destination: DirectorDestination): string {
    switch (destination) {
      case "decision-inbox": return "Answer questions and permissions in their owning workspaces.";
      case "task-board": return "See what’s running, what starts next, and what’s finished.";
      case "active-work": return "Open work that needs attention, is running, or finished.";
      default: return "Browse work by its Project or Pack owner.";
    }
  }

  function directorSection(title: string, body: HTMLElement): HTMLElement {
    const section = document.createElement("section");
    section.className = "director-section";
    section.append(textElement("h2", title), body);
    return section;
  }

  function directorRows(rows: DirectorWorkRow[]): HTMLElement {
    const list = document.createElement("div");
    list.className = "director-row-list";
    if (!rows.length) {
      list.classList.add("director-empty-list");
      list.append(textElement("p", "No work in this group.", "director-plain-empty"));
      return list;
    }
    for (const row of rows) {
      const owner = directorOwnerForRow(directorProjection, row);
      const item = button("", () => { void openDirectorWork(row); }, {
        className: "director-work-row",
        ariaLabel: `${owner?.label ?? "Workspace"}: ${directorStateLabel(row.state)}`,
      });
      updateFluentButton(item, { children: [
        fluentIconContainerElement(owner?.kind === "pack" ? "folder" : "document", "nav-icon"),
        fluentTextElement("strong", owner?.label ?? "Workspace", "director-row-owner"),
        fluentTextElement("span", directorStateLabel(row.state), "director-row-status"),
        fluentIconContainerElement("arrow-right", "director-row-icon"),
      ] });
      list.append(item);
    }
    return list;
  }

  function renderDirectorWelcome(): HTMLElement {
    const layout = document.createElement("div");
    layout.className = "director-welcome director-mock-split";

    const targetOptions = buildDirectorTargetOptions(directorProjection);
    // Only an explicit @-reference sets a target hint. The main process Director chooses the owner.
    const targetHint = targetOptions.find((item) => item.key === directorSelectedTargetKey) ?? null;
    const ownerAvailable = targetOptions.some((item) => item.ready);
    const activeDraftKey = targetHint ? targetHint.key : "director:unselected";

    const threadPane = document.createElement("section");
    threadPane.className = "director-pane director-thread-pane";
    const threadHead = document.createElement("header");
    threadHead.className = "director-pane-head";
    const threadTitle = document.createElement("div");
    threadTitle.className = "director-pane-title";
    threadTitle.append(
      fluentIcon("director", "director-title-icon"),
      textElement("h1", "Chief Director"),
    );
    threadHead.append(
      threadTitle,
      textElement("p", "Coordinate work across Projects and Library."),
    );
    const thread = document.createElement("div");
    thread.className = "director-thread";
    const entries = directorTimeline?.entries ?? [];
    if (!entries.length) {
      thread.append(
        directorMessage(
          "Chief Director",
          "",
          directorSummaryText(),
          false,
        ),
      );
    } else {
      for (const entry of entries) {
        thread.append(
          directorMessage(
            "You",
            new Date(entry.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            entry.userMessage,
            true,
          ),
        );
        thread.append(renderDirectorTimelineStatusCard(entry));
      }
    }

    if (directorPreparedSend) {
      thread.append(renderDirectorDisclosureCard(directorPreparedSend));
    }
    const workerCards = renderDirectorWorkerCards();
    if (workerCards) thread.append(workerCards);
    if (directorCreation.prepared) {
      thread.append(renderDirectorCreationDisclosure(directorCreation.prepared));
    }
    if (directorCreation.state) {
      thread.append(renderDirectorCreationState(directorCreation.state));
    }
    if (directorCreationRouteMessage) {
      thread.append(renderA2UISurface("root", [
        { id: "root", component: "Column", children: ["message", "actions"] },
        { id: "message", component: "Text", text: directorCreationRouteMessage },
        { id: "actions", component: "Row", children: ["project", "pack"] },
        { id: "project-label", component: "Text", text: "New Project" },
        { id: "project", component: "Button", child: "project-label", action: {
          functionCall: { "@call": "directorChooseProject", args: {} },
        } },
        { id: "pack-label", component: "Text", text: "New Pack" },
        { id: "pack", component: "Button", child: "pack-label", action: {
          functionCall: { "@call": "directorChoosePack", args: {} },
        } },
      ], {
        ariaLabel: "Choose Director creation type",
        isActionCurrent: () => true,
        onAction: (action) => {
          const kind = action === "directorChooseProject" ? "project" : "pack";
          const message = directorDrafts.get(activeDraftKey).trim();
          if (!message) return;
          void directorCreation.prepare({
            message,
            modelId: selectedModelId,
            mode: directorExecutionMode,
            ownerSelected: ownerAvailable,
            kind,
            ...(directorCreation.state ? { attemptId: directorCreation.state.attemptId } : {}),
          }).then(() => {
            directorCreationRouteMessage = "";
            renderContent();
          }).catch((error: unknown) => {
            directorSendError = rendererErrorText(error, "Setup could not be prepared.");
            renderContent();
          });
        },
      }));
    }

    const composer = document.createElement("form");
    composer.className = "director-composer";
    composer.setAttribute("aria-label", "Chief Director composer");
    const submitPrepare = async () => {
      if (directorSendPending || localVoiceController?.sendBlocked ||
          !copilotReady || !selectedModelId) return;
      const text = directorDrafts.get(activeDraftKey).trim();
      if (!text) return;
      const useCreation = directorUsesCreationRoute(text, ownerAvailable);
      if (useCreation) {
        directorSendPending = true;
        directorSendError = "";
        directorPreparedSend = null;
        renderContent();
        try {
          const modelId = selectedModelId || modelChoices[0]?.id || "";
          const kind = ownerAvailable
            ? directorExplicitCreationKind(text)
            : directorCreationKind(text);
          await directorCreation.prepare({
            message: text,
            modelId,
            mode: directorExecutionMode,
            ownerSelected: ownerAvailable,
            ...(!kind && directorCreationIsInformation(text) ? { route: "information" as const } : {}),
            ...(kind ? { kind } : {}),
            ...(directorCreation.state ? { attemptId: directorCreation.state.attemptId } : {}),
          });
          directorCreationResultMessage = "";
          directorCreationRouteMessage = "";
        } catch (error) {
          directorSendError = error instanceof Error ? error.message : "Could not prepare setup.";
        } finally {
          directorSendPending = false;
          renderContent();
          requestAnimationFrame(() => document.querySelector<HTMLElement>(
            ".director-creation-disclosure button",
          )?.focus());
        }
        return;
      }
      const selectedPackReferenceKeys = [...(
        directorPackReferenceSelections.get(activeDraftKey) ?? []
      )];
      const availablePackReferenceKeys = new Set(libraryAcceptedItems.map((item) =>
        `${item.packId}@${item.version}:${item.contentHash}`));
      const missingPackReference = selectedPackReferenceKeys.find((key) =>
        !availablePackReferenceKeys.has(key));
      if (missingPackReference) {
        setNotice("An accepted Pack reference changed or is unavailable. Select the exact Pack version again.", true);
        return;
      }
      const slashCommand = parsePackSlashCommand(text);
      if (slashCommand) {
        directorDrafts.set(activeDraftKey, "");
        if (slashCommand.command === "allow-all") {
          const enabled = slashCommand.action === "toggle"
            ? !packBrowserAllSitesEnabled
            : slashCommand.action === "on";
          await setPackBrowserAllSitesEnabled(enabled);
        } else {
          directorExecutionMode = slashCommand.mode;
        }
        directorPreparedSend = null;
        renderContent();
        return;
      }
      directorSendPending = true;
      const generation = ++directorPrepareGeneration;
      const recipientKey = activeDraftKey;
      directorSendError = "";
      renderContent();
      try {
        const modelId = selectedModelId || modelChoices[0]?.id || "";
        const prepared = await prepareDirectorComposerMessage(
          (request) => window.demoCreator.prepareDirectorSend(request),
          {
          ...(targetHint?.ready ? { target: targetHint.target } : {}),
          message: directorDrafts.get(activeDraftKey),
          modelId,
          ...(selectedReasoningEffort ? { reasoningEffort: selectedReasoningEffort } : {}),
          mode: directorExecutionMode,
          ...(directorReferenceSelections.get(activeDraftKey)?.size
            ? { referenceIds: [...directorReferenceSelections.get(activeDraftKey)!] }
            : {}),
          ...(directorPackReferenceSelections.get(activeDraftKey)?.size
            ? {
                packReferenceVersions: libraryAcceptedItems
                  .filter((item) => directorPackReferenceSelections.get(activeDraftKey)?.has(
                    `${item.packId}@${item.version}:${item.contentHash}`))
                  .map((item) => ({
                    packId: item.packId,
                    version: item.version,
                    contentHash: item.contentHash,
                    name: item.name ?? item.packId,
                    label: libraryAcceptedItems.filter((other) =>
                      (other.name ?? other.packId) === (item.name ?? item.packId) &&
                      other.version === item.version).length > 1
                      ? `${item.name ?? item.packId} ${item.version} (${item.packId})`
                      : `${item.name ?? item.packId} ${item.version}`,
                  })),
              }
            : {}),
          },
        );
        if (generation !== directorPrepareGeneration ||
            (directorSelectedTargetKey ?? "director:unselected") !== recipientKey) return;
        const nowAvailable = new Set(libraryAcceptedItems.map((item) =>
          `${item.packId}@${item.version}:${item.contentHash}`));
        if (selectedPackReferenceKeys.some((key) => !nowAvailable.has(key))) {
          setNotice("An accepted Pack reference changed while the request was being prepared. Select it again.", true);
          return;
        }
        directorPreparedSend = prepared;
      } catch (error) {
        directorSendError = error instanceof Error ? error.message : "Could not prepare request.";
      } finally {
        directorSendPending = false;
        renderContent();
        requestAnimationFrame(() => directorMessageInput?.focus());
      }
    };
    composer.addEventListener("submit", (event) => {
      event.preventDefault();
      void submitPrepare();
    });
    const recipient = document.createElement("div");
    recipient.className = "director-recipient";
    recipient.append(textElement(
      "span",
      "Chief Director chooses the Project or Pack for your message.",
      "director-to-label",
    ));
    const composerInner = document.createElement("div");
    composerInner.className = "director-composer-inner";
    const textarea = document.createElement("textarea");
    directorMessageInput = textarea;
    directorVoiceDraftKey = activeDraftKey;
    textarea.rows = 2;
    textarea.maxLength = 12000;
    textarea.value = directorDrafts.get(activeDraftKey);
    textarea.disabled = directorSendPending;
    textarea.setAttribute("aria-label", "Message Chief Director");
    textarea.placeholder = "Message Chief Director…";
    textarea.addEventListener("compositionstart", () => {
      directorComposerComposing = true;
    });
    textarea.addEventListener("compositionend", () => {
      directorComposerComposing = false;
    });
    const slashPicker = document.createElement("div");
    slashPicker.className = "director-slash-picker";
    slashPicker.setAttribute("role", "listbox");
    slashPicker.setAttribute("aria-label", "Director commands");
    const renderSlashPicker = () => {
      const suggestions = getPackSlashCommandSuggestions(
        textarea.value,
        packBrowserAllSitesEnabled,
        true,
      );
      slashPicker.replaceChildren(...suggestions.map((suggestion) => {
        const option = button(`${suggestion.command} — ${suggestion.description}`, () => {
          textarea.value = suggestion.command;
          directorDrafts.set(activeDraftKey, textarea.value);
          textarea.focus();
          textarea.setSelectionRange(textarea.value.length, textarea.value.length);
          renderSlashPicker();
        }, { className: "director-slash-option", appearance: "transparent" });
        option.setAttribute("role", "option");
        return option;
      }));
      slashPicker.hidden = suggestions.length === 0;
    };
    const mentionPicker = document.createElement("div");
    mentionPicker.className = "director-slash-picker director-mention-picker";
    mentionPicker.setAttribute("role", "listbox");
    mentionPicker.setAttribute("aria-label", "Director owners");
    const renderMentionPicker = () => {
      const match = /(?:^|\s)@([^\s@]*)$/u.exec(textarea.value);
      const query = match?.[1]?.toLocaleLowerCase() ?? null;
      const suggestions = query === null ? [] : targetOptions.filter((option) =>
        option.ready && option.label.toLocaleLowerCase().includes(query));
      mentionPicker.replaceChildren(...suggestions.slice(0, 8).map((option) => {
        const control = button(option.label, () => {
          const at = textarea.value.lastIndexOf("@");
          textarea.value = `${textarea.value.slice(0, at)}@${option.label} `;
          directorDrafts.set(activeDraftKey, "");
          directorSelectedTargetKey = option.key;
          directorDrafts.set(option.key, textarea.value);
          directorPreparedSend = null;
          textarea.focus();
          renderContent();
        }, { className: "director-slash-option", appearance: "transparent" });
        control.setAttribute("role", "option");
        return control;
      }));
      mentionPicker.hidden = suggestions.length === 0;
    };
    textarea.addEventListener("input", () => {
      directorVoiceDraftRevision += 1;
      directorDrafts.set(activeDraftKey, textarea.value);
      resizeDirectorComposer(textarea);
      renderSlashPicker();
      renderMentionPicker();
      if (directorPreparedSend && directorPreparedSend.message !== textarea.value) {
        directorPreparedSend = null;
      }
    });
    textarea.addEventListener("select", () => {
      directorVoiceSelectionRevision += 1;
    });
    textarea.addEventListener("keydown", (event) => {
      const action = shouldSendOnComposerKeydown(event, directorComposerComposing);
      if (action === "send") {
        event.preventDefault();
        void submitPrepare();
      }
    });
    requestAnimationFrame(() => resizeDirectorComposer(textarea));
    const controls = document.createElement("div");
    controls.className = "director-composer-controls chat-composer-toolbar";
    controls.append(textElement("span", "Chief Director", "director-composer-agent"));
    composerSettings.update({
      models: modelChoices,
      modelId: selectedModelId,
      effort: selectedReasoningEffort,
      disabled: directorSendPending || checkingCopilot || !copilotReady ||
        !modelChoices.length || Boolean(localVoiceController?.sendBlocked),
      onModel: selectComposerModel,
      onEffort: selectComposerEffort,
      packControls: {
        mode: directorExecutionMode,
        onMode: (mode) => {
          directorExecutionMode = mode;
          directorPreparedSend = null;
          renderContent();
        },
      },
      onMenuOpenChange: (token, open) => setRendererOverlayOpen(token, open),
    });
    controls.append(composerSettings.host, copilotUsageControl);
    if (targetHint?.target.kind === "project" &&
        project?.id === targetHint.target.projectId &&
        project.references.length) {
      const attachmentMenu = document.createElement("details");
      attachmentMenu.className = "director-attachment-menu";
      attachmentMenu.append(textElement("summary", "Attachments"));
      const selected = directorReferenceSelections.get(activeDraftKey) ?? new Set<string>();
      for (const reference of project.references) {
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = selected.has(reference.id);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) selected.add(reference.id);
          else selected.delete(reference.id);
          directorReferenceSelections.set(activeDraftKey, selected);
          directorPreparedSend = null;
        });
        label.append(checkbox, textElement("span", reference.title ?? reference.id));
        attachmentMenu.append(label);
      }
      controls.append(attachmentMenu);
    }
    if (targetHint?.target.kind === "pack" &&
        targetHint.target.lifecycle !== "accepted" &&
        !targetHint.target.workspaceId?.startsWith("icon-") &&
        !targetHint.target.packId.startsWith("icon-")) {
      const attachmentMenu = document.createElement("details");
      attachmentMenu.className = "director-attachment-menu";
      attachmentMenu.append(textElement("summary", "Accepted Pack references"));
      const selected = directorPackReferenceSelections.get(activeDraftKey) ?? new Set<string>();
      for (const reference of libraryAcceptedItems.filter((item) =>
        item.kind === "icons" || item.kind === undefined)) {
        const key = `${reference.packId}@${reference.version}:${reference.contentHash}`;
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = selected.has(key);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) selected.add(key);
          else selected.delete(key);
          directorPackReferenceSelections.set(activeDraftKey, selected);
          directorPreparedSend = null;
        });
        label.append(checkbox, textElement(
          "span",
          `${reference.name ?? reference.packId} ${reference.version}`,
        ));
        attachmentMenu.append(label);
      }
      controls.append(attachmentMenu);
    }
    controls.append(chatMicrophone);
    const send = button("", () => {
      void submitPrepare();
    }, {
      className: "button button-primary icon-button director-send",
      iconName: "send",
      ariaLabel: "Send message",
      disabled: directorSendPending ||
        !copilotReady || !selectedModelId ||
        Boolean(localVoiceController?.sendBlocked),
    });
    send.type = "submit";
    controls.append(send);
    composerInner.append(textarea, controls);
    renderSlashPicker();
    renderMentionPicker();
    composerInner.append(slashPicker, mentionPicker);
    composer.append(recipient);
    if (targetHint && !targetHint.ready && targetHint.reason) {
      composer.append(textElement("p", targetHint.reason, "director-send-note"));
    }
    if (directorSendError) {
      composer.append(textElement("p", directorSendError, "director-send-error"));
    }
    composer.append(composerInner);
    composer.append(chatVoiceStatusRow, chatVoiceReview);
    renderCopilotUsage();
    renderVoiceControllerUi();
    if (localVoiceController) {
      void localVoiceController.onTargetChanged().finally(renderVoiceControllerUi);
    }
    threadPane.append(threadHead, thread, composer);

    const glance = document.createElement("aside");
    glance.className = "director-pane director-glance";
    const glanceHead = document.createElement("header");
    glanceHead.className = "director-pane-head";
    glanceHead.append(
      textElement("h2", "Work at a glance"),
      textElement("p", "Projects and Library Packs"),
    );
    const actions = document.createElement("div");
    actions.className = "director-quick-starts";
    const quickStart = (
      label: string,
      icon: FluentIconName,
      action: () => void | Promise<void>,
    ): HTMLButtonElement => {
      const control = button(label, action, { className: "button director-quick-start" });
      updateFluentButton(control, { children: [
        fluentIconContainerElement(icon, "director-quick-start-icon"),
        fluentTextElement("span", label),
      ] });
      return control;
    };
    actions.append(
      quickStart("Open project", "document", openProject),
      quickStart("Open Pack", "folder", openPackWorkspace),
    );
    glance.append(
      glanceHead,
      directorSection("Quick starts", actions),
      directorSection("Recent sessions", renderDirectorRecentSessions()),
      directorSection("Needs you", directorRows(
        directorProjection?.work.filter((row) => row.state === "needs-you") ?? [],
      )),
      directorSection("Follow the work", renderDirectorFollowWork()),
    );
    layout.append(threadPane, glance);
    const coverage = directorProjection?.coverage.find((item) => !item.complete);
    if (coverage) {
      layout.append(textElement(
        "p",
        `${coverage.source === "projects" ? "Projects" : "Packs"} coverage is incomplete: ${
          coverage.reason ?? "Evidence is unavailable."
        }`,
        "director-coverage-notice",
      ));
    }
    return layout;
  }

  function directorSummaryText(): string {
    const needs = directorProjection?.work.filter((row) => row.state === "needs-you").length ?? 0;
    const running = directorProjection?.work.filter((row) => row.state === "running").length ?? 0;
    if (!directorProjection?.owners.length) {
      return "Open or create a Project or Pack to start. Work and decisions will appear here with links to their owning workspaces.";
    }
    return `${directorProjection.owners.length} workspaces are available. ${
      running ? `${running} running. ` : "No work is running. "
    }${needs ? `${needs} decision${needs === 1 ? "" : "s"} need you.` : "Nothing needs your decision."}`;
  }

  function directorMessage(
    author: string,
    time: string,
    body: string,
    user: boolean,
  ): HTMLElement {
    const article = document.createElement("article");
    article.className = `director-message${user ? " director-message-user" : ""}`;
    const content = document.createElement("div");
    content.className = "director-message-content";
    const head = document.createElement("div");
    head.className = "director-message-head";
    head.append(textElement("strong", author), textElement("time", time));
    content.append(head, renderChatMarkdown(body, (url) =>
      run(() => window.demoCreator.openExternalLink(url))));
    if (user) article.append(content);
    else {
      const avatar = document.createElement("span");
      avatar.className = "director-message-avatar";
      avatar.append(fluentIcon("director"));
      article.append(avatar, content);
    }
    return article;
  }

  function directorWorkerStatusLabel(attempt: DirectorWorkerAttempt): string {
    const labels: Record<DirectorWorkerAttempt["status"], string> = {
      queued: "Queued",
      starting: "Starting",
      running: "Running",
      "needs-input": "Needs input",
      stopping: "Stopping",
      done: "Done",
      failed: "Failed",
      interrupted: "Interrupted",
      "recovery-required": "Recovery required",
      "not-sent": "Not sent",
    };
    return labels[attempt.status];
  }

  function renderDirectorWorkerCards(): HTMLElement | null {
      if (!directorWorkers.attempts.length) return null;
      const section = document.createElement("section");
      section.className = "director-worker-list";
      section.append(textElement("h2", "Child sessions"));
      for (const attempt of directorWorkers.attempts.slice().sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt))) {
        const proposal = directorWorkers.plans
          .find((plan) => plan.id === attempt.planId)?.workers
          .find((worker) => worker.workerId === attempt.workerId);
        const article = document.createElement("article");
        article.className = `director-worker-card director-worker-${attempt.status}`;
        article.append(
          textElement("strong", proposal
            ? `${proposal.ownerLabel} · ${directorWorkerStatusLabel(attempt)}`
            : directorWorkerStatusLabel(attempt)),
          textElement("p", `${proposal?.agent ?? "Agent"} · ${proposal?.operation ?? attempt.workerId}`),
        );
        if (proposal?.dependencies.length) {
          article.append(textElement(
            "p",
            `Depends on ${proposal.dependencies.map((item) =>
              `${item.workerId}:${item.slot}`).join(", ")}`,
            "director-worker-detail",
          ));
        }

        if (attempt.error) article.append(textElement("p", attempt.error, "director-worker-error"));
        const controls = document.createElement("div");
        controls.className = "director-worker-actions";
        if (["queued", "starting", "running", "needs-input"].includes(attempt.status)) {
          controls.append(button("Stop", () => {
            void window.demoCreator.stopDirectorWorker({ attemptId: attempt.id })
              .then((snapshot) => {
                directorWorkers = snapshot;
                renderContent();
              })
              .catch((error: unknown) =>
                setNotice(rendererErrorText(error, "The worker could not be stopped."), true));
          }, { className: "button" }));
        }
        if (["interrupted", "failed"].includes(attempt.status) && attempt.cleanupSettled) {
          controls.append(button("Resume", () => {
            void window.demoCreator.resumeDirectorWorker({ attemptId: attempt.id })
              .then((snapshot) => {
                directorWorkers = snapshot;
                renderContent();
              })
              .catch((error: unknown) =>
                setNotice(rendererErrorText(error, "The worker could not be resumed."), true));
          }, { className: "button" }));
        }
        article.append(controls);
        section.append(article);
      }
      for (const approval of directorWorkers.approvals.filter((item) => item.state === "pending")) {
        const card = document.createElement("article");
        card.className = "director-worker-approval";
        card.append(
          textElement("strong", "Worker action needs approval"),
          textElement("p", approval.action),
        );
        const actions = document.createElement("div");
        actions.className = "director-worker-actions";
        actions.append(button("Approve", () => {
          void window.demoCreator.approveDirectorWorkerEffect({
            approvalId: approval.id,
            decision: "approved",
          }).then((snapshot) => {
            directorWorkers = snapshot;
            renderContent();
          });
        }, { className: "button button-primary" }));
        actions.append(button("Deny", () => {
          void window.demoCreator.approveDirectorWorkerEffect({
            approvalId: approval.id,
            decision: "denied",
          }).then((snapshot) => {
            directorWorkers = snapshot;
            renderContent();
          });
        }, { className: "button" }));
        card.append(actions);
        section.append(card);
      }
      return section;
  }

  function renderDirectorTimelineStatusCard(entry: DirectorTimelineEntry): HTMLElement {
    const card = document.createElement("article");
    card.className = "director-message director-timeline-card";
    const content = document.createElement("div");
    content.className = "director-message-content";
    const head = document.createElement("div");
    head.className = "director-message-head";
    head.append(
      textElement("strong", `${entry.ownerLabel} · ${directorTimelineStatusLabel(entry.status)}`),
      textElement("time", new Date(entry.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })),
    );
    content.append(head);
    if (entry.blockerMessage) {
      content.append(textElement("p", entry.blockerMessage));
    }
    if (entry.workerPlan) {
      const plan = entry.workerPlan;
      const review = document.createElement("section");
      review.className = "director-worker-plan";
      review.append(
        textElement("strong", `Worker plan revision ${plan.revision}`),
        ...plan.workers.map((worker) =>
          textElement("p", `${worker.ownerLabel} · ${worker.operation} · ${worker.agent}`)),
      );
      const confirm = button("Confirm and start workers", () => {
        void window.demoCreator.startDirectorWorkerPlan({
          ...plan,
          confirmedAt: new Date().toISOString(),
        }).then((snapshot) => {
          directorWorkers = snapshot;
          renderContent();
        }).catch((error: unknown) =>
          setNotice(rendererErrorText(error, "The worker plan could not be started."), true));
      }, { className: "button button-primary" });
      review.append(confirm);
      content.append(review);
    }

    const activityView = directorTimelineActivityView(entry);
    if (activityView) {
      content.append(fluentPackChatActivity(activityView).host);
    }
    for (const update of directorTimelineMessageUpdates(entry)) {
      const updateRow = document.createElement("section");
      updateRow.className = "director-progress-step";
      updateRow.append(
        textElement("strong", update.statusLabel, "director-progress-label"),
        renderChatMarkdown(update.message, (url) =>
          run(() => window.demoCreator.openExternalLink(url))),
      );
      if (update.nextStep) {
        updateRow.append(textElement("p", `Next: ${update.nextStep}`, "director-progress-next"));
      }
      content.append(updateRow);
    }
    if (entry.projectCandidate) {
      const candidate = entry.projectCandidate;
      const candidateOwner = directorProjection?.owners.find((item) =>
        item.kind === "project" && item.id === candidate.projectId);
      const proposal = document.createElement("section");
      proposal.className = "chat-proposal-summary director-project-proposal";
      proposal.append(
        textElement("strong", "Project change ready for review"),
        textElement("p", candidate.message),
      );
      const diffs = "diff" in candidate
        ? candidate.diff
        : candidate.editions.flatMap((edition) => edition.diff);
      for (const change of diffs) {
        proposal.append(textElement("p", `${change.kind}: ${"label" in change ? change.label : "Story change"}`, "chat-card-context"));
      }
      const actions = document.createElement("div");
      actions.className = "director-timeline-actions";
      const applyActionKey = `apply:${entry.requestId}:${candidate.candidateId}`;
      const discardActionKey = `discard:${entry.requestId}:${candidate.candidateId}`;
      const pendingRetirement =
        directorCandidateActions.get(applyActionKey)?.mutationComplete
          ? { key: applyActionKey, action: directorCandidateActions.get(applyActionKey)! }
          : directorCandidateActions.get(discardActionKey)?.mutationComplete
            ? { key: discardActionKey, action: directorCandidateActions.get(discardActionKey)! }
            : null;
      if (pendingRetirement) {
        actions.append(button("Retry save", () => {
          void runDirectorCandidateAction(
            pendingRetirement.action,
            () => Promise.reject(new Error("Owner mutation already completed.")),
            () => {},
            () => window.demoCreator.retireDirectorProjectCandidate({
              requestId: entry.requestId,
            }),
          ).then(({ retirement }) => {
            directorTimeline = retirement;
            directorCandidateActions.delete(pendingRetirement.key);
            renderContent();
            void refreshDirectorProjection();
          }).catch((error: unknown) => {
            setNotice(rendererErrorText(error, "Director retirement could not be saved."), true);
          });
        }, { className: "button button-primary" }));
        proposal.append(actions);
        content.append(proposal);
      } else {
      actions.append(button("Apply change", () => {
        const owner = directorProjection?.owners.find((item) =>
          item.kind === "project" && item.id === candidate.projectId);
        if (!directorProjectCandidateCurrent(candidate, owner)) {
          setNotice("The Project changed. Open the owner and review the current proposal there.", true);
          return;
        }
        const blocker = directorProjectActionBlocker(entry.projectCandidateMode, {
          dirty: isDirty(),
          conflict: projectConflict,
          metadataPending: metadataNeedsRetry || metadataSavePendingCount > 0,
        });
        if (blocker) {
          setNotice(blocker, true);
          return;
        }
        const actionKey = applyActionKey;
        const existingAction = directorCandidateActions.get(actionKey);
        const action = (existingAction?.mutationComplete
          ? existingAction as DirectorCandidateRetirementState<
              import("../shared/chat.js").ChatApplyResult
            >
          : { mutationComplete: false }) as DirectorCandidateRetirementState<
            import("../shared/chat.js").ChatApplyResult
          >;
        directorCandidateActions.set(actionKey, action);
        void runDirectorCandidateAction(
          action,
          () => applyDirectorProjectCandidate(candidate, owner, {
            applyChatCandidate: (candidateId) => window.demoCreator.applyChatCandidate(candidateId),
            applyChatBatchCandidate: (candidateId) => window.demoCreator.applyChatBatchCandidate(candidateId),
          }),
          (result) => {
          applySnapshot(result.snapshot);
          retireChatProposal(candidate.candidateId, "applied");
          chatUndoId = result.undoId;
          void persistChatState(true);
          },
          () => window.demoCreator.retireDirectorProjectCandidate({
            requestId: entry.requestId,
          }),
        ).then(({ result, retirement }) => {
          directorTimeline = retirement;
          directorCandidateActions.delete(actionKey);
          setNotice(result.warnings.join(" ") || "Project change applied.");
          void refreshDirectorProjection();
        }).catch((error: unknown) => {
          setNotice(rendererErrorText(error, action.mutationComplete
            ? "The Project change applied. Director retirement can be retried."
            : "The Project change could not be applied."), true);
          if (action.mutationComplete) renderContent();
        });
      }, { className: "button button-primary" }));
      actions.append(button("Discard", () => {
        const actionKey = discardActionKey;
        const action = directorCandidateActions.get(actionKey) ??
          { mutationComplete: false } as DirectorCandidateRetirementState<void>;
        directorCandidateActions.set(actionKey, action);
        void runDirectorCandidateAction(
          action,
          () => "diff" in candidate
            ? window.demoCreator.discardChatCandidate(candidate.candidateId)
            : window.demoCreator.discardChatBatchCandidate(candidate.candidateId),
          () => {},
          () => window.demoCreator.retireDirectorProjectCandidate({
            requestId: entry.requestId,
          }),
        ).then(({ retirement }) => {
            directorTimeline = retirement;
            directorCandidateActions.delete(actionKey);
            renderContent();
        }).catch((error: unknown) => {
          setNotice(rendererErrorText(error, action.mutationComplete
            ? "The proposal was discarded. Director retirement can be retried."
            : "The proposal could not be discarded."), true);
          if (action.mutationComplete) renderContent();
        });
      }, { className: "button button-quiet" }));
      proposal.append(actions);
      }
      if ("a2uiSurface" in candidate && candidate.a2uiSurface) {
        proposal.append(renderA2UISurface(candidate.a2uiSurface.root, candidate.a2uiSurface.components, {
          ariaLabel: "Project proposal actions",
          isActionCurrent: (action, _componentId) =>
            action !== "answerQuestion" &&
            project?.id === candidate.projectId &&
            version === candidate.projectVersion,
          onAction: (action) => {
            void authorizeDirectorA2UIAction(candidate as any, candidateOwner, {
              authorize: (requestId, projectVersion, value) =>
                window.demoCreator.authorizeChatA2UIAction(requestId, projectVersion, value),
            }, action as Exclude<A2UIChatAction, "answerQuestion">).then((authorization) => {
              if (version !== candidate.projectVersion) {
                setNotice("The Project changed. Review the current owner proposal again.", true);
                return;
              }
              void openCanvas("edition", authorization.editionId);
              if (action === "openCurrentEditor") {
                void window.demoCreator.openChatEditionCanvas(
                  candidate.a2uiSurface!.requestId,
                  candidate.projectVersion,
                  newId(),
                );
              }
            }).catch((error: unknown) => {
              setNotice(rendererErrorText(error, "The A2UI action is not current."), true);
            });
          },
          isFieldCurrent: () => false,
        }));
      }
      content.append(proposal);
    }
    const actions = document.createElement("div");
    actions.className = "director-timeline-actions";
    actions.append(button("Open workspace", () => {
      const owner = directorProjection?.owners.find((item) => item.routeKey === entry.routeKey || item.id === entry.ownerId);
      if (owner) void openDirectorOwner(owner);
    }, { className: "button" }));
    if (entry.canRemove) {
      actions.append(button("Remove from queue", () => {
        void window.demoCreator.removeDirectorQueueItem({ requestId: entry.requestId }).then((snap) => {
          directorTimeline = snap;
          renderContent();
        });
      }, { className: "button" }));
    }
    if (entry.status === "running") {
      actions.append(button("Stop", () => {
        void window.demoCreator.stopDirectorRequest({ requestId: entry.requestId }).then((snap) => {
          directorTimeline = snap;
          renderContent();
        }).catch((error: unknown) => {
          setNotice(rendererErrorText(error, "The request could not be stopped."), true);
        });
      }, { className: "button" }));
    }
    if (entry.canRetry) {
      actions.append(button("Review retry", () => {
        const retry = directorRetryDraft(entry, buildDirectorTargetOptions(directorProjection));
        if (!retry) {
          setNotice("The original owner is no longer available for retry. Open the workspace from Director and try again.", true);
          return;
        }
        directorSelectedTargetKey = retry.key;
        directorDrafts.set(retry.key, retry.message);
        directorPreparedSend = null;
        directorSendError = "";
        renderContent();
        requestAnimationFrame(() => directorMessageInput?.focus());
      }, { className: "button" }));
    }
    content.append(actions);
    const avatar = document.createElement("span");
    avatar.className = "director-message-avatar";
    avatar.append(fluentIcon("director"));
    card.append(avatar, content);
    return card;
  }

  function renderDirectorDisclosureCard(prepared: DirectorPreparedSend): HTMLElement {
    const card = document.createElement("section");
    card.className = "director-disclosure-card";
    card.append(
      textElement("h3", "Review before sending"),
      textElement("p", `Coordination snapshot (#${prepared.coordinationSnapshot.revision}): ${prepared.coordinationSnapshot.targetSummary} · Claims: ${prepared.coordinationSnapshot.claimsSummary.join(", ") || "none"}`),
      textElement("p", `Owner disclosure (${prepared.ownerDisclosure.summary}): ${prepared.ownerDisclosure.payloadPreview}`),
    );
    const actions = document.createElement("div");
    actions.className = "director-timeline-actions";
    actions.append(
      button("Confirm Send", () => {
        if (directorSendPending) return;
        directorSendPending = true;
        directorSendError = "";
        const submittedKey = recipientDraftKey(prepared.target);
        const submittedText = prepared.message;
        renderContent();
        void window.demoCreator.sendDirectorRequest({
          prepareId: prepared.prepareId,
          expectedRequestId: prepared.requestId,
        }).then((result) => {
          directorTimeline = result.timeline;
          if (result.status !== "rejected") {
            directorDrafts.clearSubmitted(submittedKey, submittedText);
            directorPreparedSend = null;
          } else {
            directorSendError = result.blockerMessage ?? "The request was rejected.";
          }
        }).catch((error: unknown) => {
          directorSendError = error instanceof Error ? error.message : "Send failed.";
        }).finally(() => {
          directorSendPending = false;
          renderContent();
        });
      }, { className: "button button-primary", disabled: directorSendPending }),
      button("Cancel", () => {
        directorPreparedSend = null;
        renderContent();
      }, { className: "button" }),
    );
    card.append(actions);
    return card;
  }

  function renderDirectorCreationDisclosure(
    prepared: DirectorCreationPrepareResult,
  ): HTMLElement {
    if (prepared.kind === "owner") return document.createElement("section");
    if (prepared.kind === "information" || prepared.kind === "clarification") {
      return renderA2UISurface("root", [
        { id: "root", component: "Column", children: ["title", "message"] },
        { id: "title", component: "Text", text: "Chief Director", variant: "caption" },
        { id: "message", component: "Text", text: prepared.message },
      ], {
        ariaLabel: "Director creation information",
        isActionCurrent: () => false,
        onAction: () => {},
      });
    }
    const components: RenderableA2UIComponent[] = [
      { id: "root", component: "Column", children: ["title", "summary", "message", "model", "actions"] },
      { id: "title", component: "Text", text: "Review setup details", variant: "caption" },
      { id: "summary", component: "Text", text: prepared.disclosure.summary },
      { id: "message", component: "Text", text: prepared.disclosure.message },
      {
        id: "model",
        component: "Text",
        text: `Model: ${prepared.disclosure.modelId} · Mode: ${prepared.disclosure.mode}`,
        variant: "caption",
      },
      { id: "actions", component: "Row", children: directorCreation.pending
        ? ["stop-label", "stop"]
        : ["send-label", "send", "cancel-label", "cancel"] },
      { id: "send-label", component: "Text", text: "Send for setup" },
      { id: "send", component: "Button", child: "send-label", variant: "primary", action: {
        functionCall: { "@call": "directorSendSetup", args: {} },
      } },
      { id: "cancel-label", component: "Text", text: "Cancel" },
      { id: "cancel", component: "Button", child: "cancel-label", action: {
        functionCall: { "@call": "directorCancelSetup", args: {} },
      } },
      { id: "stop-label", component: "Text", text: "Stop" },
      { id: "stop", component: "Button", child: "stop-label", action: {
        functionCall: { "@call": "directorStopCreation", args: {} },
      } },
    ];
    const card = renderA2UISurface("root", components, {
      ariaLabel: "Director setup disclosure",
      isActionCurrent: (action) =>
        action === "directorStopCreation" ? directorCreation.pending :
          !directorCreation.pending,
      onAction: (action) => {
        if (action === "directorCancelSetup") {
          directorCreation.prepared = null;
          renderContent();
          requestAnimationFrame(() => directorMessageInput?.focus());
          return;
        }
        if (action === "directorStopCreation") {
          void directorCreation.stop().catch((error: unknown) => {
            directorSendError = rendererErrorText(error, "Setup could not be stopped.");
          }).finally(() => renderContent());
          return;
        }
        if (action === "directorSendSetup" && !directorCreation.pending) {
        const operation = directorCreation.send();
        renderContent();
        void operation.then((result) => {
          if ("kind" in result && result.kind !== undefined &&
              ["owner", "clarification", "information"].includes(result.kind)) {
            directorCreationRouteMessage = result.kind === "owner"
              ? "This request belongs to the selected workspace. Send it from the workspace composer."
              : result.message ?? "Choose how to handle this request.";
          } else {
            directorDrafts.clearSubmitted(
              directorSelectedTargetKey ?? "director:unselected",
              directorCreation.state?.draft ?? "",
            );
          }
        }).catch(() => undefined).finally(() => {
          directorSendPending = false;
          renderContent();
          requestAnimationFrame(() => document.querySelector<HTMLElement>(
            ".director-creation-state",
          )?.focus());
        });
        }
      },
    });
    card.classList.add("director-creation-disclosure");
    return card;
  }

  function renderDirectorCreationState(state: DirectorCreationState): HTMLElement {
    const pending = state.status === "setup-running" || state.status === "creating" ||
      directorCreation.pending;
    const components: RenderableA2UIComponent[] = [
      { id: "root", component: "Column", children: [] },
    ];
    const root = components[0] as Extract<RenderableA2UIComponent, { component: "Column" }>;
    const addText = (id: string, text: string, variant?: "caption" | "body") => {
      components.push({ id, component: "Text", text, ...(variant ? { variant } : {}) });
      root.children.push(id);
    };
    const addButton = (
      id: string,
      label: string,
      action: DirectorCreationA2UIAction,
      variant?: "default" | "primary" | "borderless",
    ) => {
      components.push(
        { id: `${id}-label`, component: "Text", text: label },
        {
          id,
          component: "Button",
          child: `${id}-label`,
          ...(variant ? { variant } : {}),
          action: { functionCall: { "@call": action, args: {} } },
        },
      );
    };
    if (state.status === "needs-details") {
      addText("title", "Complete the details", "caption");
      addText("message", state.message || state.details?.message || "Add the missing details.");
      const values = state.proposal ?? state.details;
      const fields = state.kind === "project"
        ? [
            ["name", "Project name", values && "name" in values ? values.name ?? "" : "", "shortText"],
            ["description", "Project description", values && "description" in values
              ? values.description ?? "" : "", "longText"],
          ] as const
        : [
            ["packKind", "Pack type (icons or components)", values && "packKind" in values
              ? values.packKind ?? "" : "", "shortText"],
            ["productName", "Collection name", values && "productName" in values
              ? values.productName ?? "" : "", "shortText"],
            ["version", "Version", values && "version" in values
              ? values.version ?? "" : "", "shortText"],
            ["surfaces", "Intended surfaces (one per line)", values && "surfaces" in values
              ? (values.surfaces ?? []).join("\n") : "", "longText"],
            ["intendedContents", "Intended contents", values && "intendedContents" in values
              ? values.intendedContents ?? "" : "", "longText"],
            ["references", "Reference URLs (one per line)", values && "references" in values
              ? (values.references ?? []).join("\n") : "", "longText"],
          ] as const;
      const currentDraft = directorCreationFieldDrafts.get(state.attemptId) ??
        Object.fromEntries(fields.map(([id, _label, value]) => [id, value]));
      directorCreationFieldDrafts.set(state.attemptId, currentDraft);
      for (const [id, label, _value, variant] of fields) {
        components.push({
          id,
          component: "TextField",
          label,
          value: { "@path": `/creation/${id}` },
          variant,
        });
        root.children.push(id);
      }
      addButton("review", "Review details", "directorReviewDetails", "primary");
      addButton("cancel", "Cancel", "directorCancelSetup");
      root.children.push("review", "cancel");
    } else if (state.status === "review" && state.proposal) {
      addText("title", "Confirm the creation", "caption");
      const proposal = state.proposal;
      if (proposal.kind === "project") {
        addText("proposal-name", `Name: ${proposal.name}`);
        addText("proposal-description", `Description: ${proposal.description}`);
      } else {
        addText("proposal-type", `Type: ${proposal.packKind === "icons" ? "Icon Pack" : "Component Pack"}`);
        addText("proposal-collection", `Collection: ${proposal.productName}`);
        addText("proposal-version", `Version: ${proposal.version}`);
        addText("proposal-contents", `Intended contents: ${proposal.intendedContents}`);
        addText("proposal-surfaces", `Surfaces: ${proposal.surfaces.join(", ") || "None"}`);
        addText("proposal-references", `References: ${proposal.references.join(", ") || "None"}`);
      }
      if (state.proposal.kind === "project") {
        addText("location", "Confirm to choose the Project location.", "caption");
      }
      addButton("confirm", "Confirm", "directorConfirmCreation", "primary");
      addButton("edit", "Edit", "directorEditCreation");
      addButton("cancel", "Cancel", "directorCancelSetup");
      root.children.push("confirm", "edit", "cancel");
    } else if (pending) {
      addText("title", state.status === "creating" ? "Creating workspace" : "Preparing proposal", "caption");
      addText("status", state.status === "creating" ? "Creating the workspace." : "Preparing the details.");
      addButton("stop", "Stop", "directorStopCreation");
      root.children.push("stop");
    } else if (state.status === "created" && state.result) {
      addText("title", `${state.kind === "project" ? "Project" : "Pack"} created`, "caption");
      addText("result", directorCreationResultMessage ||
        `Opened ${state.result.kind === "project" ? "the new Project" : "the new Pack"}.`);
      if (state.result.projectFilePath) {
        addText("path", state.result.projectFilePath, "caption");
      }
    } else {
      addText("title", state.status === "stopped" ? "Creation stopped" : "Creation paused", "caption");
      addText("message", state.message || state.error || "Review the proposal before continuing.");
    }
    if (directorCreation.error || state.error) {
      addText("error", directorCreation.error || state.error || "Creation failed.");
      addButton("retry", "Retry", "directorRetryCreation", "primary");
      root.children.push("retry");
    }
    const card = renderA2UISurface("root", components, {
      ariaLabel: `${state.kind === "project" ? "Project" : "Pack"} creation`,
      isActionCurrent: (action) => {
        if (action === "directorConfirmCreation") {
          return !pending && directorExecutionMode !== "plan" && state.status === "review";
        }
        if (action === "directorReviewDetails") return !pending && state.status === "needs-details";
        return !pending || action === "directorStopCreation";
      },
      isFieldCurrent: () => !pending && state.status === "needs-details",
      fieldValue: (component) =>
        directorCreationFieldDrafts.get(state.attemptId)?.[component.id] ?? "",
      fieldError: () => "",
      onFieldInput: (component, value) => {
        const draft = directorCreationFieldDrafts.get(state.attemptId) ?? {};
        draft[component.id] = value;
        directorCreationFieldDrafts.set(state.attemptId, draft);
      },
      onAction: (action) => {
        if (action === "directorReviewDetails") {
          const values = directorCreationFieldDrafts.get(state.attemptId) ?? {};
          const proposal: DirectorCreationProposal = state.kind === "project" ? {
            kind: "project",
            name: (values.name ?? "").trim(),
            description: (values.description ?? "").trim(),
          } : {
            kind: "pack",
            packKind: (values.packKind ?? "").trim() as "icons" | "components",
            productName: (values.productName ?? "").trim(),
            surfaces: (values.surfaces ?? "").split("\n").map((item) => item.trim()).filter(Boolean),
            references: (values.references ?? "").split("\n").map((item) => item.trim()).filter(Boolean),
            version: (values.version ?? "").trim(),
            intendedContents: (values.intendedContents ?? "").trim(),
            approvedRequest: state.proposal?.kind === "pack"
              ? state.proposal.approvedRequest
              : state.details?.approvedRequest || state.draft,
          };
          void directorCreation.edit(proposal).then(() => renderContent()).catch((error: unknown) => {
            directorCreation.error = rendererErrorText(error, "The details could not be saved.");
            renderContent();
          });
          return;
        }
        if (action === "directorConfirmCreation") {
          const operation = directorCreation.confirm();
          renderContent();
          void operation.catch(() => undefined).finally(() => renderContent());
          return;
        }
        if (action === "directorEditCreation") {
          directorCreationFieldDrafts.delete(state.attemptId);
          directorCreation.adopt({ ...state, status: "needs-details" });
          renderContent();
          requestAnimationFrame(() => document.querySelector<HTMLElement>(
            ".director-creation-state input, .director-creation-state textarea",
          )?.focus());
          return;
        }
        if (action === "directorCancelSetup" || action === "directorStopCreation") {
          void directorCreation.stop().catch((error: unknown) => {
            directorSendError = rendererErrorText(error, "The creation could not be stopped.");
          }).finally(() => {
            renderContent();
            requestAnimationFrame(() => document.querySelector<HTMLElement>(
              ".director-creation-state",
            )?.focus());
          });
          return;
        }
        if (action === "directorRetryCreation") {
          if (state.proposal) {
            const operation = directorCreation.confirm();
            renderContent();
            void operation.catch(() => undefined).finally(() => renderContent());
          } else {
            void directorCreation.prepare({
              message: state.draft,
              modelId: state.modelId,
              mode: state.mode,
              kind: state.kind,
              attemptId: state.attemptId,
            }).then(() => renderContent()).catch((retryError: unknown) => {
              directorCreation.error = rendererErrorText(retryError, "Setup could not be retried.");
              renderContent();
            });
          }
        }
      },
    });
    card.classList.add("director-creation-state");
    card.tabIndex = -1;
    if (pending) {
      const status = Array.from(card.querySelectorAll<HTMLElement>("p")).find((item) =>
        item.textContent === "Preparing the details." ||
        item.textContent === "Creating the workspace.");
      status?.setAttribute("role", "status");
      status?.setAttribute("aria-live", "polite");
    }
    if (directorCreation.error || state.error) {
      Array.from(card.querySelectorAll<HTMLElement>("p"))
        .find((item) => item.textContent === (directorCreation.error || state.error))
        ?.setAttribute("role", "alert");
    }
    return card;
  }

  function renderDirectorRecentSessions(): HTMLElement {
    const list = document.createElement("div");
    list.className = "director-session-list";
    const owners = directorProjection?.owners.slice(0, 6) ?? [];
    if (!owners.length) {
      list.classList.add("director-session-empty");
      list.append(textElement("p", "No recent sessions.", "director-plain-empty"));
      return list;
    }
    for (const owner of owners) {
      const row = button("", () => { void openDirectorOwner(owner); }, {
        className: "director-session-row button-quiet",
        ariaLabel: `Open ${owner.label}`,
      });
      updateFluentButton(row, { children: [
        fluentIconContainerElement(owner.kind === "pack" ? "folder" : "document", "nav-icon"),
        fluentTextElement("strong", owner.label, "director-session-name"),
        fluentTextElement(
          "span",
          `${owner.kind === "pack" ? "Pack" : "Project"} chat`,
          "director-session-state",
        ),
        fluentTextElement("span", directorStateLabel(owner.state), "director-session-status"),
        fluentIconContainerElement("arrow-right", "director-session-trail"),
      ] });
      list.append(row);
    }
    return list;
  }

  function renderDirectorFollowWork(): HTMLElement {
    const list = document.createElement("div");
    list.className = "director-session-list";
    for (const [destination, icon, detail] of [
      ["active-work", "sparkle", "Open exact agent tasks"],
      ["hierarchy", "share", "Follow parent and child sessions"],
      ["task-board", "document", "See what starts next"],
    ] as const) {
      const item = directorNavigation.find((entry) => entry.id === destination)!;
      const row = button("", () => { void selectDirectorDestination(destination); }, {
        className: "director-session-row button-quiet",
        ariaLabel: item.label,
      });
      updateFluentButton(row, { children: [
        fluentIconContainerElement(
          destination === "active-work" ? "activity"
            : destination === "hierarchy" ? "tree"
              : "board",
          "nav-icon",
        ),
        fluentTextElement("strong", item.label, "director-session-name"),
        fluentTextElement("span", detail, "director-session-state"),
        fluentIconContainerElement("arrow-right", "director-session-trail"),
      ] });
      list.append(row);
    }
    return list;
  }

  function renderDirectorOwnerList(): HTMLElement {
    const list = document.createElement("div");
    list.className = "director-owner-list";
    for (const owner of directorProjection?.owners ?? []) {
      const row = button("", () => { void openDirectorOwner(owner); }, {
        className: "director-owner-row",
        ariaLabel: `Open ${owner.label}`,
      });
      updateFluentButton(row, { children: [
        fluentIconContainerElement(owner.kind === "pack" ? "folder" : "document", "nav-icon"),
        fluentTextElement("span", owner.label, "director-owner-name"),
        fluentTextElement("span", directorStateLabel(owner.state), "director-owner-state"),
      ] });
      list.append(row);
    }
    if (!list.children.length) list.append(textElement("p", "No workspaces yet.", "director-empty"));
    return list;
  }

  function renderDirectorActiveWork(): HTMLElement {
    const layout = document.createElement("div");
    layout.className = "director-groups";
    for (const group of directorActiveWork(directorProjection)) {
      const title = directorStateLabel(group.state);
      layout.append(directorSection(title, directorRows(group.rows)));
    }
    const boardRuns = directorBoard?.runs.filter((run) =>
      run.state === "starting" || run.state === "running" || run.state === "stopping") ?? [];
    if (boardRuns.length) {
      const realRuns = document.createElement("div");
      realRuns.className = "director-real-run-list";
      for (const run of boardRuns) {
        const ticket = directorBoard?.tickets.find((item) => item.id === run.ticketId);
        if (!ticket) continue;
        const row = button("", () => { void openDirectorBoardTicket(ticket); }, {
          className: "director-work-row",
          ariaLabel: `Open ${ticket.title} in ${ticket.owner.label}`,
        });
        updateFluentButton(row, { children: [
          fluentIconContainerElement("activity", "nav-icon"),
          fluentTextElement("strong", ticket.title, "director-row-owner"),
          fluentTextElement(
            "span",
            `${ticket.owner.label} · ${run.state}`,
            "director-row-status",
          ),
          fluentIconContainerElement("chevron-right", "director-row-icon"),
        ] });
        realRuns.append(row);
      }
      if (realRuns.childElementCount) {
        layout.append(directorSection("Project queue runs", realRuns));
      }
    }
    return layout;
  }

  function renderDirectorDecisions(): HTMLElement {
    return renderDirectorDecisionInbox(directorDecisions, directorDecisionActions());
  }

  function renderDirectorBoard(): HTMLElement {
    if (directorBoardLoading && !directorBoard) {
      return textElement("p", "Loading Task board…", "director-empty");
    }
    return renderDirectorBoardQueue(directorBoard, {
      open: (ticket) => { void openDirectorBoardTicket(ticket); },
      start: (ticket) => {
        requestDirectorBoardStart(directorBoard, ticket, confirmDirectorBoardStart,
          (confirmedTicket, actionId) => {
          void mutateDirectorBoard(() => window.demoCreator.startDirectorTicket({
            actionId,
            ownerId: confirmedTicket.owner.id,
            ticketId: confirmedTicket.id,
            expectedRevision: confirmedTicket.revision,
            frozenInputId: confirmedTicket.frozenInput.id,
          }), `${confirmedTicket.title} started.`,
          directorBoardActionKey(confirmedTicket, "start"));
        }, newId);
      },
      restart: (ticket) => {
        requestDirectorBoardStart(directorBoard, ticket, confirmDirectorBoardStart,
          (confirmedTicket, actionId) => {
          void mutateDirectorBoard(() => window.demoCreator.restartDirectorTicket({
            actionId,
            ownerId: confirmedTicket.owner.id,
            ticketId: confirmedTicket.id,
            expectedRevision: confirmedTicket.revision,
            frozenInputId: confirmedTicket.frozenInput.id,
          }), `${confirmedTicket.title} restarted.`,
          directorBoardActionKey(confirmedTicket, "restart"));
        }, newId);
      },
      wait: (ticket) => {
        const actionId = ticket.wait?.actionId ?? directorBoardWaitActions.get(ticket.id) ??
          newId();
        directorBoardWaitActions.set(ticket.id, actionId);
        void mutateDirectorBoard(() => window.demoCreator.waitDirectorTicket({
          actionId,
          ownerId: ticket.owner.id,
          ticketId: ticket.id,
          expectedRevision: ticket.revision,
          frozenInputId: ticket.frozenInput.id,
        }), (result) =>
          "outcome" in result && result.outcome === "started"
            ? `${ticket.title} started after admission.`
            : `${ticket.title} will start when the saved input and resources are available.`,
        directorBoardActionKey(ticket, "wait"));
      },
      cancelWait: (ticket) => {
        const actionId = ticket.wait?.actionId ?? directorBoardWaitActions.get(ticket.id);
        if (!actionId) {
          setNotice("This wait authorization is no longer available. Refresh the Task board.",
            true);
          return;
        }
        void mutateDirectorBoard(async () => {
          const result = await window.demoCreator.cancelDirectorTicketWait({
            actionId,
            ownerId: ticket.owner.id,
            ticketId: ticket.id,
          });
          directorBoardWaitActions.delete(ticket.id);
          return result;
        }, `Waiting was cancelled for ${ticket.title}.`,
        directorBoardActionKey(ticket, "cancel-wait"));
      },
      review: (ticket) => {
        void mutateDirectorBoard(() => window.demoCreator.reviewDirectorTicket({
          actionId: newId(),
          ownerId: ticket.owner.id,
          ticketId: ticket.id,
          editionId: ticket.editionId,
          expectedRevision: ticket.revision,
        }), (result) =>
          "outcome" in result && result.outcome === "queued"
            ? `${ticket.title} is ready for its next action.`
            : `${ticket.title} could not be reviewed.`,
        directorBoardActionKey(ticket, "review"));
      },
      updateKind: (ticket, kind) => {
        void mutateDirectorBoard(async () => {
          return window.demoCreator.updateDirectorTicketKind({
            ownerId: ticket.owner.id,
            ticketId: ticket.id,
            expectedRevision: ticket.revision,
            kind,
          });
        }, `${ticket.title} is now a ${kind.toLowerCase()}.`,
        directorBoardActionKey(ticket, "kind"));
      },
      moveNext: (ticket) => {
        void mutateDirectorBoard(async () => window.demoCreator.moveDirectorTicketNext({
          ownerId: ticket.owner.id,
          ticketId: ticket.id,
          expectedRevision: ticket.revision,
          queueRevision: directorBoard?.queueRevisions[ticket.owner.id] ??
            directorBoard?.revision ?? 0,
        }), `${ticket.title} is up next. The current run is unchanged.`,
        directorBoardActionKey(ticket, "move"));
      },
      retry: () => { void refreshDirectorBoard(true); },
    }, { pendingActions: directorBoardPendingActions });
  }

  function openOwnerWorkspaceFiles(owner: DirectorOwner): void {
    const ownerRef: WorkspaceFileOwnerRef = owner.kind === "project"
      ? { kind: "project", ownerId: owner.id }
      : {
          kind: "pack",
          ownerId: owner.id,
          lifecycle: owner.lifecycle === "accepted"
            ? "accepted"
            : owner.lifecycle === "intake"
              ? "intake"
              : "draft",
          ...(owner.packVersion ? { version: owner.packVersion } : {}),
        };
    switchWorkspaceFilesOwner(workspaceFilesState, ownerRef);
    void refreshWorkspaceFiles();
  }

  async function refreshWorkspaceFiles(): Promise<void> {
    const owner = workspaceFilesState.owner;
    if (!owner) return;
    const token = ++workspaceFilesState.loadToken;
    const snapshotRef = workspaceFilesState.snapshotRef;
    workspaceFilesState.loading = true;
    renderContent();
    try {
      const list = await window.demoCreator.listWorkspaceFiles({
        owner,
        snapshotRef,
        baseRef: workspaceFilesState.baseRef,
      });
      if (!shouldAcceptWorkspaceFileResponse(workspaceFilesState, token, owner, snapshotRef)) {
        return;
      }
      workspaceFilesState.list = list;
      workspaceFilesState.snapshotRef = list.snapshotRef;
      workspaceFilesState.baseRef = list.baseRef;
      workspaceFilesState.error = "";
    } catch (error) {
      if (!shouldAcceptWorkspaceFileResponse(workspaceFilesState, token, owner, snapshotRef)) {
        return;
      }
      workspaceFilesState.error = error instanceof Error ? error.message : "Could not load workspace files.";
    } finally {
      if (workspaceFilesState.loadToken === token) {
        workspaceFilesState.loading = false;
        renderContent();
      }
    }
  }

  async function selectWorkspaceFile(fileId: string): Promise<void> {
    const owner = workspaceFilesState.owner;
    if (!owner) return;
    const token = ++workspaceFilesState.loadToken;
    const snapshotRef = workspaceFilesState.snapshotRef;
    workspaceFilesState.selectedFileId = fileId;
    workspaceFilesState.conflict = null;
    workspaceFilesState.error = "";
    renderContent();
    try {
      const read = await window.demoCreator.readWorkspaceFile({
        owner,
        snapshotRef,
        baseRef: workspaceFilesState.baseRef,
        fileId,
      });
      if (!shouldAcceptWorkspaceFileResponse(workspaceFilesState, token, owner, snapshotRef) ||
          workspaceFilesState.selectedFileId !== fileId) {
        return;
      }
      workspaceFilesState.read = read;
    } catch (error) {
      if (!shouldAcceptWorkspaceFileResponse(workspaceFilesState, token, owner, snapshotRef)) {
        return;
      }
      workspaceFilesState.error = error instanceof Error ? error.message : "Could not read file.";
    } finally {
      if (workspaceFilesState.loadToken === token) {
        renderContent();
      }
    }
  }

  async function saveWorkspaceFileEdit(): Promise<void> {
    const owner = workspaceFilesState.owner;
    const read = workspaceFilesState.read;
    if (!owner || !read || workspaceFilesState.saving) return;
    const key = workspaceFileDraftKey(owner, workspaceFilesState.snapshotRef, read.fileId);
    const text = workspaceFilesState.drafts.get(key) ?? read.text ?? "";
    const token = workspaceFilesState.loadToken;
    const snapshotRef = workspaceFilesState.snapshotRef;
    workspaceFilesState.saving = true;
    workspaceFilesState.error = "";
    renderContent();
    try {
      const result = await window.demoCreator.saveWorkspaceTextEdit({
        owner,
        snapshotRef,
        baseRef: workspaceFilesState.baseRef,
        fileId: read.fileId,
        expectedFileRevision: read.fileRevision,
        expectedWorkspaceRevision: read.workspaceRevision,
        text,
      });
      if (!shouldAcceptWorkspaceFileResponse(workspaceFilesState, token, owner, snapshotRef)) {
        return;
      }
      applyWorkspaceSaveResult(workspaceFilesState, result);
    } catch (error) {
      if (shouldAcceptWorkspaceFileResponse(workspaceFilesState, token, owner, snapshotRef)) {
        workspaceFilesState.error = error instanceof Error ? error.message : "Could not save file.";
      }
    } finally {
      workspaceFilesState.saving = false;
      renderContent();
    }
  }

  function renderDirectorHierarchy(): HTMLElement {
    const hierarchy = document.createElement("div");
    hierarchy.className = "director-hierarchy";
    for (const kind of ["project", "pack"] as const) {
      const owners = directorProjection?.owners.filter((owner) => owner.kind === kind) ?? [];
      const section = document.createElement("section");
      section.className = "director-hierarchy-group";
      section.append(textElement("h2", kind === "project" ? "Projects" : "Packs"));
      const list = document.createElement("ul");
      for (const owner of owners) {
        const item = document.createElement("li");
        item.append(
          button(owner.label, () => { void openDirectorOwner(owner); }, {
            className: "button button-quiet",
          }),
          button("Files", () => { openOwnerWorkspaceFiles(owner); }, {
            className: "button button-quiet",
          }),
          textElement("span", directorStateLabel(owner.state), "director-owner-state"),
        );
        list.append(item);
      }
      if (!owners.length) list.append(textElement("li", "No workspaces.", "director-empty"));
      section.append(list);
      hierarchy.append(section);
    }
    if (workspaceFilesState.owner) {
      hierarchy.append(renderWorkspaceFilesView(workspaceFilesState, {
        onTabChange: (tab) => {
          workspaceFilesState.tab = tab;
          renderContent();
        },
        onRefChange: (snapshotRef) => {
          workspaceFilesState.snapshotRef = snapshotRef;
          workspaceFilesState.selectedFileId = null;
          workspaceFilesState.read = null;
          workspaceFilesState.conflict = null;
          void refreshWorkspaceFiles();
        },
        onSelectFile: (fileId) => {
          void selectWorkspaceFile(fileId);
        },
        onDraftChange: (key, text) => {
          workspaceFilesState.drafts.set(key, text);
        },
        onSave: () => {
          void saveWorkspaceFileEdit();
        },
        onCancelEdit: () => {
          if (workspaceFilesState.owner && workspaceFilesState.read) {
            const key = workspaceFileDraftKey(
              workspaceFilesState.owner,
              workspaceFilesState.snapshotRef,
              workspaceFilesState.read.fileId,
            );
            workspaceFilesState.drafts.delete(key);
            workspaceFilesState.conflict = null;
            workspaceFilesState.error = "";
            renderContent();
          }
        },
        onReloadConflict: () => {
          if (workspaceFilesState.owner && workspaceFilesState.read) {
            const key = workspaceFileDraftKey(
              workspaceFilesState.owner,
              workspaceFilesState.snapshotRef,
              workspaceFilesState.read.fileId,
            );
            workspaceFilesState.drafts.delete(key);
            workspaceFilesState.conflict = null;
            void selectWorkspaceFile(workspaceFilesState.read.fileId);
          }
        },
      }));
    }
    return hierarchy;
  }

  function homeOnboarding(): HTMLElement {
    const section = document.createElement("section");
    section.className = "home-onboarding";
    section.setAttribute("aria-labelledby", "home-onboarding-title");

    const visual = document.createElement("div");
    visual.className = "home-onboarding-visual";
    visual.setAttribute("aria-hidden", "true");
    const preview = document.createElement("div");
    preview.className = "home-demo-preview";
    const previewBar = document.createElement("div");
    previewBar.className = "home-demo-preview-bar";
    previewBar.append(
      document.createElement("span"),
      document.createElement("span"),
      document.createElement("span"),
    );
    const pipeline = document.createElement("div");
    pipeline.className = "home-demo-pipeline";
    pipeline.append(
      homePreviewStep("folder", "Pack", "Reusable visuals", "pack"),
      fluentIcon("arrow-right", "home-demo-pipeline-arrow"),
      homePreviewStep("document", "Project", "Story and actions", "project"),
      fluentIcon("arrow-right", "home-demo-pipeline-arrow"),
      homePreviewStep("share-screen", "Demo", "A plan to present", "demo"),
    );
    preview.append(previewBar, pipeline);
    visual.append(preview);

    const content = document.createElement("div");
    content.className = "home-onboarding-content";
    const intro = document.createElement("div");
    intro.className = "home-onboarding-intro";
    const heading = textElement("h2", "Start with the part you need");
    heading.id = "home-onboarding-title";
    intro.append(
      heading,
      textElement(
        "p",
        "Use Packs for reusable product visuals. Use Projects to organize one demo's narration, references, and actions.",
      ),
    );
    content.append(intro);

    const paths = document.createElement("div");
    paths.className = "home-start-paths";
    paths.append(
      homeStartPath(
        "folder",
        "Create a Pack",
        "Collect the components or icons you want to reuse across demos.",
        "Create Pack",
        startNewPackFromSidebar,
        "Open Packs",
        openPackWorkspace,
      ),
      homeStartPath(
        "document",
        "Create a Project",
        "Give one demo its own story, references, editions, and planned actions.",
        "Create Project",
        openNewProject,
        "Open project",
        openProject,
        true,
      ),
    );
    content.append(paths);
    section.append(visual, content);
    return section;
  }

  function homePreviewStep(
    iconName: FluentIconName,
    title: string,
    description: string,
    className: string,
  ): HTMLElement {
    const step = document.createElement("div");
    step.className = `home-demo-step home-demo-step-${className}`;
    step.append(
      fluentIcon(iconName, "home-demo-step-icon"),
      textElement("strong", title),
      textElement("span", description),
    );
    return step;
  }

  function homeStartPath(
    iconName: FluentIconName,
    title: string,
    description: string,
    createLabel: string,
    createAction: () => void | Promise<void>,
    openLabel: string,
    openAction: () => void | Promise<void>,
    primary = false,
  ): HTMLElement {
    const path = document.createElement("div");
    path.className = "home-start-path";
    const copy = document.createElement("div");
    copy.className = "home-start-path-copy";
    copy.append(textElement("h3", title), textElement("p", description));
    const actions = document.createElement("div");
    actions.className = "home-start-path-actions";
    actions.append(
      button(createLabel, createAction, {
        className: primary ? "button button-primary" : "button button-quiet",
        appearance: primary ? "primary" : "secondary",
      }),
      button(openLabel, openAction, {
        className: "button home-start-path-open",
        appearance: "subtle",
      }),
    );
    path.append(fluentIcon(iconName, "home-start-path-icon"), copy, actions);
    return path;
  }

  async function openConversationRecord(record: ConversationRecord): Promise<void> {
    if (record.ownerType === "library") {
      await openLibraryChat();
      return;
    }
    if (record.ownerType === "pack") {
      if (packBusy || !record.canvas.packWorkspaceId) return;
      if (
        packScreen &&
        packChatWorkspaceSnapshot?.workspaceId === record.canvas.packWorkspaceId
      ) return;
      await runPackOperation(async () => {
        if (!packScreen) {
          await openPackWorkspaceAction();
          if (!packScreen) return false;
        }
        if (
          packIntakeState ||
          (packChatWorkspaceSnapshot?.workspaceId &&
            packChatWorkspaceSnapshot.workspaceId !== record.canvas.packWorkspaceId)
        ) {
          if (!await leavePackForListAction()) return false;
        }
        const snapshot = await window.demoCreator.loadPackWorkspace(record.canvas.packWorkspaceId!);
        if (!snapshot) throw new Error("The Pack session is no longer available.");
        await updatePackWorkspace(snapshot);
        disposePackCreator?.openWorkspace(snapshot);
        render();
      });
      return;
    }
    if (!record.projectFilePath) return;
    if (!isActiveProjectPath(record.projectFilePath)) {
      await openRecentProject(record.projectFilePath);
    } else {
      await selectProjectDestination();
    }
    if (!project || project.id !== record.ownerId || !chatState) return;
    if (record.canvas.type === "edition" && record.canvas.editionId) {
      openCanvas("edition", record.canvas.editionId, record.canvas.selectedCueId,
        record.canvas.selectedActionId);
    } else if (record.canvas.type === "references" || record.canvas.type === "project") {
      openCanvas(record.canvas.type);
    }
    if (record.kind === "agent-task") {
      await selectProjectConversation(record);
    } else {
      await selectProjectParentConversation();
    }
  }
}

function renderProject(): void {
  if (!project) {
    return;
  }
  const page = document.createElement("div");
  page.className = "page project-overview";
  const boardTicket = directorBoard?.tickets.find((ticket) =>
    ticket.id === selectedProjectBoardTicketId &&
    ticket.owner.id === project?.id);
  const boardRun = directorBoard?.runs.find((run) =>
    run.id === selectedProjectBoardRunId &&
    run.ticketId === boardTicket?.id);
  if (boardTicket && selectedProjectBoardTicketId) {
    page.append(renderOwningProjectTask(boardTicket, boardRun));
  }
  const edition = project.editions.find((item) => item.id === project?.defaultEditionId) ?? project.editions[0];
  const cues = edition?.story.cues ?? [];
  const heading = document.createElement("div");
  heading.className = "page-heading";
  const title = document.createElement("div");
  title.className = "project-overview-title";
  const projectTitle = textElement("h1", project.name || "Untitled project");
  projectTitle.id = "project-overview-title";
  title.append(projectTitle);
  if (cues.length > 0 && edition) {
    const badge = textElement(
      "span",
      reviewSavePendingEditionId === edition.id
        ? "Saving review…"
        : edition.reviewState === "reviewed" ? "Reviewed" : "Draft",
      `state-badge ${reviewSavePendingEditionId === edition.id ? "saving" : edition.reviewState}`
    );
    title.append(badge);
  }
  heading.append(title);
  const fields = document.createElement("div");
  fields.className = "form-stack";
  const name = inputField(project.name, (value) => {
    if (project) {
      project.name = value;
      changed();
      projectLabel.textContent = value || "Untitled project";
      const currentTitle = document.getElementById("project-overview-title");
      if (currentTitle) currentTitle.textContent = value || "Untitled project";
    }
  });
  name.id = "project-name";
  name.maxLength = 120;
  fields.append(labelFor("Project name", name));
  const description = inputField(project.description, (value) => {
    if (project) {
      project.description = value;
      changed();
    }
  }, { multiline: true, rows: 6 });
  description.maxLength = 12000;
  fields.append(labelFor(
    "Project description",
    description
  ));
  const summary = document.createElement("div");
  summary.className = "summary-strip";
  if (edition) summary.append(button(`Editions · ${project.editions.length}`, () => openCanvas("edition", edition.id),
    { className: "text-button" }));
  const next = makeSection("Start your story", "References are optional.");
  next.classList.add("project-next-steps");
  const references = document.createElement("div");
  references.className = "next-step";
  references.append(textElement("p", project.references.length ? `${project.references.length} references in your library.` : "Add source material when you need it.", "next-step-note"),
    button(project.references.length ? "Open references" : "Add references", () => {
      openCanvas("references");
      if (!project?.references.length) focusReferenceInput();
    }, { className: "button button-quiet" }));
  if (edition) {
    const actions = document.createElement("div");
    actions.className = "project-first-story-actions";
    const draft = button("Draft your first story", () => {
      if (!descriptionDraftDisabledReason()) void run(() => requestDraft(edition.id));
    }, {
      className: "button button-primary",
      disabled: Boolean(descriptionDraftDisabledReason())
    });
    draft.setAttribute("aria-description",
      "Sends the saved project description to Copilot. References and existing stories are not sent.");
    actions.append(
      draft,
      button("Write a story manually", () => openCanvas("edition", edition.id), {
        className: "button button-quiet"
      })
    );
    actions.append(textElement(
      "p",
      "Copilot receives the saved description, app instructions, and response format. It does not receive references or existing stories.",
      "next-step-note project-draft-disclosure"
    ));
    next.append(actions);
  }
  next.append(references);
  page.append(heading);
  if (edition && cues.length > 0) {
    const storyboard = makeSection("Storyboard",
      `${edition.name || "Untitled edition"} · ${cues.length} ${cues.length === 1 ? "cue" : "cues"}`);
    storyboard.classList.add("project-storyboard");
    storyboard.setAttribute("aria-label", `${edition.name || "Untitled edition"} storyboard`);
    const list = document.createElement("ol");
    list.className = "project-storyboard-list";
    cues.forEach((cue, index) => {
      const item = document.createElement("li");
      item.className = "project-storyboard-item";
      const cueButton = button("", () => selectCanvasItem(edition.id, cue.id), {
        className: "project-storyboard-row",
        ariaLabel: `Open cue ${index + 1} in ${edition.name || "the edition"}`
      });
      updateFluentButton(cueButton, { children: [
        fluentTextElement("span", String(index + 1).padStart(2, "0"),
          "project-storyboard-number"),
        fluentTextElement("span", cue.narration.trim() || `Cue ${index + 1}`,
          "project-storyboard-narration"),
        fluentIconContainerElement("chevron-right", "project-storyboard-arrow")
      ] });
      cueButton.setAttribute("data-cue-id", cue.id);
      item.append(cueButton);
      list.append(item);
    });
    storyboard.append(list);
    page.append(storyboard);
    const details = document.createElement("details");
    details.className = "project-details";
    const detailsSummary = document.createElement("summary");
    detailsSummary.textContent = "Project details";
    details.append(detailsSummary, fields, summary, next);
    page.append(details);
  } else {
    heading.append(textElement(
      "p",
      "Set the project context and keep its reference library in one place.",
      "page-description"
    ));
    page.append(fields, summary, next);
  }
  if (edition) {
    const tasks = makeSection(
      "Project tasks",
      `${edition.name || "Untitled edition"} · Create a durable Task board ticket from the saved Project input.`,
    );
    tasks.classList.add("project-board-actions");
    const controls = document.createElement("div");
    controls.className = "project-board-action-list";
    for (const [operation, label] of [
      ["draft-narration", "Draft narration"],
      ["draft-captions", "Draft captions"],
    ] as const) {
      controls.append(button(label, () => {
        if (isDirty() || projectAutosaveState.status === "saving") {
          setNotice("Save the Project before adding a Task board ticket.", true);
          return;
        }
        if (!project) return;
        const owner = project;
        void mutateDirectorBoard(() => window.demoCreator.enqueueDirectorTicket({
          actionId: newId(),
          ownerId: owner.id,
          editionId: edition.id,
          operation,
          title: label,
          detail: `${label} for ${edition.name || "Untitled edition"}`,
        }), `${label} was added to the Task board for ${owner.name}.`);
      }, {
        className: "button button-quiet",
        disabled: isDirty() || projectAutosaveState.status === "saving",
      }));
    }
    tasks.append(controls);
    page.append(tasks);
  }
  content.append(page);
}

function renderOwningProjectTask(
  ticket: DirectorBoardTicket,
  run: DirectorBoardSnapshot["runs"][number] | undefined,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "section project-board-task";
  section.setAttribute("aria-labelledby", "project-board-task-title");
  const heading = textElement("h2", ticket.title);
  heading.id = "project-board-task-title";
  const meta = textElement(
    "p",
    `${ticket.owner.label} · ${ticket.editionId} · ${
      ticket.operation === "draft-narration" ? "Draft narration" : "Draft captions"
    }`,
    "section-description",
  );
  const close = button("Close task", () => {
    clearSelectedDirectorBoardRun();
    render();
  }, { className: "button button-quiet" });
  const head = document.createElement("div");
  head.className = "project-board-task-heading";
  head.append(heading, close);
  section.append(head, meta);
  const status = textElement(
    "p",
    run ? `Run status: ${run.state}` : `Task status: ${ticket.runState}`,
    "project-board-task-status",
  );
  section.append(status);
  if (ticket.blocker) {
    section.append(textElement("p", ticket.blocker.message, "project-board-task-blocker"));
  }
  if (selectedProjectBoardLoading) {
    section.append(textElement("p", "Loading the task result…", "director-empty"));
  } else if (selectedProjectBoardError) {
    const error = textElement("p", selectedProjectBoardError, "director-load-error");
    error.setAttribute("role", "alert");
    error.append(button("Retry", () => { void loadSelectedDirectorBoardRun(); }));
    section.append(error);
  } else if (selectedProjectBoardDetails?.result) {
    const result = document.createElement("pre");
    result.className = "project-board-result";
    result.textContent = JSON.stringify(selectedProjectBoardDetails.result.value, null, 2);
    section.append(result);
  } else if (run?.state === "completed") {
    section.append(textElement("p", "This run has no result.", "director-plain-empty"));
  }
  const controls = document.createElement("div");
  controls.className = "project-board-task-actions";
  if (run && (run.state === "starting" || run.state === "running")) {
    const expectedRunState = run.state;
    controls.append(button("Stop this run", () => {
      void mutateDirectorBoard(() => window.demoCreator.stopDirectorRun({
        actionId: newId(),
        ownerId: ticket.owner.id,
        runId: run.id,
        expectedRunState,
      }), `${ticket.title} was stopped. Other runs are unchanged.`);
    }, {
      className: "button button-danger",
      disabled: selectedProjectBoardLoading,
    }));
  }
  if (run && (run.state === "failed" || run.state === "interrupted")) {
    controls.append(button("Restart", () => {
      void mutateDirectorBoard(() => window.demoCreator.restartDirectorTicket({
        actionId: newId(),
        ownerId: ticket.owner.id,
        ticketId: ticket.id,
        expectedRevision: ticket.revision,
        frozenInputId: ticket.frozenInput.id,
      }), `${ticket.title} restarted.`);
    }, { className: "button" }));
  }
  const result = selectedProjectBoardDetails?.result;
  if (run?.state === "completed" && result &&
      ticket.operation === "draft-narration") {
    controls.append(button("Apply to Project", () => {
      if (isDirty() || projectAutosaveState.status === "saving") {
        setNotice("Save the Project before applying this narration result.", true);
        return;
      }
      void mutateDirectorBoard(async () => {
        const applied = await window.demoCreator.applyDirectorRun({
          actionId: newId(),
          ownerId: ticket.owner.id,
          runId: run.id,
          expectedResultHash: result.hash,
          expectedProjectVersion: ticket.frozenInput.projectVersion,
        });
        if (applied.outcome === "applied") {
          const snapshot = await window.demoCreator.reloadProject();
          applySnapshot(snapshot, true);
        }
        return applied;
      }, `${ticket.title} was applied to ${ticket.owner.label}.`);
    }, { className: "button button-primary" }));
  } else if (run?.state === "completed" && ticket.operation === "draft-captions") {
    controls.append(textElement(
      "p",
      "Caption drafts are review-only. Project Apply is not available for captions.",
      "project-board-review-only",
    ));
  }
  if (controls.childElementCount) section.append(controls);
  return section;
}

function renderReferences(): void {
  if (!project) {
    return;
  }
  const page = document.createElement("div");
  page.className = "page";
  const heading = document.createElement("div");
  heading.className = "page-heading";
  heading.append(
    textElement("h1", "References"),
    textElement(
      "p",
      "Keep source material in one place. Link references to editions without changing their stories.",
      "page-description"
    )
  );
  page.append(heading);
  const controls = document.createElement("div");
  controls.className = "resource-controls";
  controls.inert = resourceBusy;
  const model = modelChoices.find((item) => item.id === selectedModelId)?.name || selectedModelId || "No model selected";
  const policyOn = resourcePolicy?.autoEnrichResources && !resourcePolicy.suspendAutomaticEnrichment;
  const policy = textElement("p", !resourcePolicy ? resourcePolicyError
    ? "Resource sending policy could not be loaded. Imports stay blocked until it loads."
    : "Loading resource sending policy…"
    : policyOn ? `Automatic enrichment is ON. Added content is sent to ${model} to generate editable titles and descriptions. Links send a sanitized URL (origin and path without query, fragment, or secret-like path segments), plus available title and description. DOCX and video send file metadata only; their contents are not read.`
    : `Automatic enrichment is OFF or suspended. Imports make no model request. Selected model: ${model}.`, "resource-policy");
  policy.id = "resource-policy";
  if (resourcePolicyError) policy.setAttribute("role", "alert");
  const sendingPolicy = document.createElement("details");
  sendingPolicy.className = "resource-sending-policy";
  sendingPolicy.open = Boolean(policyOn);
  const policySummary = document.createElement("summary");
  policySummary.textContent = "Sending policy";
  sendingPolicy.append(policySummary, policy, button("Project enrichment setting", () => openSettings()));
  if (activeProjectFilePath && resourcePolicyPath !== activeProjectFilePath) {
    const filePath = activeProjectFilePath;
    resourcePolicy = null;
    resourcePolicyError = "";
    resourcePolicyPath = filePath;
    void window.demoCreator.getProjectSettings(filePath).then((state) => {
      if (activeProjectFilePath !== filePath || resourcePolicyPath !== filePath) return;
      resourcePolicy = state;
      resourcePolicyError = "";
      if (view.kind === "references") render();
    }).catch((error: unknown) => {
      if (activeProjectFilePath !== filePath || resourcePolicyPath !== filePath) return;
      resourcePolicy = null;
      resourcePolicyError = rendererErrorText(error, "Project settings could not be loaded.");
      resourceNotice = resourcePolicyError;
      if (view.kind === "references") render();
    });
  }
  const target = document.createElement("div");
  target.id = "resource-transfer-target";
  target.className = "resource-transfer-target";
  target.dataset.state = resourceBusy ? "busy" : resourceTargetState;
  target.setAttribute("role", "region");
  target.setAttribute("aria-label", "Add reference");
  target.setAttribute("aria-describedby", "resource-policy");
  target.setAttribute("aria-busy", String(resourceBusy));
  target.setAttribute("aria-disabled", String(isWorkspaceBusy() || !resourcePolicy || projectConflict));
  const intake = inputField(resourceIntakeDraft, value => { resourceIntakeDraft = value; }, {
    multiline: true, rows: 2, placeholder: "Enter URLs"
  });
  intake.id = "resource-intake-input";
  intake.setAttribute("aria-describedby", "resource-intake-hint");
  intake.disabled = isWorkspaceBusy() || !resourcePolicy || projectConflict;
  const addInput = async (): Promise<void> => {
    const text = resourceIntakeDraft.trim();
    if (!text) { intake.focus(); return; }
    await acquireResources({ text }, undefined, undefined, true);
  };
  intake.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && !event.isComposing) {
      event.preventDefault();
      run(addInput);
    }
  });
  const intakeActions = document.createElement("div");
  intakeActions.className = "resource-intake-actions";
  const intakeHint = textElement("span", "Paste images or URLs. Drop files or browse. Press Ctrl+Enter to add.", "resource-intake-hint");
  intakeHint.id = "resource-intake-hint";
  intakeActions.append(intakeHint);
  intakeActions.append(button("Browse", () => acquireResources(undefined, "files"), {
    disabled: isWorkspaceBusy() || !resourcePolicy || projectConflict, iconName: "folder"
  }));
  if (!resourcePolicy && resourcePolicyError) {
    intakeActions.append(button("Retry", () => {
      resourcePolicyPath = "";
      resourcePolicyError = "";
      render();
    }));
  }
  intakeActions.append(button("Add", addInput, {
    disabled: isWorkspaceBusy() || !resourcePolicy || projectConflict, appearance: "primary", iconName: "add"
  }));
  target.append(labelFor("Add reference", intake), intakeActions);
  target.addEventListener("paste", (event) => {
    const clipboard = event.clipboardData;
    const hasFileRepresentation = Boolean(clipboard &&
      (clipboard.files.length > 0 || clipboard.types.includes("Files") ||
        Array.from(clipboard.items).some(item => item.kind === "file")));
    if (!hasFileRepresentation) return;
    event.preventDefault();
    run(() => acquireResources(undefined, "paste"));
  });
  target.addEventListener("dragover", (event) => {
    event.preventDefault();
    target.classList.toggle("drag-over", !isWorkspaceBusy() && !projectConflict);
  });
  target.addEventListener("dragleave", () => target.classList.remove("drag-over"));
  target.addEventListener("drop", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const data = event.dataTransfer;
    if (!data) return;
    const paths = window.demoCreator.droppedFilePaths(Array.from(data.files));
    const uriList = data.types.includes("text/uri-list");
    const text = data.getData(uriList ? "text/uri-list" : "text/plain");
    run(() => acquireResources({ paths, text, uriList }));
  });
  controls.append(target);
  controls.append(textElement("p", "Demo Creator fetches link metadata without sign-in. Refresh link metadata performs an anonymous fetch.",
    "resource-link-notice"));
  controls.append(sendingPolicy);
  page.append(controls);
  const status = document.createElement("div");
  status.className = "resource-live-status";
  status.id = "resource-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  if (resourceBusy) {
    const phase = resourceRefreshingMetadata ? "Refreshing link metadata"
      : resourceEnriching ? "Generating reference details" : "Adding references";
    status.append(fluentChatProgress(phase));
  } else if (resourceTargetState === "error" || resourceEnrichmentFailed) {
    status.append(fluentResourceError(resourceNotice));
  } else if (resourceTargetState === "unsupported") {
    status.append(fluentWarningCallout(resourceNotice));
  } else {
    status.textContent = resourceNotice;
  }
  page.append(status);
  page.append(renderProjectPackReferences());
  if (resourceEnriching) page.append(button("Cancel enrichment", () => window.demoCreator.cancelResourceEnrichment()));
  else if (resourceBatch?.references.length) {
    controls.append(button(resourceEnrichmentFailed ? "Retry reference details" : "Generate reference details",
      () => enrichResourceBatch(true), { disabled: isWorkspaceBusy() }));
  }

  if (resourceDetails) {
    const details = document.createElement("details");
    details.append(textElement("summary", "Resource request details"));
    details.append(textElement("pre", JSON.stringify({ ...resourceDetails, attachments: undefined }, null, 2), "resource-request-details"));
    for (const blob of resourceDetails.attachments) {
      const image = document.createElement("img");
      image.className = "resource-supplied-image";
      image.alt = `Actual supplied image: ${blob.displayName ?? "Resource"}`;
      image.src = `data:${blob.mimeType};base64,${blob.data}`;
      details.append(image);
    }
    controls.append(details);
  }

  if (project.references.length === 0) {
    const empty = emptyState("folder", "Give your story some context",
      "Add a link or file with the controls above. References stay in your project until you choose how to use them.");
    controls.append(empty);
  } else {
    const list = document.createElement("div");
    list.className = "reference-list";
    for (const reference of project.references) {
      list.append(referenceRow(reference));
    }
    controls.append(list);
  }
  page.append(controls);
  content.append(page);
}


async function refreshProjectPackReferences(): Promise<void> {
  if (!project) return;
  const generation = ++projectPackGeneration;
  const projectId = project.id;
  const projectPath = activeProjectFilePath;
  const expectedVersion = version;
  projectPackLoading = true;
  projectPackError = "";
  if (view.kind === "references") render();
  const [inspections, choices] = await Promise.allSettled([
    window.demoCreator.m2ProjectPacks.inspect(expectedVersion),
    window.demoCreator.listAcceptedPacks(),
  ]);
  if (generation !== projectPackGeneration || !project ||
      project.id !== projectId || activeProjectFilePath !== projectPath ||
      version !== expectedVersion) {
    if (generation === projectPackGeneration) {
      projectPackLoading = false;
      projectPackLoadedVersion = "";
      if (view.kind === "references") render();
    }
    return;
  }
  if (inspections.status === "fulfilled") {
    projectPackInspections = inspections.value;
  } else {
    projectPackError = rendererErrorText(inspections.reason, "Pack references could not be loaded.");
  }
  if (choices.status === "fulfilled") {
    projectPackChoices = choices.value;
  } else {
    projectPackError ||= rendererErrorText(choices.reason, "Accepted Packs could not be loaded.");
  }
  projectPackLoading = false;
  projectPackLoadedVersion = expectedVersion;
  if (view.kind === "references") render();
}

function projectPackStatusLabel(
  inspection: ProjectPackDependencyInspection,
): string {
  if (inspection.status === "available") return "Available";
  if (inspection.status === "missing") return "Missing";
  if (inspection.status === "hash-mismatch") return "Hash mismatch";
  return "Invalid";
}

async function mutateProjectPack(
  action: "add" | "remove",
  dependency: ProjectPackDependency,
): Promise<void> {
  if (!project || projectPackBusy || isWorkspaceBusy()) return;
  const projectId = project.id;
  const projectPath = activeProjectFilePath;
  const expectedVersion = version;
  const generation = projectPackGeneration;
  projectPackBusy = true;
  projectPackError = "";
  render();
  try {
    const result = await window.demoCreator.m2ProjectPacks[action](expectedVersion, dependency);
    if (generation !== projectPackGeneration || !project ||
        project.id !== projectId || activeProjectFilePath !== projectPath ||
        version !== expectedVersion) return;
    applySnapshot(result.snapshot);
    await refreshProjectPackReferences();
    setNotice(result.warnings.join(" ") ||
      (action === "add" ? "Pack linked to Project References." : "Pack link removed."),
      result.warnings.length > 0);
  } catch (error) {
    if (generation !== projectPackGeneration || !project ||
        project.id !== projectId || activeProjectFilePath !== projectPath ||
        version !== expectedVersion) return;
    projectPackError = rendererErrorText(error, "The Pack link could not be changed.");
    setNotice(projectPackError, true);
  } finally {
    if (project?.id === projectId && activeProjectFilePath === projectPath) {
      projectPackBusy = false;
      render();
    }
  }
}

function renderProjectPackReferences(): HTMLElement {
  const section = document.createElement("section");
  section.className = "project-pack-references";
  if (!project || !window.demoCreator.m2ProjectPacks) return section;
  section.append(textElement("h2", "Packs"),
    textElement("p", "Link an exact accepted Pack version to this Project. Pack contents are not added to Chat.", "section-description"));
  if (!projectPackLoading && !projectPackError &&
      projectPackLoadedVersion !== version) {
    void refreshProjectPackReferences();
  }
  if (projectPackError) {
    const error = fluentResourceError(projectPackError);
    error.setAttribute("role", "alert");
    section.append(error, button("Retry", () => { void refreshProjectPackReferences(); }, {
      disabled: projectPackLoading || projectPackBusy,
    }));
  }
  if (projectPackLoading && !projectPackInspections.length) {
    const loading = textElement("p", "Loading Pack links…", "sidebar-empty");
    loading.setAttribute("role", "status");
    section.append(loading);
  }
  const linked = new Set(projectPackInspections.map((item) =>
    `${item.dependency.packId}@${item.dependency.version}:${item.dependency.contentHash}`));
  for (const inspection of projectPackInspections) {
    const row = document.createElement("div");
    row.className = "reference-row project-pack-reference-row";
    row.dataset.packStatus = inspection.status;
    const copy = document.createElement("div");
    copy.append(
      textElement("strong", inspection.name ?? `Pack ${inspection.dependency.packId}`),
      textElement("span", `${inspection.kind === "icons" ? "Icon Pack" : inspection.kind === "components" ? "Component Pack" : "Pack"} · Version ${inspection.dependency.version} · ${projectPackStatusLabel(inspection)}`, "reference-description"),
    );
    if (inspection.reason) copy.append(textElement("p", inspection.reason, "pack-notice-warning"));
    const actions = document.createElement("div");
    actions.className = "section-actions";
    if (inspection.status === "available") {
      actions.append(button("Open", () => {
        void openProjectPackReference(inspection.dependency);
      }, { disabled: projectPackBusy || isWorkspaceBusy() }));
    }
    actions.append(button("Remove", () => {
      void mutateProjectPack("remove", inspection.dependency);
    }, { disabled: projectPackBusy || isWorkspaceBusy() }));
    row.append(copy, actions);
    section.append(row);
  }
  const choices = projectPackChoices.filter((record) => !linked.has(
    `${record.packId}@${record.version}:${record.contentHash}`));
  if (choices.length) {
    let selected = choices[0] ? `${choices[0].packId}@${choices[0].version}:${choices[0].contentHash}` : "";
    const picker = selectField(
      choices.map((record) => ({
        value: `${record.packId}@${record.version}:${record.contentHash}`,
        label: `${record.name ?? record.packId} · ${record.kind === "icons" ? "Icon Pack" : "Component Pack"} · ${record.version}`,
      })),
      selected,
      (value) => { selected = value; },
    );
    const add = button("Link Pack", () => {
      const record = choices.find((item) =>
        `${item.packId}@${item.version}:${item.contentHash}` === selected);
      if (!record) return;
      void mutateProjectPack("add", {
        packId: record.packId,
        version: record.version,
        contentHash: record.contentHash,
      });
    }, {
      appearance: "primary",
      disabled: projectPackBusy || projectPackLoading || isWorkspaceBusy(),
    });
    section.append(labelFor("Accepted Pack", picker), add);
  } else if (!projectPackLoading && !projectPackError) {
    section.append(textElement("p", "No unlinked accepted Packs are available.", "sidebar-empty"));
  }
  return section;
}

async function openProjectPackReference(dependency: ProjectPackDependency): Promise<void> {
  const record = projectPackChoices.find((item) =>
    item.packId === dependency.packId &&
    item.version === dependency.version &&
    item.contentHash === dependency.contentHash);
  if (!record) {
    projectPackError = "The exact Pack version is unavailable. Restore that version in Library.";
    setNotice(projectPackError, true);
    render();
    return;
  }
  await runPackOperation(async () => {
    if (!packScreen) {
      await openPackWorkspaceAction();
      if (!packScreen) return false;
    }
    if (!await leavePackForListAction()) return false;
    if (!disposePackCreator || !await disposePackCreator.openAccepted(record)) return false;
    render();
    return true;
  });
}

async function openM1dReferenceBrowser(referenceId: string): Promise<void> {
  if (m1dBrowserOperationPending || m1dDialogs.busy) {
    resourceNotice = "Wait for the current browser operation to finish.";
    render();
    return;
  }
  const hadPaneOpen = m1dBrowserPaneOpen;
  const hadTabActive = m1dBrowserTabActive;
  m1dBrowserOperationPending = true;
  m1dBrowserPaneOpen = true;
  m1dBrowserTabActive = true;
  let finishOpening!: () => void;
  const openingPromise = new Promise<void>((resolve) => { finishOpening = resolve; });
  m1dBrowserOpening = openingPromise;
  m1dBrowserNotice = "Opening the app browser…";
  render();
  const projectPath = activeProjectFilePath;
  const projectId = project?.id;
  const projectVersion = version;
  const isProjectCurrent = (): boolean =>
    project?.id === projectId && activeProjectFilePath === projectPath && version === projectVersion;
  const existingBrowserId = m1dReferenceBrowserState?.browserId;
  let openingBrowserId: string | null = null;
  let succeeded = false;
  const retireOpening = async (browserId: string): Promise<void> => {
    try {
      m1dBrowserCleanup.complete(browserId, await window.demoCreator.referenceBrowser.close(browserId));
      m1dOpeningClosePending.delete(browserId);
    } catch {
      m1dOpeningClosePending.add(browserId);
    }
    updateM1dCleanupButton();
  };
  try {
    const api = window.demoCreator.referenceBrowser;
    const owner = await api.projectOwner();
    if (!isProjectCurrent() || owner.projectVersion !== projectVersion) {
      throw new Error("The project browser owner changed.");
    }
    const owned = await api.openOwned({
      kind: "project",
      expectedOwnerVersion: owner.projectVersion,
      expectedOwnerGeneration: owner.ownerGeneration
    });
    if (owned.kind === "cleanup-pending") {
      m1dBrowserCleanup.remember(owned.browserId);
      updateM1dCleanupButton();
      if (!isProjectCurrent()) return;
      if (m1dReferenceBrowserState?.browserId === owned.browserId) {
        m1dReferenceBrowserState = null;
        clearM1dPageData();
      }
      m1dBrowserNotice = "Browser closed.";
      resourceNotice = m1dBrowserNotice;
      return;
    }
    openingBrowserId = owned.browserId;
    m1dBrowserCleanup.remember(owned.browserId);
    updateM1dCleanupButton();
    if (!isProjectCurrent() ||
        (m1dReferenceBrowserState &&
          m1dReferenceBrowserState.ownerGeneration > owner.ownerGeneration)) {
      if (owned.browserId !== existingBrowserId) {
        await retireOpening(owned.browserId);
      }
      return;
    }
    m1dReferenceBrowserState = owned;
    const state = await api.openProjectReference({
      protocolVersion: 3,
      referenceId,
      expectedOwnerVersion: owner.projectVersion,
      expectedOwnerGeneration: owner.ownerGeneration
    });
    if (state.kind === "cleanup-pending") {
      m1dBrowserCleanup.remember(state.browserId);
      updateM1dCleanupButton();
      if (!isProjectCurrent()) {
        if (m1dReferenceBrowserState?.browserId === openingBrowserId &&
            openingBrowserId !== existingBrowserId) {
          m1dReferenceBrowserState = null;
        }
        return;
      }
      if (m1dReferenceBrowserState?.browserId === state.browserId) {
        m1dReferenceBrowserState = null;
        clearM1dPageData();
      }
      m1dBrowserNotice = "Browser closed.";
      resourceNotice = m1dBrowserNotice;
      return;
    }
    updateM1dCleanupButton();
    if (!isProjectCurrent() ||
        (m1dReferenceBrowserState &&
          m1dReferenceBrowserState.ownerGeneration > owner.ownerGeneration)) {
      if (state.browserId !== existingBrowserId) {
        await retireOpening(state.browserId);
      }
      return;
    }
    m1dReferenceBrowserState = state;
    const current = await window.demoCreator.referenceBrowser.stateV3(state.browserId);
    if (!isProjectCurrent() || m1dReferenceBrowserState?.kind !== "ready" ||
        m1dReferenceBrowserState.browserId !== state.browserId ||
        current.kind !== "ready" || current.ownerGeneration !== owner.ownerGeneration) {
      if (m1dReferenceBrowserState?.browserId === state.browserId &&
          state.browserId !== existingBrowserId) {
        m1dReferenceBrowserState = null;
        clearM1dPageData();
      }
      if (state.browserId !== existingBrowserId || !isProjectCurrent()) {
        await retireOpening(state.browserId);
      }
      return;
    }
    if (current.navigationGeneration >= m1dReferenceBrowserState.navigationGeneration &&
        current.pageRevision >= m1dReferenceBrowserState.pageRevision) {
      m1dReferenceBrowserState = current;
    }
    m1dBrowserCleanup.activate(state.browserId);
    succeeded = true;
    updateM1dCleanupButton();
    m1dReferenceId = referenceId;
    m1dAddressValue = m1dReferenceBrowserState.address ?? "";
    clearM1dPageData();
    m1dBrowserNotice = navigationNotice(m1dReferenceBrowserState) ?? "Browser opened.";
    render();
    requestAnimationFrame(() => { void layoutM1dReferenceBrowser(); });
  } catch (error) {
    if (openingBrowserId && openingBrowserId !== existingBrowserId) {
      if (m1dReferenceBrowserState?.browserId === openingBrowserId) {
        m1dReferenceBrowserState = null;
        clearM1dPageData();
      }
      await retireOpening(openingBrowserId);
    }
    if (isProjectCurrent()) {
      m1dBrowserNotice = rendererErrorText(error);
      resourceNotice = m1dBrowserNotice;
      if (m1dBrowserPaneOpen || view.kind === "references") render();
    }
  } finally {
    if (!succeeded && m1dBrowserOpening === openingPromise &&
        m1dReferenceBrowserState?.browserId === existingBrowserId) {
      m1dBrowserPaneOpen = hadPaneOpen;
      m1dBrowserTabActive = hadTabActive;
    }
    m1dBrowserOperationPending = false;
    finishOpening();
    if (m1dBrowserOpening === openingPromise) m1dBrowserOpening = null;
    updateM1dCleanupButton();
    if (packScreen) updateM1dReferenceBrowserPanel();
    else if (m1dBrowserPaneOpen || view.kind === "references") render();
    else if (!succeeded) render();
  }
}

function m1dBrowserSourceUrl(): string | null {
  if (!packScreen) return null;
  const snapshot = packChatWorkspaceSnapshot;
  if (!snapshot) return packIntakeState?.scope.references.find((url) => /^https?:/u.test(url)) ?? null;
  if ("kind" in snapshot) {
    return snapshot.references.find((item) => /^https?:/u.test(item.url))?.url ??
      snapshot.sources.find((source) =>
        source.locator.kind === "public-url" && /^https?:/u.test(source.locator.value))?.locator.value ??
      snapshot.assets.find((asset) => asset.sourceUrl)?.sourceUrl ??
      null;
  }
  return packReferences.find((reference) => /^https?:/u.test(reference.url))?.url ?? null;
}

function createM1dReferenceBrowserPanel(): HTMLElement {
  const state = m1dReferenceBrowserState;
  const panel = BrowserCanvas({
    state,
    agentState: m1dBrowserAgentState,
    addressValue: m1dAddressValue,
    opening: Boolean(m1dBrowserOpening),
    operationPending: m1dBrowserOperationPending,
    notice: m1dBrowserNotice,
    packShareEligible: !packScreen || Boolean(packOwner) || Boolean(packIntakeState),
    activeTurn: Boolean(activeCanvasTurnId()),
    viewportPresets: browserViewportPresets,
    sourceUrl: m1dBrowserSourceUrl(),
    dependencies: {
      button: (label, action, options) => {
        const { iconName, ...rest } = options ?? {};
        return button(label, action, {
          ...rest,
          ...(iconName ? { iconName: iconName as FluentIconName } : {}),
        });
      },
      iconButton: (label, iconName, action, disabled, id, options) =>
        browserIconButton(label, iconName as FluentIconName, action, disabled, id, options),
      textElement: (tag, text, className) =>
        textElement(tag as keyof HTMLElementTagNameMap, text, className),
      fluentIcon: (name, className) => fluentIcon(name as FluentIconName, className),
      emptyState: (icon, title, description) =>
        emptyState(icon as FluentIconName, title, description),
      errorText: (value) => rendererErrorText(value, ""),
    },
    observeViewport: (viewport) => {
      if (typeof ResizeObserver === "undefined") return;
      m1dBrowserViewportObserver?.disconnect();
      m1dBrowserViewportObserver = new ResizeObserver(() => {
        void layoutM1dReferenceBrowser();
      });
      m1dBrowserViewportObserver.observe(viewport);
    },
    onAddressChange: (value) => { m1dAddressValue = value; },
    onSubmitAddress: submitM1dBrowserAddress,
    onNavigateHistory: navigateM1dBrowserHistory,
    onSelectTab: (tabId) => runM1dBrowserOperation(async () => {
      const tab = m1dBrowserAgentState.tabs?.find((item) => item.tabId === tabId);
      m1dBrowserAgentState = await window.demoCreator.browserAgent.selectTab(tabId);
      m1dBrowserNotice = `Switched to ${tab?.address ? new URL(tab.address).hostname || tab.address : tabId}.`;
    }),
    onShare: shareBrowserWithAgent,
    onStopSharing: stopSharingBrowserAgent,
    onHandoff: handoffM1dBrowser,
    onClosePopup: closeM1dPopup,
    onCloseBrowser: closeM1dReferenceBrowser,
    onShowAccessInformation: () => browserSafetyDialog.showModal(),
    onViewportMenuOpenChange: async (token, open) => {
      if (!open) {
        m1dViewportMenuOpenAttempt++;
        m1dViewportMenuOverlayTokens.delete(token);
        clearM1dViewportMenuSnapshot(token);
        try {
          await setRendererOverlayOpen(token, false);
        } catch {
          // Overlay release errors are surfaced by m1dDialogs.onError.
        }
        return true;
      }
      const attempt = ++m1dViewportMenuOpenAttempt;
      m1dViewportMenuOverlayTokens.add(token);
      let snapshotBytes: Uint8Array | null = null;
      try {
        if (m1dBrowserOpening) {
          await m1dBrowserOpening;
        }
        if (attempt !== m1dViewportMenuOpenAttempt || !m1dViewportMenuOverlayTokens.has(token)) {
          return false;
        }
        const current = m1dReferenceBrowserState;
        if (!current || current.kind !== "ready" || !current.visible || current.overlayHidden) {
          throw new Error("Show the browser before opening the viewport menu.");
        }
        const snapshot = await window.demoCreator.referenceBrowser.captureOverlaySnapshot({
          browserId: current.browserId,
          expectedOwnerGeneration: current.ownerGeneration,
          expectedOverlayEpoch: current.overlayEpoch,
        });
        snapshotBytes = snapshot.png;
        const latestBeforeHide = m1dReferenceBrowserState;
        if (attempt !== m1dViewportMenuOpenAttempt ||
            !m1dViewportMenuOverlayTokens.has(token) ||
            !latestBeforeHide ||
            latestBeforeHide.kind !== "ready" ||
            latestBeforeHide.browserId !== snapshot.browserId ||
            latestBeforeHide.ownerGeneration !== snapshot.ownerGeneration ||
            latestBeforeHide.navigationGeneration !== snapshot.navigationGeneration ||
            latestBeforeHide.navigationStatus === "loading") {
          return false;
        }
        clearM1dViewportMenuSnapshot();
        const snapshotCopy = new Uint8Array(snapshot.png);
        let snapshotUrl: string;
        try {
          snapshotUrl = URL.createObjectURL(
            new Blob([snapshotCopy], { type: "image/png" }),
          );
        } finally {
          snapshotCopy.fill(0);
          snapshotBytes.fill(0);
          snapshotBytes = null;
        }
        m1dViewportMenuSnapshot = {
          token,
          attempt,
          browserId: snapshot.browserId,
          ownerGeneration: snapshot.ownerGeneration,
          navigationGeneration: snapshot.navigationGeneration,
          url: snapshotUrl,
        };
        await setRendererOverlayOpen(token, true);
        const latestAfterHide = m1dReferenceBrowserState;
        if (attempt !== m1dViewportMenuOpenAttempt ||
            !m1dViewportMenuOverlayTokens.has(token) ||
            m1dViewportMenuSnapshot?.token !== token ||
            m1dViewportMenuSnapshot?.attempt !== attempt ||
            !latestAfterHide ||
            latestAfterHide.kind !== "ready" ||
            latestAfterHide.browserId !== snapshot.browserId ||
            latestAfterHide.ownerGeneration !== snapshot.ownerGeneration ||
            latestAfterHide.navigationGeneration !== snapshot.navigationGeneration) {
          if (m1dViewportMenuSnapshot?.attempt === attempt) {
            clearM1dViewportMenuSnapshot(token);
          }
          if (attempt === m1dViewportMenuOpenAttempt) {
            await setRendererOverlayOpen(token, false);
          }
          return false;
        }
        syncM1dViewportMenuSnapshot();
        return true;
      } catch (error) {
        if (m1dViewportMenuSnapshot?.attempt === attempt) {
          clearM1dViewportMenuSnapshot(token);
        }
        if (attempt === m1dViewportMenuOpenAttempt) {
          m1dViewportMenuOverlayTokens.delete(token);
          const message = rendererErrorText(error, "Could not capture the browser preview.");
          m1dBrowserNotice = message;
          setNotice(message, true);
          updateM1dReferenceBrowserPanel();
        }
        return false;
      } finally {
        snapshotBytes?.fill(0);
      }
    },
    onSelectViewport: (presetId) => runM1dBrowserOperation(async () => {
      m1dBrowserAgentState = await window.demoCreator.browserAgent.selectViewport(presetId);
      await layoutM1dReferenceBrowser();
    }),
    appendOverflowActions: (menu, toolbar) => {
      if (!m1dReferenceId || packScreen) return;
      const addPageMenu = document.createElement("details");
      addPageMenu.className = "reference-browser-add-page";
      const addSummary = document.createElement("summary");
      addSummary.setAttribute("aria-label", "Add page to Chat");
      addSummary.title = "Choose a page representation to add a local snapshot to Chat.";
      addSummary.append(fluentIcon("add"), textElement("span", "Add page to Chat", "visually-hidden"));
      addPageMenu.append(
        addSummary,
        textElement("p", "Choose what to capture. The snapshot stays local until you use Chat Send."),
      );
      const representations = document.createElement("div");
      representations.className = "reference-browser-representations";
      representations.setAttribute("role", "group");
      representations.setAttribute("aria-label", "Page content to add to Chat");
      const availableToAdd = state?.kind === "ready" && state.visible && !state.overlayHidden &&
        !m1dBrowserOperationPending && !isWorkspaceBusy();
      for (const [value, label] of [
        ["text-and-viewport", "Visible text and viewport"],
        ["text", "Visible text"],
        ["viewport", "Viewport image"],
      ] as const) {
        const textAvailable = state?.kind === "ready" &&
          state.collectorCapabilities.textVisibility === "supported";
        const imageAvailable = state?.kind === "ready" &&
          state.collectorCapabilities.viewportRevision === "supported";
        const representationAvailable = value === "text"
          ? textAvailable
          : value === "viewport"
            ? imageAvailable
            : textAvailable && imageAvailable;
        const option = button(label, () => {
          m1dPageRepresentation = value;
          addPageMenu.open = false;
          const more = document.getElementById("m1d-browser-more");
          if (more instanceof HTMLButtonElement) {
            menu.hidden = true;
            more.setAttribute("aria-expanded", "false");
            more.focus();
          }
          void readM1dPage();
        }, { disabled: !availableToAdd || !representationAvailable || m1dPageReviewDirty });
        option.setAttribute("aria-pressed", String(m1dPageRepresentation === value));
        option.title = representationAvailable
          ? `Add the page as ${label.toLowerCase()}.`
          : "This host does not support this page representation.";
        representations.append(option);
      }
      addPageMenu.append(representations);
      menu.append(addPageMenu);
      void toolbar;
    },
  });
  updateM1dReferenceBrowserPanel();
  return panel;
}
function browserIconButton(
  label: string,
  iconName: FluentIconName,
  action: () => void | Promise<void>,
  disabled = false,
  id?: string,
  options: { title?: string; text?: string; className?: string } = {}
): HTMLButtonElement {
  const control = button(options.text ?? "", action, {
    className: `button icon-button${options.className ? ` ${options.className}` : ""}`,
    ariaLabel: label,
    title: options.title ?? label,
    iconName,
    disabled
  });
  if (id) control.id = id;
  return control;
}

function browserAgentIsDriving(
  browserState: ReferenceBrowserStateV3 | null,
  sharedHere: boolean,
): boolean {
  return sharedHere && browserState?.kind === "ready" &&
    m1dBrowserAgentState.error === null &&
    Boolean(activeCanvasTurnId());
}

async function shareBrowserWithAgent(browserId: string): Promise<void> {
  await runM1dBrowserOperation(async () => {
    m1dBrowserAgentState = await window.demoCreator.browserAgent.share(browserId, true);
    m1dBrowserNotice = "The page is shared with the agent.";
  });
}

async function stopSharingBrowserAgent(browserId: string): Promise<void> {
  await runM1dBrowserOperation(async () => {
    m1dBrowserAgentState = await window.demoCreator.browserAgent.share(browserId, false);
    m1dBrowserNotice = "The agent stopped. You can control the browser.";
  });
  await focusM1dBrowserAfterTakeover(browserId);
}

async function focusM1dBrowserAfterTakeover(browserId: string): Promise<void> {
  const current = m1dReferenceBrowserState;
  const canFocusNative = current?.kind === "ready" && current.browserId === browserId &&
    current.active && current.visible && !current.overlayHidden &&
    current.controlState === "manual" && current.manualInputEnabled !== false;
  if (canFocusNative && typeof window.demoCreator?.referenceBrowser?.focus === "function") {
    try {
      await window.demoCreator.referenceBrowser.focus(browserId);
      return;
    } catch {
      // Fall back to keeping keyboard focus inside the browser panel.
    }
  }
  if (typeof document !== "undefined" &&
      (!document.activeElement || document.activeElement === document.body)) {
    (document.getElementById("m1d-reference-browser-address") ??
      document.getElementById("m1d-browser-more"))?.focus();
  }
}

function createM1dPageSnapshotPanel(): HTMLElement {
  const evidence = m1dPageEvidence!;
  const review = m1dPageReview;
  const payload = review?.payload ?? {
    provenance: evidence.provenance,
    representations: evidence.representations
  };
  const snapshot = makeSection("Selected snapshot");
  snapshot.classList.add("reference-page-snapshot");
  snapshot.append(textElement(
    "p",
    `Captured at ${evidence.capturedAt}. This snapshot shows the page at that time.`
  ));
  snapshot.append(textElement(
    "p",
    `Source: ${payload.provenance.source.origin}${payload.provenance.source.path}`
  ));
  snapshot.append(textElement(
    "p",
    `Capture interval: ${payload.provenance.captureStartedAt} to ${payload.provenance.capturedAt}`
  ));
  snapshot.append(textElement(
    "p",
    `Viewport: ${payload.provenance.viewport.widthCss} × ${payload.provenance.viewport.heightCss} CSS pixels at ${payload.provenance.viewport.dpr}×`
  ));
  if (payload.provenance.omissions.length) {
    snapshot.append(textElement("p", `Not included: ${payload.provenance.omissions.join(", ")}`));
  }
  if (payload.provenance.contextLabel) {
    snapshot.append(textElement("p", `Page title: ${payload.provenance.contextLabel}`));
  }
  snapshot.append(textElement("p", `Selected content SHA-256: ${review?.payloadSha256 ?? evidence.payloadSha256}`));
  const pendingPreview = textElement(
    "p",
    "Your edits are not in the preview yet. Update the preview before Chat Send.",
    "reference-page-pending"
  );
  pendingPreview.id = "m1d-page-review-pending";
  pendingPreview.hidden = !m1dPageReviewDirty;
  snapshot.append(pendingPreview);
  if (payload.representations.text !== undefined) {
    snapshot.append(textElement("h3", "Visible text"));
    snapshot.append(textElement("pre", payload.representations.text, "reference-page-text-preview"));
  }
  const png = payload.representations.png;
  if (png) {
    snapshot.append(textElement("h3", `Viewport image · ${png.pixelWidth} × ${png.pixelHeight} pixels`));
    if (review && (!m1dReviewImageUrl || m1dReviewImageUrl.payloadSha256 !== review.payloadSha256)) {
      if (m1dReviewImageUrl) URL.revokeObjectURL(m1dReviewImageUrl.url);
      const bytes = Uint8Array.from(png.data);
      m1dReviewImageUrl = {
        payloadSha256: review.payloadSha256,
        url: URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: "image/png" }))
      };
    }
    if (m1dReviewImageUrl) {
      const image = document.createElement("img");
      image.className = "reference-page-image-preview";
      image.alt = `Captured page viewport, ${png.pixelWidth} by ${png.pixelHeight} pixels`;
      image.src = m1dReviewImageUrl.url;
      snapshot.append(image);
    }
  }

  const edits = document.createElement("details");
  edits.className = "reference-page-edits";
  edits.append(textElement("summary", "Choose or redact content"));
  const includeText = fluentCheckbox("Include visible text", m1dReviewTextSelected, "resource-content-choice");
  const includeTextInput = includeText.querySelector<HTMLInputElement>("input")!;
  includeTextInput.disabled = evidence.representations.text === undefined;
  includeTextInput.addEventListener("change", () => {
    m1dReviewTextSelected = includeTextInput.checked;
    markM1dPageReviewDirty();
  });
  edits.append(includeText);
  const includeImage = fluentCheckbox("Include viewport image", m1dReviewImageSelected, "resource-content-choice");
  const includeImageInput = includeImage.querySelector<HTMLInputElement>("input")!;
  includeImageInput.disabled = !evidence.representations.png;
  includeImageInput.addEventListener("change", () => {
    m1dReviewImageSelected = includeImageInput.checked;
    markM1dPageReviewDirty();
  });
  edits.append(includeImage);
  if (evidence.representations.text !== undefined) {
    const textRanges = inputField(m1dTextRangesValue, (value) => {
      m1dTextRangesValue = value;
      markM1dPageReviewDirty();
    }, { multiline: true, rows: 2, placeholder: "0-20; 42-58" });
    edits.append(labelFor(
      "Replace text ranges (0-based, end not included)",
      textRanges,
      "Use start-end values separated by semicolons. Replacements use [REDACTED]."
    ));
  }
  if (evidence.representations.png) {
    const imageRedactions = inputField(m1dReviewImageRedactionValue, (value) => {
      m1dReviewImageRedactionValue = value;
      markM1dPageReviewDirty();
    }, { multiline: true, rows: 2, placeholder: "10,20,120,40" });
    edits.append(labelFor(
      "Redact image areas (x,y,width,height in pixels)",
      imageRedactions,
      "Use semicolon-separated rectangles. Redactions are solid and opaque."
    ));
  }
  edits.append(button("Update preview", () => { void updateM1dPageReview(); }, {
    disabled: m1dBrowserOperationPending
  }));
  snapshot.append(edits);
  return snapshot;
}

function renderM1dPageSnapshotChip(): void {
  const host = mustGet<HTMLElement>("#chat-page-snapshot");
  host.replaceChildren();
  const evidence = m1dPageEvidence;
  host.hidden = !evidence;
  if (!evidence) return;

  const source = evidence.provenance.source;
  const capturedAt = new Date(evidence.capturedAt);
  const localTime = Number.isNaN(capturedAt.getTime())
    ? evidence.capturedAt
    : capturedAt.toLocaleString();
  const chip = document.createElement("section");
  chip.className = "chat-page-snapshot-chip";
  chip.setAttribute("aria-label", "Page snapshot attached to this message");
  const header = document.createElement("div");
  header.className = "chat-page-snapshot-header";
  const label = textElement(
    "span",
    `Page snapshot · ${localTime} · ${source.origin}`,
    "chat-page-snapshot-label"
  );
  label.title = evidence.capturedAt;
  const remove = button("Remove", () => { void removeM1dPageSnapshot(); }, {
    disabled: m1dBrowserOperationPending
  });
  remove.setAttribute("aria-label", "Remove page snapshot from Chat");
  remove.title = "Remove this snapshot without changing the message.";
  header.append(label, remove);
  const inspection = document.createElement("details");
  inspection.append(textElement("summary", "Inspect snapshot"));
  inspection.append(createM1dPageSnapshotPanel());
  chip.append(header, inspection);
  host.append(chip);
}

function markM1dPageReviewDirty(): void {
  m1dPageReviewDirty = true;
  const pendingPreview = document.getElementById("m1d-page-review-pending");
  if (pendingPreview) pendingPreview.hidden = false;
}

async function closeM1dPopup(browserId: string, generation: string | undefined): Promise<void> {
  if (!generation || m1dBrowserOperationPending) return;
  m1dBrowserOperationPending = true;
  try {
    await window.demoCreator.referenceBrowser.closePopup(browserId, generation);
  } catch (error) {
    m1dBrowserNotice = rendererErrorText(error, "The sign-in window could not close.");
  } finally {
    m1dBrowserOperationPending = false;
    render();
  }
}

function updateM1dReferenceBrowserPanel(): void {
  const status = document.querySelector<HTMLElement>("#m1d-reference-browser-status");
  const statusBar = document.querySelector<HTMLElement>(".reference-browser-status-bar");
  let cancelSnapshot = document.querySelector<HTMLButtonElement>("#m1d-cancel-page-snapshot");
  if (m1dPageAcquisitionRequest && status?.parentElement) {
    if (!cancelSnapshot) {
      cancelSnapshot = button("Cancel snapshot", () => {
        void cancelM1dPageRequest(m1dPageAcquisitionRequest?.requestId);
      });
      cancelSnapshot.id = "m1d-cancel-page-snapshot";
      status.insertAdjacentElement("afterend", cancelSnapshot);
    }
    updateFluentButton(cancelSnapshot, {
      disabled: m1dCancelledPageRequestId === m1dPageAcquisitionRequest.requestId
    });
  } else {
    cancelSnapshot?.remove();
  }
  const state = m1dReferenceBrowserState;
  if (typeof syncM1dViewportMenuSnapshot === "function") syncM1dViewportMenuSnapshot();
  if (statusBar) statusBar.hidden = state?.kind !== "ready";
  const packShareEligible = !packScreen || Boolean(packOwner) || Boolean(packIntakeState);
  const agentControlsBrowser = state?.kind === "ready" && state.active &&
    state.visible && !state.overlayHidden && packShareEligible &&
    m1dBrowserAgentState.sharing &&
    m1dBrowserAgentState.error === null &&
    m1dBrowserAgentState.browserId === state.browserId &&
    browserAgentIsDriving(state, true);
  const statusBarDriving = Boolean(
    state?.kind === "ready" &&
    packShareEligible &&
    m1dBrowserAgentState.sharing &&
    m1dBrowserAgentState.browserId === state.browserId &&
    m1dBrowserAgentState.error === null &&
    browserAgentIsDriving(state, true)
  );
  statusBar?.classList.toggle("is-agent-driving", statusBarDriving);
  const statusLabel = statusBar?.querySelector<HTMLElement>(".reference-browser-driver-label-full");
  if (statusLabel) {
    const action = statusBarDriving && m1dBrowserAgentState.action
      ? browserAgentActionStatus(m1dBrowserAgentState.action.label).label
      : "";
    statusLabel.textContent = browserDriverStatusText(
      state ?? null,
      statusBarDriving,
      action,
    );
  }
  const takeover = statusBar?.querySelector<HTMLElement>("#m1d-browser-takeover");
  if (takeover) takeover.hidden = !statusBarDriving;
  document.querySelector<HTMLElement>("#m1d-reference-browser-viewport")
    ?.classList.toggle("is-agent-controlled", Boolean(agentControlsBrowser));
  if (status) {
    const statusText = m1dBrowserNotice || (state?.kind === "stopped"
      ? "The reference browser stopped."
      : !state
        ? "No page content is shared."
        : "");
    const visibleStatus = /^(Browser opened\.|Page loaded\.|Browser closed\.|The reference browser stopped\.|No page content is shared\.)$/u.test(statusText)
      ? ""
      : /^(Browser opened\.|Page loaded\.)$/u.test(statusText)
      ? ""
      : rendererErrorText(statusText, "");
    status.textContent = visibleStatus;
    status.title = visibleStatus;
    status.hidden = !visibleStatus;
    if (status.parentElement) {
      status.parentElement.hidden = !visibleStatus;
    }
  }

  const address = document.querySelector<HTMLInputElement>("#m1d-reference-browser-address");
  if (address) address.disabled = m1dBrowserOperationPending;
  if (!state) return;
  const available = state.kind === "ready" && state.visible && !state.overlayHidden;
  const sharedHere = m1dBrowserAgentState.sharing &&
    m1dBrowserAgentState.browserId === state.browserId;
  for (const [id, disabled] of [
    ["m1d-browser-back", state.kind !== "ready" || state.navigationStatus === "loading" ||
      m1dBrowserOperationPending || !state.canGoBack],
    ["m1d-browser-forward", state.kind !== "ready" || state.navigationStatus === "loading" ||
      m1dBrowserOperationPending || !state.canGoForward],
    ["m1d-browser-reload", state.kind !== "ready" || state.navigationStatus !== "loaded" ||
      m1dBrowserOperationPending],
    ["m1d-browser-take-control", m1dBrowserOperationPending ||
      (sharedHere ? false : !available || state.controlState !== "app")],
    ["m1d-browser-return-control", !available || state.controlState !== "manual" ||
      m1dBrowserOperationPending],
    ["m1d-browser-close-popup", m1dBrowserOperationPending || !state.popupGeneration],
    ["m1d-browser-close", m1dBrowserOperationPending],
    ["m1d-browser-share", m1dBrowserOperationPending || !packShareEligible ||
      (!sharedHere && (state.kind !== "ready" || state.navigationStatus === "loading"))],
    ["m1d-browser-takeover", m1dBrowserOperationPending || !state]
  ] as const) {
    const control = document.querySelector<HTMLElement>(`#${id}`);
    if (control instanceof HTMLInputElement) control.disabled = disabled;
    else if (control) updateFluentButton(control as HTMLButtonElement, { disabled });
  }
}

async function layoutM1dReferenceBrowser(): Promise<void> {
  const state = m1dReferenceBrowserState;
  const viewport = document.querySelector<HTMLElement>("#m1d-reference-browser-viewport");
  const frame = viewport?.querySelector?.<HTMLElement>(".reference-browser-page-frame") ?? null;
  if (!state || state.kind !== "ready") {
    if (frame) frame.hidden = true;
    return;
  }
  const canShowBrowser = !browserHost.hidden && isM1dBrowserVisible();
  const viewportRect = canShowBrowser && viewport && viewport.getClientRects().length
    ? viewport.getBoundingClientRect()
    : null;
  let bounds = !canShowBrowser
    ? { x: 0, y: 0, width: 0, height: 0 }
    : viewportRect && viewportRect.width > 0 && viewportRect.height > 0
      ? {
          x: viewportRect.x,
          y: viewportRect.y,
          width: viewportRect.width,
          height: viewportRect.height,
        }
      : m1dBrowserViewportBounds
        ? m1dBrowserViewportBounds
        : { x: 0, y: 0, width: 0, height: 0 };
  if (canShowBrowser && viewportRect && viewportRect.width > 0 && viewportRect.height > 0) {
    m1dBrowserViewportBounds = { ...bounds };
  }
  // The agent state omits the preset while no browser is open, and a reopened browser can
  // lay out before the main process reports it. The main process uses the first preset then.
  const preset = m1dBrowserAgentState.viewport ?? browserViewportPresets[0];
  const fit = fitBrowserViewport(browserPageArea(bounds), preset, window.devicePixelRatio);
  bounds = { x: fit.x, y: fit.y, width: fit.width, height: fit.height };
  const viewportMenu = document.querySelector<HTMLDetailsElement>("#m1d-browser-viewport");
  if (viewportMenu) {
    const scale = Math.round(fit.scale * 100);
    viewportMenu.querySelector<HTMLElement>(".reference-browser-viewport-name")!.textContent =
      `${preset.label.split(" ")[0]} `;
    viewportMenu.querySelector<HTMLElement>(".reference-browser-viewport-size")!.textContent =
      `${preset.width} × ${preset.height} `;
    viewportMenu.querySelector<HTMLElement>(".reference-browser-viewport-scale")!.textContent =
      `· ${scale}%`;
  }
  if (frame) {
    frame.hidden = fit.width <= 0 || fit.height <= 0 ||
      !state.address || state.address === "about:blank";
    frame.style.left = `${fit.x - (viewportRect?.x ?? fit.x)}px`;
    frame.style.top = `${fit.y - (viewportRect?.y ?? fit.y)}px`;
    frame.style.width = `${fit.width}px`;
    frame.style.height = `${fit.height}px`;
  }
  try {
    await window.demoCreator.referenceBrowser.layout(state.browserId, {
      ...bounds,
      zoom: fit.scale,
      sequence: ++m1dLayoutSequence,
      overlayEpoch: state.overlayEpoch
    });
  } catch (error) {
    m1dBrowserNotice = rendererErrorText(error, "", { silentBrowserUnavailable: true });
  }
}

function clearM1dPageData(): void {
  m1dPageEvidence = null;
  m1dPageReview = null;
  m1dFrozenPageRequest = null;
  m1dPageReviewDirty = false;
  m1dTextRangesValue = "";
  m1dReviewImageRedactionValue = "";
  m1dReviewTextSelected = true;
  m1dReviewImageSelected = true;
  if (m1dReviewImageUrl) URL.revokeObjectURL(m1dReviewImageUrl.url);
  m1dReviewImageUrl = null;
}

async function runM1dBrowserOperation(action: () => Promise<void>): Promise<void> {
  if (m1dBrowserOperationPending) return;
  m1dBrowserOperationPending = true;
  m1dBrowserNotice = "";
  updateM1dReferenceBrowserPanel();
  if (!packScreen) renderChatPanel();
  try {
    await action();
  } catch (error) {
    m1dBrowserNotice = rendererErrorText(error);
  } finally {
    m1dBrowserOperationPending = false;
    if (packScreen) updateM1dReferenceBrowserPanel();
    else render();
  }
}

async function handoffM1dBrowser(takeOver: boolean): Promise<void> {
  const browserId = m1dReferenceBrowserState?.browserId;
  await runM1dBrowserOperation(async () => {
    const state = m1dReferenceBrowserState;
    if (!state || state.kind !== "ready") throw new Error("The browser is not available.");
    if (takeOver) {
      await window.demoCreator.referenceBrowser.takeOver(state.browserId, state.controlEpoch);
    } else {
      await window.demoCreator.referenceBrowser.giveControlBack(state.browserId, state.controlEpoch);
    }
    if (m1dReferenceBrowserState?.browserId === state.browserId) {
      m1dReferenceBrowserState = await window.demoCreator.referenceBrowser.stateV3(state.browserId);
    }
    render();
  });
  if (takeOver && browserId) {
    await focusM1dBrowserAfterTakeover(browserId);
  } else if (typeof document !== "undefined" &&
      (!document.activeElement || document.activeElement === document.body)) {
    document.getElementById("m1d-browser-more")?.focus();
  }
}

async function navigateM1dReferenceBrowser(value: string): Promise<void> {
  const address = normalizeBrowserAddress(value);
  if (!address) return;
  await runM1dBrowserOperation(async () => {
    const state = m1dReferenceBrowserState;
    if (!state || state.kind !== "ready") throw new Error("The reference browser is not available.");
    m1dAddressValue = address;
    m1dBrowserNotice = "Opening the page…";
    updateM1dReferenceBrowserPanel();
    const result = await window.demoCreator.referenceBrowser.navigateReference(
      state.browserId,
      address
    );
    const current = m1dReferenceBrowserState;
    if (!current || current.kind !== "ready" || current.browserId !== state.browserId ||
        current.ownerGeneration !== state.ownerGeneration) return;
    const newerCompletion = current.navigationGeneration > result.navigationGeneration ||
      (current.navigationGeneration === result.navigationGeneration &&
        current.pageRevision >= result.pageRevision &&
        current.navigationStatus !== "loading" && result.navigationStatus === "loading");
    if (!newerCompletion) {
      m1dReferenceBrowserState = result;
      m1dAddressValue = result.address ?? address;
    } else if (current.navigationStatus === "loaded" && current.address) {
      m1dAddressValue = current.address;
    }
  });
}

async function submitM1dBrowserAddress(value: string): Promise<void> {
  if (!normalizeBrowserAddress(value) || m1dBrowserOperationPending) return;
  if (m1dReferenceBrowserState?.kind !== "ready") {
    await openSharedBrowser();
  }
  if (m1dReferenceBrowserState?.kind === "ready") {
    await navigateM1dReferenceBrowser(value);
  }
}

async function navigateM1dBrowserHistory(action: "back" | "forward" | "reload"): Promise<void> {
  await runM1dBrowserOperation(async () => {
    const state = m1dReferenceBrowserState;
    if (!state || state.kind !== "ready") throw new Error("The reference browser is not available.");
    const api = window.demoCreator.referenceBrowser;
    const result = action === "back"
      ? await api.goBack(state.browserId)
      : action === "forward"
        ? await api.goForward(state.browserId)
        : await api.reloadReference(state.browserId);
    const current = m1dReferenceBrowserState;
    if (!current || current.kind !== "ready" || current.browserId !== state.browserId ||
        current.ownerGeneration !== state.ownerGeneration) return;
    if (result.navigationGeneration >= current.navigationGeneration) {
      m1dReferenceBrowserState = result;
      m1dAddressValue = result.address ?? m1dAddressValue;
    }
  });
}

async function readM1dPage(): Promise<void> {
  await runM1dBrowserOperation(async () => {
    if (m1dPageReviewDirty) {
      throw new Error("Update or remove the current snapshot edits before adding a replacement.");
    }
    const state = m1dReferenceBrowserState;
    const referenceId = m1dReferenceId;
    if (!state || state.kind !== "ready" || !referenceId) {
      throw new Error("The saved-reference browser is not available.");
    }
    if (state.collectorCapabilities.viewportRevision !== "supported" ||
        (m1dPageRepresentation !== "viewport" &&
          state.collectorCapabilities.textVisibility !== "supported")) {
      throw new Error("This host cannot safely read the selected page representation.");
    }
    const selection = getChatSelection();
    if (selection.error) throw new Error(selection.error);
    if (!selection.editionIds.length) throw new Error("Choose at least one edition before reading a page.");
    const selectedReferenceIds = [...new Set([
      ...selection.referenceContexts.map((item) => item.referenceId),
      referenceId
    ])];
    const pageReference = project?.references.find((item) => item.id === referenceId);
    if (!pageReference) throw new Error("The saved page reference is no longer in the project.");
    const pageRepresentation = getReferenceRepresentation(pageReference);
    if (!pageRepresentation) throw new Error("The saved page reference is not available for chat.");
    const references = [...selection.referenceContexts];
    if (!references.some((item) => item.referenceId === referenceId)) {
      references.push({ referenceId, representation: pageRepresentation });
    }
    let prepared: FrozenPageRequestV3 | null = null;
    m1dPageAcquisitionPending = true;
    renderChatPanel();
    m1dBrowserNotice = "Adding a page snapshot to Chat…";
    updateM1dReferenceBrowserPanel();
    try {
      const api = window.demoCreator.referenceBrowser;
      prepared = await api.prepareReviewedPageRequest({
        message: chatMessageInput.value,
        targetEditionIds: selection.editionIds,
        selectedReferenceIds,
        references,
        pageReferenceId: referenceId,
        modelId: selectedModelId,
        ...(selectedReasoningEffort ? { reasoningEffort: selectedReasoningEffort } : {})
      });
      m1dPageAcquisitionRequest = prepared;
      updateM1dReferenceBrowserPanel();
      const evidence = await api.readPageLocal({
        protocolVersion: 3,
        browserId: state.browserId,
        requestId: prepared.requestId,
        referenceId,
        expectedOwnerGeneration: state.ownerGeneration,
        expectedNavigationGeneration: state.navigationGeneration,
        expectedPageRevision: state.pageRevision,
        expectedControlEpoch: state.controlEpoch,
        representation: m1dPageRepresentation
      });
      const review = await api.beginPageReview({
        requestId: evidence.requestId,
        evidenceId: evidence.evidenceId,
        expectedEvidenceRevision: evidence.evidenceRevision,
        expectedPayloadSha256: evidence.payloadSha256,
        selection: {
          text: evidence.representations.text !== undefined,
          png: Boolean(evidence.representations.png)
        }
      });
      if (m1dCancelledPageRequestId === prepared.requestId) return;
      const previousRequestId = m1dPageEvidence?.requestId;
      m1dPageEvidence = evidence;
      m1dPageReview = review;
      m1dFrozenPageRequest = prepared;
      m1dReviewTextSelected = evidence.representations.text !== undefined;
      m1dReviewImageSelected = Boolean(evidence.representations.png);
      m1dTextRangesValue = "";
      m1dReviewImageRedactionValue = "";
      m1dPageReviewDirty = false;
      if (m1dReviewImageUrl) URL.revokeObjectURL(m1dReviewImageUrl.url);
      m1dReviewImageUrl = null;
      if (previousRequestId && previousRequestId !== evidence.requestId) {
        await api.cancelPageRead({ requestId: previousRequestId });
      }
      m1dBrowserNotice = "Snapshot added to Chat. Open its details to inspect it.";
    } catch (error) {
      if (prepared) {
        try { await window.demoCreator.referenceBrowser.cancelPageRead({ requestId: prepared.requestId }); }
        catch { /* The browser may already have closed during cancellation. */ }
      }
      if (m1dCancelledPageRequestId !== prepared?.requestId) throw error;
      m1dBrowserNotice = "Snapshot capture cancelled.";
    } finally {
      m1dPageAcquisitionPending = false;
      m1dPageAcquisitionRequest = null;
      m1dCancelledPageRequestId = null;
      updateM1dReferenceBrowserPanel();
    }
  });
}

async function updateM1dPageReview(): Promise<void> {
  await runM1dBrowserOperation(async () => {
    await refreshM1dPageReviewNow();
    m1dBrowserNotice = "Preview updated. Use Chat Send to send this snapshot.";
    render();
  });
}

async function refreshM1dPageReviewNow(): Promise<void> {
  const evidence = m1dPageEvidence;
  if (!evidence) throw new Error("Read the page before updating its preview.");
  if (!m1dReviewTextSelected && !m1dReviewImageSelected) {
    throw new Error("Choose visible text, the viewport image, or both.");
  }
  const selection = {
    text: m1dReviewTextSelected && evidence.representations.text !== undefined,
    png: m1dReviewImageSelected && Boolean(evidence.representations.png)
  };
  const textRanges = selection.text ? parseTextRedactionRanges(m1dTextRangesValue) : undefined;
  const imageRedactions = selection.png ? parseRedactionRectangles(m1dReviewImageRedactionValue, 1) : undefined;
  const api = window.demoCreator.referenceBrowser;
  if (m1dPageReview) {
    m1dPageReview = await api.updatePageReview({
      reviewId: m1dPageReview.reviewId,
      expectedReviewRevision: m1dPageReview.reviewRevision,
      selection,
      ...(textRanges ? { textRanges } : {}),
      ...(imageRedactions ? { imageRedactions } : {})
    });
  } else {
    let review = await api.beginPageReview({
      requestId: evidence.requestId,
      evidenceId: evidence.evidenceId,
      expectedEvidenceRevision: evidence.evidenceRevision,
      expectedPayloadSha256: evidence.payloadSha256,
      selection
    });
    if (textRanges?.length || imageRedactions?.length) {
      review = await api.updatePageReview({
        reviewId: review.reviewId,
        expectedReviewRevision: review.reviewRevision,
        selection,
        ...(textRanges ? { textRanges } : {}),
        ...(imageRedactions ? { imageRedactions } : {})
      });
    }
    m1dPageReview = review;
  }
  m1dPageReviewDirty = false;
}

async function removeM1dPageSnapshot(): Promise<void> {
  await runM1dBrowserOperation(async () => {
    const requestId = m1dPageEvidence?.requestId;
    if (requestId) await window.demoCreator.referenceBrowser.cancelPageRead({ requestId });
    clearM1dPageData();
    m1dBrowserNotice = "The page snapshot was removed from Chat.";
    render();
  });
}

async function cancelM1dPageRequest(requestId = m1dPageEvidence?.requestId ?? m1dPageReview?.requestId): Promise<void> {
  if (!requestId) return;
  if (m1dPageAcquisitionRequest?.requestId === requestId) {
    m1dCancelledPageRequestId = requestId;
    updateM1dReferenceBrowserPanel();
    try {
      await window.demoCreator.referenceBrowser.cancelPageRead({ requestId });
      m1dBrowserNotice = "Snapshot capture cancelled.";
    } catch (error) {
      if (m1dCancelledPageRequestId === requestId) m1dCancelledPageRequestId = null;
      m1dBrowserNotice = rendererErrorText(error, "The snapshot capture could not be cancelled.");
    }
    updateM1dReferenceBrowserPanel();
    return;
  }
  try {
    await window.demoCreator.referenceBrowser.cancelPageRead({ requestId });
    clearM1dPageData();
    m1dBrowserNotice = "The page request was cancelled.";
    render();
  } catch (error) {
    m1dBrowserNotice = rendererErrorText(error);
    updateM1dReferenceBrowserPanel();
  }
}

function parseRedactionRectangles(
  value: string,
  scale: number
): Array<{ x: number; y: number; width: number; height: number }> {
  if (!value.trim()) return [];
  if (!Number.isFinite(scale) || scale <= 0) throw new Error("The viewport scale is invalid.");
  return value.split(";").map((item) => {
    const numbers = item.split(",").map((part) => Number(part.trim()));
    if (numbers.length !== 4 || numbers.some((number) => !Number.isFinite(number))) {
      throw new Error("Enter image redactions as x,y,width,height values separated by semicolons.");
    }
    const [x, y, width, height] = numbers;
    if (x! < 0 || y! < 0 || width! <= 0 || height! <= 0) {
      throw new Error("Image redaction coordinates must be positive viewport values.");
    }
    return {
      x: Math.floor(x! * scale),
      y: Math.floor(y! * scale),
      width: Math.ceil(width! * scale),
      height: Math.ceil(height! * scale)
    };
  });
}

function parseTextRedactionRanges(value: string): Array<{ start: number; end: number }> {
  if (!value.trim()) return [];
  return value.split(";").map((item) => {
    const match = /^\s*(\d+)\s*-\s*(\d+)\s*$/u.exec(item);
    if (!match) throw new Error("Enter text ranges as start-end values separated by semicolons.");
    return { start: Number(match[1]), end: Number(match[2]) };
  });
}

async function sendM1dReviewedPage(): Promise<void> {
  if (localVoiceController?.sendBlocked) {
    setNotice("Stop local voice input before you send.", true);
    renderChatPanel();
    return;
  }
  await runM1dBrowserOperation(async () => {
    const review = m1dPageReview;
    const evidence = m1dPageEvidence;
    const frozen = m1dFrozenPageRequest;
    if (!review || !evidence || !review.maySend || m1dPageReviewDirty) {
      throw new Error("Update the selected page preview before Chat Send.");
    }
    const selection = getChatSelection();
    const currentReferenceIds = [...new Set([
      ...selection.referenceContexts.map((item) => item.referenceId),
      ...(m1dReferenceId ? [m1dReferenceId] : [])
    ])];
    if (!frozen || selection.error || chatMessageInput.value !== frozen.message ||
        selectedModelId !== frozen.modelId ||
        (selectedReasoningEffort || undefined) !== frozen.reasoningEffort ||
        JSON.stringify(selection.editionIds) !== JSON.stringify(frozen.targetEditionIds) ||
        JSON.stringify(currentReferenceIds) !== JSON.stringify(frozen.selectedReferenceIds) ||
        frozen.projectVersion !== version) {
      await cancelM1dPageRequest();
      throw new Error("The chat message, selected references, target, model, or project changed. Prepare and review again.");
    }
    if (!chatState || chatBusy || chatRequestActive || metadataNeedsRetry || chatModeSelect.value !== "interactive") {
      throw new Error("Finish the current chat operation and select Interactive before sending.");
    }
    if ((chatCandidate || chatBatchCandidate) &&
        (!proposalMatchesChatScope(selection) || isPendingChatProposalStale())) {
      throw new Error(!proposalMatchesChatScope(selection)
        ? "Return to the pending proposal’s targets or discard it before sending."
        : "Refresh or discard the stale proposal before sending.");
    }
    const priorCandidate = chatCandidate;
    const priorBatchCandidate = chatBatchCandidate;
    const hadPriorProposal = Boolean(priorCandidate || priorBatchCandidate);
    const generation = ++chatRequestGeneration;
    chatBusy = true;
    chatRequestActive = true;
    chatRequestDispatched = false;
    chatStream = null;
    clearChatRequestDetails();
    updateHeader();
    renderChatPanel();
    const targetEditionIds = [...frozen.targetEditionIds].sort();
    if (!chatState.sessions.some((session) => session.id === frozen.sessionId)) {
      chatState.sessions.push({
        id: frozen.sessionId,
        editionIds: targetEditionIds,
        archived: false
      });
    }
    currentChatSessionId = frozen.sessionId;
    chatSessionScopeOverride = targetEditionIds;
    const priorProposalEntry = chatState.messages
      .filter((entry) => entry.sessionId === frozen.sessionId && entry.outcome === "candidate")
      .at(-1);
    if (priorProposalEntry && priorCandidate) {
      chatProposalHistory.set(priorProposalEntry.id, priorCandidate);
    } else if (priorProposalEntry && priorBatchCandidate) {
      chatProposalHistory.set(priorProposalEntry.id, priorBatchCandidate);
    }
    activeChatMessageId = appendChatMessage(
      "user",
      frozen.message,
      "pending",
      undefined,
      false,
      frozen.userMessageId,
      {
        sessionId: frozen.sessionId,
        targetEditionIds,
        deliveryOutcome: "pending"
      }
    ) ?? "";
    if (!activeChatMessageId || !(await persistChatState())) {
      chatBusy = false;
      chatRequestActive = false;
      if (activeChatMessageId) updateChatOutcome(activeChatMessageId, "not-sent");
      renderChatPanel();
      throw new Error("The request was not sent because chat state could not be saved.");
    }
    chatFailure = null;
    chatTranscriptQuiet = true;
    chatHistory.setAttribute("aria-live", "off");
    chatHistory.setAttribute("aria-busy", "true");
    chatRequestStatus.textContent = "Sending message";
    const unsubscribe = beginChatStream(frozen.targetEditionIds, generation);
    try {
      chatRequestDispatched = true;
      const result = await window.demoCreator.referenceBrowser.sendWithReviewedPage({
        requestId: review.requestId,
        reviewId: review.reviewId,
        expectedReviewRevision: review.reviewRevision,
        expectedPayloadSha256: review.payloadSha256
      });
      if (generation !== chatRequestGeneration) return;
      if (!result.assistantMessageId || result.sessionId !== frozen.sessionId) {
        throw new Error("The reviewed-page response did not match its saved chat turn.");
      }
      const { hasStoryChanges, keepPriorProposal } = updateChatProposalAfterSend(
        result.candidate,
        priorCandidate,
        priorBatchCandidate,
        priorProposalEntry
      );
      chatBatchRequestDetails = result.details;
      chatRequestDetails = null;
      bindChatStreamNode(result.assistantMessageId);
      chatStream = null;
      updateChatOutcome(activeChatMessageId, "sent");
      const assistantOutcome: ChatHistoryEntry["outcome"] =
        keepPriorProposal ? "sent" : "candidate";
      const assistantId = appendChatMessage(
        "assistant",
        result.candidate.message ||
          `Proposed ${result.candidate.editions.reduce((total, edition) => total + edition.diff.length, 0)} changes.`,
        assistantOutcome,
        assistantOutcome === "candidate" ? "candidate-diff" : undefined,
        false,
        result.assistantMessageId,
        {
          sessionId: frozen.sessionId,
          targetEditionIds,
          requestId: result.candidate.requestId,
          deliveryOutcome: "sent"
        }
      );
      if (assistantOutcome === "candidate" && assistantId) {
        chatProposalHistory.set(assistantId, result.candidate);
      }
      chatRequestStatus.textContent = "Response complete";
      markComposerDraftChange(chatMessageInput.value, "");
      chatMessageInput.value = "";
      composerValueBeforeInput = "";
      chatMentions.splice(0);
      clearM1dPageData();
      m1dBrowserNotice = "The selected page was sent with Chat.";
      chatRequestActive = false;
      renderChatPanel();
      const metadataSaved = result.metadataError ? false : await persistChatState();
      if (keepPriorProposal) {
        setNotice("No changes to the pending proposal. It remains available for review.");
      } else if (hadPriorProposal) {
        setNotice("The replacement proposal is ready. Review and apply it to accept these changes.");
      } else {
        setNotice("The proposal is ready. Review and apply it to accept these changes.");
      }
      if (result.metadataError) retainChatMetadataError(result.metadataError);
      else if (!metadataSaved) setNotice("Response complete. Retry saving chat metadata before another Send.", true);
    } catch (error) {
      if (generation === chatRequestGeneration) {
        markChatStreamIncomplete();
        updateChatOutcome(activeChatMessageId, chatRequestDispatched ? "failed" : "not-sent");
        const message = rendererErrorText(error);
        const failedStream = getActiveChatStream();
        const streamText = failedStream?.text ?? "";
        const streamMessageId = failedStream?.messageId ?? newId();
        bindChatStreamNode(streamMessageId, "error");
        chatStream = null;
        const errorMessageId = appendChatMessage(
          "assistant",
          streamText || message,
          streamText ? "interrupted" : "failed",
          undefined,
          false,
          streamMessageId,
          {
            sessionId: frozen.sessionId,
            targetEditionIds,
            ...(failedStream?.requestId ? { requestId: failedStream.requestId } : {}),
            deliveryOutcome: streamText ? "interrupted" : "failed"
          }
        );
        if (errorMessageId) chatFailure = {
          messageId: errorMessageId,
          requestId: failedStream?.requestId ?? "",
          retry: () => sendM1dReviewedPage()
        };
        chatRequestStatus.textContent = message;
        setNotice(message, true);
        await persistChatState();
        throw error;
      }
    } finally {
      unsubscribe();
      if (generation === chatRequestGeneration) {
        chatBusy = false;
        chatRequestActive = false;
        chatTranscriptQuiet = false;
        activeChatMessageId = "";
        render();
      }
    }
  });
}

async function closeM1dReferenceBrowser(): Promise<void> {
  await runM1dBrowserOperation(async () => {
    const state = m1dReferenceBrowserState;
    if (!state) {
      m1dBrowserPaneOpen = false;
      m1dBrowserTabActive = false;
      render();
      return;
    }
    m1dBrowserCleanup.remember(state.browserId);
    updateM1dCleanupButton();
    const result = await window.demoCreator.referenceBrowser.close(state.browserId);
    m1dBrowserCleanup.complete(state.browserId, result);
    updateM1dCleanupButton();
    const closedCurrentBrowser =
      m1dReferenceBrowserState?.browserId === state.browserId;
    if (closedCurrentBrowser) {
      clearM1dPageData();
      m1dReferenceBrowserState = null;
    }
    m1dBrowserNotice = "Browser closed.";
    if (closedCurrentBrowser) {
      m1dBrowserPaneOpen = Boolean(packScreen && packChatWorkspaceSnapshot);
    }
    render();
  });
  if (!m1dBrowserPaneOpen && !m1dReferenceBrowserState) {
    const canvasTab = typeof canvasTabs !== "undefined"
      ? canvasTabs.querySelector<HTMLElement>('[role="tab"]')
      : null;
    if (canvasTab) canvasTab.focus();
    else if (typeof canvasTitle !== "undefined") {
      canvasTitle.tabIndex = -1;
      canvasTitle.focus();
    }
  }
}

function updateM1dCleanupButton(): void {
  // Cleanup is an internal lifecycle state and never creates an end-user control.
}

function focusReferenceInput(): void {
  document.querySelector<HTMLTextAreaElement>("#resource-intake-input")?.focus();
}

function syncReferenceImageSelectionButtons(): void {
  for (const action of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-resource-chat-selection]"))) {
    const selected = selectedResourceContent.has(action.dataset.resourceChatSelection ?? "");
    const title = action.dataset.resourceChatSelectionTitle ?? "reference";
    updateFluentButton(action, {
      children: fluentTextElement("span", selected ? "Remove from Chat" : "Add to Chat")
    });
    action.setAttribute("aria-label", selected ? `Remove ${title} from Chat` : `Add ${title} to Chat`);
    action.setAttribute("aria-pressed", String(selected));
  }
}

function referenceRow(reference: DemoReference): HTMLElement {
  const row = document.createElement("article");
  row.className = "reference-row";
  row.dataset.referenceId = reference.id;
  row.tabIndex = -1;
  const details = document.createElement("div");
  details.className = "reference-details";
  const title = reference.title?.trim() || reference.uri.split("/").at(-1) || reference.uri;
  const heading = document.createElement("div");
  heading.className = "reference-title-row";
  const titleHeading = textElement("h2", title);
  titleHeading.id = `reference-title-${reference.id}`;
  row.setAttribute("aria-labelledby", titleHeading.id);
  heading.append(titleHeading);
  const isLinkReference = reference.kind === "webPage" || reference.kind === "figma";
  const linkMetadataCurrent = !isLinkReference || reference.preview?.sourceUrl === reference.uri;
  const kind = linkMetadataCurrent ? reference.preview?.kind ?? reference.kind : reference.kind;
  const kindLabel = kind.startsWith("github-") ? "GitHub"
    : ({ youtube: "YouTube", vimeo: "Vimeo", loom: "Loom", figma: "Figma",
      "microsoft-stream": "Microsoft Stream", screenshot: "Image", image: "Image",
      walkthroughVideo: "Video", video: "Video", document: "Document", webPage: "Link",
      page: "Link", documentation: "Documentation", pdf: "PDF", office: "Office" } as Record<string, string>)[kind] ?? "Link";
  heading.append(fluentBadge(kindLabel));
  if (linkMetadataCurrent && reference.preview?.status === "sign-in-needed") {
    heading.append(fluentBadge("Needs sign-in to read", "warning"));
  }
  if (reference.annotations) heading.append(fluentBadge("Marked up"));
  details.append(heading);
  if (linkMetadataCurrent && reference.preview?.siteName) {
    details.append(textElement("p", reference.preview.siteName, "reference-site"));
  }
  const uri = textElement("p", reference.uri, "reference-uri");
  uri.title = reference.uri;
  uri.querySelector<HTMLElement>(".fui-Text")?.setAttribute("title", reference.uri);
  details.append(uri);
  if (reference.notes) {
    details.append(textElement("p", reference.notes, "reference-notes"));
  }
  const linkedEditions = project?.editions.filter((edition) => edition.referenceIds.includes(reference.id)) ?? [];
  details.append(textElement(
    "p",
    linkedEditions.length
      ? `Linked to ${linkedEditions.map((edition) => edition.name).join(", ")}`
      : "Not linked to an edition",
    "reference-link-state"
  ));
  const saved = savedProject?.references.find((item) => item.id === reference.id);
  const unchanged = saved?.uri === reference.uri && saved.kind === reference.kind;
  const savedMetadataUnchanged = Boolean(saved && unchanged &&
    resourcePreviewIdentity(saved) === resourcePreviewIdentity(reference));
  const actions = document.createElement("div");
  actions.className = "reference-actions";
  const isImage = reference.kind === "screenshot";
  if (reference.kind === "webPage" || reference.kind === "figma") {
    const metadataPreviewButton = button("Preview metadata", () => showResourceMetadataPreview(reference), {
      disabled: !savedMetadataUnchanged,
      ariaLabel: `Preview metadata for ${title}`
    });
    metadataPreviewButton.title = "Preview saved metadata and thumbnail without opening the link.";
    actions.append(metadataPreviewButton);
    actions.append(button("Open link", () => window.demoCreator.openReference(reference.id), {
      disabled: !unchanged, ariaLabel: `Open ${title}`
    }));
    const appBrowserButton = button("Open in app browser", () => {
      void openM1dReferenceBrowser(reference.id);
    }, {
      disabled: !unchanged || isWorkspaceBusy() || projectConflict ||
        Boolean(m1dReferenceBrowserState && m1dReferenceBrowserState.kind === "ready"),
      ariaLabel: `Open ${title} in app browser`,
      title: "Open this saved link in the app-owned browser."
    });
    actions.append(appBrowserButton);
  } else if (reference.kind === "document" &&
      [".md", ".markdown", ".txt"].includes(reference.uri.toLowerCase().slice(reference.uri.lastIndexOf(".")))) {
    actions.append(button("Preview text", () => showDocumentTextPreview(reference), {
      disabled: !unchanged, ariaLabel: `Preview text for ${title}`
    }));
  } else if (reference.kind !== "document" && !isImage) {
    actions.append(button("Preview", () => showPreview(reference), {
      disabled: !unchanged, ariaLabel: `Preview ${title}`
    }));
  }
  const selected = selectedResourceContent.has(reference.id);
  const selectionAction = button(selected ? "Remove from Chat" : "Add to Chat", () => {
    if (selectedResourceContent.has(reference.id)) selectedResourceContent.delete(reference.id);
    else selectedResourceContent.add(reference.id);
    syncReferenceImageSelectionButtons();
    renderChatPanel();
  }, {
    disabled: !selected && (!unchanged || resourceBusy || projectConflict),
    appearance: selected ? "secondary" : "primary",
    ariaLabel: selected ? `Remove ${title} from Chat` : `Add ${title} to Chat`
  });
  const selectionControl = selectionAction.querySelector<HTMLButtonElement>("button");
  if (!selectionControl) throw new Error("The Chat selection button could not be loaded.");
  selectionControl.dataset.resourceChatSelection = reference.id;
  selectionControl.dataset.resourceChatSelectionTitle = title;
  selectionControl.setAttribute("aria-pressed", String(selected));
  actions.append(selectionAction);
  if (reference.kind === "document" || reference.kind === "walkthroughVideo") {
    details.append(textElement("p", reference.kind === "walkthroughVideo"
      ? "Metadata only for enrichment. Video content-aware Send is unsupported and is blocked."
      : reference.uri.toLowerCase().endsWith(".docx")
      ? "Metadata only for enrichment. Explicit chat Send supplies original DOCX bytes to gpt-6.1-sol only."
      : "UTF-8 text is available for preview and explicit chat Send.", "resource-availability"));
  }
  const menuActions = [
    { label: "Edit reference details", ariaLabel: `Edit ${title} details`,
      onClick: () => editReference(reference.id) },
    ...(isLinkReference ? [{ label: "Refresh link metadata",
      ariaLabel: `Refresh link metadata for ${title}; performs an anonymous metadata fetch`,
      onClick: () => refreshLinkMetadata(reference.id) }] : []),
    { label: "Remove reference", ariaLabel: `Remove ${title}`, disabled: linkedEditions.length > 0,
      onClick: () => removeReference(reference.id) }
  ];
  actions.append(documentMenu(actions, `Reference actions for ${title}`, menuActions));
  if (linkedEditions.length > 0) {
    actions.append(textElement("small", "Unlink it from each edition before removal.", "action-hint"));
  }
  const preview = isImage ? document.createElement("button") : document.createElement("div");
  if (isImage) {
    (preview as HTMLButtonElement).type = "button";
    preview.className = "reference-thumbnail reference-thumbnail-button";
    preview.dataset.referenceId = reference.id;
    preview.dataset.imageViewerOrigin = "library";
    preview.setAttribute("aria-label", `Open ${title} image`);
    preview.setAttribute("aria-busy", "true");
    (preview as HTMLButtonElement).disabled = !unchanged || Boolean(projectConflict);
    preview.addEventListener("click", () => {
      void showImageMarkup(reference, preview as HTMLButtonElement, "library");
    });
  } else {
    preview.className = "reference-thumbnail";
    preview.append(fluentIcon(reference.kind === "walkthroughVideo" ? "video"
      : reference.kind === "document" ? "document" : "link"));
    preview.setAttribute("aria-label", `${title} preview`);
  }
  if (isImage) preview.append(fluentIcon("image"));
  const previewWrap = document.createElement("div");
  previewWrap.className = "reference-preview-wrap";
  previewWrap.append(preview);
  const previewFailure = document.createElement("div");
  previewFailure.className = "reference-preview-failure";
  previewFailure.hidden = true;
  previewFailure.append(textElement("span", "Preview unavailable"));
  const projectPath = activeProjectFilePath;
  const expectedVersion = version;
  const identity = resourcePreviewIdentity(reference);
  const cacheKey = JSON.stringify([projectPath, expectedVersion, identity]);
  let request: Promise<ResourcePreview> | undefined;
  const retryPreview = button("Retry preview", () => {
    referencePreviews.delete(cacheKey);
    render();
  }, { ariaLabel: `Retry preview for ${title}` });
  retryPreview.hidden = true;
  previewFailure.append(retryPreview);
  previewWrap.append(previewFailure);
  const shouldLoadThumbnail = isImage || reference.kind === "walkthroughVideo" ||
    (isLinkReference && Boolean(reference.preview?.thumbnail));
  if (unchanged && linkMetadataCurrent && shouldLoadThumbnail) {
    const showPreviewFailure = (): void => {
      previewFailure.hidden = false;
      retryPreview.hidden = false;
      if (isImage) preview.setAttribute("aria-busy", "false");
      if (referencePreviews.get(cacheKey) === request) referencePreviews.delete(cacheKey);
    };
    request = referencePreviews.get(cacheKey);
    if (!request) {
      request = window.demoCreator.getResourcePreview(reference.id, expectedVersion);
      referencePreviews.set(cacheKey, request);
      void request.catch(() => referencePreviews.delete(cacheKey));
    }
    void request.then(result => {
      if (!preview.isConnected ||
          !isCurrentResourcePreview(reference.id, projectPath, expectedVersion, identity)) return;
      const expectedMode = isImage ? "image" : reference.kind === "walkthroughVideo" ? "video-poster" : "link-thumbnail";
      if (result.referenceId !== reference.id || result.projectVersion !== expectedVersion ||
          result.mode !== expectedMode || !result.dataUrl ||
          (isImage && reference.sha256 && result.sourceSha256 !== reference.sha256)) {
        showPreviewFailure();
        return;
      }
      const image = document.createElement("img");
      image.alt = isImage ? title : `${title} preview`;
      image.src = result.dataUrl;
      image.addEventListener("error", () => {
        if (image.parentElement) image.remove();
        showPreviewFailure();
      }, { once: true });
      preview.append(image);
      if (isImage) preview.setAttribute("aria-busy", "false");
    }).catch(() => {
      if (preview.isConnected) showPreviewFailure();
    });
  }
  row.append(previewWrap, details, actions);
  return row;
}

function resourcePreviewIdentity(reference: DemoReference): string {
  return JSON.stringify([
    reference.id, reference.kind, reference.uri, reference.title ?? null, reference.notes ?? null,
    reference.sha256 ?? null, reference.byteLength ?? null, reference.preview ?? null, reference.annotations ?? null
  ]);
}

function isCurrentResourcePreview(
  referenceId: string,
  projectPath: string | null,
  expectedVersion: string,
  identity: string
): boolean {
  const current = project?.references.find(reference => reference.id === referenceId);
  return activeProjectFilePath === projectPath && version === expectedVersion &&
    Boolean(current && resourcePreviewIdentity(current) === identity);
}

async function refreshLinkMetadata(referenceId: string): Promise<void> {
  if (!project || !activeProjectFilePath || isWorkspaceBusy() || projectConflict) return;
  const initial = project.references.find(reference => reference.id === referenceId);
  if (!initial || !["webPage", "figma"].includes(initial.kind)) return;
  try { await flushProjectEdits(); }
  catch (error) {
    resourceTargetState = "error";
    resourceNotice = rendererErrorText(error);
    if (view.kind === "references") render();
    return;
  }
  const filePath = activeProjectFilePath;
  const expectedVersion = version;
  const reference = project?.references.find(item => item.id === referenceId);
  if (!filePath || !reference || !["webPage", "figma"].includes(reference.kind)) return;
  const identity = resourcePreviewIdentity(reference);
  resourceBusy = true;
  resourceRefreshingMetadata = true;
  resourceNotice = "Refreshing link metadata with an anonymous metadata fetch.";
  render();
  lockWorkspace();
  try {
    const updated = await window.demoCreator.refreshResourceLink(referenceId, expectedVersion, false);
    const current = project?.references.find(item => item.id === referenceId);
    if (activeProjectFilePath !== filePath || version !== expectedVersion ||
        !current || resourcePreviewIdentity(current) !== identity) {
      throw new Error("The reference changed before metadata refresh completed.");
    }
    const index = project!.references.findIndex(item => item.id === referenceId);
    project!.references[index] = updated;
    changed();
    await flushProjectEdits();
    resourceTargetState = "idle";
    if (!resourceEnrichmentFailed) resourceNotice = "Link metadata refreshed with an anonymous metadata fetch.";
  } catch (error) {
    resourceTargetState = "error";
    resourceNotice = `Link metadata refresh failed: ${rendererErrorText(error)}`;
  } finally {
    resourceBusy = false;
    resourceRefreshingMetadata = false;
    lockWorkspace();
    render();
  }
}

function showDocumentTextPreview(reference: DemoReference): void {
  const generation = ++previewDialogGeneration;
  const projectPath = activeProjectFilePath;
  const expectedVersion = version;
  const identity = resourcePreviewIdentity(reference);
  const title = reference.title?.trim() || reference.uri;
  previewTitle.textContent = `${title} — text`;
  previewContent.classList.add("resource-preview-content");
  previewContent.replaceChildren();
  previewContent.setAttribute("aria-busy", "true");
  previewError.textContent = "";
  const panel = document.createElement("section");
  panel.className = "resource-preview-panel";
  const state = textElement("p", "Loading text preview…", "resource-preview-state");
  state.setAttribute("role", "status");
  state.setAttribute("aria-live", "polite");
  panel.append(state);
  previewContent.append(panel);
  if (!previewDialog.open) previewDialog.showModal();
  void window.demoCreator.getResourcePreview(reference.id, expectedVersion).then(result => {
    if (generation !== previewDialogGeneration) return;
    if (!isCurrentResourcePreview(reference.id, projectPath, expectedVersion, identity)) {
      state.textContent = "This preview is no longer current. Close it and open the saved reference again.";
      previewContent.setAttribute("aria-busy", "false");
      return;
    }
    if (result.referenceId !== reference.id || result.projectVersion !== expectedVersion ||
        result.mode !== "document-text" || typeof result.text !== "string") {
      throw new Error(result.notice || "The text preview is unavailable.");
    }
    const text = document.createElement("pre");
    text.className = "resource-document-text";
    text.textContent = result.text;
    panel.append(text);
    state.textContent = "Text preview";
    previewContent.setAttribute("aria-busy", "false");
  }).catch(error => {
    if (generation !== previewDialogGeneration) return;
    state.textContent = "Text preview unavailable.";
    previewError.textContent = rendererErrorText(error);
    panel.append(button("Retry preview", () => showDocumentTextPreview(reference), {
      ariaLabel: `Retry text preview for ${title}`
    }));
    previewContent.setAttribute("aria-busy", "false");
  });
}

function showResourceMetadataPreview(reference: DemoReference): void {
  const generation = ++previewDialogGeneration;
  const projectPath = activeProjectFilePath;
  const expectedVersion = version;
  const identity = resourcePreviewIdentity(reference);
  const metadata = reference.preview;
  const isLinkReference = reference.kind === "webPage" || reference.kind === "figma";
  const metadataMatchesLink = isLinkReference && metadata?.sourceUrl === reference.uri;
  const currentThumbnail = metadataMatchesLink ? metadata?.thumbnail : undefined;
  const title = reference.title?.trim() || reference.uri;
  previewTitle.textContent = `${title} — preview`;
  previewContent.classList.add("resource-preview-content");
  previewContent.replaceChildren();
  previewContent.setAttribute("aria-busy", String(Boolean(currentThumbnail)));
  previewError.textContent = "";

  const panel = document.createElement("section");
  panel.className = "resource-preview-panel";
  const stateText = metadata && isLinkReference && !metadataMatchesLink
    ? "Saved metadata belongs to a different link. No thumbnail is shown for this link."
    : metadata?.status === "ready" ? "Public metadata was fetched without sign-in."
    : metadata?.status === "metadata-only" ? "Metadata only. Page content was not fetched."
    : metadata?.status === "sign-in-needed"
      ? "Needs sign-in to read. Authenticated page reading is not available in this preview."
    : metadata?.status === "failed" ? "Metadata could not be fetched."
    : metadata?.status === "not-fetched" ? "The link was saved, but metadata was not fetched."
    : "No link metadata is saved for this reference.";
  const state = textElement("p", stateText, "resource-preview-state");
  state.setAttribute("role", "status");
  state.setAttribute("aria-live", "polite");
  const refreshControl = (): HTMLElement => {
    const group = document.createElement("div");
    group.className = "resource-preview-refresh";
    group.append(textElement("p", "Refresh link metadata performs an anonymous metadata fetch.",
      "resource-preview-notice"));
    group.append(button("Refresh link metadata", () => {
      closePreviewDialog();
      run(() => refreshLinkMetadata(reference.id));
    }, { disabled: isWorkspaceBusy() || projectConflict,
      ariaLabel: `Refresh link metadata for ${title}; performs an anonymous metadata fetch` }));
    return group;
  };
  panel.append(state, textElement("p",
    "This preview shows saved details only. It does not open the link or read its page.",
    "resource-preview-boundary"));
  let hasRefreshControl = false;
  if (isLinkReference && (!metadataMatchesLink || metadata?.status === "failed")) {
    panel.append(refreshControl());
    hasRefreshControl = true;
  }

  const fields = document.createElement("dl");
  fields.className = "resource-preview-fields";
  const addField = (label: string, value: string | undefined): void => {
    if (!value) return;
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    fields.append(term, description);
  };
  addField("Type", metadataMatchesLink ? metadata?.kind : reference.kind);
  addField("Saved title", reference.title?.trim() || "No title saved");
  if (metadataMatchesLink && metadata?.title && metadata.title !== reference.title) {
    addField("Fetched title", metadata.title);
  }
  if (metadataMatchesLink) addField("Site", metadata?.siteName);
  addField("Link", reference.uri);
  if (metadata && !metadataMatchesLink) addField("Saved metadata source", metadata.sourceUrl);
  if (metadataMatchesLink && metadata?.resolvedUrl && metadata.resolvedUrl !== metadata.sourceUrl) {
    addField("Resolved link", metadata.resolvedUrl);
  }
  panel.append(fields);
  if (metadataMatchesLink && metadata?.notice) panel.append(textElement("p", metadata.notice, "resource-preview-notice"));

  const thumbnailStatus = textElement("p",
    currentThumbnail ? "Loading saved thumbnail…"
      : metadata?.thumbnail ? "Saved thumbnail belongs to a different link; no thumbnail is shown."
      : "No thumbnail was saved.",
    "resource-preview-thumbnail-status");
  thumbnailStatus.setAttribute("role", "status");
  thumbnailStatus.setAttribute("aria-live", "polite");
  panel.append(thumbnailStatus);
  previewContent.append(panel);
  if (!previewDialog.open) previewDialog.showModal();
  if (!currentThumbnail || !metadata) {
    previewContent.setAttribute("aria-busy", "false");
    return;
  }

  void window.demoCreator.getResourcePreview(reference.id, expectedVersion).then(result => {
    if (generation !== previewDialogGeneration) return;
    if (!isCurrentResourcePreview(reference.id, projectPath, expectedVersion, identity)) {
      thumbnailStatus.textContent = "This preview is no longer current. Close it and open the saved reference again.";
      previewContent.setAttribute("aria-busy", "false");
      return;
    }
    if (result.referenceId !== reference.id || result.projectVersion !== expectedVersion ||
        result.mode !== "link-thumbnail" || !result.dataUrl ||
        result.link?.sourceUrl !== metadata.sourceUrl ||
        result.link?.thumbnail?.uri !== currentThumbnail.uri ||
        result.link?.thumbnail?.sha256 !== currentThumbnail.sha256) {
      previewError.textContent = result.notice || "The saved thumbnail is not available for this reference version.";
      thumbnailStatus.textContent = "Preview unavailable.";
      panel.append(button("Retry preview", () => showResourceMetadataPreview(reference), {
        ariaLabel: `Retry preview for ${title}`
      }));
      if (!hasRefreshControl) panel.append(refreshControl());
      previewContent.setAttribute("aria-busy", "false");
      return;
    }
    const image = document.createElement("img");
    image.className = "resource-preview-thumbnail";
    image.alt = `${title} saved thumbnail`;
    image.src = result.dataUrl;
    image.addEventListener("error", () => {
      if (generation !== previewDialogGeneration) return;
      image.remove();
      thumbnailStatus.textContent = "Preview unavailable.";
      previewError.textContent = "The saved thumbnail could not be displayed.";
      panel.append(button("Retry preview", () => showResourceMetadataPreview(reference), {
        ariaLabel: `Retry preview for ${title}`
      }));
      if (!hasRefreshControl) panel.append(refreshControl());
      previewContent.setAttribute("aria-busy", "false");
    });
    panel.append(image);
    thumbnailStatus.textContent = "Saved thumbnail";
    previewContent.setAttribute("aria-busy", "false");
  }).catch(error => {
    if (generation !== previewDialogGeneration) return;
    if (!isCurrentResourcePreview(reference.id, projectPath, expectedVersion, identity)) {
      thumbnailStatus.textContent = "This preview is no longer current. Close it and open the saved reference again.";
    } else {
      thumbnailStatus.textContent = "Preview unavailable.";
      previewError.textContent = rendererErrorText(error);
      panel.append(button("Retry preview", () => showResourceMetadataPreview(reference), {
        ariaLabel: `Retry preview for ${title}`
      }));
      if (!hasRefreshControl) panel.append(refreshControl());
    }
    previewContent.setAttribute("aria-busy", "false");
  });
}

function closePreviewDialog(): void {
  previewDialogGeneration++;
  if (previewDialog.open) previewDialog.close();
}

async function showImageMarkup(
  reference: DemoReference,
  trigger: HTMLButtonElement,
  origin: "library" | "composer"
): Promise<void> {
  if (isWorkspaceBusy() || projectConflict || imageMarkupOpen || reference.kind !== "screenshot") return;
  imageMarkupOpen = true;
  const instance = ++imageMarkupViewerInstance;
  updateHeader();
  renderChatPanel();
  let shown = false;
  let host: HTMLElement | undefined;
  const restoreFocus = (): void => {
    const replacement = origin === "composer"
      ? Array.from(chatImageTiles.querySelectorAll<HTMLButtonElement>(".chat-image-open"))
        .find(item => item.dataset.referenceId === reference.id)
      : Array.from(document.querySelectorAll<HTMLButtonElement>(".reference-thumbnail-button"))
        .find(item => item.dataset.referenceId === reference.id);
    (trigger.isConnected ? trigger : replacement)?.focus();
    if (!trigger.isConnected && !replacement) {
      if (origin === "composer") chatMessageInput.focus();
      else document.querySelector<HTMLButtonElement>(".reference-list button")?.focus();
    }
  };
  try {
    await flushProjectEdits();
    const filePath = activeProjectFilePath;
    const sourceReference = project?.references.find(item => item.id === reference.id);
    if (!filePath || !project || !sourceReference || sourceReference.kind !== "screenshot") {
      throw new Error("This image is no longer available. Open the current reference again.");
    }
    const projectId = project.id;
    const source = {
      uri: sourceReference.uri,
      sha256: sourceReference.sha256,
      byteLength: sourceReference.byteLength
    };
    const snapshot = await window.demoCreator.getImageAnnotations(reference.id, version);
    if (snapshot.referenceId !== reference.id || snapshot.projectVersion !== version) {
      throw new Error("The image preview is no longer current. Open the current reference again.");
    }
    let expectedVersion = version;
    let expectedAnnotations = JSON.stringify(sourceReference.annotations ?? null);
    let expectedAnnotationRevision = sourceReference.annotations?.revisionId ?? null;
    let latestDraftRevision = 0;
    const currentReference = (): DemoReference | undefined =>
      project?.references.find(item => item.id === reference.id);
    const matchesOwner = (revision: number, savedVersion?: string): boolean => {
      const current = currentReference();
      return imageMarkupOpen && imageMarkupViewerInstance === instance &&
        activeProjectFilePath === filePath && project?.id === projectId &&
        (version === expectedVersion || (savedVersion !== undefined && version === savedVersion)) &&
        revision === latestDraftRevision && Boolean(current && current.kind === "screenshot" &&
          current.uri === source.uri && current.sha256 === source.sha256 &&
          current.byteLength === source.byteLength &&
          (current.annotations?.revisionId ?? null) === expectedAnnotationRevision &&
          JSON.stringify(current.annotations ?? null) === expectedAnnotations);
    };
    const assertCurrent = (revision: number): void => {
      if (!matchesOwner(revision)) {
        throw new Error("The image edit is no longer current. Reopen the image.");
      }
    };
    const stagedRevisions = new WeakMap<StagedImageAnnotations, number>();
    const closeEditor = (): void => {
      imageMarkupOpen = false;
      imageMarkupViewerInstance++;
      host?.remove();
      render();
      restoreFocus();
    };
    const createEditor = () => imageMarkupEditor({
      snapshot,
      title: sourceReference.title?.trim() || "Image",
      draftChanged: revision => { latestDraftRevision = revision; },
      stage: async (marks, revision) => {
        assertCurrent(revision);
        const staged = await window.demoCreator.stageImageAnnotations(
          reference.id, expectedVersion, snapshot.sourceSha256, marks);
        assertCurrent(revision);
        if (staged.referenceId !== reference.id || staged.projectVersion !== expectedVersion ||
            staged.binding.sourceSha256 !== snapshot.sourceSha256 ||
            staged.binding.sourceProjectVersion !== expectedVersion) {
          throw new Error("The rendered image is no longer current. Nothing was saved.");
        }
        stagedRevisions.set(staged, revision);
        return staged;
      },
      save: async (staged, revision) => {
        assertCurrent(revision);
        const persist = async (binding: ImageAnnotationBinding | null): Promise<void> => {
          assertCurrent(revision);
          const currentProject = project;
          if (!currentProject) throw new Error("The project is no longer open.");
          const nextProject = structuredClone(currentProject);
          const target = nextProject.references.find(item => item.id === reference.id);
          if (!target || target.kind !== "screenshot") {
            throw new Error("The image is no longer available. Reopen the current reference.");
          }
          if (binding) target.annotations = binding;
          else delete target.annotations;
          const result = await window.demoCreator.saveProject(nextProject, expectedVersion);
          const current = currentReference();
          if (!matchesOwner(revision, result.version) || !current ||
              JSON.stringify(current.annotations ?? null) !== expectedAnnotations) {
            throw new Error("The project changed while the image was saving. Reopen the image.");
          }
          project = nextProject;
          savedProject = structuredClone(nextProject);
          savedFingerprint = JSON.stringify(savedProject);
          lastQueuedFingerprint = savedFingerprint;
          expectedVersion = result.version;
          expectedAnnotations = JSON.stringify(binding);
          expectedAnnotationRevision = binding?.revisionId ?? null;
          version = result.version;
          projectConflict = false;
          projectAutosaveState = {
            ...projectAutosaveState, status: "saved", version: result.version,
            savedAt: Date.now(), pending: false, error: null
          };
          if (chatUndoId) {
            chatUndoId = null;
            chatAppliedChange = null;
            setChatStateMessage("Undo is no longer available because the project changed.");
          }
          if (chatBatchUndoId) {
            chatBatchUndoId = null;
            chatBatchAppliedChange = null;
            setChatStateMessage("Batch Undo is no longer available because the project changed.");
          }
          referencePreviews.clear();
          updateHeader();
          setNotice("Saved locally. Not sent to Copilot.");
        };
        if (staged) {
          if (stagedRevisions.get(staged) !== revision) {
            throw new Error("The rendered image does not match the current edit.");
          }
          await reviewAndPersistImageMarkup(
            staged,
            revision,
            candidate => matchesOwner(candidate),
            async () => {
              assertCurrent(revision);
              const reviewed = await window.demoCreator.reviewImageAnnotations(
                reference.id, expectedVersion, staged.binding.revisionId, staged.binding.renderedSha256);
              assertCurrent(revision);
              return reviewed;
            },
            persist
          );
        } else {
          await persist(null);
          assertCurrent(revision);
        }
      },
      close: () => editorDialog.close()
    });
    const editorDialog = {
      showModal: () => {
        host = createEditor();
        document.body.append(host);
      },
      close: closeEditor,
      remove: closeEditor,
      addEventListener: () => {}
    };
    m1dDialogs.guard(editorDialog, closeEditor);
    editorDialog.showModal();
    shown = true;
  } catch (error) {
    if (imageMarkupViewerInstance === instance) {
      setNotice(rendererErrorText(error), true);
    }
  } finally {
    if (!shown && imageMarkupViewerInstance === instance) {
      imageMarkupOpen = false;
      imageMarkupViewerInstance++;
      updateHeader();
      renderChatPanel();
      restoreFocus();
    }
  }
}

function editReference(referenceId: string): void {
  const reference = project?.references.find((item) => item.id === referenceId);
  if (!reference) {
    return;
  }
  const title = inputField(reference.title ?? "", () => undefined);
  const notes = inputField(reference.notes ?? "", () => undefined, { multiline: true, rows: 3 });
  const nativeDialog = document.createElement("dialog");
  nativeDialog.className = "dialog form-dialog";
  let dialog: FluentDialogElement;
  const form = document.createElement("form");
  nativeDialog.append(form);
  const heading = document.createElement("div");
  heading.className = "dialog-heading";
  heading.append(textElement("h2", "Edit reference"));
  heading.append(textElement("p", "The saved file path cannot be changed here. To replace media, add a new reference first."));
  form.append(heading);
  if (reference.kind === "webPage" || reference.kind === "figma") {
    const uri = inputField(reference.uri, () => undefined);
    uri.type = "url";
    form.append(labelFor("URL", uri));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      run(async () => {
        const nextUri = uri.value.trim();
        const titleValue = title.value.trim();
        const notesValue = notes.value.trim();
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(nextUri);
        } catch {
          throw new Error("Enter an absolute HTTP or HTTPS link.");
        }
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          throw new Error("Use an HTTP or HTTPS link.");
        }
        reference.uri = nextUri;
        if (titleValue) {
          reference.title = titleValue;
        } else {
          delete reference.title;
        }
        if (notesValue) {
          reference.notes = notesValue;
        } else {
          delete reference.notes;
        }
        changed();
        dialog.close();
        dialog.remove();
        render();
        await flushProjectEdits();
        render();
      });
    });
  } else {
    form.append(textElement("p", reference.uri, "reference-uri"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      run(() => {
        const titleValue = title.value.trim();
        const notesValue = notes.value.trim();
        if (titleValue) {
          reference.title = titleValue;
        } else {
          delete reference.title;
        }
        if (notesValue) {
          reference.notes = notesValue;
        } else {
          delete reference.notes;
        }
        changed();
        dialog.close();
        dialog.remove();
        render();
      });
    });
  }
  form.append(labelFor("Title", title), labelFor("Description", notes));
  const controls = document.createElement("div");
  controls.className = "dialog-actions";
  controls.append(button("Cancel", () => {
    dialog.close();
    dialog.remove();
  }));
  const submit = fluentButton("Save reference details", {
    type: "submit",
    className: "button button-primary",
    appearance: "primary"
  });
  controls.append(submit);
  form.append(controls);
  document.body.append(nativeDialog);
  dialog = fluentDialogFromElement(nativeDialog);
  m1dDialogs.guard(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
}

function removeReference(referenceId: string): void {
  if (!project) {
    return;
  }
  const linked = project.editions.some((edition) => edition.referenceIds.includes(referenceId));
  if (linked) {
    throw new Error("Unlink this reference from every edition before you remove it.");
  }
  project.references = project.references.filter((reference) => reference.id !== referenceId);
  referencePreviews.clear();
  selectedResourceContent.delete(referenceId);
  changed();
  render();
  setNotice("Reference removed. Changes are saved automatically.");
}

async function acquireResources(
  transfer?: ResourceTransfer, source?: "files" | "paste" | "browser", initialMetadata?: Pick<DemoReference, "title" | "notes">,
  draftSubmitted = false
): Promise<void> {
  if (!project || !activeProjectFilePath || isWorkspaceBusy() || projectConflict || !resourcePolicy) {
    throw new Error("Open a project and wait for its sending policy and current operations. Resolve any external edit conflict before importing.");
  }
  const filePath = activeProjectFilePath;
  const focusGeneration = resourceFocusGeneration;
  const intake = document.querySelector<HTMLTextAreaElement>("#resource-intake-input");
  const selectionStart = intake?.selectionStart ?? 0;
  const selectionEnd = intake?.selectionEnd ?? selectionStart;
  let focusReferenceId: string | undefined;
  let focusRestored = false;
  const restoreFocus = (): void => {
    if (focusRestored || view.kind !== "references" || resourceFocusGeneration !== focusGeneration) return;
    focusRestored = true;
    const row = focusReferenceId && Array.from(document.querySelectorAll<HTMLElement>(".reference-row"))
      .find(item => item.dataset.referenceId === focusReferenceId);
    if (row) row.focus();
    else {
      const replacement = document.querySelector<HTMLTextAreaElement>("#resource-intake-input");
      replacement?.focus();
      if (replacement) {
        const start = Math.min(selectionStart, replacement.value.length);
        const end = Math.max(start, Math.min(selectionEnd, replacement.value.length));
        replacement.setSelectionRange(start, end);
      }
    }
  };
  try {
    resourceBusy = true;
    render();
    lockWorkspace();
    try {
      await flushChatMetadataBeforeProjectSwitch();
      const batch = await window.demoCreator.acquireResources(version, transfer, source);
      if (activeProjectFilePath !== filePath) throw new Error("The project changed. No late resources were attached.");
      const references = structuredClone(batch.references);
      if (references[0] && initialMetadata) {
        if (initialMetadata.title) references[0].title = initialMetadata.title;
        if (initialMetadata.notes) references[0].notes = initialMetadata.notes;
      }
      project.references.push(...references);
      resourceBatch = source === "browser" ? null : batch;
      resourceTargetState = batch.references.length === 0 && batch.failures.length > 0 ? "unsupported" : "idle";
      resourceEnrichmentFailed = false;
      resourceDetails = null;
      resourceNotice = [`${batch.references.length} added.`, batch.notice, batch.failures.map((item) =>
        `${item.displayName ?? `Item ${item.inputIndex + 1}`}: ${rendererErrorText(item.message)}`).join(" ")].filter(Boolean).join(" ");
      if (batch.references.length) {
        changed();
        await flushProjectEdits();
        if (source === "browser") {
          for (const reference of batch.references) selectedResourceContent.add(reference.id);
        } else {
          resourceBatch = batch;
        }
        if (draftSubmitted && transfer?.text?.trim() === resourceIntakeDraft.trim()) resourceIntakeDraft = "";
        if (source === "files" || source === "paste" || transfer?.paths?.length) {
          focusReferenceId = references[0]?.id;
        }
      }
    } catch (error) {
      resourceTargetState = "error";
      resourceNotice = rendererErrorText(error);
      throw error;
    } finally {
      resourceBusy = false;
      lockWorkspace();
      render();
      restoreFocus();
    }
    if (resourceBatch?.references.length) await enrichResourceBatch(false);
    setNotice(resourceNotice);
  } finally {
    restoreFocus();
  }
}

async function enrichResourceBatch(retry: boolean): Promise<void> {
  if (!project || !resourceBatch || resourceBusy) return;
  const batch = resourceBatch;
  const failureNotice = batch.failures.map((item) =>
    `${item.displayName ?? `Item ${item.inputIndex + 1}`}: ${rendererErrorText(item.message)}`).join(" ");
  const filePath = activeProjectFilePath;
  resourceBusy = true;
  resourceEnriching = true;
  render();
  lockWorkspace();
  try {
    const result = await window.demoCreator.enrichResources(batch.batchId, selectedModelId, version, retry);
    resourceDetails = result.details;
    if (filePath !== activeProjectFilePath) return;
    if (applyResourceMetadata(project.references, batch.references, result.fields)) changed();
    resourceNotice = [result.notice, failureNotice].filter(Boolean).join(" ");
    resourceEnrichmentFailed = false;
  } catch (error) {
    resourceNotice = `Imports retained. Enrichment did not complete: ${rendererErrorText(error)} Use Retry reference details to send again. ${failureNotice}`;
    resourceEnrichmentFailed = true;
  } finally {
    resourceBusy = false;
    resourceEnriching = false;
    lockWorkspace();
    render();
  }
}

async function migrateStorageLayout(): Promise<void> {
  if (!project || isDirty() || isWorkspaceBusy()) throw new Error("Wait for project changes to save before copying storage.");
  await flushChatMetadataBeforeProjectSwitch();
  const plan = await window.demoCreator.prepareLayoutMigration(version);
  const dialog = document.createElement("dialog");
  dialog.id = "layout-migration-dialog";
  dialog.className = "dialog form-dialog";
  dialog.append(textElement("h2", "Migrate storage layout?"),
    textElement("p", `${plan.projectName}: create physical folders for ${plan.editionCount} editions. This changes the saved storage layout. Earlier app versions cannot read the new layout.`));
  let host: FluentDialogElement;
  let resolved = false;
  const finish = async (confirmed: boolean) => {
    if (resolved) return;
    resolved = true;
    host.close();
    host.remove();
    const result = await window.demoCreator.confirmLayoutMigration(plan.confirmationId, confirmed);
    if (result.kind === "migrated") {
      clearChatRequestDetails();
      chatCandidate = null;
      chatBatchCandidate = null;
      applySnapshot(result.snapshot);
      if (settingsDialog.open &&
          settingsProjectFilePath &&
          isActiveProjectPath(settingsProjectFilePath)) {
        renderSettingsProjectPane();
      }
      await loadChatState();
      setNotice(`Storage layout migrated. ${result.warnings.join(" ")}`);
    } else setNotice("Storage migration cancelled. Source files are unchanged.");
  };
  const cancel = button("Cancel", () => finish(false));
  cancel.id = "cancel-layout-migration";
  const confirm = button("Migrate storage layout", () => finish(true));
  confirm.id = "confirm-layout-migration";
  dialog.append(cancel, confirm);
  document.body.append(dialog);
  host = fluentDialogFromElement(dialog);
  m1dDialogs.guard(host);
  host.addEventListener("close", () => { if (!resolved) run(() => finish(false)); });
  host.showModal();
}

document.addEventListener("dragover", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest("input, textarea, [contenteditable=true]") || event.dataTransfer?.types.includes("Files")) {
    event.preventDefault();
  }
});
document.addEventListener("drop", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest("input, textarea, [contenteditable=true]") || event.dataTransfer?.files.length) {
    event.preventDefault();
  }
});

async function showPreview(reference: DemoReference): Promise<void> {
  const generation = ++previewDialogGeneration;
  const projectPath = activeProjectFilePath;
  const expectedVersion = version;
  const identity = resourcePreviewIdentity(reference);
  const title = reference.title?.trim() || "Saved media";
  previewTitle.textContent = `${title} — preview`;
  previewContent.classList.remove("resource-preview-content");
  previewContent.removeAttribute("aria-busy");
  previewContent.replaceChildren();
  previewError.textContent = "";
  try {
    const preview = await window.demoCreator.previewReference(reference.id);
    if (generation !== previewDialogGeneration ||
        !isCurrentResourcePreview(reference.id, projectPath, expectedVersion, identity)) return;
    if (preview.mimeType.startsWith("image/")) {
      const image = document.createElement("img");
      image.alt = title;
      image.src = preview.dataUrl;
      previewContent.append(image);
    } else if (preview.mimeType === "video/mp4" || preview.mimeType === "video/webm") {
      const video = document.createElement("video");
      video.controls = true;
      video.preload = "none";
      video.src = preview.dataUrl;
      previewContent.append(video);
    } else {
      throw new Error("This media type cannot be previewed.");
    }
    if (!previewDialog.open) previewDialog.showModal();
  } catch (error) {
    if (generation !== previewDialogGeneration ||
        !isCurrentResourcePreview(reference.id, projectPath, expectedVersion, identity)) return;
    previewError.textContent = rendererErrorText(error);
    if (!previewDialog.open) previewDialog.showModal();
  }
}

function addEdition(): void {
  if (!project) {
    return;
  }
  const edition: Edition = {
    schemaVersion: 1,
    id: newId(),
    name: `Edition ${project.editions.length + 1}`,
    referenceIds: [],
    reviewState: "draft",
    story: { cues: [] }
  };
  project.editions.push(edition);
  view = { kind: "edition", id: edition.id };
  changed();
  render();
  setNotice("Edition added. Changes save automatically.");
}

function renderEdition(edition: Edition): void {
  if (!project) {
    return;
  }
  const page = document.createElement("div");
  page.className = "page edition-document";
  const heading = document.createElement("div");
  heading.className = "page-heading edition-heading";
  const titleArea = document.createElement("div");
  const nameInput = inputField(edition.name, (value) => {
    edition.name = value;
    changed(edition);
    const currentTitle = document.querySelector<HTMLElement>("#edition-title");
    if (currentTitle) {
      currentTitle.textContent = value || "Untitled edition";
    }
    const nav = Array.from(sidebar.querySelectorAll("button.nav-item")).find((item) => {
      return item.getAttribute("aria-current") === "page";
    });
    if (nav) {
      const label = nav.querySelector<HTMLElement>(".nav-label");
      if (label) label.textContent = value || "Untitled edition";
    }
  });
  nameInput.id = "edition-title";
  nameInput.className = "edition-title-input";
  nameInput.setAttribute("aria-label", "Edition name");
  titleArea.append(nameInput);
  const badge = textElement(
    "span",
    reviewSavePendingEditionId === edition.id
      ? "Saving review…"
      : edition.reviewState === "reviewed" ? "Reviewed" : "Draft"
  );
  badge.id = "review-state-badge";
  badge.className = `state-badge ${reviewSavePendingEditionId === edition.id ? "saving" : edition.reviewState}`;
  const editionMenu = documentMenu(heading, "Edition actions", editionMenuActions(edition));
  const headingActions = document.createElement("div");
  headingActions.className = "edition-heading-actions";
  const actionCount = edition.story.cues.reduce((count, cue) => count + cue.actions.length, 0);
  headingActions.append(textElement(
    "span",
    `${edition.story.cues.length} cues · ${actionCount} actions`,
    "edition-story-count"
  ));
  const reviewButton = button(
    edition.reviewState === "reviewed" ? "Plan reviewed" : "Mark reviewed",
    () => run(() => markReviewed(edition)),
    { className: "button button-primary" }
  );
  reviewButton.id = "mark-plan-reviewed";
  reviewButton.setAttribute("data-edition-id", edition.id);
  reviewButton.setAttribute("aria-describedby", "plan-review-readiness");
  const copyButton = fluentButton("Copy for review", {
    className: "button button-quiet copy-review-button",
    type: "button",
    disabled: edition.story.cues.length === 0 || isWorkspaceBusy() || reviewCopyInFlight ||
      actionFormDraft?.editionId === edition.id,
    appearance: "secondary",
    "aria-label": "Copy for review"
  });
  copyButton.id = "copy-review-button";
  copyButton.setAttribute("data-edition-id", edition.id);
  copyButton.setAttribute("aria-describedby", "copy-review-status");
  copyButton.addEventListener("click", () => { void copyActiveScriptForReview(edition); });
  const copyStatus = document.createElement("span");
  copyStatus.id = "copy-review-status";
  copyStatus.className = "copy-review-status";
  copyStatus.setAttribute("role", "status");
  copyStatus.setAttribute("aria-live", "polite");
  copyStatus.hidden = true;
  headingActions.append(reviewButton, copyButton, badge, editionMenu, copyStatus);
  heading.append(titleArea, headingActions);
  page.append(heading);
  const readiness = document.createElement("div");
  readiness.id = "plan-review-readiness";
  readiness.className = "plan-review-readiness";
  readiness.setAttribute("role", "status");
  readiness.setAttribute("aria-live", "polite");
  page.append(readiness);

  const storySection = makeSection(
    "Story plan",
    "Cues are planning notes, not demo actions."
  );
  storySection.classList.add("edition-story-section");
  const cueList = document.createElement("div");
  cueList.className = "cue-list";
  const editorCues = renderEditorStoryCues(edition);
  if (edition.story.cues.length === 0 && editorCues.length === 0) {
    cueList.append(emptyState("edit", "Start with one cue",
      "A cue pairs what the audience hears with the actions you plan to show. Add a cue below, or ask Chat to help draft the story."));
  } else {
    cueList.append(...editorCues);
  }
  const cueActions = document.createElement("div");
  cueActions.className = "section-actions";
  cueActions.append(cueInsertion(edition, edition.story.cues.length));
  storySection.append(cueList);
  if (edition.reviewState === "reviewed" && reviewSavePendingEditionId !== edition.id) {
    storySection.append(editionReviewNote());
  }
  storySection.append(cueActions);
  page.append(storySection);

  const editionDescription = inputField(edition.description ?? "", (value) => {
    if (value) {
      edition.description = value;
    } else {
      delete edition.description;
    }
    changed(edition);
  }, { multiline: true, rows: 2, placeholder: "Add notes for this edition…" });
  page.append(labelFor("Edition description", editionDescription));

  const referenceSection = document.createElement("details");
  referenceSection.className = "edition-references";
  const referenceSummary = document.createElement("summary");
  referenceSummary.textContent = `Reference links · ${edition.referenceIds.length} linked`;
  referenceSection.append(
    referenceSummary,
    textElement("p",
    project.references.length
      ? "Choose project references for this edition."
      : "Add project references before linking them to this edition.",
    "section-description")
  );
  const referenceChoices = document.createElement("div");
  referenceChoices.className = "reference-choices";
  for (const reference of project.references) {
    const checkboxField = fluentCheckbox(
      reference.title ?? reference.uri,
      edition.referenceIds.includes(reference.id),
      "reference-choice"
    );
    const checkbox = checkboxField.querySelector<HTMLInputElement>("input");
    if (!checkbox) {
      throw new Error("Fluent UI did not render a checkbox.");
    }
    checkbox.addEventListener("change", () => {
      if (checkbox.checked && !edition.referenceIds.includes(reference.id)) {
        edition.referenceIds.push(reference.id);
      } else if (!checkbox.checked) {
        edition.referenceIds = edition.referenceIds.filter((id) => id !== reference.id);
      }
      referenceSummary.textContent = `Reference links · ${edition.referenceIds.length} linked`;
      changed(edition, true);
    });
    referenceChoices.append(checkboxField);
  }
  if (project.references.length === 0) {
    referenceChoices.append(button("Open references", () => {
      view = { kind: "references" };
      render();
    }));
  }
  referenceSection.append(referenceChoices);

  page.append(referenceSection);
  const proposalReview = renderEditionChanges(edition);
  if (proposalReview) page.append(proposalReview);
  content.append(page);
  updateReviewCopyControls();
  updatePlanReviewControls();
}

function editionReviewNote(): HTMLElement {
  return textElement("p", "This edition is marked as reviewed.", "review-note");
}

function editionMenuActions(edition: Edition): Parameters<typeof fluentDocumentMenu>[1] {
  return [{ label: "Remove edition", onClick: () => run(() => removeEdition(edition.id)) }];
}

function documentMenu(
  block: HTMLElement,
  label: string,
  actions: Parameters<typeof fluentDocumentMenu>[1]
): HTMLElement {
  const menu = fluentDocumentMenu(label, actions);
  menu.classList.add("document-block-menu");
  block.addEventListener("keydown", event => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      event.stopPropagation();
      menu.querySelector<HTMLButtonElement>("button")?.click();
    }
  });
  block.addEventListener("contextmenu", event => {
    event.preventDefault();
    event.stopPropagation();
    menu.querySelector<HTMLButtonElement>("button")?.click();
  });
  return menu;
}

function cueInsertion(edition: Edition, index: number): HTMLElement {
  const line = document.createElement("div");
  line.className = "document-insertion-line";
  const addCue = button("Add cue", () => insertCueAt(edition, index), {
    className: "document-insert",
    iconName: "add",
    appearance: "transparent"
  });
  addCue.id = "add-cue-button";
  line.append(addCue);
  return line;
}

function insertCueAt(edition: Edition, index: number): void {
  if (actionFormDraft?.editionId === edition.id) {
    setNotice("Save or cancel the open action before changing cues.", true);
    return;
  }
  const cue: Cue = { id: newId(), narration: "", actions: [] };
  edition.story.cues.splice(index, 0, cue);
  changed(edition, true);
  render();
  document.getElementById(`cue-narration-${cue.id}`)?.focus();
}

function insertActionAt(edition: Edition, cue: Cue, index: number): void {
  if (actionFormDraft) {
    setNotice("Save or cancel the open action first.", true);
    return;
  }
  actionFormDraft = {
    projectId: project?.id ?? "",
    editionId: edition.id,
    cueId: cue.id,
    actionId: newId(),
    index,
    isNew: true,
    kind: "click",
    summary: "",
    target: "",
    error: ""
  };
  render();
  document.getElementById(`action-summary-${actionFormDraft.actionId}`)?.focus();
}

function beginActionEdit(edition: Edition, cue: Cue, action: PlannedAction, index: number): void {
  if (actionFormDraft) {
    setNotice("Save or cancel the open action first.", true);
    return;
  }
  actionFormDraft = {
    projectId: project?.id ?? "",
    editionId: edition.id,
    cueId: cue.id,
    actionId: action.id,
    index,
    isNew: false,
    kind: action.kind,
    summary: action.summary,
    target: action.target ?? "",
    baseAction: structuredClone(action),
    error: ""
  };
  render();
  document.getElementById(`action-summary-${action.id}`)?.focus();
}

function cancelActionForm(): void {
  const draft = actionFormDraft;
  if (!draft) return;
  actionFormDraft = null;
  render();
  document.getElementById(draft.isNew
    ? `add-action-${draft.cueId}`
    : `edit-action-${draft.actionId}`)?.focus();
}

function saveActionForm(): void {
  const draft = actionFormDraft;
  if (!draft) return;
  if (!draft.summary.trim()) {
    draft.error = "Enter an action summary.";
    render();
    document.getElementById(`action-summary-${draft.actionId}`)?.focus();
    return;
  }
  const activeProject = project;
  const edition = activeProject?.id === draft.projectId
    ? activeProject.editions.find((item) => item.id === draft.editionId)
    : undefined;
  const cue = edition?.story.cues.find((item) => item.id === draft.cueId);
  if (!edition || !cue || projectConflict) {
    draft.error = "The project changed. Resolve the project conflict before saving this action.";
    render();
    document.getElementById(`action-summary-${draft.actionId}`)?.focus();
    return;
  }
  const actionIndex = cue.actions.findIndex((item) => item.id === draft.actionId);
  const existingAction = actionIndex >= 0 ? cue.actions[actionIndex] : undefined;
  if (!draft.isNew && (!existingAction ||
      JSON.stringify(existingAction) !== JSON.stringify(draft.baseAction))) {
    draft.error = "This action changed. Cancel and reopen it before saving.";
    render();
    document.getElementById(`action-summary-${draft.actionId}`)?.focus();
    return;
  }
  const action: PlannedAction = {
    id: draft.actionId,
    kind: draft.kind,
    summary: draft.summary,
    ...(draft.target.trim() ? { target: draft.target.trim() } : {})
  };
  if (draft.isNew) {
    if (cue.actions.some((item) => item.id === action.id)) {
      draft.error = "This action ID is already in use. Cancel and try again.";
      render();
      return;
    }
    cue.actions.splice(Math.min(draft.index, cue.actions.length), 0, action);
  } else {
    cue.actions[actionIndex] = action;
  }
  actionFormDraft = null;
  changed(edition, true);
  render();
  document.getElementById(`edit-action-${action.id}`)?.focus();
  setNotice(draft.isNew ? "Action added." : "Action saved.");
}

function renderActionForm(edition: Edition, cue: Cue, index: number): HTMLElement {
  const draft = actionFormDraft;
  if (!draft) return document.createElement("li");
  const cueNumber = Math.max(0, edition.story.cues.findIndex((item) => item.id === cue.id)) + 1;
  const form = document.createElement("div");
  form.className = "action-form";
  form.dataset.actionId = draft.actionId;
  form.setAttribute("aria-label", `${draft.isNew ? "Add" : "Edit"} action ${index + 1} in cue ${cueNumber}`);

  const kind = selectField(
    actionKinds.map((value) => ({
      value,
      label: value === "altTab" ? "Alt+Tab" : `${value.charAt(0).toUpperCase()}${value.slice(1)}`
    })),
    draft.kind,
    (value) => {
      draft.kind = value as PlannedAction["kind"];
      draft.error = "";
    }
  );
  kind.setAttribute("aria-label", `Action type for action ${index + 1} in cue ${cueNumber}`);

  const summary = inputField(draft.summary, (value) => {
    draft.summary = value;
    if (value.trim()) draft.error = "";
  }, { multiline: true, rows: 1, placeholder: "Describe the intended action…" });
  summary.id = `action-summary-${draft.actionId}`;
  summary.setAttribute("aria-label", `Action summary for action ${index + 1} in cue ${cueNumber}`);
  summary.setAttribute("aria-invalid", String(Boolean(draft.error)));
  summary.setAttribute("aria-describedby", `action-form-error-${draft.actionId}`);

  const target = inputField(draft.target, (value) => {
    draft.target = value;
  }, { multiline: true, rows: 1, placeholder: "Optional target" });
  target.id = `action-target-${draft.actionId}`;
  target.setAttribute("aria-label", `Optional target for action ${index + 1} in cue ${cueNumber}`);

  const error = textElement("p", draft.error, "cue-validation-message");
  error.id = `action-form-error-${draft.actionId}`;
  error.hidden = !draft.error;
  error.setAttribute("role", "alert");
  const fields = document.createElement("div");
  fields.className = "action-fields";
  fields.append(
    labelFor(`Action type for cue ${cueNumber}`, kind),
    labelFor(`Action summary for cue ${cueNumber}`, summary),
    labelFor(`Optional target for cue ${cueNumber}`, target),
    error
  );
  const controls = document.createElement("div");
  controls.className = "action-form-controls";
  controls.append(
    button("Save action", saveActionForm, {
      className: "button button-primary",
      disabled: isWorkspaceBusy()
    }),
    button("Cancel", cancelActionForm, {
      className: "button button-quiet",
      disabled: isWorkspaceBusy()
    })
  );
  form.append(fields, controls);
  return form;
}

function actionInsertion(edition: Edition, cue: Cue, index: number): HTMLElement {
  const line = document.createElement("div");
  line.className = "document-insertion-line action-insertion-line";
  const addAction = button("Add action", () => insertActionAt(edition, cue, index), {
    className: "button button-quiet document-insert action-insert-button",
    disabled: Boolean(actionFormDraft),
    ariaLabel: `Add action to cue ${edition.story.cues.findIndex((item) => item.id === cue.id) + 1}`,
    iconName: "add",
    appearance: "secondary"
  });
  addAction.id = `add-action-${cue.id}`;
  line.append(addAction);
  return line;
}

const collapsedCueIds = new Set<string>();
const cueDragDataType = "application/x-demo-creator-cue";
type ActionFormDraft = {
  projectId: string;
  editionId: string;
  cueId: string;
  actionId: string;
  index: number;
  isNew: boolean;
  kind: PlannedAction["kind"];
  summary: string;
  target: string;
  baseAction?: PlannedAction;
  error: string;
};
let actionFormDraft: ActionFormDraft | null = null;
let reviewSavePendingEditionId: string | null = null;
let activeCueDrag: {
  cueId: string;
  sourceCue: HTMLElement;
  dropTarget: HTMLElement | null;
  dropAfter: boolean;
} | null = null;

function clearCueDrag(): void {
  if (!activeCueDrag) return;
  activeCueDrag.sourceCue.classList.remove("cue-dragging");
  activeCueDrag.dropTarget?.classList.remove("cue-drop-before", "cue-drop-after");
  activeCueDrag = null;
}

function moveCueToIndex(edition: Edition, fromIndex: number, toIndex: number): void {
  if (fromIndex < 0 || fromIndex >= edition.story.cues.length ||
      toIndex < 0 || toIndex >= edition.story.cues.length || fromIndex === toIndex) {
    return;
  }
  const [cue] = edition.story.cues.splice(fromIndex, 1);
  if (!cue) return;
  edition.story.cues.splice(toIndex, 0, cue);
  changed(edition, true);
  render();
  document.getElementById(collapsedCueIds.has(cue.id)
    ? `toggle-cue-${cue.id}`
    : `cue-narration-${cue.id}`)?.focus();
}

function renderCueInsertMenu(edition: Edition, cue: Cue, index: number, narration: HTMLElement): HTMLElement {
  const menu = document.createElement("div");
  menu.className = "cue-insert-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Insert in cue");
  menu.hidden = true;
  const addMenuItem = (label: string, action: () => void): void => {
    const item = button(label, () => {
      menu.hidden = true;
      narration.setAttribute("aria-expanded", "false");
      action();
    }, { className: "cue-insert-menu-item", ariaLabel: label });
    item.setAttribute("role", "menuitem");
    menu.append(item);
  };
  addMenuItem("Add action", () => insertActionAt(edition, cue, cue.actions.length));
  addMenuItem("Add cue below", () => insertCueAt(edition, index + 1));
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      menu.hidden = true;
      narration.setAttribute("aria-expanded", "false");
      narration.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button"));
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const offset = event.key === "ArrowDown" ? 1 : -1;
    items[(current + offset + items.length) % items.length]?.focus();
  });
  menu.addEventListener("focusout", (event) => {
    if (menu.contains(event.relatedTarget as Node | null)) return;
    menu.hidden = true;
    narration.setAttribute("aria-expanded", "false");
  });
  narration.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.altKey || event.ctrlKey || event.metaKey) return;
    const field = narration as HTMLTextAreaElement;
    const caret = field.selectionStart ?? 0;
    const caretEnd = field.selectionEnd ?? caret;
    // Open the menu only for "/" at the start of a line; elsewhere "/" is ordinary text.
    if (caret !== caretEnd || (caret > 0 && field.value[caret - 1] !== "\n")) return;
    event.preventDefault();
    menu.hidden = false;
    narration.setAttribute("aria-expanded", "true");
    menu.querySelector<HTMLButtonElement>("button")?.focus();
  });
  narration.setAttribute("aria-haspopup", "menu");
  narration.setAttribute("aria-controls", menu.id = `cue-insert-menu-${cue.id}`);
  narration.setAttribute("aria-expanded", "false");
  return menu;
}

function renderCue(edition: Edition, cue: Cue, index: number): HTMLElement {
  const card = document.createElement("article");
  const activeCanvas = chatState?.canvases.find((canvas) =>
    canvas.instanceId === chatState?.activeCanvasInstanceId
  );
  const selected = activeCanvas?.type === "edition" &&
    activeCanvas.editionId === edition.id &&
    activeCanvas.selectedCueId === cue.id;
  card.className = `cue-card${selected ? " cue-card-selected" : ""}`;
  card.dataset.cueId = cue.id;
  card.addEventListener("keydown", (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey ||
        (event.key !== "ArrowUp" && event.key !== "ArrowDown")) {
      return;
    }
    event.preventDefault();
    moveCue(edition, index, event.key === "ArrowUp" ? -1 : 1);
  });
  card.addEventListener("dragover", (event) => {
    const drag = activeCueDrag;
    if (actionFormDraft?.editionId === edition.id ||
        !drag || drag.cueId === cue.id || !event.dataTransfer ||
        !Array.from(event.dataTransfer.types).includes(cueDragDataType)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (drag.dropTarget && drag.dropTarget !== card) {
      drag.dropTarget.classList.remove("cue-drop-before", "cue-drop-after");
    }
    drag.dropTarget = card;
    drag.dropAfter = event.clientY >= card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2;
    card.classList.toggle("cue-drop-before", !drag.dropAfter);
    card.classList.toggle("cue-drop-after", drag.dropAfter);
  });
  card.addEventListener("dragleave", (event) => {
    if (card.contains(event.relatedTarget as Node | null)) return;
    card.classList.remove("cue-drop-before", "cue-drop-after");
    if (activeCueDrag?.dropTarget === card) activeCueDrag.dropTarget = null;
  });
  card.addEventListener("drop", (event) => {
    const drag = activeCueDrag;
    if (!drag || drag.cueId === cue.id || drag.dropTarget !== card ||
        event.dataTransfer?.getData(cueDragDataType) !== drag.cueId) {
      if (drag) clearCueDrag();
      return;
    }
    event.preventDefault();
    const fromIndex = edition.story.cues.findIndex((item) => item.id === drag.cueId);
    const insertionIndex = index + Number(drag.dropAfter);
    const toIndex = insertionIndex > fromIndex ? insertionIndex - 1 : insertionIndex;
    clearCueDrag();
    moveCueToIndex(edition, fromIndex, toIndex);
  });

  const gutter = document.createElement("div");
  gutter.className = "cue-gutter";
  const insertBelow = button("", () => insertCueAt(edition, index + 1), {
    className: "button icon-button cue-gutter-control cue-insert-below",
    ariaLabel: `Insert cue below cue ${index + 1}`,
    iconName: "add",
    appearance: "transparent"
  });
  insertBelow.id = `insert-cue-below-${cue.id}`;
  const dragHandle = button("", () => {}, {
    className: "button icon-button cue-gutter-control cue-drag-handle",
    ariaLabel: `Drag cue ${index + 1}; use Alt+Up or Alt+Down to move by keyboard`,
    iconName: "move",
    appearance: "transparent"
  });
  dragHandle.id = `drag-cue-${cue.id}`;
  dragHandle.draggable = true;
  dragHandle.setAttribute("draggable", "true");
  dragHandle.addEventListener("dragstart", (event) => {
    if (!event.dataTransfer || actionFormDraft?.editionId === edition.id) return;
    clearCueDrag();
    activeCueDrag = { cueId: cue.id, sourceCue: card, dropTarget: null, dropAfter: false };
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(cueDragDataType, cue.id);
    card.classList.add("cue-dragging");
  });
  dragHandle.addEventListener("dragend", clearCueDrag);
  dragHandle.addEventListener("keydown", (event) => {
    if (event.key === "Escape") clearCueDrag();
  });
  gutter.append(insertBelow, dragHandle);

  const top = document.createElement("div");
  top.className = "cue-heading";
  const collapsed = collapsedCueIds.has(cue.id);
  const collapse = button("", () => {
    if (actionFormDraft?.cueId === cue.id) {
      setNotice("Save or cancel this action before collapsing the cue.", true);
      return;
    }
    const expanded = collapsedCueIds.has(cue.id);
    if (expanded) collapsedCueIds.delete(cue.id);
    else collapsedCueIds.add(cue.id);
    body.hidden = !expanded;
    collapse.setAttribute("aria-expanded", String(expanded));
    collapse.setAttribute("aria-label", `${expanded ? "Collapse" : "Expand"} cue ${index + 1}`);
  }, {
    className: "button icon-button cue-collapse-toggle",
    ariaLabel: `${collapsed ? "Expand" : "Collapse"} cue ${index + 1}`,
    iconName: "chevron-down",
    appearance: "transparent"
  });
  collapse.id = `toggle-cue-${cue.id}`;
  collapse.setAttribute("aria-expanded", String(!collapsed));
  collapse.setAttribute("aria-controls", `cue-content-${cue.id}`);
  const title = document.createElement("h3");
  title.className = "cue-title";
  const selectCue = button(`Cue ${index + 1}`, () => selectCanvasItem(edition.id, cue.id), {
    className: "button cue-title-select",
    ariaLabel: `Select cue ${index + 1}`,
    appearance: "transparent"
  });
  selectCue.id = `select-cue-${cue.id}`;
  title.append(selectCue);
  const actionCount = textElement(
    "span",
    `${cue.actions.length} ${cue.actions.length === 1 ? "action" : "actions"}`,
    "cue-action-count"
  );
  top.append(collapse, title, actionCount);
  const cueActions = document.createElement("div");
  cueActions.className = "cue-heading-actions";
  const moveUp = button("", () => moveCue(edition, index, -1), {
    className: "button icon-button cue-action-button",
    disabled: index === 0 || actionFormDraft?.editionId === edition.id,
    ariaLabel: `Move cue ${index + 1} up`,
    iconName: "chevron-up",
    appearance: "transparent"
  });
  moveUp.id = `move-cue-up-${cue.id}`;
  const moveDown = button("", () => moveCue(edition, index, 1), {
    className: "button icon-button cue-action-button",
    disabled: index === edition.story.cues.length - 1 || actionFormDraft?.editionId === edition.id,
    ariaLabel: `Move cue ${index + 1} down`,
    iconName: "chevron-down",
    appearance: "transparent"
  });
  moveDown.id = `move-cue-down-${cue.id}`;
  const remove = button("", () => removeCue(edition, cue.id), {
    className: "button icon-button cue-action-button",
    disabled: actionFormDraft?.editionId === edition.id,
    ariaLabel: `Remove cue ${index + 1}`,
    iconName: "delete",
    appearance: "transparent"
  });
  remove.id = `remove-cue-${cue.id}`;
  cueActions.append(moveUp, moveDown, remove);
  top.append(cueActions);
  const body = document.createElement("div");
  body.id = `cue-content-${cue.id}`;
  body.className = "cue-content";
  body.hidden = collapsed;

  const narration = inputField(cue.narration, (value) => {
    cue.narration = value;
    narrationRequirement.hidden = Boolean(value.trim());
    narration.setAttribute("aria-invalid", String(!value.trim()));
    changed(edition, true);
  }, { multiline: true, rows: 3, placeholder: "What should the audience hear?" });
  narration.id = `cue-narration-${cue.id}`;
  narration.setAttribute("aria-label", `Narration for cue ${index + 1}`);
  const narrationRequirement = textElement(
    "p",
    "Narration is required.",
    "cue-validation-message"
  );
  narrationRequirement.id = `narration-required-${cue.id}`;
  narrationRequirement.hidden = Boolean(cue.narration.trim());
  narration.setAttribute("aria-invalid", String(!cue.narration.trim()));
  narration.setAttribute("aria-describedby", narrationRequirement.id);
  const narrationField = labelFor("Narration", narration);
  narrationField.classList.add("cue-narration-field");
  narrationField.append(narrationRequirement);
  const narrationSection = document.createElement("section");
  narrationSection.className = "cue-narration-section";
  const narrationHeading = textElement("h4", "Narration", "cue-section-heading");
  narrationHeading.id = `cue-narration-heading-${cue.id}`;
  narrationSection.setAttribute("aria-labelledby", narrationHeading.id);
  narrationSection.append(narrationHeading, narrationField);
  body.append(narrationSection, renderCueInsertMenu(edition, cue, index, narration));

  const actionsSection = document.createElement("section");
  actionsSection.className = "cue-actions-section";
  const actionsHeading = textElement("h4", "Actions", "cue-section-heading");
  actionsHeading.id = `cue-actions-heading-${cue.id}`;
  actionsSection.setAttribute("aria-labelledby", actionsHeading.id);
  const actionList = document.createElement("ol");
  actionList.className = "action-list";
  actionList.setAttribute("aria-label", `Actions for cue ${index + 1}`);
  const emptyActions = textElement(
    "p",
    "No actions in this cue. You can leave it as narration only.",
    "cue-empty-actions"
  );
  emptyActions.hidden = cue.actions.length > 0;
  actionsSection.append(actionsHeading, emptyActions, actionList);
  const actionAdditions = getAddedActionChangesBySavedPosition(edition, cue);
  for (let position = 0; position <= cue.actions.length; position += 1) {
    if (actionFormDraft?.isNew && actionFormDraft.cueId === cue.id &&
        actionFormDraft.index === position) {
      const formItem = document.createElement("li");
      formItem.className = "action-row action-form-row";
      formItem.dataset.actionId = actionFormDraft.actionId;
      formItem.dataset.cueId = cue.id;
      formItem.append(renderActionForm(edition, cue, position));
      actionList.append(formItem);
    }
    actionList.append(...renderEditorAddedActions(
      edition,
      actionAdditions.get(position) ?? []
    ));
    if (position < cue.actions.length) {
      actionList.append(renderAction(edition, cue, cue.actions[position]!, position));
    }
  }
  actionsSection.append(actionInsertion(edition, cue, cue.actions.length));
  body.append(actionsSection);
  card.append(gutter, top, body);
  return card;
}

function renderAction(
  edition: Edition,
  cue: Cue,
  action: PlannedAction,
  index: number
): HTMLElement {
  const row = document.createElement("li");
  row.className = "action-row";
  row.dataset.actionId = action.id;
  row.dataset.cueId = cue.id;
  const cueNumber = Math.max(0, edition.story.cues.findIndex((item) => item.id === cue.id)) + 1;
  if (actionFormDraft?.editionId === edition.id &&
      actionFormDraft.cueId === cue.id &&
      actionFormDraft.actionId === action.id) {
    row.classList.add("action-form-row");
    row.append(renderActionForm(edition, cue, index));
    return row;
  }
  const actionTypeLabel = (kind: PlannedAction["kind"]): string =>
    kind === "altTab" ? "Alt+Tab" : `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
  const kind = textElement(
    "span",
    actionTypeLabel(action.kind),
    `action-type-chip action-kind-${action.kind}`
  );
  kind.dataset.actionKind = action.kind;
  kind.setAttribute("aria-label", `Action type: ${actionTypeLabel(action.kind)}`);
  const summaryDisplay = textElement(
    "span",
    action.summary.trim() ? action.summary : "Action summary required",
    `action-summary-display${action.summary.trim() ? "" : " is-missing"}`
  );
  const edit = button("Edit action", () =>
    beginActionEdit(edition, cue, action, index), {
    className: "button button-quiet action-edit-button",
    disabled: Boolean(actionFormDraft),
    ariaLabel: `Edit action ${index + 1} in cue ${cueNumber}`
  });
  edit.id = `edit-action-${action.id}`;
  const targetDisplay = action.target?.trim()
    ? textElement("span", `Target: ${action.target}`, "action-target")
    : null;
  const activeCanvas = chatState?.canvases.find((canvas) =>
    canvas.instanceId === chatState?.activeCanvasInstanceId
  );
  const selected = activeCanvas?.type === "edition" &&
    activeCanvas.editionId === edition.id &&
    activeCanvas.selectedActionId === action.id;
  row.classList.toggle("action-row-selected", selected);
  const controls = document.createElement("div");
  controls.className = "action-row-controls";
  const dragHandle = button("", () => {}, {
    className: "button icon-button action-row-control action-drag-handle",
    disabled: Boolean(actionFormDraft),
    ariaLabel: `Drag action ${index + 1}`,
    iconName: "move",
    appearance: "transparent"
  });
  dragHandle.id = `drag-action-${action.id}`;
  const dragControl = dragHandle.querySelector<HTMLButtonElement>("button") ?? dragHandle;
  dragControl.draggable = true;
  dragControl.setAttribute("draggable", "true");
  dragHandle.addEventListener("dragstart", event => {
    if (!event.dataTransfer || actionFormDraft) return;
    clearActionDrag();
    activeActionDrag = {
      actionId: action.id,
      cueId: cue.id,
      sourceRow: row,
      dropTarget: null,
      dropAfter: false
    };
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(actionDragDataType, action.id);
    row.classList.add("action-row-dragging");
  });
  dragHandle.addEventListener("dragend", clearActionDrag);
  dragHandle.addEventListener("keydown", event => {
    if (event.key === "Escape") clearActionDrag();
  });
  row.addEventListener("dragover", event => {
    const drag = activeActionDrag;
    if (actionFormDraft || !drag || drag.cueId !== cue.id || !event.dataTransfer ||
        !Array.from(event.dataTransfer.types).includes(actionDragDataType)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (drag.dropTarget && drag.dropTarget !== row) {
      drag.dropTarget.classList.remove("action-drop-before", "action-drop-after");
    }
    drag.dropTarget = row;
    drag.dropAfter = event.clientY >= row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
    row.classList.toggle("action-drop-before", !drag.dropAfter);
    row.classList.toggle("action-drop-after", drag.dropAfter);
  });
  row.addEventListener("dragleave", event => {
    if (row.contains(event.relatedTarget as Node | null)) return;
    row.classList.remove("action-drop-before", "action-drop-after");
    if (activeActionDrag?.dropTarget === row) activeActionDrag.dropTarget = null;
  });
  row.addEventListener("drop", event => {
    const drag = activeActionDrag;
    if (!drag || drag.cueId !== cue.id || drag.dropTarget !== row ||
        event.dataTransfer?.getData(actionDragDataType) !== drag.actionId) {
      if (drag?.cueId === cue.id) clearActionDrag();
      return;
    }
    event.preventDefault();
    const fromIndex = cue.actions.findIndex(item => item.id === drag.actionId);
    const insertionIndex = index + Number(drag.dropAfter);
    const toIndex = insertionIndex > fromIndex ? insertionIndex - 1 : insertionIndex;
    clearActionDrag();
    moveActionToIndex(edition, cue, fromIndex, toIndex);
  });
  const moveUp = button("", () => moveAction(edition, cue, index, -1), {
    className: "button icon-button action-row-control",
    disabled: index === 0 || Boolean(actionFormDraft),
    ariaLabel: `Move action ${index + 1} up`,
    iconName: "chevron-up",
    appearance: "transparent"
  });
  moveUp.id = `move-action-up-${action.id}`;
  const moveDown = button("", () => moveAction(edition, cue, index, 1), {
    className: "button icon-button action-row-control",
    disabled: index === cue.actions.length - 1 || Boolean(actionFormDraft),
    ariaLabel: `Move action ${index + 1} down`,
    iconName: "chevron-down",
    appearance: "transparent"
  });
  moveDown.id = `move-action-down-${action.id}`;
  const selectAction = button("", () => selectCanvasItem(edition.id, cue.id, action.id), {
    className: "button icon-button action-row-control",
    disabled: Boolean(actionFormDraft),
    ariaLabel: `Select action ${index + 1}`,
    iconName: "document",
    appearance: "transparent"
  });
  selectAction.id = `select-action-${action.id}`;
  const remove = button("", () => removeAction(edition, cue, action.id), {
    className: "button icon-button action-row-control",
    disabled: Boolean(actionFormDraft),
    ariaLabel: `Remove action ${index + 1}`,
    iconName: "delete",
    appearance: "transparent"
  });
  remove.id = `remove-action-${action.id}`;
  controls.append(dragHandle, moveUp, moveDown, selectAction, remove);
  const content = document.createElement("div");
  content.className = "action-row-main";
  content.append(kind, summaryDisplay);
  if (targetDisplay) content.append(targetDisplay);
  content.append(edit, controls);
  row.append(content);
  return row;
}

const actionDragDataType = "application/x-demo-creator-action";
let activeActionDrag: {
  actionId: string;
  cueId: string;
  sourceRow: HTMLElement;
  dropTarget: HTMLElement | null;
  dropAfter: boolean;
} | null = null;

function clearActionDrag(): void {
  if (!activeActionDrag) return;
  activeActionDrag.sourceRow.classList.remove("action-row-dragging");
  activeActionDrag.dropTarget?.classList.remove("action-drop-before", "action-drop-after");
  activeActionDrag = null;
}

function moveActionToIndex(edition: Edition, cue: Cue, fromIndex: number, toIndex: number): void {
  if (fromIndex < 0 || fromIndex >= cue.actions.length ||
      toIndex < 0 || toIndex >= cue.actions.length || fromIndex === toIndex) {
    return;
  }
  const [action] = cue.actions.splice(fromIndex, 1);
  if (!action) return;
  cue.actions.splice(toIndex, 0, action);
  changed(edition, true);
  render();
  document.getElementById(`edit-action-${action.id}`)?.focus();
}

function moveCue(edition: Edition, index: number, offset: number): void {
  const next = index + offset;
  if (next < 0 || next >= edition.story.cues.length) {
    return;
  }
  moveCueToIndex(edition, index, next);
}

function moveAction(edition: Edition, cue: Cue, index: number, offset: number): void {
  const next = index + offset;
  moveActionToIndex(edition, cue, index, next);
}

function removeCue(edition: Edition, cueId: string): void {
  const index = edition.story.cues.findIndex(cue => cue.id === cueId);
  collapsedCueIds.delete(cueId);
  edition.story.cues = edition.story.cues.filter((cue) => cue.id !== cueId);
  changed(edition, true);
  render();
  const next = edition.story.cues[Math.min(index, edition.story.cues.length - 1)];
  if (next) {
    const focusTarget = collapsedCueIds.has(next.id)
      ? `toggle-cue-${next.id}`
      : `cue-narration-${next.id}`;
    document.getElementById(focusTarget)?.focus();
  }
  else content.querySelector<HTMLButtonElement>(".document-insert")?.focus();
}

function removeAction(edition: Edition, cue: Cue, actionId: string): void {
  const index = cue.actions.findIndex(action => action.id === actionId);
  cue.actions = cue.actions.filter((action) => action.id !== actionId);
  changed(edition, true);
  render();
  const next = cue.actions[Math.min(index, cue.actions.length - 1)];
  document.getElementById(next ? `edit-action-${next.id}` : `cue-narration-${cue.id}`)?.focus();
}

function removeEdition(editionId: string): void {
  if (!project) {
    return;
  }
  if (project.defaultEditionId !== editionId) {
    if (window.confirm("Remove this edition from the working project?")) {
      finishEditionRemoval(editionId);
    }
    return;
  }
  pendingDefaultEditionRemoval = editionId;
  const edition = project.editions.find((item) => item.id === editionId);
  defaultEditionDeleteDescription.textContent =
    `Choose a new default before removing "${edition?.name ?? "this edition"}".`;
  defaultEditionDeleteOptions.replaceChildren();
  const replacements = project.editions.filter((item) => item.id !== editionId);
  if (replacements.length === 0) {
    defaultEditionDeleteOptions.append(button(
      "Remove edition and clear the default",
      () => finishEditionRemoval(editionId, undefined),
      { className: "button button-danger" }
    ));
  } else {
    for (const replacement of replacements) {
      defaultEditionDeleteOptions.append(button(
        `Remove edition and make ${replacement.name} the default`,
        () => finishEditionRemoval(editionId, replacement.id),
        { className: "button button-danger" }
      ));
    }
  }
  defaultEditionDeleteDialog.showModal();
}

function finishEditionRemoval(editionId: string, defaultEditionId?: string): void {
  if (!project ||
      (pendingDefaultEditionRemoval !== null && pendingDefaultEditionRemoval !== editionId) ||
      !project.editions.some((edition) => edition.id === editionId)) {
    defaultEditionDeleteDialog.close();
    return;
  }
  project.editions = project.editions.filter((edition) => edition.id !== editionId);
  if (project.defaultEditionId === editionId) {
    if (defaultEditionId) {
      project.defaultEditionId = defaultEditionId;
    } else {
      delete project.defaultEditionId;
    }
  }
  pendingDefaultEditionRemoval = null;
  defaultEditionDeleteDialog.close();
  view = { kind: "project" };
  changed();
  render();
  setNotice("Edition removed. Changes save automatically.");
}

async function markReviewed(edition: Edition): Promise<void> {
  const activeProject = project;
  if (!activeProject) return;
  const currentEdition = findEdition(edition.id);
  const blockers = planReviewBlockers(currentEdition);
  if (blockers.length) {
    const first = blockers[0]!;
    setNotice(first.message, true);
    if (first.action) first.action();
    else if (first.targetId) document.getElementById(first.targetId)?.focus();
    return;
  }
  validateReviewedPlan(currentEdition);
  if (currentEdition.reviewState === "reviewed") return;
  const previousReviewState = currentEdition.reviewState;
  reviewSavePendingEditionId = currentEdition.id;
  currentEdition.reviewState = "reviewed";
  updateReviewBadge(true);
  try {
    await saveProject();
    if (project?.id !== activeProject.id || !project.editions.includes(currentEdition)) {
      throw new Error("The project changed before the review state was saved.");
    }
    reviewSavePendingEditionId = null;
    updateReviewBadge(true);
    setNotice("Plan reviewed and saved.");
  } catch (error) {
    if (project?.id === activeProject.id && project.editions.includes(currentEdition)) {
      currentEdition.reviewState = previousReviewState;
    }
    reviewSavePendingEditionId = null;
    updateReviewBadge(true);
    updateHeader();
    throw error;
  }
}

async function handleWindowCloseRequest(): Promise<void> {
  if (closeRequestActive) {
    return;
  }
  closeRequestActive = true;
  try {
    if (packScreen && !await closePackWorkspace(true)) {
      await window.demoCreator.resolveWindowClose(false);
      return;
    }
    if (actionFormDraft) {
      setNotice("Save or cancel the open action before closing the window.", true);
      document.getElementById(`action-summary-${actionFormDraft.actionId}`)?.focus();
      await window.demoCreator.resolveWindowClose(false);
      return;
    }
    if (chatBusy || welcomeRequestActive || welcomeStopping || generating || imageMarkupOpen) {
      setNotice("Wait for the current operation to finish before closing the window.", true);
      await window.demoCreator.resolveWindowClose(false);
      return;
    }
    if (activeSave) {
      try {
        await activeSave;
      } catch (error) {
        const message = rendererErrorText(error);
        setNotice(`The save failed. The window will stay open. ${message}`, true);
        await window.demoCreator.resolveWindowClose(false);
        return;
      }
    }
    await metadataSaveQueue;
    if (isDirty()) queueProjectEdit();
    await autosaveQueue;
    if (isHomeDestination()) {
      await welcomeChatLoadPromise.catch(() => undefined);
      if (welcomeChatContextId) {
        if (welcomeSaveTimer) {
          clearTimeout(welcomeSaveTimer);
          welcomeSaveTimer = null;
        }
        await welcomeSaveQueue;
        if (!(await persistWelcomeChatState())) {
          await window.demoCreator.resolveWindowClose(false);
          return;
        }
      }
    }
    if (metadataNeedsRetry && !(await persistChatState())) {
      await window.demoCreator.resolveWindowClose(false);
      return;
    }
    while (chatModelSavePromise) {
      const pending = chatModelSavePromise;
      const saved = await pending;
      if (chatModelSavePromise === pending) {
        chatModelSavePromise = undefined;
        if (!saved) {
          await window.demoCreator.resolveWindowClose(false);
          return;
        }
      }
    }
    await window.demoCreator.resolveWindowClose(true);
  } catch (error) {
    const message = rendererErrorText(error);
    setNotice(message, true);
    await window.demoCreator.resolveWindowClose(false);
  } finally {
    closeRequestActive = false;
    const pending = chatModelSavePromise;
    if (pending) {
      void pending.then(() => {
        if (!closeRequestActive && chatModelSavePromise === pending) chatModelSavePromise = undefined;
      });
    }
  }
}

async function requestDraft(editionId?: string): Promise<void> {
  if (descriptionDraftDisabledReason()) return;
  const target = editionId ?? (view.kind === "edition" ? view.id : getChatSelection().editionIds[0]);
  if (!target || !project?.editions.some(edition => edition.id === target)) return;
  openCanvas("edition", target);
  if (maximizedPanel === "canvas") togglePanelMaximized("canvas");
  setPanelCollapsed("chat", false);
  await generateDraft();
}

async function generateDraft(): Promise<void> {
  if (!project || !chatState || view.kind !== "edition" || !copilotReady || !selectedModelId || isWorkspaceBusy() || metadataNeedsRetry) {
    return;
  }
  const edition = findEdition(view.id);
  const sourceProjectId = project.id;
  const sourceDescription = savedProject?.description;
  if (!sourceDescription) {
    throw new Error("Wait for the project description to save before you request a draft.");
  }
  const modelId = selectedModelId;
  const generation = ++chatRequestGeneration;
  chatStream = null;
  let unsubscribeStream = (): void => {};
  chatFailure = null;
  let messageId = "";
  let sessionId = "";
  const targetEditionIds = [edition.id];
  generating = true;
  chatRequestActive = true;
  chatRequestDispatched = false;
  updateHeader();
  renderContent();
  renderChatPanel();
  setNotice("Generating a draft from the project description…");
  try {
    sessionId = await window.demoCreator.ensureChatSession(targetEditionIds);
    if (generation !== chatRequestGeneration) return;
    if (!chatState.sessions.some((session) => session.id === sessionId)) {
      chatState.sessions.push({ id: sessionId, editionIds: targetEditionIds, archived: false });
    }
    currentChatSessionId = sessionId;
    chatSessionScopeOverride = targetEditionIds;
    messageId = appendChatMessage("user", `Draft the story for “${edition.name}” from the project description.\n\nSent: project description only`, "pending", undefined, false, undefined, {
      sessionId, targetEditionIds, deliveryOutcome: "pending"
    }) ?? "";
    activeChatMessageId = messageId;
    if (!messageId || !(await persistChatState())) throw new Error("The draft request was not sent because chat could not be saved. Retry saving chat, then try again.");
    chatRequestDispatched = true;
    chatTranscriptQuiet = true;
    chatHistory.setAttribute("aria-live", "off");
    chatHistory.setAttribute("aria-busy", "true");
    chatRequestStatus.textContent = "Sending message";
    unsubscribeStream = beginChatStream([edition.id], generation);
    const result = await window.demoCreator.generateDescriptionDraft(edition.id, modelId, version, sessionId, messageId);
    if (generation !== chatRequestGeneration) return;
    if (
      !project ||
      project.id !== sourceProjectId ||
      !project.editions.some((item) => item.id === edition.id)
    ) {
      setNotice("The draft was not added because its project or edition is no longer open.", true);
      return;
    }
    chatCandidate = result.candidate;
    chatRequestDetails = result.details;
    chatBatchRequestDetails = null;
    chatAppliedChange = null;
    chatUndoId = null;
    chatEditorDiffIndex = 0;
    bindChatStreamNode(result.assistantMessageId);
    chatStream = null;
    updateChatOutcome(messageId, "sent");
    const assistantId = appendChatMessage("assistant", result.candidate.message ||
      `Proposed ${result.candidate.story.cues.length} cues for “${edition.name}”.`, "candidate", "candidate-diff", false, result.assistantMessageId, {
        sessionId, targetEditionIds, requestId: result.candidate.requestId, deliveryOutcome: "sent"
      });
    if (assistantId) chatProposalHistory.set(assistantId, result.candidate);
    chatRequestStatus.textContent = "Response complete";
    if (result.metadataError) retainChatMetadataError(result.metadataError);
    else if (await persistChatState()) setNotice("The draft is ready. Review it before you apply changes.");
  } catch (error) {
    if (generation !== chatRequestGeneration) return;
    markChatStreamIncomplete();
    const failedStream = getActiveChatStream();
    if (failedStream) bindChatStreamNode(failedStream.messageId, "error");
    updateChatOutcome(messageId, chatRequestDispatched ? "failed" : "not-sent");
    const errorText = rendererErrorText(error);
    setNotice(errorText, true);
    chatRequestStatus.textContent = errorText;
    const errorMessageId = sessionId ? appendChatMessage("assistant", errorText, "failed", undefined, false, undefined, {
      sessionId, targetEditionIds, deliveryOutcome: "failed"
    }) : undefined;
    if (errorMessageId) chatFailure = { messageId: errorMessageId, requestId: "", retry: () => requestDraft(edition.id) };
    if (sessionId) void persistChatState();
  } finally {
    unsubscribeStream();
    if (generation === chatRequestGeneration) {
      generating = false;
      chatRequestActive = false;
      activeChatMessageId = "";
      updateHeader();
      render();
      chatTranscriptQuiet = false;
      chatHistory.setAttribute("aria-busy", "false");
      chatHistory.setAttribute("aria-live", "polite");
    }
  }
}

function openNewProject(): void {
  void openWelcomeSetup();
}

function openWorkspacePicker(scope: "projects" | "library" = "projects"): void {
  const picker = mustGet<HTMLDialogElement>("#workspace-picker");
  for (const group of ["projects", "library"] as const) {
    picker.querySelector<HTMLElement>(`[data-workspace-group="${group}"]`)!.hidden = group !== scope;
  }
  renderWorkspacePickerOwners(scope);
  picker.showModal();
}

function renderWorkspacePickerOwners(scope: "projects" | "library"): void {
  const host = mustGet<HTMLElement>(
    scope === "projects" ? "#workspace-picker-project-owners" : "#workspace-picker-pack-owners",
  );
  host.replaceChildren();
  const owners = scope === "projects"
    ? recentProjects.map((entry) => ({
        label: entry.name,
        action: () => openRecentProject(entry.projectFilePath),
      }))
    : sidebarPackRows().map((row) => ({
        label: row.name,
        action: async () => { await openSidebarPack(row, false); },
      }));
  for (const owner of owners) {
    const control = button(owner.label, () => workspaceAction(owner.action), {
      className: "button workspace-picker-action workspace-picker-owner-action",
    iconName: "folder",
    });
    control.classList.add("workspace-picker-owner");
    control.querySelector("svg")?.classList.add("workspace-owner-icon");
    host.append(control);
  }
}

async function workspaceAction(action: () => void | Promise<void>): Promise<void> {
  const picker = mustGet<HTMLDialogElement>("#workspace-picker");
  picker.close();
  await action();
}

async function createProject(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (isWorkspaceBusy()) {
    return;
  }
  if (!(await flushBeforeProjectSwitch())) {
    return;
  }
  await withProjectTransition(async () => {
    await flushWelcomeChatBeforeProjectSwitch();
    await flushChatMetadataBeforeProjectSwitch();
    const name = mustGet<HTMLInputElement>("#new-project-name").value.trim();
    const description = mustGet<HTMLTextAreaElement>("#new-project-description").value.trim();
    if (!name || !description) {
      throw new Error("Enter a project name and description.");
    }
    const result = await window.demoCreator.createProject({
      schemaVersion: 1,
      id: newId(),
      name,
      description,
      references: [],
      editions: []
    });
    if (!result) {
      return;
    }
    welcomeProposal = null;
    newProjectDialog.close();
    chatState = null;
    chatCandidate = null;
    chatUndoId = null;
    clearChatRequestDetails();
    chatMessageInput.value = "";
    composerValueBeforeInput = "";
    applySnapshot(result.snapshot, false, result.projectFilePath);
    view = { kind: "project" };
    await refreshRecentProjects();
    const recoveryNotice = await loadChatState(true);
    const metadataSaved = await persistChatState(true);
    const notices = [
      !metadataSaved ? "Project saved; chat and canvas state not saved." : "",
      ...result.warnings,
      recoveryNotice,
      metadataSaved && result.warnings.length === 0 && !recoveryNotice ? "Project created and saved." : ""
    ].filter(Boolean);
    setNotice(notices.join(" "), !metadataSaved || result.warnings.length > 0);
  });
}

async function openProject(): Promise<void> {
  await openProjectWith(() => window.demoCreator.openProject());
}

async function importProject(): Promise<void> {
  if (isWorkspaceBusy() || !(await flushBeforeProjectSwitch())) return;
  const result = await window.demoCreator.importProject();
  if (result.kind === "cancelled") return;
  if (result.kind !== "opened" && result.kind !== "imported") {
    setNotice(result.reason, true);
    return;
  }
  if (result.kind === "opened") {
    await withProjectTransition(async () => {
      await flushWelcomeChatBeforeProjectSwitch();
      await flushChatMetadataBeforeProjectSwitch();
      applyImportedProject(result);
      await refreshRecentProjects();
      const recoveryNotice = await loadChatState();
      setNotice([...result.warnings, recoveryNotice].filter(Boolean).join(" "),
        result.warnings.length > 0 || Boolean(recoveryNotice));
    });
    return;
  }
  await refreshRecentProjects();
  setNotice("Imported. Open the Project again to continue.", true);
  importedProjectRetry = result.binding.projectFilePath;
  updateHeader();
}

let importedProjectRetry: string | null = null;
let importedPackRetry: PackLibraryRecordV1 | null = null;

async function retryImportedProjectOpen(): Promise<void> {
  if (!importedProjectRetry) return;
  const filePath = importedProjectRetry;
  await openRecentProject(filePath);
  if (isActiveProjectPath(filePath)) {
    importedProjectRetry = null;
    updateHeader();
  }
}

function applyImportedProject(result: Extract<ProjectImportResult, { kind: "opened" }>): void {
  welcomeProposal = null;
  chatState = null;
  chatCandidate = null;
  chatUndoId = null;
  clearChatRequestDetails();
  chatMessageInput.value = "";
  composerValueBeforeInput = "";
  applySnapshot(result.snapshot, false, result.binding.projectFilePath);
  view = { kind: "project" };
  for (const unresolved of result.unresolvedPacks) {
    console.warn(`Unresolved Pack ${unresolved.dependency.packId}@${unresolved.dependency.version}: ${unresolved.reason ?? ""}`);
  }
}

async function importPack(): Promise<void> {
  if (isWorkspaceBusy()) return;
  const result = await window.demoCreator.importPack();
  if (result.kind === "cancelled") return;
  if (result.kind !== "imported" && result.kind !== "already-installed") {
    setNotice(result.reason, true);
    return;
  }
  await refreshLibraryConversationItems();
  setNotice(result.kind === "already-installed" ? "Already installed." : "Imported.");
  const installed = result.record;
  let opened = false;
  await runPackOperation(async () => {
    if (!packScreen) {
      await openPackWorkspaceAction();
      if (!packScreen) return false;
    }
    if (!await leavePackForListAction()) return false;
    opened = await (disposePackCreator?.openAccepted(installed) ?? Promise.resolve(false));
    if (opened) render();
    return opened;
  });
  if (!opened) {
    importedPackRetry = installed;
    setNotice("Imported. Open the Pack again to continue.", true);
  } else {
    importedPackRetry = null;
  }
  updateHeader();
}

async function retryImportedPackOpen(): Promise<void> {
  const record = importedPackRetry;
  if (!record) return;
  await runPackOperation(async () => {
    if (!packScreen) {
      await openPackWorkspaceAction();
      if (!packScreen) return false;
    }
    if (!await leavePackForListAction()) return false;
    const opened = await (disposePackCreator?.openAccepted(record) ?? Promise.resolve(false));
    if (opened) {
      importedPackRetry = null;
      render();
    }
    return opened;
  });
  updateHeader();
}

async function sendCurrentChatRequest(
  source: "keyboard" | "submit" = "submit",
  submitEvent?: SubmitEvent,
): Promise<void> {
  if (localVoiceController?.sendBlocked) {
    const stopping = packScreen ? packIntakeRequestActive || packChatRequestActive
      : !isClearChatCommand(chatMessageInput.value) &&
        (chatRequestActive || (isHomeDestination() && welcomeRequestActive));
    if (!stopping) {
      setNotice("Stop local voice input before you send.", true);
      renderChatPanel();
      return;
    }
  }
  const slashCommand = typeof parsePackSlashCommand === "function"
    ? parsePackSlashCommand(chatMessageInput.value)
    : null;
  const isRevokeAllowAllCommand = slashCommand?.command === "allow-all" &&
    (slashCommand.action === "off" ||
      (slashCommand.action === "toggle" &&
        typeof packBrowserAllSitesEnabled !== "undefined" &&
        packBrowserAllSitesEnabled));
  if (isRevokeAllowAllCommand && slashCommand) {
    await runSlashToolOrModeCommand(slashCommand);
    return;
  }
  const requestActive = Boolean(
    (typeof packScreen !== "undefined" && packScreen
      ? packIntakeRequestActive || packChatRequestActive
      : chatRequestActive || (isHomeDestination() && welcomeRequestActive)),
  );
  const stopButtonClicked = source === "submit" &&
    (!submitEvent || submitEvent.submitter === mustGet<HTMLButtonElement>("#chat-send"));
  if (requestActive && !stopButtonClicked) {
    const notice = "Only /allow-all off can run while a request is active. Select Stop to stop the request.";
    if (typeof packScreen !== "undefined" && packScreen) {
      packChatNotice = notice;
    } else {
      setNotice(notice, true);
    }
    renderChatPanel();
    return;
  }
  if (packScreen) {
    if (packIntakeRequestActive) {
      await stopPackIntakeRequest();
      return;
    }
    if (packChatRequestActive) {
      await stopPackChatRequest();
      return;
    }
    if (packLibraryChatRequestActive) {
      if (packLibraryChatRequestId) {
        packLibraryChatState = await window.demoCreator.stopPackLibraryChat({
          reviewId: packLibraryChatRequestId,
        });
      }
      packLibraryChatRequestActive = false;
      packLibraryChatRequestId = null;
      renderChatPanel();
      return;
    }
    if (slashCommand) {
      await runSlashToolOrModeCommand(slashCommand);
      return;
    }
    if (packIntakeState && !packChatWorkspaceSnapshot) {
      await preparePackIntakeMessage();
    } else if (packChatWorkspaceSnapshot) {
      await preparePackChatMessage();
    } else {
      await preparePackLibraryChatMessage();
    }
    return;
  }
  if (slashCommand) {
    if (isHomeDestination() && welcomeRequestActive) {
      await stopWelcomeChatRequest();
      return;
    }
    if (chatRequestActive) {
      await stopChatRequest();
      return;
    }
    await runSlashToolOrModeCommand(slashCommand);
    return;
  }
  if (isClearChatCommand(chatMessageInput.value)) {
    if (isHomeDestination() && welcomeRequestActive) {
      await stopWelcomeChatRequest();
      return;
    }
    if (chatRequestActive) {
      await stopChatRequest();
      return;
    }
    await clearCurrentChat();
    return;
  }
  if (chatRequestActive) {
    await stopChatRequest();
    return;
  }
  if (isHomeDestination()) {
    await sendWelcomeChatMessage();
    return;
  }
  if (m1dPageEvidence) {
    if (!m1dPageReview?.maySend || m1dPageReviewDirty) {
      m1dBrowserNotice = "Update the selected page preview before Chat Send.";
      setNotice(m1dBrowserNotice, true);
      render();
      return;
    }
    await sendM1dReviewedPage();
    return;
  }
  await sendChatRequest();
}

async function openRecentProject(projectFilePath: string): Promise<void> {
  await openProjectWith(() => window.demoCreator.openRecentProject(projectFilePath));
}

async function openProjectWith(
  open: () => Promise<OpenProjectResponse | null>
): Promise<void> {
  if (isWorkspaceBusy()) {
    return;
  }
  if (!(await flushBeforeProjectSwitch())) {
    return;
  }
  const previousDestination = isHomeDestination() ? directorDestination : null;
  await withProjectTransition(async () => {
    await flushWelcomeChatBeforeProjectSwitch();
    await flushChatMetadataBeforeProjectSwitch();
    const result = await open();
    if (!result) {
      return;
    }
    if (previousDestination) directorHistory.push({ destination: previousDestination });
    welcomeProposal = null;
    chatState = null;
    chatCandidate = null;
    chatUndoId = null;
    clearChatRequestDetails();
    chatMessageInput.value = "";
    composerValueBeforeInput = "";
    applySnapshot(result.snapshot, false, result.projectFilePath);
    await refreshRecentProjects();
    const recoveryNotice = await loadChatState();
    setNotice([...result.warnings, recoveryNotice, ...(
      result.warnings.length === 0 && !recoveryNotice ? ["Project opened."] : []
    )].filter(Boolean).join(" "), result.warnings.length > 0 || chatMetadataRestoreFailure);
  });
}

async function withProjectTransition(action: () => Promise<void>): Promise<void> {
  if (projectTransitioning) throw new Error("Wait for the project transition to finish.");
  projectTransitioning = true;
  lockWorkspace();
  try {
    await packOperation;
    if (packScreen) {
      packBusy = true;
      try {
        if (!await closePackWorkspace()) return;
      } finally {
        packBusy = false;
      }
    }
    await action();
  }
  finally {
    projectTransitioning = false;
    updateHeader();
    render();
  }
}

async function refreshRecentProjects(): Promise<RecentProjectsResult> {
  try {
    const result = await window.demoCreator.getRecentProjects();
    recentProjects = stableSidebarProjectOrder(recentProjects, result.entries);
    recentProjectsError = result.error;
    recentProjectsLoading = false;
  } catch {
    recentProjectsError =
      "Recent projects could not be loaded. The saved list was not changed. You can still create or open a project.";
    recentProjectsLoading = false;
  }
  if (!project) {
    renderContent();
  }
  renderSidebar();
  return { entries: structuredClone(recentProjects), error: recentProjectsError };
}

async function removeRecentProject(projectFilePath: string): Promise<void> {
  if (isWorkspaceBusy()) {
    return;
  }
  const result = await window.demoCreator.removeRecentProject(projectFilePath);
  recentProjects = stableSidebarProjectOrder(recentProjects, result.entries);
  recentProjectsError = result.error;
  recentProjectsLoading = false;
  if (settingsProjectFilePath &&
      projectPathIdentity(settingsProjectFilePath) === projectPathIdentity(projectFilePath) &&
      !isActiveProjectPath(projectFilePath)) {
    settingsProjectFilePath = null;
    settingsProjectState = null;
    settingsProjectError = "";
    renderSettingsProjectPane();
  }
  renderSettingsProjectList();
  renderSidebar();
  renderContent();
}

async function reloadProject(): Promise<void> {
  if (isWorkspaceBusy()) {
    return;
  }
  const discardFailedEdits = projectConflict || projectAutosaveState.status === "error";
  if (discardFailedEdits) {
    if (!window.confirm("Reload the saved file? This replaces edits that could not be saved.")) return;
  } else if (!(await flushBeforeProjectSwitch())) return;
  await withProjectTransition(async () => {
    await metadataSaveQueue;
    const pendingChatState = metadataNeedsRetry && chatState
      ? structuredClone(chatState)
      : null;
    const snapshot = await window.demoCreator.reloadProject(discardFailedEdits);
    chatCandidate = null;
    chatUndoId = null;
    clearChatRequestDetails();
    applySnapshot(snapshot, true);
    if (pendingChatState && project?.id === pendingChatState.projectId) {
      const rebased = restoreChatStateAfterReload(pendingChatState, snapshot.version);
      const metadataSaved = await persistChatState();
      setNotice(!metadataSaved
        ? "Project reloaded; chat and canvas state not saved. Retry metadata saving."
        : rebased
        ? "Project reloaded from disk. Earlier chat outcomes are historical."
        : "Project reloaded from disk. Review any draft comparison again.", !metadataSaved);
      return;
    }
    const recoveryNotice = await loadChatState();
    setNotice(recoveryNotice || "Project reloaded from disk. Review any draft comparison again.",
      chatMetadataRestoreFailure);
  });
}

async function checkCopilot(): Promise<void> {
  const preferenceLoaded = await ensureChatModelPreferenceLoaded();
  return updateCopilotStatus(false, preferenceLoaded);
}

async function retryCopilotCheck(): Promise<void> {
  const preferenceLoaded = await ensureChatModelPreferenceLoaded();
  return updateCopilotStatus(true, preferenceLoaded);
}

async function ensureChatModelPreferenceLoaded(): Promise<boolean> {
  const loading = chatModelPreferenceLoadPromise ??= (async () => {
    try {
      const result = await window.demoCreator.getChatModelPreference();
      if (result.storageError) {
        setNotice(result.storageError, true);
        return false;
      }
      savedChatModelPreference = result.preference;
      if (result.migrationWarning) setNotice(result.migrationWarning);
      return true;
    } catch {
      setNotice("Demo Creator could not read app-settings.json. Saved settings are not available, and setting changes cannot be saved.", true);
      return false;
    }
  })();
  const loaded = await loading;
  if (!loaded && chatModelPreferenceLoadPromise === loading) chatModelPreferenceLoadPromise = undefined;
  return loaded;
}

async function updateCopilotStatus(explicitRetry: boolean, preferenceLoaded: boolean): Promise<void> {
  const requestActive = chatRequestActive || generating || resourceEnriching;
  const showSpinner = !requestActive &&
    (explicitRetry || checkingCopilot || copilotStatusMessage === "Copilot status: Not checked.");
  if (showSpinner) {
    checkingCopilot = true;
    copilotReady = false;
    copilotStatusMessage = "Checking stored Copilot sign-in and available models.";
    copilotStatusIsError = false;
    renderCopilotConnectionCard();
    renderContent();
    renderChatPanel();
    updateHeader();
  }
  try {
    const result = explicitRetry
      ? await window.demoCreator.retryCopilotCheck()
      : await window.demoCreator.checkCopilot();
    copilotReady = result.ready;
    modelChoices = result.models.filter(model => model.id.toLowerCase() !== "auto");
    copilotAccountIdentity = result.account;
    if (result.ready) {
      const selected = restoreChatModelSelection(modelChoices, {
        modelId: selectedModelId, reasoningEffort: selectedReasoningEffort
      }, savedChatModelPreference, chatModelSelectionExplicit || chatModelSelectionRestored);
      selectedModelId = selected.modelId;
      selectedReasoningEffort = selected.reasoningEffort;
      chatModelSelectionRestored ||= preferenceLoaded;
    } else if (!modelChoices.some(model => model.id === selectedModelId)) {
      selectedModelId = "";
      selectedReasoningEffort = "";
    }
    copilotStatusMessage = result.message;
    copilotStatusIsError = !result.ready;
  } catch {
    copilotReady = false;
    modelChoices = [];
    copilotAccountIdentity = undefined;
    copilotStatusMessage = "Copilot could not verify sign-in and model availability. Retry the check.";
    copilotStatusIsError = true;
  } finally {
    if (showSpinner) checkingCopilot = false;
    renderCopilotConnectionCard();
    renderContent();
    renderChatPanel();
    updateHeader();
  }
  if (copilotUsage.state === "unknown") {
    void refreshCopilotUsage(true);
  }
}

async function refreshCopilotUsage(refresh: boolean): Promise<void> {
  const requestGeneration = ++copilotUsageRequestGeneration;
  copilotUsageRefreshing = refresh;
  copilotUsageRefreshError = "";
  if (refresh) {
    renderCopilotUsage();
    repositionCopilotUsageIfOpen();
  }
  try {
    const snapshot = await window.demoCreator.getCopilotUsage(refresh);
    if (requestGeneration !== copilotUsageRequestGeneration) return;
    if (!isCurrentCopilotUsageSnapshot(snapshot)) {
      copilotUsageRefreshError = "A newer Copilot usage result is available. Refresh to view it.";
    } else {
      copilotUsage = snapshot;
      copilotUsageGeneration = snapshot.generation;
      copilotUsageAccountEpoch = snapshot.accountEpoch;
    }
  } catch {
    if (requestGeneration === copilotUsageRequestGeneration) {
      copilotUsageRefreshError = "Copilot usage could not be loaded. Try again.";
    }
  } finally {
    if (requestGeneration === copilotUsageRequestGeneration) {
      copilotUsageRefreshing = false;
      renderCopilotUsage();
      repositionCopilotUsageIfOpen();
    }
  }
}

function isCurrentCopilotUsageSnapshot(snapshot: CopilotUsageSnapshot): boolean {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.buckets) ||
      !Number.isSafeInteger(snapshot.generation) || snapshot.generation < 0 ||
      !Number.isSafeInteger(snapshot.accountEpoch) ||
      snapshot.accountEpoch < 0 ||
      !["unknown", "checking", "available", "stale", "unavailable"].includes(snapshot.state) ||
      !["account-quota", "cache", "none"].includes(snapshot.source)) {
    return false;
  }
  if (snapshot.accountEpoch < copilotUsageAccountEpoch) return false;
  return snapshot.accountEpoch > copilotUsageAccountEpoch ||
    snapshot.generation >= copilotUsageGeneration;
}

function openCopilotUsage(): void {
  if (!copilotUsagePopover.hidden) {
    closeCopilotUsage();
    return;
  }
  copilotUsagePopover.hidden = false;
  copilotUsageButton.setAttribute("aria-expanded", "true");
  renderCopilotUsage();
  positionCopilotUsagePopover();
  copilotUsageCloseButton.focus();
  if (copilotUsage.checkedAt && Date.now() - Date.parse(copilotUsage.checkedAt) > 60_000) {
    void refreshCopilotUsage(true);
  }
}

function positionCopilotUsagePopover(): void {
  const control = copilotUsagePopover.parentElement;
  if (!control) return;

  const panel = copilotUsagePopover.closest?.<HTMLElement>(".director-composer-inner, .chat-composer") ?? chatPanel;
  const panelBounds = panel.getBoundingClientRect();
  const buttonBounds = copilotUsageButton.getBoundingClientRect();
  const controlBounds = control.getBoundingClientRect();
  const gutter = Number.parseFloat(getComputedStyle(copilotUsagePopover).getPropertyValue("--size80")) || 8;
  const leftEdge = Math.max(gutter, panelBounds.left + gutter);
  const rightEdge = Math.min(window.innerWidth - gutter, panelBounds.right - gutter);
  const topEdge = Math.max(gutter, panelBounds.top + gutter);
  const bottomEdge = Math.min(window.innerHeight - gutter, panelBounds.bottom - gutter);
  const maxPopoverHeight = Math.max(0, Math.min(560, window.innerHeight * 0.7, bottomEdge - topEdge));

  copilotUsagePopover.style.maxWidth = `${Math.max(0, rightEdge - leftEdge)}px`;
  copilotUsagePopover.style.maxHeight = `${maxPopoverHeight}px`;
  const initialBounds = copilotUsagePopover.getBoundingClientRect();
  const aboveSpace = Math.max(0, buttonBounds.top - gutter - topEdge);
  const belowSpace = Math.max(0, bottomEdge - buttonBounds.bottom - gutter);
  const opensAbove = initialBounds.height <= aboveSpace || aboveSpace >= belowSpace;

  copilotUsagePopover.style.maxHeight = `${Math.min(maxPopoverHeight, opensAbove ? aboveSpace : belowSpace)}px`;
  const popoverBounds = copilotUsagePopover.getBoundingClientRect();
  const left = Math.max(leftEdge, Math.min(buttonBounds.right - popoverBounds.width, rightEdge - popoverBounds.width));
  const top = opensAbove
    ? Math.max(topEdge, buttonBounds.top - gutter - popoverBounds.height)
    : Math.min(bottomEdge - popoverBounds.height, buttonBounds.bottom + gutter);
  copilotUsagePopover.style.left = `${left - controlBounds.left}px`;
  copilotUsagePopover.style.top = `${top - controlBounds.top}px`;
}

function closeCopilotUsage(): void {
  copilotUsagePopover.hidden = true;
  copilotUsageButton.setAttribute("aria-expanded", "false");
  copilotUsageButton.focus();
}

function repositionCopilotUsageIfOpen(): void {
  if (!copilotUsagePopover.hidden) positionCopilotUsagePopover();
}

function handleCopilotUsageKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    closeCopilotUsage();
  }
}

root.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const anchor = target.closest<HTMLAnchorElement>("a.brand");
  if (anchor) {
    event.preventDefault();
    if (project) {
      openCanvas("project", undefined, undefined, undefined, "nav-project");
    }
    return;
  }
});

mustGet<HTMLButtonElement>("#open-project-button").addEventListener("click", () => run(openProject));
mustGet<HTMLButtonElement>("#retry-imported-project-button").addEventListener("click", () => run(retryImportedProjectOpen));
mustGet<HTMLButtonElement>("#retry-imported-pack-button").addEventListener("click", () => run(retryImportedPackOpen));
mustGet<HTMLButtonElement>("#workspace-picker-close").addEventListener("click", () =>
  mustGet<HTMLDialogElement>("#workspace-picker").close());
mustGet<HTMLButtonElement>("#workspace-picker-project-open").addEventListener("click", () =>
  void workspaceAction(openProject));
mustGet<HTMLButtonElement>("#workspace-picker-project-import").addEventListener("click", () =>
  void workspaceAction(importProject));
mustGet<HTMLButtonElement>("#workspace-picker-project-new").addEventListener("click", () =>
  void workspaceAction(openNewProject));
mustGet<HTMLButtonElement>("#workspace-picker-pack-open").addEventListener("click", () =>
  void workspaceAction(openPackWorkspace));
mustGet<HTMLButtonElement>("#workspace-picker-pack-import").addEventListener("click", () =>
  void workspaceAction(importPack));
mustGet<HTMLButtonElement>("#workspace-picker-pack-new").addEventListener("click", () =>
  void workspaceAction(startNewPackFromSidebar));
mustGet<HTMLButtonElement>("#browser-safety-close").addEventListener("click", () => {
  browserSafetyDialog.close();
});
mustGet<HTMLButtonElement>("#reload-project-button").addEventListener("click", () => run(reloadProject));
mustGet<HTMLButtonElement>("#retry-project-save").addEventListener("click", () => run(async () => { await saveProject(); render(); }));
checkCopilotButton.addEventListener("click", () => run(retryCopilotCheck));
copilotUsageButton.addEventListener("click", openCopilotUsage);
copilotUsageCloseButton.addEventListener("click", closeCopilotUsage);
copilotUsageRefreshButton.addEventListener("click", () => {
  void refreshCopilotUsage(true);
});
copilotUsagePopover.addEventListener("keydown", handleCopilotUsageKeydown);
const copilotUsagePositionObserver = new ResizeObserver(repositionCopilotUsageIfOpen);
copilotUsagePositionObserver.observe(chatPanel);
window.addEventListener("resize", repositionCopilotUsageIfOpen);
mustGet<HTMLButtonElement>("#chat-connection-status").addEventListener("click", () => {
  openSettings();
});
settingsCategory.addEventListener("click", () => selectSettingsSection("copilot"));
settingsVoiceCategory.addEventListener("click", () => selectSettingsSection("voice"));
settingsPackPreviewCategory.addEventListener("click", () => selectSettingsSection("pack-preview"));
const selectVideoSettings = () => selectSettingsSection("video");
settingsVideoCategory.addEventListener("click", selectVideoSettings);
const selectPermissionSettings = () => selectSettingsSection("permissions");
settingsPermissionsCategory.addEventListener("click", selectPermissionSettings);
for (const [category, select] of [
  [settingsCategory, () => selectSettingsSection("copilot")],
  [settingsVoiceCategory, () => selectSettingsSection("voice")],
  [settingsPackPreviewCategory, () => selectSettingsSection("pack-preview")],
  [settingsVideoCategory, selectVideoSettings],
  [settingsPermissionsCategory, selectPermissionSettings]
] as const) {
  category.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select();
    }
  });
}
settingsSearchInput.addEventListener("input", () => {
  settingsSearchQuery = settingsSearchInput.value.trim().toLocaleLowerCase().replace(/[-_\s]+/g, " ");
  applySettingsSearch();
});
localVoiceRetryButton.addEventListener("click", () => {
  void refreshLocalVoiceSetupStatus();
});
async function installLocalVoiceModel(source: "zip" | "folder"): Promise<void> {
  if (voiceModelInstallPending) return;
  voiceModelInstallPending = true;
  voiceModelInstallMessage = "Select and install a dictation model…";
  renderVoiceControllerUi();
  try {
    const result = await window.demoCreator.installLocalVoiceModel(source);
    if (result.kind === "installed") {
      invalidateVoiceSetupStatus();
      localVoiceModelInstalled = true;
      voiceModelInstallMessage = `Installed dictation model version ${result.version}. Select Dictate to start.`;
    } else if (result.kind === "error") {
      voiceModelInstallMessage = `Could not install the dictation model. ${result.message}`;
    } else {
      voiceModelInstallMessage = "";
    }
  } catch (error) {
    voiceModelInstallMessage = `Could not install the dictation model. ${rendererErrorText(error, "")}`;
  } finally {
    voiceModelInstallPending = false;
    renderVoiceControllerUi();
  }
}
async function cancelLocalVoiceModelInstall(): Promise<void> {
  voiceModelInstallMessage = "Cancelling model installation…";
  renderVoiceControllerUi();
  await window.demoCreator.cancelLocalVoiceModelInstall();
}
voiceInstallZipButton.addEventListener("click", () => { void installLocalVoiceModel("zip"); });
voiceInstallFolderButton.addEventListener("click", () => { void installLocalVoiceModel("folder"); });
voiceInstallCancelButton.addEventListener("click", () => { void cancelLocalVoiceModelInstall(); });
mustGet<HTMLButtonElement>("#close-settings").addEventListener("click", requestCloseSettings);
settingsDialog.addEventListener("cancel", (event) => {
  if (settingsWorkNeedsResolution()) {
    event.preventDefault();
    blockProjectTransitionForSettings();
  }
});
projectDeleteCancel.addEventListener("click", () => {
  projectDeleteDialog.close();
  pendingDeletePlan = null;
  pendingDeletePath = null;
});
projectDeleteDialog.addEventListener("cancel", () => {
  pendingDeletePlan = null;
  pendingDeletePath = null;
});
projectDeleteSave.addEventListener("click", () => run(saveAndDeleteProject));
projectDeleteDiscard.addEventListener("click", () => run(discardAndDeleteProject));
projectDeleteCopy.addEventListener("click", () => run(async () => {
  if (projectDeleteCopy.textContent === "Try again" && pendingDeleteAction === "delete") {
    const filePath = pendingDeletePath;
    if (filePath) {
      await requestProjectDelete(filePath);
    }
    return;
  }
  await copyProjectToDedicatedFolder();
}));
mustGet<HTMLButtonElement>("#default-edition-delete-cancel").addEventListener("click", () => {
  pendingDefaultEditionRemoval = null;
  defaultEditionDeleteDialog.close();
});
defaultEditionDeleteDialog.addEventListener("cancel", () => {
  pendingDefaultEditionRemoval = null;
});
migrationCompleteCancel.addEventListener("click", () => {
  pendingMigrationConfirmationId = null;
  migrationCompleteDialog.close();
});
migrationCompleteDialog.addEventListener("cancel", () => {
  pendingMigrationConfirmationId = null;
});
migrationCompleteOpen.addEventListener("click", () => run(openMigratedProject));
mustGet<HTMLButtonElement>("#cancel-new-project").addEventListener("click", () => newProjectDialog.close());
mustGet<HTMLButtonElement>("#close-canvas").addEventListener("click", closeActiveCanvas);
newChatButton.addEventListener("click", openNewChatConfirmation);
newChatConfirmButton.addEventListener("click", () => { void startNewStoryChat(); });
newChatCancelButton.addEventListener("click", () => {
  newChatDialog.close();
  newChatButton.focus();
});
newChatDialog.addEventListener("cancel", () => {
  queueMicrotask(() => newChatButton.focus());
});
discardMismatchedProposalButton.addEventListener("click", () => {
  if (chatCandidate) void run(discardChatCandidate);
  else if (chatBatchCandidate) void run(discardChatBatchCandidate);
});
newProjectForm.addEventListener("submit", (event) => {
  event.preventDefault();
  run(() => createProject(event));
});
mustGet<HTMLButtonElement>("#generate-description-draft").addEventListener("click", () => {
  chatContextMenu.hidden = true;
  run(requestDraft);
});
const chatForm = mustGet<HTMLFormElement>("#chat-form");
chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  run(() => sendCurrentChatRequest("submit", event));
});
chatMessageInput.addEventListener("input", (event) => {
  const previous = composerValueBeforeInput;
  const next = chatMessageInput.value;
  chatCommandPickerDismissed = false;
  markComposerDraftChange(previous, next);
  composerValueBeforeInput = next;
  recordComposerSelection();
  resizeChatComposer();
  if (packScreen) {
    packChatReview = null;
    if (!(packIntakeRequestActive || packChatRequestActive)) {
      if (!packIntakeState && !packChatWorkspaceSnapshot) {
        packLandingChatDraft = next;
      }
      updateMentionRanges(previous, next);
      queuePackChatDraftSave();
    }
    renderChatPanel();
    const inputEvent = event as InputEvent;
    const cursor = chatMessageInput.selectionStart;
    if (inputEvent.inputType === "insertText" &&
        inputEvent.data === "@" &&
        cursor > 0 &&
        chatMessageInput.value[cursor - 1] === "@" &&
        /\s/.test(chatMessageInput.value[cursor - 2] ?? " ")) {
      openMentionPicker(cursor - 1, cursor);
    }
    localVoiceController?.onComposerChanged();
    return;
  }
  updateMentionRanges(previous, next);
  if (voiceTextEdit?.kind === "restore") restoreVoiceMentions(next, voiceTextEdit.start);
  if (isHomeDestination()) {
    if (!welcomeRequestActive) {
      welcomeChatState.draft = next;
      scheduleWelcomeChatSave();
    }
    renderChatPanel();
    localVoiceController?.onComposerChanged();
    return;
  }
  renderChatPanel();
  const inputEvent = event as InputEvent;
  const cursor = chatMessageInput.selectionStart;
  if (inputEvent.inputType === "insertText" &&
      inputEvent.data === "@" &&
      cursor > 0 &&
      chatMessageInput.value[cursor - 1] === "@") {
    const before = chatMessageInput.value[cursor - 2] ?? " ";
    if (/\s/.test(before)) {
      openMentionPicker(cursor - 1, cursor);
    }
  }
  localVoiceController?.onComposerChanged();
});
chatMessageInput.addEventListener("select", recordComposerSelection);
document.addEventListener("selectionchange", () => {
  if (document.activeElement === chatMessageInput) recordComposerSelection();
});
chatMessageInput.addEventListener("compositionstart", () => {
  chatImeComposing = true;
});
chatMessageInput.addEventListener("compositionend", () => {
  chatImeComposing = false;
  queueMicrotask(() => {
    localVoiceController?.onComposerChanged();
    renderChatPanel();
  });
});
localVoiceController = new LocalVoiceController(
  window.demoCreator,
  new BrowserVoiceCaptureProvider(undefined, () => voicePreferences.deviceId || undefined, () => {
    voiceDeviceNote = "The selected microphone is unavailable. System default is in use.";
    renderVoiceSettingsControlsUi();
  }),
  voiceComposerPort,
  () => {
    renderChatPanel();
    if (isDirectorChatComposer()) renderContent();
  }
);
let voiceSetupAttemptPending = false;
let pendingVoiceGestureSnapshot: VoiceComposerSnapshot | null = null;
async function startChatDictation(
  allowDownload: boolean,
  gestureSnapshot: VoiceComposerSnapshot | null = null
): Promise<void> {
  if (!localVoiceController || voiceSetupAttemptPending) return;
  if (chatRequestActive || chatBusy || packChatRequestActive || packChatBusy ||
      welcomeRequestActive || welcomeStopping || welcomeChatLoading || directorSendPending) {
    if (allowDownload) {
      voiceModelInstallMessage = "Wait for the current chat operation to finish, then download the speech model.";
      renderChatPanel();
    } else {
      setNotice("Wait for the current chat operation before starting dictation.", true);
    }
    return;
  }
  if (allowDownload && localVoiceController.state.phase === "review") {
    voiceModelInstallMessage = "In Chat, insert or discard the transcript, then download the speech model.";
    renderChatPanel();
    return;
  }

  voiceSetupAttemptPending = true;
  renderChatPanel();
  try {
    const snapshot = gestureSnapshot ?? voiceComposerPort.snapshot();
    if (snapshot.composing && !allowDownload) {
      setNotice("Finish composing the current text before starting dictation.", true);
      return;
    }
    if (!allowDownload && localVoiceModelInstalled !== true) {
      setNotice("Download the speech model in Voice dictation settings before recording.", true);
      openSettings(null, false);
      selectSettingsSection("voice");
      return;
    }
    if (allowDownload) {
      invalidateVoiceSetupStatus();
      localVoiceModelInstalled = false;
    }

    voiceModelInstallMessage = "";
    if (voiceModelDownloadSuccessTimer) clearTimeout(voiceModelDownloadSuccessTimer);
    voiceModelDownloadSuccessTimer = null;
    voiceModelDownloadSucceeded = false;
    voiceModelDownloadPending = allowDownload;
    const starting = allowDownload
      ? localVoiceController.downloadModel(snapshot)
      : localVoiceController.start(snapshot, false);
    renderChatPanel();
    if (!await starting) voiceModelDownloadPending = false;
  } catch (error) {
    voiceModelDownloadPending = false;
    if (allowDownload) voiceModelInstallMessage = "Could not start the model download. Try again.";
    else setNotice(rendererErrorText(error, "Could not start dictation."), true);
  } finally {
    voiceSetupAttemptPending = false;
    renderChatPanel();
  }
}
void loadVoicePreferences();

async function testSelectedMicrophone(): Promise<void> {
  if (voiceMicrophoneTestPending) return;
  voiceMicrophoneTestPending = true;
  voiceSettingsControls.testStatus.textContent = "Listening…";
  renderVoiceSettingsControlsUi();
  const fill = voiceSettingsControls.testMeter.firstElementChild as HTMLElement;
  try {
    const result = await testMicrophoneInput(voicePreferences.deviceId, (level) => {
      voiceSettingsControls.testMeter.setAttribute("aria-valuenow", level.toFixed(2));
      fill.style.width = `${Math.round(level * 100)}%`;
    });
    if (result.deviceFallback) {
      voiceDeviceNote = "The selected microphone is unavailable. System default is in use.";
    }
    voiceSettingsControls.testStatus.textContent = result.detectedSound ? "Voice detected" : "No sound detected";
  } catch (error) {
    voiceSettingsControls.testStatus.textContent =
      error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError")
        ? "Microphone access was denied. Open preferences to allow access."
        : "Microphone test failed. Check the selected input.";
  } finally {
    voiceMicrophoneTestPending = false;
    renderVoiceSettingsControlsUi();
  }
}

voiceSettingsControls.deviceSelect.addEventListener("change", () => {
  voiceDeviceNote = "";
  void saveVoicePreferences({ ...voicePreferences, deviceId: voiceSettingsControls.deviceSelect.value });
});
voiceSettingsControls.openPreferencesButton.addEventListener("click", (event) => {
  if (!event.isTrusted) return;
  void run(() => window.demoCreator.openMicrophonePreferences());
});
voiceSettingsControls.testButton.addEventListener("click", (event) => {
  if (!event.isTrusted) return;
  void testSelectedMicrophone();
});
voiceSettingsControls.pushToTalkSwitch.addEventListener("change", () => {
  void saveVoicePreferences({ ...voicePreferences, pushToTalk: voiceSettingsControls.pushToTalkSwitch.checked });
});
voiceSettingsControls.modelRadio.addEventListener("change", () => {
  if (!voiceSettingsControls.modelRadio.checked) return;
  void saveVoicePreferences({ ...voicePreferences, selectedModel: voiceSettingsControls.modelRadio.value });
});
voiceSettingsControls.shortcutButton.addEventListener("click", () => {
  voiceShortcutRecording = true;
  voiceSettingsControls.shortcutStatus.textContent = "Press a key combination, or Escape to cancel.";
  renderVoiceSettingsControlsUi();
});

function isVoiceShortcutKey(event: KeyboardEvent, checkModifiers: boolean): boolean {
  const shortcut = voicePreferences.shortcut;
  if (event.key.toLowerCase() !== shortcut.key.toLowerCase()) return false;
  return !checkModifiers || (
    event.ctrlKey === shortcut.ctrl &&
    event.altKey === shortcut.alt &&
    event.shiftKey === shortcut.shift &&
    event.metaKey === shortcut.meta
  );
}

function runVoiceShortcutAction(action: ReturnType<typeof voiceShortcutAction>): void {
  if (action === "start") {
    void startChatDictation(false);
    return;
  }
  if (action === "none" || !localVoiceController) return;
  void run(async () => {
    const operation = action === "stop"
      ? localVoiceController!.stop()
      : localVoiceController!.cancel();
    renderChatPanel();
    await operation;
    renderChatPanel();
  });
}

function handleVoiceShortcutKeyDown(event: KeyboardEvent): void {
  if (voiceShortcutRecording) {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      voiceShortcutRecording = false;
      voiceSettingsControls.shortcutStatus.textContent = "";
      renderVoiceSettingsControlsUi();
      return;
    }
    if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) return;
    const candidate = {
      key: event.key.length === 1 ? event.key.toLowerCase() : event.key,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey,
      meta: event.metaKey
    };
    if (!(candidate.ctrl || candidate.alt || candidate.shift || candidate.meta)) {
      voiceSettingsControls.shortcutStatus.textContent = "Choose a shortcut with at least one modifier.";
      return;
    }
    const parsed = voiceShortcutSchema.safeParse(candidate);
    if (!parsed.success) {
      voiceSettingsControls.shortcutStatus.textContent = "Choose a shortcut that does not conflict with an app command.";
      return;
    }
    voiceShortcutRecording = false;
    voiceSettingsControls.shortcutStatus.textContent = "";
    void saveVoicePreferences({ ...voicePreferences, shortcut: parsed.data });
    renderVoiceSettingsControlsUi();
    return;
  }
  if (!event.isTrusted || event.repeat || event.isComposing || !document.hasFocus() ||
      !isVoiceShortcutKey(event, true) ||
      !chatMicrophone.isConnected || chatPanel.hidden || chatMicrophone.hidden || chatMicrophone.disabled) return;
  if (voicePreferences.pushToTalk && voiceShortcutHeld) return;
  const phase = localVoiceController?.state.phase ?? "idle";
  const action = voiceShortcutAction(voicePreferences.pushToTalk, true, phase);
  if (action === "none") return;
  event.preventDefault();
  if (voicePreferences.pushToTalk) voiceShortcutHeld = true;
  runVoiceShortcutAction(action);
}

function handleVoiceShortcutKeyUp(event: KeyboardEvent): void {
  if (!voiceShortcutHeld || !isVoiceShortcutKey(event, false)) return;
  voiceShortcutHeld = false;
  const phase = localVoiceController?.state.phase ?? "idle";
  runVoiceShortcutAction(voiceShortcutAction(true, false, phase));
}

document.addEventListener("keydown", handleVoiceShortcutKeyDown);
document.addEventListener("keyup", handleVoiceShortcutKeyUp);
if (navigator.mediaDevices?.addEventListener) {
  navigator.mediaDevices.addEventListener("devicechange", () => void refreshVoiceInputDevices());
  navigator.mediaDevices.addEventListener("devicemodechange", () => void refreshVoiceInputDevices());
}

chatVoiceDownloadButton.addEventListener("click", (event) => {
  if (!event.isTrusted) return;
  run(() => startChatDictation(true));
});
function cancelVoiceModelDownload(event: Event): void {
  if (!event.isTrusted || !localVoiceController || !voiceModelDownloadPending) return;
  void run(async () => {
    const cancellation = localVoiceController.cancel();
    renderChatPanel();
    await cancellation;
    renderChatPanel();
  });
}
chatVoiceDownloadCancelButton.addEventListener("click", cancelVoiceModelDownload);
chatVoiceInstallSourceButton.addEventListener("click", () => {
  chatVoiceInstallOptions.hidden = !chatVoiceInstallOptions.hidden;
  chatVoiceInstallSourceButton.setAttribute("aria-expanded", String(!chatVoiceInstallOptions.hidden));
});
chatVoiceInstallZipTextButton.addEventListener("click", () => {
  chatVoiceInstallOptions.hidden = true;
  chatVoiceInstallSourceButton.setAttribute("aria-expanded", "false");
  void installLocalVoiceModel("zip");
});
chatVoiceInstallFolderTextButton.addEventListener("click", () => {
  chatVoiceInstallOptions.hidden = true;
  chatVoiceInstallSourceButton.setAttribute("aria-expanded", "false");
  void installLocalVoiceModel("folder");
});
const rememberVoiceGestureSnapshot = () => {
  pendingVoiceGestureSnapshot = voiceComposerPort.snapshot();
};
chatMicrophone.addEventListener("pointerdown", rememberVoiceGestureSnapshot);
chatMicrophone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") rememberVoiceGestureSnapshot();
});
chatMicrophone.addEventListener("click", (event) => {
  if (!event.isTrusted || !localVoiceController) return;
  const gestureSnapshot = pendingVoiceGestureSnapshot;
  pendingVoiceGestureSnapshot = null;
  void run(async () => {
    if (!localVoiceController) return;
    if (localVoiceController.state.phase === "recording") {
      const stopping = localVoiceController.stop();
      renderChatPanel();
      await stopping;
      renderChatPanel();
      return;
    }
    if (localVoiceController.state.phase === "preparing" ||
        (localVoiceController.state.phase === "requesting-permission" && voiceModelDownloadPending)) {
      await localVoiceController.cancel();
      return;
    }
    if (localVoiceController.state.phase === "review") {
      setNotice("Insert or discard the current transcript before starting another recording.", true);
      return;
    }
    await startChatDictation(false, gestureSnapshot);
  });
});
chatVoiceCancelButton.addEventListener("click", (event) => {
  if (!localVoiceController) return;
  if (voiceModelDownloadPending) {
    cancelVoiceModelDownload(event);
    return;
  }
  void run(async () => {
    const cleanupRetry = localVoiceController?.state.error === "cleanup-failed";
    const cancellation = cleanupRetry
      ? localVoiceController.retryCleanup()
      : localVoiceController.cancel();
    renderChatPanel();
    if (cleanupRetry) {
      const cleaned = await cancellation;
      if (!cleaned) setNotice("Voice cleanup needs confirmation. Voice input remains blocked.", true);
      else voiceModelInstallMessage = "";
    } else {
      await cancellation;
    }
    renderChatPanel();
  });
});
chatVoiceInsertButton.addEventListener("click", () => {
  if (!localVoiceController?.insertTranscript()) {
    setNotice("Transcript not inserted. Check the current selection and composer length, then try again.", true);
  }
  renderChatPanel();
});
chatVoiceDiscardButton.addEventListener("click", () => {
  localVoiceController?.discardReview();
  renderChatPanel();
});
chatPanel.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || !localVoiceController?.sendBlocked) return;
  event.preventDefault();
  void localVoiceController.cancel();
});
function handleChatMessageKeydown(event: KeyboardEvent): void {
  if (event.isComposing || chatImeComposing || event.keyCode === 229) {
    return;
  }
  if (handleChatMentionKeydown(event)) {
    return;
  }
  if (handleChatSlashKeydown(event)) {
    return;
  }
  if (event.key !== "Enter") {
    return;
  }
  if (event.repeat) {
    event.preventDefault();
    return;
  }
  if (event.ctrlKey) {
    event.preventDefault();
    const start = chatMessageInput.selectionStart;
    const end = chatMessageInput.selectionEnd;
    chatMessageInput.setRangeText("\n", start, end, "end");
    chatMessageInput.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if (event.shiftKey || event.altKey || event.metaKey) {
    return;
  }
  event.preventDefault();
  run(() => sendCurrentChatRequest("keyboard"));
}
chatMessageInput.addEventListener("keydown", handleChatMessageKeydown);
chatCommandClearOption.addEventListener("mousedown", (event) => event.preventDefault());
chatCommandClearOption.addEventListener("click", () => acceptChatCommandSuggestion());
chatEditionSelect.addEventListener("change", () => {
  chatSelectedEditionId = chatEditionSelect.value;
  chatSessionScopeOverride = null;
  if (chatState) {
    chatState.selectedEditionId = chatSelectedEditionId || null;
  }
  chatContextMenu.hidden = true;
  chatContextButton.setAttribute("aria-expanded", "false");
  openCanvas("edition", chatSelectedEditionId, undefined, undefined, "chat-edition");
  renderChatPanel();
});
function selectComposerModel(value: string): void {
  chatModelSelect.value = value;
  chatModelSelect.dispatchEvent(new Event("change"));
}
function selectComposerEffort(value: string): void {
  chatEffortSelect.value = value;
  chatEffortSelect.dispatchEvent(new Event("change"));
}
async function saveChatModelPreference(): Promise<boolean> {
  const generation = ++chatModelSaveGeneration;
  const preference = { modelId: selectedModelId, reasoningEffort: selectedReasoningEffort };
  try {
    await window.demoCreator.setChatModelPreference(preference.modelId, preference.reasoningEffort);
    if (generation === chatModelSaveGeneration) savedChatModelPreference = preference;
    return true;
  } catch {
    if (generation === chatModelSaveGeneration) {
      setNotice("Your model choice applies now, but Demo Creator could not save it.", true);
    }
    return false;
  }
}
function queueChatModelPreferenceSave(): void {
  const pending = saveChatModelPreference();
  chatModelSavePromise = pending;
  void pending.then(() => {
    if (!closeRequestActive && chatModelSavePromise === pending) chatModelSavePromise = undefined;
  });
}
chatModelSelect.addEventListener("change", () => {
  selectedModelId = chatModelSelect.value;
  selectedReasoningEffort = "";
  chatModelSelectionExplicit = true;
  directorPreparedSend = null;
  renderChatPanel();
  if (isDirectorChatComposer()) renderContent();
  queueChatModelPreferenceSave();
});
chatModeSelect.addEventListener("change", () => {
  renderChatPanel();
});
chatEffortSelect.addEventListener("change", () => {
  selectedReasoningEffort = chatEffortSelect.value;
  chatModelSelectionExplicit = true;
  directorPreparedSend = null;
  renderChatPanel();
  if (isDirectorChatComposer()) renderContent();
  queueChatModelPreferenceSave();
});
mustGet<HTMLButtonElement>("#chat-references-action").addEventListener("click", () => {
  chatContextMenu.hidden = true;
  openCanvas("references");
});
mustGet<HTMLButtonElement>("#chat-mention-action").addEventListener("click", () => {
  chatContextMenu.hidden = true;
  chatMessageInput.focus();
  chatMessageInput.setRangeText("@", chatMessageInput.selectionStart, chatMessageInput.selectionEnd, "end");
  chatMessageInput.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "@" }));
});
chatContextButton.addEventListener("click", () => {
  chatContextMenu.hidden = !chatContextMenu.hidden;
  chatContextButton.setAttribute("aria-expanded", String(!chatContextMenu.hidden));
  if (!chatContextMenu.hidden) {
    positionChatContextMenu();
    mustGet<HTMLButtonElement>("#chat-mention-action").focus();
  }
});
window.addEventListener("resize", () => {
  if (!chatContextMenu.hidden) {
    positionChatContextMenu();
  }
});
chatContextMenu.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    chatContextMenu.hidden = true;
    chatContextButton.setAttribute("aria-expanded", "false");
    chatContextButton.focus();
  }
});
chatMentionPicker.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeMentionPicker(true);
  }
});
document.addEventListener("pointerdown", (event) => {
  if (!chatContextMenu.hidden &&
      event.target instanceof Node &&
      !chatContextMenu.contains(event.target) &&
      !chatContextButton.contains(event.target)) {
    chatContextMenu.hidden = true;
    chatContextButton.setAttribute("aria-expanded", "false");
  }
});
document.addEventListener("pointerdown", (event) => {
  if (!chatMentionPicker.hidden &&
      event.target instanceof Node &&
      !chatMentionPicker.contains(event.target) &&
      !chatMessageInput.contains(event.target)) {
    closeMentionPicker(false);
  }
});
mustGet<HTMLButtonElement>("#collapse-canvas").addEventListener("click", () =>
  setPanelCollapsed("canvas", true));
mustGet<HTMLButtonElement>("#collapse-chat").addEventListener("click", () =>
  setPanelCollapsed("chat", true));
document.addEventListener("focusin", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement) || /^(collapse|maximize|show)-/.test(target.id)) {
    return;
  }
  const panel = sidebar.contains(target) ? "projects"
    : canvasHost.contains(target) ? "canvas"
    : chatPanel.contains(target) ? "chat" : undefined;
  if (panel) {
    panelFocus.set(panel, target);
  }
});
mustGet<HTMLButtonElement>("#maximize-canvas").addEventListener("click", () =>
  togglePanelMaximized("canvas"));
mustGet<HTMLButtonElement>("#maximize-chat").addEventListener("click", () =>
  togglePanelMaximized("chat"));
mustGet<HTMLButtonElement>("#toggle-sidebar").addEventListener("click", () =>
  toggleSidebar());
mustGet<HTMLButtonElement>("#workspace-back").addEventListener("click", () => run(async () => {
  const previous = directorHistory.pop();
  if (!previous) return;
  await selectDirectorDestination(previous.destination, false);
}));
sidebar.addEventListener("keydown", (event) => {
  if (!projectsPanelCollapsed) return;
  const target = event.target as HTMLElement;
  const flyout = target.closest<HTMLElement>(".sidebar-pack-list, .sidebar-project-list");
  if (event.key === "Escape" && flyout) {
    event.preventDefault();
    closeSidebarFlyout(flyout);
    document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(flyout.id)}"]`)?.focus();
    return;
  }
  if (event.key === "ArrowRight") {
    const trigger = target.closest<HTMLElement>(
      "#toggle-packs-section, #toggle-projects-section",
    );
    if (!trigger) return;
    event.preventDefault();
    const flyoutId = trigger.getAttribute("aria-controls");
    const panel = flyoutId ? document.getElementById(flyoutId) : null;
    if (panel) {
      panel.hidden = false;
      panel.classList.add("flyout-open");
      trigger.setAttribute("aria-expanded", "true");
      void setRendererOverlayOpen(trigger, true);
      panel.querySelector<HTMLElement>("button")?.focus();
    }
  }
});
sidebar.addEventListener("focusin", (event) => {
  if (!projectsPanelCollapsed) return;
  const target = event.target as HTMLElement;
  if (target.matches("#toggle-packs-section, #toggle-projects-section")) {
    const flyout = target.getAttribute("aria-controls");
    const panel = flyout ? document.getElementById(flyout) : null;
    if (panel) {
      panel.hidden = false;
      panel.classList.add("flyout-open");
      target.setAttribute("aria-expanded", "true");
      void setRendererOverlayOpen(target, true);
    }
  }
});
sidebar.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const link = target.closest<HTMLElement>(
    ".sidebar-pack-list button, .sidebar-project-list button, .sidebar-director-link",
  );
  if (!link || !projectsPanelCollapsed) return;
  for (const flyout of Array.from(sidebar.querySelectorAll<HTMLElement>(".flyout-open"))) {
    closeSidebarFlyout(flyout);
  }
});
window.demoCreator.onDirectorInvalidated(() => {
  void refreshDirectorProjection();
  void refreshLibraryConversationItems();
  void refreshDirectorDecisions();
  if (directorDestination === "task-board") void refreshDirectorBoard();
});
window.demoCreator.onDirectorTimelineChanged?.((snapshot) => {
  const terminalChanged = directorTimelineTerminalChanged(directorTimeline, snapshot);
  directorTimeline = snapshot;
  if (terminalChanged) void refreshCopilotUsage(true);
  if (isHomeDestination() && directorDestination === "chief-director") renderContent();
});
window.demoCreator.onDirectorWorkersChanged?.((snapshot) => {
  directorWorkers = snapshot;
  if (isHomeDestination() && directorDestination === "chief-director") renderContent();
});
void window.demoCreator.loadDirectorTimeline?.().then((snapshot) => {
  directorTimeline = snapshot;
  if (isHomeDestination() && directorDestination === "chief-director") renderContent();
});
void window.demoCreator.loadDirectorWorkers?.().then((snapshot) => {
  directorWorkers = snapshot;
  if (isHomeDestination() && directorDestination === "chief-director") renderContent();
});
window.demoCreator.onDirectorDecisionsChanged?.(() => {
  void refreshDirectorDecisions();
});

void directorCreation.restore().then(() => {
  if (directorDestination === "chief-director" && isHomeDestination()) renderContent();
}).catch((error: unknown) => {
  directorSendError = rendererErrorText(error, "Saved creation attempts could not be restored.");
  if (directorDestination === "chief-director" && isHomeDestination()) renderContent();
});
void refreshDirectorDecisions();
mustGet<HTMLButtonElement>("#show-canvas").addEventListener("click", () =>
  setPanelCollapsed("canvas", false));
mustGet<HTMLButtonElement>("#show-chat").addEventListener("click", () =>
  setPanelCollapsed("chat", false));
canvasTabs.addEventListener("keydown", handleEditionCanvasTabKeydown);
document.addEventListener("keydown", handlePackReferenceBackKeydown);
configurePanelSplitter(projectsSplitter, "projects");
configurePanelSplitter(chatSplitter, "chat");
window.addEventListener("resize", syncPanelLayout);
window.demoCreator.onProjectAutosaveState(receiveAutosaveState);
window.demoCreator.onSdkCanvasNavigation(receiveSdkCanvasNavigation);
window.demoCreator.onSdkCanvasStatus(receiveSdkCanvasStatus);
window.demoCreator.onSdkSessionEvent(receiveSdkSessionEvent);
window.demoCreator.onConversationRecordsChanged(() => {
  void refreshConversationRecords();
});
window.demoCreator.onWelcomeChatRequestStarted(receiveWelcomeChatRequestStarted);

function receiveWelcomeChatRequestStarted(request: WelcomeChatRequestStarted): void {
  const active = activeWelcomeRequest;
  if (!active || active.contextId !== request.contextId) return;
  active.requestId = request.requestId;
  if (active.generation !== welcomeRequestGeneration || welcomeStopping ||
      !welcomeRequestActive) {
    cancelActiveWelcomeRequest();
    return;
  }
  const node = document.createElement("article");
  const body = document.createElement("div");
  body.className = "chat-message-body";
  welcomeChatStream = {
    requestId: request.requestId,
    contextId: request.contextId,
    generation: active.generation,
    sequence: 0,
    text: "",
    terminal: false,
    node,
    body,
    widget: null,
    activity: {
      ...createPackChatActivityState(request.requestId, {
        kind: "demo-welcome",
        contextId: request.contextId,
      }),
      agent: "Demo",
    },
  };
  chatRequestStatus.textContent = "Sending setup request";
  renderChatHistory();
}
window.demoCreator.onChatStream((event) => {
  receiveWelcomeChatStream(event);
});

function receiveWelcomeChatStream(event: ChatStreamEvent): void {
  if (event.agent !== "Demo" || event.binding.kind !== "demo-welcome" ||
      !welcomeChatStream || welcomeChatStream.requestId !== event.requestId ||
      welcomeChatStream.contextId !== event.binding.contextId ||
      welcomeChatStream.generation !== welcomeRequestGeneration ||
      welcomeStopping || !welcomeRequestActive ||
      welcomeChatStream.terminal || event.sequence <= welcomeChatStream.sequence) return;
  const next = applyPackChatActivityEvent(welcomeChatStream.activity, event);
  if (next === welcomeChatStream.activity) return;
  welcomeChatStream.sequence = event.sequence;
  welcomeChatStream.activity = next;
  if (event.type === "delta") {
    welcomeChatStream.text = (welcomeChatStream.text + event.delta).slice(0, 16_384);
  } else if (event.type === "complete") {
    welcomeChatStream.text = event.message;
    welcomeChatStream.terminal = true;
    chatRequestStatus.textContent = "Response complete";
  } else if (event.type === "error" || event.type === "cancelled") {
    welcomeChatStream.terminal = true;
    chatRequestStatus.textContent = event.type === "cancelled"
      ? "Response stopped" : "Response failed";
  }
  updateWelcomeChatStreamNode();
}
window.addEventListener("blur", () => {
  if (voiceShortcutHeld) {
    voiceShortcutHeld = false;
    runVoiceShortcutAction(voiceShortcutAction(true, false, localVoiceController?.state.phase ?? "idle"));
  }
  if (project && isDirty() && !isWorkspaceBusy()) void flushProjectEdits().catch(() => updateHeader());
});
document.addEventListener("keydown", event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable=true], [role=textbox]")) return;
  event.preventDefault();
  const direction = key === "y" || event.shiftKey ? "redo" : "undo";
  if (direction === "undo" ? projectAutosaveState.canUndo : projectAutosaveState.canRedo) {
    run(() => changeProjectHistory(direction));
  }
});
retryChatStateButton.addEventListener("click", () => run(async () => {
  if (isHomeDestination()) {
    if (await persistWelcomeChatState()) {
      setChatStateMessage("Welcome Chat saved.");
      setNotice("Welcome Chat saved.");
      renderChatPanel();
    }
    return;
  }
  if (chatMetadataRestoreFailure) {
    const notice = await loadChatState();
    if (!chatMetadataRestoreFailure) {
      setChatStateMessage(notice || "Chat history loaded.");
      setNotice(notice || "Chat history loaded.");
    }
    renderChatPanel();
    return;
  }
  if (await persistChatState()) {
    setChatStateMessage("Chat and canvas state saved.");
    setNotice("Chat and canvas state saved.");
  }
}));
previewDialog.addEventListener("cancel", () => { previewDialogGeneration++; });
mustGet<HTMLButtonElement>("#close-preview").addEventListener("click", closePreviewDialog);
mustGet<HTMLButtonElement>("#window-minimize").addEventListener("click", () =>
  run(() => window.demoCreator.minimizeWindow()));
mustGet<HTMLButtonElement>("#window-maximize").addEventListener("click", () =>
  run(() => window.demoCreator.toggleMaximizeWindow()));
mustGet<HTMLButtonElement>("#window-close").addEventListener("click", () =>
  run(() => window.demoCreator.requestWindowClose()));
window.demoCreator.onWindowStateChanged(({ maximized }) => updateWindowMaximized(maximized));
window.demoCreator.onWindowCloseRequested(() => void handleWindowCloseRequest());
void window.demoCreator.getWindowState()
  .then(({ maximized }) => updateWindowMaximized(maximized))
  .catch((error: unknown) => setNotice(rendererErrorText(error), true));

void initializeRequestDiagnosticsSetting();
welcomeChatLoadPromise = Promise.resolve();
homeSelected = true;
directorDestination = "chief-director";
render();
void refreshDirectorProjection();
void refreshLocalVoiceSetupStatus();
void refreshRecentProjects();
void refreshLibraryConversationItems();
void refreshConversationRecords();
void run(checkCopilot);

async function initializeRequestDiagnosticsSetting(): Promise<void> {
  const field = fluentCheckbox("Show request diagnostics", false);
  mustGet<HTMLElement>("#settings-request-diagnostics-control").append(field);
  const checkbox = field.querySelector<HTMLInputElement>("input")!;
  const status = mustGet<HTMLElement>("#settings-request-diagnostics-status");
  checkbox.disabled = true;
  try {
    showRequestDiagnostics = await window.demoCreator.getRequestDiagnostics();
    checkbox.checked = showRequestDiagnostics;
    renderChatPreview();
  } catch {
    status.textContent = "Request diagnostics settings could not be loaded.";
  } finally {
    checkbox.disabled = false;
  }
  checkbox.addEventListener("change", () => { void saveRequestDiagnosticsSetting(checkbox, status); });
}

async function saveRequestDiagnosticsSetting(checkbox: HTMLInputElement, status: HTMLElement): Promise<void> {
  const previous = showRequestDiagnostics;
  const restoreFocus = document.activeElement === checkbox;
  showRequestDiagnostics = checkbox.checked;
  checkbox.disabled = true;
  status.textContent = "";
  renderChatPreview();
  try {
    await window.demoCreator.setRequestDiagnostics(showRequestDiagnostics);
  } catch {
    showRequestDiagnostics = previous;
    checkbox.checked = previous;
    status.textContent = "Request diagnostics settings could not be saved. Try again.";
    renderChatPreview();
  } finally {
    checkbox.disabled = false;
    if (restoreFocus && document.activeElement === document.body) checkbox.focus();
  }
}

function imageCapabilityDescription(model?: ModelChoice): string[] {
  if (!model) return [];
  const vision = model.vision;
  const support = vision?.support === "supported" ? "Supported"
    : vision?.support === "unsupported" ? "Not supported"
    : vision?.support === "malformed" ? "Invalid Copilot metadata"
    : "Not reported";
  if (!vision) {
    return [
      `Vision support: ${support}.`,
      "Image media types: Not reported.",
      "Image count limit: Not reported.",
      "Image size limit: Not reported."
    ];
  }
  return [
    `Vision support: ${support}.`,
    ...(vision.limitsMalformed
      ? ["Image limits: Invalid Copilot metadata."]
      : [
          `Image media types: ${vision.mediaTypes === undefined
            ? "Not reported"
            : vision.mediaTypes.length ? vision.mediaTypes.join(", ") : "None (reported)"}.`,
          `Image count limit: ${vision.maxImages === undefined ? "Not reported" : vision.maxImages}.`,
          `Image size limit: ${vision.maxPromptImageSize === undefined
            ? "Not reported"
            : `${vision.maxPromptImageSize} (unit unknown)`}.`
        ])
  ];
}
