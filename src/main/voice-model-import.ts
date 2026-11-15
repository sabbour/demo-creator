import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { open, type Entry, type ZipFile } from "yauzl";
import { foundryDictationModel } from "../shared/voice.js";

const variant = `${foundryDictationModel}-generic-cpu`;
const maxPackageBytes = 2 * 1024 * 1024 * 1024;
const maxEntries = 4096;

interface Descriptor {
  digest?: string;
  annotations?: Record<string, string>;
}

interface PreparedModel {
  version: number;
  directory: string;
}

export async function importVoiceModel(source: string, cache: string, signal: AbortSignal): Promise<number> {
  checkCancelled(signal);
  const sourceInfo = await lstat(source);
  if (sourceInfo.isSymbolicLink() || (!sourceInfo.isDirectory() && !sourceInfo.isFile())) {
    throw new Error("Choose a local model ZIP file or folder.");
  }
  await mkdir(cache, { recursive: true });
  const work = path.join(cache, `.dictation-import-${randomUUID()}`);
  await mkdir(work);
  try {
    let root = source;
    if (sourceInfo.isFile()) {
      if (path.extname(source).toLowerCase() !== ".zip") throw new Error("Choose a ZIP file or folder.");
      root = path.join(work, "archive");
      await extractZip(source, root, signal);
    }
    const nested = (await findNamedFiles(root, "Package.zip", signal))[0];
    if (nested) {
      root = path.join(work, "package");
      await extractZip(nested, root, signal);
    }
    const indexes = await findNamedFiles(root, "index.json", signal);
    let prepared: PreparedModel | undefined;
    for (const index of indexes) {
      if (await stat(path.join(path.dirname(index), "oci-layout")).then((value) => value.isFile(), () => false)) {
        prepared = await materializeOci(index, work, signal);
        break;
      }
    }
    prepared ??= await findPrepared(root, signal);
    await validateModel(prepared.directory, prepared.version);
    await installPrepared(prepared, cache, signal);
    return prepared.version;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function extractZip(source: string, destination: string, signal: AbortSignal): Promise<void> {
  if ((await stat(source)).size > maxPackageBytes) throw new Error("The model package is too large.");
  await mkdir(destination, { recursive: true });
  const zip = await new Promise<ZipFile>((resolve, reject) => {
    open(source, { lazyEntries: true, autoClose: false, strictFileNames: true }, (error, value) =>
      error || !value ? reject(error ?? new Error("Could not open the model ZIP.")) : resolve(value));
  });
  let count = 0;
  let total = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let active: Promise<void> | null = null;
      const finish = (error?: unknown) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        error ? reject(error) : resolve();
      };
      const onAbort = () => {
        const cancelled = new Error("Model installation cancelled.");
        if (active) void active.then(() => finish(cancelled), () => finish(cancelled));
        else finish(cancelled);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      zip.once("error", finish);
      zip.once("end", () => finish());
      zip.on("entry", (entry: Entry) => {
        const task = (async () => {
          checkCancelled(signal);
          if (++count > maxEntries || !Number.isSafeInteger(entry.uncompressedSize) ||
              (total += entry.uncompressedSize) > maxPackageBytes) {
            throw new Error("The model package is too large.");
          }
          const segments = safeSegments(entry.fileName.replace(/\/$/, ""));
          if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) {
            throw new Error("The model package contains a symbolic link.");
          }
          const target = path.join(destination, ...segments);
          if (entry.fileName.endsWith("/")) {
            await mkdir(target, { recursive: true });
          } else {
            await mkdir(path.dirname(target), { recursive: true });
            const input = await new Promise<NodeJS.ReadableStream>((openResolve, openReject) => {
              zip.openReadStream(entry, (error, value) =>
                error || !value ? openReject(error ?? new Error("Could not read the model ZIP.")) : openResolve(value));
            });
            await pipeline(input, createWriteStream(target, { flags: "wx" }), { signal });
          }
          checkCancelled(signal);
        })();
        active = task;
        void task.then(() => {
          active = null;
          if (!settled && !signal.aborted) zip.readEntry();
        }, (error) => {
          active = null;
          finish(error);
        });
      });
      if (signal.aborted) onAbort();
      else zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

async function findNamedFiles(root: string, name: string, signal: AbortSignal): Promise<string[]> {
  const matches: string[] = [];
  const pending = [root];
  let count = 0;
  while (pending.length) {
    checkCancelled(signal);
    const directory = pending.pop()!;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (++count > maxEntries) throw new Error("The model package has too many files.");
      const item = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error("The model package contains a symbolic link.");
      if (entry.isDirectory()) pending.push(item);
      else if (entry.isFile() && entry.name === name) matches.push(item);
      else if (!entry.isFile()) throw new Error("The model package contains an unsupported file.");
    }
  }
  return matches.sort();
}

async function materializeOci(indexFile: string, work: string, signal: AbortSignal): Promise<PreparedModel> {
  const root = path.dirname(indexFile);
  const index = await readJson(indexFile) as { manifests?: Descriptor[] };
  for (const descriptor of index.manifests ?? []) {
    const manifestBytes = await verifiedBlob(root, descriptor.digest, signal);
    const manifest = JSON.parse(manifestBytes.toString("utf8")) as { layers?: Descriptor[] };
    const layers = (manifest.layers ?? []).filter((layer) => layer.annotations?.["org.opencontainers.image.title"]);
    if (!layers.length) continue;
    let version = 0;
    const output = path.join(work, "materialized");
    for (const layer of layers) {
      checkCancelled(signal);
      const title = layer.annotations!["org.opencontainers.image.title"]!;
      const match = /^v([1-9]\d*)\/(.+)$/.exec(title);
      if (!match) throw new Error("The model package has an invalid file path.");
      const layerVersion = Number(match[1]);
      if (!Number.isSafeInteger(layerVersion) || (version && version !== layerVersion)) {
        throw new Error("The model package contains different model versions.");
      }
      version = layerVersion;
      const target = path.join(output, `v${version}`, ...safeSegments(match[2]!));
      await mkdir(path.dirname(target), { recursive: true });
      const blob = resolveBlob(root, layer.digest);
      await copyFile(blob.path, target, signal, blob.hash);
    }
    if (version) return { version, directory: path.join(output, `v${version}`) };
  }
  throw new Error("The package does not contain a dictation model.");
}

function resolveBlob(root: string, digest: string | undefined): { path: string; hash: string } {
  const match = /^sha256:([a-fA-F0-9]{64})$/.exec(digest ?? "");
  if (!match) throw new Error("The model package has an invalid checksum.");
  const hash = match[1]!.toLowerCase();
  return { path: path.join(root, "blobs", "sha256", hash), hash };
}

async function verifiedBlob(root: string, digest: string | undefined, signal: AbortSignal): Promise<Buffer> {
  const blob = resolveBlob(root, digest);
  checkCancelled(signal);
  const info = await lstat(blob.path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 4 * 1024 * 1024) {
    throw new Error("The model package has an invalid manifest.");
  }
  const bytes = await readFile(blob.path, { signal });
  if (createHash("sha256").update(bytes).digest("hex") !== blob.hash) {
    throw new Error("The model package checksum does not match.");
  }
  return bytes;
}

async function findPrepared(root: string, signal: AbortSignal): Promise<PreparedModel> {
  const metadata = (await findNamedFiles(root, "inference_model.json", signal))[0];
  if (metadata) {
    const data = await readJson(metadata) as { Name?: string };
    const version = parseModelVersion(data.Name);
    if (!version || path.basename(path.dirname(metadata)) !== `v${version}`) {
      throw new Error("The selected folder is not the Nemotron CPU model.");
    }
    return { version, directory: path.dirname(metadata) };
  }
  const config = (await findNamedFiles(root, "genai_config.json", signal))[0];
  const match = config && /^v([1-9]\d*)$/.exec(path.basename(path.dirname(config)));
  if (!config || !match || !Number.isSafeInteger(Number(match[1]))) {
    throw new Error("The model files need a version folder, such as v3.");
  }
  return { version: Number(match[1]), directory: path.dirname(config) };
}

async function validateModel(directory: string, version: number): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  if (!entries.some((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".onnx"))) {
    throw new Error("The model package is missing its ONNX files.");
  }
  try {
    await readJson(path.join(directory, "genai_config.json"));
  } catch {
    throw new Error("The model package has a missing or invalid genai_config.json.");
  }
  const metadata = path.join(directory, "inference_model.json");
  if (await stat(metadata).then(() => true, () => false)) {
    const info = await readJson(metadata) as { Name?: string };
    const namedVersion = parseModelVersion(info.Name);
    if (namedVersion !== undefined && namedVersion !== version) {
      throw new Error("The model package identifies a different version.");
    }
  }
}

