import assert from "node:assert/strict";
import test from "node:test";
import {
  packPreviewChannels,
  type PackPreviewBindingV1,
  type PackPreviewCommandV1,
} from "../src/shared/pack-runtime.js";
import {
  createPackPreviewBridge,
  installPackPreviewDomFence,
  type PackPreviewDomPort,
  type PackPreviewIpcPort,
} from "../src/preload/pack-preview-api.js";

const binding: PackPreviewBindingV1 = {
  workspaceId: "workspace-main",
  workspaceRevision: 3,
  requestId: "request-main",
  candidateId: "candidate-main",
  candidateRevision: 1,
  candidateHash: "a".repeat(64),
  buildHash: "b".repeat(64),
  epoch: 3,
};

function command(): PackPreviewCommandV1 {
  return { schemaVersion: 1, binding, kind: "status" };
}

function makeIpc() {
  const listeners = new Map<string, Array<(event: unknown, ...args: unknown[]) => void>>();
  const sent: Array<{ channel: string; value: unknown }> = [];
  const ipc: PackPreviewIpcPort = {
    on(channel, listener) {
      listeners.set(channel, [...(listeners.get(channel) ?? []), listener]);
    },
    off(channel, listener) {
      listeners.set(channel, (listeners.get(channel) ?? []).filter((item) => item !== listener));
    },
    send(channel, value) { sent.push({ channel, value }); },
  };
  return {
    ipc,
    sent,
    emit(channel: string, value: unknown) {
      for (const listener of listeners.get(channel) ?? []) listener(undefined, value);
    },
    listenerCount(channel: string) { return listeners.get(channel)?.length ?? 0; },
  };
}

test("preview bridge accepts only schema-valid commands and events", () => {
  const fake = makeIpc();
  const bridge = createPackPreviewBridge(fake.ipc);
  const received: PackPreviewCommandV1[] = [];
  const unsubscribe = bridge.onCommand((value) => received.push(value));

  fake.emit(packPreviewChannels.command, command());
  fake.emit(packPreviewChannels.command, { ...command(), unexpected: true });
  fake.emit(packPreviewChannels.command, { ...command(), schemaVersion: 2 });
  assert.equal(received.length, 1);
  assert.equal(received[0]?.kind, "status");

  bridge.emitEvent({
    schemaVersion: 1,
    binding,
    kind: "ready",
    componentId: "overview",
  });
  assert.equal(fake.sent.length, 1);
  assert.equal(fake.sent[0]?.channel, packPreviewChannels.event);
  assert.throws(() => bridge.emitEvent({
    schemaVersion: 1,
    binding,
    kind: "heartbeat",
    sequence: -1,
  }), /invalid/i);

  unsubscribe();
  assert.equal(fake.listenerCount(packPreviewChannels.command), 0);
  fake.emit(packPreviewChannels.command, command());
  assert.equal(received.length, 1);
});

test("preview DOM fence blocks file inputs and all file drag or drop events", () => {
  const listeners = new Map<string, (event: {
    target: unknown;
    preventDefault(): void;
    stopImmediatePropagation(): void;
  }) => void>();
  const dom: PackPreviewDomPort = {
    addEventListener(type, listener, options) {
      assert.equal(options.capture, true);
      listeners.set(type, listener);
    },
  };
  installPackPreviewDomFence(dom);

  for (const type of ["dragenter", "dragover", "drop"]) {
    let prevented = false;
    let stopped = false;
    listeners.get(type)!({
      target: null,
      preventDefault() { prevented = true; },
      stopImmediatePropagation() { stopped = true; },
    });
    assert.equal(prevented, true);
    assert.equal(stopped, true);
  }

  let prevented = false;
  let stopped = false;
  listeners.get("click")!({
    target: { closest: (selector: string) => selector === 'input[type="file"]' },
    preventDefault() { prevented = true; },
    stopImmediatePropagation() { stopped = true; },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);

  prevented = false;
  stopped = false;
  listeners.get("click")!({
    target: { closest: () => null },
    preventDefault() { prevented = true; },
    stopImmediatePropagation() { stopped = true; },
  });
  assert.equal(prevented, false);
  assert.equal(stopped, false);
});
