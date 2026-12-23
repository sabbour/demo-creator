import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent, MessageBoxOptions } from "electron";
import { projectIpcChannels } from "../src/shared/project-ipc.js";
import type { OpenProjectResponse } from "../src/shared/ipc.js";
import { ProjectLifecycleStore } from "../src/main/project-lifecycle-store.js";
import {
  createProjectWithLifecycle,
  registerProjectLifecycleIpcHandlers,
} from "../src/main/project-lifecycle-ipc.js";
import { ProjectSettingsStore } from "../src/main/project-settings-store.js";
import { ProjectStore } from "../src/main/project-store.js";
import { RecentProjectsStore } from "../src/main/recent-projects-store.js";
import type { ProjectPackDependencyInspection } from "../src/shared/project-ipc.js";
import { isTrustedAppWindow } from "../src/main/trusted-app-window.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let markStarted!: () => void;
  const started = new Promise<void>((complete) => {
    markStarted = complete;
  });
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve, started, markStarted };
}

async function createHarness(
  root: string,
  options: {
    failTrash?: boolean; failSettingsWrite?: boolean; flushPendingProject?: () => Promise<void>;
    onDeleted?: (projectId: string, projectFilePath: string) => Promise<void>;
    inspectProjectDependency?: (dependency: unknown) => Promise<ProjectPackDependencyInspection>;
    pickProjectImport?: () => Promise<string | null>;
    failOpenImported?: boolean;
  } = {}
) {
  const userDataDirectory = path.join(root, "user-data");
  const projectsDirectory = path.join(root, "projects");
  const recycleDirectory = path.join(root, "recycle-bin");
  await Promise.all([
    mkdir(userDataDirectory),
    mkdir(projectsDirectory),
    mkdir(recycleDirectory)
  ]);
  const projectStore = new ProjectStore();
  const recentProjects = new RecentProjectsStore(userDataDirectory);
  const settingsStore = new ProjectSettingsStore(userDataDirectory, options.failSettingsWrite
    ? { rename: async () => { throw Object.assign(new Error("Settings write failed."), { code: "EIO" }); } }
    : {});
  const lifecycle = new ProjectLifecycleStore({
    userDataDirectory,
    projectStore,
    recentProjects,
    settingsStore,
    ...(options.onDeleted ? { onDeleted: options.onDeleted } : {}),
    protectedRoots: [path.join(root, "protected")],
    protectedSubtrees: [path.join(root, "protected")],
    trashItem: async (directoryPath) => {
      if (options.failTrash) {
        throw new Error("Fake Recycle Bin failure.");
      }

      await rename(directoryPath, path.join(recycleDirectory, randomUUID()));
    }
  });

  const handlers = new Map<string, InvokeHandler>();
  const ipcMain = {
    handle: (channel: string, handler: InvokeHandler) => handlers.set(channel, handler)
  } as unknown as Pick<IpcMain, "handle">;
  const frame = { url: "file:///app/index.html" };
  const webContents = { mainFrame: frame, getURL: () => frame.url };
  const window = { webContents } as unknown as BrowserWindow;
  const trustedEvent = { sender: webContents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  const untrustedEvent = { sender: {}, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  const requireTrustedWindow = (event: IpcMainInvokeEvent): BrowserWindow => {
    if (!isTrustedAppWindow(event, window)) {
      throw new Error("This operation is only available to the Demo Creator window.");
    }
    return window;
  };
  const dialogs: MessageBoxOptions[] = [];
  let dialogResponse = 1;
  let failDialog = false;
  let nextDialog: ReturnType<typeof makeDeferred<{ response: number }>> | undefined;
  let nextParentPicker: ReturnType<typeof makeDeferred<string | null>> | undefined;
  let nextProjectOpen: ReturnType<typeof makeDeferred<void>> | undefined;
  let busy = false;
  const withCurrentProjectSettingsLock = async <T>(action: () => Promise<T>): Promise<T> => {
    if (!projectStore.hasOpenProject()) {
      return action();
    }
    const filePath = projectStore.getOpenProjectContext().filePath;
    const retried = await settingsStore.retry(filePath);
    if (retried.status === "pending") {
      throw new Error(retried.error ?? "Resolve the pending project setting.");
    }
    return settingsStore.withProjectSettingsLock(filePath, async (settings) => {
      if (settings.status === "pending") {
        throw new Error(settings.error ?? "Resolve the pending project setting.");
      }
      return action();
    });
  };
  const openProjectFile = async (filePath: string): Promise<OpenProjectResponse> => {
    if (busy) {
      throw new Error("Wait for the current operation to finish.");
    }
    const snapshot = await projectStore.withProjectWriteLock(
      () => withCurrentProjectSettingsLock(async () => {
        if (nextProjectOpen) {
          const deferred = nextProjectOpen;
          nextProjectOpen = undefined;
          deferred.markStarted();
          await deferred.promise;
        }
        if (busy) {
          throw new Error("Wait for the current operation to finish.");
        }
        if (options.failOpenImported && filePath.includes("imported-projects")) {
          throw new Error("Injected imported Project open failure.");
        }
        return projectStore.open(filePath);
      })
    );
    const catalog = await recentProjects.remember(snapshot.project.name, filePath);
    return {
      snapshot,
      projectFilePath: filePath,
      warnings: catalog.error ? ["The project opened, but the recent projects list was not saved."] : []
    };
  };

  registerProjectLifecycleIpcHandlers({
    ipcMain,
    projectStore,
    recentProjects,
    settingsStore,
    lifecycle,
    requireTrustedWindow,
    showMessageBox: async (_window, messageOptions) => {
      dialogs.push(messageOptions);
      if (failDialog) {
        throw new Error("Fake confirmation dialog failure.");
      }
      if (nextDialog) {
        const deferred = nextDialog;
        nextDialog = undefined;
        deferred.markStarted();
        return deferred.promise;
      }
      return { response: dialogResponse };
    },
    pickProjectParent: async () => {
      if (nextParentPicker) {
        const deferred = nextParentPicker;
        nextParentPicker = undefined;
        deferred.markStarted();
        return deferred.promise;
      }
      return projectsDirectory;
    },
    ...(options.pickProjectImport ? {
      pickProjectImport: async () => options.pickProjectImport!(),
    } : {}),
    withCurrentProjectSettingsLock,
    ...(options.flushPendingProject ? { flushPendingProject: options.flushPendingProject } : {}),
    openProjectFile,
    isProjectBusy: () => busy,
    clearProjectTransient: () => undefined,
    ...(options.inspectProjectDependency
      ? {
          packLibrary: {
            inspectProjectDependency: options.inspectProjectDependency,
            withVerifiedProjectDependency: async <T>(
              dependency: unknown,
              action: (inspection: ProjectPackDependencyInspection) => Promise<T>
            ): Promise<T> => {
              const inspection = await options.inspectProjectDependency!(dependency);
              if (inspection.status !== "available") {
                throw new Error(inspection.reason ?? "That exact Pack version is unavailable.");
              }
              return action(inspection);
            }
          }
        }
      : {})
  });

  const invoke = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    assert.ok(handler, `Missing IPC handler for ${channel}`);
    return handler(trustedEvent, ...args);
  };
  return {
    userDataDirectory,
    projectsDirectory,
    recycleDirectory,
    projectStore,
    recentProjects,
    settingsStore,
    lifecycle,
    dialogs,
    invoke,
    handlers,
    trustedEvent,
    untrustedEvent,
    setDialogResponse: (response: number) => { dialogResponse = response; },
    failDialog: (value: boolean) => { failDialog = value; },
    setBusy: (value: boolean) => { busy = value; },
    deferNextDialog: () => {
      const deferred = makeDeferred<{ response: number }>();
      nextDialog = deferred;
      return {
        started: deferred.started,
        respond: (response: number) => deferred.resolve({ response })
      };
    },
    deferNextParentPicker: () => {
      const deferred = makeDeferred<string | null>();
      nextParentPicker = deferred;
      return {
        started: deferred.started,
        choose: (directoryPath: string | null) => deferred.resolve(directoryPath)
      };
    },
    deferNextProjectOpen: () => {
      const deferred = makeDeferred<void>();
      nextProjectOpen = deferred;
      return {
        started: deferred.started,
        continue: () => deferred.resolve()
      };
    }
  };
}

test("Project import cancellation adds nothing and open failure is retryable after commit", async () => {
  const directory = await makeTestDirectory();
  const secondDirectory = await makeTestDirectory();
  try {
    const sourceDirectory = path.join(directory.path, "source-project");
    await mkdir(sourceDirectory);
    await new ProjectStore().create(sourceDirectory, sampleProject());
    const sourcePath = path.join(sourceDirectory, "demo.yaml");
    let selected: string | null = null;
    const cancelled = await createHarness(directory.path, {
      pickProjectImport: async () => selected,
    });
    const cancelResult = await cancelled.invoke(projectIpcChannels.projectImport);
    assert.deepEqual(cancelResult, { kind: "cancelled" });
    assert.deepEqual((await cancelled.recentProjects.list()).entries, []);

    selected = sourcePath;
    const imported = await createHarness(secondDirectory.path, {
      pickProjectImport: async () => selected,
      failOpenImported: true,
    });
    const result = await imported.invoke(projectIpcChannels.projectImport) as {
      kind: string;
      binding?: { projectFilePath: string; name: string };
    };
    assert.equal(result.kind, "imported");
    if (result.kind === "imported") {
      assert.equal((await imported.recentProjects.find(result.binding!.projectFilePath))?.name, result.binding!.name);
      assert.equal(await lstat(result.binding!.projectFilePath).then((info) => info.isFile()), true);
    }
  } finally {
    await directory.cleanup();
    await secondDirectory.cleanup();
  }
});

test("Project Pack IPC validates trusted exact library identity and preserves the Project on mismatch", async () => {
  const directory = await makeTestDirectory();
  try {
    const exact = {
      packId: "accepted-icons",
      version: "1.2.3",
      contentHash: "a".repeat(64)
    };
    let status: ProjectPackDependencyInspection["status"] = "available";
    let flushes = 0;
    const harness = await createHarness(directory.path, {
      flushPendingProject: async () => { flushes++; },
      inspectProjectDependency: async (value) => ({
        dependency: value as typeof exact,
        status,
        name: status === "available" ? "Accepted icons" : null,
        kind: status === "available" ? "icons" : null,
        reason: status === "available" ? null : "The exact accepted Pack version is unavailable."
      })
    });
    const created = await harness.invoke(projectIpcChannels.projectCreate, sampleProject()) as {
      snapshot: { version: string };
    };
    const filePath = harness.projectStore.getOpenProjectContext().filePath;
    const before = await readFile(filePath);

    status = "hash-mismatch";
    await assert.rejects(
      () => harness.invoke(projectIpcChannels.projectPackAdd, created.snapshot.version, exact),
      /exact accepted Pack version is unavailable/
    );
    assert.deepEqual(await readFile(filePath), before);

    status = "available";
    const linked = await harness.invoke(
      projectIpcChannels.projectPackAdd,
      created.snapshot.version,
      exact
    ) as { snapshot: { project: ReturnType<typeof sampleProject>; version: string } };
    assert.equal(linked.snapshot.project.schemaVersion, 3);
    assert.deepEqual(linked.snapshot.project.packDependencies, [exact]);
    assert.deepEqual(
      await harness.invoke(projectIpcChannels.projectPackInspect, linked.snapshot.version),
      [{
        dependency: exact,
        status: "available",
        name: "Accepted icons",
        kind: "icons",
        reason: null
      }]
    );
    const linkedBytes = await readFile(filePath);

    await assert.rejects(
      () => harness.invoke(
        projectIpcChannels.projectPackRemove,
        linked.snapshot.version,
        { ...exact, contentHash: "b".repeat(64) }
      ),
      /no longer exists/
    );
    assert.deepEqual(await readFile(filePath), linkedBytes);

    const removed = await harness.invoke(
      projectIpcChannels.projectPackRemove,
      linked.snapshot.version,
      exact
    ) as { snapshot: { project: ReturnType<typeof sampleProject> } };
    assert.equal(removed.snapshot.project.schemaVersion, 1);
    assert.equal(removed.snapshot.project.packDependencies, undefined);
    assert.equal(flushes >= 4, true);
  } finally {
    await directory.cleanup();
  }
});

test("Project Pack IPC rejects untrusted senders and invalid dependency fields", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path, {
      inspectProjectDependency: async (value) => ({
        dependency: value as ProjectPackDependencyInspection["dependency"],
        status: "available",
        name: "Accepted",
        kind: "components",
        reason: null
      })
    });
    const created = await harness.invoke(projectIpcChannels.projectCreate, sampleProject()) as {
      snapshot: { version: string };
    };
    const untrusted = harness.handlers.get(projectIpcChannels.projectPackAdd)!;
    await assert.rejects(
      async () => await untrusted(harness.untrustedEvent, created.snapshot.version, {
        packId: "accepted",
        version: "1.0.0",
        contentHash: "a".repeat(64)
      }),
      /only available to the Demo Creator window/
    );
    await assert.rejects(
      () => harness.invoke(projectIpcChannels.projectPackAdd, created.snapshot.version, {
        packId: "../escape",
        version: "1.0",
        contentHash: "bad"
      })
    );
    assert.equal(harness.projectStore.getSavedProject().schemaVersion, 1);
  } finally {
    await directory.cleanup();
  }
});

