import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { ConnectionTestErrorCode, CustomModelProviderType, CustomModelEndpoint } from "../shared/app-settings.js";

export type EndpointValidationKind = CustomModelProviderType | "decision";

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>;
export type AddressPolicy = (ip: string) => boolean;

export interface EndpointNormalizationOptions {
  extraAllowedHosts?: readonly string[];
}

export interface PinnedRequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
  providerKind?: EndpointValidationKind;
  extraAllowedHosts?: readonly string[];
  resolveHost?: HostResolver;
  isAddressAllowed?: AddressPolicy;
  allowInsecureHttpForTest?: boolean;
  useHttpForTest?: boolean;
  tlsRejectUnauthorizedForTest?: boolean;
  portOverrideForTest?: number;
}

export interface PinnedResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  bodyText: string;
  selectedAddress: string;
}

export interface PinnedStreamResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  stream: http.IncomingMessage;
  selectedAddress: string;
  destroy: () => void;
}

export type PinnedFetch = (url: string, options?: PinnedRequestOptions) => Promise<PinnedResponse>;
export type PinnedStreamRequest = (url: string, options?: PinnedRequestOptions) => Promise<PinnedStreamResponse>;

export class EndpointSecurityError extends Error {
  constructor(
    public readonly code: ConnectionTestErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "EndpointSecurityError";
  }
}

const DEFAULT_MAX_RESPONSE_BYTES = 1_048_576;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 120_000;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".arpa",
];

const AZURE_FOUNDRY_SUFFIXES = [
  "cognitiveservices.azure.com",
  "services.ai.azure.com",
];

const AZURE_ALL_SUFFIXES = [
  "openai.azure.com",
  "cognitiveservices.azure.com",
  "services.ai.azure.com",
];

function matchesHostSuffix(hostname: string, suffix: string): boolean {
  if (hostname === suffix) return false;
  return hostname.endsWith(`.${suffix}`);
}

function matchesExactOrSubdomain(hostname: string, pattern: string): boolean {
  const lower = pattern.toLowerCase();
  if (lower.startsWith("*.")) {
    return matchesHostSuffix(hostname, lower.slice(2));
  }
  return hostname === lower;
}

