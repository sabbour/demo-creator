import path from "node:path";
import type { ResourcePreview } from "../shared/reference-preview.js";
import type { ProjectStore } from "./project-store.js";
import type { VideoToolsStore } from "./video-tools-store.js";
import { assertMediaFile, decodeResourceText, renderSafeSvg } from "./safe-media.js";
import { readRetainedFile } from "./retained-resource-files.js";
import { parseVideoMetadata, runVideoProcess, videoLimits, type VideoRunner } from "./video-context.js";
import { readAnnotatedImage } from "./image-annotations.js";
import { rasterDimensions } from "./raster-image.js";

export class ResourcePreviewService {
  private readonly generations = new Map<string, symbol>();
  constructor(
    private readonly store: ProjectStore,
    private readonly tools: Pick<VideoToolsStore, "requireReady">,
    private readonly run: VideoRunner = runVideoProcess
  ) {}

  async get(referenceId: string, expectedVersion: string): Promise<ResourcePreview> {
    const context = this.store.getOpenProjectContext();
    if (context.version !== expectedVersion) throw new Error("The project changed. Refresh the resource preview.");
    await this.store.assertCurrentVersion(expectedVersion);
    const reference = context.project.references.find((item) => item.id === referenceId);
    if (!reference) throw new Error("The reference no longer exists.");
    const generation = Symbol(referenceId);
    this.generations.set(referenceId, generation);
    const result: ResourcePreview = { referenceId, projectVersion: expectedVersion, mode: "icon",
      ...(reference.preview ? { link: structuredClone(reference.preview) } : {}) };
    const check = () => {
      const current = this.store.getOpenProjectContext();
      if (generation !== this.generations.get(referenceId) || current.filePath !== context.filePath ||
          current.version !== expectedVersion) {
        throw new Error("The resource preview is no longer current.");
      }
    };
    try {
      check();
      if (reference.kind === "screenshot") {
        const source = await readRetainedFile(context.filePath, reference.uri, 8 * 1024 * 1024);
        result.sourceSha256 = source.sha256;
        if (reference.annotations) {
          const rendered = await readAnnotatedImage(context.filePath, reference, false);
          result.mode = "image";
          result.mimeType = "image/png";
          result.dataUrl = `data:image/png;base64,${rendered.bytes.toString("base64")}`;
          result.notice = rendered.reviewed
            ? "This is the reviewed outgoing image. The original and editable marks are not sent."
            : "Review this exact outgoing image before Send.";
        } else {
          await assertMediaFile(source.filePath, "screenshot");
          const extension = path.extname(source.filePath).toLowerCase();
          const bytes = extension === ".svg" ? renderSafeSvg(source.bytes) : source.bytes;
          rasterDimensions(bytes);
          if (bytes.length > 8 * 1024 * 1024) throw new Error("The image preview exceeds its byte limit.");
          const mimeType = extension === ".jpg" || extension === ".jpeg" ? "image/jpeg" : extension === ".webp" ? "image/webp" : "image/png";
          result.mode = "image"; result.mimeType = mimeType;
          result.dataUrl = `data:${mimeType};base64,${bytes.toString("base64")}`;
        }
      } else if (reference.kind === "document") {
        const extension = path.extname(reference.uri).toLowerCase();
        if (extension === ".docx") {
          result.notice = "DOCX files are available as metadata only.";
        } else if ([".md", ".markdown", ".txt"].includes(extension)) {
          const retained = await readRetainedFile(context.filePath, reference.uri,
            reference.byteLength ?? Number.MAX_SAFE_INTEGER);
          if ((reference.sha256 && retained.sha256 !== reference.sha256) ||
              (reference.byteLength !== undefined && retained.byteLength !== reference.byteLength)) {
            throw new Error("The retained document changed. Import it again.");
          }
          result.mode = "document-text";
          result.text = decodeResourceText(retained.bytes);
        } else {
          throw new Error("This document format cannot be previewed.");
        }
      } else if (reference.kind === "walkthroughVideo") {
        const source = await readRetainedFile(context.filePath, reference.uri, videoLimits.sourceBytes);
        await assertMediaFile(source.filePath, "walkthroughVideo");
        const tools = await this.tools.requireReady();
        try {
          await tools.guard.check();
          const options = { timeoutMs: videoLimits.subprocessMs, maxBytes: 1024 * 1024, checkCancelled: check };
          const metadata = await this.run(path.join(tools.directory, "ffprobe.exe"), [
            "-v", "error", "-protocol_whitelist", "file,pipe", "-show_format", "-show_streams", "-of", "json", source.filePath
          ], options);
          await tools.guard.check();
          parseVideoMetadata(metadata);
          const bytes = await this.run(path.join(tools.directory, "ffmpeg.exe"), [
            "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1", "-filter_threads", "1",
            "-max_alloc", "67108864", "-protocol_whitelist", "file,pipe", "-i", source.filePath,
            "-map", "0:v:0", "-an", "-frames:v", "1", "-vf", "scale=640:360:force_original_aspect_ratio=decrease",
            "-c:v", "png", "-f", "image2pipe", "pipe:1"
          ], options);
          await tools.guard.check();
          if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
            throw new Error("The video poster is not a valid PNG.");
          }
          const current = await readRetainedFile(context.filePath, reference.uri, videoLimits.sourceBytes);
          if (current.sha256 !== source.sha256) throw new Error("The video changed while its poster was created.");
          result.mode = "video-poster"; result.mimeType = "image/png";
          result.dataUrl = `data:image/png;base64,${bytes.toString("base64")}`;
          result.sourceSha256 = source.sha256;
          result.notice = "Local first-frame poster only. This is not a video analysis.";
        } finally {
          await tools.guard.close();
        }
      } else if (reference.preview?.thumbnail) {
        const thumbnail = reference.preview.thumbnail;
        const retained = await readRetainedFile(context.filePath, thumbnail.uri, 8 * 1024 * 1024);
        if (retained.sha256 !== thumbnail.sha256 || retained.byteLength !== thumbnail.byteLength) throw new Error("The retained preview image changed.");
        await assertMediaFile(retained.filePath, "screenshot");
        rasterDimensions(retained.bytes);
        result.mode = "link-thumbnail"; result.mimeType = thumbnail.mimeType;
        result.dataUrl = `data:${thumbnail.mimeType};base64,${retained.bytes.toString("base64")}`;
      }
      check();
      await this.store.assertCurrentVersion(expectedVersion);
      check();
      return result;
    } catch (error) {
      check();
      return { referenceId, projectVersion: expectedVersion, mode: "icon",
        ...(reference.preview ? { link: structuredClone(reference.preview) } : {}),
        notice: error instanceof Error ? error.message : "The resource preview is unavailable." };
    } finally {
      if (this.generations.get(referenceId) === generation) this.generations.delete(referenceId);
    }
  }
}
