import { showInNormalState } from "./window-show.js";
import { AudienceWindow } from "./audience-window.js";
import { registerOutputStreamErrorHandlers } from "./output-stream-errors.js";
import {
  app,
  BrowserWindow,
  ClipboardItem,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  Notification,
  protocol,
  screen,
  session,
  shell,
  WebContentsView,
} from "electron";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { AgentCursorOverlay } from "./agent-cursor-overlay.js";
import { CopilotService, isPendingOriginApprovalError } from "./copilot.js";
import { CopilotClient } from "@microsoft/copilot-sdk";
import {
  reportDiagnosticLoggingFailure,
  sanitizeCopilotUpstreamMessage,
  startMainThreadDelayMonitor,
} from "./copilot-diagnostics.js";
import { z } from "zod";
import { boundedPrototypeStageInput } from "../shared/prototype-stage.js";
import { ResourceService } from "./resource-service.js";
import { LinkMetadataService } from "./link-metadata.js";
import { SafeLinkFetcher } from "./safe-link-fetch.js";
import { PermissionService } from "./permissions.js";
import type {
  PermissionCapability,
  PermissionRequest
} from "../shared/permissions.js";
import { permissionChannels } from "../shared/permissions-ipc.js";
import { sandboxStatusChannels } from "../shared/sandbox-status.js";
import { getSandboxStatus, onSandboxStatus } from "./sandbox-status.js";
import { ResourcePreviewService } from "./resource-preview.js";
import { ImageAnnotationService } from "./image-annotations.js";
import { registerResourcePreviewIpc } from "./resource-preview-ipc.js";
import {
  ReferenceBrowserController,
  type ReferenceBrowserWindow
} from "./reference-browser.js";
import { registerReferenceBrowserIpc } from "./reference-browser-ipc.js";
import { BrowserAgentControl, stopBrowserAfterAbort } from "./browser-agent-control.js";
import { BrowserSession } from "./browser-session.js";
import { bindBrowserTools } from "./browser-tools.js";
import { browserOwnerToken as browserOwnerTokenFromBinding } from "./browser-owner-adapters.js";
import {
  BrowserOriginApprovalManager,
  registerBrowserAgentIpc
} from "./browser-agent-ipc.js";
import { browserAgentChannels } from "../shared/browser-agent.js";
import { ProjectReferenceOwnerResolverV3 } from "./project-reference-owner.js";
import { PackCreatorBrowserOwnerRegistry } from "./pack-creator-owner.js";
import {
  PackCreatorWorkspaceService,
  componentPackIdFromProductName,
  packChatBinding,
} from "./pack-creator-workspace.js";
import { PackDownloadSourceService } from "./pack-download-sources.js";
import { MxcFileDownloadSandbox } from "./file-download-sandbox.js";
import {
  PackIconCollectionWorkspaceService,
  iconPackIdFromProductName,
} from "./pack-icon-collection-workspace.js";
import { PackIconCollectionStore } from "./pack-icon-collection-store.js";
import { PackCreatorEvidenceStore } from "./pack-creator-evidence.js";
import { PackStore } from "./pack-store.js";
import { registerPackWorkspaceIpc } from "./pack-workspace-ipc.js";
import { PackExchangeGitHubService } from "./pack-exchange-github.js";
import { PackExchangeService } from "./pack-exchange-service.js";
import { registerPackExchangeIpc } from "./pack-exchange-ipc.js";
import { packExchangeIpcChannels } from "../shared/pack-exchange.js";
import { registerPackCreatorIpc } from "./pack-creator-ipc.js";
import { packCreatorIpcChannels } from "../shared/pack-creator-ipc.js";
import { packIconCollectionIpcChannels } from "../shared/pack-icon-collection-ipc.js";
import { runAppShutdown } from "./app-shutdown.js";
import { MxcPackBuildWorkerService } from "./pack-build-worker.js";
import { verifyPackBuildWorkerArtifacts } from "./pack-build-worker-artifacts.js";
import { PackLibraryStore } from "./pack-library-store.js";
import { PackPreviewHost } from "./pack-preview-host.js";
import {
  PackPreviewRendererHost,
  registerPackPreviewScheme,
  type PackPreviewWindowOptionsV1,
  type PackPreviewRendererHostOpenV1,
} from "./pack-preview-renderer-host.js";
import { createPackConsumerSmokeAdapter } from "./pack-consumer-smoke-adapter.js";
import { createPackIsolationAcceptanceRunnerV1 } from "./pack-isolation-acceptance.js";
import type { PackPreviewEventV1 } from "../shared/pack-runtime.js";
import {
  MxcPackPreviewIsolation,
  MxcSdkPackPreviewBackend,
} from "./mxc-pack-preview-isolation.js";
import { PackPreviewSettingsStore } from "./pack-preview-settings-store.js";
import {
  PackPreviewLauncherV1,
  PackSplitPreviewIsolationV1,
  PackPreviewWebContentsViewLauncherV1,
} from "./pack-preview-launcher.js";
import {
  packPreviewLayoutChannel,
  packPreviewLayoutSchemaV1,
} from "../shared/pack-preview-layout.js";
import { registerPackPreviewSettingsIpc } from "./pack-preview-settings-ipc.js";
import { configureAuthorVideoTools } from "./video-context.js";
import { VideoToolsStore } from "./video-tools-store.js";
import { registerVideoToolsIpc } from "./video-tools-ipc.js";
import { DemoVideoExport, registerDemoVideoIpc } from "./demo-video-export.js";
import { LocalVoiceService } from "./voice-service.js";
import { FoundryVoiceAdapter } from "./voice-foundry-adapter.js";
import { VoiceModelInstaller } from "./voice-model-installer.js";
import {
  WindowsVoiceProcessSupervisor,
  getFoundryVoiceWorkerPath,
  getVoiceSupervisorManifestPath,
  getVoiceSupervisorPath
} from "./voice-process-supervisor.js";
import { registerLocalVoiceIpc } from "./voice-ipc.js";
import {
  getFoundryVoiceModelCacheDirectory,
  getFoundryVoiceSetupStatus
} from "./voice-runtime-manifest.js";
import { voiceIpcChannels } from "../shared/voice.js";
import { registerReviewScriptClipboardHandler } from "./review-script-clipboard.js";
import { resourceTransferInputs, windowsCopiedFiles } from "./resource-transfer.js";
import type { ResourceIntakeInput } from "./resource-intake.js";
import { ChatMetadataStore } from "./chat-metadata-store.js";
import { readProjectLayout } from "./project-layout.js";
import { registerConversationIpc, sameProjectPath } from "./conversation-ipc.js";
import { registerDirectorIpc } from "./director-ipc.js";
import { directorIpcChannels } from "../shared/director.js";
import { registerDirectorQuickStartIpc } from "./director-quick-starts.js";
import { DirectorBoardStore } from "./director-board-store.js";
import { DirectorBoardQueue } from "./director-board.js";
import { DirectorAdmissionGuard } from "./director-admission.js";
import {
  DirectorWorkerService,
  registerDirectorWorkerIpc,
} from "./director-workers.js";
import { DirectorAgentAdapterRegistry } from "./director-agent-adapters.js";
import { directorWorkerIpcChannels } from "../shared/director-workers.js";
import { registerDirectorBoardIpc } from "./director-board-ipc.js";
import { ProjectBoardRuntime } from "./director-board-runtime.js";
import { DirectorDecisionHistoryStore } from "./director-decisions-store.js";
import { DirectorDecisionService, registerDirectorDecisionsIpc } from "./director-decisions.js";
import { directorDecisionIpcChannels } from "../shared/director-decisions.js";
import {
  DirectorSendService,
  type DirectorTargetCandidate,
  directorPackTaskName,
  directorOwnerStreamEvent,
  directorTimelineMaterialKey,
  registerDirectorSendIpc,
} from "./director-send.js";
import {
  DirectorCreationService,
  registerDirectorCreationIpc,
} from "./director-creation.js";
import { packIntakeResponseSchemaV1 } from "../shared/pack-intake.js";
import { directorCreationSetupDataSchema } from "../shared/director-creation.js";
import {
  directorPackNamesMatch,
  findReusableDirectorPack,
  packSetupFromResponse,
  projectSetupFromResponse,
} from "./director-creation-setup.js";
import { WorkspaceFilesService, registerWorkspaceFilesIpc } from "./workspace-files.js";
import { bindProjectQuestionsToProjectStore, ProjectQuestionProducer } from "./project-questions.js";
import { AgentTasksAdapter, shouldRefreshAgentTasks } from "./agent-tasks.js";
import { PrototypeWorkspace, registerPrototypeIpc } from "./prototype-workspace.js";
import {
  registerPrototypeStageProtocol,
  restrictPrototypeStageNavigation,
} from "./prototype-stage.js";
import { prototypeStageScheme } from "../shared/prototype-stage.js";
import { PackTaskMetadataStore } from "./pack-task-store.js";
import { loadProjectChatState, registerChatBatchIpcHandlers, sendAndRecordChatTurn } from "./chat-ipc.js";
import { ChatService } from "./chat-service.js";
import { chatStreamChannel, type ChatStreamEvent } from "../shared/chat-stream.js";
import type { PackWorkspaceBindingV1 } from "../shared/pack-creator.js";
import {
  sdkCanvasNavigationAckChannel,
  sdkCanvasStatusChannel,
  sdkSessionEventChannel
} from "../shared/sdk-canvas.js";
import { SdkCanvasNavigationBroker } from "./sdk-canvas-navigation.js";
import { registerExternalLinks } from "./external-links.js";
import { acceptCandidate, type DraftComparison } from "../shared/drafts.js";
import type { Story } from "../shared/model.js";
import type { OpenProjectResponse } from "../shared/ipc.js";
import { ProjectStore } from "./project-store.js";
import { ProjectAutosave } from "./project-autosave.js";
import { flushAutosaveBeforeClose, registerProjectAutosaveIpc } from "./project-autosave-ipc.js";
import { autosaveIpcChannels } from "../shared/autosave.js";
import { ProjectLifecycleStore } from "./project-lifecycle-store.js";
import { ProjectSettingsStore } from "./project-settings-store.js";
import { appSettingsChannels } from "../shared/app-settings.js";
import { agentAlertChannels } from "../shared/agent-alerts.js";
import { registerAgentAlerts } from "./agent-alerts.js";
import { AppSettingsStore } from "./app-settings-store.js";
import { registerAppSettingsIpc } from "./app-settings-ipc.js";
import { registerNarrationIpc } from "./narration-ipc.js";
import { SpeechNarrationService } from "./speech-service.js";
import { AzureSpeechProvider } from "./azure-speech-provider.js";
import {
  credentialBinding,
  DECISION_SECRET_KEY_ID,
  readCredentials,
  ModelEndpointSecretStore,
} from "./model-endpoint-secret-store.js";
import { FoundryDecisionClient } from "./foundry-decision-client.js";
import { CustomDecisionClient } from "./custom-decision-client.js";
import { buildBrowserExploreTool, extractGoalText } from "./pack-browser-explore.js";
import { ModelEndpointRelay } from "./model-endpoint-relay.js";
import {
  createProjectWithLifecycle,
  registerProjectLifecycleIpcHandlers,
  type ProjectLifecycleIpcOptions
} from "./project-lifecycle-ipc.js";
import { WelcomeChatStore } from "./welcome-chat-store.js";
import { registerWelcomeChatIpcHandlers } from "./welcome-chat-ipc.js";
import { projectIpcChannels } from "../shared/project-ipc.js";
import { RecentProjectsStore } from "./recent-projects-store.js";
import { isTrustedAppWindow } from "./trusted-app-window.js";
import { validateStory } from "../shared/validation.js";
import {
  runElectronCloseSmoke,
  runElectronAutosaveSuccessSmoke,
  runElectronDiscardSmoke,
  runElectronRecentErrorSmoke,
  runElectronProjectCreationSmoke,
  runDemoEditorSmoke,
  runElectronSmoke,
  runElectronStartupSmoke,
  runPackagedPhysicalReopenSmoke,
  runElectronThemeSmoke,
  createElectronSmokeDraftClientFactory
} from "./electron-smoke.js";

registerOutputStreamErrorHandlers();
registerPackPreviewScheme(protocol, [prototypeStageScheme]);

const electronSmoke = process.argv.includes("--m1-electron-smoke");
const electronThemeSmoke = process.argv.includes("--m1-electron-theme-smoke");
const electronStartupOnly = electronSmoke && process.env.DEMO_CREATOR_SMOKE_STARTUP_ONLY === "true";
const electronSmokeC4Only = electronSmoke && process.env.DEMO_CREATOR_SMOKE_C4_ONLY === "true";
const electronAutosaveOnly = electronSmoke && process.env.DEMO_CREATOR_SMOKE_AUTOSAVE_ONLY === "true";
const electronProjectCreationOnly =
  electronSmoke && process.env.DEMO_CREATOR_SMOKE_PROJECT_CREATION_ONLY === "true";
const electronDemoEditorOnly =
  electronSmoke && process.env.DEMO_CREATOR_SMOKE_DEMO_EDITOR_ONLY === "true";
const smokeProjectDirectory = electronSmoke
  ? requiredString(process.env.DEMO_CREATOR_SMOKE_PROJECT_DIR, "Smoke project folder")
  : undefined;
const smokeRecentErrorProjectDirectory = electronSmoke
  ? requiredString(process.env.DEMO_CREATOR_SMOKE_RECENT_ERROR_PROJECT_DIR, "Recent-list error project folder")
  : undefined;
const smokeMediaPath = electronSmoke
  ? requiredString(process.env.DEMO_CREATOR_SMOKE_MEDIA_PATH, "Smoke media file")
  : undefined;
const smokeExternalSvgPath = electronSmoke
  ? requiredString(process.env.DEMO_CREATOR_SMOKE_EXTERNAL_SVG_PATH, "Smoke external SVG file")
  : undefined;
const smokeUserDataDirectory = electronSmoke
  ? requiredString(process.env.DEMO_CREATOR_SMOKE_USER_DATA, "Smoke user-data folder")
  : undefined;
const packagedEmbeddedPreviewTest = process.argv.includes("--mxc-packaged-embedded-preview-test");
const packagedEmbeddedPreviewTestRoot = packagedEmbeddedPreviewTest
  ? requiredString(process.env.MXC_PACKAGED_EMBEDDED_PREVIEW_ROOT, "Pack preview test folder")
  : undefined;
const smokeRecentProjects = electronSmoke
  ? {
      first: requiredString(process.env.DEMO_CREATOR_SMOKE_RECENT_A, "First recent-project fixture"),
      second: requiredString(process.env.DEMO_CREATOR_SMOKE_RECENT_B, "Second recent-project fixture"),
      missing: requiredString(process.env.DEMO_CREATOR_SMOKE_RECENT_MISSING, "Missing recent-project fixture")
    }
  : undefined;
const smokeOpenProjectPaths = electronSmoke
  ? JSON.parse(requiredString(process.env.DEMO_CREATOR_SMOKE_OPEN_PROJECTS, "Smoke project-open selections")) as string[]
  : [];
let smokeCreatedProjectFilePath: string | undefined;
let smokeMediaSelections = 0;
let smokePhase: "workspace" | "close-save" | "autosave-success" | "discard" | "recent-error" = "workspace";
let smokeFinished = false;
let smokeRecentWriteFailure = false;
let smokeFailNextTrash = electronSmokeC4Only;
let smokeCancelNextProjectOpen = false;
let smokeDraft: Promise<Story> | undefined;
let smokeSaveBarrier: { started: () => void; wait: Promise<void> } | null = null;
let smokeMetadataFailureMarker: string | undefined;
let smokeCloseResponses: number[] = [];
const smokeClosePrompts: Array<{ reason: string; buttons: string[] }> = [];

function holdNextSmokeDraft(): { resolve: (story: Story) => void; reject: (error: Error) => void } {
  let resolve!: (story: Story) => void;
  let reject!: (error: Error) => void;
  smokeDraft = new Promise<Story>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { resolve, reject };
}

function holdNextSmokeSave(): {
  started: Promise<void>;
  release: () => void;
  fail: (error: Error) => void;
} {
  let markStarted!: () => void;
  let release!: () => void;
  let fail!: (error: Error) => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const wait = new Promise<void>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  smokeSaveBarrier = { started: markStarted, wait };
  return { started, release, fail };
}

async function waitForSmokeSave(): Promise<void> {
  if (!electronSmoke || !smokeSaveBarrier) {
    return;
  }
  const barrier = smokeSaveBarrier;
  smokeSaveBarrier = null;
  barrier.started();
  await barrier.wait;
}
if (smokeUserDataDirectory) {
  app.setPath("userData", smokeUserDataDirectory);
  app.setPath("sessionData", path.join(smokeUserDataDirectory, "session-data"));
}
if (packagedEmbeddedPreviewTestRoot) {
  app.setPath("userData", path.join(packagedEmbeddedPreviewTestRoot, "user-data"));
  app.setPath("sessionData", path.join(packagedEmbeddedPreviewTestRoot, "session-data"));
  app.setPath("temp", path.join(packagedEmbeddedPreviewTestRoot, "temp"));
}
// Grayscale text anti-aliasing in every app view, including the Pack preview, so Pack
// fidelity captures match the shared browser, which uses the same switch.
app.commandLine.appendSwitch("disable-lcd-text");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
const singleInstanceProbe = process.argv.includes("--m1-single-instance-probe");
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (singleInstanceProbe) {
  app.exit(hasSingleInstanceLock ? 73 : 0);
}
if (!hasSingleInstanceLock) {
  app.quit();
}
const projectStore = new ProjectStore();
let permissionGeneration = 0;
const permissions = new PermissionService(app.getPath("userData"), async (request) => {
  const window = mainWindow;
  if (!window || window.isDestroyed()) throw new Error("The app window is not available.");
  const choices = ["deny", "once", "session", "workspace", "always"] as const;
  const buttons = ["Deny", "Allow once", "Allow for this session",
    ...(request.workspace ? ["Allow for this workspace"] : []), "Always allow"];
  const available = request.workspace ? choices : choices.filter((choice) => choice !== "workspace");
  const message = request.capability === "network.fetch" ? "Fetch public link metadata?"
    : request.capability === "external.open" ? "Open a link in your browser?"
      : request.capability === "clipboard.write" ? "Copy the review script?"
        : "Apply the proposed project changes?";
  const requirement = permissionRequirement(request.capability);
  const result = await dialog.showMessageBox(window, {
    type: "question", title: "Permission required",
    message,
    detail: `Target: ${request.target}\n${requirement}`,
    buttons, defaultId: 0, cancelId: 0, noLink: true
  });
  return available[result.response] ?? "deny";
}, {
  isToolPermissionsAllowAllEnabled: () => appSettingsStore.isPackBrowserAllSitesEnabledSync()
});
function permissionContext(): { workspace?: string; stillCurrent: () => boolean } {
  const generation = permissionGeneration;
  const window = mainWindow;
  let workspace: string | undefined;
  try { workspace = projectStore.getOpenProjectContext().filePath; } catch { /* No project is open. */ }
  return { ...(workspace ? { workspace } : {}), stillCurrent: () =>
    generation === permissionGeneration && window === mainWindow && !!window &&
    !window.isDestroyed() && !window.webContents.isDestroyed() && !closing };
}
function permissionRequirement(capability: PermissionCapability): string {
  switch (capability) {
    case "network.fetch":
      return "The link must still pass URL, public-address, redirect, and content checks.";
    case "external.open":
      return "The link must still use HTTP or HTTPS and must not contain sign-in details.";
    case "clipboard.write":
      return "The review script must still match the supported clipboard format.";
    case "project.apply":
      return "The proposal must still match the project format, target, and saved revision.";
  }
}
async function authorizePermission(
  request: PermissionRequest,
  signal?: AbortSignal,
  operationStillCurrent?: () => boolean
): Promise<void> {
  const context = permissionContext();
  await permissions.authorize({
    ...request,
    ...(context.workspace ? { workspace: context.workspace } : {})
  }, () => context.stillCurrent() && !signal?.aborted && (operationStillCurrent?.() ?? true));
}
async function openPermittedExternal(url: string): Promise<void> {
  const parsed = new URL(url);
  const target = parsed.origin;
  await authorizePermission({
    capability: "external.open",
    target,
    facts: {
      kind: "external.open",
      origin: target,
      protocol: parsed.protocol === "https:" ? "https:" : "http:",
      hasCredentials: Boolean(parsed.username || parsed.password)
    }
  });
  try { await shell.openExternal(url); }
  catch (error) {
    await permissions.recordOutcome("external.open", target, "failed");
    throw error;
  }
  await permissions.recordOutcome("external.open", target, "succeeded");
}
let recentProjects = new RecentProjectsStore(
  app.getPath("userData"),
  electronSmoke
    ? {
        rename: async (source, destination) => {
          if (smokeRecentWriteFailure) {
            smokeRecentWriteFailure = false;
            throw new Error("Injected recent-project list replacement failure.");
          }
          await rename(source, destination);
        }
      }
    : undefined
);
const appSettingsStore = new AppSettingsStore(app.getPath("userData"));
export const speechService = new SpeechNarrationService(appSettingsStore, new AzureSpeechProvider());
const modelEndpointSecrets = new ModelEndpointSecretStore(app.getPath("userData"));
const modelEndpointRelay = new ModelEndpointRelay();
const projectSettingsStore = new ProjectSettingsStore(app.getPath("userData"), {}, appSettingsStore);
const protectedProjectPaths = electronSmoke
  ? [path.join(app.getPath("userData"), "protected-smoke-path")]
  : [
      app.getAppPath(),
      process.cwd(),
      app.getPath("sessionData"),
      path.join(app.getPath("home"), ".copilot", "session-state")
    ];
