import assert from "node:assert/strict";
import { Resvg } from "@resvg/resvg-js";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { LinkMetadataService, parseHtmlMetadata, parseOembedMetadata } from "../src/main/link-metadata.js";
import { SafeLinkFetcher, type LinkTransport, type PinnedRequest } from "../src/main/safe-link-fetch.js";
import { ProjectStore } from "../src/main/project-store.js";
import { ResourceService, prepareResourceContent } from "../src/main/resource-service.js";
import { ProjectSettingsStore } from "../src/main/project-settings-store.js";
import type { CopilotService } from "../src/main/copilot.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

const png = Buffer.from(new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="red"/></svg>').render().asPng());
const publicDns = async (host: string) => [{ address: host === "private.example" ? "10.0.0.1" : "93.184.216.34", family: 4 }];
const reply = (bytes: string | Buffer, type = "text/html", status = 200, headers = {}) =>
  ({ status, headers: { "content-type": type, ...headers }, bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes) });

test("inert HTML metadata handles missing head, quoted delimiters, entities, scripts, and malformed input", () => {
  const parsed = parseHtmlMetadata(`<title>Fallback</title>
    <script><meta property="og:title" content="Fake"></script>
    <!-- <meta property="og:title" content="Comment"> -->
    <meta property="og:title" content="A > B &amp; C">
    <meta name='description' content='A &quot;public&quot; description.'>
    <meta property=og:site_name content=Example>
    <meta name=twitter:image content="/preview.png">
    <meta property=video:duration content=92>`, "https://example.com/page");
  assert.deepEqual(parsed, { title: "A > B & C", description: 'A "public" description.', siteName: "Example",
    thumbnailUrl: "https://example.com/preview.png", durationSeconds: 92 });
  assert.equal(parseHtmlMetadata("<html><head><title>Title</title></head><body><meta property=og:title content=Body>", "https://example.com").title, "Title");
  assert.equal(parseHtmlMetadata("<script>not closed <meta property=og:title content=Fake>", "https://example.com").title, undefined);
  assert.equal(parseHtmlMetadata("<script>fake </scripture><meta property=og:title content=Fake></script><title>True</title>", "https://example.com").title, "True");
  assert.equal(parseHtmlMetadata("<meta property=og:image content='javascript:alert(1)'>", "https://example.com").thumbnailUrl, undefined);
  assert.equal(parseHtmlMetadata("<meta property=og:image content='https://user:pass@example.com/a.png'>", "https://example.com").thumbnailUrl, undefined);
  assert.equal(parseHtmlMetadata("<meta " + "<".repeat(1024 * 1024), "https://example.com").title, undefined);
  assert.deepEqual(parseOembedMetadata({ title: "Title", html: "<iframe>never consumed</iframe>", provider_name: "Video",
    thumbnail_url: "data:image/png;base64,private", duration: -1 }, "https://example.com"), { title: "Title", siteName: "Video" });
});

test("direct and sniffed images are retained byte-exact; video links never request a body", async () => {
  const directory = await makeTestDirectory();
  const seen: PinnedRequest[] = [];
  try {
    const metadata = new LinkMetadataService(new SafeLinkFetcher(publicDns, async (request) => {
      seen.push(request);
      return request.url.pathname.endsWith(".mp4") ? reply("", "video/mp4") : reply(png, "application/octet-stream");
    }));
    for (const url of ["https://example.com/image.png", "https://example.com/opaque"]) {
      const result = await metadata.resolve(url, directory.path);
      assert.equal(result.kind, "image"); assert.equal(result.treatment, "retained-image");
      assert.equal(result.thumbnail?.mimeType, "image/png");
      assert.deepEqual(await readFile(path.join(directory.path, ...result.thumbnail!.uri.split("/"))), png);
    }
    const video = await metadata.resolve("https://example.com/video.mp4", directory.path);
    assert.equal(video.kind, "video"); assert.equal(video.status, "ready");
    assert.equal(seen.at(-1)?.mode, "headers");
    assert.equal(video.thumbnail, undefined);
  } finally { await directory.cleanup(); }
});

