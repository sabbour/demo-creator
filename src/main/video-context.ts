import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ProjectStore } from "./project-store.js";

export const videoLimits = Object.freeze({
  durationSeconds: 60, sourceBytes: 50 * 1024 * 1024, sourcePixels: 8_294_400,
  frames: 8, scanFps: 4, scanWidth: 320, scanHeight: 180, frameWidth: 1920,
  audioBytes: 24 * 1024 * 1024, subprocessMs: 20000, totalMs: 180000,
  outputBytes: 80 * 1024 * 1024, toolBytes: 256 * 1024 * 1024
});
const processingSettings = Object.freeze({
  algorithm: "source-pts-ocr-prioritized-triplets-v1", scanPixelThreshold: 20,
  scanMinimumChangedPixels: 8, scanMinimumScore: 0.0005, changeContextSeconds: 0.25,
  distinctEventSeconds: 0.75, ocr: "Windows.Media.Ocr/en-US",
  audio: "all-channel PCM f32le 48kHz; 100ms RMS/ZCR candidate intervals; no speech claim"
});
export interface VideoProcessOptions {
  maxBytes: number; timeoutMs: number; checkCancelled: () => void;
}
export type VideoRunner = (executable: string, args: string[], options: VideoProcessOptions) => Promise<Buffer>;
export const runVideoProcess: VideoRunner = (executable, args, options) => new Promise((resolve, reject) => {
  options.checkCancelled();
  const child = spawn(executable, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  const chunks: Buffer[] = [];
  let bytes = 0, diagnostics = 0;
  let failure: Error | undefined;
  const stop = (error: Error) => { failure ??= error; child.kill(); };
  const timer = setTimeout(() => stop(new Error("Local video processing timed out.")), options.timeoutMs);
  const cancellation = setInterval(() => {
    try { options.checkCancelled(); } catch { stop(new Error("Local video processing was cancelled.")); }
  }, 50);
  child.stdout.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > options.maxBytes) stop(new Error("Local video processing exceeded its output byte limit."));
    else chunks.push(chunk);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    diagnostics += chunk.length;
    if (diagnostics > 65536) stop(new Error("Local video diagnostic limit exceeded."));
  });
  child.on("error", () => { failure = new Error(`Fixed video dependency could not start: ${path.basename(executable)}.`); });
  child.on("close", (code) => {
    clearTimeout(timer); clearInterval(cancellation);
    if (failure) reject(failure);
    else if (code !== 0) reject(new Error(`Fixed video dependency failed: ${path.basename(executable)}. No content was sent.`));
    else resolve(Buffer.concat(chunks));
  });
});

export interface VideoToolManifest {
  schemaVersion: 1;
  distributionApproved: boolean;
  provenance: string;
  license: string;
  files: { name: "ffmpeg.exe" | "ffprobe.exe"; sha256: string; byteLength: number; version: string }[];
}
export interface OcrObservation {
  text: string;
  box: { x: number; y: number; width: number; height: number };
  confidence: null;
}
export interface LocalVideoSettings {
  toolDirectory: string;
  verifiedToolManifest: VideoToolManifest;
  videoToolGuard: { check: () => Promise<void>; close: () => Promise<void> };
  workDirectory: string;
  packaged: boolean;
  outputDirectory: string;
  sourceSha256: string;
  binding: { resourceId: string; projectPath: string; projectVersion: string };
  assertCurrent: () => Promise<void>;
  checkCancelled?: () => void;
}
export interface LocalVideoEvidence {
  schemaVersion: 1;
  sourceSha256: string;
  sourceByteLength: number;
  binding: LocalVideoSettings["binding"];
  settingsHash: string;
  processing: { tools: VideoToolManifest; ocr: string; limits: typeof videoLimits; settings: typeof processingSettings; localOnly: true };
  probe: VideoMetadata;
  frames: Array<{
    id: string; timestampSeconds: number; file: string; sha256: string; width: number; height: number;
    method: "adaptive" | "uniform"; ocr: OcrObservation[]; duplicateOf?: string;
    crop?: { file: string; sha256: string; parentId: string; box: OcrObservation["box"]; ocr: OcrObservation[] };
  }>;
  candidates: ChangeCandidate[];
  comparison: { budget: number; adaptiveTimestamps: number[]; uniformTimestamps: number[] };
  audio: AudioClassification;
  gaps: string[];
  measurements: { elapsedMs: number; sampledPeakRssBytes: number; outputBytes: number };
}
export interface VideoMetadata {
  duration: number; width: number; height: number; codec: string; frameRate: string;
  audioChannels: number; audioSampleRate: number;
}
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

