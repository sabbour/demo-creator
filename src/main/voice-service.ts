import { randomUUID } from "node:crypto";
import {
  parseVoiceAppendAudioRequest,
  parseVoiceCancelRequest,
  parseVoiceFinishInputRequest,
  parseVoiceStartRequest,
  voiceLimits,
  type VoiceAppendAudioResponse,
  type VoiceCancelResponse,
  type VoiceErrorCode,
  type VoiceFinishInputRequest,
  type VoiceStartResponse,
  type VoiceTerminalResponse
} from "../shared/voice.js";
import { buildPcmWav, copyPcmChunk, isSilentPcm, VoiceAudioError } from "./voice-audio.js";
import type { VoiceProcessExecution, VoiceProcessOutcome } from "./voice-process-adapter.js";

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
  target: VoiceTarget;
  chunks: Uint8Array[];
  nextSequence: number;
  acceptedPcmBytes: number;
  appendPending: boolean;
  finishCounts?: FinalCounts;
  finishPromise?: Promise<VoiceTerminalResponse>;
  resolveFinish?: (result: VoiceTerminalResponse) => void;
  deadlineTimer?: ReturnType<typeof setTimeout>;
  execution?: VoiceProcessExecution;
  invalidated: boolean;
  terminalResolved: boolean;
  cleanupPromise?: Promise<boolean>;
  progressWaiters: Set<() => void>;
}

interface VoiceAdapter {
  readonly ready: boolean;
  run(wav: Uint8Array): VoiceProcessExecution;
}

export interface VoiceServiceOptions {
  adapter?: VoiceAdapter | null;
  isTargetCurrent(owner: string, projectId: string, editionIds: readonly string[]): boolean;
  getTargetGeneration?(owner: string, projectId: string, editionIds: readonly string[]): string | null;
  createJobId?: () => string;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
}

export class LocalVoiceService {
  private readonly adapter: VoiceAdapter | null;
  private readonly generations = new Map<string, number>();
  private readonly isTargetCurrent: VoiceServiceOptions["isTargetCurrent"];
  private readonly getTargetGeneration: NonNullable<VoiceServiceOptions["getTargetGeneration"]>;
  private readonly createJobId: () => string;
  private readonly setTimer: typeof setTimeout;
  private readonly clearTimer: typeof clearTimeout;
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
  }

  start(owner: string, value: unknown): VoiceStartResponse {
    let request;
    try {
      request = parseVoiceStartRequest(value);
    } catch {
      return { schemaVersion: 1, kind: "error", code: "not-ready" };
    }
    if (!owner || this.active) {
      return { schemaVersion: 1, kind: "error", code: this.active ? "busy" : "not-ready" };
    }
    const targetGeneration = this.currentTargetGeneration(owner, request.projectId, request.editionIds);
    if (!this.adapter?.ready || targetGeneration === null) {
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
      target: {
        projectId: request.projectId,
        editionIds: [...request.editionIds],
        generation: targetGeneration
      },
      chunks: [],
      nextSequence: 0,
      acceptedPcmBytes: 0,
      appendPending: false,
      invalidated: false,
      terminalResolved: false,
      progressWaiters: new Set()
    };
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

      job.chunks.push(chunk);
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
      const code: VoiceErrorCode = error instanceof VoiceAudioError ? error.code : "invalid-audio";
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

  async cancelOwner(owner: string): Promise<boolean> {
    const job = this.active;
    if (job?.owner === owner) {
      const result = await this.invalidateAndStop(job, "cancelled");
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
      if (job.acceptedPcmBytes === 0 || isSilentPcm(job.chunks)) {
        this.resolveTerminal(job, terminalNoSpeech(job));
        return;
      }

      const wav = buildPcmWav(job.chunks, job.acceptedPcmBytes);
      job.chunks = [];
      const execution = this.adapter?.run(wav);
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
    reason: "cancelled" | "stale-job" | "invalid-audio" | "audio-limit" | "backpressure" | "timeout"
  ): Promise<VoiceTerminalResponse> {
    if (!job.invalidated) {
      job.invalidated = true;
      if (job.deadlineTimer) this.clearTimer(job.deadlineTimer);
      job.chunks = [];
      this.notifyProgress(job);
    }

    const cleanup = job.cleanupPromise ??= cleanupJob(job.execution);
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
