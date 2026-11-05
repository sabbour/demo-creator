import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import type { DemoProject } from "../shared/model.js";
import { assertDocumentFile, assertMediaFile } from "./safe-media.js";

export interface ProjectReferenceFile {
  uri: string;
  kind: "screenshot" | "walkthroughVideo" | "document" | "annotation-record";
  sha256?: string | undefined;
  byteLength?: number | undefined;
  mimeType?: string | undefined;
}

export function projectReferenceFiles(project: DemoProject): ProjectReferenceFile[] {
  return project.references.flatMap((reference): ProjectReferenceFile[] => {
    const files: ProjectReferenceFile[] = [];
    if (reference.kind === "screenshot" || reference.kind === "walkthroughVideo" || reference.kind === "document") {
      files.push({ uri: reference.uri, kind: reference.kind,
        ...(reference.kind === "document" ? { sha256: reference.sha256, byteLength: reference.byteLength } : {}) });
    }
    const thumbnail = reference.preview?.thumbnail;
    if (thumbnail) files.push({ ...thumbnail, kind: "screenshot" });
    const annotations = reference.annotations;
    if (annotations) {
      files.push({
        uri: annotations.recordUri, kind: "annotation-record",
        sha256: annotations.recordSha256, byteLength: annotations.recordByteLength
      }, {
        uri: annotations.renderedUri, kind: "screenshot",
        sha256: annotations.renderedSha256, byteLength: annotations.renderedByteLength
      });
    }
    return files;
  });
}

export async function assertProjectReferenceFile(filePath: string, file: ProjectReferenceFile): Promise<void> {
  if (file.mimeType !== undefined) {
    const expectedMime = file.uri.endsWith(".png") ? "image/png" :
      file.uri.endsWith(".jpg") ? "image/jpeg" : file.uri.endsWith(".webp") ? "image/webp" : undefined;
    if (expectedMime !== file.mimeType) throw new Error("The retained thumbnail type does not match its file path.");
  }
  if (file.kind === "annotation-record") {
    const info = await lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 256 * 1024) {
      throw new Error("An annotation record must be a regular file of no more than 256 KiB.");
    }
  } else if (file.kind === "document") await assertDocumentFile(filePath);
  else await assertMediaFile(filePath, file.kind);
  if (file.sha256 !== undefined || file.byteLength !== undefined) {
    const mismatch = `${file.kind === "document" ? "Document" : "Reference"} "${file.uri}" does not match its saved byte length and SHA-256.`;
    const info = await lstat(filePath);
    if (info.size !== file.byteLength) {
      throw new Error(mismatch);
    }
    const bytes = await readFile(filePath);
    if (bytes.length !== file.byteLength || createHash("sha256").update(bytes).digest("hex") !== file.sha256) {
      throw new Error(mismatch);
    }
  }
}
