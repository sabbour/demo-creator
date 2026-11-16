import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { voiceLimits, type VoiceDictationChangedEvent } from "../src/shared/voice.js";
import { FoundryVoiceAdapter } from "../src/main/voice-foundry-adapter.js";
import {
  VoiceProcessCleanupError,
  type SupervisedVoiceProcess,
  type VoiceProcessSupervisor
} from "../src/main/voice-process-adapter.js";
import {
  isVoiceProcessSpecEligible,
  terminateAndWaitForLaunchFailure
} from "../src/main/voice-process-supervisor.js";
import {
  FoundryModelRuntime,
  FoundryTranscription,
  classifyError,
  foundryDictationModel,
  isWorkerEntryPoint,
  watchModelFiles,
  type FoundryWorkerEvent
} from "../src/main/voice-foundry-worker.mjs";

function fakeRuntime(options: { cached: boolean; cachedVariant?: boolean; pauseLoad?: boolean; allowDownload?: boolean }) {
  const calls: string[] = [];
  const audio: number[] = [];
  const appends: Uint8Array[] = [];
  let cached = options.cached;
  let loaded = false;
  let releaseLoad!: () => void;
  const load = new Promise<void>((resolve) => { releaseLoad = resolve; });
  let releaseStream!: () => void;
  const stopped = new Promise<void>((resolve) => { releaseStream = resolve; });
  const session = {
    settings: { sampleRate: 0, channels: 0, bitsPerSample: 0 },
    start: async () => { calls.push("start"); },
    append: async (pcm: Uint8Array) => {
      audio.push(pcm[0]!);
      appends.push(Uint8Array.from(pcm));
    },
    stop: async () => { calls.push("stop"); releaseStream(); },
    dispose: async () => { calls.push("dispose-session"); },
    async *getStream() {
      yield { is_final: false, content: [{ text: "<en-US>Hel" }] };
      yield { is_final: false, content: [{ text: "lo" }] };
      yield { is_final: true, start_time: 0, end_time: 1, content: [{ text: "Hello" }] };
      yield { is_final: false, content: [{ text: " wor" }] };
      yield { is_final: true, start_time: 1, end_time: 2, content: [{ text: "world" }] };
      yield { is_final: true, start_time: 1, end_time: 2, content: [{ text: "world!" }] };
      await stopped;
    }
  };
  const model = {
    get isCached() { return cached; },
    isLoaded: async () => loaded,
    path: path.join(process.cwd(), "fake-model"),
    variants: options.cachedVariant ? [{ isCached: true }] : [],
    selectVariant: () => { calls.push("select-cached"); cached = true; },
    download: async (progress: (value: number) => void) => {
      calls.push("download");
      for (const value of [5, 50, 100]) progress(value);
      cached = true;
    },
    load: async () => { calls.push("load"); if (options.pauseLoad) await load; loaded = true; },
    createAudioClient: () => ({ createLiveTranscriptionSession: () => session })
  };
  const manager = {
    catalog: { getModel: async (name: string) => { assert.equal(name, foundryDictationModel); return model; } },
    dispose: () => { calls.push("dispose-manager"); }
  };
  const runtime = new FoundryModelRuntime(async () => manager as never, () => undefined, () => []);
  const events: FoundryWorkerEvent[] = [];
  const worker = new FoundryTranscription(
    runtime,
    (event) => events.push(event),
    options.allowDownload
  );
  return { worker, runtime, calls, audio, appends, events, session, releaseLoad, model };
}

test("the model runtime uses the default model file watcher", () => {
  assert.doesNotThrow(() => new FoundryModelRuntime(async () => ({}) as never));
});

