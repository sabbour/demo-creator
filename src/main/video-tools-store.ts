import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { runVideoProcess, videoLimits, type VideoRunner, type VideoToolManifest } from "./video-context.js";
import type {
  AutomaticVideoToolsChoice, VideoToolIdentity, VideoToolsCandidate, VideoToolsDiscovery, VideoToolsStatus
} from "../shared/video-tools.js";
import {
  getVideoToolsPaths, type PairRequest, type VideoToolPairGuard, type VideoToolPairSnapshot,
  type VideoToolsPathHelper
} from "./video-tools-paths.js";

type SavedTools =
  | { schemaVersion: 1; configuredPath: string; files: VideoToolIdentity[] }
  | { schemaVersion: 2; mode: "manual"; configuredPath: string; discoveredPath: string; files: VideoToolIdentity[] }
  | { schemaVersion: 2; mode: "automatic"; configuredPath: string | null; discoveredPath: string | null; files: VideoToolIdentity[] };
type PinnedTools =
  | Extract<SavedTools, { schemaVersion: 1 }>
  | Extract<SavedTools, { schemaVersion: 2; mode: "manual" }>
  | (Extract<SavedTools, { schemaVersion: 2; mode: "automatic" }> & {
      configuredPath: string; discoveredPath: string;
    });

interface CandidateRecord {
  candidate: VideoToolsCandidate;
  request: PairRequest;
  snapshot: VideoToolPairSnapshot;
  automatic: boolean;
}

interface DiscoveredPair {
  request: PairRequest;
  discoveredPath: string;
  alias: boolean;
}

const fileNames = ["ffmpeg.exe", "ffprobe.exe"] as const;
const emptyStatus = (): VideoToolsStatus => ({
  state: "not-set-up", mode: null, configuredPath: null, discoveredPath: null, generation: 0,
  reason: "Choose FFmpeg and its adjacent FFprobe before local video extraction.",
  files: [], candidates: [], issues: [], attemptPath: null
});
const isPin = (saved: SavedTools | null): saved is PinnedTools =>
  Boolean(saved && saved.configuredPath);
const isOrdinaryDrivePath = (value: string): boolean =>
  /^[A-Za-z]:\\/.test(value) && !/[\/]/.test(value) && !value.startsWith("\\\\") &&
  !/(?:^|\\)\.{1,2}(?:\\|$)/.test(value);
const normalizeWindowsPath = (value: string): string => path.win32.normalize(value);
const samePath = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase();
const compareOrdinal = (left: string, right: string): number => {
  const foldedLeft = left.toLowerCase(), foldedRight = right.toLowerCase();
  return foldedLeft < foldedRight ? -1 : foldedLeft > foldedRight ? 1 : left < right ? -1 : left > right ? 1 : 0;
};
const errorCode = (error: unknown): string =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code : "io-error";
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

function isIdentity(value: unknown, name: typeof fileNames[number]): value is VideoToolIdentity {
  if (!value || typeof value !== "object") return false;
  const file = value as Partial<VideoToolIdentity>;
  return file.name === name && /^[a-f0-9]{64}$/.test(file.sha256 ?? "") &&
    Number.isSafeInteger(file.byteLength) && file.byteLength! > 0 && file.byteLength! <= videoLimits.toolBytes &&
    typeof file.version === "string" && file.version.length > 0 && file.version.length <= 1024;
}

function isSavedTools(value: unknown): value is SavedTools {
  if (!value || typeof value !== "object") return false;
  const saved = value as Record<string, unknown>;
  if (!Array.isArray(saved.files)) return false;
  const files = saved.files;
  const pairIsValid = files.length === 2 && isIdentity(files[0], fileNames[0]) && isIdentity(files[1], fileNames[1]);
  if (saved.schemaVersion === 1) {
    return typeof saved.configuredPath === "string" && isOrdinaryDrivePath(saved.configuredPath) &&
      path.win32.basename(saved.configuredPath).toLowerCase() === fileNames[0] && pairIsValid;
  }
  if (saved.schemaVersion !== 2 || (saved.mode !== "manual" && saved.mode !== "automatic")) return false;
  if (saved.mode === "manual") {
    return typeof saved.configuredPath === "string" && isOrdinaryDrivePath(saved.configuredPath) &&
      path.win32.basename(saved.configuredPath).toLowerCase() === fileNames[0] &&
      saved.discoveredPath === saved.configuredPath && pairIsValid;
  }
  if (saved.configuredPath === null && saved.discoveredPath === null) return files.length === 0;
  return typeof saved.configuredPath === "string" && isOrdinaryDrivePath(saved.configuredPath) &&
    path.win32.basename(saved.configuredPath).toLowerCase() === fileNames[0] &&
    typeof saved.discoveredPath === "string" && isOrdinaryDrivePath(saved.discoveredPath) && pairIsValid;
}