test("lifecycle flushes before create and Delete, cancels without flushing, and preserves files on flush failure", async () => {
  const directory = await makeTestDirectory();
  try {
    let flushes = 0;
    let fail = false;
    const harness = await createHarness(directory.path, {
      flushPendingProject: async () => {
        flushes++;
        if (fail) throw new Error("The latest edit could not be saved.");
      }
    });
    await harness.invoke(projectIpcChannels.projectCreate, sampleProject());
    assert.equal(flushes, 1);
    const filePath = harness.projectStore.getOpenProjectContext().filePath;
    const original = await readFile(filePath);
    const cancelled = await harness.invoke(projectIpcChannels.projectDeletePrepare, filePath) as {
      kind: string; plan: { confirmationId: string };
    };
    assert.equal(cancelled.kind, "ready");
    assert.equal(flushes, 2);
    await harness.invoke(projectIpcChannels.projectDeleteConfirm, cancelled.plan.confirmationId);
    assert.equal(flushes, 2, "Cancel must not require another successful save.");
    const confirmed = await harness.invoke(projectIpcChannels.projectDeletePrepare, filePath) as typeof cancelled;
    harness.setDialogResponse(0);
    fail = true;
    await assert.rejects(() => harness.invoke(projectIpcChannels.projectDeleteConfirm, confirmed.plan.confirmationId),
      /latest edit could not be saved/);
    assert.equal(flushes, 4);
    assert.deepEqual(await readFile(filePath), original);
    assert.deepEqual(await readdir(harness.recycleDirectory), []);
    await assert.rejects(() => harness.invoke(projectIpcChannels.projectCreate, sampleProject()),
      /latest edit could not be saved/);
    await assert.rejects(() => harness.invoke(projectIpcChannels.projectMigrationPrepare, filePath),
      /latest edit could not be saved/);
    assert.equal(harness.projectStore.getOpenProjectContext().filePath, filePath);
    assert.equal((await readdir(harness.projectsDirectory)).length, 1);
  } finally { await directory.cleanup(); }
});

