export interface VideoToolIdentity {
  name: "ffmpeg.exe" | "ffprobe.exe";
  sha256: string;
  byteLength: number;
  version: string;
}

export interface VideoToolsStatus {
  state: "not-set-up" | "downloading" | "checking" | "needs-check" | "ready" | "failed" |
    "not-found" | "incomplete-discovery" | "choice-needed";
  mode: "manual" | "automatic" | null;
  configuredPath: string | null;
  discoveredPath: string | null;
  generation: number;
  reason: string;
  files: VideoToolIdentity[];
  candidates: VideoToolsCandidate[];
  issues: VideoToolsDiscovery["issues"];
  attemptPath: string | null;
}

export interface VideoToolsCandidate {
  candidateId: string;
  discoveredPath: string;
  configuredPath: string;
  alias: boolean;
}

export interface VideoToolsDiscovery {
  generation: number;
  complete: boolean;
  candidates: VideoToolsCandidate[];
  issues: Array<{ source: "known-folder" | "links" | "packages" | "path" | "capacity"; code: string }>;
}

export interface AutomaticVideoToolsChoice {
  candidateId?: string;
  generation?: number;
  replace?: boolean;
}

export const videoToolsChannels = {
  status: "video-tools:status",
  detect: "video-tools:detect",
  select: "video-tools:select",
  browse: "video-tools:browse",
  guide: "video-tools:download-guide",
  recheck: "video-tools:recheck",
  automatic: "video-tools:automatic"
} as const;

export const videoToolsDownloadUrl = "https://ffmpeg.org/download.html#build-windows";
