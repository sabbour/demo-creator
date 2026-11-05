import { app, BrowserWindow, dialog, ipcMain, screen, shell } from "electron";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { CopilotService } from "./copilot.js";
import { ChatMetadataStore } from "./chat-metadata-store.js";
import { registerChatBatchIpcHandlers } from "./chat-ipc.js";
import { ChatService } from "./chat-service.js";
import { acceptCandidate, type DraftComparison } from "../shared/drafts.js";
import type { Story } from "../shared/model.js";
import type { OpenProjectResponse } from "../shared/ipc.js";
import { ProjectStore } from "./project-store.js";
import { ProjectLifecycleStore } from "./project-lifecycle-store.js";
import { ProjectSettingsStore } from "./project-settings-store.js";
import { registerProjectLifecycleIpcHandlers } from "./project-lifecycle-ipc.js";
import { RecentProjectsStore } from "./recent-projects-store.js";
import { isTrustedAppWindow } from "./trusted-app-window.js";
import { validateStory } from "../shared/validation.js";
import {
  runElectronCloseSmoke,
  runElectronDiscardSmoke,
  runElectronRecentErrorSmoke,
  runElectronSmoke,
  runElectronThemeSmoke,
  createElectronSmokeDraftClientFactory
} from "./electron-smoke.js";

