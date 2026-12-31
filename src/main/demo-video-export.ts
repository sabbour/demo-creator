import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { randomUUID } from "node:crypto";
import { link, lstat, open, rm } from "node:fs/promises";
import path from "node:path";
import { BrowserWindow, dialog } from "electron";
import type { IpcMain } from "electron";
import type { ProjectStore } from "./project-store.js";
import type { PrototypeWorkspace } from "./prototype-workspace.js";
import type { VideoToolsStore } from "./video-tools-store.js";
import type { SpeechClip, SpeechService, SpeechStatus } from "./speech-service.js";
import { prototypeStageUrl, type PrototypeStageSnapshotV1 } from "../shared/prototype-stage.js";
import type { DemoApplied } from "../shared/demo-actions.js";
import { validateVideoChoices, videoPreflight } from "../renderer/demo-video-export.js";
import { demoVideoChannels, demoVideoCueSchema, demoVideoFrameSchema, demoVideoSelectionSchema, demoVideoStageSchema, demoVideoStartSchema,
  type DemoVideoClip, type DemoVideoJob, type DemoVideoSelection, type DemoVideoStart } from "../shared/demo-video-export.js";
import { captionPackets, captionSamples, captionSrt, captionTimings, validateCaptionText, type CaptionCue } from "./demo-video-captions.js";

export type { SpeechClip, SpeechService, SpeechStatus } from "./speech-service.js";

type Job = { data: DemoVideoJob; edition: import("../shared/model.js").Edition; applied: DemoApplied; destination: string;
  controller: AbortController; tools?: Awaited<ReturnType<VideoToolsStore["requireReady"]>>; stage?: CaptureStage | undefined;
  encoder?: ChildProcessByStdio<Writable, null, Readable> | undefined; temp?: string | undefined; owned: Set<string>; clips: Map<string, SpeechClip>; frame: number; encoding?: Promise<void>;
  diagnostics: string; owner: number; projectPath: string; cues: Map<string, number>;
  encoderClosed?: Promise<void>; creating?: Promise<void>; publishing?: Promise<string>; cleanup?: Promise<void>; toolClosed?: Promise<void> };
type Pending = { id: string; owner: number; controller: AbortController; started: boolean; stage?: CaptureStage | undefined;
  tools?: Job["tools"]; toolClosed?: Promise<void> };
const frameMs = 1000 / 30;

export function pcmWav(wav: Buffer): { data: Buffer; offset: number } {
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") throw new Error("Speech returned an invalid WAV.");
  let format: { channels: number; rate: number; bits: number; encoding: number } | undefined;
  let data: { offset: number; size: number } | undefined;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const name = wav.toString("ascii", offset, offset + 4); const size = wav.readUInt32LE(offset + 4);
    if (offset + 8 + size > wav.length) throw new Error("Speech returned a truncated WAV.");
    if (name === "fmt ") {
      if (size < 16) throw new Error("Speech returned an invalid WAV format.");
      format = { encoding: wav.readUInt16LE(offset + 8), channels: wav.readUInt16LE(offset + 10), rate: wav.readUInt32LE(offset + 12), bits: wav.readUInt16LE(offset + 22) };
    } else if (name === "data") data = { offset: offset + 8, size };
    offset += 8 + size + (size % 2);
  }
  if (!format || format.encoding !== 1 || format.channels !== 1 || format.rate !== 24000 || format.bits !== 16 || !data || data.size === 0 || data.size % 2) {
    throw new Error("Speech must return 24 kHz, 16-bit mono PCM WAV.");
  }
  return { data: wav.subarray(data.offset, data.offset + data.size), offset: data.offset };
}