test("oEmbed and OpenGraph yield bounded public text/thumbnail, without accepting HTML or unsafe thumbnail targets", async () => {
  const directory = await makeTestDirectory();
  const seen: string[] = [];
  try {
    const transport: LinkTransport = async (request) => {
      seen.push(request.url.href);
      if (request.mode === "image") return reply(png, "image/png");
      if (request.mode === "json") return reply(JSON.stringify({
        title: "Public video", provider_name: "YouTube", duration: 123,
        thumbnail_url: "https://cdn.example/preview.png", html: "<iframe src='https://private.example'>"
      }), "application/json");
      return reply(`<meta property="og:title" content="Guide"><meta name=description content="Public only">
        <meta property=og:image content="https://private.example/secret.png">`);
    };
    const metadata = new LinkMetadataService(new SafeLinkFetcher(publicDns, transport));
    const video = await metadata.resolve("https://youtu.be/abc?t=1m", directory.path);
    assert.equal(video.title, "Public video"); assert.equal(video.timestampSeconds, 60);
    assert.equal(video.durationSeconds, 123); assert.ok(video.thumbnail);
    assert.match(seen[0]!, /^https:\/\/www.youtube.com\/oembed\?/);
    const page = await metadata.resolve("https://example.com/guide", directory.path);
    assert.equal(page.title, "Guide"); assert.equal(page.description, "Public only");
    assert.equal(page.thumbnail, undefined); assert.match(page.notice!, /failed its safety checks/);
    assert.equal(seen.some((url) => new URL(url).hostname === "private.example"), false);
  } finally { await directory.cleanup(); }
});

test("known portals, login redirects, 401/403, and unavailable Figma never retain sign-in page metadata", async () => {
  const directory = await makeTestDirectory();
  try {
    let status = 401, count = 0;
    const metadata = new LinkMetadataService(new SafeLinkFetcher(publicDns, async () => {
      count++;
      return reply("<title>LOGIN PRIVATE USER</title><meta property=og:image content=https://evil.example/login.png>",
        "text/html", status, status === 302 ? { location: "https://accounts.google.com/ServiceLogin" } : {});
    }));
    const portal = await metadata.resolve("https://portal.azure.com/#home", directory.path);
    assert.equal(count, 0); assert.equal(portal.status, "sign-in-needed");
    for (status of [401, 403, 302]) {
      const result = await metadata.resolve("https://example.com/private", directory.path);
      assert.equal(result.status, "sign-in-needed");
      assert.equal(result.title, undefined); assert.equal(result.description, undefined); assert.equal(result.thumbnail, undefined);
      assert.match(result.notice!, /Needs sign-in to read/);
    }
    status = 404;
    const figma = await metadata.resolve("https://figma.com/design/key", directory.path);
    assert.equal(figma.status, "sign-in-needed"); assert.equal(figma.title, undefined);
  } finally { await directory.cleanup(); }
});

test("wrong type and oversized thumbnail retain honest metadata-only fallback without image bytes", async () => {
  const directory = await makeTestDirectory();
  try {
    for (const imageResponse of [reply("<html>wrong type", "image/png"), reply(Buffer.alloc(1024 * 1024 + 1), "image/png")]) {
      const metadata = new LinkMetadataService(new SafeLinkFetcher(publicDns, async (request) => request.mode === "image"
        ? imageResponse : reply('<title>Public</title><meta property=og:image content=https://example.com/a.png>')));
      const result = await metadata.resolve("https://example.com/page", directory.path);
      assert.equal(result.title, "Public"); assert.equal(result.thumbnail, undefined);
      assert.match(result.notice!, /failed its safety checks/);
    }
  } finally { await directory.cleanup(); }
});

test("URL intake, local persistence, public-metadata chat payload, OFF policy, and author-edit preservation integrate", async () => {
  const directory = await makeTestDirectory();
  try {
    const store = new ProjectStore(), created = await store.create(directory.path, sampleProject());
    const context = store.getOpenProjectContext();
    const settings = new ProjectSettingsStore(path.join(directory.path, "user-data"));
    await settings.setAutoEnrichResources(context.filePath, false);
    let modelCalls = 0;
    const copilot = { isModelAvailable: () => { modelCalls++; return true; }, abortCurrentRequest: async () => {} } as unknown as CopilotService;
    const metadata = new LinkMetadataService(new SafeLinkFetcher(publicDns, async (request) => request.url.pathname === "/image"
      ? reply(png, "image/png") : reply('<title>Public guide</title><meta name=description content="Metadata only">')));
    const service = new ResourceService(store, settings, copilot, metadata);
    const batch = await service.acquire(created.snapshot.version, [
      { type: "url", value: "https://example.com/page" }, { type: "url", value: "https://example.com/image" }
    ]);
    assert.match(batch.notice!, /without sign-in/);
    assert.equal(batch.references[0]?.title, "Public guide");
    assert.equal(batch.references[1]?.kind, "screenshot");
    assert.equal(batch.references[1]?.preview?.sourceUrl, "https://example.com/image");
    const enriched = await service.enrich(batch.batchId, "gpt-6.1-sol", created.snapshot.version);
    assert.match(enriched.notice, /OFF/); assert.equal(modelCalls, 0);
    const project = structuredClone(created.snapshot.project);
    project.references.push(...batch.references);
    await store.save(project, created.snapshot.version);
    const reopened = await store.open(context.filePath);
    const reference = reopened.project.references.at(-2)!;
    const payload = await prepareResourceContent(context.filePath, [reference], "story");
    assert.equal(payload.attachments.length, 0);
    assert.match(payload.resources[0]!.text!, /Public link metadata only, not full page content/);
    assert.equal(payload.resources[0]?.availability, "text");
    const changed = structuredClone(reopened.project);
    changed.references.at(-2)!.title = "Author title";
    changed.references.at(-2)!.notes = "Author notes";
    await store.save(changed, reopened.version);
    const current = store.getOpenProjectContext();
    const refreshed = await service.refreshLink(reference.id, current.version, false);
    assert.equal(refreshed.title, "Author title"); assert.equal(refreshed.notes, "Author notes");
    assert.equal(store.getOpenProjectContext().version, current.version);
    assert.deepEqual(current.project.editions, created.snapshot.project.editions);
  } finally { await directory.cleanup(); }
});

