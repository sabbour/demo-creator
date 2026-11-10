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
import { makeBrief } from "./pack-creator-fixtures.js";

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
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: owners, workspaceOwnerDirectory: await realpath(root), onSnapshot: () => undefined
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
  const snapshot = await call("create", makeBrief()) as { workspaceId: string };
  const oldOwner = await call("owner");
  const referenceId = await call("add-reference", "https://example.test/", oldOwner) as string;
  assert.equal(await call("open-reference", referenceId, oldOwner), "https://example.test/");
  assert.throws(() => handlers.get("pack-workspace:references")!({} as IpcMainInvokeEvent), /Untrusted/);
  await call("close");
  assert.ok(await call("load", snapshot.workspaceId));
  assert.deepEqual(await call("references", await call("owner")), [{ referenceId, url: "https://example.test/" }]);
  await assert.rejects(async () => call("open-reference", referenceId, oldOwner), /owner changed/i);
  await assert.rejects(async () => call("add-reference", "https://example.test/stale", oldOwner), /owner changed/i);
  assert.equal(await call("open-reference", referenceId, await call("owner")), "https://example.test/");
  workspaces.close(window);
  remove();
  assert.equal(handlers.size, 0);
});
