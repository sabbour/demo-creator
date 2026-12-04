import type {
  WorkspaceFileListResult,
  WorkspaceFileOwnerRef,
  WorkspaceFileReadResult,
  WorkspaceFileSaveResult,
} from "../shared/workspace-files.js";

export interface WorkspaceFilesViewState {
  owner: WorkspaceFileOwnerRef | null;
  tab: "files" | "changes";
  snapshotRef: string;
  baseRef: string;
  list: WorkspaceFileListResult | null;
  selectedFileId: string | null;
  read: WorkspaceFileReadResult | null;
  drafts: Map<string, string>;
  conflict: {
    fileId: string;
    diskText: string;
    diskFileRevision: string;
    diskWorkspaceRevision: string;
    reason: string;
  } | null;
  error: string;
  loading: boolean;
  saving: boolean;
  loadToken: number;
}

export function createWorkspaceFilesViewState(): WorkspaceFilesViewState {
  return {
    owner: null,
    tab: "files",
    snapshotRef: "working",
    baseRef: "base",
    list: null,
    selectedFileId: null,
    read: null,
    drafts: new Map(),
    conflict: null,
    error: "",
    loading: false,
    saving: false,
    loadToken: 0,
  };
}

export function switchWorkspaceFilesOwner(
  state: WorkspaceFilesViewState,
  owner: WorkspaceFileOwnerRef,
): void {
  state.owner = owner;
  state.snapshotRef = owner.kind === "pack" && owner.lifecycle === "accepted"
    ? "accepted"
    : "working";
  state.list = null;
  state.selectedFileId = null;
  state.read = null;
  state.conflict = null;
  state.error = "";
  state.saving = false;
}

export function workspaceFileDraftKey(
  owner: WorkspaceFileOwnerRef,
  snapshotRef: string,
  fileId: string,
): string {
  const identity = owner.kind === "pack"
    ? `${owner.kind}:${owner.ownerId}:${owner.lifecycle}:${owner.version ?? ""}`
    : `${owner.kind}:${owner.ownerId}`;
  return `${identity}:${snapshotRef}:${fileId}`;
}

export function shouldAcceptWorkspaceFileResponse(
  state: WorkspaceFilesViewState,
  token: number,
  owner: WorkspaceFileOwnerRef,
  snapshotRef: string,
): boolean {
  if (state.loadToken !== token) return false;
  if (!state.owner) return false;
  if (state.owner.kind !== owner.kind || state.owner.ownerId !== owner.ownerId) return false;
  if (state.owner.kind === "pack" && owner.kind === "pack" &&
      (state.owner.lifecycle !== owner.lifecycle ||
        state.owner.version !== owner.version)) return false;
  if (state.snapshotRef !== snapshotRef) return false;
  return true;
}

export function finishWorkspaceFileSave(
  state: WorkspaceFilesViewState,
  token: number,
  owner: WorkspaceFileOwnerRef,
  snapshotRef: string,
): boolean {
  if (!shouldAcceptWorkspaceFileResponse(state, token, owner, snapshotRef)) {
    return false;
  }
  state.saving = false;
  return true;
}

