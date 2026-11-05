import { renderAsync } from "@resvg/resvg-js";
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { imageAnnotationMarksSchema, type ImageAnnotationMark, type ImageAnnotationSnapshot, type StagedImageAnnotations } from "../shared/image-annotations.js";
import { imageAnnotationBindingSchema, type ImageAnnotationBinding, type ResourcePreview } from "../shared/reference-preview.js";
import type { DemoReference } from "../shared/model.js";
import type { ProjectStore } from "./project-store.js";
import { rasterDimensions } from "./raster-image.js";
import { readRetainedFile } from "./retained-resource-files.js";
import { safeSvgRenderer } from "./safe-media.js";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const recordSchema = z.object({
  schemaVersion: z.literal(1), referenceId: z.string().uuid(), revisionId: z.string().uuid(),
  sourceSha256: digest, sourceByteLength: z.number().int().positive(), sourceProjectVersion: digest,
  width: z.number().int().positive(), height: z.number().int().positive(),
  renderer: z.literal("resvg-2.6.2"), fontSha256: digest.optional(),
  marks: imageAnnotationMarksSchema, renderedSha256: digest, reviewedRenderedSha256: digest.optional()
}).strict();
type AnnotationRecord = z.infer<typeof recordSchema>;
type SourceImage = Awaited<ReturnType<typeof loadSource>>;

export async function readAnnotatedImage(projectFilePath: string, reference: DemoReference, requireReview: boolean) {
  const binding = imageAnnotationBindingSchema.parse(reference.annotations);
  const source = await loadSource(projectFilePath, reference);
  if (source.sha256 !== binding.sourceSha256 || source.byteLength !== binding.sourceByteLength) {
    throw new Error("Image annotations are stale because the original image changed. Review them again.");
  }
  const record = await readRecord(projectFilePath, reference, binding);
  const rendered = await readRetainedFile(projectFilePath, binding.renderedUri, 8 * 1024 * 1024);
  if (rendered.sha256 !== binding.renderedSha256 || rendered.byteLength !== binding.renderedByteLength) {
    throw new Error("The annotation files changed. No image was sent.");
  }
  const size = rasterDimensions(rendered.bytes);
  if (record.referenceId !== reference.id || record.revisionId !== binding.revisionId ||
      record.sourceSha256 !== binding.sourceSha256 || record.sourceByteLength !== binding.sourceByteLength ||
      record.sourceProjectVersion !== binding.sourceProjectVersion || record.renderedSha256 !== binding.renderedSha256 ||
      record.width !== source.width || record.height !== source.height ||
      size.mimeType !== "image/png" || size.width !== record.width || size.height !== record.height) {
    throw new Error("The annotation record does not match the retained source and outgoing image.");
  }
  const reviewed = binding.reviewedRenderedSha256 === rendered.sha256 && record.reviewedRenderedSha256 === rendered.sha256;
  if (requireReview && record.marks.length > 0 && !reviewed) throw new Error("Review the exact outgoing image before Send.");
  return { source, record, binding, bytes: rendered.bytes, sha256: rendered.sha256, reviewed };
}

export class ImageAnnotationService {
  private readonly staged = new Map<string, ImageAnnotationBinding>();
  constructor(private readonly store: ProjectStore) {}
  clear(): void { this.staged.clear(); }

  async get(referenceId: string, expectedVersion: string): Promise<ImageAnnotationSnapshot> {
    return this.store.withProjectWriteLock(async () => {
      const { context, reference } = await this.current(referenceId, expectedVersion);
      const currentSource = await loadSource(context.filePath, reference);
      if (reference.annotations && (reference.annotations.sourceSha256 !== currentSource.sha256 ||
          reference.annotations.sourceByteLength !== currentSource.byteLength)) {
        const record = await readRecord(context.filePath, reference, reference.annotations);
        await this.store.assertCurrentVersion(expectedVersion);
        return { referenceId, projectVersion: expectedVersion, sourceSha256: currentSource.sha256,
          sourceByteLength: currentSource.byteLength, width: currentSource.width, height: currentSource.height,
          sourceDataUrl: currentSource.dataUrl, stale: true, marks: record.marks, binding: reference.annotations,
          preview: { referenceId, projectVersion: expectedVersion, sourceSha256: currentSource.sha256, mode: "icon",
            notice: "The original image changed. These marks are stale. Review a new rendering before Send." } };
      }
      const loaded = reference.annotations ? await readAnnotatedImage(context.filePath, reference, false) : undefined;
      const source = loaded?.source ?? currentSource;
      await this.store.assertCurrentVersion(expectedVersion);
      return { referenceId, projectVersion: expectedVersion, sourceSha256: source.sha256, sourceByteLength: source.byteLength,
        width: source.width, height: source.height, sourceDataUrl: source.dataUrl, marks: loaded?.record.marks ?? [],
        ...(loaded ? { binding: loaded.binding } : {}),
        preview: preview(referenceId, expectedVersion, source.sha256, loaded?.bytes ?? await flatten(source, []), loaded?.reviewed ?? false) };
    });
  }

