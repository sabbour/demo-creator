import assert from "node:assert/strict";
import test from "node:test";
import {
  SpeechNarrationService,
  SpeechProviderError,
  validateSpeechProviderAudio,
  type SpeechProvider,
  type SpeechProviderAudio,
  type SpeechProviderIdentity,
} from "../src/main/speech-service.js";
import type { SavedSpeechConfiguration } from "../src/shared/narration.js";

const identity: SpeechProviderIdentity = {
  account: "author@example.com",
  tenantId: "tenant",
  principalId: "principal",
  subscriptionId: "subscription",
};
const selection = {
  resourceId: "/subscriptions/subscription/resourceGroups/group/providers/Microsoft.CognitiveServices/accounts/speech",
  region: "westus",
  voice: "en-US-JennyNeural",
};
const request = { ...selection, checkedIdentity: identity, requestId: "sample" };
const signal = new AbortController().signal;

function wav(sampleCount = 24_000): Buffer {
  const dataSize = sampleCount * 2;
  const bytes = Buffer.alloc(44 + dataSize);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVE", 8, "ascii");
  bytes.write("fmt ", 12, "ascii");
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(24_000, 24);
  bytes.writeUInt32LE(48_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36, "ascii");
  bytes.writeUInt32LE(dataSize, 40);
  return bytes;
}

function audio(): SpeechProviderAudio {
  return {
    wav: wav(),
    words: [
      { text: "Hello,", offset100ns: 0, duration100ns: 4_000_000 },
      { text: "world", offset100ns: 5_000_000, duration100ns: 5_000_000 },
    ],
  };
}

class MemoryStore {
  value: SavedSpeechConfiguration | null = null;
  async getSpeechConfiguration() { return this.value ? structuredClone(this.value) : null; }
  async setSpeechConfiguration(value: SavedSpeechConfiguration) { this.value = structuredClone(value); }
}

class SimulatedProvider implements SpeechProvider {
  readonly unavailableReason = null;
  async getIdentity() { return identity; }
  async assertIdentity() {}
  calls = 0;
  testAudio: SpeechProviderAudio = audio();
  synthesisAudio: SpeechProviderAudio = audio();
  delayMs = 0;
  async test(selectionValue: typeof selection, _text: string, signal: AbortSignal, expected: SpeechProviderIdentity) {
    this.calls++;
    await delay(this.delayMs, signal);
    assert.deepEqual(selectionValue, selection);
    assert.deepEqual(expected, identity);
    return { ...this.testAudio, identity };
  }
  async synthesize(
    _configuration: SavedSpeechConfiguration,
    _text: string,
    signal: AbortSignal,
  ) {
    this.calls++;
    await delay(this.delayMs, signal);
    return this.synthesisAudio;
  }
}

function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("cancelled"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("cancelled"));
    }, { once: true });
  });
}

test("validates WAV and preserves original bytes, floating word times, and duration", () => {
  const source = audio();
  const result = validateSpeechProviderAudio(source);
  assert.equal(result.wav.equals(source.wav), true);
  assert.notEqual(result.wav, source.wav);
  assert.equal(result.durationMs, 1000);
  assert.deepEqual(result.words, [
    { text: "Hello,", startMs: 0, endMs: 400 },
    { text: "world", startMs: 500, endMs: 1000 },
  ]);
});

test("repeated identical provider audio receives distinct test tokens", async () => {
  const service = new SpeechNarrationService(new MemoryStore(), new SimulatedProvider());
  await service.checkAccount(signal);
  const first = await service.test(request, signal);
  service.cancelRequest(request.requestId);
  await assert.rejects(service.save(first.testRevision), /Test the current Narration selection before saving/);
  const second = await service.test({ ...request, requestId: "next" }, signal);
  assert.notEqual(first.testRevision, second.testRevision);
  service.cancelRequest(request.requestId);
  assert.equal((await service.save(second.testRevision)).ready, true);
});

