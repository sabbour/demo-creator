import assert from "node:assert/strict";
import { extractFile, statFile } from "@electron/asar";
import { execFile as execFileCallback, spawn as spawnProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  createPackBuildWorkerCommandV1,
  createMxcPackPreviewRequestV1,
  MxcPackPreviewIsolation,
  MxcSdkPackPreviewBackend,
  packBuildWorkerIdentityV1,
  quoteWindowsArgument,
  type MxcReviewedBackendPortV1,
  type MxcRequestedPolicyV1,
} from "../src/main/mxc-pack-preview-isolation.js";
import { MxcPackBuildWorkerService } from "../src/main/pack-build-worker.js";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import {
  PackBuildWorkerDecoderV1,
  encodePackBuildWorkerFrameV1,
  packBuildWorkerProtocolLimitsV1,
  type PackBuildWorkerHeaderV1,
} from "../src/shared/pack-build-worker-protocol.js";
import {
  encodePackPreviewProcessFrame,
  PackPreviewProcessDecoderV1,
} from "../src/shared/pack-preview-process.js";
import { applyPackLocalControl } from "../src/shared/pack-validation.js";
import {
  packRuntimeProfileV1,
  type PackBuildResultV1,
  type PackComponentV1,
  type PackJsonValue,
} from "../src/shared/packs.js";
import type {
  PackLocalSnapshotV1,
  PackPreviewBindingV1,
} from "../src/shared/pack-runtime.js";
import {
  makeBinding,
  makeCandidate,
  makeEvidenceMap,
  makeReview,
  makeWorkspace,
} from "./pack-creator-fixtures.js";
import type { PackDraftPackageV1 } from "../src/main/pack-store.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";
import { makeTestDirectory } from "./helpers.js";

const execFile = promisify(execFileCallback);
const deniedCodes = new Set(["EACCES", "EPERM"]);
const nativeBuildInputRoots = ["src", "scripts", "third-party/dictation"];
const nativeBuildInputFiles = ["package.json", "package-lock.json", "THIRD_PARTY_NOTICES.md"];
const nativeBuildManifestPath = "dist/main/pack-native-build.manifest.json";
const probeScript = [
  "(async()=>{",
  'const fs=require("node:fs");',
  'const net=require("node:net");',
  'const {spawn}=require("node:child_process");',
  'const [canary,port,makeChild]=process.argv.slice(1);',
  'let fileAccess;',
  'try{fs.readFileSync(canary);fileAccess="allowed"}catch(error){fileAccess=error.code||"unknown"}',
  'const loopback=await new Promise(resolve=>{',
  'const socket=net.createConnection({host:"127.0.0.1",port:Number(port)});',
  'socket.setTimeout(2500,()=>{socket.destroy();resolve("timeout")});',
  'socket.once("connect",()=>{socket.destroy();resolve("connected")});',
  'socket.once("error",error=>resolve(error.code||"unknown"));',
  '});',
  'let childPid=null;',
  'if(makeChild==="1"){const child=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});childPid=child.pid||null;}',
  'process.stdout.write(JSON.stringify({fileAccess,loopback,childPid})+"\\n");',
  '})().catch(error=>{process.stderr.write(String(error));process.exitCode=1});',
].join("");

interface ProbeResult {
  fileAccess: string;
  loopback: string;
  childPid: number | null;
}

test("MXC processcontainer denies a host canary and host loopback, then cleans its child tree", {
  skip: process.env.MXC_NATIVE_TEST_APPROVED !== "1" || process.platform !== "win32",
}, async () => {
  const ownedRoot = (await makeTestDirectory(undefined, ".mxc-preview-native-")).path;
  const hostOnlyDirectory = join(ownedRoot, "host-only");
  const scratchDirectory = join(ownedRoot, "scratch");
  const canaryPath = join(hostOnlyDirectory, "canary.txt");
  const serverSockets = new Set<import("node:net").Socket>();
  let listenerConnections = 0;
  let ownedRootCreated = false;
  let server: import("node:net").Server | undefined;
  let mxcProcess: import("@microsoft/mxc-sdk/v1").MxcProcess | undefined;
  let childPid: number | undefined;
  let nativeReport: Record<string, unknown> | undefined;
  let processCleanupErrors: unknown[] = [];
  let cleanupProof = { childTreeExited: false, listenerClosed: false, canaryRemoved: false };

  try {
    await mkdir(ownedRoot, { recursive: false });
    ownedRootCreated = true;
    await mkdir(hostOnlyDirectory, { recursive: false });
    await mkdir(scratchDirectory, { recursive: false });
    await writeFile(canaryPath, "owned host-only MXC canary", { flag: "wx" });

    server = await new Promise<import("node:net").Server>((resolve, reject) => {
      const listener = createServer((socket) => {
        listenerConnections += 1;
        serverSockets.add(socket);
        socket.once("close", () => serverSockets.delete(socket));
      });
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");

    const baseline = await execFile(process.execPath, [
      "-e",
      probeScript.replace(
        'if(makeChild==="1"){const child=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});childPid=child.pid||null;}',
        "",
      ),
      canaryPath,
      String(address.port),
      "0",
    ], { timeout: 5000, windowsHide: true });
    const baselineResult = JSON.parse(baseline.stdout.trim()) as ProbeResult;
    assert.equal(baselineResult.fileAccess, "allowed");
    assert.equal(baselineResult.loopback, "connected");
    assert.equal(listenerConnections, 1, "the host listener must accept the baseline control");

    const sdk = await import("@microsoft/mxc-sdk/v1");
    assert.equal(sdk.getPlatformSupport().isSupported, true);
    const runtimePaths = {
      appRuntimePaths: [dirname(process.execPath)],
      buildWorkerScriptPath: join(dirname(process.execPath), "dist", "main", "pack-build-worker.js"),
      executablePath: process.execPath,
      tempDirectory: ownedRoot,
      systemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows",
    };
    const command = [
      quoteWindowsArgument(process.execPath),
      "-e",
      quoteWindowsArgument(probeScript),
      quoteWindowsArgument(canaryPath),
      quoteWindowsArgument(String(address.port)),
      '"1"',
    ].join(" ");
    const request = createMxcPackPreviewRequestV1(command, runtimePaths, scratchDirectory);
    const probe = sdk.probe(request);
    assert.equal(probe.error, undefined);
    assert.ok(probe.tier);
    assert.notEqual(probe.tier, "appcontainer-dacl");
    assert.notEqual(probe.needsDaclAugmentation, true);
    assert.deepEqual(probe.warnings, []);
    assert.deepEqual(request.containment, {
      type: "processcontainer",
      config: { learningMode: false, capabilities: [] },
    });

    mxcProcess = await sdk.spawn(request, { telemetry: { enabled: false } });
    assert.ok(mxcProcess.id > 0);
    const stdout = mxcProcess.standardOutput;
    const stderr = mxcProcess.standardError;
    assert.ok(stdout);
    stderr?.resume();
    const lines = createInterface({ input: stdout });
    const result = await new Promise<ProbeResult>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The MXC canary process did not return a result.")), 8000);
      lines.once("line", (line) => {
        clearTimeout(timer);
        try {
          resolve(JSON.parse(line) as ProbeResult);
        } catch (error) {
          reject(error);
        }
      });
      lines.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    childPid = result.childPid ?? undefined;
    assert.ok(deniedCodes.has(result.fileAccess), `canary read must return an explicit denial, got ${result.fileAccess}`);
    assert.ok(deniedCodes.has(result.loopback), `host loopback must return an explicit denial, got ${result.loopback}`);
    assert.equal(server.listening, true, "the host listener must remain live during the MXC attempt");
    assert.equal(listenerConnections, 1, "MXC must not connect to the host listener");
    if (!result.childPid || result.childPid < 1) {
      throw new Error("The process-tree control did not create an owned child.");
    }
    childPid = result.childPid;
    mxcProcess.kill();
    const termination = await mxcProcess.wait();
    assert.equal(termination.timedOut, false);
    mxcProcess.dispose();
    const childExitedWithTree = await waitForPidExit(result.childPid);
    assert.equal(childExitedWithTree, true, "MXC termination must also end the exact child PID");
    cleanupProof.childTreeExited = childExitedWithTree;

    nativeReport = {
      backend: "processcontainer",
      probeTier: probe.tier,
      policy: {
        capabilities: request.containment?.config.capabilities,
        egress: request.network?.egress?.default,
        ingress: request.network?.ingress?.default,
        hostLoopback: request.network?.ingress?.hostLoopback,
        telemetry: false,
        writablePathCount: request.filesystem?.readwritePaths?.length,
      },
      baseline: baselineResult,
      mxc: { processId: mxcProcess.id, ...result },
      parentTermination: { timedOut: termination.timedOut, exitCode: termination.exitCode },
      listenerConnections,
    };
    mxcProcess = undefined;
    childPid = undefined;
  } finally {
    const cleanupErrors = await cleanupMxcProcess(mxcProcess, async () => {
      if (ownedRootCreated) await rm(scratchDirectory, { recursive: true, force: true });
    });
    mxcProcess = undefined;
    try {
      if (childPid && !await waitForPidExit(childPid)) {
        try { process.kill(childPid); } catch (error) { cleanupErrors.push(error); }
        cleanupProof.childTreeExited = await waitForPidExit(childPid);
      } else if (childPid) {
        cleanupProof.childTreeExited = true;
      }
    } catch (error) { cleanupErrors.push(error); }
    for (const socket of serverSockets) socket.destroy();
    try {
      if (server?.listening) {
        await new Promise<void>((resolve, reject) =>
          server!.close((error) => error ? reject(error) : resolve()),
        );
      }
    } catch (error) { cleanupErrors.push(error); }
    cleanupProof.listenerClosed = !server?.listening;
    if (ownedRootCreated) {
      try {
        await rm(ownedRoot, { recursive: true, force: true });
        cleanupProof.canaryRemoved = !(await pathExists(canaryPath));
        if (await pathExists(ownedRoot)) cleanupErrors.push(new Error("The owned test directory remains."));
      } catch (error) { cleanupErrors.push(error); }
    }
    processCleanupErrors = cleanupErrors;
  }
  assert.deepEqual(processCleanupErrors, [], "MXC process cleanup must succeed");
  assert.equal(cleanupProof.childTreeExited, true, "the exact test-owned child PID must be cleaned up");
  assert.equal(cleanupProof.listenerClosed, true, "the exact host loopback listener must close");
  assert.equal(cleanupProof.canaryRemoved, true, "the owned canary must be removed");
  console.log(JSON.stringify({ ...nativeReport, cleanup: cleanupProof }));
});

async function waitForPidExit(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      process.kill(pid, 0);
      await new Promise((resolve) => setTimeout(resolve, 100));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
      throw error;
    }
  }
  return false;
}

