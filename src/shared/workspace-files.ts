export const workspaceFilesIpcChannels = {
  list: "workspace-files:list",
  read: "workspace-files:read",
  save: "workspace-files:save",
} as const;

export type WorkspaceFileOwnerRef =
  | {
      kind: "project";
      ownerId: string;
    }
  | {
      kind: "pack";
      ownerId: string;
      lifecycle: "draft" | "intake" | "accepted";
      version?: string;
    };

export interface WorkspaceFileRefSpec {
  id: string;
  label: string;
  kind: "working" | "base" | "git-ref" | "accepted";
}

export type WorkspaceFileChangeKind = "unchanged" | "added" | "modified" | "deleted";

export type WorkspaceFilePreviewKind =
  | "text"
  | "image"
  | "binary"
  | "oversized"
  | "unsupported"
  | "missing"
  | "unavailable";

export interface WorkspaceFileEntry {
  fileId: string;
  displayPath: string;
  changeKind: WorkspaceFileChangeKind;
  editable: boolean;
  sizeBytes: number;
  fileRevision: string;
}

export interface WorkspaceFileListResult {
  owner: WorkspaceFileOwnerRef;
  ownerEpoch: string;
  snapshotRef: string;
  baseRef: string;
  availableRefs: WorkspaceFileRefSpec[];
  workspaceRevision: string;
  readOnly: boolean;
  pullRequestStatus: {
    available: boolean;
    label: string;
    url?: string;
  };
  files: WorkspaceFileEntry[];
}

export interface WorkspaceFileDiffLine {
  type: "context" | "add" | "del";
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface WorkspaceFileReadResult {
  owner: WorkspaceFileOwnerRef;
  ownerEpoch: string;
  snapshotRef: string;
  baseRef: string;
  fileId: string;
  displayPath: string;
  fileRevision: string;
  workspaceRevision: string;
  editable: boolean;
  previewKind: WorkspaceFilePreviewKind;
  text?: string;
  mediaDataUrl?: string;
  diff?: WorkspaceFileDiffLine[];
  reason?: string;
}

export interface WorkspaceFileListRequest {
  owner: WorkspaceFileOwnerRef;
  snapshotRef?: string;
  baseRef?: string;
}

export interface WorkspaceFileReadRequest {
  owner: WorkspaceFileOwnerRef;
  snapshotRef: string;
  baseRef?: string;
  fileId: string;
}

export interface WorkspaceFileSaveRequest {
  owner: WorkspaceFileOwnerRef;
  snapshotRef: string;
  baseRef?: string;
  fileId: string;
  expectedFileRevision: string;
  expectedWorkspaceRevision: string;
  text: string;
}

export type WorkspaceFileSaveResult =
  | {
      kind: "saved";
      read: WorkspaceFileReadResult;
      workspaceRevision: string;
    }
  | {
      kind: "conflict";
      reason: string;
      diskText: string;
      diskFileRevision: string;
      diskWorkspaceRevision: string;
    }
  | {
      kind: "error";
      reason: string;
    };
