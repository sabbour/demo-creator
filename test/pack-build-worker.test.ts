import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { BuildOptions, BuildResult } from "esbuild";
import { PackBuildService } from "../src/main/pack-build-service.js";
import {
  MxcPackBuildWorkerService,
  runPackBuildWorker,
} from "../src/main/pack-build-worker.js";
import type { PackPreviewProcessPipeV1 } from "../src/shared/pack-preview-process.js";
import {
  PackBuildWorkerDecoderV1,
  encodePackBuildWorkerFrameV1,
  packBuildWorkerProtocolLimitsV1,
  packBuildWorkerTransferFramesV1,
  type PackBuildWorkerBindingV1,
} from "../src/shared/pack-build-worker-protocol.js";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { verifyPackBuildWorkerArtifacts } from "../src/main/pack-build-worker-artifacts.js";
import { packBuildWorkerEsbuildPath } from "../src/main/pack-build-worker-runtime.js";
import type { PackDraftPackageV1, PackStore } from "../src/main/pack-store.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import type { PackIconCollectionWorkspaceSnapshotV2 } from "../src/shared/pack-icon-collection.js";
import { packLimitsV1 } from "../src/shared/packs.js";
import {
  makeBinding,
  makeCandidate,
  makeEvidenceMap,
  makeReview,
  makeWorkspace,
} from "./pack-creator-fixtures.js";

const workerBinding: PackBuildWorkerBindingV1 = {
  requestId: "worker-request",
  generation: 1,
  workspaceId: "workspace-main",
  workspaceRevision: 1,
  candidateId: "candidate-main",
  candidateRevision: 0,
  candidateHash: "a".repeat(64),
  runtimeManifestHash: "b".repeat(64),
  previewEpoch: 1,
};

test("worker selects only the app-owned Windows x64 compiler", () => {
  const root = path.resolve("synthetic-worker-runtime");
  assert.equal(packBuildWorkerEsbuildPath(root, "win32", "x64"),
    path.join(root, "node_modules", "@esbuild", "win32-x64", "esbuild.exe"));
  assert.throws(() => packBuildWorkerEsbuildPath(root, "win32", "arm64"));
  assert.throws(() => packBuildWorkerEsbuildPath(root, "linux", "x64"));
  assert.throws(() => packBuildWorkerEsbuildPath("relative", "win32", "x64"));
});

