import { videoToolsChannels, videoToolsDownloadUrl } from "../shared/video-tools.js";
import type { VideoToolsStore } from "./video-tools-store.js";

export function registerVideoToolsIpc(
  handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void,
  trusted: (event: unknown) => void,
  store: VideoToolsStore,
  browse: () => Promise<string | null>,
  openGuide: (url: string) => Promise<void>
): void {
  handle(videoToolsChannels.status, (event, ...args) => {
    trusted(event);
    if (args.length) throw new Error("Video-tool status does not accept a payload.");
    return store.status();
  });
  handle(videoToolsChannels.detect, (event, ...args) => {
    trusted(event);
    if (args.length) throw new Error("Video-tool detection does not accept a payload.");
    return store.detect();
  });
  handle(videoToolsChannels.select, (event, executable) => {
    trusted(event);
    if (typeof executable !== "string" || executable.length > 4096) throw new Error("Enter a full local FFmpeg path.");
    return store.select(executable);
  });
  handle(videoToolsChannels.browse, (event) => { trusted(event); return browse(); });
  handle(videoToolsChannels.recheck, (event, ...args) => {
    trusted(event);
    if (args.length) throw new Error("Check again does not accept a path or mode.");
    return store.recheck();
  });
  handle(videoToolsChannels.automatic, (event, ...args) => {
    trusted(event);
    if (args.length !== 1) throw new Error("Automatic detection needs one request payload.");
    const value = args[0];
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Automatic detection needs an empty request or a current candidate choice.");
    }
    const choice = value as Record<string, unknown>;
    if (Object.keys(choice).some((key) => !["candidateId", "generation", "replace"].includes(key))) {
      throw new Error("Automatic detection does not accept a path or unknown fields.");
    }
    const hasCandidate = choice.candidateId !== undefined || choice.generation !== undefined;
    if (hasCandidate) {
      if (typeof choice.candidateId !== "string" || choice.candidateId.length > 128 ||
          !Number.isSafeInteger(choice.generation) ||
          (choice.replace !== undefined && typeof choice.replace !== "boolean")) {
        throw new Error("Choose a current automatic-detection candidate.");
      }
    } else if (Object.keys(choice).length !== 0) {
      throw new Error("Automatic detection needs an empty request unless you choose a candidate.");
    }
    return store.useAutomatic(choice as { candidateId?: string; generation?: number; replace?: boolean });
  });
  handle(videoToolsChannels.guide, async (event) => {
    trusted(event);
    await openGuide(videoToolsDownloadUrl);
    return store.beginGuidedDownload();
  });
}