function isValidPublicDomainName(hostname: string): boolean {
  if (!hostname || hostname.length > 253) return false;
  if (net.isIP(hostname) !== 0) return false;
  if (hostname.startsWith("[") || hostname.endsWith("]")) return false;
  if (BLOCKED_HOSTNAMES.has(hostname)) return false;
  if (BLOCKED_HOSTNAME_SUFFIXES.some(suffix => hostname.endsWith(suffix))) return false;
  const labels = hostname.split(".");
  if (labels.length < 2) return false;
  return labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function isAllowedEndpointHost(
  hostname: string,
  kind: EndpointValidationKind,
  extraAllowedHosts: readonly string[] = [],
): boolean {
  const lower = hostname.toLowerCase();
  if (!isValidPublicDomainName(lower)) {
    return false;
  }
  if (extraAllowedHosts.some(pattern => matchesExactOrSubdomain(lower, pattern))) {
    return true;
  }
  switch (kind) {
    case "decision":
      return AZURE_FOUNDRY_SUFFIXES.some(suffix => matchesHostSuffix(lower, suffix));
    case "azure":
      return AZURE_ALL_SUFFIXES.some(suffix => matchesHostSuffix(lower, suffix));
    case "anthropic":
      return lower === "api.anthropic.com" ||
        AZURE_FOUNDRY_SUFFIXES.some(suffix => matchesHostSuffix(lower, suffix));
    case "openai":
      return true;
  }
}

function validateParsedEndpointUrl(
  rawUrl: string,
  kind: EndpointValidationKind,
  options: EndpointNormalizationOptions & { allowInsecureHttpForTest?: boolean } = {},
): URL {
  if (typeof rawUrl !== "string") {
    throw new EndpointSecurityError("endpoint_invalid", "Endpoint is invalid. Check the URL and route.");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) {
    throw new EndpointSecurityError("endpoint_invalid", "Endpoint is invalid. Check the URL and route.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new EndpointSecurityError("endpoint_invalid", "Endpoint is invalid. Check the URL and route.");
  }
  const allowHttp = options.allowInsecureHttpForTest === true;
  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    throw new EndpointSecurityError("endpoint_invalid", "Endpoint must use HTTPS.");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new EndpointSecurityError("endpoint_invalid", "Endpoint URL must not include credentials.");
  }
  if (!allowHttp && parsed.port !== "" && parsed.port !== "443") {
    throw new EndpointSecurityError("endpoint_invalid", "Endpoint URL must use the default HTTPS port.");
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    throw new EndpointSecurityError("endpoint_invalid", "Endpoint URL must not include a query string or fragment.");
  }
  const rawPath = parsed.pathname;
  if (/(?:^|\/)\.\.?(?:\/|$)/i.test(trimmed) || /(?:^|\/)\.\.?(?:\/|$)/i.test(rawPath) || /%2f|%5c/i.test(rawPath)) {
    throw new EndpointSecurityError("endpoint_invalid", "Endpoint path is invalid.");
  }
  if (!isAllowedEndpointHost(parsed.hostname, kind, options.extraAllowedHosts)) {
    throw new EndpointSecurityError("forbidden_destination", "Endpoint host is not allowed.");
  }
  return parsed;
}

export function normalizeModelEndpointBaseUrl(
  rawUrl: string,
  providerType: CustomModelProviderType,
  options: EndpointNormalizationOptions = {},
): string {
  const parsed = validateParsedEndpointUrl(rawUrl, providerType, options);
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `https://${parsed.hostname.toLowerCase()}${cleanPath}`;
}

export function modelRoute(endpoint: Pick<CustomModelEndpoint, "type" | "baseUrl" | "wireApi">): string {
  if (endpoint.type === "anthropic") {
    return `${endpoint.baseUrl}${endpoint.baseUrl.endsWith("/v1") ? "" : "/v1"}/messages`;
  }
  return `${endpoint.baseUrl}/${endpoint.wireApi === "responses" ? "responses" : "chat/completions"}`;
}

export function normalizeDecisionEndpoint(
  rawUrl: string,
  options: EndpointNormalizationOptions = {},
): string {
  const parsed = validateParsedEndpointUrl(rawUrl, "decision", options);
  let basePath = parsed.pathname.replace(/\/+$/, "");
  const suffixes = [
    "/providers/microsoft/v1/systemone",
    "/providers/microsoft/v1",
    "/providers/microsoft",
    "/v1/systemone",
    "/systemone",
  ];
  const lowerPath = basePath.toLowerCase();
  for (const suffix of suffixes) {
    if (lowerPath.endsWith(suffix)) {
      basePath = basePath.slice(0, basePath.length - suffix.length);
      break;
    }
  }
  return `https://${parsed.hostname.toLowerCase()}${basePath}/providers/microsoft/v1/systemone`;
}

function isPublicIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map(part => Number(part));
  if (octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = octets as [number, number, number, number];
  if (a === 0) return false; // 0.0.0.0/8
  if (a === 10) return false; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10
  if (a === 127) return false; // 127.0.0.0/8
  if (a === 169 && b === 254) return false; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return false; // 192.0.2.0/24
  if (a === 192 && b === 168) return false; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return false; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return false; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return false; // 203.0.113.0/24
  if (a >= 224) return false; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return true;
}

function parseIpv6Groups(ip: string): number[] | null {
  if (ip.includes("%")) return null;
  let normalized = ip.toLowerCase();
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
    const ipv4Part = normalized.slice(lastColon + 1);
    if (!net.isIPv4(ipv4Part)) return null;
    const octets = ipv4Part.split(".").map(Number);
    const high = ((octets[0]! << 8) | octets[1]!).toString(16);
    const low = ((octets[2]! << 8) | octets[3]!).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = normalized.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const groups: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(Number.parseInt(part, 16));
    }
    return groups;
  };
  const left = parseSide(halves[0]!);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(halves[1]!);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isPublicIpAddress(ip: string): boolean {
  if (typeof ip !== "string" || ip.includes("%")) return false;
  const kind = net.isIP(ip);
  if (kind === 4) {
    return isPublicIpv4(ip);
  }
  if (kind === 6) {
    const groups = parseIpv6Groups(ip);
    if (!groups) return false;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
      number, number, number, number, number, number, number, number,
    ];
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      // ::/96 includes ::, ::1, and deprecated IPv4-compatible addresses
      return false;
    }
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      // IPv4-mapped IPv6 ::ffff:a.b.c.d
      const embedded = `${(g6 >> 8) & 0xff}.${g6 & 0xff}.${(g7 >> 8) & 0xff}.${g7 & 0xff}`;
      return isPublicIpv4(embedded);
    }
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return false; // 64:ff9b::/96 NAT64
    }
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
      return false; // 100::/64 discard
    }
    if (g0 === 0x2001 && g1 === 0x0db8) {
      return false; // 2001:db8::/32 documentation
    }
    if ((g0 & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
    if ((g0 & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
    if ((g0 & 0xffc0) === 0xfec0) return false; // fec0::/10 site-local
    if ((g0 & 0xff00) === 0xff00) return false; // ff00::/8 multicast
    return true;
  }
  return false;
}

async function defaultResolveHost(hostname: string): Promise<ResolvedAddress[]> {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results
    .filter((entry): entry is { address: string; family: 4 | 6 } =>
      entry.family === 4 || entry.family === 6)
    .map(entry => ({ address: entry.address, family: entry.family }));
}

export async function resolveAndPinHost(
  hostname: string,
  resolveHost: HostResolver = defaultResolveHost,
  isAddressAllowed: AddressPolicy = isPublicIpAddress,
): Promise<ResolvedAddress> {
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolveHost(hostname);
  } catch {
    throw new EndpointSecurityError("provider_unavailable", "Could not resolve endpoint host.");
  }
  if (!addresses.length) {
    throw new EndpointSecurityError("provider_unavailable", "Could not resolve endpoint host.");
  }
  for (const entry of addresses) {
    if (!isAddressAllowed(entry.address)) {
      throw new EndpointSecurityError(
        "forbidden_destination",
        "Endpoint resolved to a private or disallowed network address.",
      );
    }
  }
  return addresses[0]!;
}

export function createPinnedFetch(defaults: Partial<PinnedRequestOptions> = {}): PinnedFetch {
  return async (rawUrl: string, options: PinnedRequestOptions = {}): Promise<PinnedResponse> => {
    const merged = { ...defaults, ...options };
    const kind = merged.providerKind ?? "openai";
    const parsed = validateParsedEndpointUrl(rawUrl, kind, {
      ...(merged.extraAllowedHosts ? { extraAllowedHosts: merged.extraAllowedHosts } : {}),
      ...(merged.allowInsecureHttpForTest ? { allowInsecureHttpForTest: true } : {}),
    });

    if (merged.signal?.aborted) {
      throw new EndpointSecurityError("timeout", "The request was cancelled.");
    }

    const pinned = await resolveAndPinHost(
      parsed.hostname,
      merged.resolveHost ?? defaultResolveHost,
      merged.isAddressAllowed ?? isPublicIpAddress,
    );

    if (merged.signal?.aborted) throw new EndpointSecurityError("timeout", "The request was cancelled.");
    const timeoutMs = merged.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxResponseBytes = merged.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    const method = merged.method ?? "POST";
    const isHttps = parsed.protocol === "https:" && merged.useHttpForTest !== true;
    const port = merged.portOverrideForTest ?? (parsed.port ? Number(parsed.port) : isHttps ? 443 : 80);

    return new Promise<PinnedResponse>((resolve, reject) => {
      let settled = false;
      const finishError = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const finishSuccess = (response: PinnedResponse) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(response);
      };

      const lookup: net.LookupFunction = (_hostname, lookupOpts, callback) => {
        if (typeof lookupOpts === "object" && lookupOpts !== null && lookupOpts.all) {
          (callback as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
            null,
            [{ address: pinned.address, family: pinned.family }],
          );
          return;
        }
        (callback as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
          null,
          pinned.address,
          pinned.family,
        );
      };

      const req = (isHttps ? https.request : http.request)(
        {
          protocol: isHttps ? "https:" : "http:",
          hostname: parsed.hostname,
          port,
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers: merged.headers,
          agent: false,
          lookup,
          ...(isHttps
            ? {
                servername: parsed.hostname,
                rejectUnauthorized: merged.tlsRejectUnauthorizedForTest ?? true,
              }
            : {}),
        },
        res => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            res.destroy();
            req.destroy();
            finishError(new EndpointSecurityError("redirect_rejected", "The service redirect was rejected."));
            return;
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;
          res.on("data", (chunk: Buffer | string) => {
            const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
            totalBytes += buf.length;
            if (totalBytes > maxResponseBytes) {
              res.destroy();
              req.destroy();
              finishError(new EndpointSecurityError("invalid_response", "The service response exceeded the size limit."));
              return;
            }
            chunks.push(buf);
          });
          res.on("end", () => {
            const bodyText = Buffer.concat(chunks).toString("utf8");
            const headers: Record<string, string | string[] | undefined> = {};
            for (const [k, v] of Object.entries(res.headers)) {
              headers[k] = v;
            }
            finishSuccess({
              status,
              headers,
              bodyText,
              selectedAddress: pinned.address,
            });
          });
          res.on("error", () => {
            finishError(new EndpointSecurityError("provider_unavailable", "The service connection failed."));
          });
        },
      );

      const onAbort = () => {
        req.destroy();
        finishError(new EndpointSecurityError("timeout", "The request was cancelled."));
      };
      const timer = setTimeout(() => {
        req.destroy();
        finishError(new EndpointSecurityError("timeout", "The connection test timed out."));
      }, timeoutMs);

      const cleanup = () => {
        clearTimeout(timer);
        merged.signal?.removeEventListener("abort", onAbort);
      };

      if (merged.signal) {
        merged.signal.addEventListener("abort", onAbort, { once: true });
      }

      req.on("error", () => {
        finishError(new EndpointSecurityError("provider_unavailable", "The service is unavailable. Check the endpoint and deployment."));
      });

      if (merged.body !== undefined) {
        req.write(merged.body);
      }
      req.end();
    });
  };
}

