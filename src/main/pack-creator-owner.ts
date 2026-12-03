import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import type { ReferenceBrowserWindow } from "./reference-browser.js";

export interface PackWorkspaceBrowserOwnerBinding {
  readonly kind: "pack-workspace";
  readonly window: ReferenceBrowserWindow;
  readonly workspaceId: string;
  readonly packScopeKey?: string;
  readonly revision: number;
  readonly ownerRequestId: string;
  readonly ownerGeneration: number;
  readonly canonicalWorkspaceDirectory: string | null;
  readonly directoryDevice: bigint | null;
  readonly directoryInode: bigint | null;
}

export interface PackIntakeBrowserOwnerBinding {
  readonly kind: "pack-intake";
  readonly window: ReferenceBrowserWindow;
  readonly intakeId: string;
  readonly packScopeKey?: string;
  readonly revision: number;
  readonly ownerRequestId: string;
  readonly ownerGeneration: number;
}

export interface PackLibraryBrowserOwnerBinding {
  readonly kind: "pack-library";
  readonly window: ReferenceBrowserWindow;
  readonly packScopeKey: "library";
  readonly revision: number;
  readonly ownerRequestId: string;
  readonly ownerGeneration: number;
}

export type PackBrowserOwnerBinding =
  | PackWorkspaceBrowserOwnerBinding
  | PackIntakeBrowserOwnerBinding
  | PackLibraryBrowserOwnerBinding;

