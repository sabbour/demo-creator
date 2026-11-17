import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { dirname, join, resolve } from "node:path";
import type { Readable } from "node:stream";
import test from "node:test";
import { promisify } from "node:util";
import {
  createPackPreviewHelperCommandV1,
  createMxcPackPreviewRequestV1,
  quoteWindowsArgument,
} from "../src/main/mxc-pack-preview-isolation.js";
import {
  encodePackPreviewProcessFrame,
  PackPreviewProcessDecoderV1,
} from "../src/shared/pack-preview-process.js";
import {
  packRuntimeProfileV1,
  type PackBuildResultV1,
  type PackComponentV1,
} from "../src/shared/packs.js";
import type { PackPreviewBindingV1, PackPreviewEventV1 } from "../src/shared/pack-runtime.js";

const execFile = promisify(execFileCallback);
const deniedCodes = new Set(["EACCES", "EPERM"]);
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
  const ownedRoot = join(process.cwd(), `.mxc-preview-native-${randomUUID()}`);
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
      helperAppDirectory: join(dirname(process.execPath), "dist", "pack-preview-helper-app"),
      helperScriptPath: join(dirname(process.execPath), "dist", "main", "pack-preview-helper.js"),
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
    if (mxcProcess) {
      try {
        mxcProcess.kill();
        await mxcProcess.wait();
      } catch {
        // The test reports cleanup failure; do not broaden cleanup to unrelated PIDs.
      } finally {
        mxcProcess.dispose();
      }
    }
    if (childPid && !await waitForPidExit(childPid)) {
      try {
        process.kill(childPid);
      } catch {
        // The exact test-owned child may have exited between the check and signal.
      }
      cleanupProof.childTreeExited = await waitForPidExit(childPid);
      assert.equal(cleanupProof.childTreeExited, true, "the exact test-owned child PID must be cleaned up");
    } else if (childPid) {
      cleanupProof.childTreeExited = true;
    }
    for (const socket of serverSockets) socket.destroy();
    if (server?.listening) {
      await new Promise<void>((resolve, reject) =>
        server!.close((error) => error ? reject(error) : resolve()),
      );
    }
    cleanupProof.listenerClosed = !server?.listening;
    assert.equal(cleanupProof.listenerClosed, true, "the exact host loopback listener must close");
    if (ownedRootCreated) {
      await rm(ownedRoot, { recursive: true, force: true });
      await assert.rejects(readFile(canaryPath), { code: "ENOENT" });
      await assert.rejects(stat(ownedRoot), { code: "ENOENT" });
      cleanupProof.canaryRemoved = true;
    }
  }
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