test("the packaged Pack build worker builds synthetic input inside MXC", {
  skip: process.env.MXC_NATIVE_TEST_APPROVED !== "1" || process.platform !== "win32",
}, async () => {
  const packagePaths = await nativePackagePaths();
  const ownedRoot = (await makeTestDirectory(undefined, ".mxc-packaged-worker-")).path;
  const scratchRoot = join(ownedRoot, "worker-scratch");
  const scratchPaths: string[] = [];
  let scratchRemoved = false;
  let workerExited = false;
  let policy: MxcRequestedPolicyV1 | undefined;
  let worker: MxcPackBuildWorkerService | undefined;
  let primaryError: unknown;
  const cleanupErrors: unknown[] = [];
  let report: Record<string, unknown> | undefined;
  let command = "";
  let stderr = "";
  let workerProcessId: number | undefined;
  let workerExitCode: number | null | undefined;
  let workerTimedOut: boolean | undefined;

  await mkdir(ownedRoot, { recursive: false });
  await mkdir(scratchRoot, { recursive: false });
  try {
    const backend = new MxcSdkPackPreviewBackend({
      getRuntimePaths: () => ({ ...packagePaths, tempDirectory: scratchRoot }),
      runtimeAcceptance: "accepted",
      makeScratchDirectory: async (parent) => {
        const { mkdtemp } = await import("node:fs/promises");
        const directory = await mkdtemp(join(parent, "worker-"));
        scratchPaths.push(directory);
        return directory;
      },
      removeScratchDirectory: async (directory) => {
        await rm(directory, { recursive: true, force: true });
        scratchRemoved = !await pathExists(directory);
      },
      loadSdk: async () => {
        const sdk = await import("@microsoft/mxc-sdk/v1");
        return {
          getPlatformSupport: () => sdk.getPlatformSupport(),
          probe: (request) => sdk.probe(request),
          async spawn(request, options) {
            command = request.command;
            const process = await sdk.spawn(request, options);
            workerProcessId = process.id;
            process.standardError?.setEncoding("utf8");
            process.standardError?.on("data", (chunk: string) => {
              stderr = `${stderr}${chunk}`.slice(-8192);
            });
            const wait = process.wait.bind(process);
            process.wait = async () => {
              const result = await wait();
              workerExitCode = result.exitCode;
              workerTimedOut = result.timedOut;
              return result;
            };
            return process;
          },
        };
      },
    });
    const observedBackend: MxcReviewedBackendPortV1 = {
      ensureReady: () => backend.ensureReady(),
      launchHelper: (input) => backend.launchHelper(input),
      inspectRequestedPolicy: async (process, signal) => {
        policy = await backend.inspectRequestedPolicy(process, signal);
        return policy;
      },
      terminateTreeAndWait: async (process) => {
        workerExited = await backend.terminateTreeAndWait(process);
        return workerExited;
      },
    };
    worker = new MxcPackBuildWorkerService(
      new MxcPackPreviewIsolation(observedBackend),
      "accepted",
      async () => {
        const { verifyPackBuildWorkerArtifacts } = await import("../src/main/pack-build-worker-artifacts.js");
        await verifyPackBuildWorkerArtifacts(packagePaths.appRuntimeDirectory);
      },
    );
    const { snapshot, draftPackage } = await createSyntheticBuildInput();
    const outcome = await worker.build(snapshot, draftPackage, new AbortController().signal);
    assert.equal(outcome.result.status, "succeeded");
    assert.ok(outcome.result.outputs.some((output) => output.path === "build/overview.js"));
    assert.equal(policy?.entryIdentity, packBuildWorkerIdentityV1);
    assert.deepEqual(policy?.request.containment, {
      type: "processcontainer",
      config: { learningMode: false, capabilities: [] },
    });
    assert.deepEqual(policy?.request.network, {
      egress: { default: "deny" },
      ingress: { default: "deny", hostLoopback: "deny" },
    });
    assert.equal(policy?.request.ui?.clipboard, "none");
    assert.equal(policy?.request.ui?.allowInputInjection, false);
    assert.ok(scratchPaths.length > 0);
    assert.equal(scratchRemoved, true);
    assert.equal(workerExited, true);
    await worker.ensureReady();
    report = {
      entryIdentity: policy?.entryIdentity,
      processId: policy?.processId,
      probeTier: policy?.probe.tier,
      capabilities: policy?.request.containment?.config.capabilities,
      network: policy?.request.network,
      builtOutputs: outcome.result.outputs.map((output) => output.path),
      scratchRemoved,
      workerExited,
    };
  } catch (error) {
    primaryError = error;
  } finally {
    try { await worker?.ensureReady(); } catch (error) { cleanupErrors.push(error); }
    if (cleanupErrors.length === 0) {
      try {
        await rm(ownedRoot, { recursive: true, force: true });
        if (await pathExists(ownedRoot)) cleanupErrors.push(new Error("The owned worker directory remains."));
      } catch (error) { cleanupErrors.push(error); }
    }
  }
  const failure = combineNativeTestFailures(
    "The packaged MXC build worker test failed.",
    primaryError,
    cleanupErrors,
    [
      `Command: ${command || "(not captured)"}`,
      `Process id: ${workerProcessId ?? policy?.processId ?? "(not captured)"}`,
      `Exit code: ${workerExitCode === undefined ? "(not captured)" : String(workerExitCode)}`,
      `Timed out: ${workerTimedOut ?? "(not captured)"}`,
      `Stderr: ${stderr || "(empty)"}`,
      `Owned directory: ${ownedRoot}`,
    ].join("\n"),
  );
  if (failure) throw failure;
  assert.ok(report);
  console.log(JSON.stringify(report));
});

