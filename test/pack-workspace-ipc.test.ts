import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import { registerPackWorkspaceIpc } from "../src/main/pack-workspace-ipc.js";
import { PackStore } from "../src/main/pack-store.js";
import type { ReferenceBrowserController, ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import type { PackWorkspaceOwner } from "../src/shared/pack-workspace-ipc.js";
import { makeBinding, makeBrief, makeIntake } from "./pack-creator-fixtures.js";

test("trusted IPC creates a saved workspace and opens its saved reference", async (t) => {
  const root = path.resolve("test", "fixtures", "reference-browser", `pack-ipc-${randomUUID()}`);
  await mkdir(root, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, webContents: contents
  }) as unknown as ReferenceBrowserWindow;
  const owners = new PackCreatorBrowserOwnerRegistry();
  const workspaces = new PackCreatorWorkspaceService({
    store: new PackStore(root),
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); }
    },
    isCopilotReady: () => true,
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: owners, workspaceOwnerDirectory: await realpath(root), onSnapshot: () => undefined
  });

  await t.test("a delayed create failure cannot close the replacement workspace", async (t) => {
    const root = path.resolve("test", "fixtures", "reference-browser", `pack-ipc-race-${randomUUID()}`);
    await mkdir(root, { recursive: true });
    t.after(() => rm(root, { recursive: true, force: true }));
    const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => false, webContents: contents
    }) as unknown as ReferenceBrowserWindow;
    const owners = new PackCreatorBrowserOwnerRegistry();
    const store = new PackStore(root);
    const saveBrief = store.saveBrief.bind(store);
    let rejectFirst!: (error: Error) => void;
    const firstSave = new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
    let firstSaveStarted!: () => void;
    const firstSaveStartedSignal = new Promise<void>((resolve) => { firstSaveStarted = resolve; });
    let saves = 0;
    store.saveBrief = async (...args) => {
      if (++saves === 1) {
        firstSaveStarted();
        return firstSave;
      }
      return saveBrief(...args);
    };
    const workspaces = new PackCreatorWorkspaceService({
      store,
      model: {
        isModelAvailable: () => false,
        generatePackCandidate: async () => { throw new Error("No model request is expected."); }
      },
      isCopilotReady: () => true,
      createEvidenceStore: () => new PackCreatorEvidenceStore(),
      browserOwners: owners, workspaceOwnerDirectory: await realpath(root), onSnapshot: () => undefined
    });
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
    const ipc = {
      handle: (name: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => handlers.set(name, handler),
      removeHandler: (name: string) => handlers.delete(name)
    } as unknown as IpcMain;
    const trusted = {} as IpcMainInvokeEvent;
    const remove = registerPackWorkspaceIpc({
      ipcMain: ipc, workspaces, browser: {} as ReferenceBrowserController,
      requireTrustedWindow: () => window as unknown as BrowserWindow
    });
    t.after(() => { workspaces.close(window); remove(); });
    const call = (name: string, ...args: unknown[]) => handlers.get(`pack-workspace:${name}`)!(trusted, ...args);
    const first = call("create", makeIntake()) as Promise<unknown>;
    const failed = assert.rejects(first, /first save failed/);
    await firstSaveStartedSignal;
    assert.equal(saves, 1);
    const firstId = workspaces.currentSnapshot(window)!.workspaceId;
    assert.equal(owners.getBinding(window), null);
    assert.equal(await call("close"), true);
    assert.equal(workspaces.currentSnapshot(window), null);
    const second = await call("create", makeIntake()) as NonNullable<ReturnType<typeof workspaces.currentSnapshot>>;
    assert.notEqual(second.workspaceId, firstId);
    const edited = await workspaces.command(window, {
      schemaVersion: 1, kind: "update-brief", binding: makeBinding(second),
      brief: { ...makeBrief(), request: "Keep these unsaved edits." }
    });
    rejectFirst(new Error("first save failed"));
    await failed;
    assert.deepEqual(workspaces.currentSnapshot(window), edited);
    assert.equal(workspaces.currentSnapshot(window)?.brief.request, "Keep these unsaved edits.");
    assert.equal(owners.getBinding(window)?.workspaceId, second.workspaceId);
    workspaces.close(window);
    store.saveBrief = async () => { throw new Error("current save failed"); };
    await assert.rejects(call("create", makeIntake()) as Promise<unknown>, /current save failed/);
    assert.equal(workspaces.currentSnapshot(window), null);
    assert.equal(owners.getBinding(window), null);

    let saved!: () => void;
    let rejectReloaded!: (error: Error) => void;
    const savedSignal = new Promise<void>((resolve) => { saved = resolve; });
    const delayedFailure = new Promise<void>((_resolve, reject) => { rejectReloaded = reject; });
    store.saveBrief = async (...args) => {
      await saveBrief(...args);
      saved();
      return delayedFailure;
    };
    const third = call("create", makeIntake()) as Promise<unknown>;
    const thirdFailed = assert.rejects(third, /late save failure/);
    await savedSignal;
    const thirdId = workspaces.currentSnapshot(window)!.workspaceId;
    await call("close");
    const reloaded = await call("load", thirdId) as NonNullable<ReturnType<typeof workspaces.currentSnapshot>>;
    const reloadedEdit = await workspaces.command(window, {
      schemaVersion: 1, kind: "update-brief", binding: makeBinding(reloaded),
      brief: { ...makeBrief(), request: "Keep reloaded edits." }
    });
    rejectReloaded(new Error("late save failure"));
    await thirdFailed;
    assert.deepEqual(workspaces.currentSnapshot(window), reloadedEdit);
    assert.equal(owners.getBinding(window)?.workspaceId, thirdId);
  });
  await t.test("a delayed stale create save cannot commit after its owner closes", async (t) => {
    const root = path.resolve("test", "fixtures", "reference-browser", `pack-ipc-stale-save-${randomUUID()}`);
    await mkdir(root, { recursive: true });
    t.after(() => rm(root, { recursive: true, force: true }));
    const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => false, webContents: contents
    }) as unknown as ReferenceBrowserWindow;
    const owners = new PackCreatorBrowserOwnerRegistry();
    const store = new PackStore(root);
    const saveBrief = store.saveBrief.bind(store);
    let releaseFirst!: () => void;
    let firstStarted!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const firstSaveStarted = new Promise<void>((resolve) => { firstStarted = resolve; });
    let saves = 0;
    store.saveBrief = async (...args) => {
      if (++saves === 1) {
        firstStarted();
        await firstGate;
      }
      return saveBrief(...args);
    };
    const workspaces = new PackCreatorWorkspaceService({
      store,
      model: {
        isModelAvailable: () => false,
        generatePackCandidate: async () => { throw new Error("No model request is expected."); }
      },
      isCopilotReady: () => true,
      createEvidenceStore: () => new PackCreatorEvidenceStore(),
      browserOwners: owners, workspaceOwnerDirectory: await realpath(root), onSnapshot: () => undefined
    });
    t.after(() => { workspaces.close(window); });

    const first = workspaces.createSaved(window, makeIntake());
    await firstSaveStarted;
    const firstId = workspaces.currentSnapshot(window)!.workspaceId;
    assert.equal(owners.getBinding(window), null);
    assert.equal(workspaces.close(window), true);
    const second = await workspaces.createSaved(window, makeIntake());
    const edited = await workspaces.command(window, {
      schemaVersion: 1, kind: "update-brief", binding: makeBinding(second),
      brief: { ...makeBrief(), request: "Keep Pack B edits." }
    });

    releaseFirst();
    await assert.rejects(first, /owner changed/i);
    assert.deepEqual(workspaces.currentSnapshot(window), edited);
    const saved = await store.listWorkspaces();
    assert.ok(saved.some((item) => item.workspaceId === second.workspaceId));
    assert.ok(!saved.some((item) => item.workspaceId === firstId));
  });
  const browser = {
    packOwner: async () => {
      const owner = owners.getBinding(window)!;
      return { workspaceId: owner.workspaceId, revision: owner.revision, ownerGeneration: owner.ownerGeneration };
    },
    openPackReference: async (_window: ReferenceBrowserWindow, input: { referenceId: string }) =>
      workspaces.resolveReference(owners.getBinding(window)!, input.referenceId)
  } as unknown as ReferenceBrowserController;
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const ipc = {
    handle: (name: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => handlers.set(name, handler),
    removeHandler: (name: string) => handlers.delete(name)
  } as unknown as IpcMain;
  const trusted = {} as IpcMainInvokeEvent;
  const remove = registerPackWorkspaceIpc({
    ipcMain: ipc, workspaces, browser,
    requireTrustedWindow: (event) => {
      if (event !== trusted) throw new Error("Untrusted window.");
      return window as unknown as BrowserWindow;
    }
  });
  const call = (name: string, ...args: unknown[]) => handlers.get(`pack-workspace:${name}`)!(trusted, ...args);
  const snapshot = await call("create", makeIntake()) as { workspaceId: string };
  const oldOwner = await call("owner") as PackWorkspaceOwner;
  const referenceId = await call("add-reference", "https://example.test/", oldOwner) as string;
  const referenceOwner = await call("owner") as PackWorkspaceOwner;
  assert.equal(referenceOwner.workspaceId, oldOwner.workspaceId);
  assert.equal(referenceOwner.revision, oldOwner.revision + 1);
  assert.equal(referenceOwner.ownerGeneration, oldOwner.ownerGeneration);
  await assert.rejects(async () => call("open-reference", referenceId, oldOwner), /owner changed/i);
  assert.equal(await call("open-reference", referenceId, referenceOwner), "https://example.test/");
  assert.throws(() => handlers.get("pack-workspace:references")!({} as IpcMainInvokeEvent), /Untrusted/);
  await call("close");
  assert.ok(await call("load", snapshot.workspaceId));
  assert.deepEqual(await call("references", await call("owner")), [{ referenceId, url: "https://example.test/" }]);
  await assert.rejects(async () => call("open-reference", referenceId, referenceOwner), /owner changed/i);
  await assert.rejects(async () => call("add-reference", "https://example.test/stale", referenceOwner), /owner changed/i);
  assert.equal(await call("open-reference", referenceId, await call("owner")), "https://example.test/");
  workspaces.close(window);
  remove();
  assert.equal(handlers.size, 0);
});
