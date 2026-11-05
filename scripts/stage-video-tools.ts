import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { runVideoProcess, type VideoToolManifest } from "../src/main/video-context.js";

async function main() {
  const [sourceDirectory, destinationDirectory] = process.argv.slice(2);
  if (!sourceDirectory || !destinationDirectory || !path.isAbsolute(sourceDirectory) || !path.isAbsolute(destinationDirectory)) {
    throw new Error("Provide explicit absolute source and staging directories. Nothing is downloaded or discovered on PATH.");
  }
  await mkdir(destinationDirectory, { recursive: false });
  const files: VideoToolManifest["files"] = [];
  for (const name of ["ffmpeg.exe", "ffprobe.exe"] as const) {
    const source = path.join(sourceDirectory, name);
    const bytes = await readFile(source);
    const version = (await runVideoProcess(source, ["-version"], {
      maxBytes: 16384, timeoutMs: 10000, checkCancelled: () => {}
    })).toString("utf8").split(/\r?\n/)[0]!;
    await copyFile(source, path.join(destinationDirectory, name));
    files.push({ name, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, version });
  }
  const license = await runVideoProcess(path.join(sourceDirectory, "ffmpeg.exe"), ["-L"], {
    maxBytes: 32768, timeoutMs: 10000, checkCancelled: () => {}
  });
  await writeFile(path.join(destinationDirectory, "LICENSE-output.txt"), license);
  const manifest: VideoToolManifest = { schemaVersion: 1, distributionApproved: false,
    provenance: `Explicit existing local installation: ${sourceDirectory}`,
    license: "Build-specific terms in LICENSE-output.txt. Distribution/source-compliance review required; local evaluation only.", files };
  await writeFile(path.join(destinationDirectory, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(JSON.stringify({ destinationDirectory, manifest, totalBytes: files.reduce((total, file) => total + file.byteLength, 0) }, null, 2));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