export function paddedSpeech(clip: SpeechClip): Buffer {
  if (!clip.words.length || clip.words.some((word, index) => !word.text.trim() || !Number.isFinite(word.startMs) || !Number.isFinite(word.endMs) ||
    word.startMs < 0 || word.endMs <= word.startMs || index > 0 && word.startMs < clip.words[index - 1]!.startMs)) {
    throw new Error("Speech returned invalid word timing.");
  }
  const { data } = pcmWav(clip.wav);
  if (Math.abs(data.length / 48 - clip.durationMs) > 0.001) throw new Error("Speech WAV duration does not match its samples.");
  const end = Math.max(clip.durationMs, clip.words.at(-1)!.endMs);
  const samples = Math.ceil(end / frameMs) * 800;
  if (samples > 24000 * 300 || samples * 2 - data.length > 24_000 * 2) throw new Error("Speech returned excessive audio padding.");
  return Buffer.concat([data, Buffer.alloc(Math.max(0, samples * 2 - data.length))]);
}

function hostSource(stage: string): string {
  const html = `<!doctype html><html><head><style>html,body{margin:0;width:1280px;height:720px;overflow:hidden;background:#fff}iframe{display:block;border:0;width:1280px;height:720px}</style></head><body><iframe sandbox="allow-scripts" src="${prototypeStageUrl(stage)}"></iframe></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

class CaptureStage {
  private readonly window: BrowserWindow;
  private readonly signal: AbortController;
  private readiness: Promise<PrototypeStageSnapshotV1> | undefined;
  private dispatchTimer: ReturnType<typeof setTimeout> | undefined;
  private dispatchRemaining = 10_000;
  private dispatchStarted = 0;
  private dispatchReject: ((error: Error) => void) | undefined;
  constructor(private readonly stageId: string) {
    this.signal = new AbortController();
    this.window = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, frame: false,
      webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    this.window.webContents.setFrameRate(30);
    this.window.webContents.on("console-message", (event) => { if (process.env.DEMO_VIDEO_DEBUG && !event.message.includes('video-host-event {"type":"snapshot"')) console.error(event.message); });
  }
  ready(): Promise<PrototypeStageSnapshotV1> {
    return this.readiness ??= this.wall(this.open());
  }
  private wall<T>(operation: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The capture stage did not respond within 10 seconds.")), 10_000);
      operation.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
    });
  }
  private async open(): Promise<PrototypeStageSnapshotV1> {
    await this.window.loadURL(hostSource(this.stageId));
    await this.window.webContents.executeJavaScript(`(()=>{const frame=document.querySelector('iframe');const channel=new MessageChannel();
      const requests=new Map();let sequence=0;let readyResolve,readyReject;const ready=new Promise((a,b)=>{readyResolve=a;readyReject=b});
      const state={ready,port:channel.port1,requests,send:(type,action,frame)=>{const requestId='request-'+(++sequence);return new Promise((a,b)=>{requests.set(requestId,{a,b});channel.port1.postMessage({type,instanceId:'video-capture',requestId,...(action?{action}:{}),...(frame===undefined?{}:{frame})});});}};
      channel.port1.onmessage=(event)=>{const data=event.data;if(data.type==='ready'){readyResolve(data.snapshot);return;}if(data.type==='error'&&!data.requestId){readyReject(new Error(data.error));return;}const request=requests.get(data.requestId);if(request&&(data.type==='result'||data.type==='snapshot'||data.type==='error')){requests.delete(data.requestId);if(data.type==='error')request.b(new Error(data.error));else request.a(data.snapshot);}};
      frame.contentWindow.postMessage({type:'hello',channel:'demo-creator:prototype-stage',instanceId:'video-capture'},'*',[channel.port2]);globalThis.__demoCapture=state;})();`, true);
    return await this.window.webContents.executeJavaScript(`globalThis.__demoCapture.ready`);
  }
  async dispatch(action: import("../shared/prototype-stage.js").PrototypeStageDispatchV1): Promise<PrototypeStageSnapshotV1> {
    const operation = this.window.webContents.executeJavaScript(`globalThis.__demoCapture.send('dispatch',${JSON.stringify(action)})`);
    return new Promise((resolve, reject) => {
      this.dispatchRemaining = 10_000; this.dispatchReject = reject; this.resume();
      operation.then((value) => { this.clearDispatch(); resolve(value); }, (error) => { this.clearDispatch(); reject(error); });
    });
  }
  private resume(): void {
    this.dispatchStarted = Date.now();
    this.dispatchTimer = setTimeout(() => { this.dispatchReject?.(new Error("The interaction did not settle within 10 seconds.")); this.close(); }, this.dispatchRemaining);
  }
  private clearDispatch(): void { if (this.dispatchTimer) clearTimeout(this.dispatchTimer); this.dispatchTimer = undefined; this.dispatchReject = undefined; }
  async clock(frame: number): Promise<void> {
    await this.wall(this.window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const state=globalThis.__demoCapture;const listener=(event)=>{if(event.data.type==='snapshot'&&!event.data.requestId){state.port.removeEventListener('message',listener);requestAnimationFrame(()=>requestAnimationFrame(resolve));}else if(event.data.type==='error'&&!event.data.requestId){state.port.removeEventListener('message',listener);reject(new Error(event.data.error));}};state.port.addEventListener('message',listener);state.port.postMessage({type:'clock',instanceId:'video-capture',frame:${frame}});})`));
  }
  async capture(): Promise<Buffer> {
    if (this.dispatchTimer) { clearTimeout(this.dispatchTimer); this.dispatchRemaining -= Date.now() - this.dispatchStarted; }
    try { return (await this.window.webContents.capturePage({ x: 0, y: 0, width: 1280, height: 720 })).toPNG(); }
    finally { if (this.dispatchReject) this.resume(); }
  }
  close(): void { this.clearDispatch(); if (!this.window.isDestroyed()) this.window.destroy(); }
}

