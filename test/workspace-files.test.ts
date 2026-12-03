import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { WorkspaceFilesService } from "../src/main/workspace-files.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import { ExternalProjectEditError, type OpenProjectContext } from "../src/main/project-store.js";
import {
  applyWorkspaceSaveResult,
  createWorkspaceFilesViewState,
  shouldAcceptWorkspaceFileResponse,
  switchWorkspaceFilesOwner,
  workspaceFileDraftKey,
} from "../src/renderer/workspace-files.js";

const execFileAsync = promisify(execFile);

function makeProjectContext(projectRoot: string, version = "v1"): OpenProjectContext {
  return {
    filePath: path.join(projectRoot, "demo.yaml"),
    version,
    project: {
      id: "proj-files-1",
      name: "Files Demo",
      description: "Test",
      schemaVersion: 1,
      references: [],
      editions: [
        {
          id: "ed-1",
          name: "Main",
          story: { cues: [] },
        },
      ],
    } as unknown as OpenProjectContext["project"],
  };
}

test("WorkspaceFiles lists changes, reads text/media/binary, and rejects foreign IDs and symlinks", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ws-files-"));
  try {
    const projectRoot = path.join(dir, "project");
    const outsideFile = path.join(dir, "secret.txt");
    await mkdir(path.join(projectRoot, "references"), { recursive: true });
    await writeFile(path.join(projectRoot, "demo.yaml"), "name: Files Demo\n", "utf8");
    await writeFile(path.join(projectRoot, "references", "notes.md"), "line 1\nline 2\n", "utf8");
    await writeFile(path.join(projectRoot, "references", "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    await writeFile(path.join(projectRoot, "references", "blob.bin"), Buffer.from([0x00, 0x01, 0x02, 0x03]));
    await writeFile(outsideFile, "do not read", "utf8");
    try {
      await symlink(outsideFile, path.join(projectRoot, "references", "escape.txt"));
    } catch {
      // Symlink creation may require elevated privileges on some Windows setups.
    }

    let context = makeProjectContext(projectRoot, "v1");
    const service = new WorkspaceFilesService({
      projectStore: {
        hasOpenProject: () => true,
        getOpenProjectContext: () => context,
        save: async () => ({ version: "v2", warnings: [] }),
        withProjectWriteLock: async (action) => action(),
      },
    });

    const list = await service.list({ owner: { kind: "project", ownerId: "proj-files-1" } });
    assert.equal(list.pullRequestStatus.available, false);
    assert.equal(list.pullRequestStatus.label, "Unavailable");
    assert.ok(list.files.some((f) => f.displayPath === "demo.yaml"));
    assert.ok(list.files.some((f) => f.displayPath === "references/notes.md"));
    assert.ok(!list.files.some((f) => f.displayPath === "references/escape.txt"));

    const notesEntry = list.files.find((f) => f.displayPath === "references/notes.md")!;
    const notesRead = await service.read({
      owner: { kind: "project", ownerId: "proj-files-1" },
      snapshotRef: list.snapshotRef,
      fileId: notesEntry.fileId,
    });
    assert.equal(notesRead.previewKind, "text");
    assert.equal(notesRead.text, "line 1\nline 2\n");
    assert.equal(notesRead.editable, true);

    const pngEntry = list.files.find((f) => f.displayPath === "references/shot.png")!;
    const pngRead = await service.read({
      owner: { kind: "project", ownerId: "proj-files-1" },
      snapshotRef: list.snapshotRef,
      fileId: pngEntry.fileId,
    });
    assert.equal(pngRead.previewKind, "image");
    assert.ok(pngRead.mediaDataUrl?.startsWith("data:image/png;base64,"));
    assert.equal(pngRead.editable, false);

    const binEntry = list.files.find((f) => f.displayPath === "references/blob.bin")!;
    const binRead = await service.read({
      owner: { kind: "project", ownerId: "proj-files-1" },
      snapshotRef: list.snapshotRef,
      fileId: binEntry.fileId,
    });
    assert.equal(binRead.previewKind, "binary");
    assert.equal(binRead.editable, false);

    // Foreign owner rejection
    await assert.rejects(
      () =>
        service.read({
          owner: { kind: "project", ownerId: "other-project" },
          snapshotRef: list.snapshotRef,
          fileId: notesEntry.fileId,
        }),
      /does not match/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("WorkspaceFiles saves atomically, detects concurrent write conflicts, and blocks immutable Pack edits", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ws-files-save-"));
  try {
    const projectRoot = path.join(dir, "project");
    const packDraftRoot = path.join(dir, "pack-draft");
    const packAcceptedRoot = path.join(dir, "pack-accepted");
    const packBaseRoot = path.join(dir, "pack-base");
    await mkdir(path.join(projectRoot, "references"), { recursive: true });
    await mkdir(packDraftRoot, { recursive: true });
    await mkdir(packAcceptedRoot, { recursive: true });
    await mkdir(packBaseRoot, { recursive: true });

    await writeFile(path.join(projectRoot, "demo.yaml"), "name: Files Demo\n", "utf8");
    await writeFile(path.join(projectRoot, "references", "notes.md"), "initial\n", "utf8");
    await writeFile(path.join(packBaseRoot, "pack.json"), '{"name":"Pack"}\n', "utf8");
    await writeFile(path.join(packDraftRoot, "pack.json"), '{"name":"Pack","v":1}\n', "utf8");
    await writeFile(path.join(packAcceptedRoot, "pack.json"), '{"name":"Pack","accepted":true}\n', "utf8");

    let projectVersion = "v1";
    let packRev = "1";
    let context = makeProjectContext(projectRoot, projectVersion);
    const service = new WorkspaceFilesService({
      projectStore: {
        hasOpenProject: () => true,
        getOpenProjectContext: () => context,
        save: async (_val, expectedVersion) => {
          if (expectedVersion !== projectVersion) throw new ExternalProjectEditError();
          projectVersion = "v2";
          context = makeProjectContext(projectRoot, projectVersion);
          return { version: projectVersion, warnings: [] };
        },
        withProjectWriteLock: async (action) => action(),
      },
      resolvePackOwner: async (owner) => {
        if (owner.lifecycle === "accepted") {
          return {
            ownerId: owner.ownerId,
            lifecycle: "accepted",
            version: owner.version ?? "1.0.0",
            rootDirectory: packAcceptedRoot,
            workspaceRevision: "1.0.0",
            ownerEpoch: "pack:accepted:1.0.0",
            readOnly: true,
          };
        }
        return {
          ownerId: owner.ownerId,
          lifecycle: "draft",
          rootDirectory: packDraftRoot,
          baseDirectory: packBaseRoot,
          workspaceRevision: packRev,
          ownerEpoch: `pack:draft:${packRev}`,
          readOnly: false,
          saveTextFile: async (relPath, text, expectedRev) => {
            if (expectedRev !== packRev) throw new Error("Revision mismatch");
            await writeFile(path.join(packDraftRoot, relPath), text, "utf8");
            packRev = "2";
            return { workspaceRevision: packRev };
          },
        };
      },
    });

    // Save Project companion text file
    const projList = await service.list({ owner: { kind: "project", ownerId: "proj-files-1" } });
    const notesEntry = projList.files.find((f) => f.displayPath === "references/notes.md")!;
    const saved = await service.saveTextEdit({
      owner: { kind: "project", ownerId: "proj-files-1" },
      snapshotRef: "working",
      fileId: notesEntry.fileId,
      expectedFileRevision: notesEntry.fileRevision,
      expectedWorkspaceRevision: projList.workspaceRevision,
      text: "updated\n",
    });
    assert.equal(saved.kind, "saved");

    // Concurrent external write -> conflict, preserves disk & returns diskText
    await writeFile(path.join(projectRoot, "references", "notes.md"), "external edit\n", "utf8");
    const conflict = await service.saveTextEdit({
      owner: { kind: "project", ownerId: "proj-files-1" },
      snapshotRef: "working",
      fileId: notesEntry.fileId,
      expectedFileRevision: notesEntry.fileRevision,
      expectedWorkspaceRevision: projList.workspaceRevision,
      text: "stale overwrite\n",
    });
    assert.equal(conflict.kind, "conflict");
    if (conflict.kind === "conflict") {
      assert.equal(conflict.diskText, "external edit\n");
    }

    // Pack draft diff & save
    const packList = await service.list({
      owner: { kind: "pack", ownerId: "pack-1", lifecycle: "draft" },
    });
    const packJson = packList.files.find((f) => f.displayPath === "pack.json")!;
    assert.equal(packJson.changeKind, "modified");
    const packSaved = await service.saveTextEdit({
      owner: { kind: "pack", ownerId: "pack-1", lifecycle: "draft" },
      snapshotRef: "working",
      fileId: packJson.fileId,
      expectedFileRevision: packJson.fileRevision,
      expectedWorkspaceRevision: packList.workspaceRevision,
      text: '{"name":"Pack","v":2}\n',
    });
    assert.equal(packSaved.kind, "saved");

    // Immutable accepted Pack edit is rejected
    const acceptedList = await service.list({
      owner: { kind: "pack", ownerId: "pack-1", lifecycle: "accepted", version: "1.0.0" },
    });
    const acceptedFile = acceptedList.files[0]!;
    const acceptedSave = await service.saveTextEdit({
      owner: { kind: "pack", ownerId: "pack-1", lifecycle: "accepted", version: "1.0.0" },
      snapshotRef: "accepted",
      fileId: acceptedFile.fileId,
      expectedFileRevision: acceptedFile.fileRevision,
      expectedWorkspaceRevision: acceptedList.workspaceRevision,
      text: "mutated",
    });
    assert.equal(acceptedSave.kind, "error");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Renderer WorkspaceFiles state discards stale reads and preserves drafts on conflict", () => {
  const state = createWorkspaceFilesViewState();
  state.owner = { kind: "project", ownerId: "p1" };
  state.snapshotRef = "working";
  state.loadToken = 2;

  assert.equal(
    shouldAcceptWorkspaceFileResponse(state, 1, { kind: "project", ownerId: "p1" }, "working"),
    false,
  );
  assert.equal(
    shouldAcceptWorkspaceFileResponse(state, 2, { kind: "project", ownerId: "p2" }, "working"),
    false,
  );
  assert.equal(
    shouldAcceptWorkspaceFileResponse(state, 2, { kind: "project", ownerId: "p1" }, "working"),
    true,
  );

  const key = workspaceFileDraftKey(state.owner, "working", "f1");
  state.drafts.set(key, "my unsaved draft");
  state.read = {
    owner: state.owner,
    ownerEpoch: "p1:v1",
    snapshotRef: "working",
    baseRef: "base",
    fileId: "f1",
    displayPath: "demo.yaml",
    fileRevision: "r1",
    workspaceRevision: "v1",
    editable: true,
    previewKind: "text",
    text: "old",
  };
  applyWorkspaceSaveResult(state, {
    kind: "conflict",
    reason: "Changed on disk.",
    diskText: "new disk text",
    diskFileRevision: "r2",
    diskWorkspaceRevision: "v2",
  });
  assert.equal(state.drafts.get(key), "my unsaved draft");
  assert.equal(state.conflict?.diskText, "new disk text");

  // Switching owner clears stale list, selection, read, and conflict immediately.
  state.list = {
    owner: state.owner,
    ownerEpoch: "p1:v1",
    snapshotRef: "working",
    baseRef: "base",
    availableRefs: [],
    workspaceRevision: "v1",
    readOnly: false,
    pullRequestStatus: { available: false, label: "Unavailable" },
    files: [],
  };
  state.selectedFileId = "f1";
  switchWorkspaceFilesOwner(state, { kind: "project", ownerId: "p2" });
  assert.equal(state.list, null);
  assert.equal(state.selectedFileId, null);
  assert.equal(state.read, null);
  assert.equal(state.conflict, null);
});

test("WorkspaceFiles scopes Git refs to nested Project subtree and rejects unsupported Project paths", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ws-git-subtree-"));
  try {
    const repoRoot = path.join(dir, "repo");
    const projectRoot = path.join(repoRoot, "examples", "project");
    await mkdir(path.join(projectRoot, "references"), { recursive: true });
    await writeFile(path.join(repoRoot, "secret.txt"), "TOP_SECRET_OUTSIDE_PROJECT\n", "utf8");
    await writeFile(path.join(projectRoot, "demo.yaml"), "name: Nested\n", "utf8");
    await writeFile(path.join(projectRoot, "helper.ts"), "export const x = 1;\n", "utf8");
    await writeFile(path.join(projectRoot, "references", "guide.md"), "# Guide\n", "utf8");

    await execFileAsync("git", ["init"], { cwd: repoRoot });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: repoRoot });
    await execFileAsync("git", ["config", "user.name", "Test"], { cwd: repoRoot });
    await execFileAsync("git", ["add", "."], { cwd: repoRoot });
    await execFileAsync("git", ["commit", "-m", "init"], { cwd: repoRoot });

    const context = makeProjectContext(projectRoot, "v1");
    const service = new WorkspaceFilesService({
      projectStore: {
        hasOpenProject: () => true,
        getOpenProjectContext: () => context,
        save: async () => ({ version: "v2", warnings: [] }),
        withProjectWriteLock: async (action) => action(),
      },
    });

    const headList = await service.list({
      owner: { kind: "project", ownerId: "proj-files-1" },
      snapshotRef: "HEAD",
    });
    assert.ok(headList.files.some((f) => f.displayPath === "demo.yaml"));
    assert.ok(!headList.files.some((f) => f.displayPath.includes("secret.txt")));

    const workingList = await service.list({
      owner: { kind: "project", ownerId: "proj-files-1" },
      snapshotRef: "working",
    });
    const tsFile = workingList.files.find((f) => f.displayPath === "helper.ts")!;
    assert.equal(tsFile.editable, false);
    const rejected = await service.saveTextEdit({
      owner: { kind: "project", ownerId: "proj-files-1" },
      snapshotRef: "working",
      fileId: tsFile.fileId,
      expectedFileRevision: tsFile.fileRevision,
      expectedWorkspaceRevision: workingList.workspaceRevision,
      text: "export const x = 2;\n",
    });
    assert.equal(rejected.kind, "error");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PackLibraryStore rejects version traversal and styles.css defines file-system layout", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ws-pack-lib-"));
  try {
    const library = new PackLibraryStore(dir);
    await assert.rejects(
      () => library.resolveAcceptedPackageDirectory("pack-1", "../escape"),
      /invalid/i,
    );
    const missing = await library.resolveAcceptedPackageDirectory("pack-1", "1.0.0");
    assert.equal(missing, null);

    const css = readFileSync("src/renderer/styles.css", "utf8");
    assert.ok(css.includes(".file-system"));
    assert.ok(css.includes(".file-layout"));
    assert.ok(css.includes(".file-source"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
