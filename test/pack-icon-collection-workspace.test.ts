import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { ReferenceBrowserWindow } from "../src/main/reference-browser.js";
import type { PackBuildService } from "../src/main/pack-build-service.js";
import {
  MxcPackBuildWorkerService,
  runPackBuildWorker,
} from "../src/main/pack-build-worker.js";
import type { PackPreviewProcessPipeV1 } from "../src/shared/pack-preview-process.js";
import {
  PackBuildWorkerDecoderV1,
  packBuildWorkerTransferFramesV1,
  type PackBuildWorkerBindingV1,
} from "../src/shared/pack-build-worker-protocol.js";
import { PackIconCollectionStore } from "../src/main/pack-icon-collection-store.js";
import {
  buildPackIconCollectionDraftPackage,
  PackIconCollectionWorkspaceService,
} from "../src/main/pack-icon-collection-workspace.js";
import { PackLibraryStore } from "../src/main/pack-library-store.js";
import type { PackWorkspaceBindingV1 } from "../src/shared/pack-creator.js";
import {
  packIconCollectionWorkspaceSnapshotSchemaV2,
  type PackIconCollectionWorkspaceSnapshotV2,
} from "../src/shared/pack-icon-collection.js";
import { validatePackManifest } from "../src/shared/pack-validation.js";
import { packLimitsIconCollectionV2 } from "../src/shared/packs.js";
import { makeTestDirectory } from "./helpers.js";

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

async function setup(browserAssets: Array<{
  name: string;
  selector: string;
  pageUrl: string;
  sourceUrl: string | null;
  categoryPath?: string[];
  keywords?: string[];
  sourceName?: string;
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";
  bytes: Uint8Array;
}> = [], packageBuilder?: Pick<MxcPackBuildWorkerService, "buildIconCollection">) {
  const { path: root } = await makeTestDirectory(undefined, '.test-work-icon-');
  const sourcePath = path.join(root, "original.svg");
  await writeFile(sourcePath, svg);
  const library = new PackLibraryStore(path.join(root, "user-data"));
  const store = new PackIconCollectionStore(path.join(root, "user-data"));
  const service = new PackIconCollectionWorkspaceService({
    ...(packageBuilder ? { packageBuilder } : {}),
    store,
    library,
    chooseSourceFiles: async () => [sourcePath],
    acquireBrowserAssets: async (_window, requests) => {
      if (!browserAssets.length) throw new Error("Share an approved page before acquiring icon bytes.");
      assert.deepEqual(requests, browserAssets.map(({ name, selector }) => ({ name, selector })));
      return browserAssets;
    },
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
  return { created, added, reviewed: added, assetId: asset.assetId };
}

test("icon store load reuses an unchanged validated workspace", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const initial = await context.store.load(reviewed.workspaceId);
  assert.ok(initial);
  await context.store.save({
    ...initial,
    draftPackage: buildPackIconCollectionDraftPackage(initial.snapshot, initial.assets),
  });

  const loadStagedV3 = context.store["loadStagedV3"].bind(context.store);
  let validations = 0;
  context.store["loadStagedV3"] = (async (...args) => {
    validations += 1;
    return loadStagedV3(...args);
  }) as typeof context.store["loadStagedV3"];

  const first = await context.store.load(reviewed.workspaceId);
  const second = await context.store.load(reviewed.workspaceId);
  assert.equal(validations, 1);
  assert.notEqual(first, second);
  second!.assets[0]!.original.fill(0);
  const third = await context.store.load(reviewed.workspaceId);
  assert.notDeepEqual(
    third!.assets[0]!.original,
    second!.assets[0]!.original,
  );
  assert.equal(validations, 1);
});

test("a missing icon Pack deletion releases its write fence", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const stored = await context.store.load(reviewed.workspaceId);
  assert.ok(stored);
  const workspaceId = "icon-workspace-missing-delete";
  assert.equal(await context.store.delete(workspaceId), false);

  await context.store.save({
    ...stored,
    snapshot: { ...stored.snapshot, workspaceId },
  });
  assert.equal((await context.store.load(workspaceId))?.snapshot.workspaceId, workspaceId);
});

test("icon store save invalidates its validated workspace cache", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const initial = await context.store.load(reviewed.workspaceId);
  assert.ok(initial);
  await context.store.save({
    ...initial,
    draftPackage: buildPackIconCollectionDraftPackage(initial.snapshot, initial.assets),
  });

  const loadStagedV3 = context.store["loadStagedV3"].bind(context.store);
  let validations = 0;
  context.store["loadStagedV3"] = (async (...args) => {
    validations += 1;
    return loadStagedV3(...args);
  }) as typeof context.store["loadStagedV3"];

  const first = await context.store.load(reviewed.workspaceId);
  assert.ok(first);
  await context.store.load(reviewed.workspaceId);
  const revision = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
    ...first.snapshot,
    revision: first.snapshot.revision + 1,
  });
  await context.store.save({ ...first, snapshot: revision });
  const changed = await context.store.load(reviewed.workspaceId);
  assert.equal(changed?.snapshot.revision, revision.revision);
  assert.equal(validations, 2);
});

