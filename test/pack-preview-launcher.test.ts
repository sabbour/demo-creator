import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import {
  ElectronPackPreviewProcessLauncherV1,
  type PackPreviewElectronRuntimeV1,
} from "../src/main/pack-preview-launcher.js";
import { packPreviewHelperSwitchV1 } from "../src/main/pack-preview-dispatch.js";
import type { PackPreviewBindingV1 } from "../src/shared/pack-runtime.js";

const binding: PackPreviewBindingV1 = {
  workspaceId: "workspace-main",
  workspaceRevision: 1,
  requestId: "request-main",
  candidateId: "candidate-main",
  candidateRevision: 1,
  candidateHash: "a".repeat(64),
  buildHash: "b".repeat(64),
  epoch: 1,
};

function fakeChild(pid: number): EventEmitter & Record<string, any> {
  const child = new EventEmitter() as EventEmitter & Record<string, any>;
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.kill = () => true;
  return child;
}

test("ordinary route starts the packaged Electron helper app with a minimal environment and cleans its owned tree", async () => {
  const runtime: PackPreviewElectronRuntimeV1 = {
    platform: "win32",
    executablePath: "C:\\app\\DemoCreator.exe",
    helperAppDirectory: "C:\\app\\resources\\app.asar.unpacked\\dist\\pack-preview-helper-app",
    tempDirectory: "C:\\Users\\test\\AppData\\Roaming\\DemoCreator\\pack-preview-temp",
    systemRoot: "C:\\Windows",
  };
  const calls: Array<{ executable: string; args: string[]; options: Record<string, unknown> }> = [];
  const helper = fakeChild(1280);
  const taskkill = fakeChild(1281);
  const spawnProcess = ((executable: string, args: string[], options: Record<string, unknown>) => {
    calls.push({ executable, args, options });
    if (calls.length === 1) return helper;
    queueMicrotask(() => {
      helper.exitCode = 0;
      helper.emit("exit", 0, null);
      taskkill.exitCode = 0;
      taskkill.emit("exit", 0, null);
    });
    return taskkill;
  }) as unknown as typeof import("node:child_process").spawn;
  let scratchRemoved = 0;
  const launcher = new ElectronPackPreviewProcessLauncherV1(
    () => runtime,
    spawnProcess,
    async () => "C:\\Users\\test\\AppData\\Roaming\\DemoCreator\\pack-preview-temp\\owned",
    async () => { scratchRemoved += 1; },
  );
  const lease = await launcher.launch({
    binding,
    generation: 1,
    signal: new AbortController().signal,
  });
  assert.equal(lease.identity, "electron-helper:1280");
  assert.equal(lease.mode, "non-sandboxed");
  assert.deepEqual(calls[0]?.args, [runtime.helperAppDirectory, packPreviewHelperSwitchV1]);
  assert.equal(calls[0]?.executable, runtime.executablePath);
  const environment = calls[0]?.options.env as Record<string, string>;
  assert.deepEqual(Object.keys(environment).sort(), [
    "APPDATA", "LOCALAPPDATA", "SystemRoot", "TEMP", "TMP", "USERPROFILE",
  ]);
  assert.equal("ELECTRON_RUN_AS_NODE" in environment, false);

  assert.equal(await lease.terminateAndWait(), true);
  assert.equal(calls[1]?.executable, "C:\\Windows\\System32\\taskkill.exe");
  assert.deepEqual(calls[1]?.args, ["/PID", "1280", "/T", "/F"]);
  assert.equal(scratchRemoved, 1);
});

