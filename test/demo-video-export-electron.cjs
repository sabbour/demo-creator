const { app, protocol, dialog } = require("electron");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
require("tsx/cjs");
const { registerPrototypeStageScheme, registerPrototypeStageProtocol } = require("../src/main/prototype-stage.ts");
const { DemoVideoExport } = require("../src/main/demo-video-export.ts");
const { captionPackets, captionSamples, captionSrt, validateCaptionText } = require("../src/main/demo-video-captions.ts");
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
  story: { cues: [
    { id: "first", narration: "Type <b>démo</b> &amp; \\n\n第二行 😀", prototypeScreenId: "home",
      actions: [{ id: "name", kind: "type", summary: "Type", target: "name", prototypeInteraction: { interactionId: "name", input: "D" } }] },
    { id: "second", narration: "Open {\\an8} &lt;tag&gt;\r\n終わり — café\n", prototypeScreenId: "home",
      actions: [{ id: "open", kind: "click", summary: "Open", target: "open", prototypeInteraction: { interactionId: "open" } }] },
  ] } };
const hash = (value) => createHash("sha256").update(value).digest("hex");
const wav = (samples, pulse = false) => {
  const out = Buffer.alloc(44 + samples * 2);
  out.write("RIFF"); out.writeUInt32LE(out.length - 8, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(24000, 24); out.writeUInt32LE(48000, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < (pulse ? Math.min(samples, 24000 * 0.4) : samples); index++) {
    out.writeInt16LE(Math.round(Math.sin(index / 24000 * 2 * Math.PI * 440) * 10000), 44 + index * 2);
  }
  return out;
};
const decodeFrames = (executable, destination) => {
  const decoded = spawnSync(executable, ["-v", "error", "-i", destination, "-map", "0:v:0", "-f", "framemd5", "-"], { encoding: "utf8", maxBuffer: 8_000_000 });
  assert.equal(decoded.status, 0, decoded.stderr);
  return decoded.stdout.split("\n").filter((line) => line.startsWith("0,")).map((line) => line.split(",").at(-1).trim());
};
const packetFrame = (value, timeBase) => {
  assert.match(String(value), /^\d+$/u);
  const [numerator, denominator] = timeBase.split("/").map(BigInt);
  const scaled = BigInt(value) * numerator * 30n;
  assert.equal(scaled % denominator, 0n, `Subtitle packet ${value} is not frame-aligned in ${timeBase}`);
  return Number(scaled / denominator);
};
const subtitlePackets = async (ffprobe, destination, stream, marks, frames, cues) => {
  const probe = spawnSync(ffprobe, ["-v", "error", "-select_streams", String(stream.index), "-show_packets",
    "-show_entries", "packet=stream_index,pts,duration,pos,size,flags", "-of", "json", destination], { encoding: "utf8" });
  assert.equal(probe.status, 0, probe.stderr);
  const packets = JSON.parse(probe.stdout).packets;
  assert.ok(packets.length >= cues.length);
  const file = await open(destination, "r");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const captions = [];
  const empty = [];
  try {
    const fileSize = (await file.stat()).size;
    for (const packet of packets) {
      assert.equal(packet.stream_index, stream.index);
      const start = packetFrame(packet.pts, stream.time_base);
      const duration = packet.duration === undefined || packet.duration === "N/A" ? undefined : packetFrame(packet.duration, stream.time_base);
      assert.ok(start <= frames);
      assert.match(String(packet.pos), /^\d+$/u);
      assert.match(String(packet.size), /^\d+$/u);
      const offset = Number(packet.pos); const size = Number(packet.size);
      assert.ok(offset >= 0 && size >= 2 && offset + size <= fileSize);
      const bytes = Buffer.alloc(size);
      assert.equal((await file.read(bytes, 0, size, offset)).bytesRead, size);
      const length = bytes.readUInt16BE(0);
      assert.equal(length, size - 2);
      if (!length) {
        assert.ok([0, ...marks.map((mark) => mark.frame), frames].includes(start), `Unexpected empty caption at frame ${start}`);
        if (duration !== undefined) assert.ok(duration >= 0);
        empty.push({ start, duration });
      } else {
        assert.ok(duration !== undefined && duration > 0);
        captions.push({ start, end: start + duration, text: decoder.decode(bytes.subarray(2)) });
      }
    }
  } finally { await file.close(); }
  assert.ok(empty.some((sample) => sample.start === 0 && sample.duration === 30), "The opening 30 frames need an empty caption sample.");
  assert.deepEqual(captions, cues.map((cue, index) => ({
    start: marks[index].frame, end: index + 1 < marks.length ? marks[index + 1].frame : frames, text: cue.narration,
  })));
  return { timeBase: stream.time_base, captions, empty };
};
const audioOnsets = (executable, destination, marks) => {
  const decoded = spawnSync(executable, ["-v", "error", "-i", destination, "-map", "0:a:0", "-f", "s16le", "-"], { maxBuffer: 8_000_000 });
  assert.equal(decoded.status, 0, decoded.stderr.toString());
  const pcm = decoded.stdout;
  const peak = (start, end) => { let max = 0; for (let index = Math.floor(start * 48000); index < Math.floor(end * 48000); index += 2) max = Math.max(max, Math.abs(pcm.readInt16LE(index))); return max; };
  assert.ok(peak(0, 0.8) < 100);
  assert.ok(peak(1.2, 1.8) > 1000);
  return marks.map((mark) => {
    const start = mark.frame / 30;
    assert.ok(peak(start - 0.2, start - 0.05) < 100);
    assert.ok(peak(start, start + 0.3) > 1000);
    for (let offset = Math.floor((start - 0.1) * 48000); offset < Math.floor((start + 0.3) * 48000); offset += 2) {
      if (Math.abs(pcm.readInt16LE(offset)) > 1000) {
        const onset = offset / 48000;
        assert.ok(Math.abs(onset - start) <= 1 / 30, `Audio onset ${onset} differs from cue frame ${mark.frame}`);
        return onset;
      }
    }
    assert.fail(`Cue ${mark.cueId} has no audio onset`);
  });
};
const shortSubtitleRoundTrips = async (executable, ffprobe, root) => {
  const text = [4095, 4096, 65520].map((length, index) => {
    const prefix = index === 0 ? "<b>démo</b> &amp; \\n\n第二行 😀" : index === 2 ? "é" : "";
    return prefix + "X".repeat(length - Buffer.byteLength(prefix));
  });
  const cues = text.map((text, index) => ({ start: 30 + index * 30, end: 60 + index * 30, text }));
  validateCaptionText(text.map((narration) => ({ narration })));
  const output = path.join(root, "caption-boundaries.mp4");
  const mux = spawnSync(executable, ["-v", "error", "-n", "-f", "lavfi", "-i", "color=c=black:s=16x16:r=30:d=4",
    "-f", "srt", "-i", "pipe:0", "-map", "0:v:0", "-map", "1:s:0", "-c:v", "libx264", "-c:s", "mov_text",
    "-bsf:s", "setts=time_base=1/30", output], { input: captionSrt(cues), encoding: "utf8" });
  assert.equal(mux.status, 0, mux.stderr);
  try {
    const probe = () => {
      const result = spawnSync(ffprobe, ["-v", "error", "-select_streams", "s", "-show_streams", "-show_entries",
        "packet=pos,size,pts,duration:stream=codec_name,time_base,index", "-show_packets", "-of", "json=compact=1", output], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    const initial = captionPackets(probe(), cues);
    assert.deepEqual(initial.filter((packet) => packet.cue !== undefined).map((packet) => packet.size - 2), [4095, 4096, 65520]);
    await captionSamples(output, initial, cues, true, () => {});
    const final = captionPackets(probe(), cues);
    await captionSamples(output, final, cues, false, () => {});
    const stream = JSON.parse(probe()).streams[0];
    await subtitlePackets(ffprobe, output, stream, cues.map((cue) => ({ frame: cue.start })), 120, cues.map((cue) => ({ narration: cue.text })));
  } finally { await rm(output); }
};
registerPrototypeStageScheme(protocol);
app.whenReady().then(async () => {
  registerPrototypeStageProtocol(protocol, async () => html);
  const root = process.env.DEMO_VIDEO_PROOF || await mkdtemp(path.join(os.tmpdir(), "demo-video-proof-"));
  await mkdir(root, { recursive: true });
  const executable = process.env.DEMO_VIDEO_FFMPEG || "C:\\Users\\asabbour\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe";
  const ffprobe = path.join(path.dirname(executable), "ffprobe.exe");
  await shortSubtitleRoundTrips(executable, ffprobe, root);
  let currentEdition = edition;
  const project = { getOpenProjectContext: () => ({ filePath: path.join(root, "project", "demo.yaml"), version: "version", project: { id: "project", editions: [currentEdition] } }) };
  const applied = { ...edition.prototypeVersionRef, stageId: "stage", previewHtml: html, manifest };
  const prototypes = { loadAppliedPrototype: async () => applied };
  const tools = { requireReady: async () => ({ directory: path.dirname(executable), guard: { check: async () => {}, close: async () => {} } }) };
  const speechCalls = { status: 0, synthesis: [] };
  const speech = { getStatus: async () => { speechCalls.status++; return { ready: true, revision: "revision", resourceId: "synthetic", voice: "synthetic", region: "local" }; },
    synthesize: async (text) => {
      speechCalls.synthesis.push(text);
      const index = edition.story.cues.findIndex((cue) => cue.narration === text);
      assert.notEqual(index, -1);
      const durationMs = [1550, 1510][index];
      return { wav: wav(durationMs * 24, true), durationMs, words: [{ text: index === 0 ? "Type" : "Open", startMs: 100, endMs: 400 }] };
    } };
  const service = new DemoVideoExport(project, prototypes, tools, speech);
  const reserveAndStart = (mode, captions) => service.start({
    reservationId: service.reserve(1), editionId: "demo", version: "version", mode,
    ...(captions === undefined ? {} : { captions }),
  }, 1);
  const savedStory = JSON.stringify(edition.story);
  const destination = (mode, captions) => path.join(root, `demo-video-${mode}-${captions ? "captions" : "plain"}.mp4`);
  const capture = async (job, choices) => {
    const marks = [];
    const result = await captureVideoFrames({ edition, manifest, job, choices, stage: {
      ready: service.stage(job.jobId, 1, "ready"), dispatch: (action) => service.stage(job.jobId, 1, "dispatch", action),
      clock: (frame) => service.stage(job.jobId, 1, "clock", undefined, frame), close: () => {},
    }, capture: (frame) => service.frame(job.jobId, 1, frame), cue: async (cueId, frame) => {
      service.cue(job.jobId, 1, cueId, frame); marks.push({ cueId, frame });
    }, progress: () => {}, signal: new AbortController().signal });
    assert.deepEqual(marks.map((mark) => mark.cueId), edition.story.cues.map((cue) => cue.id));
    assert.equal(marks[0].frame, 30);
    assert.ok(marks[1].frame > marks[0].frame && marks[1].frame < result.frames);
    assert.notEqual(result.actions[0].end - result.actions[0].start, result.actions[1].end - result.actions[1].start);
    return { ...result, marks };
  };
  const start = async (mode, captions, file = destination(mode, captions)) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    const job = await reserveAndStart(mode, captions);
    assert.ok(job);
    if (mode === "narration") job.clips = await service.generate(job.jobId, 1);
    const choices = mode === "narration" ? videoChoices(job, job.clips) : [];
    assert.equal(choices.length, mode === "narration" ? 2 : 0);
    await service.select({ jobId: job.jobId, choices }, 1);
    return { job, choices, file };
  };
  const noTemporaryFiles = async () => {
    const remaining = await readdir(root);
    assert.deepEqual(remaining.filter((name) => name.startsWith(".") || /\.(?:srt|ass|pcm|mux\.mp4|tmp\.mp4)$/u.test(name)), []);
  };
  const outputs = [];
  for (const mode of ["silent", "narration"]) {
    for (const captions of [false, true]) {
      const speechBefore = { ...speechCalls, synthesis: [...speechCalls.synthesis] };
      const run = service.run;
      if (mode === "silent" && captions) {
        for (const fault of ["cancel mux", "cancel decode", "text", "timing"]) {
          const pending = await start(mode, captions);
          await capture(pending.job, pending.choices);
          let cancellation;
          let probes = 0;
          service.run = async function (tool, args, ...rest) {
            const operation = run.call(this, tool, args, ...rest);
            if ((fault === "cancel mux" && args.includes("mov_text")) ||
                (fault === "cancel decode" && args.includes("0:s:0") && args.includes("null"))) {
              setImmediate(() => { cancellation = service.cancel(pending.job.jobId, 1); });
            }
            const output = await operation;
            if (args.includes("-select_streams") && ++probes === 2) {
              const metadata = JSON.parse(output);
              const first = metadata.packets.find((packet) => Number(packet.size) > 2);
              if (fault === "timing") {
                first.duration--;
                return JSON.stringify(metadata);
              }
              if (fault === "text") {
                const handle = await open(args.at(-1), "r+");
                try { await handle.write(Buffer.from("!"), 0, 1, Number(first.pos) + 2); }
                finally { await handle.close(); }
              }
            }
            return output;
          };
          try {
            await assert.rejects(service.finish(pending.job.jobId, 1),
              fault.startsWith("cancel") ? /cancelled/u : fault === "text" ? /caption text/u : /frame timing/u);
            if (fault.startsWith("cancel")) { assert.ok(cancellation); await cancellation; }
          } finally { service.run = run; }
          await assert.rejects(readFile(pending.file), { code: "ENOENT" });
          await noTemporaryFiles();
        }
      }
      const { job, choices, file } = await start(mode, captions);
      const result = await capture(job, choices);
      let capturedFrames;
      service.run = async function (tool, args, ...rest) {
        if (args.includes("mov_text")) capturedFrames = decodeFrames(executable, args[args.indexOf("-i") + 1]);
        return run.call(this, tool, args, ...rest);
      };
      try { assert.equal(await service.finish(job.jobId, 1), file); }
      finally { service.run = run; }
      if (mode === "silent") {
        assert.equal(speechCalls.status, speechBefore.status);
        assert.deepEqual(speechCalls.synthesis, speechBefore.synthesis);
      } else {
        assert.deepEqual(speechCalls.synthesis.slice(speechBefore.synthesis.length), edition.story.cues.map((cue) => cue.narration));
        assert.deepEqual(result.marks.map((mark) => mark.frame), [30, 77]);
        assert.equal(result.frames, 123);
      }
      assert.equal(JSON.stringify(edition.story), savedStory);
      const probe = spawnSync(ffprobe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" });
      assert.equal(probe.status, 0, probe.stderr);
      const metadata = JSON.parse(probe.stdout);
      const video = metadata.streams.find((item) => item.codec_type === "video");
      assert.equal(video.nb_frames, String(result.frames));
      assert.equal(video.width, 1280);
      assert.equal(video.height, 720);
      assert.equal(video.r_frame_rate, "30/1");
      const audio = metadata.streams.filter((item) => item.codec_type === "audio");
      assert.equal(audio.length, mode === "narration" ? 1 : 0);
      if (mode === "narration") assert.equal(audio[0].sample_rate, "24000");
      const subtitles = metadata.streams.filter((item) => item.codec_type === "subtitle");
      assert.equal(subtitles.length, captions ? 1 : 0);
      let subtitle;
      if (captions) {
        assert.equal(subtitles[0].codec_name, "mov_text");
        subtitle = await subtitlePackets(ffprobe, file, subtitles[0], result.marks, result.frames, edition.story.cues);
      }
      const frameHashes = decodeFrames(executable, file);
      assert.equal(frameHashes.length, result.frames);
      assert.ok(frameHashes.every((item) => /^[a-f0-9]{32}$/u.test(item)));
      const samples = [];
      if (!captions) {
        for (const frame of [0, result.actions[0].start + 10, result.actions[0].start + 30, Math.floor(result.frames / 2), result.frames - 1]) {
          const decoded = spawnSync(executable, ["-v", "error", "-i", file, "-vf", `select=eq(n\\,${frame})`, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 8_000_000 });
          assert.equal(decoded.status, 0, decoded.stderr.toString());
          assert.ok(decoded.stdout.length > 1000);
          const sample = path.join(root, `demo-video-${mode}-frame-${frame}.png`);
          await writeFile(sample, decoded.stdout, { flag: "wx" });
          samples.push(hash(decoded.stdout));
        }
        assert.notEqual(samples[0], samples[2]);
        assert.notEqual(samples[1], samples[2]);
        assert.notEqual(samples[2], samples[4]);
      } else {
        assert.deepEqual(frameHashes, capturedFrames);
      }
      const onsets = mode === "narration" ? audioOnsets(executable, file, result.marks) : undefined;
      if (mode === "narration" && captions) assert.deepEqual(onsets, outputs.find((item) => item.mode === mode && !item.captions).onsets);
      outputs.push({ mode, captions, destination: file, frames: result.frames, actions: result.actions, marks: result.marks, samples, subtitle, onsets });
      await noTemporaryFiles();
    }
  }
  for (const collision of ["srt", "pcm", "mux.mp4", "destination"]) {
    const mode = collision === "pcm" ? "narration" : "silent";
    const file = path.join(root, `collision-${collision.replace(".", "-")}.mp4`);
    const pending = await start(mode, true, file);
    const temp = service.jobs.get(pending.job.jobId).temp;
    const competitor = collision === "destination" ? file : `${temp}.${collision}`;
    const sentinel = Buffer.from(`competing ${collision}`);
    await writeFile(competitor, sentinel, { flag: "wx" });
    await capture(pending.job, pending.choices);
    await assert.rejects(service.finish(pending.job.jobId, 1), collision === "destination" ? /That file exists/u : { code: "EEXIST" });
    assert.deepEqual(await readFile(competitor), sentinel);
    if (collision === "destination") {
      const retry = await start(mode, true, path.join(root, "collision-destination-retry.mp4"));
      await capture(retry.job, retry.choices);
      assert.equal(await service.finish(retry.job.jobId, 1), retry.file);
      assert.deepEqual(await readFile(competitor), sentinel);
    }
    await rm(competitor);
    await noTemporaryFiles();
  }
  for (const invalid of ["", " \n\t", "a\0b", "\uD800", "é".repeat(32760) + "x"]) {
    const changed = structuredClone(edition);
    changed.story.cues[1].narration = invalid;
    currentEdition = changed;
    const before = JSON.stringify(changed);
    for (const mode of ["silent", "narration"]) {
      const failed = path.join(root, `invalid-${Buffer.from(invalid).length}-${mode}.mp4`);
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: failed });
      const speechBefore = { ...speechCalls, synthesis: [...speechCalls.synthesis] };
      await assert.rejects(reserveAndStart(mode, true), /cue 2/iu);
      assert.deepEqual(speechCalls, speechBefore);
      assert.equal(JSON.stringify(changed), before);
      await assert.rejects(readFile(failed), { code: "ENOENT" });
    }
  }
  currentEdition = edition;
  const run = service.run;
  for (const missing of ["mov_text", "setts"]) {
    service.run = async function (tool, args, ...rest) {
      const output = await run.call(this, tool, args, ...rest);
      if (args.includes("-encoders") || args.includes("-bsfs")) {
        return output.split("\n").filter((line) => !line.includes(missing)).join("\n");
      }
      return output;
    };
    try {
      const file = path.join(root, `missing-${missing}.mp4`);
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      const speechBefore = { ...speechCalls, synthesis: [...speechCalls.synthesis] };
      await assert.rejects(reserveAndStart("narration", true), /Settings > Video tools/u);
      assert.deepEqual(speechCalls, speechBefore);
      assert.equal(JSON.stringify(edition.story), savedStory);
      await assert.rejects(readFile(file), { code: "ENOENT" });
      await noTemporaryFiles();
    } finally { service.run = run; }
  }
  const failed = path.join(root, "demo-video-failed.mp4");
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: failed });
  const job = await reserveAndStart("silent");
  await service.select({ jobId: job.jobId, choices: [] }, 1);
  await assert.rejects(service.finish(job.jobId, 1), /did not produce frames/u);
  await assert.rejects(readFile(failed), { code: "ENOENT" });
  const canceled = path.join(root, "demo-video-canceled.mp4");
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: canceled });
  const cancelJob = await reserveAndStart("silent");
  await service.select({ jobId: cancelJob.jobId, choices: [] }, 1);
  await service.frame(cancelJob.jobId, 1, 0);
  await service.cancel(cancelJob.jobId, 1);
  await assert.rejects(readFile(canceled), { code: "ENOENT" });
  await noTemporaryFiles();
  assert.equal(JSON.stringify(edition.story), savedStory);
  await writeFile(path.join(root, "demo-video-proof.json"), JSON.stringify(outputs, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ root, outputs: outputs.map(({ mode, captions, frames, marks, onsets }) => ({ mode, captions, frames, marks, onsets })) }));
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => {});