test("icon workspace creation deduplicates normalized reference URLs", async () => {
  const { root, service } = await setup();
  try {
    const created = await service.create(window, {
      schemaVersion: 2,
      productName: "Azure Icons",
      version: "1.0.0",
      intendedContents: "All Azure icons.",
      references: ["https://iconcloud.design", "https://iconcloud.design/"],
    });

    test("icon Pack owner write persists Director recovery binding", async () => {
      const { root, store, service } = await setup();
      try {
        const workspaceId = "icon-workspace-director";
        const creation = {
          schemaVersion: 1 as const,
          attemptId: "00000000-0000-4000-8000-000000000011",
          intakeId: "director-intake",
          confirmedRevision: 3,
          packKind: "icons" as const,
          requestId: "00000000-0000-4000-8000-000000000012",
          lifetimeId: "00000000-0000-4000-8000-000000000013",
          workspaceId,
          packId: workspaceId,
        };
        const snapshot = await service.create(window, {
          schemaVersion: 2,
          productName: "Azure icons",
          version: "1.0.0",
          intendedContents: "Azure service icons",
          references: ["https://iconcloud.design"],
        }, creation);
        const loaded = await store.load(snapshot.workspaceId);
        assert.deepEqual(loaded?.directorCreation, creation);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });

    assert.equal(created.references.length, 1);
    assert.equal(created.references[0]?.url, "https://iconcloud.design/");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("icon workspace close preserves a replacement opened while task cleanup waits", async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const original = await service.create(window, {
    schemaVersion: 2,
    productName: "Original Icons",
    version: "1.0.0",
    intendedContents: "Original icons.",
    references: [],
  });

  test("icon page requests filter before paging, clamp bounds, and reject stale revisions", async (t) => {
    const context = await setup();
    t.after(() => rm(context.root, { recursive: true, force: true }));
    const created = await context.service.create(window, {
      schemaVersion: 2,
      productName: "Paged Icons",
      version: "1.0.0",
      intendedContents: "Paged icons.",
      references: [],
    });
    const snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
      ...created,
      revision: created.revision + 1,
      assets: Array.from({ length: 70 }, (_, index) => ({
        assetId: `icon-page-${index}`,
        name: index < 65 ? `Compute ${index}.svg` : `Other ${index}.svg`,
        sourceId: "source-page",
        stableId: `Compute/icon-${index}`,
        category: index < 65 ? "Compute" : "Other",
        mime: "image/svg+xml",
        selected: true,
        safety: { status: "passing", reason: null },
        receipt: {
          schemaVersion: 2,
          evidenceId: `evidence-page-${index}`,
          sourceId: "source-page",
          assetId: `icon-page-${index}`,
          representation: "icon",
          filePath: `icons/original/icon-page-${index}.svg`,
          byteCount: svg.byteLength,
          sha256: createHash("sha256").update(svg).digest("hex"),
          locator: { kind: "opaque", value: "Page source" },
          recordedAt: "2026-12-06T00:00:00.000Z",
          redaction: "not-required",
          review: "reviewed",
          supplyPurposes: ["local-review", "pack-asset"],
          provenance: { kind: "source-file", sourceRevisionHash: createHash("sha256").update(svg).digest("hex") },
        },
      })),
      sources: [{ sourceId: "source-page", name: "Page source", locator: { kind: "opaque", value: "Page source" } }],
    });
    context.service["open"].set(window, {
      snapshot,
      assets: snapshot.assets.map((asset) => ({ assetId: asset.assetId, original: svg, license: null })),
      draftPackage: null,
    });
    context.service["byId"].set(snapshot.workspaceId, {
      window,
      workspace: context.service["open"].get(window)!,
    });
    const page = context.service.page(window, {
      binding: binding(snapshot),
      list: "active",
      page: 2,
      query: "  compute ",
      category: "Compute",
    });
    assert.equal(page.page, 2);
    assert.equal(page.total, 65);
    assert.equal(page.rows.length, 1);
    assert.equal(context.service.page(window, {
      binding: binding(snapshot), list: "active", page: 999, query: "Compute",
    }).page, 2);
    assert.throws(() => context.service.page(window, {
      binding: { ...binding(snapshot), expectedWorkspaceRevision: snapshot.revision - 1 },
      list: "active",
      page: 1,
    }), /workspace changed/);
  });
  let release!: () => void;
  const completion = new Promise<void>((resolve) => { release = resolve; });
  const controller = new AbortController();
  service["tasks"].set(window, {
    taskId: "task-close-replacement",
    controller,
    completion,
  });
  const closing = service.close(window, binding(original));
  await Promise.resolve();
  const replacement = {
    snapshot: {
      ...original,
      workspaceId: "icon-workspace-replacement",
      revision: original.revision + 1,
    },
    assets: [],
    draftPackage: null,
  };
  service["open"].set(window, replacement);
  service["byId"].set(replacement.snapshot.workspaceId, {
    window,
    workspace: replacement,
  });
  release();

  assert.equal(await closing, false);
  assert.equal(service.currentSnapshot(window), replacement.snapshot);
  assert.equal(service["byId"].has(replacement.snapshot.workspaceId), true);
  service["tasks"].delete(window);
});

test("loading the Pack that is already open in the window republishes it instead of throwing", async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const created = await service.create(window, {
    schemaVersion: 2,
    productName: "Azure Icons",
    version: "1.0.0",
    intendedContents: "Azure icons.",
    references: [],
  });
  const loaded = await service.load(window, created.workspaceId);
  assert.equal(loaded?.workspaceId, created.workspaceId);
  assert.equal(await service.load(window, "icon-workspace-other"), null);
});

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
    "passing", "passing", "passing", "passing",
  ]);
  const packagedPath = candidateSnapshot.candidate!.output.selectedAssetIds[0]!;
  assert.equal(packagedPath, assetId);

  const progress: Array<{
    workspaceId: string;
    packageContentHash: string;
    stage: string;
  }> = [];
  const accepted = await context.service.acceptLibrary(window, {
    binding: binding(candidateSnapshot),
    packageContentHash: candidateSnapshot.candidate!.packageContentHash!,
  }, (event) => progress.push(event));
  assert.equal(accepted.contentHash, candidateSnapshot.candidate!.packageContentHash);
  assert.deepEqual(
    progress.filter((event, index) => event.stage !== progress[index - 1]?.stage).map((event) => event.stage),
    ["checking", "writing", "verifying", "saving"],
  );
  assert.ok(progress.every((event) =>
    event.workspaceId === candidateSnapshot.workspaceId &&
    event.packageContentHash === candidateSnapshot.candidate!.packageContentHash));
  const acceptedSnapshot = context.service.currentSnapshot(window);
  assert.equal(acceptedSnapshot?.creationTask?.status, "completed");
  assert.equal(acceptedSnapshot?.creationTask?.pauseReason, null);
  await context.service.close(window, binding(acceptedSnapshot!));
  const reopened = await context.service.load(window, acceptedSnapshot!.workspaceId);
  assert.equal(reopened?.creationTask?.status, "completed");
  const loaded = await context.library.loadIconCollection(accepted.packId, accepted.version);
  assert.ok(loaded);
  assert.equal(loaded.record.contentHash, accepted.contentHash);
  assert.equal(loaded.manifest.kind, "icon-collection");
  assert.equal(loaded.manifest.assets.length, 1);
  const transformed = loaded.files.find((file) => file.path.startsWith("icons/transformed/"));
  assert.ok(transformed);
  assert.match(new TextDecoder().decode(transformed.bytes), /icon-[a-f0-9]{16}-shape/u);
});

