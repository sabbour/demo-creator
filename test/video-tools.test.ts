import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { VideoToolsStore } from "../src/main/video-tools-store.js";
import { registerVideoToolsIpc } from "../src/main/video-tools-ipc.js";
import { videoToolsChannels, videoToolsDownloadUrl } from "../src/shared/video-tools.js";
import { inspectVideoTools, type VideoRunner } from "../src/main/video-context.js";
import { makeTestDirectory, makeVideoToolPathHelper } from "./helpers.js";

async function fixture() {
  const directory = await makeTestDirectory();
  const tools = path.join(directory.path, "Selected Decoder Folder"); await mkdir(tools);
  for (const name of ["ffmpeg.exe", "ffprobe.exe"]) await writeFile(path.join(tools, name), `fixture ${name}`);
  const calls: string[] = [];
  const runner: VideoRunner = async (exe, args, options) => {
    calls.push(exe); assert.deepEqual(args, ["-version"]);
    assert.equal(options.timeoutMs, 30000); assert.equal(options.maxBytes, 16384);
    return Buffer.from(`${path.basename(exe, ".exe")} version test-build Copyright fixture\n`);
  };
  const profile = path.join(directory.path, "profile");
  const pathHelper = makeVideoToolPathHelper({ localAppDataPath: path.join(directory.path, "Local AppData") });
  return { directory, tools, profile, calls, runner, pathHelper, store: new VideoToolsStore(profile, runner, pathHelper) };
}

async function createWinGetBuild(localAppDataPath: string, build: string): Promise<string> {
  const bin = path.win32.join(localAppDataPath, "Microsoft", "WinGet", "Packages",
    "Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe", build, "bin");
  await mkdir(bin, { recursive: true });
  for (const name of ["ffmpeg.exe", "ffprobe.exe"]) await writeFile(path.join(bin, name), `fixture ${name}`);
  return path.join(bin, "ffmpeg.exe");
}

test("no setup is fail-closed; detection never executes or implicitly selects PATH candidates", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.store.status()).state, "not-set-up");
    const detected = await f.store.detect({ PATH: f.tools });
    assert.deepEqual(detected.candidates.map((candidate) => candidate.discoveredPath), [path.join(f.tools, "ffmpeg.exe")]);
    assert.equal(f.calls.length, 0);
    await assert.rejects(f.store.requireReady(), /not Ready/);
    assert.equal(f.calls.length, 0);
  } finally { await f.directory.cleanup(); }
});

test("automatic detection can find a WinGet build installed later in the same process", async () => {
  const f = await fixture();
  const build = "ffmpeg-7.1.1-full_build";
  const localAppDataPath = path.join(f.directory.path, "Local AppData");
  const packageBuilds: string[] = [];
  const pathHelper = makeVideoToolPathHelper({ localAppDataPath, packageBuilds });
  const store = new VideoToolsStore(f.profile, f.runner, pathHelper);
  const originalPath = process.env.PATH;
  try {
    process.env.PATH = "";
    const optedIn = await store.useAutomatic({});
    assert.equal(optedIn.state, "not-found");
    assert.equal(optedIn.mode, "automatic");
    assert.equal(f.calls.length, 0);

    const installedPath = await createWinGetBuild(localAppDataPath, build);
    packageBuilds.push(build);
    const ready = await store.recheck();
    assert.equal(ready.state, "ready");
    assert.equal(ready.mode, "automatic");
    assert.equal(ready.configuredPath, installedPath);
    assert.equal(ready.discoveredPath, installedPath);
    assert.deepEqual(f.calls, [installedPath, path.join(path.dirname(installedPath), "ffprobe.exe")]);
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    await f.directory.cleanup();
  }
});

