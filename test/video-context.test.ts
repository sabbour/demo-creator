import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { Resvg } from "@resvg/resvg-js";
import { addOcrChangeSignals, alignVideoTimes, classifyVideoAudio, configureAuthorVideoTools, extractLocalVideoEvidence, extractRetainedVideoEvidence, findVideoChanges, inspectVideoTools, parseVideoFrameTimes, parseVideoMetadata,
  parseVideoOcr, runVideoProcess, selectAdaptiveTimes, videoLimits, videoSampleTimes,
  type LocalVideoSettings, type VideoRunner, type VideoToolManifest } from "../src/main/video-context.js";
import { ProjectStore } from "../src/main/project-store.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="white"/><text x="20" y="80">ALPHA</text></svg>').render().asPng();
const metadata = (audio = false) => Buffer.from(JSON.stringify({
  format: { duration: "12" }, streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 360, avg_frame_rate: "30/1" },
    ...(audio ? [{ codec_type: "audio", channels: 2, sample_rate: "48000" }] : [])]
}));
function syntheticScan(): Buffer {
  const pixels = 320 * 180;
  const scan = Buffer.alloc(pixels * 48, 30);
  for (let frame = 11; frame < 48; frame++) {
    for (let y = 40; y < 48; y++) for (let x = 70; x < 90; x++) scan[frame * pixels + y * 320 + x] = 220;
  }
  return scan;
}
async function fixture() {
  const directory = await makeTestDirectory();
  const tools = path.join(directory.path, "tools"); await mkdir(tools);
  const files: VideoToolManifest["files"] = [];
  for (const name of ["ffmpeg.exe", "ffprobe.exe"] as const) {
    const bytes = Buffer.from(`synthetic ${name}`);
    await writeFile(path.join(tools, name), bytes);
    files.push({ name, sha256: sha(bytes), byteLength: bytes.length, version: "fixture-1" });
  }
  const manifest: VideoToolManifest = {
    schemaVersion: 1, distributionApproved: false, provenance: "synthetic fixture", license: "fixture", files
  };
  await writeFile(path.join(tools, "manifest.json"), JSON.stringify(manifest));
  const source = path.join(directory.path, "source.mp4"), bytes = Buffer.alloc(24);
  bytes.write("ftyp", 4); bytes.write("isom", 8);
  await writeFile(source, bytes);
  const options: LocalVideoSettings = { sourceSha256: sha(bytes), toolDirectory: tools,
    verifiedToolManifest: manifest, videoToolGuard: { check: async () => {}, close: async () => {} },
    workDirectory: path.join(directory.path, "work"), outputDirectory: path.join(directory.path, "output"),
    packaged: false, binding: { resourceId: "video-1", projectPath: "fixture.demo", projectVersion: "v1" },
    assertCurrent: async () => {} };
  const calls: string[][] = [];
  const runner: VideoRunner = async (exe, args, settings) => {
    settings.checkCancelled(); calls.push([exe, ...args]);
    if (path.basename(exe) === "ffprobe.exe") {
      if (args.includes("frame=best_effort_timestamp_time")) return Buffer.from(Array.from({ length: 480 }, (_, index) => String(index / 40)).join("\n"));
      return metadata(true);
    }
    if (args.includes("rawvideo")) return syntheticScan();
    if (args.includes("f32le")) return Buffer.alloc(800);
    if (path.basename(exe) === "powershell.exe") return Buffer.from(JSON.stringify({
      width: 320, height: 180, words: [{ text: "ALPHA", box: { x: 0.1, y: 0.2, width: 0.2, height: 0.1 }, confidence: null }]
    }));
    return png;
  };
  return { directory, tools, source, options, calls, runner };
}

test("probe rejects corrupt input and excessive duration, codecs, pixels, audio streams", () => {
  assert.equal(parseVideoMetadata(metadata(true)).audioChannels, 2);
  assert.equal(videoSampleTimes(12).length, 8);
  assert.equal(videoSampleTimes(12).at(-1), 11.9);
  for (const duration of [0, -1, NaN, Infinity, 61]) assert.throws(() => videoSampleTimes(duration), /60 seconds/);
  assert.throws(() => parseVideoMetadata(Buffer.from("invalid")));
  for (const mutation of [
    (value: any) => { value.streams[0].width = 99999; },
    (value: any) => { value.streams[0].codec_name = "png"; },
    (value: any) => { value.streams.push({ codec_type: "audio", channels: 99 }); }
  ]) {
    const value = JSON.parse(metadata().toString()); mutation(value);
    assert.throws(() => parseVideoMetadata(Buffer.from(JSON.stringify(value))), /Unsupported/);
  }
});