test("old icon workspace assets load without keywords", () => {
  const parsed = packIconCollectionWorkspaceSnapshotSchemaV2.parse({
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "workspace-old",
    revision: 1,
    brief: {
      schemaVersion: 2,
      contentType: "icon-collection",
      product: { productId: "product-old", name: "Old Icons" },
      version: "1.0.0",
      intendedContents: "Old collection.",
      sourceIds: [],
    },
    sources: [],
    references: [],
    assets: [{
      assetId: "icon-old",
      name: "Old Icon",
      sourceId: "source-old",
      category: "Legacy",
      mime: "image/svg+xml",
      selected: true,
      safety: { status: "passing", reason: null },
      receipt: {
        schemaVersion: 2,
        evidenceId: "evidence-old",
        sourceId: "source-old",
        assetId: "icon-old",
        representation: "icon",
        filePath: "icons/original/icon-old.svg",
        byteCount: 1,
        sha256: "a".repeat(64),
        locator: { kind: "public-url", value: "https://example.test/icons" },
        recordedAt: "2026-11-25T00:00:00.000Z",
        redaction: "not-required",
        review: "reviewed",
        supplyPurposes: ["local-review", "pack-asset"],
        provenance: {
          kind: "shared-browser",
          pageUrl: "https://example.test/icons",
          sourceUrl: null,
          selector: "svg",
          sourceRevisionHash: "a".repeat(64),
        },
      },
    }],
    candidate: null,
    creationTask: null,
    findings: [],
  });
  assert.equal(parsed.assets[0]?.keywords, undefined);
});

test("a freshly imported icon Pack builds and can be accepted without a rights step", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "Downloaded Resources",
    version: "1.0.0",
    intendedContents: "Icons ready for the Pack.",
    references: [],
  });
  const added = await context.service.addFiles(window, {
    binding: binding(created),
    sourceLabel: "Source repository",
  });
  const started = await context.service.startCreationTask(window, { binding: binding(added) });
  const candidateSnapshot = await waitForTask(context.service, started.creationTask!.taskId);
  assert.equal(candidateSnapshot.creationTask?.status, "paused", candidateSnapshot.creationTask?.message);
  assert.equal(candidateSnapshot.candidate?.status, "validated-candidate");
  assert.ok(candidateSnapshot.candidate?.packageContentHash);
  assert.equal(candidateSnapshot.candidate?.validation.some((check) => check.check === "rights"), false);
  await context.service.acceptLibrary(window, {
    binding: binding(candidateSnapshot),
    packageContentHash: candidateSnapshot.candidate!.packageContentHash!,
  });
});

test("agent icon build dispatches the fixed package operation through a per-call MXC worker", async (t) => {
  let terminated = 0;
  const worker = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main, child } = createPipePair();
      const task = runPackBuildWorker(child, {
        async build() { throw new Error("Icon packaging must not call the component compiler."); },
      } as unknown as PackBuildService, request.signal);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-icon-worker",
        pipe: main,
        async terminateAndWait() {
          terminated += 1;
          await task;
          return true;
        },
      };
    },
  }, "accepted");
  const context = await setup([], worker);
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const result = await context.service.buildForAgent(window, binding(reviewed));
  assert.equal(result.creationTask?.status, "paused");
  assert.equal(result.candidate?.status, "validated-candidate");
  assert.equal(terminated, 1);
});

test("agent icon build does not save a candidate when worker cleanup is unconfirmed", async (t) => {
  const context = await setup([], {
    async buildIconCollection() {
      throw Object.assign(new Error("The icon Pack worker tree did not stop."), {
        code: "cleanup-unconfirmed",
      });
    },
  });
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  await assert.rejects(
    context.service.buildForAgent(window, binding(reviewed)),
    /did not produce a candidate/,
  );
  const snapshot = context.service.currentSnapshot(window);
  assert.equal(snapshot?.candidate, null);
  assert.equal(snapshot?.creationTask?.status, "failed");
  assert.match(snapshot?.creationTask?.message ?? "", /worker tree did not stop/);
});

