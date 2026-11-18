import assert from "node:assert/strict";
import test from "node:test";
import {
  PackPreviewLauncherV1,
  type PackPreviewOrdinaryProcessPortV1,
} from "../src/main/pack-preview-launcher.js";
import { PackPreviewSettingsStore } from "../src/main/pack-preview-settings-store.js";
import type { PackPreviewProcessLeaseV1 } from "../src/shared/pack-preview-process.js";
import type { PackPreviewSettingsStatusV1 } from "../src/shared/pack-preview-settings.js";
import type { PackPreviewBindingV1 } from "../src/shared/pack-runtime.js";
import type { PackPreviewIsolationPortV1 } from "../src/main/mxc-pack-preview-isolation.js";
import { registerPackPreviewSettingsIpc } from "../src/main/pack-preview-settings-ipc.js";
import { packPreviewSettingsChannels } from "../src/shared/pack-preview-settings.js";
import type { IpcMain } from "electron";

const binding: PackPreviewBindingV1 = {
  workspaceId: "workspace-main",
  workspaceRevision: 1,
  requestId: "request-main",
  candidateId: "candidate-main",
  candidateRevision: 1,
  candidateHash: "a".repeat(64),
  buildHash: "b".repeat(64),
  epoch: 1,
};

function fakeLease(): PackPreviewProcessLeaseV1 {
  return {
    binding,
    generation: 1,
    identity: "fake-process",
    pipe: { read: async () => null, write: async () => undefined, close: async () => undefined },
    terminateAndWait: async () => true,
  };
}

const supported = async () => ({ state: "supported" as const, reason: "checked fixture" });

test("isolated is the initial mode and unsupported capability blocks preview until non-isolated mode is selected", async () => {
  const store = new PackPreviewSettingsStore("win32", "20.19.0");
  const initial = await store.getStatus();
  assert.equal(initial.mode, "isolated");
  assert.equal(initial.capability.state, "unsupported");
  assert.equal(initial.effectiveMode, null);

  const selected = await store.setEnabled(initial.revision, false);
  assert.equal(selected.mode, "non-isolated");
  assert.equal(selected.effectiveMode, "non-sandboxed");
});

test("an explicit non-isolated selection applies only to the current store session", async () => {
  const store = new PackPreviewSettingsStore("win32", "24.21.0", supported);
  const initial = await store.getStatus();
  assert.equal(initial.mode, "isolated");
  assert.equal(initial.effectiveMode, "split-sandboxed");

  const selected = await store.setEnabled(initial.revision, false);
  assert.equal(selected.mode, "non-isolated");
  assert.equal(selected.effectiveMode, "non-sandboxed");
  assert.equal(selected.revision, 1);
  assert.equal((await new PackPreviewSettingsStore("win32", "24.21.0", supported).getStatus()).mode, "isolated");
});

test("stale revisions fail without changing the current-session mode", async () => {
  const store = new PackPreviewSettingsStore("win32", "24.21.0", supported);
  const initial = await store.getStatus();
  await assert.rejects(store.setEnabled(initial.revision + 1, false), /changed/i);
  assert.equal((await store.getStatus()).mode, "isolated");
});

test("mode changes wait for launch admission and invalidate old preview leases", async () => {
  const store = new PackPreviewSettingsStore("win32", "24.21.0", supported);
  const deferred = <T,>() => {
    let resolve!: (value: T | PromiseLike<T>) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
  };
  const admitted = deferred<void>();
  const finishLaunch = deferred<void>();
  const launch = store.withLaunchAdmission(async (status) => {
    assert.equal(status.effectiveMode, "split-sandboxed");
    admitted.resolve();
    await finishLaunch.promise;
  });
  await admitted.promise;
  let changed = 0;
  store.setOnChange(async () => { changed += 1; });
  const selection = store.setEnabled(0, false);
  assert.equal(store.isLeaseCurrent("split-sandboxed", 0), true);
  finishLaunch.resolve();
  await Promise.all([launch, selection]);
  assert.equal(changed, 1);
  assert.equal(store.isLeaseCurrent("split-sandboxed", 0), false);
  assert.equal(store.isLeaseCurrent("non-sandboxed", 1), true);
});

test("isolated preview never falls back when capability is failed or unknown", async () => {
  for (const checkCapability of [
    async () => ({ state: "failed" as const, reason: "probe failed" }),
    async () => { throw new Error("probe failed"); },
    undefined,
  ]) {
    const store = new PackPreviewSettingsStore("win32", "24.21.0", checkCapability);
    let isolatedCalls = 0;
    let ordinaryCalls = 0;
    const launcher = new PackPreviewLauncherV1(store, {
      async launch() { isolatedCalls += 1; return fakeLease(); },
    }, {
      async launch() { ordinaryCalls += 1; return fakeLease(); },
    });

    await assert.rejects(launcher.launch({
      binding,
      generation: 1,
      signal: new AbortController().signal,
    }));
    assert.equal(isolatedCalls, 0);
    assert.equal(ordinaryCalls, 0);
  }
});

test("the launcher uses the selected route", async () => {
  const store = new PackPreviewSettingsStore("win32", "24.21.0", supported);
  let isolatedCalls = 0;
  let ordinaryCalls = 0;
  const split: PackPreviewIsolationPortV1 = {
    async launch() { isolatedCalls += 1; return fakeLease(); },
  };
  const ordinary: PackPreviewOrdinaryProcessPortV1 = {
    async launch() { ordinaryCalls += 1; return fakeLease(); },
  };
  const launcher = new PackPreviewLauncherV1(store, split, ordinary);
  const isolatedLease = await launcher.launch({ binding, generation: 1, signal: new AbortController().signal });
  assert.equal(isolatedLease.mode, "split-sandboxed");
  assert.equal(isolatedCalls, 1);
  assert.equal(ordinaryCalls, 0);

  await store.setEnabled(0, false);
  const nonIsolatedLease = await launcher.launch({ binding, generation: 2, signal: new AbortController().signal });
  assert.equal(nonIsolatedLease.mode, "non-sandboxed");
  assert.equal(nonIsolatedLease.preferenceRevision, 1);
  assert.equal(isolatedCalls, 1);
  assert.equal(ordinaryCalls, 1);
});

test("settings IPC requires the trusted caller and rejects fields outside the mode contract", async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sent: Array<{ channel: string; value: unknown }> = [];
  let trusted = 0;
  const store = new PackPreviewSettingsStore("win32", "20.19.0");
  const ipc = {
    handle(channel: string, handler: (...args: unknown[]) => unknown) {
      handlers.set(channel, handler);
    },
    removeHandler(channel: string) { handlers.delete(channel); },
  } as unknown as Pick<IpcMain, "handle" | "removeHandler">;
  registerPackPreviewSettingsIpc(ipc, () => { trusted += 1; }, store);
  const event = { sender: { send(channel: string, value: unknown) { sent.push({ channel, value }); } } };
  await handlers.get(packPreviewSettingsChannels.status)!(event);
  const status = await handlers.get(packPreviewSettingsChannels.change)!(event, {
    schemaVersion: 1,
    expectedRevision: 0,
    enabled: false,
  });
  assert.equal(trusted, 2);
  assert.equal((status as PackPreviewSettingsStatusV1).mode, "non-isolated");
  assert.equal(sent[0]?.channel, packPreviewSettingsChannels.changed);
  await assert.rejects(Promise.resolve().then(() =>
    handlers.get(packPreviewSettingsChannels.change)!(event, {
      schemaVersion: 1,
      expectedRevision: 1,
      enabled: true,
      path: "not-allowed",
    }),
  ));
});
