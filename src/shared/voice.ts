import { z } from "zod";

export const foundryDictationModel = "nemotron-3.5-asr-streaming-0.6b";

export const voiceShortcutSchema = z.object({
  key: z.string().min(1).max(32).refine((key) =>
    key === " " || /^[a-z0-9]$/i.test(key) ||
    ["Enter", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
      "Home", "End", "PageUp", "PageDown", "Insert", "F1", "F2", "F3", "F4", "F5", "F6",
      "F7", "F8", "F9", "F10", "F11", "F12"].includes(key)),
  ctrl: z.boolean(),
  alt: z.boolean(),
  shift: z.boolean(),
  meta: z.boolean()
}).strict()
  .refine((shortcut) => shortcut.ctrl || shortcut.alt || shortcut.shift || shortcut.meta)
  .refine((shortcut) => !(
    (shortcut.ctrl || shortcut.meta) &&
    (shortcut.key.toLowerCase() === "z" || shortcut.key.toLowerCase() === "y" ||
      (shortcut.ctrl && shortcut.key === "Enter"))
  ));

export const voicePreferencesSchema = z.object({
  deviceId: z.string().max(512).refine((deviceId) => !/[\u0000-\u001f\u007f]/.test(deviceId)),
  shortcut: voiceShortcutSchema,
  pushToTalk: z.boolean(),
  selectedModel: z.literal(foundryDictationModel)
}).strict();

export type VoiceShortcut = z.infer<typeof voiceShortcutSchema>;
export type VoicePreferences = z.infer<typeof voicePreferencesSchema>;

export const defaultVoicePreferences: VoicePreferences = Object.freeze({
  deviceId: "",
  shortcut: { key: " ", ctrl: true, alt: false, shift: true, meta: false },
  pushToTalk: false,
  selectedModel: foundryDictationModel
});

export function parseVoicePreferences(value: unknown): VoicePreferences {
  return voicePreferencesSchema.parse(value);
}

export const voiceLimits = Object.freeze({
  sampleRateHz: 16_000,
  channels: 1,
  bytesPerSample: 2,
  maxChunkBytes: 64 * 1024,
  maxPcmBytes: 38_400_000,
  maxAudioSeconds: 1_200,
  maxBufferedPcmBytes: 16 * 1024 * 1024,
  maxTranscriptCodeUnits: 16_000,
  maxComposerCodeUnits: 12_000,
  maxCombinedOutputBytes: 64 * 1024,
  processDeadlineMs: 180_000,
  sdkOperationDeadlineMs: 15_000,
  cleanupDeadlineMs: 15_000,
  maxModelBytes: 512 * 1024 * 1024,
  inferenceThreads: 2,
  committedMemoryBytes: 2 * 1024 * 1024 * 1024
});

export const voiceIpcChannels = Object.freeze({
  setupStatus: "voice:setup-status",
  setupStart: "voice:setup-start",
  setupCancel: "voice:setup-cancel",
  setupChanged: "voice:setup-changed",
  start: "voice:start",
  appendAudio: "voice:append-audio",
  finishInput: "voice:finish-input",
  cancel: "voice:cancel",
  changed: "voice:changed",
  installModel: "voice:install-model",
  cancelModelInstall: "voice:cancel-model-install",
  openMicrophonePreferences: "voice:open-microphone-preferences"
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
  "cleanup-failed",
  "network",
  "disk",
  "model-not-found"
] as const;

export type VoiceErrorCode = (typeof voiceErrorCodes)[number];

const safeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const identifier = z.string().min(1).max(128);

export const voiceStartRequestSchema = z.object({
  schemaVersion: z.literal(1),
  projectId: identifier.optional(),
  editionIds: z.array(identifier).min(1).max(100).optional(),
  draftRevision: safeInteger,
  selectionRevision: safeInteger,
  allowDownload: z.boolean(),
  downloadOnly: z.boolean().optional()
}).strict().refine(({ projectId, editionIds }) =>
  (projectId === undefined) === (editionIds === undefined)
).refine(({ allowDownload, downloadOnly }) => !downloadOnly || allowDownload);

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

export interface LocalVoiceStatus {
  schemaVersion: 1;
  available: boolean;
  modelInstalled: boolean;
  runtime: string;
  model: string;
  description: string;
  destination: string;
  licenseNotes: string[];
}

export type VoiceModelInstallResult =
  | { kind: "installed"; version: number }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

export interface VoiceSetupStatus {
  schemaVersion: 1;
  disclosureId: string;
  ready: boolean;
  downloadEnabled: boolean;
  executionEnabled: boolean;
  setup: VoiceSetupProgress;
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

export interface VoiceSetupProgress {
  phase: "idle" | "downloading" | "verifying" | "installing" | "files-downloaded" | "cancelled" | "error";
  setupId: string | null;
  receivedBytes: number;
  expectedBytes: number;
  stage: "runtime-download" | "runtime-verification" | "model-download" | "model-verification" | "installation" | null;
  error: "network" | "disk" | "digest" | "archive" | "permission" | "cleanup" | null;
}

export const voiceSetupStartRequestSchema = z.object({
  schemaVersion: z.literal(1),
  disclosureId: z.string().uuid()
}).strict();

export const voiceSetupCancelRequestSchema = z.object({
  schemaVersion: z.literal(1),
  setupId: z.string().uuid()
}).strict();

export type VoiceSetupStartRequest = z.infer<typeof voiceSetupStartRequestSchema>;
export type VoiceSetupCancelRequest = z.infer<typeof voiceSetupCancelRequestSchema>;

export type VoiceSetupStartResponse =
  | { schemaVersion: 1; kind: "started"; setupId: string }
  | { schemaVersion: 1; kind: "error"; code: "not-ready" | "busy" | "stale-consent" };

export type VoiceSetupCancelResponse =
  | { schemaVersion: 1; kind: "cancelled"; setupId: string }
  | { schemaVersion: 1; kind: "error"; setupId: string; code: "stale-job" | "cleanup-failed" };

export interface VoiceSetupChangedEvent {
  schemaVersion: 1;
  setup: VoiceSetupProgress;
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
  onDictationChanged?(listener: (event: VoiceDictationChangedEvent) => void): () => void;
}

export interface VoiceDictationChangedEvent {
  schemaVersion: 1;
  jobId: string;
  generation: number;
  phase: "loading" | "downloading" | "ready" | "transcript" | "cancelled" | "error";
  captureCommand?: "finish";
  progress?: number;
  text?: string;
  code?: VoiceErrorCode;
  message?: string;
}

export interface VoiceSetupApi {
  startLocalVoiceSetup(request: VoiceSetupStartRequest): Promise<VoiceSetupStartResponse>;
  cancelLocalVoiceSetup(request: VoiceSetupCancelRequest): Promise<VoiceSetupCancelResponse>;
  onLocalVoiceSetupChanged(listener: (event: VoiceSetupChangedEvent) => void): () => void;
}

export function parseVoiceStartRequest(value: unknown): VoiceStartRequest {
  return voiceStartRequestSchema.parse(value);
}

export function parseVoiceSetupStartRequest(value: unknown): VoiceSetupStartRequest {
  return voiceSetupStartRequestSchema.parse(value);
}

export function parseVoiceSetupCancelRequest(value: unknown): VoiceSetupCancelRequest {
  return voiceSetupCancelRequestSchema.parse(value);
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