test("agent icon build rejects an undeclared worker file before candidate update", async (t) => {
  let terminated = 0;
  const statuses: string[] = [];
  const worker = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main, child } = createPipePair();
      const decoder = new PackBuildWorkerDecoderV1();
      let bindingValue: PackBuildWorkerBindingV1 | undefined;
      let response: Uint8Array | undefined;
      let offset = 0;
      const write = child.write.bind(child);
      const hostileChild: PackPreviewProcessPipeV1 = {
        read: child.read.bind(child),
        close: child.close.bind(child),
        async write(bytes, signal) {
          for (const frame of decoder.push(bytes)) {
            const header = frame.header;
            if (header.kind === "transfer-start" && header.direction === "result") {
              bindingValue = header.binding;
              response = new Uint8Array(header.byteLength);
            } else if (header.kind === "transfer-chunk" &&
                header.direction === "result" && response) {
              response.set(frame.payload, offset);
              offset += frame.payload.byteLength;
            } else if (header.kind === "transfer-end" &&
                header.direction === "result" && response && bindingValue) {
              const parsed = JSON.parse(new TextDecoder().decode(response));
              parsed.files.push({
                path: "extra.txt",
                bytes: { __packBytesV1: Buffer.from("extra").toString("base64") },
              });
              const hostile = new TextEncoder().encode(JSON.stringify(parsed));
              for (const hostileFrame of packBuildWorkerTransferFramesV1(
                bindingValue,
                "result",
                hostile,
              )) {
                await write(hostileFrame, signal);
              }
            }
          }
        },
      };
      const task = runPackBuildWorker(hostileChild, {
        async build() { throw new Error("Icon packaging must not call the component compiler."); },
      } as unknown as PackBuildService, request.signal);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-hostile-icon-worker",
        pipe: main,
        async terminateAndWait() {
          terminated += 1;
          await task;
          return true;
        },
      };
    },
  }, "accepted");
  const context = await setup([], worker);
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  await assert.rejects(
    context.service.buildForAgent(
      window,
      binding(reviewed),
      undefined,
      (status) => statuses.push(status),
    ),
    /did not produce a candidate/,
  );
  const snapshot = context.service.currentSnapshot(window);
  assert.equal(snapshot?.candidate, null);
  assert.equal(snapshot?.creationTask?.status, "failed");
  assert.match(snapshot?.creationTask?.message ?? "",
    /file inventory does not match its manifest/);
  assert.equal(terminated, 1);
  assert.deepEqual(statuses, ["running", "idle"]);
});

test("reopening an icon draft rejects changed candidate file bytes", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const started = await context.service.startCreationTask(window, { binding: binding(reviewed) });
  const candidate = await waitForTask(context.service, started.creationTask!.taskId);
  await context.service.close(window, binding(candidate));

  const workspaceDir = context.store.workspaceDirectory(candidate.workspaceId);
  const workspaceFile = path.join(workspaceDir, "workspace.json");
  const saved = JSON.parse(await readFile(workspaceFile, "utf8")) as {
    draftPackage: { files: Array<{ blob: { sha256: string } }> };
  };
  const blobPath = path.join(workspaceDir, "staged", "blobs", saved.draftPackage.files[0]!.blob.sha256);
  await writeFile(blobPath, Buffer.from("changed file bytes"));

  await assert.rejects(
    context.service.load(window, candidate.workspaceId),
    /staged icon Pack file is missing or changed/u,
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

test("stopping a Pack Chat download aborts the run and allows library navigation", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const reviewed = await createReviewedDraft(context.service);
  const controller = new AbortController();
  const started = await context.service.startPackChatDownloadTask(
    window,
    binding(reviewed.reviewed),
    "Downloading 1 icon.",
    controller,
  );
  controller.signal.addEventListener("abort", () => {}, { once: true });
  const stopped = await context.service.stopCreationTask(
    window,
    binding(started),
    started.creationTask!.taskId,
  );
  assert.equal(controller.signal.aborted, true);
  assert.equal(stopped.creationTask?.status, "stopped");
});

test("loading a persisted running icon task settles it as stopped", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const running = {
    ...reviewed,
    creationTask: {
      schemaVersion: 1 as const,
      taskId: "task-restart",
      sequence: 0,
      binding: binding(reviewed),
      status: "running" as const,
      stage: "preparing-icons" as const,
      pauseReason: null,
      message: "Downloading icons.",
      updatedAt: "2026-12-07T00:00:00.000Z",
      lastSaved: null,
    },
  };
  const stored = await context.store.load(reviewed.workspaceId);
  assert.ok(stored);
  await context.store.save({ ...stored, snapshot: running });
  await context.service.close(window);
  const loaded = await context.service.load(window, reviewed.workspaceId);
  assert.equal(loaded?.creationTask?.status, "stopped");
  assert.equal(loaded?.creationTask?.message, "The icon Pack task stopped when Demo Creator closed.");
});

test("the same icon brief is a no-op", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "Azure Icons",
    version: "1.0.0",
    intendedContents: "Azure icons.",
    references: ["https://example.test/icons"],
  });
  const updated = await context.service.updateBrief(window, {
    binding: binding(created),
    version: created.brief.version,
    intendedContents: created.brief.intendedContents,
    references: created.references.map((reference) => reference.url),
    sourceLabel: "Azure Icons",
  });
  assert.equal(updated.revision, created.revision);
});

test("equivalent root reference URLs keep the icon brief revision unchanged", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "Azure Icons",
    version: "1.0.0",
    intendedContents: "Azure icons.",
    references: ["https://example.test"],
  });
  const updated = await context.service.updateBrief(window, {
    binding: binding(created),
    version: created.brief.version,
    intendedContents: created.brief.intendedContents,
    references: ["https://example.test", "https://example.test/"],
    sourceLabel: "Azure Icons",
  });
  assert.equal(updated.revision, created.revision);
  assert.equal(updated.references[0]?.url, "https://example.test/");
});

test("the saved icon brief updates intent, version, references, and source", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "Azure Icons",
    version: "1.0.0",
    intendedContents: "Azure service icons.",
    references: ["https://example.test/old"],
  });

  const updated = await context.service.updateBrief(window, {
    binding: binding(created),
    version: "2.1.0",
    intendedContents: "Azure architecture icons for reusable diagrams.",
    references: ["https://learn.microsoft.com/azure/architecture/icons/"],
    sourceLabel: "Microsoft Azure Architecture Center",
  });

  assert.equal(updated.brief.version, "2.1.0");
  assert.equal(updated.brief.intendedContents, "Azure architecture icons for reusable diagrams.");
  assert.equal(updated.brief.sourceLabel, "Microsoft Azure Architecture Center");
  assert.deepEqual(updated.references.map((reference) => reference.url), [
    "https://learn.microsoft.com/azure/architecture/icons/",
  ]);
  assert.equal(updated.sources[0]?.locator.kind, "public-url");
  assert.equal(updated.sources[0]?.locator.value, "https://learn.microsoft.com/azure/architecture/icons/");
  assert.deepEqual(updated.brief.sourceIds, updated.sources.map((source) => source.sourceId));
  assert.equal((await context.store.load(updated.workspaceId))?.snapshot.brief.version, "2.1.0");
});