const projectLifecycle = new ProjectLifecycleStore({
  userDataDirectory: app.getPath("userData"),
  projectStore,
  recentProjects,
  settingsStore: projectSettingsStore,
  onDeleted: async (projectId, filePath) => {
    const binding = await chatMetadata.readProjectCopilotSession(projectId, filePath);
    if (binding?.created) await copilot.deleteProjectSession(binding);
  },
  trashItem: electronSmoke
    ? async (directoryPath) => {
        if (smokeFailNextTrash) {
          smokeFailNextTrash = false;
          throw new Error("Injected Recycle Bin failure.");
        }
        const recycleDirectory = path.join(app.getPath("userData"), "smoke-recycle-bin");
        await mkdir(recycleDirectory, { recursive: true });
        await rename(directoryPath, path.join(recycleDirectory, randomUUID()));
      }
    : (directoryPath) => shell.trashItem(directoryPath),
  protectedRoots: protectedProjectPaths,
  protectedSubtrees: protectedProjectPaths
});
const copilot = new CopilotService(
  app.getPath("userData"),
  electronSmoke
    ? createElectronSmokeDraftClientFactory(electronProjectCreationOnly)
    : undefined,
  app.isPackaged ? process.resourcesPath : undefined,
  undefined,
  undefined,
  app.isPackaged
    ? path.join(process.resourcesPath, "agent-runtime")
    : path.join(app.getAppPath(), "resources", "agent-runtime")
);
copilot.setCustomModelSettings({
  listEndpoints: () => appSettingsStore.getCustomModelEndpoints(),
  credentialsAvailable: endpoint => readCredentials(modelEndpointSecrets, endpoint).then(() => true, () => false),
  createRelay: async (endpoint, model) => {
    await modelEndpointRelay.start();
    const session = modelEndpointRelay.registerSession({
      endpointId: endpoint.id,
      baseUrl: endpoint.baseUrl,
      providerType: endpoint.type,
      wireApi: endpoint.wireApi ?? "completions",
      deployment: model.deployment,
      getCredential: async () => {
        const credentials = await readCredentials(modelEndpointSecrets, endpoint);
        const saved = await appSettingsStore.getCustomModelEndpoint(endpoint.id);
        if (!saved || saved.credentialRevision !== endpoint.credentialRevision ||
            credentialBinding(saved) !== credentialBinding(endpoint) ||
            !saved.models.some(item => JSON.stringify({ ...item, label: model.label }) === JSON.stringify(model))) {
          throw new Error("The model settings changed. Send the request again.");
        }
        return credentials;
      },
    });
    return {
      baseUrl: session.relayBaseUrl,
      token: session.localToken,
      revoke: session.revoke,
    };
  },
});
async function roleModelDefault(
  role: "chat" | "director-worker",
): Promise<{ modelId: string; reasoningEffort?: string }> {
  const [saved, defaults] = await Promise.all([
    appSettingsStore.getChatModelPreference(),
    appSettingsStore.getModelDefaults(),
  ]);
  const preferred = defaults.defaults[role] ??
    (role === "chat" ? saved.preference?.modelId : undefined) ??
    saved.preference?.modelId;
  const available = copilot.status().models.filter((candidate) =>
    !candidate.unavailableReason);
  const model = available.find((candidate) => candidate.id === preferred) ??
    available.find((candidate) => candidate.id === saved.preference?.modelId) ??
    available[0];
  if (!model) throw new Error("A model is not ready.");
  const savedEffort = saved.preference?.reasoningEffort;
  return {
    modelId: model.id,
    ...(savedEffort && copilot.isReasoningEffortAvailable(model.id, savedEffort)
      ? { reasoningEffort: savedEffort }
      : model.defaultReasoningEffort
        ? { reasoningEffort: model.defaultReasoningEffort }
        : {}),
  };
}
copilot.setDiagnosticLoggingFailureListener(() => reportDiagnosticLoggingFailure({
  showMessageBox: options => mainWindow && !mainWindow.isDestroyed()
    ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options),
  showErrorBox: (title, content) => dialog.showErrorBox(title, content)
}));
const stopMainThreadDelayMonitor = startMainThreadDelayMonitor((event, details) => {
  void copilot.recordLifecycle(event, details).catch(() => undefined);
}, {
  profileDirectory: path.join(app.getPath("userData"), "diagnostics"),
});
registerAppSettingsIpc(
  ipcMain, requireTrustedAppWindow, appSettingsStore,
  model => copilot.isModelAvailable(model),
  (model, effort) => copilot.isReasoningEffortAvailable(model, effort),
  status => {
    for (const candidate of BrowserWindow.getAllWindows()) {
      if (!candidate.isDestroyed()) {
        candidate.webContents.send(appSettingsChannels.packBrowserAllSitesChanged, status);
      }
    }
  },
  () => Notification.isSupported(),
  (status) => {
    for (const candidate of BrowserWindow.getAllWindows()) {
      if (!candidate.isDestroyed()) {
        candidate.webContents.send(appSettingsChannels.alertsChanged, status);
      }
    }
  },
  {
    secretStore: modelEndpointSecrets,
    onChatConfigChanged: (id, revoke) => {
      if (revoke) modelEndpointRelay.revokeEndpoint(id);
      copilot.invalidateCustomCatalog();
    },
    onDecisionConfigChanged: invalidatePackDecisionClient,
  },
);
registerNarrationIpc(ipcMain, requireTrustedAppWindow, speechService);
registerAgentAlerts({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
});
void appSettingsStore.getPackBrowserAllSites().catch(() => undefined);
const resources = new ResourceService(projectStore, projectSettingsStore, copilot,
  electronSmoke ? undefined : new LinkMetadataService(new SafeLinkFetcher(
    undefined, undefined, (origin, signal, facts) =>
      authorizePermission({ capability: "network.fetch", target: origin, facts }, signal),
    (origin, outcome) => permissions.recordOutcome("network.fetch", origin, outcome))));
const videoTools = new VideoToolsStore(app.getPath("userData"), undefined, undefined, appSettingsStore);
const annotations = new ImageAnnotationService(projectStore);
registerResourcePreviewIpc(
  (channel, handler) => ipcMain.handle(channel, handler),
  (event) => requireTrustedAppWindow(event as Electron.IpcMainInvokeEvent),
  projectStore, resources, new ResourcePreviewService(projectStore, videoTools), annotations
);
configureAuthorVideoTools(() => videoTools.requireReady());
registerVideoToolsIpc(
  (channel, handler) => ipcMain.handle(channel, handler),
  (event) => requireTrustedAppWindow(event as Electron.IpcMainInvokeEvent),
  videoTools,
  async () => {
    const result = await dialog.showOpenDialog({ title: "Choose FFmpeg (FFprobe must be in the same folder)",
      properties: ["openFile"], filters: [{ name: "FFmpeg executable", extensions: ["exe"] }] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  },
  openPermittedExternal
);
const chat = new ChatService(
  projectStore,
  copilot,
  () => resources.isBusy,
  (event) => {
    if (mainWindow && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(chatStreamChannel, event);
    forwardDirectorOwnerStream(event);
  },
  (projectId, facts, stillCurrent) => authorizePermission({
    capability: "project.apply",
    target: projectId,
    facts
  }, undefined, stillCurrent),
  async () => {},
  () => packLibrary.listAcceptedPackReferences(""),
  (pin) => prototypeWorkspace.loadAppliedPrototype(pin.prototypeId, pin.revision, pin.contentHash),
);
function projectOperationBusy(): boolean { return chat.isBusy || resources.isBusy; }
const reviewedPageChatBindings = new Map<string, {
  sessionId: string;
  userMessageId: string;
  message: string;
  editionIds: string[];
}>();
const autosave = new ProjectAutosave(projectStore, {
  beforeSave: async () => {
    if (projectOperationBusy()) {
      throw Object.assign(new Error("Wait for the current project operation to finish."), { code: "EBUSY" });
    }
    await waitForSmokeSave();
  },
  onSaved: async () => {
    chat.invalidateForProjectWrite();
    const context = projectStore.getOpenProjectContext();
    const catalog = await recentProjects.renameExisting(context.filePath, context.project.name);
    return catalog.error ? ["The project was saved, but its recent-project name was not updated."] : [];
  }
});
const chatMetadata = new ChatMetadataStore(app.getPath("userData"), async (source, destination) => {
  if (electronSmoke && smokeMetadataFailureMarker) {
    if (!smokeCreatedProjectFilePath) {
      throw new Error("The smoke project file path was not recorded.");
    }
    const savedProject = projectStore.getOpenProjectContext().project;
    if (JSON.stringify(savedProject).includes(JSON.stringify(smokeMetadataFailureMarker).slice(1, -1))) {
      smokeMetadataFailureMarker = undefined;
      throw Object.assign(new Error("Injected metadata save failure."), { code: "EIO" });
    }
  }
  await rename(source, destination);
});
copilot.setProjectSessionPersistence({
  binding: async (projectId) => {
    const context = projectStore.getOpenProjectContext();
    if (context.project.id !== projectId) {
      throw new Error("The Project Copilot session belongs to another Project.");
    }
    return chatMetadata.projectCopilotSession(context);
  },
  created: async (projectId, sessionId) => {
    const context = projectStore.getOpenProjectContext();
    if (context.project.id !== projectId) {
      throw new Error("The Project Copilot session belongs to another Project.");
    }
    await chatMetadata.markCopilotSessionCreated(context, sessionId);
  },
  canvases: async (projectId, sessionId, openCanvases, bindings) => {
    const context = projectStore.getOpenProjectContext();
    if (context.project.id !== projectId) {
      throw new Error("The Project Copilot session belongs to another Project.");
    }
    await chatMetadata.updateCopilotSessionCanvases(context, sessionId, openCanvases, bindings);
  },
});
const packTaskMetadata = new PackTaskMetadataStore(app.getPath("userData"));
const agentTasks = new AgentTasksAdapter(copilot, chatMetadata, packTaskMetadata);
let invalidateDirector = () => {};
copilot.onAgentTaskEvent((event) => {
  agentTasks.observe(event);
  if (!shouldRefreshAgentTasks(event.event)) return;
  if (event.ownerType === "pack" && event.packId) {
    void packWorkspaces.resolvePackTaskOwner(event.packId)
      .then((packOwner) => agentTasks.refreshPackAfterEvent(packOwner, event.event))
      .catch((error: unknown) => console.error("Pack agent task history could not be saved:", error))
      .finally(() => {
        invalidateDirector();
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.send("conversation:records-changed");
        }
      });
    return;
  }
  if (projectStore.hasOpenProject()) {
    const context = projectStore.getOpenProjectContext();
    if (context.project.id === event.projectId) {
      void agentTasks.refreshAfterEvent(context, event.event)
        .catch((error: unknown) => console.error("Agent task history could not be saved:", error))
        .finally(() => {
          invalidateDirector();
          if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
            mainWindow.webContents.send("conversation:records-changed");
          }
        });
    }
  }
});
const welcomeChatStore = new WelcomeChatStore(app.getPath("userData"));
let mainWindow: BrowserWindow | null = null;
let audienceWindow: AudienceWindow | undefined;
const browserAgentControls = new Map<number, BrowserAgentControl>();
const browserSessions = new Map<number, BrowserSession>();
const agentCursorOverlays = new Map<number, AgentCursorOverlay>();
const browserOriginApprovals = new BrowserOriginApprovalManager();
type ResolvedPackDecisionClient = {
  modelId: string;
  mode: "active";
  client: FoundryDecisionClient | CustomDecisionClient;
  signal: AbortSignal;
} | null;
type CopilotRun = NonNullable<ReturnType<CopilotService["currentRun"]>>;
const runDrivers = new WeakMap<CopilotRun, Promise<ResolvedPackDecisionClient>>();
const runDriverSignals = new WeakMap<CopilotRun, AbortSignal>();
const driverBindings = new Map<string, AbortController>();

function invalidatePackDecisionClient(endpointId?: string): void {
  if (!endpointId) return; // A selection change takes effect on the next run.
  driverBindings.get(endpointId)?.abort();
  driverBindings.delete(endpointId);
}

async function loadPackDecisionClient(): Promise<ResolvedPackDecisionClient> {
  const defaults = await appSettingsStore.getModelDefaults();
  const selected = defaults.defaults.browser ?? (await appSettingsStore.getPackBrowserDriver()).driver;
  if (selected === "standard") return null;
  const [id, modelId] = selected === "decision-1" ? [DECISION_SECRET_KEY_ID] : selected.split("/");
  if (!id) return null;
  const controller = driverBindings.get(id) ?? new AbortController();
  driverBindings.set(id, controller);
  const signal = controller.signal;
  const connection = selected === "decision-1"
    ? (await appSettingsStore.getDecisionConnection()).connection
    : await appSettingsStore.getCustomModelEndpoint(id);
  const fallback = async (reason: string) => {
    await copilot.recordLifecycle("pack-browser-driver-fallback", {
      driver: "standard", modelId: selected, fallbackReason: reason,
    }).catch(() => undefined);
    return null;
  };
  if (!connection) return fallback("The selected Browser connection was removed.");
  const credentials = await readCredentials(modelEndpointSecrets, connection).catch(() => null);
  if (!credentials) return fallback("The selected Browser credentials are unavailable.");
  const destination = "models" in connection ? connection.baseUrl : connection.endpoint;
  if ("models" in connection) {
    const model = connection.models.find(item => item.id === modelId);
    if (connection.role !== "decision" || !model || !connection.readyModelIds?.includes(model.id)) {
      return fallback("Test the selected Browser model in Settings.");
    }
    await copilot.recordLifecycle("pack-browser-driver", { driver: "custom", modelId: selected, destination }).catch(() => undefined);
    return { modelId: model.deployment, mode: "active", signal, client: new CustomDecisionClient(connection, model, credentials) };
  }
  if (!connection.ready || !credentials.apiKey) return fallback("Test Foundry Decision-1 in Settings.");
  await copilot.recordLifecycle("pack-browser-driver", { driver: "decision-1", modelId: selected, destination }).catch(() => undefined);
  return {
    modelId: connection.deployment, mode: "active", signal,
    client: new FoundryDecisionClient({ endpoint: destination, model: connection.deployment, apiKey: credentials.apiKey }),
  };
}

function resolvePackDecisionClient(): Promise<ResolvedPackDecisionClient> {
  const run = copilot.currentRun();
  if (!run) return loadPackDecisionClient();
  const pending = runDrivers.get(run) ?? loadPackDecisionClient().then(resolved => {
    if (resolved) runDriverSignals.set(run, resolved.signal);
    return resolved;
  });
  runDrivers.set(run, pending);
  return pending;
}
copilot.setBrowserToolsProvider((taskName) => {
  if (!mainWindow) return [];
  const referenceWindow = mainWindow as ReferenceBrowserWindow;
  const packOwner = packOwners.getBrowserBinding(referenceWindow);
  const project = projectStore.hasOpenProject() ? projectStore.getOpenProjectContext() : null;
  const owner = taskName?.startsWith("pack-")
    ? packOwner ? browserOwnerTokenFromBinding(packOwner) : null
    : project ? {
        kind: "project" as const,
        id: project.project.id,
        generation: projectReferenceOwners.getBinding(mainWindow as ReferenceBrowserWindow)?.ownerGeneration ?? 1,
        projectVersion: project.version,
      } : null;
  const canvasTools = mainWindow
    ? taskName?.startsWith("pack-")
      ? packWorkspaces.canvasTools(mainWindow as ReferenceBrowserWindow)
      : copilot.canvasTools()
    : [];
  if (taskName?.startsWith("pack-")) {
    if (copilot.currentRun()) void resolvePackDecisionClient().catch(() => undefined);
    const control = mainWindow ? browserAgentControls.get(mainWindow.id) : undefined;
    const exploreTool = control ? buildBrowserExploreTool({
      control: {
        captureBrowserElementSnapshot: () => control.captureBrowserElementSnapshot(owner),
        executeBrowserElementAction: (snapshot, action, _expectedOwner, options) =>
          control.executeBrowserElementAction(snapshot, action, owner, {
            requireActionApproval: true,
            isPlanMode: () => packWorkspaces.isPlanModeRequestActive(referenceWindow),
            isAutoApproveEnabled: () => appSettingsStore.isPackBrowserAllSitesEnabledSync(),
            ...(options?.signal ? { signal: options.signal } : {}),
            ...(options?.isExpired ? { isExpired: options.isExpired } : {}),
            ...(options?.onApprovalWait ? { onApprovalWait: options.onApprovalWait } : {}),
            ...(options?.remainingDeadlineMs ? { remainingDeadlineMs: options.remainingDeadlineMs } : {}),
            ...(options?.riskVerdict ? { riskVerdict: options.riskVerdict } : {}),
          }),
      },
      signal: () => copilot.currentRequestSignal(),
      mode: "active",
      scroll: async (direction, snapshot, signal, approval) => {
        await control.scrollBrowserPage(direction, snapshot, owner, signal, approval);
      },
      generateText: async (goal) => {
        const text = extractGoalText(goal);
        if (!text) {
          throw new Error("TYPE_TEXT requires explicit quoted text in the goal or main-model input.");
        }
        return text;
      },
      resolveClient: resolvePackDecisionClient,
      recordMetrics: (metrics) => copilot.recordLifecycle("pack-browser-explore-metrics", {
        role: "browser-driver",
        modelId: metrics.modelId,
        driver: metrics.driver,
        stopped: metrics.stopped,
        steps: metrics.steps,
        providerCalls: metrics.providerCalls,
        inputTokens: metrics.inputTokens ?? "unavailable",
        outputTokens: metrics.outputTokens ?? "unavailable",
        resultChars: metrics.resultChars,
        fallbackReason: metrics.fallbackReason ?? "",
        toolCallId: metrics.toolCallId ?? "unavailable",
      }),
    }) : null;
    return mainWindow
      ? packWorkspaces.guardQueuedDownloadTools(referenceWindow, [
          ...(browserAgentControls.has(mainWindow.id)
            ? bindBrowserTools(browserAgentControls.get(mainWindow.id)!, { owner, mode: "pack" })
            : []),
          ...(exploreTool ? [exploreTool] : []),
          ...canvasTools,
          ...packWorkspaces.acquisitionTools(referenceWindow),
          ...packWorkspaces.componentEvidenceTools(referenceWindow),
          ...packWorkspaces.workspaceTools(referenceWindow),
          ...packWorkspaces.iconWorkspaceTools(referenceWindow),
        ])
      : [];
  }
  return mainWindow
    ? chat.guardStoryPlanTools([
        ...(browserAgentControls.has(mainWindow.id)
          ? bindBrowserTools(browserAgentControls.get(mainWindow.id)!, { owner, mode: "project" })
          : []),
        ...canvasTools,
      ])
    : [];
});
copilot.setBrowserRequestLifecycleListener((active) => {
  if (!active) {
    for (const overlay of agentCursorOverlays.values()) overlay.hide();
  }
});
copilot.setPackToolTimeoutListener(() => {
  if (mainWindow) {
    browserOriginApprovals.cancelPendingForWindow(mainWindow);
  }
});

function getBrowserAgentControl(window: BrowserWindow): BrowserAgentControl {
  const control = browserAgentControls.get(window.id);
  if (!control) throw new Error("The browser agent is not available in this window.");
  return control;
}

async function allocateLoopbackPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()));
    throw new Error("A browser debugging port is not available.");
  }
  const port = address.port;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()));
  return port;
}

