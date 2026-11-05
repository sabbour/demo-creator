import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { isProjectReferencePath } from "../shared/validation.js";

export async function readRetainedFile(projectFilePath: string, uri: string, maxBytes: number) {
  if (!isProjectReferencePath(uri)) throw new Error("The retained resource path is not safe.");
  const projectDirectory = await realpath(path.dirname(projectFilePath));
  const parts = uri.split("/");
  let directory = projectDirectory;
  for (const part of parts.slice(0, -1)) {
    directory = path.join(directory, part);
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || path.relative(projectDirectory, await realpath(directory)) !==
        path.relative(projectDirectory, directory)) throw new Error("The retained resource folder changed.");
  }
  const filePath = path.join(directory, parts.at(-1)!);
  const before = await lstat(filePath);
  if (!before.isFile() || before.isSymbolicLink() || before.size <= 0 || before.size > maxBytes) {
    throw new Error("The retained resource is missing, redirected, or exceeds its byte limit.");
  }
  const handle = await open(filePath, "r");
  let bytes: Buffer;
  try {
    const opened = await handle.stat();
    if (opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size) throw new Error("The retained resource changed.");
    const buffer = Buffer.alloc(before.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = await handle.read(buffer, length, buffer.length - length, null);
      if (!read.bytesRead) break;
      length += read.bytesRead;
    }
    const after = await handle.stat();
    if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
      throw new Error("The retained resource changed while it was read.");
    }
    bytes = buffer.subarray(0, length);
  } finally { await handle.close(); }
  const current = await lstat(filePath);
  if (current.isSymbolicLink() || current.ino !== before.ino || current.dev !== before.dev ||
      path.relative(projectDirectory, await realpath(filePath)) !== path.relative(projectDirectory, filePath)) {
    throw new Error("The retained resource path changed.");
  }
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, filePath };
}
