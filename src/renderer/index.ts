import { planFingerprint, resetReviewState, type DraftComparison } from "../shared/drafts.js";
import {
  createFluentDropdown,
  fluentBadge,
  fluentBadgeElement,
  fluentButton,
  fluentCheckbox,
  fluentCopilotIcon,
  fluentCopilotIconElement,
  fluentDialogFromElement,
  fluentField,
  fluentIcon,
  fluentIconContainerElement,
  fluentIconElement,
  fluentInput,
  updateFluentButton,
  fluentText,
  fluentTextElement,
  fluentTextarea,
  installFluentProvider,
  type FluentDropdownElement,
  type FluentDialogElement,
  type FluentIconName
} from "./fluent.js";
import type { A2UIChatAction } from "../shared/a2ui.js";
import {
  defaultChatUiState,
  validateCanvasState,
  type CanvasContext,
  type ChatBatchCandidate,
  type ChatBatchRequestDetails,
  type ChatCandidate,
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
  type PlannedAction,
  type Story
} from "../shared/model.js";
import type {
  ProjectDeletePlan,
  ProjectDeleteResult,
  PrepareProjectDeleteResult,
  ProjectMigrationResult,
  PrepareProjectMigrationResult,
  ProjectSettingsState
} from "../shared/project-ipc.js";
import { validateReviewedPlan } from "../shared/validation.js";
import type {
  OpenProjectResponse,
  ProjectSnapshot,
  RecentProject,
  RecentProjectsResult,
  ModelChoice
} from "../shared/ipc.js";

type View =
  | { kind: "project" }
  | { kind: "references" }
  | { kind: "edition"; id: string };

const root = document.querySelector<HTMLElement>("#app");
if (!root) {
  throw new Error("The app view could not be loaded.");
}

root.innerHTML = `
  <div class="app-shell">
    <header class="app-topbar" aria-label="Demo Creator window">
      <div class="titlebar-drag-region topbar-brand">
        <a class="brand" href="#" aria-label="Demo Creator home">
          <span class="brand-mark" aria-hidden="true">D</span>
          <span>Demo Creator</span>
        </a>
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
            <span id="project-label" class="visually-hidden">No project open</span>
            <span id="save-state" class="save-state"></span>
            <span id="notice" class="notice" role="status" aria-live="polite"></span>
          </div>
          <div class="workspace-command-actions" role="group" aria-label="Workspace controls">
            <div class="panel-reopen-controls" role="group" aria-label="Show panels">
              <button id="show-projects" class="button icon-button panel-toggle-button" type="button" aria-label="Show Projects panel" title="Show Projects panel" aria-controls="sidebar" aria-expanded="false" hidden></button>
              <button id="show-canvas" class="button icon-button panel-toggle-button" type="button" aria-label="Show canvas panel" title="Show canvas panel" aria-controls="canvas-host" aria-expanded="false" hidden></button>
              <button id="show-chat" class="button icon-button panel-toggle-button" type="button" aria-label="Show Chat panel" title="Show Chat panel" aria-controls="chat-panel" aria-expanded="false" hidden></button>
            </div>
            <button id="open-project-button" class="button" type="button" aria-label="Open project" title="Open project">Open</button>
            <button id="reload-project-button" class="button button-quiet icon-button hidden" type="button" aria-label="Reload project" title="Reload project">Reload</button>
            <button id="save-project-button" class="button button-primary" type="button" disabled>Save</button>
          </div>
        </div>
        <div class="workspace-body">
          <section id="canvas-host" class="canvas-host" aria-label="Project canvases">
            <div id="canvas-tabs" class="canvas-tabs" role="tablist" aria-label="Edition views"></div>
            <header id="canvas-header" class="canvas-header">
              <h2 id="canvas-title">Project details</h2>
              <div class="canvas-header-actions">
                <button id="collapse-canvas" class="text-button icon-button panel-collapse-button panel-toggle-button" type="button" aria-label="Collapse canvas panel" title="Collapse canvas panel" aria-controls="canvas-host" aria-expanded="true"></button>
                <button id="close-canvas" class="text-button icon-button" type="button" aria-label="Close editor" title="Close editor"></button>
              </div>
            </header>
            <section id="content" class="content"></section>
          </section>
          <div
            id="chat-splitter"
            class="panel-splitter panel-splitter-chat"
            role="separator"
            tabindex="0"
            aria-label="Resize Chat panel"
            aria-orientation="vertical"
            aria-valuemin="280"
            aria-valuemax="480"
            aria-valuenow="400"
          ></div>
          <aside id="chat-panel" class="chat-panel" aria-label="Chat">
            <header class="chat-header">
              <h2>Chat</h2>
              <div class="chat-header-actions">
                <button id="collapse-chat" class="button icon-button panel-collapse-button" type="button" aria-label="Collapse Chat panel" title="Collapse Chat panel" aria-controls="chat-panel" aria-expanded="true"></button>
                <button
                  id="chat-connection-status"
                  class="chat-connection-status"
                  type="button"
                  aria-label="Copilot status: Not checked. Open Settings to check."
                  aria-haspopup="dialog"
                  aria-controls="settings-dialog"
                  title="Copilot status has not been checked. Select to open Settings."
                ></button>
              </div>
            </header>
            <div id="chat-history" class="chat-history" role="log" aria-live="polite" aria-relevant="additions text"></div>
            <div id="chat-live-card" class="chat-live-card" hidden></div>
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
                <div id="chat-mention-tokens" class="chat-mention-tokens" role="list" aria-label="Selected mentions"></div>
                <label class="field" for="chat-message">
                  <span class="visually-hidden">Describe the story change</span>
                  <textarea id="chat-message" name="message" rows="2" maxlength="12000" placeholder="Describe the story change…" required></textarea>
                </label>
                <div id="chat-mention-picker" class="chat-mention-picker" role="dialog" aria-label="Insert an edition or Reference mention" hidden>
                  <p class="chat-mention-picker-title">Mention an edition or Reference</p>
                  <div id="chat-mention-control"></div>
                </div>
                <div class="chat-composer-toolbar" role="group" aria-label="Message controls">
                  <div class="chat-context-picker">
                    <button id="chat-context-button" class="button button-quiet icon-button" type="button" aria-label="Choose context" title="Choose context"></button>
                    <div id="chat-context-menu" class="chat-context-menu" role="dialog" aria-label="Message context" hidden>
                      <p id="chat-context-menu-summary"></p>
                      <label class="field" for="chat-edition">
                        <span>Target edition</span>
                        <select id="chat-edition"></select>
                      </label>
                    </div>
                  </div>
                  <label class="chat-toolbar-control chat-mode-control" for="chat-mode"><span class="visually-hidden">Mode</span><select id="chat-mode">
                    <option value="interactive">Interactive</option>
                    <option value="plan" disabled>Plan — unavailable: Plan mode does not produce a reviewable candidate</option>
                    <option value="autopilot" disabled>Autopilot — Not available: multi-step execution is not implemented</option>
                  </select></label>
                  <label class="chat-toolbar-control chat-model-control" for="chat-model"><span class="visually-hidden">Copilot model</span><select id="chat-model"></select></label>
                  <label id="chat-effort-field" class="chat-toolbar-control chat-effort-control" for="chat-effort"><span class="visually-hidden">Reasoning effort</span><select id="chat-effort"></select></label>
                  <button id="chat-microphone" class="button button-quiet icon-button" type="button" aria-label="Local voice input is not set up" title="Local voice input is not set up" disabled>Mic</button>
                  <button id="chat-send" class="button button-primary chat-send-button" type="submit" aria-label="Send message" title="Send message">Send</button>
                </div>
              </div>
              <p id="chat-state-status" class="chat-state-status" role="status" aria-live="polite"></p>
              <button id="retry-chat-state" class="text-button hidden" type="button">Retry saving chat and canvas state</button>
            </form>
          </aside>
        </div>
      </div>
    </div>
  </div>
  <dialog id="settings-dialog" class="dialog settings-dialog" aria-labelledby="settings-title">
    <div class="settings-layout">
      <nav class="settings-nav" aria-label="Settings sections">
        <p class="settings-nav-heading">Settings</p>
        <label class="settings-search" for="settings-search">
          <span id="settings-search-icon" aria-hidden="true"></span>
          <span class="visually-hidden">Search settings</span>
          <input id="settings-search" type="search" aria-label="Search settings" placeholder="Search settings…" autocomplete="off">
        </label>
        <div id="settings-category-copilot" class="settings-nav-item nav-item active" role="button" tabindex="0" aria-current="page">
          <span id="settings-category-icon" class="nav-icon" aria-hidden="true"></span>
          <span class="nav-label">Copilot</span>
        </div>
        <p id="settings-projects-heading" class="settings-nav-heading">Projects</p>
        <div id="settings-project-list" class="settings-project-list" role="list"></div>
      </nav>
      <section class="settings-panel" aria-labelledby="settings-title">
        <header class="settings-header">
          <h2 id="settings-title">Copilot</h2>
        </header>
        <div class="settings-content">
          <section id="settings-copilot-results" class="settings-results" aria-label="Copilot settings">
            <p class="settings-section-description">Check your stored Copilot sign-in and available models.</p>
            <div class="settings-connection-row">
            <div class="settings-connection-copy">
              <h3 id="settings-copilot-title">GitHub Copilot</h3>
              <p>Uses your stored user sign-in. This check does not send project data.</p>
              <p id="copilot-status" class="settings-status" role="status" aria-live="polite">Not checked.</p>
            </div>
            <button id="check-copilot-button" class="button button-quiet" type="button">Check Copilot</button>
            </div>
          </section>
          <section id="settings-project-results" class="settings-results" aria-label="Project settings" hidden>
            <p id="settings-project-path" class="settings-project-path"></p>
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
        <span class="eyebrow">New project</span>
        <h2 id="new-project-title">Set up your project</h2>
        <p>Start with a clear name and a description of the demo you want to create.</p>
      </div>
      <label class="field">
        <span>Project name</span>
        <input id="new-project-name" name="name" required maxlength="120" autocomplete="off">
      </label>
      <label class="field">
        <span>Project description</span>
        <textarea id="new-project-description" name="description" rows="5" required maxlength="12000"></textarea>
        <small>This description is the only project data sent if you choose to generate a draft.</small>
      </label>
      <div class="dialog-actions">
        <button id="cancel-new-project" class="button button-quiet" type="button">Cancel</button>
        <button class="button button-primary" type="submit">Choose folder</button>
      </div>
    </form>
  </dialog>
  <dialog id="close-dialog" class="dialog" aria-labelledby="close-project-title">
    <div class="dialog-heading">
      <h2 id="close-project-title">Save your changes?</h2>
      <p id="close-description">Your project has unsaved changes.</p>
    </div>
    <p id="close-error" class="error-text" role="alert"></p>
    <div class="dialog-actions">
      <button id="cancel-close" class="button button-quiet" type="button">Cancel</button>
      <button id="discard-and-close" class="button button-quiet" type="button">Discard</button>
      <button id="save-and-close" class="button button-primary" type="button">Save</button>
    </div>
  </dialog>
  <dialog id="consent-dialog" class="dialog dialog-wide" aria-labelledby="consent-title">
    <div class="dialog-heading">
      <span class="eyebrow">Copilot draft</span>
      <h2 id="consent-title">Review what will be sent</h2>
      <p>The selected model will receive the project description below, fixed app instructions, and the M1 output schema. It will not receive project or edition names, references, file paths, or media.</p>
    </div>
    <blockquote id="consent-description" class="consent-description"></blockquote>
    <div class="dialog-actions">
      <button id="cancel-generation" class="button button-quiet" type="button">Cancel</button>
      <button id="confirm-generation" class="button button-primary" type="button">Send description and generate draft</button>
    </div>
  </dialog>
  <dialog id="chat-dirty-dialog" class="dialog" aria-labelledby="chat-dirty-title">
    <div class="dialog-heading">
      <h2 id="chat-dirty-title">Save before chat?</h2>
      <p>Chat uses the saved story. Save your project edits before you review the message, or cancel.</p>
    </div>
    <div class="dialog-actions">
      <button id="cancel-chat-save" class="button button-quiet" type="button">Cancel</button>
      <button id="save-chat-continue" class="button button-primary" type="button">Save and continue</button>
    </div>
  </dialog>
  <dialog id="preview-dialog" class="dialog preview-dialog" aria-labelledby="preview-title">
    <div class="dialog-heading">
      <span class="eyebrow">Reference preview</span>
      <h2 id="preview-title">Saved media</h2>
    </div>
    <div id="preview-content" class="preview-content"></div>
    <p id="preview-error" class="error-text" role="alert"></p>
    <div class="dialog-actions">
      <button id="close-preview" class="button button-primary" type="button">Close</button>
    </div>
  </dialog>
`;

installFluentProvider(root);
upgradeStaticControls(document.body);
for (const [id, iconName, className] of [
  ["settings-search-icon", "search", "settings-search-icon"],
  ["settings-category-icon", "settings", "nav-icon"]
] as const) {
  const slot = mustGet<HTMLElement>(`#${id}`);
  const icon = fluentIcon(iconName, className);
  icon.id = id;
  slot.replaceWith(icon);
}