function parseModelVersion(name: string | undefined): number | undefined {
  if (!name) return undefined;
  const prefix = `${variant}:`;
  if (!name.startsWith(prefix) || !/^[1-9]\d*$/.test(name.slice(prefix.length))) {
    throw new Error("The selected package is not the Nemotron CPU model.");
  }
  const version = Number(name.slice(prefix.length));
  if (!Number.isSafeInteger(version)) throw new Error("The model version is invalid.");
  return version;
}

async function installPrepared(model: PreparedModel, cache: string, signal: AbortSignal): Promise<void> {
  const publisher = path.join(cache, "Microsoft");
  await mkdir(publisher, { recursive: true });
  const name = `${variant}-${model.version}`;
  const target = path.join(publisher, name);
  const staged = path.join(publisher, `.${name}.staged-${randomUUID()}`);
  const stagedVersion = path.join(staged, `v${model.version}`);
  try {
    if (await hasReusableModel(target, model.version)) return;
    await copyDirectory(model.directory, stagedVersion, signal);
    await writeFile(path.join(stagedVersion, "inference_model.json"), JSON.stringify({
      Name: `${variant}:${model.version}`, PromptTemplate: null
    }, null, 2));
    checkCancelled(signal);
    if (await hasReusableModel(target, model.version)) return;
    try {
      await rename(staged, target);
    } catch (error) {
      if (!await hasReusableModel(target, model.version)) throw error;
    }
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
}

async function hasReusableModel(target: string, version: number): Promise<boolean> {
  let info;
  try {
    info = await lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error("A model path for this version already exists and will not be changed.");
  }
  const downloadMarkers = await Promise.all([".download.lock", "download.tmp"].map(async (name) => {
    try {
      await lstat(path.join(target, name));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }));
  if (downloadMarkers.some(Boolean)) {
    throw new Error("A Foundry download is using this model version.");
  }
  const entries = await readdir(target, { withFileTypes: true });
  for (const directory of [target, ...entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(target, entry.name))]) {
    try {
      if (!await stat(path.join(directory, "inference_model.json")).then((value) => value.isFile(), () => false)) {
        continue;
      }
      await validateModel(directory, version);
      return true;
    } catch {
      // Check the next supported Foundry model layout.
    }
  }
  throw new Error("A model path for this version already exists and will not be changed.");
}

async function copyDirectory(source: string, destination: string, signal: AbortSignal): Promise<void> {
  await mkdir(destination, { recursive: true });
  let total = 0;
  let count = 0;
  const pending = [{ source, destination }];
  while (pending.length) {
    const current = pending.pop()!;
    for (const entry of await readdir(current.source, { withFileTypes: true })) {
      checkCancelled(signal);
      if (++count > maxEntries || entry.isSymbolicLink()) throw new Error("The model package contains an unsupported file.");
      const from = path.join(current.source, entry.name);
      const to = path.join(current.destination, entry.name);
      if (entry.isDirectory()) {
        await mkdir(to);
        pending.push({ source: from, destination: to });
      } else if (entry.isFile()) {
        total += (await stat(from)).size;
        if (total > maxPackageBytes) throw new Error("The model package is too large.");
        await copyFile(from, to, signal);
      } else throw new Error("The model package contains an unsupported file.");
    }
  }
}

async function copyFile(source: string, destination: string, signal: AbortSignal, expectedHash?: string): Promise<void> {
  const info = await lstat(source);
  if (!info.isFile() || info.isSymbolicLink() || info.size > maxPackageBytes) {
    throw new Error("The model package contains an unsupported file.");
  }
  const hash = expectedHash ? createHash("sha256") : null;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash?.update(chunk);
      callback(null, chunk);
    }
  });
  await pipeline(createReadStream(source), meter, createWriteStream(destination, { flags: "wx" }), { signal });
  if (hash && hash.digest("hex") !== expectedHash) throw new Error("The model package checksum does not match.");
}

async function readJson(file: string): Promise<unknown> {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 4 * 1024 * 1024) {
    throw new Error("The model package has an invalid metadata file.");
  }
  return JSON.parse(await readFile(file, "utf8")) as unknown;
}

function safeSegments(value: string): string[] {
  const segments = value.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === ".." ||
      /[\\:\0]/.test(segment)) || path.isAbsolute(value)) {
    throw new Error("The model package has an invalid file path.");
  }
  return segments;
}

function checkCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("Model installation cancelled.");
}