test("ordinary route retries tree cleanup after an unconfirmed taskkill", async () => {
  const runtime: PackPreviewElectronRuntimeV1 = {
    platform: "win32",
    executablePath: "C:\\app\\DemoCreator.exe",
    helperAppDirectory: "C:\\app\\dist\\pack-preview-helper-app",
    tempDirectory: "C:\\app\\user-data\\pack-preview-temp",
    systemRoot: "C:\\Windows",
  };
  const helper = fakeChild(2048);
  let taskkillCalls = 0;
  const spawnProcess = ((executable: string) => {
    if (!executable.endsWith("taskkill.exe")) return helper;
    const callNumber = ++taskkillCalls;
    const process = fakeChild(2049 + callNumber);
    queueMicrotask(() => {
      if (callNumber === 2) {
        helper.exitCode = 0;
        helper.emit("exit", 0, null);
      }
      process.exitCode = callNumber === 1 ? 1 : 0;
      process.emit("exit", process.exitCode, null);
    });
    return process;
  }) as unknown as typeof import("node:child_process").spawn;
  const launcher = new ElectronPackPreviewProcessLauncherV1(
    () => runtime,
    spawnProcess,
    async () => "C:\\app\\user-data\\pack-preview-temp\\owned",
    async () => {},
  );
  const lease = await launcher.launch({ binding, generation: 1, signal: new AbortController().signal });
  assert.equal(await lease.terminateAndWait(), false);
  assert.equal(await lease.terminateAndWait(), true);
  assert.equal(taskkillCalls, 2);
});

test("the helper app entry is copied and unpacked for a separate Electron launch", async () => {
  const packageConfig = JSON.parse(await readFile(path.join(process.cwd(), "package.json"), "utf8"));
  const helperPackage = JSON.parse(await readFile(
    path.join(process.cwd(), "src", "main", "pack-preview-helper-app", "package.json"),
    "utf8",
  ));
  const build = await readFile(path.join(process.cwd(), "scripts", "build.mjs"), "utf8");
  assert.equal(helperPackage.main, "../main/pack-preview-helper.js");
  assert.ok(packageConfig.build.asarUnpack.includes("dist/pack-preview-helper-app/**/*"));
  assert.ok(packageConfig.build.asarUnpack.includes("dist/renderer/pack-preview-bootstrap.js"));
  assert.ok(packageConfig.build.asarUnpack.includes("dist/preload/pack-preview.cjs"));
  assert.match(build, /src\/main\/pack-preview-helper-app\/package\.json/);
  assert.match(build, /dist\/pack-preview-helper-app\/package\.json/);
});

test("the helper switch dispatches before normal app setup", async () => {
  const entry = await readFile(path.join(process.cwd(), "src", "main", "index.ts"), "utf8");
  const app = await readFile(path.join(process.cwd(), "src", "main", "app.ts"), "utf8");
  const build = await readFile(path.join(process.cwd(), "scripts", "build.mjs"), "utf8");
  const dispatch = entry.indexOf("if (process.argv.includes(packPreviewHelperSwitchV1))");
  const loadHelper = entry.indexOf("dispatchPackPreviewHelperV1(");
  const loadApp = entry.indexOf('requireFromApp("./app.js")');
  const entryImports = [...entry.matchAll(/from "([^"]+)";/gu)]
    .map((match) => match[1])
    .sort();
  assert.ok(dispatch >= 0);
  assert.ok(loadHelper > dispatch);
  assert.ok(entry.indexOf('app.isPackaged ? `${appPath}.unpacked` : appPath', dispatch) < loadHelper);
  assert.ok(entry.indexOf("createRequire(__filename)") < dispatch);
  assert.ok(entry.indexOf('console.error("Could not load the Pack preview helper:"', loadHelper) > loadHelper);
  assert.ok(loadApp > dispatch);
  assert.ok(entry.indexOf("} else {", dispatch) < loadApp);
  assert.deepEqual(entryImports, ["./pack-preview-dispatch.js", "electron", "node:module", "node:path"].sort());
  for (const startup of [
    'app.setPath("userData"',
    "app.requestSingleInstanceLock()",
    "new ProjectStore()",
    "new BrowserWindow({",
  ]) {
    assert.ok(app.includes(startup), `${startup} must remain in normal app startup`);
    assert.equal(entry.includes(startup), false, `${startup} must not load before helper dispatch`);
  }
  assert.match(build, /entryPoints: \["src\/main\/app\.ts"\][\s\S]*outfile: "dist\/main\/app\.js"/);
});
