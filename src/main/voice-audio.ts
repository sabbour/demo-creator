import { voiceLimits } from "../shared/voice.js";

export class VoiceAudioError extends Error {
  constructor(readonly code: "invalid-audio" | "audio-limit") {
    super(code);
  }
}

export function copyPcmChunk(value: ArrayBuffer): Uint8Array {
  if (!(value instanceof ArrayBuffer) || value.byteLength === 0 || value.byteLength % 2 !== 0) {
    throw new VoiceAudioError("invalid-audio");
  }
  if (value.byteLength > voiceLimits.maxChunkBytes) {
    throw new VoiceAudioError("audio-limit");
  }
  return new Uint8Array(value.slice(0));
}

export function buildPcmWav(chunks: readonly Uint8Array[], expectedPcmBytes: number): Uint8Array {
  if (!Number.isSafeInteger(expectedPcmBytes) || expectedPcmBytes <= 0 || expectedPcmBytes % 2 !== 0) {
    throw new VoiceAudioError("invalid-audio");
  }
  if (expectedPcmBytes > voiceLimits.maxPcmBytes) {
    throw new VoiceAudioError("audio-limit");
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  if (total !== expectedPcmBytes) {
    throw new VoiceAudioError("invalid-audio");
  }

  const wav = new Uint8Array(44 + total);
  const view = new DataView(wav.buffer);
  wav.set([0x52, 0x49, 0x46, 0x46], 0);
  view.setUint32(4, 36 + total, true);
  wav.set([0x57, 0x41, 0x56, 0x45], 8);
  wav.set([0x66, 0x6d, 0x74, 0x20], 12);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, voiceLimits.channels, true);
  view.setUint32(24, voiceLimits.sampleRateHz, true);
  view.setUint32(28, voiceLimits.sampleRateHz * voiceLimits.channels * voiceLimits.bytesPerSample, true);
  view.setUint16(32, voiceLimits.channels * voiceLimits.bytesPerSample, true);
  view.setUint16(34, voiceLimits.bytesPerSample * 8, true);
  wav.set([0x64, 0x61, 0x74, 0x61], 36);
  view.setUint32(40, total, true);

  let offset = 44;
  for (const chunk of chunks) {
    wav.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return wav;
}

export function isSilentPcm(chunks: readonly Uint8Array[]): boolean {
  for (const chunk of chunks) {
    for (const byte of chunk) {
      if (byte !== 0) return false;
    }
  }
  return true;
}
