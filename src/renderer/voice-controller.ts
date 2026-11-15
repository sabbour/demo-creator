import {
  voiceLimits,
  voiceErrorCodes,
  type VoiceCancelRequest,
  type VoiceDictationApi,
  type VoiceDictationChangedEvent,
  type VoiceErrorCode,
  type VoiceStartRequest,
  type VoiceStartResponse,
  type VoiceTerminalResponse
} from "../shared/voice.js";

export type VoicePhase =
  | "idle"
  | "requesting-permission"
  | "preparing"
  | "recording"
  | "transcribing"
  | "cancelling"
  | "cancelled"
  | "review"
  | "error";

export type VoiceControllerError =
  | VoiceErrorCode
  | "permission-denied"
  | "device-lost"
  | "capture-error";

export interface VoiceComposerSnapshot {
  projectId: string | null;
  editionIds: readonly string[];
  contextId?: string;
  text: string;
  draftRevision: number;
  selectionRevision: number;
  selectionStart: number;
  selectionEnd: number;
  composing: boolean;
}

export interface VoiceComposerPort {
  snapshot(): VoiceComposerSnapshot;
  insertPlainText(text: string, start: number, end: number): boolean;
  focus(): void;
}

export interface VoiceCaptureSession {
  stopAndRelease(): Promise<void>;
  cancelAndRelease(): Promise<void>;
}

export interface VoiceCaptureProvider {
  start(
    onPcm: (pcm: ArrayBuffer) => Promise<void>,
    onError: (error: VoiceCaptureErrorInfo) => void,
    onDurationLimit: () => void
  ): Promise<VoiceCaptureSession>;
}

export interface VoiceCaptureErrorInfo {
  code: VoiceControllerError;
}

export interface VoiceControllerState {
  phase: VoicePhase;
  error?: VoiceControllerError;
  notice?: string;
  transcript?: string;
  preparation?: "loading" | "downloading";
  progress?: number;
  preview?: string;
  detail?: string;
}

interface CapturedDraft {
  projectId: string | null;
  editionIds: string[];
  contextId?: string;
  text: string;
  draftRevision: number;
  selectionRevision: number;
  selectionStart: number;
  selectionEnd: number;
}

interface ActiveJob {
  jobId: string;
  generation: number;
  localRun: number;
}

export class LocalVoiceController {
  private currentState: VoiceControllerState = { phase: "idle" };
  private suppressNotifications = false;
  private capturedDraft: CapturedDraft | null = null;
  private activeJob: ActiveJob | null = null;
  private captureSession: VoiceCaptureSession | null = null;
  private pendingStartResponse: Promise<VoiceStartResponse> | null = null;
  private pendingCaptureStart: Promise<VoiceCaptureSession> | null = null;
  private reviewTarget: { projectId: string | null; editionIds: string[]; contextId?: string } | null = null;
  private localRun = 0;
  private nextSequence = 0;
  private acceptedPcmBytes = 0;
  private appendPending = false;
  private queuedAudio: ArrayBuffer[] = [];
  private queuedAudioBytes = 0;
  private audioDrain: Promise<void> | null = null;
  private earlyUpdates: VoiceDictationChangedEvent[] = [];
  private cleanupBlocked = false;
  private targetInvalidated = false;
  private cancellation: { job: ActiveJob; promise: Promise<boolean> } | null = null;

  constructor(
    private readonly api: VoiceDictationApi,
    private readonly capture: VoiceCaptureProvider,
    private readonly composer: VoiceComposerPort,
    private readonly onChange: () => void = () => undefined
  ) {
    api.onDictationChanged?.((event) => this.receiveUpdate(event));
  }

  private get current(): VoiceControllerState {
    return this.currentState;
  }

  private set current(state: VoiceControllerState) {
    this.currentState = state;
    if (!this.suppressNotifications) this.onChange();
  }

  get state(): VoiceControllerState {
    return { ...this.current };
  }

  get sendBlocked(): boolean {
    return this.cleanupBlocked ||
      this.current.phase === "requesting-permission" ||
      this.current.phase === "preparing" ||
      this.current.phase === "recording" ||
      this.current.phase === "transcribing" ||
      this.current.phase === "cancelling";
  }