test("worker artifact verification accepts package metadata normalized by electron-builder", async () => {
  const root = path.join(process.cwd(), `.mxc-worker-artifacts-${randomUUID()}`);
  const workerPath = "dist/main/pack-build-worker.js";
  const compilerPath = "node_modules/@esbuild/win32-x64/esbuild.exe";
  const boundaryPath = "dist/main/package.json";
  const resvgPaths = [
    "node_modules/@resvg/resvg-js/index.js",
    "node_modules/@resvg/resvg-js/js-binding.js",
    "node_modules/@resvg/resvg-js-win32-x64-msvc/resvgjs.win32-x64-msvc.node",
  ];
  const worker = Buffer.from("synthetic worker entry");
  const compiler = Buffer.from("synthetic compiler");
  const boundary = Buffer.from('{"type":"commonjs"}');
  const runtimeNames = ["react.js", "client.js", "jsx.js", "jsxdev.js", "fluent.js"];
  const hash = (bytes: Uint8Array) => ({
    byteLength: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  await mkdir(path.join(root, "dist", "main"), { recursive: true });
  await mkdir(path.join(root, "node_modules", "esbuild"), { recursive: true });
  await mkdir(path.dirname(path.join(root, ...compilerPath.split("/"))), { recursive: true });
  await mkdir(path.join(root, "dist", "main", "pack-runtime"), { recursive: true });
  try {
    await writeFile(path.join(root, ...workerPath.split("/")), worker);
    await writeFile(path.join(root, "dist", "main", "file-download-worker.js"), worker);
    await writeFile(path.join(root, ...boundaryPath.split("/")), boundary);
    await writeFile(path.join(root, ...compilerPath.split("/")), compiler);
    for (const resvgPath of resvgPaths) {
      await mkdir(path.dirname(path.join(root, ...resvgPath.split("/"))), { recursive: true });
      await writeFile(path.join(root, ...resvgPath.split("/")), worker);
    }
    await writeFile(path.join(root, "node_modules", "@resvg", "resvg-js", "package.json"),
      JSON.stringify({ name: "@resvg/resvg-js", version: "2.6.2", main: "index.js", scripts: { install: "install.sh" } }));
    await writeFile(path.join(root, "node_modules", "@resvg", "resvg-js-win32-x64-msvc", "package.json"),
      JSON.stringify({ name: "@resvg/resvg-js-win32-x64-msvc", version: "2.6.2", main: "resvgjs.win32-x64-msvc.node", readme: "ignored" }));
    for (const name of runtimeNames) {
      await writeFile(path.join(root, "dist", "main", "pack-runtime", name), worker);
    }
    await writeFile(path.join(root, "node_modules", "esbuild", "package.json"),
      JSON.stringify({ version: "0.28.2", scripts: { install: "install.sh" } }));
    await writeFile(path.join(root, "dist", "main", "pack-build-worker.manifest.json"), JSON.stringify({
      schemaVersion: 1,
      compilerVersion: "0.28.2",
      artifacts: [
        { path: workerPath, ...hash(worker) },
        { path: "dist/main/file-download-worker.js", ...hash(worker) },
        { path: boundaryPath, ...hash(boundary) },
        { path: compilerPath, ...hash(compiler) },
        ...resvgPaths.map((path) => ({ path, ...hash(worker) })),
        ...runtimeNames.map((name) => ({ path: `dist/main/pack-runtime/${name}`, ...hash(worker) })),
      ],
    }));
    await verifyPackBuildWorkerArtifacts(root);
    await writeFile(path.join(root, "dist", "main", "pack-runtime", "react.js"), Buffer.from("changed runtime"));
    await assert.rejects(verifyPackBuildWorkerArtifacts(root), /pack-runtime\/react\.js/);
    await writeFile(path.join(root, "dist", "main", "pack-runtime", "react.js"), worker);
    await writeFile(path.join(root, ...boundaryPath.split("/")), Buffer.from('{"type":"module"}'));
    await assert.rejects(verifyPackBuildWorkerArtifacts(root), /dist\/main\/package\.json/);
    await writeFile(path.join(root, ...boundaryPath.split("/")), boundary);
    await writeFile(path.join(root, "node_modules", "esbuild", "package.json"),
      JSON.stringify({ version: "0.28.2" }));
    await writeFile(path.join(root, "node_modules", "@resvg", "resvg-js", "package.json"),
      JSON.stringify({ name: "@resvg/resvg-js", version: "2.6.2", main: "index.js" }));
    await writeFile(path.join(root, "node_modules", "@resvg", "resvg-js-win32-x64-msvc", "package.json"),
      JSON.stringify({ name: "@resvg/resvg-js-win32-x64-msvc", version: "2.6.2", main: "resvgjs.win32-x64-msvc.node" }));
    await verifyPackBuildWorkerArtifacts(root);
    await writeFile(path.join(root, "node_modules", "@resvg", "resvg-js", "package.json"),
      JSON.stringify({ name: "@resvg/resvg-js", version: "2.6.1", main: "index.js" }));
    await assert.rejects(verifyPackBuildWorkerArtifacts(root), /SVG renderer package metadata/);
    await writeFile(path.join(root, "node_modules", "@resvg", "resvg-js", "package.json"),
      JSON.stringify({ name: "@resvg/resvg-js", version: "2.6.2", main: "index.js" }));
    await writeFile(path.join(root, ...compilerPath.split("/")), Buffer.from("changed compiler"));
    await assert.rejects(verifyPackBuildWorkerArtifacts(root), /failed integrity validation/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("worker transfer framing validates chunks, hashes, and the frame cap", () => {
  const bytes = Uint8Array.from({ length: 700_000 }, (_, index) => index % 251);
  const frames = [...packBuildWorkerTransferFramesV1(workerBinding, "request", bytes)];
  const decoder = new PackBuildWorkerDecoderV1();
  const decoded = frames.flatMap((frame) => decoder.push(frame));
  decoder.finish();
  assert.equal(decoded[0]?.header.kind, "transfer-start");
  assert.deepEqual(
    decoded.filter((frame) => frame.header.kind === "transfer-chunk").map((frame) => frame.payload.byteLength),
    [256 * 1024, 256 * 1024, 175_712],
  );
  assert.equal(decoded.at(-1)?.header.kind, "transfer-end");
  assert.throws(() => decoder.push(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0)));
  assert.ok(packBuildWorkerProtocolLimitsV1.transferBytes >= bytes.byteLength);
});

test("worker reports a binding-held failure for a hostile follow-up frame", async () => {
  const { main, worker } = createPipePair();
  const writes: Uint8Array[] = [];
  const ownerRead = main.read.bind(main);
  const ownerWrite = main.write.bind(main);
  main.read = (signal) => ownerRead(signal);
  main.write = async (bytes, signal) => {
    writes.push(new Uint8Array(bytes));
    await ownerWrite(bytes, signal);
  };
  const task = runPackBuildWorker(worker, {
    async build() { throw new Error("The hostile request must not reach the builder."); },
  } as unknown as PackBuildService, new AbortController().signal);
  const valid = encodePackBuildWorkerFrameV1({
    schemaVersion: 1,
    binding: workerBinding,
    kind: "transfer-start",
    direction: "request",
    byteLength: 1,
    sha256: createHash("sha256").update(Uint8Array.of(0)).digest("hex"),
  });
  const view = new DataView(valid.buffer, valid.byteOffset, valid.byteLength);
  const headerBytes = view.getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(valid.subarray(8, 8 + headerBytes)));
  header.hostile = true;
  const hostile = new TextEncoder().encode(JSON.stringify(header));
  const frame = new Uint8Array(8 + hostile.byteLength);
  new DataView(frame.buffer).setUint32(0, hostile.byteLength);
  frame.set(hostile, 8);
  await main.write(valid, new AbortController().signal);
  await main.write(frame, new AbortController().signal);
  await assert.rejects(task);
  const response = new PackBuildWorkerDecoderV1().push((await main.read(new AbortController().signal))!);
  assert.equal(response[0]?.header.kind, "failure");
  assert.equal(response[0]?.header.kind === "failure" ? response[0].header.code : null, "build-failed");
  assert.equal(writes.length, 2);
});

test("worker admission stays closed without loading the runtime or launching MXC", async () => {
  let launched = false;
  let verified = false;
  const service = new MxcPackBuildWorkerService(
    {
      async launch() {
        launched = true;
        throw new Error("The pending worker gate must block launch.");
      },
    },
    "pending",
    async () => { verified = true; },
  );
  await assert.rejects(
    service.build({} as PackWorkspaceSnapshotV1, {} as PackDraftPackageV1, new AbortController().signal),
    (error: unknown) => error instanceof Error && error.name === "PackPreviewIsolationUnavailableError" &&
      "code" in error && error.code === "runtime-acceptance-pending",
  );
  assert.equal(launched, false);
  assert.equal(verified, false);
});

test("worker workspace operations list, read, and write bounded Pack files per MXC call", async () => {
  const snapshot = await createCandidateSnapshot();
  const roots: string[] = [];
  let terminated = 0;
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      const root = path.join(process.cwd(), `.mxc-workspace-operation-${randomUUID()}`);
      roots.push(root);
      await mkdir(root, { recursive: true });
      const { main, worker } = createPipePair();
      const task = runPackBuildWorker(worker, {
        async build() { throw new Error("Workspace file operations must not compile."); },
      } as unknown as PackBuildService, request.signal, root);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-mxc-workspace",
        pipe: main,
        async terminateAndWait() {
          await task;
          terminated += 1;
          await rm(root, { recursive: true, force: true });
          return true;
        },
      };
    },
  }, "accepted");
  try {
    const listed = await service.operateWorkspace(snapshot, { kind: "list" }, new AbortController().signal);
    assert.deepEqual(listed.result, {
      kind: "list",
      paths: ["src/overview.css", "src/Overview.tsx"],
    });
    const read = await service.operateWorkspace(
      snapshot,
      { kind: "read", path: "src/Overview.tsx" },
      new AbortController().signal,
    );
    assert.equal(read.result.kind, "read");
    assert.match(read.result.kind === "read" ? read.result.content : "", /Overview/);
    const written = await service.operateWorkspace(snapshot, {
      kind: "write",
      path: "src/NewTokens.json",
      role: "tokens",
      content: '{"accent":"#0078d4"}',
    }, new AbortController().signal);
    assert.ok(written.files.some((file) =>
      file.path === "src/NewTokens.json" && file.content === '{"accent":"#0078d4"}'));
    assert.equal(terminated, 3);
    for (const root of roots) assert.equal(await pathExists(root), false);
  } finally {
    for (const root of roots) await rm(root, { recursive: true, force: true });
  }
});