export function renderWorkspaceFilesView(
  state: WorkspaceFilesViewState,
  actions: {
    onTabChange: (tab: "files" | "changes") => void;
    onRefChange: (snapshotRef: string) => void;
    onSelectFile: (fileId: string) => void;
    onDraftChange: (key: string, text: string) => void;
    onSave: () => void;
    onCancelEdit: () => void;
    onReloadConflict: () => void;
  },
): HTMLElement {
  const root = document.createElement("section");
  root.className = "file-system";
  if (state.owner) {
    root.dataset.fileOwner = `${state.owner.kind}:${state.owner.ownerId}`;
  }
  root.dataset.fileRef = state.snapshotRef;

  const header = document.createElement("div");
  header.className = "file-system-header";

  const tabs = document.createElement("div");
  tabs.className = "file-system-tabs";
  for (const tab of ["files", "changes"] as const) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `button${state.tab === tab ? " button-primary" : ""}`;
    btn.textContent = tab === "files" ? "Files" : "Changes";
    btn.addEventListener("click", () => actions.onTabChange(tab));
    tabs.append(btn);
  }
  header.append(tabs);

  if (state.list?.availableRefs.length) {
    const refSelect = document.createElement("select");
    refSelect.className = "file-ref-select";
    refSelect.setAttribute("aria-label", "Snapshot ref");
    for (const refSpec of state.list.availableRefs) {
      const opt = document.createElement("option");
      opt.value = refSpec.id;
      opt.textContent = refSpec.label;
      opt.selected = refSpec.id === state.snapshotRef;
      refSelect.append(opt);
    }
    refSelect.addEventListener("change", () => actions.onRefChange(refSelect.value));
    header.append(refSelect);
  }

  const prBadge = document.createElement("span");
  prBadge.className = "file-pr-status";
  prBadge.textContent = `PR: ${state.list?.pullRequestStatus.label ?? "Unavailable"}`;
  header.append(prBadge);
  root.append(header);

  if (state.error) {
    const err = document.createElement("p");
    err.className = "file-system-error";
    err.textContent = state.error;
    root.append(err);
  }

  const layout = document.createElement("div");
  layout.className = "file-layout";

  const listPane = document.createElement("ul");
  listPane.className = "file-list";
  const visibleFiles = (state.list?.files ?? []).filter((f) =>
    state.tab === "changes" ? f.changeKind !== "unchanged" : true,
  );
  if (!visibleFiles.length) {
    const empty = document.createElement("li");
    empty.className = "file-list-empty";
    empty.textContent = state.loading
      ? "Loading files…"
      : state.tab === "changes"
        ? "No changes against the selected base."
        : "No files in this workspace.";
    listPane.append(empty);
  } else {
    for (const file of visibleFiles) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `file-item${state.selectedFileId === file.fileId ? " active" : ""}`;
      btn.textContent = file.changeKind === "unchanged"
        ? file.displayPath
        : `${file.displayPath} (${file.changeKind})`;
      btn.addEventListener("click", () => actions.onSelectFile(file.fileId));
      li.append(btn);
      listPane.append(li);
    }
  }
  layout.append(listPane);

  const detailPane = document.createElement("div");
  detailPane.className = "file-detail";
  if (!state.read) {
    const placeholder = document.createElement("p");
    placeholder.textContent = "Select a file to inspect source, diff, or preview.";
    detailPane.append(placeholder);
  } else {
    const read = state.read;
    const title = document.createElement("h3");
    title.textContent = read.displayPath;
    detailPane.append(title);

    if (read.previewKind === "image" && read.mediaDataUrl) {
      const img = document.createElement("img");
      img.className = "file-media-preview";
      img.src = read.mediaDataUrl;
      img.alt = read.displayPath;
      detailPane.append(img);
    } else if (read.previewKind !== "text") {
      const msg = document.createElement("p");
      msg.className = "file-preview-unavailable";
      msg.textContent = read.reason ?? `Preview unavailable (${read.previewKind}).`;
      detailPane.append(msg);
    } else {
      if (read.diff?.length) {
        const diffBox = document.createElement("pre");
        diffBox.className = "file-diff";
        diffBox.textContent = read.diff
          .map((line) => {
            const prefix = line.type === "add" ? "+" : line.type === "del" ? "-" : " ";
            return `${prefix} ${line.text}`;
          })
          .join("\n");
        detailPane.append(diffBox);
      }

      const sourceBox = document.createElement("pre");
      sourceBox.className = "file-source";
      const lines = (read.text ?? "").split(/\r?\n/);
      sourceBox.textContent = lines
        .map((line, index) => `${String(index + 1).padStart(4, " ")} | ${line}`)
        .join("\n");
      detailPane.append(sourceBox);

      if (read.editable && state.owner) {
        const key = workspaceFileDraftKey(state.owner, state.snapshotRef, read.fileId);
        const draftValue = state.drafts.get(key) ?? read.text ?? "";
        const editForm = document.createElement("form");
        editForm.className = "file-edit";
        editForm.addEventListener("submit", (e) => {
          e.preventDefault();
          actions.onSave();
        });
        const textarea = document.createElement("textarea");
        textarea.id = "sample-code";
        textarea.rows = 10;
        textarea.value = draftValue;
        textarea.disabled = state.saving;
        textarea.addEventListener("input", () => {
          actions.onDraftChange(key, textarea.value);
        });
        const buttons = document.createElement("div");
        buttons.className = "file-edit-actions";
        const saveBtn = document.createElement("button");
        saveBtn.type = "submit";
        saveBtn.className = "button button-primary";
        saveBtn.textContent = state.saving ? "Saving…" : "Save";
        saveBtn.disabled = state.saving;
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "button";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", () => actions.onCancelEdit());
        buttons.append(saveBtn, cancelBtn);
        editForm.append(textarea, buttons);
        detailPane.append(editForm);

        if (state.conflict && state.conflict.fileId === read.fileId) {
          const conflictBox = document.createElement("div");
          conflictBox.className = "file-conflict";
          const cMsg = document.createElement("p");
          cMsg.textContent = state.conflict.reason;
          const diskPre = document.createElement("pre");
          diskPre.textContent = state.conflict.diskText;
          const reloadBtn = document.createElement("button");
          reloadBtn.type = "button";
          reloadBtn.className = "button";
          reloadBtn.textContent = "Reload from disk";
          reloadBtn.addEventListener("click", () => actions.onReloadConflict());
          conflictBox.append(cMsg, diskPre, reloadBtn);
          detailPane.append(conflictBox);
        }
      }
    }
  }

  layout.append(detailPane);
  root.append(layout);
  return root;
}

export function applyWorkspaceSaveResult(
  state: WorkspaceFilesViewState,
  result: WorkspaceFileSaveResult,
): void {
  if (!state.owner || !state.read) return;
  const key = workspaceFileDraftKey(state.owner, state.snapshotRef, state.read.fileId);
  if (result.kind === "saved") {
    state.read = result.read;
    state.conflict = null;
    state.error = "";
    state.drafts.delete(key);
    if (state.list) {
      state.list = {
        ...state.list,
        workspaceRevision: result.workspaceRevision,
      };
    }
  } else if (result.kind === "conflict") {
    state.conflict = {
      fileId: state.read.fileId,
      diskText: result.diskText,
      diskFileRevision: result.diskFileRevision,
      diskWorkspaceRevision: result.diskWorkspaceRevision,
      reason: result.reason,
    };
    state.error = result.reason;
  } else {
    state.error = result.reason;
  }
}