const sidebar = mustGet<HTMLElement>("#sidebar");
const workspace = mustGet<HTMLElement>("#workspace");
const workspaceBody = mustGet<HTMLElement>(".workspace-body");
const canvasHost = mustGet<HTMLElement>("#canvas-host");
const content = mustGet<HTMLElement>("#content");
const chatPanel = mustGet<HTMLElement>("#chat-panel");
const projectsSplitter = mustGet<HTMLElement>("#projects-splitter");
const chatSplitter = mustGet<HTMLElement>("#chat-splitter");
const projectLabel = mustGet<HTMLElement>("#project-label");
const saveState = mustGet<HTMLElement>("#save-state");
const notice = mustGet<HTMLElement>("#notice");
const saveButton = mustGet<HTMLButtonElement>("#save-project-button");
const reloadButton = mustGet<HTMLButtonElement>("#reload-project-button");
const settingsDialog = mustGet<FluentDialogElement>("#settings-dialog");
const settingsSearchInput = mustGet<HTMLInputElement>("#settings-search");
const settingsCategory = mustGet<HTMLElement>("#settings-category-copilot");
const settingsProjectsHeading = mustGet<HTMLElement>("#settings-projects-heading");
const settingsProjectList = mustGet<HTMLElement>("#settings-project-list");
const settingsTitle = mustGet<HTMLElement>("#settings-title");
const settingsCopilotResults = mustGet<HTMLElement>("#settings-copilot-results");
const settingsProjectResults = mustGet<HTMLElement>("#settings-project-results");
const settingsProjectPath = mustGet<HTMLElement>("#settings-project-path");
const settingsProjectControls = mustGet<HTMLElement>("#settings-project-controls");
const settingsSearchNoResults = mustGet<HTMLElement>("#settings-search-no-results");
const copilotStatus = mustGet<HTMLElement>("#copilot-status");
const checkCopilotButton = mustGet<HTMLButtonElement>("#check-copilot-button");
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
const closeDialog = mustGet<FluentDialogElement>("#close-dialog");
const closeTitle = mustGet<HTMLElement>("#close-project-title");
const closeDescription = mustGet<HTMLElement>("#close-description");
const closeError = mustGet<HTMLElement>("#close-error");
const saveAndCloseButton = mustGet<HTMLButtonElement>("#save-and-close");
const discardAndCloseButton = mustGet<HTMLButtonElement>("#discard-and-close");
const consentDialog = mustGet<FluentDialogElement>("#consent-dialog");
const previewDialog = mustGet<FluentDialogElement>("#preview-dialog");
const previewContent = mustGet<HTMLElement>("#preview-content");
const previewError = mustGet<HTMLElement>("#preview-error");
const canvasTabs = mustGet<HTMLElement>("#canvas-tabs");
const canvasTitle = mustGet<HTMLElement>("#canvas-title");
const chatHistory = mustGet<HTMLElement>("#chat-history");
const chatLiveCard = mustGet<HTMLElement>("#chat-live-card");
const chatPreview = mustGet<HTMLElement>("#chat-preview");
const chatDirtyDialog = mustGet<FluentDialogElement>("#chat-dirty-dialog");
const chatStateStatus = mustGet<HTMLElement>("#chat-state-status");
const retryChatStateButton = mustGet<HTMLButtonElement>("#retry-chat-state");
const chatMessageInput = mustGet<HTMLTextAreaElement>("#chat-message");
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
const chatContextMenu = mustGet<HTMLElement>("#chat-context-menu");
const chatContextButton = mustGet<HTMLButtonElement>("#chat-context-button");
const chatMentionPicker = mustGet<HTMLElement>("#chat-mention-picker");
const chatMentionTokensContainer = mustGet<HTMLElement>("#chat-mention-tokens");
const chatScopeDisclosure = mustGet<HTMLElement>("#chat-scope-disclosure");
const chatMentionSelect = createFluentDropdown(
  [],
  "",
  insertChatMention,
  "Choose an edition or Reference to mention",
  true
);
mustGet<HTMLElement>("#chat-mention-control").append(chatMentionSelect);
const chatContextSummary = mustGet<HTMLElement>("#chat-context-summary");
const chatContextEdition = fluentBadge(
  "No edition selected",
  "subtle",
  "chat-context-chip chat-context-edition-chip"
);
const chatContextPayload = fluentBadge("Message only", "subtle", "chat-context-chip");
const chatContextResources = fluentBadge("No resources", "subtle", "chat-context-chip");
chatContextSummary.append(chatContextEdition, chatContextPayload, chatContextResources);

let project: DemoProject | null = null;
let savedProject: DemoProject | null = null;
let activeProjectFilePath: string | null = null;
let savedFingerprint = "";
let version = "";
let view: View = { kind: "project" };
let projectTreeExpanded = true;
let candidate: DraftComparison | null = null;
let copilotReady = false;
let copilotStatusMessage = "Not checked.";
let copilotStatusIsError = false;
let checkingCopilot = false;
let modelChoices: ModelChoice[] = [];
let selectedModelId = "";
let selectedReasoningEffort = "";
let projectConflict = false;
let generating = false;
let saving = false;
let activeSave: Promise<unknown> | null = null;
let closeRequestActive = false;
let chatState: ChatUiState | null = null;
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
let chatRequestDispatched = false;
let metadataNeedsRetry = false;
let metadataSaveQueue: Promise<void> = Promise.resolve();
let canvasReturnFocusId = "";
const canvasOpeners = new Map<string, string>();
let chatSelectedEditionId = "";
type EditionCanvasPane = "editor" | "changes";
type ChatMention =
  | { kind: "edition"; editionId: string; label: string; start: number; end: number }
  | { kind: "reference"; referenceId: string; label: string; start: number; end: number };
const editionCanvasPanes = new Map<string, EditionCanvasPane>();
const chatMentions: ChatMention[] = [];
let mentionInsertionRange: { start: number; end: number } | null = null;
let changesFilter = "";
let projectsPanelCollapsed = false;
let canvasPanelCollapsed = false;
let chatPanelCollapsed = false;
let projectsPanelWidth = 220;
let projectsPanelHeight = 112;
let chatPanelWidth = 400;
let chatPanelHeight = 320;
let recentProjects: RecentProject[] = [];
let recentProjectsLoading = true;
let recentProjectsError: string | null = null;
let settingsProjectFilePath: string | null = null;
let settingsProjectState: ProjectSettingsState | null = null;
let settingsProjectError = "";
let settingsWorkBusy = false;
let settingsSearchQuery = "";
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
    "reload-project-button": "sync",
    "window-minimize": "subtract",
    "window-maximize": "maximize",
    "window-close": "dismiss",
    "close-settings": "dismiss",
    "chat-context-button": "more",
    "chat-microphone": "microphone",
    "chat-send": "send",
    "collapse-projects": "panel-left-contract",
    "collapse-canvas": "panel-left-contract",
    "close-canvas": "dismiss",
    "collapse-chat": "panel-right-contract",
    "show-projects": "panel-left-expand",
    "show-canvas": "panel-left-expand",
    "show-chat": "panel-right-expand"
  };
  for (const original of buttons) {
    if (!original.isConnected) {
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
      original.id === "open-project-button";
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

function setNotice(text: string, isError = false): void {
  notice.textContent = text;
  notice.classList.toggle("notice-error", isError);
}

function updateHeader(): void {
  projectLabel.textContent = project?.name ?? "No project open";
  saveState.textContent = project
    ? isDirty() ? "Unsaved changes" : "All changes saved"
    : "";
  saveState.classList.toggle("save-state-dirty", isDirty());
  const workspaceBusy = isWorkspaceBusy();
  saveButton.disabled = !project || !isDirty() || projectConflict || workspaceBusy;
  reloadButton.classList.toggle("hidden", !projectConflict);
  const newProjectButton = sidebar.querySelector<HTMLButtonElement>("#new-project-button");
  if (newProjectButton) {
    newProjectButton.disabled = workspaceBusy;
  }
  mustGet<HTMLButtonElement>("#open-project-button").disabled = workspaceBusy;
  reloadButton.disabled = workspaceBusy;
  checkCopilotButton.disabled = workspaceBusy || checkingCopilot;
  lockWorkspace();
}

function isWorkspaceBusy(): boolean {
  return saving || generating || chatBusy;
}

function lockWorkspace(): void {
  const locked = isWorkspaceBusy();
  sidebar.inert = locked;
  workspaceBody.inert = saving || generating;
  chatPanel.inert = locked && !chatRequestActive;
  content.inert = locked;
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
    const text = error instanceof Error ? error.message : String(error);
    if (text.includes("changed outside Demo Creator")) {
      projectConflict = true;
      updateHeader();
    }
    setNotice(text, true);
  });
}

function button(
  label: string,
  action: () => void | Promise<void>,
  options: {
    className?: string;
    disabled?: boolean;
    ariaLabel?: string;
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
      title: options.ariaLabel
    } : {})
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
  updateHeader();
  updateReviewBadge();
  renderChatPanel();
}

function updateReviewBadge(): void {
  if (view.kind !== "edition" || !project) {
    return;
  }
  const edition = findEdition(view.id);
  const badge = document.querySelector<HTMLElement>("#review-state-badge");
  if (badge && edition) {
    badge.textContent = edition.reviewState === "reviewed" ? "Reviewed" : "Draft";
    badge.className = `state-badge ${edition.reviewState}`;
  }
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
  const projectChanged = project?.id !== snapshot.project.id;
  project = structuredClone(snapshot.project);
  savedProject = structuredClone(snapshot.project);
  savedFingerprint = JSON.stringify(project);
  if (projectFilePath) {
    activeProjectFilePath = projectFilePath;
  }
  version = snapshot.version;
  projectConflict = false;
  if (projectChanged) {
    editionCanvasPanes.clear();
    chatAppliedChange = null;
    chatBatchAppliedChange = null;
    chatBatchCandidate = null;
    chatBatchUndoId = null;
    chatMentions.splice(0);
    composerValueBeforeInput = "";
  }
  if (!preserveCandidate) {
    candidate = null;
  } else if (candidate && !project.editions.some((edition) => edition.id === candidate?.editionId)) {
    candidate = null;
  }
  const activeEditionId = view.kind === "edition" ? view.id : null;
  if (activeEditionId && !project.editions.some((edition) => edition.id === activeEditionId)) {
    view = { kind: "project" };
  }
  updateHeader();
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

function saveProject(nextProject = project): Promise<void> {
  if (!nextProject) {
    return Promise.resolve();
  }
  return saveWhileLocked(async () => {
    await metadataSaveQueue;
    const result = await window.demoCreator.saveProject(nextProject, version);
    const hadProposal = Boolean(chatCandidate || chatBatchCandidate);
    chatRequestDetails = null;
    chatBatchRequestDetails = null;
    chatCandidate = null;
    chatBatchCandidate = null;
    chatUndoId = null;
    chatBatchUndoId = null;
    chatAppliedChange = null;
    chatBatchAppliedChange = null;
    project = structuredClone(nextProject);
    savedProject = structuredClone(nextProject);
    savedFingerprint = JSON.stringify(project);
    version = result.version;
    projectConflict = false;
    if (hadProposal) {
      appendChatMessage("assistant", "The project changed. Prepare a new consented request before applying a story proposal.", "historical");
    }
    const metadataSaved = await persistChatState(true);
    setNotice(metadataSaved
      ? result.warnings.join(" ")
      : "Project saved; chat and canvas state not saved.", !metadataSaved);
    updateHeader();
  });
}

function confirmDiscard(): boolean {
  return !isDirty() || window.confirm("Discard your unsaved changes?");
}

function render(): void {
  renderSidebar();
  renderCanvasHost();
  renderContent();
  renderChatPanel();
  updateHeader();
  syncPanelLayout();
}

function boundedSize(value: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, value)));
}