const projectReferenceOwners = new ProjectReferenceOwnerResolverV3(projectStore);
const packOwners = new PackCreatorBrowserOwnerRegistry();
const packStore = new PackStore(app.getPath("userData"));
const packLibrary = new PackLibraryStore(app.getPath("userData"));
const prototypeWorkspace = new PrototypeWorkspace({
  projectStore,
  library: packLibrary,
  agentTasks,
  ...(app.isPackaged ? { agentRuntimeDirectory: path.join(process.resourcesPath, "agent-runtime") } : {}),
  ensureParentSession: async (context) => {
    await chatMetadata.ensureSession(
      context,
      context.project.defaultEditionId
        ? [context.project.defaultEditionId]
        : context.project.editions[0] ? [context.project.editions[0].id] : [],
    );
    await copilot.resumeProjectSession(context, () => {
      if (!projectStore.hasOpenProject()) return false;
      const current = projectStore.getOpenProjectContext();
      return current.filePath === context.filePath && current.project.id === context.project.id;
    });
  },
});
registerPrototypeIpc(
  ipcMain,
  (event) => requireTrustedAppWindow(event),
  prototypeWorkspace,
);
const demoVideoExport = new DemoVideoExport(projectStore, prototypeWorkspace, videoTools, speechService);
registerDemoVideoIpc(ipcMain, requireTrustedAppWindow, demoVideoExport);
if (app.isPackaged) {
  // The MXC SDK looks for its native library under app.asar. Windows can load it only from app.asar.unpacked.
  process.env.MXC_FFI_DIR = path.join(`${app.getAppPath()}.unpacked`, "node_modules", "@microsoft", "mxc-sdk",
    "bin", process.arch === "arm64" ? "arm64" : "x64");
}
const packBuildWorkerBackend = new MxcSdkPackPreviewBackend({
  getRuntimePaths: () => {
    const appPath = app.getAppPath();
    const root = app.isPackaged ? `${appPath}.unpacked` : appPath;
    return {
      appRuntimePaths: [root, appPath, path.dirname(process.execPath)],
      buildWorkerScriptPath: path.join(root, "dist", "main", "pack-build-worker.js"),
      appPackagePath: path.join(appPath, "package.json"),
      appRuntimeDirectory: root,
      executablePath: process.execPath,
      tempDirectory: app.getPath("temp"),
      systemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows"
    };
  },
  runtimeAcceptance: "accepted"
});
const packBuilder = new MxcPackBuildWorkerService(
  new MxcPackPreviewIsolation(packBuildWorkerBackend),
  "accepted",
  async () => {
    const appPath = app.getAppPath();
    await verifyPackBuildWorkerArtifacts(app.isPackaged ? `${appPath}.unpacked` : appPath);
  },
  (event, details) => {
    void copilot.recordLifecycle(event, details).catch(() => undefined);
  },
);
const packPreviewSettings = new PackPreviewSettingsStore(
  process.platform, process.versions.node,
  () => packBuildWorkerBackend.checkCapability()
);
const appPath = app.getAppPath();
const appRuntimeRoot = app.isPackaged ? `${appPath}.unpacked` : appPath;
let sendPackPreviewEvent = (_event: unknown): void => undefined;
let packagedEmbeddedPreviewBinding: PackPreviewRendererHostOpenV1["binding"] | undefined;
const consumerSmokeBindings = new Set<string>();
const isolationAcceptanceBindings = new Set<string>();
const packPreviewRendererHost = new PackPreviewRendererHost({
  preloadPath: path.join(appRuntimeRoot, "dist", "preload", "pack-preview.cjs"),
  getDeviceScale: () => mainWindow && !mainWindow.isDestroyed()
    ? screen.getDisplayMatching(mainWindow.getBounds()).scaleFactor
    : 1,
  loadPreviewBootstrap: async () => new Uint8Array(await readFile(
    path.join(appRuntimeRoot, "dist", "renderer", "pack-preview-bootstrap.js"),
  )),
  createSession: (partition) => session.fromPartition(partition, { cache: false }),
  createView: (options) => {
    const parent = mainWindow;
    if (!parent || parent.isDestroyed()) throw new Error("The Pack preview needs the Demo Creator window.");
    const view = new WebContentsView({
      ...options,
      webPreferences: {
        ...options.webPreferences,
        session: options.webPreferences.session as unknown as Electron.Session,
      },
    });
    const contents = view.webContents;
    try {
      parent.contentView.addChildView(view);
    } catch (error) {
      contents.close();
      throw error;
    }
    if (packagedEmbeddedPreviewTest) {
      process.stderr.write(`PACK_PREVIEW_NATIVE_SURFACE:${JSON.stringify({
        attached: parent.contentView.children.includes(view),
      })}\n`);
    }
    return {
      webContents: contents,
      isDestroyed: () => contents.isDestroyed(),
      loadURL: (url) => contents.loadURL(url),
      setBounds: (bounds) => {
        view.setBounds(bounds);
        if (packagedEmbeddedPreviewTest) {
          process.stderr.write(`PACK_PREVIEW_NATIVE_BOUNDS:${JSON.stringify(bounds)}\n`);
        }
      },
      setVisible: (visible) => view.setVisible(visible),
      focus: () => contents.focus(),
      close: () => {
        try {
          if (!parent.isDestroyed()) parent.contentView.removeChildView(view);
        } catch {
          if (contents.isDestroyed()) return Promise.resolve();
        }
        if (contents.isDestroyed()) return Promise.resolve();
        return new Promise<void>((resolve) => {
          contents.once("destroyed", () => {
            if (packagedEmbeddedPreviewTest) {
              process.stderr.write(`PACK_PREVIEW_NATIVE_CLOSED:${JSON.stringify({
                attached: !parent.isDestroyed() && parent.contentView.children.includes(view),
                destroyed: contents.isDestroyed(),
              })}\n`);
            }
            resolve();
          });
          contents.close();
        });
      },
      once: (_event, listener) => contents.once("destroyed", listener),
    };
  },
  isCurrent: (binding) => (packagedEmbeddedPreviewTest &&
    packagedEmbeddedPreviewBinding !== undefined &&
    JSON.stringify(binding) === JSON.stringify(packagedEmbeddedPreviewBinding)) ||
    consumerSmokeBindings.has(JSON.stringify(binding)) ||
    isolationAcceptanceBindings.has(JSON.stringify(binding)) ||
    packWorkspaces.isPreviewCurrent(binding),
  onEvent: (event) => sendPackPreviewEvent(event),
  onNativeSandboxProbe: process.env.MXC_PACKAGED_RENDERER_SANDBOX_PROBE === "1"
    ? (sandboxed) => process.stderr.write(`PACK_PREVIEW_NATIVE_SANDBOX:${JSON.stringify({ sandboxed })}\n`)
    : undefined,
  onClosed: () => undefined,
});
const packPreviewDisplay = new PackPreviewWebContentsViewLauncherV1({
  create: (_binding, onEvent) => {
    sendPackPreviewEvent = onEvent;
    return { open: (input) => packPreviewRendererHost.open(input) };
  },
});
const packPreviewLauncher = new PackPreviewLauncherV1(
  packPreviewSettings,
  new PackSplitPreviewIsolationV1(packBuilder, packPreviewDisplay, "accepted"),
  packPreviewDisplay
);
const packPreviewHost: PackPreviewHost = new PackPreviewHost({
  isolation: packPreviewLauncher,
  isCurrent: binding => packWorkspaces.isPreviewCurrent(binding),
  isLeaseCurrent: lease => (lease.mode === "sandboxed" || lease.mode === "split-sandboxed" || lease.mode === "non-sandboxed") &&
    lease.preferenceRevision !== undefined &&
    packPreviewSettings.isLeaseCurrent(lease.mode, lease.preferenceRevision),
  onLease: lease => {
    if (lease.mode && lease.preferenceRevision !== undefined) {
      packWorkspaces.handlePreviewLease(lease.binding, lease.mode, lease.preferenceRevision);
    }
  },
  onEvent: event => packWorkspaces.handlePreviewEvent(event),
  onClosed: (reason, binding) => packWorkspaces.handlePreviewClosed(binding, reason)
});
let packIconCollections!: PackIconCollectionWorkspaceService;
const packIconCollectionStore = new PackIconCollectionStore(app.getPath("userData"));
let packWorkspaces!: PackCreatorWorkspaceService;
const packDownloadSources = new PackDownloadSourceService({
  userDataDirectory: app.getPath("userData"),
  browserHost: {
    getPackDownloadPageContext: (window, tabId) =>
      getBrowserAgentControl(window as BrowserWindow).getPackDownloadPageContext(tabId),
    findPackDownloadLink: (window, tabId, targetUrl) =>
      getBrowserAgentControl(window as BrowserWindow).findPackDownloadLink(tabId, targetUrl),
    isOriginApprovedForPack: (window, urlOrOrigin, scopeKey) =>
      getBrowserAgentControl(window as BrowserWindow).isOriginApprovedForPack(urlOrOrigin, scopeKey),
    isSiteDeniedForPack: (window, scopeKey, urlOrOrigin) =>
      getBrowserAgentControl(window as BrowserWindow).isSiteDeniedForPack(scopeKey, urlOrOrigin),
    isPackDownloadOriginPermitted: (window, scopeKey, referringOrigin, targetUrl) =>
      getBrowserAgentControl(window as BrowserWindow)
        .isPackDownloadOriginPermitted(scopeKey, referringOrigin, targetUrl),
    getPackDownloadPermittedOrigins: (window, scopeKey, referringOrigin) =>
      getBrowserAgentControl(window as BrowserWindow)
        .getPackDownloadPermittedOrigins(scopeKey, referringOrigin),
    ensurePackOriginApproved: (window, targetOrigin, scopeKey) =>
      getBrowserAgentControl(window as BrowserWindow).ensurePackOriginApproved(targetOrigin, scopeKey),
    getDownloadTransportOptions: (window) =>
      getBrowserAgentControl(window as BrowserWindow).getDownloadTransportOptions(),
  },
  resolveWorkspaceContext: (window) => packWorkspaces.resolveDownloadSourceContext(window),
  decodeImage: (bytes) => {
    try {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (image.isEmpty()) return null;
      const { width, height } = image.getSize();
      return { width, height };
    } catch {
      return null;
    }
  },
  fileDownloadSandbox: new MxcFileDownloadSandbox({
    getRuntimePaths: () => {
      const appPath = app.getAppPath();
      const root = app.isPackaged ? `${appPath}.unpacked` : appPath;
      return {
        appRuntimePaths: [root, appPath, path.dirname(process.execPath)],
        executablePath: process.execPath,
        tempDirectory: path.join(app.getPath("userData"), "file-download-sandbox"),
        systemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows",
        workerScriptPath: path.join(root, "dist", "main", "file-download-worker.js"),
      };
    },
  }),
});
packWorkspaces = new PackCreatorWorkspaceService({
  store: packStore,
  model: copilot,
  isCopilotReady: () => copilot.isReady(),
  getIconCollections: () => packIconCollections,
  isDirectorPackBusy: (workspaceId) => Boolean(directorSend?.snapshot().entries.some((entry) =>
    entry.ownerKind === "pack" &&
    entry.ownerId === workspaceId &&
    entry.status === "running")),
  createEvidenceStore: () => new PackCreatorEvidenceStore(),
  browserOwners: packOwners,
  iconWorkspaceOwnerDirectory: (workspaceId) =>
    packIconCollectionStore.workspaceDirectory(workspaceId),
  workspaceOwnerDirectory: (workspaceId) => {
    const directory = packStore.workspaceDirectory(workspaceId);
    return existsSync(directory) ? directory : app.getPath("userData");
  },
  captureBrowser: (window, browserId) => referenceBrowser.capturePackEvidence(window, browserId),
  cancelPackCapture: (window, browserId) => referenceBrowser.cancelPackEvidence(window, browserId),
  scanCaptureMasks: (window) => getBrowserAgentControl(window as BrowserWindow).scanCaptureMasks(),
  applyCaptureProfile: (window, profile, signal) =>
    getBrowserAgentControl(window as BrowserWindow).applyCaptureProfile(profile, signal),
  withComponentState: (window, selector, state, operation, options) =>
    getBrowserAgentControl(window as BrowserWindow).withComponentState(selector, state, operation, options),
  observeComponentOpenState: (window, selector, actionSelector) =>
    getBrowserAgentControl(window as BrowserWindow).observeComponentOpenState(selector, actionSelector),
  captureElementBox: (window, selector, elementId) =>
    getBrowserAgentControl(window as BrowserWindow).captureElementBox(selector, elementId),
  capturePairedComponentStructure: (window, target, operation) =>
    getBrowserAgentControl(window as BrowserWindow).capturePairedComponentStructure(target, operation),
  readSiteBuildId: (window) => getBrowserAgentControl(window as BrowserWindow).readSiteBuildId(),
  captureResponseIdentity: (window, groupId, url) =>
    getBrowserAgentControl(window as BrowserWindow).captureResponseIdentity(groupId, url),
  capturePreviewAt: (_window, binding, target) => packPreviewRendererHost.captureAtViewport(binding, target),
  recordLifecycle: (event, details) => {
    void copilot.recordLifecycle(event, details).catch(() => undefined);
  },
  capturePreview: (_window, binding) => packPreviewRendererHost.capturePng(binding),
  capturePreviewStructure: (_window, binding) =>
    packPreviewRendererHost.capturePatternStructure(binding),
  getSharedBrowserId: (window) =>
    getBrowserAgentControl(window as BrowserWindow).state().browserId,
  getSharedBrowserTabId: (window) =>
    getBrowserAgentControl(window as BrowserWindow).state().tabs?.find((tab) => tab.active)?.tabId ?? null,
  getDiscoveredInventory: async (window, inventoryHash, packScopeKey) =>
    getBrowserAgentControl(window as BrowserWindow).storedInventorySummary(inventoryHash, packScopeKey),
  rediscoverIconInventory: async (window, packScopeKey) => {
    const control = getBrowserAgentControl(window as BrowserWindow);
    const state = control.state();
    const inventory = await control.rediscoverIconInventory(state.browserId ?? "", packScopeKey);
    if (!inventory) return null;
    return {
      pageUrl: inventory.pageUrl,
      inventoryHash: inventory.inventoryHash,
      totalCount: inventory.totalCount,
      uniqueContentCount: inventory.uniqueContentCount,
      expectedTotal: inventory.expectedTotal,
      countGap: inventory.countGap,
      partial: inventory.partial,
      unresolvedTargets: inventory.unresolvedTargets,
      discoveredAt: new Date().toISOString(),
    };
  },
  isOriginApprovedForPack: (window, targetUrl, packScopeKey) =>
    getBrowserAgentControl(window as BrowserWindow).isOriginApprovedForPack(targetUrl, packScopeKey),
  promotePackScope: async (window, fromScopeKey, toScopeKey) => {
    await getBrowserAgentControl(window as BrowserWindow).promotePackScope(fromScopeKey, toScopeKey);
  },
  cancelPendingOriginApprovals: (window, packScopeKey) => {
    browserOriginApprovals.cancelPendingForWindow(window as BrowserWindow, packScopeKey);
  },
  forgetPackSiteApprovals: async (scopeKey) => {
    await permissions.forgetPackSiteApprovals(scopeKey);
    for (const control of browserAgentControls.values()) {
      control.forgetPackScope(scopeKey);
    }
    await packDownloadSources.onSiteRevoked(scopeKey);
  },
  downloadSources: packDownloadSources,
  countPackProjectUses: (packId) => {
    if (!projectStore.hasOpenProject()) return 0;
    const project = projectStore.getSavedProject();
    const linked = project.packDependencies?.some(
      (dependency) => dependency.packId === packId
    ) === true;
    const usedByCue = project.editions.some((edition) =>
      edition.story.cues.some((cue) => cue.componentRef?.packId === packId));
    return linked || usedByCue ? 1 : 0;
  },
  ensureOriginApprovedForPack: async (window, targetUrl, packScopeKey) => {
    const control = getBrowserAgentControl(window as BrowserWindow) as ReturnType<typeof getBrowserAgentControl> & {
      ensurePackOriginApproved?(url: string, scopeKey?: string): Promise<void>;
    };
    if (typeof control.ensurePackOriginApproved === "function") {
      await control.ensurePackOriginApproved(targetUrl, packScopeKey);
      return;
    }
    if (!control.isOriginApprovedForPack(targetUrl, packScopeKey)) {
      throw new Error("Allow this site for the Pack before downloading icons.");
    }
  },
  decodeImage: (bytes) => {
    try {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (image.isEmpty()) return null;
      const { width, height } = image.getSize();
      return { width, height };
    } catch {
      return null;
    }
  },
  builder: packBuilder,
  workspaceAgent: packBuilder,
  library: packLibrary,
  previewHost: packPreviewHost,
  acceptanceChecks: {
    runIsolation: createPackIsolationAcceptanceRunnerV1({
      isolation: packPreviewLauncher,
      isLeaseCurrent: (lease) => (lease.mode === "sandboxed" || lease.mode === "split-sandboxed" || lease.mode === "non-sandboxed") &&
        lease.preferenceRevision !== undefined &&
        packPreviewSettings.isLeaseCurrent(lease.mode, lease.preferenceRevision),
      claimBinding: (binding) => {
        const key = JSON.stringify(binding);
        isolationAcceptanceBindings.add(key);
        return () => isolationAcceptanceBindings.delete(key);
      },
      closeExistingPreview: () => packPreviewHost.close(),
      sha256: (bytes) => createHash("sha256").update(bytes).digest("hex"),
    }),
  },
  consumerCheckAdapter: createPackConsumerSmokeAdapter({
    model: copilot,
    builder: packBuilder,
    materialize: (draft) => packLibrary.materializeComponentPackDependencies(draft),
    renderer: packPreviewRendererHost,
    claimBinding: (binding) => {
      const key = JSON.stringify(binding);
      consumerSmokeBindings.add(key);
      return () => consumerSmokeBindings.delete(key);
    },
    sha256: (bytes) => createHash("sha256").update(bytes).digest("hex"),
  }),
  onSnapshot: (window, snapshot, persisted) => {
    invalidateDirector();
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(packCreatorIpcChannels.changed, snapshot, persisted === true);
    }
  },
  onPackChatToolStatus: (window, status) => {
    invalidateDirector();
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(packCreatorIpcChannels.chatToolStatusChanged, status);
    }
  },
  onActivePackChatRequest: (window, request) => {
    invalidateDirector();
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(packCreatorIpcChannels.chatActiveRequestChanged, request);
    }
  },
  onChatStream: forwardDirectorOwnerStream,
  onToolProgress: (toolCallId, completed, total, unit) =>
    copilot.reportBrowserToolProgress(toolCallId, completed, total, unit),
  onToolStatus: (requestId, toolCallId, message) =>
    copilot.reportPackToolStatus(requestId, toolCallId, message),
  onToolExecutionContext: (requestId, toolCallId, executionContext) =>
    copilot.reportPackToolExecutionContext(requestId, toolCallId, executionContext),
  onIntakeSnapshot: (window, state) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(packCreatorIpcChannels.intakeChanged, state);
    }
  },
  adoptBrowserIntake: (window, input) => {
    const control = getBrowserAgentControl(window as BrowserWindow) as ReturnType<typeof getBrowserAgentControl> & {
      adoptIntake?(value: typeof input): { ok: true } | { ok: false; reason: string };
    };
    if (typeof control.adoptIntake !== "function") return { ok: true };
    return control.adoptIntake(input);
  },
});
packIconCollections = new PackIconCollectionWorkspaceService({
  packageBuilder: packBuilder,
  store: packIconCollectionStore,
  library: packLibrary,
  getDiscoveredInventory: async (window, inventoryHash, packScopeKey) =>
    getBrowserAgentControl(window as BrowserWindow)
      .storedInventorySummary(inventoryHash, packScopeKey),
  acquireBrowserAssets: async (window, requests, options) => {
    const control = getBrowserAgentControl(window as BrowserWindow);
    const state = control.state();
    if (!state.sharing || !state.browserId) {
      throw new Error("Share the page with Pack Chat before acquiring approved icons.");
    }
    const acquire = control as typeof control & {
      acquireIconAssets(
        browserId: string,
        requests: Parameters<typeof control.acquireIconAssets>[1],
        options?: { signal?: AbortSignal },
      ): Promise<Awaited<ReturnType<typeof control.acquireIconAssets>>>;
    };
    return acquire.acquireIconAssets(state.browserId, requests, options);
  },
  discoverBrowserInventory: async (window) => {
    const control = getBrowserAgentControl(window as BrowserWindow);
    const state = control.state();
    if (!state.sharing || !state.browserId) {
      throw new Error("Share the page with Pack Chat before discovering icons.");
    }
    return control.discoverIconInventory(state.browserId);
  },
  acquireBrowserInventory: async (window, request, options) => {
    const control = getBrowserAgentControl(window as BrowserWindow);
    const state = control.state();
    return control.acquireIconInventory(state.browserId ?? "", request, options);
  },
  chooseSourceFiles: async (window) => {
    const result = await dialog.showOpenDialog(window, {
      title: "Choose icon source files",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Icon files", extensions: ["png", "jpg", "jpeg", "webp", "svg"] }],
    });
    return result.canceled ? [] : result.filePaths;
  },
  decodeImage: (bytes) => {
    try {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (image.isEmpty()) return null;
      const { width, height } = image.getSize();
      return { width, height };
    } catch {
      return null;
    }
  },
  onSnapshot: (window, snapshot) => {
    packWorkspaces.handleIconCollectionSnapshot(window, snapshot);
    invalidateDirector();
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(
        packIconCollectionIpcChannels.changed,
        packIconCollections.toBrowserSnapshot(snapshot),
      );
    }
  },
});
const referenceBrowser = new ReferenceBrowserController({
  tempDirectory: app.getPath("temp"),
  fixtures: new Map([[
    "synthetic-reference",
    "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'\"><main>Local reference fixture</main>"
  ]]),
  projectOwnerResolver: projectReferenceOwners,
  packOwners,
  openPackReference: (binding, referenceId) => packWorkspaces.resolveReference(binding, referenceId),
  openProjectReference: (referenceId) => projectStore.openReference(referenceId),
  prepareReviewedPageRequest: async (input, owner) => {
    const context = projectStore.getOpenProjectContext();
    const sessionId = await chatMetadata.ensureSession(context, input.targetEditionIds);
    const history = await chatMetadata.history(context, sessionId);
    const userMessageId = randomUUID();
    const frozen = await chat.prepareReviewedPageRequest(input, owner, {
      sessionId,
      userMessageId,
      history
    });
    reviewedPageChatBindings.set(frozen.requestId, {
      sessionId,
      userMessageId,
      message: frozen.message,
      editionIds: [...frozen.targetEditionIds]
    });
    return frozen;
  },
  assertReviewedPageReady: (requestId) => chat.assertReviewedPageReady(requestId),
  sendReviewedPage: async (envelope, fence) => {
    const binding = reviewedPageChatBindings.get(envelope.requestId);
    if (!binding) throw new Error("The reviewed-page chat session is no longer available.");
    try {
      return await sendAndRecordChatTurn(
        () => chat.sendReviewedPage(envelope, fence),
        chatMetadata,
        projectStore.getOpenProjectContext(),
        binding
      );
    } finally {
      reviewedPageChatBindings.delete(envelope.requestId);
    }
  },
  cancelReviewedPageRequest: (requestId) => {
    reviewedPageChatBindings.delete(requestId);
    chat.cancelReviewedPageRequest(requestId);
  },
  getScaleFactor: (window) => screen.getDisplayMatching(window.getBounds()).scaleFactor,
  allocateAgentControlPort: allocateLoopbackPort,
  onCursorOverlayLayoutChanged: (window, browserId) => {
    agentCursorOverlays.get(window.id)?.sync(browserId);
  },
  isSharedWithLiveAgentRequest: (window, browserId) => {
    const control = browserAgentControls.get(window.id);
    const state = control?.state();
    return Boolean(state?.sharing && state.browserId === browserId) ||
      Boolean(control?.isAttachingTarget(browserId)) ||
      Boolean(browserSessions.get(window.id)?.isOpeningTarget(browserId));
  },
  onSessionClosed: (details) => {
    void copilot.recordLifecycle("reference-browser-closed", details).catch(() => undefined);
  },
  onDiagnostic: (diagnostic) => {
    const details: Record<string, string | number | boolean | null> = {};
    for (const [key, value] of Object.entries(diagnostic)) {
      if (typeof value === "string" || typeof value === "number" ||
          typeof value === "boolean" || value === null) {
        details[key] = value;
      }
    }
    void copilot.recordLifecycle(`reference-browser-${diagnostic.phase}`, details)
      .catch(() => {
        try {
          console.error("[reference-browser] diagnostic-record-failed");
        } catch {
          // Diagnostic logging must not interrupt browser work.
        }
      });
  },
});
registerReferenceBrowserIpc({
  ipcMain,
  controller: referenceBrowser,
  requireTrustedWindow: requireTrustedAppWindow,
  onBrowserOpened: (window) => {
    browserAgentControls.get(window.id)?.clearError();
  },
  onUserNavigated: (window, url) => {
    const control = browserAgentControls.get(window.id);
    control?.clearError();
    control?.approveOrigin(url);
  }
});
registerBrowserAgentIpc({
  ipcMain,
  requireTrustedWindow: requireTrustedAppWindow,
  getControl: getBrowserAgentControl,
  cancelChatWork: async (window) => {
    if (mainWindow === window) await copilot.abortBrowserToolRequest("user");
  },
  prepareShare: (window, browserId) =>
    referenceBrowser.returnControlForAgent(window as ReferenceBrowserWindow, browserId),
  pendingOriginApprovals: (window, packScopeKey) =>
    browserOriginApprovals.listPendingRequests(window, packScopeKey),
  resolveOriginApproval: (window, requestId, resolution) => {
    browserOriginApprovals.resolve(window, requestId, resolution);
  }
});
referenceBrowser.onStateChangedV3((window, state) => {
  const control = browserAgentControls.get(window.id);
  if (state.kind === "stopped" || state.controlState !== "app" ||
      !state.active || !state.visible || state.overlayHidden) {
    agentCursorOverlays.get(window.id)?.hide();
  }
  if (!control?.state().sharing || control.state().browserId !== state.browserId) return;
  // The agent closed one of its own tabs; it switches to another tab, so sharing continues.
  if (state.kind === "stopped" && control.isClosingTarget(state.browserId)) return;
  if (state.kind === "stopped" || state.controlState === "taking-over") {
    const reason = state.kind === "stopped" ? "browser-closed" as const : "browser-taken-over" as const;
    void stopBrowserAfterAbort(
      control,
      (cause) => copilot.abortBrowserToolRequest(cause),
      reason,
      state.kind === "stopped" ? "The browser closed." : "The author took control.",
    )
      .catch((error: unknown) =>
      console.error("Browser agent cleanup after browser state change failed:", error)
    );
  }
});
const pickPackImport = async (window: BrowserWindow) => {
  const result = await dialog.showOpenDialog(window, {
    title: "Import accepted Pack ZIP",
    properties: ["openFile"],
    filters: [{ name: "Pack ZIP", extensions: ["zip"] }],
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
};
const pickPackExport = async (window: BrowserWindow, defaultFileName: string) => {
  const result = await dialog.showSaveDialog(window, {
    title: "Export accepted Pack ZIP",
    defaultPath: defaultFileName,
    filters: [{ name: "Pack ZIP", extensions: ["zip"] }],
  });
  return result.canceled ? null : result.filePath ?? null;
};
const packExchangeGitHub = new PackExchangeGitHubService({
  userDataDirectory: app.getPath("userData"),
  library: packLibrary,
});
const packExchange = new PackExchangeService({
  library: packLibrary,
  github: packExchangeGitHub,
  pickPackImport,
  pickPackExport,
  onProgress: (event) => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(packExchangeIpcChannels.progress, event);
    }
  },
  onImported: () => invalidateDirector(),
});
registerPackWorkspaceIpc({
  ipcMain,
  requireTrustedWindow: requireTrustedAppWindow,
  workspaces: packWorkspaces,
  browser: referenceBrowser,
  library: packLibrary,
  pickPackImport,
  onImported: () => invalidateDirector(),
});
registerPackExchangeIpc({
  ipcMain,
  requireTrustedWindow: requireTrustedAppWindow,
  exchange: packExchange,
});
registerPackCreatorIpc({
  ipcMain,
  requireTrustedWindow: requireTrustedAppWindow,
  workspaces: packWorkspaces,
  iconCollections: packIconCollections,
  onChanged: () => invalidateDirector(),
});
registerPackPreviewSettingsIpc(ipcMain, requireTrustedAppWindow, packPreviewSettings);
packPreviewSettings.setOnChange(() => packPreviewHost.close("stale"));
ipcMain.handle(packPreviewLayoutChannel, async (event, ...args: unknown[]) => {
  requireTrustedAppWindow(event);
  if (args.length !== 1) throw new Error("Pack preview layout has invalid arguments.");
  await packPreviewHost.setLayout(packPreviewLayoutSchemaV1.parse(args[0]));
});
const voiceOwnerIds = new WeakMap<BrowserWindow, string>();
function voiceOwnerForWindow(window: BrowserWindow): string {
  let owner = voiceOwnerIds.get(window);
  if (!owner) {
    owner = randomUUID();
    voiceOwnerIds.set(window, owner);
  }
  return owner;
}
const voiceSupervisorPaths = {
  appPath: app.getAppPath(),
  resourcesPath: process.resourcesPath,
  isPackaged: app.isPackaged
};
const foundryVoicePaths = {
  executablePath: process.execPath,
  workerPath: getFoundryVoiceWorkerPath(voiceSupervisorPaths),
  dataDirectory: path.join(app.getPath("userData"), "local-voice"),
  modelCacheDirectory: getFoundryVoiceModelCacheDirectory(app.getPath("appData"))
};
const voiceProcessSupervisor = new WindowsVoiceProcessSupervisor(
  getVoiceSupervisorPath(voiceSupervisorPaths),
  getVoiceSupervisorManifestPath(voiceSupervisorPaths),
  foundryVoicePaths
);
const foundryVoiceAdapter = new FoundryVoiceAdapter(foundryVoicePaths, voiceProcessSupervisor);
const voiceModelInstaller = new VoiceModelInstaller(
  foundryVoicePaths.modelCacheDirectory,
  () => localVoiceService.busy,
  async (window, source) => {
    const result = await dialog.showOpenDialog(window, source === "zip" ? {
      title: "Select a dictation model ZIP",
      properties: ["openFile"],
      filters: [{ name: "ZIP files", extensions: ["zip"] }]
    } : {
      title: "Select a dictation model folder",
      properties: ["openDirectory"]
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  },
  () => foundryVoiceAdapter.prepareForModelInstall(),
  () => foundryVoiceAdapter.finishModelInstall()
);
const localVoiceService: LocalVoiceService = new LocalVoiceService({
  adapter: foundryVoiceAdapter,
  canStart: () => !voiceModelInstaller.busy,
  onUpdate: (owner, event) => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed() &&
        voiceOwnerForWindow(mainWindow) === owner) {
      mainWindow.webContents.send(voiceIpcChannels.changed, event);
    }
  },
  isTargetCurrent: (owner, projectId, editionIds) => {
    if (!mainWindow || mainWindow.isDestroyed() || voiceOwnerForWindow(mainWindow) !== owner) {
      return false;
    }
    try {
      const { project } = projectStore.getOpenProjectContext();
      return project.id === projectId &&
        editionIds.length > 0 &&
        new Set(editionIds).size === editionIds.length &&
        editionIds.every((editionId) =>
          project.editions.filter((edition) => edition.id === editionId).length === 1);
    } catch {
      return false;
    }
  },
  getTargetGeneration: (owner, projectId, editionIds) => {
    if (!mainWindow || mainWindow.isDestroyed() || voiceOwnerForWindow(mainWindow) !== owner) {
      return null;
    }
    try {
      const context = projectStore.getOpenProjectContext();
      if (context.project.id !== projectId || editionIds.some((editionId) =>
        !context.project.editions.some((edition) => edition.id === editionId))) {
        return null;
      }
      return `${context.project.id}:${context.version}`;
    } catch {
      return null;
    }
  }
});
let closing = false;
let closeRequested = false;
let allowCloseOnce = false;
let quitRequested = false;
let shutdownFlushing = false;
const sdkCanvasNavigationBroker = new SdkCanvasNavigationBroker();