async function regularFile(file: string): Promise<void> {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("Video inputs and tools must be regular files, not links.");
}

export async function inspectVideoTools(directory: string, packaged: boolean, check: () => void = () => {},
  externalManifest?: VideoToolManifest): Promise<VideoToolManifest> {
  if (!path.isAbsolute(directory)) throw new Error("Video tools need a fixed absolute package directory.");
  if ((await lstat(directory)).isSymbolicLink()) throw new Error("Video tool directory must not be a link.");
  let manifest = externalManifest;
  if (!manifest) {
    if (packaged) throw new Error("Video tools are not Ready. Select and verify external decoders in Settings.");
    const manifestPath = path.join(directory, "manifest.json");
    await regularFile(manifestPath);
    if ((await lstat(manifestPath)).size > 16384) throw new Error("Video tool manifest exceeds its limit.");
    manifest = JSON.parse(await readFile(manifestPath, "utf8")) as VideoToolManifest;
  }
  if (!manifest) throw new Error("The fixed decoder manifest is invalid.");
  validateVideoToolManifest(manifest);
  for (const file of manifest.files) {
    const location = path.join(directory, file.name);
    await regularFile(location);
    if ((await lstat(location)).size !== file.byteLength) throw new Error("A fixed decoder binary failed its size/hash check.");
    const digest = createHash("sha256");
    let bytes = 0;
    for await (const chunk of createReadStream(location, { highWaterMark: 1024 * 1024 })) {
      check(); bytes += chunk.length;
      if (bytes > file.byteLength) throw new Error("A fixed decoder binary changed during verification.");
      digest.update(chunk);
    }
    if (bytes !== file.byteLength || digest.digest("hex") !== file.sha256) {
      throw new Error("A fixed decoder binary failed its size/hash check.");
    }
  }
  return manifest;
}

export function validateVideoToolManifest(manifest: VideoToolManifest): VideoToolManifest {
  if (!manifest || manifest.schemaVersion !== 1 || typeof manifest.distributionApproved !== "boolean" ||
      typeof manifest.provenance !== "string" || !manifest.provenance ||
      typeof manifest.license !== "string" || !manifest.license ||
      !Array.isArray(manifest.files) || manifest.files.length !== 2 ||
      new Set(manifest.files.map((file) => file.name)).size !== 2 ||
      manifest.files.some((file) => !["ffmpeg.exe", "ffprobe.exe"].includes(file.name) ||
        !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.byteLength) || file.byteLength <= 0 || file.byteLength > videoLimits.toolBytes ||
        typeof file.version !== "string" || !file.version)) {
    throw new Error("The fixed decoder manifest is invalid.");
  }
  return manifest;
}

export function videoSampleTimes(duration: number, budget: number = videoLimits.frames): number[] {
  if (!Number.isFinite(duration) || duration <= 0 || duration > videoLimits.durationSeconds ||
      !Number.isInteger(budget) || budget < 2 || budget > videoLimits.frames) {
    throw new Error("Video must be at most 60 seconds with a frame budget of 2 to 8.");
  }
  const end = Math.max(0, duration - Math.min(0.1, duration / 10));
  return Array.from({ length: budget }, (_, index) => Number((end * index / (budget - 1)).toFixed(3)));
}

