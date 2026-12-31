import { createHash, randomUUID } from "node:crypto";
import {
  savedSpeechConfigurationSchema,
  sameSpeechIdentity,
  testSpeechRequestSchema,
  type SavedSpeechConfiguration,
  type SpeechIdentity,
  type SpeechSelection,
  type SpeechSettingsState,
} from "../shared/narration.js";

export type SpeechStatus =
  | { ready: false; reason: string }
  | { ready: true; revision: string; resourceId: string; voice: string; region: string };

export type SpeechClip = {
  wav: Buffer;
  durationMs: number;
  words: readonly { text: string; startMs: number; endMs: number }[];
};

export interface SpeechService {
  getStatus(): Promise<SpeechStatus>;
  synthesize(text: string, revision: string, signal: AbortSignal): Promise<SpeechClip>;
}

export interface SpeechProviderWord {
  text: string;
  offset100ns: number;
  duration100ns: number;
}

export interface SpeechProviderAudio {
  wav: Buffer;
  words: readonly SpeechProviderWord[];
}

export type SpeechProviderIdentity = SpeechIdentity;

export interface SpeechProvider {
  readonly unavailableReason: string | null;
  getIdentity(signal: AbortSignal): Promise<SpeechProviderIdentity>;
  assertIdentity(identity: SpeechProviderIdentity, signal: AbortSignal): Promise<void>;
  test(
    selection: SpeechSelection,
    text: string,
    signal: AbortSignal,
    identity: SpeechProviderIdentity,
  ): Promise<SpeechProviderAudio & { identity: SpeechProviderIdentity }>;
  synthesize(
    configuration: SavedSpeechConfiguration,
    text: string,
    signal: AbortSignal,
  ): Promise<SpeechProviderAudio>;
}

export interface SpeechSettingsStore {
  getSpeechConfiguration(): Promise<SavedSpeechConfiguration | null>;
  setSpeechConfiguration(configuration: SavedSpeechConfiguration): Promise<void>;
}

export class SpeechProviderError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "SpeechProviderError";
  }
}

const sampleText = "Demo Creator keeps every spoken word aligned with the story.";
const maxTextLength = 16_000;
const maxWavBytes = 24 * 1024 * 1024;
const maxWordPaddingMs = 5_000;
const defaultTimeoutMs = 30_000;
interface TestedConfiguration {
  testRevision: string;
  requestId: string;
  configuration: SavedSpeechConfiguration;
  generation: number;
}

export class SpeechNarrationService implements SpeechService {
  private tested: TestedConfiguration | null = null;
  private testGeneration = 0;
  private ready: { revision: string; requestId: string; controller: AbortController } | null = null;
  private checkedIdentity: SpeechProviderIdentity | null = null;
  private checkRequestId: string | null = null;

  constructor(
    private readonly store: SpeechSettingsStore,
    private readonly provider: SpeechProvider,
    private readonly timeoutMs = defaultTimeoutMs,
  ) {}

  async getStatus(): Promise<SpeechStatus> {
    return this.statusFor(await this.readConfiguration());
  }

  private statusFor(configuration: SavedSpeechConfiguration | null): SpeechStatus {
    if (this.provider.unavailableReason) return { ready: false, reason: this.provider.unavailableReason };
    return configuration && this.ready?.revision === configuration.revision
      ? {
          ready: true,
          revision: configuration.revision,
          resourceId: configuration.resourceId,
          voice: configuration.voice,
          region: configuration.region,
        }
      : {
          ready: false,
          reason: configuration
            ? "Test the saved Narration voice before use."
            : "Test and save a Narration voice before use.",
        };
  }

  async getSettingsState(): Promise<SpeechSettingsState> {
    const saved = await this.readConfiguration();
    const status = this.statusFor(saved);
    return {
      saved,
      tested: this.tested?.configuration ?? null,
      checkedIdentity: this.checkedIdentity && { ...this.checkedIdentity },
      ready: status.ready,
      reason: status.ready ? null : status.reason,
    };
  }

  async checkAccount(signal: AbortSignal, requestId: string = randomUUID()): Promise<SpeechSettingsState> {
    this.invalidateTest();
    const generation = this.testGeneration;
    const identity = await this.withTimeout(
      childSignal => this.provider.getIdentity(childSignal),
      signal,
    );
    throwIfAborted(signal);
    if (generation !== this.testGeneration) throw new Error("Check the Azure account again.");
    if (!this.checkedIdentity || !sameSpeechIdentity(this.checkedIdentity, identity)) this.clearReadiness();
    this.checkedIdentity = { ...identity };
    this.checkRequestId = requestId;
    return this.getSettingsState();
  }