test("rejects incomplete, wrong-format, and invalid timing responses", () => {
  const incomplete = audio();
  incomplete.wav = incomplete.wav.subarray(0, -2);
  assert.throws(() => validateSpeechProviderAudio(incomplete), /complete WAV/);
  const stereo = audio();
  stereo.wav = Buffer.from(stereo.wav);
  stereo.wav.writeUInt16LE(2, 22);
  assert.throws(() => validateSpeechProviderAudio(stereo), /24 kHz, 16-bit mono PCM/);
  const emptyWords = audio();
  emptyWords.words = [{ text: "...", offset100ns: 0, duration100ns: 10 }];
  assert.throws(() => validateSpeechProviderAudio(emptyWords), /word timing is invalid/);
  const badTiming = audio();
  badTiming.words = [
    { text: "later", offset100ns: 2_000_000, duration100ns: 1_000_000 },
    { text: "earlier", offset100ns: 1_000_000, duration100ns: 1_000_000 },
  ];
  assert.throws(() => validateSpeechProviderAudio(badTiming), /not ordered/);
  const excessive = audio();
  excessive.words = [{ text: "late", offset100ns: 100_000_000, duration100ns: 1 }];
  assert.throws(() => validateSpeechProviderAudio(excessive), /exceeds the audio/);

  const trailingHeader = audio();
  trailingHeader.wav = Buffer.concat([trailingHeader.wav, Buffer.from([1, 2, 3])]);
  trailingHeader.wav.writeUInt32LE(trailingHeader.wav.length - 8, 4);
  assert.throws(() => validateSpeechProviderAudio(trailingHeader), /partial chunk header/);

  const duplicateFormat = audio();
  const fmt = duplicateFormat.wav.subarray(12, 36);
  duplicateFormat.wav = Buffer.concat([duplicateFormat.wav, fmt]);
  duplicateFormat.wav.writeUInt32LE(duplicateFormat.wav.length - 8, 4);
  assert.throws(() => validateSpeechProviderAudio(duplicateFormat), /multiple format chunks/);
});

test("save requires the exact tested revision and synthesis rejects stale revisions", async () => {
  const store = new MemoryStore();
  const provider = new SimulatedProvider();
  const service = new SpeechNarrationService(store, provider);
  await service.checkAccount(signal);
  const tested = await service.test(request, signal);
  await assert.rejects(service.save("f".repeat(64)), /Test the current Narration selection before saving/);
  await service.save(tested.testRevision);
  const saved = store.value!;
  assert.equal((await service.getStatus()).ready, true);
  const clip = await service.synthesize("Saved cue", saved.revision, new AbortController().signal);
  assert.equal(clip.wav.equals(audio().wav), true);
  store.value = { ...saved, revision: "b".repeat(64) };
  await assert.rejects(
    service.synthesize("Saved cue", saved.revision, new AbortController().signal),
    /selection changed/,
  );
  const acceptedCalls = provider.calls;
  store.value = saved;
  assert.equal(provider.calls, acceptedCalls);
});

test("requires a fresh test after restart, then restores an unchanged saved voice immediately", async () => {
  const store = new MemoryStore();
  const provider = new SimulatedProvider();
  const first = new SpeechNarrationService(store, provider);
  await first.checkAccount(signal);
  const tested = await first.test(request, signal);
  await first.save(tested.testRevision);
  const restarted = new SpeechNarrationService(store, provider);
  assert.deepEqual(await restarted.getStatus(), {
    ready: false,
    reason: "Test the saved Narration voice before use.",
  });

  await assert.rejects(restarted.synthesize("Cue", store.value!.revision, signal), /selection changed/);
  const callsBeforeTest = provider.calls;
  await assert.rejects(restarted.test(request, signal), /Check the Azure account/);
  await restarted.checkAccount(signal);
  const refreshed = await restarted.test(request, signal);
  assert.equal(refreshed.requiresSave, false);
  assert.deepEqual(await restarted.getStatus(), {
    ready: true,
    revision: store.value!.revision,
    resourceId: selection.resourceId,
    voice: selection.voice,
    region: selection.region,
  });
  assert.equal(provider.calls, callsBeforeTest + 1);
});