test("packaged Electron helper renders synthetic content inside the MXC processcontainer", {
  skip: process.env.MXC_NATIVE_TEST_APPROVED !== "1" || process.platform !== "win32",
}, async () => {
  const packageRoot = resolve(process.env.MXC_PACKAGED_APP_DIR ?? join("release", "win-unpacked"));
  const appAsar = join(packageRoot, "resources", "app.asar");
  const appRuntimeRoot = `${appAsar}.unpacked`;
  const executablePath = join(packageRoot, "Demo Creator.exe");
  const helperAppDirectory = join(appRuntimeRoot, "dist", "pack-preview-helper-app");
  const helperScriptPath = join(appRuntimeRoot, "dist", "main", "pack-preview-helper.js");
  const bootstrapPath = join(appRuntimeRoot, "dist", "renderer", "pack-preview-bootstrap.js");
  const preloadPath = join(appRuntimeRoot, "dist", "preload", "pack-preview.cjs");
  for (const path of [appAsar, executablePath, helperAppDirectory, helperScriptPath, bootstrapPath, preloadPath]) {
    await stat(path);
  }

  const ownedRoot = join(process.cwd(), `.mxc-packaged-helper-${randomUUID()}`);
  const scratchDirectory = join(ownedRoot, "scratch");
  let ownedRootCreated = false;
  let mxcProcess: import("@microsoft/mxc-sdk/v1").MxcProcess | undefined;
  let processId: number | undefined;
  let cleanupProof = { helperExited: false, scratchRemoved: false };
  let nativeReport: Record<string, unknown> | undefined;

  try {
    await mkdir(ownedRoot, { recursive: false });
    ownedRootCreated = true;
    await mkdir(scratchDirectory, { recursive: false });
    const input = syntheticPreviewInput();
    const sdk = await import("@microsoft/mxc-sdk/v1");
    const runtimePaths = {
      appRuntimePaths: [appRuntimeRoot, appAsar, dirname(executablePath)],
      helperAppDirectory,
      helperScriptPath,
      executablePath,
      tempDirectory: ownedRoot,
      systemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows",
    };
    const command = createPackPreviewHelperCommandV1(runtimePaths).replace(
      quoteWindowsArgument(helperAppDirectory),
      `--enable-logging=stderr --v=0 ${quoteWindowsArgument(helperAppDirectory)}`,
    );
    const request = createMxcPackPreviewRequestV1(command, runtimePaths, scratchDirectory);
    const probe = sdk.probe(request);
    assert.equal(probe.error, undefined);
    assert.ok(probe.tier);
    assert.notEqual(probe.tier, "appcontainer-dacl");
    assert.notEqual(probe.needsDaclAugmentation, true);
    assert.deepEqual(probe.warnings, []);
    assert.equal(request.containment?.type, "processcontainer");
    assert.deepEqual(request.network, {
      egress: { default: "deny" },
      ingress: { default: "deny", hostLoopback: "deny" },
    });

    mxcProcess = await sdk.spawn(request, { telemetry: { enabled: false } });
    assert.deepEqual(mxcProcess.warnings, []);
    processId = mxcProcess.id;
    const stdin = mxcProcess.standardInput;
    const stdout = mxcProcess.standardOutput;
    const stderr = mxcProcess.standardError;
    assert.ok(stdin);
    assert.ok(stdout);
    let stderrText = "";
    stderr?.setEncoding("utf8");
    stderr?.on("data", (chunk: string) => {
      stderrText = `${stderrText}${chunk}`.slice(-8192);
    });
    const ready = waitForReadyEvent(stdout, input.binding, () => stderrText);
    const terminationPromise = mxcProcess.wait();
    const outcomePromise = Promise.race([
      ready.then(
        (event) => ({ kind: "ready" as const, event }),
        (error: unknown) => ({ kind: "stream-ended" as const, error }),
      ),
      terminationPromise.then((termination) => ({ kind: "terminated" as const, termination })),
    ]);
    const frames = createSyntheticOpenFrames(input);
    const bytes = Buffer.concat(frames.map((frame) => Buffer.from(frame)));
    const writeError = await new Promise<Error | undefined>((resolve) => {
      stdin.write(bytes, (error) => resolve(error ?? undefined));
    });
    const outcome = await outcomePromise;
    if (writeError && outcome.kind === "ready") throw writeError;
    if (outcome.kind === "terminated") {
      mxcProcess.dispose();
      mxcProcess = undefined;
      throw new Error(
        `The packaged helper exited before rendering: ${JSON.stringify(outcome.termination)} ${stderrText}`.trim(),
      );
    }
    if (outcome.kind === "stream-ended") {
      const termination = await Promise.race([
        terminationPromise,
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1000)),
      ]);
      if (termination) {
        mxcProcess.dispose();
        mxcProcess = undefined;
      }
      throw new Error(
        `The packaged helper closed before rendering: ${JSON.stringify(termination)} ${stderrText} ${String(outcome.error)}`.trim(),
      );
    }
    const readyEvent = outcome.event;
    assert.equal(readyEvent.componentId, input.component.componentId);
    assert.deepEqual(readyEvent.binding, input.binding);

    mxcProcess.kill();
    const termination = await terminationPromise;
    assert.equal(termination.timedOut, false);
    mxcProcess.dispose();
    mxcProcess = undefined;
    assert.ok(processId);
    cleanupProof.helperExited = await waitForPidExit(processId);
    assert.equal(cleanupProof.helperExited, true, "the packaged helper process must exit after MXC termination");
    nativeReport = {
      backend: "processcontainer",
      probeTier: probe.tier,
      helper: helperScriptPath,
      response: readyEvent,
      cleanup: cleanupProof,
    };
  } finally {
    try {
      if (mxcProcess) {
        try {
          mxcProcess.kill();
          await mxcProcess.wait();
        } finally {
          mxcProcess.dispose();
        }
      }
    } finally {
      if (ownedRootCreated) {
        await rm(ownedRoot, { recursive: true, force: true });
        await assert.rejects(stat(ownedRoot), { code: "ENOENT" });
        cleanupProof.scratchRemoved = true;
      }
    }
  }
  assert.equal(cleanupProof.scratchRemoved, true);
  assert.ok(nativeReport);
  console.log(JSON.stringify({ ...nativeReport, cleanup: cleanupProof }));
});

