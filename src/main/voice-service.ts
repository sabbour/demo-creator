import { randomUUID } from "node:crypto";
import {
  parseVoiceAppendAudioRequest,
  parseVoiceCancelRequest,
  parseVoiceFinishInputRequest,
  parseVoiceStartRequest,
  voiceLimits,
  type VoiceAppendAudioResponse,
  type VoiceCancelResponse,
  type VoiceDictationChangedEvent,
  type VoiceErrorCode,
  type VoiceFinishInputRequest,
  type VoiceStartResponse,
  type VoiceTerminalResponse
} from "../shared/voice.js";
import { buildPcmWav, copyPcmChunk, isSilentPcm, VoiceAudioError } from "./voice-audio.js";
import type { VoiceProcessExecution, VoiceProcessOutcome, VoiceStreamingExecution } from "./voice-process-adapter.js";

type VoiceUpdate = Omit<VoiceDictationChangedEvent, "schemaVersion" | "jobId" | "generation">;

interface VoiceTarget {
  projectId: string;
  editionIds: string[];
  generation: string;
}

interface FinalCounts {
  chunkCount: number;
  totalPcmBytes: number;
}

interface VoiceJob {
  owner: string;
  jobId: string;
  generation: number;
  target: VoiceTarget | null;
  downloadOnly: boolean;
  chunks: Uint8Array[];
  nextSequence: number;
  acceptedPcmBytes: number;
  appendPending: boolean;
  finishCounts?: FinalCounts;
  finishPromise?: Promise<VoiceTerminalResponse>;
  resolveFinish?: (result: VoiceTerminalResponse) => void;
  deadlineTimer?: ReturnType<typeof setTimeout>;
  recordingTimer?: ReturnType<typeof setTimeout>;
  execution?: VoiceProcessExecution;
  streaming?: VoiceStreamingExecution;
  hasSound: boolean;
  invalidated: boolean;
  terminalResolved: boolean;
  cleanupPromise?: Promise<boolean>;
  progressWaiters: Set<() => void>;
}

interface VoiceAdapter {
  readonly ready: boolean;
  run?(wav: Uint8Array): VoiceProcessExecution;
  startStream?(
    onUpdate: (update: VoiceUpdate) => void,
    allowDownload: boolean,
    jobId: string,
    generation: number
  ): VoiceStreamingExecution;
}

export interface VoiceServiceOptions {
  adapter?: VoiceAdapter | null;
  isTargetCurrent(owner: string, projectId: string, editionIds: readonly string[]): boolean;
  getTargetGeneration?(owner: string, projectId: string, editionIds: readonly string[]): string | null;
  createJobId?: () => string;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
  onUpdate?(owner: string, event: VoiceDictationChangedEvent): void;
  canStart?(): boolean;
}

export class LocalVoiceService {
  private readonly adapter: VoiceAdapter | null;
  private readonly generations = new Map<string, number>();
  private readonly isTargetCurrent: VoiceServiceOptions["isTargetCurrent"];
  private readonly getTargetGeneration: NonNullable<VoiceServiceOptions["getTargetGeneration"]>;
  private readonly createJobId: () => string;
  private readonly setTimer: typeof setTimeout;
  private readonly clearTimer: typeof clearTimeout;
  private readonly onUpdate: NonNullable<VoiceServiceOptions["onUpdate"]>;
  private readonly canStart: NonNullable<VoiceServiceOptions["canStart"]>;
  private active: VoiceJob | null = null;
  private readonly lastCancelled = new Map<string, { jobId: string; generation: number }>();

  constructor(options: VoiceServiceOptions) {
    this.adapter = options.adapter ?? null;
    this.isTargetCurrent = options.isTargetCurrent;
    this.getTargetGeneration = options.getTargetGeneration ?? ((owner, projectId, editionIds) =>
      this.isTargetCurrent(owner, projectId, editionIds) ? "" : null);
    this.createJobId = options.createJobId ?? randomUUID;
    this.setTimer = options.setTimer ?? setTimeout;
    this.clearTimer = options.clearTimer ?? clearTimeout;
    this.onUpdate = options.onUpdate ?? (() => undefined);
    this.canStart = options.canStart ?? (() => true);
  }