test("bounded and incomplete discovery never chooses or executes a visible result", async () => {
  const f = await fixture();
  const localAppDataPath = path.join(f.directory.path, "Local AppData");
  const packageBuilds = Array.from({ length: 101 }, (_, index) => `ffmpeg-build-${index}`);
  let openCount = 0;
  const helperOptions = {
    localAppDataPath, packageBuilds, packagesComplete: true,
    onOpen: () => { openCount++; }
  };
  const pathHelper = makeVideoToolPathHelper(helperOptions);
  const store = new VideoToolsStore(f.profile, f.runner, pathHelper);
  try {
    const overCapacity = await store.detect({ PATH: "" });
    assert.equal(overCapacity.complete, false);
    assert.ok(overCapacity.issues.some((issue) => issue.code === "capacity-exceeded"));
    assert.equal(openCount, 0);
    assert.equal(f.calls.length, 0);

    helperOptions.packagesComplete = false;
    helperOptions.packageBuilds = ["ffmpeg-known-build"];
    const incomplete = await store.detect({ PATH: "" });
    assert.equal(incomplete.complete, false);
    assert.ok(incomplete.issues.some((issue) => issue.code === "incomplete-enumeration"));
    assert.equal(openCount, 0);
    assert.equal(f.calls.length, 0);
  } finally { await f.directory.cleanup(); }
});

test("a failed automatic save retains the manual pin and a successful recheck restores use", async () => {
  const f = await fixture();
  const build = "ffmpeg-7.1.1-full_build";
  const localAppDataPath = path.join(f.directory.path, "Local AppData");
  const packageBuilds = [build];
  const pathHelper = makeVideoToolPathHelper({ localAppDataPath, packageBuilds });
  const store = new VideoToolsStore(f.profile, f.runner, pathHelper);
  const originalPath = process.env.PATH;
  const settingsPath = path.join(f.profile, "app-settings.json");
  const backupPath = path.join(f.profile, "saved-manual.json");
  try {
    process.env.PATH = "";
    await store.select(path.join(f.tools, "ffmpeg.exe"));
    const installedPath = await createWinGetBuild(localAppDataPath, build);
    await rename(settingsPath, backupPath);
    await mkdir(settingsPath);

    const candidates = await store.useAutomatic({});
    assert.equal(candidates.mode, "manual");
    assert.equal(candidates.state, "ready");
    assert.equal(candidates.candidates.length, 1);
    const stillReady = await store.requireReady();
    assert.equal(stillReady.directory, f.tools);
    await stillReady.guard.close();
    const failedSave = await store.useAutomatic({
      candidateId: candidates.candidates[0]!.candidateId,
      generation: candidates.generation,
      replace: true
    });
    assert.equal(failedSave.state, "failed");
    assert.equal(failedSave.mode, "manual");
    assert.equal(failedSave.configuredPath, path.join(f.tools, "ffmpeg.exe"));
    assert.equal(failedSave.attemptPath, installedPath);
    await assert.rejects(store.requireReady(), /not Ready/);

    await rm(settingsPath, { recursive: true, force: true });
    await rename(backupPath, settingsPath);
    const recovered = await store.recheck();
    assert.equal(recovered.state, "ready");
    assert.equal(recovered.mode, "manual");
    assert.equal(recovered.configuredPath, path.join(f.tools, "ffmpeg.exe"));
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    await f.directory.cleanup();
  }
});

test("schema 1 settings are read without a write until the user checks them", async () => {
  const f = await fixture();
  try {
    const selected = await f.store.select(path.join(f.tools, "ffmpeg.exe"));
    const raw = JSON.stringify({
      schemaVersion: 1, configuredPath: selected.configuredPath, files: selected.files
    }, null, 4) + "\n";
    const settingsPath = path.join(f.profile, "video-tools.json");
    await rm(path.join(f.profile, "app-settings.json"));
    await writeFile(settingsPath, raw);
    f.calls.length = 0;
    const reopened = new VideoToolsStore(f.profile, f.runner, f.pathHelper);
    assert.equal((await reopened.status()).state, "needs-check");
    assert.equal(f.calls.length, 0);
    assert.equal(await readFile(settingsPath, "utf8"), raw);
    const migrated = JSON.parse(await readFile(path.join(f.profile, "app-settings.json"), "utf8"));
    assert.equal(migrated.videoTools.schemaVersion, 1);
    assert.equal(migrated.videoTools.configuredPath, selected.configuredPath);
    assert.equal((await reopened.recheck()).state, "ready");
    assert.equal(f.calls.length, 2);
    assert.equal(await readFile(settingsPath, "utf8"), raw);
  } finally { await f.directory.cleanup(); }
});

