import { contextBridge, ipcRenderer } from "electron";
import {
  chatBatchIpcChannels,
  type DesktopApi,
  type WindowState
} from "../shared/ipc.js";
import { projectIpcChannels } from "../shared/project-ipc.js";

const api: DesktopApi = {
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
  openProject: () => ipcRenderer.invoke("project:open"),
  openRecentProject: (projectFilePath) =>
    ipcRenderer.invoke("project:open-recent", projectFilePath),
  getRecentProjects: () => ipcRenderer.invoke("recent:list"),
  removeRecentProject: (projectFilePath) =>
    ipcRenderer.invoke("recent:remove", projectFilePath),
  reloadProject: () => ipcRenderer.invoke("project:reload"),
  saveProject: (project, expectedVersion) =>
    ipcRenderer.invoke("project:save", project, expectedVersion),
  acceptDraft: (project, expectedVersion, candidate) =>
    ipcRenderer.invoke("draft:accept", project, expectedVersion, candidate),
  importMedia: (kind) => ipcRenderer.invoke("reference:import", kind),
  previewReference: (referenceId) => ipcRenderer.invoke("reference:preview", referenceId),
  openReference: (referenceId) => ipcRenderer.invoke("reference:open", referenceId),
  checkCopilot: () => ipcRenderer.invoke("copilot:check"),
  generateDraft: (modelId) => ipcRenderer.invoke("copilot:generate", modelId),
  loadChatState: () => ipcRenderer.invoke("chat-state:load"),
  saveChatState: (state) => ipcRenderer.invoke("chat-state:save", state),
  sendChatRequest: (message, editionId, modelId, reasoningEffort) =>
    ipcRenderer.invoke("chat:send-message", message, editionId, modelId, reasoningEffort),
  sendChatBatchRequest: (message, editionIds, modelId, expectedProjectVersion, reasoningEffort, references) =>
    ipcRenderer.invoke(
      chatBatchIpcChannels.send,
      message,
      editionIds,
      modelId,
      expectedProjectVersion,
      reasoningEffort,
      references
    ),
  cancelChatRequest: () => ipcRenderer.invoke("chat:cancel-current"),
  refreshChatCandidate: (candidateId) => ipcRenderer.invoke("chat:candidate-refresh", candidateId),
  refreshChatBatchCandidate: (candidateId) =>
    ipcRenderer.invoke(chatBatchIpcChannels.refresh, candidateId),
  authorizeChatA2UIAction: (requestId, projectVersion, action) =>
    ipcRenderer.invoke("chat:a2ui-authorize", requestId, projectVersion, action),
  discardChatCandidate: (candidateId) => ipcRenderer.invoke("chat:candidate-discard", candidateId),
  discardChatBatchCandidate: (candidateId) =>
    ipcRenderer.invoke(chatBatchIpcChannels.discard, candidateId),
  applyChatCandidate: (candidateId, approvalId) =>
    ipcRenderer.invoke("chat:candidate-apply", candidateId, approvalId),
  applyChatBatchCandidate: (candidateId, approvalId) =>
    ipcRenderer.invoke(chatBatchIpcChannels.apply, candidateId, approvalId),
  undoChatChange: (undoId) => ipcRenderer.invoke("chat:undo", undoId),
  undoChatBatchChange: (undoId) => ipcRenderer.invoke(chatBatchIpcChannels.undo, undoId),
  getWindowState: () => ipcRenderer.invoke("window:get-state"),
  onWindowStateChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: WindowState) => listener(state);
    ipcRenderer.on("window:state-changed", handler);
    return () => ipcRenderer.removeListener("window:state-changed", handler);
  },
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
