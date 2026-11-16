import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import {
  parseVoiceAppendAudioRequest,
  parseVoiceStartRequest,
  voiceLimits,
  type VoiceAppendAudioRequest,
  type VoiceCancelRequest,
  type VoiceCancelResponse,
  type VoiceDictationApi,
  type VoiceDictationChangedEvent,
  type VoiceFinishInputRequest,
  type VoiceStartRequest,
  type VoiceStartResponse,
  type VoiceTerminalResponse
} from "../src/shared/voice.js";
import {
  getFoundryVoiceModelCacheDirectory,
  getFoundryVoiceSetupStatus
} from "../src/main/voice-runtime-manifest.js";
import { buildPcmWav, copyPcmChunk, VoiceAudioError } from "../src/main/voice-audio.js";
import {
  buildWhisperArguments,
  buildVoiceProcessSpec,
  WhisperProcessAdapter,
  type SupervisedVoiceProcess,
  type VoiceProcessExecution,
  type VoiceProcessOutcome,
  type VoiceProcessSpec,
  type VoiceProcessSupervisor,
  type VoiceStreamingExecution,
  type VerifiedVoiceRuntime
} from "../src/main/voice-process-adapter.js";
import { LocalVoiceService } from "../src/main/voice-service.js";
import {
  LocalVoiceController,
  type VoiceCaptureProvider,
  type VoiceCaptureSession,
  type VoiceComposerPort,
  type VoiceComposerSnapshot
} from "../src/renderer/voice-controller.js";
import {
  renderVoiceSetupLoadError,
  renderVoiceSetupStatus
} from "../src/renderer/voice-settings.js";
import {
  BrowserVoiceCaptureProvider,
  encodePcm16,
  LinearPcmResampler,
  VoiceCaptureError,
  type VoiceCapturePlatform
} from "../src/renderer/voice-capture.js";

const startRequest: VoiceStartRequest = {
  schemaVersion: 1,
  projectId: "project-a",
  editionIds: ["edition-a"],
  draftRevision: 4,
  selectionRevision: 2,
  allowDownload: false
};

const noProjectStartRequest: VoiceStartRequest = {
  schemaVersion: 1,
  draftRevision: 4,
  selectionRevision: 2,
  allowDownload: false
};

function pcm(bytes: number, nonZero = true): ArrayBuffer {
  const data = new Uint8Array(bytes);
  if (nonZero && bytes >= 2) {
    data[0] = 1;
    data[1] = 0;
  }
  return data.buffer;
}

function appendRequest(jobId: string, generation: number, sequence: number, data = pcm(2)): VoiceAppendAudioRequest {
  return { schemaVersion: 1, jobId, generation, sequence, pcm: data };
}

function finishRequest(jobId: string, generation: number, chunkCount: number, totalPcmBytes: number): VoiceFinishInputRequest {
  return { schemaVersion: 1, jobId, generation, chunkCount, totalPcmBytes };
}

class FakeAudioTrack {
  stopped = 0;
  endedListener: (() => void) | null = null;
  addEventListener(_type: string, listener: EventListenerOrEventListenerObject): void {
    this.endedListener = typeof listener === "function" ? () => listener(new Event("ended")) : null;
  }
  removeEventListener(): void {
    this.endedListener = null;
  }
  stop(): void {
    this.stopped += 1;
  }
}

class FakeAudioContext {
  state: AudioContextState = "running";
  closeCount = 0;
  closeFailuresRemaining = 0;
  readonly destination = {} as AudioDestinationNode;
  readonly source = {
    connect: () => undefined,
    disconnect: () => undefined
  } as unknown as MediaStreamAudioSourceNode;
  readonly processor: ScriptProcessorNode = {
    onaudioprocess: null,
    connect: () => undefined,
    disconnect: () => undefined
  } as unknown as ScriptProcessorNode;

  constructor(readonly sampleRate: number) {}
  createMediaStreamSource(): MediaStreamAudioSourceNode { return this.source; }
  createScriptProcessor(): ScriptProcessorNode { return this.processor; }
  async close(): Promise<void> {
    this.closeCount += 1;
    this.state = "closed";
    if (this.closeFailuresRemaining > 0) {
      this.closeFailuresRemaining -= 1;
      throw new Error("Audio context close was not confirmed.");
    }
  }
}

class FakeVoiceCapturePlatform implements VoiceCapturePlatform {
  readonly track = new FakeAudioTrack();
  readonly stream = {
    getAudioTracks: () => [this.track],
    getTracks: () => [this.track]
  } as unknown as MediaStream;
  readonly context: FakeAudioContext;
  getUserMediaCalls = 0;

  constructor(sampleRate = 16_000) {
    this.context = new FakeAudioContext(sampleRate);
  }

  async getUserMedia(_deviceId?: string): Promise<MediaStream> {
    this.getUserMediaCalls += 1;
    return this.stream;
  }

  createAudioContext(): AudioContext {
    return this.context as unknown as AudioContext;
  }
}

function fakeAudioBuffer(sample: number, frames: number): AudioBuffer {
  const channel = new Float32Array(frames).fill(sample);
  return {
    numberOfChannels: 1,
    length: frames,
    getChannelData: () => channel
  } as unknown as AudioBuffer;
}

class FakeExecution implements VoiceProcessExecution {
  cancelCalls = 0;
  constructor(
    readonly result: Promise<VoiceProcessOutcome>,
    private readonly cleanupResult = true
  ) {}
  async cancelAndWait(): Promise<boolean> {
    this.cancelCalls += 1;
    return this.cleanupResult;
  }
}

class FakeAdapter {
  readonly ready = true;
  runs: Uint8Array[] = [];
  executions: FakeExecution[] = [];
  outcome: VoiceProcessOutcome = { kind: "transcript", text: "spoken words", cleanupConfirmed: true };
  cleanupResult = true;

  run(wav: Uint8Array): VoiceProcessExecution {
    this.runs.push(wav);
    const execution = new FakeExecution(Promise.resolve(this.outcome), this.cleanupResult);
    this.executions.push(execution);
    return execution;
  }
}

class FakeStreamingExecution extends FakeExecution implements VoiceStreamingExecution {
  readonly appends: Array<{ sequence: number; bytes: Uint8Array }> = [];
  finishCalls = 0;
  finishOutcome: VoiceProcessOutcome = { kind: "no-speech", cleanupConfirmed: true };
  private resolveResult!: (outcome: VoiceProcessOutcome) => void;

  constructor() {
    let resolve!: (outcome: VoiceProcessOutcome) => void;
    super(new Promise<VoiceProcessOutcome>((done) => { resolve = done; }));
    this.resolveResult = resolve;
  }

  async append(pcm: Uint8Array, sequence: number): Promise<void> {
    this.appends.push({ sequence, bytes: Uint8Array.from(pcm) });
  }

  async finish(): Promise<void> {
    this.finishCalls += 1;
    this.resolveResult(this.finishOutcome);
  }

  override async cancelAndWait(): Promise<boolean> {
    this.resolveResult({ kind: "cancelled", cleanupConfirmed: true });
    return super.cancelAndWait();
  }
}

class FakeStreamingAdapter extends FakeAdapter {
  readonly starts: Array<{ allowDownload: boolean; jobId: string; generation: number }> = [];
  readonly streams: FakeStreamingExecution[] = [];
  readonly updates: Array<(update: Omit<VoiceDictationChangedEvent, "schemaVersion" | "jobId" | "generation">) => void> = [];

  startStream(
    onUpdate: (update: Omit<VoiceDictationChangedEvent, "schemaVersion" | "jobId" | "generation">) => void,
    allowDownload: boolean,
    jobId: string,
    generation: number
  ): VoiceStreamingExecution {
    this.starts.push({ allowDownload, jobId, generation });
    this.updates.push(onUpdate);
    const execution = new FakeStreamingExecution();
    this.streams.push(execution);
    return execution;
  }
}

function createService(options: {
  adapter?: FakeAdapter | null;
  targetCurrent?: () => boolean;
  timeout?: number;
  createJobId?: () => string;
  updates?: VoiceDictationChangedEvent[];
} = {}) {
  const adapter = options.adapter === undefined ? new FakeAdapter() : options.adapter;
  const service = new LocalVoiceService({
    adapter,
    isTargetCurrent: () => options.targetCurrent?.() ?? true,
    ...(options.timeout ? {
      setTimer: ((callback: TimerHandler) => setTimeout(callback, options.timeout)) as typeof setTimeout
    } : {}),
    createJobId: options.createJobId ?? (() => "00000000-0000-4000-8000-000000000001"),
    onUpdate: (_owner, event) => options.updates?.push(event)
  });
  return { service, adapter };
}