test("the model file watcher ignores access-time updates and reports real changes", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "voice-watch-"));
  const modelPath = path.join(root, "model");
  mkdirSync(modelPath);
  const file = path.join(modelPath, "silero_vad.onnx");
  writeFileSync(file, "model");
  writeFileSync(path.join(root, "sibling.json"), "{}");
  const mtime = new Date(Date.now() - 60_000);
  utimesSync(file, mtime, mtime);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
  let changes = 0;
  const watchers = watchModelFiles(modelPath, () => { changes += 1; });
  try {
    utimesSync(file, new Date(), mtime);
    utimesSync(path.join(root, "sibling.json"), new Date(Date.now() + 60_000), new Date());
    await settle();
    assert.equal(changes, 0);
    writeFileSync(file, "changed model");
    await settle();
    assert.ok(changes > 0);
  } finally {
    for (const watcher of watchers) watcher.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("worker entry check resolves a junction path to the real worker path", () => {
  const realPath = "Q:\\app\\dist\\main\\voice-foundry-worker.mjs";
  const junctionPath = "C:\\Users\\user\\.copilot\\dist\\main\\voice-foundry-worker.mjs";
  assert.equal(isWorkerEntryPoint(pathToFileURL(realPath).href, junctionPath, (value) =>
    value === junctionPath ? realPath : value), true);
  assert.equal(isWorkerEntryPoint(pathToFileURL(realPath).href, undefined), false);
});

test("a cache miss downloads with progress and drains buffered audio in order", async () => {
  const { worker, runtime, calls, audio, events, session, releaseLoad } = fakeRuntime({
    cached: false,
    allowDownload: true,
    pauseLoad: true
  });
  const starting = worker.start();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["download", "load"]);
  worker.append(new Uint8Array([1, 0]));
  worker.append(new Uint8Array([2, 0]));
  releaseLoad();
  await starting;
  assert.equal(await worker.finish(), "Hello world!");
  assert.deepEqual(audio, [1, 2]);
  assert.deepEqual(session.settings, { sampleRate: 16_000, channels: 1, bitsPerSample: 16 });
  assert.deepEqual(events.filter((event) => event.type === "downloading").map((event) =>
    event.type === "downloading" ? event.progress : -1), [0, 5, 50, 100]);
  const installed = events.findIndex((event) => event.type === "model-status" && event.modelInstalled);
  assert.equal(events[installed + 1]?.type, "loading");
  assert.ok(events.some((event) => event.type === "ready"));
  assert.deepEqual(calls, ["download", "load", "start", "stop", "dispose-session"]);
  await runtime.dispose();
  assert.equal(calls.at(-1), "dispose-manager");
});

test("a cached variant loads without a model download", async () => {
  const { worker, runtime, calls, events } = fakeRuntime({ cached: false, cachedVariant: true });
  await worker.start();
  await worker.finish();
  assert.deepEqual(calls.slice(0, 3), ["select-cached", "load", "start"]);
  assert.equal(events.some((event) => event.type === "downloading"), false);
  await runtime.dispose();
});

test("the model stays loaded across fresh sessions with isolated audio and transcripts", async () => {
  let loaded = false;
  let managerCount = 0;
  let sessionCount = 0;
  const sessionAudio: number[][] = [];
  const model = {
    isCached: true,
    isLoaded: async () => loaded,
    path: path.join(process.cwd(), "fake-model"),
    variants: [],
    selectVariant: () => undefined,
    download: async () => undefined,
    load: async () => { loaded = true; },
    createAudioClient: () => ({
      createLiveTranscriptionSession: () => {
        const audio: number[] = [];
        sessionAudio.push(audio);
        const transcript = sessionCount++ === 0 ? "First recording" : "Second recording";
        let release!: () => void;
        const stopped = new Promise<void>((resolve) => { release = resolve; });
        return {
          settings: { sampleRate: 0, channels: 0, bitsPerSample: 0 },
          start: async () => undefined,
          append: async (pcm: Uint8Array) => { audio.push(pcm[0]!); },
          stop: async () => release(),
          dispose: async () => undefined,
          async *getStream() {
            await stopped;
            yield { is_final: true, start_time: 0, end_time: 1, content: [{ text: transcript }] };
          }
        };
      }
    })
  };
  const runtime = new FoundryModelRuntime(async () => {
    managerCount += 1;
    return {
      catalog: { getModel: async () => model },
      dispose: () => undefined
    } as never;
  }, () => undefined, () => []);
  const record = async (value: number) => {
    const transcription = new FoundryTranscription(runtime, () => undefined);
    await transcription.start();
    transcription.append(new Uint8Array([value, 0]));
    return transcription.finish();
  };

  assert.equal(await record(1), "First recording");
  assert.equal(await model.isLoaded(), true);
  assert.equal(await record(2), "Second recording");
  assert.equal(await model.isLoaded(), true);
  assert.equal(managerCount, 1);
  assert.deepEqual(sessionAudio, [[1], [2]]);
  await runtime.dispose();
});