  get busy(): boolean {
    return this.active !== null;
  }

  start(owner: string, value: unknown): VoiceStartResponse {
    let request;
    try {
      request = parseVoiceStartRequest(value);
    } catch {
      return { schemaVersion: 1, kind: "error", code: "not-ready" };
    }
    if (!owner) return { schemaVersion: 1, kind: "error", code: "not-ready" };
    if (this.active || !this.canStart()) return { schemaVersion: 1, kind: "error", code: "busy" };
    const hasTarget = request.projectId !== undefined;
    const targetGeneration = hasTarget
      ? this.currentTargetGeneration(owner, request.projectId!, request.editionIds!)
      : "";
    if (!this.adapter?.ready || (request.downloadOnly && !this.adapter.startStream) ||
        (hasTarget && targetGeneration === null)) {
      return { schemaVersion: 1, kind: "error", code: "not-ready" };
    }

    const previousGeneration = this.generations.get(owner) ?? 0;
    if (previousGeneration >= Number.MAX_SAFE_INTEGER) {
      return { schemaVersion: 1, kind: "error", code: "resource-limit" };
    }
    const generation = previousGeneration + 1;
    const jobId = this.createJobId();
    this.generations.set(owner, generation);
    this.active = {
      owner,
      jobId,
      generation,
      target: hasTarget ? {
        projectId: request.projectId!,
        editionIds: [...request.editionIds!],
        generation: targetGeneration!
      } : null,
      downloadOnly: request.downloadOnly === true,
      chunks: [],
      nextSequence: 0,
      acceptedPcmBytes: 0,
      appendPending: false,
      hasSound: false,
      invalidated: false,
      terminalResolved: false,
      progressWaiters: new Set()
    };
    const job = this.active;
    if (this.adapter.startStream) {
      try {
        const execution = this.adapter.startStream((update) => {
          if (this.active !== job || job.invalidated || !this.targetIsCurrent(job)) return;
          if (job.downloadOnly && update.phase === "transcript") return;
          this.onUpdate(owner, { schemaVersion: 1, jobId, generation, ...update });
        }, request.allowDownload, jobId, generation);
        job.execution = execution;
        job.streaming = execution;
      } catch {
        this.active = null;
        return { schemaVersion: 1, kind: "error", code: "engine-failed" };
      }
    }
    if (job.streaming && !job.downloadOnly) {
      job.recordingTimer = this.setTimer(() => {
        delete job.recordingTimer;
        if (this.active !== job || job.invalidated) return;
        if (!this.targetIsCurrent(job)) {
          void this.invalidateAndStop(job, "stale-job");
          return;
        }
        this.onUpdate(owner, {
          schemaVersion: 1,
          jobId,
          generation,
          phase: "ready",
          captureCommand: "finish"
        });
        job.deadlineTimer = this.setTimer(() => {
          void this.invalidateAndStop(job, "timeout");
        }, voiceLimits.processDeadlineMs);
      }, voiceLimits.maxAudioSeconds * 1_000);
    }
    return { schemaVersion: 1, kind: "started", jobId, generation };
  }

