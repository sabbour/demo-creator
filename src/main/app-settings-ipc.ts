import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { appSettingsChannels, chatModelPreferenceSchema } from "../shared/app-settings.js";
import type { AppSettingsStore } from "./app-settings-store.js";

export function registerAppSettingsIpc(
  ipc: Pick<IpcMain, "handle" | "removeHandler">,
  requireTrustedWindow: (event: IpcMainInvokeEvent) => unknown,
  settings: AppSettingsStore,
  isModelAvailable: (model: string) => boolean,
  isEffortAvailable: (model: string, effort: string) => boolean
): () => void {
  ipc.handle(appSettingsChannels.getChatModel, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length) throw new Error("Chat model settings do not accept a payload.");
    return settings.getChatModelPreference();
  });
  ipc.handle(appSettingsChannels.setChatModel, async (event, ...args: unknown[]) => {
    requireTrustedWindow(event);
    if (args.length !== 2) throw new Error("Chat model settings need a model and reasoning effort.");
    const preference = chatModelPreferenceSchema.parse({ modelId: args[0], reasoningEffort: args[1] });
    if (!isModelAvailable(preference.modelId)) throw new Error("Choose a model that is currently available.");
    if (preference.reasoningEffort && !isEffortAvailable(preference.modelId, preference.reasoningEffort)) {
      throw new Error("Choose a reasoning effort that is available for this model.");
    }
    await settings.setChatModelPreference(preference);
  });
  return () => {
    ipc.removeHandler(appSettingsChannels.getChatModel);
    ipc.removeHandler(appSettingsChannels.setChatModel);
  };
}
