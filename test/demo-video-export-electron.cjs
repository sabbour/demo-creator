const { app, protocol, dialog } = require("electron");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdir, readFile, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
require("tsx/cjs");
const { registerPrototypeStageScheme, registerPrototypeStageProtocol } = require("../src/main/prototype-stage.ts");
const { DemoVideoExport } = require("../src/main/demo-video-export.ts");
const { captureVideoFrames, videoChoices } = require("../src/renderer/demo-video-export.ts");
const { prototypeStageBridgeSource } = require("../src/shared/prototype-stage.ts");

const manifest = { schemaVersion: 1, initialScreenId: "home", screens: [{ screenId: "home", controls: [
  { target: "name", kind: "type" }, { target: "open", kind: "click" },
] }], interactions: [
  { interactionId: "name", screenId: "home", target: "name", kind: "type", input: { type: "string", required: true } },
  { interactionId: "open", screenId: "home", target: "open", kind: "click" },
] };
const html = `<!doctype html><html><head><style>body{margin:0;background:#15324d;color:white;font:32px Arial}main{padding:70px}input{display:block;font:28px Arial;margin:30px 0;width:450px}button{font:28px Arial;padding:16px}</style></head><body><div id="root"><main data-prototype-screen="home"><h1>Video proof</h1><input data-prototype-target="name" data-prototype-interaction="name"><button data-prototype-target="open" data-prototype-interaction="open">Open</button></main></div><script>${prototypeStageBridgeSource(manifest)}</script><script>document.querySelector('button').onclick=()=>{document.querySelector('h1').textContent='Opened';};</script></body></html>`;
const edition = { schemaVersion: 1, id: "demo", name: "Video proof", referenceIds: [], reviewState: "reviewed",
  prototypeVersionRef: { projectId: "project", prototypeId: "prototype", revision: 1, contentHash: "a".repeat(64) },
  story: { cues: [{ id: "cue", narration: "Type demo open", prototypeScreenId: "home", actions: [
    { id: "name", kind: "type", summary: "Type demo", target: "name", prototypeInteraction: { interactionId: "name", input: "Demo" } },
    { id: "open", kind: "click", summary: "Open", target: "open", prototypeInteraction: { interactionId: "open" } },
  ] }] } };
