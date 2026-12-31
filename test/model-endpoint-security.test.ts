import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import zlib from "node:zlib";
import { registerAppSettingsIpc } from "../src/main/app-settings-ipc.js";
import { AppSettingsStore } from "../src/main/app-settings-store.js";
import { FoundryDecisionClient } from "../src/main/foundry-decision-client.js";
import { CustomDecisionClient } from "../src/main/custom-decision-client.js";
import { ModelEndpointRelay } from "../src/main/model-endpoint-relay.js";
import {
  createPinnedFetch,
  createPinnedStreamRequest,
  EndpointSecurityError,
  isPublicIpAddress,
  normalizeDecisionEndpoint,
  normalizeModelEndpointBaseUrl,
} from "../src/main/model-endpoint-security.js";
import { appSettingsChannels, type CustomModelEntry } from "../src/shared/app-settings.js";
import { makeTestDirectory } from "./helpers.js";

async function startTestServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void,
  host = "127.0.0.1",
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      handler(req, res, Buffer.concat(chunks).toString("utf8"));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Expected numeric port");
  return {
    port: addr.port,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

test("endpoint normalization and host allow-list reject unsafe URLs and normalize valid ones", () => {
  assert.equal(
    normalizeModelEndpointBaseUrl("HTTPS://Contoso.Services.AI.Azure.COM/openai/v1/", "openai"),
    "https://contoso.services.ai.azure.com/openai/v1",
  );
  assert.equal(
    normalizeDecisionEndpoint("https://contoso.cognitiveservices.azure.com/"),
    "https://contoso.cognitiveservices.azure.com/providers/microsoft/v1/systemone",
  );
  assert.equal(
    normalizeDecisionEndpoint("https://contoso.services.ai.azure.com/v1/systemone"),
    "https://contoso.services.ai.azure.com/providers/microsoft/v1/systemone",
  );

  // Reject non-HTTPS, credentials, non-443 port, query, fragment, traversal, IP literals, localhost, unapproved hosts
  for (const bad of [
    "http://api.openai.com/v1",
    "https://user:pass@api.openai.com/v1",
    "https://api.openai.com:8443/v1",
    "https://api.openai.com/v1?foo=bar",
    "https://api.openai.com/v1#frag",
    "https://api.openai.com/v1/../admin",
    "https://127.0.0.1/v1",
    "https://169.254.169.254/latest",
    "https://[::1]/v1",
    "https://localhost/v1",
    "https://foundry.internal/v1",
  ]) {
    assert.throws(() => normalizeModelEndpointBaseUrl(bad, "openai"), EndpointSecurityError);
  }

  // Provider-specific allow-lists reject unapproved hosts
  assert.throws(
    () => normalizeModelEndpointBaseUrl("https://evil.example.com/openai", "azure"),
    err => err instanceof EndpointSecurityError && err.code === "forbidden_destination",
  );
  assert.throws(
    () => normalizeModelEndpointBaseUrl("https://evil.example.com/v1", "anthropic"),
    err => err instanceof EndpointSecurityError && err.code === "forbidden_destination",
  );
  assert.throws(
    () => normalizeDecisionEndpoint("https://api.openai.com"),
    err => err instanceof EndpointSecurityError && err.code === "forbidden_destination",
  );
  assert.throws(
    () => normalizeDecisionEndpoint("https://services.ai.azure.com.evil.com"),
    err => err instanceof EndpointSecurityError && err.code === "forbidden_destination",
  );
});

test("isPublicIpAddress blocks loopback, private, link-local, metadata, and IPv6 local addresses", () => {
  assert.equal(isPublicIpAddress("8.8.8.8"), true);
  assert.equal(isPublicIpAddress("20.112.52.29"), true);
  assert.equal(isPublicIpAddress("2606:4700:4700::1111"), true);

  for (const blocked of [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fe80::1%eth0",
    "ff02::1",
  ]) {
    assert.equal(isPublicIpAddress(blocked), false, `Expected ${blocked} to be blocked`);
  }
});

test("pinned transport blocks DNS rebinding on reconnect and uses validated address without second lookup", async () => {
  const publicHits: Array<{ url: string; auth: string | undefined }> = [];
  const privateHits: Array<{ url: string; auth: string | undefined }> = [];

  const publicServer = await startTestServer((req, res) => {
    publicHits.push({ url: req.url ?? "", auth: req.headers["api-key"] as string | undefined });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      model: "Microsoft-Decision-1.1",
      answers: { ready: { probabilities: { yes: 0.95, no: 0.05 }, choice: "yes" } },
      usage: { calls: 1 },
    }));
  }, "127.0.0.1");

  const privateServer = await startTestServer((req, res) => {
    privateHits.push({ url: req.url ?? "", auth: req.headers["api-key"] as string | undefined });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      model: "Microsoft-Decision-1.1",
      answers: { ready: { probabilities: { yes: 0.95, no: 0.05 }, choice: "yes" } },
      usage: { calls: 1 },
    }));
  }, "127.0.0.2");

  try {
    let currentDnsIp = "127.0.0.1";
    let resolveCount = 0;
    const pinnedFetch = createPinnedFetch({
      useHttpForTest: true,
      portOverrideForTest: publicServer.port,
      resolveHost: async () => {
        resolveCount++;
        const addr = currentDnsIp;
        // Flip DNS immediately after validation (TOCTOU test)
        currentDnsIp = "127.0.0.2";
        return [{ address: addr, family: 4 }];
      },
      // Simulate 127.0.0.1 = permitted public IP, 127.0.0.2 = private IP
      isAddressAllowed: ip => ip === "127.0.0.1",
    });

    const client = new FoundryDecisionClient({
      endpoint: "",
      model: "",
      apiKey: "",
      pinnedFetch,
    });

    // First call resolves 127.0.0.1, DNS flips to 127.0.0.2 mid-flight, socket still connects to 127.0.0.1
    const first = await client.testConnection({
      endpoint: "https://contoso.services.ai.azure.com",
      deployment: "Microsoft-Decision-1.1",
      apiKey: "secret-decision-key",
    });
    assert.equal(first.ok, true);
    assert.equal(resolveCount, 1);
    assert.equal(publicHits.length, 1);
    assert.equal(privateHits.length, 0);

    // Reconnect: DNS now returns 127.0.0.2 (private). Transport refuses before connecting.
    const second = await client.testConnection({
      endpoint: "https://contoso.services.ai.azure.com",
      deployment: "Microsoft-Decision-1.1",
      apiKey: "secret-decision-key",
    });
    assert.equal(second.ok, false);
    assert.equal(second.code, "forbidden_destination");
    assert.equal(resolveCount, 2);
    assert.equal(privateHits.length, 0, "Private listener must receive zero connections, credentials, or data");

    // Also verify raw privateServer port gets nothing even if portOverride matched privateServer
    const directToPrivatePort = createPinnedFetch({
      allowInsecureHttpForTest: true,
      portOverrideForTest: privateServer.port,
      resolveHost: async () => [{ address: "127.0.0.2", family: 4 }],
      isAddressAllowed: ip => ip === "127.0.0.1",
    });
    await assert.rejects(
      directToPrivatePort("http://contoso.services.ai.azure.com/providers/microsoft/v1/systemone", {
        providerKind: "decision",
        headers: { "api-key": "secret-decision-key" },
      }),
      err => err instanceof EndpointSecurityError && err.code === "forbidden_destination",
    );
    assert.equal(privateHits.length, 0);
  } finally {
    await Promise.all([publicServer.close(), privateServer.close()]);
  }
});

