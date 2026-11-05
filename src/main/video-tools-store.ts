import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { runVideoProcess, videoLimits, type VideoRunner, type VideoToolManifest } from "./video-context.js";
import type { VideoToolIdentity, VideoToolsStatus } from "../shared/video-tools.js";

interface SavedTools { schemaVersion: 1; configuredPath: string; files: VideoToolIdentity[] }
const empty = (): VideoToolsStatus => ({ state: "not-set-up", configuredPath: null,
  reason: "Choose FFmpeg and its adjacent FFprobe before local video extraction.", files: [] });

async function fileHash(file: string): Promise<{ sha256: string; byteLength: number }> {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || !info.size || info.size > videoLimits.toolBytes) {
    throw new Error("Choose regular decoder files up to 256 MiB each, not links.");
  }
  const digest = createHash("sha256"); let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    bytes += chunk.length;
    if (bytes > videoLimits.toolBytes) throw new Error("Decoder exceeds its byte limit.");
    digest.update(chunk);
  }
  if (bytes !== info.size) throw new Error("Decoder changed during verification. Choose it again.");
  return { sha256: digest.digest("hex"), byteLength: bytes };
}

export class VideoToolsStore {
  private readonly settingsFile: string;
  private busy = false;
  private downloading = false;
  private lastFailure: string | undefined;
  constructor(userData: string, private readonly runner: VideoRunner = runVideoProcess) {
    this.settingsFile = path.join(userData, "video-tools.json");
  }

  private async load(): Promise<SavedTools | null> {
    let bytes: Buffer;
    try {
      const info = await lstat(this.settingsFile);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 16384) throw new Error("Decoder settings are not a safe settings file.");
      bytes = await readFile(this.settingsFile);
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    if (bytes.length > 16384) throw new Error("Decoder settings exceed their byte limit.");
    const saved = JSON.parse(bytes.toString("utf8")) as SavedTools;
    if (saved.schemaVersion !== 1 || typeof saved.configuredPath !== "string" ||
        !path.isAbsolute(saved.configuredPath) || path.basename(saved.configuredPath).toLowerCase() !== "ffmpeg.exe" ||
        !Array.isArray(saved.files) || saved.files.length !== 2 ||
        saved.files[0]?.name !== "ffmpeg.exe" || saved.files[1]?.name !== "ffprobe.exe" ||
        saved.files.some((file) => !/^[a-f0-9]{64}$/.test(file.sha256) ||
          !Number.isSafeInteger(file.byteLength) || file.byteLength <= 0 ||
          file.byteLength > videoLimits.toolBytes || typeof file.version !== "string" || file.version.length > 1024)) {
      throw new Error("Decoder settings are invalid. Choose the files again.");
    }
    return saved;
  }

  private async verify(executable: string, expected?: VideoToolIdentity[]): Promise<VideoToolIdentity[]> {
    const directory = path.dirname(executable);
    if ((await lstat(directory)).isSymbolicLink() ||
        (await realpath(directory)).toLowerCase() !== directory.toLowerCase()) {
      throw new Error("Choose decoder files in a local folder, not a redirected folder.");
    }
    const identities: VideoToolIdentity[] = [];
    for (const name of ["ffmpeg.exe", "ffprobe.exe"] as const) {
      const location = path.join(directory, name);
      const before = await fileHash(location);
      const prior = expected?.find((item) => item.name === name);
      if (expected && (!prior || prior.sha256 !== before.sha256 || prior.byteLength !== before.byteLength)) {
        throw new Error(`${name} changed since selection. Choose and verify the replacement before using it.`);
      }
      const output = await this.runner(location, ["-version"], { maxBytes: 16384, timeoutMs: 30000, checkCancelled: () => {} });
      const version = output.toString("utf8").split(/\r?\n/)[0] ?? "";
      if (!new RegExp(`^${name.replace(".exe", "")} version \\S+`).test(version) || version.length > 1024) {
        throw new Error(`The selected ${name} did not return a valid version.`);
      }
      const after = await fileHash(location);
      if (before.sha256 !== after.sha256 || before.byteLength !== after.byteLength) {
        throw new Error(`${name} changed during verification. Choose it again.`);
      }
      identities.push({ name, ...after, version });
    }
    const versions = identities.map((file) => file.version.split(/\s+/)[2]);
    if (versions[0] !== versions[1]) throw new Error("FFmpeg and FFprobe must come from the same build.");
    return identities;
  }

