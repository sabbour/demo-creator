import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { ReferenceBrowserDialogs, type GuardedDialog } from "../src/renderer/reference-browser-dialogs.js";

function dialog() {
  let closed = () => {};
  const calls: string[] = [];
  const value: GuardedDialog = {
    showModal: () => { calls.push("show"); },
    close: () => { calls.push("close"); closed(); },
    remove: () => { calls.push("remove"); },
    addEventListener: (_type, listener) => { closed = listener; }
  };
  return { value, calls };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("nested dialogs wait for acknowledged hide and release only after both close", async () => {
  let finishHide!: () => void;
  const hideGate = new Promise<void>((resolve) => { finishHide = resolve; });
  const calls: string[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { calls.push("hide"); await hideGate; return "browser"; },
    release: async (id) => { calls.push(`release:${id}`); },
    onError: (error) => { throw error; }
  });
  const one = dialog();
  const two = dialog();
  manager.guard(one.value);
  manager.guard(two.value);
  one.value.showModal();
  two.value.showModal();
  await tick();
  assert.deepEqual(one.calls, []);
  assert.deepEqual(two.calls, []);
  finishHide();
  await tick();
  assert.deepEqual(one.calls, ["show"]);
  assert.deepEqual(two.calls, ["show"]);
  one.value.close();
  await tick();
  assert.deepEqual(calls, ["hide"]);
  two.value.close();
  await tick();
  assert.deepEqual(calls, ["hide", "release:browser"]);
});

test("removed pending dialogs never open and failed hide never exposes a modal", async () => {
  let finishHide!: () => void;
  const gate = new Promise<void>((resolve) => { finishHide = resolve; });
  const calls: string[] = [];
  let failed = false;
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: async () => {},
    hide: async () => { await gate; if (failed) throw new Error("hide failed"); return "browser"; },
    release: async () => { calls.push("release"); },
    onError: () => { calls.push("error"); }
  });
  const one = dialog();
  manager.guard(one.value);
  one.value.showModal();
  await tick();
  one.value.remove();
  finishHide();
  await tick();
  assert.deepEqual(one.calls, ["remove"]);
  assert.deepEqual(calls, ["release"]);
  const two = dialog();
  manager.guard(two.value);
  failed = true;
  two.value.showModal();
  await tick();
  assert.deepEqual(two.calls, []);
  assert.deepEqual(calls, ["release", "error"]);
  assert.equal(manager.busy, false);
});

test("dialog waits for an in-flight browser open before hiding", async () => {
  let finishOpening!: () => void;
  const opening = new Promise<void>((resolve) => { finishOpening = resolve; });
  const calls: string[] = [];
  const manager = new ReferenceBrowserDialogs({
    waitForOpening: () => opening,
    hide: async () => { calls.push("hide"); return "browser"; },
    release: async () => { calls.push("release"); },
    onError: (error) => { throw error; }
  });
  const one = dialog();
  manager.guard(one.value);
  one.value.showModal();
  await tick();
  assert.deepEqual(one.calls, []);
  assert.deepEqual(calls, []);
  finishOpening();
  await tick();
  assert.deepEqual(calls, ["hide"]);
  assert.deepEqual(one.calls, ["show"]);
  one.value.close();
  await tick();
  assert.deepEqual(calls, ["hide", "release"]);
});

test("all application dialog constructors use the browser handoff", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /hideForOverlay\(/);
  assert.match(source, /releaseOverlay\(/);
  assert.match(source, /settingsDialog, newProjectDialog, projectDeleteDialog, defaultEditionDeleteDialog,\s*migrationCompleteDialog, previewDialog/);
  assert.equal((source.match(/m1dDialogs\.guard\(/g) ?? []).length, 3);
  assert.match(source, /Finish browser cleanup before opening a dialog/);
  const fluent = await readFile("src/renderer/fluent.ts", "utf8");
  assert.match(fluent, /if \(surface === element\) \{\s*setPortalVisibility\(open\);\s*return;/);
});