test("explicit selection verifies both versions and exact hashes, persists across restart, works without a tool-folder manifest", async () => {
  const f = await fixture();
  try {
    const selected = await f.store.select(`"${path.join(f.tools, "ffmpeg.exe")}"`);
    assert.equal(selected.state, "ready"); assert.equal(selected.files.length, 2);
    const expectedHash = createHash("sha256").update(await readFile(path.join(f.tools, "ffmpeg.exe"))).digest("hex");
    assert.equal(selected.files[0]!.sha256, expectedHash);
    const reopened = new VideoToolsStore(f.profile, f.runner, f.pathHelper);
    assert.equal((await reopened.status()).state, "needs-check");
    assert.equal(f.calls.length, 2);
    assert.equal((await reopened.recheck()).state, "ready");
    const ready = await reopened.requireReady();
    assert.equal(ready.directory, f.tools);
    assert.equal(ready.manifest.distributionApproved, false);
    assert.match(ready.manifest.provenance, /not distributed/);
    await ready.guard.close();
    assert.deepEqual((await inspectVideoTools(ready.directory, true, () => {}, ready.manifest)).files, selected.files);
    const stored = JSON.parse(await readFile(path.join(f.profile, "app-settings.json"), "utf8"));
    assert.equal(stored.videoTools.files[0].sha256, expectedHash);
    assert.deepEqual((await readdir(f.profile)), ["app-settings.json"]);
    assert.equal((await reopened.select("")).state, "not-set-up");
    assert.equal((await new VideoToolsStore(f.profile, f.runner).status()).state, "not-set-up");
  } finally { await f.directory.cleanup(); }
});

test("Check again retries a failed settings read and verifies the saved decoder pair", async t => {
  const f = await fixture();
  const originalReadFile = fs.promises.readFile;
  try {
    const selected = await f.store.select(path.join(f.tools, "ffmpeg.exe"));
    const settingsPath = path.join(f.profile, "app-settings.json");
    const original = await readFile(settingsPath, "utf8");
    f.calls.length = 0;
    let fail = true;
    t.mock.method(fs.promises, "readFile", (async (...args: Parameters<typeof originalReadFile>) => {
      if (fail && args[0] === settingsPath) throw Object.assign(new Error("Read failed"), { code: "EIO" });
      return originalReadFile(...args);
    }) as typeof originalReadFile);
    syncBuiltinESMExports();
    const reopened = new VideoToolsStore(f.profile, f.runner, f.pathHelper);
    assert.equal((await reopened.status()).state, "failed");
    assert.equal((await reopened.recheck()).state, "failed");
    assert.deepEqual(f.calls, []);
    fail = false;
    const recovered = await reopened.recheck();
    assert.equal(recovered.state, "ready");
    assert.equal(recovered.mode, "manual");
    assert.equal(recovered.configuredPath, selected.configuredPath);
    assert.deepEqual(recovered.files, selected.files);
    assert.deepEqual(f.calls, [path.join(f.tools, "ffmpeg.exe"), path.join(f.tools, "ffprobe.exe")]);
    assert.equal((await reopened.status()).state, "ready");
    assert.equal(await readFile(settingsPath, "utf8"), original);
    const ready = await reopened.requireReady();
    await ready.guard.close();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await f.directory.cleanup();
  }
});