test("voice protocol rejects unknown fields and accepts only bounded typed PCM", () => {
  assert.deepEqual(parseVoiceStartRequest(startRequest), startRequest);
  assert.deepEqual(parseVoiceStartRequest(noProjectStartRequest), noProjectStartRequest);
  assert.throws(() => parseVoiceStartRequest({ ...startRequest, allowDownload: undefined }));
  assert.throws(() => parseVoiceStartRequest({ ...startRequest, allowDownload: "yes" }));
  assert.throws(() => parseVoiceStartRequest({ ...startRequest, downloadOnly: true }));
  assert.throws(() => parseVoiceStartRequest({ ...startRequest, downloadOnly: "yes" }));
  assert.throws(() => parseVoiceStartRequest({ ...startRequest, extra: true }));
  assert.throws(() => parseVoiceStartRequest({ ...noProjectStartRequest, editionIds: ["edition-a"] }));
  const valid = appendRequest("00000000-0000-4000-8000-000000000001", 0, 0);
  assert.deepEqual(parseVoiceAppendAudioRequest(valid), valid);
  assert.throws(() => parseVoiceAppendAudioRequest({ ...valid, extra: true }));
  assert.throws(() => parseVoiceAppendAudioRequest({ ...valid, pcm: new Uint8Array(2) }));
  assert.equal(voiceLimits.maxPcmBytes, 38_400_000);
  assert.equal(voiceLimits.maxTranscriptCodeUnits, 16_000);
});

test("service starts an untargeted chat voice job without checking a project", async () => {
  let targetChecks = 0;
  const { service } = createService({ targetCurrent: () => { targetChecks += 1; return false; } });
  const started = service.start("window-a", noProjectStartRequest);
  assert.equal(started.kind, "started");
  assert.equal(targetChecks, 0);
  if (started.kind !== "started") return;
  assert.deepEqual(await service.finish("window-a", finishRequest(started.jobId, started.generation, 0, 0)), {
    schemaVersion: 1,
    kind: "no-speech",
    jobId: started.jobId,
    generation: started.generation
  });
  assert.equal(targetChecks, 0);
});

test("main asks capture to finish at 20 minutes and keeps the model for finalization", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const updates: VoiceDictationChangedEvent[] = [];
  const adapter = new FakeStreamingAdapter();
  const { service } = createService({ adapter, updates });
  const started = service.start("window-a", noProjectStartRequest);
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;

  t.mock.timers.tick(voiceLimits.maxAudioSeconds * 1_000);
  assert.deepEqual(updates.at(-1), {
    schemaVersion: 1,
    jobId: started.jobId,
    generation: started.generation,
    phase: "ready",
    captureCommand: "finish"
  });
  const result = await service.finish(
    "window-a",
    finishRequest(started.jobId, started.generation, 0, 0)
  );
  assert.equal(result.kind, "no-speech");
  assert.equal(adapter.streams[0]?.finishCalls, 1);
  assert.equal(adapter.streams[0]?.cancelCalls, 0);

  const stalledUpdates: VoiceDictationChangedEvent[] = [];
  const stalledAdapter = new FakeStreamingAdapter();
  const stalled = createService({ adapter: stalledAdapter, updates: stalledUpdates });
  const stalledStart = stalled.service.start("window-b", noProjectStartRequest);
  assert.equal(stalledStart.kind, "started");
  if (stalledStart.kind !== "started") return;
  t.mock.timers.tick(voiceLimits.maxAudioSeconds * 1_000);
  t.mock.timers.tick(voiceLimits.processDeadlineMs);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(stalledAdapter.streams[0]?.cancelCalls, 1);
  assert.equal(stalled.service.busy, false);
  assert.equal(stalledUpdates.at(-1)?.code, "timeout");
});

test("a model-only download is not stopped by the recording duration limit", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const updates: VoiceDictationChangedEvent[] = [];
  const adapter = new FakeStreamingAdapter();
  const { service } = createService({ adapter, updates });
  const started = service.start("window-a", {
    ...noProjectStartRequest, allowDownload: true, downloadOnly: true
  });
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;
  t.mock.timers.tick(voiceLimits.maxAudioSeconds * 1_000 + voiceLimits.processDeadlineMs);
  assert.deepEqual(updates, []);
  assert.equal(adapter.streams[0]?.cancelCalls, 0);
  assert.equal(service.busy, true);
  assert.equal((await service.finish("window-a", finishRequest(started.jobId, started.generation, 0, 0))).kind, "no-speech");
});

test("a model-only download rejects audio and needs a streaming adapter", async () => {
  const request = { ...noProjectStartRequest, allowDownload: true, downloadOnly: true };
  assert.deepEqual(createService().service.start("window-a", request), {
    schemaVersion: 1, kind: "error", code: "not-ready"
  });
  const adapter = new FakeStreamingAdapter();
  const { service } = createService({ adapter });
  const started = service.start("window-a", request);
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;
  const response = await service.append("window-a", appendRequest(started.jobId, started.generation, 0));
  assert.equal(response.kind, "error");
  if (response.kind === "error") assert.equal(response.code, "invalid-audio");
  assert.equal(adapter.streams[0]?.appends.length, 0);
  assert.equal(adapter.streams[0]?.cancelCalls, 1);
  const second = service.start("window-a", request);
  assert.equal(second.kind, "started");
  if (second.kind !== "started") return;
  const finish = await service.finish("window-a", finishRequest(second.jobId, second.generation, 1, 2));
  assert.equal(finish.kind, "error");
  if (finish.kind === "error") assert.equal(finish.code, "invalid-audio");
  assert.equal(adapter.streams[1]?.finishCalls, 0);
  assert.equal(adapter.streams[1]?.cancelCalls, 1);
});

test("a model-only download does not return transcription text", async () => {
  const updates: VoiceDictationChangedEvent[] = [];
  const adapter = new FakeStreamingAdapter();
  const { service } = createService({ adapter, updates });
  const started = service.start("window-a", {
    ...noProjectStartRequest, allowDownload: true, downloadOnly: true
  });
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;
  adapter.updates[0]?.({ phase: "transcript", text: "unexpected" });
  assert.deepEqual(updates, []);
  adapter.streams[0]!.finishOutcome = { kind: "transcript", text: "unexpected", cleanupConfirmed: true };
  assert.equal((await service.finish("window-a", finishRequest(started.jobId, started.generation, 0, 0))).kind, "no-speech");
});

test("project saves preserve model downloads, but owner shutdown reports cancellation", async () => {
  const source = await readFile(path.join("src", "main", "index.ts"), "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const listener = file.statements.find((statement) =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(file) === "projectStore.onDidChange"
  );
  assert.ok(listener && ts.isExpressionStatement(listener) && ts.isCallExpression(listener.expression));
  const handler = listener.expression.arguments[0];
  assert.ok(handler && ts.isArrowFunction(handler));
  const updates: VoiceDictationChangedEvent[] = [];
  const adapter = new FakeStreamingAdapter();
  const { service } = createService({ adapter, updates });
  const context = {
    permissionGeneration: 0,
    mainWindow: { isDestroyed: () => false },
    referenceBrowser: { projectSaved: () => true },
    projectReferenceOwners: { associate: () => undefined },
    localVoiceService: service,
    voiceOwnerForWindow: () => "window-a",
    copilot: { retireCanvasOwner: async () => undefined },
    console
  };
  runInNewContext(ts.transpile(`globalThis.projectChanged = ${handler.getText(file)};`), context);
  const changed = (context as typeof context & {
    projectChanged(change: { kind: string; context: object }): void
  }).projectChanged;
  const changeProject = async (kind: string) => {
    changed({ kind, context: {} });
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const started = service.start("window-a", {
    ...noProjectStartRequest, allowDownload: true, downloadOnly: true
  });
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;
  await changeProject("saved");
  assert.equal(service.busy, true);
  assert.equal(adapter.streams[0]?.cancelCalls, 0);
  await changeProject("opened");
  assert.equal(service.busy, false);
  assert.deepEqual(updates.at(-1), {
    schemaVersion: 1, jobId: started.jobId, generation: started.generation, phase: "cancelled"
  });
  assert.equal((await service.cancel("window-a", {
    schemaVersion: 1, jobId: started.jobId, generation: started.generation
  })).kind, "cancelled");

  const recording = service.start("window-a", noProjectStartRequest);
  assert.equal(recording.kind, "started");
  await changeProject("saved");
  assert.equal(service.busy, false);
  assert.equal(adapter.streams[1]?.cancelCalls, 1);

  const failing = service.start("window-a", {
    ...noProjectStartRequest, allowDownload: true, downloadOnly: true
  });
  assert.equal(failing.kind, "started");
  if (failing.kind !== "started") return;
  adapter.streams[2]!.cancelAndWait = async () => false;
  await changeProject("closed");
  assert.equal(service.busy, true);
  assert.deepEqual(updates.at(-1), {
    schemaVersion: 1, jobId: failing.jobId, generation: failing.generation,
    phase: "cancelled", code: "cleanup-failed"
  });
  adapter.streams[2]!.cancelAndWait = async () => true;
  assert.equal(await service.cancelOwner("window-a"), true);
});

test("PCM chunks are copied and WAV uses the fixed mono 16 kHz PCM format", () => {
  const source = pcm(4);
  const chunk = copyPcmChunk(source);
  new Uint8Array(source)[0] = 99;
  assert.equal(chunk[0], 1);

  const wav = buildPcmWav([chunk], 4);
  const view = new DataView(wav.buffer);
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), "RIFF");
  assert.equal(view.getUint32(4, true), 40);
  assert.equal(new TextDecoder().decode(wav.subarray(8, 12)), "WAVE");
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16_000);
  assert.equal(view.getUint32(28, true), 32_000);
  assert.equal(view.getUint16(32, true), 2);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 4);
  assert.deepEqual([...wav.subarray(44)], [1, 0, 0, 0]);
  assert.throws(() => copyPcmChunk(pcm(3)), VoiceAudioError);
  assert.throws(() => copyPcmChunk(pcm(voiceLimits.maxChunkBytes + 2)), VoiceAudioError);
});