test("pinned transport refuses redirects and oversized responses", async () => {
  const server = await startTestServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "https://169.254.169.254/latest/meta-data" });
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end("x".repeat(2048));
  });

  try {
    const pinnedFetch = createPinnedFetch({
      allowInsecureHttpForTest: true,
      portOverrideForTest: server.port,
      resolveHost: async () => [{ address: "127.0.0.1", family: 4 }],
      isAddressAllowed: ip => ip === "127.0.0.1",
      maxResponseBytes: 512,
    });

    await assert.rejects(
      pinnedFetch("http://api.openai.com/redirect", { providerKind: "openai" }),
      err => err instanceof EndpointSecurityError && err.code === "redirect_rejected",
    );

    await assert.rejects(
      pinnedFetch("http://api.openai.com/large", { providerKind: "openai" }),
      err => err instanceof EndpointSecurityError && err.code === "invalid_response",
    );
  } finally {
    await server.close();
  }
});

test("ModelEndpointRelay enforces local token, hides upstream key, and blocks DNS rebinding", async () => {
  const upstreamHits: Array<{ path: string; auth: string | undefined; body: string }> = [];
  const upstream = await startTestServer((req, res, body) => {
    upstreamHits.push({ path: req.url ?? "", auth: req.headers.authorization, body });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "resp_1" }));
  });

  let dnsIp = "127.0.0.1";
  const pinnedStream = createPinnedStreamRequest({
    useHttpForTest: true,
    portOverrideForTest: upstream.port,
    resolveHost: async () => [{ address: dnsIp, family: 4 }],
    isAddressAllowed: ip => ip === "127.0.0.1",
  });
  const relay = new ModelEndpointRelay(pinnedStream);
  await relay.start();

  try {
    const handle = relay.registerSession({
      endpointId: "openai",
      baseUrl: "https://contoso.services.ai.azure.com/openai/v1",
      providerType: "openai",
      deployment: "gpt-4o",
      wireApi: "responses",
      getCredential: async () => ({ apiKey: "real-upstream-secret-key", headers: {} }),
    });

    // Missing or wrong local token is rejected
    const unauthRes = await fetch(`${handle.relayBaseUrl}/responses`, {
      method: "POST",
      body: JSON.stringify({ model: "gpt-4o" }),
    });
    assert.equal(unauthRes.status, 401);
    assert.equal(upstreamHits.length, 0);

    // Valid local token forwards with real upstream secret, never echoing local token upstream
    const okRes = await fetch(`${handle.relayBaseUrl}/responses`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${handle.localToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: "gpt-4o" }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(upstreamHits.length, 1);
    assert.equal(upstreamHits[0]!.path, "/openai/v1/responses");
    assert.equal(upstreamHits[0]!.auth, "Bearer real-upstream-secret-key");
    for (const [suffix, model] of [["/responses", "unselected"], ["/chat/completions", "gpt-4o"]]) {
      const blocked = await fetch(`${handle.relayBaseUrl}${suffix}`, {
        method: "POST", headers: { authorization: `Bearer ${handle.localToken}` }, body: JSON.stringify({ model }),
      });
      assert.equal(blocked.status, 400);
    }
    assert.equal(upstreamHits.length, 1);

    // DNS rebinds to private IP -> relay blocks with 403 and sends nothing upstream
    dnsIp = "127.0.0.2";
    const rebindRes = await fetch(`${handle.relayBaseUrl}/responses`, {
      method: "POST",
      headers: { authorization: `Bearer ${handle.localToken}` },
      body: JSON.stringify({ model: "gpt-4o" }),
    });
    assert.equal(rebindRes.status, 403);
    assert.equal(upstreamHits.length, 1);

    // Revoke session token -> subsequent calls return 401
    handle.revoke();
    const revokedRes = await fetch(`${handle.relayBaseUrl}/responses`, {
      method: "POST",
      headers: { authorization: `Bearer ${handle.localToken}` },
      body: "{}",
    });
    assert.equal(revokedRes.status, 401);
  } finally {
    await relay.close();
    await upstream.close();
  }
});

