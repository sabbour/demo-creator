import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";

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
  assert.equal(revised.ownerGeneration, first.ownerGeneration + 1);
  assert.equal(revised.revision, 3);
  assert.throws(() => registry.assertCurrent(first), /changed/i);
  assert.deepEqual(changed, [window, window]);

  const replacement = registry.bind(window, "workspace-two", 0);
  assert.equal(replacement.ownerGeneration, 3);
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
