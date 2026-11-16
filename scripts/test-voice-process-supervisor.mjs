import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { foundryVoiceMemoryBytes, WindowsVoiceProcessSupervisor } from "../src/main/voice-process-supervisor.js";
import { ProductionWhisperAdapter } from "../src/main/voice-process-adapter.js";

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("The voice supervisor checks require Windows x64.");
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeGyp = path.join(root, "node_modules", "node-gyp", "bin", "node-gyp.js");
const electronVersion = JSON.parse(await readFile(path.join(root, "node_modules", "electron", "package.json"), "utf8")).version;
const args = [
  nodeGyp, "rebuild", `--target=${electronVersion}`, "--dist-url=https://electronjs.org/headers"
];
const helperBuild = spawnSync(process.execPath, [...args.slice(0, 2), `--directory=${path.join(root, "native", "voice-process-supervisor")}`, ...args.slice(2)], {
  cwd: root, stdio: "inherit", windowsHide: true
});
if (helperBuild.error) throw helperBuild.error;
if (helperBuild.status !== 0) throw new Error("The voice supervisor did not build.");
const childRoot = path.join(root, "native", "voice-process-supervisor", "test");
const childBuild = spawnSync(process.execPath, [...args.slice(0, 2), `--directory=${childRoot}`, ...args.slice(2)], {
  cwd: root, stdio: "inherit", windowsHide: true
});
if (childBuild.error) throw childBuild.error;
if (childBuild.status !== 0) throw new Error("The harmless voice supervisor test child did not build.");

const helperPath = path.join(root, "native", "voice-process-supervisor", "build", "Release", "voice-process-supervisor.exe");
const manifestPath = path.join(path.dirname(helperPath), "voice-process-supervisor.manifest.json");
const childPath = path.join(childRoot, "build", "Release", "whisper-cli.exe");
const modelPath = path.join(childRoot, "build", "Release", "ggml-base.bin");
const pidPath = `${modelPath}.pid`;
const helperBytes = await readFile(helperPath);
await writeFile(manifestPath, JSON.stringify({
  schemaVersion: 1,
  fileName: "voice-process-supervisor.exe",
  byteLength: helperBytes.byteLength,
  sha256: createHash("sha256").update(helperBytes).digest("hex")
}));
const supervisor = new WindowsVoiceProcessSupervisor(helperPath, manifestPath);
assert.equal(supervisor.verified, true);

const runtime = {
  manifestVerified: true,
  productionEligible: true,
  modelBytes: 1,
  executablePath: childPath,
  modelPath,
  workingDirectory: path.dirname(childPath),
  controlledEnvironment: { SystemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT }
};
const adapter = new ProductionWhisperAdapter(() => runtime, supervisor, async () => runtime);
assert.equal(adapter.ready, true);

async function resultBefore(execution, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      execution.result,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("The harmless child did not exit in time.")), timeoutMs);
      })
    ]);
  } catch (error) {
    await execution.cancelAndWait();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

await writeFile(modelPath, "memory");
const memory = await resultBefore(adapter.run(new Uint8Array([0])), 30_000);
assert.deepEqual(memory, { kind: "error", code: "resource-limit", cleanupConfirmed: true });

await writeFile(modelPath, "tree");
await rm(pidPath, { force: true });
const tree = adapter.run(new Uint8Array([0]));
let childPid;
try {
  const pidDeadline = Date.now() + 10_000;
  while (Date.now() < pidDeadline) {
    try {
      childPid = Number((await readFile(pidPath, "utf8")).trim());
      if (Number.isSafeInteger(childPid) && childPid > 0) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(Number.isSafeInteger(childPid) && childPid > 0, "test child did not start its descendant");
  assert.equal(await tree.cancelAndWait(), true);
  await resultBefore(tree, 5_000);
} finally {
  await tree.cancelAndWait();
}
if (Number.isSafeInteger(childPid) && childPid > 0) {
  const exitDeadline = Date.now() + 5_000;
  let descendantRunning = true;
  while (Date.now() < exitDeadline) {
    try {
      process.kill(childPid, 0);
      await new Promise((resolve) => setTimeout(resolve, 50));
    } catch (error) {
      if (error?.code === "ESRCH" || error?.code === "ENOENT") {
        descendantRunning = false;
        break;
      }
      throw error;
    }
  }
  assert.equal(descendantRunning, false, "Job Object did not stop the descendant process");
}
await rm(modelPath, { force: true });
await rm(pidPath, { force: true });
await lstat(helperPath);

const foundryRoot = await mkdtemp(path.join(tmpdir(), "demo-creator-foundry-argv-"));
try {
  const workerPath = path.join(foundryRoot, "voice-foundry-worker.mjs");
  const dataDirectory = path.join(foundryRoot, "data");
  const modelCacheDirectory = path.join(foundryRoot, "models");
  await mkdir(dataDirectory);
  await mkdir(modelCacheDirectory);
  await writeFile(workerPath, "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
  const foundryPaths = {
    executablePath: path.join(root, "node_modules", "electron", "dist", "electron.exe"),
    workerPath,
    dataDirectory,
    modelCacheDirectory
  };
  const foundrySupervisor = new WindowsVoiceProcessSupervisor(helperPath, manifestPath, foundryPaths);
  const launched = await foundrySupervisor.launch({
    executablePath: foundryPaths.executablePath,
    args: [workerPath, dataDirectory, modelCacheDirectory],
    cwd: foundryRoot,
    env: {
      SystemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT,
      ELECTRON_RUN_AS_NODE: "1"
    },
    shell: false,
    createSuspended: true,
    killOnJobClose: true,
    inferenceThreads: 1,
    committedMemoryBytes: foundryVoiceMemoryBytes
  }, new AbortController().signal);
  launched.stdin.end();
  let output = "";
  launched.stdout.setEncoding("utf8");
  launched.stdout.on("data", (chunk) => { output += chunk; });
  launched.stderr.resume();
  assert.equal(await launched.waitForExit(30_000), true, "Foundry worker fixture did not exit in time");
  assert.equal(await launched.processTreeExitCode, 0);
  assert.deepEqual(JSON.parse(output), [dataDirectory, modelCacheDirectory]);
} finally {
  await rm(foundryRoot, { recursive: true, force: true });
}
console.log("Passed: 2 GiB Job Object memory limit, process-tree cleanup, and Foundry worker arguments.");