const hash = (value) => createHash("sha256").update(value).digest("hex");
const wav = (samples) => {
  const out = Buffer.alloc(44 + samples * 2);
  out.write("RIFF"); out.writeUInt32LE(out.length - 8, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(24000, 24); out.writeUInt32LE(48000, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) out.writeInt16LE(Math.round(Math.sin(index / 24000 * 2 * Math.PI * 440) * 10000), 44 + index * 2);
  return out;
};
registerPrototypeStageScheme(protocol);
app.whenReady().then(async () => {
  registerPrototypeStageProtocol(protocol, async () => html);
  const root = process.env.DEMO_VIDEO_PROOF || await require("node:fs/promises").mkdtemp(path.join(os.tmpdir(), "demo-video-proof-"));
  await mkdir(root, { recursive: true });
  for (const name of ["demo-video-silent.mp4", "demo-video-narration.mp4"]) await rm(path.join(root, name), { force: true });
  const executable = process.env.DEMO_VIDEO_FFMPEG || "C:\\Users\\asabbour\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe";
  const project = { getOpenProjectContext: () => ({ filePath: path.join(root, "project", "demo.yaml"), version: "version", project: { id: "project", editions: [edition] } }) };
  const applied = { ...edition.prototypeVersionRef, stageId: "stage", previewHtml: html, manifest };
  const prototypes = { loadAppliedPrototype: async () => applied };
  const tools = { requireReady: async () => ({ directory: path.dirname(executable), guard: { check: async () => {}, close: async () => {} } }) };
  const speech = { getStatus: async () => ({ ready: true, revision: "revision", resourceId: "synthetic", voice: "synthetic", region: "local" }),
    synthesize: async () => ({ wav: wav(24000 * 3), durationMs: 3000, words: [
      { text: "Type", startMs: 100, endMs: 400 }, { text: "demo", startMs: 500, endMs: 800 }, { text: "open", startMs: 2200, endMs: 2600 },
    ] }) };
  const service = new DemoVideoExport(project, prototypes, tools, speech);
  const outputs = [];
  for (const mode of ["silent", "narration"]) {
    const destination = path.join(root, `demo-video-${mode}.mp4`);
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    const job = await service.start({ editionId: "demo", version: "version", mode }, 1);
    assert.ok(job);
    if (mode === "narration") { job.clips = await service.generate(job.jobId, 1); }
    const choices = mode === "narration" ? videoChoices(job, job.clips) : [];
    await service.select({ jobId: job.jobId, choices }, 1);
    const result = await captureVideoFrames({ edition, manifest, job, choices, stage: {
      ready: service.stage(job.jobId, 1, "ready"), dispatch: (action) => service.stage(job.jobId, 1, "dispatch", action),
      clock: (frame) => service.stage(job.jobId, 1, "clock", undefined, frame), close: () => {},
    }, capture: (frame) => service.frame(job.jobId, 1, frame), cue: async (cueId, frame) => service.cue(job.jobId, 1, cueId, frame),
      progress: () => {}, signal: new AbortController().signal });
    assert.equal(await service.finish(job.jobId, 1), destination);
    const probe = spawnSync(path.join(path.dirname(executable), "ffprobe.exe"), ["-v", "error", "-show_streams", "-show_format", "-of", "json", destination], { encoding: "utf8" });
    assert.equal(probe.status, 0, probe.stderr);
    const metadata = JSON.parse(probe.stdout);
    assert.equal(metadata.streams.find((item) => item.codec_type === "video").nb_frames, String(result.frames));
    assert.equal(metadata.streams.filter((item) => item.codec_type === "audio").length, mode === "narration" ? 1 : 0);
    const samples = [];
    for (const frame of [0, result.actions[0].start + 10, result.actions[0].start + 30, Math.floor(result.frames / 2), result.frames - 1]) {
      const decoded = spawnSync(executable, ["-v", "error", "-i", destination, "-vf", `select=eq(n\\,${frame})`, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 8_000_000 });
      assert.equal(decoded.status, 0, decoded.stderr.toString());
      assert.ok(decoded.stdout.length > 1000);
      const sample = path.join(root, `demo-video-${mode}-frame-${frame}.png`);
      await writeFile(sample, decoded.stdout);
      samples.push(hash(decoded.stdout));
    }
    assert.notEqual(samples[0], samples[2]);
    assert.notEqual(samples[1], samples[2]);
    assert.notEqual(samples[2], samples[4]);
    if (mode === "narration") {
      const alignment = spawnSync(executable, ["-v", "error", "-i", destination, "-map", "0:a:0", "-f", "s16le", "-"], { maxBuffer: 8_000_000 });
      assert.equal(alignment.status, 0, alignment.stderr.toString());
      const pcm = alignment.stdout;
      const peak = (start, end) => { let max = 0; for (let index = Math.floor(start * 48000); index < Math.floor(end * 48000); index += 2) max = Math.max(max, Math.abs(pcm.readInt16LE(index))); return max; };
      assert.ok(peak(0, 0.8) < 100);
      assert.ok(peak(1.2, 1.8) > 1000);
    }
    outputs.push({ mode, destination, frames: result.frames, actions: result.actions, samples });
  }
  const failed = path.join(root, "demo-video-failed.mp4");
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: failed });
  const job = await service.start({ editionId: "demo", version: "version", mode: "silent" }, 1);
  await service.select({ jobId: job.jobId, choices: [] }, 1);
  await assert.rejects(service.finish(job.jobId, 1), /did not produce frames/u);
  await assert.rejects(readFile(failed), { code: "ENOENT" });
  const canceled = path.join(root, "demo-video-canceled.mp4");
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: canceled });
  const cancelJob = await service.start({ editionId: "demo", version: "version", mode: "silent" }, 1);
  await service.select({ jobId: cancelJob.jobId, choices: [] }, 1);
  await service.frame(cancelJob.jobId, 1, 0);
  await service.cancel(cancelJob.jobId, 1);
  await assert.rejects(readFile(canceled), { code: "ENOENT" });
  const remaining = await require("node:fs/promises").readdir(root);
  assert.ok(!remaining.some((name) => name.endsWith(".tmp.mp4") || name.endsWith(".pcm") || name.endsWith(".mux.mp4")));
  await writeFile(path.join(root, "demo-video-proof.json"), JSON.stringify(outputs, null, 2));
  console.log(JSON.stringify({ root, outputs }));
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => {});
