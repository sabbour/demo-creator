import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { createMxcPackPreviewRequestV1, quoteWindowsArgument } from "../src/main/mxc-pack-preview-isolation.js";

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
