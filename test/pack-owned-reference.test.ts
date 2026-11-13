import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import { PackStore } from "../src/main/pack-store.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import { makeBinding, makeBrief } from "./pack-creator-fixtures.js";

function window(): ReferenceBrowserWindow {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => false, webContents: contents
  }) as unknown as ReferenceBrowserWindow;
}

test("saved Pack reference resolves only for its current workspace owner", async (t) => {
  const directory = path.resolve("test", "fixtures", "reference-browser", `pack-ref-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  const root = await realpath(directory);
  t.after(() => rm(root, { recursive: true, force: true }));
  const ownerWindow = window();
  const otherWindow = window();
  const owners = new PackCreatorBrowserOwnerRegistry();
  const store = new PackStore(root);
  const workspaces = new PackCreatorWorkspaceService({
    store,
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); }
    },
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: owners,
    workspaceOwnerDirectory: (id) => existsSync(store.workspaceDirectory(id))
      ? store.workspaceDirectory(id) : root,
    onSnapshot: () => undefined
  });
  const first = workspaces.create(ownerWindow, makeBrief());
  const firstOwner = owners.getBinding(ownerWindow)!;
  const reference = await workspaces.saveReference(ownerWindow, "https://example.test/a?b=c", firstOwner);
  assert.equal(await workspaces.resolveReference(firstOwner, reference), "https://example.test/a?b=c");
  assert.deepEqual(await workspaces.listReferences(ownerWindow, firstOwner), [
    { referenceId: reference, url: "https://example.test/a?b=c" }
  ]);
  assert.deepEqual(await new PackStore(root).listReferences(first.workspaceId), [
    { referenceId: reference, url: "https://example.test/a?b=c" }
  ]);
  assert.equal(await store.resolveReference("workspace-foreign", reference), null);
  await assert.rejects(() => workspaces.saveReference(otherWindow, "https://example.test", firstOwner), /Open a Pack workspace/);
  await assert.rejects(() => workspaces.saveReference(ownerWindow, "https://user:pass@example.test", firstOwner), /without credentials/);
  await workspaces.command(ownerWindow, {
    schemaVersion: 1, kind: "update-brief", binding: makeBinding(first),
    brief: { ...makeBrief(), request: "Changed request." }
  });
  await assert.rejects(() => workspaces.resolveReference(firstOwner, reference), /owner changed/i);
  const nextOwner = owners.getBinding(ownerWindow)!;
  await assert.rejects(() => workspaces.saveReference(ownerWindow, "https://example.test", firstOwner), /owner changed/i);
  assert.equal(await workspaces.resolveReference(nextOwner, reference), "https://example.test/a?b=c");
  await workspaces.saveBrief(ownerWindow, makeBinding(workspaces.currentSnapshot(ownerWindow)!));
  assert.equal(owners.getBinding(ownerWindow)!.canonicalWorkspaceDirectory,
    await realpath(store.workspaceDirectory(first.workspaceId)));
  workspaces.close(ownerWindow);
  await assert.rejects(() => workspaces.resolveReference(nextOwner, reference), /Open a Pack workspace/);
  assert.ok(await workspaces.load(otherWindow, first.workspaceId));
  const reloadedOwner = owners.getBinding(otherWindow)!;
  assert.deepEqual(await workspaces.listReferences(otherWindow, reloadedOwner), [
    { referenceId: reference, url: "https://example.test/a?b=c" }
  ]);
  assert.equal(await workspaces.resolveReference(owners.getBinding(otherWindow)!, reference),
    "https://example.test/a?b=c");
  const savedDirectory = store.workspaceDirectory(first.workspaceId);
  await rename(savedDirectory, `${savedDirectory}-original`);
  await mkdir(savedDirectory);
  assert.equal(owners.getBinding(otherWindow), null, "Replacing the workspace must invalidate its owner");
  assert.equal(workspaces.currentSnapshot(otherWindow), null);
  await assert.rejects(() => workspaces.listReferences(otherWindow, reloadedOwner), /open a pack workspace/i);
  workspaces.close(otherWindow);
});

test("a saved Pack opens its references under the workspace owner", async (t) => {
  const directory = path.resolve("test", "fixtures", "reference-browser", `pack-create-ref-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  const root = await realpath(directory);
  t.after(() => rm(root, { recursive: true, force: true }));
  const ownerWindow = window();
  const owners = new PackCreatorBrowserOwnerRegistry();
  const store = new PackStore(root);
  const workspaces = new PackCreatorWorkspaceService({
    store,
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); }
    },
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: owners,
    workspaceOwnerDirectory: (id) => existsSync(store.workspaceDirectory(id))
      ? store.workspaceDirectory(id) : root,
    onSnapshot: () => undefined,
  });

  const created = await workspaces.createSaved(ownerWindow, {
    schemaVersion: 1,
    productName: "Reference Product",
    surfaces: ["Product home"],
    references: ["https://example.test/product"],
  });
  const owner = owners.getBinding(ownerWindow)!;
  assert.equal(owner.workspaceId, created.workspaceId);
  assert.equal(owner.canonicalWorkspaceDirectory,
    await realpath(store.workspaceDirectory(created.workspaceId)));
  assert.deepEqual(await workspaces.listReferences(ownerWindow, {
    workspaceId: owner.workspaceId,
    revision: owner.revision,
    ownerGeneration: owner.ownerGeneration,
  }), [{
    referenceId: created.brief.sourceIds[0],
    url: "https://example.test/product",
  }]);

  workspaces.close(ownerWindow);
});