const electronSmoke = process.argv.includes("--m1-electron-smoke");
const electronThemeSmoke = process.argv.includes("--m1-electron-theme-smoke");
const electronSmokeC4Only = electronSmoke && process.env.DEMO_CREATOR_SMOKE_C4_ONLY === "true";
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
let smokePhase: "workspace" | "close-save" | "discard" | "recent-error" = "workspace";
let smokeFinished = false;
let smokeRecentWriteFailure = false;
let smokeFailNextTrash = electronSmokeC4Only;
let smokeCancelNextProjectOpen = false;
let smokeDraft: Promise<Story> | undefined;
let smokeSaveBarrier: { started: () => void; wait: Promise<void> } | null = null;
let smokeMetadataFailureMarker: string | undefined;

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
const singleInstanceProbe = process.argv.includes("--m1-single-instance-probe");
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (singleInstanceProbe) {
  app.exit(hasSingleInstanceLock ? 73 : 0);
}
if (!hasSingleInstanceLock) {
  app.quit();
}
const projectStore = new ProjectStore();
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
const projectSettingsStore = new ProjectSettingsStore(app.getPath("userData"));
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
  electronSmoke ? createElectronSmokeDraftClientFactory() : undefined,
  app.isPackaged ? process.resourcesPath : undefined
);
const chat = new ChatService(projectStore, copilot);
const chatMetadata = new ChatMetadataStore(app.getPath("userData"), async (source, destination) => {
  if (electronSmoke && smokeMetadataFailureMarker) {
    if (!smokeCreatedProjectFilePath) {
      throw new Error("The smoke project file path was not recorded.");
    }
    const yaml = await readFile(smokeCreatedProjectFilePath, "utf8");
    if (yaml.includes(smokeMetadataFailureMarker)) {
      smokeMetadataFailureMarker = undefined;
      throw Object.assign(new Error("Injected metadata save failure."), { code: "EIO" });
    }
  }
  await rename(source, destination);
});
let mainWindow: BrowserWindow | null = null;
let closing = false;
let closeRequested = false;
let allowCloseOnce = false;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function showOpenDialog(options: Electron.OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> {
  if (electronSmoke) {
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
      : options.title === "Choose reference media"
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
  if (chat.isBusy) {
    throw new Error("Wait for the current chat request to finish.");
  }
  const snapshot = await projectStore.withProjectWriteLock(
    () => withCurrentProjectSettingsLock(async () => {
      if (chat.isBusy) {
        throw new Error("Wait for the current chat request to finish.");
      }
      return projectStore.open(filePath);
    })
  );
  chat.clearTransient();
  const context = projectStore.getOpenProjectContext();
  return {
    snapshot,
    projectFilePath: context.filePath,
    warnings: await rememberRecentProject()
  };
}

function publishWindowState(window: BrowserWindow): void {
  if (window === mainWindow && !window.webContents.isDestroyed()) {
    window.webContents.send("window:state-changed", { maximized: window.isMaximized() });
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
      webSecurity: true
    }
  });
  mainWindow = window;
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.once("ready-to-show", () => {
    window.show();
    publishWindowState(window);
  });
  window.on("maximize", () => publishWindowState(window));
  window.on("unmaximize", () => publishWindowState(window));
  window.on("restore", () => publishWindowState(window));
  window.on("close", (event) => {
    if (
      allowCloseOnce ||
      window.webContents.isDestroyed() ||
      window.webContents.isLoadingMainFrame()
    ) {
      allowCloseOnce = false;
      return;
    }
    event.preventDefault();
    if (!closeRequested) {
      closeRequested = true;
      window.webContents.send("window:close-requested");
    }
  });
  window.on("closed", () => {
    closeRequested = false;
    allowCloseOnce = false;
    chat.clearTransient();
    if (mainWindow === window) {
      mainWindow = null;
    }
  });
  if (electronSmoke && smokeProjectDirectory && smokeUserDataDirectory) {
    window.webContents.on("console-message", (details) => {
      console.log(`[electron-smoke renderer] ${details.message}`);
    });
    window.webContents.once("did-finish-load", () => {
      if (electronThemeSmoke) {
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
            if (electronSmokeC4Only) {
              smokeFinished = true;
              console.log("[electron-smoke] C4 project lifecycle passed");
              app.quit();
              return;
            }
            smokePhase = "close-save";
            createWindow();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] failed:", error);
            app.exit(1);
          });
      } else if (smokePhase === "close-save") {
        void runElectronCloseSmoke(window, smokeProjectDirectory, holdNextSmokeSave)
          .then(() => {
            smokePhase = "discard";
            createWindow();
          })
          .catch((error: unknown) => {
            console.error("[electron-smoke] save/cancel close flow failed:", message(error));
            app.exit(1);
          });
      } else if (smokePhase === "discard") {
        void runElectronDiscardSmoke(window, smokeProjectDirectory)
          .then(() => {
            smokePhase = "recent-error";
            return writeFile(
              path.join(smokeUserDataDirectory!, "recent-projects.json"),
              Buffer.from("{damaged recent-project list")
            );
          })
          .then(() => {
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
  return { maximized: window.isMaximized() };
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
    await projectStore.withProjectWriteLock(
      () => withCurrentProjectSettingsLock(async () => {
        closeRequested = false;
        allowCloseOnce = true;
        window.close();
      })
    );
    return;
  }
  closeRequested = false;
});

registerProjectLifecycleIpcHandlers({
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
  openProjectFile,
  isProjectBusy: () => chat.isBusy,
  clearProjectTransient: () => {
    chat.clearTransient();
    if (electronSmoke && smokePhase === "workspace" && projectStore.hasOpenProject()) {
      smokeCreatedProjectFilePath = projectStore.getOpenProjectContext().filePath;
    }
  }
});

ipcMain.handle("project:open", async () => {
  if (chat.isBusy) {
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

ipcMain.handle("project:reload", async () => {
  if (chat.isBusy) {
    throw new Error("Wait for the current chat request to finish.");
  }
  const snapshot = await projectStore.withProjectWriteLock(
    () => withCurrentProjectSettingsLock(() => projectStore.reload())
  );
  chat.clearTransient();
  return snapshot;
});

ipcMain.handle("project:save", async (_event, project: unknown, expectedVersion: unknown) => {
  await waitForSmokeSave();
  if (chat.isBusy) {
    throw new Error("Wait for the current chat request to finish.");
  }
  const version = requiredString(expectedVersion, "Project version");
  const saved = await projectStore.save(project, version);
  chat.invalidateForProjectWrite();
  const context = projectStore.getOpenProjectContext();
  const catalog = await recentProjects.renameExisting(context.filePath, context.project.name);
  return {
    ...saved,
    warnings: [
      ...saved.warnings,
      ...(catalog.error ? ["The project was saved, but its recent-project name was not updated."] : [])
    ]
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
    if (chat.isBusy) {
      throw new Error("Wait for the current chat request to finish.");
    }
    await waitForSmokeSave();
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

ipcMain.handle("reference:preview", async (_event, referenceId: unknown) => {
  return projectStore.preview(requiredString(referenceId, "Reference ID"));
});

ipcMain.handle("reference:open", async (_event, referenceId: unknown) => {
  const url = await projectStore.openReference(requiredString(referenceId, "Reference ID"));
  await shell.openExternal(url);
});

ipcMain.handle("copilot:check", async () => {
  return copilot.check();
});

ipcMain.handle("copilot:generate", async (_event, modelId: unknown) => {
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

ipcMain.handle("chat-state:load", (event) => {
  requireTrustedAppWindow(event);
  return chatMetadata.load(projectStore.getOpenProjectContext());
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
  async (event, messageText: unknown, editionId: unknown, modelId: unknown, reasoningEffort: unknown) => {
  requireTrustedAppWindow(event);
  return chat.sendMessage(messageText, editionId, modelId, reasoningEffort);
});

ipcMain.handle("chat:cancel-current", async (event) => {
  requireTrustedAppWindow(event);
  await chat.cancelCurrentRequest();
});

ipcMain.handle("chat:candidate-refresh", async (event, candidateId: unknown) => {
  requireTrustedAppWindow(event);
  return chat.refreshCandidate(candidateId);
});

ipcMain.handle(
  "chat:a2ui-authorize",
  async (event, requestId: unknown, projectVersion: unknown, action: unknown) => {
    requireTrustedAppWindow(event);
    return chat.authorizeA2UIAction(requestId, projectVersion, action);
  }
);

ipcMain.handle("chat:candidate-discard", (event, candidateId: unknown) => {
  requireTrustedAppWindow(event);
  chat.discardCandidate(candidateId);
});

ipcMain.handle("chat:candidate-apply", async (event, candidateId: unknown, approvalId: unknown) => {
  requireTrustedAppWindow(event);
  await waitForSmokeSave();
  return chat.applyCandidate(candidateId, approvalId);
});

ipcMain.handle("chat:undo", async (event, undoId: unknown) => {
  requireTrustedAppWindow(event);
  await waitForSmokeSave();
  return chat.undoChange(undoId);
});

registerChatBatchIpcHandlers(ipcMain, chat, requireTrustedAppWindow, waitForSmokeSave);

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
  app.whenReady().then(createWindow);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
  app.on("before-quit", (event) => {
    if (closing) {
      return;
    }
    event.preventDefault();
    closing = true;
    void copilot.stop()
      .catch((error: unknown) => console.error("Copilot cleanup failed during shutdown:", error))
      .finally(() => app.quit());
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
    dialog.showErrorBox("Demo Creator error", message(error));
  });
}