export function parseVideoMetadata(bytes: Buffer): VideoMetadata {
  const metadata = JSON.parse(bytes.toString("utf8")) as {
    format?: { duration?: string }; streams?: Array<{
      codec_type?: string; codec_name?: string; width?: number; height?: number;
      channels?: number; sample_rate?: string; avg_frame_rate?: string;
    }>;
  };
  const videos = metadata.streams?.filter((item) => item.codec_type === "video") ?? [];
  const audio = metadata.streams?.filter((item) => item.codec_type === "audio") ?? [];
  const duration = Number(metadata.format?.duration);
  videoSampleTimes(duration);
  const video = videos[0];
  const [rateNumerator, rateDenominator] = (video?.avg_frame_rate ?? "").split("/").map(Number);
  const frameRate = (rateNumerator ?? NaN) / (rateDenominator ?? NaN);
  if (videos.length !== 1 || !video?.width || !video.height ||
      !Number.isInteger(video.width) || !Number.isInteger(video.height) ||
      video.width < 1 || video.height < 1 || video.width * video.height > videoLimits.sourcePixels ||
      !Number.isFinite(frameRate) || frameRate <= 0 || frameRate > 60 ||
      !["h264", "hevc", "vp8", "vp9", "av1"].includes(video.codec_name ?? "") || audio.length > 1 ||
      audio.some((item) => !Number.isInteger(item.channels) || !item.channels || item.channels > 2 ||
        !Number.isFinite(Number(item.sample_rate)) || Number(item.sample_rate) > 48000 || Number(item.sample_rate) <= 0)) {
    throw new Error("Unsupported video codec, pixels, frame rate, or audio streams. Limits: 8,294,400 pixels, 60 fps, and at most stereo/48 kHz audio.");
  }
  return { duration, width: video.width, height: video.height, codec: video.codec_name!,
    frameRate: video.avg_frame_rate ?? "unknown", audioChannels: audio[0]?.channels ?? 0,
    audioSampleRate: Number(audio[0]?.sample_rate ?? 0) };
}

export function parseVideoFrameTimes(bytes: Buffer, duration: number): number[] {
  const values = bytes.toString("utf8").split(/\r?\n/).filter((line) => /^\d/.test(line))
    .map((line) => Number(line.split(",")[0]));
  if (values.length < 2 || values.length > videoLimits.durationSeconds * 60 + 2 ||
      values[0]! > 0.1 || values.some((time, index) => !Number.isFinite(time) || time < 0 ||
        time > duration || (index > 0 && time <= values[index - 1]!))) {
    throw new Error("Unsupported or excessive video frame timestamps. At least two frames and a zero-based clock are required.");
  }
  return values;
}

export function alignVideoTimes(requested: number[], frameTimes: number[]): number[] {
  const nearest = (time: number) => frameTimes.reduce((best, candidate) =>
    Math.abs(candidate - time) < Math.abs(best - time) ? candidate : best);
  const aligned = [...new Set(requested.map(nearest))];
  for (const time of frameTimes) {
    if (aligned.length >= Math.min(requested.length, frameTimes.length)) break;
    if (!aligned.includes(time)) aligned.push(time);
  }
  return aligned.sort((a, b) => a - b);
}