test("a source-label-only brief edit keeps the validated candidate package usable", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed, assetId } = await createReviewedDraft(context.service);
  const started = await context.service.startCreationTask(window, { binding: binding(reviewed) });
  const candidate = await waitForTask(context.service, started.creationTask!.taskId);
  assert.equal(candidate.candidate?.status, "validated-candidate");

  const updated = await context.service.updateBrief(window, {
    binding: binding(candidate),
    version: candidate.brief.version,
    intendedContents: candidate.brief.intendedContents,
    references: candidate.references.map((reference) => reference.url),
    sourceLabel: "Microsoft Azure Architecture Center",
  });
  assert.equal(updated.candidate?.contentHash, candidate.candidate?.contentHash);
  assert.equal(updated.candidate?.packageContentHash, candidate.candidate?.packageContentHash);

  const preview = await context.service.preview(window, {
    binding: binding(updated),
    assetId,
    variant: "packaged",
  });
  assert.ok(preview.handleId);
  const accepted = await context.service.acceptLibrary(window, {
    binding: binding(updated),
    packageContentHash: updated.candidate!.packageContentHash!,
  });
  assert.equal(accepted.contentHash, updated.candidate?.packageContentHash);
});

test("packaged preview requires packaged bytes", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed, assetId } = await createReviewedDraft(context.service);
  await assert.rejects(context.service.preview(window, {
    binding: binding(reviewed),
    assetId,
    variant: "packaged",
  }), /Build the icon collection/u);
});

test("icon brief edits keep references used by saved icon files", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "Azure Icons",
    intendedContents: "Azure icons.",
    references: ["https://example.test/icons"],
  });
  const added = await context.service.addFiles(window, {
    binding: binding(created),
    sourceLabel: "https://example.test/icons",
  });
  await assert.rejects(context.service.updateBrief(window, {
    binding: binding(added),
    version: "1.0.1",
    intendedContents: "Azure icons.",
    references: [],
    sourceLabel: "Azure icons",
  }), /Keep the reference/u);
});

test("unsafe local SVG files are skipped and reported by name and source", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "Unsafe Source Test",
    intendedContents: "A test collection.",
    references: [],
  });
  await writeFile(context.sourcePath, '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  const skipped = await context.service.addFiles(
    window,
    { binding: binding(created), sourceLabel: "Source" },
  );
  const current = skipped;
  assert.equal(current?.assets.length, 0);
  assert.equal(current?.findings.length, 1);
  assert.match(current!.findings[0]!.message, /original\.svg/u);
  assert.match(current!.findings[0]!.message, /active or external/u);
});

