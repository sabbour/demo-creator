export interface VideoToolIdentity {
  name: "ffmpeg.exe" | "ffprobe.exe";
  sha256: string;
  byteLength: number;
  version: string;
}

export interface VideoToolsStatus {
  state: "not-set-up" | "downloading" | "ready" | "failed";
  configuredPath: string | null;
  reason: string;
  files: VideoToolIdentity[];
}

export const videoToolsChannels = {
  status: "video-tools:status",
  detect: "video-tools:detect",
  select: "video-tools:select",
  browse: "video-tools:browse",
  guide: "video-tools:download-guide"
} as const;

export const videoToolsDownloadUrl = "https://ffmpeg.org/download.html#build-windows";
