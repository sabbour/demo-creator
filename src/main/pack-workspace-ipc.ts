import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { packIdSchema } from "../shared/packs.js";
import type { PackCreatorWorkspaceService } from "./pack-creator-workspace.js";
import type { ReferenceBrowserController, ReferenceBrowserWindow } from "./reference-browser.js";

export function registerPackWorkspaceIpc(options: {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  workspaces: PackCreatorWorkspaceService;
  browser: ReferenceBrowserController;
}): () => void {
  const requireOwner = async (window: ReferenceBrowserWindow, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("The Pack workspace owner is invalid.");
    }
    const owner = value as Record<string, unknown>;
    if (Object.keys(owner).sort().join(",") !== "ownerGeneration,revision,workspaceId" ||
        typeof owner.workspaceId !== "string" ||
        typeof owner.revision !== "number" || !Number.isSafeInteger(owner.revision) ||
        typeof owner.ownerGeneration !== "number" || !Number.isSafeInteger(owner.ownerGeneration)) {
      throw new Error("The Pack workspace owner is invalid.");
    }
    const current = await options.browser.packOwner(window);
    if (current.workspaceId !== owner.workspaceId || current.revision !== owner.revision ||
        current.ownerGeneration !== owner.ownerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    return current;
  };
  const handlers: Record<string, (window: ReferenceBrowserWindow, ...args: unknown[]) => unknown> = {
    "pack-workspace:create": async (window, brief) => {
      const snapshot = options.workspaces.create(window, brief);
      try {
        await options.workspaces.saveBrief(window, {
          workspaceId: snapshot.workspaceId,
          expectedWorkspaceRevision: snapshot.revision,
          requestId: null, candidateId: null, expectedCandidateRevision: null,
          candidateHash: null, browserEpoch: null
        });
        return snapshot;
      } catch (error) {
        options.workspaces.close(window);
        throw error;
      }
    },
    "pack-workspace:list": () => options.workspaces.listWorkspaces(),
    "pack-workspace:load": (window, id) => options.workspaces.load(window, packIdSchema.parse(id)),
    "pack-workspace:close": (window) => options.workspaces.close(window),
    "pack-workspace:references": async (window, owner) => {
      return options.workspaces.listReferences(window, await requireOwner(window, owner));
    },
    "pack-workspace:add-reference": async (window, address, owner) => {
      if (typeof address !== "string") throw new Error("Enter a website address.");
      return options.workspaces.saveReference(window, address, await requireOwner(window, owner));
    },
    "pack-workspace:owner": (window) => options.browser.packOwner(window),
    "pack-workspace:open-reference": async (window, referenceId, expected) => {
      const owner = await requireOwner(window, expected);
      return options.browser.openPackReference(window, {
        referenceId: packIdSchema.parse(referenceId),
        expectedRevision: owner.revision,
        expectedOwnerGeneration: owner.ownerGeneration
      });
    }
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    options.ipcMain.handle(channel, (event, ...args) =>
      handler(options.requireTrustedWindow(event) as ReferenceBrowserWindow, ...args));
  }
  return () => {
    for (const channel of Object.keys(handlers)) options.ipcMain.removeHandler(channel);
  };
}
