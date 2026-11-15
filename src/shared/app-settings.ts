import { z } from "zod";

export const appSettingsChannels = {
  getChatModel: "app-settings:get-chat-model",
  setChatModel: "app-settings:set-chat-model",
  getRequestDiagnostics: "app-settings:get-request-diagnostics",
  setRequestDiagnostics: "app-settings:set-request-diagnostics",
  getVoicePreferences: "app-settings:get-voice-preferences",
  setVoicePreferences: "app-settings:set-voice-preferences"
} as const;

export const requestDiagnosticsSettingSchema = z.boolean();

export const chatModelPreferenceSchema = z.object({
  modelId: z.string().min(1).max(256),
  reasoningEffort: z.string().max(64)
}).strict();

export const chatModelPreferenceResultSchema = z.object({
  preference: chatModelPreferenceSchema.nullable(),
  storageError: z.string().nullable(),
  migrationWarning: z.string().nullable()
}).strict();

export type ChatModelPreference = z.infer<typeof chatModelPreferenceSchema>;
export type ChatModelPreferenceResult = z.infer<typeof chatModelPreferenceResultSchema>;