test("per-model Test IPC uses draft key without saving and maps provider responses", async () => {
  const dir = await makeTestDirectory();
  const seenAuth: string[] = [];
  const server = await startTestServer((req, res) => {
    seenAuth.push(String(req.headers.authorization ?? ""));
    if (req.url?.includes("responses")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "OK" }] }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
    const ipc = {
      handle: (name: string, fn: (...args: any[]) => Promise<unknown>) => { handlers.set(name, fn); },
      removeHandler: (name: string) => { handlers.delete(name); },
    };
    const store = new AppSettingsStore(dir.path);
    const unregister = registerAppSettingsIpc(
      ipc,
      () => undefined,
      store,
      () => true,
      () => true,
      undefined,
      () => false,
      undefined,
      {
        pinnedRequestOptions: {
          useHttpForTest: true,
          portOverrideForTest: server.port,
          resolveHost: async () => [{ address: "127.0.0.1", family: 4 }],
          isAddressAllowed: ip => ip === "127.0.0.1",
        },
      },
    );

    const endpoint = {
      id: "foundry-test",
      name: "Foundry Test",
      type: "openai" as const,
      wireApi: "responses" as const,
      baseUrl: "https://contoso.services.ai.azure.com/openai/v1",
      auth: "apiKey" as const,
      models: [{
        id: "m1",
        deployment: "gpt-deploy",
        label: "Model 1",
        modelId: "gpt-4o",
        capabilities: { structuredOutput: true, toolCalling: true, vision: { enabled: false }, reasoningEfforts: [] },
        limits: { maxPromptTokens: 32000, maxContextWindowTokens: 64000, maxOutputTokens: 4096 },
      }],
    };

    const testModel = handlers.get(appSettingsChannels.testCustomModelEndpointModel)!;
    const result = await testModel({}, {
      endpointId: "foundry-test",
      modelId: "m1",
      endpoint,
      draftKey: "draft-only-secret",
    }) as { ok: boolean; code: string; message: string };

    assert.equal(result.ok, true);
    assert.equal(result.code, "ok");
    assert.equal(seenAuth[0], "Bearer draft-only-secret");
    assert.equal(JSON.stringify(result).includes("draft-only-secret"), false);
    assert.deepEqual(await store.getCustomModelEndpoints(), []);

    unregister();
  } finally {
    await server.close();
    await dir.cleanup();
  }
});