test("offline capture fakes resample, encode PCM16, zero output, and release the stream", async () => {
  const resampler = new LinearPcmResampler(16_000);
  const samples = [
    ...resampler.process(new Float32Array([0.25, 0.5])),
    ...resampler.process(new Float32Array([0.75, 1]))
  ];
  samples.push(...resampler.finish());
  assert.equal(samples.length, 4);
  const encoded = encodePcm16([-1, 0, 1]);
  const encodedView = new DataView(encoded);
  assert.equal(encodedView.getInt16(0, true), -32_768);
  assert.equal(encodedView.getInt16(2, true), 0);
  assert.equal(encodedView.getInt16(4, true), 32_767);

  const platform = new FakeVoiceCapturePlatform();
  const chunks: ArrayBuffer[] = [];
  const captureErrors: string[] = [];
  const session = await new BrowserVoiceCaptureProvider(platform).start(
    async (chunk) => { chunks.push(chunk); },
    (error) => { captureErrors.push(error.code); },
    () => undefined
  );
  assert.equal(platform.getUserMediaCalls, 1);
  const output = fakeAudioBuffer(0.5, 16_000);
  const event = {
    inputBuffer: fakeAudioBuffer(0.25, 16_000),
    outputBuffer: output
  } as unknown as AudioProcessingEvent;
  platform.context.processor.onaudioprocess?.(event);
  assert.equal(output.getChannelData(0).every((sample) => sample === 0), true);
  await session.stopAndRelease();
  assert.deepEqual(captureErrors, []);
  assert.equal(chunks.reduce((total, chunk) => total + chunk.byteLength, 0), 32_000);
  assert.equal(platform.track.stopped, 1);
  assert.equal(platform.context.closeCount, 1);
});

test("offline capture maps permission denial without touching a real microphone", async () => {
  const deniedPlatform: VoiceCapturePlatform = {
    getUserMedia: async () => {
      throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
    },
    createAudioContext: () => new FakeAudioContext(16_000) as unknown as AudioContext
  };
  await assert.rejects(
    new BrowserVoiceCaptureProvider(deniedPlatform).start(
      async () => undefined,
      () => undefined,
      () => undefined
    ),
    (error: unknown) => error instanceof VoiceCaptureError && error.code === "permission-denied"
  );
});

test("offline capture selects the saved microphone and falls back when it disappears", async () => {
  const platform = new FakeVoiceCapturePlatform();
  const requestedDevices: string[] = [];
  const originalGetUserMedia = platform.getUserMedia.bind(platform);
  platform.getUserMedia = async (deviceId) => {
    requestedDevices.push(deviceId ?? "system-default");
    if (deviceId) throw new DOMException("The selected microphone is gone.", "OverconstrainedError");
    return originalGetUserMedia();
  };
  let fallbackNotices = 0;
  const session = await new BrowserVoiceCaptureProvider(
    platform,
    () => "saved-microphone-id",
    () => { fallbackNotices += 1; }
  ).start(async () => undefined, () => undefined, () => undefined);
  await session.stopAndRelease();
  assert.deepEqual(requestedDevices, ["saved-microphone-id", "system-default"]);
  assert.equal(fallbackNotices, 1);
});

