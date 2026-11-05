import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { VideoToolsStore } from "../src/main/video-tools-store.js";
import { registerVideoToolsIpc } from "../src/main/video-tools-ipc.js";
import { videoToolsChannels, videoToolsDownloadUrl } from "../src/shared/video-tools.js";
import { inspectVideoTools, type VideoRunner } from "../src/main/video-context.js";
import { makeTestDirectory } from "./helpers.js";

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
  return { directory, tools, profile, calls, runner, store: new VideoToolsStore(profile, runner) };
}

test("no setup is fail-closed; detection never executes or implicitly selects PATH candidates", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.store.status()).state, "not-set-up");
    const detected = await f.store.detect({ PATH: f.tools });
    assert.deepEqual(detected, [path.join(f.tools, "ffmpeg.exe")]);
    assert.equal(f.calls.length, 0);
    await assert.rejects(f.store.requireReady(), /not Ready/);
    assert.equal(f.calls.length, 0);
  } finally { await f.directory.cleanup(); }
});

test("explicit selection verifies both versions and exact hashes, persists across restart, works without a tool-folder manifest", async () => {
  const f = await fixture();
  try {
    const selected = await f.store.select(`"${path.join(f.tools, "ffmpeg.exe")}"`);
    assert.equal(selected.state, "ready"); assert.equal(selected.files.length, 2);
    const expectedHash = createHash("sha256").update(await readFile(path.join(f.tools, "ffmpeg.exe"))).digest("hex");
    assert.equal(selected.files[0]!.sha256, expectedHash);
    const reopened = new VideoToolsStore(f.profile, f.runner);
    assert.equal((await reopened.status()).state, "ready");
    const ready = await reopened.requireReady();
    assert.equal(ready.directory, f.tools);
    assert.equal(ready.manifest.distributionApproved, false);
    assert.match(ready.manifest.provenance, /not distributed/);
    assert.deepEqual((await inspectVideoTools(ready.directory, true, () => {}, ready.manifest)).files, selected.files);
    const stored = JSON.parse(await readFile(path.join(f.profile, "video-tools.json"), "utf8"));
    assert.equal(stored.files[0].sha256, expectedHash);
    assert.deepEqual((await readdir(f.profile)), ["video-tools.json"]);
    assert.equal((await reopened.select("")).state, "not-set-up");
    assert.equal((await new VideoToolsStore(f.profile, f.runner).status()).state, "not-set-up");
  } finally { await f.directory.cleanup(); }
});

test("replacement is blocked before execution; author must explicitly verify the new bytes", async () => {
  const f = await fixture();
  try {
    await f.store.select(path.join(f.tools, "ffmpeg.exe")); f.calls.length = 0;
    await writeFile(path.join(f.tools, "ffmpeg.exe"), "different replacement");
    assert.equal((await f.store.status()).state, "failed");
    await assert.rejects(f.store.requireReady(), /changed since selection/);
    assert.equal(f.calls.length, 0);
    assert.equal((await f.store.select(path.join(f.tools, "ffmpeg.exe"))).state, "ready");
    assert.equal(f.calls.length, 2);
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
    const wrong = new VideoToolsStore(f.profile, async () => Buffer.from("another tool"));
    assert.match((await wrong.select(path.join(f.tools, "ffmpeg.exe"))).reason, /valid version/);
    const timeout = new VideoToolsStore(f.profile, async () => { throw new Error("Local video processing timed out."); });
    assert.match((await timeout.select(path.join(f.tools, "ffmpeg.exe"))).reason, /timed out/);
    const race = new VideoToolsStore(f.profile, async (exe) => {
      await writeFile(exe, "changed while probing");
      return Buffer.from(`${path.basename(exe, ".exe")} version fixture`);
    });
    assert.match((await race.select(path.join(f.tools, "ffmpeg.exe"))).reason, /changed during verification/);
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
      `${path.basename(exe, ".exe")} version ${exe.endsWith("ffprobe.exe") ? "build-b" : "build-a"}`));
    assert.match((await mismatch.select(path.join(f.tools, "ffmpeg.exe"))).reason, /same build/);
    await mkdir(f.profile, { recursive: true });
    await writeFile(path.join(f.profile, "video-tools.json"), "{not valid");
    const reopened = new VideoToolsStore(f.profile, f.runner);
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
  });
  try {
    const first = store.select(path.join(f.tools, "ffmpeg.exe"));
    await assert.rejects(store.select(""), /verification to finish/);
    await assert.rejects(store.requireReady(), /verification to finish/);
    assert.throws(() => store.beginGuidedDownload(), /verification to finish/);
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

test("Windows package inputs do not include external decoders; build copies the external-tool notice only", async () => {
  const packageConfig = JSON.parse(await readFile(path.join(process.cwd(), "package.json"), "utf8"));
  assert.deepEqual(packageConfig.build.files, ["dist/**/*", "package.json"]);
  assert.equal(packageConfig.build.extraResources, undefined);
  const build = await readFile(path.join(process.cwd(), "scripts", "build.mjs"), "utf8");
  assert.match(build, /cp\("THIRD_PARTY_NOTICES\.md", "dist\/THIRD_PARTY_NOTICES\.md"\)/);
  assert.doesNotMatch(build, /stage-video-tools|ffmpeg\.exe|ffprobe\.exe/);
  const notices = await readFile(path.join(process.cwd(), "THIRD_PARTY_NOTICES.md"), "utf8");
  assert.match(notices, /does not\s+bundle, download, install, or redistribute/);
});