test("worker workspace tools reject absolute and parent-traversal paths before launch", async () => {
  const snapshot = await createCandidateSnapshot();
  let launched = 0;
  const service = new MxcPackBuildWorkerService({
    async launch() {
      launched += 1;
      throw new Error("Unsafe workspace paths must not launch MXC.");
    },
  }, "accepted");
  for (const pathValue of ["C:\\host.txt", "/host.txt", "../host.txt", "src/../../host.txt"]) {
    await assert.rejects(
      service.operateWorkspace(
        snapshot,
        { kind: "read", path: pathValue },
        new AbortController().signal,
      ),
      /Unsafe Pack path/,
    );
  }
  assert.equal(launched, 0);
});

test("worker workspace output is validated only after confirmed tree cleanup", async () => {
  const snapshot = await createCandidateSnapshot();
  let terminated = 0;
  const statuses: string[] = [];
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main, worker } = createPipePair();
      const task = (async () => {
        const decoder = new PackBuildWorkerDecoderV1();
        let ended = false;
        while (!ended) {
          const chunk = await worker.read(request.signal);
          if (!chunk) throw new Error("The request pipe closed.");
          for (const frame of decoder.push(chunk)) ended = frame.header.kind === "transfer-end";
        }
        decoder.finish();
        const binding = decoder.getBinding()!;
        const response = serializeForTest({
          schemaVersion: 1,
          operation: "write",
          files: snapshot.candidate!.output.files.map((file) =>
            file.path === "src/overview.css"
              ? { ...file, content: "changed outside the operation" }
              : file.path === "src/Overview.tsx"
                ? { ...file, content: "requested content" }
                : file),
          result: { kind: "write", path: "src/Overview.tsx" },
        });
        for (const frame of packBuildWorkerTransferFramesV1(binding, "result", response)) {
          await worker.write(frame, request.signal);
        }
        await worker.close();
      })();
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-invalid-workspace",
        pipe: main,
        async terminateAndWait() {
          terminated += 1;
          await task;
          return true;
        },
      };
    },
  }, "accepted");
  await assert.rejects(service.operateWorkspace(snapshot, {
    kind: "write",
    path: "src/Overview.tsx",
    role: "source",
    content: "requested content",
  }, new AbortController().signal, (status) => statuses.push(status)), /write changed another file/);
  assert.equal(terminated, 1);
  assert.deepEqual(statuses, ["running", "idle"]);
});

test("worker workspace cleanup failure blocks reuse until the process tree stops", async () => {
  const snapshot = await createCandidateSnapshot();
  let canStop = false;
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-workspace-cleanup",
        pipe: {
          async read() { return null; },
          async write() {},
          async close() {},
        },
        async terminateAndWait() { return canStop; },
      };
    },
  }, "accepted");
  await assert.rejects(
    service.operateWorkspace(snapshot, { kind: "list" }, new AbortController().signal),
    (error: unknown) => error instanceof Error &&
      "code" in error && error.code === "cleanup-unconfirmed",
  );
  await assert.rejects(service.ensureReady(), /previous Pack build worker/);
  canStop = true;
  await service.ensureReady();
});

test("worker status starts after launch and stays unavailable when cleanup is unconfirmed", async () => {
  const snapshot = await createCandidateSnapshot();
  const statuses: string[] = [];
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-workspace-status",
        pipe: {
          async read() { return null; },
          async write() {},
          async close() {},
        },
        async terminateAndWait() { return false; },
      };
    },
  }, "accepted");
  await assert.rejects(
    service.operateWorkspace(
      snapshot,
      { kind: "list" },
      new AbortController().signal,
      (status) => statuses.push(status),
    ),
    /tree did not stop/u,
  );
  assert.deepEqual(statuses, ["running", "unavailable"]);
});

test("worker status reports unavailable when MXC launch fails", async () => {
  const snapshot = await createCandidateSnapshot();
  const statuses: string[] = [];
  const service = new MxcPackBuildWorkerService({
    async launch() {
      throw new Error("synthetic MXC launch failure");
    },
  }, "accepted");
  await assert.rejects(
    service.operateWorkspace(
      snapshot,
      { kind: "list" },
      new AbortController().signal,
      (status) => statuses.push(status),
    ),
    /synthetic MXC launch failure/u,
  );
  assert.deepEqual(statuses, ["unavailable"]);
});

test("worker status returns to idle after confirmed workspace process cleanup", async () => {
  const snapshot = await createCandidateSnapshot();
  const statuses: string[] = [];
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      const root = path.join(process.cwd(), `.mxc-workspace-status-${randomUUID()}`);
      await mkdir(root, { recursive: true });
      const { main, worker } = createPipePair();
      const task = runPackBuildWorker(worker, {
        async build() { throw new Error("Workspace file operations must not compile."); },
      } as unknown as PackBuildService, request.signal, root);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-workspace-idle",
        pipe: main,
        async terminateAndWait() {
          await task;
          await rm(root, { recursive: true, force: true });
          return true;
        },
      };
    },
  }, "accepted");
  await service.operateWorkspace(
    snapshot,
    { kind: "list" },
    new AbortController().signal,
    (status) => statuses.push(status),
  );
  assert.deepEqual(statuses, ["running", "idle"]);
});