export class DemoVideoExport {
  private readonly jobs = new Map<string, Job>();
  private pending: Pending | undefined;
  constructor(private readonly project: ProjectStore, private readonly prototypes: PrototypeWorkspace,
    private readonly tools: VideoToolsStore, private readonly speech: SpeechService) {}

  private context(job?: Job) {
    const context = this.project.getOpenProjectContext();
    if (job && (job.controller.signal.aborted || this.jobs.get(job.data.jobId) !== job)) throw new Error("Video export was cancelled.");
    if (job && (context.filePath !== job.projectPath || context.version !== job.data.version ||
      context.project.id !== job.edition.prototypeVersionRef?.projectId)) throw new Error("The project changed. Start a new export.");
    return context;
  }
  private active(job: Job | Pending): void { if (job.controller.signal.aborted) throw new Error("Video export was cancelled."); }
  private job(id: string, owner: number): Job {
    const job = this.jobs.get(id);
    if (!job || job.owner !== owner) throw new Error("This video export is not active in this window.");
    if (job.controller.signal.aborted) throw new Error("Video export was cancelled.");
    this.context(job);
    return job;
  }
  reserve(owner: number): string {
    if (this.pending || this.jobs.size) throw new Error("Another video export is active. Finish or cancel it first.");
    const id = randomUUID();
    this.pending = { id, owner, controller: new AbortController(), started: false };
    return id;
  }
  private async releasePending(pending: Pending): Promise<void> {
    pending.controller.abort();
    const stage = pending.stage;
    pending.stage = undefined;
    stage?.close();
    const tools = pending.tools;
    pending.tools = undefined;
    if (pending.toolClosed) await pending.toolClosed;
    if (tools) await tools.guard.close();
  }
  async start(request: DemoVideoStart, owner: number): Promise<DemoVideoJob | null> {
    const pending = this.pending;
    if (!pending || pending.id !== request.reservationId || pending.owner !== owner || pending.started) {
      throw new Error("This video export reservation is not active in this window.");
    }
    pending.started = true;
    const check = () => this.active(pending);
    let committed = false;
    try {
      const context = this.context();
      check();
      if (context.version !== request.version) throw new Error("The project changed. Save or reload it before export.");
      const edition = context.project.editions.find((item) => item.id === request.editionId);
      if (!edition || edition.reviewState !== "reviewed" || !edition.prototypeVersionRef) throw new Error("Save and review the Story and apply a Prototype before export.");
      const pin = edition.prototypeVersionRef;
      if (pin.projectId !== context.project.id) throw new Error("The applied Prototype belongs to another project.");
      const applied = await this.prototypes.loadAppliedPrototype(pin.prototypeId, pin.revision, pin.contentHash);
      check();
      if (request.captions) validateCaptionText(edition.story.cues);
      const tools = await this.tools.requireReady();
      if (pending.controller.signal.aborted) {
        await tools.guard.close();
        throw new Error("Video export was cancelled.");
      }
      pending.tools = tools;
      check();
      await this.checkTools(tools, request, pending);
      check();
      let speech: DemoVideoJob["speech"];
      if (request.mode === "narration") {
        const status = await this.speech.getStatus();
        check();
        if (!status.ready) throw new Error(status.reason);
        speech = { revision: status.revision, resourceId: status.resourceId, voice: status.voice, region: status.region };
        for (const [index, cue] of edition.story.cues.entries()) if (!cue.narration.trim()) throw new Error(`Cue ${index + 1} has no narration.`);
      }
      const stage = pending.stage = new CaptureStage(applied.stageId);
      await this.preflight(stage, edition, applied);
      if (pending.stage === stage) {
        pending.stage = undefined;
        stage.close();
      }
      check();
      const result = await dialog.showSaveDialog({ title: "Export video", defaultPath: `${edition.name.replace(/[<>:"/\\|?*]/gu, "-")}.mp4`,
        filters: [{ name: "MP4 video", extensions: ["mp4"] }] });
      check();
      if (result.canceled || !result.filePath) return null;
      const destination = path.resolve(result.filePath);
      if (path.extname(destination).toLowerCase() !== ".mp4") throw new Error("Choose a new .mp4 destination.");
      const relative = path.relative(path.dirname(context.filePath), destination);
      if (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)) throw new Error("Choose a destination outside the project.");
      try { await lstat(destination); throw new Error("That file exists. Choose a new MP4 path."); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      check();
      const jobId = pending.id;
      const data: DemoVideoJob = { jobId, editionId: edition.id, version: context.version, mode: request.mode,
        stageId: applied.stageId, cues: edition.story.cues.map((cue) => ({ cueId: cue.id, narration: cue.narration,
          actions: cue.actions.filter((action) => action.kind !== "hold").map((action) => ({ id: action.id, summary: action.summary })) })),
        ...(speech ? { speech } : {}), ...(request.captions ? { captions: true } : {}) };
      check();
      this.jobs.set(jobId, { data, edition: structuredClone(edition), applied, destination, controller: new AbortController(),
        tools, clips: new Map(), frame: 0, diagnostics: "", owner, projectPath: context.filePath, cues: new Map(), owned: new Set() });
      committed = true;
      return data;
    } finally {
      const stage = pending.stage;
      pending.stage = undefined;
      stage?.close();
      try {
        const tools = pending.tools;
        pending.tools = undefined;
        if (!committed) await tools?.guard.close();
      } finally {
        if (this.pending === pending) this.pending = undefined;
      }
    }
  }
  private async preflight(stage: CaptureStage, edition: Job["edition"], applied: DemoApplied): Promise<void> {
    await videoPreflight(edition, applied.manifest, () => ({ ready: stage.ready(), dispatch: (action) => stage.dispatch(action),
      clock: (frame) => stage.clock(frame), close: () => {} }));
  }
  private async checkTools(tools: NonNullable<Job["tools"]>, request: Pick<DemoVideoStart, "mode" | "captions">, job: Job | Pending): Promise<void> {
    const ffmpeg = await this.run(path.join(tools.directory, "ffmpeg.exe"), ["-hide_banner", "-encoders"], tools, job);
    if (!/\blibx264\b/u.test(ffmpeg)) throw new Error("FFmpeg needs the libx264 encoder. Check Settings > Video tools.");
    if (request.mode === "narration" && !/\baac\b/iu.test(ffmpeg)) throw new Error("FFmpeg needs the AAC encoder. Check Settings > Video tools.");
    if (request.captions) {
      if (!/\bmov_text\b/u.test(ffmpeg)) throw new Error("FFmpeg needs the mov_text encoder for captions. Check Settings > Video tools.");
      const filters = await this.run(path.join(tools.directory, "ffmpeg.exe"), ["-hide_banner", "-bsfs"], tools, job);
      if (!/^\s*setts\s*$/mu.test(filters)) throw new Error("FFmpeg needs the setts filter for captions. Check Settings > Video tools.");
    }
  }
  private async run(executable: string, args: string[], tools: NonNullable<Job["tools"]>, job: Job | Pending): Promise<string> {
    this.active(job);
    await tools.guard.check();
    this.active(job);
    const child = spawn(executable, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (data) => { output = (output + data.toString()).slice(-2_000_000); });
    child.stderr.on("data", (data) => { output = (output + data.toString()).slice(-2_000_000); });
    const closed = new Promise<{ code: number | null; error?: Error }>((resolve) => {
      let failure: Error | undefined;
      child.once("error", (error) => { failure = error; });
      child.once("close", (code) => { resolve({ code, ...(failure ? { error: failure } : {}) }); });
    });
    const abort = () => { if (child.exitCode === null && child.signalCode === null) child.kill(); };
    job.toolClosed = closed.then(() => undefined);
    job.controller.signal.addEventListener("abort", abort, { once: true });
    let result: Awaited<typeof closed>;
    try { result = await closed; } finally {
      job.controller.signal.removeEventListener("abort", abort);
    }
    this.active(job);
    if (result.error) throw result.error;
    if (result.code !== 0) throw new Error(`${path.basename(executable)} failed: ${output.slice(-500)}`);
    return output;
  }
  async generate(jobId: string, owner: number): Promise<DemoVideoClip[]> {
    const job = this.job(jobId, owner);
    if (job.data.mode !== "narration" || !job.data.speech) throw new Error("Choose Story narration first.");
    if (job.data.clips) return job.data.clips;
    const status = await this.speech.getStatus();
    if (!status.ready || status.revision !== job.data.speech.revision) throw new Error("Speech settings changed. Start a new export.");
    for (const [index, cue] of job.edition.story.cues.entries()) {
      this.context(job);
      const current = await this.speech.getStatus();
      if (!current.ready || current.revision !== job.data.speech.revision) throw new Error("Speech settings changed. Start a new export.");
      this.context(job);
      let clip: SpeechClip;
      try { clip = await this.speech.synthesize(cue.narration, current.revision, job.controller.signal); }
      catch (error) { throw new Error(`Cue ${index + 1}: ${error instanceof Error ? error.message : String(error)}`); }
      this.context(job);
      const latest = await this.speech.getStatus();
      if (!latest.ready || latest.revision !== job.data.speech.revision) throw new Error("Speech settings changed. Start a new export.");
      paddedSpeech(clip);
      job.clips.set(cue.id, clip);
    }
    job.data.clips = job.edition.story.cues.map((cue) => { const clip = job.clips.get(cue.id)!;
      return { cueId: cue.id, durationMs: paddedSpeech(clip).length / 48, words: clip.words }; });
    return job.data.clips;
  }
  async select(selection: DemoVideoSelection, owner: number): Promise<void> {
    const job = this.job(selection.jobId, owner);
    if (job.stage) { job.stage.close(); job.stage = undefined; }
    if (job.encoder) { await this.stopEncoder(job); }
    if (job.temp) { await this.removeTemps(job); job.temp = undefined; }
    if (job.data.mode === "narration") {
      if (!job.data.clips) throw new Error("Generate narration before capture.");
      validateVideoChoices(job.data, job.data.clips, selection.choices);
    }
    job.frame = 0;
    job.cues.clear();
    job.diagnostics = "";
    job.stage = new CaptureStage(job.applied.stageId);
    await job.stage.ready();
    await this.checkTools(job.tools!, job.data, job);
    const temp = path.join(path.dirname(job.destination), `.${path.basename(job.destination)}.${randomUUID()}.tmp.mp4`);
    const args = ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", "30", "-c:v", "png", "-i", "pipe:0"];
    args.push("-map", "0:v:0", "-an",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30", "-fps_mode", "cfr",
      "-movflags", "+faststart", temp);
    await job.tools!.guard.check();
    this.active(job);
    job.creating = this.writeTemp(job, temp);
    await job.creating;
    job.temp = temp;
    this.active(job);
    const encoder = spawn(path.join(job.tools!.directory, "ffmpeg.exe"), args, { shell: false, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    job.encoder = encoder;
    encoder.stderr.on("data", (data) => { job.diagnostics = (job.diagnostics + data.toString()).slice(-4000); });
    encoder.on("error", (error) => { job.diagnostics = error.message; });
    job.encoderClosed = new Promise<void>((resolve) => encoder.once("close", () => resolve()));
    job.encoding = job.encoderClosed.then(() => {
      if (encoder.exitCode !== 0) throw new Error(`FFmpeg failed: ${job.diagnostics}`);
    });
    void job.encoding.catch(() => undefined);
  }
  async stage(id: string, owner: number, operation: "ready" | "dispatch" | "clock", action?: import("../shared/prototype-stage.js").PrototypeStageDispatchV1, frame?: number): Promise<PrototypeStageSnapshotV1 | undefined> {
    const job = this.job(id, owner);
    if (!job.stage) throw new Error("Choose timing before capture.");
    if (operation === "ready") return job.stage.ready();
    if (operation === "dispatch" && action) return job.stage.dispatch(action);
    if (operation === "clock" && frame !== undefined) { await job.stage.clock(frame); return undefined; }
    throw new Error("Invalid capture stage operation.");
  }
  async frame(id: string, owner: number, frame: number): Promise<void> {
    const job = this.job(id, owner);
    if (!job.stage || !job.encoder || job.frame !== frame) throw new Error("Capture frames must arrive in order.");
    if (frame > 300 * 30) throw new Error("Video export exceeds its five-minute limit.");
    const image = await job.stage.capture();
    await new Promise<void>((resolve, reject) => {
      job.encoder!.stdin.write(image, (error) => error ? reject(error) : resolve());
    });
    job.frame++;
  }
  cue(id: string, owner: number, cueId: string, frame: number): void {
    const job = this.job(id, owner);
    if (!job.edition.story.cues.some((cue) => cue.id === cueId) || frame !== job.frame || job.cues.has(cueId)) throw new Error("The capture cue frame is invalid.");
    if (job.data.captions && job.edition.story.cues[job.cues.size]?.id !== cueId) {
      throw new Error("Capture caption cues in Story order.");
    }
    job.cues.set(cueId, frame);
  }
  async finish(id: string, owner: number): Promise<string> {
    const job = this.job(id, owner);
    if (job.publishing) return job.publishing;
    job.publishing = this.publish(job);
    try { return await job.publishing; } finally { await this.cleanup(job); }
  }
  private async publish(job: Job): Promise<string> {
    if (!job.encoder || !job.temp || !job.frame) throw new Error("Capture did not produce frames.");
    job.encoder.stdin.end();
    await job.encoding;
    this.active(job);
    const captions = job.data.captions ? captionTimings(job.edition.story.cues, job.cues, job.frame) : undefined;
    const narrated = job.data.mode === "narration";
    if (narrated) {
      const chunks: Buffer[] = []; let samples = 0;
      for (const cue of job.edition.story.cues) {
        const start = job.cues.get(cue.id);
        if (start === undefined) throw new Error(`Cue "${cue.id}" has no captured start frame.`);
        const gap = start * 800 - samples;
        if (gap < 0) throw new Error(`Cue "${cue.id}" overlaps the preceding audio.`);
        chunks.push(Buffer.alloc(gap * 2)); samples += gap;
        const clip = paddedSpeech(job.clips.get(cue.id)!); chunks.push(clip); samples += clip.length / 2;
      }
      const gap = job.frame * 800 - samples;
      if (gap < 0) throw new Error("Narration exceeds the captured video.");
      chunks.push(Buffer.alloc(gap * 2));
      await this.writeTemp(job, `${job.temp}.pcm`, Buffer.concat(chunks));
    }
    if (narrated || captions) {
      if (captions) await this.writeTemp(job, `${job.temp}.srt`, captionSrt(captions));
      const muxed = `${job.temp}.mux.mp4`;
      await this.writeTemp(job, muxed);
      const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", job.temp];
      if (narrated) args.push("-f", "s16le", "-ar", "24000", "-ac", "1", "-i", `${job.temp}.pcm`);
      if (captions) args.push("-f", "srt", "-i", `${job.temp}.srt`);
      args.push("-map", "0:v:0");
      if (narrated) args.push("-map", "1:a:0");
      if (captions) args.push("-map", narrated ? "2:s:0" : "1:s:0");
      args.push("-c:v", "copy");
      if (narrated) args.push("-c:a", "aac", "-b:a", "128k");
      if (captions) args.push("-c:s", "mov_text", "-bsf:s", "setts=time_base=1/30");
      else args.push("-shortest");
      args.push(muxed);
      await this.run(path.join(job.tools!.directory, "ffmpeg.exe"), args, job.tools!, job);
      if (captions) await this.writeAndVerifyCaptions(job, muxed, captions);
      await this.removeTemp(job, job.temp); job.temp = muxed;
    }
    await this.verify(job);
    this.context(job);
    try { await link(job.temp, job.destination); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("That file exists. Choose a new MP4 path.");
      throw error;
    }
    return job.destination;
  }
  private async writeTemp(job: Job, file: string, data?: Buffer | string): Promise<void> {
    this.active(job);
    const handle = await open(file, "wx");
    job.owned.add(file);
    try { if (data !== undefined) await handle.writeFile(data); } finally { await handle.close(); }
  }
  private async removeTemp(job: Job, file: string): Promise<void> {
    if (job.owned.has(file)) { await rm(file, { force: true }); job.owned.delete(file); }
  }
  private async removeTemps(job: Job): Promise<void> {
    await Promise.all([...job.owned].map((file) => this.removeTemp(job, file)));
  }
  private async writeAndVerifyCaptions(job: Job, file: string, cues: CaptionCue[]): Promise<void> {
    const probe = () => this.run(path.join(job.tools!.directory, "ffprobe.exe"),
      ["-v", "error", "-select_streams", "s", "-show_entries", "packet=pos,size,pts,duration:stream=codec_name,time_base", "-of", "json=compact=1", file], job.tools!, job);
    const initial = captionPackets(await probe(), cues);
    await captionSamples(file, initial, cues, true, () => this.active(job));
    const final = captionPackets(await probe(), cues);
    await captionSamples(file, final, cues, false, () => this.active(job));
    await this.run(path.join(job.tools!.directory, "ffmpeg.exe"),
      ["-v", "error", "-xerror", "-i", file, "-map", "0:s:0", "-c:s", "srt", "-f", "null", "-"], job.tools!, job);
  }
  private async verify(job: Job): Promise<void> {
    const probe = JSON.parse(await this.run(path.join(job.tools!.directory, "ffprobe.exe"),
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", job.temp!], job.tools!, job));
    const streams = probe.streams as Array<{ codec_type: string; codec_name: string; width: number; height: number; r_frame_rate: string; nb_frames?: string; duration?: string; sample_rate?: string }>;
    const video = streams.find((item) => item.codec_type === "video");
    const audio = streams.filter((item) => item.codec_type === "audio");
    const subtitles = streams.filter((item) => item.codec_type === "subtitle");
    if (!video || video.codec_name !== "h264" || video.width !== 1280 || video.height !== 720 || video.r_frame_rate !== "30/1" ||
      !Number.isFinite(Number(video.duration)) || Number(video.nb_frames) !== job.frame || Math.abs(Number(video.duration) - job.frame / 30) > 1 / 30 ||
      (job.data.mode === "silent" ? audio.length !== 0 : audio.length !== 1 || audio[0]!.codec_name !== "aac" || audio[0]!.sample_rate !== "24000")) {
      throw new Error("The encoded MP4 failed dimensions, frame count, cadence, duration or track verification.");
    }
    if (job.data.mode === "narration" && (!Number.isFinite(Number(audio[0]!.duration)) || Math.abs(Number(audio[0]!.duration) - job.frame / 30) > 1 / 30)) throw new Error("Narration duration does not match the video.");
    if (job.data.captions ? subtitles.length !== 1 || subtitles[0]!.codec_name !== "mov_text" : subtitles.length !== 0) throw new Error("The encoded MP4 failed caption track verification.");
    const decoded = await this.run(path.join(job.tools!.directory, "ffmpeg.exe"), ["-v", "error", "-xerror", "-i", job.temp!, "-f", "null", "-"], job.tools!, job);
    if (decoded.trim()) throw new Error(`The encoded MP4 failed decoding: ${decoded.trim()}`);
  }
  private async stopEncoder(job: Job): Promise<void> {
    const encoder = job.encoder;
    if (!encoder) return;
    if (encoder.exitCode === null && encoder.signalCode === null) encoder.kill();
    await job.encoderClosed; job.encoder = undefined;
  }
  private async cleanup(job: Job): Promise<void> {
    if (job.cleanup) return job.cleanup;
    job.cleanup = (async () => {
      try {
        job.stage?.close(); await this.stopEncoder(job);
        await job.toolClosed;
        // Selection reports create errors. Wait for the file handle before removing a cancelled capture.
        if (job.creating) await Promise.allSettled([job.creating]);
        await this.removeTemps(job);
      } finally { try { await job.tools?.guard.close(); } finally { this.jobs.delete(job.data.jobId); } }
    })();
    return job.cleanup;
  }
  async cancel(id: string, owner: number): Promise<void> {
    const pending = this.pending;
    if (pending?.id === id && pending.owner === owner) {
      if (this.pending === pending) this.pending = undefined;
      await this.releasePending(pending);
      return;
    }
    const job = this.jobs.get(id);
    if (!job || job.owner !== owner) return;
    job.controller.abort();
    await this.stopEncoder(job);
    if (job.publishing) await job.publishing.catch(() => undefined);
    await this.cleanup(job);
  }
  async failure(id: string, owner: number): Promise<void> { await this.cancel(id, owner); }
  async closeOwner(owner: number): Promise<void> {
    const ids = [...this.jobs.values()].filter((job) => job.owner === owner).map((job) => job.data.jobId);
    if (this.pending?.owner === owner) ids.push(this.pending.id);
    await Promise.all(ids.map((id) => this.cancel(id, owner)));
  }
}

export function registerDemoVideoIpc(ipc: Pick<IpcMain, "handle">, trusted: (event: Electron.IpcMainInvokeEvent) => void,
  service: DemoVideoExport): void {
  const owner = (event: Electron.IpcMainInvokeEvent) => { trusted(event); return event.sender.id; };
  ipc.handle(demoVideoChannels.reserve, (event) => service.reserve(owner(event)));
  ipc.handle(demoVideoChannels.start, (event, request) => service.start(demoVideoStartSchema.parse(request), owner(event)));
  ipc.handle(demoVideoChannels.speech, (event, id) => service.generate(id, owner(event)));
  ipc.handle(demoVideoChannels.select, (event, request) => service.select(demoVideoSelectionSchema.parse(request), owner(event)));
  ipc.handle(demoVideoChannels.frame, async (event, request) => {
    const parsed = demoVideoFrameSchema.parse(request);
    await service.frame(parsed.jobId, owner(event), parsed.frame);
  });
  ipc.handle(demoVideoChannels.finish, (event, id) => service.finish(id, owner(event)));
  ipc.handle(demoVideoChannels.cue, (event, request) => { const parsed = demoVideoCueSchema.parse(request); return service.cue(parsed.jobId, owner(event), parsed.cueId, parsed.frame); });
  ipc.handle(demoVideoChannels.stage, (event, request) => {
    const parsed = demoVideoStageSchema.parse(request);
    return service.stage(parsed.jobId, owner(event), parsed.operation, parsed.action, parsed.frame);
  });
  ipc.handle(demoVideoChannels.cancel, (event, id) => service.cancel(id, owner(event)));
}
