import { contextBridge, ipcRenderer, webUtils } from "electron";
import { z } from "zod";
import {
  chatBatchIpcChannels,
  reviewScriptClipboardChannel,
  type DesktopApi,
  type WindowState
} from "../shared/ipc.js";
import { projectIpcChannels } from "../shared/project-ipc.js";
import { packWorkspaceImportChannel } from "../shared/pack-workspace-ipc.js";
import {
  packExchangeIpcChannels,
  packExchangeProgressEventSchema,
} from "../shared/pack-exchange.js";
import { directorIpcChannels } from "../shared/director.js";
import { directorWorkerIpcChannels } from "../shared/director-workers.js";
import { directorCreationIpcChannels } from "../shared/director-creation.js";
import { directorBoardIpcChannels } from "../shared/director-board.js";
import { directorDecisionIpcChannels } from "../shared/director-decisions.js";
import { workspaceFilesIpcChannels } from "../shared/workspace-files.js";
import { prototypeIpcChannels } from "../shared/prototype-ipc.js";
import { autosaveIpcChannels, type AutosaveState } from "../shared/autosave.js";
import { videoToolsChannels } from "../shared/video-tools.js";
import { demoVideoChannels } from "../shared/demo-video-export.js";
import { permissionChannels } from "../shared/permissions-ipc.js";
import { sandboxStatusChannels, type SandboxStatus } from "../shared/sandbox-status.js";
import { copilotErrorMessage } from "../shared/copilot-errors.js";
import {
  appAlertSettingsSchema,
  appAlertSettingsStatusSchema,
  appSettingsChannels,
  chatModelPreferenceResultSchema,
  connectionTestResultSchema,
  customModelEndpointWithStatusSchema,
  decisionConnectionStateSchema,
  modelDefaultsStatusSchema,
  packBrowserAllSitesSettingSchema,
  packBrowserAllSitesStatusSchema,
  packBrowserDriverSchema,
  packBrowserDriverStatusSchema,
  requestDiagnosticsSettingSchema,
  saveDecisionConnectionRequestSchema,
  saveCustomModelEndpointRequestSchema,
  setModelDefaultRequestSchema,
  testCustomModelRequestSchema,
  testDecisionConnectionRequestSchema,
  endpointIdRequestSchema,
} from "../shared/app-settings.js";
import {
  agentAlertChannels,
  agentAlertNavigationSchema,
  agentAlertPopupRequestSchema,
} from "../shared/agent-alerts.js";
import { chatStreamChannel, chatStreamEventSchema, type ChatStreamEvent } from "../shared/chat-stream.js";
import { resourcePreviewChannels } from "../shared/reference-preview.js";
import { createReferenceBrowserApi } from "./reference-browser.js";
import { createBrowserAgentApi } from "./browser-agent.js";
import { voiceIpcChannels, voicePreferencesSchema } from "../shared/voice.js";
import {
  speechRequestIdSchema,
  narrationChannels,
  saveSpeechRequestSchema,
  speechSettingsStateSchema,
  speechTestResultSchema,
  testSpeechRequestSchema,
} from "../shared/narration.js";
import { welcomeChatChannels } from "../shared/welcome-chat.js";
import { packCreatorIpcChannels as packChannels } from "../shared/pack-creator-ipc.js";
import { packChatToolStatusSchemaV1 } from "../shared/pack-chat-tool-status.js";
import { packIconCollectionIpcChannels as iconPackChannels } from "../shared/pack-icon-collection-ipc.js";
import { packPreviewSettingsChannels as previewChannels, packPreviewSettingsStatusSchemaV1 } from "../shared/pack-preview-settings.js";
import { packPreviewLayoutChannel, packPreviewLayoutSchemaV1 } from "../shared/pack-preview-layout.js";
import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";
import type { PackIntakeStateV1 } from "../shared/pack-intake.js";
import type { PackIconCollectionBrowserSnapshotV2 } from "../shared/pack-icon-collection.js";
import {
  sdkCanvasNavigationAckChannel,
  sdkCanvasNavigationChannel,
  sdkCanvasStatusChannel,
  sdkSessionEventChannel,
  type SdkCanvasNavigation,
  type SdkCanvasStatus,
  type SdkSessionEventFact
} from "../shared/sdk-canvas.js";

async function invokeCopilot(channel: string, ...args: unknown[]) {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (error) {
    throw new Error(copilotErrorMessage(error));
  }
}