test("worker builds restored Buffer-backed Pack files and confirms worker cleanup", async () => {
  const initial = makeWorkspace();
  const evidence = makeEvidenceMap(initial.selectedEvidence);
  const candidate = makeCandidate(initial);
  let draftPackage: PackDraftPackageV1 | undefined;
  const creator = new PackCreatorService(initial, {
    model: {
      isModelAvailable: () => true,
      async generatePackCandidate() { return candidate; },
    },
    evidenceReader: {
      async read(receipt) {
        return evidence.get(receipt.evidenceId)!;
      },
    },
    store: {
      async saveDraft(_snapshot: PackWorkspaceSnapshotV1, draft: PackDraftPackageV1) {
        draftPackage = draft;
      },
    } as unknown as PackStore,
  });
  creator.start({ binding: makeBinding(initial), review: makeReview(initial) });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (creator.currentSnapshot().request?.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const snapshot = creator.currentSnapshot();
  assert.equal(snapshot.request?.status, "completed");
  await creator.saveDraft(makeBinding(snapshot));
  assert.ok(draftPackage);

  const builder = new PackBuildService({
    resolveDirectory: "C:\\synthetic-pack-worker",
    loadEsbuild: async () => ({
      version: "0.28.2",
      async context(options: BuildOptions) {
        return {
          async rebuild() {
            const file = (name: string, text: string) => ({
              path: path.join(options.outdir!, name),
              contents: new TextEncoder().encode(text),
            });
            return {
              errors: [],
              warnings: [],
              outputFiles: [
                file("build/overview.js", "export default function Overview(){return null}"),
                file("build/overview.css", "main{display:block}"),
              ],
            } as unknown as BuildResult;
          },
          cancel() {},
          async dispose() {},
        };
      },
    }),
  });

  let workerTask: Promise<void> | undefined;
  let terminated = 0;
  let startVerification!: () => void;
  let finishVerification!: () => void;
  const verificationStarted = new Promise<void>((resolve) => { startVerification = resolve; });
  const verification = new Promise<void>((resolve) => { finishVerification = resolve; });
  let verificationCalls = 0;
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main, worker } = createPipePair();
      workerTask = runPackBuildWorker(worker, builder, request.signal);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-mxc-worker",
        pipe: main,
        async terminateAndWait() {
          terminated += 1;
          await workerTask;
          return true;
        },
      };
    },
  }, "accepted", async () => {
    verificationCalls += 1;
    startVerification();
    await verification;
  });
  const restoredDraft = {
    ...draftPackage!,
    files: draftPackage!.files.map((file) => ({ ...file, bytes: Buffer.from(file.bytes) })),
  };
  const signal = new AbortController().signal;
  const build = service.build(snapshot, restoredDraft, signal);
  await verificationStarted;
  await assert.rejects(
    service.build(snapshot, restoredDraft, new AbortController().signal),
    (error: unknown) => error instanceof Error && error.name === "PackPreviewIsolationUnavailableError" &&
      "code" in error && error.code === "inspection-unknown",
  );
  await assert.rejects(
    service.ensureReady(),
    (error: unknown) => error instanceof Error && error.name === "PackPreviewIsolationUnavailableError" &&
      "code" in error && error.code === "inspection-unknown",
  );
  assert.equal(verificationCalls, 1);
  finishVerification();
  const outcome = await build;
  assert.equal(outcome.result.status, "succeeded");
  assert.ok(outcome.result.outputs.some((output) => output.path === "build/overview.js"));
  assert.equal(terminated, 1);
  await service.ensureReady();

  const inputFailure = new Error("synthetic worker input failure");
  let canStop = false;
  const failingService = new MxcPackBuildWorkerService({
    async launch(request) {
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-failing-worker",
        pipe: {
          async read() { return null; },
          async write() { throw inputFailure; },
          async close() {},
        },
        async terminateAndWait() { return canStop; },
      };
    },
  }, "accepted");
  await assert.rejects(failingService.build(snapshot, restoredDraft, signal), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal("code" in error && error.code, "cleanup-unconfirmed");
    assert.equal(error.cause, inputFailure);
    assert.match(error.message, /worker tree did not stop/);
    assert.match(error.message, /synthetic worker input failure/);
    return true;
  });
  await assert.rejects(failingService.ensureReady(), /previous Pack build worker/);
  canStop = true;
  await failingService.ensureReady();
});

test("icon workspace operations list, write, and read bounded task files per MXC call", async () => {
  const snapshot = createIconSnapshot();
  const roots: string[] = [];
  let terminated = 0;
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      const root = path.join(process.cwd(), `.mxc-icon-workspace-${randomUUID()}`);
      roots.push(root);
      await mkdir(root, { recursive: true });
      const { main, worker } = createPipePair();
      const task = runPackBuildWorker(worker, {
        async build() {
          throw new Error("Icon workspace operations must not run component build.");
        },
      }, request.signal, root);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-mxc-icon-workspace",
        pipe: main,
        async terminateAndWait() {
          await task;
          terminated += 1;
          await rm(root, { recursive: true, force: true });
          return true;
        },
      };
    },
  }, "accepted");
  try {
    const emptyList = await service.operateIconWorkspace(
      snapshot,
      [],
      { kind: "list" },
      new AbortController().signal,
    );
    assert.deepEqual(emptyList.files, []);
    assert.deepEqual(emptyList.result, { kind: "list", paths: [] });

    const written = await service.operateIconWorkspace(
      snapshot,
      emptyList.files,
      {
        kind: "write",
        path: "tasks/extract-icons.mjs",
        role: "source",
        content: "export const categorySelector = '[data-category]';\n",
      },
      new AbortController().signal,
    );
    assert.equal(written.files.length, 1);
    assert.equal(written.files[0]?.path, "tasks/extract-icons.mjs");

    const listed = await service.operateIconWorkspace(
      snapshot,
      written.files,
      { kind: "list" },
      new AbortController().signal,
    );
    assert.deepEqual(listed.result, {
      kind: "list",
      paths: ["tasks/extract-icons.mjs"],
    });

    const read = await service.operateIconWorkspace(
      snapshot,
      listed.files,
      { kind: "read", path: "tasks/extract-icons.mjs" },
      new AbortController().signal,
    );
    assert.deepEqual(read.result, {
      kind: "read",
      path: "tasks/extract-icons.mjs",
      content: "export const categorySelector = '[data-category]';\n",
    });

    assert.equal(terminated, 4);
    for (const root of roots) assert.equal(await pathExists(root), false);
  } finally {
    for (const root of roots) await rm(root, { recursive: true, force: true });
  }
});