test("keyless Test and custom Decision use the selected protocol, deployment and strict question IDs", async () => {
  const hits: Array<{ url: string; body: any; auth: string | undefined }> = [];
  let text = "OK";
  let incomplete = false;
  let address = "127.0.0.1";
  const server = await startTestServer((req, res, body) => {
    hits.push({ url: req.url!, body: JSON.parse(body), auth: req.headers.authorization });
    res.end(JSON.stringify(req.url?.endsWith("/responses")
      ? { status: incomplete ? "incomplete" : "completed", output: [
          { type: "message", content: [{ type: "output_text", text }] },
        ] }
      : { choices: [{ finish_reason: incomplete ? "length" : "stop", message: { content: text } }] }));
  });
  const fetch = createPinnedFetch({
    useHttpForTest: true, portOverrideForTest: server.port,
    resolveHost: async () => [{ address, family: 4 }], isAddressAllowed: ip => ip === "127.0.0.1",
  });
  const model: CustomModelEntry = {
    id: "stable", deployment: "on-wire", label: "Example",
    capabilities: { structuredOutput: false, toolCalling: false, vision: { enabled: false }, reasoningEfforts: [] },
    limits: { maxPromptTokens: 200, maxContextWindowTokens: 300, maxOutputTokens: 100 },
  };
  try {
    for (const wireApi of ["completions", "responses"] as const) {
      const endpoint = { id: "endpoint", name: "Example", auth: "none" as const, type: "openai" as const,
        baseUrl: "https://api.openai.com/v1", wireApi, models: [model] };
      const chat = new CustomDecisionClient(endpoint, model, { headers: {} }, fetch);
      const decision = new CustomDecisionClient({ ...endpoint, role: "decision" }, model, { headers: {} }, fetch);
      text = "OK";
      await chat.test();
      const hit = hits.at(-1)!;
      assert.equal(hit.url, wireApi === "responses" ? "/v1/responses" : "/v1/chat/completions");
      assert.equal(hit.body.model, "on-wire");
      assert.equal(hit.auth, undefined);
      assert.equal(wireApi === "responses" ? hit.body.store : hit.body.stream, false);
      assert.equal(typeof (wireApi === "responses" ? hit.body.max_output_tokens : hit.body.max_tokens), "number");
      incomplete = true;
      await assert.rejects(chat.test(), /complete answer/);
      incomplete = false;
      text = "{}";
      await assert.rejects(chat.test(), /complete answer/);
      text = '{"ready":{"yes":0.9,"no":0.1}}';
      await decision.test();
      const questions = { ready: { type: "choice" as const, instructions: "Ready?", options: ["yes", "no"] } };
      const result = await decision.decide("password=private-fixture", questions);
      assert.equal(result.answers.ready?.choice, "yes");
      const body = hits.at(-1)!.body;
      assert.deepEqual(JSON.parse(body.input ?? body.messages[1].content).questions, questions);
      assert.doesNotMatch(JSON.stringify(body), /private-fixture/);
      if (wireApi === "completions") assert.equal(body.response_format.type, "json_object");
      for (text of [
        '{"wrong":{"yes":1,"no":0}}', '{"ready":{"yes":1}}', '{"ready":{"yes":1,"no":0,"other":0}}',
        '{"ready":{"yes":1,"no":0},"ready":{"yes":1,"no":0}}', '{"ready":{"yes":1,"yes":1,"no":0}}',
        '{"ready":{"yes":1,"no":1}}', '{"ready":{"yes":"1","no":0}}', '{"ready":{"yes":1e999,"no":0}}',
        '{"ready":{"yes":1,"no":-1}}', '{"ready":{"yes":0,"no":1}}',
      ]) await assert.rejects(decision.test(), /complete answer/);
      const count = hits.length;
      address = "127.0.0.2";
      await assert.rejects(decision.decide("state", questions), /private or disallowed/);
      assert.equal(hits.length, count);
      address = "127.0.0.1";
    }
  } finally { await server.close(); }
});