test("duration-limit final-write failure reports one error after the real PCM cap", async () => {
  const platform = new FakeVoiceCapturePlatform();
  const errors: string[] = [];
  let durationNotifications = 0;
  let attemptedBytes = 0;
  await new BrowserVoiceCaptureProvider(platform).start(
    async (chunk) => {
      attemptedBytes += chunk.byteLength;
      if (chunk.byteLength !== voiceLimits.maxChunkBytes) {
        throw new VoiceCaptureError("backpressure");
      }
    },
    (error) => { errors.push(error.code); },
    () => { durationNotifications += 1; }
  );
  let remainingFrames = voiceLimits.maxPcmBytes / voiceLimits.bytesPerSample + 1;
  while (remainingFrames > 0) {
    const frames = Math.min(16_384, remainingFrames);
    platform.context.processor.onaudioprocess?.({
      inputBuffer: fakeAudioBuffer(0.25, frames),
      outputBuffer: fakeAudioBuffer(0, frames)
    } as unknown as AudioProcessingEvent);
    remainingFrames -= frames;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(attemptedBytes, voiceLimits.maxPcmBytes);
  assert.deepEqual(errors, ["backpressure"]);
  assert.equal(durationNotifications, 0);
  assert.equal(platform.track.stopped, 1);
  assert.equal(platform.context.closeCount, 1);
});

test("empty or all-zero PCM never reaches the transcription adapter", async () => {
  const { service, adapter } = createService();
  const empty = service.start("window-a", startRequest);
  assert.equal(empty.kind, "started");
  if (empty.kind !== "started") return;
  const emptyResult = await service.finish("window-a", finishRequest(empty.jobId, empty.generation, 0, 0));
  assert.equal(emptyResult.kind, "no-speech");

  const silentStart = service.start("window-a", startRequest);
  assert.equal(silentStart.kind, "started");
  if (silentStart.kind !== "started") return;
  const silent = await service.append("window-a", appendRequest(silentStart.jobId, silentStart.generation, 0, pcm(320, false)));
  assert.equal(silent.kind, "ack");
  const silentResult = await service.finish("window-a", finishRequest(silentStart.jobId, silentStart.generation, 1, 320));
  assert.equal(silentResult.kind, "no-speech");
  assert.equal(adapter?.runs.length, 0);
});

test("service validates sequence, chunk size, final counts, and the recording limit", async () => {
  const { service, adapter } = createService();
  const started = service.start("window-a", startRequest);
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;
  const skipped = await service.append("window-a", appendRequest(started.jobId, started.generation, 1));
  assert.deepEqual(skipped, {
    schemaVersion: 1,
    kind: "error",
    jobId: started.jobId,
    generation: started.generation,
    code: "invalid-audio"
  });
  assert.equal(adapter?.runs.length, 0);

  const next = service.start("window-a", startRequest);
  assert.equal(next.kind, "started");
  if (next.kind !== "started") return;
  await service.append("window-a", appendRequest(next.jobId, next.generation, 0, pcm(voiceLimits.maxPcmBytes + 2)));
  assert.equal(service.start("window-a", startRequest).kind, "started");
});

test("service waits for exact final counts and accepts a complete transcript only after the adapter exits", async () => {
  const { service, adapter } = createService();
  const started = service.start("window-a", startRequest);
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;

  const ack = await service.append("window-a", appendRequest(started.jobId, started.generation, 0, pcm(320)));
  assert.deepEqual(ack, {
    schemaVersion: 1,
    kind: "ack",
    jobId: started.jobId,
    generation: started.generation,
    nextSequence: 1,
    acceptedPcmBytes: 320
  });
  const result = await service.finish("window-a", finishRequest(started.jobId, started.generation, 1, 320));
  assert.deepEqual(result, {
    schemaVersion: 1,
    kind: "transcript",
    jobId: started.jobId,
    generation: started.generation,
    text: "spoken words"
  });
  assert.equal(adapter?.runs.length, 1);
  assert.equal(adapter?.runs[0]?.byteLength, 364);
  assert.equal(new TextDecoder().decode(adapter?.runs[0]?.subarray(0, 4)), "RIFF");
});

test("a project-version change invalidates the captured target before transcription", async () => {
  const adapter = new FakeAdapter();
  let projectGeneration = "project-a:version-1";
  const service = new LocalVoiceService({
    adapter,
    isTargetCurrent: () => true,
    getTargetGeneration: () => projectGeneration,
    createJobId: () => "00000000-0000-4000-8000-000000000001"
  });
  const started = service.start("window-a", startRequest);
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;
  await service.append("window-a", appendRequest(started.jobId, started.generation, 0, pcm(320)));
  projectGeneration = "project-a:version-2";
  const result = await service.finish(
    "window-a",
    finishRequest(started.jobId, started.generation, 1, 320)
  );
  assert.deepEqual(result, {
    schemaVersion: 1,
    kind: "error",
    jobId: started.jobId,
    generation: started.generation,
    code: "stale-job"
  });
  assert.equal(adapter.runs.length, 0);
});

test("one unacknowledged chunk triggers backpressure and invalidates only its active job", async () => {
  const { service, adapter } = createService();
  const started = service.start("window-a", startRequest);
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;

  const first = service.append("window-a", appendRequest(started.jobId, started.generation, 0));
  const second = service.append("window-a", appendRequest(started.jobId, started.generation, 0));
  const results = await Promise.all([first, second]);
  assert.equal(results.filter((result) => result.kind === "ack").length, 1);
  assert.equal(results.filter((result) => result.kind === "error" && result.code === "backpressure").length, 1);
  assert.equal(adapter?.runs.length, 0);
  assert.equal(service.start("window-a", startRequest).kind, "started");
});

test("finish deadline covers a missing captured tail", async () => {
  const { service } = createService({ timeout: 5 });
  const started = service.start("window-a", startRequest);
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;

  const result = await service.finish("window-a", finishRequest(started.jobId, started.generation, 1, 2));
  assert.deepEqual(result, {
    schemaVersion: 1,
    kind: "error",
    jobId: started.jobId,
    generation: started.generation,
    code: "timeout"
  });
  assert.equal(service.start("window-a", startRequest).kind, "started");
});

test("a cleanup failure keeps the active job slot blocked", async () => {
  const adapter = new FakeAdapter();
  adapter.outcome = { kind: "error", code: "cleanup-failed", cleanupConfirmed: false };
  const { service } = createService({ adapter });
  const started = service.start("window-a", startRequest);
  assert.equal(started.kind, "started");
  if (started.kind !== "started") return;
  await service.append("window-a", appendRequest(started.jobId, started.generation, 0, pcm(320)));
  const result = await service.finish("window-a", finishRequest(started.jobId, started.generation, 1, 320));
  assert.deepEqual(result, {
    schemaVersion: 1,
    kind: "error",
    jobId: started.jobId,
    generation: started.generation,
    code: "cleanup-failed"
  });
  assert.deepEqual(service.start("window-a", startRequest), { schemaVersion: 1, kind: "error", code: "busy" });
});

test("foreign and stale cancellation requests do not stop a replacement job", async () => {
  const { service, adapter } = createService({
    createJobId: (() => {
      let counter = 0;
      return () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
    })()
  });
  const first = service.start("window-a", startRequest);
  assert.equal(first.kind, "started");
  if (first.kind !== "started") return;
  const foreign = await service.cancel("window-b", {
    schemaVersion: 1,
    jobId: first.jobId,
    generation: first.generation
  });
  assert.equal(foreign.kind, "error");
  assert.equal(foreign.code, "stale-job");
  assert.equal(adapter?.executions.length, 0);

  const cancelled = await service.cancel("window-a", {
    schemaVersion: 1,
    jobId: first.jobId,
    generation: first.generation
  });
  assert.equal(cancelled.kind, "cancelled");
  const replacement = service.start("window-b", startRequest);
  assert.equal(replacement.kind, "started");
  if (replacement.kind !== "started") return;
  const late = await service.cancel("window-a", {
    schemaVersion: 1,
    jobId: first.jobId,
    generation: first.generation
  });
  assert.equal(late.kind, "cancelled");
  assert.deepEqual(service.start("window-c", startRequest), { schemaVersion: 1, kind: "error", code: "busy" });
});

const runtime: VerifiedVoiceRuntime = {
  manifestVerified: true,
  productionEligible: true,
  modelBytes: 147_951_465,
  executablePath: "C:\\voice\\whisper-cli.exe",
  modelPath: "C:\\voice\\ggml-base.bin",
  workingDirectory: "C:\\voice",
  controlledEnvironment: { SystemRoot: "C:\\Windows" }
};

function fakeSupervisor(
  output: Uint8Array[],
  stderr = new Uint8Array(),
  exitCode: number | null = 0
): VoiceProcessSupervisor {
  const specs: VoiceProcessSpec[] = [];
  const supervisor: VoiceProcessSupervisor = {
    verified: true,
    launch: async (spec) => {
      specs.push(spec);
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const stderrStream = new PassThrough();
      const stdinChunks: Uint8Array[] = [];
      let resolveExit!: (code: number | null) => void;
      let exitSettled = false;
      const processTreeExitCode = new Promise<number | null>((resolve) => {
        resolveExit = resolve;
      });
      const exit = (code: number | null) => {
        if (exitSettled) return;
        exitSettled = true;
        resolveExit(code);
      };

      stdin.on("data", (chunk: Uint8Array) => stdinChunks.push(new Uint8Array(chunk)));
      stdin.once("finish", () => {
        for (const chunk of output) stdout.write(chunk);
        stdout.end();
        stderrStream.end(stderr);
        exit(exitCode);
      });
      const child: SupervisedVoiceProcess = {
        stdin,
        stdout,
        stderr: stderrStream,
        processTreeExitCode,
        resourceViolation: Promise.resolve(false),
        terminate: () => {
          stdin.destroy();
          stdout.destroy();
          stderrStream.destroy();
          exit(1);
        },
        waitForExit: async () => {
          await processTreeExitCode;
          return true;
        }
      };
      return child;
    }
  };
  Object.defineProperty(supervisor, "specs", { value: specs });
  return supervisor;
}

test("fixed Whisper arguments omit translation, output files, and dynamic paths", () => {
  assert.deepEqual(buildWhisperArguments("C:\\voice\\ggml-base.bin"), [
    "--model", "C:\\voice\\ggml-base.bin",
    "--file", "-",
    "--threads", "2",
    "--processors", "1",
    "--no-gpu",
    "--language", "auto",
    "--duration", "120000",
    "--no-timestamps",
    "--no-prints"
  ]);
  assert.throws(() => buildWhisperArguments("ggml-base.bin"));
  assert.throws(() => buildVoiceProcessSpec({
    ...runtime,
    controlledEnvironment: { PATH: "C:\\anything" }
  }));
  const spec = buildVoiceProcessSpec(runtime);
  assert.equal(spec.shell, false);
  assert.equal(spec.createSuspended, true);
  assert.equal(spec.killOnJobClose, true);
  assert.equal(spec.committedMemoryBytes, 2 * 1024 * 1024 * 1024);
});

test("process adapter drains split UTF-8 output and sends one in-memory WAV", async () => {
  const encoded = new TextEncoder().encode("café\r\nI'm here");
  const supervisor = fakeSupervisor([encoded.subarray(0, 4), encoded.subarray(4)], new TextEncoder().encode("private stderr"));
  const adapter = new WhisperProcessAdapter(runtime, supervisor);
  assert.equal(adapter.ready, true);
  const result = await adapter.run(new Uint8Array(44 + 32_000)).result;
  assert.deepEqual(result, { kind: "transcript", text: "café\nI'm here", cleanupConfirmed: true });
  const spec = (supervisor as VoiceProcessSupervisor & { specs: VoiceProcessSpec[] }).specs[0];
  assert.ok(spec);
  assert.equal(spec.executablePath, runtime.executablePath);
  assert.equal(spec.env.PATH, undefined);
  assert.equal(spec.env.GGML_BACKEND_PATH, undefined);
});

test("process adapter rejects an engine failure without returning a partial transcript", async () => {
  const supervisor = fakeSupervisor([new TextEncoder().encode("partial words")], new Uint8Array(), 9);
  const result = await new WhisperProcessAdapter(runtime, supervisor).run(new Uint8Array(44)).result;
  assert.deepEqual(result, { kind: "error", code: "engine-failed", cleanupConfirmed: true });
});

test("process adapter rejects split-invalid UTF-8, controls, and byte or character overflow", async () => {
  const invalid = fakeSupervisor([new Uint8Array([0xe2, 0x28]), new Uint8Array([0xa1])]);
  assert.equal((await new WhisperProcessAdapter(runtime, invalid).run(new Uint8Array(44)).result).kind, "error");

  const control = fakeSupervisor([new Uint8Array([0x61, 0x00])]);
  assert.deepEqual(
    await new WhisperProcessAdapter(runtime, control).run(new Uint8Array(44)).result,
    { kind: "error", code: "invalid-output", cleanupConfirmed: true }
  );

  const tooManyChars = fakeSupervisor([new TextEncoder().encode("a".repeat(voiceLimits.maxTranscriptCodeUnits + 1))]);
  assert.deepEqual(
    await new WhisperProcessAdapter(runtime, tooManyChars).run(new Uint8Array(44)).result,
    { kind: "error", code: "output-limit", cleanupConfirmed: true }
  );

  const tooManyBytes = fakeSupervisor([], new Uint8Array(voiceLimits.maxCombinedOutputBytes + 1));
  assert.deepEqual(
    await new WhisperProcessAdapter(runtime, tooManyBytes).run(new Uint8Array(44)).result,
    { kind: "error", code: "output-limit", cleanupConfirmed: true }
  );
});

class FakeVoiceApi implements VoiceDictationApi {
  calls: string[] = [];
  startRequests: VoiceStartRequest[] = [];
  startWait: Promise<VoiceStartResponse> | null = null;
  cancelRequests: VoiceCancelRequest[] = [];
  startResponse: VoiceStartResponse = {
    schemaVersion: 1,
    kind: "started",
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1
  };
  finishResponse: VoiceTerminalResponse = {
    schemaVersion: 1,
    kind: "transcript",
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1,
    text: "Hello"
  };
  cancelResponse: VoiceCancelResponse = {
    schemaVersion: 1,
    kind: "cancelled",
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1
  };
  cancelWait: Promise<VoiceCancelResponse> | null = null;
  appendSequence = 0;
  appendBytes = 0;

  async startDictation(request: VoiceStartRequest): Promise<VoiceStartResponse> {
    this.calls.push("start");
    this.startRequests.push(request);
    return this.startWait ?? this.startResponse;
  }
  async appendDictationAudio(request: VoiceAppendAudioRequest) {
    this.calls.push("append");
    this.appendSequence = request.sequence + 1;
    this.appendBytes += request.pcm.byteLength;
    return {
      schemaVersion: 1 as const,
      kind: "ack" as const,
      jobId: request.jobId,
      generation: request.generation,
      nextSequence: this.appendSequence,
      acceptedPcmBytes: this.appendBytes
    };
  }
  async finishDictationInput(request: VoiceFinishInputRequest): Promise<VoiceTerminalResponse> {
    this.calls.push("finish");
    assert.equal(request.chunkCount, this.appendSequence);
    assert.equal(request.totalPcmBytes, this.appendBytes);
    return this.finishResponse;
  }
  async cancelDictation(request: VoiceCancelRequest): Promise<VoiceCancelResponse> {
    this.calls.push("cancel");
    this.cancelRequests.push(request);
    return this.cancelWait ?? {
      schemaVersion: 1,
      kind: "cancelled",
      jobId: request.jobId,
      generation: request.generation
    };
  }
}

class FakeComposer implements VoiceComposerPort {
  value: VoiceComposerSnapshot = {
    projectId: "project-a",
    editionIds: ["edition-a"],
    text: "draft",
    draftRevision: 1,
    selectionRevision: 1,
    selectionStart: 5,
    selectionEnd: 5,
    composing: false
  };
  inserted: Array<{ text: string; start: number; end: number }> = [];
  focused = 0;

  snapshot(): VoiceComposerSnapshot {
    return { ...this.value, editionIds: [...this.value.editionIds] };
  }
  insertPlainText(text: string, start: number, end: number, selectionMode: "end" | "preserve" = "end"): boolean {
    if (this.value.composing || start < 0 || end < start || end > this.value.text.length ||
        this.value.text.length - (end - start) + text.length > voiceLimits.maxComposerCodeUnits) return false;
    this.inserted.push({ text, start, end });
    const shift = text.length - (end - start);
    const selectionStart = selectionMode === "end" ? start + text.length
      : this.value.selectionStart > end ? this.value.selectionStart + shift
      : this.value.selectionStart > start ? start : this.value.selectionStart;
    const selectionEnd = selectionMode === "end" ? start + text.length
      : this.value.selectionEnd > end ? this.value.selectionEnd + shift
      : this.value.selectionEnd > start ? start + text.length : this.value.selectionEnd;
    this.value = {
      ...this.value,
      text: this.value.text.slice(0, start) + text + this.value.text.slice(end),
      draftRevision: this.value.draftRevision + 1,
      selectionRevision: this.value.selectionRevision + 1,
      selectionStart,
      selectionEnd
    };
    return true;
  }
  focus(): void {
    this.focused += 1;
  }
}

class FakeCapture implements VoiceCaptureProvider {
  onPcm: ((pcm: ArrayBuffer) => Promise<void>) | null = null;
  onError: ((error: { code: "device-lost" }) => void) | null = null;
  onDurationLimit: (() => void) | null = null;
  stopped = 0;
  cancelled = 0;
  cancelFailuresRemaining = 0;
  startOrder: string[] = [];
  async start(
    onPcm: (pcm: ArrayBuffer) => Promise<void>,
    onError: (error: { code: "device-lost" }) => void,
    onDurationLimit: () => void
  ): Promise<VoiceCaptureSession> {
    this.startOrder.push("capture");
    this.onPcm = onPcm;
    this.onError = onError;
    this.onDurationLimit = onDurationLimit;
    return {
      stopAndRelease: async () => { this.stopped += 1; },
      cancelAndRelease: async () => {
        this.cancelled += 1;
        if (this.cancelFailuresRemaining > 0) {
          this.cancelFailuresRemaining -= 1;
          throw new Error("Capture release failed.");
        }
      }
    };
  }
}

function streamingVoiceFixture() {
  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, composer);
  const identity = { schemaVersion: 1 as const, jobId: "00000000-0000-4000-8000-000000000001", generation: 1 };
  return {
    api, composer, capture, controller,
    emit: (event: Omit<VoiceDictationChangedEvent, "schemaVersion" | "jobId" | "generation">) =>
      update({ ...identity, ...event })
  };
}