test("project IPC creates one dedicated Default project and loads inactive settings without opening YAML", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path);
    let openCalls = 0;
    const open = harness.projectStore.open.bind(harness.projectStore);
    harness.projectStore.open = async (filePath) => {
      openCalls += 1;
      return open(filePath);
    };

    const newProject = sampleProject();
    newProject.editions = [];
    const created = await harness.invoke(projectIpcChannels.projectCreate, newProject) as {
      snapshot: { project: ReturnType<typeof sampleProject> };
      warnings: string[];
    };
    const projectFilePath = harness.projectStore.getOpenProjectContext().filePath;
    assert.equal(path.dirname(path.dirname(projectFilePath)), harness.projectsDirectory);
    assert.equal(created.snapshot.project.editions.length, 1);
    assert.equal(created.snapshot.project.editions[0]?.name, "Default");
    assert.equal(created.snapshot.project.defaultEditionId, created.snapshot.project.editions[0]?.id);
    assert.deepEqual(created.warnings, []);
    assert.equal((await lstat(path.join(path.dirname(projectFilePath), ".demo-creator-owner.json"))).isFile(), true);

    harness.projectStore.closeIfCurrentPath(projectFilePath);
    const settings = await harness.invoke(projectIpcChannels.projectSettingsLoad, projectFilePath);
    assert.deepEqual(settings, {
      autoEnrichResources: true,
      status: "default",
      suspendAutomaticEnrichment: false,
      error: null
    });

    assert.equal(openCalls, 0);

    await harness.projectStore.open(projectFilePath);
    await harness.recentProjects.remove(projectFilePath);
    assert.deepEqual(
      await harness.invoke(projectIpcChannels.projectSettingsLoad, projectFilePath),
      settings
    );
    assert.equal(openCalls, 1);
  } finally {
    await directory.cleanup();
  }
});