export interface ChangeCandidate {
  timestampSeconds: number; score: number; changedFraction: number;
  box: OcrObservation["box"];
  ocrChange?: { beforeFrameId: string; afterFrameId: string; uncertain: true };
}
export function findVideoChanges(scan: Buffer, duration: number, clockOffset: number = 0): ChangeCandidate[] {
  const pixels = videoLimits.scanWidth * videoLimits.scanHeight;
  if (!scan.length || scan.length % pixels || scan.length / pixels > Math.ceil(videoLimits.durationSeconds * videoLimits.scanFps) + 1) {
    throw new Error("Invalid or excessive video scan.");
  }
  const candidates: ChangeCandidate[] = [];
  for (let frame = 1; frame < scan.length / pixels; frame++) {
    let total = 0, changed = 0, left = 320, top = 180, right = 0, bottom = 0;
    for (let index = 0; index < pixels; index++) {
      const difference = Math.abs(scan[frame * pixels + index]! - scan[(frame - 1) * pixels + index]!);
      total += difference;
      if (difference > processingSettings.scanPixelThreshold) {
        changed++;
        const x = index % 320, y = Math.floor(index / 320);
        left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
    const fraction = changed / pixels, score = total / (pixels * 255);
    if (clockOffset + frame / videoLimits.scanFps < duration && changed >= processingSettings.scanMinimumChangedPixels &&
        (score >= processingSettings.scanMinimumScore || fraction >= processingSettings.scanMinimumScore)) {
      candidates.push({ timestampSeconds: clockOffset + frame / videoLimits.scanFps,
        score: Number(score.toFixed(6)), changedFraction: Number(fraction.toFixed(6)),
        box: { x: left / 320, y: top / 180, width: (right - left + 1) / 320, height: (bottom - top + 1) / 180 } });
    }
  }
  return candidates;
}

export function selectAdaptiveTimes(candidates: ChangeCandidate[], duration: number, budget: number = videoLimits.frames): number[] {
  const uniform = videoSampleTimes(duration, budget);
  const selected = [0, uniform.at(-1)!];
  const events: number[] = [];
  for (const candidate of [...candidates].sort((a, b) =>
    Number(Boolean(b.ocrChange)) - Number(Boolean(a.ocrChange)) || b.score - a.score || a.timestampSeconds - b.timestampSeconds)) {
    if (selected.length >= budget) break;
    if (events.some((time) => Math.abs(time - candidate.timestampSeconds) < processingSettings.distinctEventSeconds)) continue;
    const triplet = [-processingSettings.changeContextSeconds, 0, processingSettings.changeContextSeconds].map((offset) => Number(Math.max(0,
      Math.min(uniform.at(-1)!, candidate.timestampSeconds + offset)).toFixed(3)))
      .filter((time, index, times) => times.indexOf(time) === index &&
        selected.every((existing) => Math.abs(existing - time) >= 0.2));
    if (selected.length + triplet.length <= budget) {
      selected.push(...triplet);
      events.push(candidate.timestampSeconds);
    }
  }
  for (const time of uniform) {
    if (selected.length >= budget) break;
    if (selected.every((existing) => Math.abs(existing - time) >= 0.05)) selected.push(time);
  }
  return selected.sort((a, b) => a - b);
}

export function addOcrChangeSignals(candidates: ChangeCandidate[], frames: LocalVideoEvidence["frames"]): void {
  const ordered = [...frames].sort((a, b) => a.timestampSeconds - b.timestampSeconds);
  for (let index = 1; index < ordered.length; index++) {
    const before = ordered[index - 1]!, after = ordered[index]!;
    const text = (frame: typeof before) => frame.ocr.map((word) => word.text).join(" ").replace(/\s+/g, " ").trim();
    if (text(before) === text(after)) continue;
    for (const candidate of candidates) {
      if (candidate.timestampSeconds > before.timestampSeconds && candidate.timestampSeconds <= after.timestampSeconds) {
        candidate.ocrChange = { beforeFrameId: before.id, afterFrameId: after.id, uncertain: true };
      }
    }
  }
}

export interface AudioClassification {
  status: "absent" | "silent" | "near-silent" | "unclear";
  method: string;
  channels: number;
  peak?: number;
  rms?: number;
  candidateSpeechIntervals: Array<{ startSeconds: number; endSeconds: number }>;
  limitations: string[];
}
export function classifyVideoAudio(bytes: Buffer, channels: number): AudioClassification {
  if (!Number.isInteger(channels) || channels < 0 || channels > 2 || bytes.length > videoLimits.audioBytes) {
    throw new Error("Decoded audio exceeds its channel or byte limits.");
  }
  if (!channels) return { status: "absent", method: "FFprobe stream inventory", channels: 0,
    candidateSpeechIntervals: [], limitations: ["No audio stream."] };
  if (!bytes.length || bytes.length % (4 * channels)) throw new Error("Decoded audio is empty or incomplete.");
  let sum = 0, peak = 0;
  const intervals: AudioClassification["candidateSpeechIntervals"] = [];
  const block = 4800 * channels;
  for (let start = 0; start < bytes.length / 4; start += block) {
    let blockSum = 0, crossings = 0;
    const previous = Array<number>(channels).fill(0);
    const count = Math.min(block, bytes.length / 4 - start);
    for (let index = 0; index < count; index++) {
      const sample = bytes.readFloatLE((start + index) * 4);
      if (!Number.isFinite(sample) || Math.abs(sample) > 1.01) throw new Error("Invalid decoded audio sample.");
      peak = Math.max(peak, Math.abs(sample)); sum += sample * sample; blockSum += sample * sample;
      const channel = index % channels;
      if ((sample >= 0) !== (previous[channel]! >= 0)) crossings++;
      previous[channel] = sample;
    }
    const rms = Math.sqrt(blockSum / count), zcr = crossings / count;
    if (rms > 0.005 && zcr > 0.002 && zcr < 0.3) {
      const startSeconds = start / channels / 48000, endSeconds = (start + count) / channels / 48000;
      const last = intervals.at(-1);
      if (last && startSeconds - last.endSeconds < 0.11) last.endSeconds = endSeconds;
      else intervals.push({ startSeconds, endSeconds });
    }
  }
  const rms = Math.sqrt(sum / (bytes.length / 4));
  return { status: peak === 0 ? "silent" : rms < 0.0001 && peak < 0.001 ? "near-silent" : "unclear",
    method: "Full-channel 48kHz float PCM; digital zero; near-silent RMS<0.0001 and peak<0.001; 100ms activity candidates RMS>0.005 and zero-crossing fraction>0.002,<0.3",
    channels, peak, rms, candidateSpeechIntervals: intervals,
    limitations: ["Activity candidates are not a speech detector or transcript. Audible material stays unclear until Phase C; music and noise may trigger candidates."] };
}

const powershellPath = () => path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
export const windowsOcrScript = String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime]
function Await($operation,[Type]$type) {
  $method=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'} | Select-Object -First 1
  $task=$method.MakeGenericMethod($type).Invoke($null,@($operation));$task.Wait();$task.Result
}
$language=[Windows.Globalization.Language,Windows.Foundation,ContentType=WindowsRuntime]::new('en-US')
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
if ($null -eq $engine) {throw 'Windows OCR en-US language is unavailable.'}
if ($env:DEMO_VIDEO_OCR_FILE) {throw 'Environment OCR overrides are not supported.'}
$file=Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imagePath)) ([Windows.Storage.StorageFile])
$stream=Await ($file.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime])
try {
  $decoder=Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap=Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  try {
    $result=Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $words=@()
    foreach($line in $result.Lines) {foreach($word in $line.Words) {
      $r=$word.BoundingRect
      $words+=@{text=$word.Text;box=@{x=$r.X/$bitmap.PixelWidth;y=$r.Y/$bitmap.PixelHeight;width=$r.Width/$bitmap.PixelWidth;height=$r.Height/$bitmap.PixelHeight};confidence=$null}
    }}
    @{engine='Windows.Media.Ocr';language='en-US';width=$bitmap.PixelWidth;height=$bitmap.PixelHeight;words=$words} | ConvertTo-Json -Depth 6 -Compress
  } finally {$bitmap.Dispose()}
} finally {$stream.Dispose()}
`;

export function parseVideoOcr(bytes: Buffer): { width: number; height: number; words: OcrObservation[] } {
  const result = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")) as {
    width: number; height: number; words: OcrObservation[];
  };
  if (!Number.isInteger(result.width) || result.width <= 0 || result.width > 4096 ||
      !Number.isInteger(result.height) || result.height <= 0 || result.height > 4096 ||
      !Array.isArray(result.words) || result.words.length > 5000 ||
      result.words.some((item) => typeof item.text !== "string" || item.text.length > 1000 ||
        item.confidence !== null || !item.box || Object.keys(item.box).length !== 4 ||
        [item.box.x, item.box.y, item.box.width, item.box.height].some((value) =>
          typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1.01) ||
        item.box.x + item.box.width > 1.01 || item.box.y + item.box.height > 1.01)) {
    throw new Error("Invalid or excessive local OCR result.");
  }
  return result;
}

export async function recognizeVideoImage(imagePath: string, runner: VideoRunner = runVideoProcess,
  checkCancelled: () => void = () => {}): Promise<ReturnType<typeof parseVideoOcr>> {
  if (!path.isAbsolute(imagePath)) throw new Error("OCR requires an absolute local image path.");
  const script = `$imagePath='${imagePath.replaceAll("'", "''")}';${windowsOcrScript}`;
  return parseVideoOcr(await runner(powershellPath(), ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(script, "utf16le").toString("base64")],
  { maxBytes: 1024 * 1024, timeoutMs: videoLimits.subprocessMs, checkCancelled }));
}