  async append(owner: string, value: unknown): Promise<VoiceAppendAudioResponse> {
    let request;
    try {
      request = parseVoiceAppendAudioRequest(value);
    } catch {
      const current = this.active;
      if (current && this.rawIdentityMatches(owner, value, current)) {
        await this.invalidateAndStop(current, "invalid-audio");
      }
      throw new Error("Invalid local voice request.");
    }

    const job = this.match(owner, request.jobId, request.generation);
    if (!job) return appendError(request.jobId, request.generation, "stale-job");
    if (job.invalidated) return appendError(request.jobId, request.generation, "cleanup-failed");
    if (!this.targetIsCurrent(job)) {
      await this.invalidateAndStop(job, "stale-job");
      return appendError(request.jobId, request.generation, "stale-job");
    }
    if (job.downloadOnly) {
      const stopped = await this.invalidateAndStop(job, "invalid-audio");
      return appendError(request.jobId, request.generation, stopped.kind === "error" ? stopped.code : "invalid-audio");
    }
    if (job.appendPending) {
      await this.invalidateAndStop(job, "backpressure");
      return appendError(request.jobId, request.generation, this.active === job ? "cleanup-failed" : "backpressure");
    }

    job.appendPending = true;
    try {
      const chunk = copyPcmChunk(request.pcm);
      if (request.sequence !== job.nextSequence) {
        const stopped = await this.invalidateAndStop(job, "invalid-audio");
        return appendError(request.jobId, request.generation, stopped.kind === "error" ? stopped.code : "invalid-audio");
      }
      if (job.finishCounts && (
        request.sequence >= job.finishCounts.chunkCount ||
        job.acceptedPcmBytes + chunk.byteLength > job.finishCounts.totalPcmBytes
      )) {
        const stopped = await this.invalidateAndStop(job, "invalid-audio");
        return appendError(request.jobId, request.generation, stopped.kind === "error" ? stopped.code : "invalid-audio");
      }
      if (job.acceptedPcmBytes + chunk.byteLength > voiceLimits.maxPcmBytes) {
        const stopped = await this.invalidateAndStop(job, "audio-limit");
        return appendError(request.jobId, request.generation, stopped.kind === "error" ? stopped.code : "audio-limit");
      }

      if (job.streaming) {
        await job.streaming.append(chunk, request.sequence);
        if (job.invalidated || this.active !== job) {
          return appendError(request.jobId, request.generation, "stale-job");
        }
      } else {
        job.chunks.push(chunk);
      }
      if (!job.hasSound) job.hasSound = chunk.some((byte) => byte !== 0);
      job.acceptedPcmBytes += chunk.byteLength;
      job.nextSequence += 1;
      this.notifyProgress(job);
      const acknowledgement: VoiceAppendAudioResponse = {
        schemaVersion: 1,
        kind: "ack",
        jobId: job.jobId,
        generation: job.generation,
        nextSequence: job.nextSequence,
        acceptedPcmBytes: job.acceptedPcmBytes
      };
      await new Promise<void>((resolve) => setImmediate(resolve));
      return acknowledgement;
    } catch (error) {
      const code = error instanceof VoiceAudioError ? error.code : job.streaming ? "engine-failed" : "invalid-audio";
      await this.invalidateAndStop(job, code);
      return appendError(request.jobId, request.generation, this.active === job ? "cleanup-failed" : code);
    } finally {
      job.appendPending = false;
    }
  }

