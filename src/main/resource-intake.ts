import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants, createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isProjectReferencePath } from "../shared/validation.js";
import { assertDocumentFile, readDocument, assertMediaFile, readMedia } from "./safe-media.js";

export type ResourceIntakeInput =
  | { type: "file"; path: string }
  | { type: "image"; bytes: Buffer; mimeType?: "image/png" | "image/jpeg" | "image/webp" }
  | { type: "url"; value: string };

export type ResourceIntakeSuccess =
  | {
      inputIndex: number;
      type: "file";
      kind: "screenshot" | "walkthroughVideo";
      uri: string;
      displayName: string;
      content:
        | { status: "not-supplied"; reason: "model supply is outside intake" }
        | { status: "unsupported"; reason: "video representation is not verified" };
    }
  | {
      inputIndex: number;
      type: "file";
      kind: "document";
      uri: string;
      displayName: string;
      byteLength: number;
      sha256: string;
      formatStatus: "not-inspected";
      content: { status: "unsupported"; reason: "DOCX input is not verified for the selected model" }
        | { status: "not-supplied"; reason: "model supply is outside intake" };
    }
  | {
      inputIndex: number;
      type: "url";
      kind: "link";
      uri: string;
      content: { status: "url-only"; value: string };
    };

export interface ResourceIntakeFailure {
  inputIndex: number;
  type: ResourceIntakeInput["type"];
  displayName?: string;
  message: string;
}

export interface ResourceIntakeResult {
  successes: ResourceIntakeSuccess[];
  failures: ResourceIntakeFailure[];
}

export async function intakeResources(
  projectDirectory: string,
  inputs: readonly ResourceIntakeInput[]
): Promise<ResourceIntakeResult> {
  const result: ResourceIntakeResult = { successes: [], failures: [] };
  for (const [inputIndex, input] of inputs.entries()) {
    try {
      result.successes.push(input.type === "image" ? await intakeImage(projectDirectory, input.bytes, inputIndex, input.mimeType) : input.type === "file"
        ? await intakeFile(projectDirectory, input, inputIndex)
        : intakeUrl(input, inputIndex));
    } catch (error) {
      result.failures.push({
        inputIndex,
        type: input.type,
        ...(input.type === "file" ? { displayName: path.basename(input.path) } : {}),
        message: error instanceof Error ? error.message : "The resource could not be imported."
      });
    }
  }
  return result;
}

async function intakeImage(projectDirectory: string, bytes: Buffer, inputIndex: number,
  mimeType: "image/png" | "image/jpeg" | "image/webp" = "image/png"): Promise<ResourceIntakeSuccess> {
  const directory = await ensureReferencesDirectory(projectDirectory);
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : "png";
  const destination = path.join(directory, `${randomUUID()}.${extension}`);
  try {
    await writeFile(destination, bytes, { flag: "wx" });
    await assertMediaFile(destination, "screenshot");
  } catch (error) {
    await rm(destination, { force: true }).catch(() => undefined);
    throw error;
  }
  return { inputIndex, type: "file", kind: "screenshot",
    uri: `references/${path.basename(destination)}`, displayName: "Clipboard image",
    content: { status: "not-supplied", reason: "model supply is outside intake" } };
}

function intakeUrl(input: Extract<ResourceIntakeInput, { type: "url" }>, inputIndex: number): ResourceIntakeSuccess {
  const value = input.value.trim();
  let url: URL;
  if (!value || /[\u0000-\u0020\u007f]/.test(value)) {
    throw new Error("Enter an absolute HTTP or HTTPS URL.");
  }
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter an absolute HTTP or HTTPS URL.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !/^https?:\/\//i.test(value)) {
    throw new Error("Enter an absolute HTTP or HTTPS URL.");
  }
  return {
    inputIndex,
    type: "url",
    kind: "link",
    uri: value,
    content: { status: "url-only", value }
  };
}

