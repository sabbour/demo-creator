import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import { PackIconCollectionStore } from "../src/main/pack-icon-collection-store.js";
import { PackIconCollectionWorkspaceService } from "../src/main/pack-icon-collection-workspace.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import type { PackWorkspaceBindingV1 } from "../src/shared/pack-creator.js";
import type { PackIconCollectionWorkspaceSnapshotV2 } from "../src/shared/pack-icon-collection.js";

const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path id="shape" d="M1 1h30v30H1z" fill="#000"/></svg>',
);
const window = { isDestroyed: () => false } as ReferenceBrowserWindow;

function binding(snapshot: PackIconCollectionWorkspaceSnapshotV2): PackWorkspaceBindingV1 {
  return {
    workspaceId: snapshot.workspaceId,
    expectedWorkspaceRevision: snapshot.revision,
    requestId: null,
    candidateId: snapshot.candidate?.candidateId ?? null,
    expectedCandidateRevision: snapshot.candidate?.revision ?? null,
    candidateHash: snapshot.candidate?.contentHash ?? null,
    browserEpoch: null,
  };
}

async function setup() {
  const root = path.join(process.cwd(), "test", `.test-work-icon-${randomUUID()}`);
  const sourcePath = path.join(root, "original.svg");
  await mkdir(root, { recursive: true });
  await writeFile(sourcePath, svg);
  const library = new PackLibraryStore(path.join(root, "user-data"));
  const store = new PackIconCollectionStore(path.join(root, "user-data"));
  const service = new PackIconCollectionWorkspaceService({
    store,
    library,
    chooseSourceFiles: async () => [sourcePath],
    decodeImage: () => ({ width: 32, height: 32 }),
    onSnapshot: () => {},
  });
  return { root, sourcePath, store, library, service };
}

async function createReviewedDraft(service: PackIconCollectionWorkspaceService) {
  const created = await service.create(window, {
    schemaVersion: 2,
    productName: "Reusable Resources",
    version: "1.2.0",
    intendedContents: "A reusable icon collection.",
    references: [],
  });
  const added = await service.addFiles(window, {
    binding: binding(created),
    sourceLabel: "Source repository",
  });
  const asset = added.assets[0]!;
  const reviewed = await service.reviewRights(window, {
    binding: binding(added),
    assetId: asset.assetId,
    contentReviewed: true,
    licenseText: "Terms allow reuse in this Pack.",
    restrictions: ["Keep attribution with the icon collection."],
    attribution: "Source repository",
    allowPackAsset: true,
  });
  return { created, added, reviewed, assetId: asset.assetId };
}

async function waitForTask(
  service: PackIconCollectionWorkspaceService,
  taskId: string,
): Promise<PackIconCollectionWorkspaceSnapshotV2> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const snapshot = service.currentSnapshot(window);
    if (snapshot?.creationTask?.taskId === taskId && snapshot.creationTask.status !== "running") return snapshot;
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("The icon Pack task did not finish in time.");
}

test("icon Pack creation saves original evidence, transforms SVG identity, and accepts the exact package hash", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed, assetId } = await createReviewedDraft(context.service);
  const started = await context.service.startCreationTask(window, { binding: binding(reviewed) });
  const candidateSnapshot = await waitForTask(context.service, started.creationTask!.taskId);
  assert.equal(candidateSnapshot.creationTask?.status, "paused", candidateSnapshot.creationTask?.message);
  assert.equal(candidateSnapshot.candidate?.status, "validated-candidate");
  assert.ok(candidateSnapshot.candidate?.packageContentHash);
  assert.deepEqual(candidateSnapshot.candidate?.validation.map((check) => check.status), [
    "passing", "passing", "passing", "passing", "passing",
  ]);
  const packagedPath = candidateSnapshot.candidate!.output.selectedAssetIds[0]!;
  assert.equal(packagedPath, assetId);

  const accepted = await context.service.acceptLibrary(window, {
    binding: binding(candidateSnapshot),
    packageContentHash: candidateSnapshot.candidate!.packageContentHash!,
  });
  assert.equal(accepted.contentHash, candidateSnapshot.candidate!.packageContentHash);
  const loaded = await context.library.loadIconCollection(accepted.packId, accepted.version);
  assert.ok(loaded);
  assert.equal(loaded.record.contentHash, accepted.contentHash);
  assert.equal(loaded.manifest.kind, "icon-collection");
  assert.equal(loaded.manifest.assets.length, 1);
  const transformed = loaded.files.find((file) => file.path.startsWith("icons/transformed/"));
  assert.ok(transformed);
  assert.match(new TextDecoder().decode(transformed.bytes), /icon-[a-f0-9]{16}-shape/u);
});

test("reopening an icon draft rejects changed candidate file bytes", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const started = await context.service.startCreationTask(window, { binding: binding(reviewed) });
  const candidate = await waitForTask(context.service, started.creationTask!.taskId);
  await context.service.close(window, binding(candidate));

  const workspaceFile = path.join(context.store.workspaceDirectory(candidate.workspaceId), "workspace.json");
  const saved = JSON.parse(await readFile(workspaceFile, "utf8")) as {
    draftPackage: { files: Array<{ contentBase64: string }> };
  };
  saved.draftPackage.files[0]!.contentBase64 = Buffer.from("changed file bytes").toString("base64");
  await writeFile(workspaceFile, JSON.stringify(saved), "utf8");

  await assert.rejects(
    context.service.load(window, candidate.workspaceId),
    /saved icon Pack file .* changed/u,
  );
});

test("icon Pack creation stops on the current workspace binding", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const started = await context.service.startCreationTask(window, { binding: binding(reviewed) });
  const stopped = await context.service.stopCreationTask(
    window,
    binding(started),
    started.creationTask!.taskId,
  );
  assert.equal(stopped.creationTask?.status, "stopped");
  assert.equal(stopped.candidate, null);
});

test("unsafe SVG files are rejected before they enter the saved icon inventory", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "Unsafe Source Test",
    intendedContents: "A test collection.",
    references: [],
  });
  await writeFile(context.sourcePath, '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  await assert.rejects(
    context.service.addFiles(window, { binding: binding(created), sourceLabel: "Source" }),
    /active or external content/u,
  );
  assert.equal(context.service.currentSnapshot(window)?.assets.length, 0);
});