  async finish(owner: string, value: unknown): Promise<VoiceTerminalResponse> {
    let request: VoiceFinishInputRequest;
    try {
      request = parseVoiceFinishInputRequest(value);
    } catch {
      const current = this.active;
      if (current && this.rawIdentityMatches(owner, value, current)) {
        await this.invalidateAndStop(current, "invalid-audio");
      }
      throw new Error("Invalid local voice request.");
    }

    const job = this.match(owner, request.jobId, request.generation);
    if (!job) return terminalError(request.jobId, request.generation, "stale-job");
    if (job.invalidated) return terminalError(request.jobId, request.generation, "cleanup-failed");
    if (!this.targetIsCurrent(job)) {
      return this.invalidateAndStop(job, "stale-job");
    }
    if (job.downloadOnly && (request.chunkCount !== 0 || request.totalPcmBytes !== 0)) {
      return this.invalidateAndStop(job, "invalid-audio");
    }
    if (job.finishCounts) {
      if (job.finishCounts.chunkCount === request.chunkCount &&
          job.finishCounts.totalPcmBytes === request.totalPcmBytes &&
          job.finishPromise) {
        return job.finishPromise;
      }
      return this.invalidateAndStop(job, "invalid-audio");
    }
    if (
      request.totalPcmBytes > voiceLimits.maxPcmBytes ||
      request.totalPcmBytes % 2 !== 0 ||
      request.chunkCount > Math.ceil(voiceLimits.maxPcmBytes / 2)
    ) {
      return this.invalidateAndStop(job, "audio-limit");
    }

    job.finishCounts = { chunkCount: request.chunkCount, totalPcmBytes: request.totalPcmBytes };
    if (job.recordingTimer) {
      this.clearTimer(job.recordingTimer);
      delete job.recordingTimer;
    }
    if (job.deadlineTimer) {
      this.clearTimer(job.deadlineTimer);
      delete job.deadlineTimer;
    }
    job.finishPromise = new Promise<VoiceTerminalResponse>((resolve) => {
      job.resolveFinish = resolve;
    });
    job.deadlineTimer = this.setTimer(() => {
      void this.invalidateAndStop(job, "timeout");
    }, voiceLimits.processDeadlineMs);
    void this.complete(job);
    return job.finishPromise;
  }

  async cancel(owner: string, value: unknown): Promise<VoiceCancelResponse> {
    let request;
    try {
      request = parseVoiceCancelRequest(value);
    } catch {
      const current = this.active;
      if (current && this.rawIdentityMatches(owner, value, current)) {
        await this.invalidateAndStop(current, "invalid-audio");
      }
      throw new Error("Invalid local voice request.");
    }

    const job = this.match(owner, request.jobId, request.generation);
    if (!job) {
      const cancelled = this.lastCancelled.get(owner);
      return cancelled?.jobId === request.jobId && cancelled.generation === request.generation
        ? { schemaVersion: 1, kind: "cancelled", jobId: request.jobId, generation: request.generation }
        : { schemaVersion: 1, kind: "error", jobId: request.jobId, generation: request.generation, code: "stale-job" };
    }
    const result = await this.invalidateAndStop(job, "cancelled");
    if (result.kind === "cancelled") {
      return { schemaVersion: 1, kind: "cancelled", jobId: job.jobId, generation: job.generation };
    }
    return {
      schemaVersion: 1,
      kind: "error",
      jobId: job.jobId,
      generation: job.generation,
      code: result.kind === "error" ? result.code : "stale-job"
    };
  }

  async cancelOwner(owner: string, options: { preserveDownload?: boolean } = {}): Promise<boolean> {
    const job = this.active;
    if (job?.owner === owner && !(options.preserveDownload && job.downloadOnly)) {
      const result = await this.invalidateAndStop(job, "cancelled");
      if (job.downloadOnly) {
        try {
          this.onUpdate(owner, {
            schemaVersion: 1,
            jobId: job.jobId,
            generation: job.generation,
            phase: "cancelled",
            ...(result.kind === "cancelled" ? {} : { code: "cleanup-failed" as const })
          });
        } catch {}
      }
      return result.kind === "cancelled";
    }
    return true;
  }

  async releaseOwner(owner: string): Promise<boolean> {
    if (!await this.cancelOwner(owner)) return false;
    if (this.active?.owner === owner) return false;
    this.generations.delete(owner);
    this.lastCancelled.delete(owner);
    return true;
  }

