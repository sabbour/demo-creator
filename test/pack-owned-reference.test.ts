import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PackCreatorBrowserOwnerRegistry } from "../src/main/pack-creator-owner.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { PackCreatorWorkspaceService } from "../src/main/pack-creator-workspace.js";
import { PackStore } from "../src/main/pack-store.js";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import type { ReferenceBrowserCapture } from "../src/shared/reference-browser.js";
import { makeBinding, makeBrief } from "./pack-creator-fixtures.js";

function window(): ReferenceBrowserWindow {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => false, webContents: contents
  }) as unknown as ReferenceBrowserWindow;
}

function makeCapture(
  browserId: string,
  ownerGeneration: number,
): ReferenceBrowserCapture {
  const png = new Uint8Array(Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rV8AAAAASUVORK5CYII=",
    "base64",
  ));
  return {
    kind: "local-only",
    captureId: "late-reference-capture",
    browserId,
    origin: { kind: "synthetic-fixture", fixtureId: "synthetic-reference" },
    png,
    pixelWidth: 1,
    pixelHeight: 1,
    capturedAt: "2026-11-06T12:00:00.000Z",
    sha256: createHash("sha256").update(png).digest("hex"),
    ownerGeneration,
    navigationGeneration: 1,
    supplyState: "unreviewed",
    maySend: false,
  };
}