test("does not restore readiness when cancelled during the saved-settings read", async () => {
  const store = new MemoryStore();
  const service = new SpeechNarrationService(store, new SimulatedProvider());
  await service.checkAccount(signal);
  const first = await service.test(request, signal);
  await service.save(first.testRevision);
  const restarted = new SpeechNarrationService(store, new SimulatedProvider());
  await restarted.checkAccount(signal);
  const controller = new AbortController();
  store.getSpeechConfiguration = async () => {
    controller.abort(new Error("cancelled during read"));
    return store.value;
  };
  await assert.rejects(restarted.test(request, controller.signal), /cancelled during read/);
  assert.equal((await restarted.getStatus()).ready, false);
});

test("a failed identity check revokes Save even after switching back", async () => {
  const store = new MemoryStore();
  const provider = new SimulatedProvider();
  provider.assertIdentity = async () => {
    throw new SpeechProviderError("The Azure account changed. Test the voice again.", "identity");
  };
  const service = new SpeechNarrationService(store, provider);
  await service.checkAccount(signal);
  const tested = await service.test(request, signal);
  await assert.rejects(service.save(tested.testRevision), /Azure account changed/);
  provider.assertIdentity = async () => {};
  await assert.rejects(service.save(tested.testRevision), /Test the current Narration selection before saving/);
  await assert.rejects(service.test(request, signal), /Check the Azure account/);
  assert.equal(provider.calls, 1);
  assert.equal(store.value, null);
});

test("maps unavailable voices and sign-in failures to safe provider errors without retry", async () => {
  for (const code of ["signin", "voice"]) {
    let calls = 0;
    const provider = new SimulatedProvider();
    provider.test = async () => {
      calls++;
      throw new SpeechProviderError(
        code === "signin"
          ? "Sign in with the Azure CLI, then test the voice again."
          : "The selected voice is not available in this region.",
        code,
      );
    };
    const service = new SpeechNarrationService(new MemoryStore(), provider);
    await service.checkAccount(signal);
    await assert.rejects(service.test(request, signal), code === "signin" ? /Sign in/ : /not available/);
    assert.equal(calls, 1);
    assert.deepEqual((await service.getSettingsState()).checkedIdentity, code === "signin" ? null : identity);
  }
});

test("rechecks revision after provider completion and rejects the result", async () => {
  const store = new MemoryStore();
  const provider = new SimulatedProvider();
  provider.delayMs = 20;
  const service = new SpeechNarrationService(store, provider);
  await service.checkAccount(signal);
  const tested = await service.test(request, signal);
  await service.save(tested.testRevision);
  const revision = store.value!.revision;
  provider.delayMs = 50;
  const result = service.synthesize("Saved cue", revision, new AbortController().signal);
  await delay(5, new AbortController().signal);
  store.value = { ...store.value!, revision: "c".repeat(64) };
  await assert.rejects(result, /selection changed/);
});

test("cancels tests and synthesis without retrying billable work", async () => {
  const provider = new SimulatedProvider();
  provider.delayMs = 10_000;
  const service = new SpeechNarrationService(new MemoryStore(), provider, 20_000);
  const controller = new AbortController();
  await service.checkAccount(signal);
  const synthesis = service.test(request, controller.signal);
  await delay(5, new AbortController().signal);
  controller.abort(new Error("cancelled by author"));
  await assert.rejects(synthesis, /cancelled by author/);
  assert.equal(provider.calls, 1);
  await assert.rejects(service.save("f".repeat(64)), /Test the current Narration selection before saving/);
});

test("bounds request time and rejects invalid provider failures safely", async () => {
  const provider = new SimulatedProvider();
  provider.delayMs = 100;
  const service = new SpeechNarrationService(new MemoryStore(), provider, 5);
  await service.checkAccount(signal);
  await assert.rejects(
    service.test(request, signal),
    /timed out/,
  );
  assert.equal(provider.calls, 1);
});

test("settles timeout even when the provider ignores abort", async () => {
  let calls = 0;
  const provider: SpeechProvider = {
    unavailableReason: null,
    async getIdentity() { return identity; },
    async assertIdentity() {},
    async test() {
      calls++;
      return new Promise(() => undefined);
    },
    async synthesize() {
      return audio();
    },
  };
  const service = new SpeechNarrationService(new MemoryStore(), provider, 5);
  await service.checkAccount(signal);
  await assert.rejects(service.test(request, signal), /timed out/);
  assert.equal(calls, 1);
});