test("a cache miss fails without downloading unless the request allows it", async () => {
  const { worker, runtime, calls, events } = fakeRuntime({ cached: false });
  await assert.rejects(worker.start(), /Speech model not found/);
  assert.deepEqual(calls, []);
  assert.equal(events.some((event) => event.type === "downloading"), false);
  assert.equal(classifyError("Speech model not found."), "model-not-found");
  await runtime.dispose();
});

test("a full renderer chunk is appended as ordered 100 ms frames", async () => {
  const { worker, appends } = fakeRuntime({ cached: true });
  await worker.start();
  const input = Uint8Array.from({ length: 65_536 }, (_, index) => index % 256);
  worker.append(input);
  assert.equal(await worker.finish(), "Hello world!");
  assert.equal(appends.length, 21);
  assert.ok(appends.every((frame) => frame.byteLength > 0 && frame.byteLength <= 3_200));
  const output = new Uint8Array(input.byteLength);
  let offset = 0;
  for (const frame of appends) {
    output.set(frame, offset);
    offset += frame.byteLength;
  }
  assert.equal(offset, input.byteLength);
  assert.deepEqual(output, input);
});

test("a silent pause does not stop an active transcription", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { worker, events } = fakeRuntime({ cached: true });
  await worker.start();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(events.filter((event) => event.type === "transcript").length, 6);
  t.mock.timers.tick(61_000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(events.some((event) => event.type === "error"), false);
  assert.equal(await worker.finish(), "Hello world!");
});

test("download failures remain errors rather than successful transcripts", async () => {
  const { worker, runtime, model } = fakeRuntime({ cached: false, allowDownload: true });
  model.download = async () => { throw new Error("Network connection failed"); };
  await assert.rejects(worker.start(), /Network connection failed/);
  assert.equal(classifyError("Network connection failed"), "network");
  assert.equal(classifyError("No space left on disk"), "disk");
  assert.equal(classifyError("Model not found"), "model-not-found");
  await runtime.dispose();
});