  async stage(referenceId: string, expectedVersion: string, expectedSourceSha256: string, inputMarks: unknown): Promise<StagedImageAnnotations> {
    const marks = imageAnnotationMarksSchema.parse(inputMarks);
    const staged = await this.store.withProjectWriteLock(async () => {
      const { context, reference } = await this.current(referenceId, expectedVersion);
      const source = await loadSource(context.filePath, reference);
      if (source.sha256 !== expectedSourceSha256) throw new Error("The original image changed. Reopen its annotations.");
      const font = marks.some((mark) => mark.type === "text") ? await annotationFont() : undefined;
      const bytes = await flatten(source, marks, font);
      if (font && hash(await readFile(font.filePath)) !== font.sha256) throw new Error("The annotation font changed. Try again.");
      const revisionId = randomUUID(), renderedUri = `references/${revisionId}.annotated.png`;
      const record: AnnotationRecord = {
        schemaVersion: 1, referenceId, revisionId, sourceSha256: source.sha256, sourceByteLength: source.byteLength,
        sourceProjectVersion: expectedVersion, width: source.width, height: source.height,
        renderer: "resvg-2.6.2", ...(font ? { fontSha256: font.sha256 } : {}), marks, renderedSha256: hash(bytes)
      };
      await writeDerived(context.filePath, renderedUri, bytes);
      const recordFile = await writeRecord(context.filePath, record);
      const binding = imageAnnotationBindingSchema.parse({
        schemaVersion: 1, revisionId, sourceSha256: source.sha256, sourceByteLength: source.byteLength,
        sourceProjectVersion: expectedVersion, ...recordFile, renderedUri,
        renderedSha256: record.renderedSha256, renderedByteLength: bytes.length
      });
      if ((await loadSource(context.filePath, reference)).sha256 !== source.sha256) throw new Error("The original image changed. The staged files were kept for recovery.");
      await this.store.assertCurrentVersion(expectedVersion);
      const key = `${context.filePath}\0${referenceId}`;
      const previous = this.staged.get(key);
      return { projectFilePath: context.filePath, reference: { ...reference, annotations: binding },
        key, previous: previous ? { ...reference, annotations: previous } : undefined,
        result: { referenceId, projectVersion: expectedVersion, binding,
          preview: preview(referenceId, expectedVersion, source.sha256, bytes, false) } };
    });
    await this.store.registerStagedReferenceFiles(staged.projectFilePath, staged.reference);
    if (this.staged.size >= 32 && !this.staged.has(staged.key)) this.staged.delete(this.staged.keys().next().value!);
    this.staged.set(staged.key, staged.result.binding);
    if (staged.previous) await this.store.retireStagedReferenceFiles(staged.projectFilePath, staged.previous);
    return staged.result;
  }