test("replacement is blocked before execution; author must explicitly verify the new bytes", async () => {
  const f = await fixture();
  try {
    await f.store.select(path.join(f.tools, "ffmpeg.exe")); f.calls.length = 0;
    await writeFile(path.join(f.tools, "ffmpeg.exe"), "different replacement");
    assert.equal((await f.store.status()).state, "ready");
    await assert.rejects(f.store.requireReady(), /decoder changed/);
    assert.equal((await f.store.status()).state, "failed");
    assert.equal(f.calls.length, 0);
    assert.equal((await f.store.select(path.join(f.tools, "ffmpeg.exe"))).state, "ready");
    assert.equal(f.calls.length, 2);
  } finally { await f.directory.cleanup(); }
});

test("a stale automatic choice does not revoke a ready manual pin", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.store.select(path.join(f.tools, "ffmpeg.exe"))).state, "ready");
    const stale = await f.store.useAutomatic({ candidateId: "stale", generation: 99 });
    assert.equal(stale.state, "failed");
    assert.match(stale.reason, /invalid or stale/);
    assert.equal((await f.store.status()).state, "ready");
    const ready = await f.store.requireReady();
    assert.equal(ready.directory, f.tools);
    await ready.guard.close();
  } finally { await f.directory.cleanup(); }
});

test("invalid paths, missing adjacent probe, wrong version, changed bytes and timeout fail with a recoverable reason", async () => {
  const f = await fixture();
  try {
    for (const input of ["relative\\ffmpeg.exe", "\\\\server\\ffmpeg.exe", path.join(f.tools, "other.exe"), '"unmatched']) {
      assert.equal((await f.store.select(input)).state, "failed");
    }
    assert.equal(f.calls.length, 0);
    const missing = path.join(f.directory.path, "missing"); await mkdir(missing);
    await writeFile(path.join(missing, "ffmpeg.exe"), "fixture");
    assert.equal((await f.store.select(path.join(missing, "ffmpeg.exe"))).state, "failed");
    const wrong = new VideoToolsStore(f.profile, async () => Buffer.from("another tool"), f.pathHelper);
    assert.match((await wrong.select(path.join(f.tools, "ffmpeg.exe"))).reason, /valid version/);
    const timeout = new VideoToolsStore(f.profile, async () => { throw new Error("Local video processing timed out."); }, f.pathHelper);
    assert.match((await timeout.select(path.join(f.tools, "ffmpeg.exe"))).reason, /timed out/);
    const firstRunnerCalls: string[] = [];
    const race = new VideoToolsStore(f.profile, async (exe) => {
      firstRunnerCalls.push(exe);
      if (exe.toLowerCase().endsWith("ffmpeg.exe")) {
        await writeFile(path.join(f.tools, "ffprobe.exe"), "changed by ffmpeg");
      }
      return Buffer.from(`${path.basename(exe, ".exe")} version fixture`);
    }, f.pathHelper);
    assert.match((await race.select(path.join(f.tools, "ffmpeg.exe"))).reason, /changed before FFprobe started/);
    assert.deepEqual(firstRunnerCalls, [path.join(f.tools, "ffmpeg.exe")]);

    await writeFile(path.join(f.tools, "ffprobe.exe"), "fixture ffprobe.exe");
    const secondRunnerCalls: string[] = [];
    const secondRace = new VideoToolsStore(f.profile, async (exe) => {
      secondRunnerCalls.push(exe);
      if (exe.toLowerCase().endsWith("ffprobe.exe")) {
        await writeFile(path.join(f.tools, "ffmpeg.exe"), "changed by ffprobe");
      }
      return Buffer.from(`${path.basename(exe, ".exe")} version fixture`);
    }, f.pathHelper);
    const secondResult = await secondRace.select(path.join(f.tools, "ffmpeg.exe"));
    assert.equal(secondResult.state, "failed");
    assert.match(secondResult.reason, /changed/);
    assert.deepEqual(secondRunnerCalls, [path.join(f.tools, "ffmpeg.exe"), path.join(f.tools, "ffprobe.exe")]);
    assert.equal(secondResult.configuredPath, null);
  } finally { await f.directory.cleanup(); }
});