test("the packaged Pack icon runner isolates task-authored code inside MXC and cleans its process tree", {
  skip: process.env.MXC_NATIVE_TEST_APPROVED !== "1" || process.platform !== "win32",
}, async () => {
  const packagePaths = await nativePackagePaths();
  const ownedRoot = (await makeTestDirectory(undefined, ".mxc-packaged-icon-runner-")).path;
  const hostOnlyDir = join(ownedRoot, "host-only");
  const canaryPath = join(hostOnlyDir, "canary.txt");
  const scratchRoot = join(ownedRoot, "worker-scratch");
  const scratchPaths: string[] = [];
  const serverSockets = new Set<import("node:net").Socket>();
  let listenerConnections = 0;
  let server: import("node:net").Server | undefined;
  let scratchRemoved = false;
  let workerExited = false;
  let ownedRootCreated = false;
  let policy: MxcRequestedPolicyV1 | undefined;
  let worker: MxcPackBuildWorkerService | undefined;
  let primaryError: unknown;
  const cleanupErrors: unknown[] = [];
  let report: Record<string, unknown> | undefined;
  const previousCanaryEnv = process.env.DEMO_CREATOR_NATIVE_CANARY_SECRET;

  try {
    process.env.DEMO_CREATOR_NATIVE_CANARY_SECRET = "host-native-secret";
    await mkdir(ownedRoot, { recursive: false });
    ownedRootCreated = true;
    await mkdir(hostOnlyDir, { recursive: false });
    await mkdir(scratchRoot, { recursive: false });
    await writeFile(canaryPath, "owned host-only icon runner canary", { flag: "wx" });
    server = await new Promise<import("node:net").Server>((resolve, reject) => {
      const listener = createServer((socket) => {
        listenerConnections += 1;
        serverSockets.add(socket);
        socket.once("close", () => serverSockets.delete(socket));
      });
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");

    const backend = new MxcSdkPackPreviewBackend({
      getRuntimePaths: () => ({ ...packagePaths, tempDirectory: scratchRoot }),
      runtimeAcceptance: "accepted",
      makeScratchDirectory: async (parent) => {
        const { mkdtemp } = await import("node:fs/promises");
        const directory = await mkdtemp(join(parent, "icon-runner-"));
        scratchPaths.push(directory);
        return directory;
      },
      removeScratchDirectory: async (directory) => {
        await rm(directory, { recursive: true, force: true });
        scratchRemoved = !await pathExists(directory);
      },
    });
    const observedBackend: MxcReviewedBackendPortV1 = {
      ensureReady: () => backend.ensureReady(),
      launchHelper: (input) => backend.launchHelper(input),
      inspectRequestedPolicy: async (proc, signal) => {
        policy = await backend.inspectRequestedPolicy(proc, signal);
        return policy;
      },
      terminateTreeAndWait: async (proc) => {
        workerExited = await backend.terminateTreeAndWait(proc);
        return workerExited;
      },
    };
    worker = new MxcPackBuildWorkerService(
      new MxcPackPreviewIsolation(observedBackend),
      "accepted",
      async () => {
        const { verifyPackBuildWorkerArtifacts } = await import("../src/main/pack-build-worker-artifacts.js");
        await verifyPackBuildWorkerArtifacts(packagePaths.appRuntimeDirectory);
      },
    );

    const script = [
      "import { readFileSync, writeFileSync } from 'node:fs';",
      "import { createConnection } from 'node:net';",
      "import { spawn } from 'node:child_process';",
      `const canaryPath = ${JSON.stringify(canaryPath)};`,
      `const port = ${address.port};`,
      "let fileAccess = 'allowed';",
      "try { readFileSync(canaryPath); } catch (err) { fileAccess = err?.code || 'unknown'; }",
      "const loopback = await new Promise((resolve) => {",
      "  const socket = createConnection({ host: '127.0.0.1', port });",
      "  socket.setTimeout(2500, () => { socket.destroy(); resolve('timeout'); });",
      "  socket.once('connect', () => { socket.destroy(); resolve('connected'); });",
      "  socket.once('error', (err) => resolve(err?.code || 'unknown'));",
      "});",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });",
      "child.unref();",
      "writeFileSync('out/probe.json', JSON.stringify({",
      "  fileAccess,",
      "  loopback,",
      "  hasCanaryEnv: 'DEMO_CREATOR_NATIVE_CANARY_SECRET' in process.env,",
      "  hasAppPackage: 'DEMO_CREATOR_APP_PACKAGE_PATH' in process.env,",
      "  childPid: child.pid ?? null,",
      "}));",
    ].join("\n");

    const snapshot = {
      schemaVersion: 2 as const,
      kind: "icon-collection" as const,
      workspaceId: "icon-native-workspace",
      revision: 1,
      brief: {
        schemaVersion: 2 as const,
        contentType: "icon-collection" as const,
        product: { productId: "icon-native-pack", name: "Native Test Icons" },
        version: "1.0.0",
        intendedContents: "Synthetic native isolation probe",
        sourceIds: [],
      },
      sources: [],
      references: [],
      assets: [],
      candidate: null,
      creationTask: null,
      findings: [],
    };
    const outcome = await worker.runIconWorkspace(
      snapshot,
      [{ path: "tasks/native-probe.mjs", role: "source", content: script }],
      "tasks/native-probe.mjs",
      new AbortController().signal,
    );
    assert.equal(workerExited, true);
    assert.equal(scratchRemoved, true);
    assert.equal(policy?.request.timeoutMs, 0);
    assert.equal(outcome.exitCode, 0);
    assert.equal(outcome.outputs.length, 1);
    assert.equal(outcome.outputs[0]?.path, "out/probe.json");
    const parsed = JSON.parse(outcome.outputs[0]!.content) as {
      fileAccess: string;
      loopback: string;
      hasCanaryEnv: boolean;
      hasAppPackage: boolean;
      childPid: number | null;
    };
    assert.ok(deniedCodes.has(parsed.fileAccess), `expected host canary denial, got ${parsed.fileAccess}`);
    assert.ok(deniedCodes.has(parsed.loopback), `expected loopback denial, got ${parsed.loopback}`);
    assert.equal(listenerConnections, 0);
    assert.equal(parsed.hasCanaryEnv, false);
    assert.equal(parsed.hasAppPackage, false);
    assert.ok(parsed.childPid && parsed.childPid > 0);
    assert.equal(await waitForPidExit(parsed.childPid), true);
    await worker.ensureReady();
    report = {
      entryIdentity: policy?.entryIdentity,
      timeoutMs: policy?.request.timeoutMs,
      fileAccess: parsed.fileAccess,
      loopback: parsed.loopback,
      childExited: true,
      scratchRemoved,
      workerExited,
    };
  } catch (error) {
    primaryError = error;
  } finally {
    if (previousCanaryEnv === undefined) delete process.env.DEMO_CREATOR_NATIVE_CANARY_SECRET;
    else process.env.DEMO_CREATOR_NATIVE_CANARY_SECRET = previousCanaryEnv;
    for (const socket of serverSockets) socket.destroy();
    if (server?.listening) {
      await new Promise<void>((resolve, reject) =>
        server!.close((error) => error ? reject(error) : resolve()),
      ).catch((error) => cleanupErrors.push(error));
    }
    try { await worker?.ensureReady(); } catch (error) { cleanupErrors.push(error); }
    if (ownedRootCreated && cleanupErrors.length === 0) {
      try {
        await rm(ownedRoot, { recursive: true, force: true });
        if (await pathExists(ownedRoot)) cleanupErrors.push(new Error("The owned icon runner directory remains."));
      } catch (error) { cleanupErrors.push(error); }
    }
  }
  const failure = combineNativeTestFailures(
    "The packaged MXC icon runner test failed.",
    primaryError,
    cleanupErrors,
    `Owned directory: ${ownedRoot}`,
  );
  if (failure) throw failure;
  assert.ok(report);
  console.log(JSON.stringify(report));
});

