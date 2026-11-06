import { z } from "zod";

export const voiceLimits = Object.freeze({
  sampleRateHz: 16_000,
  channels: 1,
  bytesPerSample: 2,
  maxChunkBytes: 64 * 1024,
  maxPcmBytes: 3_840_000,
  maxAudioSeconds: 120,
  maxTranscriptCodeUnits: 16_000,
  maxComposerCodeUnits: 12_000,
  maxCombinedOutputBytes: 64 * 1024,
  processDeadlineMs: 180_000,
  cleanupDeadlineMs: 5_000,
  maxModelBytes: 512 * 1024 * 1024,
  inferenceThreads: 2,
  committedMemoryBytes: 2 * 1024 * 1024 * 1024
});

export const voiceIpcChannels = Object.freeze({
  setupStatus: "voice:setup-status",
  start: "voice:start",
  appendAudio: "voice:append-audio",
  finishInput: "voice:finish-input",
  cancel: "voice:cancel"
});

export const voiceErrorCodes = [
  "not-ready",
  "busy",
  "stale-job",
  "invalid-audio",
  "audio-limit",
  "backpressure",
  "engine-failed",
  "invalid-output",
  "output-limit",
  "timeout",
  "resource-limit",
  "cleanup-failed"
] as const;

export type VoiceErrorCode = (typeof voiceErrorCodes)[number];

const safeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const identifier = z.string().min(1).max(128);

export const voiceStartRequestSchema = z.object({
  schemaVersion: z.literal(1),
  projectId: identifier,
  editionIds: z.array(identifier).min(1).max(100),
  draftRevision: safeInteger,
  selectionRevision: safeInteger
}).strict();

export const voiceAppendAudioRequestSchema = z.object({
  schemaVersion: z.literal(1),
  jobId: z.string().uuid(),
  generation: safeInteger,
  sequence: safeInteger,
  pcm: z.instanceof(ArrayBuffer)
}).strict();

export const voiceFinishInputRequestSchema = z.object({
  schemaVersion: z.literal(1),
  jobId: z.string().uuid(),
  generation: safeInteger,
  chunkCount: safeInteger,
  totalPcmBytes: safeInteger
}).strict();

export const voiceCancelRequestSchema = z.object({
  schemaVersion: z.literal(1),
  jobId: z.string().uuid(),
  generation: safeInteger
}).strict();

export type VoiceStartRequest = z.infer<typeof voiceStartRequestSchema>;
export type VoiceAppendAudioRequest = z.infer<typeof voiceAppendAudioRequestSchema>;
export type VoiceFinishInputRequest = z.infer<typeof voiceFinishInputRequestSchema>;
export type VoiceCancelRequest = z.infer<typeof voiceCancelRequestSchema>;

export interface VoiceSetupStatus {
  schemaVersion: 1;
  ready: boolean;
  downloadEnabled: boolean;
  executionEnabled: boolean;
  candidate: {
    engine: {
      name: string;
      version: string;
      sourceCommit: string;
      release: string;
      archiveUrl: string;
      archiveBytes: number;
      archiveSha256: string;
      license: string;
    };
    model: {
      name: string;
      language: string;
      revision: string;
      downloadUrl: string;
      bytes: number;
      sha256: string;
      license: string;
    };
    inspectedRuntimeFileCount: number;
    inspectedRuntimeBytes: number;
  };
  verificationNotice: string;
  policy: {
    language: string;
    automaticSend: false;
    inferenceThreads: number;
    committedMemoryBytes: number;
    maxModelBytes: number;
    destination: string;
    diskDisclosure: string;
  };
  licenseNotes: string[];
  openGates: string[];
}

export type VoiceStartResponse =
  | { schemaVersion: 1; kind: "started"; jobId: string; generation: number }
  | { schemaVersion: 1; kind: "error"; code: VoiceErrorCode };

export type VoiceAppendAudioResponse =
  | { schemaVersion: 1; kind: "ack"; jobId: string; generation: number; nextSequence: number; acceptedPcmBytes: number }
  | { schemaVersion: 1; kind: "error"; jobId: string; generation: number; code: VoiceErrorCode };

export type VoiceTerminalResponse =
  | { schemaVersion: 1; kind: "transcript"; jobId: string; generation: number; text: string }
  | { schemaVersion: 1; kind: "no-speech"; jobId: string; generation: number }
  | { schemaVersion: 1; kind: "cancelled"; jobId: string; generation: number }
  | { schemaVersion: 1; kind: "error"; jobId: string; generation: number; code: VoiceErrorCode };

export type VoiceCancelResponse =
  | { schemaVersion: 1; kind: "cancelled"; jobId: string; generation: number }
  | { schemaVersion: 1; kind: "error"; jobId: string; generation: number; code: VoiceErrorCode };

export interface VoiceDictationApi {
  startDictation(request: VoiceStartRequest): Promise<VoiceStartResponse>;
  appendDictationAudio(request: VoiceAppendAudioRequest): Promise<VoiceAppendAudioResponse>;
  finishDictationInput(request: VoiceFinishInputRequest): Promise<VoiceTerminalResponse>;
  cancelDictation(request: VoiceCancelRequest): Promise<VoiceCancelResponse>;
}

export function parseVoiceStartRequest(value: unknown): VoiceStartRequest {
  return voiceStartRequestSchema.parse(value);
}

export function parseVoiceAppendAudioRequest(value: unknown): VoiceAppendAudioRequest {
  return voiceAppendAudioRequestSchema.parse(value);
}

export function parseVoiceFinishInputRequest(value: unknown): VoiceFinishInputRequest {
  return voiceFinishInputRequestSchema.parse(value);
}

export function parseVoiceCancelRequest(value: unknown): VoiceCancelRequest {
  return voiceCancelRequestSchema.parse(value);
}
