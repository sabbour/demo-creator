import path from "node:path";
import { videoLimits } from "./video-context.js";
import type { VideoToolIdentity } from "../shared/video-tools.js";

export type SavedTools =
  | { schemaVersion: 1; configuredPath: string; files: VideoToolIdentity[] }
  | { schemaVersion: 2; mode: "manual"; configuredPath: string; discoveredPath: string; files: VideoToolIdentity[] }
  | { schemaVersion: 2; mode: "automatic"; configuredPath: string | null; discoveredPath: string | null; files: VideoToolIdentity[] };

export const isOrdinaryDrivePath = (value: string): boolean =>
  /^[A-Za-z]:\\/.test(value) && !/[\/]/.test(value) && !value.startsWith("\\\\") &&
  !/(?:^|\\)\.{1,2}(?:\\|$)/.test(value);

function isIdentity(value: unknown, name: string): value is VideoToolIdentity {
  if (!value || typeof value !== "object") return false;
  const file = value as Partial<VideoToolIdentity>;
  return file.name === name && /^[a-f0-9]{64}$/.test(file.sha256 ?? "") &&
    Number.isSafeInteger(file.byteLength) && file.byteLength! > 0 && file.byteLength! <= videoLimits.toolBytes &&
    typeof file.version === "string" && file.version.length > 0 && file.version.length <= 1024;
}

export function isSavedTools(value: unknown): value is SavedTools {
  if (!value || typeof value !== "object") return false;
  const saved = value as Record<string, unknown>;
  if (!Array.isArray(saved.files)) return false;
  const files = saved.files;
  const pairIsValid = files.length === 2 && isIdentity(files[0], "ffmpeg.exe") && isIdentity(files[1], "ffprobe.exe");
  if (saved.schemaVersion === 1) {
    return typeof saved.configuredPath === "string" && isOrdinaryDrivePath(saved.configuredPath) &&
      path.win32.basename(saved.configuredPath).toLowerCase() === "ffmpeg.exe" && pairIsValid;
  }
  if (saved.schemaVersion !== 2 || (saved.mode !== "manual" && saved.mode !== "automatic")) return false;
  if (saved.mode === "manual") {
    return typeof saved.configuredPath === "string" && isOrdinaryDrivePath(saved.configuredPath) &&
      path.win32.basename(saved.configuredPath).toLowerCase() === "ffmpeg.exe" &&
      saved.discoveredPath === saved.configuredPath && pairIsValid;
  }
  if (saved.configuredPath === null && saved.discoveredPath === null) return files.length === 0;
  return typeof saved.configuredPath === "string" && isOrdinaryDrivePath(saved.configuredPath) &&
    path.win32.basename(saved.configuredPath).toLowerCase() === "ffmpeg.exe" &&
    typeof saved.discoveredPath === "string" && isOrdinaryDrivePath(saved.discoveredPath) && pairIsValid;
}
