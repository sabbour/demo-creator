import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { registerNarrationIpc } from "../src/main/narration-ipc.js";
import {
  SpeechNarrationService,
  type SpeechProvider,
} from "../src/main/speech-service.js";
import {
  narrationChannels,
  type SavedSpeechConfiguration,
} from "../src/shared/narration.js";

const identity = {
  account: "author@example.com",
  tenantId: "tenant",
  principalId: "principal",
  subscriptionId: "subscription",
};

test("Narration IPC uses trusted settings payloads and returns a bounded renderer result", async () => {
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
  const ipc = {
    handle: (name: string, handler: (...args: any[]) => Promise<unknown>) => handlers.set(name, handler),
    removeHandler: (name: string) => handlers.delete(name),
  };
  let saved: SavedSpeechConfiguration | null = null;
  const wav = makeWav();
  let checks = 0;
  let release!: () => void;
  const writing = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const event = { trusted: true, sender: new EventEmitter() };
  const provider: SpeechProvider = {
    unavailableReason: null,
    async getIdentity() { checks++; return identity; },
    async assertIdentity() {},
    async test() {
      return {
        wav,
        words: [{ text: "Hello", offset100ns: 0, duration100ns: 100_000 }],
        identity,
      };
    },
    async synthesize() {
      return { wav, words: [] };
    },
  };
  const service = new SpeechNarrationService({
    async getSpeechConfiguration() { return saved; },
    async setSpeechConfiguration(value) { entered(); await writing; saved = value; },
  }, provider);
  const unregister = registerNarrationIpc(ipc, (event) => {
    if (!(event as unknown as { trusted: boolean }).trusted) throw new Error("untrusted");
  }, service);
  const testHandler = handlers.get(narrationChannels.test)!;
  const check = handlers.get(narrationChannels.checkAccount)!;
  const initial = await handlers.get(narrationChannels.get)!(event);
  assert.deepEqual(initial, { saved: null, tested: null, checkedIdentity: null, ready: false,
    reason: "Test and save a Narration voice before use." });
  await assert.rejects(check({ trusted: false }, { requestId: "check" }), /untrusted/);
  await assert.rejects(check(event, { requestId: "check", token: "secret" }));
  await assert.rejects(testHandler(event, validRequest()), /Check the Azure account/);
  assert.equal(checks, 0);
  assert.deepEqual(await check(event, { requestId: "check" }), { ...initial as object, checkedIdentity: identity });
  assert.equal(checks, 1);
  await handlers.get(narrationChannels.cancelTest)!(event, { requestId: "check" });
  await assert.rejects(testHandler(event, validRequest()), /Check the Azure account/);
  await check(event, { requestId: "recheck" });
  await assert.rejects(testHandler({ trusted: false }, validRequest()));
  await assert.rejects(testHandler({ trusted: true }, { ...validRequest(), token: "secret" }));
  await assert.rejects(testHandler({ trusted: true }, { ...validRequest(), voice: "" }));
  const result = await testHandler(event, validRequest()) as Record<string, unknown>;
  assert.equal(event.sender.listenerCount("destroyed"), 0);
  assert.equal("wav" in result, false);
  assert.equal(typeof result.wavBase64, "string");
  assert.equal(result.requiresSave, true);
  assert.equal((result.tested as SavedSpeechConfiguration).account, "author@example.com");
  const saveHandler = handlers.get(narrationChannels.save)!;
  await assert.rejects(saveHandler({ trusted: false }, { testRevision: result.testRevision }));
  const saving = saveHandler(event, { testRevision: result.testRevision });
  await started;
  await assert.rejects(check(event, { requestId: "during-save" }), /already running/);
  release();
  await saving;
  assert.ok(saved);
  const retry = { ...validRequest(), requestId: "retest" };
  await testHandler(event, retry);
  assert.equal((await service.getStatus()).ready, true);
  await handlers.get(narrationChannels.cancelTest)!(event, { requestId: retry.requestId });
  assert.equal((await service.getStatus()).ready, false);
  unregister();
  assert.equal(handlers.size, 0);
});

test("Narration IPC allows only one billable test at a time", async () => {
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
  const ipc = {
    handle: (name: string, handler: (...args: any[]) => Promise<unknown>) => handlers.set(name, handler),
    removeHandler: (name: string) => handlers.delete(name),
  };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const wav = makeWav();
  const provider: SpeechProvider = {
    unavailableReason: null,
    async getIdentity() { return identity; },
    async assertIdentity() {},
    async test() {
      await pending;
      return {
        wav,
        words: [{ text: "Hello", offset100ns: 0, duration100ns: 100_000 }],
        identity,
      };
    },
    async synthesize() { return { wav, words: [] }; },
  };
  const service = new SpeechNarrationService({
    async getSpeechConfiguration() { return null; },
    async setSpeechConfiguration() {},
  }, provider);
  registerNarrationIpc(ipc, () => {}, service);
  const event = { sender: new EventEmitter() };
  await handlers.get(narrationChannels.checkAccount)!(event, { requestId: "check" });
  const first = handlers.get(narrationChannels.test)!(event, validRequest());
  await assert.rejects(
    handlers.get(narrationChannels.test)!(event, { ...validRequest(), requestId: "second" }),
    /already running/,
  );
  event.sender.emit("render-process-gone");
  await assert.rejects(first, /abort/i);
  assert.equal(event.sender.listenerCount("destroyed"), 0);
  const next = handlers.get(narrationChannels.test)!(event, validRequest());
  event.sender.emit("destroyed");
  await assert.rejects(next, /abort/i);
  assert.equal(event.sender.listenerCount("render-process-gone"), 0);
  release();
  assert.equal((await service.getSettingsState()).tested, null);
});

function validRequest() {
  return {
    requestId: "request",
    checkedIdentity: identity,
    resourceId: "/subscriptions/subscription/resourceGroups/group/providers/Microsoft.CognitiveServices/accounts/speech",
    region: "westus",
    voice: "en-US-JennyNeural",
  };
}

function makeWav(): Buffer {
  const value = Buffer.alloc(44 + 48_000);
  value.write("RIFF", 0, "ascii");
  value.writeUInt32LE(value.length - 8, 4);
  value.write("WAVE", 8, "ascii");
  value.write("fmt ", 12, "ascii");
  value.writeUInt32LE(16, 16);
  value.writeUInt16LE(1, 20);
  value.writeUInt16LE(1, 22);
  value.writeUInt32LE(24_000, 24);
  value.writeUInt32LE(48_000, 28);
  value.writeUInt16LE(2, 32);
  value.writeUInt16LE(16, 34);
  value.write("data", 36, "ascii");
  value.writeUInt32LE(48_000, 40);
  return value;
}