test("live transcripts replace earlier words and commit at the original caret", async () => {
  const { api, composer, capture, controller, emit } = streamingVoiceFixture();
  composer.value = { ...composer.value, text: "Does this work", selectionStart: 14, selectionEnd: 14 };
  await controller.start();
  emit({ phase: "ready" });
  emit({ phase: "transcript", text: "Hello" });
  assert.equal(composer.value.text, "Does this work Hello");
  emit({ phase: "transcript", text: "Hello, can you hear" });
  assert.equal(composer.value.text, "Does this work Hello, can you hear");
  api.finishResponse = { ...api.finishResponse, kind: "transcript", text: "Hello, can you hear me?" };
  await capture.onPcm?.(pcm(2));
  await controller.stop();
  assert.equal(composer.value.text, "Does this work Hello, can you hear me?");
  assert.equal(controller.state.phase, "idle");
  emit({ phase: "transcript", text: "late" });
  assert.equal(composer.value.text, "Does this work Hello, can you hear me?");
});

test("live transcripts replace a selection, preserve surrounding text, and restore it on cancel", async () => {
  const { composer, controller, emit } = streamingVoiceFixture();
  composer.value = { ...composer.value, text: "Before SELECT after", selectionStart: 7, selectionEnd: 13 };
  await controller.start();
  emit({ phase: "transcript", text: "live" });
  assert.equal(composer.value.text, "Before live after");
  emit({ phase: "transcript", text: "live words" });
  assert.equal(composer.value.text, "Before live words after");
  await controller.cancel();
  assert.equal(composer.value.text, "Before SELECT after");
  emit({ phase: "transcript", text: "late" });
  assert.equal(composer.value.text, "Before SELECT after");
});

test("dictation separates adjacent words without adding spaces before punctuation", async () => {
  const { api, composer, controller, emit } = streamingVoiceFixture();
  composer.value = { ...composer.value, text: "alphaBeta!", selectionStart: 5, selectionEnd: 5 };
  await controller.start();
  emit({ phase: "transcript", text: "hello" });
  assert.equal(composer.value.text, "alpha hello Beta!");
  api.finishResponse = { ...api.finishResponse, kind: "transcript", text: "hello." };
  await controller.stop();
  assert.equal(composer.value.text, "alpha hello. Beta!");

  composer.value = { ...composer.value, text: "Say, now", selectionStart: 3, selectionEnd: 3 };
  await controller.start();
  emit({ phase: "transcript", text: "hello" });
  assert.equal(composer.value.text, "Say hello, now");
  await controller.cancel();
  assert.equal(composer.value.text, "Say, now");
});

test("cancelling live dictation preserves edits outside the dictated range", async () => {
  const { composer, controller, emit } = streamingVoiceFixture();
  composer.value = { ...composer.value, text: "left SELECT right", selectionStart: 5, selectionEnd: 11 };
  await controller.start();
  emit({ phase: "transcript", text: "live" });
  composer.value = {
    ...composer.value,
    text: `new ${composer.value.text}`,
    draftRevision: composer.value.draftRevision + 1
  };
  controller.onComposerChanged();
  composer.value = {
    ...composer.value,
    text: `${composer.value.text}!`,
    draftRevision: composer.value.draftRevision + 1
  };
  controller.onComposerChanged();
  emit({ phase: "transcript", text: "live words" });
  assert.equal(composer.value.text, "new left live right!");
  await controller.cancel();
  assert.equal(composer.value.text, "new left SELECT right!");
});