export async function extractLocalVideoEvidence(sourceFile: string, settings: LocalVideoSettings,
  runner: VideoRunner = runVideoProcess): Promise<LocalVideoEvidence> {
  try {
    await settings.videoToolGuard.check();
    return await extractLocalVideoEvidenceWithGuard(sourceFile, settings, runner);
  } finally {
    await settings.videoToolGuard.close();
  }
}

async function extractLocalVideoEvidenceWithGuard(sourceFile: string, settings: LocalVideoSettings,
  runner: VideoRunner = runVideoProcess): Promise<LocalVideoEvidence> {
  const started = Date.now(), deadline = started + videoLimits.totalMs;
  let peakRss = process.memoryUsage().rss, outputBytes = 0;
  const check = () => {
    settings.checkCancelled?.();
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
    if (Date.now() > deadline) throw new Error("Local extraction exceeded its total time limit.");
  };
  check();
  await settings.assertCurrent();
  await regularFile(sourceFile);
  const canonicalSource = await realpath(sourceFile);
  const sourceSize = (await lstat(sourceFile)).size;
  if (!sourceSize || sourceSize > videoLimits.sourceBytes || ![".mp4", ".webm"].includes(path.extname(sourceFile).toLowerCase())) {
    throw new Error("Local extraction needs an MP4/WebM up to 50 MiB.");
  }
  const original = await readFile(sourceFile), sourceSha256 = hash(original);
  if (sourceSha256 !== settings.sourceSha256) throw new Error("Video source hash changed before extraction.");
  const toolDirectory = settings.toolDirectory;
  const tools = validateVideoToolManifest(settings.verifiedToolManifest);
  await settings.videoToolGuard.check();
  const settingsHash = hash(JSON.stringify({ limits: videoLimits, tools, settings: processingSettings }));
  const work = path.join(settings.workDirectory, randomUUID());
  const stage = path.join(work, "evidence");
  await mkdir(stage, { recursive: true, mode: 0o700 });
  const execute = async (exe: string, args: string[], maxBytes: number) => {
    check();
    await settings.videoToolGuard.check();
    const output = await runner(exe, args, {
      maxBytes, timeoutMs: Math.min(videoLimits.subprocessMs, deadline - Date.now()), checkCancelled: check
    });
    await settings.videoToolGuard.check();
    return output;
  };
  const ffmpeg = path.join(toolDirectory, "ffmpeg.exe"), ffprobe = path.join(toolDirectory, "ffprobe.exe");
  const flags = ["-hide_banner", "-loglevel", "error", "-nostdin", "-threads", "1", "-max_alloc", "67108864", "-protocol_whitelist", "file,pipe"];
  const save = async (filename: string, bytes: Buffer | string) => {
    outputBytes += Buffer.byteLength(bytes);
    if (outputBytes > videoLimits.outputBytes) throw new Error("Local evidence output limit exceeded.");
    await writeFile(path.join(stage, filename), bytes, { flag: "wx" });
  };
  try {
    const source = path.join(work, "source" + path.extname(sourceFile).toLowerCase());
    await writeFile(source, original, { flag: "wx" });
    const probe = parseVideoMetadata(await execute(ffprobe, ["-v", "error", "-max_alloc", "67108864", "-protocol_whitelist", "file,pipe",
      "-show_entries", "format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,channels,sample_rate", "-of", "json", source], 65536));
    const frameTimes = parseVideoFrameTimes(await execute(ffprobe, ["-v", "error", "-threads", "1", "-max_alloc", "67108864", "-protocol_whitelist", "file,pipe",
      "-select_streams", "v:0", "-show_entries", "frame=best_effort_timestamp_time", "-of", "csv=p=0", source], 512 * 1024), probe.duration);
    const scan = await execute(ffmpeg, [...flags, "-i", source, "-map", "0:v:0", "-an", "-t", String(videoLimits.durationSeconds + 1),
      "-vf", `setpts=PTS-STARTPTS,fps=${videoLimits.scanFps},scale=320:180`, "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"],
    320 * 180 * (videoLimits.durationSeconds * videoLimits.scanFps + 1));
    const candidates = findVideoChanges(scan, probe.duration, frameTimes[0]!);
    let adaptive: number[] = [];
    const uniform = alignVideoTimes(videoSampleTimes(probe.duration), frameTimes);
    const frames: LocalVideoEvidence["frames"] = [];
    const ocr = async (filename: string) => {
      return recognizeVideoImage(path.join(stage, filename),
        async (exe, args, options) => execute(exe, args, options.maxBytes), check);
    };
    for (const method of ["uniform", "adaptive"] as const) {
      if (method === "adaptive") {
        addOcrChangeSignals(candidates, frames);
        adaptive = alignVideoTimes(selectAdaptiveTimes(candidates, probe.duration), frameTimes);
      }
      for (const timestampSeconds of method === "adaptive" ? adaptive : uniform) {
        check();
        const id = "frame-" + hash(`${sourceSha256}:${settingsHash}:${timestampSeconds}`).slice(0, 20);
        const filename = `${method}-${id}.png`;
        const bytes = await execute(ffmpeg, [...flags, "-seek_timestamp", "1",
          "-ss", Math.max(0, timestampSeconds - 0.00001).toFixed(6), "-i", source,
          "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=min(1920\\,iw):-2", "-c:v", "png", "-f", "image2pipe", "pipe:1"], 8 * 1024 * 1024);
        if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error("Invalid decoded PNG.");
        await save(filename, bytes);
        const text = await ocr(filename);
        const frame: LocalVideoEvidence["frames"][number] = { id, timestampSeconds, method, file: filename,
          sha256: hash(bytes), width: text.width, height: text.height, ocr: text.words };
        const duplicate = frames.find((existing) => existing.method === method && existing.sha256 === frame.sha256);
        if (duplicate) {
          frame.duplicateOf = duplicate.id;
          frame.file = duplicate.file;
          await rm(path.join(stage, filename));
        }
        const change = [...candidates].sort((a, b) =>
          Math.abs(a.timestampSeconds - timestampSeconds) - Math.abs(b.timestampSeconds - timestampSeconds))
          .find((candidate) => Math.abs(candidate.timestampSeconds - timestampSeconds) < 0.3);
        if (method === "adaptive" && change && change.box.width * change.box.height < 0.6) {
          const box = change.box;
          const x = Math.max(0, Math.floor(box.x * text.width) - 16), y = Math.max(0, Math.floor(box.y * text.height) - 16);
          const width = Math.min(text.width - x, Math.max(64, Math.ceil(box.width * text.width) + 32));
          const height = Math.min(text.height - y, Math.max(64, Math.ceil(box.height * text.height) + 32));
          const cropFile = `${method}-${id}-crop.png`;
          const crop = await execute(ffmpeg, [...flags, "-i", path.join(stage, frame.file), "-frames:v", "1",
            "-vf", `crop=${width}:${height}:${x}:${y}`, "-c:v", "png", "-f", "image2pipe", "pipe:1"], 8 * 1024 * 1024);
          await save(cropFile, crop);
          frame.crop = { file: cropFile, sha256: hash(crop), parentId: id,
            box: { x: x / text.width, y: y / text.height, width: width / text.width, height: height / text.height },
            ocr: (await ocr(cropFile)).words };
        }
        frames.push(frame);
      }
    }
    let audio = classifyVideoAudio(Buffer.alloc(0), 0);
    if (probe.audioChannels) {
      const pcm = await execute(ffmpeg, [...flags, "-i", source, "-map", "0:a:0", "-vn",
        "-t", String(probe.duration), "-ar", "48000", "-c:a", "pcm_f32le", "-f", "f32le", "pipe:1"], videoLimits.audioBytes);
      audio = classifyVideoAudio(pcm, probe.audioChannels);
    }
    await settings.assertCurrent();
    await regularFile(sourceFile);
    if (await realpath(sourceFile) !== canonicalSource || (await lstat(sourceFile)).size !== original.length ||
        hash(await readFile(sourceFile)) !== sourceSha256) throw new Error("Video source changed during extraction.");
    check();
    await settings.videoToolGuard.check();
    const evidence: LocalVideoEvidence = { schemaVersion: 1, sourceSha256, sourceByteLength: original.length,
      binding: settings.binding, settingsHash, processing: { tools, ocr: "Windows.Media.Ocr/en-US; confidence unavailable",
        settings: processingSettings, limits: videoLimits, localOnly: true },
      probe, frames, candidates, comparison: { budget: videoLimits.frames, adaptiveTimestamps: adaptive, uniformTimestamps: uniform }, audio,
      gaps: ["Sparse selected frames do not inspect every interval. Candidate motion does not prove a click or hidden state.",
        "No cloud, model, transcription, or story mutation. Audio speech status is not inferred from activity alone.",
        "Windows OCR does not supply confidence; confidence is null. OCR differences may be recognition errors, not real state changes.",
        "Exact duplicate images share a file; each occurrence retains its source timestamp. Near-duplicate semantic grouping is not established.",
        "Memory is sampled for the Node parent only; decoder and OCR child peak memory is not measured."],
      measurements: { elapsedMs: Date.now() - started, sampledPeakRssBytes: peakRss, outputBytes } };
    await save("evidence.json", JSON.stringify(evidence, null, 2) + "\n");
    // Publish only a complete artifact. The caller owns deletion of the explicitly retained output.
    await mkdir(path.dirname(settings.outputDirectory), { recursive: true });
    const { rename } = await import("node:fs/promises");
    await settings.assertCurrent(); check();
    await rename(stage, settings.outputDirectory);
    return evidence;
  } finally { await rm(work, { recursive: true, force: true }); }
}