function fakeSupervisedWorker(options: {
  autoReady?: boolean;
  autoFinish?: boolean;
  pendingLaunch?: boolean;
} = {}) {
  const paths = {
    executablePath: process.execPath,
    workerPath: path.join(process.cwd(), "voice-foundry-worker.mjs"),
    dataDirectory: process.cwd(),
    modelCacheDirectory: path.join(process.cwd(), "test")
  };
  let markLaunched!: () => void;
  const launched = new Promise<void>((resolve) => { markLaunched = resolve; });
  let markLaunchAttempted!: () => void;
  const launchAttempted = new Promise<void>((resolve) => { markLaunchAttempted = resolve; });
  const children: Array<{
    stdin: PassThrough;
    stdout: PassThrough;
    stderr: PassThrough;
    spec: import("../src/main/voice-process-adapter.js").VoiceProcessSpec;
    complete(code: number, output?: string): void;
    terminated: () => number;
  }> = [];
  const requests: Array<Record<string, unknown>> = [];
  let transcriptNumber = 0;
  const supervisor: VoiceProcessSupervisor = {
    verified: true,
    launch: async (value) => {
      markLaunchAttempted();
      if (options.pendingLaunch) return new Promise<SupervisedVoiceProcess>(() => {});
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      let resolveExit!: (code: number) => void;
      const exit = new Promise<number>((resolve) => { resolveExit = resolve; });
      let terminated = 0;
      const child: SupervisedVoiceProcess = {
        stdin,
        stdout,
        stderr,
        processTreeExitCode: exit,
        resourceViolation: exit.then(() => false),
        terminate: () => {
          if (terminated++) return;
          stdin.end();
          stdout.end();
          stderr.end();
          resolveExit(1);
        },
        waitForExit: async () => { await exit; return true; }
      };
      const state = {
        stdin, stdout, stderr, spec: value,
        complete: (code: number, output = "") => {
          if (output) stdout.write(output);
          stdin.end();
          stdout.end();
          stderr.end();
          resolveExit(code);
        },
        terminated: () => terminated
      };
      children.push(state);
      stdin.on("data", (chunk: Buffer) => {
        for (const line of chunk.toString().split("\n").filter(Boolean)) {
          const request = JSON.parse(line) as Record<string, unknown>;
          requests.push(request);
          if (request.type === "shutdown") {
            state.complete(0);
          } else if (request.type === "start" && options.autoReady) {
            const identity = { jobId: request.jobId, generation: request.generation };
            stdout.write(`${JSON.stringify({ type: "loading", ...identity })}\n`);
            stdout.write(`${JSON.stringify({ type: "model-status", modelInstalled: true, ...identity })}\n`);
            stdout.write(`${JSON.stringify({ type: "ready", ...identity })}\n`);
          } else if (request.type === "audio") {
            stdout.write(`${JSON.stringify({
              type: "audio-ack",
              jobId: request.jobId,
              generation: request.generation,
              sequence: request.sequence
            })}\n`);
          } else if (request.type === "finish" && options.autoFinish) {
            const identity = { jobId: request.jobId, generation: request.generation };
            const text = ++transcriptNumber === 1 ? "First recording" : "Second recording";
            stdout.write(`${JSON.stringify({ type: "result", text, ...identity })}\n`);
          }
        }
      });
      markLaunched();
      return child;
    }
  };
  const adapter = new FoundryVoiceAdapter(paths, supervisor);
  const updates: Array<Omit<VoiceDictationChangedEvent, "schemaVersion" | "jobId" | "generation">> = [];
  return {
    adapter,
    stdout: () => children.at(-1)?.stdout,
    stdin: () => children.at(-1)?.stdin,
    updates,
    launched,
    launchAttempted,
    spec: () => children.at(-1)?.spec,
    paths,
    requests,
    complete: (code: number, output = "") => children.at(-1)?.complete(code, output),
    terminationCount: () => children.reduce((total, child) => total + child.terminated(), 0),
    launchCount: () => children.length,
    start: (allowDownload = false, jobId = "job-1", generation = 1) =>
      adapter.startStream((update) => updates.push(update), allowDownload, jobId, generation)
  };
}

const requiresWindows = { skip: process.platform !== "win32" || process.arch !== "x64" };

test("cancel does not confirm cleanup when worker launch stays pending", requiresWindows, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runtime = fakeSupervisedWorker({ pendingLaunch: true });
  const execution = runtime.start();
  await runtime.launchAttempted;

  const cancellation = execution.cancelAndWait();
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(voiceLimits.cleanupDeadlineMs);

  assert.equal(await cancellation, false);
  assert.deepEqual(await execution.result, {
    kind: "error", code: "cleanup-failed", cleanupConfirmed: false
  });
});

test("failed launch cleanup waits for the helper exit event", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let close!: (value: { code: number | null }) => void;
  const closed = new Promise<{ code: number | null }>((resolve) => { close = resolve; });
  let terminated = false;
  let cleanupSettled = false;
  const cleanup = terminateAndWaitForLaunchFailure(() => { terminated = true; }, closed)
    .then(() => { cleanupSettled = true; });

  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(terminated, true);
  assert.equal(cleanupSettled, false);
  close({ code: 0 });
  await cleanup;

  const timedOut = terminateAndWaitForLaunchFailure(
    () => undefined,
    new Promise<{ code: number | null }>(() => {})
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(voiceLimits.cleanupDeadlineMs);
  await assert.rejects(timedOut, VoiceProcessCleanupError);
});

test("a blocked model lookup ends with a timeout and stops the worker", requiresWindows, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runtime = fakeSupervisedWorker();
  const execution = runtime.start();
  await runtime.launched;
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(voiceLimits.processDeadlineMs);
  assert.deepEqual(runtime.updates, [{
    phase: "error", code: "timeout", message: "Loading the speech model timed out."
  }]);
  assert.equal(runtime.terminationCount(), 1);
  assert.deepEqual(await execution.result, { kind: "error", code: "timeout", cleanupConfirmed: true });
});