function syncPanelLayout(): void {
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
  workspaceBody.classList.toggle("canvas-collapsed", canvasPanelCollapsed);
  workspaceBody.classList.toggle("chat-collapsed", chatPanelCollapsed);

  sidebar.hidden = projectsPanelCollapsed;
  projectsSplitter.hidden = projectsPanelCollapsed;
  canvasHost.hidden = canvasPanelCollapsed;
  chatSplitter.hidden = canvasPanelCollapsed || chatPanelCollapsed;
  chatPanel.hidden = chatPanelCollapsed;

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

  mustGet<HTMLButtonElement>("#show-projects").hidden = !projectsPanelCollapsed;
  mustGet<HTMLButtonElement>("#show-canvas").hidden = !canvasPanelCollapsed;
  mustGet<HTMLButtonElement>("#show-chat").hidden = !chatPanelCollapsed;
  mustGet<HTMLButtonElement>("#collapse-canvas").hidden = canvasPanelCollapsed;
  mustGet<HTMLButtonElement>("#collapse-chat").hidden = chatPanelCollapsed;
  mustGet<HTMLButtonElement>("#collapse-canvas").setAttribute("aria-expanded", String(!canvasPanelCollapsed));
  mustGet<HTMLButtonElement>("#collapse-chat").setAttribute("aria-expanded", String(!chatPanelCollapsed));
  sidebar.querySelector<HTMLButtonElement>("#collapse-projects")
    ?.setAttribute("aria-expanded", String(!projectsPanelCollapsed));
  resizeChatComposer();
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
  if (panel === "projects") {
    projectsPanelCollapsed = collapsed;
  } else if (panel === "canvas") {
    canvasPanelCollapsed = collapsed;
  } else {
    chatPanelCollapsed = collapsed;
  }
  syncPanelLayout();
  const focusId = panel === "projects"
    ? collapsed ? "show-projects" : "collapse-projects"
    : panel === "canvas"
      ? collapsed ? "show-canvas" : "collapse-canvas"
      : collapsed ? "show-chat" : "collapse-chat";
  document.getElementById(focusId)?.focus();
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

function renderCanvasHost(): void {
  const active = chatState?.canvases.find((canvas) =>
    canvas.instanceId === chatState?.activeCanvasInstanceId
  );
  canvasTabs.replaceChildren();
  const selectedEditionId = view.kind === "edition" ? view.id : undefined;
  const selectedEdition = project && selectedEditionId
    ? project.editions.find((edition) => edition.id === selectedEditionId)
    : undefined;
  const ownsActiveCanvas = Boolean(
    selectedEdition &&
    active?.type === "edition" &&
    active.editionId === selectedEdition.id
  );
  if (selectedEdition && ownsActiveCanvas) {
    const selectedEditionId = selectedEdition.id;
    const activePane = editionCanvasPanes.get(selectedEditionId) ?? "editor";
    for (const pane of ["editor", "changes"] as const) {
      const tab = button(pane === "editor" ? "Editor" : "Changes", () =>
        selectEditionCanvasPane(selectedEditionId, pane), {
          className: `canvas-tab${pane === activePane ? " active" : ""}`
        });
      tab.id = `canvas-tab-${pane}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(pane === activePane));
      tab.setAttribute("aria-controls", "content");
      if (pane === activePane) {
        tab.setAttribute("aria-current", "page");
      }
      canvasTabs.append(tab);
    }
  }
  canvasTabs.hidden = !ownsActiveCanvas;
  canvasTitle.textContent = selectedEdition
    ? getMentionDisplayLabel("edition", selectedEdition.id) ?? selectedEdition.name
    : active ? canvasLabel(active) : "No editor open";
  mustGet<HTMLButtonElement>("#close-canvas").hidden = active?.type !== "edition";
  mustGet<HTMLButtonElement>("#close-canvas").disabled = (chatState?.canvases.length ?? 0) === 0;
  mustGet<HTMLElement>("#canvas-host").setAttribute(
    "aria-label",
    selectedEdition ? `${canvasTitle.textContent} canvases` : `${canvasTitle.textContent} view`
  );
}

function selectEditionCanvasPane(editionId: string, pane: EditionCanvasPane): void {
  if (!project?.editions.some((edition) => edition.id === editionId)) {
    return;
  }
  editionCanvasPanes.set(editionId, pane);
  renderCanvasHost();
  renderContent();
  document.getElementById(`canvas-tab-${pane}`)?.focus();
}

function handleEditionCanvasTabKeydown(event: KeyboardEvent): void {
  const activeView = view;
  if (activeView.kind !== "edition" || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
    return;
  }
  const tabs = Array.from(canvasTabs.querySelectorAll<HTMLElement>('[role="tab"]'));
  if (tabs.length < 2) {
    return;
  }
  const current = tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
  const next = event.key === "Home"
    ? 0
    : event.key === "End"
      ? tabs.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  const pane = next === 0 ? "editor" : "changes";
  event.preventDefault();
  selectEditionCanvasPane(activeView.id, pane);
}

function canvasLabel(canvas: CanvasContext): string {
  if (canvas.type === "project") {
    return "Project details";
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
  rememberOpener = true
): void {
  if (!project || !chatState || (isWorkspaceBusy() && !allowWhileBusy)) {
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
      instanceId: newId(),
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

function closeActiveCanvas(): void {
  if (!chatState?.activeCanvasInstanceId || isWorkspaceBusy()) {
    return;
  }
  const closingId = chatState.activeCanvasInstanceId;
  const openerId = canvasOpeners.get(closingId);
  canvasOpeners.delete(closingId);
  const index = chatState.canvases.findIndex((canvas) => canvas.instanceId === closingId);
  chatState.canvases = chatState.canvases.filter((canvas) => canvas.instanceId !== closingId);
  const next = chatState.canvases[Math.max(0, index - 1)] ?? chatState.canvases[0];
  chatState.activeCanvasInstanceId = next?.instanceId ?? null;
  if (next?.type === "edition" && next.editionId) {
    view = { kind: "edition", id: next.editionId };
    chatState.selectedEditionId = next.editionId;
    chatSelectedEditionId = next.editionId;
  } else {
    view = { kind: next?.type === "references" ? "references" : "project" };
  }
  render();
  void persistChatState();
  if (openerId && document.getElementById(openerId)) {
    document.getElementById(openerId)?.focus();
  } else if (next) {
    const nextTab = next.type === "edition"
      ? document.getElementById(`canvas-tab-${editionCanvasPanes.get(next.editionId ?? "") ?? "editor"}`)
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
  openCanvas(
    "edition",
    editionId,
    cueId,
    actionId,
    returnFocusId ?? (actionId ? `select-action-${actionId}` : `select-cue-${cueId}`),
    false,
    true,
    Boolean(returnFocusId)
  );
}

function renderChatPanel(): void {
  refreshChatMentions();
  renderChatHistory();
  renderChatLiveCard();
  renderChatPreview();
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
  chatModelSelect.disabled = !copilotReady || !modelChoices.length || chatBusy;
  const activeModel = modelChoices.find((choice) => choice.id === selectedModelId);
  const supportedEfforts = activeModel?.supportsReasoningEffort
    ? activeModel.supportedReasoningEfforts
    : [];
  if (!supportedEfforts.includes(selectedReasoningEffort)) {
    selectedReasoningEffort = "";
  }
  chatEffortSelect.setOptions([
    { value: "", label: "Default" },
    ...supportedEfforts.map((effort) => ({ value: effort, label: effort }))
  ], selectedReasoningEffort);
  chatEffortSelect.disabled = !activeModel?.supportsReasoningEffort || chatBusy;
  const effortField = mustGet<HTMLElement>("#chat-effort-field");
  effortField.hidden = !activeModel?.supportsReasoningEffort;
  chatModelCapabilityDescription.textContent = [
    ...(activeModel?.maxContextWindowTokens
      ? [`Context window: ${activeModel.maxContextWindowTokens.toLocaleString()} tokens.`]
      : []),
    ...(activeModel?.supportsReasoningEffort
      ? [`Reasoning effort: ${selectedReasoningEffort || "Default"}.`]
      : []),
    ...(!activeModel ? ["Check Copilot in Settings to see available models."] : [])
  ].filter(Boolean).join(" ");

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
  chatContextEdition.textContent = selection.editionIds.length > 1
    ? `${selection.editionIds.length} target editions`
    : targetEditionName;
  chatContextPayload.textContent = selection.editionIds.length > 1
    ? `${selection.editionIds.length} saved stories`
    : selection.editionIds.length ? "Message + saved story" : "Message only";
  mustGet<HTMLElement>("#chat-context-menu-summary").textContent =
    selection.editionIds.length > 1
      ? `Included context: saved stories for ${selection.editionIds.length} target editions.`
      : selection.editionIds.length
        ? `Included context: saved story for ${targetEditionName}.`
        : "No edition story is included.";
  renderChatScopeDisclosure(selection);

  const canSend = Boolean(
    project &&
    selection.editionIds.length > 0 &&
    !selection.error &&
    chatModeSelect.value === "interactive" &&
    !chatCandidate &&
    !chatBatchCandidate &&
    copilotReady &&
    selectedModelId &&
    chatMessageInput.value.trim() &&
    !chatBusy &&
    !projectConflict
  );
  const sendButton = mustGet<HTMLButtonElement>("#chat-send");
  updateFluentButton(sendButton, {
    icon: chatRequestActive ? "stop" : "send",
    disabled: chatRequestActive ? false : !canSend,
    ariaLabel: chatRequestActive ? "Stop response" : "Send message",
    tooltip: chatRequestActive ? "Stop response" : getSendDisabledReason(canSend)
  });
  chatMessageInput.disabled = chatRequestActive;
  chatModeSelect.disabled = chatBusy;
  if (metadataNeedsRetry) {
    retryChatStateButton.classList.remove("hidden");
  } else {
    retryChatStateButton.classList.add("hidden");
  }
  chatLiveCard.hidden = false;
  chatPreview.hidden = !chatRequestDetails && !chatBatchRequestDetails;
  chatMentionSelect.setOptions(
    getMentionOptions(),
    ""
  );
  chatMentionSelect.disabled = !project || chatBusy;
  renderMentionTokens();
}

function getSendDisabledReason(canSend: boolean): string {
  if (canSend) {
    return "Send message";
  }
  if (!project) {
    return "Open a project to send a message";
  }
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
  if (!copilotReady || !selectedModelId) {
    return "Check Copilot and choose an available model";
  }
  if (!chatMessageInput.value.trim()) {
    return "Enter a message to send";
  }
  if (chatCandidate || chatBatchCandidate) {
    return "Review or discard the current proposal first";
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

let composerValueBeforeInput = "";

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
    }
  }
}

function getReferenceRepresentation(
  reference: DemoReference
): ChatReferenceContext["representation"] | null {
  if (reference.notes?.trim()) {
    return { type: "text", content: reference.notes };
  }
  if (reference.kind !== "webPage" && reference.kind !== "figma") {
    return null;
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

function getMentionOptions(): Array<{ value: string; label: string }> {
  if (!project) {
    return [];
  }
  const editionOptions = project.editions.map((edition, index) => ({
    value: `edition:${edition.id}`,
    label: `${project!.name} · Edition ${index + 1} · ${getMentionDisplayLabel("edition", edition.id) ?? edition.name}`
  }));
  const referenceOptions = project.references.flatMap((reference) => {
    if (!getReferenceRepresentation(reference)) {
      return [];
    }
    return [{
      value: `reference:${reference.id}`,
      label: `${project!.name} · Reference · ${reference.kind} · ${getMentionDisplayLabel("reference", reference.id) ?? reference.title ?? reference.uri} · context only`
    }];
  });
  return [...editionOptions, ...referenceOptions];
}

function getChatSelection(): {
  editionIds: string[];
  referenceContexts: ChatReferenceContext[];
  error: string | null;
} {
  if (!project) {
    return { editionIds: [], referenceContexts: [], error: null };
  }
  const editionIds = [...new Set(chatMentions
    .filter((mention): mention is Extract<ChatMention, { kind: "edition" }> =>
      mention.kind === "edition")
    .map((mention) => mention.editionId))];
  if (!editionIds.length && chatSelectedEditionId) {
    editionIds.push(chatSelectedEditionId);
  }
  const referenceIds = [...new Set(chatMentions
    .filter((mention): mention is Extract<ChatMention, { kind: "reference" }> =>
      mention.kind === "reference")
    .map((mention) => mention.referenceId))];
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
      ? getReferenceRepresentation(matches[0]!)
      : null;
    if (!representation) {
      return {
        editionIds,
        referenceContexts: [],
        error: "A selected Reference is missing or its saved content is not available for chat. Remove its mention or choose another Reference."
      };
    }
    referenceContexts.push({ referenceId, representation });
  }
  return { editionIds, referenceContexts, error: null };
}

function refreshChatMentions(): void {
  if (!project || !chatMentions.length) {
    return;
  }
  const replacements = chatMentions.flatMap((mention) => {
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
  const hasExplicitScope = chatMentions.length > 0 || selection.editionIds.length > 1;
  chatScopeDisclosure.hidden = !hasExplicitScope;
  chatScopeDisclosure.classList.toggle("notice-error", Boolean(selection.error));
  if (!hasExplicitScope) {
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
      : `${name} — saved notes as text; context only`;
  });
  const model = modelChoices.find((choice) => choice.id === selectedModelId)?.name ?? "No model selected";
  chatScopeDisclosure.textContent = [
    `Model: ${model}.`,
    `Update targets: ${targets.join("; ")}.`,
    references.length ? `Selected References: ${references.join("; ")}.` : ""
  ].filter(Boolean).join(" ");
}

function openMentionPicker(start: number, end: number): void {
  const options = getMentionOptions();
  if (!options.length) {
    return;
  }
  mentionInsertionRange = { start, end };
  chatMentionSelect.setOptions(options, "");
  chatMentionSelect.disabled = chatBusy;
  chatMentionPicker.hidden = false;
  chatMentionSelect.querySelector<HTMLElement>('[role="combobox"]')?.focus();
}

function closeMentionPicker(returnFocus: boolean): void {
  chatMentionPicker.hidden = true;
  mentionInsertionRange = null;
  if (returnFocus) {
    chatMessageInput.focus();
  }
}

function insertChatMention(value: string): void {
  const range = mentionInsertionRange;
  const [kind, id] = value.split(":", 2);
  if (!range || !id || (kind !== "edition" && kind !== "reference")) {
    closeMentionPicker(true);
    return;
  }
  const label = getMentionDisplayLabel(kind, id);
  const reference = kind === "reference"
    ? project?.references.find((item) => item.id === id)
    : undefined;
  if (!label || (kind === "reference" && (!reference || !getReferenceRepresentation(reference)))) {
    closeMentionPicker(true);
    setNotice("That edition or Reference is no longer available. Choose it again.", true);
    return;
  }
  const previous = chatMessageInput.value;
  const token = `@${label}`;
  const insertion = `${token} `;
  const next = previous.slice(0, range.start) + insertion + previous.slice(range.end);
  updateMentionRanges(previous, next);
  chatMessageInput.value = next;
  composerValueBeforeInput = next;
  chatMentions.push(kind === "edition"
    ? { kind, editionId: id, label, start: range.start, end: range.start + token.length }
    : { kind, referenceId: id, label, start: range.start, end: range.start + token.length });
  closeMentionPicker(false);
  const cursor = range.start + insertion.length;
  chatMessageInput.focus();
  chatMessageInput.setSelectionRange(cursor, cursor);
  resizeChatComposer();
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
    return;
  }
  const removeEnd = mention.end + (previous[mention.end] === " " ? 1 : 0);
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
  composerValueBeforeInput = next;
  chatMessageInput.focus();
  chatMessageInput.setSelectionRange(mention.start, mention.start);
  resizeChatComposer();
  renderChatPanel();
}

function renderMentionTokens(): void {
  chatMentionTokensContainer.replaceChildren();
  for (const mention of chatMentions) {
    const item = document.createElement("span");
    item.className = "chat-mention-chip";
    item.setAttribute("role", "listitem");
    const id = mention.kind === "edition" ? mention.editionId : mention.referenceId;
    const matches = mention.kind === "edition"
      ? project?.editions.filter((entry) => entry.id === id) ?? []
      : project?.references.filter((entry) => entry.id === id) ?? [];
    const unavailable = matches.length !== 1 || (
      mention.kind === "reference" &&
      matches.length === 1 &&
      !getReferenceRepresentation(matches[0] as DemoReference)
    );
    if (unavailable) {
      item.classList.add("chat-mention-unavailable");
      item.title = mention.kind === "reference"
        ? "Reference content is not available for chat."
        : "Edition is no longer available.";
    }
    item.append(textElement("span", `@${mention.label}`, "chat-mention-label"));
    item.append(button("", () => removeChatMention(mention), {
      className: "button button-quiet chat-mention-remove",
      ariaLabel: `Remove @${mention.label} ${mention.kind} mention`,
      iconName: "dismiss"
    }));
    chatMentionTokensContainer.append(item);
  }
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

function renderChatHistory(): void {
  const scrollToEnd = chatHistory.scrollHeight - chatHistory.scrollTop <= chatHistory.clientHeight + 20;
  chatHistory.replaceChildren();
  if (!chatState?.messages.length) {
    const empty = document.createElement("div");
    empty.className = "chat-empty";
    empty.append(
      textElement("h3", project ? "Make a story change" : "Open a project to start"),
      textElement("p", project
        ? "Chat reviews one edition story. You choose what to send and what to apply."
        : "Your saved chat and canvas context will appear here.")
    );
    chatHistory.append(empty);
    return;
  }
  for (const entry of chatState.messages) {
    const item = document.createElement("article");
    item.className = `chat-message chat-message-${entry.role}`;
    item.setAttribute("aria-label", entry.role === "user" ? "Your message" : "Assistant message");
    item.title = formatChatTime(entry.createdAt);
    if (entry.role === "assistant") {
      const avatar = document.createElement("span");
      avatar.className = "chat-message-avatar";
      avatar.setAttribute("aria-hidden", "true");
      avatar.append(fluentCopilotIcon("chat-message-mark"));
      item.append(avatar);
    }
    item.append(textElement("p", entry.text, "chat-message-text"));
    item.append(textElement("span", chatOutcomeLabel(entry.outcome), "chat-message-outcome"));
    if (entry.cardKind) {
      const cardNote = textElement(
        "p",
        `Historical ${entry.cardKind.replaceAll("-", " ")}. Controls are inactive.`,
        "historical-card-note"
      );
      item.append(cardNote);
    }
    chatHistory.append(item);
  }
  if (scrollToEnd) {
    chatHistory.scrollTop = chatHistory.scrollHeight;
  }
}

function renderChatLiveCard(): void {
  chatLiveCard.replaceChildren();
  if (chatBatchCandidate) {
    const candidate = chatBatchCandidate;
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
    if (!changedEditions.length) {
      chatLiveCard.append(textElement("p", "The batch does not change any stories.", "empty-inline"));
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
          className: "text-button"
        })
      );
      chatLiveCard.append(item);
    }
    const actions = document.createElement("div");
    actions.className = "chat-card-actions";
    actions.append(button("Discard batch", discardChatBatchCandidate, {
      className: "button button-quiet",
      disabled: chatBusy
    }));
    actions.append(button("Apply changes", applyChatBatchProposal, {
      className: "button button-primary",
      disabled: isDirty() || projectConflict || chatBusy || !changedEditions.length
    }));
    chatLiveCard.append(actions);
    return;
  }
  if (chatCandidate) {
    const heading = textElement("h3", "Proposed story changes");
    const editionName = project?.editions.find((edition) => edition.id === chatCandidate?.editionId)?.name ??
      "Selected edition";
    chatLiveCard.append(
      heading,
      textElement("p", `${editionName} · Review the changes before you apply them.`, "chat-card-context")
    );
    if (chatCandidate.a2uiSurface) {
      try {
        chatLiveCard.append(renderA2UIChatSurface(chatCandidate.a2uiSurface));
      } catch {
        chatLiveCard.append(textElement("p", "Interactive content is unavailable.", "chat-card-context"));
      }
    } else if (chatCandidate.a2uiUnavailable) {
      chatLiveCard.append(textElement("p", "Interactive content is unavailable.", "chat-card-context"));
    }
    if (!chatCandidate.diff.length) {
      chatLiveCard.append(textElement("p", "The proposal does not change the story.", "empty-inline"));
    }
    for (const change of chatCandidate.diff) {
      chatLiveCard.append(renderDiffEntry(change, chatCandidate.editionId));
    }
    const actions = document.createElement("div");
    actions.className = "chat-card-actions";
    actions.append(button("Discard proposal", discardChatCandidate, {
      className: "button button-quiet",
      disabled: chatBusy
    }));
    actions.append(button("Apply changes", applyChatProposal, {
      className: "button button-primary",
      disabled: isDirty() || projectConflict || chatBusy || chatCandidate.diff.length === 0
    }));
    chatLiveCard.append(actions);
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
  const suggestions = document.createElement("div");
  suggestions.className = "chat-suggestions";
  suggestions.append(
    textElement("h3", project ? "Open an editor" : "Editors stay available"),
    textElement("p", project
      ? "Use the same project and edition editors from navigation or chat."
      : "Create or open a project, then use its editors from navigation.")
  );
  if (project) {
    const links = document.createElement("div");
    links.className = "chat-card-actions";
    const projectLink = button("Project details", () => openCanvas("project", undefined, undefined, undefined, "chat-open-project"), {
      className: "text-button",
      ariaLabel: "Open project details in a canvas"
    });
    projectLink.id = "chat-open-project";
    links.append(projectLink);
    const referencesLink = button("References", () => openCanvas("references", undefined, undefined, undefined, "chat-open-references"), {
      className: "text-button",
      ariaLabel: "Open references in a canvas"
    });
    referencesLink.id = "chat-open-references";
    links.append(referencesLink);
    for (const edition of project.editions) {
      const label = getMentionDisplayLabel("edition", edition.id) ?? edition.name;
      const link = button(`Open ${label}`, () => openCanvas(
        "edition",
        edition.id,
        undefined,
        undefined,
        `chat-open-edition-${edition.id}`
      ), { className: "text-button" });
      link.id = `chat-open-edition-${edition.id}`;
      links.append(link);
    }
    suggestions.append(links);
  }
  chatLiveCard.append(suggestions);
}

function openBatchEditionReview(editionId: string): void {
  if (!chatBatchCandidate?.editions.some((edition) => edition.editionId === editionId)) {
    return;
  }
  openCanvas("edition", editionId, undefined, undefined, "", false, true);
  if (view.kind === "edition" && view.id === editionId) {
    editionCanvasPanes.set(editionId, "changes");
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
  const components = new Map(surface.components.map((component) => [component.id, component]));
  const host = document.createElement("section");
  host.className = "a2ui-surface";
  host.setAttribute("role", "group");
  host.setAttribute("aria-label", "Interactive response");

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
      const action = component.action.functionCall["@call"] as A2UIChatAction;
      const button = fluentButton(label.text, { appearance, type: "button" });
      button.disabled = !isA2UIChatSurfaceCurrent(surface);
      button.addEventListener("click", () => void activateA2UIAction(surface, action));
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

  host.append(renderComponent(surface.root));
  return host;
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

async function activateA2UIAction(
  surface: NonNullable<ChatCandidate["a2uiSurface"]>,
  action: A2UIChatAction
): Promise<void> {
  if (!isA2UIChatSurfaceCurrent(surface)) {
    return;
  }
  try {
    const authorization = await window.demoCreator.authorizeChatA2UIAction(
      surface.requestId,
      surface.projectVersion,
      action
    );
    if (
      !project ||
      authorization.projectId !== project.id ||
      !project.editions.some((edition) => edition.id === authorization.editionId)
    ) {
      return;
    }
    openCanvas("edition", authorization.editionId);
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
  article.dataset.changeId = change.id;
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
  label.append(
    textElement("strong", change.label),
    kind
  );
  article.append(label);
  const values = document.createElement("div");
  values.className = "chat-diff-values";
  for (const [side, value] of [
    ["before", change.before],
    ["after", change.after]
  ] as const) {
    const absent = (change.kind === "added" && side === "before") ||
      (change.kind === "removed" && side === "after");
    const block = document.createElement("div");
    block.className = `chat-diff-${side}`;
    block.append(
      textElement("strong", absent ? "Not present" : side === "before" ? "Before" : afterLabel,
        "chat-diff-value-label"),
      textElement("p", absent ? "Not present" : value || "(empty)", "chat-diff-value-text")
    );
    values.append(block);
  }
  article.append(values);
  if (includeOpenAction) {
    const edition = project?.editions.find((item) => item.id === editionId);
    const cueExists = edition?.story.cues.some((cue) => cue.id === change.cueId) ?? false;
    const actionExists = edition?.story.cues
      .find((cue) => cue.id === change.cueId)
      ?.actions.some((action) => action.id === change.actionId) ?? false;
    const openId = `chat-open-diff-${change.id}`;
    const open = button("Open in editor", () => {
      if (cueExists) {
        selectCanvasItem(editionId, change.cueId, actionExists ? change.actionId : undefined, openId);
      } else {
        openCanvas("edition", editionId, undefined, undefined, openId);
      }
    }, { className: "text-button", ariaLabel: `Open ${change.label} in the edition editor` });
    open.id = openId;
    article.append(open);
  }
  return article;
}

function renderEditionChatDiff(edition: Edition): HTMLElement {
  const currentCandidate = chatCandidate;
  const batchEdition = chatBatchCandidate?.editions.find((item) => item.editionId === edition.id);
  const changes = currentCandidate?.editionId === edition.id
    ? currentCandidate.diff
    : batchEdition?.diff;
  if (!changes) {
    return document.createElement("div");
  }
  const section = makeSection(
    "Proposed changes",
    batchEdition
      ? "Review this edition's part of the batch. Apply or Discard the full batch from Chat."
      : "Review the story changes here. Apply or Discard from chat; Undo is available after Apply."
  );
  section.classList.add("edition-chat-diff");
  if (changes.length === 0) {
    section.append(textElement("p", "The proposal does not change the story.", "empty-inline"));
    return section;
  }
  chatEditorDiffIndex = Math.min(chatEditorDiffIndex, changes.length - 1);
  const currentChange = changes[chatEditorDiffIndex];
  if (!currentChange) {
    return section;
  }
  const navigation = document.createElement("div");
  navigation.className = "edition-chat-diff-navigation";
  const previous = button("Previous change", () => moveEditionChatDiff(edition.id, -1), {
    className: "button button-quiet",
    disabled: isWorkspaceBusy() || changes.length < 2
  });
  previous.id = "edition-chat-diff-previous";
  const position = textElement(
    "p",
    `Change ${chatEditorDiffIndex + 1} of ${changes.length}`,
    "edition-chat-diff-position"
  );
  position.setAttribute("aria-live", "polite");
  const next = button("Next change", () => moveEditionChatDiff(edition.id, 1), {
    className: "button button-quiet",
    disabled: isWorkspaceBusy() || changes.length < 2
  });
  next.id = "edition-chat-diff-next";
  navigation.append(previous, position, next);
  section.append(navigation, renderDiffEntry(currentChange, edition.id, false));
  return section;
}

function renderEditionChanges(edition: Edition): void {
  const page = document.createElement("div");
  page.id = "changes-view";
  page.className = "page changes-page";
  const heading = document.createElement("div");
  heading.className = "page-heading";
  heading.append(
    textElement("h1", "Changes"),
    textElement(
      "span",
      getMentionDisplayLabel("edition", edition.id) ?? edition.name,
      "changes-edition-name"
    )
  );
  page.append(heading);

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
  const applied = Boolean(appliedChange || batchAppliedEdition);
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
  section.append(status);

  if (!changes.length) {
    section.append(textElement("p", "No changes are available for this edition.", "empty-inline"));
    if ((chatUndoId || chatBatchUndoId) && !appliedChange && !batchAppliedEdition) {
      section.append(textElement("p", "Undo is available in chat.", "section-description"));
    }
    page.append(section);
    content.append(page);
    return;
  }

  const filter = inputField(changesFilter, (value) => {
    changesFilter = value;
    renderChangeGroups();
  }, { placeholder: "Filter changes" });
  filter.id = "changes-filter";
  filter.setAttribute("aria-label", "Filter changes");
  section.append(labelFor("Filter changes", filter));
  const visibleCount = textElement("p", "", "changes-visible-count");
  visibleCount.setAttribute("role", "status");
  visibleCount.setAttribute("aria-live", "polite");
  section.append(visibleCount);
  const groups = document.createElement("div");
  groups.className = "changes-groups";
  section.append(groups);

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
  page.append(section);

  const actions = document.createElement("div");
  actions.className = "changes-actions";
  if (currentCandidate) {
    actions.append(button("Discard", () => void discardChatCandidate(), {
      className: "button button-quiet",
      disabled: isWorkspaceBusy()
    }));
    actions.append(button("Apply changes", () => void applyChatProposal(), {
      className: "button button-primary",
      disabled: isWorkspaceBusy() || isDirty() || projectConflict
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
    page.append(actions);
  }
  content.append(page);
}

function moveEditionChatDiff(editionId: string, direction: -1 | 1): void {
  const changes = chatCandidate?.editionId === editionId
    ? chatCandidate.diff
    : chatBatchCandidate?.editions.find((edition) => edition.editionId === editionId)?.diff;
  if (!changes || isWorkspaceBusy() || changes.length < 2) {
    return;
  }
  chatEditorDiffIndex = (chatEditorDiffIndex + direction + changes.length) % changes.length;
  render();
  document.getElementById(direction < 0
    ? "edition-chat-diff-previous"
    : "edition-chat-diff-next")?.focus();
}

function chatOutcomeLabel(outcome: ChatHistoryEntry["outcome"]): string {
  return {
    pending: "Waiting for a response",
    sent: "Request sent",
    "not-sent": "Not sent",
    candidate: "Proposal ready",
    applied: "Applied",
    discarded: "Discarded",
    undone: "Undone",
    failed: "Failed; project unchanged",
    interrupted: "Interrupted; not applied",
    historical: "Historical; controls inactive"
  }[outcome];
}

function renderChatPreview(): void {
  if (!chatRequestDetails && !chatBatchRequestDetails) {
    return;
  }
  const prompt = mustGet<HTMLTextAreaElement>("#chat-prompt-preview");
  const label = prompt.closest("label")?.querySelector("span");
  const preview = chatRequestDetails ?? chatBatchRequestDetails!;
  const isBatch = Boolean(chatBatchRequestDetails);
  mustGet<HTMLElement>("#chat-preview-context").textContent = isBatch
    ? `Mode: Interactive · Target editions: ${chatBatchRequestDetails!.editions.map((edition) =>
      getMentionDisplayLabel("edition", edition.editionId) ?? edition.editionName
    ).join(", ")} · ` +
      `References: ${chatBatchRequestDetails!.references?.length ?? 0} · Model: ${preview.modelId} · ` +
      `Reasoning: ${preview.reasoningEffort ?? "Default"} · ` +
      `Context window: ${preview.contextWindowTokens
        ? `${preview.contextWindowTokens.toLocaleString()} tokens`
        : "Not reported"}`
    : `Mode: Interactive · Edition: ${(preview as ChatRequestDetails).editionName} · Model: ${preview.modelId} · ` +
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
}

function formatChatTime(value: string): string {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime())
    ? ""
    : timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function setChatStateMessage(text: string): void {
  chatStateStatus.textContent = text;
}

function appendChatMessage(
  role: ChatHistoryEntry["role"],
  text: string,
  outcome: ChatHistoryEntry["outcome"],
  cardKind?: ChatHistoryEntry["cardKind"],
  persist = true
): string | undefined {
  if (!chatState) {
    return undefined;
  }
  const id = newId();
  chatState.messages.push({
    id,
    role,
    text: text.slice(0, 12000),
    createdAt: new Date().toISOString(),
    outcome,
    ...(cardKind ? { cardKind } : {})
  });
  if (chatState.messages.length > 200) {
    chatState.messages.splice(0, chatState.messages.length - 200);
  }
  renderChatHistory();
  if (persist) {
    void persistChatState();
  }
  return id;
}

function updateChatOutcome(id: string, outcome: ChatHistoryEntry["outcome"]): void {
  const entry = chatState?.messages.find((message) => message.id === id);
  if (entry) {
    entry.outcome = outcome;
    renderChatHistory();
  }
}

function persistChatState(sourceCommitted = false): Promise<boolean> {
  if (!chatState || !project) {
    return Promise.resolve(true);
  }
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
      setChatStateMessage("");
      retryChatStateButton.classList.add("hidden");
      renderCanvasHost();
    }
    return true;
  });
  metadataSaveQueue = operation.then(() => undefined, () => undefined);
  return operation.catch((error: unknown) => {
    metadataNeedsRetry = true;
    retryChatStateButton.classList.remove("hidden");
    setChatStateMessage(sourceCommitted
      ? "Project saved; chat and canvas state not saved. Retry metadata saving."
      : "Chat and canvas state not saved. Retry metadata saving.");
    if (sourceCommitted) {
      setNotice("Project saved; chat and canvas state not saved.", true);
    }
    if (error instanceof Error && error.message.includes("changed outside Demo Creator")) {
      projectConflict = true;
      updateHeader();
    }
    return false;
  });
}

async function flushChatMetadataBeforeProjectSwitch(): Promise<void> {
  await metadataSaveQueue;
  if (metadataNeedsRetry && !(await persistChatState())) {
    throw new Error("Chat and canvas state is not saved. Retry metadata saving before you switch projects.");
  }
}

async function loadChatState(): Promise<string> {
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
  metadataNeedsRetry = false;
  chatSelectedEditionId = restored.state.selectedEditionId ?? project.editions[0]?.id ?? "";
  const active = restored.state.canvases.find((canvas) =>
    canvas.instanceId === restored.state.activeCanvasInstanceId
  );
  if (active?.type === "edition" && active.editionId) {
    view = { kind: "edition", id: active.editionId };
  } else {
    view = { kind: active?.type === "references" ? "references" : "project" };
  }
  if (restored.notice) {
    setNotice(restored.notice);
  }
  render();
  return restored.notice;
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
  mustGet<HTMLElement>("#chat-preview").hidden = true;
}

async function continueChatAfterSave(): Promise<void> {
  await saveProject();
  chatDirtyDialog.close();
  setNotice("Project saved. Select Send when you are ready.");
}

async function sendChatRequest(): Promise<void> {
  if (chatRequestActive) {
    await stopChatRequest();
    return;
  }
  const message = chatMessageInput.value;
  if (!project || !chatState || isWorkspaceBusy() || chatCandidate || chatBatchCandidate || !copilotReady) {
    return;
  }
  if (!message.trim()) {
    throw new Error("Enter a message before you send.");
  }
  if (isDirty()) {
    chatDirtyDialog.showModal();
    mustGet<HTMLButtonElement>("#save-chat-continue").focus();
    return;
  }
  if (projectConflict) {
    throw new Error("Reload the project before you send.");
  }
  const selection = getChatSelection();
  if (selection.error) {
    setNotice(selection.error, true);
    return;
  }
  const editionIds = selection.editionIds;
  const editionId = editionIds[0];
  const modelId = selectedModelId;
  const currentProject = project;
  if (!editionId || !modelId || editionIds.some((id) =>
    currentProject.editions.filter((edition) => edition.id === id).length !== 1)) {
    throw new Error("Choose an edition and an available model before you send.");
  }
  const isBatch = editionIds.length > 1 || selection.referenceContexts.length > 0;
  const generation = ++chatRequestGeneration;
  chatRequestActive = true;
  chatRequestDispatched = false;
  chatBusy = true;
  clearChatRequestDetails();
  updateHeader();
  renderChatPanel();
  setNotice(isBatch
    ? `Sending one update to ${editionIds.length} ${editionIds.length === 1 ? "edition" : "editions"}…`
    : "Sending the message and saved story…");
  activeChatMessageId = appendChatMessage("user", message, "pending", undefined, false) ?? "";
  if (!activeChatMessageId || !(await persistChatState())) {
    if (activeChatMessageId) {
      updateChatOutcome(activeChatMessageId, "not-sent");
      void persistChatState();
    }
    chatBusy = false;
    chatRequestActive = false;
    render();
    throw new Error("The request was not sent because chat state could not be saved. Retry saving chat state and send again.");
  }
  try {
    if (generation !== chatRequestGeneration) {
      updateChatOutcome(activeChatMessageId, "not-sent");
      await persistChatState();
      return;
    }
    if (chatModeSelect.value !== "interactive") {
      throw new Error("Plan mode is not available; select Interactive.");
    }
    chatRequestDispatched = true;
    if (isBatch) {
      const result = await window.demoCreator.sendChatBatchRequest(
        message,
        editionIds,
        modelId,
        version,
        selectedReasoningEffort || undefined,
        selection.referenceContexts.length ? selection.referenceContexts : undefined
      );
      if (generation !== chatRequestGeneration) {
        return;
      }
      chatBatchCandidate = result.candidate;
      chatBatchAppliedChange = null;
      chatBatchUndoId = null;
      chatBatchRequestDetails = result.details;
      chatRequestDetails = null;
      ensureBatchEditionCanvases(editionIds);
    } else {
      const result = await window.demoCreator.sendChatRequest(
        message,
        editionId,
        modelId,
        selectedReasoningEffort || undefined
      );
      if (generation !== chatRequestGeneration) {
        return;
      }
      chatCandidate = result.candidate;
      chatAppliedChange = null;
      chatEditorDiffIndex = 0;
      chatUndoId = null;
      chatRequestDetails = result.details;
      chatBatchRequestDetails = null;
      openCanvas("edition", editionId, undefined, undefined, "", true, false);
    }
    if (generation !== chatRequestGeneration) {
      return;
    }
    updateChatOutcome(activeChatMessageId, "sent");
    appendChatMessage(
      "assistant",
      isBatch
        ? `A story update for ${editionIds.length} ${editionIds.length === 1 ? "edition" : "editions"} is ready for review.`
        : "A story replacement is ready for review.",
      "candidate",
      "candidate-diff"
    );
    chatMessageInput.value = "";
    composerValueBeforeInput = "";
    chatMentions.splice(0);
    chatRequestActive = false;
    renderChatPanel();
    if (isBatch) {
      void persistChatState();
      setNotice("Review each target in its edition-owned Changes view. The current canvas stays open.");
    } else {
      setNotice("Review the proposed changes in the edition editor.");
    }
  } catch (error) {
    if (generation === chatRequestGeneration) {
      updateChatOutcome(activeChatMessageId, chatRequestDispatched ? "failed" : "not-sent");
      appendChatMessage("assistant", "The request did not produce a proposal. The saved story was not changed.", "failed");
      throw error;
    }
  } finally {
    if (generation === chatRequestGeneration) {
      chatBusy = false;
      chatRequestActive = false;
      activeChatMessageId = "";
      render();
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
  setNotice("Stopping the response. Data already sent cannot be recalled.");
  if (activeChatMessageId) {
    updateChatOutcome(activeChatMessageId, chatRequestDispatched ? "interrupted" : "not-sent");
    void persistChatState();
  }
  renderChatPanel();
  try {
    await window.demoCreator.cancelChatRequest();
    setNotice(chatRequestDispatched
      ? "Response stopped. Data already sent cannot be recalled."
      : "Send stopped before the request was dispatched.");
  } finally {
    if (chatRequestGeneration !== generation) {
      chatBusy = false;
      chatRequestDispatched = false;
      activeChatMessageId = "";
      render();
    }
  }
}

async function discardChatCandidate(): Promise<void> {
  if (!chatCandidate || isWorkspaceBusy()) {
    return;
  }
  chatBusy = true;
  updateHeader();
  try {
    await window.demoCreator.discardChatCandidate(chatCandidate.candidateId);
    chatCandidate = null;
    appendChatMessage("assistant", "Proposal discarded. The saved story was not changed.", "discarded");
  } finally {
    chatBusy = false;
    render();
  }
}

async function discardChatBatchCandidate(): Promise<void> {
  const candidate = chatBatchCandidate;
  if (!candidate || isWorkspaceBusy()) {
    return;
  }
  chatBusy = true;
  updateHeader();
  try {
    await window.demoCreator.discardChatBatchCandidate(candidate.candidateId);
    chatBatchCandidate = null;
    chatBatchRequestDetails = null;
    appendChatMessage("assistant", "Batch proposal discarded. The saved project was not changed.", "discarded");
  } finally {
    chatBusy = false;
    render();
  }
}

async function applyChatProposal(): Promise<void> {
  const candidate = chatCandidate;
  if (!candidate || isWorkspaceBusy() || isDirty() || projectConflict || !project) {
    return;
  }
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    const applied = await window.demoCreator.applyChatCandidate(
      candidate.candidateId,
      candidate.applyApprovalId
    );
    chatAppliedChange = {
      projectId: candidate.projectId,
      editionId: candidate.editionId,
      changes: structuredClone(candidate.diff)
    };
    chatCandidate = null;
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
    try {
      chatCandidate = await window.demoCreator.refreshChatCandidate(candidate.candidateId);
    } catch {
      chatCandidate = null;
    }
    throw error;
  } finally {
    chatBusy = false;
    render();
  }
}

async function applyChatBatchProposal(): Promise<void> {
  const candidate = chatBatchCandidate;
  if (!candidate || isWorkspaceBusy() || isDirty() || projectConflict || !project) {
    return;
  }
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    const applied = await window.demoCreator.applyChatBatchCandidate(
      candidate.candidateId,
      candidate.applyApprovalId
    );
    chatBatchAppliedChange = {
      projectId: candidate.projectId,
      editions: candidate.editions.map((edition) => ({
        editionId: edition.editionId,
        changes: structuredClone(edition.diff)
      }))
    };
    chatBatchCandidate = null;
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
    try {
      chatBatchCandidate = await window.demoCreator.refreshChatBatchCandidate(candidate.candidateId);
    } catch {
      chatBatchCandidate = null;
    }
    throw error;
  } finally {
    chatBusy = false;
    render();
  }
}

async function undoChatChange(): Promise<void> {
  if (!chatUndoId || isWorkspaceBusy() || isDirty() || projectConflict) {
    return;
  }
  const undoId = chatUndoId;
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    const result = await window.demoCreator.undoChatChange(undoId);
    chatUndoId = null;
    chatAppliedChange = null;
    applySnapshot(result.snapshot);
    appendChatMessage("assistant", "The last story change was undone and saved.", "undone", undefined, false);
    setNotice(result.warnings.join(" ") || "The last story change was undone and saved.");
    await persistChatState(true);
  } catch (error) {
    if (error instanceof Error && error.message.includes("Undo is no longer available")) {
      chatUndoId = null;
    }
    throw error;
  } finally {
    chatBusy = false;
    render();
  }
}

async function undoChatBatchChange(): Promise<void> {
  if (!chatBatchUndoId || isWorkspaceBusy() || isDirty() || projectConflict) {
    return;
  }
  const undoId = chatBatchUndoId;
  chatBusy = true;
  updateHeader();
  renderChatPanel();
  try {
    await metadataSaveQueue;
    const result = await window.demoCreator.undoChatBatchChange(undoId);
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
    if (error instanceof Error && error.message.includes("Batch Undo is no longer available")) {
      chatBatchUndoId = null;
      chatBatchAppliedChange = null;
    }
    throw error;
  } finally {
    chatBusy = false;
    render();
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
    row.dataset.projectPath = entry.projectFilePath;
    row.title = entry.projectFilePath;
    updateFluentButton(row, {
      children: [
        fluentIconContainerElement("folder", "settings-project-icon"),
        fluentTextElement("span", entry.name, "settings-project-name"),
        fluentTextElement("span", entry.projectFilePath, "settings-project-path-label")
      ]
    });
    if (settingsProjectFilePath &&
        projectPathIdentity(settingsProjectFilePath) === projectPathIdentity(entry.projectFilePath)) {
      row.setAttribute("aria-current", "page");
    }
    row.disabled = settingsWorkBusy || settingsProjectState?.status === "pending";
    settingsProjectList.append(row);
  }
  applySettingsSearch();
}

function applySettingsSearch(): void {
  const query = settingsSearchQuery;
  const copilotMatches = !query ||
    "copilot github stored sign in available models".includes(query);
  const entries = knownProjects();
  const projectsMatch = !query ||
    "projects automatically generate resource titles descriptions default edition delete recent".includes(query) ||
    entries.some((entry) => `${entry.name} ${entry.projectFilePath}`.toLocaleLowerCase().includes(query));
  settingsCategory.hidden = !copilotMatches;
  settingsProjectsHeading.hidden = !projectsMatch;
  settingsProjectList.hidden = !projectsMatch;
  const hasResults = settingsProjectFilePath ? projectsMatch : copilotMatches;
  settingsCopilotResults.hidden = Boolean(settingsProjectFilePath) || !copilotMatches;
  settingsProjectResults.hidden = !settingsProjectFilePath || !projectsMatch;
  settingsSearchNoResults.hidden = hasResults;
}

function updateSettingsCloseControl(): void {
  const closeButton = document.querySelector<HTMLButtonElement>("#close-settings");
  if (closeButton) {
    closeButton.setAttribute("aria-disabled", String(settingsWorkNeedsResolution()));
  }
}

function renderSettingsProjectPane(): void {
  settingsTitle.textContent = settingsProjectFilePath ? "Project settings" : "Copilot";
  settingsProjectControls.replaceChildren();
  settingsProjectPath.textContent = "";
  if (!settingsProjectFilePath) {
    applySettingsSearch();
    return;
  }

  const entry = knownProjects().find((item) =>
    projectPathIdentity(item.projectFilePath) === projectPathIdentity(settingsProjectFilePath!)
  );
  const name = isActiveProjectPath(settingsProjectFilePath)
    ? project?.name ?? entry?.name ?? "Project"
    : entry?.name ?? "Project";
  settingsProjectPath.textContent = `${name}\n${settingsProjectFilePath}`;
  settingsProjectPath.title = settingsProjectFilePath;

  const enrichment = makeSection(
    "Resource metadata",
    "This setting is saved separately from the project file."
  );
  const state = settingsProjectState;
  if (settingsWorkBusy && !state) {
    enrichment.append(textElement("p", "Loading project settings…", "settings-status"));
  } else if (settingsProjectError) {
    enrichment.append(textElement("p", settingsProjectError, "settings-status settings-status-error"));
    const retry = button("Retry settings read", retryProjectEnrichmentSetting, {
      className: "button button-quiet",
      disabled: settingsWorkBusy
    });
    retry.id = "retry-project-enrichment";
    enrichment.append(retry);
  } else if (state) {
    const row = document.createElement("div");
    row.className = "settings-connection-row";
    const copy = document.createElement("div");
    copy.className = "settings-connection-copy";
    copy.append(textElement("h3", "Automatic resource enrichment"));
    const checkboxField = fluentCheckbox(
      "Automatically generate resource titles and descriptions",
      state.autoEnrichResources,
      "project-enrichment-toggle"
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
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    copy.append(status);
    if (state.status === "pending" || state.status === "error") {
      const retry = button(
        state.status === "pending" ? "Retry save" : "Retry settings read",
        retryProjectEnrichmentSetting,
        { className: "button button-quiet", disabled: settingsWorkBusy }
      );
      retry.id = "retry-project-enrichment";
      copy.append(retry);
    }
    row.append(copy, checkboxField);
    enrichment.append(row);
  }
  settingsProjectControls.append(enrichment);

  const defaultSection = makeSection(
    "Default edition",
    "The default edition opens when you open this project."
  );
  if (!isActiveProjectPath(settingsProjectFilePath)) {
    defaultSection.append(button(
      "Open project to choose its default edition",
      () => openSettingsProjectForDefault(settingsProjectFilePath!),
      { className: "button button-quiet" }
    ));
  } else if (!project || project.editions.length === 0) {
    defaultSection.append(textElement("p", "This project has no editions."));
  } else {
    const activeProject = project;
    const currentDefault = activeProject.editions.find((edition) => edition.id === activeProject.defaultEditionId);
    defaultSection.append(textElement(
      "p",
      currentDefault
        ? `Current default: ${currentDefault.name}`
        : "No default is saved. Choose an edition to set one.",
      "settings-status"
    ));
    for (const edition of activeProject.editions) {
      if (edition.id === activeProject.defaultEditionId) {
        continue;
      }
      defaultSection.append(button(
        `Make ${edition.name} the default`,
        () => setDefaultEdition(edition.id),
        { className: "button button-quiet settings-default-choice" }
      ));
    }
    defaultSection.append(textElement(
      "p",
      "Changes to the default edition use the project Save action.",
      "settings-section-description"
    ));
  }
  settingsProjectControls.append(defaultSection);
  const lifecycleSection = makeSection(
    "Project lifecycle",
    "Remove a project from the recent list without deleting its files, or move an owned project to the Recycle Bin."
  );
  if (recentProjects.some((item) =>
    projectPathIdentity(item.projectFilePath) === projectPathIdentity(settingsProjectFilePath!)
  )) {
    lifecycleSection.append(button(
      "Remove from recent projects",
      () => run(() => removeRecentProject(settingsProjectFilePath!)),
      { className: "button button-quiet", disabled: settingsWorkBusy }
    ));
  }
  const deleteProject = button(
    "Delete project",
    () => run(() => requestProjectDelete(settingsProjectFilePath!)),
    { className: "button button-danger", disabled: settingsWorkBusy }
  );
  deleteProject.id = "settings-delete-project";
  lifecycleSection.append(deleteProject);
  settingsProjectControls.append(lifecycleSection);
  applySettingsSearch();
  renderSettingsProjectListSelection();
}

function projectSettingsStatusText(state: ProjectSettingsState): string {
  if (state.status === "pending") {
    return "Not saved. Automatic enrichment is suspended until you retry the save or turn it back on.";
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
    row.disabled = settingsWorkBusy || settingsProjectState?.status === "pending";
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
  setNotice("Default edition changed. Save the project to keep this change.");
}

async function requestProjectDelete(projectFilePath: string): Promise<void> {
  if (isWorkspaceBusy() || (isActiveProjectPath(projectFilePath) && blockProjectTransitionForSettings())) {
    return;
  }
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
    projectDeleteError.textContent = error instanceof Error ? error.message : String(error);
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
  project = null;
  savedProject = null;
  activeProjectFilePath = null;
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
  projectDeleteError.textContent = error instanceof Error ? error.message : String(error);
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
  if (!confirmationId || !confirmDiscard()) {
    return;
  }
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
  const recoveryNotice = await loadChatState();
  setNotice([...result.warnings, recoveryNotice].filter(Boolean).join(" ") || "Project copy opened.");
}

async function saveProjectEnrichmentSetting(value: boolean): Promise<void> {
  if (!settingsProjectFilePath || settingsWorkBusy || settingsProjectState?.status === "pending") {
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
  } catch (error) {
    settingsProjectError = error instanceof Error ? error.message : String(error);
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
  } catch (error) {
    settingsProjectError = error instanceof Error ? error.message : String(error);
  } finally {
    settingsWorkBusy = false;
    renderSettingsProjectPane();
  }
}

async function selectProjectSettings(filePath: string): Promise<void> {
  if (settingsProjectFilePath !== filePath && blockProjectTransitionForSettings()) {
    renderSettingsProjectListSelection();
    return;
  }
  settingsProjectFilePath = filePath;
  settingsProjectState = null;
  settingsProjectError = "";
  settingsWorkBusy = true;
  renderSettingsProjectPane();
  renderSettingsProjectList();
  try {
    settingsProjectState = await window.demoCreator.getProjectSettings(filePath);
  } catch (error) {
    settingsProjectError = error instanceof Error ? error.message : String(error);
  } finally {
    settingsWorkBusy = false;
    renderSettingsProjectPane();
  }
}

function selectCopilotSettings(): void {
  if (settingsProjectFilePath && blockProjectTransitionForSettings()) {
    return;
  }
  settingsProjectFilePath = null;
  settingsProjectState = null;
  settingsProjectError = "";
  settingsTitle.textContent = "Copilot";
  settingsProjectControls.replaceChildren();
  settingsProjectPath.textContent = "";
  renderSettingsProjectList();
  applySettingsSearch();
  updateSettingsCloseControl();
}

function openSettings(projectFilePath: string | null = activeProjectFilePath): void {
  if (settingsWorkNeedsResolution()) {
    blockProjectTransitionForSettings();
    return;
  }
  settingsSearchInput.value = "";
  settingsSearchQuery = "";
  renderSettingsProjectList();
  if (!settingsDialog.open) {
    settingsDialog.showModal();
  }
  if (projectFilePath) {
    void selectProjectSettings(projectFilePath);
  } else {
    selectCopilotSettings();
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

function renderSidebar(): void {
  sidebar.replaceChildren();
  const heading = document.createElement("div");
  heading.className = "sidebar-header";
  const headingActions = document.createElement("div");
  headingActions.className = "sidebar-header-actions";
  const addProject = button("", openNewProject, {
    className: "button icon-button sidebar-action-button",
    ariaLabel: "New project",
    iconName: "add",
    appearance: "transparent"
  });
  addProject.id = "new-project-button";
  const collapseProjects = button("", () => setPanelCollapsed("projects", true), {
    className: "button icon-button sidebar-action-button panel-collapse-button",
    ariaLabel: "Collapse Projects panel",
    iconName: "panel-left-contract",
    appearance: "transparent"
  });
  collapseProjects.id = "collapse-projects";
  headingActions.append(collapseProjects, addProject);
  heading.append(textElement("h2", "Projects"), headingActions);
  sidebar.append(heading);
  if (!project) {
    sidebar.append(textElement("p", "Your project workspace will appear here.", "sidebar-empty"));
    renderSettingsFooter();
    return;
  }
  const currentProject = project;

  const navIconNames = {
    project: "document",
    references: "link",
    edition: "edit"
  } as const;
  const navButton = (
    label: string,
    target: View,
    icon: keyof typeof navIconNames
  ): HTMLButtonElement => {
    const active = view.kind === target.kind &&
      (target.kind !== "edition" || (view.kind === "edition" && view.id === target.id));
    const element = button(label, () => openCanvas(
      target.kind === "edition" ? "edition" : target.kind,
      target.kind === "edition" ? target.id : undefined,
      undefined,
      undefined,
      target.kind === "edition" ? `nav-edition-${target.id}` : `nav-${target.kind}`
    ), {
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
  primary.id = "project-nav-group";
  const projectName = currentProject.name || "Untitled project";
  const projectHeading = document.createElement("div");
  projectHeading.className = "project-nav-heading";
  const projectChildren = document.createElement("div");
  projectChildren.className = "project-tree-children";
  projectChildren.id = "project-children";
  projectChildren.setAttribute("role", "group");
  projectChildren.setAttribute("aria-label", `${projectName} items`);
  const projectToggle = button("", () => {
    projectTreeExpanded = !projectTreeExpanded;
    updateProjectTreeToggle();
  }, {
    className: "button icon-button sidebar-action-button project-tree-toggle",
    ariaLabel: `${projectTreeExpanded ? "Collapse" : "Expand"} ${projectName}`,
    iconName: projectTreeExpanded ? "chevron-down" : "chevron-right",
    appearance: "transparent"
  });
  projectToggle.id = "toggle-project-tree";
  const updateProjectTreeToggle = (): void => {
    const label = `${projectTreeExpanded ? "Collapse" : "Expand"} ${projectName}`;
    projectChildren.hidden = !projectTreeExpanded;
    updateFluentButton(projectToggle, {
      icon: projectTreeExpanded ? "chevron-down" : "chevron-right",
      tooltip: label,
      ariaLabel: label
    });
    const control = projectToggle.querySelector("button");
    control?.setAttribute("aria-controls", projectChildren.id);
    control?.setAttribute("aria-expanded", String(projectTreeExpanded));
  };
  updateProjectTreeToggle();
  const projectTitle = textElement("span", projectName, "project-nav-title");
  projectTitle.title = projectName;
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
    renderAddLinkForm();
  }, {
    className: "button icon-button sidebar-action-button",
    ariaLabel: "Add reference",
    iconName: "add",
    appearance: "transparent",
    disabled: isWorkspaceBusy()
  });
  addReference.id = "add-reference-nav";
  projectHeading.append(projectToggle, projectFolder, projectTitle, addEditionButton);
  projectChildren.append(navButton("Project details", { kind: "project" }, "project"));
  const referenceRow = document.createElement("div");
  referenceRow.className = "project-nav-row";
  referenceRow.append(navButton("References", { kind: "references" }, "references"), addReference);
  projectChildren.append(referenceRow);

  const editions = document.createElement("div");
  editions.className = "project-editions";
  editions.append(textElement("span", "EDITIONS", "project-editions-heading"));
  const editionList = document.createElement("div");
  editionList.className = "project-edition-list";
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
  sidebar.append(primary);
  renderSettingsFooter();
}

function renderContent(): void {
  content.replaceChildren();
  if (chatState && !chatState.activeCanvasInstanceId) {
    const empty = document.createElement("div");
    empty.className = "empty-panel";
    empty.append(
      textElement("h2", "No editor is open."),
      textElement("p", "Use project navigation to open an editor.")
    );
    content.append(empty);
    return;
  }
  if (!project) {
    const welcome = document.createElement("div");
    welcome.className = "welcome";
    const mark = textElement("span", "D", "welcome-mark");
    mark.setAttribute("aria-hidden", "true");
    welcome.append(mark);
    welcome.append(textElement("p", "DEMO AUTHORING", "eyebrow"));
    welcome.append(textElement("h1", "Plan a clear story for your demo."));
    welcome.append(textElement(
      "p",
      "Create a project, add references, and shape an edition with ordered cues and actions.",
      "welcome-copy"
    ));
    const actions = document.createElement("div");
    actions.className = "welcome-actions";
    actions.append(button("Create a project", openNewProject, { className: "button button-primary" }));
    actions.append(button("Open a project", openProject, { className: "button button-quiet" }));
    welcome.append(actions);
    const recent = document.createElement("section");
    recent.className = "recent-projects";
    recent.setAttribute("aria-labelledby", "recent-projects-title");
    recent.append(textElement("h2", "Recent projects", "recent-projects-title"));
    recent.append(textElement(
      "p",
      "Removing a project from this list does not delete its files.",
      "recent-projects-help"
    ));
    const listStatus = textElement(
      "p",
      recentProjectsLoading ? "Loading recent projects…" :
        recentProjectsError ?? (recentProjects.length === 0 ? "No recent projects." : ""),
      "recent-projects-status"
    );
    listStatus.setAttribute("role", recentProjectsError ? "alert" : "status");
    listStatus.setAttribute("aria-live", "polite");
    listStatus.classList.toggle("notice-error", Boolean(recentProjectsError));
    recent.append(listStatus);
    if (!recentProjectsLoading && recentProjects.length > 0) {
      const list = document.createElement("ul");
      list.className = "recent-project-list";
      for (const entry of recentProjects) {
        const row = document.createElement("li");
        row.className = "recent-project-row";
        const open = button("", () => openRecentProject(entry.projectFilePath), {
          className: "recent-project-open",
          ariaLabel: `Open ${entry.name}`
        });
        open.title = entry.projectFilePath;
        open.append(
          textElement("span", entry.name, "recent-project-name"),
          textElement("span", entry.projectFilePath, "recent-project-path")
        );
        const remove = button("Remove from recent projects", () =>
          removeRecentProject(entry.projectFilePath), {
            className: "button button-quiet recent-project-remove",
            disabled: isWorkspaceBusy(),
            ariaLabel: `Remove ${entry.name} from recent projects`
          });
        row.append(open, remove);
        list.append(row);
      }
      recent.append(list);
    }
    welcome.append(recent);
    content.append(welcome);
    return;
  }

  if (view.kind === "project") {
    renderProject();
  } else if (view.kind === "references") {
    renderReferences();
  } else {
    const edition = findEdition(view.id);
    if ((editionCanvasPanes.get(edition.id) ?? "editor") === "changes") {
      renderEditionChanges(edition);
    } else {
      renderEdition(edition);
    }
  }
}

function renderProject(): void {
  if (!project) {
    return;
  }
  const page = document.createElement("div");
  page.className = "page";
  const heading = document.createElement("div");
  heading.className = "page-heading";
  heading.append(
    textElement("p", "PROJECT", "eyebrow"),
    textElement("h1", "Project details"),
    textElement("p", "Set the project context and keep its reference library in one place.", "page-description")
  );
  const fields = document.createElement("div");
  fields.className = "form-stack";
  const name = inputField(project.name, (value) => {
    if (project) {
      project.name = value;
      changed();
      projectLabel.textContent = value || "Untitled project";
    }
  });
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
    description,
    "Only this description, fixed app instructions, and the output schema are sent when you approve a Copilot draft."
  ));
  const summary = document.createElement("div");
  summary.className = "summary-strip";
  summary.append(summaryItem("References", String(project.references.length)));
  summary.append(summaryItem("Editions", String(project.editions.length)));
  page.append(heading, fields, summary);
  content.append(page);
}

function summaryItem(label: string, value: string): HTMLElement {
  const item = document.createElement("div");
  item.className = "summary-item";
  item.append(textElement("span", label, "summary-label"));
  item.append(textElement("strong", value));
  return item;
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
    textElement("p", "PROJECT LIBRARY", "eyebrow"),
    textElement("h1", "References"),
    textElement(
      "p",
      "References belong to the project. Editions link to them by ID. They do not add story cues or actions.",
      "page-description"
    )
  );
  const actions = document.createElement("div");
  actions.className = "toolbar-row";
  actions.append(button("Add link", () => renderAddLinkForm(), { className: "button button-primary" }));
  actions.append(button("Add screenshot", () => importMedia("screenshot")));
  actions.append(button("Add walkthrough video", () => importMedia("walkthroughVideo")));
  page.append(heading, actions);

  const addForm = document.createElement("div");
  addForm.id = "add-link-form";
  addForm.className = "inline-form hidden";
  page.append(addForm);

  if (project.references.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-panel";
    empty.append(textElement("h2", "No references yet"));
    empty.append(textElement("p", "Add an HTTP or HTTPS link, or copy a supported image or video into this project."));
    page.append(empty);
  } else {
    const list = document.createElement("div");
    list.className = "reference-list";
    for (const reference of project.references) {
      list.append(referenceRow(reference));
    }
    page.append(list);
  }
  content.append(page);
}

function renderAddLinkForm(): void {
  const form = document.querySelector<HTMLElement>("#add-link-form");
  if (!form) {
    return;
  }
  form.classList.remove("hidden");
  form.replaceChildren();
  form.append(textElement("h2", "Add a link"));
  const kind = selectField([
    { value: "webPage", label: "Web page" },
    { value: "figma", label: "Figma" }
  ], "webPage", () => undefined);
  const title = inputField("", () => undefined);
  title.placeholder = "For example, Product overview";
  const url = inputField("", () => undefined);
  url.placeholder = "https://";
  url.type = "url";
  const notes = inputField("", () => undefined, { multiline: true, rows: 2 });
  const row = document.createElement("div");
  row.className = "form-grid";
  row.append(labelFor("Link type", kind), labelFor("Title", title));
  form.append(row, labelFor("URL", url), labelFor("Notes", notes));
  const controls = document.createElement("div");
  controls.className = "dialog-actions";
  controls.append(button("Cancel", () => {
    form.classList.add("hidden");
    form.replaceChildren();
  }));
  controls.append(button("Add link", () => {
    if (!project) {
      return;
    }
    const value = url.value.trim();
    if (!value) {
      url.focus();
      throw new Error("Enter an HTTP or HTTPS link.");
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(value);
    } catch {
      url.focus();
      throw new Error("Enter an absolute HTTP or HTTPS link.");
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      url.focus();
      throw new Error("Use an HTTP or HTTPS link.");
    }
    const reference: DemoReference = {
      id: newId(),
      kind: kind.value as "webPage" | "figma",
      uri: value
    };
    const titleValue = title.value.trim();
    const notesValue = notes.value.trim();
    if (titleValue) {
      reference.title = titleValue;
    }
    if (notesValue) {
      reference.notes = notesValue;
    }
    project.references.push(reference);
    changed();
    render();
    setNotice("Link added. Save the project to keep this change.");
  }, { className: "button button-primary" }));
  form.append(controls);
}

function referenceRow(reference: DemoReference): HTMLElement {
  const row = document.createElement("article");
  row.className = "reference-row";
  const details = document.createElement("div");
  details.className = "reference-details";
  const title = reference.title?.trim() || reference.uri.split("/").at(-1) || reference.uri;
  const heading = document.createElement("div");
  heading.className = "reference-title-row";
  heading.append(textElement("h2", title));
  heading.append(textElement("span", reference.kind, "kind-badge"));
  details.append(heading);
  details.append(textElement("p", reference.uri, "reference-uri"));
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
  const actions = document.createElement("div");
  actions.className = "reference-actions";
  if (reference.kind === "webPage" || reference.kind === "figma") {
    actions.append(button("Open link", () => window.demoCreator.openReference(reference.id), {
      disabled: !unchanged
    }));
  } else {
    actions.append(button("Preview", () => showPreview(reference), {
      disabled: !unchanged
    }));
  }
  actions.append(button("Edit", () => editReference(reference.id)));
  actions.append(button("Remove", () => removeReference(reference.id), {
    disabled: linkedEditions.length > 0
  }));
  if (linkedEditions.length > 0) {
    actions.append(textElement("small", "Unlink it from each edition before removal.", "action-hint"));
  }
  row.append(details, actions);
  return row;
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
  heading.append(textElement("span", "REFERENCE", "eyebrow"));
  heading.append(textElement("h2", "Edit reference"));
  heading.append(textElement("p", "The saved file path cannot be changed here. To replace media, add a new reference first."));
  form.append(heading);
  if (reference.kind === "webPage" || reference.kind === "figma") {
    const kind = selectField([
      { value: "webPage", label: "Web page" },
      { value: "figma", label: "Figma" }
    ], reference.kind, () => undefined);
    const uri = inputField(reference.uri, () => undefined);
    uri.type = "url";
    form.append(labelFor("Link type", kind), labelFor("URL", uri));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      run(() => {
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
        reference.kind = kind.value as "webPage" | "figma";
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
  form.append(labelFor("Title", title), labelFor("Notes", notes));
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
  changed();
  render();
  setNotice("Reference removed from the working project. Save to remove its copied file.");
}

async function importMedia(kind: "screenshot" | "walkthroughVideo"): Promise<void> {
  if (!project) {
    throw new Error("Create or open a project first.");
  }
  const uri = await window.demoCreator.importMedia(kind);
  if (!uri) {
    return;
  }
  const reference: DemoReference = {
    id: newId(),
    kind,
    uri
  };
  reference.title = uri.split("/").at(-1) ?? uri;
  project.references.push(reference);
  changed();
  render();
  setNotice("Media copied into the project. Save the project to keep this reference.");
}

async function showPreview(reference: DemoReference): Promise<void> {
  previewContent.replaceChildren();
  previewError.textContent = "";
  try {
    const preview = await window.demoCreator.previewReference(reference.id);
    if (preview.mimeType.startsWith("image/")) {
      const image = document.createElement("img");
      image.alt = reference.title ?? "Reference image";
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
    previewDialog.showModal();
  } catch (error) {
    previewError.textContent = error instanceof Error ? error.message : String(error);
    previewDialog.showModal();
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
  setNotice("Edition added. Save the project to keep this change.");
}

function renderEdition(edition: Edition): void {
  if (!project) {
    return;
  }
  const page = document.createElement("div");
  page.className = "page";
  const heading = document.createElement("div");
  heading.className = "page-heading edition-heading";
  const titleArea = document.createElement("div");
  titleArea.append(textElement("p", "EDITION", "eyebrow"));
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
      nav.textContent = value || "Untitled edition";
    }
  });
  nameInput.id = "edition-title";
  nameInput.className = "edition-title-input";
  nameInput.setAttribute("aria-label", "Edition name");
  titleArea.append(nameInput);
  const badge = textElement("span", edition.reviewState === "reviewed" ? "Reviewed" : "Draft");
  badge.id = "review-state-badge";
  badge.className = `state-badge ${edition.reviewState}`;
  heading.append(titleArea, badge);
  page.append(heading);

  const editionDescription = inputField(edition.description ?? "", (value) => {
    if (value) {
      edition.description = value;
    } else {
      delete edition.description;
    }
    changed(edition);
  }, { multiline: true, rows: 3, placeholder: "Optional edition notes" });
  page.append(labelFor("Edition description", editionDescription));

  const referenceSection = makeSection(
    "Reference links",
    project.references.length
      ? "Choose project references for this edition."
      : "Add project references before linking them to this edition."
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

  if (chatCandidate?.editionId === edition.id ||
      chatBatchCandidate?.editions.some((item) => item.editionId === edition.id)) {
    page.append(renderEditionChatDiff(edition));
  }

  const storySection = makeSection(
    "Story plan",
    "Cues and planned actions are authoring notes. They do not run the demo."
  );
  const storyTools = document.createElement("div");
  storyTools.className = "toolbar-row story-tools";
  const descriptionSaved = project.description === savedProject?.description;
  storyTools.append(textElement(
    "p",
    descriptionSaved
      ? "A draft request sends only the saved project description, fixed app instructions, and output schema."
      : "Save the project description before you request a draft.",
    "privacy-note"
  ));
  const modelSelect = selectField(
    modelChoices.map((choice) => ({ value: choice.id, label: choice.name })),
    selectedModelId,
    (value) => {
      selectedModelId = value;
    }
  );
  modelSelect.id = "model-choice";
  modelSelect.disabled = !copilotReady || modelChoices.length === 0;
  storyTools.append(labelFor("Copilot model", modelSelect));
  const generateButton = button(
    generating ? "Generating…" : "Generate draft",
    requestDraft,
    {
      className: "button button-primary",
      disabled: !copilotReady || !selectedModelId || !project.description.trim() ||
        !descriptionSaved || generating
    }
  );
  storyTools.append(generateButton);
  storySection.append(storyTools);
  if (!copilotReady) {
    const connectionStatus = textElement(
      "p",
      copilotStatusIsError
        ? `${copilotStatusMessage} Open Settings to check Copilot again.`
        : "Check Copilot in Settings before requesting a draft.",
      `generation-connection-status${copilotStatusIsError ? " generation-connection-error" : ""}`
    );
    connectionStatus.id = "generation-copilot-status";
    connectionStatus.setAttribute("role", copilotStatusIsError ? "alert" : "status");
    generateButton.setAttribute("aria-describedby", connectionStatus.id);
    storySection.append(connectionStatus);
  }
  const review = textElement(
    "p",
    edition.reviewState === "reviewed"
      ? "This edition is marked as reviewed."
      : "Review the story and planned actions before you mark this edition as reviewed.",
    "review-note"
  );
  storySection.append(review);
  const cueList = document.createElement("div");
  cueList.className = "cue-list";
  if (edition.story.cues.length === 0) {
    cueList.append(textElement(
      "p",
      "No cues yet. Add one to start the story plan.",
      "empty-inline"
    ));
  }
  edition.story.cues.forEach((cue, index) => {
    cueList.append(renderCue(edition, cue, index));
  });
  const cueActions = document.createElement("div");
  cueActions.className = "section-actions";
  cueActions.append(button("Add cue", () => {
    edition.story.cues.push({ id: newId(), narration: "", actions: [] });
    changed(edition, true);
    render();
  }, { className: "button button-quiet" }));
  cueActions.append(button(
    edition.reviewState === "reviewed" ? "Reviewed" : "Mark reviewed",
    () => markReviewed(edition),
    {
      className: "button button-primary",
      disabled: edition.reviewState === "reviewed" || isDirty() || projectConflict || saving
    }
  ));
  if (isDirty()) {
    cueActions.append(textElement("small", "Save your edits before marking the plan reviewed.", "action-hint"));
  }
  cueActions.append(button("Remove edition", () => removeEdition(edition.id), {
    className: "button button-danger"
  }));
  storySection.append(cueList, cueActions);
  page.append(storySection);

  if (candidate?.editionId === edition.id) {
    page.append(renderCandidate(edition));
  }
  content.append(page);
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
  const top = document.createElement("div");
  top.className = "cue-heading";
  const selectCue = button(`Cue ${index + 1}`, () => selectCanvasItem(edition.id, cue.id), {
    className: "canvas-item-select",
    ariaLabel: `Select cue ${index + 1}`
  });
  selectCue.id = `select-cue-${cue.id}`;
  selectCue.setAttribute("aria-pressed", String(selected));
  top.append(selectCue);
  const reorder = document.createElement("div");
  reorder.className = "reorder-actions";
  reorder.append(iconButton("chevron-up", () => moveCue(edition, index, -1),
    `Move cue ${index + 1} up`, index === 0));
  reorder.append(iconButton("chevron-down", () => moveCue(edition, index, 1),
    `Move cue ${index + 1} down`, index === edition.story.cues.length - 1));
  reorder.append(button("Remove", () => removeCue(edition, cue.id), {
    className: "text-button"
  }));
  top.append(reorder);
  card.append(top);

  const narration = inputField(cue.narration, (value) => {
    cue.narration = value;
    changed(edition, true);
  }, { multiline: true, rows: 3, placeholder: "What should the audience hear?" });
  card.append(labelFor("Narration", narration));

  const actionsTitle = document.createElement("div");
  actionsTitle.className = "subsection-heading";
  actionsTitle.append(textElement("h4", "Planned actions"));
  actionsTitle.append(button("Add action", () => {
    cue.actions.push({ id: newId(), kind: "click", summary: "" });
    changed(edition, true);
    render();
  }, { className: "text-button" }));
  card.append(actionsTitle);
  if (cue.actions.length === 0) {
    card.append(textElement("p", "No planned actions for this cue.", "empty-inline"));
  }
  cue.actions.forEach((action, actionIndex) => {
    card.append(renderAction(edition, cue, action, actionIndex));
  });

  const details = document.createElement("details");
  details.className = "component-ref-details";
  const summary = document.createElement("summary");
  summary.append(document.createTextNode("Optional Pack component IDs"));
  const existing = cue.componentRef;
  const completeComponentRef = Boolean(
    existing?.packId.trim() && existing.packVersion.trim() && existing.componentId.trim()
  );
  const verificationStatus = textElement("span", "Unverified", "component-ref-status");
  verificationStatus.hidden = !completeComponentRef;
  summary.append(verificationStatus);
  details.append(summary);
  details.append(textElement(
    "p",
    "These IDs are stored as an optional reference only. M1 does not resolve a Pack.",
    "section-description"
  ));
  const packId = inputField(existing?.packId ?? "", () => undefined);
  const packVersion = inputField(existing?.packVersion ?? "", () => undefined);
  const componentId = inputField(existing?.componentId ?? "", () => undefined);
  const fields = [
    ["Pack ID", packId],
    ["Pack version", packVersion],
    ["Component ID", componentId]
  ] as const;
  const changeRef = () => {
    const values = {
      packId: packId.value.trim(),
      packVersion: packVersion.value.trim(),
      componentId: componentId.value.trim()
    };
    verificationStatus.hidden = !Object.values(values).every(Boolean);
    if (Object.values(values).some(Boolean)) {
      cue.componentRef = values;
    } else {
      delete cue.componentRef;
    }
    changed(edition, true);
  };
  for (const [label, control] of fields) {
    control.addEventListener("input", changeRef);
    details.append(labelFor(label, control));
  }
  card.append(details);
  return card;
}

function renderAction(
  edition: Edition,
  cue: Cue,
  action: PlannedAction,
  index: number
): HTMLElement {
  const row = document.createElement("div");
  row.className = "action-row";
  const kind = selectField(
    actionKinds.map((value) => ({ value, label: value })),
    action.kind,
    (value) => {
      action.kind = value as PlannedAction["kind"];
      changed(edition, true);
    }
  );
  const summary = inputField(action.summary, (value) => {
    action.summary = value;
    changed(edition, true);
  }, { placeholder: "Describe the intended action" });
  const target = inputField(action.target ?? "", (value) => {
    const normalized = value.trim();
    if (normalized) {
      action.target = normalized;
    } else {
      delete action.target;
    }
    changed(edition, true);
  }, { placeholder: "Optional target" });
  const fields = document.createElement("div");
  fields.className = "action-fields";
  fields.append(labelFor("Action", kind), labelFor("Summary", summary), labelFor("Target", target));
  const controls = document.createElement("div");
  controls.className = "reorder-actions action-order";
  const activeCanvas = chatState?.canvases.find((canvas) =>
    canvas.instanceId === chatState?.activeCanvasInstanceId
  );
  const selected = activeCanvas?.type === "edition" &&
    activeCanvas.editionId === edition.id &&
    activeCanvas.selectedActionId === action.id;
  row.classList.toggle("action-row-selected", selected);
  const selectAction = button(`Select action ${index + 1}`, () =>
    selectCanvasItem(edition.id, cue.id, action.id), {
      className: "canvas-item-select",
      ariaLabel: `Select action ${index + 1}`
    });
  selectAction.id = `select-action-${action.id}`;
  selectAction.setAttribute("aria-pressed", String(selected));
  controls.append(selectAction);
  controls.append(iconButton("chevron-up", () => moveAction(edition, cue, index, -1),
    `Move action ${index + 1} up`, index === 0));
  controls.append(iconButton("chevron-down", () => moveAction(edition, cue, index, 1),
    `Move action ${index + 1} down`, index === cue.actions.length - 1));
  controls.append(button("Remove", () => removeAction(edition, cue, action.id), {
    className: "text-button"
  }));
  row.append(fields, controls);
  return row;
}

function moveCue(edition: Edition, index: number, offset: number): void {
  const next = index + offset;
  if (next < 0 || next >= edition.story.cues.length) {
    return;
  }
  [edition.story.cues[index], edition.story.cues[next]] =
    [edition.story.cues[next]!, edition.story.cues[index]!];
  changed(edition, true);
  render();
}

function moveAction(edition: Edition, cue: Cue, index: number, offset: number): void {
  const next = index + offset;
  if (next < 0 || next >= cue.actions.length) {
    return;
  }
  [cue.actions[index], cue.actions[next]] = [cue.actions[next]!, cue.actions[index]!];
  changed(edition, true);
  render();
}

function removeCue(edition: Edition, cueId: string): void {
  edition.story.cues = edition.story.cues.filter((cue) => cue.id !== cueId);
  changed(edition, true);
  render();
}

function removeAction(edition: Edition, cue: Cue, actionId: string): void {
  cue.actions = cue.actions.filter((action) => action.id !== actionId);
  changed(edition, true);
  render();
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
  setNotice("Edition removed. Save the project to keep this change.");
}

async function markReviewed(edition: Edition): Promise<void> {
  validateReviewedPlan(edition);
  if (!project) {
    return;
  }
  const next = structuredClone(project);
  const nextEdition = next.editions.find((item) => item.id === edition.id);
  if (!nextEdition) {
    throw new Error("This edition is no longer in the project.");
  }
  nextEdition.reviewState = "reviewed";
  await saveProject(next);
  setNotice("Edition marked as reviewed and saved.");
}

function showCloseDialog(): void {
  const recoveringMetadata = metadataNeedsRetry;
  closeTitle.textContent = recoveringMetadata ? "Chat and canvas state is not saved" : "Save your changes?";
  closeDescription.textContent = recoveringMetadata
    ? "Retry saving your chat and canvas state before you close, or cancel to keep the app open."
    : "Your project has unsaved changes.";
  discardAndCloseButton.hidden = recoveringMetadata;
  saveAndCloseButton.textContent = recoveringMetadata ? "Retry save and close" : "Save";
  closeDialog.showModal();
}

async function handleWindowCloseRequest(): Promise<void> {
  if (closeRequestActive) {
    return;
  }
  closeRequestActive = true;
  closeError.textContent = "";
  try {
    if (chatBusy || generating) {
      setNotice("Wait for the current operation to finish before closing the window.", true);
      await window.demoCreator.resolveWindowClose(false);
      return;
    }
    if (activeSave) {
      try {
        await activeSave;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setNotice(`The save failed. The window will stay open. ${message}`, true);
        await window.demoCreator.resolveWindowClose(false);
        return;
      }
    }
    await metadataSaveQueue;
    if (!isDirty() && !metadataNeedsRetry) {
      await window.demoCreator.resolveWindowClose(true);
      return;
    }
    showCloseDialog();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setNotice(message, true);
    await window.demoCreator.resolveWindowClose(false);
  } finally {
    closeRequestActive = false;
  }
}

async function saveAndClose(): Promise<void> {
  closeError.textContent = "";
  const saveAndCloseButton = mustGet<HTMLButtonElement>("#save-and-close");
  saveAndCloseButton.disabled = true;
  try {
    if (isDirty()) {
      await saveProject();
    } else if (metadataNeedsRetry && !(await persistChatState())) {
      throw new Error("Chat and canvas state is still not saved. Retry or cancel to keep the app open.");
    }
    if (metadataNeedsRetry) {
      throw new Error("Chat and canvas state is still not saved. Retry or cancel to keep the app open.");
    }
    await window.demoCreator.resolveWindowClose(true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    closeError.textContent = `Could not save your changes. The window will stay open. ${message}`;
    setNotice(message, true);
  } finally {
    saveAndCloseButton.disabled = false;
  }
}

async function discardAndClose(): Promise<void> {
  closeError.textContent = "";
  if (metadataNeedsRetry) {
    closeError.textContent = "Save chat and canvas state before you close the app.";
    return;
  }
  closeDialog.close();
  try {
    await window.demoCreator.resolveWindowClose(true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setNotice(message, true);
    closeDialog.showModal();
  }
}

async function cancelClose(): Promise<void> {
  closeError.textContent = "";
  closeDialog.close();
  try {
    await window.demoCreator.resolveWindowClose(false);
  } catch (error) {
    setNotice(error instanceof Error ? error.message : String(error), true);
  }
}

function renderCandidate(edition: Edition): HTMLElement {
  if (!candidate) {
    return document.createElement("div");
  }
  const section = makeSection(
    "Draft comparison",
    "This candidate is separate from the saved plan. Accepting it saves the story and keeps the edition in Draft state."
  );
  section.classList.add("candidate-section");
  const panes = document.createElement("div");
  panes.className = "comparison-grid";
  panes.append(storyPane("Current plan", edition.story));
  panes.append(storyPane("Copilot candidate", candidate.story));
  section.append(panes);
  const descriptionChanged = candidate.sourceDescription !== project?.description;
  if (descriptionChanged) {
    section.append(textElement(
      "p",
      "The project description changed after this draft was created. Discard it and request a new draft.",
      "notice-error"
    ));
  }
  const actions = document.createElement("div");
  actions.className = "section-actions";
  actions.append(button("Discard candidate", () => {
    candidate = null;
    render();
    setNotice("Candidate discarded. The saved plan was not changed.");
  }));
  actions.append(button("Accept draft", () => acceptDraft(), {
    className: "button button-primary",
    disabled: saving || generating || descriptionChanged
  }));
  section.append(actions);
  return section;
}

function storyPane(title: string, story: Story): HTMLElement {
  const pane = document.createElement("div");
  pane.className = "story-pane";
  pane.append(textElement("h3", title));
  if (story.cues.length === 0) {
    pane.append(textElement("p", "No cues.", "empty-inline"));
  }
  story.cues.forEach((cue, index) => {
    const item = document.createElement("article");
    item.className = "story-preview-cue";
    item.append(textElement("strong", `Cue ${index + 1}`));
    item.append(textElement("p", cue.narration || "No narration."));
    if (cue.actions.length > 0) {
      const list = document.createElement("ul");
      for (const action of cue.actions) {
        list.append(textElement("li", `${action.kind}: ${action.summary}${action.target ? ` · ${action.target}` : ""}`));
      }
      item.append(list);
    }
    pane.append(item);
  });
  return pane;
}

async function acceptDraft(): Promise<void> {
  if (!project || !candidate || isWorkspaceBusy()) {
    return;
  }
  const currentProject = project;
  const currentCandidate = candidate;
  await saveWhileLocked(async () => {
    const result = await window.demoCreator.acceptDraft(currentProject, version, currentCandidate);
    if (result.kind === "stale") {
      if (candidate === currentCandidate) {
        candidate = { ...currentCandidate, fingerprint: result.currentFingerprint };
      }
      setNotice("The plan changed since this comparison. Review the refreshed comparison, then accept again.");
      return;
    }
    project = structuredClone(result.snapshot.project);
    savedProject = structuredClone(result.snapshot.project);
    savedFingerprint = JSON.stringify(project);
    version = result.snapshot.version;
    projectConflict = false;
    candidate = null;
    chatCandidate = null;
    chatUndoId = null;
    const metadataSaved = await persistChatState(true);
    setNotice(!metadataSaved
      ? "Project saved; chat and canvas state not saved."
      : result.warnings.length
      ? result.warnings.join(" ")
      : "Draft accepted and saved. The edition remains in Draft state.", !metadataSaved);
  });
}

async function requestDraft(): Promise<void> {
  if (isWorkspaceBusy() || !project || !copilotReady || !selectedModelId || !project.description.trim()) {
    return;
  }
  mustGet<HTMLElement>("#consent-description").textContent = savedProject?.description ?? "";
  consentDialog.showModal();
}

async function generateDraft(): Promise<void> {
  if (!project || view.kind !== "edition" || !copilotReady || !selectedModelId || isWorkspaceBusy()) {
    return;
  }
  const edition = findEdition(view.id);
  const sourceProjectId = project.id;
  const sourceDescription = savedProject?.description;
  if (!sourceDescription) {
    throw new Error("Save the project description before you request a draft.");
  }
  const comparison: DraftComparison = {
    editionId: edition.id,
    story: { cues: [] },
    fingerprint: planFingerprint(edition),
    sourceDescription
  };
  const modelId = selectedModelId;
  generating = true;
  consentDialog.close();
  updateHeader();
  renderContent();
  setNotice("Generating a draft from the project description…");
  try {
    comparison.story = await window.demoCreator.generateDraft(modelId);
    if (
      !project ||
      project.id !== sourceProjectId ||
      !project.editions.some((item) => item.id === comparison.editionId)
    ) {
      setNotice("The draft was not added because its project or edition is no longer open.", true);
      return;
    }
    candidate = comparison;
    setNotice("Draft ready. Compare it with the current plan before you accept it.");
  } finally {
    generating = false;
    updateHeader();
    renderContent();
  }
}

function openNewProject(): void {
  mustGet<HTMLInputElement>("#new-project-name").value = "";
  mustGet<HTMLTextAreaElement>("#new-project-description").value = "";
  newProjectDialog.showModal();
}

async function createProject(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (isWorkspaceBusy()) {
    return;
  }
  if (!confirmDiscard()) {
    return;
  }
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
  newProjectDialog.close();
  chatState = null;
  chatCandidate = null;
  chatUndoId = null;
  clearChatRequestDetails();
  applySnapshot(result.snapshot, false, result.projectFilePath);
  view = { kind: "project" };
  await refreshRecentProjects();
  const recoveryNotice = await loadChatState();
  const metadataSaved = await persistChatState(true);
  const notices = [
    !metadataSaved ? "Project saved; chat and canvas state not saved." : "",
    ...result.warnings,
    recoveryNotice,
    metadataSaved && result.warnings.length === 0 && !recoveryNotice ? "Project created and saved." : ""
  ].filter(Boolean);
  setNotice(notices.join(" "), !metadataSaved || result.warnings.length > 0);
}

async function openProject(): Promise<void> {
  await openProjectWith(() => window.demoCreator.openProject());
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
  if (!confirmDiscard()) {
    return;
  }
  await flushChatMetadataBeforeProjectSwitch();
  const result = await open();
  if (!result) {
    return;
  }
  chatState = null;
  chatCandidate = null;
  chatUndoId = null;
  clearChatRequestDetails();
  applySnapshot(result.snapshot, false, result.projectFilePath);
  await refreshRecentProjects();
  const recoveryNotice = await loadChatState();
  setNotice([...result.warnings, recoveryNotice, ...(
    result.warnings.length === 0 && !recoveryNotice ? ["Project opened."] : []
  )].filter(Boolean).join(" "), result.warnings.length > 0);
}

async function refreshRecentProjects(): Promise<RecentProjectsResult> {
  try {
    const result = await window.demoCreator.getRecentProjects();
    recentProjects = result.entries;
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
  return { entries: structuredClone(recentProjects), error: recentProjectsError };
}

async function removeRecentProject(projectFilePath: string): Promise<void> {
  if (isWorkspaceBusy()) {
    return;
  }
  const result = await window.demoCreator.removeRecentProject(projectFilePath);
  recentProjects = result.entries;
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
  renderContent();
}

async function reloadProject(): Promise<void> {
  if (isWorkspaceBusy()) {
    return;
  }
  if (!confirmDiscard()) {
    return;
  }
  await metadataSaveQueue;
  const pendingChatState = metadataNeedsRetry && chatState
    ? structuredClone(chatState)
    : null;
  const snapshot = await window.demoCreator.reloadProject();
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
  setNotice(recoveryNotice || "Project reloaded from disk. Review any draft comparison again.");
}

async function checkCopilot(): Promise<void> {
  if (isWorkspaceBusy()) {
    return;
  }
  checkingCopilot = true;
  copilotReady = false;
  modelChoices = [];
  selectedModelId = "";
  copilotStatusMessage = "Checking Copilot…";
  copilotStatusIsError = false;
  copilotStatus.textContent = copilotStatusMessage;
  copilotStatus.classList.remove("settings-status-error");
  renderContent();
  renderChatPanel();
  updateHeader();
  try {
    const result = await window.demoCreator.checkCopilot();
    copilotReady = result.ready;
    modelChoices = result.models;
    if (!modelChoices.some((choice) => choice.id === selectedModelId)) {
      selectedModelId = modelChoices[0]?.id ?? "";
    }
    copilotStatusMessage = result.message;
    copilotStatusIsError = !result.ready;
  } catch (error) {
    copilotReady = false;
    modelChoices = [];
    selectedModelId = "";
    copilotStatusMessage = `Copilot check failed: ${error instanceof Error ? error.message : String(error)}`;
    copilotStatusIsError = true;
  } finally {
    checkingCopilot = false;
    copilotStatus.textContent = copilotStatusMessage;
    copilotStatus.classList.toggle("settings-status-error", copilotStatusIsError);
    renderContent();
    renderChatPanel();
    updateHeader();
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
mustGet<HTMLButtonElement>("#reload-project-button").addEventListener("click", () => run(reloadProject));
mustGet<HTMLButtonElement>("#save-project-button").addEventListener("click", () => run(() => saveProject()));
checkCopilotButton.addEventListener("click", () => run(checkCopilot));
mustGet<HTMLButtonElement>("#chat-connection-status").addEventListener("click", () => {
  openSettings();
});
settingsSearchInput.addEventListener("input", () => {
  settingsSearchQuery = settingsSearchInput.value.trim().toLocaleLowerCase().replace(/[-_\s]+/g, " ");
  applySettingsSearch();
});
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
newProjectForm.addEventListener("submit", (event) => {
  event.preventDefault();
  run(() => createProject(event));
});
mustGet<HTMLButtonElement>("#cancel-generation").addEventListener("click", () => consentDialog.close());
mustGet<HTMLButtonElement>("#confirm-generation").addEventListener("click", () => run(generateDraft));
const chatForm = mustGet<HTMLFormElement>("#chat-form");
chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  run(sendChatRequest);
});
chatMessageInput.addEventListener("input", (event) => {
  const previous = composerValueBeforeInput;
  const next = chatMessageInput.value;
  updateMentionRanges(previous, next);
  composerValueBeforeInput = next;
  resizeChatComposer();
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
});
let chatImeComposing = false;
chatMessageInput.addEventListener("compositionstart", () => {
  chatImeComposing = true;
});
chatMessageInput.addEventListener("compositionend", () => {
  chatImeComposing = false;
});
chatMessageInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") {
    return;
  }
  if (event.repeat) {
    event.preventDefault();
    return;
  }
  if (event.isComposing || chatImeComposing || event.keyCode === 229) {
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
  run(sendChatRequest);
});
chatEditionSelect.addEventListener("change", () => {
  chatSelectedEditionId = chatEditionSelect.value;
  if (chatState) {
    chatState.selectedEditionId = chatSelectedEditionId || null;
  }
  chatContextMenu.hidden = true;
  chatContextButton.setAttribute("aria-expanded", "false");
  openCanvas("edition", chatSelectedEditionId, undefined, undefined, "chat-edition");
  renderChatPanel();
});
chatModelSelect.addEventListener("change", () => {
  selectedModelId = chatModelSelect.value;
  selectedReasoningEffort = "";
  renderChatPanel();
});
chatModeSelect.addEventListener("change", () => {
  renderChatPanel();
});
chatEffortSelect.addEventListener("change", () => {
  selectedReasoningEffort = chatEffortSelect.value;
  renderChatPanel();
});
chatContextButton.addEventListener("click", () => {
  chatContextMenu.hidden = !chatContextMenu.hidden;
  chatContextButton.setAttribute("aria-expanded", String(!chatContextMenu.hidden));
  if (!chatContextMenu.hidden) {
    positionChatContextMenu();
    chatEditionSelect.querySelector<HTMLButtonElement>('[role="combobox"]')?.focus();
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
mustGet<HTMLButtonElement>("#show-projects").addEventListener("click", () =>
  setPanelCollapsed("projects", false));
mustGet<HTMLButtonElement>("#show-canvas").addEventListener("click", () =>
  setPanelCollapsed("canvas", false));
mustGet<HTMLButtonElement>("#show-chat").addEventListener("click", () =>
  setPanelCollapsed("chat", false));
canvasTabs.addEventListener("keydown", handleEditionCanvasTabKeydown);
configurePanelSplitter(projectsSplitter, "projects");
configurePanelSplitter(chatSplitter, "chat");
window.addEventListener("resize", syncPanelLayout);
mustGet<HTMLButtonElement>("#cancel-chat-save").addEventListener("click", () => {
  chatDirtyDialog.close();
});
mustGet<HTMLButtonElement>("#save-chat-continue").addEventListener("click", () => run(continueChatAfterSave));
retryChatStateButton.addEventListener("click", () => run(async () => {
  if (await persistChatState()) {
    setChatStateMessage("Chat and canvas state saved.");
    setNotice("Chat and canvas state saved.");
  }
}));
mustGet<HTMLButtonElement>("#close-preview").addEventListener("click", () => previewDialog.close());
mustGet<HTMLButtonElement>("#window-minimize").addEventListener("click", () =>
  run(() => window.demoCreator.minimizeWindow()));
mustGet<HTMLButtonElement>("#window-maximize").addEventListener("click", () =>
  run(() => window.demoCreator.toggleMaximizeWindow()));
mustGet<HTMLButtonElement>("#window-close").addEventListener("click", () =>
  run(() => window.demoCreator.requestWindowClose()));
mustGet<HTMLButtonElement>("#save-and-close").addEventListener("click", () => void saveAndClose());
mustGet<HTMLButtonElement>("#discard-and-close").addEventListener("click", () => void discardAndClose());
mustGet<HTMLButtonElement>("#cancel-close").addEventListener("click", () => void cancelClose());
window.demoCreator.onWindowStateChanged(({ maximized }) => updateWindowMaximized(maximized));
window.demoCreator.onWindowCloseRequested(() => void handleWindowCloseRequest());
void window.demoCreator.getWindowState()
  .then(({ maximized }) => updateWindowMaximized(maximized))
  .catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error), true));

render();
void refreshRecentProjects();
void run(checkCopilot);
