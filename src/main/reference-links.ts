import type { ReferenceLinkMetadata } from "../shared/reference-preview.js";

export function isSignInRequiredUrl(value: string | URL): boolean {
  const url = typeof value === "string" ? new URL(value) : value;
  const host = url.hostname.toLowerCase(), pathname = url.pathname.toLowerCase();
  return ["portal.azure.com", "ms.portal.azure.com", "login.microsoftonline.com", "login.live.com",
    "accounts.google.com"].includes(host) ||
    ((host === "figma.com" || host === "www.figma.com") && /^\/(?:login|signin)(?:\/|$)/.test(pathname));
}

export function classifyReferenceUrl(value: string): Pick<ReferenceLinkMetadata, "kind"> &
  Partial<Pick<ReferenceLinkMetadata, "timestampSeconds" | "nodeId">> {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Use an HTTP or HTTPS link without sign-in details.");
  }
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname.toLowerCase();
  const domain = (name: string) => host === name || host.endsWith(`.${name}`);
  if (domain("youtube.com") || host === "youtu.be") {
    const time = url.searchParams.get("t") ?? url.searchParams.get("start") ?? new URLSearchParams(url.hash.slice(1)).get("t");
    const timestampSeconds = parseVideoTimestamp(time);
    return { kind: "youtube", ...(timestampSeconds !== undefined ? { timestampSeconds } : {}) };
  }
  if (domain("vimeo.com")) return { kind: "vimeo" };
  if (domain("loom.com")) return { kind: "loom" };
  if (host === "web.microsoftstream.com" || host === "stream.microsoft.com" ||
      (domain("sharepoint.com") && /\/(?:stream|stream\.aspx)(?:\/|$)/.test(pathname))) return { kind: "microsoft-stream" };
  if (domain("figma.com") && /^\/(?:file|design|proto|board)\//.test(pathname)) {
    const nodeId = url.searchParams.get("node-id");
    return { kind: "figma", ...(nodeId ? { nodeId: nodeId.slice(0, 128) } : {}) };
  }
  if (host === "gist.github.com") return { kind: "github-gist" };
  if (host === "github.com") {
    if (/^\/[^/]+\/[^/]+\/issues\/\d+(?:\/|$)/.test(pathname)) return { kind: "github-issue" };
    if (/^\/[^/]+\/[^/]+\/pull\/\d+(?:\/|$)/.test(pathname)) return { kind: "github-pr" };
    if (/^\/[^/]+\/[^/]+\/blob\//.test(pathname)) return { kind: "github-blob" };
    if (/^\/[^/]+\/[^/]+(?:\/|$)/.test(pathname)) return { kind: "github-repo" };
  }
  if (host === "learn.microsoft.com" || host === "docs.microsoft.com") return { kind: "documentation" };
  if (/\.(?:png|jpe?g|webp|gif|avif|bmp|svg)$/.test(pathname)) return { kind: "image" };
  if (/\.(?:mp4|webm|mov|m4v|avi|mkv)$/.test(pathname)) return { kind: "video" };
  if (/\.pdf$/.test(pathname)) return { kind: "pdf" };
  if (domain("sharepoint.com") || host === "1drv.ms" || host === "onedrive.live.com" ||
      domain("office.com") || /\.(?:docx?|xlsx?|pptx?)$/.test(pathname)) return { kind: "office" };
  return { kind: "page" };
}

function parseVideoTimestamp(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+(?:\.\d+)?s?$/.test(value)) {
    const seconds = Number(value.replace(/s$/, ""));
    return seconds <= 1_209_600 ? seconds : undefined;
  }
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!match) return undefined;
  const seconds = Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return seconds <= 1_209_600 ? seconds : undefined;
}

export function publicOembedUrl(source: string): string | undefined {
  const kind = classifyReferenceUrl(source).kind;
  const base = kind === "youtube" ? "https://www.youtube.com/oembed"
    : kind === "vimeo" ? "https://vimeo.com/api/oembed.json"
      : kind === "figma" ? "https://www.figma.com/api/oembed" : undefined;
  if (!base) return undefined;
  const url = new URL(base);
  url.searchParams.set("url", source);
  url.searchParams.set("format", "json");
  return url.href;
}