  async start(snapshot = this.composer.snapshot(), allowDownload = false): Promise<boolean> {
    if (this.activeJob || this.sendBlocked || this.current.phase === "review") return false;
    const captured = captureDraft(snapshot);
    if (!captured) {
      this.current = { phase: "error", error: "capture-error" };
      return false;
    }

    this.current = { phase: "requesting-permission" };
    this.capturedDraft = captured;
    this.targetInvalidated = false;
    this.nextSequence = 0;
    this.acceptedPcmBytes = 0;
    this.appendPending = false;
    this.queuedAudio = [];
    this.queuedAudioBytes = 0;
    this.earlyUpdates = [];
    this.cleanupBlocked = false;
    const localRun = ++this.localRun;
    const startRequest: VoiceStartRequest = {
      schemaVersion: 1,
      ...(captured.projectId ? {
        projectId: captured.projectId,
        editionIds: [...captured.editionIds]
      } : {}),
      draftRevision: captured.draftRevision,
      selectionRevision: captured.selectionRevision,
      allowDownload
    };

    let captureStart: Promise<VoiceCaptureSession> | null = null;
    try {
      captureStart = this.capture.start(
        (pcm) => this.queueAudio(localRun, pcm),
        (error) => {
          if (this.localRun !== localRun) return;
          if (this.activeJob) void this.cancelActive(this.activeJob, error.code);
          else void this.cancelPending(error.code);
        },
        () => {
          if (this.activeJob && this.localRun === localRun) {
            this.current = { ...this.current, notice: "Maximum recording length reached" };
            void this.stop();
          }
        }
      );
      this.pendingCaptureStart = captureStart;
      const session = await captureStart;
      if (this.localRun !== localRun) return false;
      this.captureSession = session;
    } catch (error) {
      if (this.localRun === localRun) {
        this.capturedDraft = null;
        this.current = { phase: "error", error: captureFailureCode(error) };
      }
      return false;
    } finally {
      if (captureStart && this.pendingCaptureStart === captureStart) this.pendingCaptureStart = null;
    }

    if (!sameTarget(captured, this.composer.snapshot())) {
      await this.cancelPending("cancelled");
      return false;
    }

    let response: VoiceStartResponse;
    let startPromise: Promise<VoiceStartResponse> | null = null;
    try {
      startPromise = this.api.startDictation(startRequest);
      this.pendingStartResponse = startPromise;
      response = await startPromise;
    } catch {
      if (this.localRun === localRun) await this.cancelPending("not-ready");
      return false;
    } finally {
      if (startPromise && this.pendingStartResponse === startPromise) this.pendingStartResponse = null;
    }
    if (this.localRun !== localRun) return false;
    if (response.kind === "error") {
      await this.cancelPending(response.code);
      return false;
    }

    const job: ActiveJob = {
      jobId: response.jobId,
      generation: response.generation,
      localRun
    };
    this.activeJob = job;
    this.current = this.api.onDictationChanged
      ? { phase: "preparing", preparation: "loading" }
      : { phase: "recording" };
    this.drainAudio(job);
    for (const update of this.earlyUpdates.splice(0)) this.receiveUpdate(update);
    return this.activeJob === job;
  }

  async stop(): Promise<VoiceTerminalResponse | null> {
    const job = this.activeJob;
    const session = this.captureSession;
    if (!job || !session || (this.current.phase !== "recording" && this.current.phase !== "preparing")) return null;

    this.current = { phase: "transcribing" };
    try {
      await session.stopAndRelease();
      while (this.audioDrain) await this.audioDrain;
    } catch {
      await this.cancelActive(job, "capture-error");
      return null;
    }
    if (this.activeJob !== job || this.localRun !== job.localRun) return null;

    let result: VoiceTerminalResponse;
    try {
      result = await this.api.finishDictationInput({
        schemaVersion: 1,
        jobId: job.jobId,
        generation: job.generation,
        chunkCount: this.nextSequence,
        totalPcmBytes: this.acceptedPcmBytes
      });
    } catch {
      await this.cancelActive(job, "engine-failed");
      return null;
    }
    if (this.activeJob !== job || this.localRun !== job.localRun) return null;
    this.captureSession = null;

    if (result.kind === "transcript") {
      this.acceptTranscript(result.text);
    } else if (result.kind === "no-speech") {
      this.clearJob(job);
      this.current = { phase: "idle", notice: "No speech detected" };
    } else if (result.kind === "error") {
      this.cleanupBlocked = result.code === "cleanup-failed";
      if (!this.cleanupBlocked) this.clearJob(job);
      this.current = { phase: "error", error: result.code };
    } else {
      this.clearJob(job);
      this.current = { phase: "cancelled" };
    }
    return result;
  }