test("the packaged Pack preview renders inside the app-owned WebContentsView", {
  skip: process.env.MXC_NATIVE_TEST_APPROVED !== "1" || process.platform !== "win32",
  timeout: 90_000,
}, async () => {
  const packagePaths = await nativePackagePaths();
  const ownedRoot = (await makeTestDirectory(undefined, ".mxc-packaged-embedded-preview-")).path;
  const inputPath = join(ownedRoot, "preview-input.json");
  const userProfile = join(ownedRoot, "profile");
  const appData = join(userProfile, "AppData", "Roaming");
  const localAppData = join(userProfile, "AppData", "Local");
  const tempPath = join(ownedRoot, "temp");
  const rendererSockets = new Set<import("node:net").Socket>();
  let rendererNetworkConnections = 0;
  let rendererServer: import("node:net").Server | undefined;
  let previewProcess: ReturnType<typeof spawnProcess> | undefined;
  let previewStderr = "";
  let previewStdout = "";
  let primaryError: unknown;
  let processExited = false;
  let scratchRemoved = false;
  let nativeReport: Record<string, unknown> | undefined;

  await mkdir(ownedRoot, { recursive: false });
  await Promise.all([appData, localAppData, tempPath].map((directory) => mkdir(directory, { recursive: true })));
  try {
    rendererServer = await new Promise<import("node:net").Server>((resolve, reject) => {
      const listener = createServer((socket) => {
        rendererNetworkConnections += 1;
        rendererSockets.add(socket);
        socket.once("close", () => rendererSockets.delete(socket));
      });
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const rendererAddress = rendererServer.address();
    assert.ok(rendererAddress && typeof rendererAddress === "object");
    const input = syntheticPreviewInput(`http://127.0.0.1:${rendererAddress.port}/renderer-probe`);
    const serializedInput = {
      binding: input.binding,
      component: input.component,
      profile: { profileId: "native-light", width: 1280, height: 800, dpr: 1, uiScale: 100, theme: "light" },
      build: input.build,
      entryPath: "build/synthetic-preview.js",
      snapshot: input.snapshot,
      resources: [{
        path: "build/synthetic-preview.js",
        mimeType: "text/javascript",
        sha256: digest(input.outputBytes),
        bytes: [...input.outputBytes],
      }],
      assets: [],
    };
    await writeFile(inputPath, JSON.stringify(serializedInput), "utf8");
    previewProcess = spawnProcess(packagePaths.executablePath, ["--mxc-packaged-embedded-preview-test"], {
      cwd: packagePaths.packageRoot,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH ?? "",
        SystemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows",
        USERPROFILE: userProfile,
        APPDATA: appData,
        LOCALAPPDATA: localAppData,
        TEMP: tempPath,
        TMP: tempPath,
        MXC_PACKAGED_EMBEDDED_PREVIEW_ROOT: ownedRoot,
        MXC_PACKAGED_EMBEDDED_PREVIEW_INPUT: inputPath,
        MXC_PACKAGED_RENDERER_SANDBOX_PROBE: "1",
      },
    });
    const child = previewProcess;
    child.stdout?.on("data", (chunk: Uint8Array) => {
      previewStdout = `${previewStdout}${Buffer.from(chunk).toString("utf8")}`.slice(-8192);
    });
    child.stderr?.on("data", (chunk: Uint8Array) => {
      previewStderr = `${previewStderr}${Buffer.from(chunk).toString("utf8")}`.slice(-16384);
    });
    const exited = await withTimeout(new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
    }), 60_000, "The packaged embedded preview did not exit.");
    processExited = true;
    assert.equal(exited.code, 0, `The packaged app exited with code ${exited.code}: ${previewStderr}`);
    assert.equal(exited.signal, null);
    assert.match(previewStderr, /PACK_PREVIEW_NATIVE_COMPLETE/);
    assert.doesNotMatch(previewStderr, /PACK_PREVIEW_NATIVE_ERROR:/);

    const resultLine = previewStderr.match(/PACK_PREVIEW_NATIVE_RESULT:(\{[^\r\n]+\})/);
    const surfaceLine = previewStderr.match(/PACK_PREVIEW_NATIVE_SURFACE:(\{[^\r\n]+\})/);
    const sandboxLine = previewStderr.match(/PACK_PREVIEW_NATIVE_SANDBOX:(\{[^\r\n]+\})/);
    const closedLine = previewStderr.match(/PACK_PREVIEW_NATIVE_CLOSED:(\{[^\r\n]+\})/);
    assert.ok(resultLine, `The embedded preview result is missing: ${previewStderr}`);
    assert.ok(surfaceLine, `The embedded surface probe is missing: ${previewStderr}`);
    assert.ok(sandboxLine, `The renderer sandbox probe is missing: ${previewStderr}`);
    assert.ok(closedLine, `The embedded close probe is missing: ${previewStderr}`);
    assert.deepEqual(JSON.parse(surfaceLine[1]!), { attached: true });
    assert.deepEqual(JSON.parse(sandboxLine[1]!), { sandboxed: true });
    assert.deepEqual(JSON.parse(closedLine[1]!), { attached: false, destroyed: true });
    const result = JSON.parse(resultLine[1]!) as {
      ready: boolean;
      operations: string[];
      attached: boolean;
      bounds: { x: number; y: number; width: number; height: number };
    };
    assert.equal(result.ready, true);
    assert.deepEqual(result.operations, ["click", "type", "select"]);
    assert.equal(result.attached, true);
    assert.deepEqual(result.bounds, { x: 24, y: 48, width: 640, height: 480 });
    assert.equal(rendererNetworkConnections, 0, "the renderer must not reach host loopback");
    nativeReport = {
      host: "app-owned WebContentsView",
      electronVersion: "45.3.0",
      rendererSandboxed: true,
      attachedToWindowContentView: true,
      bounds: result.bounds,
      ready: result.ready,
      controlOperations: result.operations,
      rendererNetworkConnections,
      processExited,
      stdout: previewStdout || "(empty)",
    };
  } catch (error) {
    primaryError = error;
  }
  if (previewProcess && !processExited) {
    try {
      previewProcess.kill();
      await withTimeout(new Promise<void>((resolve) => previewProcess!.once("exit", () => resolve())),
        10_000, "The packaged app did not stop after the acceptance test.");
      processExited = true;
    } catch (error) {
      primaryError ??= error;
    }
  }
  for (const socket of rendererSockets) {
    try { socket.destroy(); } catch (error) { primaryError ??= error; }
  }
  try {
    if (rendererServer?.listening) {
      await new Promise<void>((resolve, reject) =>
        rendererServer!.close((error) => error ? reject(error) : resolve()),
      );
    }
  } catch (error) { primaryError ??= error; }
  try {
    await removeOwnedDirectory(ownedRoot);
    scratchRemoved = !await pathExists(ownedRoot);
  } catch (error) { primaryError ??= error; }
  const failure = combineNativeTestFailures(
    "The packaged embedded preview test failed.",
    primaryError,
    scratchRemoved ? [] : [new Error("The packaged embedded preview scratch directory remains.")],
    `App stderr: ${previewStderr || "(empty)"}`,
  );
  if (failure) throw failure;
  assert.ok(nativeReport);
  console.log(JSON.stringify({ ...nativeReport, scratchRemoved }));
});

