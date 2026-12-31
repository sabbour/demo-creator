const { app, protocol, dialog } = require("electron");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { mkdir, readFile, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");
require("tsx/cjs");
const YAML = require("yaml");
const { registerPrototypeStageScheme, registerPrototypeStageProtocol } = require("../src/main/prototype-stage.ts");
const { DemoVideoExport, pcmWav } = require("../src/main/demo-video-export.ts");
const { captureVideoFrames, videoChoices } = require("../src/renderer/demo-video-export.ts");
const { prototypeStageBridgeSource } = require("../src/shared/prototype-stage.ts");

const outputRoot = process.env.DEMO_VIDEO_SPOKEN_OUTPUT ??
  "C:\\Users\\asabbour\\.copilot\\session-state\\0b2ead38-c130-4efb-8593-b2620d3e0dad\\files";
const destination = path.join(outputRoot, "demo-video-spoken.mp4");
const evidencePath = path.join(outputRoot, "demo-video-spoken-timing.json");
const ffmpeg = process.env.DEMO_VIDEO_FFMPEG || "C:\\Users\\asabbour\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe";
const baselineRoot = process.env.DEMO_VIDEO_SPOKEN_BASELINE ||
  "Q:\\Copilot\\session-state\\b484164c-ed64-4f9f-bfcc-02203b6eaba0\\files\\demo-baseline\\generation\\equipment-inventory-project";
const frameMs = 1000 / 30;
const hash = (value) => createHash("sha256").update(value).digest("hex");

async function fixture() {
  try {
    const [projectText, stateText] = await Promise.all([
      readFile(path.join(baselineRoot, "demo.yaml"), "utf8"),
      readFile(path.join(baselineRoot, ".demo-creator", "prototypes.json"), "utf8"),
    ]);
    const project = YAML.parse(projectText);
    const state = JSON.parse(stateText);
    const prototype = state.prototypes.find((item) => item.id === "equipment-inventory-prototype-prototype-1");
    const version = prototype?.versions?.[0];
    const source = version?.files?.find((item) => item.path === "src/App.tsx")?.content ?? "";
    const equipment = [...source.matchAll(/\{\s*id:\s*'([^']+)',\s*name:\s*'([^']+)',\s*location:\s*'([^']+)'\s*\}/gu)]
      .map((match) => ({ id: match[1], name: match[2], location: match[3] }));
    assert.equal(equipment.length, 2, "The Equipment Inventory baseline must contain two sample records.");
    assert.ok(prototype && version);
    return {
      root: baselineRoot,
      project,
      prototype,
      version,
      equipment,
      source: path.join(baselineRoot, ".demo-creator", "prototypes.json"),
    };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {
      root: "inline Equipment Inventory fixture",
      project: { id: "equipment-inventory-proof", revision: "offline-spoken-proof" },
      prototype: { id: "equipment-inventory-prototype-prototype-1" },
      version: { revision: 1, contentHash: "offline-equipment-inventory" },
      equipment: [
        { id: "EQ-101", name: "Portable label printer", location: "Supply room" },
        { id: "EQ-102", name: "Digital parcel scale", location: "Dispatch station" },
      ],
      source: "inline",
    };
  }
}

function equipmentDocument(manifest, equipment) {
  const [first, second] = equipment;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body,#root{margin:0;width:100%;height:100%}body{font-family:"Segoe UI",Arial,sans-serif;background:#f4f7fb;color:#17233c}
.shell{min-height:100%;display:grid;grid-template-columns:232px 1fr}.nav{padding:34px 22px;background:#102a43;color:white}
.brand{font-size:22px;font-weight:700;line-height:1.25}.brand small{display:block;margin-top:7px;color:#a9c2d6;font-size:13px;font-weight:400}
.navitem{margin-top:42px;padding:13px 15px;border-radius:9px;background:#1f4968;font-weight:600}.main{padding:44px 56px}
.eyebrow{color:#176b87;font-size:14px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}.head{display:flex;align-items:center;justify-content:space-between;gap:30px}
h1{margin:8px 0 10px;font-size:36px;letter-spacing:-.02em}.subtitle{margin:0;color:#53657a;font-size:18px;line-height:1.45}
.primary,.link{border:0;border-radius:8px;padding:13px 19px;font:600 16px "Segoe UI";cursor:pointer}.primary{background:#176b87;color:white;box-shadow:0 3px 9px #176b8733}.link{background:#e6eef4;color:#17324d}
.panel{margin-top:30px;border:1px solid #dce5ee;border-radius:14px;background:white;box-shadow:0 8px 28px #17324d0d;overflow:hidden}
.panelhead{display:flex;justify-content:space-between;padding:18px 22px;background:#f8fafc;border-bottom:1px solid #e4ebf1;color:#53657a;font-size:14px}
.row{display:grid;grid-template-columns:54px 1fr auto;align-items:center;gap:16px;padding:20px 22px;border-bottom:1px solid #edf1f5}.row:last-child{border-bottom:0}
.row strong{display:block;font-size:19px}.row span{display:block;margin-top:5px;color:#637589}.row .status{margin:0;padding:7px 10px;border-radius:999px;background:#e4f5ec;color:#23734a;font-size:13px;font-weight:700}
.icon{width:46px;height:46px;border-radius:10px;display:grid;place-items:center;background:#dff1f5;color:#176b87;font-weight:700}
.rowbutton{border:0;background:none;color:inherit;text-align:left;font:inherit;padding:0;cursor:pointer}
.detail{display:grid;grid-template-columns:1.3fr .7fr;gap:28px}.copy{padding:30px}.copy h2{font-size:28px;margin:0 0 8px}.copy p{font-size:17px;color:#53657a;line-height:1.5}.facts{padding:25px;background:#f8fafc;border-radius:12px}
.facts dt{color:#65758a;font-size:13px;text-transform:uppercase;letter-spacing:.05em}.facts dd{margin:5px 0 22px;font-size:18px;font-weight:650}
.actions{margin-top:25px}.notice{padding:14px 17px;border-radius:8px;background:#e4f5ec;color:#23734a;font-weight:650}
form{padding:30px;max-width:760px}label{display:block;margin:0 0 23px;color:#33465f;font-weight:650}input,select{display:block;width:100%;margin-top:9px;padding:14px 15px;border:1px solid #aebdca;border-radius:8px;font:17px "Segoe UI";background:white}
.hint{margin:-12px 0 23px;color:#6c7b8c;font-size:14px}.formactions{display:flex;gap:12px}.footer{margin-top:18px;color:#6c7b8c;font-size:13px}
</style></head><body><div id="root"></div><script>
const items=${JSON.stringify(equipment)};
let route="inventory", selected=items[0], name="";
const root=document.getElementById("root");
const shell=(content)=>\`<div class="shell"><aside class="nav"><div class="brand">FieldOps<small>Equipment management</small></div><div class="navitem">Equipment inventory</div></aside><main class="main">\${content}</main></div>\`;
function render(){
 if(route==="detail"){
  root.innerHTML=\`<section data-prototype-screen="detail">\${shell(\`<div class="eyebrow">Equipment record</div><div class="detail panel"><div class="copy"><h1>\${selected.name}</h1><p>A complete inventory record for shared workshop equipment.</p><dl class="facts"><dt>Inventory ID</dt><dd>\${selected.id}</dd><dt>Storage location</dt><dd>\${selected.location}</dd><dt>Readiness</dt><dd>Available for checkout</dd></dl><div class="actions">\${name ? '<p class="notice">Equipment saved to this demo inventory.</p>' : ''}<button class="link" data-prototype-target="back" data-prototype-interaction="back">Return to equipment inventory</button></div></div><aside class="copy"><h2>Activity</h2><p>Last inspected today. No service issues recorded.</p><p class="footer">Record details remain readable during the narration.</p></aside></div>\`)}</section>\`;
 } else if(route==="form"){
  root.innerHTML=\`<section data-prototype-screen="form">\${shell(\`<div class="eyebrow">New record</div><h1>Register equipment</h1><p class="subtitle">Add a new item, then save it to the local demo inventory.</p><div class="panel"><form><label>Equipment name<input data-prototype-target="name" data-prototype-interaction="name" value="\${name}" placeholder="Enter equipment name" autocomplete="off"></label><p class="hint">Use a clear label that people can recognize.</p><label>Storage location<select><option>Training studio</option><option>Supply room</option><option>Dispatch station</option></select></label><div class="formactions"><button type="button" class="primary" data-prototype-target="save" data-prototype-interaction="save">Save equipment</button></div></form></div>\`)}</section>\`;
 } else {
  root.innerHTML=\`<section data-prototype-screen="inventory">\${shell(\`<div class="eyebrow">Workshop operations</div><div class="head"><div><h1>Equipment inventory</h1><p class="subtitle">Track shared tools, test gear, and storage locations.</p></div><button class="primary" data-prototype-target="register" data-prototype-interaction="register">Register equipment</button></div><div class="panel"><div class="panelhead"><strong>Sample equipment</strong><span>${equipment.length} records</span></div><div class="row"><div class="icon">1</div><button class="rowbutton" data-prototype-target="printer" data-prototype-interaction="printer"><strong>${first.name}</strong><span>${first.id} · ${first.location}</span></button><span class="status">Available</span></div><div class="row"><div class="icon">2</div><div><strong>${second.name}</strong><span>${second.id} · ${second.location}</span></div><span class="status">Available</span></div></div><p class="footer">Offline sample data from the Equipment Inventory project fixture.</p>\`)}</section>\`;
 }
}
render();
root.addEventListener("input",(event)=>{if(event.target.matches('[data-prototype-interaction="name"]'))name=event.target.value;});
root.addEventListener("click",(event)=>{const control=event.target.closest("[data-prototype-interaction]");if(!control)return;
 if(control.dataset.prototypeInteraction==="printer"){selected=items[0];route="detail";render();}
 else if(control.dataset.prototypeInteraction==="back"){route="inventory";render();}
 else if(control.dataset.prototypeInteraction==="register"){name="";route="form";render();}
 else if(control.dataset.prototypeInteraction==="save"&&name.trim()){selected={id:"EQ-103",name:name.trim(),location:"Training studio"};route="detail";render();}
});
</script><script>${prototypeStageBridgeSource(manifest)}</script></body></html>`;
}

const powershellScript = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextBase64))
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$script:events = @()
try {
  $synth.SelectVoice('Microsoft Zira Desktop')
  $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $synth.SetOutputToWaveFile($WavPath, $format)
  $synth.add_SpeakProgress({
    param($sender, $event)
    $script:events += [pscustomobject]@{
      text = $event.Text
      characterPosition = $event.CharacterPosition
      characterCount = $event.CharacterCount
      audioPositionMs = [math]::Round($event.AudioPosition.TotalMilliseconds, 6)
      audioPositionTicks = $event.AudioPosition.Ticks
    }
  })
  $synth.Speak($text)
} finally {
  $synth.SetOutputToNull()
  $synth.Dispose()
}
[pscustomobject]@{
  voice = 'Microsoft Zira Desktop'
  text = $text
  events = @($script:events)
} | ConvertTo-Json -Compress -Depth 6
`;

function synthesize(text, wavPath) {
  const textBase64 = Buffer.from(text, "utf8").toString("base64");
  const command = `$TextBase64 = '${textBase64}'\n$WavPath = '${wavPath.replaceAll("'", "''")}'\n${powershellScript}`;
  const encoded = Buffer.from(command, "utf16le").toString("base64");
  const result = spawnSync("powershell.exe", [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded,
  ], { encoding: "utf8", windowsHide: true, maxBuffer: 4_000_000 });
  assert.equal(result.status, 0, `Windows speech failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

function mp4Metadata() {
  const probe = spawnSync(path.join(path.dirname(ffmpeg), "ffprobe.exe"), [
    "-v", "error", "-show_streams", "-show_format", "-of", "json", destination,
  ], { encoding: "utf8", maxBuffer: 4_000_000 });
  assert.equal(probe.status, 0, probe.stderr);
  return JSON.parse(probe.stdout);
}

function audioStatistics() {
  const decoded = spawnSync(ffmpeg, [
    "-v", "error", "-i", destination, "-map", "0:a:0", "-f", "s16le", "-ar", "24000", "-ac", "1", "-",
  ], { maxBuffer: 32_000_000 });
  assert.equal(decoded.status, 0, decoded.stderr.toString());
  const pcm = decoded.stdout;
  let peak = 0;
  let sumSquares = 0;
  let nonSilentSamples = 0;
  for (let offset = 0; offset < pcm.length; offset += 2) {
    const sample = pcm.readInt16LE(offset);
    peak = Math.max(peak, Math.abs(sample));
    sumSquares += sample * sample;
    if (Math.abs(sample) > 100) nonSilentSamples++;
  }
  return {
    sampleRate: 24000,
    channels: 1,
    bytes: pcm.length,
    durationMs: pcm.length / 48,
    peak,
    rms: Math.sqrt(sumSquares / (pcm.length / 2)),
    nonSilentSampleRatio: nonSilentSamples / (pcm.length / 2),
  };
}

async function screenshots(result) {
  const directory = path.join(outputRoot, "demo-video-spoken-frames");
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  const frames = [...new Set([0, ...result.actions.flatMap((action) => [action.start, action.end]), result.frames - 1])];
  const output = [];
  for (const frame of frames) {
    const decoded = spawnSync(ffmpeg, [
      "-v", "error", "-i", destination, "-vf", `select=eq(n\\,${frame})`,
      "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-",
    ], { maxBuffer: 8_000_000 });
    assert.equal(decoded.status, 0, decoded.stderr.toString());
    const filename = path.join(directory, `frame-${String(frame).padStart(4, "0")}.png`);
    await writeFile(filename, decoded.stdout);
    output.push({ frame, milliseconds: frame * frameMs, path: filename, sha256: hash(decoded.stdout) });
  }
  return output;
}

registerPrototypeStageScheme(protocol);
app.whenReady().then(async () => {
  await mkdir(outputRoot, { recursive: true });
  await rm(destination, { force: true });
  await rm(evidencePath, { force: true });
  const sample = await fixture();
  const projectId = sample.project.id;
  const prototypeId = sample.prototype.id;
  const revision = sample.version.revision;
  const contentHash = sample.version.contentHash;
  const manifest = {
    schemaVersion: 1,
    initialScreenId: "inventory",
    screens: [
      { screenId: "inventory", controls: [{ target: "printer", kind: "click" }, { target: "register", kind: "click" }] },
      { screenId: "detail", controls: [{ target: "back", kind: "click" }] },
      { screenId: "form", controls: [{ target: "name", kind: "type" }, { target: "save", kind: "click" }] },
    ],
    interactions: [
      { interactionId: "printer", screenId: "inventory", target: "printer", kind: "click", destinationScreenId: "detail" },
      { interactionId: "register", screenId: "inventory", target: "register", kind: "click", destinationScreenId: "form" },
      { interactionId: "back", screenId: "detail", target: "back", kind: "click", destinationScreenId: "inventory" },
      { interactionId: "name", screenId: "form", target: "name", kind: "type", input: { type: "string", required: true } },
      { interactionId: "save", screenId: "form", target: "save", kind: "click", destinationScreenId: "detail" },
    ],
  };
  const html = equipmentDocument(manifest, sample.equipment);
  registerPrototypeStageProtocol(protocol, async () => html);
  const cues = [
    { id: "open-printer", narration: "Open Portable label printer to inspect its details.", prototypeScreenId: "inventory", actions: [
      { id: "open-printer-action", kind: "click", summary: "Open Portable label printer", target: "printer", prototypeInteraction: { interactionId: "printer" } },
    ] },
    { id: "return-inventory", narration: "Return to the equipment inventory when the details are clear.", prototypeScreenId: "detail", actions: [
      { id: "return-action", kind: "click", summary: "Return to the equipment inventory", target: "back", prototypeInteraction: { interactionId: "back" } },
    ] },
    { id: "register-equipment", narration: "Register equipment to add a scanner to the inventory.", prototypeScreenId: "inventory", actions: [
      { id: "register-action", kind: "click", summary: "Register equipment", target: "register", prototypeInteraction: { interactionId: "register" } },
    ] },
    { id: "type-scanner", narration: "Type Demo scanner into the Equipment name field.", prototypeScreenId: "form", actions: [
      { id: "type-action", kind: "type", summary: "Type Demo scanner", target: "name", prototypeInteraction: { interactionId: "name", input: "Demo scanner" } },
    ] },
    { id: "save-equipment", narration: "Save equipment to see the completed inventory record.", prototypeScreenId: "form", actions: [
      { id: "save-action", kind: "click", summary: "Save equipment", target: "save", prototypeInteraction: { interactionId: "save" } },
    ] },
  ];
  const edition = {
    schemaVersion: 1, id: "spoken-equipment-inventory", name: "Equipment Inventory spoken proof",
    referenceIds: [], reviewState: "reviewed",
    prototypeVersionRef: { projectId, prototypeId, revision, contentHash },
    story: { cues },
  };
  const project = {
    getOpenProjectContext: () => ({
      filePath: path.join(sample.root === baselineRoot ? baselineRoot : outputRoot, "demo.yaml"),
      version: sample.project.revision,
      project: { id: projectId, editions: [edition] },
    }),
  };
  const applied = { prototypeId, revision, contentHash, stageId: "equipment-inventory-spoken-proof", previewHtml: html, manifest };
  const speechEvidence = [];
  let synthesisIndex = 0;
  const speech = {
    getStatus: async () => ({ ready: true, revision: "windows-system-speech-zira-24k16mono",
      resourceId: "windows-system-speech", voice: "Microsoft Zira Desktop", region: "offline" }),
    synthesize: async (text) => {
      const index = ++synthesisIndex;
      const wavPath = path.join(outputRoot, `demo-video-spoken-cue-${String(index).padStart(2, "0")}.wav`);
      await rm(wavPath, { force: true });
      const measured = synthesize(text, wavPath);
      const wav = await readFile(wavPath);
      const pcm = pcmWav(wav);
      const durationMs = pcm.data.length / 48;
      const words = measured.events.map((event, wordIndex, events) => ({
        text: event.text,
        startMs: event.audioPositionMs,
        endMs: wordIndex + 1 < events.length ? events[wordIndex + 1].audioPositionMs : Math.max(durationMs, event.audioPositionMs + 1),
        characterPosition: event.characterPosition,
        characterCount: event.characterCount,
        audioPositionTicks: event.audioPositionTicks,
      }));
      for (const word of words) assert.ok(word.startMs >= 0 && word.endMs > word.startMs);
      for (const word of words) {
        assert.equal(text.slice(word.characterPosition, word.characterPosition + word.characterCount).toLowerCase(), word.text.toLowerCase());
      }
      speechEvidence.push({
        cueIndex: index, text, wavPath, wavBytes: wav.length, sha256: hash(wav), durationMs,
        format: { sampleRate: 24000, bitsPerSample: 16, channels: 1, encoding: "pcm" },
        voice: measured.voice, events: measured.events, words,
      });
      return { wav, durationMs, words: words.map(({ text: wordText, startMs, endMs }) => ({ text: wordText, startMs, endMs })) };
    },
  };
  const projectService = { loadAppliedPrototype: async () => applied };
  const tools = { requireReady: async () => ({
    directory: path.dirname(ffmpeg),
    guard: { check: async () => {}, close: async () => {} },
  }) };
  const service = new DemoVideoExport(project, projectService, tools, speech);
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
  const job = await service.start({ editionId: edition.id, version: sample.project.revision, mode: "narration" }, 1);
  assert.ok(job);
  const clips = await service.generate(job.jobId, 1);
  const choices = videoChoices(job, clips);
  await service.select({ jobId: job.jobId, choices }, 1);
  const cueFrames = [];
  const result = await captureVideoFrames({
    edition, manifest, job, choices,
    stage: {
      ready: service.stage(job.jobId, 1, "ready"),
      dispatch: (action) => service.stage(job.jobId, 1, "dispatch", action),
      clock: (frame) => service.stage(job.jobId, 1, "clock", undefined, frame),
      close: () => {},
    },
    capture: (frame) => service.frame(job.jobId, 1, frame),
    cue: async (cueId, frame) => {
      cueFrames.push({ cueId, frame, startMs: frame * frameMs });
      await service.cue(job.jobId, 1, cueId, frame);
    },
    progress: () => {},
    signal: new AbortController().signal,
  });
  assert.equal(await service.finish(job.jobId, 1), destination);
  const metadata = mp4Metadata();
  const audio = audioStatistics();
  const shotEvidence = await screenshots(result);
  const cueTiming = cues.map((cue) => {
    const cueFrame = cueFrames.find((item) => item.cueId === cue.id);
    const clip = speechEvidence.find((item, index) => cues[index].id === cue.id);
    const selected = cue.actions.map((action) => {
      const choice = choices.find((item) => item.cueId === cue.id && item.actionId === action.id);
      const word = clip.words[choice.wordIndex];
      const actionTiming = result.actions.find((item) => item.cueId === cue.id && item.actionId === action.id);
      const selectedFrame = cueFrame.frame + Math.ceil(word.startMs / frameMs);
      assert.equal(actionTiming.start, selectedFrame);
      return {
        actionId: action.id, summary: action.summary, selectedWordIndex: choice.wordIndex,
        measuredWord: word, cueRelativeMeasuredWordStartMs: word.startMs,
        videoRelativeSelectedFrame: selectedFrame - cueFrame.frame,
        measuredAbsoluteWordStartMs: cueFrame.startMs + word.startMs,
        captureStartFrame: actionTiming.start, captureStartMs: actionTiming.start * frameMs,
        captureEndFrame: actionTiming.end, captureEndMs: actionTiming.end * frameMs,
        frameDeltaFromSelectedWord: actionTiming.start - selectedFrame,
      };
    });
    return { cueId: cue.id, narration: cue.narration, cueStartFrame: cueFrame.frame, cueStartMs: cueFrame.startMs, actions: selected };
  });
  const evidence = {
    generatedAt: new Date().toISOString(),
    issue: 97,
    exporter: "DemoVideoExport with captureVideoFrames",
    fixture: {
      root: sample.root, source: sample.source, projectId, prototypeId, revision, contentHash,
      equipment: sample.equipment,
      baselineTitle: sample.project.name ?? "Equipment Inventory Prototype",
    },
    speech: { provider: "PowerShell Add-Type System.Speech", voice: "Microsoft Zira Desktop", offline: true, cues: speechEvidence },
    video: {
      destination, width: 1280, height: 720, frameRate: 30, frameMs,
      frames: result.frames, durationMs: result.frames * frameMs,
      actions: result.actions.map((action) => ({ ...action, startMs: action.start * frameMs, endMs: action.end * frameMs })),
      cueFrames, choices, cueTiming,
    },
    mp4: metadata,
    audio,
    screenshots: shotEvidence,
  };
  assert.equal(metadata.streams.filter((stream) => stream.codec_type === "video").length, 1);
  assert.equal(metadata.streams.filter((stream) => stream.codec_type === "audio").length, 1);
  assert.ok(audio.peak > 1000 && audio.rms > 100 && audio.nonSilentSampleRatio > 0.25);
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ mp4: destination, timingEvidence: evidencePath, screenshots: shotEvidence.map((item) => item.path), video: evidence.video, audio }));
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
app.on("window-all-closed", () => {});
