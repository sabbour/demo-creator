import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { voiceErrorCodes, voiceLimits, type VoiceDictationChangedEvent, type VoiceErrorCode } from "../shared/voice.js";
import {
  VoiceProcessCleanupError,
  type SupervisedVoiceProcess,
  type VoiceProcessOutcome,
  type VoiceProcessSpec,
  type VoiceProcessSupervisor,
  type VoiceStreamingExecution
} from "./voice-process-adapter.js";
import { foundryVoiceMemoryBytes, type FoundryVoiceProcessPaths } from "./voice-process-supervisor.js";

type VoiceUpdate = Omit<VoiceDictationChangedEvent, "schemaVersion" | "jobId" | "generation">;
type WorkerIdentity = { jobId: string; generation: number };
type WorkerMessage =
  | ({ type: "loading" | "ready" } & WorkerIdentity)
  | ({ type: "downloading"; progress: number } & WorkerIdentity)
  | ({ type: "transcript" | "result"; text: string } & WorkerIdentity)
  | ({ type: "audio-ack"; sequence: number } & WorkerIdentity)
  | ({ type: "model-status"; modelInstalled: boolean } & Partial<WorkerIdentity>)
  | ({ type: "error"; code: VoiceErrorCode; message: string } & Partial<WorkerIdentity>);

interface WarmWorker {
  child: SupervisedVoiceProcess;
  modelInstalled?: boolean;
  hasOutput: boolean;
  resolveModelInstalled(value: boolean): void;
  modelStatus: Promise<boolean>;
  outputTask: Promise<void>;
  stderrTask: Promise<void>;
  finished: Promise<{ exitCode: number | null; cleanupConfirmed: boolean }>;
  retiring?: Promise<boolean>;
}

interface PendingAppend {
  resolve(): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

interface ActiveRecording extends WorkerIdentity {
  onUpdate(update: VoiceUpdate): void;
  allowDownload: boolean;
  resolveResult(outcome: VoiceProcessOutcome): void;
  result: Promise<VoiceProcessOutcome>;
  startSent: Promise<void>;
  ready: Promise<void>;
  resolveReady(): void;
  rejectReady(error: Error): void;
  writeChain: Promise<void>;
  appendWaiters: Map<number, PendingAppend>;
  prepRemainingMs: number;
  prepStartedAt: number;
  prepTimer?: ReturnType<typeof setTimeout>;
  downloadTimer?: ReturnType<typeof setTimeout>;
  finishTimer?: ReturnType<typeof setTimeout>;
  lastProgress: number;
  downloading: boolean;
  finishCalled: boolean;
  done: boolean;
  cleanupConfirmed?: boolean;
  cleanupPromise?: Promise<boolean>;
  worker?: WarmWorker;
}

export class FoundryVoiceAdapter {
  private worker: WarmWorker | undefined;
  private launching: Promise<WarmWorker> | undefined;
  private launchAbort: AbortController | undefined;
  private statusCheck: Promise<boolean> | undefined;
  private active: ActiveRecording | undefined;
  private installing = false;
  private installFinished: Promise<void> | undefined;
  private releaseInstall!: () => void;
  private shuttingDown = false;
  private cleanupBlocked = false;

  constructor(
    private readonly paths: FoundryVoiceProcessPaths,
    private readonly supervisor: VoiceProcessSupervisor
  ) {}

  get ready(): boolean {
    return this.supervisor.verified && process.platform === "win32" && process.arch === "x64";
  }