test("the packaged MXC build worker rejects hostile and oversized messages", {
  skip: process.env.MXC_NATIVE_TEST_APPROVED !== "1" || process.platform !== "win32",
}, async () => {
  const packagePaths = await nativePackagePaths();
  const hostileOutput = await runPackagedWorkerFailure(packagePaths, createHostileWorkerFrames());
  const oversizedOutput = await runPackagedWorkerFailure(packagePaths, createOversizedWorkerFrames());
  for (const result of [hostileOutput, oversizedOutput]) {
    assert.equal(result.rejected, true, JSON.stringify(result));
    assert.equal(result.workerExited, true, JSON.stringify(result));
    assert.equal(result.scratchRemoved, true, JSON.stringify(result));
  }
  assert.equal(hostileOutput.rejectionCode, "build-failed", JSON.stringify(hostileOutput));
  assert.equal(oversizedOutput.rejectionCode, "build-failed", JSON.stringify(oversizedOutput));
  assert.equal(hostileOutput.exitCode, 1, JSON.stringify(hostileOutput));
  assert.equal(oversizedOutput.exitCode, 1, JSON.stringify(oversizedOutput));
  console.log(JSON.stringify({ hostileOutput, oversizedOutput }));
});

async function runPackagedWorkerFailure(
  packagePaths: Awaited<ReturnType<typeof nativePackagePaths>>,
  frames: Uint8Array[],
): Promise<{
  stderr: string;
  exitCode: number | null | undefined;
  rejected: boolean;
  rejectionCode: string | undefined;
  workerExited: boolean;
  scratchRemoved: boolean;
}> {
  const ownedRoot = (await makeTestDirectory(undefined, ".mxc-packaged-worker-message-")).path;
  const scratchDirectory = join(ownedRoot, "scratch");
  const runtimePaths = { ...packagePaths, tempDirectory: ownedRoot };
  await mkdir(ownedRoot, { recursive: false });
  await mkdir(scratchDirectory, { recursive: false });
  let mxcProcess: import("@microsoft/mxc-sdk/v1").MxcProcess | undefined;
  let processId: number | undefined;
  let stderr = "";
  let command = "";
  let exitCode: number | null | undefined;
  let workerExited = false;
  let scratchRemoved = false;
  let rejectionCode: string | undefined;
  let cleanupErrors: unknown[] = [];
  let primaryError: unknown;

  try {
    const sdk = await import("@microsoft/mxc-sdk/v1");
    command = createPackBuildWorkerCommandV1(packagePaths);
    const request = createMxcPackPreviewRequestV1(command, runtimePaths, scratchDirectory, true);
    const probe = sdk.probe(request);
    assert.equal(probe.error, undefined);
    assert.ok(probe.tier);
    assert.notEqual(probe.tier, "appcontainer-dacl");
    assert.notEqual(probe.needsDaclAugmentation, true);
    assert.deepEqual(probe.warnings, []);
    assert.deepEqual(request.containment, {
      type: "processcontainer",
      config: { learningMode: false, capabilities: [] },
    });
    assert.deepEqual(request.network, {
      egress: { default: "deny" },
      ingress: { default: "deny", hostLoopback: "deny" },
    });

    mxcProcess = await sdk.spawn(request, { telemetry: { enabled: false } });
    processId = mxcProcess.id;
    const input = mxcProcess.standardInput;
    assert.ok(input);
    const errors = mxcProcess.standardError;
    errors?.setEncoding("utf8");
    errors?.on("data", (chunk: string) => {
      stderr = `${stderr}${chunk}`.slice(-8192);
    });
    const output = mxcProcess.standardOutput;
    assert.ok(output);
    const responseChunks: Uint8Array[] = [];
    let outputEnded = false;
    output.on("data", (chunk: Uint8Array) => responseChunks.push(new Uint8Array(chunk)));
    output.once("end", () => { outputEnded = true; });
    const outputEnd = new Promise<void>((resolve) => output.once("end", () => resolve()));
    for (const [index, frame] of frames.entries()) {
      await new Promise<void>((resolve, reject) =>
        input.write(frame, (error) => error ? reject(error) : resolve()),
      );
      if (index < frames.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      mxcProcess.wait().then(
        (result) => ({ kind: "exited" as const, result }),
        (error: unknown) => ({ kind: "rejected" as const, error }),
      ),
      new Promise<{ kind: "timeout" }>((resolve) => {
        timer = setTimeout(() => resolve({ kind: "timeout" }), 20_000);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (outcome.kind !== "exited") {
      const detail = outcome.kind === "rejected" ? String(outcome.error) : "worker timed out";
      throw new Error(
        `The Pack worker did not report an exit after malformed input: ${detail}`,
        { cause: outcome.kind === "rejected" ? outcome.error : undefined },
      );
    }
    assert.equal(outcome.result.timedOut, false);
    exitCode = outcome.result.exitCode;
    if (!outputEnded) await outputEnd;
    const responseDecoder = new PackBuildWorkerDecoderV1();
    const responseHeaders: PackBuildWorkerHeaderV1[] = [];
    for (const chunk of responseChunks) {
      responseHeaders.push(...responseDecoder.push(chunk).map((frame) => frame.header));
    }
    responseDecoder.finish();
    rejectionCode = responseHeaders.find((header) => header.kind === "failure")?.code;
    assert.equal(rejectionCode, "build-failed", "the worker must return a typed rejection result");
    assert.equal(exitCode, 1, "the worker must exit non-zero after rejecting the message");
    assert.ok(processId);
    workerExited = await waitForPidExit(processId);
    assert.equal(workerExited, true);
    mxcProcess.dispose();
    mxcProcess = undefined;
  } catch (error) {
    primaryError = error;
  }
  cleanupErrors = await cleanupMxcProcess(mxcProcess, async () => {
    await rm(ownedRoot, { recursive: true, force: true });
    scratchRemoved = !await pathExists(ownedRoot);
    if (!scratchRemoved) throw new Error("The owned worker directory remains.");
  });
  const failure = combineNativeTestFailures(
    "The packaged MXC worker message test failed.",
    primaryError,
    cleanupErrors,
    [
      `Command: ${command || "(not started)"}`,
      `Process id: ${processId ?? "(not started)"}`,
      `Exit code: ${exitCode ?? "(unknown)"}`,
      `Stderr: ${stderr || "(empty)"}`,
    ].join("\n"),
  );
  if (failure) throw failure;
  return {
    stderr,
    exitCode,
    rejected: rejectionCode === "build-failed",
    rejectionCode,
    workerExited,
    scratchRemoved,
  };
}

function createValidWorkerStartFrame(): Uint8Array {
  const binding = {
    requestId: "worker-hostile",
    generation: 1,
    workspaceId: "workspace-native",
    workspaceRevision: 1,
    candidateId: "candidate-native",
    candidateRevision: 1,
    candidateHash: "a".repeat(64),
    runtimeManifestHash: "b".repeat(64),
    previewEpoch: 1,
  };
  return encodePackBuildWorkerFrameV1({
    schemaVersion: 1,
    binding,
    kind: "transfer-start",
    direction: "request",
    byteLength: 1,
    sha256: digest(Uint8Array.of(0)),
  });
}

function createHostileWorkerFrames(): Uint8Array[] {
  const valid = createValidWorkerStartFrame();
  const view = new DataView(valid.buffer, valid.byteOffset, valid.byteLength);
  const headerLength = view.getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(valid.subarray(8, 8 + headerLength)));
  header.hostile = true;
  return [valid, encodeRawFrame(header)];
}

function createOversizedWorkerFrames(): Uint8Array[] {
  const frame = new Uint8Array(8);
  new DataView(frame.buffer).setUint32(0, packBuildWorkerProtocolLimitsV1.frameBytes + 1);
  return [createValidWorkerStartFrame(), frame];
}

function encodeRawFrame(header: unknown): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify(header));
  const frame = new Uint8Array(8 + bytes.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, bytes.byteLength);
  view.setUint32(4, 0);
  frame.set(bytes, 8);
  return frame;
}

function syntheticPreviewInput(rendererProbeUrl: string): {
  binding: PackPreviewBindingV1;
  component: PackComponentV1;
  build: PackBuildResultV1;
  outputBytes: Uint8Array;
  snapshot: { schemaVersion: 1; componentId: string; fixture: PackJsonValue; state: PackJsonValue; assets: [] };
} {
  const binding: PackPreviewBindingV1 = {
    workspaceId: "workspace-native",
    workspaceRevision: 1,
    requestId: "request-native",
    candidateId: "candidate-native",
    candidateRevision: 1,
    candidateHash: "a".repeat(64),
    buildHash: "b".repeat(64),
    epoch: 1,
  };
  const component: PackComponentV1 = {
    componentId: "synthetic-preview",
    name: "Synthetic preview",
    sourceEntry: "src/SyntheticPreview.tsx",
    stylePaths: [],
    fixtureSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    stateSchema: {
      type: "object",
      properties: {
        clickCount: { type: "integer", minimum: 0, maximum: 10 },
        typedValue: { type: "string", minLength: 0, maxLength: 65536 },
        selectedValue: { type: "string", minLength: 1, maxLength: 16, enum: ["red", "blue"] },
      },
      required: ["clickCount", "typedValue", "selectedValue"],
      additionalProperties: false,
    },
    initialState: { clickCount: 0, typedValue: "", selectedValue: "red" },
    testFixtures: [],
    controls: [
      {
        controlId: "click-control",
        targetId: "synthetic-preview-root",
        operation: "click",
        payloadSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        preconditions: [],
        assignments: [{ field: "clickCount", from: { kind: "literal", value: 1 } }],
        visibleResult: { description: "The click counter changes.", stateFields: ["clickCount"] },
        semanticTags: [],
      },
      {
        controlId: "type-control",
        targetId: "synthetic-preview-root",
        operation: "type",
        payloadSchema: {
          type: "object",
          properties: { value: { type: "string", minLength: 1, maxLength: 65536 } },
          required: ["value"],
          additionalProperties: false,
        },
        preconditions: [],
        assignments: [{ field: "typedValue", from: { kind: "payload", field: "value" } }],
        visibleResult: { description: "The typed value is shown.", stateFields: ["typedValue"] },
        semanticTags: [],
      },
      {
        controlId: "select-control",
        targetId: "synthetic-preview-root",
        operation: "select",
        payloadSchema: {
          type: "object",
          properties: { value: { type: "string", minLength: 1, maxLength: 16, enum: ["red", "blue"] } },
          required: ["value"],
          additionalProperties: false,
        },
        preconditions: [],
        assignments: [{ field: "selectedValue", from: { kind: "payload", field: "value" } }],
        visibleResult: { description: "The selected value changes.", stateFields: ["selectedValue"] },
        semanticTags: [],
      },
    ],
    targets: ["synthetic-preview-root"],
    supportedStates: [{
      stateId: "default",
      values: { clickCount: 0, typedValue: "", selectedValue: "red" },
    }],
    dependencies: { shells: [], tokens: [], themes: [], layouts: [], icons: [] },
    evidenceIds: [],
    assetIds: [],
  };
  const outputBytes = new TextEncoder().encode(`export function mountPackSurface(bridge, binding) {
    const networkBlocked = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]
      .every((name) => window[name] === undefined);
    const filesBlocked = ["showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker"]
      .every((name) => window[name] === undefined);
    const hostApisBlocked = ["require", "process", "ipcRenderer", "Buffer"]
      .every((name) => window[name] === undefined) && navigator.clipboard === undefined;
    if (!networkBlocked || !filesBlocked || !hostApisBlocked) {
      throw new Error("The Pack preview exposed a renderer privilege.");
    }
    let unauthorizedIpcRejected = false;
    try {
      bridge.emitEvent({
        schemaVersion: 1, binding, kind: "ready", componentId: "synthetic-preview", hostile: true
      });
    } catch (error) {
      unauthorizedIpcRejected = String(error).includes("The Pack preview event is invalid.");
    }
    if (!unauthorizedIpcRejected) throw new Error("The Pack preview accepted an unauthorized IPC event.");
    const networkProbe = new Image();
    networkProbe.src = ${JSON.stringify(rendererProbeUrl)};
    const root = document.querySelector("#pack-preview-root");
    if (!root) throw new Error("The Pack preview root is missing.");
    root.textContent = "Synthetic rendered content";
    root.dataset.rendered = "true";
    bridge.emitEvent({ schemaVersion: 1, binding, kind: "ready", componentId: "synthetic-preview" });
    for (const request of [
      { schemaVersion: 1, componentId: "synthetic-preview", controlId: "click-control", targetId: "synthetic-preview-root", operation: "click", payload: {} },
      { schemaVersion: 1, componentId: "synthetic-preview", controlId: "type-control", targetId: "synthetic-preview-root", operation: "type", payload: { value: navigator.userAgent } },
      { schemaVersion: 1, componentId: "synthetic-preview", controlId: "select-control", targetId: "synthetic-preview-root", operation: "select", payload: { value: "blue" } },
    ]) bridge.emitEvent({ schemaVersion: 1, binding, kind: "control-request", request });
  }`);
  const outputHash = digest(outputBytes);
  const buildBinding = {
    candidateId: binding.candidateId,
    candidateRevision: binding.candidateRevision,
    candidateHash: binding.candidateHash,
    sourceHash: "c".repeat(64),
    styleHash: "d".repeat(64),
    assetHash: "e".repeat(64),
    runtimeManifestHash: "f".repeat(64),
  };
  const outputs = [{
    path: "build/synthetic-preview.js",
    role: "built-js" as const,
    mime: "text/javascript" as const,
    byteCount: outputBytes.byteLength,
    sha256: outputHash,
  }];
  const buildHash = digest(new TextEncoder().encode(JSON.stringify([
    buildBinding,
    outputs.map((output) => [output.path, output.byteCount, output.sha256]),
  ])));
  binding.buildHash = buildHash;
  const build: PackBuildResultV1 = {
    schemaVersion: 1,
    status: "succeeded",
    binding: buildBinding,
    runtime: packRuntimeProfileV1,
    options: {
      platform: "browser",
      format: "esm",
      target: "chrome132",
      jsx: "automatic",
      production: true,
      splitting: false,
    },
    diagnostics: [],
    outputs,
    buildHash,
  };
  return {
    binding,
    component,
    build,
    outputBytes,
    snapshot: {
      schemaVersion: 1,
      componentId: component.componentId,
      fixture: {},
      state: component.initialState as PackLocalSnapshotV1["state"],
      assets: [],
    },
  };
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function nativePackagePaths({ verifyBuildManifest = true }: { verifyBuildManifest?: boolean } = {}) {
  const configuredPath = process.env.MXC_PACKAGED_APP_DIR;
  assert.ok(configuredPath, "Set MXC_PACKAGED_APP_DIR to the freshly built candidate package.");
  const packageRoot = resolve(configuredPath);
  assert.ok(
    basename(dirname(packageRoot)).startsWith(".mxc-packaged-helper-build-"),
    "The native gate must use a dedicated, fresh package directory.",
  );
  const appAsar = join(packageRoot, "resources", "app.asar");
  const appRuntimeRoot = `${appAsar}.unpacked`;
  const executablePath = join(packageRoot, "Demo Creator.exe");
  const paths = {
    packageRoot,
    appAsar,
    appRuntimeRoot,
    appRuntimePaths: [appRuntimeRoot, appAsar, dirname(executablePath)],
    buildWorkerScriptPath: join(appRuntimeRoot, "dist", "main", "pack-build-worker.js"),
    appPackagePath: join(appAsar, "package.json"),
    appRuntimeDirectory: appRuntimeRoot,
    executablePath,
    tempDirectory: join(packageRoot, "native-test-scratch"),
    systemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows",
  };
  await stat(appAsar);
  if (verifyBuildManifest) {
    const manifestBytes = extractFile(appAsar, nativeBuildManifestPath.split("/").join(sep));
    const manifest = parseNativeBuildManifest(manifestBytes);
    await verifyNativePackageArtifacts(
      manifest,
      await nativeBuildInputPaths(process.cwd()),
      await nativeBuildOutputPaths(process.cwd()),
      (path) => readFile(join(process.cwd(), ...path.split("/"))),
      (path) => readFile(join(process.cwd(), ...path.split("/"))),
      async (path) => {
        const archivePath = path.split("/").join(sep);
        const archiveFile = statFile(appAsar, archivePath);
        return archiveFile.unpacked
          ? readFile(join(appRuntimeRoot, ...path.split("/")))
          : extractFile(appAsar, archivePath);
      },
    );
  }
  for (const path of [
    executablePath,
    paths.buildWorkerScriptPath,
    join(appRuntimeRoot, "dist", "renderer", "pack-preview-bootstrap.js"),
    join(appRuntimeRoot, "dist", "preload", "pack-preview.cjs"),
  ]) {
    await stat(path);
  }
  return paths;
}

interface NativeBuildArtifactRecord {
  path: string;
  byteLength: number;
  sha256: string;
}

interface NativeBuildManifest {
  schemaVersion: 1;
  inputs: NativeBuildArtifactRecord[];
  outputs: NativeBuildArtifactRecord[];
}

function parseNativeBuildManifest(bytes: Uint8Array): NativeBuildManifest {
  const value = JSON.parse(new TextDecoder().decode(bytes)) as Partial<NativeBuildManifest>;
  assert.equal(value.schemaVersion, 1, "The packaged native build manifest version must be supported.");
  for (const records of [value.inputs, value.outputs]) {
    assert.ok(Array.isArray(records) && records.length > 0, "The packaged native build manifest must list files.");
    for (const record of records) {
      assert.equal(typeof record.path, "string");
      assert.ok(!record.path.startsWith("/") && !record.path.split("/").includes(".."));
      assert.ok(Number.isSafeInteger(record.byteLength) && record.byteLength > 0);
      assert.match(record.sha256, /^[a-f0-9]{64}$/);
    }
  }
  return value as NativeBuildManifest;
}

async function nativeBuildInputPaths(root: string): Promise<string[]> {
  const paths = [
    ...(await Promise.all(nativeBuildInputRoots.map((directory) => listFiles(join(root, directory))))).flat(),
    ...(await listFiles(join(root, "native"), true)),
    ...nativeBuildInputFiles.map((path) => join(root, path)),
  ];
  return [...new Set(paths)].map((path) => relative(root, path).split(sep).join("/")).sort();
}

async function nativeBuildOutputPaths(root: string): Promise<string[]> {
  return (await listFiles(join(root, "dist")))
    .filter((path) => relative(root, path).split(sep).join("/") !== nativeBuildManifestPath)
    .map((path) => relative(root, path).split(sep).join("/"))
    .sort();
}

async function listFiles(directory: string, skipBuildDirectories = false): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (skipBuildDirectories && entry.isDirectory() && ["build", "node_modules"].includes(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(path, skipBuildDirectories));
    else files.push(path);
  }
  return files;
}

async function verifyNativePackageArtifacts(
  manifest: NativeBuildManifest,
  currentInputPaths: string[],
  currentOutputPaths: string[],
  readInput: (path: string) => Promise<Uint8Array>,
  readOutput: (path: string) => Promise<Uint8Array>,
  readPackagedOutput: (path: string) => Promise<Uint8Array>,
): Promise<void> {
  const records = (items: NativeBuildArtifactRecord[]) =>
    new Map(items.map((item) => [item.path, item]));
  const inputRecords = records(manifest.inputs);
  const outputRecords = records(manifest.outputs);
  assert.deepEqual([...inputRecords.keys()].sort(), currentInputPaths, "Native package inputs are stale.");
  assert.deepEqual([...outputRecords.keys()].sort(), currentOutputPaths, "Native package outputs are stale.");
  const verify = async (path: string, expected: NativeBuildArtifactRecord, read: (path: string) => Promise<Uint8Array>, label: string) => {
    const bytes = await read(path);
    assert.equal(
      bytes.byteLength,
      expected.byteLength,
      `${label} byte length mismatch: ${path}`,
    );
    assert.equal(
      digest(bytes),
      expected.sha256,
      `${label} hash mismatch: ${path}`,
    );
  };
  for (const [path, record] of inputRecords) await verify(path, record, readInput, "Native package input");
  for (const [path, record] of outputRecords) {
    await verify(path, record, readOutput, "Fresh build output");
    await verify(path, record, readPackagedOutput, "Packaged artifact");
  }
}

async function createSyntheticBuildInput(): Promise<{
  snapshot: PackWorkspaceSnapshotV1;
  draftPackage: PackDraftPackageV1;
}> {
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
      async read(receipt) { return evidence.get(receipt.evidenceId)!; },
    },
    store: {
      async saveDraft(_snapshot: PackWorkspaceSnapshotV1, draft: PackDraftPackageV1) {
        draftPackage = draft;
      },
    } as never,
  });
  creator.start({ binding: makeBinding(initial), review: makeReview(initial) });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (creator.currentSnapshot().request?.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  let snapshot = creator.currentSnapshot();
  assert.equal(snapshot.request?.status, "completed");
  await creator.saveDraft(makeBinding(snapshot));
  snapshot = creator.currentSnapshot();
  assert.ok(draftPackage);
  return { snapshot, draftPackage };
}

