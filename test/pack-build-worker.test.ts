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
    "node_modules/@resvg/resvg-js/package.json",
    "node_modules/@resvg/resvg-js/index.js",
    "node_modules/@resvg/resvg-js/js-binding.js",
    "node_modules/@resvg/resvg-js-win32-x64-msvc/package.json",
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
    await writeFile(path.join(root, ...boundaryPath.split("/")), boundary);
    await writeFile(path.join(root, ...compilerPath.split("/")), compiler);
    for (const resvgPath of resvgPaths) {
      await mkdir(path.dirname(path.join(root, ...resvgPath.split("/"))), { recursive: true });
      await writeFile(path.join(root, ...resvgPath.split("/")), worker);
    }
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
    await verifyPackBuildWorkerArtifacts(root);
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
