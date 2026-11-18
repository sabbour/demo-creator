import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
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
  child.stderr = new PassThrough();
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
  const profileDirectories: string[] = [];
  const spawnProcess = ((executable: string, args: string[], options: Record<string, unknown>) => {
    calls.push({ executable, args, options });
    if (calls.length === 1) {
      assert.equal(profileDirectories.length, 2);
      return helper;
    }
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
    async (directory) => { profileDirectories.push(directory); },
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
  assert.deepEqual(profileDirectories, [
    path.join(environment.USERPROFILE!, "AppData", "Roaming"),
    path.join(environment.USERPROFILE!, "AppData", "Local"),
  ]);
  assert.equal(environment.APPDATA, environment.USERPROFILE);
  assert.equal(environment.LOCALAPPDATA, environment.USERPROFILE);

  assert.equal(await lease.terminateAndWait(), true);
  assert.equal(calls[1]?.executable, "C:\\Windows\\System32\\taskkill.exe");
  assert.deepEqual(calls[1]?.args, ["/PID", "1280", "/T", "/F"]);
  assert.equal(scratchRemoved, 1);
});

test("profile directory creation failure removes scratch before spawning", async () => {
  const failure = new Error("synthetic profile failure");
  let spawned = false;
  const removed: string[] = [];
  const launcher = new ElectronPackPreviewProcessLauncherV1(
    () => ({
      platform: "win32", executablePath: "C:\\app\\DemoCreator.exe",
      helperAppDirectory: "C:\\app\\helper", tempDirectory: "C:\\app\\temp", systemRoot: "C:\\Windows",
    }),
    (() => { spawned = true; throw new Error("unexpected spawn"); }) as unknown as typeof import("node:child_process").spawn,
    async () => "C:\\app\\temp\\owned",
    async (directory) => { removed.push(directory); },
    async () => { throw failure; },
  );
  await assert.rejects(launcher.launch({ binding, generation: 1, signal: new AbortController().signal }), (error) => error === failure);
  assert.equal(spawned, false);
  assert.deepEqual(removed, ["C:\\app\\temp\\owned"]);
});

test("cancellation during profile setup removes scratch before spawning", async () => {
  const controller = new AbortController();
  let spawned = false;
  let removed = false;
  const launcher = new ElectronPackPreviewProcessLauncherV1(
    () => ({
      platform: "win32", executablePath: "C:\\app\\DemoCreator.exe",
      helperAppDirectory: "C:\\app\\helper", tempDirectory: "C:\\app\\temp", systemRoot: "C:\\Windows",
    }),
    (() => { spawned = true; throw new Error("unexpected spawn"); }) as unknown as typeof import("node:child_process").spawn,
    async () => "C:\\app\\temp\\owned",
    async () => { removed = true; },
    async () => { controller.abort(); },
  );
  await assert.rejects(launcher.launch({ binding, generation: 1, signal: controller.signal }), /cancelled/);
  assert.equal(spawned, false);
  assert.equal(removed, true);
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
    async () => {},
  );
  const lease = await launcher.launch({ binding, generation: 1, signal: new AbortController().signal });
  assert.equal(await lease.terminateAndWait(), false);
  assert.equal(await lease.terminateAndWait(), true);
  assert.equal(taskkillCalls, 2);
});

test("an early helper exit reports only the last bounded stderr", async () => {
  const runtime: PackPreviewElectronRuntimeV1 = {
    platform: "win32",
    executablePath: "C:\\app\\DemoCreator.exe",
    helperAppDirectory: "C:\\app\\dist\\pack-preview-helper-app",
    tempDirectory: "C:\\app\\user-data\\pack-preview-temp",
    systemRoot: "C:\\Windows",
  };
  const helper = fakeChild(3072);
  const taskkill = fakeChild(3073);
  const startMarker = "START-OF-STALE-HELPER-OUTPUT";
  const endMarker = "END-OF-HELPER-DIAGNOSTIC";
  const spawnProcess = ((executable: string) => {
    if (!executable.endsWith("taskkill.exe")) return helper;
    queueMicrotask(() => {
      helper.exitCode = 0;
      helper.emit("exit", 0, null);
      taskkill.exitCode = 0;
      taskkill.emit("exit", 0, null);
    });
    return taskkill;
  }) as unknown as typeof import("node:child_process").spawn;
  let scratchRemoved = false;
  const launcher = new ElectronPackPreviewProcessLauncherV1(
    () => runtime,
    spawnProcess,
    async () => "C:\\app\\user-data\\pack-preview-temp\\owned",
    async () => { scratchRemoved = true; },
    async () => {},
  );
  const lease = await launcher.launch({ binding, generation: 1, signal: new AbortController().signal });
  helper.stderr.write(`${startMarker}${"x".repeat(9000)}${endMarker}`);
  helper.stderr.end();
  helper.stdout.end();
  await new Promise<void>((resolve) => setImmediate(resolve));
  helper.exitCode = 0;
  helper.emit("close", null, null);

  await assert.rejects(lease.pipe.read(new AbortController().signal), (error: Error) => {
    assert.match(error.message, /exit code 0/);
    assert.match(error.message, new RegExp(endMarker));
    assert.equal(error.message.includes(startMarker), false);
    assert.ok(error.message.length < 8300);
    return true;
  });
  assert.equal(await lease.terminateAndWait(), false);
  assert.equal(scratchRemoved, false);
});