  startStream(
    onUpdate: (update: VoiceUpdate) => void,
    allowDownload: boolean,
    jobId: string,
    generation: number
  ): VoiceStreamingExecution {
    if (!this.ready || this.installing || this.shuttingDown || this.cleanupBlocked || this.active) {
      const code = this.cleanupBlocked ? "cleanup-failed" : "busy";
      queueMicrotask(() => {
        try { onUpdate({ phase: "error", code }); } catch {}
      });
      return this.failedExecution(code);
    }

    let resolveResult!: (outcome: VoiceProcessOutcome) => void;
    const result = new Promise<VoiceProcessOutcome>((resolve) => { resolveResult = resolve; });
    let resolveReady!: () => void;
    let rejectReady!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    void ready.catch(() => undefined);
    const job: ActiveRecording = {
      jobId,
      generation,
      onUpdate,
      allowDownload,
      resolveResult,
      result,
      startSent: Promise.resolve(),
      ready,
      resolveReady,
      rejectReady,
      writeChain: Promise.resolve(),
      appendWaiters: new Map(),
      prepRemainingMs: voiceLimits.processDeadlineMs,
      prepStartedAt: Date.now(),
      lastProgress: -1,
      downloading: false,
      finishCalled: false,
      done: false
    };
    this.active = job;
    this.resumePreparationTimer(job);
    job.startSent = this.prepareRecording(job);
    void job.startSent.catch(async (error: unknown) => {
      if (error instanceof VoiceProcessCleanupError) {
        this.cleanupBlocked = true;
        await this.failRecording(job, "cleanup-failed", errorMessage(error));
        return;
      }
      const worker = job.worker ?? this.worker;
      if (worker && !worker.hasOutput) {
        const exited = await settleBefore(
          worker.child.processTreeExitCode.then(() => true),
          Date.now() + 250
        );
        if (exited) {
          await this.failRecording(job, "engine-failed", "The local speech process exited without output.");
          return;
        }
      }
      await this.failRecording(job, "engine-failed", errorMessage(error));
    });

    return {
      result,
      append: (pcm: Uint8Array, sequence: number) => this.append(job, pcm, sequence),
      finish: () => this.finish(job),
      cancelAndWait: () => this.cancel(job)
    };
  }

  async modelInstalled(): Promise<boolean> {
    await this.waitForInstall();
    if (!this.ready || this.cleanupBlocked || this.shuttingDown) return false;
    if (this.active?.worker) {
      return this.active.worker.modelInstalled ??
        await settleBefore(this.active.worker.modelStatus, Date.now() + voiceLimits.processDeadlineMs) ?? false;
    }
    if (this.worker) {
      return this.worker.modelInstalled ??
        await settleBefore(this.worker.modelStatus, Date.now() + voiceLimits.processDeadlineMs) ?? false;
    }
    if (this.launching) {
      const worker = await settleBefore(this.launching, Date.now() + voiceLimits.processDeadlineMs);
      if (worker) return worker.modelInstalled ??
        await settleBefore(worker.modelStatus, Date.now() + voiceLimits.processDeadlineMs) ?? false;
    }
    if (this.statusCheck) return this.statusCheck;
    const check = this.runModelStatusCheck();
    this.statusCheck = check;
    try {
      return await check;
    } finally {
      if (this.statusCheck === check) this.statusCheck = undefined;
    }
  }

  async prepareForModelInstall(): Promise<boolean> {
    if (this.installing || this.active) return false;
    this.installing = true;
    this.installFinished = new Promise<void>((resolve) => { this.releaseInstall = resolve; });
    try {
      if (this.statusCheck) {
        const status = await settleBefore(this.statusCheck, Date.now() + voiceLimits.cleanupDeadlineMs);
        if (status === undefined) {
          this.releaseInstall();
          this.installFinished = undefined;
          this.installing = false;
          return false;
        }
      }
      if (this.launching) {
        const worker = await settleBefore(this.launching, Date.now() + voiceLimits.cleanupDeadlineMs);
        if (worker && await this.retireWorker(worker)) return true;
        this.releaseInstall();
        this.installFinished = undefined;
        this.installing = false;
        return false;
      }
      const prepared = this.worker ? await this.retireWorker(this.worker) : !this.cleanupBlocked;
      if (prepared) return true;
      this.releaseInstall();
      this.installFinished = undefined;
      this.installing = false;
      return false;
    } catch {
      this.releaseInstall();
      this.installFinished = undefined;
      this.installing = false;
      return false;
    }
  }