copilot.setSdkCanvasListeners({
  navigation: (navigation, signal) => {
    const window = mainWindow;
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) {
      throw new Error("The Demo Creator window is not available for SDK canvas navigation.");
    }
    return sdkCanvasNavigationBroker.navigate(window.webContents, navigation, signal);
  },
  status: (status) => {
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(sdkCanvasStatusChannel, status);
    }
  },
  event: (fact) => {
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(sdkSessionEventChannel, fact);
    }
  }
});

projectStore.onDidChange((change) => {
  if (typeof invalidateDirector === "function") invalidateDirector();
  permissionGeneration += 1;
  if (mainWindow && !mainWindow.isDestroyed()) {
    const window = mainWindow as ReferenceBrowserWindow;
    if (change.kind !== "saved" || !referenceBrowser.projectSaved(window, change.context)) {
      projectReferenceOwners.associate(window, change.kind === "closed" ? null : change.context);
    }
  }
  if (change.kind === "saved" || change.kind === "opened" || change.kind === "closed") {
    if (mainWindow && !mainWindow.isDestroyed()) {
      void localVoiceService.cancelOwner(voiceOwnerForWindow(mainWindow), {
        preserveDownload: change.kind === "saved"
      });
    }
    void copilot.retireCanvasOwner().catch((error: unknown) =>
      console.error("SDK canvas owner cleanup after project change failed:", error)
    );
  }
});

registerLocalVoiceIpc({
  ipcMain,
  requireTrustedWindow: requireTrustedAppWindow,
  ownerForWindow: voiceOwnerForWindow,
  service: localVoiceService,
  getSetupStatus: async () => getFoundryVoiceSetupStatus(
    foundryVoicePaths.modelCacheDirectory,
    foundryVoiceAdapter.ready,
    await foundryVoiceAdapter.modelInstalled()
  ),
  installModel: (window, owner, source) => voiceModelInstaller.install(window, owner, source),
  cancelModelInstall: (owner) => voiceModelInstaller.cancel(owner),
  openMicrophonePreferences: () => shell.openExternal("ms-settings:privacy-microphone")
});

registerProjectAutosaveIpc(ipcMain, autosave, requireTrustedAppWindow, (state) => {
  if (mainWindow && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(autosaveIpcChannels.changed, state);
  }
});
registerReviewScriptClipboardHandler(ipcMain, requireTrustedAppWindow, {
  write: ({ html, text }) => clipboard.write([new ClipboardItem({ "text/html": html, "text/plain": text })]),
  writeText: (text) => clipboard.writeText(text),
},
  () => authorizePermission({
    capability: "clipboard.write",
    target: "review-script",
    facts: {
      kind: "clipboard.write",
      format: "review-script-v1",
      mimeTypes: ["text/html", "text/plain"]
    }
  }),
  (outcome) => permissions.recordOutcome("clipboard.write", "review-script", outcome));
ipcMain.handle(permissionChannels.list, (event) => {
  requireTrustedAppWindow(event);
  return permissions.list();
});
ipcMain.handle(sandboxStatusChannels.get, (event) => {
  requireTrustedAppWindow(event);
  return getSandboxStatus();
});
onSandboxStatus((status) => {
  if (mainWindow && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(sandboxStatusChannels.changed, status);
  }
});
ipcMain.handle(permissionChannels.revoke, async (event, id: unknown) => {
  requireTrustedAppWindow(event);
  await permissions.revoke(z.string().uuid().parse(id));
});

async function beforeGuardedProjectWrite(): Promise<void> {
  await autosave.flush();
  await waitForSmokeSave();
}

async function flushForClose(window: BrowserWindow | null): Promise<boolean> {
  await appSettingsStore.flush();
  return flushAutosaveBeforeClose(autosave, async (reason) => {
    const options: Electron.MessageBoxOptions = {
      type: "warning",
      title: "Couldn't save",
      message: "The latest project changes could not be saved.",
      detail: reason,
      buttons: ["Retry", "Quit without saving", "Cancel"],
      defaultId: 0,
      cancelId: 2,
      noLink: true
    };
    if (electronSmoke) {
      smokeClosePrompts.push({ reason, buttons: options.buttons! });
      const response = smokeCloseResponses.shift();
      if (response === undefined) throw new Error("The smoke reached an unexpected failed-save close prompt.");
      return response === 0 ? "retry" : response === 1 ? "discard" : "cancel";
    }
    const { response } = window && !window.isDestroyed()
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options);
    return response === 0 ? "retry" : response === 1 ? "discard" : "cancel";
  });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logSynchronousProcessDiagnostic(
  event: "before-quit" | "uncaught-exception" | "unhandled-rejection" | "child-process-gone",
  details: Record<string, string | number> = {},
): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    event,
    ...details,
  });
  console.error(line);
  try {
    const diagnosticsDirectory = path.join(app.getPath("userData"), "diagnostics");
    mkdirSync(diagnosticsDirectory, { recursive: true });
    appendFileSync(path.join(diagnosticsDirectory, "process-events.jsonl"), `${line}\n`, "utf8");
  } catch {
    // The original diagnostic must still reach stderr when local storage is unavailable.
  }
}