  async test(
    value: unknown,
    signal: AbortSignal,
  ): Promise<{
    testRevision: string;
    requiresSave: boolean;
    tested: SavedSpeechConfiguration;
  } & SpeechClip> {
    const { requestId, checkedIdentity: displayed, ...selection } = testSpeechRequestSchema.parse(value);
    if (this.provider.unavailableReason) throw new Error(this.provider.unavailableReason);
    const checkedIdentity = this.checkedIdentity;
    if (!checkedIdentity || !sameSpeechIdentity(checkedIdentity, displayed)) {
      this.revokeAuthorization();
      throw new Error("Check the Azure account before testing the Narration voice.");
    }
    const generation = ++this.testGeneration;
    this.tested = null;
    const response = await this.withTimeout(
      childSignal => this.provider.test(selection, sampleText, childSignal, checkedIdentity),
      signal,
    );
    if (!sameSpeechIdentity(checkedIdentity, response.identity)) {
      this.revokeAuthorization();
      throw new Error("The Azure account changed. Check the account and test the voice again.");
    }
    const clip = validateSpeechProviderAudio(response);
    const revision = configurationRevision(selection, response.identity);
    const configuration = savedSpeechConfigurationSchema.parse({
      ...selection,
      ...response.identity,
      revision,
    });
    throwIfAborted(signal);
    if (generation !== this.testGeneration) throw new Error("The Narration test is stale. Test the current selection again.");
    const testRevision = createHash("sha256")
      .update(randomUUID())
      .digest("hex");
    const saved = await this.readConfiguration();
    throwIfAborted(signal);
    if (generation !== this.testGeneration) {
      throw new Error("The Narration test is stale. Test the current selection again.");
    }
    const requiresSave = saved?.revision !== configuration.revision;
    this.tested = requiresSave ? { testRevision, requestId, configuration, generation } : null;
    this.clearReadiness();
    if (!requiresSave) this.ready = { revision, requestId, controller: new AbortController() };
    return { testRevision, requiresSave, tested: configuration, ...clip };
  }

  cancelRequest(requestId: string): void {
    if (this.checkRequestId === requestId) this.revokeAuthorization();
    if (this.ready?.requestId === requestId) this.clearReadiness();
    if (this.tested?.requestId === requestId) this.invalidateTest();
  }

  private invalidateTest(): void {
    this.testGeneration++;
    this.tested = null;
  }

  private clearReadiness(): void {
    this.ready?.controller.abort(new Error("The Narration selection changed. Test the voice again."));
    this.ready = null;
  }

  private revokeAuthorization(): void {
    this.invalidateTest();
    this.clearReadiness();
    this.checkedIdentity = null;
    this.checkRequestId = null;
  }

  async save(testRevision: string, signal = new AbortController().signal): Promise<SpeechSettingsState> {
    const tested = this.tested;
    if (!tested || tested.testRevision !== testRevision) {
      throw new Error("The Narration selection changed or was not tested. Test it again before saving.");
    }
    await this.withTimeout(
      child => this.provider.assertIdentity(tested.configuration, child),
      signal,
    );
    throwIfAborted(signal);
    if (tested.generation !== this.testGeneration ||
        this.tested?.testRevision !== tested.testRevision) {
      throw new Error("The Narration selection changed or was not tested. Test it again before saving.");
    }
    await this.store.setSpeechConfiguration(tested.configuration);
    if (tested.generation === this.testGeneration) {
      this.ready = { revision: tested.configuration.revision, requestId: tested.requestId, controller: new AbortController() };
      this.tested = null;
    }
    return this.getSettingsState();
  }

  async synthesize(text: string, revision: string, signal: AbortSignal): Promise<SpeechClip> {
    if (!text.trim() || text.length > maxTextLength) {
      throw new Error("Narration text is empty or too long.");
    }
    if (!/^[a-f0-9]{64}$/.test(revision)) throw new Error("Narration revision is invalid.");
    if (this.provider.unavailableReason) throw new Error(this.provider.unavailableReason);
    const authorization = this.ready;
    if (!authorization || authorization.revision !== revision) {
      throw new Error("The saved Narration selection changed. Get the current revision and try again.");
    }
    const authorized = AbortSignal.any([signal, authorization.controller.signal]);
    const configuration = await this.requireCurrentRevision(revision);
    const response = await this.withTimeout(
      childSignal => this.provider.synthesize(configuration, text, childSignal),
      authorized,
    );
    const clip = validateSpeechProviderAudio(response);
    await this.requireCurrentRevision(revision);
    throwIfAborted(authorized);
    return clip;
  }

  private async readConfiguration(): Promise<SavedSpeechConfiguration | null> {
    const value = await this.store.getSpeechConfiguration();
    return value === null ? null : savedSpeechConfigurationSchema.parse(value);
  }

  private async requireCurrentRevision(revision: string): Promise<SavedSpeechConfiguration> {
    const current = await this.readConfiguration();
    if (!current ||
        current.revision !== revision ||
        this.ready?.revision !== revision) {
      throw new Error("The saved Narration selection changed. Get the current revision and try again.");
    }
    return current;
  }