  async review(referenceId: string, expectedVersion: string, revisionId: string, renderedSha256: string): Promise<ImageAnnotationBinding> {
    const staged = await this.store.withProjectWriteLock(async () => {
      const { context, reference } = await this.current(referenceId, expectedVersion);
      const staged = this.staged.get(`${context.filePath}\0${referenceId}`);
      const binding = staged ?? reference.annotations;
      if (!binding || binding.revisionId !== revisionId || binding.renderedSha256 !== renderedSha256) {
        throw new Error("The outgoing image changed. Review its current rendering.");
      }
      const loaded = await readAnnotatedImage(context.filePath, { ...reference, annotations: binding }, false);
      const recordFile = await writeRecord(context.filePath, { ...loaded.record, reviewedRenderedSha256: renderedSha256 });
      const reviewed = imageAnnotationBindingSchema.parse({ ...binding, ...recordFile, reviewedRenderedSha256: renderedSha256 });
      await this.store.assertCurrentVersion(expectedVersion);
      return { projectFilePath: context.filePath, reference: { ...reference, annotations: reviewed }, binding: reviewed,
        key: `${context.filePath}\0${referenceId}`, previous: staged ? { ...reference, annotations: staged } : undefined };
    });
    await this.store.registerStagedReferenceFiles(staged.projectFilePath, staged.reference);
    this.staged.set(staged.key, staged.binding);
    if (staged.previous) await this.store.retireStagedReferenceFiles(staged.projectFilePath, staged.previous);
    return staged.binding;
  }

  private async current(referenceId: string, expectedVersion: string) {
    const context = this.store.getOpenProjectContext();
    if (context.version !== expectedVersion) throw new Error("The project changed. Refresh the image annotations.");
    await this.store.assertCurrentVersion(expectedVersion);
    const reference = context.project.references.find((item) => item.id === referenceId);
    if (!reference || reference.kind !== "screenshot") throw new Error("Choose a retained image to annotate.");
    return { context, reference };
  }
}

async function loadSource(projectFilePath: string, reference: DemoReference) {
  if (reference.kind !== "screenshot") throw new Error("Only retained images support image annotations.");
  const source = await readRetainedFile(projectFilePath, reference.uri, 8 * 1024 * 1024);
  if (path.extname(source.filePath).toLowerCase() === ".svg") {
    const svg = safeSvgRenderer(source.bytes);
    const rendered = svg.render();
    const bytes = Buffer.from(rendered.asPng());
    if (bytes.length > 8 * 1024 * 1024) throw new Error("The rendered image exceeds its byte limit.");
    return { ...source, width: rendered.width, height: rendered.height, dataUrl: `data:image/png;base64,${bytes.toString("base64")}` };
  }
  const dimensions = rasterDimensions(source.bytes);
  return { ...source, ...dimensions, dataUrl: `data:${dimensions.mimeType};base64,${source.bytes.toString("base64")}` };
}

async function annotationFont() {
  const filePath = path.join(process.env.SystemRoot ?? "C:\\Windows", "Fonts", "segoeui.ttf");
  const info = await lstat(filePath);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024) throw new Error("The local annotation font is unavailable.");
  return { filePath, sha256: hash(await readFile(filePath)) };
}

