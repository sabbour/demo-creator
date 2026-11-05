import { videoToolsChannels, videoToolsDownloadUrl } from "../shared/video-tools.js";
import type { VideoToolsStore } from "./video-tools-store.js";

export function registerVideoToolsIpc(
  handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void,
  trusted: (event: unknown) => void,
  store: VideoToolsStore,
  browse: () => Promise<string | null>,
  openGuide: (url: string) => Promise<void>
): void {
  handle(videoToolsChannels.status, (event) => { trusted(event); return store.status(); });
  handle(videoToolsChannels.detect, (event) => { trusted(event); return store.detect(); });
  handle(videoToolsChannels.select, (event, executable) => {
    trusted(event);
    if (typeof executable !== "string" || executable.length > 4096) throw new Error("Enter a full local FFmpeg path.");
    return store.select(executable);
  });
  handle(videoToolsChannels.browse, (event) => { trusted(event); return browse(); });
  handle(videoToolsChannels.guide, async (event) => {
    trusted(event);
    await openGuide(videoToolsDownloadUrl);
    return store.beginGuidedDownload();
  });
}