test("icon workspace tools reject invalid, oversized, and out-of-area paths fail-closed", async () => {
  const snapshot = createIconSnapshot();
  let launched = 0;
  const service = new MxcPackBuildWorkerService({
    async launch() {
      launched += 1;
      throw new Error("Unsafe icon workspace paths must not launch MXC.");
    },
  }, "accepted");

  for (const pathValue of ["C:\\host.txt", "/host.txt", "../host.txt", "tasks/../../host.txt"]) {
    await assert.rejects(
      service.operateIconWorkspace(
        snapshot,
        [],
        { kind: "write", path: pathValue, role: "source", content: "x" },
        new AbortController().signal,
      ),
      /Unsafe Pack path/,
    );
  }

  await assert.rejects(
    service.operateIconWorkspace(
      snapshot,
      [],
      {
        kind: "write",
        path: "tasks/too-big.txt",
        role: "source",
        content: "a".repeat(packLimitsV1.textBytes + 1),
      },
      new AbortController().signal,
    ),
  );
  assert.equal(launched, 0);

  let terminated = 0;
  const unexpectedOutputService = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main, worker } = createPipePair();
      const task = (async () => {
        const decoder = new PackBuildWorkerDecoderV1();
        let ended = false;
        while (!ended) {
          const chunk = await worker.read(request.signal);
          if (!chunk) throw new Error("The request pipe closed.");
          for (const frame of decoder.push(chunk)) ended = frame.header.kind === "transfer-end";
        }
        decoder.finish();
        const binding = decoder.getBinding()!;
        const response = serializeForTest({
          schemaVersion: 1,
          operation: "write",
          files: [
            { path: "tasks/requested.txt", role: "source", content: "ok" },
            { path: "../outside.txt", role: "source", content: "bad" },
          ],
          result: { kind: "write", path: "tasks/requested.txt" },
        });
        for (const frame of packBuildWorkerTransferFramesV1(binding, "result", response)) {
          await worker.write(frame, request.signal);
        }
        await worker.close();
      })();
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-invalid-icon-workspace",
        pipe: main,
        async terminateAndWait() {
          terminated += 1;
          await task;
          return true;
        },
      };
    },
  }, "accepted");

  await assert.rejects(
    unexpectedOutputService.operateIconWorkspace(
      snapshot,
      [],
      { kind: "write", path: "tasks/requested.txt", role: "source", content: "ok" },
      new AbortController().signal,
    ),
    /Unsafe Pack path/,
  );
  assert.equal(terminated, 1);
});

test("icon workspace runner executes in per-call scratch directory with minimal env and extracts only out/ after cleanup", async () => {
  const snapshot = createIconSnapshot();
  const roots: string[] = [];
  const launchedTimeouts: Array<number | undefined> = [];
  let terminated = 0;
  const previousSecret = process.env.DEMO_CREATOR_TEST_HOST_SECRET;
  process.env.DEMO_CREATOR_TEST_HOST_SECRET = "host-secret-canary";
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      launchedTimeouts.push(request.timeoutMs);
      const root = path.join(process.cwd(), `.mxc-icon-run-${randomUUID()}`);
      roots.push(root);
      await mkdir(root, { recursive: true });
      const { main, worker } = createPipePair();
      const task = runPackBuildWorker(worker, {
        async build() {
          throw new Error("Icon workspace runner must not run component build.");
        },
      }, request.signal, root);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-mxc-icon-runner",
        pipe: main,
        async terminateAndWait() {
          await task;
          terminated += 1;
          await rm(root, { recursive: true, force: true });
          return true;
        },
      };
    },
  }, "accepted");
  try {
    const files = [
      {
        path: "tasks/data.json",
        role: "tokens" as const,
        content: '{"count":2}',
      },
      {
        path: "tasks/run.mjs",
        role: "source" as const,
        content: [
          "import { readFileSync, writeFileSync } from 'node:fs';",
          "const data = JSON.parse(readFileSync('tasks/data.json', 'utf8'));",
          "writeFileSync('scratch-ignored.txt', 'must-not-extract');",
          "writeFileSync('out/summary.json', JSON.stringify({",
          "  cwd: process.cwd(),",
          "  hasHostSecret: 'DEMO_CREATOR_TEST_HOST_SECRET' in process.env,",
          "  hasAppPackage: 'DEMO_CREATOR_APP_PACKAGE_PATH' in process.env,",
          "  count: data.count,",
          "}));",
          "console.log('runner-ok');",
        ].join("\n"),
      },
    ];
    const result = await service.runIconWorkspace(
      snapshot,
      files,
      "tasks/run.mjs",
      new AbortController().signal,
    );
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /runner-ok/);
    assert.equal(result.outputs.length, 1);
    assert.equal(result.outputs[0]?.path, "out/summary.json");
    const parsed = JSON.parse(result.outputs[0]!.content);
    assert.equal(parsed.cwd, roots[0]);
    assert.notEqual(parsed.cwd, process.cwd());
    assert.equal(parsed.hasHostSecret, false);
    assert.equal(parsed.hasAppPackage, false);
    assert.equal(parsed.count, 2);
    assert.deepEqual(launchedTimeouts, [0]);
    assert.equal(terminated, 1);
    assert.equal(await pathExists(roots[0]!), false);
  } finally {
    if (previousSecret === undefined) delete process.env.DEMO_CREATOR_TEST_HOST_SECRET;
    else process.env.DEMO_CREATOR_TEST_HOST_SECRET = previousSecret;
    for (const root of roots) await rm(root, { recursive: true, force: true });
  }
});

test("icon workspace runner fails closed on unsafe entrypoints, cancellation cleanup failure, and invalid outputs", async () => {
  const snapshot = createIconSnapshot();
  let launched = 0;
  const noLaunchService = new MxcPackBuildWorkerService({
    async launch() {
      launched += 1;
      throw new Error("Unsafe runner entrypoints must not launch MXC.");
    },
  }, "accepted");

  const validFiles = [{ path: "tasks/run.mjs", role: "source" as const, content: "console.log(1);" }];
  for (const entrypoint of ["../escape.mjs", "out/evil.mjs", "tasks/data.txt", "tasks/missing.mjs"]) {
    await assert.rejects(
      noLaunchService.runIconWorkspace(snapshot, validFiles, entrypoint, new AbortController().signal),
    );
  }
  assert.equal(launched, 0);

  // Cancellation + unconfirmed cleanup blocks reuse until process tree stops.
  let canStop = false;
  const controller = new AbortController();
  const cancelRoot = path.join(process.cwd(), `.mxc-icon-cancel-${randomUUID()}`);
  await mkdir(cancelRoot, { recursive: true });
  const cancelService = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main, worker } = createPipePair();
      const workerTask = runPackBuildWorker(worker, {
        async build() { throw new Error("not used"); },
      }, request.signal, cancelRoot).catch(() => undefined);
      setTimeout(() => controller.abort(), 20);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-cancel-runner",
        pipe: main,
        async terminateAndWait() {
          if (!canStop) return false;
          await workerTask;
          await rm(cancelRoot, { recursive: true, force: true });
          return true;
        },
      };
    },
  }, "accepted");
  try {
    await assert.rejects(
      cancelService.runIconWorkspace(
        snapshot,
        [{ path: "tasks/wait.mjs", role: "source", content: "setTimeout(() => {}, 5000);" }],
        "tasks/wait.mjs",
        controller.signal,
      ),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "cleanup-unconfirmed",
    );
    await assert.rejects(cancelService.ensureReady(), /previous Pack build worker/);
    canStop = true;
    await cancelService.ensureReady();
    assert.equal(await pathExists(cancelRoot), false);
  } finally {
    await rm(cancelRoot, { recursive: true, force: true });
  }

  // Output validation rejects paths outside out/.
  let badOutTerminated = 0;
  const badOutService = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main, worker } = createPipePair();
      const task = (async () => {
        const decoder = new PackBuildWorkerDecoderV1();
        let ended = false;
        while (!ended) {
          const chunk = await worker.read(request.signal);
          if (!chunk) throw new Error("The request pipe closed.");
          for (const frame of decoder.push(chunk)) ended = frame.header.kind === "transfer-end";
        }
        decoder.finish();
        const binding = decoder.getBinding()!;
        const response = serializeForTest({
          schemaVersion: 1,
          entrypoint: "tasks/run.mjs",
          exitCode: 0,
          stdout: "",
          stderr: "",
          outputs: [{ path: "tasks/outside-out.json", content: "{}" }],
        });
        for (const frame of packBuildWorkerTransferFramesV1(binding, "result", response)) {
          await worker.write(frame, request.signal);
        }
        await worker.close();
      })();
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-bad-out-runner",
        pipe: main,
        async terminateAndWait() {
          badOutTerminated += 1;
          await task;
          return true;
        },
      };
    },
  }, "accepted");
  await assert.rejects(
    badOutService.runIconWorkspace(snapshot, validFiles, "tasks/run.mjs", new AbortController().signal),
    /invalid output path/,
  );
  assert.equal(badOutTerminated, 1);
});