test("changed selection enters review without duplicating live text", async () => {
  const { composer, controller, emit } = streamingVoiceFixture();
  composer.value = { ...composer.value, text: "alpha beta", selectionStart: 6, selectionEnd: 10 };
  await controller.start();
  emit({ phase: "transcript", text: "live" });
  composer.value = {
    ...composer.value,
    selectionStart: 0,
    selectionEnd: 5,
    selectionRevision: composer.value.selectionRevision + 1
  };
  await controller.stop();
  assert.equal(controller.state.phase, "review");
  assert.equal(composer.value.text, "alpha beta");
  assert.deepEqual([composer.value.selectionStart, composer.value.selectionEnd], [0, 5]);
  assert.equal(controller.insertTranscript(), true);
  assert.equal(composer.value.text, "Hello beta");
});

test("a target change during final insertion keeps cleanup blocked", async () => {
  const { api, composer, controller } = streamingVoiceFixture();
  let finishCancel!: (result: VoiceCancelResponse) => void;
  api.cancelWait = new Promise((resolve) => { finishCancel = resolve; });
  const insert = composer.insertPlainText.bind(composer);
  composer.insertPlainText = (...args) => {
    const result = insert(...args);
    composer.value = { ...composer.value, projectId: "project-b", text: "other draft" };
    return result;
  };
  await controller.start();
  await controller.stop();
  assert.equal(composer.value.text, "other draft");
  assert.equal(controller.sendBlocked, true);
  assert.equal(await controller.start(), false);
  finishCancel(api.cancelResponse);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(controller.sendBlocked, false);
});

test("edits inside live text are not overwritten on cancel or final review", async () => {
  for (const action of ["cancel", "stop"] as const) {
    const { composer, controller, emit } = streamingVoiceFixture();
    composer.value = { ...composer.value, text: "before after", selectionStart: 7, selectionEnd: 7 };
    await controller.start();
    emit({ phase: "transcript", text: "live" });
    composer.value = {
      ...composer.value,
      text: composer.value.text.replace("live", "lXive"),
      draftRevision: composer.value.draftRevision + 1
    };
    controller.onComposerChanged();
    if (action === "cancel") await controller.cancel();
    else await controller.stop();
    assert.equal(composer.value.text, "before lXive after");
    if (action === "stop") assert.equal(controller.state.phase, "review");
  }
});

test("no speech, errors, and the composer limit remove safe live text", async () => {
  for (const outcome of ["no-speech", "error", "limit"] as const) {
    const { api, composer, controller, emit } = streamingVoiceFixture();
    composer.value = {
      ...composer.value,
      text: outcome === "limit" ? "a".repeat(11_995) : "draft",
      selectionStart: outcome === "limit" ? 11_995 : 5,
      selectionEnd: outcome === "limit" ? 11_995 : 5
    };
    const original = composer.value.text;
    await controller.start();
    emit({ phase: "transcript", text: "hi" });
    if (outcome === "error") {
      emit({ phase: "error", code: "network", message: "Connection failed." });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(controller.state.error, "network");
    } else {
      api.finishResponse = outcome === "no-speech"
        ? { ...api.finishResponse, kind: "no-speech" }
        : { ...api.finishResponse, kind: "transcript", text: "too many words" };
      await controller.stop();
      assert.equal(controller.state.phase, outcome === "limit" ? "review" : "idle");
    }
    assert.equal(composer.value.text, original);
  }
});

test("cancel waits for IME composition to end before restoring live text", async () => {
  const { composer, controller, emit } = streamingVoiceFixture();
  await controller.start();
  emit({ phase: "transcript", text: "live" });
  composer.value = { ...composer.value, composing: true };
  await controller.cancel();
  assert.equal(composer.value.text, "draft live");
  assert.equal(controller.sendBlocked, true);
  composer.value = { ...composer.value, composing: false };
  controller.onComposerChanged();
  assert.equal(composer.value.text, "draft");
  assert.equal(controller.sendBlocked, false);
});

test("controller defaults model downloads off and passes an explicit permission", async () => {
  const api = new FakeVoiceApi();
  const controller = new LocalVoiceController(api, new FakeCapture(), new FakeComposer());
  assert.equal(await controller.start(), true);
  assert.equal(api.startRequests.at(-1)?.allowDownload, false);
  await controller.cancel();
  assert.equal(await controller.start(undefined, true), true);
  assert.equal(api.startRequests.at(-1)?.allowDownload, true);
  await controller.cancel();
});

test("a model download reports early progress and completes without microphone capture", async () => {
  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  let resolveStart!: (response: VoiceStartResponse) => void;
  api.startWait = new Promise((resolve) => { resolveStart = resolve; });
  api.finishResponse = {
    schemaVersion: 1, kind: "no-speech",
    jobId: "00000000-0000-4000-8000-000000000001", generation: 1
  };
  const finishRequests: VoiceFinishInputRequest[] = [];
  const finish = api.finishDictationInput.bind(api);
  api.finishDictationInput = async (request) => {
    finishRequests.push(request);
    return finish(request);
  };
  const capture = new FakeCapture();
  const composer = new FakeComposer();
  composer.value = { ...composer.value, composing: true };
  const controller = new LocalVoiceController(api, capture, composer);
  const identity = {
    schemaVersion: 1 as const, jobId: "00000000-0000-4000-8000-000000000001", generation: 1
  };

  const starting = controller.downloadModel();
  assert.equal(api.startRequests[0]?.allowDownload, true);
  assert.equal(api.startRequests[0]?.downloadOnly, true);
  assert.equal(api.startRequests[0]?.projectId, undefined);
  assert.equal(api.startRequests[0]?.editionIds, undefined);
  assert.deepEqual(capture.startOrder, []);
  update({ ...identity, phase: "downloading", progress: 42 });
  resolveStart(api.startResponse);
  assert.equal(await starting, true);
  assert.equal(controller.state.preparation, "downloading");
  assert.equal(controller.state.progress, 42);
  update({ ...identity, phase: "ready" });
  update({ ...identity, phase: "ready" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(finishRequests, [{
    ...identity, chunkCount: 0, totalPcmBytes: 0
  }]);
  assert.equal(controller.state.phase, "idle");
  assert.equal(controller.state.modelDownloaded, true);
  assert.equal(controller.sendBlocked, false);
  assert.deepEqual(composer.inserted, []);
  assert.deepEqual(api.calls, ["start", "finish"]);
});

test("a model download needs no selected edition and stops on a context change", async () => {
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (_listener: (event: VoiceDictationChangedEvent) => void) => () => {}
  });
  const composer = new FakeComposer();
  composer.value = { ...composer.value, editionIds: [] };
  const controller = new LocalVoiceController(api, new FakeCapture(), composer);
  assert.equal(await controller.downloadModel(), true);
  assert.equal(api.startRequests[0]?.projectId, undefined);
  assert.equal(api.startRequests[0]?.editionIds, undefined);
  composer.value = { ...composer.value, editionIds: ["edition-a"] };
  await controller.onTargetChanged();
  assert.equal(controller.state.phase, "cancelled");
  assert.equal(api.cancelRequests.length, 1);
});

test("cancelling a pending model download cancels the late worker exactly once", async () => {
  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  let resolveStart!: (response: VoiceStartResponse) => void;
  api.startWait = new Promise((resolve) => { resolveStart = resolve; });
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, new FakeComposer());
  const starting = controller.downloadModel();
  const cancelling = controller.cancel();
  const repeatedCancel = controller.cancel();
  resolveStart(api.startResponse);
  assert.equal(await starting, false);
  await Promise.all([cancelling, repeatedCancel]);
  update({
    schemaVersion: 1, jobId: "00000000-0000-4000-8000-000000000001", generation: 1,
    phase: "downloading", progress: 80
  });
  assert.equal(controller.state.phase, "cancelled");
  assert.equal(api.cancelRequests.length, 1);
  assert.deepEqual(api.calls, ["start", "cancel"]);
  assert.deepEqual(capture.startOrder, []);
});