  async cancel(): Promise<void> {
    const job = this.activeJob;
    if (!job) {
      if (this.current.phase === "requesting-permission") {
        await this.cancelPending("cancelled");
        return;
      }
      this.discardReview();
      this.current = { phase: "cancelled" };
      return;
    }
    await this.cancelActive(job, "cancelled");
  }

  async retryCleanup(): Promise<boolean> {
    const job = this.activeJob;
    if (!this.cleanupBlocked) return false;
    this.current = { phase: "cancelling" };
    if (!job) return this.cancelPending("cancelled");
    return this.cancelActive(job, "cancelled");
  }

  async onTargetChanged(): Promise<void> {
    if (this.targetInvalidated) return;
    const snapshot = this.composer.snapshot();
    const target = this.activeJob || this.pendingStartResponse || this.pendingCaptureStart ||
      this.current.phase === "requesting-permission"
      ? this.capturedDraft
      : this.reviewTarget;
    if (!target || sameTarget(target, snapshot)) return;
    this.targetInvalidated = true;
    this.suppressNotifications = true;
    try {
      this.discardReview();
      if (this.activeJob || this.current.phase === "requesting-permission") await this.cancel();
    } finally {
      this.suppressNotifications = false;
      this.onChange();
    }
  }

  insertTranscript(): boolean {
    const transcript = this.current.transcript;
    const target = this.reviewTarget;
    if (this.current.phase !== "review" || !transcript || !target) return false;
    const snapshot = this.composer.snapshot();
    if (!sameTarget(target, snapshot) || snapshot.composing || !validSelection(snapshot)) {
      this.discardReview();
      this.current = { phase: "idle" };
      return false;
    }
    if (resultLength(snapshot.text, snapshot.selectionStart, snapshot.selectionEnd, transcript) >
        voiceLimits.maxComposerCodeUnits) {
      return false;
    }
    if (!this.composer.insertPlainText(transcript, snapshot.selectionStart, snapshot.selectionEnd)) {
      return false;
    }
    this.discardReview();
    this.composer.focus();
    this.current = { phase: "idle" };
    return true;
  }

  discardReview(): void {
    this.reviewTarget = null;
    if (this.current.phase === "review") this.current = { phase: "idle" };
    if (!this.activeJob) this.capturedDraft = null;
  }

  beforeSend(): boolean {
    if (this.sendBlocked) return false;
    this.discardReview();
    return true;
  }

  private queueAudio(localRun: number, pcm: ArrayBuffer): Promise<void> {
    if (this.localRun !== localRun) return Promise.reject(new Error("The voice session ended."));
    if (!(pcm instanceof ArrayBuffer) || !pcm.byteLength || pcm.byteLength % 2 !== 0 ||
        pcm.byteLength > voiceLimits.maxChunkBytes) {
      return Promise.reject(new VoiceControllerFailure("invalid-audio"));
    }
    if (this.queuedAudioBytes + pcm.byteLength > voiceLimits.maxBufferedPcmBytes) {
      return Promise.reject(new VoiceControllerFailure("backpressure"));
    }
    this.queuedAudio.push(pcm);
    this.queuedAudioBytes += pcm.byteLength;
    if (this.activeJob) this.drainAudio(this.activeJob);
    return Promise.resolve();
  }

