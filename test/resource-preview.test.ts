import assert from "node:assert/strict";
import { Resvg } from "@resvg/resvg-js";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ProjectStore } from "../src/main/project-store.js";
import { ResourcePreviewService } from "../src/main/resource-preview.js";
import { registerResourcePreviewIpc } from "../src/main/resource-preview-ipc.js";
import { resourcePreviewChannels } from "../src/shared/reference-preview.js";
import { VideoToolsStore } from "../src/main/video-tools-store.js";
import type { VideoRunner } from "../src/main/video-context.js";
import { makeTestDirectory, makeVideoToolPathHelper, sampleProject } from "./helpers.js";

const png = Buffer.from(new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="blue"/></svg>').render().asPng());
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

test("local image and retained thumbnail previews use verified local bytes and reject changed files or versions", async () => {
  const directory = await makeTestDirectory();
  try {
    await mkdir(path.join(directory.path, "references"));
    const uri = `references/${randomUUID()}.png`;
    await writeFile(path.join(directory.path, ...uri.split("/")), png);
    const project = sampleProject();
    const imageId = randomUUID(), linkId = randomUUID();
    project.references = [
      { id: imageId, kind: "screenshot", uri },
      { id: linkId, kind: "webPage", uri: "https://example.com/guide", preview: {
        schemaVersion: 1, sourceUrl: "https://example.com/guide", kind: "page", status: "ready", treatment: "text-only",
        thumbnail: { uri, mimeType: "image/png", sha256: hash(png), byteLength: png.length }
      } }
    ];
    const store = new ProjectStore(), created = await store.create(directory.path, project);
    const service = new ResourcePreviewService(store, { requireReady: async () => { throw new Error("not configured"); } });
    const image = await service.get(imageId, created.snapshot.version);
    const link = await service.get(linkId, created.snapshot.version);
    assert.equal(image.mode, "image"); assert.equal(link.mode, "link-thumbnail");
    assert.equal(image.dataUrl, `data:image/png;base64,${png.toString("base64")}`);
    assert.equal(link.dataUrl, image.dataUrl);
    await assert.rejects(service.get(imageId, "0".repeat(64)), /project changed/);
    await writeFile(path.join(directory.path, ...uri.split("/")), Buffer.from("changed"));
    const failed = await service.get(linkId, created.snapshot.version);
    assert.equal(failed.mode, "icon"); assert.equal(failed.dataUrl, undefined); assert.match(failed.notice!, /changed/);
  } finally { await directory.cleanup(); }
});

test("retained text documents preview as inert text while DOCX remains metadata-only", async () => {
  const directory = await makeTestDirectory();
  try {
    await mkdir(path.join(directory.path, "references"));
    const text = Buffer.from("# Guide\n<script>untrusted text</script>\n");
    const docx = Buffer.from("opaque DOCX bytes");
    const textUri = "references/guide.md", docxUri = "references/guide.docx";
    await writeFile(path.join(directory.path, ...textUri.split("/")), text);
    await writeFile(path.join(directory.path, ...docxUri.split("/")), docx);
    const textId = randomUUID(), docxId = randomUUID();
    const project = sampleProject();
    project.references = [
      { id: textId, kind: "document", uri: textUri, byteLength: text.length, sha256: hash(text), formatStatus: "not-inspected" },
      { id: docxId, kind: "document", uri: docxUri, byteLength: docx.length, sha256: hash(docx), formatStatus: "not-inspected" }
    ];
    const store = new ProjectStore(), created = await store.create(directory.path, project);
    const service = new ResourcePreviewService(store, { requireReady: async () => { throw new Error("not configured"); } });
    const textPreview = await service.get(textId, created.snapshot.version);
    const docxPreview = await service.get(docxId, created.snapshot.version);
    assert.equal(textPreview.mode, "document-text");
    assert.equal(textPreview.text, text.toString("utf8"));
    assert.equal(textPreview.dataUrl, undefined);
    assert.equal(docxPreview.mode, "icon");
    assert.match(docxPreview.notice ?? "", /metadata only/i);
  } finally { await directory.cleanup(); }
});

test("different video references preview concurrently and a same-version project switch makes work stale", async () => {
  const directory = await makeTestDirectory();
  const other = await makeTestDirectory();
  try {
    await mkdir(path.join(directory.path, "references"));
    const source = Buffer.alloc(20); source.write("ftyp", 4);
    await writeFile(path.join(directory.path, "references", "clip.mp4"), source);
    const firstId = randomUUID(), secondId = randomUUID();
    const project = sampleProject();
    project.references = [
      { id: firstId, kind: "walkthroughVideo", uri: "references/clip.mp4" },
      { id: secondId, kind: "walkthroughVideo", uri: "references/clip.mp4" }
    ];
    const store = new ProjectStore(), created = await store.create(directory.path, project);
    const tools = path.join(directory.path, "Selected Tools");
    await mkdir(tools);
    for (const name of ["ffmpeg.exe", "ffprobe.exe"]) await writeFile(path.join(tools, name), name);
    const settings = new VideoToolsStore(path.join(directory.path, "profile"),
      async (executable) => Buffer.from(`${path.basename(executable, ".exe")} version fixture`),
      makeVideoToolPathHelper({ localAppDataPath: path.join(directory.path, "Local AppData") }));
    assert.equal((await settings.select(path.join(tools, "ffmpeg.exe"))).state, "ready");

    let release!: () => void;
    let gate = new Promise<void>((resolve) => { release = resolve; });
    let firstProbeStarted!: () => void;
    let bothProbesStarted!: () => void;
    let thirdProbeStarted!: () => void;
    const firstProbe = new Promise<void>((resolve) => { firstProbeStarted = resolve; });
    const bothProbes = new Promise<void>((resolve) => { bothProbesStarted = resolve; });
    const thirdProbe = new Promise<void>((resolve) => { thirdProbeStarted = resolve; });
    let probes = 0;
    const runner: VideoRunner = async (executable, _args, options) => {
      if (executable.endsWith("ffprobe.exe")) {
        probes++;
        if (probes === 1) firstProbeStarted();
        if (probes === 2) bothProbesStarted();
        if (probes === 3) thirdProbeStarted();
        const currentGate = gate;
        await currentGate;
        return Buffer.from(JSON.stringify({
          format: { duration: "1" },
          streams: [{ codec_type: "video", codec_name: "h264", width: 32, height: 24, avg_frame_rate: "30/1" }]
        }));
      }
      options.checkCancelled();
      return png;
    };
    const previews = new ResourcePreviewService(store, settings, runner);
    const first = previews.get(firstId, created.snapshot.version);
    await firstProbe;
    const second = previews.get(secondId, created.snapshot.version);
    await bothProbes;
    release();
    const results = await Promise.allSettled([first, second]);
    assert.deepEqual(results.map((result) => result.status), ["fulfilled", "fulfilled"]);
    if (results[0]?.status !== "fulfilled" || results[1]?.status !== "fulfilled") {
      throw new Error("Both independent reference previews must complete.");
    }
    assert.equal(results[0].value.referenceId, firstId);
    assert.equal(results[0].value.mode, "video-poster");
    assert.equal(results[1].value.referenceId, secondId);
    assert.equal(results[1].value.mode, "video-poster");

    gate = new Promise<void>((resolve) => { release = resolve; });
    const stale = previews.get(firstId, created.snapshot.version);
    await thirdProbe;
    await mkdir(path.join(other.path, "references"));
    await writeFile(path.join(other.path, "references", "clip.mp4"), source);
    const switched = await store.create(other.path, project);
    assert.equal(switched.snapshot.version, created.snapshot.version);
    release();
    await assert.rejects(stale, /no longer current/);
  } finally { await other.cleanup(); await directory.cleanup(); }
});

test("video poster uses only verified configured tools, fixed bounded commands, and exact unchanged source", async () => {
  const directory = await makeTestDirectory();
  try {
    await mkdir(path.join(directory.path, "references"));
    const source = Buffer.alloc(20); source.write("ftyp", 4);
    const videoPath = path.join(directory.path, "references", "clip.mp4");
    await writeFile(videoPath, source);
    const project = sampleProject(), id = randomUUID();
    project.references = [{ id, kind: "walkthroughVideo", uri: "references/clip.mp4" }];
    const store = new ProjectStore(), created = await store.create(directory.path, project);
    let runs = 0;
    const missing = new ResourcePreviewService(store, { requireReady: async () => { throw new Error("Video tools are not Ready. Set up Video tools in Settings."); } },
      async () => { runs++; throw new Error("must not execute"); });
    const fallback = await missing.get(id, created.snapshot.version);
    assert.equal(fallback.mode, "icon"); assert.match(fallback.notice!, /not Ready/); assert.equal(runs, 0);
    const tools = path.join(directory.path, "Selected Tools"); await mkdir(tools);
    for (const name of ["ffmpeg.exe", "ffprobe.exe"]) await writeFile(path.join(tools, name), name);
    const settings = new VideoToolsStore(path.join(directory.path, "profile"),
      async (executable) => Buffer.from(`${path.basename(executable, ".exe")} version fixture`),
      makeVideoToolPathHelper({ localAppDataPath: path.join(directory.path, "Local AppData") }));
    assert.equal((await settings.select(path.join(tools, "ffmpeg.exe"))).state, "ready");
    const calls: string[][] = [];
    let mutate = false;
    const runner: VideoRunner = async (executable, args, options) => {
      runs++; calls.push(args);
      assert.equal(path.dirname(executable), tools); assert.equal(options.maxBytes, 1024 * 1024);
      assert.equal(options.timeoutMs, 20000); options.checkCancelled();
      assert.equal(args[args.indexOf("-protocol_whitelist") + 1], "file,pipe");
      if (executable.endsWith("ffprobe.exe")) return Buffer.from(JSON.stringify({
        format: { duration: "1" }, streams: [{ codec_type: "video", codec_name: "h264", width: 32, height: 24, avg_frame_rate: "30/1" }]
      }));
      if (mutate) { const changed = Buffer.from(source); changed[19] = 1; await writeFile(videoPath, changed); }
      return png;
    };
    const previews = new ResourcePreviewService(store, settings, runner);
    const result = await previews.get(id, created.snapshot.version);
    assert.equal(result.mode, "video-poster");
    assert.equal(result.dataUrl, `data:image/png;base64,${png.toString("base64")}`);
    assert.equal(result.sourceSha256, hash(source)); assert.match(result.notice!, /not a video analysis/);
    assert.equal(calls[1]![calls[1]!.indexOf("-frames:v") + 1], "1");
    assert.equal(calls[1]!.includes("-an"), true);
    assert.equal(calls[1]!.at(-1), "pipe:1");
    mutate = true;
    const stale = await previews.get(id, created.snapshot.version);
    assert.equal(stale.mode, "icon"); assert.equal(stale.dataUrl, undefined); assert.match(stale.notice!, /video changed/);
    const before = runs;
    await writeFile(path.join(tools, "ffmpeg.exe"), "changed decoder");
    const changedTool = await previews.get(id, created.snapshot.version);
    assert.equal(changedTool.mode, "icon"); assert.equal(runs, before);
  } finally { await directory.cleanup(); }
});

test("preview and annotation IPC checks trust first and keeps authenticated page reads unsupported", async () => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const id = randomUUID(), version = "a".repeat(64), revision = randomUUID(), calls: unknown[][] = [];
  const trusted = { allowed: true };
  const store = {
    getOpenProjectContext: () => ({
      project: {
        references: [{
          id,
          kind: "webPage",
          preview: { sourceUrl: "https://example.test/account" }
        }]
      }
    })
  } as unknown as ProjectStore;
  registerResourcePreviewIpc((channel, handler) => handlers.set(channel, handler),
    (event) => { if (event !== trusted) throw new Error("Untrusted"); },
    store,
    { refreshLink: async (...args) => { calls.push(["refresh", ...args]); return {} as any; } },
    { get: async (...args) => { calls.push(["preview", ...args]); return {} as any; } },
    { get: async (...args) => { calls.push(["get", ...args]); return {} as any; },
      stage: async (...args) => { calls.push(["stage", ...args]); return {} as any; },
      review: async (...args) => { calls.push(["review", ...args]); return {} as any; } });
  assert.equal(handlers.size, 6);
  for (const handler of handlers.values()) assert.throws(() => handler({}, id, version), /Untrusted/);
  assert.equal(calls.length, 0);
  await handlers.get(resourcePreviewChannels.preview)!(trusted, id, version);
  await handlers.get(resourcePreviewChannels.refreshLink)!(trusted, id, version);
  await handlers.get(resourcePreviewChannels.annotationsGet)!(trusted, id, version);
  await handlers.get(resourcePreviewChannels.annotationsStage)!(trusted, id, version, version, []);
  await handlers.get(resourcePreviewChannels.annotationsReview)!(trusted, id, version, revision, version);
  assert.deepEqual(calls, [["preview", id, version], ["refresh", id, version, false], ["get", id, version],
    ["stage", id, version, version, []], ["review", id, version, revision, version]]);
  const unsupported = handlers.get(resourcePreviewChannels.authenticatedRead)!(trusted, id);
  assert.deepEqual(unsupported, {
    referenceId: id,
    status: "unsupported",
    message: "Authenticated reference reading is not available yet. No sign-in page was opened and no private content was read."
  });
  assert.throws(
    () => handlers.get(resourcePreviewChannels.authenticatedRead)!(trusted, randomUUID()),
    /Choose a saved link reference to read/
  );
  assert.throws(() => handlers.get(resourcePreviewChannels.preview)!(trusted, "..\\private", version));
  assert.throws(() => handlers.get(resourcePreviewChannels.refreshLink)!(trusted, id, version, "true"));
});