test("intake rejects a stale external save after fetch and cancellation instead of publishing late references", async () => {
  for (const cancel of [false, true]) {
    const directory = await makeTestDirectory();
    try {
      const store = new ProjectStore(), created = await store.create(directory.path, sampleProject());
      const settings = new ProjectSettingsStore(path.join(directory.path, "user-data"));
      let service!: ResourceService;
      const metadata = new LinkMetadataService(new SafeLinkFetcher(publicDns, async () => {
        if (cancel) await service.cancel();
        else {
          const file = store.getOpenProjectContext().filePath;
          await writeFile(file, `${await readFile(file, "utf8")}\n`);
        }
        return reply("<title>Late</title>");
      }));
      service = new ResourceService(store, settings, { abortCurrentRequest: async () => {} } as unknown as CopilotService, metadata);
      await assert.rejects(service.acquire(created.snapshot.version, [{ type: "url", value: "https://example.com/page" }]), /cancel|changed|outside/i);
    } finally { await directory.cleanup(); }
  }
});

for (const outcome of ["ready", "dns-timeout", "transport-timeout", "cancel", "clear"] as const) {
  test(`intake excludes permission wait from the fetch budget: ${outcome}`, async (context) => {
    const directory = await makeTestDirectory();
    try {
      const store = new ProjectStore(), created = await store.create(directory.path, sampleProject());
      const settings = new ProjectSettingsStore(path.join(directory.path, "user-data"));
      context.mock.timers.enable({ apis: ["setTimeout", "Date"] });
      let service!: ResourceService;
      let requests = 0;
      let lookups = 0;
      const metadata = new LinkMetadataService(new SafeLinkFetcher(async (host) => {
        lookups++;
        if (outcome === "dns-timeout") {
          context.mock.timers.tick(10_001);
          return new Promise<never>(() => {});
        }
        return publicDns(host);
      }, async ({ signal }) => {
        requests++;
        assert.equal(signal.aborted, false);
        if (outcome === "transport-timeout") {
          context.mock.timers.tick(10_001);
          assert.equal(signal.aborted, true);
          return new Promise<never>(() => {});
        }
        context.mock.timers.tick(100);
        return reply("<title>Approved preview</title>");
      }, async (_origin, signal) => {
        context.mock.timers.tick(10_001);
        assert.equal(signal.aborted, false, "Permission wait must not consume the network budget.");
        if (outcome === "cancel") await service.cancel();
        if (outcome === "clear") service.clear();
      }));
      service = new ResourceService(store, settings,
        { abortCurrentRequest: async () => {} } as unknown as CopilotService, metadata);
      const intake = service.acquire(created.snapshot.version,
        [{ type: "url", value: "https://example.com/page" }]);
      if (outcome === "cancel" || outcome === "clear") {
        await assert.rejects(intake, /cancelled/);
        assert.equal(lookups, 0);
        assert.equal(requests, 0);
      } else {
        const batch = await intake;
        const reference = batch.references[0]!;
        assert.equal(reference.preview?.status, outcome === "ready" ? "ready" : "not-fetched");
        if (outcome === "ready") assert.equal(reference.title, "Approved preview");
        else assert.match(reference.preview!.notice!, /stopped or took too long/);
        assert.equal(lookups, 1);
        assert.equal(requests, outcome === "dns-timeout" ? 0 : 1);
      }
    } finally { context.mock.timers.reset(); await directory.cleanup(); }
  });
}
