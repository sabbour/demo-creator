import { voiceLimits } from "../shared/voice.js";
import type {
  VoiceCaptureProvider,
  VoiceCaptureSession
} from "./voice-controller.js";

export type VoiceCaptureFailure =
  | "permission-denied"
  | "device-lost"
  | "capture-error"
  | "invalid-audio"
  | "audio-limit"
  | "backpressure";

export class VoiceCaptureError extends Error {
  constructor(readonly code: VoiceCaptureFailure) {
    super(code);
  }
}

export interface VoiceCapturePlatform {
  getUserMedia(deviceId?: string): Promise<MediaStream>;
  createAudioContext(): AudioContext;
}

export class BrowserVoiceCaptureProvider implements VoiceCaptureProvider {
  constructor(
    private readonly platform: VoiceCapturePlatform = browserPlatform(),
    private readonly selectedDeviceId: () => string | undefined = () => undefined,
    private readonly onDeviceFallback: () => void = () => undefined
  ) {}

  async start(
    onPcm: (pcm: ArrayBuffer) => Promise<void>,
    onError: (error: VoiceCaptureError) => void,
    onDurationLimit: () => void
  ): Promise<VoiceCaptureSession> {
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    try {
      const deviceId = this.selectedDeviceId();
      try {
        stream = await this.platform.getUserMedia(deviceId);
      } catch (error) {
        if (!deviceId || !isMissingDevice(error)) throw error;
        this.onDeviceFallback();
        stream = await this.platform.getUserMedia();
      }
      if (stream.getAudioTracks().length === 0) throw new VoiceCaptureError("device-lost");
      context = this.platform.createAudioContext();
      if (!Number.isFinite(context.sampleRate) || context.sampleRate < 8_000 || context.sampleRate > 192_000) {
        throw new VoiceCaptureError("capture-error");
      }

      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(16_384, 2, 1);
      const session = new BrowserVoiceCaptureSession(
        stream,
        context,
        source,
        processor,
        context.sampleRate,
        onPcm,
        onError,
        onDurationLimit
      );
      source.connect(processor);
      processor.connect(context.destination);
      processor.onaudioprocess = (event) => session.process(event);
      return session;
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (context && context.state !== "closed") await context.close().catch(() => undefined);
      throw mapCaptureError(error);
    }
  }
}

export class LinearPcmResampler {
  private readonly step: number;
  private position = 0;
  private previous: number | null = null;
  private finished = false;

  constructor(sourceSampleRate: number) {
    if (!Number.isFinite(sourceSampleRate) || sourceSampleRate < 8_000 || sourceSampleRate > 192_000) {
      throw new VoiceCaptureError("capture-error");
    }
    this.step = sourceSampleRate / voiceLimits.sampleRateHz;
  }

  process(input: Float32Array): number[] {
    if (this.finished) throw new VoiceCaptureError("invalid-audio");
    if (input.length === 0) return [];
    const samples = this.previous === null
      ? input
      : prependSample(this.previous, input);
    const output: number[] = [];

    while (this.position + 1 < samples.length) {
      const left = Math.floor(this.position);
      const fraction = this.position - left;
      const first = samples[left]!;
      const second = samples[left + 1]!;
      if (!Number.isFinite(first) || !Number.isFinite(second)) {
        throw new VoiceCaptureError("invalid-audio");
      }
      output.push(first + (second - first) * fraction);
      this.position += this.step;
    }
    this.position -= samples.length - 1;
    this.previous = samples[samples.length - 1]!;
    if (!Number.isFinite(this.position) || this.position < 0 || this.position >= this.step) {
      throw new VoiceCaptureError("invalid-audio");
    }
    return output;
  }

  finish(): number[] {
    if (this.finished) return [];
    this.finished = true;
    return this.previous !== null && this.position === 0 ? [this.previous] : [];
  }
}

export function encodePcm16(samples: readonly number[]): ArrayBuffer {
  if (samples.length * voiceLimits.bytesPerSample > voiceLimits.maxChunkBytes) {
    throw new VoiceCaptureError("audio-limit");
  }
  const buffer = new ArrayBuffer(samples.length * voiceLimits.bytesPerSample);
  const view = new DataView(buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index]!;
    if (!Number.isFinite(value)) throw new VoiceCaptureError("invalid-audio");
    const clamped = Math.max(-1, Math.min(1, value));
    const pcm = clamped < 0 ? Math.round(clamped * 32_768) : Math.round(clamped * 32_767);
    view.setInt16(index * 2, pcm, true);
  }
  return buffer;
}

class BrowserVoiceCaptureSession implements VoiceCaptureSession {
  private readonly resampler: LinearPcmResampler;
  private sampleBuffer: number[] = [];
  private outputSamples = 0;
  private pendingWrite: Promise<void> | null = null;
  private releasePromise: Promise<void> | null = null;
  private graphDisconnected = false;
  private closeAttempted = false;
  private stopped = false;
  private durationLimitReached = false;
  private failureReported = false;

