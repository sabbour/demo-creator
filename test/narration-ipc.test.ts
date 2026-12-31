import assert from "node:assert/strict";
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

test("Narration IPC uses trusted settings payloads and returns a bounded renderer result", async () => {
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
  const ipc = {
    handle: (name: string, handler: (...args: any[]) => Promise<unknown>) => handlers.set(name, handler),
    removeHandler: (name: string) => handlers.delete(name),
  };
  let saved: SavedSpeechConfiguration | null = null;
  const wav = makeWav();
  const provider: SpeechProvider = {
    unavailableReason: null,
    async test() {
      return {
        wav,
        words: [{ text: "Hello", offset100ns: 0, duration100ns: 100_000 }],
        identity: {
          account: "author@example.com",
          tenantId: "tenant",
          principalId: "principal",
          subscriptionId: "subscription",
        },
      };
    },
    async synthesize() {
      return { wav, words: [] };
    },
  };
  const service = new SpeechNarrationService({
    async getSpeechConfiguration() { return saved; },
    async setSpeechConfiguration(value) { saved = value; },
  }, provider);
  const unregister = registerNarrationIpc(ipc, (event) => {
    if (!(event as unknown as { trusted: boolean }).trusted) throw new Error("untrusted");
  }, service);
  const testHandler = handlers.get(narrationChannels.test)!;
  await assert.rejects(testHandler({ trusted: false }, validRequest()));
  await assert.rejects(testHandler({ trusted: true }, { ...validRequest(), token: "secret" }));
  await assert.rejects(testHandler({ trusted: true }, { ...validRequest(), voice: "" }));
  const result = await testHandler({ trusted: true }, validRequest()) as Record<string, unknown>;
  assert.equal("wav" in result, false);
  assert.equal(typeof result.wavBase64, "string");
  assert.equal(result.requiresSave, true);
  assert.equal((result.tested as SavedSpeechConfiguration).account, "author@example.com");
  const saveHandler = handlers.get(narrationChannels.save)!;
  await assert.rejects(saveHandler({ trusted: false }, { testRevision: result.testRevision }));
  await saveHandler({ trusted: true }, { testRevision: result.testRevision });
  assert.ok(saved);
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
    async test() {
      await pending;
      return {
        wav,
        words: [{ text: "Hello", offset100ns: 0, duration100ns: 100_000 }],
        identity: {
          account: "author@example.com",
          tenantId: "tenant",
          principalId: "principal",
          subscriptionId: "subscription",
        },
      };
    },
    async synthesize() { return { wav, words: [] }; },
  };
  const service = new SpeechNarrationService({
    async getSpeechConfiguration() { return null; },
    async setSpeechConfiguration() {},
  }, provider);
  registerNarrationIpc(ipc, () => {}, service);
  const first = handlers.get(narrationChannels.test)!({ trusted: true }, validRequest());
  await assert.rejects(
    handlers.get(narrationChannels.test)!({ trusted: true }, { ...validRequest(), requestId: "second" }),
    /already running/,
  );
  release();
  await first;
});

function validRequest() {
  return {
    requestId: "request",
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