test("Project creation persists exact Director Pack References in the first write", async () => {
  const directory = await makeTestDirectory();
  try {
    const userDataDirectory = path.join(directory.path, "user-data");
    const projectsDirectory = path.join(directory.path, "projects");
    await Promise.all([mkdir(userDataDirectory), mkdir(projectsDirectory)]);
    const projectStore = new ProjectStore();
    const recentProjects = new RecentProjectsStore(userDataDirectory);
    const settingsStore = new ProjectSettingsStore(userDataDirectory);
    const lifecycle = new ProjectLifecycleStore({
      userDataDirectory,
      projectStore,
      recentProjects,
      settingsStore,
    });
    const reference = {
      packId: "smoke-icons",
      version: "1.0.0",
      contentHash: "1".repeat(64),
      name: "Smoke icons",
      kind: "icon-collection" as const,
    };
    const dependency = {
      packId: reference.packId,
      version: reference.version,
      contentHash: reference.contentHash,
    };
    const project = sampleProject();
    project.editions = [];
    const linked = {
      ...project,
      schemaVersion: 3 as const,
      packDependencies: [dependency],
    };
    const create = async (packReferences = [reference]) => createProjectWithLifecycle({
      ipcMain: {} as Pick<IpcMain, "handle">,
      projectStore,
      recentProjects,
      settingsStore,
      lifecycle,
      requireTrustedWindow: () => ({}) as BrowserWindow,
      showMessageBox: async () => ({ response: 0 }),
      pickProjectParent: async () => projectsDirectory,
      withCurrentProjectSettingsLock: async (action) => action(),
      openProjectFile: async () => assert.fail("The create path must not reopen through a dialog."),
      isProjectBusy: () => false,
      clearProjectTransient: () => undefined,
    }, {} as IpcMainInvokeEvent, linked, {
      creationId: randomUUID(),
      isCurrent: () => true,
      packReferences,
    });

    await assert.rejects(
      () => create([{ ...reference, contentHash: "f".repeat(64) }]),
      /Pack References changed/,
    );
    assert.deepEqual(await readdir(projectsDirectory), []);

    const created = await create();
    assert.ok(created);
    assert.equal(created.snapshot.layoutVersion, 2);
    assert.deepEqual(created.snapshot.project.packDependencies, [dependency]);
    assert.equal(created.snapshot.project.editions.length, 1);
    assert.equal(created.snapshot.project.editions[0]?.name, "Default");
  } finally {
    await directory.cleanup();
  }
});

