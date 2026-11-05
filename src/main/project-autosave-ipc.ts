import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { autosaveIpcChannels, type AutosaveState } from "../shared/autosave.js";
import type { ProjectAutosave } from "./project-autosave.js";

export function registerProjectAutosaveIpc(
  ipc: Pick<IpcMain, "handle">,
  autosave: ProjectAutosave,
  requireTrustedWindow: (event: IpcMainInvokeEvent) => unknown,
  publish: (state: AutosaveState) => void
): () => void {
  ipc.handle(autosaveIpcChannels.queue, (event, project: unknown, version: unknown) => {
    requireTrustedWindow(event);
    if (typeof version !== "string" || !version) throw new Error("The saved project version is required.");
    return autosave.queue(project, version);
  });
  ipc.handle(autosaveIpcChannels.flush, (event) => {
    requireTrustedWindow(event);
    return autosave.flush();
  });
  ipc.handle(autosaveIpcChannels.state, (event) => {
    requireTrustedWindow(event);
    return autosave.getState();
  });
  ipc.handle(autosaveIpcChannels.undo, (event) => {
    requireTrustedWindow(event);
    return autosave.undo();
  });
  ipc.handle(autosaveIpcChannels.redo, (event) => {
    requireTrustedWindow(event);
    return autosave.redo();
  });
  return autosave.onState(publish);
}

export async function flushAutosaveBeforeClose(
  autosave: Pick<ProjectAutosave, "flush" | "discardPending">,
  choose: (reason: string) => Promise<"retry" | "discard" | "cancel">
): Promise<boolean> {
  for (;;) {
    try {
      await autosave.flush();
      return true;
    } catch (error) {
      const choice = await choose(error instanceof Error ? error.message : String(error));
      if (choice === "cancel") return false;
      if (choice === "discard") {
        autosave.discardPending();
        return true;
      }
    }
  }
}