  private drainAudio(job: ActiveJob): void {
    if (this.audioDrain || !this.queuedAudio.length) return;
    const draining = (async () => {
      while (this.queuedAudio.length && this.activeJob === job && this.localRun === job.localRun) {
        const pcm = this.queuedAudio.shift()!;
        this.queuedAudioBytes -= pcm.byteLength;
        await this.appendAudio(job, pcm);
      }
    })();
    this.audioDrain = draining;
    void draining.then(
      () => {
        if (this.audioDrain === draining) this.audioDrain = null;
        if (this.activeJob === job && this.queuedAudio.length) this.drainAudio(job);
      },
      () => {
        if (this.audioDrain === draining) this.audioDrain = null;
      }
    );
  }

  private receiveUpdate(event: VoiceDictationChangedEvent): void {
    const job = this.activeJob;
    if (!job) {
      if (this.pendingStartResponse && this.earlyUpdates.length < 32) this.earlyUpdates.push(event);
      return;
    }
    if (event.jobId !== job.jobId || event.generation !== job.generation || this.localRun !== job.localRun) return;
    if (event.phase === "error") {
      void this.cancelActive(job, event.code ?? "engine-failed", event.message);
    } else if (event.phase === "transcript") {
      this.current = { ...this.current, preview: event.text ?? "" };
    } else if (event.phase === "ready") {
      if (this.current.phase === "preparing") {
        this.current = { phase: "recording", ...(this.current.preview === undefined ? {} : { preview: this.current.preview }) };
      }
      if (event.captureCommand === "finish") void this.stop();
    } else if (this.current.phase === "preparing") {
      this.current = {
        phase: "preparing",
        preparation: event.phase,
        ...(event.progress === undefined ? {} : { progress: event.progress }),
        ...(this.current.preview === undefined ? {} : { preview: this.current.preview })
      };
    }
  }

  private async appendAudio(job: ActiveJob, pcm: ArrayBuffer): Promise<void> {
    if (this.activeJob !== job || this.localRun !== job.localRun) {
      throw new Error("The local voice job is no longer active.");
    }
    if (this.appendPending) {
      void this.cancelActive(job, "backpressure");
      throw new Error("Local audio backpressure.");
    }
    this.appendPending = true;
    try {
      if (!(pcm instanceof ArrayBuffer) || pcm.byteLength === 0 || pcm.byteLength % 2 !== 0) {
        throw new VoiceControllerFailure("invalid-audio");
      }
      if (pcm.byteLength > voiceLimits.maxChunkBytes) {
        throw new VoiceControllerFailure("audio-limit");
      }
      if (this.acceptedPcmBytes + pcm.byteLength > voiceLimits.maxPcmBytes) {
        throw new VoiceControllerFailure("audio-limit");
      }

      const response = await this.api.appendDictationAudio({
        schemaVersion: 1,
        jobId: job.jobId,
        generation: job.generation,
        sequence: this.nextSequence,
        pcm
      });
      if (this.activeJob !== job || this.localRun !== job.localRun) {
        throw new Error("The local voice job is no longer active.");
      }
      if (response.kind === "error") {
        if (response.code === "cleanup-failed") this.cleanupBlocked = true;
        throw new VoiceControllerFailure(response.code);
      }
      if (
        response.nextSequence !== this.nextSequence + 1 ||
        response.acceptedPcmBytes !== this.acceptedPcmBytes + pcm.byteLength
      ) {
        throw new Error("Invalid local audio acknowledgement.");
      }
      this.nextSequence = response.nextSequence;
      this.acceptedPcmBytes = response.acceptedPcmBytes;
    } catch (error) {
      if (this.activeJob === job && this.localRun === job.localRun) {
        const code = error instanceof VoiceControllerFailure ? error.code : "backpressure";
        void this.cancelActive(job, code);
      }
      throw error;
    } finally {
      this.appendPending = false;
    }
  }