test("project creation stops if chat becomes busy while the parent picker is open", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path);
    const picker = harness.deferNextParentPicker();
    const creating = harness.invoke(projectIpcChannels.projectCreate, sampleProject());
    await picker.started;

    harness.setBusy(true);
    picker.choose(harness.projectsDirectory);
    await assert.rejects(creating, /Wait for the current operation to finish/);
    assert.deepEqual(await readdir(harness.projectsDirectory), []);
    assert.equal(harness.projectStore.hasOpenProject(), false);
  } finally {
    await directory.cleanup();
  }
});

test("project settings IPC accepts only active or catalog paths and blocks leaving a failed OFF write", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path, { failSettingsWrite: true });
    const created = await harness.invoke(projectIpcChannels.projectCreate, sampleProject());
    assert.ok(created);
    const projectFilePath = harness.projectStore.getOpenProjectContext().filePath;

    await assert.rejects(
      harness.invoke(projectIpcChannels.projectSettingsLoad, path.join(directory.path, "unknown", "demo.yaml")),
      /no longer in recent projects or open/
    );
    await assert.rejects(
      async () => {
        const handler = harness.handlers.get(projectIpcChannels.projectSettingsSet)!;
        return handler(harness.untrustedEvent, projectFilePath, false);
      },
      /only available to the Demo Creator window/
    );
    await assert.rejects(
      harness.invoke(projectIpcChannels.projectSettingsSet, projectFilePath, "off"),
      /Choose whether to enable/
    );

    const state = await harness.invoke(
      projectIpcChannels.projectSettingsSet,
      projectFilePath,
      false
    ) as { autoEnrichResources: boolean; status: string; suspendAutomaticEnrichment: boolean };
    assert.deepEqual(state, {
      autoEnrichResources: false,
      status: "pending",
      suspendAutomaticEnrichment: true,
      error: "Project settings could not be saved. Automatic enrichment is suspended until the setting is saved."
    });
    await assert.rejects(
      harness.invoke(projectIpcChannels.projectCreate, sampleProject()),
      /Automatic enrichment is suspended/
    );
    assert.equal((await readdir(harness.projectsDirectory)).length, 1);
  } finally {
    await directory.cleanup();
  }
});