test("a freshly downloaded icon Pack builds, previews, and accepts without a rights step", async (t) => {
  const browserAssets = [{
    name: "Approved page icon",
    selector: "svg[data-approved-icon]",
    pageUrl: "https://example.test/gallery",
    sourceUrl: null,
    keywords: ["azure", "icon"],
    categoryPath: ["Azure"],
    sourceName: "Approved page icon",
    mime: "image/svg+xml" as const,
    bytes: new Uint8Array(svg),
  }, {
    name: "Unsafe page icon",
    selector: "svg[data-unsafe-icon]",
    pageUrl: "https://example.test/gallery",
    sourceUrl: "https://example.test/unsafe.svg",
    keywords: ["unsafe"],
    categoryPath: ["Azure"],
    sourceName: "Unsafe page icon",
    mime: "image/svg+xml" as const,
    bytes: new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    ),
  }];
  const context = await setup(browserAssets);
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "Approved Page Assets",
    version: "1.0.0",
    intendedContents: "Icons selected and approved from a shared page.",
    references: ["https://example.test/gallery"],
  });
  const acquired = await context.service.addBrowserAssets(window, {
    binding: binding(created),
    sourceLabel: "Shared page originals",
    assets: browserAssets.map(({ name, selector }) => ({ name, selector })),
  });
  const asset = acquired.assets[0]!;
  assert.equal(acquired.assets.length, 1);
  assert.equal(acquired.findings.length, 1);
  assert.match(acquired.findings[0]!.message, /Unsafe page icon.*unsafe\.svg/u);
  assert.equal(asset.receipt.provenance.kind, "shared-browser");
  assert.equal(asset.receipt.provenance.pageUrl, "https://example.test/gallery");
  assert.equal(asset.receipt.provenance.selector, "svg[data-approved-icon]");
  assert.equal(asset.receipt.review, "reviewed");
  assert.deepEqual(asset.receipt.supplyPurposes, ["local-review", "pack-asset"]);

  const started = await context.service.startCreationTask(window, { binding: binding(acquired) });
  const candidate = await waitForTask(context.service, started.creationTask!.taskId);
  assert.equal(candidate.candidate?.status, "validated-candidate");
  assert.equal(candidate.assets[0]?.receipt.provenance.kind, "shared-browser");
  assert.deepEqual(candidate.candidate?.validation.map((check) => check.status), [
    "passing", "passing", "passing", "passing",
  ]);
  assert.match(candidate.findings[0]!.message, /Unsafe page icon/u);
  assert.equal(candidate.candidate?.output.selectedAssetIds[0], asset.assetId);
  assert.equal(candidate.candidate?.packageContentHash?.length, 64);
  const handle = await context.service.preview(window, {
    binding: binding(candidate),
    assetId: asset.assetId,
    variant: "packaged",
    displaySize: 32,
    pixelRatio: 2,
  });
  const preview = context.service.readPreview(window, {
    binding: binding(candidate),
    handleId: handle.handleId,
  });
  assert.ok(preview.bytes.byteLength > 0);
  for (let index = 0; index < 40; index += 1) {
    const thumbnailHandle = await context.service.preview(window, {
      binding: binding(candidate),
      assetId: asset.assetId,
      variant: "original",
      displaySize: 56,
      pixelRatio: 2,
    });
    assert.ok(context.service.readPreview(window, {
      binding: binding(candidate),
      handleId: thumbnailHandle.handleId,
    }).bytes.byteLength > 0);
  }
  assert.throws(() => context.service.readPreview(window, {
    binding: binding(candidate),
    handleId: handle.handleId,
  }), /expired/u);
  const accepted = await context.service.acceptLibrary(window, {
    binding: binding(candidate),
    packageContentHash: candidate.candidate!.packageContentHash!,
  });
  const loaded = await context.service.loadAcceptedPack(accepted.packId, accepted.version);
  assert.equal(loaded?.manifest.references[0]?.filePath, asset.receipt.filePath);
  assert.deepEqual(loaded?.manifest.assets[0]?.keywords, ["azure", "icon"]);
  assert.equal(loaded?.manifest.assets[0]?.category, "Azure");
  assert.equal(loaded?.manifest.assets[0]?.name, "Approved page icon");
  assert.equal(loaded?.manifest.assets[0]?.sourceName, "Approved page icon");
  assert.equal(loaded?.manifest.assets[0]?.sourceUrl, null);
  assert.deepEqual(
    loaded?.files.find((file) => file.path === asset.receipt.filePath)?.bytes,
    new Uint8Array(svg),
  );
  assert.equal(loaded!.manifest.references[0]!.provenance!.kind, "shared-browser");
  const safetyEvidence = loaded!.files.find(
    (file) => file.path === "checks/asset-safety.json",
  );
  assert.ok(safetyEvidence);
  assert.match(new TextDecoder().decode(safetyEvidence!.bytes), /"result":"skipped".*Unsafe page icon/u);

  const packageKey = createHash("sha256").update(new TextEncoder().encode(JSON.stringify([
    accepted.packId,
    accepted.version,
  ]))).digest("hex");
  const packageDirectory = path.join(
    context.root,
    "user-data",
    "pack-library",
    "packages",
    packageKey,
  );
  context.library.loadIconCollection = async () => {
    throw new Error("Accepted summary must not load the full icon package.");
  };
  const summary = await context.service.loadAcceptedSummary(accepted.packId, accepted.version);
  assert.equal(summary?.manifest.assetCount, 1);
  assert.equal(summary?.skippedAssetCount, 1);
  const page = await context.service.safetyPage({
    packId: accepted.packId,
    version: accepted.version,
    contentHash: accepted.contentHash,
    page: 1,
  });
  assert.equal(page.total, 1);
  assert.equal(page.rows[0]?.name, "Skipped icon");
  await rm(path.join(packageDirectory, "manifest.yaml"));
  await rm(path.join(packageDirectory, "checks", "asset-safety.json"));
  const cachedSummary = await context.service.loadAcceptedSummary(
    accepted.packId,
    accepted.version,
  );
  const cachedPage = await context.service.safetyPage({
    packId: accepted.packId,
    version: accepted.version,
    contentHash: accepted.contentHash,
    page: 1,
  });
  assert.deepEqual(cachedSummary, summary);
  assert.deepEqual(cachedPage, page);
});

test("a passing icon rebuild clears earlier blocked findings", async (t) => {
  let builds = 0;
  const packageBuilder = {
    buildIconCollection: async (
      snapshot: PackIconCollectionWorkspaceSnapshotV2,
      assets: Parameters<typeof buildPackIconCollectionDraftPackage>[1],
    ) => {
      const built = buildPackIconCollectionDraftPackage(snapshot, assets);
      if (builds++ === 0) {
        built.manifest = {
          ...built.manifest,
          status: "draft",
          blockedReasons: ["asset-safety: temporary block"],
          validation: built.manifest.validation.map((record, index) => index === 0
            ? {
                ...record,
                status: "blocked",
                reason: "temporary block",
              }
            : record),
        };
      }
      return built;
    },
  };
  const context = await setup([], packageBuilder);
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const { reviewed } = await createReviewedDraft(context.service);
  const started = await context.service.startCreationTask(window, { binding: binding(reviewed) });
  const blocked = await waitForTask(context.service, started.creationTask!.taskId);
  assert.ok(blocked.findings.some((finding) =>
    finding.severity === "error" && finding.message.includes("temporary block")));

  const rebuilt = await context.service.startCreationTask(window, { binding: binding(blocked) });
  const passing = await waitForTask(context.service, rebuilt.creationTask!.taskId);
  assert.equal(passing.candidate?.status, "validated-candidate");
  assert.equal(passing.findings.some((finding) => finding.severity === "error"), false);
});

test("unapproved shared-browser assets never enter the icon workspace", async (t) => {
  const context = await setup();
  t.after(() => rm(context.root, { recursive: true, force: true }));
  const created = await context.service.create(window, {
    schemaVersion: 2,
    productName: "No Page Assets",
    intendedContents: "A collection without approved browser assets.",
    references: [],
  });
  await assert.rejects(
    context.service.addBrowserAssets(window, {
      binding: binding(created),
      sourceLabel: "Unshared page",
      assets: [{ name: "Page icon", selector: "img" }],
    }),
    /Share an approved page/u,
  );
  assert.equal(context.service.currentSnapshot(window)?.assets.length, 0);
});

