import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";

const artifactSchema = z.strictObject({
  path: z.enum([
    "dist/main/pack-build-worker.js",
    "node_modules/@esbuild/win32-x64/esbuild.exe",
  ]),
  byteLength: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

const manifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  compilerVersion: z.string().min(1).max(64),
  artifacts: z.array(artifactSchema).length(2),
});

export async function verifyPackBuildWorkerArtifacts(root: string): Promise<void> {
  const manifestPath = join(resolve(root), "dist", "main", "pack-build-worker.manifest.json");
  const manifest = manifestSchema.parse(JSON.parse(await readFile(manifestPath, "utf8")));
  const paths = new Set(manifest.artifacts.map((artifact) => artifact.path));
  if (paths.size !== 2 ||
      !paths.has("dist/main/pack-build-worker.js") ||
      !paths.has("node_modules/@esbuild/win32-x64/esbuild.exe")) {
    throw new Error("The Pack build worker artifact manifest is incomplete.");
  }
  const compiler = JSON.parse(await readFile(join(root, "node_modules", "esbuild", "package.json"), "utf8"));
  if (compiler.version !== manifest.compilerVersion || compiler.version !== "0.28.2") {
    throw new Error("The Pack compiler version does not match the worker manifest.");
  }
  for (const artifact of manifest.artifacts) {
    const bytes = await readFile(join(root, ...artifact.path.split("/")));
    if (bytes.byteLength !== artifact.byteLength ||
        createHash("sha256").update(bytes).digest("hex") !== artifact.sha256) {
      throw new Error(`The Pack build worker artifact failed integrity validation: ${artifact.path}`);
    }
  }
}
