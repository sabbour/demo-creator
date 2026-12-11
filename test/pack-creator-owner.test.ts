import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, realpath, rm, symlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import { makeTestDirectory } from "./helpers.js";

function makeWindow(id: number, destroyed = false): ReferenceBrowserWindow {
  return Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => destroyed,
    webContents: Object.assign(new EventEmitter(), { isDestroyed: () => destroyed }),
  }) as unknown as ReferenceBrowserWindow;
}

test("publishes Pack workspace identity and revisions to the browser owner port", () => {
  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = makeWindow(1);
  const changed: ReferenceBrowserWindow[] = [];
  registry.onChanged((changedWindow) => changed.push(changedWindow));

  const first = registry.bind(window, "workspace-one", 0);
  assert.equal(first.kind, "pack-workspace");
  assert.equal(first.workspaceId, "workspace-one");
  assert.equal(first.revision, 0);
  assert.equal(first.ownerGeneration, 1);
  assert.deepEqual(registry.getCurrentOwner(window), first);

  const revised = registry.bind(window, "workspace-one", 3);
  assert.equal(revised.ownerRequestId, first.ownerRequestId);
  assert.equal(revised.ownerGeneration, first.ownerGeneration);
  assert.equal(revised.revision, 3);
  assert.throws(() => registry.assertCurrent(first), /changed/i);
  assert.deepEqual(changed, [window, window]);

  const replacement = registry.bind(window, "workspace-two", 0);
  assert.notEqual(replacement.ownerRequestId, revised.ownerRequestId);
  assert.equal(replacement.ownerGeneration, revised.ownerGeneration + 1);
  const currentOwner = registry.getCurrentOwner(window);
  assert.equal(currentOwner?.kind, "pack-workspace");
  if (currentOwner?.kind === "pack-workspace") {
    assert.equal(currentOwner.workspaceId, "workspace-two");
  }
  assert.deepEqual(changed, [window, window, window]);
});

test("rejects stale revisions and invalidates browser ownership on clear", () => {
  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = makeWindow(2);
  const changed: ReferenceBrowserWindow[] = [];
  registry.onChanged((changedWindow) => changed.push(changedWindow));
  registry.bind(window, "workspace-one", 4);

  assert.throws(() => registry.bind(window, "workspace-one", 3), /stale/i);
  registry.clear(window);
  assert.equal(registry.getCurrentOwner(window), null);
  assert.deepEqual(changed, [window, window]);

  const reopened = registry.bind(window, "workspace-one", 0);
  assert.equal(reopened.ownerGeneration, 2);
});

test("does not publish an owner for a destroyed window", () => {
  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = makeWindow(3, true);

  assert.equal(registry.getCurrentOwner(window), null);
  assert.throws(() => registry.bind(window, "workspace-one", 0), /closed/i);
});

test("adopts an intake browser owner without changing its request identity", () => {
  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = makeWindow(4);
  const intake = registry.bindIntake(window, "intake-one", 3);

  assert.equal(registry.getBinding(window), null);
  assert.equal(registry.getBrowserBinding(window), intake);
  const workspace = registry.adoptIntake(window, intake, "workspace-one", 0);

  assert.equal(workspace.kind, "pack-workspace");
  assert.equal(workspace.ownerRequestId, intake.ownerRequestId);
  assert.equal(workspace.ownerGeneration, intake.ownerGeneration);
  assert.equal(registry.getBinding(window), workspace);
  assert.throws(() => registry.assertCurrent(intake), /changed/i);
});

test("retains intake ownership across revisions and rotates it for a new intake", () => {
  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = makeWindow(5);
  const intake = registry.bindIntake(window, "intake-one", 0);
  const revised = registry.bindIntake(window, "intake-one", 4);

  assert.notEqual(revised, intake);
  assert.equal(revised.revision, 4);
  assert.equal(revised.ownerRequestId, intake.ownerRequestId);
  assert.equal(revised.ownerGeneration, intake.ownerGeneration);
  assert.doesNotThrow(() => registry.assertCurrent(revised));
  assert.throws(() => registry.assertCurrent(intake), /changed/i);

  const replacement = registry.bindIntake(window, "intake-two", 0);
  assert.notEqual(replacement.ownerRequestId, intake.ownerRequestId);
  assert.equal(replacement.ownerGeneration, intake.ownerGeneration + 1);
  assert.throws(() => registry.assertCurrent(revised), /changed/i);
});

test("bindWorkspace allows an ancestor directory junction while rejecting a leaf symlink or junction", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-owner-junction-test-');
  const realBase = path.join(root, "real-base");
  const aliasBase = path.join(root, "alias-base");
  const workspacesRoot = path.join(realBase, "pack-workspaces");
  const leafDir = path.join(workspacesRoot, "ws-one");
  const outsideTarget = path.join(root, "outside-target");
  const leafAlias = path.join(workspacesRoot, "ws-junction");
  await mkdir(leafDir, { recursive: true });
  await mkdir(outsideTarget, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const linkType = process.platform === "win32" ? "junction" : "dir";
  await symlink(realBase, aliasBase, linkType);
  await symlink(outsideTarget, leafAlias, linkType);

  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = makeWindow(6);
  const aliasedLeaf = path.join(aliasBase, "pack-workspaces", "ws-one");
  const bound = registry.bindWorkspace(window, "ws-one", 0, aliasedLeaf);
  assert.equal(bound.canonicalWorkspaceDirectory, await realpath(leafDir));
  assert.doesNotThrow(() => registry.assertCurrent(bound));

  const leafWindow = makeWindow(7);
  assert.throws(
    () => registry.bindWorkspace(leafWindow, "ws-junction", 0, leafAlias),
    /not canonical/i,
  );
});

test("restoreIntake with expectedOwner atomically restores intake without publishing an empty owner", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.pack-owner-restore-test-');
  const wsDir = path.join(root, "ws-one");
  await mkdir(wsDir, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const registry = new PackCreatorBrowserOwnerRegistry();
  const window = makeWindow(8);
  const intake = registry.bindIntake(window, "intake-restore", 2);
  const workspace = registry.adoptIntake(window, intake, "ws-one", 0, wsDir);

  const observed: Array<ReturnType<PackCreatorBrowserOwnerRegistry["getBrowserBinding"]>> = [];
  registry.onChanged((changedWindow) => {
    if (changedWindow === window) observed.push(registry.getBrowserBinding(window));
  });

  const restored = registry.restoreIntake(window, intake, 2, workspace);
  await rm(wsDir, { recursive: true, force: true });

  assert.equal(observed.length, 1);
  assert.equal(observed[0]?.kind, "pack-intake");
  assert.equal(restored.ownerRequestId, intake.ownerRequestId);
  assert.equal(restored.ownerGeneration, intake.ownerGeneration);
  assert.equal(registry.getBrowserBinding(window), restored);

  const otherWindow = makeWindow(9);
  const otherIntake = registry.bindIntake(otherWindow, "intake-other", 0);
  const otherWorkspace = registry.adoptIntake(otherWindow, otherIntake, "ws-other", 0);
  registry.bind(otherWindow, "ws-newer", 0);
  assert.throws(
    () => registry.restoreIntake(otherWindow, otherIntake, 0, otherWorkspace),
    /owner changed/i,
  );
});