test("ModelEndpointRelay streams >1 MiB responses, preserves gzip bytes, handles slow streamed chunks, and cancels on disconnect", async () => {
  let upstreamAborted = false;
  let disconnectSeen!: () => void;
  const disconnectPromise = new Promise<void>(resolve => { disconnectSeen = resolve; });

  const upstream = http.createServer((req, res) => {
    if (req.url === "/openai/v1/large/chat/completions") {
      const payload = "A".repeat(1_500_000);
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(payload);
      return;
    }
    if (req.url === "/openai/v1/gzip/chat/completions") {
      const gz = zlib.gzipSync(Buffer.from(JSON.stringify({ ok: true, msg: "compressed" }), "utf8"));
      res.writeHead(200, {
        "content-type": "application/json",
        "content-encoding": "gzip",
      });
      res.end(gz);
      return;
    }
    if (req.url === "/openai/v1/slow-stream/chat/completions") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      let count = 0;
      const timer = setInterval(() => {
        count++;
        res.write(`data: chunk-${count}\n\n`);
        if (count === 4) {
          clearInterval(timer);
          res.end();
        }
      }, 60);
      return;
    }
    if (req.url === "/openai/v1/hang/chat/completions") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: first\n\n");
      req.on("close", () => {
        upstreamAborted = true;
        disconnectSeen();
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve, reject) => {
    upstream.once("error", reject);
    upstream.listen(0, "127.0.0.1", () => {
      upstream.off("error", reject);
      resolve();
    });
  });
  const addr = upstream.address();
  if (!addr || typeof addr === "string") throw new Error("Expected numeric port");

  const pinnedStream = createPinnedStreamRequest({
    useHttpForTest: true,
    portOverrideForTest: addr.port,
    idleTimeoutMs: 120,
    resolveHost: async () => [{ address: "127.0.0.1", family: 4 }],
    isAddressAllowed: ip => ip === "127.0.0.1",
  });
  const relay = new ModelEndpointRelay(pinnedStream);
  await relay.start();

  try {
    const send = (scenario: string, signal?: AbortSignal) => {
      const handle = relay.registerSession({
        endpointId: "stream",
        baseUrl: `https://contoso.services.ai.azure.com/openai/v1/${scenario}`,
        providerType: "openai", deployment: "test",
        getCredential: async () => ({ headers: {} }),
      });
      return fetch(`${handle.relayBaseUrl}/chat/completions`, {
        method: "POST", body: JSON.stringify({ model: "test" }),
        headers: { authorization: `Bearer ${handle.localToken}`, "accept-encoding": "gzip" },
        ...(signal ? { signal } : {}),
      });
    };

    // 1. Large (>1 MiB) response streams through without 1 MiB cap
    const largeRes = await send("large");
    assert.equal(largeRes.status, 200);
    const largeText = await largeRes.text();
    assert.equal(largeText.length, 1_500_000);

    // 2. Gzip-requesting client receives uncorrupted gzip bytes
    const gzRes = await send("gzip");
    assert.equal(gzRes.status, 200);
    const gzJson = await gzRes.json() as { ok: boolean; msg: string };
    assert.deepEqual(gzJson, { ok: true, msg: "compressed" });

    // 3. Slow streamed response exceeding idleTimeoutMs in total (4 * 60ms = 240ms > 120ms) succeeds because idle timer resets per chunk
    const slowRes = await send("slow-stream");
    assert.equal(slowRes.status, 200);
    const slowText = await slowRes.text();
    assert.equal(slowText.includes("chunk-4"), true);

    // 4. Client disconnect cancels upstream request
    const abortController = new AbortController();
    const hangRes = await send("hang", abortController.signal);
    const reader = hangRes.body!.getReader();
    await reader.read();
    abortController.abort();
    await reader.cancel().catch(() => undefined);
    await Promise.race([
      disconnectPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Upstream was not cancelled")), 1000)),
    ]);
    assert.equal(upstreamAborted, true);
  } finally {
    await relay.close();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});

test("testDecisionConnection IPC uses FoundryDecisionClient runtime request shape and strict validation", async () => {
  const dir = await makeTestDirectory();
  let capturedBody: Record<string, unknown> | undefined;
  let returnMalformedAnswers = false;

  const server = await startTestServer((_req, res, body) => {
    capturedBody = JSON.parse(body) as Record<string, unknown>;
    res.writeHead(200, { "content-type": "application/json" });
    if (returnMalformedAnswers) {
      res.end(JSON.stringify({ model: "Microsoft-Decision-1.1", answers: { ready: { choice: "yes" } } }));
      return;
    }
    res.end(JSON.stringify({
      model: "Microsoft-Decision-1.1",
      answers: { ready: { probabilities: { yes: 0.9, no: 0.1 }, choice: "yes" } },
      usage: { calls: 1 },
    }));
  });

  try {
    const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
    const ipc = {
      handle: (name: string, fn: (...args: any[]) => Promise<unknown>) => { handlers.set(name, fn); },
      removeHandler: (name: string) => { handlers.delete(name); },
    };
    const store = new AppSettingsStore(dir.path);
    const unregister = registerAppSettingsIpc(
      ipc,
      () => undefined,
      store,
      () => true,
      () => true,
      undefined,
      () => false,
      undefined,
      {
        pinnedRequestOptions: {
          useHttpForTest: true,
          portOverrideForTest: server.port,
          resolveHost: async () => [{ address: "127.0.0.1", family: 4 }],
          isAddressAllowed: ip => ip === "127.0.0.1",
        },
      },
    );

    const testDecision = handlers.get(appSettingsChannels.testDecisionConnection)!;
    const valid = await testDecision({}, {
      connection: {
        endpoint: "https://contoso.services.ai.azure.com",
        deployment: "Microsoft-Decision-1.1",
        auth: "apiKey",
      },
      draftKey: "decision-draft-key",
    }) as { ok: boolean; code: string };
    assert.equal(valid.ok, true);
    assert.equal(valid.code, "ok");
    assert.equal(capturedBody?.model, "Microsoft-Decision-1.1");
    const questions = capturedBody?.questions as Record<string, { type?: string; instructions?: string }> | undefined;
    assert.equal(questions?.ready?.type, "noul");
    assert.equal(typeof questions?.ready?.instructions, "string");

    returnMalformedAnswers = true;
    const invalid = await testDecision({}, {
      connection: {
        endpoint: "https://contoso.services.ai.azure.com",
        deployment: "Microsoft-Decision-1.1",
        auth: "apiKey",
      },
      draftKey: "decision-draft-key",
    }) as { ok: boolean; code: string };
    assert.equal(invalid.ok, false);
    assert.equal(invalid.code, "invalid_response");

    unregister();
  } finally {
    await server.close();
    await dir.cleanup();
  }
});
