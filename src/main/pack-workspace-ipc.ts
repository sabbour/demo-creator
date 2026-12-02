import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { packIdSchema } from "../shared/packs.js";
import type { PackCreatorWorkspaceService } from "./pack-creator-workspace.js";
import type { ReferenceBrowserController, ReferenceBrowserWindow } from "./reference-browser.js";
import type { PackWorkspaceOwner } from "../shared/pack-workspace-ipc.js";
import {
  packWorkspaceImportChannel,
  type PackImportResult,
} from "../shared/pack-workspace-ipc.js";
import type { PackLibraryStore } from "./pack-library-store.js";
import { inspectPackImportZip } from "./pack-import.js";

export function parsePackWorkspaceOwner(value: unknown): PackWorkspaceOwner {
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
  return {
    workspaceId: owner.workspaceId,
    revision: owner.revision,
    ownerGeneration: owner.ownerGeneration,
  };
}

export function registerPackWorkspaceIpc(options: {
  ipcMain: Pick<IpcMain, "handle" | "removeHandler">;
  requireTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow;
  workspaces: PackCreatorWorkspaceService;
  browser: ReferenceBrowserController;
  library?: PackLibraryStore;
  pickPackImport?: (window: BrowserWindow) => Promise<string | null>;
  onImported?(): void;
}): () => void {
  const requireOwner = async (window: ReferenceBrowserWindow, value: unknown) => {
    const owner = parsePackWorkspaceOwner(value);
    const current = await options.browser.packOwner(window);
    if (current.workspaceId !== owner.workspaceId || current.revision !== owner.revision ||
        current.ownerGeneration !== owner.ownerGeneration) {
      throw new Error("The Pack workspace owner changed.");
    }
    return current;
  };
  const handlers: Record<string, (window: ReferenceBrowserWindow, ...args: unknown[]) => unknown> = {
    "pack-workspace:create": (window, brief) => options.workspaces.createSaved(window, brief),
    "pack-workspace:list": () => options.workspaces.listWorkspaces(),
    "pack-workspace:load": (window, id) => options.workspaces.load(window, packIdSchema.parse(id)),
    "pack-workspace:close": (window, owner) =>
      options.workspaces.close(window, owner == null ? owner : parsePackWorkspaceOwner(owner)),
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
  options.ipcMain.handle(packWorkspaceImportChannel, async (event): Promise<PackImportResult> => {
    const window = options.requireTrustedWindow(event);
    if (!options.library || !options.pickPackImport) throw new Error("Pack import is unavailable.");
    const selected = await options.pickPackImport(window);
    if (!selected) return { kind: "cancelled" };
    try {
      const inspected = await inspectPackImportZip(selected);
      const result = await options.library.importPortable(inspected.portableRecord, inspected.draft);
      options.onImported?.();
      return {
        kind: result.kind,
        record: result.record,
        binding: {
          ownerId: result.record.packId,
          packId: result.record.packId,
          version: result.record.version,
          contentHash: result.record.contentHash,
        },
        warnings: [],
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "The Pack could not be imported.";
      if (/different Pack version/i.test(reason)) {
        return { kind: "conflict", reason };
      }
      if (/dependency|icon Pack.*missing|not.*installed|exact/i.test(reason)) {
        return { kind: "dependency", reason };
      }
      if (/zip|archive|path|file|record|manifest|hash|changed|validation|inventory|schema|unsupported/i.test(reason)) {
        return { kind: "invalid", reason };
      }
      return { kind: "retryable", reason };
    }
  });
  return () => {
    options.ipcMain.removeHandler(packWorkspaceImportChannel);
    for (const channel of Object.keys(handlers)) options.ipcMain.removeHandler(channel);
  };
}