function filesFromHash(
  hashes: [{ sha256: string; byteLength: number }, { sha256: string; byteLength: number }],
  versions: [string, string]
): VideoToolIdentity[] {
  return fileNames.map((name, index) => {
    const item = hashes[index]!;
    if (!/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.byteLength) ||
        item.byteLength <= 0 || item.byteLength > videoLimits.toolBytes) {
      throw new Error(`${name} failed its size or SHA-256 check.`);
    }
    return { name, ...item, version: versions[index]! };
  });
}

function hashesMatch(
  left: [{ sha256: string; byteLength: number }, { sha256: string; byteLength: number }],
  right: [{ sha256: string; byteLength: number }, { sha256: string; byteLength: number }]
): boolean {
  return left.every((item, index) => item.sha256 === right[index]!.sha256 && item.byteLength === right[index]!.byteLength);
}

function snapshotKey(snapshot: VideoToolPairSnapshot): string {
  return snapshot.actualPaths.map((value) => value.toLowerCase()).join("\0");
}

function sameSnapshot(left: VideoToolPairSnapshot, right: VideoToolPairSnapshot): boolean {
  return snapshotKey(left) === snapshotKey(right) &&
    left.files.every((file, index) => {
      const other = right.files[index]!;
      return file.name === other.name && file.volumeId === other.volumeId &&
        file.fileId === other.fileId && file.byteLength === other.byteLength;
    }) && (left.aliasPath?.toLowerCase() ?? null) === (right.aliasPath?.toLowerCase() ?? null);
}

export class VideoToolsStore {
  private readonly settingsFile: string;
  private readonly injectedPathHelper: VideoToolsPathHelper | undefined;
  private loaded = false;
  private loading: Promise<void> | undefined;
  private saved: SavedTools | null = null;
  private loadFailure: string | undefined;
  private busy = false;
  private downloading = false;
  private processReady = false;
  private lastFailure: string | undefined;
  private attemptPath: string | null = null;
  private generation = 0;
  private candidates = new Map<string, CandidateRecord>();
  private visibleCandidates: VideoToolsCandidate[] = [];
  private visibleIssues: VideoToolsDiscovery["issues"] = [];
  private discoveryOutcome: { state: "not-found" | "incomplete-discovery" | "choice-needed"; reason: string } | undefined;

  constructor(
    userData: string,
    private readonly runner: VideoRunner = runVideoProcess,
    pathHelper?: VideoToolsPathHelper
  ) {
    this.settingsFile = path.join(userData, "video-tools.json");
    this.injectedPathHelper = pathHelper;
  }