test("verification closes held pair guards when a version runner fails", async () => {
  const f = await fixture();
  let opened = 0, closed = 0;
  const pathHelper = makeVideoToolPathHelper({
    localAppDataPath: path.join(f.directory.path, "Local AppData"),
    onOpen: () => { opened++; },
    onClose: () => { closed++; }
  });
  const store = new VideoToolsStore(f.profile, async () => { throw new Error("runner failed"); }, pathHelper);
  try {
    assert.equal((await store.select(path.join(f.tools, "ffmpeg.exe"))).state, "failed");
    assert.equal(opened, 1);
    assert.equal(closed, 1);
  } finally { await f.directory.cleanup(); }
});

test("guided browser download is disclosed, never fetches a binary, and stays blocked until explicit verification", async () => {
  const f = await fixture();
  try {
    assert.equal(f.store.beginGuidedDownload().state, "downloading");
    assert.match((await f.store.status()).reason, /cannot track/);
    await assert.rejects(f.store.requireReady(), /not Ready/);
    assert.equal(f.calls.length, 0);
    assert.equal((await f.store.select(path.join(f.tools, "ffmpeg.exe"))).state, "ready");
  } finally { await f.directory.cleanup(); }
});

test("mismatched builds and corrupt persisted configuration stay blocked without automatic fallback", async () => {
  const f = await fixture();
  try {
    const mismatch = new VideoToolsStore(f.profile, async (exe) => Buffer.from(
      `${path.basename(exe, ".exe")} version ${exe.endsWith("ffprobe.exe") ? "build-b" : "build-a"}`), f.pathHelper);
    assert.match((await mismatch.select(path.join(f.tools, "ffmpeg.exe"))).reason, /same build/);
    await mkdir(f.profile, { recursive: true });
    await writeFile(path.join(f.profile, "video-tools.json"), "{not valid");
    const reopened = new VideoToolsStore(f.profile, f.runner, f.pathHelper);
    assert.equal((await reopened.status()).state, "failed");
    await assert.rejects(reopened.requireReady(), /not Ready/);
    assert.equal(f.calls.length, 0);
    assert.equal((await reopened.select(path.join(f.tools, "ffmpeg.exe"))).state, "ready");
  } finally { await f.directory.cleanup(); }
});

test("a second selection cannot race an in-flight verification", async () => {
  const f = await fixture();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const store = new VideoToolsStore(f.profile, async (exe, args, options) => {
    await hold; return f.runner(exe, args, options);
  }, f.pathHelper);
  try {
    const first = store.select(path.join(f.tools, "ffmpeg.exe"));
    await assert.rejects(store.select(""), /check is active/);
    await assert.rejects(store.requireReady(), /check is active/);
    assert.throws(() => store.beginGuidedDownload(), /check is active/);
    release();
    assert.equal((await first).state, "ready");
  } finally { release(); await f.directory.cleanup(); }
});

test("decoder IPC rejects untrusted callers and bad paths; download link and browse are main-owned with fake external effects", async () => {
  const f = await fixture();
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const opened: string[] = []; let browses = 0;
  const trusted = { trusted: true };
  registerVideoToolsIpc((channel, handler) => handlers.set(channel, handler), (event) => {
    if (event !== trusted) throw new Error("Untrusted window");
  }, f.store, async () => { browses++; return path.join(f.tools, "ffmpeg.exe"); },
  async (url) => { opened.push(url); });
  try {
    for (const handler of handlers.values()) await assert.rejects(async () => handler({}), /Untrusted/);
    assert.equal(browses, 0); assert.deepEqual(opened, []); assert.deepEqual(f.calls, []);
    assert.throws(() => handlers.get(videoToolsChannels.select)!(trusted, 42), /full local/);
    assert.equal(await handlers.get(videoToolsChannels.browse)!(trusted), path.join(f.tools, "ffmpeg.exe"));
    assert.equal(browses, 1);
    const guided = await handlers.get(videoToolsChannels.guide)!(trusted) as { state: string };
    assert.equal(guided.state, "downloading"); assert.deepEqual(opened, [videoToolsDownloadUrl]);
    assert.equal(f.calls.length, 0);
  } finally { await f.directory.cleanup(); }
});

