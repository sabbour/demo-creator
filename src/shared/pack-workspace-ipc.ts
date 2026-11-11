import type { PackBriefV1, PackWorkspaceSnapshotV1 } from "./pack-creator.js";
import type { PackWorkspaceListItemV1 } from "./pack-creator-api.js";
import type { ProjectReferenceOpenResultV3 } from "./reference-browser.js";

export interface PackWorkspaceApi {
  create(brief: PackBriefV1): Promise<PackWorkspaceSnapshotV1>;
  list(): Promise<PackWorkspaceListItemV1[]>;
  load(workspaceId: string): Promise<PackWorkspaceSnapshotV1 | null>;
  close(owner?: PackWorkspaceOwner | null): Promise<boolean>;
  references(owner: PackWorkspaceOwner): Promise<Array<{ referenceId: string; url: string }>>;
  addReference(address: string, owner: PackWorkspaceOwner): Promise<string>;
  owner(): Promise<PackWorkspaceOwner>;
  openReference(referenceId: string, owner: PackWorkspaceOwner): Promise<ProjectReferenceOpenResultV3>;
}

export interface PackWorkspaceOwner {
  workspaceId: string;
  revision: number;
  ownerGeneration: number;
}