  async status(): Promise<VideoToolsStatus> {
    if (this.downloading) return { ...empty(), state: "downloading",
      reason: "Download in your browser, extract the archive, then choose bin\\ffmpeg.exe. Demo Creator cannot track the browser download." };
    try {
      const saved = await this.load();
      if (this.lastFailure) return { state: "failed", configuredPath: saved?.configuredPath ?? null, reason: this.lastFailure, files: [] };
      if (!saved) return empty();
      const files = await this.verify(saved.configuredPath, saved.files);
      return { state: "ready", configuredPath: saved.configuredPath, files,
        reason: "Both decoder versions and SHA-256 hashes are verified. Local extraction only; cloud analysis remains gated." };
    } catch (error) { return { ...empty(), state: "failed", reason: error instanceof Error ? error.message : String(error) }; }
  }

  async select(value: string): Promise<VideoToolsStatus> {
    if (this.busy) throw new Error("Wait for decoder verification to finish.");
    this.busy = true; this.downloading = false; this.lastFailure = undefined;
    try {
      let normalized = value.trim();
      if (normalized.startsWith('"') && normalized.endsWith('"')) normalized = normalized.slice(1, -1).trim();
      if (!normalized) { await rm(this.settingsFile, { force: true }); return empty(); }
      if (normalized.includes('"') || !path.isAbsolute(normalized) || normalized.startsWith("\\\\") ||
          path.basename(normalized).toLowerCase() !== "ffmpeg.exe") {
        throw new Error("Enter a full local path to ffmpeg.exe. Keep ffprobe.exe in the same folder.");
      }
      normalized = path.normalize(normalized);
      const files = await this.verify(normalized);
      const saved: SavedTools = { schemaVersion: 1, configuredPath: normalized, files };
      await mkdir(path.dirname(this.settingsFile), { recursive: true });
      const pending = this.settingsFile + "." + randomUUID() + ".pending";
      try {
        await writeFile(pending, JSON.stringify(saved, null, 2) + "\n", { flag: "wx", mode: 0o600 });
        await rename(pending, this.settingsFile);
      } finally { await rm(pending, { force: true }); }
      return { state: "ready", configuredPath: normalized, files, reason: "Both decoder versions and SHA-256 hashes are verified." };
    } catch (error) {
      this.lastFailure = error instanceof Error ? error.message : String(error);
      return { ...empty(), state: "failed", reason: this.lastFailure };
    } finally { this.busy = false; }
  }

  async detect(environment: NodeJS.ProcessEnv = process.env): Promise<string[]> {
    const directories = (environment.PATH ?? "").split(path.delimiter).map((value) => value.replace(/^"|"$/g, ""))
      .filter((value) => path.isAbsolute(value) && !value.startsWith("\\\\"));
    if (environment.LOCALAPPDATA) {
      const packages = path.join(environment.LOCALAPPDATA, "Microsoft", "WinGet", "Packages", "Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe");
      try {
        for (const entry of (await readdir(packages)).slice(0, 100)) {
          if (/^ffmpeg-[A-Za-z0-9._-]+$/.test(entry)) directories.push(path.join(packages, entry, "bin"));
        }
      } catch { /* An optional WinGet installation may be absent. */ }
    }
    const candidates: string[] = [];
    for (const directory of [...new Set(directories)].slice(0, 200)) {
      try {
        const candidate = path.join(directory, "ffmpeg.exe");
        const info = await lstat(candidate);
        if (info.isFile() && !info.isSymbolicLink() && info.size > 0) candidates.push(candidate);
      } catch { /* Detection does not run or select candidates. */ }
    }
    return candidates.slice(0, 10);
  }

  beginGuidedDownload(): VideoToolsStatus {
    if (this.busy) throw new Error("Wait for decoder verification to finish.");
    this.downloading = true; this.lastFailure = undefined;
    return { ...empty(), state: "downloading",
      reason: "Downloading is managed in your browser. Extract the archive, then choose bin\\ffmpeg.exe. No binary is installed by Demo Creator." };
  }

  async requireReady(): Promise<{ directory: string; manifest: VideoToolManifest }> {
    if (this.busy) throw new Error("Wait for decoder verification to finish.");
    const status = await this.status();
    if (status.state !== "ready" || !status.configuredPath) throw new Error(`Video tools are not Ready. ${status.reason}`);
    return { directory: path.dirname(status.configuredPath), manifest: { schemaVersion: 1,
      distributionApproved: false, provenance: "Author-selected external executables; not distributed by Demo Creator.",
      license: "External FFmpeg build license applies; see its supplier notices.", files: status.files } };
  }
}