test("icon workspace runner rejects deep trees, overlong output paths, and hard-linked output files", async () => {
  const snapshot = createIconSnapshot();
  const roots: string[] = [];
  const workerErrors: unknown[] = [];
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      const root = path.join(process.cwd(), `.mxc-icon-bounds-${randomUUID()}`);
      roots.push(root);
      await mkdir(root, { recursive: true });
      const { main, worker } = createPipePair();
      const task = runPackBuildWorker(worker, {
        async build() { throw new Error("not used"); },
      }, request.signal, root).catch((error) => {
        workerErrors.push(error);
      });
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-mxc-icon-bounds",
        pipe: main,
        async terminateAndWait() {
          await task;
          await rm(root, { recursive: true, force: true });
          return true;
        },
      };
    },
  }, "accepted");

  try {
    // 1. Deep directory tree (>16 levels) fails incrementally during traversal.
    await assert.rejects(
      service.runIconWorkspace(
        snapshot,
        [{
          path: "tasks/deep.mjs",
          role: "source",
          content: [
            "import { mkdirSync, writeFileSync } from 'node:fs';",
            "const dir = 'out/' + Array.from({ length: 18 }, (_, i) => `d${i}`).join('/');",
            "mkdirSync(dir, { recursive: true });",
            "writeFileSync(`${dir}/file.txt`, 'x');",
          ].join("\n"),
        }],
        "tasks/deep.mjs",
        new AbortController().signal,
      ),
    );

    // 2. Overlong output path (>240 chars) fails incrementally during traversal.
    await assert.rejects(
      service.runIconWorkspace(
        snapshot,
        [{
          path: "tasks/longpath.mjs",
          role: "source",
          content: [
            "import { writeFileSync } from 'node:fs';",
            "writeFileSync('out/' + 'a'.repeat(237), 'x');",
          ].join("\n"),
        }],
        "tasks/longpath.mjs",
        new AbortController().signal,
      ),
    );

    // 3. Hard-linked file inside out/ (nlink !== 1) is rejected during output extraction.
    await assert.rejects(
      service.runIconWorkspace(
        snapshot,
        [
          { path: "tasks/secret.txt", role: "tokens", content: "staged-input" },
          {
            path: "tasks/hardlink.mjs",
            role: "source",
            content: [
              "import { linkSync } from 'node:fs';",
              "linkSync('tasks/secret.txt', 'out/linked.txt');",
            ].join("\n"),
          },
        ],
        "tasks/hardlink.mjs",
        new AbortController().signal,
      ),
    );

    // 4. Sparse oversized file inside out/ is rejected via handle.stat() and bounded handle read.
    await assert.rejects(
      service.runIconWorkspace(
        snapshot,
        [{
          path: "tasks/sparse.mjs",
          role: "source",
          content: [
            "import { closeSync, ftruncateSync, openSync } from 'node:fs';",
            "const fd = openSync('out/sparse.txt', 'w');",
            `ftruncateSync(fd, ${packLimitsV1.textBytes + 1});`,
            "closeSync(fd);",
          ].join("\n"),
        }],
        "tasks/sparse.mjs",
        new AbortController().signal,
      ),
    );

    // 5. Large number of empty directories under out/ is rejected by total entry cap.
    await assert.rejects(
      service.runIconWorkspace(
        snapshot,
        [{
          path: "tasks/empty-dirs.mjs",
          role: "source",
          content: [
            "import { mkdirSync } from 'node:fs';",
            `for (let i = 0; i <= ${packLimitsV1.files}; i += 1) mkdirSync(\`out/d\${i}\`);`,
          ].join("\n"),
        }],
        "tasks/empty-dirs.mjs",
        new AbortController().signal,
      ),
    );

    // 6. Replacing out/ with a junction or creating a nested junction inside out/ is rejected.
    await assert.rejects(
      service.runIconWorkspace(
        snapshot,
        [
          { path: "tasks/secret.txt", role: "tokens", content: "staged-input" },
          {
            path: "tasks/root-junction.mjs",
            role: "source",
            content: [
              "import { rmSync, symlinkSync } from 'node:fs';",
              "rmSync('out', { recursive: true, force: true });",
              "symlinkSync('tasks', 'out', 'junction');",
            ].join("\n"),
          },
        ],
        "tasks/root-junction.mjs",
        new AbortController().signal,
      ),
      /Pack build worker failed/,
    );
    assert.match(String(workerErrors.at(-1)), /output directory is invalid/);
    await assert.rejects(
      service.runIconWorkspace(
        snapshot,
        [
          { path: "tasks/secret.txt", role: "tokens", content: "staged-input" },
          {
            path: "tasks/nested-junction.mjs",
            role: "source",
            content: [
              "import { symlinkSync } from 'node:fs';",
              "symlinkSync('tasks', 'out/linked-dir', 'junction');",
            ].join("\n"),
          },
        ],
        "tasks/nested-junction.mjs",
        new AbortController().signal,
      ),
      /Pack build worker failed/,
    );
    assert.match(String(workerErrors.at(-1)), /workspace contains a link/);
  } finally {
    for (const root of roots) await rm(root, { recursive: true, force: true });
  }
});