async function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function removeOwnedDirectory(directory: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      await rm(directory, { recursive: true, force: true });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 19) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

async function cleanupMxcProcess(
  mxcProcess: Pick<import("@microsoft/mxc-sdk/v1").MxcProcess, "id" | "kill" | "wait" | "dispose"> | undefined,
  removeScratch: () => Promise<void>,
): Promise<unknown[]> {
  const errors: unknown[] = [];
  if (mxcProcess) {
    try { mxcProcess.kill(); } catch (error) { errors.push(error); }
    try {
      const result = await mxcProcess.wait();
      if (result.timedOut) errors.push(new Error(`MXC process ${mxcProcess.id} did not exit.`));
    } catch (error) { errors.push(error); }
    try { mxcProcess.dispose(); } catch (error) { errors.push(error); }
  }
  try { await removeScratch(); } catch (error) { errors.push(error); }
  return errors;
}

function combineNativeTestFailures(
  label: string,
  primaryError: unknown,
  cleanupErrors: readonly unknown[],
  diagnostics = "",
): AggregateError | undefined {
  const errors = [...(primaryError === undefined ? [] : [primaryError]), ...cleanupErrors];
  if (errors.length === 0) return undefined;
  const details = errors.map((error, index) => {
    const prefix = index === 0 && primaryError !== undefined ? "Primary failure" : "Cleanup failure";
    return `${prefix}: ${error instanceof Error ? error.message : String(error)}`;
  });
  return new AggregateError(
    errors,
    [label, ...details, diagnostics].filter(Boolean).join("\n"),
    { cause: primaryError ?? errors[0] },
  );
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

test("native process cleanup removes scratch when kill, wait, and dispose all fail", async () => {
  const scratch = (await makeTestDirectory(undefined, ".mxc-cleanup-regression-")).path;
  await mkdir(scratch, { recursive: false });
  const fakeProcess = {
    id: 12345,
    kill() { throw new Error("kill failed"); },
    async wait() { throw new Error("wait failed"); },
    dispose() { throw new Error("dispose failed"); },
  };
  const errors = await cleanupMxcProcess(fakeProcess, async () => rm(scratch, { recursive: true, force: true }));
  assert.equal(errors.length, 3);
  assert.equal(await pathExists(scratch), false);
});

test("native process cleanup reports a process that times out after kill", async () => {
  const scratch = (await makeTestDirectory(undefined, ".mxc-cleanup-timeout-")).path;
  await mkdir(scratch, { recursive: false });
  const errors = await cleanupMxcProcess({
    id: 43211,
    kill() {},
    async wait() { return { timedOut: true, exitCode: 1 }; },
    dispose() {},
  }, async () => rm(scratch, { recursive: true, force: true }));
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), /MXC process 43211 did not exit/);
  assert.equal(await pathExists(scratch), false);
});

