import { createRequire } from "node:module";
import path from "node:path";

export type PairRequest =
  | { kind: "regular"; ffmpegPath: string }
  | { kind: "winget-alias" };

export interface VideoToolFileSnapshot {
  name: "ffmpeg.exe" | "ffprobe.exe";
  volumeId: string;
  fileId: string;
  byteLength: number;
}

export interface VideoToolPairSnapshot {
  actualPaths: [string, string];
  discoveredPath: string | null;
  aliasPath: string | null;
  files: [VideoToolFileSnapshot, VideoToolFileSnapshot];
}

export type VideoToolPairHashes = [
  { sha256: string; byteLength: number },
  { sha256: string; byteLength: number }
];

export interface VideoToolPairGuard extends VideoToolPairSnapshot {
  hashPair(): Promise<VideoToolPairHashes>;
  checkPair(): Promise<void>;
  close(): Promise<void>;
}

export interface VideoToolsPathHelper {
  localAppDataPath(): Promise<string>;
  listWinGetBuilds(): Promise<{ names: string[]; complete: boolean; issue?: string }>;
  openPair(request: PairRequest): Promise<VideoToolPairGuard>;
}

interface NativeAddon {
  localAppDataPath(): Promise<string>;
  listWinGetBuilds(): Promise<{ names: string[]; complete: boolean; issue?: string }>;
  openPair(request: PairRequest): Promise<{
    id: string;
    actualPaths: [string, string];
    discoveredPath: string | null;
    aliasPath: string | null;
    files: [VideoToolFileSnapshot, VideoToolFileSnapshot];
  }>;
  hashPair(id: string): Promise<VideoToolPairHashes>;
  checkPair(id: string): Promise<void>;
  closePair(id: string): Promise<void>;
}

let loaded: VideoToolsPathHelper | undefined;

export function getVideoToolsPaths(): VideoToolsPathHelper {
  if (process.platform !== "win32") throw new Error("Automatic video-tool path checks require Windows.");
  if (loaded) return loaded;
  const require = createRequire(path.join(__dirname, "index.js"));
  const addonPath = path.resolve(__dirname, "..", "native", "video-tools-paths.node");
  let addon: NativeAddon;
  try { addon = require(addonPath) as NativeAddon; }
  catch { throw new Error("The Windows video-tool path helper is unavailable. Reinstall the app or use another Windows build."); }
  if (!addon || typeof addon.localAppDataPath !== "function" || typeof addon.listWinGetBuilds !== "function" ||
      typeof addon.openPair !== "function" || typeof addon.hashPair !== "function" ||
      typeof addon.checkPair !== "function" || typeof addon.closePair !== "function") {
    throw new Error("The Windows video-tool path helper has an unsupported interface.");
  }
  loaded = {
    localAppDataPath: () => addon.localAppDataPath(),
    listWinGetBuilds: () => addon.listWinGetBuilds(),
    async openPair(request) {
      const opened = await addon.openPair(request);
      let closed = false;
      return {
        actualPaths: opened.actualPaths,
        discoveredPath: opened.discoveredPath,
        aliasPath: opened.aliasPath,
        files: opened.files,
        hashPair: () => addon.hashPair(opened.id),
        checkPair: () => addon.checkPair(opened.id),
        async close() {
          if (closed) return;
          closed = true;
          await addon.closePair(opened.id);
        }
      };
    }
  };
  return loaded;
}