function showOpenDialog(options: Electron.OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> {
  if (electronSmoke) {
    if (electronSmokeC4Only && options.title === "Add resource files") {
      return Promise.resolve({ canceled: false, bookmarks: [], filePaths:
        ["resource.docx", "resource.txt", "legacy.doc"].map((name) => path.join(smokeProjectDirectory!, name)) });
    }
    if (options.title === "Open Demo Creator project" && smokeCancelNextProjectOpen) {
      smokeCancelNextProjectOpen = false;
      return Promise.resolve({ canceled: true, filePaths: [], bookmarks: [] });
    }
    const requestedProjectPath = options.title === "Open Demo Creator project"
      ? smokeOpenProjectPaths.shift()
      : undefined;
    const projectFilePlaceholder = smokeProjectDirectory
      ? path.join(smokeProjectDirectory, "demo.yaml")
      : undefined;
    const selectedProjectPath = requestedProjectPath === projectFilePlaceholder && smokeCreatedProjectFilePath
      ? smokeCreatedProjectFilePath
      : requestedProjectPath ?? smokeCreatedProjectFilePath ?? projectFilePlaceholder;
    const filePath = options.title === "Choose a folder for the new project"
      ? smokePhase === "recent-error" ? smokeRecentErrorProjectDirectory : smokeProjectDirectory
      : options.title === "Choose reference media" || options.title === "Add resource files"
        ? ++smokeMediaSelections === 1
          ? smokeMediaPath
          : smokeExternalSvgPath
        : options.title === "Open Demo Creator project" && smokeProjectDirectory
        ? selectedProjectPath
        : undefined;
    if (!filePath) {
      throw new Error(`Unexpected dialog in Electron smoke: ${options.title ?? "untitled"}`);
    }
    return Promise.resolve({ canceled: false, filePaths: [filePath], bookmarks: [] });
  }
  return mainWindow
    ? dialog.showOpenDialog(mainWindow, options)
    : dialog.showOpenDialog(options);
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} is required.`);
  }
  return value;
}

function parseDraftComparison(value: unknown): DraftComparison {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("The draft comparison is invalid.");
  }
  const record = value as Record<string, unknown>;
  return {
    editionId: requiredString(record.editionId, "Edition ID"),
    story: validateStory(record.story),
    fingerprint: requiredString(record.fingerprint, "Plan version"),
    sourceDescription: requiredString(record.sourceDescription, "Source description")
  };
}

function requireTrustedAppWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow {
  const window = mainWindow;
  if (!window || !isTrustedAppWindow(event, window)) {
    throw new Error("This operation is only available to the Demo Creator window.");
  }
  return window;
}

async function rememberRecentProject(): Promise<string[]> {
  const context = projectStore.getOpenProjectContext();
  const result = await recentProjects.remember(context.project.name, context.filePath);
  return result.error
    ? ["The project succeeded, but the recent projects list was not saved."]
    : [];
}

async function readProjectContext(filePath: string) {
  const layout = await readProjectLayout(path.dirname(filePath));
  return {
    filePath,
    project: layout.project,
    version: layout.version,
  };
}

async function withCurrentProjectSettingsLock<T>(action: () => Promise<T>): Promise<T> {
  if (!projectStore.hasOpenProject()) {
    return action();
  }
  const { filePath } = projectStore.getOpenProjectContext();
  const retried = await projectSettingsStore.retry(filePath);
  if (retried.status === "pending") {
    throw new Error(retried.error ?? "Save or reverse the pending project setting before leaving.");
  }
  return projectSettingsStore.withProjectSettingsLock(filePath, async (settings) => {
    if (settings.status === "pending") {
      throw new Error(settings.error ?? "Save or reverse the pending project setting before leaving.");
    }
    return action();
  });
}

async function openProjectFile(filePath: string): Promise<OpenProjectResponse> {
  if (projectOperationBusy()) {
    throw new Error("Wait for the current chat request to finish.");
  }
  await autosave.flush();
  await copilot.retireCanvasOwner();
  const snapshot = await projectStore.withProjectWriteLock(
    () => withCurrentProjectSettingsLock(async () => {
      if (projectOperationBusy()) {
        throw new Error("Wait for the current chat request to finish.");
      }
      return projectStore.open(filePath);
    })
  );
  chat.clearTransient();
  resources.clear();
  annotations.clear();
  const context = projectStore.getOpenProjectContext();
  return {
    snapshot,
    projectFilePath: context.filePath,
    warnings: await rememberRecentProject()
  };
}

function publishWindowState(window: BrowserWindow): void {
  if (window === mainWindow && !window.webContents.isDestroyed()) {
    window.webContents.send("window:state-changed", {
      maximized: window.isMaximized(), fullScreen: window.isFullScreen(), audienceFullScreen: audienceWindow?.active ?? false,
    });
  }
}

async function loadPackagedEmbeddedPreviewInput(): Promise<PackPreviewRendererHostOpenV1> {
  const filePath = requiredString(
    process.env.MXC_PACKAGED_EMBEDDED_PREVIEW_INPUT,
    "Pack preview test input",
  );
  const content = await readFile(filePath);
  if (content.byteLength > 2 * 1024 * 1024) throw new Error("The Pack preview test input is too large.");
  const value = JSON.parse(content.toString("utf8")) as Record<string, unknown>;
  const decodeResources = (items: unknown): Array<Record<string, unknown>> => {
    if (!Array.isArray(items)) throw new Error("The Pack preview test resources are invalid.");
    return items.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error("A Pack preview test resource is invalid.");
      }
      const resource = item as Record<string, unknown>;
      if (!Array.isArray(resource.bytes) || resource.bytes.some((byte) =>
        !Number.isInteger(byte) || (byte as number) < 0 || (byte as number) > 255)) {
        throw new Error("A Pack preview test resource has invalid bytes.");
      }
      return { ...resource, bytes: Uint8Array.from(resource.bytes as number[]) };
    });
  };
  return {
    ...value,
    resources: decodeResources(value.resources),
    assets: decodeResources(value.assets),
  } as unknown as PackPreviewRendererHostOpenV1;
}

async function runPackagedEmbeddedPreviewAcceptance(window: BrowserWindow): Promise<void> {
  process.stderr.write("PACK_PREVIEW_NATIVE_START\n");
  let ready = false;
  const operations: string[] = [];
  let resolveEvents!: () => void;
  let rejectEvents!: (error: Error) => void;
  const eventsReceived = new Promise<void>((resolve, reject) => {
    resolveEvents = resolve;
    rejectEvents = reject;
  });
  const previousEventHandler = sendPackPreviewEvent;
  sendPackPreviewEvent = (value) => {
    previousEventHandler(value);
    if (!value || typeof value !== "object") return;
    const event = value as PackPreviewEventV1;
    if (event.kind === "ready") {
      ready = true;
      process.stderr.write(`PACK_PREVIEW_NATIVE_EVENT:${JSON.stringify({ kind: event.kind })}\n`);
    } else if (event.kind === "control-request") {
      operations.push(event.request.operation);
      process.stderr.write(`PACK_PREVIEW_NATIVE_EVENT:${JSON.stringify({
        kind: event.kind,
        operation: event.request.operation,
      })}\n`);
    } else if (event.kind === "closed") {
      rejectEvents(new Error("The embedded preview closed before the test completed."));
    }
    if (ready && operations.length === 3) resolveEvents();
  };

  let handle: Awaited<ReturnType<PackPreviewRendererHost["open"]>> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const input = await loadPackagedEmbeddedPreviewInput();
    packagedEmbeddedPreviewBinding = input.binding;
    handle = await packPreviewRendererHost.open(input);
    handle.setLayout({
      schemaVersion: 1,
      visible: true,
      bounds: { x: 24, y: 48, width: 640, height: 480 },
    });
    await Promise.race([
      eventsReceived,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("The embedded preview did not become ready.")), 20_000);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (operations.join(",") !== "click,type,select") {
      throw new Error("The embedded preview returned unexpected control events.");
    }
    process.stderr.write(`PACK_PREVIEW_NATIVE_RESULT:${JSON.stringify({
      ready,
      operations,
      attached: true,
      bounds: { x: 24, y: 48, width: 640, height: 480 },
    })}\n`);
    await handle.close();
    handle = undefined;
    process.stderr.write("PACK_PREVIEW_NATIVE_COMPLETE\n");
    app.exit(0);
  } catch (error) {
    if (timer) clearTimeout(timer);
    if (handle) await handle.close().catch(() => undefined);
    process.stderr.write(`PACK_PREVIEW_NATIVE_ERROR:${message(error).slice(0, 2048)}\n`);
    app.exit(1);
  } finally {
    packagedEmbeddedPreviewBinding = undefined;
    sendPackPreviewEvent = previousEventHandler;
  }
}

function createWindow(): void {
  const { width: workWidth, height: workHeight } = screen.getPrimaryDisplay().workAreaSize;
  const minWidth = Math.min(640, workWidth);
  const minHeight = Math.min(560, workHeight);
  const width = Math.min(1440, Math.max(minWidth, workWidth - 64));
  const height = Math.min(920, Math.max(minHeight, workHeight - 64));
  const window = new BrowserWindow({
    width,
    height,
    minWidth,
    minHeight,
    icon: path.join(
      app.isPackaged ? process.resourcesPath : path.join(__dirname, "..", "..", "resources"),
      "icon.png"
    ),
    backgroundColor: "#f4f6f8",
    frame: true,
    title: "Demo Creator",
    titleBarStyle: process.platform === "win32" ? "hidden" : "default",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false
    }
  });
  const windowContents = window.webContents;
  const audience = new AudienceWindow(window);
  audienceWindow = audience;
  restrictPrototypeStageNavigation(windowContents);
  if (electronStartupOnly) {
    windowContents.on("preload-error", (_event, preloadPath, error) => {
      console.error("[electron-smoke] startup preload failed:", preloadPath, error);
      app.exit(1);
    });
  }
  windowContents.on("before-input-event", (event, input) => {
    if (input.key !== "F11" || input.type !== "keyDown" || input.isAutoRepeat) {
      if (input.key === "F11") event.preventDefault();
      return;
    }
    event.preventDefault();
    windowContents.send("window:fullscreen-key");
  });
  if (mainWindow && mainWindow !== window) {
    sdkCanvasNavigationBroker.cancelWindow(mainWindow.webContents);
  }
  mainWindow = window;
  let browserWasShared = false;
  const browserOwnerToken = () => {
    const referenceWindow = window as ReferenceBrowserWindow;
    const packOwner = packOwners.getBrowserBinding(referenceWindow);
    if (packOwner) return browserOwnerTokenFromBinding(packOwner);
    if (!projectStore.hasOpenProject()) return null;
    const project = projectStore.getOpenProjectContext();
    return {
      kind: "project" as const,
      id: project.project.id,
      generation: projectReferenceOwners.getBinding(referenceWindow)?.ownerGeneration ?? 1,
      projectVersion: project.version,
    };
  };
  let browserAgentControl!: BrowserAgentControl;
  const browserSession = new BrowserSession({
    controller: referenceBrowser,
    window: window as ReferenceBrowserWindow,
    packOwners,
    projectOwners: projectReferenceOwners,
    isSharing: () => browserAgentControl.state().sharing,
  });
  browserSessions.set(window.id, browserSession);
  browserAgentControl = new BrowserAgentControl({
    onCursorEvent: (event) => agentCursorOverlays.get(window.id)?.show(event),
    getTarget: (selectedBrowserId) =>
      referenceBrowser.ownedControlTarget(window as ReferenceBrowserWindow, selectedBrowserId),
    getTargetUrl: (browserId) =>
      referenceBrowser.ownedControlTargetAddress(window as ReferenceBrowserWindow, browserId),
    isTargetVisible: (browserId) =>
      referenceBrowser.ownedControlTargetVisible(window as ReferenceBrowserWindow, browserId),
    isTargetNavigationPending: (browserId) =>
      referenceBrowser.ownedControlTargetNavigationPending(
        window as ReferenceBrowserWindow,
        browserId,
      ),
    getOwnerToken: browserOwnerToken,
    userDataDirectory: app.getPath("userData"),
    permissionService: permissions,
    isPackBrowserAllSitesEnabled: () => appSettingsStore.isPackBrowserAllSitesEnabledSync(),
    isPlanMode: () => packWorkspaces?.isPlanModeRequestActive(window as ReferenceBrowserWindow) ?? false,
    resolveDecisionClient: async () => {
      const resolved = await resolvePackDecisionClient();
      return resolved?.client instanceof CustomDecisionClient || resolved?.signal.aborted ? null : resolved;
    },
    getDecisionSignal: () => {
      const run = copilot.currentRun();
      return run && runDriverSignals.get(run);
    },
    getRequestSignal: () => copilot.currentRequestSignal(),
    onStopped: (details) => {
      void copilot.recordLifecycle("browser-share-stopped", details).catch(() => undefined);
    },
    onConnectionEvent: ({ event, ...details }) => {
      void copilot.recordLifecycle(`browser-${event}`, details).catch(() => undefined);
    },
    onPageDiagnostic: ({ event, ...details }) => {
      void copilot.recordLifecycle(`browser-page-${event}`, details).catch(() => undefined);
    },
    onPackActionRiskAssessed: (details) => {
      void copilot.recordLifecycle("pack-browser-action-risk", details).catch(() => undefined);
    },
    inventoryDirectory: (owner) =>
      owner.id.startsWith("icon-workspace-")
        ? packIconCollectionStore.inventoryDirectory(owner.id)
        : packStore.inventoryDirectory(owner.id, owner.id.startsWith("intake-") ? "intake" : "workspace"),
    onViewportChanged: (browserId, viewport) =>
      referenceBrowser.viewportChanged(window as ReferenceBrowserWindow, browserId, viewport),
    isSessionBackgroundEligible: (browserId) =>
      referenceBrowser.isPackBackgroundEligibleById(window as ReferenceBrowserWindow, browserId),
    onActivityChanged: () => invalidateDirector(),
    compareComponentScreenshots: (args) =>
      packWorkspaces.compareComponentScreenshots(window as ReferenceBrowserWindow, args),
    comparePatternScreenshots: (args) =>
      packWorkspaces.comparePatternScreenshots(window as ReferenceBrowserWindow, args),
    requestOriginApproval: ({ origin, owner, ownerKind, packScopeKey, signal }) =>
      browserOriginApprovals.requestApproval(
        window,
        origin,
        signal,
        ownerKind,
        packScopeKey,
        owner ?? undefined,
      ),
    requestFrameOriginApproval: ({ embeddingOrigin, origins, owner, packScopeKey, signal }) =>
      browserOriginApprovals.requestApproval(
        window,
        embeddingOrigin,
        signal,
        "pack",
        packScopeKey,
        owner,
        { embeddingOrigin, frameOrigins: origins },
      ),
    requestComponentActionApproval: ({
      origin,
      owner,
      componentAction,
      ownerKind,
      packScopeKey,
      timeoutMs,
      signal,
    }) =>
      browserOriginApprovals.requestComponentActionApproval(
        window,
        origin,
        componentAction,
        signal,
        ownerKind,
        packScopeKey,
        timeoutMs ?? 0,
        owner ?? undefined,
      ),
    onOriginApprovalOutcome: ({ origin, outcome }) => {
      void copilot.recordBrowserOriginApproval(origin, outcome).catch((error: unknown) => {
        console.error("Browser origin approval diagnostic logging failed:", error);
      });
    },
    cancelPendingOriginApprovals: (packScopeKey) => {
      browserOriginApprovals.cancelPendingForWindow(window, packScopeKey);
    },
    onOriginApprovalWaitTimedOut: ({ host }) => {
      copilot.abortForPendingOriginApproval(
        `Waiting for you to allow ${host}. Allow access and retry.`,
      );
    },
    onToolProgress: (toolCallId, completed, total) =>
      copilot.reportBrowserToolProgress(toolCallId, completed, total),
    onPackTabNavigated: (ownerId, tabId) => {
      void packDownloadSources.onTabNavigated(ownerId, tabId).catch(() => undefined);
    },
    openTarget: (address, expectedOwner, isCurrent, onNavigationOrigin) =>
      browserSession.openTarget(address, expectedOwner, isCurrent, onNavigationOrigin),
    switchTarget: (browserId, expectedOwner) =>
      browserSession.switchTarget(browserId, expectedOwner),
    closeTarget: (browserId, expectedOwner) =>
      browserSession.closeTarget(browserId, expectedOwner),
    onStateChanged: (state) => {
      if (!state.sharing || !state.browserId) agentCursorOverlays.get(window.id)?.hide();
      else agentCursorOverlays.get(window.id)?.sync(state.browserId);
      if (browserWasShared && !state.sharing) {
        const owner = packOwners.getBrowserBinding(window as ReferenceBrowserWindow);
        if (owner?.kind === "pack-workspace") {
          void packDownloadSources.onShareChanged(owner.workspaceId).catch(() => undefined);
        }
        void copilot.abortBrowserToolRequest("browser-share-ended").catch((error: unknown) =>
          console.error("Browser agent request cleanup failed:", error)
        );
      }
      browserWasShared = state.sharing;
      if (mainWindow === window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(browserAgentChannels.stateChanged, state);
      }
    }
  });
  browserAgentControls.set(window.id, browserAgentControl);
  const cursorOverlay = new AgentCursorOverlay(window, {
    createWindow: () => new BrowserWindow({
      parent: window,
      transparent: true,
      frame: false,
      show: false,
      movable: false,
      resizable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    }),
    getBounds: (browserId) => referenceBrowser.agentCursorViewBounds(
      window as ReferenceBrowserWindow,
      browserId,
    ),
  });
  agentCursorOverlays.set(window.id, cursorOverlay);
  if (projectStore.hasOpenProject()) {
    projectReferenceOwners.associate(window as ReferenceBrowserWindow, projectStore.getOpenProjectContext());
  } else {
    projectReferenceOwners.associate(window as ReferenceBrowserWindow, null);
  }
  const voiceOwner = voiceOwnerForWindow(window);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => {
    event.preventDefault();
    projectReferenceOwners.invalidate(window as ReferenceBrowserWindow);
    void localVoiceService.cancelOwner(voiceOwner);
  });
  window.webContents.on("did-start-navigation", (_event, _url, _isInPlace, isMainFrame) => {
    if (isMainFrame) {
      audience.leave();
      permissionGeneration += 1;
      projectReferenceOwners.invalidate(window as ReferenceBrowserWindow);
    }
  });
  window.webContents.on("did-finish-load", () => {
    if (projectStore.hasOpenProject()) {
      projectReferenceOwners.associate(window as ReferenceBrowserWindow, projectStore.getOpenProjectContext());
    }
  });
  window.webContents.on("render-process-gone", () => {
    permissionGeneration += 1;
    void localVoiceService.cancelOwner(voiceOwner);
    void voiceModelInstaller.cancel(voiceOwner);
  });
  window.once("ready-to-show", () => {
    showInNormalState(window);
    publishWindowState(window);
    if (packagedEmbeddedPreviewTest) void runPackagedEmbeddedPreviewAcceptance(window);
  });
  window.on("hide", () => {
    void localVoiceService.cancelOwner(voiceOwner);
  });
  window.on("minimize", () => {
    void localVoiceService.cancelOwner(voiceOwner);
  });
  window.on("maximize", () => publishWindowState(window));
  window.on("unmaximize", () => publishWindowState(window));
  window.on("restore", () => publishWindowState(window));
  window.on("enter-full-screen", () => publishWindowState(window));
  window.on("leave-full-screen", () => {
    audience.nativeChanged();
    publishWindowState(window);
  });
  window.on("close", (event) => {
    permissionGeneration += 1;
    void localVoiceService.cancelOwner(voiceOwner);
    void voiceModelInstaller.cancel(voiceOwner);
    if (
      allowCloseOnce ||
      window.webContents.isDestroyed() ||
      window.webContents.isLoadingMainFrame()
    ) {
      allowCloseOnce = false;
      projectReferenceOwners.invalidate(window as ReferenceBrowserWindow);
      return;
    }
    event.preventDefault();
    if (!closeRequested) {
      closeRequested = true;
      window.webContents.send("window:close-requested");
    }
  });
  window.on("closed", () => {
    void demoVideoExport.closeOwner(windowContents.id).catch(() => undefined);
    packWorkspaces.closeForWindow(window as ReferenceBrowserWindow);
    agentCursorOverlays.get(window.id)?.dispose();
    agentCursorOverlays.delete(window.id);
    void packPreviewHost.close("closed").catch((error: unknown) =>
      console.error("Pack preview cleanup after window close failed:", error)
    );
    browserAgentControls.delete(window.id);
    browserSessions.delete(window.id);
    void Promise.all([
      browserAgentControl.stop("The browser window closed."),
      copilot.abortBrowserToolRequest("window-closed")
    ]).catch((error: unknown) =>
      console.error("Browser agent cleanup after window close failed:", error)
    );
    projectReferenceOwners.invalidate(window as ReferenceBrowserWindow);
    void localVoiceService.releaseOwner(voiceOwner).then((released) => {
      if (!released) {
        console.error("Local voice cleanup was not confirmed after the window closed.");
      }
    }).catch((error: unknown) =>
      console.error("Local voice cleanup after window close failed:", error)
    );
    sdkCanvasNavigationBroker.cancelWindow(windowContents);
    closeRequested = false;
    allowCloseOnce = false;
    chat.clearTransient();
    resources.clear();
    annotations.clear();
    void copilot.retireCanvasOwner().catch((error: unknown) =>
      console.error("SDK canvas owner cleanup after window close failed:", error)
    );
    if (mainWindow === window) {
      mainWindow = null;
    }
  });
  if (electronSmoke && smokeProjectDirectory && smokeUserDataDirectory) {
    window.webContents.on("console-message", (details) => {
      console.log(`[electron-smoke renderer] ${details.message}`);
    });
    window.webContents.once("did-finish-load", () => {
      if (electronStartupOnly) {
        void runElectronStartupSmoke(window, smokeRecentProjects!.first)
          .then(() => {
            smokeFinished = true;
            app.quit();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] startup-only failed:", error);
            app.exit(1);
          });
      } else if (electronDemoEditorOnly) {
        void runDemoEditorSmoke(window, path.dirname(smokeRecentProjects!.first))
          .then(() => { smokeFinished = true; app.quit(); })
          .catch((error: unknown) => {
            console.error("[electron-smoke] demo editor failed:", error);
            app.exit(1);
          });
      } else if (electronProjectCreationOnly) {
        void runElectronProjectCreationSmoke(window, smokeProjectDirectory!)
          .then(() => {
            smokeFinished = true;
            console.log("[electron-smoke] project-creation-only passed");
            app.quit();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] project-creation-only failed:", error);
            app.exit(1);
          });
      } else if (electronThemeSmoke) {
        void runElectronThemeSmoke(window)
          .then(() => {
            smokeFinished = true;
            console.log("[electron-smoke] focused theme check passed");
            app.quit();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] focused theme check failed:", error);
            app.exit(1);
          });
      } else if (electronAutosaveOnly && smokePhase === "workspace") {
        void runElectronCloseSmoke(
          window, smokeProjectDirectory, holdNextSmokeSave,
          (responses) => { smokeCloseResponses = responses; },
          () => smokeClosePrompts
        ).then(() => {
          smokePhase = "autosave-success";
          createWindow();
        }).catch((error: unknown) => {
          console.error("[electron-smoke] autosave close checks failed:", error);
          app.exit(1);
        });
      } else if (smokePhase === "workspace") {
        void runElectronSmoke(
          window,
          smokeProjectDirectory,
          smokeUserDataDirectory,
          holdNextSmokeSave,
          holdNextSmokeDraft,
          (sourceMarker) => {
            smokeMetadataFailureMarker = sourceMarker;
          },
          smokeRecentProjects!,
          () => {
            smokeRecentWriteFailure = true;
          },
          () => {
            smokeCancelNextProjectOpen = true;
          }
        )
          .then(() => {
            if (process.env.DEMO_CREATOR_SMOKE_PROVIDERS_ONLY === "true") {
              smokeFinished = true;
              console.log("[electron-smoke] provider-only check passed");
              app.quit();
              return;
            }
            if (electronSmokeC4Only) {
              smokeFinished = true;
              console.log("[electron-smoke] C4 project lifecycle passed");
              app.quit();
              return;
            }
            return runPackagedPhysicalReopenSmoke(path.dirname(smokeProjectDirectory!))
              .then(() => {
                smokePhase = "close-save";
                createWindow();
              });
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] failed:", error);
            app.exit(1);
          });
      } else if (smokePhase === "close-save") {
        void runElectronCloseSmoke(
          window, smokeProjectDirectory, holdNextSmokeSave,
          (responses) => { smokeCloseResponses = responses; },
          () => smokeClosePrompts
        )
          .then(() => {
            smokePhase = "autosave-success";
            createWindow();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] save/cancel close flow failed:", message(error));
            app.exit(1);
          });
      } else if (smokePhase === "autosave-success") {
        void runElectronAutosaveSuccessSmoke(window, smokeProjectDirectory, () => smokeClosePrompts.length)
          .then(() => {
            smokePhase = "discard";
            createWindow();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] successful autosave close failed:", error);
            app.exit(1);
          });
      } else if (smokePhase === "discard") {
        void runElectronDiscardSmoke(
          window, smokeProjectDirectory,
          (responses) => { smokeCloseResponses = responses; },
          () => smokeClosePrompts
        )
          .then(() => {
            if (electronAutosaveOnly) {
              smokeFinished = true;
              app.quit();
              return;
            }
            smokePhase = "recent-error";
            return writeFile(
              path.join(smokeUserDataDirectory!, "recent-projects.json"),
              Buffer.from("{damaged recent-project list")
            );
          })
          .then(() => {
            if (electronAutosaveOnly) return;
            recentProjects = new RecentProjectsStore(smokeUserDataDirectory!);
            createWindow();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] discard close flow failed:", message(error));
            app.exit(1);
          });
      } else {
        void runElectronRecentErrorSmoke(
          window,
          smokeRecentErrorProjectDirectory!,
          smokeUserDataDirectory!
        )
          .then(() => {
            smokeFinished = true;
            console.log("[electron-smoke] passed");
            app.quit();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] recent-list recovery flow failed:", message(error));
            app.exit(1);
          });
      }
    });
  }
  void window.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
}

ipcMain.handle("window:get-state", (event) => {
  const window = requireTrustedAppWindow(event);
  return { maximized: window.isMaximized(), fullScreen: window.isFullScreen(), audienceFullScreen: audienceWindow?.active ?? false };
});

ipcMain.handle("window:audience-fullscreen", (event, enabled: unknown) => {
  requireTrustedAppWindow(event);
  if (typeof enabled !== "boolean") throw new Error("Choose whether to show the audience in full screen.");
  if (enabled) audienceWindow?.enter();
  else audienceWindow?.leave();
});

ipcMain.handle("window:toggle-fullscreen", (event) => {
  requireTrustedAppWindow(event);
  if (audienceWindow?.active) audienceWindow.leave();
  else audienceWindow?.toggleAuthor();
});

ipcMain.handle("window:minimize", (event) => {
  requireTrustedAppWindow(event).minimize();
});

ipcMain.handle("window:toggle-maximize", (event) => {
  const window = requireTrustedAppWindow(event);
  if (window.isMaximized()) {
    window.unmaximize();
  } else {
    window.maximize();
  }
});

ipcMain.handle("window:request-close", (event) => {
  requireTrustedAppWindow(event).close();
});

ipcMain.handle("window:close-response", async (event, allowClose: unknown) => {
  const window = requireTrustedAppWindow(event);
  if (typeof allowClose !== "boolean") {
    throw new Error("Choose whether to close the window.");
  }
  if (!closeRequested) {
    return;
  }
  if (allowClose) {
    await voiceModelInstaller.cancel(voiceOwnerForWindow(window));
    if (!await localVoiceService.cancelOwner(voiceOwnerForWindow(window))) {
      throw new Error("Local voice cleanup could not be confirmed. Keep the application open and try again.");
    }
    if (!await flushForClose(window)) {
      closeRequested = false;
      quitRequested = false;
      return;
    }
    packWorkspaces.closeForWindow(window as ReferenceBrowserWindow);
    await projectStore.withProjectWriteLock(
      () => withCurrentProjectSettingsLock(async () => {
        closeRequested = false;
        allowCloseOnce = true;
        window.close();
        if (quitRequested) app.quit();
      })
    );
    return;
  }
  closeRequested = false;
  quitRequested = false;
});

const projectLifecycleIpcOptions: ProjectLifecycleIpcOptions = {
  ipcMain,
  projectStore,
  recentProjects,
  settingsStore: projectSettingsStore,
  lifecycle: projectLifecycle,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  showMessageBox: (window, options) => {
    const buttons = options.buttons ?? [];
    if (electronSmokeC4Only &&
        (buttons.includes("Move to Recycle Bin") || buttons.includes("Create copy"))) {
      return Promise.resolve({ response: 0, checkboxChecked: false });
    }
    return dialog.showMessageBox(window, options);
  },
  pickProjectParent: async () => {
    const result = await showOpenDialog({
      title: "Choose a folder for the new project",
      properties: ["openDirectory"]
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  },
  withCurrentProjectSettingsLock,
  pickProjectImport: async (window) => {
    const result = await dialog.showOpenDialog(window, {
      title: "Import Demo Creator Project",
      properties: ["openFile"],
      filters: [{ name: "Demo Creator Project", extensions: ["yaml"] }],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  },
  flushPendingProject: () => autosave.flush(),
  openProjectFile,
  isProjectBusy: () => projectOperationBusy() ||
    (projectStore.hasOpenProject() &&
      directorBoard.isOwnerBusy(projectStore.getOpenProjectContext().project.id)),
  packLibrary,
  onProjectPackDependenciesChanged: () => chat.invalidateForProjectWrite(),
  clearProjectTransient: () => {
    chat.clearTransient();
    resources.clear();
    annotations.clear();
    if (electronSmoke && smokePhase === "workspace" && projectStore.hasOpenProject()) {
      smokeCreatedProjectFilePath = projectStore.getOpenProjectContext().filePath;
    }
  }
};
registerProjectLifecycleIpcHandlers(projectLifecycleIpcOptions);
registerWelcomeChatIpcHandlers({
  ipcMain,
  store: welcomeChatStore,
  copilot,
  projectStore,
  isProjectBusy: projectOperationBusy,
  onStream: (event) => {
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(chatStreamChannel, event);
    }
  },
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  createProject: (event, project, attempt) =>
    createProjectWithLifecycle(projectLifecycleIpcOptions, event, project, attempt)
});

const directorSetupAbortControllers = new Map<string, AbortController>();
let directorSend: DirectorSendService | undefined;
const directorCreation = new DirectorCreationService({
  userDataDirectory: app.getPath("userData"),
  isModelAvailable: (modelId) => copilot.isModelAvailable(modelId),
  listAcceptedPackReferences: () => packLibrary.listAcceptedPackReferences(""),
  resolveRoute: (request) =>
    copilot.generateDirectorRoute(request.message, request.modelId, request.ownerSelected),
  runSetup: async (request, isCurrent) => {
    if (request.kind === "project") {
      if (!isCurrent()) throw new Error("The project setup request changed.");
      copilot.assertRequestIdle();
      const generated = await copilot.generateWelcomeProject(
        request.message,
        request.modelId,
        undefined,
        Object.keys(request.currentValues).length
          ? [{ role: "user", text: JSON.stringify({ currentSetup: request.currentValues }) }]
          : [],
      );
      return projectSetupFromResponse(
        generated,
        request.requestId,
        request.attemptId,
        request.currentValues,
      );
    }
    const controller = new AbortController();
    if (!isCurrent()) throw new Error("The Pack setup request changed.");
    directorSetupAbortControllers.set(request.requestId, controller);
    try {
      copilot.assertRequestIdle();
      const raw = await copilot.generateDirectorPackSetupResponse(
        request.message,
        request.modelId,
        controller.signal,
        JSON.stringify({
          executionMode: request.mode,
          currentScope: request.currentValues,
          message: request.message,
          directive: "Return proposal data only. Never create, navigate, download, or approve anything. Ask the author to choose Icon Pack or Component Pack when type is missing or ambiguous. When Icon Pack references are included (or the author asks for a Pack for a website/app UI), set packKind to \"component\" (a Component Pack) unless the author explicitly asks for an Icon Pack. Put only http or https website URLs in scope.references. Do not put tagged Pack names or versions in scope.references; they are already tracked in packReferences.",
        }),
      );
      return packSetupFromResponse(packIntakeResponseSchemaV1.parse(raw), {
        ...request.currentValues,
        request: request.message,
      });
    } finally {
      if (directorSetupAbortControllers.get(request.requestId) === controller) {
        directorSetupAbortControllers.delete(request.requestId);
      }
    }
  },
  parseSetup: (value, kind) => {
    const setup = directorCreationSetupDataSchema.parse(value);
    const setupKind = setup.complete ? setup.proposal.kind : setup.details.kind;
    if (setupKind !== kind) throw new Error("Setup returned the wrong workspace type.");
    return setup;
  },
  recordSetupDiagnostic: async (details) => {
    await copilot.recordLifecycle("director-setup-failed", details);
  },
  stopSetup: async (requestId) => {
    directorSetupAbortControllers.get(requestId)?.abort();
    await copilot.abortCurrentRequest();
  },
  onPackCreated: async (state) => {
    const result = state.result;
    const nextAction = result?.nextAction;
    if (!directorSend || result?.kind !== "pack" || !nextAction ||
        nextAction.target.kind !== "pack" || !nextAction.target.workspaceId) {
      return;
    }
    void directorSend.startConfirmedCreation({
      startKey: `${state.attemptId}:${state.proposalRevision}:first-run`,
      target: {
        kind: "pack",
        packId: result.ownerId,
        lifecycle: "draft",
        workspaceId: nextAction.target.workspaceId,
        ...(typeof nextAction.target.draftRevision === "number"
          ? { draftRevision: nextAction.target.draftRevision }
          : {}),
      },
      message: nextAction.requestText,
      modelId: state.modelId,
      mode: state.mode,
      disclosedFirstTurn: nextAction.requestText,
      ...(state.packReferences?.length
        ? {
            packReferenceVersions: state.packReferences.map((reference) => ({
              packId: reference.packId,
              version: reference.version,
              contentHash: reference.contentHash,
              name: reference.name,
              ...(reference.label ? { label: reference.label } : {}),
              kind: reference.kind,
              ...(reference.summary ? { summary: reference.summary } : {}),
            })),
          }
        : {}),
    }).catch(async (error: unknown) => {
      await copilot.recordLifecycle("director-confirmed-pack-start-failed", {
        error: error instanceof Error ? error.message : "Confirmed Pack start failed.",
      }).catch(() => {});
    });
  },
  createProject: (event, project, attempt) =>
    createProjectWithLifecycle(projectLifecycleIpcOptions, event, project, {
      creationId: attempt.creationId,
      ...(attempt.recoveryDirectory ? { recoveryDirectory: attempt.recoveryDirectory } : {}),
      onTargetChosen: attempt.onTargetChosen,
      beforeFirstWrite: attempt.beforeFirstWrite,
      isCurrent: attempt.isCurrent,
      packReferences: attempt.packReferences,
    }),
  findReusablePack: async (proposal) => {
    const [components, icons, accepted] = await Promise.all([
      packStore.listWorkspaces(),
      packIconCollectionStore.list(),
      packWorkspaces.listAcceptedPacks(),
    ]);
    if (proposal.packKind === "icons") {
      const candidates = await Promise.all(icons
        .filter((item) => item.status === "draft")
        .map(async (item) => {
          const stored = await packIconCollectionStore.load(item.workspaceId);
          return stored ? {
            ownerId: item.workspaceId,
            packId: stored.snapshot.candidate?.output.identity.packId ??
              iconPackIdFromProductName(stored.snapshot.brief.product.name),
            workspaceId: item.workspaceId,
            revision: item.revision,
            warnings: [],
            name: item.name,
            references: stored.snapshot.references.map((reference) => reference.url),
            ...(item.creationTaskUpdatedAt ?? stored.snapshot.creationTask?.updatedAt
              ? { lastUsedAt: item.creationTaskUpdatedAt ?? stored.snapshot.creationTask!.updatedAt }
              : {}),
          } : null;
        }));
      const reusableIcons = candidates.filter((
        item,
      ): item is NonNullable<(typeof candidates)[number]> => item !== null);
      const match = findReusableDirectorPack<(typeof reusableIcons)[number]>(
        proposal,
        reusableIcons,
      );
      if (match) return match;
      const nameExists = [...icons, ...components, ...accepted].some((item) =>
        "name" in item && typeof item.name === "string" &&
        directorPackNamesMatch(item.name, proposal.productName));
      if (nameExists) {
        throw new Error(
          `A Pack named "${proposal.productName}" already exists. Choose a different name or use its existing source.`,
        );
      }
      return null;
    }
    const candidates = await Promise.all(components
      .filter((item) => item.kind === "draft")
      .map(async (item) => {
        const stored = await packStore.loadWorkspace(item.workspaceId);
        return stored ? {
          ownerId: item.workspaceId,
          packId: item.candidate?.name
            ? item.candidate.candidateId
            : componentPackIdFromProductName(item.name),
          workspaceId: item.workspaceId,
          revision: item.revision,
          warnings: [],
          name: item.name,
          references: (await packStore.listReferences(item.workspaceId))
            .map((reference) => reference.url),
          ...(stored.snapshot.creationTask?.updatedAt
            ? { lastUsedAt: stored.snapshot.creationTask.updatedAt }
            : {}),
        } : null;
      }));
    const reusableComponents = candidates.filter((
      item,
    ): item is NonNullable<(typeof candidates)[number]> => item !== null);
    const match = findReusableDirectorPack<(typeof reusableComponents)[number]>(
      proposal,
      reusableComponents,
    );
    if (match) return match;
    const nameExists = [...icons, ...components, ...accepted].some((item) =>
      "name" in item && typeof item.name === "string" &&
      directorPackNamesMatch(item.name, proposal.productName));
    if (nameExists) {
      throw new Error(
        `A Pack named "${proposal.productName}" already exists. Choose a different name or use its existing source.`,
      );
    }
    return null;
  },
  createPack: async (proposal, attempt) => {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error("The Director window is unavailable.");
    const window = mainWindow as ReferenceBrowserWindow;
    const binding = {
      schemaVersion: 1 as const,
      attemptId: attempt.attemptId,
      intakeId: attempt.intakeId,
      confirmedRevision: attempt.proposalRevision,
      packKind: proposal.packKind,
      requestId: attempt.requestId,
      lifetimeId: attempt.lifetimeId,
      workspaceId: attempt.expectedWorkspaceId,
      packId: proposal.packKind === "icons"
        ? iconPackIdFromProductName(proposal.productName)
        : componentPackIdFromProductName(proposal.productName),
    };
    const persistPackReferences = async (
      snapshot: Awaited<ReturnType<typeof packWorkspaces.createPackWorkspaceFromIntake>>,
    ): Promise<typeof snapshot> => {
      if (proposal.packKind !== "components" || !attempt.packReferences.length) return snapshot;
      const saved = await packStore.loadChat(snapshot.workspaceId, "components");
      const packReferences = attempt.packReferences.map((reference) => ({
        packId: reference.packId,
        version: reference.version,
        contentHash: reference.contentHash,
        name: reference.name,
        kind: reference.kind,
        label: reference.label ?? `${reference.name} ${reference.version}`,
        ...(reference.summary ? { summary: reference.summary } : {}),
        start: proposal.approvedRequest.length,
        end: proposal.approvedRequest.length,
      }));
      if (JSON.stringify(saved.packReferences ?? []) !== JSON.stringify(packReferences)) {
        await packStore.saveChat({
          ...saved,
          packReferences,
          revision: saved.revision + 1,
        }, saved.revision, "components");
      }
      return packWorkspaces.pinComponentPackReferences(window, packReferences);
    };
    const componentOwner = packWorkspaces.currentSnapshot(window);
    if (componentOwner?.workspaceId === attempt.expectedWorkspaceId) {
      if (!attempt.isCurrent()) throw new Error("The Director Pack attempt stopped.");
      const stored = await packStore.loadWorkspace(attempt.expectedWorkspaceId);
      if (JSON.stringify(stored?.directorCreation) !== JSON.stringify(binding)) {
        throw new Error("The current Pack does not match this Director creation attempt.");
      }
      const pinned = await persistPackReferences(componentOwner);
      return {
        ownerId: pinned.workspaceId,
        packId: binding.packId,
        workspaceId: pinned.workspaceId,
        revision: pinned.revision,
        warnings: [],
      };
    }
    const iconOwner = packIconCollections.currentSnapshot(window);
    if (iconOwner?.workspaceId === attempt.expectedWorkspaceId) {
      if (!attempt.isCurrent()) throw new Error("The Director Pack attempt stopped.");
      const stored = await packIconCollectionStore.load(attempt.expectedWorkspaceId);
      if (JSON.stringify(stored?.directorCreation) !== JSON.stringify(binding)) {
        throw new Error("The current icon Pack does not match this Director creation attempt.");
      }
      await persistPackReferences(iconOwner);
      return {
        ownerId: iconOwner.workspaceId,
        packId: binding.packId,
        workspaceId: iconOwner.workspaceId,
        revision: iconOwner.revision,
        warnings: [],
      };
    }
    const savedComponent = (await packWorkspaces.listWorkspaces())
      .find((item) => item.workspaceId === attempt.expectedWorkspaceId && item.kind === "draft");
    if (savedComponent) {
      if (!attempt.isCurrent()) throw new Error("The Director Pack attempt stopped.");
      const stored = await packStore.loadWorkspace(savedComponent.workspaceId);
      if (JSON.stringify(stored?.directorCreation) !== JSON.stringify(binding)) {
        throw new Error("The saved Pack does not match this Director creation attempt.");
      }
      let snapshot = await packWorkspaces.load(window, savedComponent.workspaceId);
      if (!snapshot) throw new Error("The saved Pack owner could not be loaded.");
      const updated = await persistPackReferences(snapshot);
      if (updated.schemaVersion !== 1) {
        throw new Error("The saved Component Pack owner could not be loaded.");
      }
      snapshot = updated;
      return {
        ownerId: snapshot.workspaceId,
        packId: binding.packId,
        workspaceId: snapshot.workspaceId,
        revision: snapshot.revision,
        warnings: [],
      };
    }
    const savedIcon = (await packIconCollections.list())
      .find((item) => item.workspaceId === attempt.expectedWorkspaceId);
    if (savedIcon) {
      if (!attempt.isCurrent()) throw new Error("The Director Pack attempt stopped.");
      const stored = await packIconCollectionStore.load(savedIcon.workspaceId);
      if (JSON.stringify(stored?.directorCreation) !== JSON.stringify(binding)) {
        throw new Error("The saved icon Pack does not match this Director creation attempt.");
      }
      const snapshot = await packIconCollections.load(window, savedIcon.workspaceId);
      if (!snapshot) throw new Error("The saved icon Pack owner could not be loaded.");
      await persistPackReferences(snapshot);
      return {
        ownerId: snapshot.workspaceId,
        packId: binding.packId,
        workspaceId: snapshot.workspaceId,
        revision: snapshot.revision,
        warnings: [],
      };
    }
    if (packWorkspaces.currentSnapshot(window) || packIconCollections.currentSnapshot(window)) {
      throw new Error("Close the other Pack workspace before creating this Pack. The other Pack was not changed.");
    }
    let state = packWorkspaces.currentPackIntake(window);
    if (state && state.intakeId !== attempt.intakeId) {
      throw new Error("Another Pack intake is active. It was not changed.");
    }
    if (!state) {
      const savedIntake = await packStore.loadPackIntake(attempt.intakeId);
      state = savedIntake
        ? await packWorkspaces.openPackIntake(window, attempt.intakeId)
        : packWorkspaces.startPackIntake(window, attempt.intakeId, proposal.packKind);
    }
    if (!attempt.isCurrent()) throw new Error("The Director Pack attempt stopped.");
    state = await packWorkspaces.updatePackIntakeScope(window, {
      intakeId: attempt.intakeId,
      revision: state.revision,
      scope: {
        productName: proposal.productName,
        surfaces: proposal.surfaces,
        references: proposal.references,
        version: proposal.version,
        intendedContents: proposal.intendedContents,
      },
      confirmedFields: proposal.packKind === "icons"
        ? ["productName", "references", "version", "intendedContents"]
        : ["productName", "surfaces", "references"],
    });
    if (!attempt.isCurrent()) throw new Error("The Director Pack attempt stopped.");
    await packWorkspaces.savePackIntake(window, attempt.intakeId);
    if (!attempt.isCurrent()) throw new Error("The Director Pack attempt stopped.");
    let snapshot: Awaited<ReturnType<typeof packWorkspaces.createPackWorkspaceFromIntake>>;
    try {
      snapshot = await packWorkspaces.createPackWorkspaceFromIntake(window, {
        intakeId: attempt.intakeId,
        revision: state.revision,
      }, true, binding, attempt.isCurrent);
    } catch (error) {
      const [storedComponent, storedIcon] = await Promise.all([
        packStore.loadWorkspace(binding.workspaceId),
        packIconCollectionStore.load(binding.workspaceId),
      ]);
      const exact = JSON.stringify(binding);
      if (storedComponent && JSON.stringify(storedComponent.directorCreation) === exact) {
        snapshot = storedComponent.snapshot;
      } else if (storedIcon && JSON.stringify(storedIcon.directorCreation) === exact) {
        snapshot = storedIcon.snapshot;
      } else {
        throw error;
      }
    }
    if (packOwners.getBinding(window)?.workspaceId !== snapshot.workspaceId) {
      throw new Error("The Pack was created but its workspace owner is unavailable. Open the Pack again.");
    }
    const pinned = await persistPackReferences(snapshot);
    const created = {
      ownerId: snapshot.workspaceId,
      packId: binding.packId,
      workspaceId: snapshot.workspaceId,
      revision: pinned.revision,
      warnings: [],
    };
    return created;
  },
});
registerDirectorCreationIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  service: directorCreation,
});
void directorCreation.load().catch((error: unknown) => {
  console.error("Director creation recovery is unavailable:", error);
});

ipcMain.handle("project:open", async () => {
  if (projectOperationBusy()) {
    throw new Error("Wait for the current chat request to finish.");
  }
  const result = await showOpenDialog({
    title: "Open Demo Creator project",
    properties: ["openFile"],
    filters: [{ name: "Demo Creator project", extensions: ["yaml"] }]
  });
  if (result.canceled || !result.filePaths[0]) {
    return null;
  }
  return openProjectFile(result.filePaths[0]);
});

ipcMain.handle("project:open-recent", async (event, filePath: unknown) => {
  requireTrustedAppWindow(event);
  const entry = await recentProjects.find(requiredString(filePath, "Project file path"));
  if (!entry) {
    throw new Error("This project is no longer in recent projects.");
  }
  return openProjectFile(entry.projectFilePath);
});

ipcMain.handle("recent:list", (event) => {
  requireTrustedAppWindow(event);
  return recentProjects.list();
});

ipcMain.handle("recent:remove", async (event, filePath: unknown) => {
  requireTrustedAppWindow(event);
  return recentProjects.remove(requiredString(filePath, "Project file path"));
});

registerConversationIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  listRecentProjects: () => recentProjects.list(),
  resolveProject: async (owner, openForRoute) => {
    let filePath: string;
    if (projectStore.hasOpenProject() &&
        sameProjectPath(projectStore.getOpenProjectContext().filePath, owner.projectFilePath)) {
      filePath = projectStore.getOpenProjectContext().filePath;
    } else {
      const entry = await recentProjects.find(owner.projectFilePath);
      if (!entry) throw new Error("This Project is not open or in recent projects.");
      filePath = entry.projectFilePath;
    }
    if (openForRoute &&
        (!projectStore.hasOpenProject() ||
          !sameProjectPath(projectStore.getOpenProjectContext().filePath, filePath))) {
      await openProjectFile(filePath);
    }
    const context = projectStore.hasOpenProject() &&
      sameProjectPath(projectStore.getOpenProjectContext().filePath, filePath)
      ? projectStore.getOpenProjectContext()
      : await readProjectContext(filePath);
    if (owner.ownerId && owner.ownerId !== context.project.id) {
      throw new Error("The conversation owner does not match the resolved Project.");
    }
    if (openForRoute) {
      await copilot.resumeProjectSession(context, () => {
        if (!projectStore.hasOpenProject()) return false;
        const current = projectStore.getOpenProjectContext();
        return current.filePath === context.filePath && current.version === context.version;
      });
    }
    return context;
  },
  metadata: chatMetadata,
  agentTasks,
  listPackConversations: (window) =>
    packWorkspaces.listConversations(window as ReferenceBrowserWindow),
  listPackTaskConversations: async () =>
    agentTasks.listAllPackConversations(await packWorkspaces.listPackTaskOwners()),
  resolvePack: (packId) => packWorkspaces.resolvePackTaskOwner(packId),
});

const directorIpc = registerDirectorIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  listRecentProjects: () => recentProjects.list(),
  getOpenProject: () => projectStore.hasOpenProject()
    ? projectStore.getOpenProjectContext()
    : null,
  resolveProject: async (entry) => {
    if (projectStore.hasOpenProject() &&
        sameProjectPath(projectStore.getOpenProjectContext().filePath, entry.projectFilePath)) {
      return projectStore.getOpenProjectContext();
    }
    return readProjectContext(entry.projectFilePath);
  },
  metadata: chatMetadata,
  agentTasks,
  listPackInventory: () => packWorkspaces.listDirectorInventory(),
  listPackOwners: () => packWorkspaces.listPackTaskOwners(),
  getPackBrowserActivity: () => {
    for (const control of browserAgentControls.values()) {
      const activity = control.currentLiveActivity();
      if (activity) return activity;
    }
    return null;
  },
  listDirectorTimeline: async () => directorSend ? (await directorSend.load()).entries : [],
  listPendingDecisions: async () =>
    (await directorDecisions.list(mainWindow ?? undefined)).decisions,
  copilotStatus: () => copilot.status(),
  onProjectionReady: (projection) => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(directorIpcChannels.projectionReady, projection);
    }
  },
  onInvalidate: (revision) => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(directorIpcChannels.invalidated, revision);
    }
  },
});
invalidateDirector = directorIpc.invalidate;
registerDirectorQuickStartIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  copilot,
});
const directorBoardRuntime = new ProjectBoardRuntime({
  userDataDirectory: app.getPath("userData"),
  projectStore,
  packagedResourcesPath: app.isPackaged ? process.resourcesPath : undefined,
  model: async () => {
    return roleModelDefault("director-worker");
  },
  modelSessionOptions: (modelId, workingDirectory, configDirectory, instructions, reasoningEffort) =>
    copilot.modelSessionOptions(
      modelId,
      workingDirectory,
      configDirectory,
      instructions,
      reasoningEffort as never,
    ),
  authorizeStart: async (context) => {
    if (!copilot.status().ready) throw new Error("Copilot is not ready.");
    const current = projectStore.getOpenProjectContext();
    if (current.project.id !== context.project.id ||
        current.version !== context.version ||
        current.filePath !== context.filePath) {
      throw new Error("The Project binding changed.");
    }
    await projectStore.assertCurrentVersion(context.version);
  },
  authorizeApply: async (context, editionId, expectedProjectVersion) => {
    await authorizePermission({
      capability: "project.apply",
      target: context.project.id,
      facts: {
        kind: "project.apply",
        format: "story-v1",
        projectId: context.project.id,
        targetIds: [editionId],
        currentTargetIds: context.project.editions.map((edition) => edition.id),
        expectedRevision: expectedProjectVersion,
        currentRevision: context.version,
        proposalDigestValid: true,
      },
    }, undefined, () => {
      const current = projectStore.getOpenProjectContext();
      return current.project.id === context.project.id &&
        current.filePath === context.filePath &&
        current.version === expectedProjectVersion;
    });
  },
});
let lastDirectorMaterialTimeline = "";
const activeDirectorOwnerRequests = new Map<string,
  | { kind: "project"; requestId: string; ownerId: string; ownerEpoch: string; lastStreamRevision?: number; terminalStream?: boolean }
  | { kind: "pack"; binding: PackWorkspaceBindingV1; requestId: string; ownerId: string; ownerEpoch: string; lastStreamRevision?: number; terminalStream?: boolean }
>();

function forwardDirectorOwnerStream(event: ChatStreamEvent): void {
  const active = [...activeDirectorOwnerRequests.entries()].find(([, item]) =>
    item.requestId === event.requestId);
  if (!active) return;
  const [directorRequestId, owner] = active;
  owner.lastStreamRevision = event.sequence;
  if (["complete", "error", "cancelled"].includes(event.type)) {
    owner.terminalStream = true;
  }
  const ownerEvent = directorOwnerStreamEvent(owner, directorRequestId, event);
  if (ownerEvent) void directorSend?.recordOwnerEvent(ownerEvent);
}
const directorAdmission = new DirectorAdmissionGuard(2);
const directorAgentAdapters = new DirectorAgentAdapterRegistry();
directorAgentAdapters.register({
  id: "pack-icons-chat",
  taskName: () => "pack-icons-chat",
  prepare: async ({ proposal, checkpoint, runtime }) => {
    const preference = await roleModelDefault("chat");
    const modelId = preference.modelId;
    const inventory = await packWorkspaces.listDirectorInventory();
    const owner = inventory.find((item) => item.ownerId === proposal.ownerId);
    if (!owner || owner.lifecycle !== "draft" || owner.state === "running") {
      throw new Error("The exact Pack owner is not available for this worker.");
    }
    const agentRuntime = runtime("pack-icons-chat");
    return {
      modelId,
      ...(preference.reasoningEffort
        ? { reasoningEffort: preference.reasoningEffort as never }
        : {}),
      instructions: agentRuntime.taskInstructions,
      input: { operation: proposal.operation, ownerId: proposal.ownerId, value: proposal.input },
      ...(checkpoint ? { checkpoint } : {}),
      tools: agentRuntime.tools,
      availableTools: agentRuntime.tools.map((tool) => tool.name),
      claims: proposal.claims,
      agentRuntime,
    };
  },
});
directorAgentAdapters.register({
  id: "pack-components-chat",
  taskName: () => "pack-components-chat",
  prepare: async ({ proposal, checkpoint, runtime }) => {
    const preference = await roleModelDefault("chat");
    const modelId = preference.modelId;
    const inventory = await packWorkspaces.listDirectorInventory();
    const owner = inventory.find((item) => item.ownerId === proposal.ownerId);
    if (!owner || owner.lifecycle !== "draft" || owner.state === "running") {
      throw new Error("The exact Pack owner is not available for this worker.");
    }
    const agentRuntime = runtime("pack-components-chat");
    return {
      modelId,
      ...(preference.reasoningEffort
        ? { reasoningEffort: preference.reasoningEffort as never }
        : {}),
      instructions: agentRuntime.taskInstructions,
      input: { operation: proposal.operation, ownerId: proposal.ownerId, value: proposal.input },
      ...(checkpoint ? { checkpoint } : {}),
      tools: agentRuntime.tools,
      availableTools: agentRuntime.tools.map((tool) => tool.name),
      claims: proposal.claims,
      agentRuntime,
    };
  },
});
const directorBoard = new DirectorBoardQueue({
  store: new DirectorBoardStore(app.getPath("userData")),
  runtime: directorBoardRuntime,
  admission: directorAdmission,
  externalClaims: () => [],
  onChanged: () => {
    invalidateDirector();
    void directorSend?.recheckQueue().catch(() => {});
  },
});
registerDirectorBoardIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  board: directorBoard,
  onChanged: () => invalidateDirector(),
});
const directorWorkers = new DirectorWorkerService({
  userDataDirectory: app.getPath("userData"),
  admission: directorAdmission,
  clientFactory: (options) => {
    const client = new CopilotClient(options);
    return {
      start: () => client.start(),
      stop: () => client.stop(),
      getAuthStatus: () => client.getAuthStatus(),
      listModels: () => client.listModels(),
      createSession: async (config) => {
        const session = await client.createSession(config);
        return {
          on: (type: string, listener: (event: unknown) => void) =>
            session.on(type as never, listener as never),
          getEvents: () => session.getEvents(),
          sendAndWait: ((...args: unknown[]) =>
            (session.sendAndWait as (...values: unknown[]) => Promise<unknown>)(...args)) as never,
          abort: () => session.abort(),
          disconnect: () => session.disconnect(),
        };
      },
      resumeSession: async (id, config) => {
        const session = await client.resumeSession(id, config);
        return {
          on: (type: string, listener: (event: unknown) => void) =>
            session.on(type as never, listener as never),
          getEvents: () => session.getEvents(),
          sendAndWait: (() => Promise.reject(new Error("Recovery must not send."))) as never,
          abort: () => session.abort(),
          disconnect: () => session.disconnect(),
        };
      },
    };
  },
  runtime: {
    prepare: async (proposal, checkpoint) => {
      const adapter = directorAgentAdapters.get(proposal.agent);
      const prepared = await adapter.prepare({
        proposal,
        ...(checkpoint ? { checkpoint } : {}),
        runtime: (taskName) => copilot.getAgentTaskRuntime(taskName),
      });
      return { proposal, ...prepared };
    },
  },
  modelSessionOptions: (prepared, workingDirectory, configDirectory, instructions) =>
    copilot.modelSessionOptions(
      prepared.modelId,
      workingDirectory,
      configDirectory,
      instructions,
      prepared.reasoningEffort,
      prepared.tools,
      prepared.agentRuntime,
    ),
  ...(app.isPackaged ? { packagedResourcesPath: process.resourcesPath } : {}),
  onChanged: () => {
    notifyDirectorDecisionsChanged();
    const window = mainWindow;
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
      void directorWorkers.load().then((snapshot) =>
        window.webContents.send(directorWorkerIpcChannels.changed, snapshot));
    }
  },
});
registerDirectorWorkerIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  service: directorWorkers,
});
directorSend = new DirectorSendService({
  userDataDirectory: app.getPath("userData"),
  listAcceptedPackReferences: () => packLibrary.listAcceptedPackReferences(""),
  ...(app.isPackaged ? { packagedResourcesPath: process.resourcesPath } : {}),
  admission: directorAdmission,
  externalClaims: () => [],
  pendingBrowserApproval: (owner) => {
    if (owner.ownerKind !== "pack" || !mainWindow) return null;
    const record = browserOriginApprovals.listDecisions(mainWindow).find((item) =>
      item.state === "pending" &&
      item.owner.kind === "pack" &&
      item.owner.id.replace(/^(pack|intake):/u, "") === owner.ownerId);
    return record?.originScopeKey ? { origin: record.originScopeKey } : null;
  },
  listTargetCandidates: async () => {
    const status = copilot.status();
    const candidates: DirectorTargetCandidate[] = [];
    if (projectStore.hasOpenProject()) {
      const context = projectStore.getOpenProjectContext();
      const edition = context.project.editions[0];
      if (edition) {
        candidates.push({
          target: { kind: "project", projectId: context.project.id, editionId: edition.id },
          label: context.project.name,
          ready: status.ready && !projectOperationBusy(),
        });
      }
    }
    for (const item of await packWorkspaces.listDirectorInventory()) {
      candidates.push({
        target: {
          kind: "pack",
          packId: item.ownerId,
          lifecycle: item.lifecycle,
          ...(item.lifecycle !== "accepted" ? { workspaceId: item.ownerId } : {}),
          ...(item.lifecycle !== "accepted" ? { draftRevision: item.revision } : {}),
        },
        label: item.label,
        ready: status.ready && item.lifecycle !== "accepted" && item.state !== "running",
        ...(item.packKind ? { packKind: item.packKind } : {}),
      });
    }
    return candidates;
  },
  resolveOwner: async (target) => {
    const status = copilot.status();
    if (target.kind === "project") {
      if (!projectStore.hasOpenProject()) return null;
      const context = projectStore.getOpenProjectContext();
      if (context.project.id !== target.projectId) return null;
      const edition = context.project.editions.find((item) => item.id === target.editionId);
      if (!edition) return null;
      const storyHash = (await import("node:crypto")).createHash("sha256")
        .update(JSON.stringify(edition.story)).digest("hex");
      return {
        ownerId: context.project.id,
        ownerKind: "project",
        ownerLabel: context.project.name,
        ownerEpoch: `${context.project.id}:${context.version}`,
        routeKey: `project:${context.project.id}`,
        lifecycle: "open",
        taskName: "demo-story-single",
        supportedOperations: ["story-edit"],
        ready: status.ready && !projectOperationBusy(),
        ...(status.ready ? {} : { readinessReason: status.message }),
        bindings: {
          projectId: context.project.id,
          editionId: edition.id,
          projectVersion: context.version,
          workRevision: 1,
          contentHash: storyHash,
        },
        claims: [{ id: `project-file:${context.filePath}`, access: "write" }],
        claimsKnown: true,
        dependenciesReady: true,
        capacityLimit: 1,
        activeCapacityUsed: projectOperationBusy() ? 1 : 0,
      };
    }
    const inventory = await packWorkspaces.listDirectorInventory();
    const item = inventory.find((entry) => entry.ownerId === target.packId);
    if (!item) return null;
    const directorBusy = Boolean(directorSend?.snapshot().entries.some((entry) =>
      entry.ownerKind === "pack" &&
      entry.ownerId === item.ownerId &&
      entry.status === "running"));
    const busy = item.state === "running" || directorBusy;
    return {
      ownerId: item.ownerId,
      ownerKind: "pack",
      ownerLabel: item.label,
      ownerEpoch: `${item.ownerId}:${item.revision}`,
      routeKey: `pack:${item.ownerId}`,
      lifecycle: item.lifecycle,
      taskName: directorPackTaskName(item.packKind),
      supportedOperations: ["pack-chat"],
      ready: status.ready && item.lifecycle !== "accepted" && !busy,
      ...(item.lifecycle === "accepted"
        ? { readinessReason: "Accepted Pack versions are read-only. Select a writable draft." }
        : !status.ready
          ? { readinessReason: status.message }
          : busy
            ? { readinessReason: "This Pack is busy with an active operation." }
            : {}),
      bindings: {
        packId: item.ownerId,
        workspaceId: target.workspaceId ?? item.ownerId,
        ...(item.version ? { version: item.version } : {}),
        draftRevision: item.revision,
        workRevision: item.revision,
        contentHash: `${item.ownerId}:${item.revision}:${item.candidateRevision ?? 0}`,
      },
      claims: [{ id: `pack-workspace:${item.ownerId}`, access: "write" }],
      claimsKnown: true,
      dependenciesReady: true,
      capacityLimit: 1,
      activeCapacityUsed: busy ? 1 : 0,
    };
  },
  prepareOwnerRequest: async (owner, req) => {
    if (owner.ownerKind === "project" && req.target.kind === "project") {
      if (req.referenceIds?.length) {
        const preview = await chat.prepareBatchRequest(
          req.message,
          [req.target.editionId],
          req.modelId,
          owner.bindings.projectVersion,
          req.reasoningEffort,
          req.referenceIds.map((referenceId) => ({
            referenceId,
            representation: { type: "resource" },
          })),
          false,
          undefined,
          req.mode,
        );
        return {
          instructions: preview.instructions,
          payloadPreview: preview.prompt,
          summary: `Project ${owner.ownerLabel} · ${preview.editions.map((edition) => edition.editionName).join(", ")}`,
          ...(typeof preview.contextWindowTokens === "number"
            ? { contextWindowTokens: preview.contextWindowTokens }
            : {}),
          preparedHandle: {
            kind: "project-batch",
            consentId: preview.consentId,
            requestId: preview.requestId,
          },
        };
      }
      const preview = await chat.prepareRequest(
        req.message,
        req.target.editionId,
        req.modelId,
        req.reasoningEffort,
        undefined,
        req.mode,
      );
      return {
        instructions: preview.instructions,
        payloadPreview: preview.prompt,
        summary: `Project ${owner.ownerLabel} · ${preview.editionName}`,
        ...(typeof preview.contextWindowTokens === "number"
          ? { contextWindowTokens: preview.contextWindowTokens }
          : {}),
        preparedHandle: {
          kind: "project",
          consentId: preview.consentId,
          requestId: preview.requestId,
        },
      };
    }
    const win = mainWindow as ReferenceBrowserWindow;
    if (!win) throw new Error("The Pack workspace window is unavailable.");
    const workspaceId = owner.bindings.workspaceId ?? owner.ownerId;
    const isIconWorkspace = owner.taskName === "pack-icons-chat";
    const current = isIconWorkspace
      ? packIconCollections.currentSnapshot(win)
      : packWorkspaces.currentSnapshot(win);
    if (current?.workspaceId !== workspaceId) {
      const opened = isIconWorkspace
        ? await packIconCollections.load(win, workspaceId)
        : await packWorkspaces.load(win, workspaceId);
      if (!opened || opened.workspaceId !== workspaceId) {
        throw new Error("Open the exact Pack workspace before sending this Director request.");
      }
    }
    const currentSnapshot = isIconWorkspace
      ? packIconCollections.currentSnapshot(win)!
      : packWorkspaces.currentSnapshot(win)!;
    const binding = packChatBinding(currentSnapshot);
    const review = await packWorkspaces.preparePackChat(win, {
      binding,
      message: req.message,
      modelId: req.modelId,
      ...(req.reasoningEffort ? { reasoningEffort: req.reasoningEffort } : {}),
      mode: req.mode,
      preserveDraft: true,
      ...(req.packReferenceVersions?.length
        ? {
            packReferences: req.packReferenceVersions.map((reference) => ({
              ...reference,
              start: 0,
              end: 0,
            })),
          }
        : {}),
    });
    return {
      instructions: "",
      payloadPreview: review.packReferences.length
        ? `${review.contextSummary}\n${review.packReferences.map((reference) =>
            `${reference.name} ${reference.version} (${reference.packId}) ${reference.contentHash}`).join("\n")}`
        : review.contextSummary,
      summary: `Pack ${owner.ownerLabel}`,
      preparedHandle: { kind: "pack", binding: review.binding, reviewId: review.reviewId },
      firstTurn: review.prompt,
    };
  },
  dispatchOwnerRequest: async (owner, entry) => {
    const handle = entry.ownerPreparedHandle as
      | { kind: "project"; consentId: string; requestId: string }
      | { kind: "project-batch"; consentId: string; requestId: string }
      | { kind: "pack"; binding: PackWorkspaceBindingV1; reviewId: string };
    const requestId = entry.prepared.requestId;
    if (handle.kind === "project" || handle.kind === "project-batch") {
      activeDirectorOwnerRequests.set(requestId, {
        kind: "project",
        requestId: handle.requestId,
        ownerId: owner.ownerId,
        ownerEpoch: owner.ownerEpoch,
      });
      try {
        const candidate = handle.kind === "project-batch"
          ? await chat.sendPreparedBatchRequest(handle.consentId)
          : await chat.sendPreparedRequest(handle.consentId);
        const active = activeDirectorOwnerRequests.get(requestId);
        if (!active?.terminalStream) {
          const terminalRevision = (active?.lastStreamRevision ?? 0) + 1;
          await directorSend?.recordOwnerEvent({
            requestId,
            ownerId: owner.ownerId,
            ownerEpoch: owner.ownerEpoch,
            eventRevision: terminalRevision,
            state: "completed",
            statusLabel: "Completed",
            message: candidate.message,
          });
        }
        return {
          accepted: true,
          ...("candidateId" in candidate ? { projectCandidate: candidate } : {}),
        };
      } catch (error) {
        return {
          accepted: false,
          reasonCode: "unavailable",
          blockerMessage: error instanceof Error ? error.message : "Project send failed.",
        };
      } finally {
        activeDirectorOwnerRequests.delete(requestId);
      }
    }
    const win = mainWindow as ReferenceBrowserWindow;
    if (!win) {
      return { accepted: false, reasonCode: "unavailable", blockerMessage: "Window unavailable." };
    }
    const stopObservingSession = copilot.observeOwnerSessionStart(
      handle.binding.workspaceId,
      async (sessionId, taskName) => {
        if (taskName !== "pack-icons-chat" &&
            taskName !== "pack-components-chat") {
          throw new Error(`Unexpected Pack owner task "${taskName}".`);
        }
        await directorSend?.recordDispatchStarted(requestId, sessionId);
      },
    );
    try {
      activeDirectorOwnerRequests.set(requestId, {
        kind: "pack",
        binding: handle.binding,
        requestId: handle.reviewId,
        ownerId: owner.ownerId,
        ownerEpoch: owner.ownerEpoch,
      });
      const state = await packWorkspaces.sendPackChat(win, {
        binding: handle.binding,
        reviewId: handle.reviewId,
      });
      const message = [...state.messages]
        .reverse()
        .find((item) => item.requestId === handle.reviewId && item.role === "assistant");
      if (message && message.status !== "complete") {
        const needsApproval = isPendingOriginApprovalError(new Error(message.text));
        if (!activeDirectorOwnerRequests.get(requestId)?.terminalStream) {
          const failedRevision = (activeDirectorOwnerRequests.get(requestId)?.lastStreamRevision ?? 0) + 1;
          await directorSend?.recordOwnerEvent({
            requestId,
            ownerId: owner.ownerId,
            ownerEpoch: owner.ownerEpoch,
            eventRevision: failedRevision,
            state: needsApproval ? "needs-you" : message.status === "stopped" ? "interrupted" : "failed",
            statusLabel: needsApproval ? "Needs you" : message.status === "stopped" ? "Stopped" : "Failed",
            message: message.text,
            ...(needsApproval
              ? { requiresAuthorAction: true, blockerMessage: message.text }
              : {}),
          });
        }
        return {
          accepted: false,
          uncertain: message.status === "stopped",
          needsAuthorAction: needsApproval,
          reasonCode: needsApproval ? "dependency" : "unavailable",
          blockerMessage: message.text,
        };
      }
      if (message?.text && !activeDirectorOwnerRequests.get(requestId)?.terminalStream) {
        await directorSend?.recordOwnerEvent({
          requestId,
          ownerId: owner.ownerId,
          ownerEpoch: owner.ownerEpoch,
          eventRevision: (activeDirectorOwnerRequests.get(requestId)?.lastStreamRevision ?? 0) + 1,
          state: "completed",
          statusLabel: "Completed",
          message: message.text,
        });
        return { accepted: true };
      }
      if (activeDirectorOwnerRequests.get(requestId)?.terminalStream) {
        return { accepted: true };
      }
      const terminalRevision = (activeDirectorOwnerRequests.get(requestId)?.lastStreamRevision ?? 0) + 1;
      await directorSend?.recordOwnerEvent({
        requestId,
        ownerId: owner.ownerId,
        ownerEpoch: owner.ownerEpoch,
        eventRevision: terminalRevision,
        state: "completed",
        statusLabel: "Completed",
      });
      return { accepted: true };
    } catch (error) {
      return {
        accepted: false,
        reasonCode: "unavailable",
        blockerMessage: error instanceof Error ? error.message : "Pack send failed.",
      };
    } finally {
      stopObservingSession();
      activeDirectorOwnerRequests.delete(requestId);
    }
  },
  stopOwnerRequest: async (requestId) => {
    const active = activeDirectorOwnerRequests.get(requestId);
    if (!active) return false;
    if (active.kind === "project") {
      await chat.cancelCurrentRequest();
      return true;
    }
    const win = mainWindow as ReferenceBrowserWindow;
    if (!win) return false;
    await packWorkspaces.stopPackChat(win, {
      binding: active.binding,
      requestId: active.requestId,
    });
    return true;
  },
  runCoordinationTurn: async (turn) => {
    const { modelId } = await roleModelDefault("director-worker");
    return copilot.runDirectorTurn({
      modelId,
      ...turn,
    });
  },
  durableWorkContext: async () => {
    const [board, workers, decisions] = await Promise.all([
      directorBoard.list(),
      directorWorkers.load(),
      directorDecisions.list(mainWindow ?? undefined),
    ]);
    return {
      board: {
        tickets: board.tickets.slice(-24).map((ticket) => ({
          id: ticket.id,
          kind: ticket.kind,
          status: ticket.runState,
          ownerId: ticket.owner.id,
          createdAt: ticket.createdAt,
        })),
        runs: board.runs.slice(-24).map((run) => ({
          id: run.id,
          ticketId: run.ticketId,
          status: run.state,
          updatedAt: run.completedAt ?? run.startedAt ?? run.createdAt,
        })),
      },
      workers: {
        attempts: workers.attempts.slice(-24).map((attempt) => ({
          id: attempt.id,
          workerId: attempt.workerId,
          ownerId: attempt.ownerId,
          status: attempt.status,
          updatedAt: attempt.updatedAt,
        })),
        approvals: workers.approvals.filter((approval) => approval.state === "pending")
          .slice(-24)
          .map((approval) => ({
            id: approval.id,
            ownerId: approval.ownerId,
            action: approval.action,
          })),
      },
      decisions: decisions.decisions.filter((decision) => decision.state === "pending")
        .slice(-24)
        .map((decision) => ({
          id: decision.id,
          ownerId: decision.owner.id,
          question: decision.question,
        })),
    };
  },
  recordCoordinationDiagnostic: async (details) => {
    await copilot.recordLifecycle("director-coordination-unresolved", details);
  },
  onTimelineChanged: (snapshot) => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(directorIpcChannels.timelineChanged, snapshot);
    }
    const material = directorTimelineMaterialKey(snapshot);
    if (material !== lastDirectorMaterialTimeline) {
      lastDirectorMaterialTimeline = material;
      invalidateDirector();
    }
  },
});
registerDirectorSendIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  service: directorSend,
});
void directorSend.load().catch(() => {});

const workspaceFiles = new WorkspaceFilesService({
  projectStore,
  resolvePackOwner: async (owner) => {
    if (owner.lifecycle === "accepted") {
      if (!owner.version) return null;
      const pkgDir = await packLibrary.resolveAcceptedPackageDirectory(owner.ownerId, owner.version);
      if (!pkgDir) return null;
      return {
        ownerId: owner.ownerId,
        lifecycle: "accepted",
        version: owner.version,
        rootDirectory: pkgDir,
        workspaceRevision: owner.version,
        ownerEpoch: `${owner.ownerId}:accepted:${owner.version}`,
        readOnly: true,
      };
    }
    const inventory = await packWorkspaces.listDirectorInventory();
    const item = inventory.find(
      (entry) => entry.ownerId === owner.ownerId && entry.lifecycle === owner.lifecycle,
    );
    if (!item) return null;
    const isIcon = owner.ownerId.startsWith("icon-");
    const workspaceDir = isIcon
      ? packIconCollectionStore.workspaceDirectory(owner.ownerId)
      : packStore.workspaceDirectory(owner.ownerId);
    if (!existsSync(workspaceDir)) return null;
    const stored = isIcon ? null : await packStore.loadWorkspace(owner.ownerId).catch(() => null);
    const rev = String(stored?.snapshot.revision ?? item.revision);
    return {
      ownerId: owner.ownerId,
      lifecycle: owner.lifecycle,
      rootDirectory: workspaceDir,
      workspaceRevision: rev,
      ownerEpoch: `${owner.ownerId}:draft:${rev}`,
      readOnly: isIcon,
      ...(isIcon
        ? {}
        : {
            saveTextFile: async (relativePath, text, expectedRevision) => {
              const result = await packStore.saveDraftTextFile(
                owner.ownerId,
                relativePath,
                text,
                expectedRevision,
              );
              invalidateDirector();
              return result;
            },
          }),
    };
  },
});
registerWorkspaceFilesIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  service: workspaceFiles,
});
void directorBoard.recover()
  .then(() => invalidateDirector())
  .catch((error: unknown) => console.error("Task board recovery failed:", error));
void directorWorkers.recover()
  .catch((error: unknown) => console.error("Director worker recovery failed:", error));
projectStore.onDidChange(() => {
  void directorBoard.recheckWaits()
    .catch((error: unknown) => console.error("Task board wait refresh failed:", error));
});
const notifyDirectorDecisionsChanged = () => {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(directorDecisionIpcChannels.changed);
  }
  invalidateDirector();
  directorSend?.refreshExternalState();
  void directorSend?.recheckQueue().catch(() => undefined);
};
const projectQuestions = new ProjectQuestionProducer({
  onChanged: () => notifyDirectorDecisionsChanged(),
});
const directorDecisionHistory = new DirectorDecisionHistoryStore(app.getPath("userData"));
const directorDecisions = new DirectorDecisionService({
  packChoices: {
    list: (window) => packWorkspaces.listDirectorDecisions(window as ReferenceBrowserWindow),
    resolve: (window, request) =>
      packWorkspaces.resolveDirectorDecision(window as ReferenceBrowserWindow, request),
  },
  browserApprovals: browserOriginApprovals,
  projectQuestions,
  workerApprovals: directorWorkers,
  historyStore: directorDecisionHistory,
  onChanged: () => notifyDirectorDecisionsChanged(),
});
browserOriginApprovals.setOnChanged((record) => {
  if (record && record.state !== "pending") {
    void directorDecisions.recordSettled(record);
    return;
  }
  notifyDirectorDecisionsChanged();
});
registerDirectorDecisionsIpc({
  ipcMain,
  requireTrustedWindow: (event) => requireTrustedAppWindow(event),
  service: directorDecisions,
});
bindProjectQuestionsToProjectStore(projectStore, projectQuestions);

ipcMain.handle("project:reload", async (event, discardUnsaved: unknown) => {
  requireTrustedAppWindow(event);
  if (discardUnsaved !== undefined && typeof discardUnsaved !== "boolean") {
    throw new Error("Choose whether to discard the unsaved draft before reloading.");
  }
  if (projectOperationBusy()) {
    throw new Error("Wait for the current chat request to finish.");
  }
  if (discardUnsaved === true) {
    await autosave.discardAfterCurrentSave();
  } else {
    await autosave.flush();
  }
  const snapshot = await projectStore.withProjectWriteLock(
    () => withCurrentProjectSettingsLock(() => projectStore.reload())
  );
  chat.clearTransient();
  resources.clear();
  annotations.clear();
  return snapshot;
});

ipcMain.handle("project:save", async (event, project: unknown, expectedVersion: unknown) => {
  requireTrustedAppWindow(event);
  if (projectOperationBusy()) {
    throw new Error("Wait for the current chat request to finish.");
  }
  const version = requiredString(expectedVersion, "Project version");
  autosave.queue(project, version);
  const saved = await autosave.flush();
  return {
    version: saved.snapshot!.version,
    warnings: saved.warnings
  };
});

ipcMain.handle(
  "draft:accept",
  async (_event, project: unknown, expectedVersion: unknown, comparison: unknown) => {
    const version = requiredString(expectedVersion, "Project version");
    const candidate = parseDraftComparison(comparison);
    const acceptance = acceptCandidate(project, candidate);
    if (acceptance.kind === "stale") {
      return acceptance;
    }
    if (projectOperationBusy()) {
      throw new Error("Wait for the current chat request to finish.");
    }
    await beforeGuardedProjectWrite();
    const result = await projectStore.save(acceptance.project, version);
    chat.invalidateForProjectWrite();
    return {
      kind: "accepted",
      snapshot: { project: acceptance.project, version: result.version },
      warnings: result.warnings
    };
  }
);

ipcMain.handle("reference:import", async (_event, kind: unknown) => {
  if (projectOperationBusy()) throw new Error("Wait for the current project operation to finish.");
  if (kind !== "screenshot" && kind !== "walkthroughVideo") {
    throw new Error("Choose a supported media type.");
  }
  if (!projectStore.hasOpenProject()) {
    throw new Error("Create or open a project first.");
  }
  const extensions = kind === "screenshot"
    ? ["png", "jpg", "jpeg", "webp", "svg"]
    : ["mp4", "webm"];
  const result = await showOpenDialog({
    title: "Choose reference media",
    properties: ["openFile"],
    filters: [{ name: "Supported reference media", extensions }]
  });
  if (result.canceled || !result.filePaths[0]) {
    return null;
  }
  return projectStore.importMedia(kind, result.filePaths[0]);
});

ipcMain.handle("resource:acquire", async (event, expectedVersion: unknown, transfer: unknown, source: unknown) => {
  const window = requireTrustedAppWindow(event);
  if (projectOperationBusy()) throw new Error("Wait for the current project operation to finish.");
  const version = requiredString(expectedVersion, "Project version");
  const initial = projectStore.getOpenProjectContext();
  await projectStore.assertCurrentVersion(version);
  let inputs: ResourceIntakeInput[];
  if (source === "browser") {
    const { browserId } = z.object({ browserId: z.string().min(1) }).strict().parse(transfer);
    const capture = await referenceBrowser.captureLocal(window as ReferenceBrowserWindow, browserId);
    inputs = [{ type: "image", bytes: Buffer.from(capture.png) }];
  } else if (source === "files") {
    const result = await showOpenDialog({ title: "Add resource files", properties: ["openFile", "multiSelections"],
      filters: [{ name: "Supported resources", extensions: ["png", "jpg", "jpeg", "webp", "svg", "mp4", "webm", "md", "markdown", "txt", "docx"] }] });
    inputs = result.canceled ? [] : result.filePaths.map((filePath) => ({ type: "file", path: filePath }));
  } else if (source === "paste") {
    const clipboardItems = await clipboard.read();
    const fileListType = 'electron application/osclipboard;format="CF_HDROP"';
    const fileList = clipboardItems.find((item) => item.types.includes(fileListType));
    const paths = fileList
      ? windowsCopiedFiles(Buffer.from(await (await fileList.getType(fileListType) as Blob).arrayBuffer()))
      : [];
    if (paths.length) inputs = resourceTransferInputs({ paths });
    else {
      const image = clipboardItems.find((item) => item.types.some((type) => type.startsWith("image/")));
      if (image) {
        const imageType = image.types.find((type) => type.startsWith("image/"))!;
        inputs = [{ type: "image", bytes: Buffer.from(await (await image.getType(imageType) as Blob).arrayBuffer()) }];
      } else {
        inputs = resourceTransferInputs({ text: await clipboard.readText() });
      }
    }
  } else {
    const value = z.object({ paths: z.array(z.string().min(1)).optional(),
      text: z.string().optional(), uriList: z.boolean().optional() }).strict().parse(transfer);
    inputs = resourceTransferInputs({
      ...(value.paths ? { paths: value.paths } : {}),
      ...(value.text !== undefined ? { text: value.text } : {}),
      ...(value.uriList !== undefined ? { uriList: value.uriList } : {})
    });
  }
  if (projectStore.getOpenProjectContext().filePath !== initial.filePath || projectOperationBusy()) {
    throw new Error("The project changed before intake. Add the resources again.");
  }
  return resources.acquire(version, inputs);
});

ipcMain.handle("resource:enrich", async (event, batchId: unknown, modelId: unknown, expectedVersion: unknown, retry: unknown) => {
  const window = requireTrustedAppWindow(event);
  if (chat.isBusy) throw new Error("Wait for the current chat request to finish.");
  const version = z.string().regex(/^[a-f0-9]{64}$/).parse(expectedVersion);
  let confirmed = false;
  if (retry === true) {
    const context = projectStore.getOpenProjectContext();
    const setting = await projectSettingsStore.load(context.filePath);
    if (!setting.autoEnrichResources || setting.suspendAutomaticEnrichment) {
      const choice = await dialog.showMessageBox(window, { type: "question", buttons: ["Send once", "Cancel"],
        defaultId: 1, cancelId: 1, message: "Generate resource titles and descriptions once?",
        detail: `Send this imported batch to ${requiredString(modelId, "Model")}. URLs are not fetched. DOCX and video use metadata only. Automatic enrichment stays OFF.` });
      if (choice.response !== 0) return { details: null, fields: [], notice: "Enrichment cancelled. No request was sent." };
      confirmed = true;
    }
  }
  if (typeof modelId !== "string") throw new Error("Choose a model for resource enrichment.");
  return resources.enrich(requiredString(batchId, "Resource batch"), modelId, version, retry === true, confirmed);
});

ipcMain.handle("resource:cancel", async (event) => {
  requireTrustedAppWindow(event);
  await resources.cancel();
});

ipcMain.handle(projectIpcChannels.layoutMigrationPrepare, async (event, expectedVersion: unknown) => {
  requireTrustedAppWindow(event);
  if (projectOperationBusy()) throw new Error("Wait for the current project operation to finish.");
  await autosave.flush();
  return projectStore.prepareLayoutMigration(requiredString(expectedVersion, "Project version"));
});

ipcMain.handle(projectIpcChannels.layoutMigrationConfirm, async (event, confirmationId: unknown, confirmed: unknown) => {
  requireTrustedAppWindow(event);
  if (projectOperationBusy()) throw new Error("Wait for the current project operation to finish.");
  if (typeof confirmed !== "boolean") throw new Error("Confirm or cancel the layout migration.");
  await autosave.flush();
  const result = await projectStore.confirmLayoutMigration(requiredString(confirmationId, "Migration confirmation"), confirmed);
  if (result.kind === "migrated") { chat.clearTransient(); resources.clear(); annotations.clear(); }
  return result;
});

ipcMain.handle("reference:preview", async (_event, referenceId: unknown) => {
  return projectStore.preview(requiredString(referenceId, "Reference ID"));
});

ipcMain.handle("reference:open", async (event, referenceId: unknown) => {
  requireTrustedAppWindow(event);
  const context = permissionContext();
  const url = await projectStore.openReference(requiredString(referenceId, "Reference ID"));
  if (!context.stillCurrent()) throw new Error("The project changed. Open the link again.");
  await openPermittedExternal(url);
});

registerExternalLinks(ipcMain, requireTrustedAppWindow, openPermittedExternal);

ipcMain.handle("copilot:check", async (event) => {
  requireTrustedAppWindow(event);
  return copilot.check();
});

ipcMain.handle("copilot:check-retry", async (event) => {
  requireTrustedAppWindow(event);
  return copilot.retryCheck();
});

ipcMain.handle("copilot:usage", async (event, refresh: unknown) => {
  requireTrustedAppWindow(event);
  if (typeof refresh !== "boolean") {
    throw new Error("The Copilot usage refresh option must be true or false.");
  }
  return copilot.getUsage(refresh);
});

ipcMain.handle("copilot:generate", async (_event, modelId: unknown) => {
  if (resources.isBusy) throw new Error("Wait for resource enrichment to finish.");
  if (electronSmoke) {
    requiredString(modelId, "Model");
    const pending = smokeDraft;
    smokeDraft = undefined;
    if (!pending) {
      throw new Error("No deferred smoke draft is queued.");
    }
    return pending;
  }
  const description = projectStore.getSavedProject().description;
  return copilot.generate(description, requiredString(modelId, "Model"));
});

ipcMain.handle("chat-state:load", async (event) => {
  requireTrustedAppWindow(event);
  chat.beginSessionReset();
  try {
    const context = projectStore.getOpenProjectContext();
    return await loadProjectChatState(chatMetadata, copilot, agentTasks, context, () => {
      if (!projectStore.hasOpenProject()) return false;
      const current = projectStore.getOpenProjectContext();
      return current.filePath === context.filePath && current.version === context.version;
    });
  } finally {
    chat.endSessionReset();
  }
});

ipcMain.handle("chat-state:session", async (event, editionIds: unknown) => {
  requireTrustedAppWindow(event);
  if (chat.isBusy) throw new Error("Wait for the current chat operation to finish.");
  const targets = z.array(z.string().min(1)).min(1).max(100).parse(editionIds);
  return chatMetadata.ensureSession(projectStore.getOpenProjectContext(), targets);
});

ipcMain.handle("chat-state:new", async (event, editionIds: unknown) => {
  requireTrustedAppWindow(event);
  const targets = z.array(z.string().min(1)).min(1).max(100).parse(editionIds);
  chat.beginSessionReset();
  try {
    await chat.retireOwnerForSessionReset();
    await chatMetadata.startNewProjectCopilotSession(projectStore.getOpenProjectContext());
    const state = await chatMetadata.resetSession(projectStore.getOpenProjectContext(), targets);
    await chat.clearProposalForTargets(targets);
    return state;
  } finally {
    chat.endSessionReset();
  }
});

ipcMain.handle("copilot:generate-description-draft", async (event, editionId: unknown, modelId: unknown, expectedVersion: unknown, sessionId: unknown, userMessageId: unknown) => {
  requireTrustedAppWindow(event);
  if (projectOperationBusy()) throw new Error("Wait for the current project operation to finish.");
  const context = projectStore.getOpenProjectContext();
  const targetId = requiredString(editionId, "Edition ID");
  const session = requiredString(sessionId, "Chat session ID");
  const userId = z.string().uuid().parse(userMessageId);
  if (await chatMetadata.ensureSession(context, [targetId]) !== session) {
    throw new Error("The target chat session changed. Review the conversation and send again.");
  }
  const edition = context.project.editions.find((item) => item.id === targetId)!;
  return sendAndRecordChatTurn(
    () => chat.generateDescriptionDraft(targetId, modelId, expectedVersion),
    chatMetadata,
    context,
    {
      sessionId: session, userMessageId: userId, editionIds: [targetId],
      message: `Draft the story for “${edition.name}” from the project description.\n\nSent: project description only`
    }
  );
});

ipcMain.handle("chat-state:save", async (event, state: unknown) => {
  requireTrustedAppWindow(event);
  const context = projectStore.getOpenProjectContext();
  await projectStore.assertCurrentVersion(context.version);
  const saved = await chatMetadata.save(context, state);
  await projectStore.assertCurrentVersion(context.version);
  return saved;
});

ipcMain.handle(
  "chat:send-message",
  async (
    event,
    messageText: unknown,
    editionId: unknown,
    modelId: unknown,
    reasoningEffort: unknown,
    sessionId: unknown,
    userMessageId: unknown,
    mode: unknown,
    packReferences: unknown
  ) => {
  requireTrustedAppWindow(event);
  if (resources.isBusy) throw new Error("Wait for resource enrichment to finish.");
  const targetId = requiredString(editionId, "Edition ID");
  const session = requiredString(sessionId, "Chat session ID");
  const userId = z.string().uuid().parse(userMessageId);
  const context = projectStore.getOpenProjectContext();
  if (await chatMetadata.ensureSession(context, [targetId]) !== session) {
    throw new Error("The target chat session changed. Review the conversation and send again.");
  }
  const history = await chatMetadata.history(context, session);
  return sendAndRecordChatTurn(
    () => chat.sendMessage(messageText, targetId, modelId, reasoningEffort, history, mode, packReferences),
    chatMetadata,
    context,
    { sessionId: session, userMessageId: userId, editionIds: [targetId], message: requiredString(messageText, "Message") }
  );
});

ipcMain.handle("chat:cancel-current", async (event) => {
  requireTrustedAppWindow(event);
  await chat.cancelCurrentRequest();
});

ipcMain.handle("chat:candidate-refresh", async (event, candidateId: unknown) => {
  requireTrustedAppWindow(event);
  return chat.refreshCandidate(candidateId);
});
ipcMain.handle("chat:demo-proposal-edit", async (event, candidateId: unknown, cueId: unknown,
  actionId: unknown, interactionId: unknown, input: unknown) => {
  requireTrustedAppWindow(event);
  if (input !== undefined && !boundedPrototypeStageInput(input)) throw new Error("Prototype input exceeds the 16 KiB JSON limit.");
  return chat.editDemoProposal(candidateId, cueId, actionId, interactionId,
    input === undefined ? undefined : input);
});

ipcMain.handle(
  "chat:a2ui-authorize",
  async (event, requestId: unknown, projectVersion: unknown, action: unknown) => {
    requireTrustedAppWindow(event);
    return chat.authorizeA2UIAction(requestId, projectVersion, action);
  }
);

ipcMain.handle(
  "chat:sdk-canvas-open",
  async (event, requestId: unknown, projectVersion: unknown, instanceId: unknown) => {
    requireTrustedAppWindow(event);
    const request = requiredString(requestId, "Chat request ID");
    const version = requiredString(projectVersion, "Project version");
    const instance = requiredString(instanceId, "Canvas instance ID");
    const authorization = await chat.authorizeA2UIAction(request, version, "openCurrentEditor");
    await copilot.openEditionCanvas(request, version, instance);
    if (authorization.projectId !== projectStore.getOpenProjectContext().project.id) {
      throw new Error("The project changed before the SDK canvas opened.");
    }
  }
);

ipcMain.handle(sdkCanvasNavigationAckChannel, (event, navigationId: unknown, applied: unknown) => {
  const window = requireTrustedAppWindow(event);
  const id = z.string().uuid().parse(navigationId);
  const didApply = z.boolean().parse(applied);
  return sdkCanvasNavigationBroker.acknowledge(window.webContents, id, didApply);
});

ipcMain.handle("chat:sdk-canvas-close", async (event, instanceId: unknown) => {
  requireTrustedAppWindow(event);
  await copilot.closeEditionCanvas(requiredString(instanceId, "Canvas instance ID"));
});

ipcMain.handle(
  "chat:sdk-canvas-select",
  async (event, instanceId: unknown, projectVersion: unknown, editionId: unknown, cueId: unknown, actionId: unknown) => {
    requireTrustedAppWindow(event);
    const instance = requiredString(instanceId, "Canvas instance ID");
    const version = z.string().regex(/^[a-f0-9]{64}$/).parse(projectVersion);
    const edition = requiredString(editionId, "Edition ID");
    const cue = requiredString(cueId, "Cue ID");
    const action = actionId === undefined ? undefined : requiredString(actionId, "Action ID");
    const context = projectStore.getOpenProjectContext();
    await projectStore.assertCurrentVersion(version);
    if (context.version !== version || !context.project.editions.some((item) => item.id === edition)) {
      throw new Error("The selected edition changed. Open the editor locally.");
    }
    return copilot.selectEditionCanvasItem(instance, version, edition, cue, action);
  }
);

ipcMain.handle("chat:candidate-discard", (event, candidateId: unknown) => {
  requireTrustedAppWindow(event);
  chat.discardCandidate(candidateId);
});

ipcMain.handle("chat:candidate-apply", async (event, candidateId: unknown) => {
  requireTrustedAppWindow(event);
  await waitForSmokeSave();
  return chat.applyCandidate(candidateId);
});

ipcMain.handle("chat:undo", async (event, undoId: unknown) => {
  requireTrustedAppWindow(event);
  await beforeGuardedProjectWrite();
  return chat.undoChange(undoId);
});

registerChatBatchIpcHandlers(
  ipcMain,
  chat,
  requireTrustedAppWindow,
  waitForSmokeSave,
  beforeGuardedProjectWrite,
  async (message, editionIds, modelId, expectedVersion, reasoningEffort, references, sessionId, userMessageId, mode, packReferences) => {
    const targets = z.array(z.string().min(1)).min(1).max(100).parse(editionIds);
    const session = requiredString(sessionId, "Chat session ID");
    const userId = z.string().uuid().parse(userMessageId);
    const context = projectStore.getOpenProjectContext();
    if (await chatMetadata.ensureSession(context, targets) !== session) {
      throw new Error("The target chat session changed. Review the conversation and send again.");
    }
    const history = await chatMetadata.history(context, session);
    return sendAndRecordChatTurn(
      () => chat.sendBatchMessage(
        message,
        targets,
        modelId,
        expectedVersion,
        reasoningEffort,
        references,
        history,
        mode,
        packReferences,
      ),
      chatMetadata,
      context,
      { sessionId: session, userMessageId: userId, editionIds: targets, message: requiredString(message, "Message") }
    );
  }
);

if (hasSingleInstanceLock) {
  app.on("second-instance", () => {
    if (!mainWindow) {
      return;
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(async () => {
    registerPrototypeStageProtocol(protocol, async (candidateId) => {
      if (!projectStore.hasOpenProject()) return undefined;
      return prototypeWorkspace.previewForStage(candidateId);
    });
    await packDownloadSources.cleanupAtStartup().catch((error: unknown) => {
      console.error("Download scratch startup cleanup failed:", error);
    });
    createWindow();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
  app.on("before-quit", (event) => {
    logSynchronousProcessDiagnostic("before-quit", {
      reason: closing ? "shutdown-complete" : quitRequested ? "quit-requested" : "application-quit",
    });
    if (closing) {
      return;
    }
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) {
      quitRequested = true;
      mainWindow.close();
      return;
    }
    if (quitRequested && closeRequested) return;
    if (shutdownFlushing) return;
    shutdownFlushing = true;
    void runAppShutdown({
      save: () => flushForClose(null),
      cleanup: async () => {
        const results = await Promise.allSettled([
          foundryVoiceAdapter.shutdown(),
          referenceBrowser.dispose(),
          copilot.stop(),
          modelEndpointRelay.close(),
          modelEndpointSecrets.flush(),
          packPreviewHost.close("closed"),
        ]);
        const cleanupErrors = results.flatMap((result) =>
          result.status === "rejected" ? [result.reason] : []);
        for (const error of cleanupErrors) {
          console.error("Application cleanup failed during shutdown:", error);
        }
        const [voiceResult] = results;
        if (cleanupErrors.length > 0) throw new AggregateError(cleanupErrors);
        if (voiceResult?.status !== "fulfilled" || voiceResult.value !== true) {
          throw new Error("The local speech process did not stop.");
        }
        return true;
      },
      quit: () => {
        closing = true;
        stopMainThreadDelayMonitor();
        app.quit();
      },
      cancel: () => {
        quitRequested = false;
        if (!mainWindow || mainWindow.isDestroyed()) createWindow();
      },
      forceExit: () => {
        closing = true;
        stopMainThreadDelayMonitor();
        app.exit(0);
      },
      onCleanupError: (error) => {
        console.error("Application shutdown failed:", error);
      },
      onSaveError: (error) => {
        console.error("Could not flush the project during shutdown:", error);
      },
    }).finally(() => { shutdownFlushing = false; });
  });
  app.on("window-all-closed", () => {
    if (electronSmoke && !smokeFinished) {
      return;
    }
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
  process.on("uncaughtException", (error) => {
    logSynchronousProcessDiagnostic("uncaught-exception", {
      ...(sanitizeCopilotUpstreamMessage(error)
        ? { error: sanitizeCopilotUpstreamMessage(error)! } : {}),
    });
    dialog.showErrorBox("Demo Creator error", message(error));
  });
  process.on("unhandledRejection", (reason) => {
    logSynchronousProcessDiagnostic("unhandled-rejection", {
      ...(sanitizeCopilotUpstreamMessage(reason)
        ? { error: sanitizeCopilotUpstreamMessage(reason)! } : {}),
    });
  });
  app.on("child-process-gone", (_event, details) => {
    logSynchronousProcessDiagnostic("child-process-gone", {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
    });
  });
}