const api: DesktopApi = {
  loadPrototypes: () => ipcRenderer.invoke(prototypeIpcChannels.load),
  createPrototype: (request) => ipcRenderer.invoke(prototypeIpcChannels.create, request),
  startPrototype: (prototypeId, message, goalEditionId) =>
    ipcRenderer.invoke(prototypeIpcChannels.start, prototypeId, message, goalEditionId),
  refreshPrototype: (prototypeId) => ipcRenderer.invoke(prototypeIpcChannels.refresh, prototypeId),
  applyPrototype: (prototypeId, candidateId, candidateHash, instanceId) =>
    ipcRenderer.invoke(prototypeIpcChannels.apply, prototypeId, candidateId, candidateHash, instanceId),
  discardPrototype: (prototypeId, candidateId) =>
    ipcRenderer.invoke(prototypeIpcChannels.discard, prototypeId, candidateId),
  editPrototype: (prototypeId, expectedRevision, path, content) =>
    ipcRenderer.invoke(prototypeIpcChannels.edit, prototypeId, expectedRevision, path, content),
  stopPrototype: (prototypeId) => ipcRenderer.invoke(prototypeIpcChannels.stop, prototypeId),
  loadAppliedPrototype: (prototypeId, revision, contentHash) =>
    ipcRenderer.invoke(prototypeIpcChannels.applied, prototypeId, revision, contentHash),
  confirmPrototypeStage: (prototypeId, candidateId, candidateHash, instanceId, snapshot, goalSnapshots) =>
    ipcRenderer.invoke(prototypeIpcChannels.confirmStage, prototypeId, candidateId, candidateHash, instanceId, snapshot, goalSnapshots),
  closePrototypeStage: (prototypeId, candidateId, instanceId) =>
    ipcRenderer.invoke(prototypeIpcChannels.closeStage, prototypeId, candidateId, instanceId),
  getAgentAlerts: async () => appAlertSettingsStatusSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.getAlerts)),
  setAgentAlerts: async (settings) => appAlertSettingsStatusSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.setAlerts, appAlertSettingsSchema.parse(settings))),
  onAgentAlertsChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) =>
      listener(appAlertSettingsStatusSchema.parse(value));
    ipcRenderer.on(appSettingsChannels.alertsChanged, handler);
    return () => ipcRenderer.removeListener(appSettingsChannels.alertsChanged, handler);
  },
  showAgentAlert: (request) =>
    ipcRenderer.invoke(agentAlertChannels.show, agentAlertPopupRequestSchema.parse(request)),
  onAgentAlertClicked: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) =>
      listener(agentAlertNavigationSchema.parse(value));
    ipcRenderer.on(agentAlertChannels.clicked, handler);
    return () => ipcRenderer.removeListener(agentAlertChannels.clicked, handler);
  },
  m2ProjectPacks: {
    inspect: (expectedVersion) =>
      ipcRenderer.invoke(projectIpcChannels.projectPackInspect, expectedVersion),
    add: (expectedVersion, dependency) =>
      ipcRenderer.invoke(projectIpcChannels.projectPackAdd, expectedVersion, dependency),
    remove: (expectedVersion, dependency) =>
      ipcRenderer.invoke(projectIpcChannels.projectPackRemove, expectedVersion, dependency)
  },
  getRequestDiagnostics: async () => requestDiagnosticsSettingSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.getRequestDiagnostics)),
  setRequestDiagnostics: (enabled) => ipcRenderer.invoke(
    appSettingsChannels.setRequestDiagnostics, requestDiagnosticsSettingSchema.parse(enabled)),
  getPackBrowserAllSites: async () => packBrowserAllSitesStatusSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.getPackBrowserAllSites)),
  setPackBrowserAllSites: async (enabled) => packBrowserAllSitesStatusSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.setPackBrowserAllSites, packBrowserAllSitesSettingSchema.parse(enabled))),
  onPackBrowserAllSitesChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) =>
      listener(packBrowserAllSitesStatusSchema.parse(value));
    ipcRenderer.on(appSettingsChannels.packBrowserAllSitesChanged, handler);
    return () => ipcRenderer.removeListener(appSettingsChannels.packBrowserAllSitesChanged, handler);
  },
  getPackPreviewSettings: async () => packPreviewSettingsStatusSchemaV1.parse(await ipcRenderer.invoke(previewChannels.status)),
  setPackPreviewSandbox: async (enabled, expectedRevision) => packPreviewSettingsStatusSchemaV1.parse(
    await ipcRenderer.invoke(previewChannels.change, { schemaVersion: 1, enabled, expectedRevision })),
  onPackPreviewSettingsChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) => listener(packPreviewSettingsStatusSchemaV1.parse(value));
    ipcRenderer.on(previewChannels.changed, handler);
    return () => ipcRenderer.removeListener(previewChannels.changed, handler);
  },
  setPackPreviewLayout: async (layout) => {
    await ipcRenderer.invoke(packPreviewLayoutChannel, packPreviewLayoutSchemaV1.parse(layout));
  },
  createPackWorkspace: (brief) => ipcRenderer.invoke(packChannels.create, brief),
  importPack: () => ipcRenderer.invoke(packWorkspaceImportChannel),
  packExchange: {
    exportZip: (request) => ipcRenderer.invoke(packExchangeIpcChannels.exportZip, request),
    importZip: (request) => ipcRenderer.invoke(packExchangeIpcChannels.importZip, request ?? {}),
    listGitHubAccounts: () => ipcRenderer.invoke(packExchangeIpcChannels.listGitHubAccounts),
    prepareGitHubPublish: (request) =>
      ipcRenderer.invoke(packExchangeIpcChannels.prepareGitHubPublish, request),
    executeGitHubPublish: (request) =>
      ipcRenderer.invoke(packExchangeIpcChannels.executeGitHubPublish, request),
    prepareGitHubImport: (request) =>
      ipcRenderer.invoke(packExchangeIpcChannels.prepareGitHubImport, request),
    executeGitHubImport: (request) =>
      ipcRenderer.invoke(packExchangeIpcChannels.executeGitHubImport, request),
    cancel: (operationId) => ipcRenderer.invoke(packExchangeIpcChannels.cancel, operationId),
    onProgress: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, value: unknown) => {
        const parsed = packExchangeProgressEventSchema.safeParse(value);
        if (parsed.success) listener(parsed.data);
      };
      ipcRenderer.on(packExchangeIpcChannels.progress, handler);
      return () => ipcRenderer.removeListener(packExchangeIpcChannels.progress, handler);
    },
  },
  createPackIconCollection: (intake) => ipcRenderer.invoke(iconPackChannels.create, intake),
  loadPackIconCollection: (id) => ipcRenderer.invoke(iconPackChannels.load, id),
  getPackIconCollection: () => ipcRenderer.invoke(iconPackChannels.current),
  listPackIconCollectionDrafts: () => ipcRenderer.invoke(iconPackChannels.listDrafts),
  pagePackIconCollection: (request) => ipcRenderer.invoke(iconPackChannels.page, request),
  removePackIconAssets: (request) => ipcRenderer.invoke(iconPackChannels.removeAssets, request),
  restorePackIconAssets: (request) => ipcRenderer.invoke(iconPackChannels.restoreAssets, request),
  pagePackIconSafety: (request) => ipcRenderer.invoke(iconPackChannels.safetyPage, request),
  closePackIconCollection: (binding) => ipcRenderer.invoke(iconPackChannels.close, binding),
  addPackIconFiles: (request) => ipcRenderer.invoke(iconPackChannels.addFiles, request),
  selectPackIconAssets: (request) => ipcRenderer.invoke(iconPackChannels.selectAssets, request),
  discoverPackIconBrowserInventory: (binding) =>
    ipcRenderer.invoke(iconPackChannels.discoverBrowserInventory, binding),
  startPackIconCreationTask: (request) => ipcRenderer.invoke(iconPackChannels.startTask, request),
  stopPackIconCreationTask: (binding, taskId) =>
    ipcRenderer.invoke(iconPackChannels.stopTask, binding, taskId),
  previewPackIcon: (request) => ipcRenderer.invoke(iconPackChannels.preview, request),
  readPackIconPreview: (request) => ipcRenderer.invoke(iconPackChannels.readPreview, request),
  acceptPackIconCollection: (request) => ipcRenderer.invoke(iconPackChannels.acceptLibrary, request),
  loadAcceptedPackIconCollection: (id, version) =>
    ipcRenderer.invoke(iconPackChannels.loadAccepted, id, version),
  onPackIconCollectionChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: PackIconCollectionBrowserSnapshotV2) => listener(snapshot);
    ipcRenderer.on(iconPackChannels.changed, handler);
    return () => ipcRenderer.removeListener(iconPackChannels.changed, handler);
  },
  onPackIconAcceptanceProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: import("../shared/pack-icon-collection-ipc.js").PackIconCollectionAcceptanceProgress) => listener(progress);
    ipcRenderer.on(iconPackChannels.acceptProgress, handler);
    return () => ipcRenderer.removeListener(iconPackChannels.acceptProgress, handler);
  },
  loadPackWorkspace: (id) => ipcRenderer.invoke(packChannels.load, id),
  getPackWorkspace: () => ipcRenderer.invoke(packChannels.current),
  sendPackCreatorCommand: (command) => ipcRenderer.invoke(packChannels.command, command),
  closePackWorkspace: (owner) => ipcRenderer.invoke(packChannels.close, owner),
  listPackWorkspaces: () => ipcRenderer.invoke(packChannels.listWorkspaces),
  deletePack: (id) => ipcRenderer.invoke(packChannels.deletePack, id),
  listAcceptedPacks: () => ipcRenderer.invoke(packChannels.listAcceptedPacks),
  listAcceptedPackReferences: (query = "") =>
    ipcRenderer.invoke(packChannels.listAcceptedPackReferences, query),
  loadAcceptedPack: (id, version) => ipcRenderer.invoke(packChannels.loadAcceptedPack, id, version),
  listPackDependencies: (query) => ipcRenderer.invoke(packChannels.listPackDependencies, query),
  listPackDependents: (packId) => ipcRenderer.invoke(packChannels.listPackDependents, packId),
  savePackBrief: (binding) => ipcRenderer.invoke(packChannels.saveBrief, binding),
  savePackCandidate: (binding) => ipcRenderer.invoke(packChannels.saveCandidate, binding),
  startPackCreationTask: (binding, modelId) =>
    ipcRenderer.invoke(packChannels.startCreationTask, binding, modelId),
  continuePackCreationTask: (binding, taskId, review, modelId) =>
    ipcRenderer.invoke(packChannels.continueCreationTask, binding, taskId, review, modelId),
  stopPackCreationTask: (binding, taskId) =>
    ipcRenderer.invoke(packChannels.stopCreationTask, binding, taskId),
  listPackEvidence: () => ipcRenderer.invoke(packChannels.listEvidence),
  readPackEvidence: (evidenceId) => ipcRenderer.invoke(packChannels.readEvidence, evidenceId),
  readPackArtifact: (filePath) => ipcRenderer.invoke(packChannels.readArtifact, filePath),
  selectPackEvidence: (binding, ids) => ipcRenderer.invoke(packChannels.selectEvidence, binding, ids),
  capturePackBrowserEvidence: (request) => ipcRenderer.invoke(packChannels.captureBrowserEvidence, request),
  discardPackBrowserCapture: (request) => ipcRenderer.invoke(packChannels.discardBrowserCapture, request),
  reviewPackBrowserEvidence: (review) => ipcRenderer.invoke(packChannels.reviewBrowserEvidence, review),
  decidePackAgentEvidence: (decision) => ipcRenderer.invoke(packChannels.decideAgentEvidence, decision),
  getPackSendDisclosure: (modelId) => ipcRenderer.invoke(packChannels.sendDisclosure, modelId),
  getPackLibraryAcceptanceData: (binding) => ipcRenderer.invoke(packChannels.acceptanceData, binding),
  acceptPackLibrary: (binding, hash) => ipcRenderer.invoke(packChannels.acceptLibrary, binding, hash),
  setPackStrictVisual: (binding, strictVisual) =>
    ipcRenderer.invoke(packChannels.setStrictVisual, binding, strictVisual),
  cancelPackBuild: (binding) => ipcRenderer.invoke(packChannels.cancelBuild, binding),
  getPackChatToolStatus: async () => {
    const value = await ipcRenderer.invoke(packChannels.chatToolStatus);
    return value === null ? null : packChatToolStatusSchemaV1.parse(value);
  },
  onPackChatToolStatusChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) =>
      listener(packChatToolStatusSchemaV1.parse(value));
    ipcRenderer.on(packChannels.chatToolStatusChanged, handler);
    return () => ipcRenderer.removeListener(packChannels.chatToolStatusChanged, handler);
  },
  getActivePackChatRequest: () => ipcRenderer.invoke(packChannels.chatActiveRequest),
  onActivePackChatRequestChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: import("../shared/pack-chat.js").ActivePackChatRequestV1 | null) =>
      listener(value);
    ipcRenderer.on(packChannels.chatActiveRequestChanged, handler);
    return () => ipcRenderer.removeListener(packChannels.chatActiveRequestChanged, handler);
  },
  loadPackChat: (binding) => ipcRenderer.invoke(packChannels.chatLoad, binding),
  savePackChatDraft: (binding, draft, packReferences) =>
    ipcRenderer.invoke(packChannels.chatSaveDraft, binding, draft, packReferences),
  preparePackChat: (request) => ipcRenderer.invoke(packChannels.chatPrepare, request),
  sendPackChat: (request) => ipcRenderer.invoke(packChannels.chatSend, request),
  steerPackChat: (request) => ipcRenderer.invoke(packChannels.chatSteer, request),
  stopPackChat: (request) => ipcRenderer.invoke(packChannels.chatStop, request),
  updatePackChatFromCanvas: (request) => ipcRenderer.invoke(packChannels.chatCanvasEdit, request),
  acceptPackChatChangeSet: (request) => ipcRenderer.invoke(packChannels.chatAcceptChangeSet, request),
  rejectPackChatChangeSet: (request) => ipcRenderer.invoke(packChannels.chatRejectChangeSet, request),
  resolvePackChoice: (request) => ipcRenderer.invoke(packChannels.resolveChoice, request),
  startPackIntake: (intakeId, kind = "components") =>
    ipcRenderer.invoke(packChannels.intakeStart, intakeId, kind),
  openPackIntake: (intakeId) => ipcRenderer.invoke(packChannels.intakeOpen, intakeId),
  getPackIntake: () => ipcRenderer.invoke(packChannels.intakeCurrent),
  savePackIntake: (intakeId) => ipcRenderer.invoke(packChannels.intakeSave, intakeId),
  updatePackIntakeScope: (request) => ipcRenderer.invoke(packChannels.intakeUpdateScope, request),
  savePackIntakeDraft: (intakeId, draft, packReferences) =>
    ipcRenderer.invoke(packChannels.intakeSaveDraft, intakeId, draft, packReferences),
  preparePackIntake: (request) => ipcRenderer.invoke(packChannels.intakePrepare, request),
  sendPackIntake: (request) => ipcRenderer.invoke(packChannels.intakeSend, request),
  stopPackIntake: (request) => ipcRenderer.invoke(packChannels.intakeStop, request),
  answerPackIntakeQuestion: (request) => ipcRenderer.invoke(packChannels.intakeAnswer, request),
  addPackIntakeReference: (request) => ipcRenderer.invoke(packChannels.intakeAddReference, request),
  cancelPackIntake: (intakeId) => ipcRenderer.invoke(packChannels.intakeCancel, intakeId),
  createPackWorkspaceFromIntake: (request) => ipcRenderer.invoke(packChannels.intakeCreate, request),
  getPackLibraryChat: () => ipcRenderer.invoke(packChannels.libraryChatCurrent),
  savePackLibraryChatDraft: (draft) => ipcRenderer.invoke(packChannels.libraryChatSaveDraft, draft),
  preparePackLibraryChat: (request) => ipcRenderer.invoke(packChannels.libraryChatPrepare, request),
  sendPackLibraryChat: (request) => ipcRenderer.invoke(packChannels.libraryChatSend, request),
  stopPackLibraryChat: (request) => ipcRenderer.invoke(packChannels.libraryChatStop, request),
  onPackIntakeChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: PackIntakeStateV1, rolledBackWorkspaceId?: string) =>
      listener(state, rolledBackWorkspaceId);
    ipcRenderer.on(packChannels.intakeChanged, handler);
    return () => ipcRenderer.removeListener(packChannels.intakeChanged, handler);
  },
  onPackWorkspaceChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: PackWorkspaceSnapshotV1, persisted?: unknown) =>
      listener(snapshot, persisted === true);
    ipcRenderer.on(packChannels.changed, handler);
    return () => ipcRenderer.removeListener(packChannels.changed, handler);
  },
  getChatModelPreference: async () => chatModelPreferenceResultSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.getChatModel)
  ),
  setChatModelPreference: (modelId, reasoningEffort) =>
    ipcRenderer.invoke(appSettingsChannels.setChatModel, modelId, reasoningEffort),
  getModelDefaults: async () => modelDefaultsStatusSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.getModelDefaults)
  ),
  setModelDefault: async (role, modelId) => modelDefaultsStatusSchema.parse(
    await ipcRenderer.invoke(
      appSettingsChannels.setModelDefault,
      setModelDefaultRequestSchema.parse({ role, modelId }),
    )
  ),
  listCustomModelEndpoints: async () => z.array(customModelEndpointWithStatusSchema).parse(
    await ipcRenderer.invoke(appSettingsChannels.listCustomModelEndpoints)
  ),
  saveCustomModelEndpoint: async (request) => customModelEndpointWithStatusSchema.parse(
    await ipcRenderer.invoke(
      appSettingsChannels.saveCustomModelEndpoint,
      saveCustomModelEndpointRequestSchema.parse(request),
    )
  ),
  removeCustomModelEndpoint: async (endpointId) => z.object({ removed: z.boolean() }).parse(
    await ipcRenderer.invoke(
      appSettingsChannels.removeCustomModelEndpoint,
      endpointIdRequestSchema.parse({ endpointId }),
    )
  ),
  testCustomModelEndpointModel: async (request) => connectionTestResultSchema.parse(
    await ipcRenderer.invoke(
      appSettingsChannels.testCustomModelEndpointModel,
      testCustomModelRequestSchema.parse(request),
    )
  ),
  getPackBrowserDriver: async () => packBrowserDriverStatusSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.getPackBrowserDriver)
  ),
  setPackBrowserDriver: async (driver) => packBrowserDriverStatusSchema.parse(
    await ipcRenderer.invoke(
      appSettingsChannels.setPackBrowserDriver,
      packBrowserDriverSchema.parse(driver),
    )
  ),
  getDecisionConnection: async () => decisionConnectionStateSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.getDecisionConnection)
  ),
  removeDecisionConnection: async () => decisionConnectionStateSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.removeDecisionConnection)
  ),
  saveDecisionConnection: async (connection, apiKey) => decisionConnectionStateSchema.parse(
    await ipcRenderer.invoke(
      appSettingsChannels.saveDecisionConnection,
      saveDecisionConnectionRequestSchema.parse({
        connection,
        ...(apiKey ? { apiKey } : {}),
      }),
    )
  ),
  testDecisionConnection: async (connection, draftKey) => connectionTestResultSchema.parse(
    await ipcRenderer.invoke(
      appSettingsChannels.testDecisionConnection,
      testDecisionConnectionRequestSchema.parse({
        ...(connection ? { connection } : {}),
        ...(draftKey ? { draftKey } : {}),
      }),
    )
  ),
  getVoicePreferences: async () => voicePreferencesSchema.parse(
    await ipcRenderer.invoke(appSettingsChannels.getVoicePreferences)
  ),
  setVoicePreferences: (preferences) => ipcRenderer.invoke(
    appSettingsChannels.setVoicePreferences, voicePreferencesSchema.parse(preferences)
  ),
  getNarrationSettings: async () => speechSettingsStateSchema.parse(
    await ipcRenderer.invoke(narrationChannels.get)
  ),
  checkNarrationAccount: async (requestId) => speechSettingsStateSchema.parse(
    await ipcRenderer.invoke(narrationChannels.checkAccount, speechRequestIdSchema.parse({ requestId }))
  ),
  testNarration: async (request) => speechTestResultSchema.parse(
    await ipcRenderer.invoke(narrationChannels.test, testSpeechRequestSchema.parse(request))
  ),
  cancelNarrationTest: (requestId) => ipcRenderer.invoke(
    narrationChannels.cancelTest, speechRequestIdSchema.parse({ requestId })
  ),
  saveNarration: async (testRevision) => speechSettingsStateSchema.parse(
    await ipcRenderer.invoke(narrationChannels.save, saveSpeechRequestSchema.parse({ testRevision }))
  ),
  openMicrophonePreferences: () => ipcRenderer.invoke(voiceIpcChannels.openMicrophonePreferences),
  packWorkspace: {
    importZip: () => ipcRenderer.invoke(packWorkspaceImportChannel),
    create: (brief) => ipcRenderer.invoke("pack-workspace:create", brief),
    list: () => ipcRenderer.invoke("pack-workspace:list"),
    load: (workspaceId) => ipcRenderer.invoke("pack-workspace:load", workspaceId),
    close: (owner) => ipcRenderer.invoke("pack-workspace:close", owner),
    references: (owner) => ipcRenderer.invoke("pack-workspace:references", owner),
    addReference: (address, owner) => ipcRenderer.invoke("pack-workspace:add-reference", address, owner),
    owner: () => ipcRenderer.invoke("pack-workspace:owner"),
    openReference: (referenceId, owner) => ipcRenderer.invoke("pack-workspace:open-reference", referenceId, owner)
  },
  referenceBrowser: createReferenceBrowserApi(ipcRenderer),
  browserAgent: createBrowserAgentApi(ipcRenderer),
  getPermissionGrants: () => ipcRenderer.invoke(permissionChannels.list),
  revokePermissionGrant: (id) => ipcRenderer.invoke(permissionChannels.revoke, id),
  getSandboxStatus: () => ipcRenderer.invoke(sandboxStatusChannels.get),
  onSandboxStatus: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, status: SandboxStatus) => listener(status);
    ipcRenderer.on(sandboxStatusChannels.changed, handler);
    return () => ipcRenderer.removeListener(sandboxStatusChannels.changed, handler);
  },
  getLocalVoiceSetupStatus: () => ipcRenderer.invoke(voiceIpcChannels.setupStatus),
  installLocalVoiceModel: (source) => ipcRenderer.invoke(voiceIpcChannels.installModel, source),
  cancelLocalVoiceModelInstall: () => ipcRenderer.invoke(voiceIpcChannels.cancelModelInstall),
  startDictation: (request) => ipcRenderer.invoke(voiceIpcChannels.start, request),
  appendDictationAudio: (request) => ipcRenderer.invoke(voiceIpcChannels.appendAudio, request),
  finishDictationInput: (request) => ipcRenderer.invoke(voiceIpcChannels.finishInput, request),
  cancelDictation: (request) => ipcRenderer.invoke(voiceIpcChannels.cancel, request),
  onDictationChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, update: import("../shared/voice.js").VoiceDictationChangedEvent) => listener(update);
    ipcRenderer.on(voiceIpcChannels.changed, handler);
    return () => ipcRenderer.removeListener(voiceIpcChannels.changed, handler);
  },
  copyReviewScript: (payload) => ipcRenderer.invoke(reviewScriptClipboardChannel, payload),
  getResourcePreview: (referenceId, expectedVersion) => ipcRenderer.invoke(resourcePreviewChannels.preview, referenceId, expectedVersion),
  refreshResourceLink: (referenceId, expectedVersion, allowHttp) => ipcRenderer.invoke(resourcePreviewChannels.refreshLink, referenceId, expectedVersion, allowHttp),
  readAuthenticatedReference: (referenceId) => ipcRenderer.invoke(resourcePreviewChannels.authenticatedRead, referenceId),
  getImageAnnotations: (referenceId, expectedVersion) => ipcRenderer.invoke(resourcePreviewChannels.annotationsGet, referenceId, expectedVersion),
  stageImageAnnotations: (referenceId, expectedVersion, sourceSha256, marks) =>
    ipcRenderer.invoke(resourcePreviewChannels.annotationsStage, referenceId, expectedVersion, sourceSha256, marks),
  reviewImageAnnotations: (referenceId, expectedVersion, revisionId, renderedSha256) =>
    ipcRenderer.invoke(resourcePreviewChannels.annotationsReview, referenceId, expectedVersion, revisionId, renderedSha256),
  queueProjectAutosave: (project, version) => ipcRenderer.invoke(autosaveIpcChannels.queue, project, version),
  flushProjectAutosave: () => ipcRenderer.invoke(autosaveIpcChannels.flush),
  getProjectAutosaveState: () => ipcRenderer.invoke(autosaveIpcChannels.state),
  undoProjectEdit: () => ipcRenderer.invoke(autosaveIpcChannels.undo),
  redoProjectEdit: () => ipcRenderer.invoke(autosaveIpcChannels.redo),
  onProjectAutosaveState: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: AutosaveState) => listener(state);
    ipcRenderer.on(autosaveIpcChannels.changed, handler);
    return () => ipcRenderer.removeListener(autosaveIpcChannels.changed, handler);
  },
  openExternalLink: (url) => invokeCopilot("external:open-url", url),
  onChatStream: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) => {
      const event = chatStreamEventSchema.safeParse(value);
      if (event.success) listener(event.data);
    };
    ipcRenderer.on(chatStreamChannel, handler);
    return () => ipcRenderer.removeListener(chatStreamChannel, handler);
  },
  openChatEditionCanvas: (requestId, projectVersion, instanceId) =>
    invokeCopilot("chat:sdk-canvas-open", requestId, projectVersion, instanceId),
  closeChatEditionCanvas: (instanceId) => invokeCopilot("chat:sdk-canvas-close", instanceId),
  selectChatEditionCanvasItem: (instanceId, projectVersion, editionId, cueId, actionId) =>
    invokeCopilot("chat:sdk-canvas-select", instanceId, projectVersion, editionId, cueId, actionId),
  onSdkCanvasNavigation: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, navigation: SdkCanvasNavigation) => {
      let applied = false;
      try {
        applied = listener(navigation);
      } catch {
        applied = false;
      }
      void ipcRenderer.invoke(sdkCanvasNavigationAckChannel, navigation.navigationId, applied).catch(() => {});
    };
    ipcRenderer.on(sdkCanvasNavigationChannel, handler);
    return () => ipcRenderer.removeListener(sdkCanvasNavigationChannel, handler);
  },
  onSdkCanvasStatus: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, status: SdkCanvasStatus) => listener(status);
    ipcRenderer.on(sdkCanvasStatusChannel, handler);
    return () => ipcRenderer.removeListener(sdkCanvasStatusChannel, handler);
  },
  onSdkSessionEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, fact: SdkSessionEventFact) => listener(fact);
    ipcRenderer.on(sdkSessionEventChannel, handler);
    return () => ipcRenderer.removeListener(sdkSessionEventChannel, handler);
  },
  getVideoToolsStatus: () => ipcRenderer.invoke(videoToolsChannels.status),
  detectVideoTools: () => ipcRenderer.invoke(videoToolsChannels.detect),
  selectVideoTools: (executable) => ipcRenderer.invoke(videoToolsChannels.select, executable),
  recheckVideoTools: () => ipcRenderer.invoke(videoToolsChannels.recheck),
  useAutomaticVideoTools: (choice) => ipcRenderer.invoke(videoToolsChannels.automatic, choice),
  browseVideoTools: () => ipcRenderer.invoke(videoToolsChannels.browse),
  openVideoToolsDownloadGuide: () => ipcRenderer.invoke(videoToolsChannels.guide),
  reserveDemoVideo: () => ipcRenderer.invoke(demoVideoChannels.reserve),
  startDemoVideo: (request) => ipcRenderer.invoke(demoVideoChannels.start, request),
  generateDemoVideoSpeech: (id) => ipcRenderer.invoke(demoVideoChannels.speech, id),
  selectDemoVideo: (selection) => ipcRenderer.invoke(demoVideoChannels.select, selection),
  captureDemoVideoFrame: (request) => ipcRenderer.invoke(demoVideoChannels.frame, request),
  markDemoVideoCue: (request) => ipcRenderer.invoke(demoVideoChannels.cue, request),
  stageDemoVideo: (request) => ipcRenderer.invoke(demoVideoChannels.stage, request),
  finishDemoVideo: (id) => ipcRenderer.invoke(demoVideoChannels.finish, id),
  cancelDemoVideo: (id) => ipcRenderer.invoke(demoVideoChannels.cancel, id),
  prepareLayoutMigration: (expectedVersion) =>
    ipcRenderer.invoke(projectIpcChannels.layoutMigrationPrepare, expectedVersion),
  confirmLayoutMigration: (confirmationId, confirmed) =>
    ipcRenderer.invoke(projectIpcChannels.layoutMigrationConfirm, confirmationId, confirmed),
  acquireResources: (expectedVersion, transfer, source) =>
    ipcRenderer.invoke("resource:acquire", expectedVersion, transfer, source),
  droppedFilePaths: (files) => files.map((file) => webUtils.getPathForFile(file)).filter(Boolean),
  enrichResources: (batchId, modelId, expectedVersion, retry) =>
    invokeCopilot("resource:enrich", batchId, modelId, expectedVersion, retry),
  cancelResourceEnrichment: () => ipcRenderer.invoke("resource:cancel"),
  getProjectSettings: (projectFilePath) =>
    ipcRenderer.invoke(projectIpcChannels.projectSettingsLoad, projectFilePath),
  setProjectAutoEnrichment: (projectFilePath, value) =>
    ipcRenderer.invoke(projectIpcChannels.projectSettingsSet, projectFilePath, value),
  retryProjectSettings: (projectFilePath) =>
    ipcRenderer.invoke(projectIpcChannels.projectSettingsRetry, projectFilePath),
  prepareProjectDelete: (projectFilePath) =>
    ipcRenderer.invoke(projectIpcChannels.projectDeletePrepare, projectFilePath),
  confirmProjectDelete: (confirmationId) =>
    ipcRenderer.invoke(projectIpcChannels.projectDeleteConfirm, confirmationId),
  prepareProjectMigration: (projectFilePath) =>
    ipcRenderer.invoke(projectIpcChannels.projectMigrationPrepare, projectFilePath),
  confirmProjectMigration: (confirmationId) =>
    ipcRenderer.invoke(projectIpcChannels.projectMigrationConfirm, confirmationId),
  switchToMigratedProject: (confirmationId) =>
    ipcRenderer.invoke(projectIpcChannels.projectMigrationSwitch, confirmationId),
  createProject: (project) => ipcRenderer.invoke(projectIpcChannels.projectCreate, project),
  loadWelcomeChat: () => ipcRenderer.invoke(welcomeChatChannels.load),
  enterWelcomeChatHome: () => ipcRenderer.invoke(welcomeChatChannels.enterHome),
  leaveWelcomeChat: () => ipcRenderer.invoke(welcomeChatChannels.leave),
  clearWelcomeChat: (contextId) => ipcRenderer.invoke(welcomeChatChannels.clear, contextId),
  saveWelcomeChat: (contextId, state) =>
    ipcRenderer.invoke(welcomeChatChannels.save, contextId, state),
  sendWelcomeChat: (contextId, message, modelId, reasoningEffort) =>
    invokeCopilot(welcomeChatChannels.send, contextId, message, modelId, reasoningEffort),
  onWelcomeChatRequestStarted: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, request: {
      contextId: string;
      requestId: string;
    }) => listener(request);
    ipcRenderer.on(welcomeChatChannels.requestStarted, handler);
    return () => ipcRenderer.removeListener(welcomeChatChannels.requestStarted, handler);
  },
  cancelWelcomeChat: (contextId, requestId) =>
    ipcRenderer.invoke(welcomeChatChannels.cancel, contextId, requestId),
  discardWelcomeProposal: (contextId, creationIntentId) =>
    ipcRenderer.invoke(welcomeChatChannels.discardProposal, contextId, creationIntentId),
  continueWelcomeProjectSetup: (contextId) =>
    ipcRenderer.invoke(welcomeChatChannels.continueProposal, contextId),
  retireWelcomeProposal: (contextId, creationIntentId) =>
    ipcRenderer.invoke(welcomeChatChannels.retireProposal, contextId, creationIntentId),
  beginWelcomeProjectCreation: (
    contextId,
    creationIntentId,
    creationId,
    projectId,
    name,
    description
  ) =>
    ipcRenderer.invoke(
      welcomeChatChannels.beginCreation,
      contextId,
      creationIntentId,
      creationId,
      projectId,
      name,
      description
    ),
  createWelcomeProject: (contextId, creationIntentId, creationId, name, description) =>
    ipcRenderer.invoke(
      welcomeChatChannels.createProject,
      contextId,
      creationIntentId,
      creationId,
      name,
      description
    ),
  retryWelcomeProjectCreation: (contextId, creationId) =>
    ipcRenderer.invoke(welcomeChatChannels.retryCreation, contextId, creationId),
  openProject: () => ipcRenderer.invoke("project:open"),
  importProject: () => ipcRenderer.invoke(projectIpcChannels.projectImport),
  openRecentProject: (projectFilePath) =>
    ipcRenderer.invoke("project:open-recent", projectFilePath),
  getRecentProjects: () => ipcRenderer.invoke("recent:list"),
  listConversationRecords: (request) => ipcRenderer.invoke("conversation:list", request),
  onConversationRecordsChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("conversation:records-changed", handler);
    return () => ipcRenderer.removeListener("conversation:records-changed", handler);
  },
  loadDirectorProjection: () => ipcRenderer.invoke(directorIpcChannels.load),
  onDirectorProjectionReady: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, projection: import("../shared/director.js").DirectorProjection) =>
      listener(projection);
    ipcRenderer.on(directorIpcChannels.projectionReady, handler);
    return () => ipcRenderer.removeListener(directorIpcChannels.projectionReady, handler);
  },
  listDirectorBoard: (retry?: boolean) =>
    ipcRenderer.invoke(directorBoardIpcChannels.list, retry),
  enqueueDirectorTicket: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.enqueue, request),
  startDirectorTicket: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.start, request),
  restartDirectorTicket: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.restart, request),
  waitDirectorTicket: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.wait, request),
  cancelDirectorTicketWait: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.cancelWait, request),
  stopDirectorRun: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.stopRun, request),
  getDirectorRun: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.getRun, request),
  applyDirectorRun: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.applyRun, request),
  reviewDirectorTicket: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.reviewTicket, request),
  updateDirectorTicketKind: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.updateTicketKind, request),
  moveDirectorTicketNext: (request) =>
    ipcRenderer.invoke(directorBoardIpcChannels.moveNext, request),
  listDirectorDecisions: () => ipcRenderer.invoke(directorDecisionIpcChannels.list),
  clearSettledDirectorDecisions: () =>
    ipcRenderer.invoke(directorDecisionIpcChannels.clearSettled),
  resolveDirectorDecision: (request) =>
    ipcRenderer.invoke(directorDecisionIpcChannels.resolve, request),
  onDirectorDecisionsChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(directorDecisionIpcChannels.changed, handler);
    return () => ipcRenderer.removeListener(directorDecisionIpcChannels.changed, handler);
  },
  onDirectorInvalidated: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, revision: number) => listener({ revision });
    ipcRenderer.on(directorIpcChannels.invalidated, handler);
    return () => ipcRenderer.removeListener(directorIpcChannels.invalidated, handler);
  },
  prepareDirectorSend: (request) =>
    ipcRenderer.invoke(directorIpcChannels.prepareSend, request),
  sendDirectorRequest: (request) =>
    ipcRenderer.invoke(directorIpcChannels.send, request),
  removeDirectorQueueItem: (request) =>
    ipcRenderer.invoke(directorIpcChannels.removeQueue, request),
  stopDirectorRequest: (request) =>
    ipcRenderer.invoke(directorIpcChannels.stop, request),
  retireDirectorProjectCandidate: (request) =>
    ipcRenderer.invoke(directorIpcChannels.retireProjectCandidate, request),
  loadDirectorCreation: () => ipcRenderer.invoke(directorCreationIpcChannels.load),
  prepareDirectorCreation: (request) =>
    ipcRenderer.invoke(directorCreationIpcChannels.prepare, request),
  sendDirectorCreation: (request) =>
    ipcRenderer.invoke(directorCreationIpcChannels.send, request),
  editDirectorCreation: (request) =>
    ipcRenderer.invoke(directorCreationIpcChannels.edit, request),
  confirmDirectorCreation: (request) =>
    ipcRenderer.invoke(directorCreationIpcChannels.confirm, request),
  stopDirectorCreation: (request) =>
    ipcRenderer.invoke(directorCreationIpcChannels.stop, request),
  loadDirectorTimeline: () =>
    ipcRenderer.invoke(directorIpcChannels.loadTimeline),
  clearDirectorConversation: () =>
    ipcRenderer.invoke(directorIpcChannels.clearConversation),
  loadDirectorWorkers: () =>
    ipcRenderer.invoke(directorWorkerIpcChannels.list),
  startDirectorWorkerPlan: (plan) =>
    ipcRenderer.invoke(directorWorkerIpcChannels.startPlan, plan),
  stopDirectorWorker: (request) =>
    ipcRenderer.invoke(directorWorkerIpcChannels.stop, request),
  resumeDirectorWorker: (request) =>
    ipcRenderer.invoke(directorWorkerIpcChannels.resume, request),
  approveDirectorWorkerEffect: (request) =>
    ipcRenderer.invoke(directorWorkerIpcChannels.approve, request),
  onDirectorWorkersChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: import("../shared/director-workers.js").DirectorWorkerSnapshot) =>
      listener(snapshot);
    ipcRenderer.on(directorWorkerIpcChannels.changed, handler);
    return () => ipcRenderer.removeListener(directorWorkerIpcChannels.changed, handler);
  },
  onDirectorTimelineChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: import("../shared/director.js").DirectorTimelineSnapshot) =>
      listener(snapshot);
    ipcRenderer.on(directorIpcChannels.timelineChanged, handler);
    return () => ipcRenderer.removeListener(directorIpcChannels.timelineChanged, handler);
  },
  listWorkspaceFiles: (request) =>
    ipcRenderer.invoke(workspaceFilesIpcChannels.list, request),
  readWorkspaceFile: (request) =>
    ipcRenderer.invoke(workspaceFilesIpcChannels.read, request),
  saveWorkspaceTextEdit: (request) =>
    ipcRenderer.invoke(workspaceFilesIpcChannels.save, request),
  loadConversationTranscript: (request) =>
    ipcRenderer.invoke("conversation:transcript", request),
  setConversationRoute: (request) =>
    ipcRenderer.invoke("conversation:route", request),
  removeRecentProject: (projectFilePath) =>
    ipcRenderer.invoke("recent:remove", projectFilePath),
  reloadProject: (discardUnsaved) => ipcRenderer.invoke("project:reload", discardUnsaved),
  saveProject: (project, expectedVersion) =>
    ipcRenderer.invoke("project:save", project, expectedVersion),
  acceptDraft: (project, expectedVersion, candidate) =>
    ipcRenderer.invoke("draft:accept", project, expectedVersion, candidate),
  importMedia: (kind) => ipcRenderer.invoke("reference:import", kind),
  previewReference: (referenceId) => ipcRenderer.invoke("reference:preview", referenceId),
  openReference: (referenceId) => ipcRenderer.invoke("reference:open", referenceId),
  checkCopilot: () => invokeCopilot("copilot:check"),
  retryCopilotCheck: () => invokeCopilot("copilot:check-retry"),
  getCopilotUsage: (refresh) => invokeCopilot("copilot:usage", refresh),
  generateDirectorQuickStarts: (request) =>
    invokeCopilot(directorIpcChannels.generateQuickStarts, request),
  cancelDirectorQuickStarts: (request) =>
    invokeCopilot(directorIpcChannels.cancelQuickStarts, request),
  generateDraft: (modelId) => invokeCopilot("copilot:generate", modelId),
  generateDescriptionDraft: (editionId, modelId, expectedVersion, sessionId, userMessageId) =>
    invokeCopilot("copilot:generate-description-draft", editionId, modelId, expectedVersion, sessionId, userMessageId),
  loadChatState: () => ipcRenderer.invoke("chat-state:load"),
  ensureChatSession: (editionIds) => ipcRenderer.invoke("chat-state:session", editionIds),
  startNewChat: (editionIds) => ipcRenderer.invoke("chat-state:new", editionIds),
  saveChatState: (state) => ipcRenderer.invoke("chat-state:save", state),
  sendChatRequest: (message, editionId, modelId, reasoningEffort, sessionId, userMessageId, mode, packReferences) =>
    invokeCopilot("chat:send-message", message, editionId, modelId, reasoningEffort, sessionId, userMessageId, mode, packReferences),
  sendChatBatchRequest: (message, editionIds, modelId, expectedProjectVersion, reasoningEffort, references, sessionId, userMessageId, mode, packReferences) =>
    invokeCopilot(
      chatBatchIpcChannels.send,
      message,
      editionIds,
      modelId,
      expectedProjectVersion,
      reasoningEffort,
      references,
      sessionId,
      userMessageId,
      mode,
      packReferences,
    ),
  cancelChatRequest: () => ipcRenderer.invoke("chat:cancel-current"),
  refreshChatCandidate: (candidateId) => ipcRenderer.invoke("chat:candidate-refresh", candidateId),
  editDemoProposal: (candidateId, cueId, actionId, interactionId, input) =>
    ipcRenderer.invoke("chat:demo-proposal-edit", candidateId, cueId, actionId, interactionId, input),
  refreshChatBatchCandidate: (candidateId) =>
    ipcRenderer.invoke(chatBatchIpcChannels.refresh, candidateId),
  authorizeChatA2UIAction: (requestId, projectVersion, action) =>
    ipcRenderer.invoke("chat:a2ui-authorize", requestId, projectVersion, action),
  discardChatCandidate: (candidateId) => ipcRenderer.invoke("chat:candidate-discard", candidateId),
  discardChatBatchCandidate: (candidateId) =>
    ipcRenderer.invoke(chatBatchIpcChannels.discard, candidateId),
  applyChatCandidate: (candidateId) =>
    ipcRenderer.invoke("chat:candidate-apply", candidateId),
  applyChatBatchCandidate: (candidateId) =>
    ipcRenderer.invoke(chatBatchIpcChannels.apply, candidateId),
  undoChatChange: (undoId) => ipcRenderer.invoke("chat:undo", undoId),
  undoChatBatchChange: (undoId) => ipcRenderer.invoke(chatBatchIpcChannels.undo, undoId),
  getWindowState: () => ipcRenderer.invoke("window:get-state"),
  onWindowStateChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: WindowState) => listener(state);
    ipcRenderer.on("window:state-changed", handler);
    return () => ipcRenderer.removeListener("window:state-changed", handler);
  },
  onWindowFullScreenKey: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("window:fullscreen-key", handler);
    return () => ipcRenderer.removeListener("window:fullscreen-key", handler);
  },
  setAudienceFullScreen: (enabled) => ipcRenderer.invoke("window:audience-fullscreen", enabled),
  toggleWindowFullScreen: () => ipcRenderer.invoke("window:toggle-fullscreen"),
  onWindowCloseRequested: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("window:close-requested", handler);
    return () => ipcRenderer.removeListener("window:close-requested", handler);
  },
  minimizeWindow: () => ipcRenderer.invoke("window:minimize"),
  toggleMaximizeWindow: () => ipcRenderer.invoke("window:toggle-maximize"),
  requestWindowClose: () => ipcRenderer.invoke("window:request-close"),
  resolveWindowClose: (allowClose) => ipcRenderer.invoke("window:close-response", allowClose)
};

contextBridge.exposeInMainWorld("demoCreator", Object.freeze(api));