test("icon workspace runner forwards only increasing declared progress milestones and ignores stdout", async () => {
  const snapshot = createIconSnapshot();
  const roots: string[] = [];
  const progressEvents: Array<[number, number]> = [];
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      const root = path.join(process.cwd(), `.mxc-icon-progress-${randomUUID()}`);
      roots.push(root);
      await mkdir(root, { recursive: true });
      const { main, worker } = createPipePair();
      const task = runPackBuildWorker(worker, {
        async build() { throw new Error("not used"); },
      }, request.signal, root);
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-mxc-icon-progress",
        pipe: main,
        async terminateAndWait() {
          await task;
          await rm(root, { recursive: true, force: true });
          return true;
        },
      };
    },
  }, "accepted");

  try {
    const result = await service.runIconWorkspace(
      snapshot,
      [{
        path: "tasks/progress.mjs",
        role: "source",
        content: [
          "import { writeFileSync, writeSync } from 'node:fs';",
          "const fd = Number(process.env.PACK_TASK_PROGRESS_FD);",
          "console.log('{\"completed\":99,\"total\":100}');",
          "writeSync(fd, 'not-json\\n');",
          "writeSync(fd, JSON.stringify({ completed: 0, total: 3 }) + '\\n');",
          "writeSync(fd, JSON.stringify({ completed: 1, total: 10001 }) + '\\n');",
          "writeSync(fd, JSON.stringify({ completed: 1, total: 3 }) + '\\n');",
          "writeSync(fd, JSON.stringify({ completed: 1, total: 3 }) + '\\n');",
          "writeSync(fd, JSON.stringify({ completed: 2, total: 4 }) + '\\n');",
          "writeSync(fd, JSON.stringify({ completed: 5, total: 3 }) + '\\n');",
          "writeSync(fd, JSON.stringify({ completed: 3, total: 3 }) + '\\n');",
          "writeFileSync('out/done.json', '{\"ok\":true}');",
        ].join("\n"),
      }],
      "tasks/progress.mjs",
      new AbortController().signal,
      undefined,
      (completed, total) => progressEvents.push([completed, total]),
    );
    assert.equal(result.exitCode, 0);
    assert.deepEqual(progressEvents, [[1, 3], [3, 3]]);
    assert.deepEqual(result.outputs, [{ path: "out/done.json", content: '{"ok":true}' }]);

    // Host relay rejects changing total in progress frames from a compromised worker.
    const badProgressService = new MxcPackBuildWorkerService({
      async launch(request) {
        const { main, worker } = createPipePair();
        const task = (async () => {
          const decoder = new PackBuildWorkerDecoderV1();
          let ended = false;
          while (!ended) {
            const chunk = await worker.read(request.signal);
            if (!chunk) throw new Error("The request pipe closed.");
            for (const frame of decoder.push(chunk)) ended = frame.header.kind === "transfer-end";
          }
          decoder.finish();
          const binding = decoder.getBinding()!;
          await worker.write(encodePackBuildWorkerFrameV1({
            schemaVersion: 1, binding, kind: "progress", completed: 1, total: 3,
          }), request.signal);
          await worker.write(encodePackBuildWorkerFrameV1({
            schemaVersion: 1, binding, kind: "progress", completed: 2, total: 5,
          }), request.signal);
          await worker.close();
        })();
        return {
          binding: request.binding,
          generation: request.generation,
          identity: "synthetic-bad-progress",
          pipe: main,
          async terminateAndWait() {
            await task;
            return true;
          },
        };
      },
    }, "accepted");
    const relayed: Array<[number, number]> = [];
    await assert.rejects(
      badProgressService.runIconWorkspace(
        snapshot,
        [{ path: "tasks/progress.mjs", role: "source", content: "console.log(1);" }],
        "tasks/progress.mjs",
        new AbortController().signal,
        undefined,
        (completed, total) => relayed.push([completed, total]),
      ),
      /progress frame is invalid/,
    );
    assert.deepEqual(relayed, [[1, 3]]);

    // >4KB valid progress burst in one write forwards all milestones including the final one.
    const burstEvents: Array<[number, number]> = [];
    const burstResult = await service.runIconWorkspace(
      snapshot,
      [{
        path: "tasks/burst-progress.mjs",
        role: "source",
        content: [
          "import { writeFileSync, writeSync } from 'node:fs';",
          "const fd = Number(process.env.PACK_TASK_PROGRESS_FD);",
          "const total = 200;",
          "const lines = Array.from({ length: total }, (_, i) => JSON.stringify({ completed: i + 1, total })).join('\\n') + '\\n';",
          "if (Buffer.byteLength(lines) <= 4096) throw new Error('Expected >4KB burst');",
          "writeSync(fd, lines);",
          "writeFileSync('out/burst.json', '{\"ok\":true}');",
        ].join("\n"),
      }],
      "tasks/burst-progress.mjs",
      new AbortController().signal,
      undefined,
      (completed, total) => burstEvents.push([completed, total]),
    );
    assert.equal(burstResult.exitCode, 0);
    assert.equal(burstEvents.length, 200);
    assert.deepEqual(burstEvents.at(-1), [200, 200]);
  } finally {
    for (const root of roots) await rm(root, { recursive: true, force: true });
  }
});

function createIconSnapshot(): PackIconCollectionWorkspaceSnapshotV2 {
  return {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "icon-workspace-main",
    revision: 1,
    brief: {
      schemaVersion: 2,
      contentType: "icon-collection",
      product: { productId: "icon-pack-sample", name: "Sample Icons" },
      version: "1.0.0",
      intendedContents: "Sample icon collection",
      sourceIds: [],
    },
    sources: [],
    references: [],
    assets: [],
    candidate: null,
    creationTask: null,
    findings: [],
  };
}