test("a cancelled download ignores a late completion and requires progress events", async () => {
  const unavailableApi = new FakeVoiceApi();
  const unavailable = new LocalVoiceController(unavailableApi, new FakeCapture(), new FakeComposer());
  assert.equal(await unavailable.downloadModel(), false);
  assert.equal(unavailable.state.error, "not-ready");
  assert.deepEqual(unavailableApi.calls, []);

  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  let resolveFinish!: (response: VoiceTerminalResponse) => void;
  api.finishDictationInput = async () => {
    api.calls.push("finish");
    return new Promise((resolve) => { resolveFinish = resolve; });
  };
  const controller = new LocalVoiceController(api, new FakeCapture(), new FakeComposer());
  assert.equal(await controller.downloadModel(), true);
  update({
    schemaVersion: 1, jobId: "00000000-0000-4000-8000-000000000001", generation: 1, phase: "ready"
  });
  await controller.cancel();
  resolveFinish({
    schemaVersion: 1, kind: "no-speech",
    jobId: "00000000-0000-4000-8000-000000000001", generation: 1
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(controller.state.phase, "cancelled");
  assert.equal(controller.state.modelDownloaded, undefined);
  assert.deepEqual(api.calls, ["start", "finish", "cancel"]);
});

test("cancelling after the model finishes does not report a cleanup failure", async () => {
  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  let resolveFinish!: (response: VoiceTerminalResponse) => void;
  api.finishDictationInput = async () => new Promise((resolve) => { resolveFinish = resolve; });
  api.cancelWait = Promise.resolve({
    schemaVersion: 1, kind: "error", jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1, code: "stale-job"
  });
  const controller = new LocalVoiceController(api, new FakeCapture(), new FakeComposer());
  assert.equal(await controller.downloadModel(), true);
  update({
    schemaVersion: 1, jobId: "00000000-0000-4000-8000-000000000001", generation: 1, phase: "ready"
  });
  const cancelling = controller.cancel();
  resolveFinish({
    schemaVersion: 1, kind: "no-speech",
    jobId: "00000000-0000-4000-8000-000000000001", generation: 1
  });
  await cancelling;
  assert.equal(controller.state.modelDownloaded, true);
  assert.equal(controller.sendBlocked, false);
});

test("a download error that finishes before cancellation stays actionable", async () => {
  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  let resolveFinish!: (response: VoiceTerminalResponse) => void;
  api.finishDictationInput = async () => new Promise((resolve) => { resolveFinish = resolve; });
  api.cancelWait = Promise.resolve({
    schemaVersion: 1, kind: "error", jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1, code: "stale-job"
  });
  const controller = new LocalVoiceController(api, new FakeCapture(), new FakeComposer());
  assert.equal(await controller.downloadModel(), true);
  const identity = {
    schemaVersion: 1 as const, jobId: "00000000-0000-4000-8000-000000000001", generation: 1
  };
  update({ ...identity, phase: "ready" });
  update({ ...identity, phase: "error", code: "network", message: "Connection failed." });
  resolveFinish({ ...identity, kind: "error", code: "network" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(controller.state.error, "network");
  assert.equal(controller.state.detail, "Connection failed.");
  assert.equal(controller.sendBlocked, false);
});

test("controller starts dictation without project or edition IDs", async () => {
  const api = new FakeVoiceApi();
  const composer = new FakeComposer();
  composer.value = { ...composer.value, projectId: null, editionIds: [] };
  const controller = new LocalVoiceController(api, new FakeCapture(), composer);

  assert.equal(await controller.start(), true);
  assert.deepEqual(api.startRequests.at(-1), {
    schemaVersion: 1,
    draftRevision: composer.value.draftRevision,
    selectionRevision: composer.value.selectionRevision,
    allowDownload: false
  });
  await controller.cancel();
});

test("permission denial and cancellation before permission never start the worker", async () => {
  const api = new FakeVoiceApi();
  const denied = new LocalVoiceController(api, {
    start: async () => { throw new VoiceCaptureError("permission-denied"); }
  }, new FakeComposer());
  assert.equal(await denied.start(), false);
  assert.equal(denied.state.error, "permission-denied");
  assert.deepEqual(api.calls, []);

  let resolveCapture!: (session: VoiceCaptureSession) => void;
  let releases = 0;
  const pendingCapture = new Promise<VoiceCaptureSession>((resolve) => { resolveCapture = resolve; });
  const controller = new LocalVoiceController(api, { start: () => pendingCapture }, new FakeComposer());
  const starting = controller.start();
  const cancelling = controller.cancel();
  resolveCapture({
    stopAndRelease: async () => {},
    cancelAndRelease: async () => { releases++; }
  });
  assert.equal(await starting, false);
  await cancelling;
  assert.equal(releases, 1);
  assert.equal(controller.state.phase, "cancelled");
  assert.deepEqual(api.calls, []);
});

test("streaming progress, errors and late events preserve the draft and release capture", async () => {
  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, composer);
  assert.equal(await controller.start(), true);
  const identity = { schemaVersion: 1 as const, jobId: "00000000-0000-4000-8000-000000000001", generation: 1 };
  update({ ...identity, phase: "downloading", progress: 42 });
  assert.equal(controller.state.phase, "preparing");
  assert.equal(controller.state.progress, 42);
  update({ ...identity, phase: "error", code: "network", message: "Connection failed." });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(controller.state.error, "network");
  assert.equal(controller.state.detail, "Connection failed.");
  assert.equal(capture.cancelled, 1);
  assert.deepEqual(composer.inserted, []);
  update({ ...identity, phase: "ready" });
  update({ ...identity, phase: "transcript", text: "late" });
  assert.equal(controller.state.error, "network");
  assert.deepEqual(composer.inserted, []);
});

test("a capture finish command stops recording and transcribes the captured audio", async () => {
  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, composer);

  assert.equal(await controller.start(), true);
  await capture.onPcm?.(pcm(320));
  update({
    schemaVersion: 1,
    jobId: api.startResponse.kind === "started" ? api.startResponse.jobId : "",
    generation: 1,
    phase: "ready",
    captureCommand: "finish"
  });

  assert.equal(controller.state.phase, "transcribing");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(api.calls, ["start", "append", "finish"]);
  assert.equal(capture.stopped, 1);
  assert.deepEqual(composer.inserted, [{ text: " Hello", start: 5, end: 5 }]);
  assert.equal(composer.value.text, "draft Hello");
  assert.equal(controller.state.phase, "idle");
});

test("a worker error and concurrent cancellation share one cleanup", async () => {
  let update!: (event: VoiceDictationChangedEvent) => void;
  const api = Object.assign(new FakeVoiceApi(), {
    onDictationChanged: (listener: (event: VoiceDictationChangedEvent) => void) => {
      update = listener;
      return () => {};
    }
  });
  let finishCancel!: (result: VoiceCancelResponse) => void;
  api.cancelWait = new Promise((resolve) => { finishCancel = resolve; });
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, new FakeComposer());
  assert.equal(await controller.start(), true);
  update({
    schemaVersion: 1, jobId: api.startResponse.kind === "started" ? api.startResponse.jobId : "",
    generation: 1, phase: "error", code: "network", message: "Connection failed."
  });
  const cancelling = controller.cancel();
  assert.equal(api.cancelRequests.length, 1);
  assert.equal(capture.cancelled, 1);
  finishCancel(api.cancelResponse);
  await cancelling;
  assert.equal(controller.state.error, "network");
  assert.equal(controller.sendBlocked, false);
});

test("renderer opens capture before starting the worker and inserts into the captured selection", async () => {
  const api = new FakeVoiceApi();
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, composer);

  assert.equal(await controller.start(), true);
  assert.deepEqual(api.calls, ["start"]);
  assert.deepEqual(capture.startOrder, ["capture"]);
  assert.equal(controller.sendBlocked, true);
  await capture.onPcm?.(pcm(320));
  assert.deepEqual(api.calls, ["start", "append"]);
  const result = await controller.stop();
  assert.equal(result?.kind, "transcript");
  assert.equal(capture.stopped, 1);
  assert.deepEqual(composer.inserted, [{ text: " Hello", start: 5, end: 5 }]);
  assert.equal(composer.value.text, "draft Hello");
  assert.equal(composer.focused, 1);
  assert.equal(controller.sendBlocked, false);
  assert.deepEqual(api.calls, ["start", "append", "finish"]);
});

test("renderer holds changed drafts for explicit review and uses the current selection on Insert", async () => {
  const api = new FakeVoiceApi();
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, composer);
  assert.equal(await controller.start(), true);

  composer.value = {
    ...composer.value,
    text: "new draft",
    draftRevision: composer.value.draftRevision + 1,
    selectionStart: 0,
    selectionEnd: 3
  };
  await capture.onPcm?.(pcm(320));
  await controller.stop();
  assert.equal(controller.state.phase, "review");
  assert.equal(composer.inserted.length, 0);

  composer.value = {
    ...composer.value,
    selectionStart: 4,
    selectionEnd: 9
  };
  assert.equal(controller.insertTranscript(), true);
  assert.deepEqual(composer.inserted, [{ text: "Hello", start: 4, end: 9 }]);
  assert.equal(controller.state.phase, "idle");
});

