import { randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { CustomModelProviderType } from "../shared/app-settings.js";
import {
  createPinnedStreamRequest,
  EndpointSecurityError,
  normalizeModelEndpointBaseUrl,
  type PinnedRequestOptions,
  type PinnedStreamRequest,
} from "./model-endpoint-security.js";

export interface RelaySessionConfig {
  baseUrl: string;
  providerType: CustomModelProviderType;
  getCredential: () => Promise<{ kind: "apiKey"; value: string } | { kind: "bearer"; value: string }>;
  pinnedRequestOptions?: Partial<PinnedRequestOptions>;
}

export interface RelaySessionHandle {
  relayBaseUrl: string;
  localToken: string;
  revoke(): void;
}

interface ActiveRelaySession {
  config: RelaySessionConfig;
  normalizedBaseUrl: string;
  localTokenBuf: Buffer;
}

const MAX_RELAY_REQUEST_BYTES = 4 * 1024 * 1024;

function extractLocalToken(headers: http.IncomingHttpHeaders): string | null {
  const auth = headers.authorization;
  if (typeof auth === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1].trim();
  }
  const xApiKey = headers["x-api-key"];
  if (typeof xApiKey === "string" && xApiKey.trim()) {
    return xApiKey.trim();
  }
  const apiKey = headers["api-key"];
  if (typeof apiKey === "string" && apiKey.trim()) {
    return apiKey.trim();
  }
  return null;
}

function safeTokenMatch(candidate: string, expected: Buffer): boolean {
  const candidateBuf = Buffer.from(candidate, "utf8");
  if (candidateBuf.length !== expected.length) return false;
  return timingSafeEqual(candidateBuf, expected);
}

export class ModelEndpointRelay {
  private server: http.Server | undefined;
  private port: number | undefined;
  private readonly sessions = new Map<string, ActiveRelaySession>();
  private readonly pinnedStream: PinnedStreamRequest;

  constructor(pinnedStream: PinnedStreamRequest = createPinnedStreamRequest()) {
    this.pinnedStream = pinnedStream;
  }

  async start(): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Relay failed to bind to loopback port.");
    }
    this.server = server;
    this.port = address.port;
  }

  registerSession(config: RelaySessionConfig): RelaySessionHandle {
    if (!this.port) {
      throw new Error("Relay must be started before registering a session.");
    }
    const normalizedBaseUrl = normalizeModelEndpointBaseUrl(
      config.baseUrl,
      config.providerType,
      config.pinnedRequestOptions?.extraAllowedHosts
        ? { extraAllowedHosts: config.pinnedRequestOptions.extraAllowedHosts }
        : {},
    );
    const sessionId = randomBytes(12).toString("hex");
    const localToken = randomBytes(32).toString("hex");
    this.sessions.set(sessionId, {
      config,
      normalizedBaseUrl,
      localTokenBuf: Buffer.from(localToken, "utf8"),
    });
    return {
      relayBaseUrl: `http://127.0.0.1:${this.port}/s/${sessionId}`,
      localToken,
      revoke: () => {
        this.sessions.delete(sessionId);
      },
    };
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const rawUrl = req.url ?? "/";
    const match = /^\/s\/([a-f0-9]{24})(\/.*)?$/.exec(rawUrl);
    if (!match) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }
    const sessionId = match[1]!;
    const session = this.sessions.get(sessionId);
    const candidateToken = extractLocalToken(req.headers);
    if (!session || !candidateToken || !safeTokenMatch(candidateToken, session.localTokenBuf)) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }

    const suffixPath = match[2] ?? "";
    if (/(?:^|\/)\.\.?(?:\/|$)|%2f|%5c/i.test(suffixPath)) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_path" }));
      return;
    }

    const method = (req.method ?? "POST").toUpperCase();
    if (method !== "GET" && method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }

    let bodyBuffer: Buffer;
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
        total += buf.length;
        if (total > MAX_RELAY_REQUEST_BYTES) {
          res.writeHead(413, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "payload_too_large" }));
          return;
        }
        chunks.push(buf);
      }
      bodyBuffer = Buffer.concat(chunks);
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "bad_request" }));
      return;
    }

    let credential: { kind: "apiKey"; value: string } | { kind: "bearer"; value: string };
    try {
      credential = await session.config.getCredential();
    } catch {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "credential_unavailable" }));
      return;
    }

    const upstreamHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (!value) continue;
      const lower = key.toLowerCase();
      if (
        lower === "host" ||
        lower === "connection" ||
        lower === "content-length" ||
        lower === "authorization" ||
        lower === "x-api-key" ||
        lower === "api-key"
      ) {
        continue;
      }
      upstreamHeaders[key] = Array.isArray(value) ? value.join(", ") : value;
    }

    if (credential.kind === "bearer") {
      upstreamHeaders["authorization"] = `Bearer ${credential.value}`;
    } else if (session.config.providerType === "anthropic") {
      upstreamHeaders["x-api-key"] = credential.value;
    } else if (session.config.providerType === "azure") {
      upstreamHeaders["api-key"] = credential.value;
    } else {
      upstreamHeaders["authorization"] = `Bearer ${credential.value}`;
    }

    const upstreamUrl = `${session.normalizedBaseUrl}${suffixPath}`;
    const abortController = new AbortController();
    const cancelUpstream = () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    };
    req.on("aborted", cancelUpstream);
    res.on("close", cancelUpstream);

    try {
      const upstreamRes = await this.pinnedStream(upstreamUrl, {
        ...session.config.pinnedRequestOptions,
        providerKind: session.config.providerType,
        method,
        headers: upstreamHeaders,
        signal: abortController.signal,
        ...(bodyBuffer.length > 0 ? { body: bodyBuffer } : {}),
      });
      if (abortController.signal.aborted) {
        upstreamRes.destroy();
        return;
      }
      const responseHeaders: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        if (!v) continue;
        const lower = k.toLowerCase();
        if (lower === "transfer-encoding" || lower === "connection") continue;
        responseHeaders[k] = v;
      }
      res.writeHead(upstreamRes.status, responseHeaders);
      const onDisconnect = () => {
        upstreamRes.destroy();
      };
      res.once("close", onDisconnect);
      upstreamRes.stream.once("error", () => {
        res.off("close", onDisconnect);
        if (!res.writableEnded) {
          res.destroy();
        }
      });
      upstreamRes.stream.once("end", () => {
        res.off("close", onDisconnect);
      });
      upstreamRes.stream.pipe(res);
    } catch (error) {
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      const status =
        error instanceof EndpointSecurityError && error.code === "forbidden_destination" ? 403 : 502;
      const code = error instanceof EndpointSecurityError ? error.code : "provider_unavailable";
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: code }));
    }
  }

  async close(): Promise<void> {
    this.sessions.clear();
    const server = this.server;
    this.server = undefined;
    this.port = undefined;
    if (!server) return;
    await new Promise<void>(resolve => {
      server.close(() => resolve());
    });
  }
}
