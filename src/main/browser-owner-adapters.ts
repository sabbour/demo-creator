import type {
  PackBrowserOwnerBinding,
  PackCreatorBrowserOwnerRegistry,
  PackWorkspaceBrowserOwnerBinding,
} from "./pack-creator-owner.js";
import type {
  ProjectBrowserOwnerBindingV3,
  ProjectReferenceOwnerResolverV3,
} from "./project-reference-owner.js";
import type {
  ProjectReferenceOpenResultV3,
  ReferenceBrowserOwnerOpenRequestV3,
} from "../shared/reference-browser.js";
import type {
  ReferenceBrowserController,
  ReferenceBrowserWindow,
} from "./reference-browser.js";

export interface BrowserOwnerToken {
  kind: "pack" | "project";
  id: string;
  generation: number;
  projectVersion?: string | undefined;
  packScopeKey?: string | undefined;
}

export interface BrowserOwnerStamp {
  id: string;
  generation: number;
  revision: string;
}

export interface BrowserOwnerAdapter {
  readonly token: BrowserOwnerToken;
  readonly approvalScope: string | null;
  readonly owner: BrowserOwnerStamp;
  assertCurrent(expected?: BrowserOwnerToken): Promise<void>;
  open(
    controller: ReferenceBrowserController,
    window: ReferenceBrowserWindow,
    additional: boolean,
  ): Promise<ProjectReferenceOpenResultV3>;
}

export function browserOwnerToken(
  binding: PackBrowserOwnerBinding | ProjectBrowserOwnerBindingV3,
): BrowserOwnerToken {
  if (binding.kind === "project") {
    return {
      kind: "project",
      id: binding.projectId,
      generation: binding.ownerGeneration,
      projectVersion: binding.projectVersion,
    };
  }
  const id = binding.kind === "pack-library"
    ? "library"
    : binding.kind === "pack-intake" ? binding.intakeId : binding.workspaceId;
  return {
    kind: "pack",
    id,
    generation: binding.ownerGeneration,
    ...(binding.packScopeKey ? { packScopeKey: binding.packScopeKey } : {}),
  };
}

export function sameBrowserOwner(
  left: BrowserOwnerToken,
  right: BrowserOwnerToken | null,
): boolean {
  return Boolean(right &&
    left.kind === right.kind &&
    left.id === right.id &&
    left.generation === right.generation &&
    left.projectVersion === right.projectVersion);
}

export function packScopeKeyForBrowserOwner(owner: BrowserOwnerToken | null): string | null {
  if (!owner || owner.kind !== "pack") return null;
  if (owner.packScopeKey) return normalizePackScopeKey(owner.packScopeKey);
  return owner.id.startsWith("intake-")
    ? `intake:${owner.id}`
    : `pack:${owner.id}`;
}

export function normalizePackScopeKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\") ||
      !/^[a-zA-Z0-9:._-]{1,160}$/u.test(trimmed)) {
    throw new Error("The Pack scope key is invalid.");
  }
  if (trimmed.startsWith("pack:") || trimmed.startsWith("intake:")) return trimmed;
  return trimmed.startsWith("intake-") ? `intake:${trimmed}` : `pack:${trimmed}`;
}

export class PackBrowserOwnerAdapter implements BrowserOwnerAdapter {
  readonly token: BrowserOwnerToken;
  readonly approvalScope: string;
  readonly owner: BrowserOwnerStamp;

  constructor(
    private readonly registry: PackCreatorBrowserOwnerRegistry,
    readonly binding: PackBrowserOwnerBinding,
  ) {
    this.token = browserOwnerToken(binding);
    this.approvalScope = packScopeKeyForBrowserOwner(this.token)!;
    this.owner = {
      id: binding.ownerRequestId,
      generation: binding.ownerGeneration,
      revision: `${this.approvalScope}:${binding.revision}`,
    };
  }

  async assertCurrent(expected = this.token): Promise<void> {
    if (!sameBrowserOwner(expected, this.token)) {
      throw new Error("The Pack browser owner changed.");
    }
    const current = this.registry.getBrowserBinding(this.binding.window);
    if (current !== this.binding) throw new Error("The Pack browser owner changed.");
    this.registry.assertCurrent(this.binding);
  }

  async open(
    controller: ReferenceBrowserController,
    window: ReferenceBrowserWindow,
    additional: boolean,
  ): Promise<ProjectReferenceOpenResultV3> {
    await this.assertCurrent();
    const request: ReferenceBrowserOwnerOpenRequestV3 = this.binding.kind === "pack-library"
      ? {
          kind: "pack-library",
          expectedRevision: 0,
          expectedOwnerGeneration: this.binding.ownerGeneration,
        }
      : {
          kind: this.binding.kind === "pack-intake" ? "pack-intake" : "pack",
          expectedRevision: this.binding.revision,
          expectedOwnerGeneration: this.binding.ownerGeneration,
        };
    return additional
      ? controller.openAdditionalOwned(window, request)
      : controller.openOwned(window, request);
  }
}

export class ProjectBrowserOwnerAdapter implements BrowserOwnerAdapter {
  readonly token: BrowserOwnerToken;
  readonly approvalScope: null = null;
  readonly owner: BrowserOwnerStamp;

  constructor(
    private readonly resolver: ProjectReferenceOwnerResolverV3,
    readonly binding: ProjectBrowserOwnerBindingV3,
  ) {
    this.token = browserOwnerToken(binding);
    this.owner = {
      id: binding.ownerRequestId,
      generation: binding.ownerGeneration,
      revision: binding.projectVersion,
    };
  }

  async assertCurrent(expected = this.token): Promise<void> {
    if (!sameBrowserOwner(expected, this.token)) {
      throw new Error("The project browser owner changed.");
    }
    await this.resolver.assertCurrent(this.binding);
    if (this.resolver.getBinding(this.binding.window) !== this.binding) {
      throw new Error("The project browser owner changed.");
    }
  }

  async open(
    controller: ReferenceBrowserController,
    window: ReferenceBrowserWindow,
    additional: boolean,
  ): Promise<ProjectReferenceOpenResultV3> {
    await this.assertCurrent();
    const request: ReferenceBrowserOwnerOpenRequestV3 = {
      kind: "project",
      expectedOwnerVersion: this.binding.projectVersion,
      expectedOwnerGeneration: this.binding.ownerGeneration,
    };
    return additional
      ? controller.openAdditionalOwned(window, request)
      : controller.openOwned(window, request);
  }
}

export async function resolveBrowserOwnerAdapter(
  window: ReferenceBrowserWindow,
  expected: BrowserOwnerToken,
  packOwners: PackCreatorBrowserOwnerRegistry,
  projectOwners: ProjectReferenceOwnerResolverV3,
): Promise<BrowserOwnerAdapter> {
  if (expected.kind === "pack") {
    const binding = packOwners.getBrowserBinding(window);
    if (!binding) throw new Error("The Pack browser owner changed.");
    const adapter = new PackBrowserOwnerAdapter(packOwners, binding);
    await adapter.assertCurrent(expected);
    return adapter;
  }
  const resolution = await projectOwners.resolve(window);
  if (resolution.kind !== "ready") throw new Error("The project browser owner changed.");
  const adapter = new ProjectBrowserOwnerAdapter(projectOwners, resolution.binding);
  await adapter.assertCurrent(expected);
  return adapter;
}