async function createCandidateSnapshot(): Promise<PackWorkspaceSnapshotV1> {
  const initial = makeWorkspace();
  const evidence = makeEvidenceMap(initial.selectedEvidence);
  const candidate = makeCandidate(initial);
  const creator = new PackCreatorService(initial, {
    model: {
      isModelAvailable: () => true,
      async generatePackCandidate() { return candidate; },
    },
    evidenceReader: {
      async read(receipt) {
        return evidence.get(receipt.evidenceId)!;
      },
    },
    store: {
      async saveDraft() {},
    } as unknown as PackStore,
  });
  creator.start({ binding: makeBinding(initial), review: makeReview(initial) });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (creator.currentSnapshot().request?.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const snapshot = creator.currentSnapshot();
  assert.equal(snapshot.request?.status, "completed");
  return snapshot;
}

function serializeForTest(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

async function pathExists(value: string): Promise<boolean> {
  try {
    await lstat(value);
    return true;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

interface Queue {
  items: Array<Uint8Array | null>;
  waiters: Array<(value: Uint8Array | null) => void>;
  ended: boolean;
}

function createPipePair(): { main: PackPreviewProcessPipeV1; worker: PackPreviewProcessPipeV1 } {
  const mainToWorker = createQueue();
  const workerToMain = createQueue();
  const create = (readQueue: Queue, writeQueue: Queue): PackPreviewProcessPipeV1 => ({
    read(signal) {
      if (signal.aborted) return Promise.reject(new Error("aborted"));
      if (readQueue.items.length) return Promise.resolve(readQueue.items.shift()!);
      if (readQueue.ended) return Promise.resolve(null);
      return new Promise((resolve, reject) => {
        const abort = () => reject(new Error("aborted"));
        signal.addEventListener("abort", abort, { once: true });
        readQueue.waiters.push((value) => {
          signal.removeEventListener("abort", abort);
          resolve(value);
        });
      });
    },
    async write(bytes, signal) {
      if (signal.aborted || writeQueue.ended) throw new Error("closed");
      const waiter = writeQueue.waiters.shift();
      if (waiter) waiter(new Uint8Array(bytes));
      else writeQueue.items.push(new Uint8Array(bytes));
    },
    async close() {
      writeQueue.ended = true;
      for (const waiter of writeQueue.waiters.splice(0)) waiter(null);
    },
  });
  return {
    main: create(mainToWorker, workerToMain),
    worker: create(workerToMain, mainToWorker),
  };
}

function createQueue(): Queue {
  return { items: [], waiters: [], ended: false };
}

test("worker emits execution-started ACK after request validation and before operation dispatch", async () => {
  const snapshot = await createCandidateSnapshot();
  const { main, worker } = createPipePair();
  let ackedWhilePending = false;
  let resultDispatched = false;
  const controller = new AbortController();
  let capturedRequest: unknown;
  const service = new MxcPackBuildWorkerService({
    async launch(request) {
      capturedRequest = request;
      const workerPromise = runPackBuildWorker(worker, {
        async build() {
          assert.equal(ackedWhilePending, true, "ACK must arrive before build dispatch completes");
          resultDispatched = true;
          throw new Error("stop after dispatch check");
        },
      } as unknown as PackBuildService, new AbortController().signal).catch(() => undefined);
      void workerPromise;
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-ack-timing",
        pipe: main,
        async terminateAndWait() { return true; },
      };
    },
  }, "accepted");

  await assert.rejects(
    service.operateWorkspace(
      snapshot,
      { kind: "list" },
      controller.signal,
      undefined,
      () => {
        assert.equal(resultDispatched, false);
        ackedWhilePending = true;
      },
    ),
    /closed before returning a result|failed/u,
  );
  assert.ok(capturedRequest);
  assert.equal(ackedWhilePending, true);

  // Invalid request fails validation before ACK is sent.
  const invalidPair = createPipePair();
  const invalidDecoder = new PackBuildWorkerDecoderV1();
  const invalidFrames: string[] = [];
  const invalidWorker = runPackBuildWorker(invalidPair.worker, {
    async build() { throw new Error("Invalid request must not reach builder."); },
  } as unknown as PackBuildService, new AbortController().signal).catch(() => undefined);
  for (const frame of packBuildWorkerTransferFramesV1(workerBinding, "request", Buffer.from("not-valid-json"))) {
    await invalidPair.main.write(frame, new AbortController().signal);
  }
  while (true) {
    const chunk = await invalidPair.main.read(new AbortController().signal);
    if (!chunk) break;
    for (const frame of invalidDecoder.push(chunk)) {
      invalidFrames.push(frame.header.kind);
    }
  }
  await invalidWorker;
  assert.deepEqual(invalidFrames, ["failure"]);
});

test("worker suppresses execution-started callback on pre-ACK cancellation, pipe failure, and lease mismatch", async () => {
  const snapshot = await createCandidateSnapshot();

  // Pre-ACK cancellation: ACK is never received.
  let ackCount = 0;
  const cancelController = new AbortController();
  const cancelService = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main } = createPipePair();
      cancelController.abort();
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-pre-ack-cancel",
        pipe: main,
        async terminateAndWait() { return true; },
      };
    },
  }, "accepted");
  await assert.rejects(
    cancelService.operateWorkspace(snapshot, { kind: "list" }, cancelController.signal, undefined, () => {
      ackCount += 1;
    }),
    /cancelled/u,
  );
  assert.equal(ackCount, 0);

  // Pipe failure before ACK.
  const pipeFailService = new MxcPackBuildWorkerService({
    async launch(request) {
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-pre-ack-pipe-fail",
        pipe: {
          async read() { throw new Error("pipe broken"); },
          async write() {},
          async close() {},
        },
        async terminateAndWait() { return true; },
      };
    },
  }, "accepted");
  await assert.rejects(
    pipeFailService.operateWorkspace(snapshot, { kind: "list" }, new AbortController().signal, undefined, () => {
      ackCount += 1;
    }),
    /pipe broken/u,
  );
  assert.equal(ackCount, 0);

  // Lease mode non-sandboxed or mismatched binding rejects ACK.
  const mismatchService = new MxcPackBuildWorkerService({
    async launch(request) {
      const { main, worker } = createPipePair();
      void (async () => {
        const decoder = new PackBuildWorkerDecoderV1();
        let reqBinding: PackBuildWorkerBindingV1 | undefined;
        while (true) {
          const chunk = await worker.read(new AbortController().signal);
          if (!chunk) break;
          for (const frame of decoder.push(chunk)) {
            reqBinding = frame.header.binding;
            if (frame.header.kind === "transfer-end") {
              await worker.write(encodePackBuildWorkerFrameV1({
                schemaVersion: 1,
                binding: reqBinding,
                kind: "execution-started",
              }), new AbortController().signal);
              await worker.close();
              return;
            }
          }
        }
      })();
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "synthetic-non-sandboxed",
        mode: "non-sandboxed",
        pipe: main,
        async terminateAndWait() { return true; },
      };
    },
  }, "accepted");
  await assert.rejects(
    mismatchService.operateWorkspace(snapshot, { kind: "list" }, new AbortController().signal, undefined, () => {
      ackCount += 1;
    }),
    /does not match the isolated execution/u,
  );
  assert.equal(ackCount, 0);
});