  finishModelInstall(): void {
    this.installing = false;
    this.releaseInstall?.();
    this.installFinished = undefined;
  }

  async shutdown(): Promise<boolean> {
    this.shuttingDown = true;
    if (this.active) {
      const cleaned = await this.cancel(this.active);
      if (!cleaned) return false;
    }
    if (this.launchAbort && this.launching) this.launchAbort.abort();
    if (this.statusCheck) await this.statusCheck;
    if (this.launching) await this.launching.catch(() => undefined);
    if (this.worker) return this.retireWorker(this.worker);
    return !this.cleanupBlocked;
  }

  private async prepareRecording(job: ActiveRecording): Promise<void> {
    const worker = await this.getWarmWorker();
    if (job.done || this.active !== job) throw new Error("The speech request is no longer active.");
    job.worker = worker;
    await this.write(job, {
      type: "start",
      jobId: job.jobId,
      generation: job.generation,
      allowDownload: job.allowDownload
    });
  }

  private async append(job: ActiveRecording, pcm: Uint8Array, sequence: number): Promise<void> {
    await job.ready;
    await job.startSent;
    if (job.done || this.active !== job || job.finishCalled || !job.worker) {
      throw new Error("The speech process is no longer active.");
    }
    if (job.appendWaiters.has(sequence)) throw new Error("The audio sequence is already pending.");
    const acknowledged = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        void this.failRecording(job, "timeout", "Sending audio to the speech model timed out.");
        reject(new Error("Sending audio to the speech model timed out."));
      }, voiceLimits.sdkOperationDeadlineMs);
      job.appendWaiters.set(sequence, { resolve, reject, timer });
    });
    try {
      await this.write(job, {
        type: "audio",
        jobId: job.jobId,
        generation: job.generation,
        sequence,
        data: Buffer.from(pcm).toString("base64")
      });
    } catch (error) {
      const pending = job.appendWaiters.get(sequence);
      if (pending) {
        clearTimeout(pending.timer);
        job.appendWaiters.delete(sequence);
        pending.reject(error instanceof Error ? error : new Error(errorMessage(error)));
      }
    }
    return acknowledged;
  }

  private async finish(job: ActiveRecording): Promise<void> {
    if (job.finishCalled) return;
    job.finishCalled = true;
    job.finishTimer = setTimeout(() => {
      void this.failRecording(job, "timeout", "Finalizing speech recognition timed out.");
    }, voiceLimits.processDeadlineMs);
    await job.ready;
    await job.startSent;
    if (job.done || this.active !== job) throw new Error("The speech process is no longer active.");
    await job.writeChain;
    await this.write(job, { type: "finish", jobId: job.jobId, generation: job.generation });
  }

  private write(job: ActiveRecording, value: object): Promise<void> {
    const write = job.writeChain.then(async () => {
      if (!job.worker || job.worker.child.stdin.destroyed || job.worker.child.stdin.writableEnded) {
        throw new Error("The speech process input is closed.");
      }
      await writeMessage(job.worker.child.stdin, value);
    });
    job.writeChain = write;
    return write;
  }

  private async cancel(job: ActiveRecording): Promise<boolean> {
    if (job.cleanupPromise) return job.cleanupPromise;
    if (job.cleanupConfirmed === true) return true;
    job.done = true;
    this.clearAllTimers(job);
    job.rejectReady(new Error("The recording was cancelled."));
    this.rejectAppendWaiters(job, new Error("The recording was cancelled."));
    const cleanup = (async () => {
      let worker = job.worker ?? this.worker;
      if (!worker) worker = await this.workerForCleanup(job);
      if (!worker) {
        if (job.cleanupConfirmed === false || this.cleanupBlocked) return this.markCleanupFailed(job);
        if (this.active === job) this.active = undefined;
        job.cleanupConfirmed = true;
        job.resolveResult({ kind: "cancelled", cleanupConfirmed: true });
        return true;
      }
      worker.child.terminate();
      const confirmed = await worker.child.waitForExit(voiceLimits.cleanupDeadlineMs).catch(() => false);
      if (confirmed) {
        await settleBefore(worker.finished, Date.now() + voiceLimits.cleanupDeadlineMs);
        if (this.worker === worker) this.worker = undefined;
        if (this.active === job) this.active = undefined;
      } else {
        this.cleanupBlocked = true;
      }
      job.cleanupConfirmed = confirmed;
      job.resolveResult(confirmed
        ? { kind: "cancelled", cleanupConfirmed: true }
        : { kind: "error", code: "cleanup-failed", cleanupConfirmed: false });
      return confirmed;
    })();
    job.cleanupPromise = cleanup;
    return cleanup;
  }

  private async failRecording(
    job: ActiveRecording,
    code: VoiceErrorCode,
    message?: string
  ): Promise<boolean> {
    if (job.cleanupPromise) return job.cleanupPromise;
    if (job.done && job.cleanupConfirmed !== undefined) return job.cleanupConfirmed;
    job.done = true;
    this.clearAllTimers(job);
    job.rejectReady(new Error(message ?? code));
    this.rejectAppendWaiters(job, new Error(message ?? code));
    if (message) this.emit(job, { phase: "error", code, message });
    const cleanup = (async () => {
      let worker = job.worker ?? this.worker;
      if (!worker) worker = await this.workerForCleanup(job);
      if (worker) {
        worker.child.terminate();
        const confirmed = await worker.child.waitForExit(voiceLimits.cleanupDeadlineMs).catch(() => false);
        if (!confirmed) this.cleanupBlocked = true;
        else {
          await settleBefore(worker.finished, Date.now() + voiceLimits.cleanupDeadlineMs);
          if (this.worker === worker) this.worker = undefined;
          if (this.active === job) this.active = undefined;
        }
        job.cleanupConfirmed = confirmed;
        job.resolveResult({
          kind: "error",
          code: confirmed ? code : "cleanup-failed",
          cleanupConfirmed: confirmed
        });
        return confirmed;
      }
      if (job.cleanupConfirmed === false || this.cleanupBlocked || code === "cleanup-failed") {
        return this.markCleanupFailed(job);
      }
      if (this.active === job) this.active = undefined;
      job.cleanupConfirmed = true;
      job.resolveResult({ kind: "error", code, cleanupConfirmed: true });
      return true;
    })();
    job.cleanupPromise = cleanup;
    return cleanup;
  }

  private async workerForCleanup(job: ActiveRecording): Promise<WarmWorker | undefined> {
    const worker = job.worker ?? this.worker;
    if (worker) return worker;
    const launching = this.launching;
    if (!launching || !this.launchAbort) return undefined;

    this.launchAbort.abort();
    const result = await settleBefore(
      launching.then(
        (value) => ({ worker: value }),
        (error: unknown) => ({ error })
      ),
      Date.now() + voiceLimits.cleanupDeadlineMs
    );
    if (!result || ("error" in result && result.error instanceof VoiceProcessCleanupError)) {
      this.markCleanupFailed(job);
      return undefined;
    }
    return "worker" in result ? result.worker : undefined;
  }

  private markCleanupFailed(job: ActiveRecording): false {
    this.cleanupBlocked = true;
    job.cleanupConfirmed = false;
    job.resolveResult({ kind: "error", code: "cleanup-failed", cleanupConfirmed: false });
    return false;
  }

  private receive(worker: WarmWorker, message: WorkerMessage): void {
    if (message.type === "model-status") {
      worker.modelInstalled = message.modelInstalled;
      worker.resolveModelInstalled(message.modelInstalled);
      if (message.jobId === undefined) return;
    }
    const job = this.active;
    if (message.type === "error" && message.jobId === undefined) {
      if (job?.worker === worker && !job.done) void this.failRecording(job, message.code, message.message);
      else worker.child.terminate();
      return;
    }
    if (!job || job.worker !== worker || job.done ||
        message.jobId !== job.jobId || message.generation !== job.generation) {
      return;
    }
    switch (message.type) {
      case "loading":
        this.emit(job, { phase: "loading" });
        break;
      case "downloading":
        this.pausePreparationTimer(job);
        job.downloading = true;
        this.emit(job, { phase: "downloading", progress: message.progress });
        if (message.progress > job.lastProgress) {
          job.lastProgress = message.progress;
          if (job.downloadTimer) clearTimeout(job.downloadTimer);
          job.downloadTimer = setTimeout(() => {
            void this.failRecording(job, "timeout", "The model download stopped making progress.");
          }, voiceLimits.processDeadlineMs);
        }
        break;
      case "ready":
        this.clearPreparationTimers(job);
        job.resolveReady();
        this.emit(job, { phase: "ready" });
        break;
      case "transcript":
        this.emit(job, { phase: "transcript", text: message.text });
        break;
      case "audio-ack": {
        const pending = job.appendWaiters.get(message.sequence);
        if (pending) {
          clearTimeout(pending.timer);
          job.appendWaiters.delete(message.sequence);
          pending.resolve();
        }
        break;
      }
      case "result":
        this.clearAllTimers(job);
        job.done = true;
        job.rejectReady(new Error("The speech process stopped before it became ready."));
        this.active = undefined;
        job.resolveResult(message.text
          ? { kind: "transcript", text: message.text, cleanupConfirmed: true }
          : { kind: "no-speech", cleanupConfirmed: true });
        break;
      case "error":
        void this.failRecording(job, message.code, message.message);
        break;
      case "model-status":
        if (job.downloading && message.modelInstalled) {
          if (job.downloadTimer) clearTimeout(job.downloadTimer);
          delete job.downloadTimer;
          job.downloading = false;
          job.lastProgress = -1;
          this.resumePreparationTimer(job);
        }
        break;
    }
  }

  private async getWarmWorker(): Promise<WarmWorker> {
    await this.waitForInstall();
    if (this.cleanupBlocked) throw new Error("Speech process cleanup is not confirmed.");
    if (this.shuttingDown) throw new Error("The speech worker is shutting down.");
    if (this.worker) return this.worker;
    if (this.launching) return this.launching;
    const launch = (async () => {
      if (this.statusCheck) await this.statusCheck;
      await this.waitForInstall();
      if (this.cleanupBlocked || this.shuttingDown) throw new Error("The speech worker is not available.");
      const controller = new AbortController();
      this.launchAbort = controller;
      const child = await this.launchWorker(controller.signal);
      const worker = this.createWarmWorker(child);
      this.worker = worker;
      return worker;
    })().catch((error: unknown) => {
      if (error instanceof VoiceProcessCleanupError) this.cleanupBlocked = true;
      throw error;
    });
    this.launching = launch;
    try {
      return await launch;
    } finally {
      if (this.launching === launch) this.launching = undefined;
      this.launchAbort = undefined;
    }
  }

  private createWarmWorker(child: SupervisedVoiceProcess): WarmWorker {
    let resolveModelInstalled!: (value: boolean) => void;
    const modelStatus = new Promise<boolean>((resolve) => { resolveModelInstalled = resolve; });
    const worker: WarmWorker = {
      child,
      hasOutput: false,
      resolveModelInstalled,
      modelStatus,
      outputTask: Promise.resolve(),
      stderrTask: Promise.resolve(),
      finished: Promise.resolve({ exitCode: null, cleanupConfirmed: false })
    };
    // A write to an exited worker emits "write EOF". Fail the job instead of
    // letting the error become an uncaught main-process exception.
    child.stdin.on("error", (error: unknown) => {
      const job = this.active;
      if (job?.worker === worker && !job.done) {
        void this.failRecording(job, "engine-failed", errorMessage(error));
      } else {
        child.terminate();
      }
    });
    worker.outputTask = readWorkerOutput(child.stdout, (message) => {
      worker.hasOutput = true;
      this.receive(worker, message);
    })
      .catch((error: unknown) => {
        const job = this.active;
        if (job?.worker === worker && !job.done) {
          void this.failRecording(job, "invalid-output", errorMessage(error));
        } else {
          child.terminate();
        }
      });
    worker.stderrTask = drainStderr(child.stderr).catch(() => {
      child.terminate();
    });
    worker.finished = (async () => {
      const [exitCode, resourceViolation] = await Promise.all([
        child.processTreeExitCode,
        child.resourceViolation
      ]);
      await Promise.all([worker.outputTask, worker.stderrTask]);
      const cleanupConfirmed = await child.waitForExit(voiceLimits.cleanupDeadlineMs).catch(() => false);
      worker.resolveModelInstalled(worker.modelInstalled ?? false);
      if (this.worker === worker) this.worker = undefined;
      const job = this.active;
      if (job?.worker === worker && !job.done) {
        void this.failRecording(
          job,
          resourceViolation ? "resource-limit" : "engine-failed",
          worker.hasOutput
            ? "The local speech process stopped."
            : "The local speech process exited without output."
        );
      }
      return { exitCode, cleanupConfirmed };
    })();
    return worker;
  }

  private async runModelStatusCheck(): Promise<boolean> {
    if (this.installing || this.shuttingDown || this.cleanupBlocked) return false;
    const controller = new AbortController();
    let child: SupervisedVoiceProcess | undefined;
    let installed: boolean | undefined;
    try {
      child = await this.launchWorker(controller.signal, "model-status");
      const output = readWorkerOutput(child.stdout, (message) => {
        if (message.type === "model-status" && message.jobId === undefined) installed = message.modelInstalled;
        else throw new Error("The local speech process returned invalid status data.");
      });
      const diagnostics = drainStderr(child.stderr);
      const settled = await settleBefore(
        Promise.all([child.processTreeExitCode, child.resourceViolation, output, diagnostics]),
        Date.now() + voiceLimits.processDeadlineMs
      );
      if (!settled) {
        child.terminate();
        const confirmed = await child.waitForExit(voiceLimits.cleanupDeadlineMs).catch(() => false);
        if (!confirmed) this.cleanupBlocked = true;
        return false;
      }
      const [exitCode, violation] = settled;
      const confirmed = await child.waitForExit(voiceLimits.cleanupDeadlineMs).catch(() => false);
      if (!confirmed) this.cleanupBlocked = true;
      return confirmed && exitCode === 0 && !violation && installed === true;
    } catch {
      child?.terminate();
      if (child && !await child.waitForExit(voiceLimits.cleanupDeadlineMs).catch(() => false)) {
        this.cleanupBlocked = true;
      }
      return false;
    }
  }

  private async launchWorker(
    signal: AbortSignal,
    mode?: "model-status"
  ): Promise<SupervisedVoiceProcess> {
    if (!this.ready) throw new Error("The local speech runtime is not available on this device.");
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
    if (!systemRoot) throw new Error("The Windows system directory is not available.");
    await mkdir(this.paths.dataDirectory, { recursive: true });
    if (signal.aborted) throw new Error("cancelled");
    const env: Record<string, string> = {
      SystemRoot: systemRoot,
      ELECTRON_RUN_AS_NODE: "1"
    };
    if (mode) env.DEMO_CREATOR_VOICE_MODE = mode;
    for (const key of ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"]) {
      if (process.env[key]) env[key] = process.env[key]!;
    }
    const spec: VoiceProcessSpec = {
      executablePath: this.paths.executablePath,
      args: [this.paths.workerPath, this.paths.dataDirectory, this.paths.modelCacheDirectory],
      cwd: path.dirname(this.paths.workerPath),
      env,
      shell: false,
      createSuspended: true,
      killOnJobClose: true,
      inferenceThreads: voiceLimits.inferenceThreads,
      committedMemoryBytes: foundryVoiceMemoryBytes
    };
    return this.supervisor.launch(spec, signal);
  }

  private async retireWorker(worker: WarmWorker): Promise<boolean> {
    if (worker.retiring) return worker.retiring;
    const retiring = (async () => {
      const deadline = Date.now() + voiceLimits.cleanupDeadlineMs;
      if (this.active?.worker === worker) return false;
      try {
        await writeMessage(worker.child.stdin, { type: "shutdown" });
      } catch {
        worker.child.terminate();
      }
      let finished = await settleBefore(worker.finished, deadline);
      if (!finished) {
        worker.child.terminate();
        const confirmed = await worker.child.waitForExit(voiceLimits.cleanupDeadlineMs).catch(() => false);
        if (confirmed) finished = await settleBefore(worker.finished, Date.now() + 1_000);
      }
      const confirmed = finished?.cleanupConfirmed === true;
      if (!confirmed) this.cleanupBlocked = true;
      if (confirmed && this.worker === worker) this.worker = undefined;
      return confirmed;
    })();
    worker.retiring = retiring;
    return retiring;
  }

  private async waitForInstall(): Promise<void> {
    if (this.installing && this.installFinished) await this.installFinished;
  }

  private resumePreparationTimer(job: ActiveRecording): void {
    if (job.done || job.downloading || job.prepTimer) return;
    if (job.prepRemainingMs <= 0) {
      void this.failRecording(job, "timeout", "Loading the speech model timed out.");
      return;
    }
    job.prepStartedAt = Date.now();
    job.prepTimer = setTimeout(() => {
      void this.failRecording(job, "timeout", "Loading the speech model timed out.");
    }, job.prepRemainingMs);
  }

  private pausePreparationTimer(job: ActiveRecording): void {
    if (!job.prepTimer) return;
    clearTimeout(job.prepTimer);
    delete job.prepTimer;
    job.prepRemainingMs = Math.max(0, job.prepRemainingMs - (Date.now() - job.prepStartedAt));
  }

  private clearPreparationTimers(job: ActiveRecording): void {
    if (job.prepTimer) clearTimeout(job.prepTimer);
    if (job.downloadTimer) clearTimeout(job.downloadTimer);
    delete job.prepTimer;
    delete job.downloadTimer;
  }

  private clearAllTimers(job: ActiveRecording): void {
    this.clearPreparationTimers(job);
    if (job.finishTimer) clearTimeout(job.finishTimer);
    delete job.finishTimer;
  }

  private rejectAppendWaiters(job: ActiveRecording, error: Error): void {
    for (const pending of job.appendWaiters.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    job.appendWaiters.clear();
  }

  private emit(job: ActiveRecording, update: VoiceUpdate): void {
    try {
      job.onUpdate(update);
    } catch {}
  }

  private failedExecution(code: VoiceErrorCode): VoiceStreamingExecution {
    const outcome: VoiceProcessOutcome = { kind: "error", code, cleanupConfirmed: true };
    return {
      result: Promise.resolve(outcome),
      append: async () => { throw new Error(code); },
      finish: async () => undefined,
      cancelAndWait: async () => true
    };
  }
}