test("an early helper exit during input rejects EPIPE without an unhandled stdin error", async () => {
  const runtime: PackPreviewElectronRuntimeV1 = {
    platform: "win32",
    executablePath: "C:\\app\\DemoCreator.exe",
    helperAppDirectory: "C:\\app\\dist\\pack-preview-helper-app",
    tempDirectory: "C:\\app\\user-data\\pack-preview-temp",
    systemRoot: "C:\\Windows",
  };
  const helper = fakeChild(4096);
  const taskkill = fakeChild(4097);
  const spawnProcess = ((executable: string) => {
    if (!executable.endsWith("taskkill.exe")) return helper;
    queueMicrotask(() => {
      helper.exitCode = 0;
      helper.emit("exit", 0, null);
      taskkill.exitCode = 0;
      taskkill.emit("exit", 0, null);
    });
    return taskkill;
  }) as unknown as typeof import("node:child_process").spawn;
  const launcher = new ElectronPackPreviewProcessLauncherV1(
    () => runtime,
    spawnProcess,
    async () => "C:\\app\\user-data\\pack-preview-temp\\owned",
    async () => {},
    async () => {},
  );
  const lease = await launcher.launch({ binding, generation: 1, signal: new AbortController().signal });
  const pipeError = Object.assign(new Error("broken pipe"), { code: "EPIPE" });
  helper.stdin.write = (_chunk: Uint8Array, callback: (error?: Error) => void) => {
    queueMicrotask(() => {
      callback(pipeError);
      helper.stdin.emit("error", pipeError);
    });
    return false;
  };

  await assert.rejects(lease.pipe.write(Uint8Array.of(1), new AbortController().signal), (error: Error) => {
    assert.equal((error as NodeJS.ErrnoException).code, "EPIPE");
    return true;
  });
  await lease.pipe.close();
  assert.equal(await lease.terminateAndWait(), true);
});

test("cancellation settles a read after stdout ends while the helper remains alive", async () => {
  const helper = fakeChild(5120);
  const launcher = new ElectronPackPreviewProcessLauncherV1(
    () => ({
      platform: "win32", executablePath: "C:\\app\\DemoCreator.exe",
      helperAppDirectory: "C:\\app\\helper", tempDirectory: "C:\\app\\temp", systemRoot: "C:\\Windows",
    }),
    (() => helper) as unknown as typeof import("node:child_process").spawn,
    async () => "C:\\app\\temp\\owned",
    async () => {},
    async () => {},
  );
  const lease = await launcher.launch({ binding, generation: 1, signal: new AbortController().signal });
  const controller = new AbortController();
  const read = lease.pipe.read(controller.signal);
  helper.stdout.end();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(helper.exitCode, null);
  assert.equal(helper.listenerCount("close"), 2);
  controller.abort();
  await assert.rejects(read, /helper stopped/);
  assert.equal(helper.listenerCount("close"), 1);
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

test("the compiled entry selects the app or the isolated helper", () => {
  const source = buildSync({
    entryPoints: ["src/main/index.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20.19",
    external: ["electron"],
    write: false,
  }).outputFiles[0]!.text;
  const appPath = path.join("C:", "demo", "resources", "app.asar");
  const failure = new Error("helper load failed");

  for (const { helper, packaged, fails } of [
    { helper: false, packaged: false, fails: false },
    { helper: true, packaged: false, fails: false },
    { helper: true, packaged: true, fails: false },
    { helper: true, packaged: true, fails: true },
  ]) {
    const loaded: string[] = [];
    const errors: unknown[][] = [];
    let quits = 0;
    const processStub = {
      argv: helper ? ["electron", packPreviewHelperSwitchV1] : ["electron"],
      exitCode: 0,
    };
    const app = {
      isPackaged: packaged,
      getAppPath: () => {
        assert.equal(helper, true);
        return appPath;
      },
      quit: () => { quits += 1; },
    };
    const expected = helper
      ? path.join(packaged ? `${appPath}.unpacked` : appPath, "dist", "main", "pack-preview-helper.js")
      : "./app.js";
    runInNewContext(source, {
      __filename: path.join(appPath, "dist", "main", "index.js"),
      process: processStub,
      console: { error: (...args: unknown[]) => errors.push(args) },
      require: (name: string) => {
        if (name === "electron") return { app };
        if (name === "node:path") return path;
        if (name === "node:module") {
          return {
            createRequire: () => (modulePath: string) => {
              loaded.push(modulePath);
              if (fails) throw failure;
            },
          };
        }
        throw new Error(`Unexpected module: ${name}`);
      },
    });
    assert.deepEqual(loaded, [expected]);
    assert.equal(quits, fails ? 1 : 0);
    assert.equal(processStub.exitCode, fails ? 1 : 0);
    assert.deepEqual(errors, fails ? [["Could not load the Pack preview helper:", failure]] : []);
  }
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