  private async complete(job: VoiceJob): Promise<void> {
    try {
      await this.waitForFinalCounts(job);
      if (job.invalidated || this.active !== job) return;
      if (!this.targetIsCurrent(job)) {
        await this.invalidateAndStop(job, "stale-job");
        return;
      }
      if (job.acceptedPcmBytes === 0 || (job.streaming ? !job.hasSound : isSilentPcm(job.chunks))) {
        if (job.streaming) {
          await job.streaming.finish();
          const outcome = await job.streaming.result;
          if (job.invalidated || this.active !== job) return;
          const result = job.downloadOnly && outcome.kind === "transcript"
            ? terminalNoSpeech(job) : this.toTerminal(job, outcome);
          this.resolveTerminal(job, result, outcome.cleanupConfirmed);
          return;
        }
        this.resolveTerminal(job, terminalNoSpeech(job));
        return;
      }

      if (job.streaming) {
        await job.streaming.finish();
        const outcome = await job.streaming.result;
        if (job.invalidated || this.active !== job) return;
        this.resolveTerminal(job, this.toTerminal(job, outcome), outcome.cleanupConfirmed);
        return;
      }

      const wav = buildPcmWav(job.chunks, job.acceptedPcmBytes);
      job.chunks = [];
      const execution = this.adapter?.run?.(wav);
      if (!execution) {
        this.resolveTerminal(job, terminalError(job.jobId, job.generation, "not-ready"));
        return;
      }
      job.execution = execution;
      if (job.invalidated) {
        const cleaned = await execution.cancelAndWait();
        if (!cleaned) {
          this.resolveTerminal(job, terminalError(job.jobId, job.generation, "cleanup-failed"), false);
        }
        return;
      }
      const outcome = await execution.result;
      if (job.invalidated || this.active !== job) return;
      this.resolveTerminal(job, this.toTerminal(job, outcome), outcome.cleanupConfirmed);
    } catch (error) {
      const code: VoiceErrorCode = error instanceof VoiceAudioError ? error.code : "engine-failed";
      if (job.invalidated || this.active !== job) return;
      if (job.streaming) {
        await this.invalidateAndStop(job, code === "invalid-audio" || code === "audio-limit" ? code : "engine-failed");
        return;
      }
      this.resolveTerminal(job, terminalError(job.jobId, job.generation, code));
    }
  }

  private async waitForFinalCounts(job: VoiceJob): Promise<void> {
    const counts = job.finishCounts!;
    while (!job.invalidated) {
      if (job.nextSequence > counts.chunkCount || job.acceptedPcmBytes > counts.totalPcmBytes) {
        throw new VoiceAudioError("invalid-audio");
      }
      if (job.nextSequence === counts.chunkCount) {
        if (job.acceptedPcmBytes !== counts.totalPcmBytes) {
          throw new VoiceAudioError("invalid-audio");
        }
        return;
      }
      if (job.acceptedPcmBytes === counts.totalPcmBytes && job.nextSequence < counts.chunkCount) {
        throw new VoiceAudioError("invalid-audio");
      }
      await new Promise<void>((resolve) => job.progressWaiters.add(resolve));
    }
  }

  private async invalidateAndStop(
    job: VoiceJob,
    reason: "cancelled" | "stale-job" | "invalid-audio" | "audio-limit" | "backpressure" | "timeout" | "engine-failed"
  ): Promise<VoiceTerminalResponse> {
    const firstInvalidation = !job.invalidated;
    if (!job.invalidated) {
      job.invalidated = true;
      if (job.deadlineTimer) this.clearTimer(job.deadlineTimer);
      if (job.recordingTimer) this.clearTimer(job.recordingTimer);
      job.chunks = [];
      this.notifyProgress(job);
    }

    const cleanup = job.cleanupPromise ??= cleanupJob(job.execution);
    if (firstInvalidation && reason !== "cancelled") {
      try {
        this.onUpdate(job.owner, {
          schemaVersion: 1,
          jobId: job.jobId,
          generation: job.generation,
          phase: "error",
          code: reason
        });
      } catch {}
    }
    let cleaned: boolean;
    try {
      cleaned = await cleanup;
    } catch {
      cleaned = false;
    }
    if (!cleaned && job.cleanupPromise === cleanup) delete job.cleanupPromise;
    const result = cleaned
      ? reason === "cancelled"
        ? terminalCancelled(job)
        : terminalError(job.jobId, job.generation, reason)
      : terminalError(job.jobId, job.generation, "cleanup-failed");
    if (!cleaned) {
      this.resolveTerminal(job, result, false);
      return result;
    }
    job.chunks = [];
    if (reason === "cancelled") {
      this.lastCancelled.set(job.owner, { jobId: job.jobId, generation: job.generation });
    }
    this.resolveTerminal(job, result);
    this.clearJob(job);
    return result;
  }