test("full-library 1,466-distinct-SVG intake saves, reopens, validates, accepts, and reopens offline", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.test-work-1466-');
  t.after(() => rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(path.join(root, "user-data"));
  const store = new PackIconCollectionStore(path.join(root, "user-data"));

  const totalIcons = 1466;
  const fixtureIcons = Array.from({ length: totalIcons }, (_, index) => {
    const num = String(index + 1).padStart(4, "0");
    const pageNum = Math.floor(index / 200) + 1;
    const svgBytes = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path id="icon-${num}" d="M${(index % 10) + 1} 1h20v20H1z" fill="#0078d4"/></svg>`,
    );
    return {
      stableId: `azure-icon-${num}`,
      name: `Azure Icon ${num}`,
      selector: `#azure-icon-${num}`,
      pageUrl: `https://iconcloud.example/azure/page-${pageNum}`,
      sourceUrl: null,
      mime: "image/svg+xml" as const,
      categoryPath: ["Azure"],
      keywords: ["azure", "icons", String(index + 1)],
      sourceName: `Source Icon ${num}`,
      bytes: new Uint8Array(svgBytes),
    };
  });
  const inventoryHash = createHash("sha256")
    .update(JSON.stringify(fixtureIcons.map((item) => [item.stableId, item.name, item.selector, item.pageUrl])))
    .digest("hex");
  const progressEvents: number[] = [];

  const service = new PackIconCollectionWorkspaceService({
    store,
    library,
    chooseSourceFiles: async () => [],
    acquireBrowserInventory: async (_window, request, options) => {
      assert.equal(request.expectedCount, totalIcons);
      assert.equal(request.inventoryHash, inventoryHash);
      for (let offset = 0; offset < fixtureIcons.length; offset += 250) {
        if (options?.signal?.aborted) throw new Error("Cancelled");
        options?.onProgress?.(Math.min(offset + 250, totalIcons), totalIcons);
      }
      return fixtureIcons;
    },
    decodeImage: () => ({ width: 32, height: 32 }),
    onSnapshot: (_window, snapshot) => {
      if (snapshot.intakeProgress) progressEvents.push(snapshot.intakeProgress.acquired);
    },
  });

  const created = await service.create(window, {
    schemaVersion: 2,
    productName: "Azure Icons",
    version: "1.0.0",
    intendedContents: "All 1,466 selected Azure Icons from IconCloud.",
    references: ["https://iconcloud.example/azure?variants=all"],
  });

  const acquired = await service.addBrowserInventory(window, {
    binding: binding(created),
    sourceLabel: "IconCloud Azure Icons",
    pageUrl: "https://iconcloud.example/azure?variants=all",
    inventoryHash,
    expectedCount: totalIcons,
    items: fixtureIcons.map(({ stableId, name, selector, pageUrl }) => ({
      stableId,
      name,
      selector,
      pageUrl,
    })),
  });
  assert.equal(acquired.assets.length, totalIcons);
  assert.equal(acquired.assets[0]?.category, "Azure");
  assert.deepEqual(acquired.assets[0]?.keywords, ["azure", "icons", "1"]);
  assert.equal(acquired.assets[0]?.sourceName, "Source Icon 0001");
  assert.equal(acquired.assets[0]?.sourceUrl, null);
  assert.ok(progressEvents.includes(totalIcons));
  assert.equal(acquired.intakeProgress, null);

  // Reopen the saved draft from staged files and verify exact count and hashes.
  await service.close(window, binding(acquired));
  const reopened = await service.load(window, acquired.workspaceId);
  assert.ok(reopened);
  assert.equal(reopened.assets.length, totalIcons);
  assert.deepEqual(reopened.assets[0]?.keywords, ["azure", "icons", "1"]);
  assert.equal(reopened.assets[0]?.sourceName, "Source Icon 0001");
  assert.equal(reopened.assets[0]?.receipt.locator.value, "https://iconcloud.example/azure");
  assert.equal(reopened.assets[0]?.receipt.sha256, createHash("sha256").update(fixtureIcons[0]!.bytes).digest("hex"));
  assert.equal(
    reopened.assets[totalIcons - 1]?.receipt.sha256,
    createHash("sha256").update(fixtureIcons[totalIcons - 1]!.bytes).digest("hex"),
  );

  assert.equal(reopened.assets.every((asset) => asset.receipt.review === "reviewed"), true);

  // Create and validate candidate.
  const started = await service.startCreationTask(window, { binding: binding(reopened) });
  const deadline = Date.now() + 90_000;
  let current = service.currentSnapshot(window);
  while (Date.now() < deadline) {
    if (current?.creationTask?.taskId === started.creationTask!.taskId &&
        current.creationTask.status !== "running") {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    current = service.currentSnapshot(window);
  }
  assert.equal(current?.creationTask?.status, "paused", current?.creationTask?.message);
  assert.equal(current?.candidate?.status, "validated-candidate");
  assert.equal(current?.candidate?.output.selectedAssetIds.length, totalIcons);
  // Accept exact package hash and reopen offline.
  const record = await service.acceptLibrary(window, {
    binding: binding(current!),
    packageContentHash: current!.candidate!.packageContentHash!,
  });
  assert.equal(record.status, "accepted");
  assert.equal(record.contentHash, current!.candidate!.packageContentHash);

  const offline = await service.loadAcceptedPack(record.packId, record.version);
  assert.ok(offline);
  assert.equal(offline.manifest.assets.length, totalIcons);
  assert.equal(offline.manifest.references.length, totalIcons);
  // Each SVG has one original, one transformed file, and the package has two check JSON files.
  assert.equal(offline.manifest.files.length, totalIcons * 2 + 2);
  for (let index = 0; index < totalIcons; index++) {
    const expectedHash = createHash("sha256").update(fixtureIcons[index]!.bytes).digest("hex");
    assert.equal(offline.manifest.references[index]!.sha256, expectedHash);
  }

  // Verify component v1 32,768-node limit remains strictly enforced.
  const oversizedV1 = { schemaVersion: 1, extra: Array.from({ length: 33_000 }, (_, i) => i) };
  assert.throws(() => validatePackManifest(oversizedV1), /JSON limit reached/u);
});