  private acceptTranscript(text: string): void {
    const job = this.activeJob;
    const captured = this.capturedDraft;
    if (!job || !captured || text.length > voiceLimits.maxTranscriptCodeUnits) {
      if (job) this.clearJob(job);
      this.current = { phase: "error", error: "output-limit" };
      return;
    }
    const current = this.composer.snapshot();
    if (!sameTarget(captured, current)) {
      this.clearJob(job);
      this.current = { phase: "idle" };
      return;
    }

    const unchanged = current.draftRevision === captured.draftRevision &&
      current.selectionRevision === captured.selectionRevision &&
      !current.composing;
    if (
      unchanged &&
      resultLength(captured.text, captured.selectionStart, captured.selectionEnd, text) <=
        voiceLimits.maxComposerCodeUnits &&
      this.composer.insertPlainText(text, captured.selectionStart, captured.selectionEnd)
    ) {
      this.composer.focus();
      this.clearJob(job);
      this.current = { phase: "idle" };
      return;
    }

    this.reviewTarget = {
      projectId: captured.projectId,
      editionIds: [...captured.editionIds],
      ...(captured.contextId === undefined ? {} : { contextId: captured.contextId })
    };
    this.clearJob(job);
    this.current = { phase: "review", transcript: text };
  }

  private cancelActive(
    job: ActiveJob,
    error: VoiceControllerError | "cancelled",
    detail?: string
  ): Promise<boolean> {
    if (this.cancellation?.job === job) return this.cancellation.promise;
    if (this.activeJob !== job) return Promise.resolve(false);
    let resolve!: (value: boolean) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<boolean>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    const cancellation = { job, promise };
    this.cancellation = cancellation;
    void this.cancelActiveOnce(job, error, detail).then((value) => {
      if (this.cancellation === cancellation) this.cancellation = null;
      resolve(value);
    }, (reason: unknown) => {
      if (this.cancellation === cancellation) this.cancellation = null;
      reject(reason);
    });
    return promise;
  }

  private async cancelActiveOnce(
    job: ActiveJob,
    error: VoiceControllerError | "cancelled",
    detail?: string
  ): Promise<boolean> {
    this.localRun += 1;
    this.queuedAudio = [];
    this.queuedAudioBytes = 0;
    this.current = { phase: "cancelling" };

    const cancelRequest: VoiceCancelRequest = {
      schemaVersion: 1,
      jobId: job.jobId,
      generation: job.generation
    };
    const cancelPromise = this.api.cancelDictation(cancelRequest).catch(() => null);
    const releaseCapture = async () => {
      const pendingStart = this.pendingCaptureStart;
      if (pendingStart) {
        let lateSession: VoiceCaptureSession | null = null;
        try {
          lateSession = await pendingStart;
        } catch {
          if (this.pendingCaptureStart === pendingStart) this.pendingCaptureStart = null;
        }
        if (lateSession) {
          if (this.pendingCaptureStart === pendingStart) this.pendingCaptureStart = null;
          if (!this.captureSession) this.captureSession = lateSession;
        }
      }

      const session = this.captureSession;
      if (session) {
        await session.cancelAndRelease();
        if (this.captureSession === session) this.captureSession = null;
      }
    };

    const [cancelResult, captureResult] = await Promise.allSettled([cancelPromise, releaseCapture()]);
    const cancellation = cancelResult.status === "fulfilled" ? cancelResult.value : null;
    if (captureResult.status === "rejected") {
      this.cleanupBlocked = true;
      this.current = { phase: "error", error: "cleanup-failed" };
      return false;
    }
    if (!cancellation || cancellation.kind === "error") {
      this.cleanupBlocked = true;
      this.current = { phase: "error", error: "cleanup-failed" };
      return false;
    }
    this.cleanupBlocked = false;
    this.clearJob(job);
    if (error === "cancelled") this.current = { phase: "cancelled" };
    else this.current = { phase: "error", error, ...(detail ? { detail } : {}) };
    return true;
  }