test("automatic IPC rejects untrusted, extra, malformed, and stale choices before helper access", async () => {
  const f = await fixture();
  let openCount = 0;
  const pathHelper = makeVideoToolPathHelper({
    localAppDataPath: path.join(f.directory.path, "Local AppData"),
    onOpen: () => { openCount++; }
  });
  const store = new VideoToolsStore(f.profile, f.runner, pathHelper);
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const trusted = { trusted: true };
  registerVideoToolsIpc((channel, handler) => handlers.set(channel, handler), (event) => {
    if (event !== trusted) throw new Error("Untrusted window");
  }, store, async () => null, async () => {});
  const automatic = handlers.get(videoToolsChannels.automatic)!;
  try {
    assert.throws(() => automatic({}, {}), /Untrusted/);
    assert.throws(() => automatic(trusted, {}, {}), /one request payload/);
    assert.throws(() => automatic(trusted, { path: "C:\\tools\\ffmpeg.exe" }), /does not accept a path/);
    assert.throws(() => automatic(trusted, { replace: false }), /Clear the request or choose a candidate/);
    const stale = await automatic(trusted, { candidateId: "stale", generation: 99 }) as {
      state: string; reason: string;
    };
    assert.equal(stale.state, "failed");
    assert.match(stale.reason, /invalid or stale/);
    assert.equal(openCount, 0);
    assert.equal(f.calls.length, 0);
  } finally { await f.directory.cleanup(); }
});

test("Windows package inputs do not include external decoders; build copies the external-tool notice only", async () => {
  const packageConfig = JSON.parse(await readFile(path.join(process.cwd(), "package.json"), "utf8"));
  assert.deepEqual(packageConfig.build.files, ["dist/**/*", "package.json"]);
  assert.ok(packageConfig.build.extraResources.some((resource: { from: string; to: string }) =>
    resource.from === "resources/agent-runtime" && resource.to === "agent-runtime"));
  assert.ok(packageConfig.build.extraResources.some((resource: { from: string; to: string }) =>
    resource.from === "resources/icon.png" && resource.to === "icon.png"));
  assert.deepEqual(packageConfig.build.extraResources.filter((resource: { from: string }) =>
    resource.from.startsWith("resources/")), [{
    from: "resources/agent-runtime",
    to: "agent-runtime",
  }, {
    from: "resources/icon.png",
    to: "icon.png",
  }]);
  assert.ok(packageConfig.build.asarUnpack.includes("dist/native/video-tools-paths.node"));
  assert.ok(packageConfig.devDependencies["node-gyp"]);
  const build = await readFile(path.join(process.cwd(), "scripts", "build.mjs"), "utf8");
  assert.match(build, /cp\("THIRD_PARTY_NOTICES\.md", "dist\/THIRD_PARTY_NOTICES\.md"\)/);
  assert.match(build, /node-gyp\.js/);
  assert.match(build, /nativeRoot, "build", "Release", "video-tools-paths\.node"/);
  assert.doesNotMatch(JSON.stringify(packageConfig.build.extraResources), /ffmpeg|ffprobe/iu);
  assert.doesNotMatch(build, /stage-video-tools|ffmpeg\.exe|ffprobe\.exe/);
  const notices = await readFile(path.join(process.cwd(), "THIRD_PARTY_NOTICES.md"), "utf8");
  assert.match(notices, /does not\s+bundle, download, install, or redistribute/);
});

test("native alias validation accepts only the relative symlink flag", async () => {
  const source = await readFile(path.join(process.cwd(), "native", "video-tools-paths", "src", "addon.cc"), "utf8");
  assert.match(source, /constexpr ULONG kSymlinkFlagRelative = 1;/);
  assert.match(source, /\(flags & ~kSymlinkFlagRelative\) != 0/);
  assert.match(source, /flags & kSymlinkFlagRelative\) return NormalizeRelativeTarget/);
});
