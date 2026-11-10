import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import type { ReferenceBrowserWindow } from "./reference-browser.js";

export interface PackBrowserOwnerBinding {
  readonly kind: "pack-workspace";
  readonly window: ReferenceBrowserWindow;
  readonly workspaceId: string;
  readonly revision: number;
  readonly ownerRequestId: string;
  readonly ownerGeneration: number;
  readonly canonicalWorkspaceDirectory: string | null;
  readonly directoryDevice: bigint | null;
  readonly directoryInode: bigint | null;
}

export class PackCreatorBrowserOwnerRegistry {
  private readonly owners = new WeakMap<ReferenceBrowserWindow, PackBrowserOwnerBinding>();
  private readonly windows = new Map<string, ReferenceBrowserWindow>();
  private readonly generations = new WeakMap<ReferenceBrowserWindow, number>();
  private readonly lifecycleCleanup = new WeakMap<ReferenceBrowserWindow, () => void>();
  private readonly listeners = new Set<(window: ReferenceBrowserWindow) => void>();

  bind(
    window: ReferenceBrowserWindow,
    workspaceId: string,
    revision: number,
    workspaceDirectory: string | null = null
  ): PackBrowserOwnerBinding {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      throw new Error("A closed window cannot own a Pack workspace.");
    }
    if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/u.test(workspaceId) ||
        !Number.isSafeInteger(revision) || revision < 0) {
      throw new Error("The Pack workspace identity is invalid.");
    }
    const identity = workspaceDirectory === null ? null : readDirectoryIdentity(workspaceDirectory);
    const assigned = this.windows.get(workspaceId);
    if (assigned && assigned !== window) throw new Error("The Pack workspace is already open.");
    const previous = this.owners.get(window);
    if (previous?.workspaceId === workspaceId && revision < previous.revision) {
      throw new Error("The Pack workspace revision is stale.");
    }
    if (previous?.workspaceId === workspaceId && previous.revision === revision &&
        sameDirectory(previous, identity)) return previous;
    const generation = (this.generations.get(window) ?? 0) + 1;
    if (!Number.isSafeInteger(generation)) throw new Error("The Pack workspace owner is unavailable.");
    const binding: PackBrowserOwnerBinding = Object.freeze({
      kind: "pack-workspace",
      window,
      workspaceId,
      revision,
      ownerRequestId: randomUUID(),
      ownerGeneration: generation,
      canonicalWorkspaceDirectory: identity?.directory ?? null,
      directoryDevice: identity?.device ?? null,
      directoryInode: identity?.inode ?? null
    });
    if (previous) this.windows.delete(previous.workspaceId);
    this.generations.set(window, generation);
    this.owners.set(window, binding);
    this.windows.set(workspaceId, window);
    if (!previous) this.watchLifecycle(window);
    this.publish(window);
    return binding;
  }

  clear(window: ReferenceBrowserWindow): void {
    const previous = this.owners.get(window);
    if (!previous) return;
    this.owners.delete(window);
    if (this.windows.get(previous.workspaceId) === window) this.windows.delete(previous.workspaceId);
    this.lifecycleCleanup.get(window)?.();
    this.lifecycleCleanup.delete(window);
    this.publish(window);
  }

  getBinding(window: ReferenceBrowserWindow): PackBrowserOwnerBinding | null {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      this.clear(window);
      return null;
    }

    const binding = this.owners.get(window);
    if (binding?.canonicalWorkspaceDirectory) {
      try {
        if (!sameDirectory(binding, readDirectoryIdentity(binding.canonicalWorkspaceDirectory))) {
          this.clear(window);
          return null;
        }
      } catch {
        this.clear(window);
        return null;
      }
    }
    return binding ?? null;
  }

  getCurrentOwner(window: ReferenceBrowserWindow): PackBrowserOwnerBinding | null {
    return this.getBinding(window);
  }

  assertCurrent(binding: PackBrowserOwnerBinding): void {
    if (this.getBinding(binding.window) !== binding ||
        this.windows.get(binding.workspaceId) !== binding.window) {
      throw new Error("The Pack workspace owner changed.");
    }
    if (binding.canonicalWorkspaceDirectory &&
        !sameDirectory(binding, readDirectoryIdentity(binding.canonicalWorkspaceDirectory))) {
      throw new Error("The Pack workspace directory changed.");
    }
  }

  onChanged(listener: (window: ReferenceBrowserWindow) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private watchLifecycle(window: ReferenceBrowserWindow): void {
    const contents = window.webContents;
    const close = () => this.clear(window);
    const navigation = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame && !inPlace) this.clear(window);
    };
    window.once("closed", close);
    contents.on("destroyed", close);
    contents.on("render-process-gone", close);
    contents.on("did-start-navigation", navigation);
    this.lifecycleCleanup.set(window, () => {
      window.removeListener("closed", close);
      contents.removeListener("destroyed", close);
      contents.removeListener("render-process-gone", close);
      contents.removeListener("did-start-navigation", navigation);
    });
  }

  private publish(window: ReferenceBrowserWindow): void {
    for (const listener of this.listeners) listener(window);
  }
}

function readDirectoryIdentity(directory: string): { directory: string; device: bigint; inode: bigint } {
  if (!path.isAbsolute(directory)) throw new Error("The Pack workspace directory is invalid.");
  const resolved = path.resolve(directory);
  const canonical = realpathSync(resolved);
  const normalize = (value: string) => process.platform === "win32" ? value.toLowerCase() : value;
  const info = lstatSync(resolved, { bigint: true });
  if (normalize(resolved) !== normalize(canonical) || !info.isDirectory() || info.isSymbolicLink()) {
    throw new Error("The Pack workspace directory is not canonical.");
  }
  return { directory: canonical, device: info.dev, inode: info.ino };
}

function sameDirectory(
  binding: PackBrowserOwnerBinding,
  identity: { directory: string; device: bigint; inode: bigint } | null
): boolean {
  return binding.canonicalWorkspaceDirectory === (identity?.directory ?? null) &&
    binding.directoryDevice === (identity?.device ?? null) &&
    binding.directoryInode === (identity?.inode ?? null);
}