function syntheticPreviewInput(): {
  binding: PackPreviewBindingV1;
  component: PackComponentV1;
  build: PackBuildResultV1;
  outputBytes: Uint8Array;
  snapshot: { schemaVersion: 1; componentId: string; fixture: {}; state: {}; assets: [] };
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
    stateSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    initialState: {},
    testFixtures: [],
    controls: [],
    targets: ["synthetic-preview-root"],
    supportedStates: [{ stateId: "default", values: {} }],
    dependencies: { shells: [], tokens: [], themes: [], layouts: [] },
    evidenceIds: [],
    assetIds: [],
  };
  const outputBytes = new TextEncoder().encode(
    `export function mountPackSurface(bridge, binding) {
      document.querySelector("#pack-preview-root").textContent = "Synthetic MXC preview";
      bridge.emitEvent({ schemaVersion: 1, binding, kind: "ready", componentId: "synthetic-preview" });
    }`,
  );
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
    snapshot: { schemaVersion: 1, componentId: component.componentId, fixture: {}, state: {}, assets: [] },
  };
}

function createSyntheticOpenFrames(input: ReturnType<typeof syntheticPreviewInput>): Uint8Array[] {
  const resourceId = "synthetic-output";
  const outputHash = digest(input.outputBytes);
  return [
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-start",
      resourceId,
      resourceKind: "output",
      ownerId: input.component.componentId,
      path: "build/synthetic-preview.js",
      mimeType: "text/javascript",
      sha256: outputHash,
      byteLength: input.outputBytes.byteLength,
    }),
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-chunk",
      resourceId,
      offset: 0,
      byteLength: input.outputBytes.byteLength,
      sha256: outputHash,
    }, input.outputBytes),
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "resource-end",
      resourceId,
    }),
    encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "open",
      component: input.component,
      profile: { profileId: "native-light", width: 1280, height: 800, dpr: 1, uiScale: 100, theme: "light" },
      build: input.build,
      entryPath: "build/synthetic-preview.js",
      snapshot: input.snapshot,
    }),
  ];
}

function waitForReadyEvent(
  output: Readable,
  binding: PackPreviewBindingV1,
  stderrText: () => string,
): Promise<Extract<PackPreviewEventV1, { kind: "ready" }>> {
  const decoder = new PackPreviewProcessDecoderV1();
  return new Promise((resolve, reject) => {
    const finish = (error?: unknown, event?: Extract<PackPreviewEventV1, { kind: "ready" }>) => {
      clearTimeout(timer);
      output.off("data", onData);
      output.off("error", onError);
      output.off("end", onEnd);
      if (error) reject(error);
      else if (event) resolve(event);
    };
    const onData = (chunk: Uint8Array) => {
      try {
        for (const frame of decoder.push(new Uint8Array(chunk))) {
          if (frame.header.kind !== "event") throw new Error("The packaged helper sent a non-event frame.");
          const event = frame.header.event;
          assert.deepEqual(event.binding, binding);
          if (event.kind === "closed") throw new Error(`The synthetic preview closed: ${event.reason?.message ?? "unknown error"}`);
          if (event.kind === "ready") finish(undefined, event);
        }
      } catch (error) {
        finish(error);
      }
    };
    const onError = (error: Error) => finish(error);
    const onEnd = () => finish(new Error(
      `The packaged helper closed before rendering. ${stderrText()}`.trim(),
    ));
    const timer = setTimeout(() => finish(new Error("The packaged helper did not render within 15 seconds.")), 15_000);
    output.on("data", onData);
    output.once("error", onError);
    output.once("end", onEnd);
  });
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