test("failed, unsafe, duplicate, or cancelled full-library intake preserves prior saved draft", async (t) => {
  const { path: root } = await makeTestDirectory(undefined, '.test-work-intake-fail-');
  t.after(() => rm(root, { recursive: true, force: true }));
  const library = new PackLibraryStore(path.join(root, "user-data"));
  const store = new PackIconCollectionStore(path.join(root, "user-data"));

  let mode: "unsafe-svg" | "changed-identity" | "cancel" = "unsafe-svg";
  const controller = new AbortController();
  const progressSnapshots: Array<number | null> = [];
  const service = new PackIconCollectionWorkspaceService({
    store,
    library,
    chooseSourceFiles: async () => [],
    acquireBrowserInventory: async (_window, request, options) => {
      options?.onProgress?.(1, 1);
      if (mode === "cancel") {
        controller.abort();
        if (options?.signal?.aborted) throw new Error("Icon acquisition was cancelled.");
      }
      if (mode === "changed-identity") {
        return request.items!.map((item) => ({
          ...item,
          stableId: `${item.stableId}-tampered`,
          sourceUrl: null,
          mime: "image/svg+xml" as const,
          bytes: new Uint8Array(svg),
        }));
      }
      return request.items!.map((item) => ({
        ...item,
        sourceUrl: null,
        mime: "image/svg+xml" as const,
        bytes: new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),
      }));
    },
    decodeImage: () => ({ width: 32, height: 32 }),
    onSnapshot: (_window, snapshot) => {
      progressSnapshots.push(snapshot.intakeProgress?.acquired ?? null);
    },
  });

  const created = await service.create(window, {
    schemaVersion: 2,
    productName: "Guarded Icons",
    version: "1.0.0",
    intendedContents: "Test failure preservation.",
    references: [],
  });

  const item = {
    stableId: "icon-1",
    name: "Icon 1",
    selector: "#icon-1",
    pageUrl: "https://iconcloud.example/azure",
  };
  const inventoryHash = createHash("sha256")
    .update(JSON.stringify([[item.stableId, item.name, item.selector, item.pageUrl]]))
    .digest("hex");

  mode = "unsafe-svg";
  const unsafeSnapshot = await service.addBrowserInventory(window, {
      binding: binding(created),
      sourceLabel: "IconCloud",
      pageUrl: "https://iconcloud.example/azure",
      inventoryHash,
      expectedCount: 1,
      items: [item],
    });
  assert.equal(service.currentSnapshot(window)?.revision, created.revision + 1);
  assert.equal(service.currentSnapshot(window)?.assets.length, 0);
  assert.match(unsafeSnapshot.findings[0]!.message, /Icon 1/u);
  assert.match(unsafeSnapshot.findings[0]!.message, /icon-1/u);
  assert.match(unsafeSnapshot.findings[0]!.message, /iconcloud\.example/u);
  assert.equal(progressSnapshots.at(-1), null);

  mode = "changed-identity";
  await assert.rejects(
    service.addBrowserInventory(window, {
      binding: binding(unsafeSnapshot),
      sourceLabel: "IconCloud",
      pageUrl: "https://iconcloud.example/azure",
      inventoryHash,
      expectedCount: 1,
      items: [item],
    }),
    /no longer matches the approved inventory/u,
  );
  assert.equal(service.currentSnapshot(window)?.assets.length, 0);

  mode = "cancel";
  await assert.rejects(
    service.addBrowserInventory(window, {
      binding: binding(unsafeSnapshot),
      sourceLabel: "IconCloud",
      pageUrl: "https://iconcloud.example/azure",
      inventoryHash,
      expectedCount: 1,
      items: [item],
    }, { signal: controller.signal }),
    /cancelled/u,
  );
  assert.equal(service.currentSnapshot(window)?.assets.length, 0);
  assert.equal(progressSnapshots.at(-1), null);
  assert.ok(packLimitsIconCollectionV2.assets >= 1466);
});

interface PipeQueue {
  items: Array<Uint8Array | null>;
  waiters: Array<(value: Uint8Array | null) => void>;
  ended: boolean;
}

function createPipePair(): {
  main: PackPreviewProcessPipeV1;
  child: PackPreviewProcessPipeV1;
} {
  const toChild = createQueue();
  const fromChild = createQueue();
  const make = (readQueue: PipeQueue, writeQueue: PipeQueue): PackPreviewProcessPipeV1 => ({
    async read(signal) {
      if (signal.aborted) throw new Error("aborted");
      if (readQueue.items.length) return readQueue.items.shift()!;
      if (readQueue.ended) return null;
      return new Promise((resolve) => readQueue.waiters.push((value) => resolve(value)));
    },
    async write(bytes, signal) {
      if (signal.aborted) throw new Error("aborted");
      const waiter = writeQueue.waiters.shift();
      if (waiter) waiter(new Uint8Array(bytes));
      else writeQueue.items.push(new Uint8Array(bytes));
    },
    async close() {
      writeQueue.ended = true;
      for (const waiter of writeQueue.waiters.splice(0)) waiter(null);
    },
  });
  return { main: make(toChild, fromChild), child: make(fromChild, toChild) };
}

function createQueue(): PipeQueue {
  return { items: [], waiters: [], ended: false };
}

test("icon Pack saves retry a rename that Windows briefly blocks", async () => {
  const { renameWithRetry } = await import("../src/main/pack-icon-collection-store.js");
  const busy = (code: string) => Object.assign(new Error(code), { code });
  let calls = 0;
  await renameWithRetry("a.tmp", "a", async () => {
    calls += 1;
    if (calls < 3) throw busy("EPERM");
  });
  assert.equal(calls, 3);
  let denied = 0;
  await assert.rejects(renameWithRetry("b.tmp", "b", async () => { denied += 1; throw busy("ENOENT"); }), /ENOENT/u);
  assert.equal(denied, 1, "other errors fail at once");
  let always = 0;
  await assert.rejects(renameWithRetry("c.tmp", "c", async () => { always += 1; throw busy("EBUSY"); }, 3), /EBUSY/u);
  assert.equal(always, 3);
});
