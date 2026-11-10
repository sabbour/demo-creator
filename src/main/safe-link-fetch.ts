import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isSignInRequiredUrl } from "./reference-links.js";
import type { NetworkFetchPermissionFacts } from "../shared/permissions.js";

export const linkFetchLimits = Object.freeze({
  milliseconds: 10_000, redirects: 5, htmlBytes: 1024 * 1024,
  imageBytes: 8 * 1024 * 1024, thumbnailBytes: 1024 * 1024, jsonBytes: 256 * 1024
});
export interface LinkResponse {
  url: string;
  status: number;
  headers: Record<string, string>;
  bytes: Buffer;
  contentType: string;
}
export interface LinkFetchOptions {
  mode?: "page" | "image" | "json" | "headers";
  allowHttp?: boolean;
  maxBytes?: number;
  deadline?: number;
  signal?: AbortSignal;
  budget?: { remainingMs: number };
}
type Address = { address: string; family: number };
export interface PinnedRequest {
  url: URL;
  address: Address;
  mode: NonNullable<LinkFetchOptions["mode"]>;
  maxBytes?: number;
  signal: AbortSignal;
}
export type LinkTransport = (request: PinnedRequest) => Promise<Omit<LinkResponse, "url" | "contentType">>;
export class SignInRequiredError extends Error {
  constructor() { super("Needs sign-in to read."); }
}

export class SafeLinkFetcher {
  constructor(
    private readonly resolve: (hostname: string) => Promise<Address[]> =
      (hostname) => lookup(hostname, { all: true, verbatim: true }),
    private readonly transport: LinkTransport = createPinnedLinkTransport(),
    private readonly authorize: (
      origin: string,
      signal: AbortSignal,
      facts: NetworkFetchPermissionFacts
    ) => Promise<void> = async () => {},
    private readonly recordOutcome: (origin: string, outcome: "succeeded" | "failed") => Promise<void> = async () => {}
  ) {}

  async fetch(value: string, options: LinkFetchOptions = {}): Promise<LinkResponse> {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    let remaining = Math.min(options.budget?.remainingMs ?? Infinity, linkFetchLimits.milliseconds);
    let started: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let authorizedOrigin: string | undefined;
    const pauseTimer = () => {
      if (started !== undefined) remaining = Math.max(0, remaining - (Date.now() - started));
      started = undefined;
      clearTimeout(timer);
    };
    options.signal?.addEventListener("abort", cancel, { once: true });
    if (options.signal?.aborted) cancel();
    try {
      let url = checkedUrl(value, options.allowHttp === true);
      for (let redirects = 0; ; redirects += 1) {
        controller.signal.throwIfAborted();
        if (isSignInRequiredUrl(url)) throw new SignInRequiredError();
        pauseTimer();
        await this.authorize(url.origin, controller.signal, {
          kind: "network.fetch",
          origin: url.origin,
          protocol: url.protocol === "http:" ? "http:" : "https:",
          method: "GET",
          hasCredentials: Boolean(url.username || url.password),
          httpAllowed: options.allowHttp === true
        });
        authorizedOrigin = url.origin;
        controller.signal.throwIfAborted();
        started = Date.now();
        const timeLeft = Math.min(remaining, (options.deadline ?? Infinity) - started);
        if (timeLeft <= 0) { cancel(); controller.signal.throwIfAborted(); }
        timer = setTimeout(cancel, timeLeft);
        const hostname = url.hostname.replace(/^\[|\]$/g, "");
        const family = isIP(hostname);
        const addresses = family ? [{ address: hostname, family }] :
          await abortable(this.resolve(hostname), controller.signal);
        if (!addresses.length || addresses.some(({ address, family: reported }) =>
          isIP(address) !== reported || !isPublicAddress(address))) {
          throw new Error("Link previews cannot access private, local, or reserved network addresses.");
        }
        const response = await abortable(this.transport({
          url, address: addresses[0]!, mode: options.mode ?? "page",
          ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
          signal: controller.signal
        }), controller.signal);
        await this.recordOutcome(url.origin, "succeeded");
        authorizedOrigin = undefined;
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          if (redirects >= linkFetchLimits.redirects || !response.headers.location) {
            throw new Error("The link preview exceeded its redirect limit.");
          }
          url = checkedUrl(new URL(response.headers.location, url).href, options.allowHttp === true);
          continue;
        }
        const declared = contentType(response.headers["content-type"]);
        if (response.status < 200 || response.status >= 300) {
          return { ...response, bytes: Buffer.alloc(0), url: url.href, contentType: declared };
        }
        const cap = responseByteLimit(declared, options.mode ?? "page", options.maxBytes);
        if ((response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity") ||
            (cap > 0 && Number(response.headers["content-length"] ?? 0) > cap)) {
          throw new Error("The preview is compressed or exceeds its byte limit.");
        }
        if (response.bytes.length > cap) throw new Error("The link preview is too large.");
        const actual = sniffLinkContent(response.bytes, declared);
        if (response.bytes.length > responseByteLimit(actual, options.mode ?? "page", options.maxBytes)) {
          throw new Error("The link preview is too large for its detected content type.");
        }
        if (response.bytes.length && declared !== "application/octet-stream" && declared !== actual) {
          throw new Error("The link contents do not match their content type.");
        }
        return { ...response, url: url.href, contentType: actual };
      }
    } catch (error) {
      if (authorizedOrigin) await this.recordOutcome(authorizedOrigin, "failed");
      if (controller.signal.aborted) throw new Error("The link preview was stopped or took too long.");
      throw error;
    } finally {
      pauseTimer();
      if (options.budget) options.budget.remainingMs = remaining;
      options.signal?.removeEventListener("abort", cancel);
    }
  }
}