async function readWorkerOutput(
  stream: Readable,
  receive: (event: WorkerMessage) => void
): Promise<void> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  for await (const chunk of stream) {
    pending += decoder.decode(chunk as Uint8Array, { stream: true });
    if (pending.length > 128 * 1024) throw new Error("The local speech process returned too much data.");
    let newline: number;
    while ((newline = pending.indexOf("\n")) !== -1) {
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      if (!line) continue;
      receive(parseWorkerOutput(JSON.parse(line) as unknown));
    }
  }
  pending += decoder.decode();
  if (pending.trim()) throw new Error("The local speech process returned incomplete data.");
}

function parseWorkerOutput(value: unknown): WorkerMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The local speech process returned invalid data.");
  }
  const event = value as Record<string, unknown>;
  const type = event.type;
  if (type === "model-status" && typeof event.modelInstalled === "boolean") {
    const keys = Object.keys(event);
    if (keys.every((key) => ["type", "modelInstalled", "jobId", "generation"].includes(key)) &&
        keys.includes("type") && keys.includes("modelInstalled") &&
        (event.jobId === undefined && event.generation === undefined ||
          typeof event.jobId === "string" && Number.isSafeInteger(event.generation) && Number(event.generation) > 0)) {
      return {
        type,
        modelInstalled: event.modelInstalled,
        ...(typeof event.jobId === "string" && typeof event.generation === "number"
          ? { jobId: event.jobId, generation: event.generation } : {})
      };
    }
  }
  if (type === "error" && typeof event.code === "string" &&
      (voiceErrorCodes as readonly string[]).includes(event.code) && typeof event.message === "string") {
    const keys = Object.keys(event);
    if (keys.every((key) => ["type", "code", "message", "jobId", "generation"].includes(key)) &&
        (event.jobId === undefined && event.generation === undefined ||
          typeof event.jobId === "string" && Number.isSafeInteger(event.generation) && Number(event.generation) > 0)) {
      return {
        type,
        code: event.code as VoiceErrorCode,
        message: event.message.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 1000),
        ...(typeof event.jobId === "string" && typeof event.generation === "number"
          ? { jobId: event.jobId, generation: event.generation } : {})
      };
    }
  }

  if (typeof event.jobId !== "string" || event.jobId.length < 1 || event.jobId.length > 128 ||
      typeof event.generation !== "number" || !Number.isSafeInteger(event.generation) || event.generation < 1) {
    throw new Error("The local speech process returned an invalid job identity.");
  }
  const identity = { jobId: event.jobId, generation: event.generation };
  if ((type === "loading" || type === "ready") && Object.keys(event).sort().join(",") === "generation,jobId,type") {
    return { type, ...identity };
  }
  if (type === "downloading" && typeof event.progress === "number" && Number.isFinite(event.progress) &&
      event.progress >= 0 && event.progress <= 100 &&
      Object.keys(event).sort().join(",") === "generation,jobId,progress,type") {
    return { type, ...identity, progress: event.progress };
  }
  if ((type === "transcript" || type === "result") && typeof event.text === "string" &&
      event.text.length <= voiceLimits.maxTranscriptCodeUnits && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(event.text) &&
      Object.keys(event).sort().join(",") === "generation,jobId,text,type") {
    return { type, ...identity, text: event.text };
  }
  if (type === "audio-ack" && Number.isSafeInteger(event.sequence) && Number(event.sequence) >= 0 &&
      Object.keys(event).sort().join(",") === "generation,jobId,sequence,type") {
    return { type, ...identity, sequence: Number(event.sequence) };
  }
  throw new Error("The local speech process returned invalid data.");
}

async function drainStderr(stream: Readable): Promise<void> {
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += (chunk as Uint8Array).byteLength;
    if (bytes > voiceLimits.maxCombinedOutputBytes) {
      throw new Error("The local speech process returned too much diagnostic data.");
    }
  }
}

function writeMessage(stream: Writable, value: object): Promise<void> {
  if (stream.destroyed || stream.writableEnded) return Promise.reject(new Error("The speech process input is closed."));
  return new Promise((resolve, reject) => {
    stream.write(`${JSON.stringify(value)}\n`, (error) => error ? reject(error) : resolve());
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The local speech process failed.";
}

async function settleBefore<T>(promise: Promise<T>, deadline: number): Promise<T | undefined> {
  const timeLeft = deadline - Date.now();
  if (timeLeft <= 0) return undefined;
  return new Promise<T | undefined>((resolve) => {
    const timer = setTimeout(() => resolve(undefined), timeLeft);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      }
    );
  });
}