test("Delete IPC shows the exact target and contents, and only trashes after confirmation", async () => {
  const directory = await makeTestDirectory();
  try {
    const cleanup: string[] = [];
    const harness = await createHarness(directory.path, {
      onDeleted: async (_id, filePath) => {
        await assert.rejects(lstat(filePath), { code: "ENOENT" });
        cleanup.push(filePath);
      },
    });
    await harness.invoke(projectIpcChannels.projectCreate, sampleProject());
    const projectFilePath = harness.projectStore.getOpenProjectContext().filePath;
    const prepared = await harness.invoke(
      projectIpcChannels.projectDeletePrepare,
      projectFilePath
    ) as { kind: string; plan?: { confirmationId: string; projectDirectory: string; contents: Array<{ relativePath: string }> } };
    assert.equal(prepared.kind, "ready");
    assert.ok(prepared.plan);

    const canceled = await harness.invoke(
      projectIpcChannels.projectDeleteConfirm,
      prepared.plan.confirmationId
    );
    assert.deepEqual(canceled, { kind: "cancelled" });
    assert.deepEqual(cleanup, []);
    assert.match(harness.dialogs[0]?.detail ?? "", new RegExp(path.dirname(projectFilePath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(harness.dialogs[0]?.detail ?? "", /demo\.yaml/);
    assert.deepEqual(await readdir(harness.recycleDirectory), []);
    assert.equal((await lstat(projectFilePath)).isFile(), true);

    harness.setDialogResponse(0);
    const next = await harness.invoke(
      projectIpcChannels.projectDeletePrepare,
      projectFilePath
    ) as { kind: string; plan?: { confirmationId: string } };
    assert.equal(next.kind, "ready");
    assert.ok(next.plan);
    const deleted = await harness.invoke(
      projectIpcChannels.projectDeleteConfirm,
      next.plan.confirmationId
    ) as { kind: string };
    assert.equal(deleted.kind, "deleted");
    assert.deepEqual(cleanup, [projectFilePath]);
    assert.equal((await readdir(harness.recycleDirectory)).length, 1);
    assert.deepEqual((await harness.recentProjects.list()).entries, []);
    assert.equal(harness.projectStore.hasOpenProject(), false);
  } finally {
    await directory.cleanup();
  }
});

test("Delete stops if chat becomes busy while confirmation is open", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path);
    await harness.invoke(projectIpcChannels.projectCreate, sampleProject());
    const projectFilePath = harness.projectStore.getOpenProjectContext().filePath;
    const prepared = await harness.invoke(
      projectIpcChannels.projectDeletePrepare,
      projectFilePath
    ) as { kind: string; plan?: { confirmationId: string } };
    assert.equal(prepared.kind, "ready");
    assert.ok(prepared.plan);

    const dialog = harness.deferNextDialog();
    const deleting = harness.invoke(
      projectIpcChannels.projectDeleteConfirm,
      prepared.plan.confirmationId
    );
    await dialog.started;
    harness.setBusy(true);
    dialog.respond(0);

    await assert.rejects(deleting, /Wait for the current operation to finish before deleting/);
    assert.equal((await lstat(projectFilePath)).isFile(), true);
    assert.deepEqual(await readdir(harness.recycleDirectory), []);
  } finally {
    await directory.cleanup();
  }
});