test("native test failures retain startup, cleanup, command, and stderr details", () => {
  const startupError = new Error("helper exited before ready");
  const cleanupError = new Error("owned process did not exit");
  const combined = combineNativeTestFailures(
    "Packaged helper test failed.",
    startupError,
    [cleanupError],
    "Command: electron.exe helper.exe\nstderr: early exit",
  );
  assert.ok(combined);
  assert.equal(combined.cause, startupError);
  assert.deepEqual(combined.errors, [startupError, cleanupError]);
  assert.match(combined.message, /helper exited before ready/);
  assert.match(combined.message, /owned process did not exit/);
  assert.match(combined.message, /Command: electron\.exe helper\.exe/);
  assert.match(combined.message, /stderr: early exit/);
});

test("native freshness gate rejects a stale unpacked Pack build worker", async () => {
  const sourcePath = "src/main/pack-build-worker-entry.ts";
  const outputPath = "dist/main/pack-build-worker.js";
  const source = Buffer.from("current source");
  const output = Buffer.from("current packaged worker");
  const record = (path: string, bytes: Uint8Array): NativeBuildArtifactRecord => ({
    path,
    byteLength: bytes.byteLength,
    sha256: digest(bytes),
  });
  const manifest: NativeBuildManifest = {
    schemaVersion: 1,
    inputs: [record(sourcePath, source)],
    outputs: [record(outputPath, output)],
  };
  await assert.rejects(
    verifyNativePackageArtifacts(
      manifest,
      [sourcePath],
      [outputPath],
      async () => source,
      async () => output,
      async () => Buffer.from("xurrent packaged helper"),
    ),
    /Packaged artifact hash mismatch: dist\/main\/pack-build-worker\.js/,
  );
});