export interface VideoToolUseGuard {
  check: () => Promise<void>;
  close: () => Promise<void>;
}

let authorVideoTools: (() => Promise<{ directory: string; manifest: VideoToolManifest; guard: VideoToolUseGuard }>) | undefined;
export function configureAuthorVideoTools(
  provider: () => Promise<{ directory: string; manifest: VideoToolManifest; guard: VideoToolUseGuard }>
): void {
  authorVideoTools = provider;
}

export async function extractRetainedVideoEvidence(store: ProjectStore, resourceId: string, version: string,
  options: Omit<LocalVideoSettings,
    "sourceSha256" | "binding" | "assertCurrent" | "toolDirectory" | "verifiedToolManifest" | "videoToolGuard">,
  runner: VideoRunner = runVideoProcess): Promise<LocalVideoEvidence> {
  const current = store.getOpenProjectContext();
  if (!authorVideoTools) throw new Error("Video tools are not Ready. Select and verify external decoders in Settings.");
  const selectedTools = await authorVideoTools();
  try {
    await store.assertCurrentVersion(version);
    const reference = current.project.references.find((item) => item.id === resourceId);
    if (!reference || reference.kind !== "walkthroughVideo" || !/^references\/[A-Za-z0-9_.-]+\.(mp4|webm)$/i.test(reference.uri)) {
      throw new Error("Choose one retained video resource.");
    }
    const root = await realpath(path.dirname(current.filePath)), folder = path.join(root, "references");
    if ((await lstat(folder)).isSymbolicLink() || await realpath(folder) !== folder) throw new Error("Unsafe retained video folder.");
    const source = path.join(root, ...reference.uri.split("/"));
    await regularFile(source);
    if (await realpath(source) !== source) throw new Error("Unsafe retained video path.");
    if ((await lstat(source)).size > videoLimits.sourceBytes) throw new Error("Local video source exceeds 50 MiB.");
    const sourceSha256 = hash(await readFile(source));
    return await extractLocalVideoEvidence(source, { ...options, toolDirectory: selectedTools.directory,
      verifiedToolManifest: selectedTools.manifest, videoToolGuard: selectedTools.guard, sourceSha256,
      binding: { resourceId, projectPath: current.filePath, projectVersion: version },
      assertCurrent: async () => {
        const active = store.getOpenProjectContext();
        if (active.filePath !== current.filePath || active.version !== version) throw new Error("The active video project changed.");
        if ((await lstat(folder)).isSymbolicLink() || await realpath(folder) !== folder || await realpath(source) !== source) {
          throw new Error("The retained video path changed.");
        }
        await store.assertCurrentVersion(version);
        if (active.project.references.find((item) => item.id === resourceId)?.uri !== reference.uri) throw new Error("The selected video changed.");
      } }, runner);
  } catch (error) {
    await selectedTools.guard.close();
    throw error;
  }
}