function checkedUrl(value: string, allowHttp: boolean): URL {
  if (value.length > 4096 || /[\u0000-\u0020\\]/.test(value)) throw new Error("Use a valid public HTTPS link.");
  const url = new URL(value);
  if (url.username || url.password || (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:"))) {
    throw new Error("Automatic previews use HTTPS without sign-in details. HTTP needs explicit approval.");
  }
  return url;
}

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number) as [number, number, number, number];
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 ||
        (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113) || address === "168.63.129.16");
  }
  if (isIP(address) !== 6) return false;
  const ip = ipv6Number(address);
  if (ip === undefined || ip >> 125n !== 1n) return false;
  return !([
    ["2001::", 32], ["2001:db8::", 32], ["2002::", 16], ["2001:2::", 48],
    ["2001:10::", 28], ["2001:20::", 28], ["3fff::", 20]
  ] as const).some(([base, bits]) => ip >> BigInt(128 - bits) === ipv6Number(base)! >> BigInt(128 - bits));
}

function ipv6Number(value: string): bigint | undefined {
  const halves = value.split("::");
  const before = halves[0] ? halves[0].split(":") : [];
  const after = halves[1] ? halves[1].split(":") : [];
  const groups = halves.length === 2 ? [...before, ...Array(8 - before.length - after.length).fill("0"), ...after] : before;
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return undefined;
  return groups.reduce((result, group) => result * 65536n + BigInt(parseInt(group, 16)), 0n);
}

function contentType(value = ""): string {
  const type = value.split(";")[0]!.trim().toLowerCase();
  return type === "application/xhtml+xml" ? "text/html" : type === "image/jpg" ? "image/jpeg" : type || "application/octet-stream";
}

function responseByteLimit(type: string, mode: NonNullable<LinkFetchOptions["mode"]>, requested?: number): number {
  const cap = mode === "headers" ? 0 : mode === "json"
    ? ["application/json", "application/octet-stream"].includes(type) ? linkFetchLimits.jsonBytes : 0
    : mode === "image" ? type.startsWith("image/") || type === "application/octet-stream" ? linkFetchLimits.imageBytes : 0
      : type === "text/html" ? linkFetchLimits.htmlBytes
        : type.startsWith("image/") || type === "application/octet-stream" ? linkFetchLimits.imageBytes : 0;
  return Math.min(cap, requested ?? cap);
}

export function sniffLinkContent(bytes: Buffer, declared: string): string {
  if (!bytes.length) return declared;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  const prefix = bytes.subarray(0, 512).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if (/^(?:<!doctype\s+html|<html\b|<head\b|<meta\b|<title\b)/i.test(prefix)) return "text/html";
  if (/^[{[]/.test(prefix) && declared === "application/json") return "application/json";
  return "application/octet-stream";
}

async function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let cancel!: () => void;
  try {
    return await Promise.race([operation, new Promise<never>((_resolve, reject) => {
      cancel = () => reject(new Error("The link preview was stopped."));
      signal.addEventListener("abort", cancel, { once: true });
    })]);
  } finally { signal.removeEventListener("abort", cancel); }
}

export function createPinnedLinkTransport(requests = { http: httpRequest, https: httpsRequest }): LinkTransport {
  return ({ url, address, mode, maxBytes, signal }) => new Promise((resolve, reject) => {
  const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
    if (typeof options === "object" && options.all) callback(null, [address]);
    else callback(null, address.address, address.family);
  };
  const request = (url.protocol === "https:" ? requests.https : requests.http)(url, {
    method: "GET", agent: false, signal, lookup: pinnedLookup,
    headers: { "User-Agent": "Demo Creator link preview", Accept: "text/html, application/json, image/png, image/jpeg, image/webp",
      "Accept-Encoding": "identity" }
  }, (response) => {
    const headers: Record<string, string> = {};
    for (const name of ["content-type", "content-length", "content-encoding", "location"]) {
      const value = response.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    const status = response.statusCode ?? 0;
    const cap = responseByteLimit(contentType(headers["content-type"]), mode, maxBytes);
    if (status < 200 || status >= 300 || cap === 0) {
      resolve({ status, headers, bytes: Buffer.alloc(0) });
      response.destroy();
      return;
    }
    if ((headers["content-encoding"] && headers["content-encoding"] !== "identity") ||
        Number(headers["content-length"] ?? 0) > cap) {
      response.destroy();
      reject(new Error("The preview is compressed or exceeds its byte limit."));
      return;
    }
    const chunks: Buffer[] = [];
    let length = 0;
    response.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > cap) {
        response.destroy(new Error("The link preview is too large."));
      } else chunks.push(chunk);
    });
    response.on("end", () => resolve({ status, headers, bytes: Buffer.concat(chunks, length) }));
    response.on("error", reject);
  });
  request.on("error", reject);
  request.end();
  });
}