test("Delete IPC preserves the folder on dialog or Recycle Bin failure", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path, { failTrash: true });
    await harness.invoke(projectIpcChannels.projectCreate, sampleProject());
    const projectFilePath = harness.projectStore.getOpenProjectContext().filePath;

    let prepared = await harness.invoke(
      projectIpcChannels.projectDeletePrepare,
      projectFilePath
    ) as { plan: { confirmationId: string } };
    harness.failDialog(true);
    await assert.rejects(
      harness.invoke(projectIpcChannels.projectDeleteConfirm, prepared.plan.confirmationId),
      /Fake confirmation dialog failure/
    );
    assert.equal((await lstat(projectFilePath)).isFile(), true);

    harness.failDialog(false);
    harness.setDialogResponse(0);
    prepared = await harness.invoke(
      projectIpcChannels.projectDeletePrepare,
      projectFilePath
    ) as { plan: { confirmationId: string } };
    const failed = await harness.invoke(
      projectIpcChannels.projectDeleteConfirm,
      prepared.plan.confirmationId
    ) as { kind: string; catalogRetained: boolean };
    assert.equal(failed.kind, "failed");
    assert.equal(failed.catalogRetained, true);
    assert.equal((await lstat(projectFilePath)).isFile(), true);
    assert.equal((await harness.recentProjects.list()).entries.length, 1);
  } finally {
    await directory.cleanup();
  }
});

test("Migration IPC is copy-only, requires confirmation, and switches only through its token", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path);
    const sharedDirectory = path.join(harness.projectsDirectory, "shared");
    await mkdir(sharedDirectory);
    const created = await harness.projectStore.create(sharedDirectory, sampleProject());
    const sourcePath = path.join(sharedDirectory, "demo.yaml");
    await harness.recentProjects.remember(created.snapshot.project.name, sourcePath);
    await harness.settingsStore.setAutoEnrichResources(sourcePath, false);
    const sourceBytes = await readFile(sourcePath);

    const prepared = await harness.invoke(
      projectIpcChannels.projectMigrationPrepare,
      sourcePath
    ) as { kind: string; confirmationId: string; destinationDirectory: string };
    assert.equal(prepared.kind, "ready");
    harness.setDialogResponse(1);
    assert.deepEqual(
      await harness.invoke(projectIpcChannels.projectMigrationConfirm, prepared.confirmationId),
      { kind: "cancelled" }
    );
    assert.deepEqual(await readFile(sourcePath), sourceBytes);
    await assert.rejects(() => lstat(prepared.destinationDirectory), { code: "ENOENT" });

    const retryPlan = await harness.invoke(
      projectIpcChannels.projectMigrationPrepare,
      sourcePath
    ) as { confirmationId: string; destinationDirectory: string };
    harness.setDialogResponse(0);
    const migrated = await harness.invoke(
      projectIpcChannels.projectMigrationConfirm,
      retryPlan.confirmationId
    ) as { kind: string; projectFilePath: string; warnings: string[] };
    assert.equal(migrated.kind, "migrated");
    assert.deepEqual(migrated.warnings, []);
    assert.deepEqual(await readFile(sourcePath), sourceBytes);
    assert.equal((await harness.settingsStore.load(migrated.projectFilePath)).autoEnrichResources, false);

    await assert.rejects(
      harness.invoke(projectIpcChannels.projectMigrationSwitch, randomUUID()),
      /no longer available to open/
    );
    const switched = await harness.invoke(
      projectIpcChannels.projectMigrationSwitch,
      retryPlan.confirmationId
    ) as OpenProjectResponse;
    assert.equal(switched.snapshot.project.id, created.snapshot.project.id);
    assert.equal(harness.projectStore.getOpenProjectContext().filePath, migrated.projectFilePath);
    assert.equal((await harness.recentProjects.list()).entries[0]?.projectFilePath, migrated.projectFilePath);
  } finally {
    await directory.cleanup();
  }
});