  private resolveTerminal(
    job: VoiceJob,
    result: VoiceTerminalResponse,
    cleanupConfirmed = true
  ): void {
    if (job.terminalResolved && result.kind !== "error") return;
    job.terminalResolved = true;
    if (job.deadlineTimer) {
      this.clearTimer(job.deadlineTimer);
      delete job.deadlineTimer;
    }
    if (job.recordingTimer) {
      this.clearTimer(job.recordingTimer);
      delete job.recordingTimer;
    }
    if (cleanupConfirmed) this.clearJob(job);
    job.resolveFinish?.(result);
    delete job.resolveFinish;
  }

  private toTerminal(job: VoiceJob, outcome: VoiceProcessOutcome): VoiceTerminalResponse {
    switch (outcome.kind) {
      case "transcript":
        return { schemaVersion: 1, kind: "transcript", jobId: job.jobId, generation: job.generation, text: outcome.text };
      case "no-speech":
        return terminalNoSpeech(job);
      case "cancelled":
        return terminalCancelled(job);
      case "error":
        return terminalError(job.jobId, job.generation, outcome.code);
    }
  }

  private currentTargetGeneration(
    owner: string,
    projectId: string,
    editionIds: readonly string[]
  ): string | null {
    try {
      if (!this.isTargetCurrent(owner, projectId, editionIds)) return null;
      const generation = this.getTargetGeneration(owner, projectId, editionIds);
      return typeof generation === "string" ? generation : null;
    } catch {
      return null;
    }
  }

  private targetIsCurrent(job: VoiceJob): boolean {
    if (!job.target) return true;
    return this.currentTargetGeneration(
      job.owner,
      job.target.projectId,
      job.target.editionIds
    ) === job.target.generation;
  }

  private match(owner: string, jobId: string, generation: number): VoiceJob | null {
    const job = this.active;
    return job && job.owner === owner && job.jobId === jobId && job.generation === generation
      ? job
      : null;
  }

  private rawIdentityMatches(owner: string, value: unknown, job: VoiceJob): boolean {
    if (!value || typeof value !== "object") return false;
    const candidate = value as { jobId?: unknown; generation?: unknown };
    return job.owner === owner && candidate.jobId === job.jobId && candidate.generation === job.generation;
  }

  private notifyProgress(job: VoiceJob): void {
    const waiters = [...job.progressWaiters];
    job.progressWaiters.clear();
    for (const resolve of waiters) resolve();
  }

  private clearJob(job: VoiceJob): void {
    if (this.active === job) this.active = null;
    job.chunks = [];
    this.notifyProgress(job);
  }
}

function appendError(jobId: string, generation: number, code: VoiceErrorCode): VoiceAppendAudioResponse {
  return { schemaVersion: 1, kind: "error", jobId, generation, code };
}

function terminalError(jobId: string, generation: number, code: VoiceErrorCode): VoiceTerminalResponse {
  return { schemaVersion: 1, kind: "error", jobId, generation, code };
}

function terminalNoSpeech(job: VoiceJob): VoiceTerminalResponse {
  return { schemaVersion: 1, kind: "no-speech", jobId: job.jobId, generation: job.generation };
}

function terminalCancelled(job: VoiceJob): VoiceTerminalResponse {
  return { schemaVersion: 1, kind: "cancelled", jobId: job.jobId, generation: job.generation };
}

function cleanupJob(execution: VoiceProcessExecution | undefined): Promise<boolean> {
  return execution ? execution.cancelAndWait() : Promise.resolve(true);
}