  constructor(
    private readonly stream: MediaStream,
    private readonly context: AudioContext,
    private readonly source: MediaStreamAudioSourceNode,
    private readonly processor: ScriptProcessorNode,
    sourceSampleRate: number,
    private readonly onPcm: (pcm: ArrayBuffer) => Promise<void>,
    private readonly onError: (error: VoiceCaptureError) => void,
    private readonly onDurationLimit: () => void
  ) {
    this.resampler = new LinearPcmResampler(sourceSampleRate);
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", this.onTrackEnded);
    }
  }

  process(event: AudioProcessingEvent): void {
    if (this.stopped) return;
    if (this.pendingWrite) {
      this.fail(new VoiceCaptureError("backpressure"));
      return;
    }
    try {
      silenceOutput(event.outputBuffer);
      const mono = downmix(event.inputBuffer);
      const resampled = this.resampler.process(mono);
      for (const sample of resampled) {
        if (this.outputSamples >= voiceLimits.maxPcmBytes / voiceLimits.bytesPerSample) {
          this.reachDurationLimit();
          return;
        }
        if (this.sampleBuffer.length === voiceLimits.maxChunkBytes / voiceLimits.bytesPerSample) {
          this.flush();
        }
        this.sampleBuffer.push(sample);
        this.outputSamples += 1;
        if (this.sampleBuffer.length === voiceLimits.maxChunkBytes / voiceLimits.bytesPerSample) {
          this.flush();
        }
      }
      if (this.outputSamples >= voiceLimits.maxPcmBytes / voiceLimits.bytesPerSample) {
        this.reachDurationLimit();
      }
    } catch (error) {
      this.fail(mapCaptureError(error));
    }
  }

  async stopAndRelease(): Promise<void> {
    await this.releaseGraph();
    if (this.pendingWrite) await this.pendingWrite;
    if (this.outputSamples < voiceLimits.maxPcmBytes / voiceLimits.bytesPerSample) {
      for (const sample of this.resampler.finish()) {
        if (this.sampleBuffer.length === voiceLimits.maxChunkBytes / voiceLimits.bytesPerSample) {
          this.flush();
        }
        this.sampleBuffer.push(sample);
        this.outputSamples += 1;
      }
    }
    if (this.sampleBuffer.length > 0) this.flush();
    if (this.pendingWrite) await this.pendingWrite;
    this.sampleBuffer = [];
  }

  async cancelAndRelease(): Promise<void> {
    await this.releaseGraph();
    if (this.pendingWrite) await this.pendingWrite.catch(() => undefined);
    this.sampleBuffer.fill(0);
    this.sampleBuffer = [];
  }

  private flush(): void {
    if (this.sampleBuffer.length === 0) return;
    if (this.pendingWrite) throw new VoiceCaptureError("backpressure");
    const pcm = encodePcm16(this.sampleBuffer);
    this.sampleBuffer = [];
    const pending = this.onPcm(pcm).finally(() => {
      if (this.pendingWrite === pending) this.pendingWrite = null;
    });
    this.pendingWrite = pending;
    void pending.catch((error: unknown) => this.fail(mapCaptureError(error)));
  }

  private async releaseGraph(): Promise<void> {
    if (this.releasePromise) return this.releasePromise;
    this.stopped = true;
    if (!this.graphDisconnected) {
      this.processor.onaudioprocess = null;
      for (const track of this.stream.getAudioTracks()) {
        track.removeEventListener("ended", this.onTrackEnded);
        track.stop();
      }
      this.source.disconnect();
      this.processor.disconnect();
      this.graphDisconnected = true;
    }

    let release: Promise<void>;
    if (this.context.state === "closed" && !this.closeAttempted) {
      release = Promise.resolve();
    } else {
      this.closeAttempted = true;
      release = this.context.close().then(() => undefined);
    }
    this.releasePromise = release;
    try {
      await release;
    } catch (error) {
      if (this.releasePromise === release) this.releasePromise = null;
      throw error;
    }
  }

  private fail(error: VoiceCaptureError): void {
    if ((this.stopped && !this.durationLimitReached) || this.failureReported) return;
    this.failureReported = true;
    void this.cancelAndRelease().then(
      () => this.onError(error),
      () => this.onError(new VoiceCaptureError("capture-error"))
    );
  }

  private reachDurationLimit(): void {
    if (this.durationLimitReached || this.stopped) return;
    this.durationLimitReached = true;
    void this.stopAndRelease().then(
      () => this.onDurationLimit(),
      (error: unknown) => this.fail(mapCaptureError(error))
    );
  }

  private readonly onTrackEnded = (): void => {
    if (!this.stopped) this.fail(new VoiceCaptureError("device-lost"));
  };
}

function downmix(buffer: AudioBuffer): Float32Array {
  if (buffer.numberOfChannels < 1 || buffer.length < 1) {
    throw new VoiceCaptureError("device-lost");
  }
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const mono = new Float32Array(buffer.length);
  for (let sampleIndex = 0; sampleIndex < buffer.length; sampleIndex += 1) {
    let value = 0;
    for (const channel of channels) {
      const sample = channel[sampleIndex]!;
      if (!Number.isFinite(sample)) throw new VoiceCaptureError("invalid-audio");
      value += sample;
    }
    mono[sampleIndex] = value / channels.length;
  }
  return mono;
}

function prependSample(value: number, input: Float32Array): Float32Array {
  const result = new Float32Array(input.length + 1);
  result[0] = value;
  result.set(input, 1);
  return result;
}

function silenceOutput(buffer: AudioBuffer): void {
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    buffer.getChannelData(channel).fill(0);
  }
}

function mapCaptureError(error: unknown): VoiceCaptureError {
  if (error instanceof VoiceCaptureError) return error;
  const name = error && typeof error === "object" && "name" in error
    ? String((error as { name?: unknown }).name)
    : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new VoiceCaptureError("permission-denied");
  }
  if (name === "NotFoundError" || name === "NotReadableError" || name === "OverconstrainedError") {
    return new VoiceCaptureError("device-lost");
  }
  return new VoiceCaptureError("capture-error");
}

function isMissingDevice(error: unknown): boolean {
  const name = error && typeof error === "object" && "name" in error
    ? String((error as { name?: unknown }).name)
    : "";
  return name === "NotFoundError" || name === "OverconstrainedError";
}

function browserPlatform(): VoiceCapturePlatform {
  return {
    getUserMedia: (deviceId) => navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { deviceId: { exact: deviceId } } : true
    }),
    createAudioContext: () => new AudioContext()
  };
}