test("renderer discards review on target change and does not send an uninserted transcript", async () => {
  const api = new FakeVoiceApi();
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, composer);
  await controller.start();
  composer.value = { ...composer.value, selectionRevision: 2 };
  await capture.onPcm?.(pcm(320));
  await controller.stop();
  assert.equal(controller.state.phase, "review");

  composer.value = { ...composer.value, projectId: "project-b" };
  controller.onTargetChanged();
  assert.equal(controller.state.phase, "idle");
  assert.equal(controller.beforeSend(), true);
  assert.equal(composer.inserted.length, 0);
});

test("target changes do not retry an unconfirmed cleanup on every render", async () => {
  const api = new FakeVoiceApi();
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, composer);
  assert.equal(await controller.start(), true);
  api.cancelWait = Promise.resolve({
    schemaVersion: 1,
    kind: "error",
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1,
    code: "cleanup-failed"
  });
  composer.value = { ...composer.value, projectId: "project-b" };
  await controller.onTargetChanged();
  await controller.onTargetChanged();
  assert.equal(controller.state.error, "cleanup-failed");
  assert.equal(controller.sendBlocked, true);
  assert.equal(api.calls.filter((call) => call === "cancel").length, 1);
});

test("target changes during a pending worker start cancel the late job and release capture", async () => {
  const api = new FakeVoiceApi();
  let resolveStart!: (response: VoiceStartResponse) => void;
  api.startWait = new Promise((resolve) => { resolveStart = resolve; });
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, composer);

  const starting = controller.start();
  await Promise.resolve();
  composer.value = { ...composer.value, projectId: "project-b" };
  const targetChange = controller.onTargetChanged();
  resolveStart(api.startResponse);

  assert.equal(await starting, false);
  await targetChange;
  assert.deepEqual(api.cancelRequests, [{
    schemaVersion: 1,
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1
  }]);
  assert.deepEqual(capture.startOrder, ["capture"]);
  assert.equal(capture.cancelled, 1);
  assert.deepEqual(composer.inserted, []);
  assert.equal(controller.state.phase, "cancelled");
});

test("failed late-start cancellation retains the same job for explicit cleanup retry", async () => {
  const api = new FakeVoiceApi();
  let resolveStart!: (response: VoiceStartResponse) => void;
  api.startWait = new Promise((resolve) => { resolveStart = resolve; });
  api.cancelWait = Promise.resolve({
    schemaVersion: 1,
    kind: "error",
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1,
    code: "cleanup-failed"
  });
  const capture = new FakeCapture();
  const controller = new LocalVoiceController(api, capture, new FakeComposer());

  const starting = controller.start();
  await Promise.resolve();
  const cancelling = controller.cancel();
  resolveStart(api.startResponse);
  assert.equal(await starting, false);
  await cancelling;

  assert.equal(controller.state.error, "cleanup-failed");
  assert.equal(controller.sendBlocked, true);
  assert.deepEqual(capture.startOrder, ["capture"]);
  assert.equal(capture.cancelled, 1);
  api.cancelWait = null;
  assert.equal(await controller.retryCleanup(), true);
  const expectedCancel = {
    schemaVersion: 1 as const,
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1
  };
  assert.deepEqual(api.cancelRequests, [expectedCancel, expectedCancel]);
  assert.equal(controller.state.phase, "cancelled");
  assert.equal(controller.sendBlocked, false);
});

test("capture cleanup retries a failed release and stays blocked until both sides confirm", async () => {
  const api = new FakeVoiceApi();
  let resolveCancel!: (result: VoiceCancelResponse) => void;
  api.cancelWait = new Promise((resolve) => { resolveCancel = resolve; });
  const capture = new FakeCapture();
  capture.cancelFailuresRemaining = 1;
  const controller = new LocalVoiceController(api, capture, new FakeComposer());
  assert.equal(await controller.start(), true);

  const cancelling = controller.cancel();
  assert.equal(capture.cancelled, 1);
  assert.equal(controller.sendBlocked, true);
  resolveCancel({
    schemaVersion: 1,
    kind: "cancelled",
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1
  });
  await cancelling;
  assert.equal(controller.state.error, "cleanup-failed");
  assert.equal(controller.sendBlocked, true);

  api.cancelWait = null;
  assert.equal(await controller.retryCleanup(), true);
  assert.equal(capture.cancelled, 2);
  assert.equal(controller.state.phase, "cancelled");
  assert.equal(controller.sendBlocked, false);
});

test("controller retries a real capture graph close after the first confirmation fails", async () => {
  const api = new FakeVoiceApi();
  let resolveCancel!: (result: VoiceCancelResponse) => void;
  api.cancelWait = new Promise((resolve) => { resolveCancel = resolve; });
  const platform = new FakeVoiceCapturePlatform();
  platform.context.closeFailuresRemaining = 1;
  const controller = new LocalVoiceController(
    api,
    new BrowserVoiceCaptureProvider(platform),
    new FakeComposer()
  );
  assert.equal(await controller.start(), true);

  const firstCancel = controller.cancel();
  assert.equal(platform.context.closeCount, 1);
  assert.equal(controller.sendBlocked, true);
  resolveCancel({
    schemaVersion: 1,
    kind: "cancelled",
    jobId: "00000000-0000-4000-8000-000000000001",
    generation: 1
  });
  await firstCancel;
  assert.equal(controller.state.error, "cleanup-failed");
  assert.equal(controller.sendBlocked, true);
  assert.equal(platform.context.closeCount, 1);

  api.cancelWait = null;
  assert.equal(await controller.retryCleanup(), true);
  assert.equal(platform.context.closeCount, 2);
  assert.equal(controller.state.phase, "cancelled");
  assert.equal(controller.sendBlocked, false);
});

test("renderer keeps Send blocked until cancellation cleanup completes", async () => {
  const api = new FakeVoiceApi();
  const composer = new FakeComposer();
  const capture = new FakeCapture();
  let resolveCancel!: (result: VoiceCancelResponse) => void;
  api.cancelWait = new Promise((resolve) => { resolveCancel = resolve; });
  const controller = new LocalVoiceController(api, capture, composer);
  await controller.start();

  const cancelling = controller.cancel();
  assert.equal(controller.state.phase, "cancelling");
  assert.equal(controller.sendBlocked, true);
  resolveCancel({
    schemaVersion: 1,
    kind: "cancelled",
    jobId: api.startResponse.kind === "started" ? api.startResponse.jobId : "",
    generation: 1
  });
  await cancelling;
  assert.equal(controller.state.phase, "cancelled");
  assert.equal(controller.sendBlocked, false);
  assert.equal(capture.cancelled, 1);
});

test("voice settings show the Foundry model and report model cache status", () => {
  const appDataDirectory = "C:\\Users\\author\\AppData\\Roaming";
  const modelCacheDirectory = getFoundryVoiceModelCacheDirectory(appDataDirectory);
  assert.equal(modelCacheDirectory, path.join(appDataDirectory, "Code", "chatDictationModels"));
  const status = getFoundryVoiceSetupStatus(modelCacheDirectory, true, true);
  const field = () => ({ textContent: "" }) as HTMLElement;
  const list = () => ({
    children: [] as Array<{ textContent: string }>,
    replaceChildren(...children: Array<{ textContent: string }>) { this.children = children; }
  });
  const licenseNotes = list();
  const elements = {
    status: field(), engine: field(), model: field(), verification: field(), policy: field(),
    destination: field(), licenseNotes: licenseNotes as unknown as HTMLElement
  };
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true, value: { createElement: () => ({ textContent: "" }) }
  });
  try {
    renderVoiceSetupStatus(status, elements);
    assert.equal(elements.status.textContent, "Local dictation is available.");
    assert.equal(status.modelInstalled, true);
    assert.match(elements.engine.textContent!, /Foundry Local 2\.2\.1/);
    assert.match(elements.model.textContent!, /nemotron-3\.5-asr-streaming-0\.6b/);
    assert.equal(elements.verification.textContent, status.description);
    assert.match(elements.policy.textContent!, /does not send the message/);
    assert.equal(elements.destination.textContent, `Voice files: ${modelCacheDirectory}`);
    assert.deepEqual(licenseNotes.children.map((item) => item.textContent), status.licenseNotes);
    renderVoiceSetupStatus({ ...status, available: false }, elements);
    assert.equal(elements.status.textContent, "Local dictation is not available on this device.");
    renderVoiceSetupLoadError(elements);
    assert.equal(elements.status.textContent, "Could not check local dictation.");
    assert.equal(elements.engine.textContent, "");
    assert.deepEqual(licenseNotes.children, []);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }

  status.licenseNotes.push("test-only mutation");
  assert.equal(getFoundryVoiceSetupStatus(modelCacheDirectory, true).licenseNotes.includes("test-only mutation"), false);
});