export function createPinnedStreamRequest(
  defaults: Partial<PinnedRequestOptions> = {},
): PinnedStreamRequest {
  return async (rawUrl: string, options: PinnedRequestOptions = {}): Promise<PinnedStreamResponse> => {
    const merged = { ...defaults, ...options };
    const kind = merged.providerKind ?? "openai";
    const parsed = validateParsedEndpointUrl(rawUrl, kind, {
      ...(merged.extraAllowedHosts ? { extraAllowedHosts: merged.extraAllowedHosts } : {}),
      ...(merged.allowInsecureHttpForTest ? { allowInsecureHttpForTest: true } : {}),
    });

    if (merged.signal?.aborted) {
      throw new EndpointSecurityError("timeout", "The request was cancelled.");
    }

    const pinned = await resolveAndPinHost(
      parsed.hostname,
      merged.resolveHost ?? defaultResolveHost,
      merged.isAddressAllowed ?? isPublicIpAddress,
    );

    if (merged.signal?.aborted) throw new EndpointSecurityError("timeout", "The request was cancelled.");
    const idleTimeoutMs = merged.idleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS;
    const method = merged.method ?? "POST";
    const isHttps = parsed.protocol === "https:" && merged.useHttpForTest !== true;
    const port = merged.portOverrideForTest ?? (parsed.port ? Number(parsed.port) : isHttps ? 443 : 80);

    return new Promise<PinnedStreamResponse>((resolve, reject) => {
      let settled = false;
      let activeRes: http.IncomingMessage | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const resetIdleTimer = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          activeRes?.destroy();
          req.destroy();
          if (!settled) {
            settled = true;
            cleanup();
            reject(new EndpointSecurityError("timeout", "The upstream connection timed out."));
          }
        }, idleTimeoutMs);
      };

      const onAbort = () => {
        activeRes?.destroy();
        req.destroy();
        if (!settled) {
          settled = true;
          cleanup();
          reject(new EndpointSecurityError("timeout", "The request was cancelled."));
        }
      };

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        merged.signal?.removeEventListener("abort", onAbort);
      };

      const lookup: net.LookupFunction = (_hostname, lookupOpts, callback) => {
        if (typeof lookupOpts === "object" && lookupOpts !== null && lookupOpts.all) {
          (callback as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
            null,
            [{ address: pinned.address, family: pinned.family }],
          );
          return;
        }
        (callback as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
          null,
          pinned.address,
          pinned.family,
        );
      };

      const req = (isHttps ? https.request : http.request)(
        {
          protocol: isHttps ? "https:" : "http:",
          hostname: parsed.hostname,
          port,
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers: merged.headers,
          agent: false,
          lookup,
          ...(isHttps
            ? {
                servername: parsed.hostname,
                rejectUnauthorized: merged.tlsRejectUnauthorizedForTest ?? true,
              }
            : {}),
        },
        res => {
          activeRes = res;
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            res.destroy();
            req.destroy();
            if (!settled) {
              settled = true;
              cleanup();
              reject(new EndpointSecurityError("redirect_rejected", "The service redirect was rejected."));
            }
            return;
          }

          const sock = res.socket;
          resetIdleTimer();
          sock?.on("data", resetIdleTimer);
          const fullCleanup = () => {
            sock?.off("data", resetIdleTimer);
            cleanup();
          };
          res.once("end", fullCleanup);
          res.once("close", fullCleanup);
          res.once("error", fullCleanup);

          const headers: Record<string, string | string[] | undefined> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            headers[k] = v;
          }

          if (!settled) {
            settled = true;
            resolve({
              status,
              headers,
              stream: res,
              selectedAddress: pinned.address,
              destroy: () => {
                cleanup();
                res.destroy();
                req.destroy();
              },
            });
          }
        },
      );

      if (merged.signal) {
        merged.signal.addEventListener("abort", onAbort, { once: true });
      }
      resetIdleTimer();

      req.on("error", () => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new EndpointSecurityError("provider_unavailable", "The service is unavailable. Check the endpoint and deployment."));
        }
      });

      if (merged.body !== undefined) {
        req.write(merged.body);
      }
      req.end();
    });
  };
}
