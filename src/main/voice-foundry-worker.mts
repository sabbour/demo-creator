import { readdirSync, realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { foundryDictationModel, voiceLimits, type VoiceErrorCode } from "../shared/voice.js";
import type {
  FoundryLocalManager,
  IModel,
  LiveAudioTranscriptionResponse,
  LiveAudioTranscriptionSession
} from "foundry-local-sdk";

export { foundryDictationModel };

export type FoundryWorkerEvent =
  | { type: "loading" | "ready" }
  | { type: "downloading"; progress: number }
  | { type: "model-status"; modelInstalled: boolean }
  | { type: "transcript" | "result"; text: string }
  | { type: "audio-ack"; sequence: number }
  | { type: "error"; code: VoiceErrorCode; message: string };

type Manager = Pick<FoundryLocalManager, "catalog" | "dispose">;
type Model = Pick<IModel, "isCached" | "isLoaded" | "path" | "variants" | "selectVariant" | "download" | "load" | "createAudioClient">;
type Session = Pick<LiveAudioTranscriptionSession, "settings" | "start" | "append" | "getStream" | "stop" | "dispose">;

const streamingFrameBytes = 3_200;
const sdkOperationTimeoutMs = 15_000;
const modelStartupTimeoutMs = 180_000;

const languageMarkers = new RegExp(
  "<(?:ar-AR|bg-BG|cs-CZ|da-DK|de-DE|el-GR|en-GB|en-US|es-ES|es-US|et-EE|fi-FI|fr-CA|fr-FR|he-IL|hi-IN|hr-HR|hu-HU|it-IT|ja-JP|ko-KR|lt-LT|lv-LV|nb-NO|nl-NL|nn-NO|pl-PL|pt-BR|pt-PT|ro-RO|ru-RU|sk-SK|sl-SL|sv-SE|th-TH|tr-TR|uk-UA|vi-VN|zh-CN)>",
  "g"
);

export class FoundryModelRuntime {
  private manager: Manager | undefined;
  private opening: Promise<void> | undefined;
  private model: Model | undefined;
  private watchers: FSWatcher[] = [];
  private invalidated = false;
  private invalidationReported = false;

  constructor(
    private readonly createManager: () => Promise<Manager>,
    private readonly onInvalidated: () => void = () => undefined,
    private readonly watchModelPath: (modelPath: string, onChange: () => void) => FSWatcher[] = watchModelFiles
  ) {}

  getModel(emit: (event: FoundryWorkerEvent) => void, allowDownload: boolean): Promise<Model> {
    if (this.model) return this.checkLoadedModel();
    return this.loadModel(emit, allowDownload);
  }

  async dispose(): Promise<void> {
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    this.manager?.dispose();
    this.manager = undefined;
    this.model = undefined;
    this.opening = undefined;
  }

  private async loadModel(
    emit: (event: FoundryWorkerEvent) => void,
    allowDownload: boolean
  ): Promise<Model> {
    if (!this.opening) {
      this.opening = (async () => {
        emit({ type: "loading" });
        this.manager = await this.createManager();
        const model = await withTimeout(
          this.manager.catalog.getModel(foundryDictationModel),
          modelStartupTimeoutMs,
          "Finding the speech model timed out."
        ) as Model;
        if (!model.isCached) {
          const cached = model.variants.find((variant) => variant.isCached);
          if (cached) model.selectVariant(cached);
        }
        emit({ type: "model-status", modelInstalled: model.isCached });
        if (!model.isCached) {
          if (!allowDownload) throw new Error("Speech model not found.");
          let lastPercent = -1;
          emit({ type: "downloading", progress: 0 });
          await model.download((value) => {
            const progress = Math.max(0, Math.min(100, Math.round(value)));
            if (Number.isFinite(progress) && progress !== lastPercent) {
              lastPercent = progress;
              emit({ type: "downloading", progress });
            }
          });
          emit({ type: "model-status", modelInstalled: true });
          emit({ type: "loading" });
        }
        await withTimeout(model.load(), modelStartupTimeoutMs, "Loading the speech model timed out.");
        if (!await withTimeout(model.isLoaded(), sdkOperationTimeoutMs, "Checking the speech model timed out.")) {
          throw new Error("The speech model did not stay loaded.");
        }
        this.model = model;
        this.watchers = this.watchModelPath(model.path, () => {
          this.invalidated = true;
          if (!this.invalidationReported) {
            this.invalidationReported = true;
            this.onInvalidated();
          }
        });
      })();
    }
    await this.opening;
    if (!this.model) throw new Error("The speech model did not load.");
    return this.model;
  }

  private async checkLoadedModel(): Promise<Model> {
    const model = this.model!;
    if (this.invalidated || !model.isCached) {
      throw new Error("The cached speech model changed.");
    }
    if (!await withTimeout(model.isLoaded(), sdkOperationTimeoutMs, "Checking the speech model timed out.")) {
      throw new Error("The speech model is no longer loaded.");
    }
    return model;
  }
}

export class FoundryTranscription {
  private session: Session | undefined;
  private opening: Promise<void> | undefined;
  private consuming: Promise<void> | undefined;
  private appendChain = Promise.resolve();
  private pending: Uint8Array[] = [];
  private queuedBytes = 0;
  private failure: Error | undefined;
  private readonly segments = new Map<string, { text: string; start: number | null; order: number }>();
  private partial = "";
  private order = 0;
  private model: Model | undefined;

  constructor(
    private readonly runtime: FoundryModelRuntime,
    private readonly emit: (event: FoundryWorkerEvent) => void,
    private readonly allowDownload = false
  ) {}

  start(): Promise<void> {
    return this.opening ??= this.open();
  }

  async append(pcm: Uint8Array): Promise<void> {
    if (this.failure) throw this.failure;
    if (!pcm.length || pcm.length > voiceLimits.maxChunkBytes || pcm.length % 2 !== 0) {
      throw new Error("The audio chunk is invalid.");
    }
    if (this.queuedBytes + pcm.length > voiceLimits.maxBufferedPcmBytes) {
      throw new Error("The audio buffer is full.");
    }
    const copy = Uint8Array.from(pcm);
    this.queuedBytes += copy.length;
    if (this.session) this.enqueue(copy);
    else {
      this.pending.push(copy);
      await this.start();
    }
    await this.appendChain;
    if (this.failure) throw this.failure;
  }

  async finish(): Promise<string> {
    await this.start();
    await this.appendChain;
    if (this.failure) throw this.failure;
    const session = this.session;
    const model = this.model;
    if (!session || !model) throw new Error("The speech session did not start.");
    await withTimeout(session.stop(), sdkOperationTimeoutMs, "Stopping speech recognition timed out.");
    await this.consuming;
    if (this.failure) throw this.failure;
    const text = this.transcript().trim();
    await withTimeout(session.dispose(), sdkOperationTimeoutMs, "Closing speech recognition timed out.");
    this.session = undefined;
    if (!await withTimeout(model.isLoaded(), sdkOperationTimeoutMs, "Checking the speech model timed out.")) {
      throw new Error("The speech model unloaded after the recording.");
    }
    this.reset();
    return text;
  }

  private async open(): Promise<void> {
    this.emit({ type: "loading" });
    const model = await this.runtime.getModel(this.emit, this.allowDownload);
    const session = model.createAudioClient().createLiveTranscriptionSession();
    session.settings.sampleRate = voiceLimits.sampleRateHz;
    session.settings.channels = voiceLimits.channels;
    session.settings.bitsPerSample = voiceLimits.bytesPerSample * 8;
    await withTimeout(session.start(), sdkOperationTimeoutMs, "Starting speech recognition timed out.");
    this.session = session;
    this.model = model;
    this.consuming = this.consume(session);
    const pending = this.pending;
    this.pending = [];
    for (const pcm of pending) this.enqueue(pcm);
    this.emit({ type: "ready" });
  }

  private enqueue(pcm: Uint8Array): void {
    const session = this.session!;
    this.appendChain = this.appendChain.then(async () => {
      for (let offset = 0; offset < pcm.length; offset += streamingFrameBytes) {
        await withTimeout(
          session.append(pcm.subarray(offset, offset + streamingFrameBytes)),
          sdkOperationTimeoutMs,
          "Sending audio to the speech model timed out."
        );
      }
      this.queuedBytes -= pcm.length;
    });
    void this.appendChain.catch((error: unknown) => this.fail(error));
  }

  private async consume(session: Session): Promise<void> {
    const iterator = session.getStream()[Symbol.asyncIterator]();
    try {
      while (true) {
        const item = await iterator.next();
        if (item.done) break;
        this.addResult(item.value);
        const text = this.transcript();
        if (text.length > voiceLimits.maxTranscriptCodeUnits) {
          throw new Error("The speech model returned too much text.");
        }
        this.emit({ type: "transcript", text });
      }
    } catch (error) {
      this.fail(error);
    } finally {
      await iterator.return?.(undefined).catch(() => undefined);
    }
  }

  private addResult(result: LiveAudioTranscriptionResponse): void {
    const raw = result.content?.[0]?.text ?? result.content?.[0]?.transcript ?? "";
    if (result.is_final) {
      const text = raw.replace(languageMarkers, "").trim();
      if (text) {
        const start = typeof result.start_time === "number" ? result.start_time : null;
        const end = typeof result.end_time === "number" ? result.end_time : null;
        const key = start === null && end === null ? `untimed:${this.order}` : `${start}:${end}`;
        const existing = this.segments.get(key);
        this.segments.set(key, { text, start, order: existing?.order ?? this.order++ });
      }
      this.partial = "";
    } else {
      this.partial += raw;
    }
  }

  private transcript(): string {
    const text = [...this.segments.values()]
      .sort((a, b) => a.start === null ? (b.start === null ? a.order - b.order : 1)
        : b.start === null ? -1 : a.start - b.start)
      .reduce((current, segment) => joinTranscript(current, segment.text), "");
    const partial = this.partial.replace(languageMarkers, "").replace(/<[a-z]{0,2}(?:-[A-Z]{0,2})?$/, "");
    return joinTranscript(text, partial);
  }

  private fail(error: unknown): void {
    if (this.failure) return;
    this.failure = error instanceof Error ? error : new Error(String(error));
    this.emit({ type: "error", code: classifyError(this.failure.message), message: this.failure.message });
  }

  private reset(): void {
    this.opening = undefined;
    this.consuming = undefined;
    this.appendChain = Promise.resolve();
    this.pending = [];
    this.queuedBytes = 0;
    this.failure = undefined;
    this.segments.clear();
    this.partial = "";
    this.order = 0;
    this.model = undefined;
  }
}

function joinTranscript(left: string, right: string): string {
  if (!left) return right.trimStart();
  if (!right) return left;
  const space = /[\s([{]$/.test(left) || /^[\s,.;:!?)}\]'"]/.test(right) ? "" : " ";
  return `${left}${space}${right}`;
}

export function classifyError(message: string): VoiceErrorCode {
  if (/timed out|stopped responding/i.test(message)) return "timeout";
  if (/404|not found|unknown model|repository not found/i.test(message)) return "model-not-found";
  if (/network|fetch|econn|enotfound|etimedout|socket|dns|offline|proxy|tls|certificate|feed/i.test(message)) return "network";
  if (/enospc|no space|disk/i.test(message)) return "disk";
  if (/out of memory|enomem|allocation failed/i.test(message)) return "resource-limit";
  if (/too much text/i.test(message)) return "output-limit";
  if (/buffer is full/i.test(message)) return "backpressure";
  return "engine-failed";
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function watchModelFiles(modelPath: string, onChange: () => void): FSWatcher[] {
  // On Windows, fs.watch also reports last-access-time updates, for example when the runtime
  // first opens a model file. Report a change only when the model files are really different.
  const initial = modelFilesSnapshot(modelPath);
  const check = () => {
    if (modelFilesSnapshot(modelPath) !== initial) onChange();
  };
  const watchers = [
    watch(path.dirname(modelPath), check),
    watch(modelPath, { recursive: true }, check)
  ];
  for (const watcher of watchers) watcher.on("error", onChange);
  return watchers;
}

function modelFilesSnapshot(modelPath: string): string {
  try {
    return readdirSync(modelPath, { recursive: true, encoding: "utf8" }).sort().map((name) => {
      const stats = statSync(path.join(modelPath, name));
      return `${name}:${stats.isDirectory() ? "dir" : `${stats.size}:${stats.mtimeMs}`}`;
    }).join("\n");
  } catch {
    return "";
  }
}

interface WorkerIdentity {
  jobId: string;
  generation: number;
}

type WorkerRequest =
  | ({ type: "start"; allowDownload: boolean } & WorkerIdentity)
  | ({ type: "audio"; data: string; sequence: number } & WorkerIdentity)
  | ({ type: "finish" } & WorkerIdentity)
  | { type: "shutdown" };

async function runWorker(root: string, modelCacheDirectory: string): Promise<void> {
  if (!path.isAbsolute(root) || !path.isAbsolute(modelCacheDirectory)) {
    throw new Error("The speech model paths are invalid.");
  }
  const send = (event: FoundryWorkerEvent | ({ type: "error"; code: VoiceErrorCode; message: string } & WorkerIdentity), identity?: WorkerIdentity) =>
    process.stdout.write(`${JSON.stringify(identity ? { ...event, ...identity } : event)}\n`);
  let failed = false;
  let stopping = false;
  let active: {
    identity: WorkerIdentity;
    transcription: FoundryTranscription;
    finishing: boolean;
    nextSequence: number;
  } | undefined;
  let input: ReturnType<typeof createInterface>;
  const fail = (error: unknown, identity = active?.identity) => {
    if (failed) return;
    failed = true;
    const message = error instanceof Error ? error.message : String(error);
    const event = { type: "error" as const, code: classifyError(message), message: message.slice(0, 1000) };
    send(event, identity);
    process.stdout.write("", () => process.exit(1));
  };
  input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const runtime = new FoundryModelRuntime(
    () => createFoundryManager(root, modelCacheDirectory),
    () => {
      if (active) fail(new Error("The cached speech model changed."));
      else process.exit(1);
    }
  );
  input.on("line", (line) => {
    if (failed || stopping) return;
    try {
      const request = parseWorkerRequest(line);
      if (request.type === "shutdown") {
        if (active) throw new Error("A recording is still active.");
        stopping = true;
        input.close();
        void runtime.dispose().then(() => process.stdout.write("", () => process.exit(0)), fail);
        return;
      }
      if (request.type === "start") {
        if (active) throw new Error("A recording is already active.");
        const identity = { jobId: request.jobId, generation: request.generation };
        const transcription = new FoundryTranscription(
          runtime,
          (event) => event.type === "error" ? fail(new Error(event.message), identity) : send(event, identity),
          request.allowDownload
        );
        active = { identity, transcription, finishing: false, nextSequence: 0 };
        void transcription.start().catch((error: unknown) => fail(error, identity));
        return;
      }
      if (!active || active.identity.jobId !== request.jobId || active.identity.generation !== request.generation ||
          active.finishing) {
        throw new Error("The speech request does not match the active recording.");
      }
      if (request.type === "audio") {
        if (request.sequence !== active.nextSequence) {
          throw new Error("The audio sequence does not match the active recording.");
        }
        const recording = active;
        void recording.transcription.append(Buffer.from(request.data, "base64")).then(() => {
          if (active === recording && !failed) {
            recording.nextSequence += 1;
            send({ type: "audio-ack", sequence: request.sequence }, recording.identity);
          }
        }, (error: unknown) => fail(error, recording.identity));
      } else {
        const recording = active;
        recording.finishing = true;
        void recording.transcription.finish().then((text) => {
          if (active !== recording || failed) return;
          active = undefined;
          send({ type: "result", text }, recording.identity);
        }, (error: unknown) => fail(error, recording.identity));
      }
    } catch (error) {
      fail(error);
    }
  });
  input.on("close", () => {
    if (!stopping && !failed) process.exit(1);
  });
}

function parseWorkerRequest(line: string): WorkerRequest {
  if (line.length > voiceLimits.maxChunkBytes * 2) throw new Error("The audio chunk is invalid.");
  const value: unknown = JSON.parse(line);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The speech request is invalid.");
  const request = value as Record<string, unknown>;
  const keys = Object.keys(request).sort().join(",");
  if (request.type === "shutdown" && keys === "type") return { type: "shutdown" };
  const jobId = request.jobId;
  const generation = request.generation;
  if (typeof jobId !== "string" || jobId.length < 1 || jobId.length > 128 ||
      typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 1) {
    throw new Error("The speech request identity is invalid.");
  }
  const identity = { jobId, generation };
  if (request.type === "start" && keys === "allowDownload,generation,jobId,type" &&
      typeof request.allowDownload === "boolean") {
    return { type: "start", ...identity, allowDownload: request.allowDownload };
  }
  if (request.type === "audio" && keys === "data,generation,jobId,sequence,type" &&
      typeof request.sequence === "number" && Number.isSafeInteger(request.sequence) &&
      request.sequence >= 0 && typeof request.data === "string" &&
      request.data.length <= voiceLimits.maxChunkBytes * 2) {
    return { type: "audio", ...identity, data: request.data, sequence: request.sequence };
  }
  if (request.type === "finish" && keys === "generation,jobId,type") {
    return { type: "finish", ...identity };
  }
  throw new Error("The speech request is invalid.");
}

async function createFoundryManager(root: string, modelCacheDirectory: string): Promise<Manager> {
  const sdk = await import("foundry-local-sdk");
  const sdkEntry = fileURLToPath(import.meta.resolve("foundry-local-sdk"));
  const libraryPath = path.join(path.dirname(path.dirname(sdkEntry)), "prebuilds", `${process.platform}-${process.arch}`);
  return sdk.FoundryLocalManager.createAsync({
    appName: "demo-creator-dictation",
    appDataDir: path.join(root, "foundry"),
    modelCacheDir: modelCacheDirectory,
    logsDir: path.join(root, "logs"),
    libraryPath,
    logLevel: "error",
    disableNonessentialTelemetry: true
  });
}

async function runModelStatus(root: string, modelCacheDirectory: string): Promise<void> {
  if (!path.isAbsolute(root) || !path.isAbsolute(modelCacheDirectory)) {
    throw new Error("The speech model paths are invalid.");
  }
  const manager = await createFoundryManager(root, modelCacheDirectory);
  try {
    const model = await withTimeout(
      manager.catalog.getModel(foundryDictationModel),
      modelStartupTimeoutMs,
      "Finding the speech model timed out."
    ) as Model;
    if (!model.isCached) {
      const cached = model.variants.find((variant) => variant.isCached);
      if (cached) model.selectVariant(cached);
    }
    const modelInstalled = model.isCached || model.variants.some((variant) => variant.isCached);
    process.stdout.write(`${JSON.stringify({ type: "model-status", modelInstalled })}\n`, () => process.exit(0));
  } finally {
    manager.dispose();
  }
}

export function isWorkerEntryPoint(
  moduleUrl: string,
  argvPath: string | undefined,
  realpath: (path: string) => string = realpathSync
): boolean {
  if (!argvPath) return false;
  try {
    return moduleUrl === pathToFileURL(realpath(argvPath)).href;
  } catch {
    return false;
  }
}

if (isWorkerEntryPoint(import.meta.url, process.argv[1])) {
  const root = process.argv[2] ?? "";
  const modelCacheDirectory = process.argv[3] ?? "";
  const run = process.env.DEMO_CREATOR_VOICE_MODE === "model-status"
    ? runModelStatus(root, modelCacheDirectory)
    : runWorker(root, modelCacheDirectory);
  void run.catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stdout.write(`${JSON.stringify({ type: "error", code: classifyError(message), message })}\n`, () => process.exit(1));
  });
}