test("adaptive selection finds subtle state changes with before/change/after; uniform comparison has equal budget", () => {
  const candidates = findVideoChanges(syntheticScan(), 12);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]!.timestampSeconds, 2.75);
  assert.equal(findVideoChanges(syntheticScan(), 12, 0.05)[0]!.timestampSeconds, 2.8);
  assert.ok(candidates[0]!.changedFraction < 0.005);
  const times = selectAdaptiveTimes(candidates, 12);
  assert.equal(times.length, videoSampleTimes(12).length);
  assert.ok(times.includes(2.5) && times.includes(2.75) && times.includes(3));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.equal(new Set(times).size, times.length);
  assert.equal(findVideoChanges(Buffer.alloc(320 * 180 * 10), 3).length, 0);
  assert.throws(() => findVideoChanges(Buffer.alloc(100), 3), /Invalid/);
  const pointer = Buffer.alloc(320 * 180 * 2);
  pointer[320 * 180 + 500] = 255;
  assert.equal(findVideoChanges(pointer, 1).length, 0);
});

test("audio classifies full-channel digital zero and never calls activity a transcript or confirmed speech", () => {
  assert.equal(classifyVideoAudio(Buffer.alloc(0), 0).status, "absent");
  assert.equal(classifyVideoAudio(Buffer.alloc(800), 2).status, "silent");
  const audible = Buffer.alloc(48000 * 2 * 4);
  for (let index = 0; index < 48000; index++) audible.writeFloatLE(0.3 * Math.sin(index * 2 * Math.PI * 200 / 48000), (index * 2 + 1) * 4);
  const result = classifyVideoAudio(audible, 2);
  assert.equal(result.status, "unclear"); assert.ok(result.peak! > 0.2);
  assert.ok(result.candidateSpeechIntervals.length > 0);
  assert.match(result.limitations[0]!, /not a speech detector or transcript/);
  const near = Buffer.alloc(16); near.writeFloatLE(0.000001, 12);
  assert.equal(classifyVideoAudio(near, 2).status, "near-silent");
  assert.throws(() => classifyVideoAudio(Buffer.alloc(3), 2), /incomplete/);
  const invalid = Buffer.alloc(8); invalid.writeFloatLE(NaN);
  assert.throws(() => classifyVideoAudio(invalid, 2), /Invalid/);
});

test("fixed tool integrity and missing author configuration fail closed without PATH lookup", async () => {
  const f = await fixture();
  try {
    assert.equal((await inspectVideoTools(f.tools, false)).files.length, 2);
    await assert.rejects(inspectVideoTools(f.tools, true), /not Ready/);
    await writeFile(path.join(f.tools, "ffmpeg.exe"), "changed");
    await assert.rejects(inspectVideoTools(f.tools, false), /size\/hash/);
    await assert.rejects(inspectVideoTools("ffmpeg", false), /absolute/);
  } finally { await f.directory.cleanup(); }
});

test("local evidence preserves binding, ordered frames/crops/OCR and equal baseline; cleans intermediate bytes", async () => {
  const f = await fixture();
  try {
    const result = await extractLocalVideoEvidence(f.source, f.options, f.runner);
    assert.equal(result.sourceSha256, f.options.sourceSha256);
    assert.equal(result.processing.localOnly, true);
    assert.equal(result.frames.length, 16);
    assert.deepEqual(result.comparison.adaptiveTimestamps, alignVideoTimes(selectAdaptiveTimes(findVideoChanges(syntheticScan(), 12), 12),
      Array.from({ length: 480 }, (_, index) => index / 40)));
    const change = result.frames.find((frame) => frame.method === "adaptive" && frame.timestampSeconds === 2.75)!;
    assert.equal(change.ocr[0]!.text, "ALPHA"); assert.equal(change.ocr[0]!.confidence, null);
    assert.equal(change.crop!.parentId, change.id);
    assert.equal(sha(await readFile(path.join(f.options.outputDirectory, change.file))), change.sha256);
    assert.equal(result.audio.status, "silent");
    assert.deepEqual(await readdir(f.options.workDirectory), []);
    assert.ok(f.calls.every((call) => path.isAbsolute(call[0]!)));
    assert.ok(f.calls.filter((call) => call[0]!.endsWith("ffmpeg.exe")).every((call) => call.includes("-protocol_whitelist")));
    assert.ok(f.calls.filter((call) => call.includes("-ss")).every((call) => call.includes("-seek_timestamp")));
    const saved = JSON.parse(await readFile(path.join(f.options.outputDirectory, "evidence.json"), "utf8"));
    assert.equal(saved.settingsHash, result.settingsHash);
    const again = await extractLocalVideoEvidence(f.source, { ...f.options, outputDirectory: path.join(f.directory.path, "again") }, f.runner);
    assert.deepEqual(again.frames.map((frame) => frame.id), result.frames.map((frame) => frame.id));
  } finally { await f.directory.cleanup(); }
});

test("hash/version races, cancellation and unavailable OCR remove all intermediate evidence", async () => {
  for (const failure of ["source", "version", "cancel", "ocr", "corrupt"] as const) {
    const f = await fixture(); let checks = 0;
    const options = { ...f.options, assertCurrent: async () => {
      if (++checks > 1 && failure === "source") await writeFile(f.source, "changed");
      if (checks > 1 && failure === "version") throw new Error("project changed");
    } };
    const runner: VideoRunner = async (exe, args, settings) => {
      if (failure === "cancel") throw new Error("cancelled");
      if (failure === "ocr" && exe.endsWith("powershell.exe")) throw new Error("OCR unavailable");
      if (failure === "corrupt" && exe.endsWith("ffprobe.exe")) return Buffer.from("{}");
      return f.runner(exe, args, settings);
    };
    try {
      await assert.rejects(extractLocalVideoEvidence(f.source, options, runner), /changed|cancelled|OCR unavailable|60 seconds/);
      assert.deepEqual(await readdir(options.workDirectory), []);
      await assert.rejects(readFile(path.join(options.outputDirectory, "evidence.json")));
    } finally { await f.directory.cleanup(); }
  }
});

