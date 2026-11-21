import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";

const runtimePrefix = "dist/main/pack-runtime/";
const runtimeEntries = ["react.js", "client.js", "jsx.js", "jsxdev.js", "fluent.js"];
const fixedPaths = [
  "dist/main/pack-build-worker.js",
  "dist/main/package.json",
  "node_modules/@esbuild/win32-x64/esbuild.exe",
  "node_modules/@resvg/resvg-js/package.json",
  "node_modules/@resvg/resvg-js/index.js",
  "node_modules/@resvg/resvg-js/js-binding.js",
  "node_modules/@resvg/resvg-js-win32-x64-msvc/package.json",
  "node_modules/@resvg/resvg-js-win32-x64-msvc/resvgjs.win32-x64-msvc.node",
];
const artifactSchema = z.strictObject({
  path: z.string().refine((value) => fixedPaths.includes(value) ||
    value.startsWith("node_modules/@resvg/resvg-js/") ||
    value.startsWith("node_modules/@resvg/resvg-js-win32-x64-msvc/") ||
    (value.startsWith(runtimePrefix) &&
      (runtimeEntries.includes(value.slice(runtimePrefix.length)) ||
        /^chunk-[A-Z0-9]+\.js$/.test(value.slice(runtimePrefix.length))))),
  byteLength: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

const manifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  compilerVersion: z.string().min(1).max(64),
  artifacts: z.array(artifactSchema).min(8).max(128),
});

async function loadPackBuildRuntime(root: string) {
  const manifestPath = join(resolve(root), "dist", "main", "pack-build-worker.manifest.json");
  const manifest = manifestSchema.parse(JSON.parse(await readFile(manifestPath, "utf8")));
  if (manifest.compilerVersion !== "0.28.2") {
    throw new Error("The Pack compiler version does not match the worker manifest.");
  }
  const paths = new Set(manifest.artifacts.map((artifact) => artifact.path));
  if (paths.size !== manifest.artifacts.length ||
      [...fixedPaths, ...runtimeEntries.map((name) => runtimePrefix + name)].some((item) => !paths.has(item))) {
    throw new Error("The Pack build worker artifact manifest is incomplete.");
  }
  const runtime = new Map<string, Uint8Array>();
  for (const artifact of manifest.artifacts.filter((item) => item.path.startsWith(runtimePrefix))) {
    const bytes = await readFile(join(root, ...artifact.path.split("/")));
    if (bytes.byteLength !== artifact.byteLength ||
        createHash("sha256").update(bytes).digest("hex") !== artifact.sha256) {
      throw new Error(`The Pack build worker artifact failed integrity validation: ${artifact.path}`);
    }
    runtime.set(artifact.path.slice(runtimePrefix.length), bytes);
  }
  return { runtime, manifest };
}

export async function readPackBuildRuntime(root: string): Promise<Map<string, Uint8Array>> {
  return (await loadPackBuildRuntime(root)).runtime;
}

export async function verifyPackBuildWorkerArtifacts(root: string): Promise<void> {
  const { manifest } = await loadPackBuildRuntime(root);
  const compiler = JSON.parse(await readFile(join(root, "node_modules", "esbuild", "package.json"), "utf8"));
  if (compiler.version !== manifest.compilerVersion || compiler.version !== "0.28.2") {
    throw new Error("The Pack compiler version does not match the worker manifest.");
  }
  for (const artifact of manifest.artifacts.filter((item) => !item.path.startsWith(runtimePrefix))) {
    const bytes = await readFile(join(root, ...artifact.path.split("/")));
    if (bytes.byteLength !== artifact.byteLength ||
        createHash("sha256").update(bytes).digest("hex") !== artifact.sha256) {
      throw new Error(`The Pack build worker artifact failed integrity validation: ${artifact.path}`);
    }
  }
}