async function intakeFile(
  projectDirectory: string,
  input: Extract<ResourceIntakeInput, { type: "file" }>,
  inputIndex: number
): Promise<ResourceIntakeSuccess> {
  const fileExtension = path.extname(input.path).toLowerCase();
  if (fileExtension === ".doc") {
    throw new Error("Word .doc files are not supported. Use a .docx file.");
  }
  if ([".docx", ".md", ".markdown", ".txt"].includes(fileExtension)) {
    await assertDocumentFile(input.path);
    const sourceDigest = await digestFile(input.path);
    const retained = await retainSourceFile(projectDirectory, input.path, fileExtension);
    try {
      await readDocument(retained.destination);
      const { byteLength, sha256 } = await digestFile(retained.destination);
      if (sourceDigest.byteLength !== byteLength || sourceDigest.sha256 !== sha256) {
        throw new Error("The document changed while it was copied. Add it again.");
      }
      return {
        inputIndex,
        type: "file",
        kind: "document",
        uri: retained.uri,
        displayName: path.basename(input.path),
        byteLength,
        sha256,
        formatStatus: "not-inspected",
        content: fileExtension === ".docx"
          ? { status: "unsupported", reason: "DOCX input is not verified for the selected model" }
          : { status: "not-supplied", reason: "model supply is outside intake" }
      };
    } catch (error) {
      await rm(retained.destination, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  const kind = [".png", ".jpg", ".jpeg", ".webp", ".svg"].includes(fileExtension)
    ? "screenshot"
    : [".mp4", ".webm"].includes(fileExtension)
      ? "walkthroughVideo"
      : undefined;
  if (!kind) {
    throw new Error(`This file type is not supported: ${fileExtension || "unknown"}.`);
  }

  await assertMediaFile(input.path, kind);
  if (fileExtension === ".svg") {
    await readMedia(input.path, kind);
  }
  const { destination, uri } = await retainSourceFile(projectDirectory, input.path, fileExtension);
  try {
    await assertMediaFile(destination, kind);
    if (fileExtension === ".svg") {
      await readMedia(destination, kind);
    }
  } catch (error) {
    await rm(destination, { force: true }).catch(() => undefined);
    throw error;
  }

  return {
    inputIndex,
    type: "file",
    kind,
    uri,
    displayName: path.basename(input.path),
    content: kind === "walkthroughVideo"
      ? { status: "unsupported", reason: "video representation is not verified" }
      : { status: "not-supplied", reason: "model supply is outside intake" }
  };
}

async function retainSourceFile(
  projectDirectory: string,
  sourcePath: string,
  fileExtension: string
): Promise<{ destination: string; uri: string }> {
  const sourceInfo = await lstat(sourcePath);
  if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) {
    throw new Error("Selected files must be regular files, not links.");
  }
  const referencesDirectory = await ensureReferencesDirectory(projectDirectory);
  const destination = path.join(referencesDirectory, `${randomUUID()}${fileExtension}`);
  const uri = `references/${path.basename(destination)}`;
  if (!isProjectReferencePath(uri)) {
    throw new Error("The copied file path is not safe for this project.");
  }

  try {
    await copyFile(sourcePath, destination, fsConstants.COPYFILE_EXCL);
  } catch (error) {
    if (errorCode(error) !== "EEXIST") {
      await rm(destination, { force: true }).catch(() => undefined);
    }
    throw new Error("Could not copy the selected file into the project.");
  }
  return { destination, uri };
}

async function digestFile(filePath: string): Promise<{ byteLength: number; sha256: string }> {
  const hash = createHash("sha256");
  let byteLength = 0;
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
    byteLength += chunk.length;
  }
  return { byteLength, sha256: hash.digest("hex") };
}

async function ensureReferencesDirectory(projectDirectory: string): Promise<string> {
  const canonicalProject = await realpath(projectDirectory);
  const projectInfo = await lstat(canonicalProject);
  if (!projectInfo.isDirectory() || projectInfo.isSymbolicLink()) {
    throw new Error("The project path must be a regular folder.");
  }

  const referencesDirectory = path.join(canonicalProject, "references");
  try {
    await mkdir(referencesDirectory);
  } catch (error) {
    if (errorCode(error) !== "EEXIST") {
      throw new Error("Could not create the project references folder.");
    }
  }

  const referencesInfo = await lstat(referencesDirectory);
  if (!referencesInfo.isDirectory() || referencesInfo.isSymbolicLink()) {
    throw new Error("The project references path must be a regular folder.");
  }
  const canonicalReferences = await realpath(referencesDirectory);
  if (
    path.dirname(canonicalReferences) !== canonicalProject ||
    path.basename(canonicalReferences).toLowerCase() !== "references"
  ) {
    throw new Error("The project references folder resolves outside the project.");
  }
  return canonicalReferences;
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : undefined;
}