test("downloads and active recordings are not stopped by the preparation deadline", requiresWindows, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runtime = fakeSupervisedWorker();
  const execution = runtime.start();
  await runtime.launched;
  await new Promise<void>((resolve) => setImmediate(resolve));
  runtime.stdout()!.write('{"type":"loading","jobId":"job-1","generation":1}\n{"type":"downloading","progress":12,"jobId":"job-1","generation":1}\n');
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(voiceLimits.processDeadlineMs - 1);
  runtime.stdout()!.write('{"type":"downloading","progress":50,"jobId":"job-1","generation":1}\n');
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(voiceLimits.processDeadlineMs - 1);
  runtime.stdout()!.write('{"type":"downloading","progress":99,"jobId":"job-1","generation":1}\n');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(runtime.terminationCount(), 0);
  runtime.stdout()!.write('{"type":"loading","jobId":"job-1","generation":1}\n{"type":"ready","jobId":"job-1","generation":1}\n');
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(voiceLimits.processDeadlineMs * 2);
  assert.equal(runtime.terminationCount(), 0);
  assert.equal(await execution.cancelAndWait(), true);
  t.mock.timers.tick(voiceLimits.processDeadlineMs);
  assert.equal(runtime.updates.some((event) => event.phase === "error"), false);
});

test("audio waits for model and session startup before the append deadline starts", requiresWindows, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runtime = fakeSupervisedWorker();
  const execution = runtime.start();
  await runtime.launched;
  await new Promise<void>((resolve) => setImmediate(resolve));

  let appendSettled = false;
  const append = execution.append(new Uint8Array([1, 0]), 0).then(() => { appendSettled = true; });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(runtime.requests.map((request) => request.type), ["start"]);
  t.mock.timers.tick(voiceLimits.sdkOperationDeadlineMs * 2);
  assert.equal(appendSettled, false);
  assert.equal(runtime.terminationCount(), 0);

  runtime.stdout()!.write('{"type":"ready","jobId":"job-1","generation":1}\n');
  await append;
  assert.deepEqual(runtime.requests.map((request) => request.type), ["start", "audio"]);
  assert.equal(await execution.cancelAndWait(), true);
});

test("model loading starts a new preparation deadline after download", requiresWindows, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runtime = fakeSupervisedWorker();
  const execution = runtime.start();
  await runtime.launched;
  await new Promise<void>((resolve) => setImmediate(resolve));
  runtime.stdout()!.write('{"type":"downloading","progress":100,"jobId":"job-1","generation":1}\n{"type":"model-status","modelInstalled":true,"jobId":"job-1","generation":1}\n{"type":"loading","jobId":"job-1","generation":1}\n');
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(voiceLimits.processDeadlineMs);
  assert.deepEqual(await execution.result, { kind: "error", code: "timeout", cleanupConfirmed: true });
  assert.equal(runtime.terminationCount(), 1);
  assert.equal(runtime.updates.at(-1)?.phase, "error");
});

test("a worker exit without stdout reports a distinct error", requiresWindows, async () => {
  const runtime = fakeSupervisedWorker();
  const execution = runtime.start();
  await runtime.launched;
  await new Promise<void>((resolve) => setImmediate(resolve));
  runtime.complete(0);
  assert.deepEqual(await execution.result, { kind: "error", code: "engine-failed", cleanupConfirmed: true });
  assert.equal(runtime.updates.at(-1)?.message, "The local speech process exited without output.");
});

test("a write EOF on worker input fails the job instead of throwing", requiresWindows, async () => {
  const runtime = fakeSupervisedWorker();
  const execution = runtime.start();
  await runtime.launched;
  await new Promise<void>((resolve) => setImmediate(resolve));
  const eof = Object.assign(new Error("write EOF"), { code: "EOF" });
  assert.doesNotThrow(() => runtime.stdin()!.emit("error", eof));
  assert.deepEqual(await execution.result, { kind: "error", code: "engine-failed", cleanupConfirmed: true });
  assert.equal(runtime.terminationCount(), 1);
  assert.deepEqual(runtime.updates.at(-1), { phase: "error", code: "engine-failed", message: "write EOF" });
});

