import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { request } from "node:https";
import { PassThrough } from "node:stream";
import test from "node:test";
import { classifyReferenceUrl, isSignInRequiredUrl, publicOembedUrl } from "../src/main/reference-links.js";
import { createPinnedLinkTransport, isPublicAddress, SafeLinkFetcher, SignInRequiredError, type LinkTransport, type PinnedRequest } from "../src/main/safe-link-fetch.js";

const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];
const html = Buffer.from("<html><title>Public</title></html>");
const response = (bytes = html, type = "text/html", status = 200, headers = {}) =>
  ({ status, headers: { "content-type": type, ...headers }, bytes });

test("URL classifier covers each requested provider, document, image, and video pattern", () => {
  const rows = [
    ["https://cdn.example/a.JPG?q=1", "image"], ["https://cdn.example/a.mp4", "video"],
    ...["watch?v=abc", "shorts/abc", "embed/abc"].map((item) => [`https://www.youtube.com/${item}`, "youtube"]),
    ["https://youtu.be/abc?t=1m32s", "youtube"], ["https://vimeo.com/123", "vimeo"],
    ["https://www.loom.com/share/abc", "loom"], ["https://web.microsoftstream.com/video/abc", "microsoft-stream"],
    ["https://tenant.sharepoint.com/stream.aspx?id=1", "microsoft-stream"],
    ...["file", "design", "proto", "board"].map((item) => [`https://www.figma.com/${item}/key?node-id=1-2`, "figma"]),
    ["https://github.com/org/repo", "github-repo"], ["https://github.com/org/repo/issues/12", "github-issue"],
    ["https://github.com/org/repo/pull/12/files", "github-pr"], ["https://github.com/org/repo/blob/main/a.ts", "github-blob"],
    ["https://gist.github.com/user/123", "github-gist"], ["https://learn.microsoft.com/en-us/azure/", "documentation"],
    ["https://docs.microsoft.com/a", "documentation"], ["https://cdn.example/a.PDF", "pdf"],
    ["https://tenant.sharepoint.com/a", "office"], ["https://1drv.ms/x/a", "office"],
    ["https://onedrive.live.com/a", "office"], ["https://cdn.example/a.docx", "office"],
    ["https://example.com/article", "page"], ["https://figma.com.evil.example/design/key", "page"],
    ["https://youtube.com.evil.example/watch?v=a", "page"]
  ];
  for (const [url, kind] of rows) assert.equal(classifyReferenceUrl(url!).kind, kind, url);
  assert.equal(classifyReferenceUrl("https://youtu.be/a?t=1h2m3s").timestampSeconds, 3723);
  assert.equal(classifyReferenceUrl("https://youtube.com/embed/a?start=12.5").timestampSeconds, 12.5);
  assert.equal(classifyReferenceUrl("https://youtube.com/watch?v=a#t=90").timestampSeconds, 90);
  assert.equal(classifyReferenceUrl("https://youtu.be/a?t=99999999").timestampSeconds, undefined);
  assert.equal(classifyReferenceUrl("https://figma.com/design/key?node-id=4%3A5").nodeId, "4:5");
  assert.equal(new URL(publicOembedUrl("https://youtu.be/a")!).hostname, "www.youtube.com");
  assert.equal(new URL(publicOembedUrl("https://vimeo.com/123")!).pathname, "/api/oembed.json");
  assert.equal(new URL(publicOembedUrl("https://figma.com/design/key")!).pathname, "/api/oembed");
  assert.equal(publicOembedUrl("https://example.com"), undefined);
  assert.throws(() => classifyReferenceUrl("https://secret@example.com"), /sign-in/);
});