test("OCR observations require normalized boxes and explicitly unavailable confidence", () => {
  const valid = { width: 320, height: 180, words: [{ text: "known", box: { x: 0, y: 0, width: 1, height: 0.1 }, confidence: null }] };
  assert.equal(parseVideoOcr(Buffer.from(JSON.stringify(valid))).words[0]!.text, "known");
  valid.words[0]!.box.x = 2;
  assert.throws(() => parseVideoOcr(Buffer.from(JSON.stringify(valid))), /Invalid/);
});

test("frame clocks bind timestamps to actual low-fps source frames, including a final frame before duration", () => {
  const times = parseVideoFrameTimes(Buffer.from("0.000000,\n\n0.125000\n0.250000\n0.375000\n"), 0.5);
  assert.deepEqual(alignVideoTimes([0, 0.2, 0.4], times), [0, 0.25, 0.375]);
  assert.throws(() => parseVideoFrameTimes(Buffer.from("0\n0\n"), 1), /timestamps/);
  assert.throws(() => parseVideoFrameTimes(Buffer.from("5\n6\n"), 10), /zero-based/);
});

test("OCR text differences contribute uncertain source-linked change signals, not asserted clicks", () => {
  const candidates = findVideoChanges(syntheticScan(), 12);
  const frames = ["before", "after"].map((id, index) => ({ id, timestampSeconds: index * 6,
    file: `${id}.png`, sha256: "0".repeat(64), width: 320, height: 180, method: "uniform" as const,
    ocr: [{ text: id, confidence: null, box: { x: 0, y: 0, width: 1, height: 0.1 } }] }));
  addOcrChangeSignals(candidates, frames);
  assert.deepEqual(candidates[0]!.ocrChange, { beforeFrameId: "before", afterFrameId: "after", uncertain: true });
});

test("retained-resource adapter binds the real project snapshot without mutating notes or stories; project switch rejects", async () => {
  const f = await fixture();
  try {
    configureAuthorVideoTools(async () => ({
      directory: f.tools, manifest: await inspectVideoTools(f.tools, false),
      guard: { check: async () => {}, close: async () => {} }
    }));
    const root = path.join(f.directory.path, "project"); await mkdir(root);
    const store = new ProjectStore(), { snapshot: created } = await store.create(root, sampleProject());
    await mkdir(path.join(root, "references"), { recursive: true });
    await writeFile(path.join(root, "references", "clip.mp4"), await readFile(f.source));
    const project = structuredClone(created.project);
    project.references.push({ id: "local-video", kind: "walkthroughVideo", uri: "references/clip.mp4", notes: "Author notes" });
    const saved = await store.save(project, created.version);
    const before = JSON.stringify(store.getOpenProjectContext().project);
    const evidence = await extractRetainedVideoEvidence(store, "local-video", saved.version, f.options, f.runner);
    assert.equal(evidence.binding.resourceId, "local-video");
    assert.equal(evidence.binding.projectVersion, saved.version);
    assert.equal(JSON.stringify(store.getOpenProjectContext().project), before);
    let switched = false;
    const secondRoot = path.join(f.directory.path, "second"); await mkdir(secondRoot);
    const switching: VideoRunner = async (exe, args, settings) => {
      if (!switched) { switched = true; await store.create(secondRoot, sampleProject()); }
      return f.runner(exe, args, settings);
    };
    await assert.rejects(extractRetainedVideoEvidence(store, "local-video", saved.version,
      { ...f.options, outputDirectory: path.join(f.directory.path, "stale") }, switching), /project changed/);
    assert.deepEqual(await readdir(f.options.workDirectory), []);
  } finally { await f.directory.cleanup(); }
});

test("video subprocess deadlines, byte limits, missing tools and cancellation stop the child", async () => {
  const options = { maxBytes: 32, timeoutMs: 100, checkCancelled: () => {} };
  await assert.rejects(runVideoProcess(process.execPath, ["-e", "setTimeout(()=>{},10000)"], options), /timed out/);
  await assert.rejects(runVideoProcess(process.execPath, ["-e", "process.stdout.write('x'.repeat(1000))"],
    { ...options, timeoutMs: 5000 }), /byte limit/);
  await assert.rejects(runVideoProcess(path.join(process.cwd(), "no-such-video-tool"), [], options), /dependency could not start/);
  let checks = 0;
  await assert.rejects(runVideoProcess(process.execPath, ["-e", "setTimeout(()=>{},10000)"],
    { ...options, timeoutMs: 5000, checkCancelled: () => { if (++checks > 1) throw new Error("cancel"); } }), /cancelled/);
});