test("the adapter passes download permission and reads model cache status", requiresWindows, async () => {
  const runtime = fakeSupervisedWorker();
  const query = runtime.adapter.modelInstalled();
  await runtime.launched;
  assert.equal(runtime.spec()?.env.DEMO_CREATOR_VOICE_MODE, "model-status");
  assert.deepEqual(runtime.spec()?.args, [
    runtime.paths.workerPath,
    runtime.paths.dataDirectory,
    runtime.paths.modelCacheDirectory
  ]);
  assert.equal(isVoiceProcessSpecEligible(runtime.spec()!, runtime.paths), true);
  assert.equal(isVoiceProcessSpecEligible({
    ...runtime.spec()!,
    args: [...runtime.spec()!.args, "unexpected"]
  }, runtime.paths), false);
  runtime.complete(0, '{"type":"model-status","modelInstalled":true}\n');
  assert.equal(await query, true);

  const downloadRuntime = fakeSupervisedWorker();
  const downloadExecution = downloadRuntime.start(true);
  await downloadRuntime.launched;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(downloadRuntime.requests[0]?.allowDownload, true);
  downloadRuntime.complete(0, '{"type":"result","jobId":"job-1","generation":1,"text":""}\n');
  assert.deepEqual(await downloadExecution.result, { kind: "no-speech", cleanupConfirmed: true });
});

test("a rejected streaming start reports its error before any model progress", requiresWindows, async () => {
  const runtime = fakeSupervisedWorker();
  const first = runtime.start();
  await runtime.launched;
  try {
    const updates: Array<Omit<VoiceDictationChangedEvent, "schemaVersion" | "jobId" | "generation">> = [];
    const second = runtime.adapter.startStream((update) => updates.push(update), true, "second-job", 2);
    assert.deepEqual(await second.result, { kind: "error", code: "busy", cleanupConfirmed: true });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(updates, [{ phase: "error", code: "busy" }]);
  } finally {
    assert.equal(await first.cancelAndWait(), true);
  }
});

test("the adapter reuses one warm worker and isolates sequential recording identities", requiresWindows, async () => {
  const runtime = fakeSupervisedWorker({ autoReady: true, autoFinish: true });
  const first = runtime.start(false, "first-job", 1);
  await runtime.launched;
  await first.append(new Uint8Array([1, 0]), 0);
  await first.finish();
  assert.deepEqual(await first.result, {
    kind: "transcript", text: "First recording", cleanupConfirmed: true
  });

  const second = runtime.start(false, "second-job", 2);
  await second.append(new Uint8Array([2, 0]), 0);
  await second.finish();
  assert.deepEqual(await second.result, {
    kind: "transcript", text: "Second recording", cleanupConfirmed: true
  });
  assert.equal(runtime.launchCount(), 1);
  assert.equal(runtime.requests.filter((request) => request.type === "start").length, 2);
  assert.deepEqual(runtime.requests.filter((request) => request.type === "audio").map((request) => [
    request.jobId, request.generation, request.sequence
  ]), [["first-job", 1, 0], ["second-job", 2, 0]]);
  assert.equal(await runtime.adapter.modelInstalled(), true);
  assert.equal(await runtime.adapter.shutdown(), true);
});

test("model installation retires the idle worker before releasing the cache lock", requiresWindows, async () => {
  const runtime = fakeSupervisedWorker({ autoReady: true, autoFinish: true });
  const execution = runtime.start();
  await runtime.launched;
  await execution.finish();
  await execution.result;

  assert.equal(await runtime.adapter.prepareForModelInstall(), true);
  assert.equal(runtime.launchCount(), 1);
  runtime.adapter.finishModelInstall();
  const next = runtime.start(false, "job-2", 2);
  await next.finish();
  assert.equal(runtime.launchCount(), 2);
  assert.equal(await runtime.adapter.shutdown(), true);
});
