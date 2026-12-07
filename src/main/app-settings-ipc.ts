import type { IpcMain, IpcMainInvokeEvent } from "electron";
import {
  appAlertSettingsSchema,
  appAlertSettingsStatusSchema,
  appSettingsChannels,
  chatModelPreferenceSchema,
  packBrowserAllSitesSettingSchema,
  requestDiagnosticsSettingSchema,
  type AppAlertSettingsStatus,
  type PackBrowserAllSitesStatus
} from "../shared/app-settings.js";
import { voicePreferencesSchema } from "../shared/voice.js";
import { appSettingsReadErrorMessage, type AppSettingsStore } from "./app-settings-store.js";

export function registerAppSettingsIpc(
  ipc: Pick<IpcMain, "handle" | "removeHandler">,
  requireTrustedWindow: (event: IpcMainInvokeEvent) => unknown,
  settings: AppSettingsStore,
  isModelAvailable: (model: string) => boolean,
  isEffortAvailable: (model: string, effort: string) => boolean,
  onPackBrowserAllSitesChanged?: (status: PackBrowserAllSitesStatus) => void,
  notificationsSupported: () => boolean = () => false,
  onAlertsChanged?: (status: AppAlertSettingsStatus) => void,
): () => void {
  ipc.handle(appSettingsChannels.getRequestDiagnostics, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Request diagnostics settings do not accept a payload.");
    return settings.getRequestDiagnostics();
  });
  ipc.handle(appSettingsChannels.setRequestDiagnostics, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Request diagnostics settings need one boolean.");
    await settings.setRequestDiagnostics(requestDiagnosticsSettingSchema.parse(args[0]));
  });
  ipc.handle(appSettingsChannels.getAlerts, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Alert settings do not accept a payload.");
    try {
      return appAlertSettingsStatusSchema.parse({
        settings: await settings.getAlerts(),
        storageError: null,
        notificationsSupported: notificationsSupported(),
      });
    } catch {
      return appAlertSettingsStatusSchema.parse({
        settings: { ...await settings.getAlerts().catch(() => ({
          decisionChime: true,
          decisionPopup: true,
          completionChime: true,
          completionPopup: true,
        })) },
        storageError: appSettingsReadErrorMessage,
        notificationsSupported: notificationsSupported(),
      });
    }
  });
  ipc.handle(appSettingsChannels.setAlerts, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Alert settings need one settings object.");
    const value = appAlertSettingsSchema.parse(args[0]);
    await settings.setAlerts(value);
    const status = appAlertSettingsStatusSchema.parse({
      settings: await settings.getAlerts(),
      storageError: null,
      notificationsSupported: notificationsSupported(),
    });
    onAlertsChanged?.(status);
    return status;
  });
  ipc.handle(appSettingsChannels.getChatModel, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Chat model settings do not accept a payload.");
    return settings.getChatModelPreference();
  });
  ipc.handle(appSettingsChannels.setChatModel, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 2) throw new Error("Chat model settings need a model and reasoning effort.");
    const preference = chatModelPreferenceSchema.parse({ modelId: args[0], reasoningEffort: args[1] });
    if (!isModelAvailable(preference.modelId)) throw new Error("Choose an available model.");
    if (preference.reasoningEffort && !isEffortAvailable(preference.modelId, preference.reasoningEffort)) {
      throw new Error("Choose a reasoning effort that is available for this model.");
    }
    await settings.setChatModelPreference(preference);
  });
  ipc.handle(appSettingsChannels.getVoicePreferences, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Voice settings do not accept a payload.");
    return settings.getVoicePreferences();
  });
  ipc.handle(appSettingsChannels.setVoicePreferences, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Voice settings need one preferences object.");
    await settings.setVoicePreferences(voicePreferencesSchema.parse(args[0]));
  });
  ipc.handle(appSettingsChannels.getPackBrowserAllSites, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Pack browser access settings do not accept a payload.");
    return settings.getPackBrowserAllSites();
  });
  ipc.handle(appSettingsChannels.setPackBrowserAllSites, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 1) throw new Error("Pack browser access settings need one boolean.");
    const enabled = packBrowserAllSitesSettingSchema.parse(args[0]);
    try {
      const status = await settings.setPackBrowserAllSites(enabled);
      onPackBrowserAllSitesChanged?.(status);
      return status;
    } catch (error) {
      if (!enabled) {
        onPackBrowserAllSitesChanged?.({ enabled: false, storageError: null });
      }
      throw error;
    }
  });
  return () => {
    ipc.removeHandler(appSettingsChannels.getRequestDiagnostics);
    ipc.removeHandler(appSettingsChannels.setRequestDiagnostics);
    ipc.removeHandler(appSettingsChannels.getChatModel);
    ipc.removeHandler(appSettingsChannels.setChatModel);
    ipc.removeHandler(appSettingsChannels.getVoicePreferences);
    ipc.removeHandler(appSettingsChannels.setVoicePreferences);
    ipc.removeHandler(appSettingsChannels.getPackBrowserAllSites);
    ipc.removeHandler(appSettingsChannels.setPackBrowserAllSites);
    ipc.removeHandler(appSettingsChannels.getAlerts);
    ipc.removeHandler(appSettingsChannels.setAlerts);
  };
}
