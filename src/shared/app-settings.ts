import { z } from "zod";

export const appSettingsChannels = {
  getChatModel: "app-settings:get-chat-model",
  setChatModel: "app-settings:set-chat-model",
  getRequestDiagnostics: "app-settings:get-request-diagnostics",
  setRequestDiagnostics: "app-settings:set-request-diagnostics",
  getVoicePreferences: "app-settings:get-voice-preferences",
  setVoicePreferences: "app-settings:set-voice-preferences",
  getPackBrowserAllSites: "app-settings:get-pack-browser-all-sites",
  setPackBrowserAllSites: "app-settings:set-pack-browser-all-sites",
  packBrowserAllSitesChanged: "app-settings:pack-browser-all-sites-changed"
} as const;

export const requestDiagnosticsSettingSchema = z.boolean();
export const packBrowserAllSitesSettingSchema = z.boolean();

export const packBrowserAllSitesStatusSchema = z.object({
  enabled: z.boolean(),
  storageError: z.string().nullable()
}).strict();
export type PackBrowserAllSitesStatus = z.infer<typeof packBrowserAllSitesStatusSchema>;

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