  private async withTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    external: AbortSignal,
  ): Promise<T> {
    throwIfAborted(external);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectCancelled: ((error: Error) => void) | undefined;
    const cancelled = new Promise<never>((_resolve, reject) => {
      rejectCancelled = reject;
    });
    const cancel = () => {
      const error = abortError(external.reason);
      controller.abort(error);
      rejectCancelled?.(error);
    };
    external.addEventListener("abort", cancel, { once: true });
    const operationPromise = operation(controller.signal);
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new Error("Narration timed out.");
        controller.abort(error);
        reject(error);
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([operationPromise, timeout, cancelled]);
    } catch (error) {
      if (error instanceof SpeechProviderError && (error.code === "identity" || error.code === "signin")) {
        this.revokeAuthorization();
        throw error;
      }
      if (external.aborted) throw abortError(external.reason);
      if (controller.signal.aborted) throw new Error("Narration timed out.");
      if (error instanceof SpeechProviderError) throw error;
      throw new Error("Narration failed. Check the selected account, resource, region, and voice.");
    } finally {
      if (timer) clearTimeout(timer);
      external.removeEventListener("abort", cancel);
    }
  }
}

export function validateSpeechProviderAudio(response: SpeechProviderAudio): SpeechClip {
  if (!Buffer.isBuffer(response.wav) || response.wav.length === 0 || response.wav.length > maxWavBytes) {
    throw new Error("Narration audio is missing or too large.");
  }
  const wav = response.wav;
  if (wav.length < 44 ||
      wav.toString("ascii", 0, 4) !== "RIFF" ||
      wav.toString("ascii", 8, 12) !== "WAVE" ||
      wav.readUInt32LE(4) + 8 !== wav.length) {
    throw new Error("Narration audio is not a complete WAV file.");
  }
  let dataOffset = -1;
  let dataSize = 0;
  let formatValid = false;
  let formatChunks = 0;
  for (let offset = 12; offset < wav.length;) {
    if (offset + 8 > wav.length) {
      throw new Error("Narration audio contains a partial chunk header.");
    }
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > wav.length) throw new Error("Narration audio contains an incomplete chunk.");
    if (id === "fmt ") {
      formatChunks++;
      if (formatChunks > 1) throw new Error("Narration audio contains multiple format chunks.");
      formatValid = size >= 16 &&
        wav.readUInt16LE(start) === 1 &&
        wav.readUInt16LE(start + 2) === 1 &&
        wav.readUInt32LE(start + 4) === 24_000 &&
        wav.readUInt32LE(start + 8) === 48_000 &&
        wav.readUInt16LE(start + 12) === 2 &&
        wav.readUInt16LE(start + 14) === 16;
    } else if (id === "data") {
      if (dataOffset !== -1) throw new Error("Narration audio contains multiple data chunks.");
      dataOffset = start;
      dataSize = size;
    }
    const padding = size % 2;
    if (end + padding > wav.length) {
      throw new Error("Narration audio contains an incomplete chunk padding byte.");
    }
    offset = end + padding;
  }
  if (!formatValid || dataOffset < 0 || dataSize <= 0 || dataSize % 2 !== 0) {
    throw new Error("Narration audio must be nonempty 24 kHz, 16-bit mono PCM.");
  }
  const durationMs = (dataSize / 2 / 24_000) * 1000;
  if (!Array.isArray(response.words) || response.words.length > 10_000) {
    throw new Error("Narration word timing is missing or too large.");
  }
  const words = response.words.map(word => {
      if (typeof word.text !== "string" ||
          !word.text.trim() ||
          /^[\p{P}\p{S}\s]+$/u.test(word.text) ||
          word.text.length > 256 ||
          !Number.isFinite(word.offset100ns) ||
          !Number.isFinite(word.duration100ns) ||
          word.offset100ns < 0 ||
          word.duration100ns <= 0) {
        throw new Error("Narration word timing is invalid.");
      }
      return {
        text: word.text.trim(),
        startMs: word.offset100ns / 10_000,
        endMs: (word.offset100ns + word.duration100ns) / 10_000,
      };
    });
  if (words.length === 0) throw new Error("Narration word timing is empty.");
  for (let index = 1; index < words.length; index++) {
    if (words[index]!.startMs < words[index - 1]!.startMs) {
      throw new Error("Narration word times are not ordered.");
    }
  }
  if (words.some(word => word.endMs > durationMs + maxWordPaddingMs)) {
    throw new Error("Narration word timing exceeds the audio.");
  }
  return { wav: Buffer.from(wav), durationMs, words };
}

function configurationRevision(
  selection: SpeechSelection,
  identity: SpeechProviderIdentity,
): string {
  return createHash("sha256")
    .update(JSON.stringify({
      ...selection,
      ...identity,
    }))
    .digest("hex");
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError(signal.reason);
}

function abortError(reason?: unknown): Error {
  return reason instanceof Error ? reason : new Error("Narration was cancelled.");
}