  private async cancelPending(error: VoiceControllerError | "cancelled"): Promise<boolean> {
    const pendingCapture = this.pendingCaptureStart;
    const pendingStart = this.pendingStartResponse;
    this.localRun += 1;
    this.current = { phase: "cancelling" };
    this.queuedAudio = [];
    this.queuedAudioBytes = 0;
    const release = async () => {
      const session = this.captureSession ?? (pendingCapture ? await pendingCapture.catch(() => null) : null);
      if (session) {
        this.captureSession = session;
        await session.cancelAndRelease();
        if (this.captureSession === session) this.captureSession = null;
      }
    };
    const cancelStart = async () => {
      const response = pendingStart ? await pendingStart.catch(() => null) : null;
      if (response?.kind !== "started") return;
      const job: ActiveJob = { jobId: response.jobId, generation: response.generation, localRun: this.localRun };
      this.activeJob = job;
      const result = await this.api.cancelDictation({
        schemaVersion: 1, jobId: job.jobId, generation: job.generation
      });
      if (result.kind === "error") throw new Error("Voice cleanup failed.");
      if (this.activeJob === job) this.activeJob = null;
    };
    const [released, cancelled] = await Promise.allSettled([release(), cancelStart()]);
    this.capturedDraft = null;
    if (released.status === "rejected" || cancelled.status === "rejected") {
      this.cleanupBlocked = true;
      this.current = { phase: "error", error: "cleanup-failed" };
      return false;
    }
    this.cleanupBlocked = false;
    this.current = error === "cancelled" ? { phase: "cancelled" } : { phase: "error", error };
    return true;
  }

  private clearJob(job: ActiveJob): void {
    if (this.activeJob !== job) return;
    this.activeJob = null;
    this.captureSession = null;
    this.pendingCaptureStart = null;
    this.capturedDraft = null;
    this.nextSequence = 0;
    this.acceptedPcmBytes = 0;
    this.appendPending = false;
    this.queuedAudio = [];
    this.queuedAudioBytes = 0;
  }
}

function captureDraft(snapshot: VoiceComposerSnapshot): CapturedDraft | null {
  const hasProjectTarget = snapshot.projectId !== null || snapshot.editionIds.length > 0;
  if (
    (hasProjectTarget && (!snapshot.projectId || snapshot.editionIds.length === 0)) ||
    !Number.isSafeInteger(snapshot.draftRevision) ||
    snapshot.draftRevision < 0 ||
    !Number.isSafeInteger(snapshot.selectionRevision) ||
    snapshot.selectionRevision < 0 ||
    snapshot.composing ||
    !validSelection(snapshot)
  ) {
    return null;
  }
  return {
    projectId: snapshot.projectId,
    editionIds: [...snapshot.editionIds],
    ...(snapshot.contextId === undefined ? {} : { contextId: snapshot.contextId }),
    text: snapshot.text,
    draftRevision: snapshot.draftRevision,
    selectionRevision: snapshot.selectionRevision,
    selectionStart: snapshot.selectionStart,
    selectionEnd: snapshot.selectionEnd
  };
}

function validSelection(snapshot: VoiceComposerSnapshot): boolean {
  return Number.isSafeInteger(snapshot.selectionStart) &&
    Number.isSafeInteger(snapshot.selectionEnd) &&
    snapshot.selectionStart >= 0 &&
    snapshot.selectionEnd >= snapshot.selectionStart &&
    snapshot.selectionEnd <= snapshot.text.length;
}

function sameTarget(
  target: { projectId: string | null; editionIds: readonly string[]; contextId?: string },
  snapshot: VoiceComposerSnapshot
): boolean {
  return target.projectId === snapshot.projectId &&
    target.contextId === snapshot.contextId &&
    target.editionIds.length === snapshot.editionIds.length &&
    target.editionIds.every((editionId, index) => editionId === snapshot.editionIds[index]);
}

function resultLength(text: string, start: number, end: number, transcript: string): number {
  return text.length - (end - start) + transcript.length;
}

function captureFailureCode(error: unknown): VoiceControllerError {
  if (!error || typeof error !== "object" || !("code" in error)) return "permission-denied";
  const code = (error as { code?: unknown }).code;
  if (typeof code !== "string") return "permission-denied";
  return (voiceErrorCodes as readonly string[]).includes(code) ||
    code === "permission-denied" ||
    code === "device-lost" ||
    code === "capture-error"
      ? code as VoiceControllerError
      : "permission-denied";
}

class VoiceControllerFailure extends Error {
  constructor(readonly code: VoiceErrorCode) {
    super(code);
  }
}
