import assert from "node:assert/strict";
import { Resvg } from "@resvg/resvg-js";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ImageAnnotationService, readAnnotatedImage } from "../src/main/image-annotations.js";
import { ProjectStore } from "../src/main/project-store.js";
import { ResourcePreviewService } from "../src/main/resource-preview.js";
import { prepareResourceContent } from "../src/main/resource-service.js";
import { imageAnnotationMarksSchema, type ImageAnnotationMark } from "../src/shared/image-annotations.js";
import type { DemoReference } from "../src/shared/model.js";
import { rasterDimensions } from "../src/main/raster-image.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

const original = Buffer.from(new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="#ff0000"/><rect x="20" y="16" width="50" height="40" fill="#00ff00"/></svg>').render().asPng());
const marks: ImageAnnotationMark[] = [{ type: "solid-redact", x: 0.2, y: 0.2, width: 0.5, height: 0.5 },
  { type: "rectangle", x: 0.05, y: 0.05, width: 0.1, height: 0.1, color: "#0000ff" },
  { type: "highlight", x: 0.8, y: 0.1, width: 0.1, height: 0.2, color: "#ffff00" },
  { type: "arrow", x: 0.1, y: 0.9, toX: 0.8, toY: 0.9, color: "#0000ff" },
  { type: "blur", x: 0.3, y: 0.3, width: 0.2, height: 0.2 }];
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function fixture() {
  const directory = await makeTestDirectory();
  await mkdir(path.join(directory.path, "references"));
  const sourcePath = path.join(directory.path, "references", "original.png");
  await writeFile(sourcePath, original);
  const project = sampleProject();
  const reference: DemoReference = { id: randomUUID(), kind: "screenshot", uri: "references/original.png", title: "Secret screenshot" };
  project.references = [reference];
  const store = new ProjectStore(), created = await store.create(directory.path, project);
  const service = new ImageAnnotationService(store);
  const context = store.getOpenProjectContext();
  return { directory, sourcePath, store, service, reference, context, snapshot: created.snapshot };
}
function pixels(bytes: Buffer) {
  return new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><image width="100" height="80" href="data:image/png;base64,${bytes.toString("base64")}"/></svg>`).render().pixels;
}

test("annotations stage deterministic burned pixels separately, without changing original or project", async () => {
  const f = await fixture();
  try {
    const snapshot = await f.service.get(f.reference.id, f.snapshot.version);
    assert.equal(snapshot.sourceSha256, hash(original));
    assert.equal(snapshot.width, 100); assert.equal(snapshot.height, 80);
    const first = await f.service.stage(f.reference.id, f.snapshot.version, snapshot.sourceSha256, marks);
    const second = await f.service.stage(f.reference.id, f.snapshot.version, snapshot.sourceSha256, marks);
    assert.equal(first.binding.renderedSha256, second.binding.renderedSha256);
    assert.notEqual(first.binding.revisionId, second.binding.revisionId);
    const rendered = Buffer.from(first.preview.dataUrl!.split(",")[1]!, "base64");
    const rgba = pixels(rendered);
    for (const [x, y] of [[20, 16], [45, 36], [69, 55]]) {
      assert.deepEqual([...rgba.subarray((y! * 100 + x!) * 4, (y! * 100 + x!) * 4 + 4)], [0, 0, 0, 255]);
    }
    assert.deepEqual([...rgba.subarray((75 * 100 + 95) * 4, (75 * 100 + 95) * 4 + 4)], [255, 0, 0, 255]);
    assert.deepEqual(await readFile(f.sourcePath), original);
    assert.equal(f.store.getOpenProjectContext().project.references[0]?.annotations, undefined);
    assert.equal(f.store.getOpenProjectContext().version, f.snapshot.version);
    const record = JSON.parse(await readFile(path.join(f.directory.path, ...second.binding.recordUri.split("/")), "utf8"));
    assert.deepEqual(record.marks, marks);
    assert.equal(record.sourceSha256, hash(original));
    assert.match(first.preview.notice!, /Blur is not secure redaction/);
    assert.equal(rendered.includes(Buffer.from("annotations")), false);
  } finally { await f.directory.cleanup(); }
});

test("explicit exact-render review is required; forged review, wrong revision/hash, and later edits fail closed", async () => {
  const f = await fixture();
  try {
    const staged = await f.service.stage(f.reference.id, f.snapshot.version, hash(original), marks);
    const reference = { ...f.reference, annotations: staged.binding };
    await assert.rejects(prepareResourceContent(f.context.filePath, [reference], "story"), /Review the exact/);
    const forged = { ...reference, annotations: { ...staged.binding, reviewedRenderedSha256: staged.binding.renderedSha256 } };
    await assert.rejects(prepareResourceContent(f.context.filePath, [forged], "story"), /Review the exact/);
    await assert.rejects(f.service.review(f.reference.id, f.snapshot.version, randomUUID(), staged.binding.renderedSha256), /changed/);
    await assert.rejects(f.service.review(f.reference.id, f.snapshot.version, staged.binding.revisionId, "0".repeat(64)), /changed/);
    const reviewed = await f.service.review(f.reference.id, f.snapshot.version, staged.binding.revisionId, staged.binding.renderedSha256);
    const ready = await prepareResourceContent(f.context.filePath, [{ ...reference, annotations: reviewed }], "story");
    assert.equal(ready.attachments.length, 1);
    const outgoing = Buffer.from(ready.attachments[0]!.data, "base64");
    assert.equal(hash(outgoing), staged.binding.renderedSha256);
    assert.notDeepEqual(outgoing, original);
    assert.equal(ready.attachments[0]?.mimeType, "image/png");
    assert.equal(ready.resources[0]?.conversion, "Reviewed image annotations flattened to PNG");
    assert.equal(JSON.stringify(ready).includes('"marks"'), false);
    assert.equal(JSON.stringify(ready).includes(original.toString("base64")), false);
    const edited = await f.service.stage(f.reference.id, f.snapshot.version, hash(original), marks.slice(0, 1));
    await assert.rejects(prepareResourceContent(f.context.filePath, [{ ...f.reference, annotations: edited.binding }], "story"), /Review the exact/);
    assert.equal(edited.binding.reviewedRenderedSha256, undefined);
  } finally { await f.directory.cleanup(); }
});

test("annotation files survive a failed ordinary save, then save/reopen with exact reviewed-only payload", async () => {
  const f = await fixture();
  try {
    const staged = await f.service.stage(f.reference.id, f.snapshot.version, hash(original), marks.slice(0, 1));
    const binding = await f.service.review(f.reference.id, f.snapshot.version, staged.binding.revisionId, staged.binding.renderedSha256);
    assert.equal((await readdir(path.join(f.directory.path, "references"))).filter((file) => file.endsWith(".annotations.json")).length, 1,
      "A successful review must retire its uncommitted JSON so reopen does not invent an unknown-file Delete blocker.");
    const project = structuredClone(f.snapshot.project);
    project.references[0]!.annotations = binding;
    await assert.rejects(f.store.save(project, "0".repeat(64)), /changed|version|outside/i);
    assert.deepEqual(await readFile(f.sourcePath), original);
    assert.ok((await readFile(path.join(f.directory.path, ...binding.renderedUri.split("/")))).length);
    assert.ok((await readFile(path.join(f.directory.path, ...binding.recordUri.split("/")))).length);
    await f.store.save(project, f.snapshot.version);
    const reopened = await f.store.open(f.context.filePath);
    assert.deepEqual(reopened.project.references[0]!.annotations, binding);
    const outgoing = await prepareResourceContent(f.context.filePath, reopened.project.references, "story");
    assert.equal(hash(Buffer.from(outgoing.attachments[0]!.data, "base64")), binding.renderedSha256);
    assert.deepEqual(reopened.project.editions, f.snapshot.project.editions);
    const preview = await new ResourcePreviewService(f.store, { requireReady: async () => { throw new Error("not configured"); } })
      .get(f.reference.id, reopened.version);
    assert.equal(hash(Buffer.from(preview.dataUrl!.split(",")[1]!, "base64")), binding.renderedSha256);
    assert.match(preview.notice!, /reviewed outgoing/);
  } finally { await f.directory.cleanup(); }
});

test("changed source remains recoverable but cannot send/render stale marks as current; restaging requires a new review", async () => {
  const f = await fixture();
  try {
    const staged = await f.service.stage(f.reference.id, f.snapshot.version, hash(original), marks.slice(0, 1));
    const reviewed = await f.service.review(f.reference.id, f.snapshot.version, staged.binding.revisionId, staged.binding.renderedSha256);
    const project = structuredClone(f.snapshot.project); project.references[0]!.annotations = reviewed;
    await f.store.save(project, f.snapshot.version);
    const changed = Buffer.from(new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="blue"/></svg>').render().asPng());
    await writeFile(f.sourcePath, changed);
    const reopened = await f.store.open(f.context.filePath);
    f.service.clear();
    await assert.rejects(prepareResourceContent(f.context.filePath, reopened.project.references, "story"), /stale/);
    const preview = await new ResourcePreviewService(f.store, { requireReady: async () => { throw new Error("not configured"); } })
      .get(f.reference.id, reopened.version);
    assert.equal(preview.mode, "icon"); assert.equal(preview.dataUrl, undefined); assert.match(preview.notice!, /stale/);
    const recovery = await f.service.get(f.reference.id, reopened.version);
    assert.equal(recovery.stale, true); assert.equal(recovery.sourceSha256, hash(changed)); assert.deepEqual(recovery.marks, marks.slice(0, 1));
    await assert.rejects(f.service.stage(f.reference.id, reopened.version, hash(original), recovery.marks), /original image changed/);
    const next = await f.service.stage(f.reference.id, reopened.version, recovery.sourceSha256, recovery.marks);
    assert.equal(next.binding.reviewedRenderedSha256, undefined);
    assert.notEqual(next.binding.renderedSha256, reviewed.renderedSha256);
  } finally { await f.directory.cleanup(); }
});

test("zero marks keep validated-original route; tampered record/rendering and stale project versions cannot pass", async () => {
  const f = await fixture();
  try {
    const staged = await f.service.stage(f.reference.id, f.snapshot.version, hash(original), []);
    const reference = { ...f.reference, annotations: staged.binding };
    const output = await prepareResourceContent(f.context.filePath, [reference], "story");
    assert.deepEqual(Buffer.from(output.attachments[0]!.data, "base64"), original);
    await assert.rejects(f.service.get(f.reference.id, "0".repeat(64)), /project changed/);
    const recordPath = path.join(f.directory.path, ...staged.binding.recordUri.split("/"));
    const record = await readFile(recordPath);
    await writeFile(recordPath, Buffer.from("tampered"));
    await assert.rejects(readAnnotatedImage(f.context.filePath, reference, true), /record changed/);
    await writeFile(recordPath, record);
    await writeFile(path.join(f.directory.path, ...staged.binding.renderedUri.split("/")), Buffer.from("tampered PNG"));
    await assert.rejects(readAnnotatedImage(f.context.filePath, reference, true), /files changed/);
  } finally { await f.directory.cleanup(); }
});

test("typed normalized marks and image dimensions reject malformed, injected, excessive, and pixel-bomb input", async () => {
  for (const invalid of [[{ type: "solid-redact", x: -1, y: 0, width: 0.5, height: 0.5 }],
    [{ type: "solid-redact", x: 0.8, y: 0, width: 0.5, height: 0.5 }],
    [{ type: "rectangle", x: 0, y: 0, width: 1, height: 1, color: 'url("https://evil.example")' }],
    [{ type: "text", x: 0, y: 0, text: "bad\nline" }],
    Array(65).fill(marks[0]), Array(9).fill(marks[4])]) {
    assert.equal(imageAnnotationMarksSchema.safeParse(invalid).success, false);
  }
  const bomb = Buffer.from(original); bomb.writeUInt32BE(100000, 16);
  assert.throws(() => rasterDimensions(bomb), /8,294,400/);
  assert.deepEqual(rasterDimensions(original), { width: 100, height: 80, mimeType: "image/png" });
  const f = await fixture();
  try {
    const text = await f.service.stage(f.reference.id, f.snapshot.version, hash(original), [
      { type: "text", x: 0.1, y: 0.1, text: "<hello>&", color: "#000000", fontSize: 0.2 }
    ]);
    assert.notEqual(text.binding.renderedSha256, hash(original));
    assert.ok(text.preview.dataUrl?.startsWith("data:image/png;base64,"));
    const record = JSON.parse(await readFile(path.join(f.directory.path, ...text.binding.recordUri.split("/")), "utf8"));
    assert.match(record.fontSha256, /^[a-f0-9]{64}$/);
    assert.equal(record.marks[0].text, "<hello>&");
  } finally { await f.directory.cleanup(); }
});