test("migrated project switching rechecks chat state after the settings wait", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path);
    const sharedDirectory = path.join(harness.projectsDirectory, "shared");
    await mkdir(sharedDirectory);
    const created = await harness.projectStore.create(sharedDirectory, sampleProject());
    const sourcePath = path.join(sharedDirectory, "demo.yaml");
    await harness.recentProjects.remember(created.snapshot.project.name, sourcePath);
    const plan = await harness.invoke(
      projectIpcChannels.projectMigrationPrepare,
      sourcePath
    ) as { confirmationId: string };
    harness.setDialogResponse(0);
    const migrated = await harness.invoke(
      projectIpcChannels.projectMigrationConfirm,
      plan.confirmationId
    ) as { kind: string; projectFilePath: string };
    assert.equal(migrated.kind, "migrated");

    const open = harness.deferNextProjectOpen();
    const switching = harness.invoke(
      projectIpcChannels.projectMigrationSwitch,
      plan.confirmationId
    );
    await open.started;
    harness.setBusy(true);
    open.continue();

    await assert.rejects(switching, /Wait for the current operation to finish/);
    assert.equal(harness.projectStore.getOpenProjectContext().filePath, sourcePath);
    assert.equal((await lstat(migrated.projectFilePath)).isFile(), true);

    harness.setBusy(false);
    await harness.invoke(projectIpcChannels.projectMigrationSwitch, plan.confirmationId);
    assert.equal(harness.projectStore.getOpenProjectContext().filePath, migrated.projectFilePath);
  } finally {
    await directory.cleanup();
  }
});

test("migration stops if chat becomes busy while confirmation is open", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path);
    const sharedDirectory = path.join(harness.projectsDirectory, "shared");
    await mkdir(sharedDirectory);
    const created = await harness.projectStore.create(sharedDirectory, sampleProject());
    const sourcePath = path.join(sharedDirectory, "demo.yaml");
    await harness.recentProjects.remember(created.snapshot.project.name, sourcePath);
    const sourceBytes = await readFile(sourcePath);
    const prepared = await harness.invoke(
      projectIpcChannels.projectMigrationPrepare,
      sourcePath
    ) as { kind: string; confirmationId: string; destinationDirectory: string };
    assert.equal(prepared.kind, "ready");

    const dialog = harness.deferNextDialog();
    const migrating = harness.invoke(
      projectIpcChannels.projectMigrationConfirm,
      prepared.confirmationId
    );
    await dialog.started;
    harness.setBusy(true);
    dialog.respond(0);

    await assert.rejects(migrating, /Wait for the current operation to finish before migrating/);
    assert.deepEqual(await readFile(sourcePath), sourceBytes);
    await assert.rejects(() => lstat(prepared.destinationDirectory), { code: "ENOENT" });
    assert.equal((await harness.recentProjects.list()).entries.length, 1);
  } finally {
    await directory.cleanup();
  }
});

test("busy project operations reject Delete and Migration before showing confirmation", async () => {
  const directory = await makeTestDirectory();
  try {
    const harness = await createHarness(directory.path);
    await harness.invoke(projectIpcChannels.projectCreate, sampleProject());
    const projectFilePath = harness.projectStore.getOpenProjectContext().filePath;
    harness.setBusy(true);
    await assert.rejects(
      harness.invoke(projectIpcChannels.projectDeletePrepare, projectFilePath),
      /Wait for the current operation/
    );
    await assert.rejects(
      harness.invoke(projectIpcChannels.projectMigrationPrepare, projectFilePath),
      /Wait for the current operation/
    );
    assert.deepEqual(harness.dialogs, []);
  } finally {
    await directory.cleanup();
  }
});