export function packScopeKeyForOwner(
  owner: Pick<PackWorkspaceBrowserOwnerBinding, "kind" | "workspaceId">
    | Pick<PackIntakeBrowserOwnerBinding, "kind" | "intakeId">
    | Pick<PackLibraryBrowserOwnerBinding, "kind">,
): string {
  if (owner.kind === "pack-library") return "library";
  return owner.kind === "pack-intake"
    ? `intake:${owner.intakeId}`
    : `pack:${owner.workspaceId}`;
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
  ): PackWorkspaceBrowserOwnerBinding {
    return this.bindWorkspace(window, workspaceId, revision, workspaceDirectory);
  }

  bindWorkspace(
    window: ReferenceBrowserWindow,
    workspaceId: string,
    revision: number,
    workspaceDirectory: string | null = null
  ): PackWorkspaceBrowserOwnerBinding {
    this.assertIdentity(window, workspaceId, revision, "workspace");
    const identity = workspaceDirectory === null ? null : readDirectoryIdentity(workspaceDirectory);
    const previous = this.owners.get(window);
    if (previous?.kind === "pack-workspace" &&
        previous.workspaceId === workspaceId && previous.revision === revision &&
        sameDirectory(previous, identity)) {
      return previous;
    }
    const retained = previous?.kind === "pack-workspace" &&
        previous.workspaceId === workspaceId &&
        sameDirectory(previous, identity)
      ? {
          ownerRequestId: previous.ownerRequestId,
          ownerGeneration: previous.ownerGeneration,
        }
      : undefined;
    return this.publishBinding(window, {
      kind: "pack-workspace",
      workspaceId,
      packScopeKey: `pack:${workspaceId}`,
      revision,
      canonicalWorkspaceDirectory: identity?.directory ?? null,
      directoryDevice: identity?.device ?? null,
      directoryInode: identity?.inode ?? null
    }, retained);
  }

  bindIntake(
    window: ReferenceBrowserWindow,
    intakeId: string,
    revision: number
  ): PackIntakeBrowserOwnerBinding {
    this.assertIdentity(window, intakeId, revision, "intake");
    const previous = this.owners.get(window);
    if (previous?.kind === "pack-intake" &&
        previous.intakeId === intakeId) {
      if (previous.revision === revision) return previous;
      return this.publishBinding(window, {
        kind: "pack-intake",
        intakeId,
        packScopeKey: `intake:${intakeId}`,
        revision,
      }, {
        ownerRequestId: previous.ownerRequestId,
        ownerGeneration: previous.ownerGeneration
      });
    }

    return this.publishBinding(window, {
      kind: "pack-intake",
      intakeId,
      packScopeKey: `intake:${intakeId}`,
      revision,
    });
  }

  restoreIntake(
    window: ReferenceBrowserWindow,
    source: PackIntakeBrowserOwnerBinding,
    revision: number,
    expectedOwner?: PackWorkspaceBrowserOwnerBinding,
  ): PackIntakeBrowserOwnerBinding {
    this.assertIdentity(window, source.intakeId, revision, "intake");
    if (expectedOwner) {
      const current = this.getCurrentOwner(window);
      if (!current ||
          current.workspaceId !== expectedOwner.workspaceId ||
          current.ownerRequestId !== expectedOwner.ownerRequestId ||
          current.ownerGeneration !== expectedOwner.ownerGeneration) {
        throw new Error("The Pack workspace owner changed.");
      }
    } else if (this.getBrowserBinding(window)) {
      throw new Error("The Pack workspace owner changed.");
    }
    return this.publishBinding(window, {
      kind: "pack-intake",
      intakeId: source.intakeId,
      packScopeKey: `intake:${source.intakeId}`,
      revision,
    }, {
      ownerRequestId: source.ownerRequestId,
      ownerGeneration: source.ownerGeneration,
    });
  }

  bindLibrary(window: ReferenceBrowserWindow): PackLibraryBrowserOwnerBinding {
    const previous = this.owners.get(window);
    if (previous?.kind === "pack-library") return previous;
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      throw new Error("A closed window cannot own the Pack library.");
    }
    return this.publishBinding(window, {
      kind: "pack-library",
      packScopeKey: "library",
      revision: 0,
    });
  }

  admitLibraryToIntake(
    window: ReferenceBrowserWindow,
    intakeId: string,
  ): PackIntakeBrowserOwnerBinding {
    const previous = this.owners.get(window);
    if (previous?.kind === "pack-library") {
      this.assertIdentity(window, intakeId, 0, "intake");
      return this.publishBinding(window, {
        kind: "pack-intake",
        intakeId,
        packScopeKey: `intake:${intakeId}`,
        revision: 0,
      }, previous);
    }
    return this.bindIntake(window, intakeId, 0);
  }

  adoptIntake(
    window: ReferenceBrowserWindow,
    intake: PackIntakeBrowserOwnerBinding,
    workspaceId: string,
    revision: number,
    workspaceDirectory: string | null = null
  ): PackWorkspaceBrowserOwnerBinding {
    this.assertIdentity(window, workspaceId, revision, "workspace");
    const current = this.getBrowserBinding(window);
    if (current !== intake || current.kind !== "pack-intake") {
      throw new Error("The Pack intake owner changed.");
    }
    const identity = workspaceDirectory === null ? null : readDirectoryIdentity(workspaceDirectory);
    return this.publishBinding(window, {
      kind: "pack-workspace",
      workspaceId,
      packScopeKey: `pack:${workspaceId}`,
      revision,
      canonicalWorkspaceDirectory: identity?.directory ?? null,
      directoryDevice: identity?.device ?? null,
      directoryInode: identity?.inode ?? null
    }, {
      ownerRequestId: intake.ownerRequestId,
      ownerGeneration: intake.ownerGeneration
    });
  }

  private assertIdentity(
    window: ReferenceBrowserWindow,
    ownerId: string,
    revision: number,
    kind: "workspace" | "intake"
  ): void {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      throw new Error(`A closed window cannot own a Pack ${kind}.`);
    }
    if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/u.test(ownerId) ||
        !Number.isSafeInteger(revision) || revision < 0) {
      throw new Error(`The Pack ${kind} identity is invalid.`);
    }
    const assigned = this.windows.get(ownerKey(kind, ownerId));
    if (assigned && assigned !== window) throw new Error("The Pack workspace is already open.");
    const previous = this.owners.get(window);
    if (bindingId(previous) === ownerId && previous?.kind === `pack-${kind}` &&
        revision < previous.revision) {
      throw new Error("The Pack workspace revision is stale.");
    }
  }

  private publishBinding<T extends
    | Omit<PackWorkspaceBrowserOwnerBinding, "window" | "ownerRequestId" | "ownerGeneration">
    | Omit<PackIntakeBrowserOwnerBinding, "window" | "ownerRequestId" | "ownerGeneration">
    | Omit<PackLibraryBrowserOwnerBinding, "window" | "ownerRequestId" | "ownerGeneration">
  >(
    window: ReferenceBrowserWindow,
    value: T,
    retained?: Pick<PackBrowserOwnerBinding, "ownerRequestId" | "ownerGeneration">
  ): T & Pick<
    PackBrowserOwnerBinding, "window" | "ownerRequestId" | "ownerGeneration"
  > {
    const previous = this.owners.get(window);
    const generation = retained?.ownerGeneration ?? (this.generations.get(window) ?? 0) + 1;
    if (!Number.isSafeInteger(generation)) throw new Error("The Pack workspace owner is unavailable.");
    const binding = Object.freeze({
      ...value,
      window,
      ownerRequestId: retained?.ownerRequestId ?? randomUUID(),
      ownerGeneration: generation
    }    ) as unknown as T & Pick<PackBrowserOwnerBinding, "window" | "ownerRequestId" | "ownerGeneration">;
    if (previous && previous.kind !== "pack-library") {
      this.windows.delete(ownerKey(kindOf(previous), bindingId(previous)));
    }
    this.generations.set(window, generation);
    this.owners.set(window, binding as PackBrowserOwnerBinding);
    if (value.kind !== "pack-library") {
      this.windows.set(ownerKey(value.kind === "pack-intake" ? "intake" : "workspace", bindingId(binding as PackBrowserOwnerBinding)), window);
    }
    if (!previous) this.watchLifecycle(window);
    this.publish(window);
    return binding;
  }

  clear(window: ReferenceBrowserWindow): void {
    const previous = this.owners.get(window);
    if (!previous) return;
    this.owners.delete(window);
    if (previous.kind !== "pack-library") {
      const key = ownerKey(kindOf(previous), bindingId(previous));
      if (this.windows.get(key) === window) this.windows.delete(key);
    }
    this.lifecycleCleanup.get(window)?.();
    this.lifecycleCleanup.delete(window);
    this.publish(window);
  }

  getBrowserBinding(window: ReferenceBrowserWindow): PackBrowserOwnerBinding | null {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      this.clear(window);
      return null;
    }

    const binding = this.owners.get(window);
    if (binding?.kind === "pack-workspace" && binding.canonicalWorkspaceDirectory) {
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

  getBinding(window: ReferenceBrowserWindow): PackWorkspaceBrowserOwnerBinding | null {
    const binding = this.getBrowserBinding(window);
    return binding?.kind === "pack-workspace" ? binding : null;
  }

  getCurrentOwner(window: ReferenceBrowserWindow): PackWorkspaceBrowserOwnerBinding | null {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return null;
    const binding = this.owners.get(window);
    return binding?.kind === "pack-workspace" ? binding : null;
  }

  assertCurrent(binding: PackBrowserOwnerBinding): void {
    if (this.getBrowserBinding(binding.window) !== binding ||
        (binding.kind !== "pack-library" &&
          this.windows.get(ownerKey(kindOf(binding), bindingId(binding))) !== binding.window)) {
      throw new Error("The Pack workspace owner changed.");
    }
    if (binding.kind === "pack-workspace" && binding.canonicalWorkspaceDirectory &&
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
  const normalize = (value: string) => process.platform === "win32" ? value.toLowerCase() : value;
  const info = lstatSync(resolved, { bigint: true });
  const canonical = realpathSync(resolved);
  const parent = path.dirname(resolved);
  const expectedCanonical = parent === resolved
    ? resolved
    : path.join(realpathSync(parent), path.basename(resolved));
  if (!info.isDirectory() || info.isSymbolicLink() ||
      normalize(expectedCanonical) !== normalize(canonical)) {
    throw new Error("The Pack workspace directory is not canonical.");
  }
  return { directory: canonical, device: info.dev, inode: info.ino };
}

function sameDirectory(
  binding: PackWorkspaceBrowserOwnerBinding,
  identity: { directory: string; device: bigint; inode: bigint } | null
): boolean {
  return binding.canonicalWorkspaceDirectory === (identity?.directory ?? null) &&
    binding.directoryDevice === (identity?.device ?? null) &&
    binding.directoryInode === (identity?.inode ?? null);
}

function kindOf(binding: PackBrowserOwnerBinding): "workspace" | "intake" {
  if (binding.kind === "pack-library") throw new Error("The Pack library has no workspace key.");
  return binding.kind === "pack-intake" ? "intake" : "workspace";
}

function bindingId(binding: PackBrowserOwnerBinding | undefined): string {
  if (!binding) return "";
  if (binding.kind === "pack-library") return "library";
  return binding.kind === "pack-intake" ? binding.intakeId : binding.workspaceId;
}

function ownerKey(kind: "workspace" | "intake", id: string): string {
  return `${kind}:${id}`;
}
