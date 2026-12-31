import { randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { CustomModelProviderType, CustomModelWireApi } from "../shared/app-settings.js";
import type { ProviderCredentials } from "./model-endpoint-secret-store.js";
import { providerHeaders } from "./custom-decision-client.js";
import {
  createPinnedStreamRequest,
  EndpointSecurityError,
  normalizeModelEndpointBaseUrl,
  modelRoute,
  type PinnedRequestOptions,
  type PinnedStreamRequest,
} from "./model-endpoint-security.js";

export interface RelaySessionConfig {
  endpointId: string;
  baseUrl: string;
  providerType: CustomModelProviderType;
  wireApi?: CustomModelWireApi;
  deployment: string;
  getCredential: () => Promise<ProviderCredentials>;
  pinnedRequestOptions?: Partial<PinnedRequestOptions>;
}

export interface RelaySessionHandle {
  relayBaseUrl: string;
  localToken: string;
  revoke(): void;
}

interface ActiveRelaySession {
  lifetime: AbortController;
  config: RelaySessionConfig;
  upstreamUrl: string;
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
  private starting: Promise<void> | undefined;
  private port: number | undefined;
  private readonly sessions = new Map<string, ActiveRelaySession>();
  private readonly pinnedStream: PinnedStreamRequest;

  constructor(pinnedStream: PinnedStreamRequest = createPinnedStreamRequest()) {
    this.pinnedStream = pinnedStream;
  }

  async start(): Promise<void> {
    if (this.server) return;
    this.starting ??= this.listen().finally(() => { this.starting = undefined; });
    return this.starting;
  }

  private async listen(): Promise<void> {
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
    const lifetime = new AbortController();
    this.sessions.set(sessionId, {
      lifetime,
      config,
      upstreamUrl: modelRoute({ type: config.providerType, baseUrl: normalizedBaseUrl, wireApi: config.wireApi }),
      localTokenBuf: Buffer.from(localToken, "utf8"),
    });
    return {
      relayBaseUrl: `http://127.0.0.1:${this.port}/s/${sessionId}`,
      localToken,
      revoke: () => {
        this.sessions.delete(sessionId);
        lifetime.abort();
      },
    };
  }

  revokeEndpoint(endpointId: string): void {
    for (const [id, session] of this.sessions) {
      if (session.config.endpointId === endpointId) {
        this.sessions.delete(id);
        session.lifetime.abort();
      }
    }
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
    const expectedPath = session.config.providerType === "anthropic" ? "/v1/messages"
      : session.config.wireApi === "responses" ? "/responses" : "/chat/completions";
    if (suffixPath !== expectedPath && !(session.config.providerType === "anthropic" && suffixPath === "/messages")) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_path" }));
      return;
    }

    const method = (req.method ?? "POST").toUpperCase();
    if (method !== "POST") {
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
      if (JSON.parse(bodyBuffer.toString("utf8")).model !== session.config.deployment) throw new Error();
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "bad_request" }));
      return;
    }

    let credential: ProviderCredentials;
    try {
      credential = await session.config.getCredential();
      if (!this.sessions.has(sessionId) || res.destroyed) throw new Error();
    } catch {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "credential_unavailable" }));
      return;
    }

    const upstreamHeaders = providerHeaders(session.config.providerType, credential);
    for (const name of ["accept", "accept-encoding", "anthropic-version", "anthropic-beta"]) {
      const value = req.headers[name];
      if (typeof value === "string") upstreamHeaders[name] = value;
    }

    const upstreamUrl = session.upstreamUrl;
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
        signal: AbortSignal.any([abortController.signal, session.lifetime.signal]),
        ...(bodyBuffer.length > 0 ? { body: bodyBuffer } : {}),
      });
      if (abortController.signal.aborted) {
        upstreamRes.destroy();
        return;
      }
      if (upstreamRes.status < 200 || upstreamRes.status >= 300) {
        upstreamRes.destroy();
        res.writeHead(upstreamRes.status, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "provider_request_failed" }));
        return;
      }
      const responseHeaders: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        if (!v) continue;
        const lower = k.toLowerCase();
        if (!["content-type", "content-length", "content-encoding", "cache-control"].includes(lower)) continue;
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
    await this.starting;
    for (const session of this.sessions.values()) session.lifetime.abort();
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