  private get pathHelper(): VideoToolsPathHelper {
    return this.injectedPathHelper ?? getVideoToolsPaths();
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        let bytes: Buffer;
        try {
          const info = await lstat(this.settingsFile);
          if (!info.isFile() || info.isSymbolicLink() || info.size > 16384) {
            throw new Error("Decoder settings are not a safe settings file.");
          }
          bytes = await readFile(this.settingsFile);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            this.saved = null;
            return;
          }
          throw error;
        }
        if (bytes.length > 16384) throw new Error("Decoder settings exceed their byte limit.");
        const parsed: unknown = JSON.parse(bytes.toString("utf8"));
        if (!isSavedTools(parsed)) throw new Error("Decoder settings are invalid or use an unsupported format. Choose the files again.");
        this.saved = parsed;
      } catch (error) {
        this.loadFailure = messageOf(error);
      } finally {
        this.loaded = true;
      }
    })();
    try { await this.loading; } finally { this.loading = undefined; }
  }

  private persistedMode(): "manual" | "automatic" | null {
    if (!this.saved) return null;
    return this.saved.schemaVersion === 1 ? "manual" : this.saved.mode;
  }

  private currentStatus(forceState?: VideoToolsStatus["state"], override: Partial<VideoToolsStatus> = {}): VideoToolsStatus {
    const pin = isPin(this.saved);
    const mode = this.persistedMode();
    const configuredPath = pin ? this.saved!.configuredPath : null;
    const discoveredPath = pin && this.saved!.schemaVersion === 2 ? this.saved!.discoveredPath
      : pin ? this.saved!.configuredPath : null;
    const files = pin ? this.saved!.files.map((file) => ({ ...file })) : [];
    let state: VideoToolsStatus["state"] = "not-set-up";
    let reason = "Choose FFmpeg and its adjacent FFprobe before local video extraction.";
    if (forceState) {
      state = forceState;
      reason = override.reason ?? (forceState === "failed" ? this.loadFailure ?? this.lastFailure ?? reason
        : forceState === "ready" ? "Both decoder versions and SHA-256 hashes are verified for this process. Local extraction only."
        : forceState === "not-found" || forceState === "incomplete-discovery" || forceState === "choice-needed"
          ? this.discoveryOutcome?.reason ?? reason
          : reason);
    } else if (this.downloading) {
      state = "downloading";
      reason = "Download in your browser, extract the archive, then choose bin\\ffmpeg.exe. Demo Creator cannot track browser downloads or install binaries.";
    } else if (this.busy) {
      state = "checking";
      reason = "Checking the selected video tools.";
    } else if (this.loadFailure) {
      state = "failed";
      reason = this.loadFailure;
    } else if (this.lastFailure) {
      state = "failed";
      reason = this.lastFailure;
    } else if (pin && this.processReady) {
      state = "ready";
      reason = "Both decoder versions and SHA-256 hashes are verified for this process. Local extraction only.";
    } else if (pin) {
      state = "needs-check";
      reason = "The saved decoder pair needs an explicit check in this process.";
    } else if (this.discoveryOutcome) {
      ({ state, reason } = this.discoveryOutcome);
    } else if (mode === "automatic") {
      reason = "Automatic detection is enabled. Choose Check again to search for a supported pair.";
    }
    return {
      ...emptyStatus(), state, mode, configuredPath, discoveredPath, generation: this.generation,
      reason, files, candidates: this.visibleCandidates.map((candidate) => ({ ...candidate })),
      issues: this.visibleIssues.map((issue) => ({ ...issue })), attemptPath: this.attemptPath, ...override
    };
  }

  async status(): Promise<VideoToolsStatus> {
    await this.ensureLoaded();
    return this.currentStatus();
  }

  private enterBusy(): void {
    if (this.busy) throw new Error("Another video-tool check is active. Wait for it to finish.");
    this.busy = true;
  }

  private invalidateCandidates(): void {
    this.generation++;
    this.candidates.clear();
    this.visibleCandidates = [];
    this.visibleIssues = [];
  }

  private async save(saved: SavedTools): Promise<void> {
    await mkdir(path.dirname(this.settingsFile), { recursive: true });
    const pending = this.settingsFile + "." + randomUUID() + ".pending";
    try {
      await writeFile(pending, JSON.stringify(saved, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      await rename(pending, this.settingsFile);
    } finally {
      await rm(pending, { force: true });
    }
  }

  private rememberFailure(error: unknown, attemptedPath: string | null = null): VideoToolsStatus {
    this.lastFailure = messageOf(error);
    this.attemptPath = attemptedPath;
    this.processReady = false;
    this.discoveryOutcome = undefined;
    return this.currentStatus("failed");
  }

  private async requestForSaved(saved: PinnedTools): Promise<PairRequest> {
    if (saved.schemaVersion === 2 && saved.mode === "automatic" && saved.discoveredPath) {
      const root = await this.pathHelper.localAppDataPath();
      const aliasPath = path.win32.join(root, "Microsoft", "WinGet", "Links", "ffmpeg.exe");
      if (samePath(saved.discoveredPath, aliasPath)) return { kind: "winget-alias" };
    }
    return { kind: "regular", ffmpegPath: saved.configuredPath };
  }

  private async checkStructure(guard: VideoToolPairGuard): Promise<void> {
    if (guard.actualPaths.length !== 2 || guard.files.length !== 2 ||
        guard.files[0]?.name !== fileNames[0] || guard.files[1]?.name !== fileNames[1] ||
        !guard.actualPaths.every(isOrdinaryDrivePath) ||
        !guard.files.every((file, index) => Number.isSafeInteger(file.byteLength) &&
          file.byteLength > 0 && file.byteLength <= videoLimits.toolBytes && Boolean(file.fileId) &&
          Boolean(file.volumeId) && file.name === fileNames[index])) {
      throw new Error("The Windows path helper returned an invalid decoder pair.");
    }
    await guard.checkPair();
  }

  private async verifyPair(
    request: PairRequest,
    expected?: VideoToolIdentity[],
    expectedStructure?: VideoToolPairSnapshot
  ): Promise<{ configuredPath: string; discoveredPath: string; files: VideoToolIdentity[] }> {
    const guard = await this.pathHelper.openPair(request);
    try {
      await this.checkStructure(guard);
      if (expectedStructure && !sameSnapshot(guard, expectedStructure)) {
        throw new Error("This candidate changed after discovery. Search again before choosing it.");
      }
      const before = await guard.hashPair();
      if (before.some((item, index) => item.byteLength !== guard.files[index]!.byteLength)) {
        throw new Error("A decoder changed while its files were checked.");
      }
      if (expected && expected.some((item, index) =>
        item.sha256 !== before[index]!.sha256 || item.byteLength !== before[index]!.byteLength)) {
        throw new Error("A saved decoder changed. Check again or choose and verify the replacement.");
      }
      const versions: [string, string] = ["", ""];
      for (let index = 0; index < fileNames.length; index++) {
        if (index === 1) {
          try {
            await guard.checkPair();
            const intermediate = await guard.hashPair();
            if (!hashesMatch(before, intermediate)) throw new Error("A decoder changed before FFprobe started.");
          } catch (error) {
            throw new Error(`A decoder changed before FFprobe started. ${messageOf(error)}`);
          }
        }
        const executable = guard.actualPaths[index]!;
        const output = await this.runner(executable, ["-version"], {
          maxBytes: 16384, timeoutMs: 30000, checkCancelled: () => {}
        });
        const line = output.toString("utf8").split(/\r?\n/, 1)[0] ?? "";
        const match = new RegExp(`^${fileNames[index]!.replace(".exe", "")} version (\\S+)`).exec(line);
        if (!match || line.length > 1024) throw new Error(`The selected ${fileNames[index]} did not return a valid version.`);
        versions[index] = match[1]!;
      }
      if (versions[0] !== versions[1]) throw new Error("FFmpeg and FFprobe must come from the same build.");
      await guard.checkPair();
      const after = await guard.hashPair();
      if (!hashesMatch(before, after)) throw new Error("A decoder changed during verification.");
      const files = filesFromHash(after, versions);
      const discoveredPath = request.kind === "winget-alias"
        ? guard.discoveredPath ?? guard.aliasPath
        : expectedStructure?.discoveredPath ?? guard.actualPaths[0]!;
      if (!discoveredPath || !isOrdinaryDrivePath(discoveredPath)) throw new Error("The helper did not return a supported discovery path.");
      return { configuredPath: guard.actualPaths[0]!, discoveredPath, files };
    } finally {
      await guard.close();
    }
  }

  async select(value: string): Promise<VideoToolsStatus> {
    this.enterBusy();
    this.downloading = false;
    this.invalidateCandidates();
    await this.ensureLoaded();
    try {
      const normalized = value.trim().startsWith('"') && value.trim().endsWith('"')
        ? value.trim().slice(1, -1).trim() : value.trim();
      if (!normalized) {
        await rm(this.settingsFile, { force: true });
        this.saved = null;
        this.loadFailure = undefined;
        this.lastFailure = undefined;
        this.attemptPath = null;
        this.processReady = false;
        this.discoveryOutcome = undefined;
        return this.currentStatus("not-set-up");
      }
      if (normalized.length > 4096 || normalized.includes('"') || !isOrdinaryDrivePath(normalized) ||
          path.win32.basename(normalized).toLowerCase() !== fileNames[0]) {
        throw new Error("Enter a full local path to ffmpeg.exe. Keep ffprobe.exe in the same folder.");
      }
      const result = await this.verifyPair({ kind: "regular", ffmpegPath: normalizeWindowsPath(normalized) });
      const saved: SavedTools = {
        schemaVersion: 2, mode: "manual", configuredPath: result.configuredPath,
        discoveredPath: result.configuredPath, files: result.files
      };
      await this.save(saved);
      this.saved = saved;
      this.loadFailure = undefined;
      this.lastFailure = undefined;
      this.attemptPath = null;
      this.processReady = true;
      this.discoveryOutcome = undefined;
      return this.currentStatus("ready");
    } catch (error) {
      return this.rememberFailure(error, value || null);
    } finally {
      this.busy = false;
    }
  }

  private addIssue(
    issues: VideoToolsDiscovery["issues"], source: VideoToolsDiscovery["issues"][number]["source"], code: string
  ): void {
    const safeCode = /^[a-z0-9-]{1,48}$/i.test(code) ? code : "io-error";
    if (issues.some((issue) => issue.source === source && issue.code === safeCode)) return;
    if (issues.filter((issue) => issue.source === source).length >= 4) return;
    issues.push({ source, code: safeCode });
  }

  private async discover(includeAlias: boolean, environment: NodeJS.ProcessEnv = process.env): Promise<VideoToolsDiscovery> {
    this.invalidateCandidates();
    const issues: VideoToolsDiscovery["issues"] = [];
    let complete = true;
    let root: string | undefined;
    let helper: VideoToolsPathHelper | undefined;
    try {
      helper = this.pathHelper;
      root = await helper.localAppDataPath();
      if (!isOrdinaryDrivePath(root)) throw Object.assign(new Error("Unsupported Known Folder path."), { code: "unsafe" });
    } catch (error) {
      this.addIssue(issues, "known-folder", errorCode(error) === "io-error" && !helper ? "helper-unavailable" : errorCode(error));
      complete = false;
    }

    const found = new Map<string, CandidateRecord>();
    const inspect = async (item: DiscoveredPair, source: "links" | "packages" | "path"): Promise<void> => {
      let guard: VideoToolPairGuard | undefined;
      try {
        if (!helper) throw Object.assign(new Error("The Windows path helper is unavailable."), { code: "incomplete" });
        guard = await helper.openPair(item.request);
        if (item.alias && (!root || !guard.aliasPath ||
            !samePath(guard.aliasPath, path.win32.join(root, "Microsoft", "WinGet", "Links", "ffmpeg.exe")))) {
          throw Object.assign(new Error("The WinGet alias root changed during discovery."), { code: "incomplete" });
        }
        await this.checkStructure(guard);
        const key = snapshotKey(guard);
        if (!found.has(key)) {
          const candidate: VideoToolsCandidate = {
            candidateId: randomUUID(), discoveredPath: item.discoveredPath,
            configuredPath: guard.actualPaths[0], alias: item.alias
          };
          found.set(key, { candidate, request: item.request, automatic: includeAlias, snapshot: {
            actualPaths: [...guard.actualPaths], discoveredPath: item.discoveredPath, aliasPath: guard.aliasPath,
            files: guard.files.map((file) => ({ ...file })) as VideoToolPairSnapshot["files"]
          } });
        }
      } catch (error) {
        const code = errorCode(error);
        if (code === "absent") return;
        this.addIssue(issues, source, code);
        if (code !== "unsafe" && code !== "rejected") complete = false;
      } finally {
        if (guard) await guard.close();
      }
    };

    if (includeAlias && root) {
      const alias = path.win32.join(root, "Microsoft", "WinGet", "Links", "ffmpeg.exe");
      await inspect({ request: { kind: "winget-alias" }, discoveredPath: alias, alias: true }, "links");
    }

    if (root) {
      try {
        if (!helper) throw Object.assign(new Error("The Windows path helper is unavailable."), { code: "incomplete" });
        const builds = await helper.listWinGetBuilds();
        if (!builds.complete) {
          this.addIssue(issues, "packages", builds.issue ?? "incomplete-enumeration");
          complete = false;
        } else if (builds.names.length > 100) {
          this.addIssue(issues, "packages", "capacity-exceeded");
          complete = false;
        } else {
          for (const build of [...builds.names].sort(compareOrdinal)) {
            if (!/^ffmpeg-[A-Za-z0-9._-]+$/.test(build)) continue;
            const ffmpegPath = path.win32.join(root, "Microsoft", "WinGet", "Packages",
              "Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe", build, "bin", "ffmpeg.exe");
            await inspect({ request: { kind: "regular", ffmpegPath }, discoveredPath: ffmpegPath, alias: false }, "packages");
          }
        }
      } catch (error) {
        this.addIssue(issues, "packages", errorCode(error));
        if (errorCode(error) !== "absent") complete = false;
      }
    }

    const inheritedPath = environment.PATH ?? "";
    if (inheritedPath.length > 32767) {
      this.addIssue(issues, "path", "path-length-limit");
      complete = false;
    } else {
      const directories: string[] = [], seen = new Set<string>();
      let unsupported = false;
      for (let value of inheritedPath.split(";")) {
        if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
        if (!value || !isOrdinaryDrivePath(value)) { if (value) unsupported = true; continue; }
        const normalized = normalizeWindowsPath(value);
        const key = normalized.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        directories.push(normalized);
      }
      if (unsupported) this.addIssue(issues, "path", "unsupported-entry");
      if (directories.length > 99) {
        this.addIssue(issues, "path", "capacity-exceeded");
        complete = false;
      }
      const aliasPath = root ? path.win32.join(root, "Microsoft", "WinGet", "Links", "ffmpeg.exe") : null;
      for (const directory of directories.slice(0, 99)) {
        const ffmpegPath = path.win32.join(directory, "ffmpeg.exe");
        if (includeAlias && aliasPath && samePath(ffmpegPath, aliasPath)) {
          this.addIssue(issues, "path", "win-get-alias-uses-fixed-check");
          continue;
        }
        await inspect({ request: { kind: "regular", ffmpegPath }, discoveredPath: ffmpegPath, alias: false }, "path");
      }
    }

    const allCandidates = [...found.values()];
    if (allCandidates.length > 10) {
      this.addIssue(issues, "capacity", "display-limit");
      complete = false;
    }
    const displayed = allCandidates.slice(0, 10);
    this.candidates = new Map(displayed.map((entry) => [entry.candidate.candidateId, entry]));
    this.visibleCandidates = displayed.map((entry) => entry.candidate);
    this.visibleIssues = issues;
    if (issues.some((issue) => ["capacity-exceeded", "path-length-limit", "incomplete-enumeration", "io-error"].includes(issue.code))) {
      complete = false;
    }
    return { generation: this.generation, complete, candidates: this.visibleCandidates.map((candidate) => ({ ...candidate })), issues };
  }

  async detect(environment: NodeJS.ProcessEnv = process.env): Promise<VideoToolsDiscovery> {
    this.enterBusy();
    await this.ensureLoaded();
    try {
      if (this.loadFailure) throw new Error("Decoder settings are invalid. Clear selection or save a valid manual pair.");
      this.downloading = false;
      const discovery = await this.discover(false, environment);
      this.discoveryOutcome = discovery.complete
        ? discovery.candidates.length ? { state: "choice-needed", reason: "Choose a discovered pair, then save it as a manual selection." }
          : { state: "not-found", reason: "No supported FFmpeg and FFprobe pair was found." }
        : { state: "incomplete-discovery", reason: "Discovery was incomplete. Choose a candidate only after reviewing the reported checks, or browse for a pair." };
      return discovery;
    } finally { this.busy = false; }
  }

  private async persistAutomaticConsent(): Promise<void> {
    const saved: SavedTools = {
      schemaVersion: 2, mode: "automatic", configuredPath: null, discoveredPath: null, files: []
    };
    await this.save(saved);
    this.saved = saved;
    this.loadFailure = undefined;
    this.processReady = false;
  }

  private publishNewGeneration(): void {
    const records = [...this.candidates.values()];
    this.generation++;
    this.candidates.clear();
    this.visibleCandidates = records.map((record) => {
      const candidate = { ...record.candidate, candidateId: randomUUID() };
      this.candidates.set(candidate.candidateId, { ...record, candidate });
      return candidate;
    });
  }

  private async verifyAndSaveAutomatic(
    record: CandidateRecord,
    expected?: VideoToolIdentity[],
    modeChange = true
  ): Promise<VideoToolsStatus> {
    const result = await this.verifyPair(record.request, expected, record.snapshot);
    const saved: SavedTools = {
      schemaVersion: 2, mode: "automatic", configuredPath: result.configuredPath,
      discoveredPath: record.candidate.discoveredPath, files: result.files
    };
    if (modeChange || this.saved?.schemaVersion !== 2 || this.saved.mode !== "automatic" ||
        this.saved.configuredPath !== saved.configuredPath || this.saved.discoveredPath !== saved.discoveredPath) {
      await this.save(saved);
      this.saved = saved;
    }
    this.loadFailure = undefined;
    this.lastFailure = undefined;
    this.attemptPath = null;
    this.processReady = true;
    this.discoveryOutcome = undefined;
    this.invalidateCandidates();
    return this.currentStatus("ready");
  }

  private async finishDiscoveryWithoutPin(discovery: VideoToolsDiscovery, saveConsent: boolean): Promise<VideoToolsStatus> {
    if (saveConsent) {
      await this.persistAutomaticConsent();
      this.publishNewGeneration();
    }
    const reason = !discovery.complete
      ? "Discovery was incomplete. Choose Check again or browse for a pair."
      : discovery.candidates.length > 1
        ? "Several decoder pairs were found. Choose one to replace and verify it."
        : "No supported decoder pair was found. Install one separately, then choose Check again.";
    const state: VideoToolsStatus["state"] = !discovery.complete ? "incomplete-discovery"
      : discovery.candidates.length > 1 ? "choice-needed" : "not-found";
    this.discoveryOutcome = { state, reason };
    this.lastFailure = undefined;
    return this.currentStatus(state, { candidates: this.visibleCandidates });
  }

  async useAutomatic(choice: AutomaticVideoToolsChoice = {}): Promise<VideoToolsStatus> {
    this.enterBusy();
    this.downloading = false;
    await this.ensureLoaded();
    try {
      if (this.loadFailure) throw new Error("Decoder settings are invalid. Clear selection or save a valid manual pair.");
      if (!choice || typeof choice !== "object" || Array.isArray(choice)) {
        return this.currentStatus("failed", { reason: "Automatic detection needs an empty request or a current candidate choice." });
      }
      const keys = Object.keys(choice);
      if (keys.some((key) => !["candidateId", "generation", "replace"].includes(key))) {
        return this.currentStatus("failed", { reason: "Automatic detection does not accept a path or unknown fields." });
      }
      const hasCandidate = choice.candidateId !== undefined || choice.generation !== undefined;
      if (hasCandidate) {
        if (typeof choice.candidateId !== "string" || !Number.isSafeInteger(choice.generation) ||
            choice.generation !== this.generation) {
          return this.currentStatus("failed", { reason: "The selected candidate is invalid or stale. Search again before choosing it." });
        }
        const record = this.candidates.get(choice.candidateId);
        if (!record || !record.automatic) {
          return this.currentStatus("failed", { reason: "The selected candidate is invalid or stale. Search again before choosing it." });
        }
        const priorPin = isPin(this.saved);
        if (priorPin && choice.replace !== true) {
          return this.currentStatus("failed", { reason: "Choose Replace selection and verify to approve this replacement." });
        }
        if (!priorPin && choice.replace === true) {
          return this.currentStatus("failed", { reason: "There is no saved decoder pair to replace." });
        }
        this.invalidateCandidates();
        try {
          return await this.verifyAndSaveAutomatic(record);
        } catch (error) {
          return this.rememberFailure(error, record.candidate.discoveredPath);
        }
      }
      if (keys.length !== 0) {
        return this.currentStatus("failed", { reason: "Automatic detection needs an empty request unless you choose a candidate." });
      }
      this.invalidateCandidates();

      if (isPin(this.saved) && this.persistedMode() === "automatic") {
        try {
          const request = await this.requestForSaved(this.saved);
          await this.verifyPair(request, this.saved.files);
          this.lastFailure = undefined;
          this.attemptPath = null;
          this.processReady = true;
          this.discoveryOutcome = undefined;
          return this.currentStatus("ready");
        } catch (error) {
          this.lastFailure = messageOf(error);
          this.attemptPath = this.saved.configuredPath;
          this.processReady = false;
        }
      }

      const discovery = await this.discover(true);
      if (!isPin(this.saved)) {
        const saveConsent = !this.saved;
        if (discovery.complete && discovery.candidates.length === 1) {
          const record = this.candidates.get(discovery.candidates[0]!.candidateId)!;
          if (saveConsent) {
            await this.persistAutomaticConsent();
            this.publishNewGeneration();
            const rebound = this.visibleCandidates[0]!;
            return await this.verifyAndSaveAutomatic(this.candidates.get(rebound.candidateId)!);
          }
          return await this.verifyAndSaveAutomatic(record, undefined, false);
        }
        return await this.finishDiscoveryWithoutPin(discovery, saveConsent);
      }

      const previous = this.saved;
      const samePair = discovery.complete && this.visibleCandidates.find((candidate) =>
        samePath(candidate.configuredPath, previous.configuredPath!) &&
        candidate.discoveredPath.length > 0);
      if (samePair) {
        const record = this.candidates.get(samePair.candidateId)!;
        try { return await this.verifyAndSaveAutomatic(record, previous.files); }
        catch (error) { return this.rememberFailure(error, record.candidate.discoveredPath); }
      }
      if (this.persistedMode() === "manual") {
        const reason = !discovery.complete
          ? "Automatic discovery was incomplete. The saved manual pair is unchanged."
          : discovery.candidates.length
            ? "Automatic mode was not enabled. The saved manual pair is unchanged; choose a candidate only to replace it."
            : "No automatic replacement was found. The saved manual pair is unchanged.";
        return this.currentStatus(this.processReady && !this.lastFailure ? "ready" : "needs-check", { reason });
      }
      const state: VideoToolsStatus["state"] = !discovery.complete ? "incomplete-discovery"
        : discovery.candidates.length ? "choice-needed" : "needs-check";
      const reason = !discovery.complete
        ? "Automatic discovery was incomplete. The saved automatic pair was not changed."
        : discovery.candidates.length
          ? "The saved automatic pair is not eligible. Choose a candidate only to replace it."
          : "No automatic replacement was found. The saved automatic pair was not changed.";
      this.discoveryOutcome = discovery.complete
        ? { state: discovery.candidates.length ? "choice-needed" : "not-found", reason }
        : { state: "incomplete-discovery", reason };
      this.lastFailure = "Automatic mode was not enabled. The saved selection is unchanged.";
      this.processReady = false;
      return this.currentStatus(state, { reason });
    } catch (error) {
      return this.rememberFailure(error);
    } finally { this.busy = false; }
  }

  async recheck(): Promise<VideoToolsStatus> {
    this.enterBusy();
    this.downloading = false;
    await this.ensureLoaded();
    try {
      if (this.loadFailure) throw new Error("Decoder settings are invalid. Clear selection or save a valid manual pair.");
      if (!this.saved) {
        this.processReady = false;
        this.discoveryOutcome = undefined;
        return this.currentStatus("not-set-up", { reason: "Choose automatic detection or save a manual pair before checking again." });
      }
      if (isPin(this.saved)) {
        const request = await this.requestForSaved(this.saved);
        await this.verifyPair(request, this.saved.files);
        this.lastFailure = undefined;
        this.attemptPath = null;
        this.processReady = true;
        this.discoveryOutcome = undefined;
        return this.currentStatus("ready");
      }
      if (this.saved.mode !== "automatic") throw new Error("Choose and save a manual decoder pair before checking again.");
      const discovery = await this.discover(true);
      if (!discovery.complete || discovery.candidates.length !== 1) {
        return await this.finishDiscoveryWithoutPin(discovery, false);
      }
      const record = this.candidates.get(discovery.candidates[0]!.candidateId)!;
      return await this.verifyAndSaveAutomatic(record, undefined, true);
    } catch (error) {
      return this.rememberFailure(error, isPin(this.saved) ? this.saved.configuredPath : null);
    } finally { this.busy = false; }
  }

  beginGuidedDownload(): VideoToolsStatus {
    if (this.busy) throw new Error("Another video-tool check is active. Wait for it to finish.");
    this.downloading = true;
    this.lastFailure = undefined;
    this.discoveryOutcome = undefined;
    return this.currentStatus();
  }

  async requireReady(): Promise<{
    directory: string;
    manifest: VideoToolManifest;
    guard: { check: () => Promise<void>; close: () => Promise<void> };
  }> {
    this.enterBusy();
    let guard: VideoToolPairGuard | undefined;
    try {
      await this.ensureLoaded();
      if (this.loadFailure) throw new Error(this.loadFailure);
      if (this.downloading || this.lastFailure || !this.processReady || !isPin(this.saved)) {
        throw new Error(`Video tools are not Ready. ${this.currentStatus("needs-check").reason}`);
      }
      const request = await this.requestForSaved(this.saved);
      guard = await this.pathHelper.openPair(request);
      await this.checkStructure(guard);
      if (!samePath(guard.actualPaths[0], this.saved.configuredPath)) {
        throw new Error("The saved FFmpeg path no longer resolves to the selected file.");
      }
      const current = await guard.hashPair();
      await guard.checkPair();
      if (this.saved.files.some((file, index) =>
        file.sha256 !== current[index]!.sha256 || file.byteLength !== current[index]!.byteLength)) {
        throw new Error("A selected decoder changed. Check again before using it.");
      }
      const tools = this.saved;
      this.busy = false;
      let closed = false;
      return {
        directory: path.win32.dirname(tools.configuredPath),
        manifest: {
          schemaVersion: 1, distributionApproved: false,
          provenance: "Author-selected external executables; not distributed by Demo Creator.",
          license: "External FFmpeg build license applies; see its supplier notices.",
          files: tools.files.map((file) => ({ ...file }))
        },
        guard: {
          async check() {
            if (closed) throw new Error("The video-tool guard is closed.");
            await guard!.checkPair();
          },
          async close() {
            if (closed) return;
            closed = true;
            await guard!.close();
          }
        }
      };
    } catch (error) {
      if (guard) await guard.close();
      this.rememberFailure(error, isPin(this.saved) ? this.saved.configuredPath : null);
      throw new Error(`Video tools are not Ready. ${messageOf(error)}`);
    } finally {
      this.busy = false;
    }
  }
}
