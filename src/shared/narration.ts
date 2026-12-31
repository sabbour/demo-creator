import { z } from "zod";

export const narrationChannels = Object.freeze({
  get: "narration:get",
  test: "narration:test",
  cancelTest: "narration:cancel-test",
  save: "narration:save",
});

export const speechSelectionSchema = z.strictObject({
  resourceId: z.string().trim().min(1).max(512),
  region: z.string().trim().min(1).max(64),
  voice: z.string().trim().min(1).max(128),
});
export type SpeechSelection = z.infer<typeof speechSelectionSchema>;

export const savedSpeechConfigurationSchema = speechSelectionSchema.extend({
  account: z.string().min(1).max(256),
  tenantId: z.string().min(1).max(128),
  principalId: z.string().min(1).max(128),
  subscriptionId: z.string().min(1).max(128),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type SavedSpeechConfiguration = z.infer<typeof savedSpeechConfigurationSchema>;

export const speechSettingsStateSchema = z.strictObject({
  saved: savedSpeechConfigurationSchema.nullable(),
  tested: savedSpeechConfigurationSchema.nullable(),
  ready: z.boolean(),
  reason: z.string().max(500).nullable(),
});
export type SpeechSettingsState = z.infer<typeof speechSettingsStateSchema>;

export const testSpeechRequestSchema = speechSelectionSchema.extend({
  requestId: z.string().min(1).max(64),
}).strict();

export const speechTestResultSchema = z.strictObject({
  testRevision: z.string().regex(/^[a-f0-9]{64}$/),
  requiresSave: z.boolean(),
  tested: savedSpeechConfigurationSchema,
  wavBase64: z.string().max(32_000_000),
  durationMs: z.number().finite().positive(),
  words: z.array(z.strictObject({
    text: z.string().min(1).max(256),
    startMs: z.number().finite().nonnegative(),
    endMs: z.number().finite().positive(),
  })).min(1).max(10_000),
});
export type SpeechTestResult = z.infer<typeof speechTestResultSchema>;

export const saveSpeechRequestSchema = z.strictObject({
  testRevision: z.string().regex(/^[a-f0-9]{64}$/),
});

export const cancelSpeechTestRequestSchema = z.strictObject({
  requestId: z.string().min(1).max(64),
});