test("saved Pack reference resolves only for its current workspace owner", async (t) => {
  const directory = path.resolve("test", "fixtures", "reference-browser", `pack-ref-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  const root = await realpath(directory);
  t.after(() => rm(root, { recursive: true, force: true }));
  const ownerWindow = window();
  const otherWindow = window();
  const owners = new PackCreatorBrowserOwnerRegistry();
  const store = new PackStore(root);
  const workspaces = new PackCreatorWorkspaceService({
    store,
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); }
    },
    isCopilotReady: () => true,
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: owners,
    workspaceOwnerDirectory: (id) => existsSync(store.workspaceDirectory(id))
      ? store.workspaceDirectory(id) : root,
    captureBrowser: async (targetWindow, browserId) =>
      makeCapture(browserId, owners.getBinding(targetWindow)!.ownerGeneration),
    onSnapshot: () => undefined
  });
  const first = workspaces.create(ownerWindow, makeBrief());
  const firstOwner = owners.getBinding(ownerWindow)!;
  const reference = await workspaces.saveReference(ownerWindow, "https://example.test/a?b=c", firstOwner);
  const updated = workspaces.currentSnapshot(ownerWindow)!;
  assert.equal(updated.revision, first.revision + 1);
  assert.ok(updated.brief.sourceIds.includes(reference));
  const referenceOwner = owners.getBinding(ownerWindow)!;
  assert.equal(referenceOwner.revision, updated.revision);
  assert.equal(await workspaces.resolveReference(referenceOwner, reference), "https://example.test/a?b=c");
  assert.deepEqual(await workspaces.listReferences(ownerWindow, referenceOwner), [
    { referenceId: reference, url: "https://example.test/a?b=c" }
  ]);
  assert.deepEqual(await new PackStore(root).listReferences(first.workspaceId), [
    { referenceId: reference, url: "https://example.test/a?b=c" }
  ]);
  const capture = await workspaces.captureBrowserEvidence(ownerWindow, {
    schemaVersion: 1,
    binding: makeBinding(updated),
    browserId: randomUUID(),
    referenceId: reference,
    surfaceId: updated.brief.surfaces[0]!.surfaceId,
    profileId: updated.brief.requestedCompatibility.renderProfiles[0]!.profileId,
    stateDescription: "Default state",
  });
  assert.equal(capture.referenceId, reference);
  capture.bytes.fill(0);
  assert.equal(await store.resolveReference("workspace-foreign", reference), null);
  await assert.rejects(() => workspaces.saveReference(otherWindow, "https://example.test", firstOwner), /Open a Pack workspace/);
  await assert.rejects(() => workspaces.saveReference(ownerWindow, "https://user:pass@example.test", referenceOwner), /without credentials/);
  await workspaces.command(ownerWindow, {
    schemaVersion: 1, kind: "update-brief", binding: makeBinding(updated),
    brief: { ...makeBrief(), sourceIds: updated.brief.sourceIds, request: "Changed request." }
  });
  const savedEnvelope = JSON.parse(await readFile(path.join(store.workspaceDirectory(first.workspaceId), "workspace.json"), "utf8"));
  assert.equal(savedEnvelope.snapshot.revision, updated.revision);
  await assert.rejects(() => workspaces.resolveReference(firstOwner, reference), /owner changed/i);
  const nextOwner = owners.getBinding(ownerWindow)!;
  await assert.rejects(() => workspaces.saveReference(ownerWindow, "https://example.test", firstOwner), /owner changed/i);
  assert.equal(await workspaces.resolveReference(nextOwner, reference), "https://example.test/a?b=c");
  await workspaces.saveBrief(ownerWindow, makeBinding(workspaces.currentSnapshot(ownerWindow)!));
  assert.equal(owners.getBinding(ownerWindow)!.canonicalWorkspaceDirectory,
    await realpath(store.workspaceDirectory(first.workspaceId)));
  workspaces.close(ownerWindow);
  await assert.rejects(() => workspaces.resolveReference(nextOwner, reference), /Open a Pack workspace/);
  const reopened = await workspaces.load(otherWindow, first.workspaceId);
  assert.ok(reopened);
  assert.ok(reopened.brief.sourceIds.includes(reference));
  const reloadedOwner = owners.getBinding(otherWindow)!;
  assert.deepEqual(await workspaces.listReferences(otherWindow, reloadedOwner), [
    { referenceId: reference, url: "https://example.test/a?b=c" }
  ]);
  assert.equal(await workspaces.resolveReference(owners.getBinding(otherWindow)!, reference),
    "https://example.test/a?b=c");
  const savedDirectory = store.workspaceDirectory(first.workspaceId);
  await rename(savedDirectory, `${savedDirectory}-original`);
  await mkdir(savedDirectory);
  assert.equal(owners.getBinding(otherWindow), null, "Replacing the workspace must invalidate its owner");
  assert.equal(workspaces.currentSnapshot(otherWindow), null);
  await assert.rejects(() => workspaces.listReferences(otherWindow, reloadedOwner), /open a pack workspace/i);
  workspaces.close(otherWindow);
});

test("a saved Pack opens its references under the workspace owner", async (t) => {
  const directory = path.resolve("test", "fixtures", "reference-browser", `pack-create-ref-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  const root = await realpath(directory);
  t.after(() => rm(root, { recursive: true, force: true }));
  const ownerWindow = window();
  const owners = new PackCreatorBrowserOwnerRegistry();
  const store = new PackStore(root);
  const workspaces = new PackCreatorWorkspaceService({
    store,
    model: {
      isModelAvailable: () => false,
      generatePackCandidate: async () => { throw new Error("No model request is expected."); }
    },
    isCopilotReady: () => true,
    createEvidenceStore: () => new PackCreatorEvidenceStore(),
    browserOwners: owners,
    workspaceOwnerDirectory: (id) => existsSync(store.workspaceDirectory(id))
      ? store.workspaceDirectory(id) : root,
    onSnapshot: () => undefined,
  });

  test("a failed late-reference save rolls back the reference and leaves the brief owner unchanged", async (t) => {
    const directory = path.resolve("test", "fixtures", "reference-browser", `pack-ref-save-fail-${randomUUID()}`);
    await mkdir(directory, { recursive: true });
    const root = await realpath(directory);
    t.after(() => rm(root, { recursive: true, force: true }));
    const ownerWindow = window();
    const owners = new PackCreatorBrowserOwnerRegistry();
    const store = new PackStore(root);
    const workspaces = new PackCreatorWorkspaceService({
      store,
      model: {
        isModelAvailable: () => false,
        generatePackCandidate: async () => { throw new Error("No model request is expected."); },
      },
      isCopilotReady: () => true,
      createEvidenceStore: () => new PackCreatorEvidenceStore(),
      browserOwners: owners,
      workspaceOwnerDirectory: (id) => existsSync(store.workspaceDirectory(id))
        ? store.workspaceDirectory(id) : root,
      onSnapshot: () => undefined,
    });
    const initial = workspaces.create(ownerWindow, makeBrief());
    const ahead = { ...initial, revision: initial.revision + 1 };
    await store.saveBrief(ahead, {
      workspaceRevision: initial.revision,
      candidateId: null,
      candidateRevision: null,
      candidateHash: null,
    });

    const owner = owners.getBinding(ownerWindow)!;
    await assert.rejects(
      () => workspaces.saveReference(ownerWindow, "https://example.test/late", owner),
      /workspace changed/i,
    );
    const current = workspaces.currentSnapshot(ownerWindow)!;
    assert.equal(current.revision, initial.revision);
    assert.deepEqual(current.brief.sourceIds, initial.brief.sourceIds);
    assert.deepEqual(await store.listReferences(initial.workspaceId), []);
    assert.equal(owners.getBinding(ownerWindow), owner);
    workspaces.close(ownerWindow);
  });

  const created = await workspaces.createSaved(ownerWindow, {
    schemaVersion: 1,
    productName: "Reference Product",
    surfaces: ["Product home"],
    references: ["https://example.test/product"],
  });
  const owner = owners.getBinding(ownerWindow)!;
  assert.equal(owner.workspaceId, created.workspaceId);
  assert.equal(owner.canonicalWorkspaceDirectory,
    await realpath(store.workspaceDirectory(created.workspaceId)));
  assert.deepEqual(await workspaces.listReferences(ownerWindow, {
    workspaceId: owner.workspaceId,
    revision: owner.revision,
    ownerGeneration: owner.ownerGeneration,
  }), [{
    referenceId: created.brief.sourceIds[0],
    url: "https://example.test/product",
  }]);

  workspaces.close(ownerWindow);
});