async function flatten(source: SourceImage, marks: ImageAnnotationMark[], font?: { filePath: string; sha256: string }): Promise<Buffer> {
  const { width: w, height: h } = source;
  const definitions = [`<image id="base" width="${w}" height="${h}" href="${source.dataUrl}"/>`];
  const drawn: string[] = ['<use href="#base"/>'];
  const redactions: string[] = [];
  const stroke = Math.max(2, Math.min(w, h) * 0.004);
  for (const [index, mark] of marks.entries()) {
    const x = mark.x * w, y = mark.y * h;
    if (mark.type === "text") {
      drawn.push(`<text x="${x}" y="${y}" dominant-baseline="hanging" font-family="Segoe UI" font-size="${mark.fontSize * h}" fill="${mark.color}">${escapeXml(mark.text)}</text>`);
    } else if (mark.type === "arrow") {
      const tx = mark.toX * w, ty = mark.toY * h, angle = Math.atan2(ty - y, tx - x);
      const size = stroke * 5, a = angle + Math.PI / 6, b = angle - Math.PI / 6;
      drawn.push(`<path d="M${x} ${y} L${tx} ${ty} M${tx - size * Math.cos(a)} ${ty - size * Math.sin(a)} L${tx} ${ty} L${tx - size * Math.cos(b)} ${ty - size * Math.sin(b)}" fill="none" stroke="${mark.color}" stroke-width="${stroke}" stroke-linecap="round"/>`);
    } else {
      const width = mark.width * w, height = mark.height * h;
      const rect = `x="${x}" y="${y}" width="${width}" height="${height}"`;
      if (mark.type === "solid-redact") {
        redactions.push(`<rect x="${Math.floor(x)}" y="${Math.floor(y)}" width="${Math.ceil(x + width) - Math.floor(x)}" height="${Math.ceil(y + height) - Math.floor(y)}" fill="#000000" shape-rendering="crispEdges"/>`);
      } else if (mark.type === "blur") {
        definitions.push(`<clipPath id="clip${index}"><rect ${rect}/></clipPath><filter id="blur${index}" filterUnits="userSpaceOnUse" ${rect}><feGaussianBlur stdDeviation="${Math.max(3, Math.min(w, h) * 0.015)}"/></filter>`);
        drawn.push(`<g clip-path="url(#clip${index})"><use href="#base" filter="url(#blur${index})"/></g>`);
      } else drawn.push(`<rect ${rect} fill="${mark.type === "highlight" ? mark.color : "none"}" fill-opacity="0.3" stroke="${mark.color}" stroke-width="${mark.type === "highlight" ? 0 : stroke}"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${definitions.join("")}</defs>${drawn.join("")}${redactions.join("")}</svg>`;
  const rendered = await renderAsync(svg, { font: { loadSystemFonts: false,
    ...(font ? { fontFiles: [font.filePath], defaultFontFamily: "Segoe UI" } : {}) } }, AbortSignal.timeout(10000));
  const bytes = Buffer.from(rendered.asPng());
  if (bytes.length > 8 * 1024 * 1024) throw new Error("The annotated rendering exceeds its byte limit.");
  return bytes;
}

async function writeRecord(filePath: string, record: AnnotationRecord) {
  const bytes = Buffer.from(JSON.stringify(recordSchema.parse(record)), "utf8");
  if (bytes.length > 256 * 1024) throw new Error("The annotation record exceeds its byte limit.");
  const recordUri = `references/${randomUUID()}.annotations.json`;
  await writeDerived(filePath, recordUri, bytes);
  return { recordUri, recordSha256: hash(bytes), recordByteLength: bytes.length };
}

async function readRecord(projectFilePath: string, reference: DemoReference, binding: ImageAnnotationBinding) {
  const file = await readRetainedFile(projectFilePath, binding.recordUri, 256 * 1024);
  if (file.sha256 !== binding.recordSha256 || file.byteLength !== binding.recordByteLength) throw new Error("The annotation record changed.");
  const record = recordSchema.parse(JSON.parse(file.bytes.toString("utf8")));
  if (record.referenceId !== reference.id || record.revisionId !== binding.revisionId ||
      record.sourceSha256 !== binding.sourceSha256 || record.sourceByteLength !== binding.sourceByteLength ||
      record.sourceProjectVersion !== binding.sourceProjectVersion || record.renderedSha256 !== binding.renderedSha256) {
    throw new Error("The annotation record does not match this image.");
  }
  return record;
}

async function writeDerived(projectFilePath: string, uri: string, bytes: Buffer) {
  const root = path.join(await realpath(path.dirname(projectFilePath)), "references");
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink() || path.relative(root, await realpath(root)) !== "") {
    throw new Error("The retained resource folder changed. No annotation was written.");
  }
  const file = path.join(root, uri.slice("references/".length));
  await writeFile(file, bytes, { flag: "wx" });
  const retained = await readRetainedFile(projectFilePath, uri, Math.max(bytes.length, 1));
  if (retained.sha256 !== hash(bytes)) throw new Error("The staged annotation changed. Its files were kept for recovery.");
}

function preview(referenceId: string, projectVersion: string, sourceSha256: string, bytes: Buffer, reviewed: boolean): ResourcePreview {
  return { referenceId, projectVersion, sourceSha256, mode: "image", mimeType: "image/png",
    dataUrl: `data:image/png;base64,${bytes.toString("base64")}`,
    notice: reviewed ? "This is the reviewed outgoing image. The original and editable marks are not sent."
      : "Review this exact outgoing image before Send. For secrets, use solid redaction. Blur is not secure redaction." };
}
function hash(bytes: Buffer) { return createHash("sha256").update(bytes).digest("hex"); }
function escapeXml(text: string) { return text.replace(/[<>&"']/g, (value) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[value]!); }