test("public address gate blocks private, local, reserved, mapped, and platform IPs", () => {
  for (const address of ["0.0.0.0", "10.1.1.1", "127.0.0.1", "100.64.1.2", "169.254.169.254",
    "172.16.0.1", "172.31.255.255", "192.168.1.1", "192.0.2.1", "198.18.0.1", "198.51.100.1",
    "203.0.113.1", "224.1.1.1", "255.255.255.255", "168.63.129.16", "::1", "::", "fc00::1",
    "fe80::1", "::ffff:127.0.0.1", "2001:db8::1", "2002:7f00:1::", "2001::1", "3fff::1", "not-an-ip"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "2001:4860:4860::8888"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

test("fetch rejects unsafe URLs and mixed DNS answers before transport, and pins the approved IP", async () => {
  const seen: PinnedRequest[] = [];
  const fetcher = new SafeLinkFetcher(publicDns, async (request) => { seen.push(request); return response(); });
  for (const url of ["http://example.com", "file:///local", "https://user:pass@example.com", "https://example.com\\@evil.com",
    "https://127.1", "https://2130706433", "https://[::1]", "https://169.254.169.254/a"]) {
    await assert.rejects(fetcher.fetch(url), url);
  }
  assert.equal(seen.length, 0);
  await fetcher.fetch("https://public.example/path");
  assert.equal(seen[0]?.url.hostname, "public.example");
  assert.equal(seen[0]?.address.address, "93.184.216.34");
  await fetcher.fetch("http://public.example", { allowHttp: true });
  const mixed = new SafeLinkFetcher(async () => [...await publicDns(), { address: "10.0.0.1", family: 4 }],
    async () => { throw new Error("transport must not run"); });
  await assert.rejects(mixed.fetch("https://mixed.example"), /private/);
});

test("every redirect is rechecked, five is the limit, and HTTP downgrade needs approval", async () => {
  const hosts: string[] = [];
  const resolver = async (host: string) => { hosts.push(host); return host === "private.example" ? [{ address: "10.0.0.1", family: 4 }] : publicDns(); };
  const fetcher = new SafeLinkFetcher(resolver, async () => response(Buffer.alloc(0), "text/html", 302, { location: "https://private.example/a" }));
  await assert.rejects(fetcher.fetch("https://public.example"), /private/);
  assert.deepEqual(hosts, ["public.example", "private.example"]);
  let count = 0;
  const loop = new SafeLinkFetcher(publicDns, async () => { count++; return response(Buffer.alloc(0), "text/html", 302, { location: "/next" }); });
  await assert.rejects(loop.fetch("https://public.example"), /redirect limit/);
  assert.equal(count, 6);
  const downgrade = new SafeLinkFetcher(publicDns, async () => response(Buffer.alloc(0), "text/html", 302, { location: "http://public.example" }));
  await assert.rejects(downgrade.fetch("https://public.example"), /HTTP needs explicit/);
});

test("login and known portal URLs never fetch their page or retain a login title", async () => {
  const seen: string[] = [];
  const fetcher = new SafeLinkFetcher(publicDns, async (request) => {
    seen.push(request.url.href);
    return response(Buffer.alloc(0), "text/html", 302, { location: "https://login.microsoftonline.com/tenant/oauth2" });
  });
  for (const url of ["https://portal.azure.com/#home", "https://ms.portal.azure.com/",
    "https://accounts.google.com/ServiceLogin", "https://www.figma.com/login", "https://login.microsoftonline.com/"]) {
    assert.equal(isSignInRequiredUrl(url), true);
    await assert.rejects(fetcher.fetch(url), SignInRequiredError);
  }
  assert.equal(seen.length, 0);
  await assert.rejects(fetcher.fetch("https://tenant.sharepoint.com/private"), SignInRequiredError);
  assert.equal(seen.length, 1);
  assert.equal(isSignInRequiredUrl("https://portal.azure.com.evil.example"), false);
});

test("deadline and cancellation stop DNS/transport; byte and type bounds reject fake hostile responses", async () => {
  const blocked = new SafeLinkFetcher(async () => new Promise(() => {}), async () => response());
  await assert.rejects(blocked.fetch("https://public.example", { deadline: Date.now() + 15 }), /too long/);
  const controller = new AbortController();
  const pending = new SafeLinkFetcher(publicDns, async () => new Promise(() => {})).fetch("https://public.example", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /stopped/);
  for (const [bytes, type, headers] of [
    [Buffer.alloc(1024 * 1024 + 1, "<"), "text/html", {}],
    [Buffer.concat([Buffer.from("<html>"), Buffer.alloc(1024 * 1024)]), "application/octet-stream", {}],
    [html, "image/png", {}], [html, "text/html", { "content-encoding": "gzip" }],
    [html, "text/html", { "content-length": String(2 * 1024 * 1024) }]
  ] as const) {
    const fetcher = new SafeLinkFetcher(publicDns, async () => response(bytes, type, 200, headers));
    await assert.rejects(fetcher.fetch("https://public.example"), /large|match|compressed/);
  }
});

test("real pinned transport sends only anonymous fixed headers and does not download video bodies", async () => {
  let captured: any;
  const native = ((_url: URL, options: unknown, callback: (response: any) => void) => {
    captured = options;
    const req = new EventEmitter() as EventEmitter & { end: () => void };
    req.end = () => {
      const body = new PassThrough() as PassThrough & { headers: object; statusCode: number };
      body.headers = { "content-type": "video/mp4", "set-cookie": "must-not-retain", "content-length": "999999999" };
      body.statusCode = 200;
      callback(body);
      assert.equal(body.destroyed, true);
    };
    return req;
  }) as unknown as typeof request;
  const transport: LinkTransport = createPinnedLinkTransport({ http: native, https: native });
  const result = await new SafeLinkFetcher(publicDns, transport).fetch("https://public.example/unknown");
  assert.equal(result.bytes.length, 0);
  assert.equal(result.contentType, "video/mp4");
  assert.equal(captured.agent, false);
  assert.deepEqual(Object.keys(captured.headers).sort(), ["Accept", "Accept-Encoding", "User-Agent"]);
  assert.equal(captured.headers["Accept-Encoding"], "identity");
  captured.lookup("public.example", { all: true }, (error: unknown, addresses: unknown) => {
    assert.equal(error, null); assert.deepEqual(addresses, [{ address: "93.184.216.34", family: 4 }]);
  });
  assert.equal("set-cookie" in result.headers, false);
});
