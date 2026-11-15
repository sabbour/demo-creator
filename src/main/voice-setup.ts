import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import path from "node:path";
import {
  parseVoiceSetupCancelRequest,
  parseVoiceSetupStartRequest,
  type VoiceSetupCancelResponse,
  type VoiceSetupProgress,
  type VoiceSetupStartResponse,
  type VoiceSetupStatus
} from "../shared/voice.js";
import { areLocalVoiceFilesPresent, getLocalVoiceSetupPaths } from "./voice-runtime.js";

export interface VoiceSetupPinnedFile {
  name: string;
  bytes: number;
  sha256: string;
}

export interface VoiceSetupArtifact {
  url: string;
  bytes: number;
  sha256: string;
}

export interface VoiceSetupManifest {
  runtime: VoiceSetupArtifact & { files: readonly VoiceSetupPinnedFile[] };
  model: VoiceSetupArtifact & { name: string };
}

export interface VoiceSetupDownloadProgress {
  stage: NonNullable<VoiceSetupProgress["stage"]>;
  receivedBytes: number;
  expectedBytes: number;
}

export type VoiceSetupFetcher = (
  url: string,
  destination: string,
  expectedBytes: number,
  expectedSha256: string,
  allowedOrigins: ReadonlySet<string>,
  signal: AbortSignal,
  onProgress: (receivedBytes: number) => void
) => Promise<void>;

export interface ProvisionVoiceFilesOptions {
  userDataDirectory: string;
  manifest: VoiceSetupManifest;
  signal: AbortSignal;
  allowedOrigins: ReadonlySet<string>;
  fetchArtifact?: VoiceSetupFetcher;
  onProgress?(progress: VoiceSetupDownloadProgress): void;
  onPhase?(phase: VoiceSetupProgress["phase"], stage: VoiceSetupProgress["stage"]): void;
  onStageCreated?(stageDirectory: string): void;
}

interface ActiveSetup {
  owner: string;
  setupId: string;
  stageDirectory: string | null;
  controller: AbortController;
  task: Promise<void>;
  cleanupConfirmed: boolean;
}

export interface VoiceSetupServiceOptions {
  userDataDirectory: string;
  getBaseStatus(): VoiceSetupStatus;
  manifest: VoiceSetupManifest;
  allowedOrigins: ReadonlySet<string>;
  publish(progress: VoiceSetupProgress): void;
  fetchArtifact?: VoiceSetupFetcher;
}

export class LocalVoiceSetupService {
  private readonly disclosureByOwner = new Map<string, { id: string; digest: string }>();
  private active: ActiveSetup | null = null;
  private progress: VoiceSetupProgress = {
    phase: "idle",
    setupId: null,
    receivedBytes: 0,
    expectedBytes: 156_880_105,
    stage: null,
    error: null
  };

  constructor(private readonly options: VoiceSetupServiceOptions) {}

  async getStatus(owner: string): Promise<VoiceSetupStatus> {
    const status = this.options.getBaseStatus();
    const disclosureId = randomUUID();
    this.disclosureByOwner.set(owner, { id: disclosureId, digest: disclosureDigest(status) });
    const installed = await areLocalVoiceFilesPresent(this.options.userDataDirectory);
    const setup = this.progress.phase === "idle" && installed
      ? { ...this.progress, phase: "files-downloaded" as const }
      : { ...this.progress };
    return {
      ...status,
      disclosureId,
      setup
    };
  }

  start(owner: string, value: unknown): VoiceSetupStartResponse {
    let request;
    try {
      request = parseVoiceSetupStartRequest(value);
    } catch {
      return { schemaVersion: 1, kind: "error", code: "stale-consent" };
    }
    if (this.active) return { schemaVersion: 1, kind: "error", code: "busy" };
    const expectedDisclosure = this.disclosureByOwner.get(owner);
    this.disclosureByOwner.delete(owner);
    const status = this.options.getBaseStatus();
    if (
      !expectedDisclosure ||
      expectedDisclosure.id !== request.disclosureId ||
      expectedDisclosure.digest !== disclosureDigest(status)
    ) {
      return { schemaVersion: 1, kind: "error", code: "stale-consent" };
    }
    if (!status.downloadEnabled) return { schemaVersion: 1, kind: "error", code: "not-ready" };

    const setupId = randomUUID();
    const job: ActiveSetup = {
      owner,
      setupId,
      stageDirectory: null,
      controller: new AbortController(),
      task: Promise.resolve(),
      cleanupConfirmed: true
    };
    this.active = job;
    this.setProgress({
      phase: "downloading",
      setupId,
      receivedBytes: 0,
      expectedBytes: status.candidate.engine.archiveBytes + status.candidate.model.bytes,
      stage: "runtime-download",
      error: null
    });

    job.task = provisionVoiceFiles({
      userDataDirectory: this.options.userDataDirectory,
      manifest: this.options.manifest,
      signal: job.controller.signal,
      allowedOrigins: this.options.allowedOrigins,
      ...(this.options.fetchArtifact ? { fetchArtifact: this.options.fetchArtifact } : {}),
      onStageCreated: (stageDirectory) => {
        job.stageDirectory = stageDirectory;
      },
      onProgress: (update) => {
        if (this.active !== job) return;
        this.setProgress({
          ...this.progress,
          phase: update.stage.endsWith("download") ? "downloading" : "verifying",
          stage: update.stage,
          receivedBytes: update.receivedBytes
        });
      },
      onPhase: (phase, stage) => {
        if (this.active === job) this.setProgress({ ...this.progress, phase, stage });
      }
    }).then(() => {
      if (this.active === job) {
        this.setProgress({ ...this.progress, phase: "files-downloaded", stage: null, error: null });
        this.active = null;
      }
    }).catch(async (error: unknown) => {
      if (this.active !== job) return;
      const cleanupConfirmed = await removeSetupStaging(job.stageDirectory);
      job.cleanupConfirmed = cleanupConfirmed;
      this.setProgress({
        ...this.progress,
        phase: error instanceof VoiceSetupFailure && error.code === "cancelled" ? "cancelled" : "error",
        stage: null,
        error: !cleanupConfirmed
          ? "cleanup"
          : error instanceof VoiceSetupFailure && error.code !== "cancelled"
            ? error.code
            : null
      });
      if (cleanupConfirmed) this.active = null;
    });
    return { schemaVersion: 1, kind: "started", setupId };
  }

  async cancel(owner: string, value: unknown): Promise<VoiceSetupCancelResponse> {
    let request;
    try {
      request = parseVoiceSetupCancelRequest(value);
    } catch {
      return { schemaVersion: 1, kind: "error", setupId: "", code: "stale-job" };
    }
    const job = this.active;
    if (!job || job.owner !== owner || job.setupId !== request.setupId) {
      return { schemaVersion: 1, kind: "error", setupId: request.setupId, code: "stale-job" };
    }
    job.controller.abort();
    await job.task;
    return this.active === job || !job.cleanupConfirmed
      ? { schemaVersion: 1, kind: "error", setupId: job.setupId, code: "cleanup-failed" }
      : { schemaVersion: 1, kind: "cancelled", setupId: job.setupId };
  }

  async cancelOwner(owner: string): Promise<boolean> {
    const job = this.active;
    if (!job || job.owner !== owner) return true;
    const result = await this.cancel(owner, { schemaVersion: 1, setupId: job.setupId });
    return result.kind === "cancelled";
  }

  private setProgress(progress: VoiceSetupProgress): void {
    this.progress = progress;
    this.options.publish({ ...progress });
  }
}

function disclosureDigest(status: VoiceSetupStatus): string {
  return createHash("sha256").update(JSON.stringify({
    ready: status.ready,
    downloadEnabled: status.downloadEnabled,
    executionEnabled: status.executionEnabled,
    candidate: status.candidate,
    verificationNotice: status.verificationNotice,
    policy: status.policy,
    licenseNotes: status.licenseNotes,
    openGates: status.openGates
  })).digest("hex");
}

export async function provisionVoiceFiles(options: ProvisionVoiceFilesOptions): Promise<void> {
  const paths = getLocalVoiceSetupPaths(options.userDataDirectory);
  validateManifest(options.manifest);
  await ensureRealDirectory(paths.root);
  const stageRoot = path.join(paths.root, `.setup-${randomUUID()}`);
  await mkdir(stageRoot);
  try {
    options.onStageCreated?.(stageRoot);
    const runtimeArchive = path.join(stageRoot, "runtime.zip");
    const fetchArtifact = options.fetchArtifact ?? downloadVerifiedArtifact;
    await fetchArtifact(
      options.manifest.runtime.url,
      runtimeArchive,
      options.manifest.runtime.bytes,
      options.manifest.runtime.sha256,
      options.allowedOrigins,
      options.signal,
      (receivedBytes) => options.onProgress?.({
        stage: "runtime-download",
        receivedBytes,
        expectedBytes: options.manifest.runtime.bytes
      })
    );
    checkCancelled(options.signal);
    options.onPhase?.("verifying", "runtime-verification");
    const archive = await readFile(runtimeArchive);
    const extracted = extractPinnedVoiceArchive(archive, options.manifest.runtime.files);
    const stagedRuntime = path.join(stageRoot, "runtime", "Release");
    await mkdir(stagedRuntime, { recursive: true });
    for (const [name, bytes] of extracted) {
      checkCancelled(options.signal);
      await writeNewFile(path.join(stagedRuntime, name), bytes);
    }
    await rm(runtimeArchive);

    const stagedModelDirectory = path.join(stageRoot, "model");
    await mkdir(stagedModelDirectory);
    options.onPhase?.("downloading", "model-download");
    const stagedModelPath = path.join(stagedModelDirectory, options.manifest.model.name);
    await fetchArtifact(
      options.manifest.model.url,
      stagedModelPath,
      options.manifest.model.bytes,
      options.manifest.model.sha256,
      options.allowedOrigins,
      options.signal,
      (receivedBytes) => options.onProgress?.({
        stage: "model-download",
        receivedBytes: options.manifest.runtime.bytes + receivedBytes,
        expectedBytes: options.manifest.model.bytes
      })
    );
    checkCancelled(options.signal);
    options.onPhase?.("verifying", "model-verification");

    const modelTarget = path.dirname(paths.modelPath);
    const runtimeTarget = path.dirname(paths.runtimeDirectory);
    const runtimeIsValid = await isInstalledRuntimeDirectory(runtimeTarget, options.manifest.runtime.files);
    const modelIsValid = await isInstalledModelDirectory(modelTarget, options.manifest.model);
    options.onPhase?.("installing", "installation");
    await commitDirectory(
      path.join(stageRoot, "runtime"),
      runtimeTarget,
      runtimeIsValid,
      options.signal
    );
    await commitDirectory(
      stagedModelDirectory,
      modelTarget,
      modelIsValid,
      options.signal
    );
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}

export function extractPinnedVoiceArchive(
  archive: Uint8Array,
  files: readonly VoiceSetupPinnedFile[]
): Map<string, Uint8Array> {
  const buffer = Buffer.from(archive);
  const endOffset = findEndRecord(buffer);
  const diskNumber = buffer.readUInt16LE(endOffset + 4);
  const directoryDisk = buffer.readUInt16LE(endOffset + 6);
  const entriesOnDisk = buffer.readUInt16LE(endOffset + 8);
  const entryCount = buffer.readUInt16LE(endOffset + 10);
  const directorySize = buffer.readUInt32LE(endOffset + 12);
  const directoryOffset = buffer.readUInt32LE(endOffset + 16);
  const commentLength = buffer.readUInt16LE(endOffset + 20);
  if (
    diskNumber !== 0 ||
    directoryDisk !== 0 ||
    entriesOnDisk !== entryCount ||
    entryCount === 0 ||
    entryCount > 1024 ||
    directoryOffset + directorySize !== endOffset ||
    endOffset + 22 + commentLength !== buffer.length
  ) {
    throw new VoiceSetupFailure("archive");
  }

  const expected = new Map(files.map((file) => [`Release/${file.name}`, file]));
  const seen = new Set<string>();
  const result = new Map<string, Uint8Array>();
  let offset = directoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    requireBytes(buffer, offset, 46);
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new VoiceSetupFailure("archive");
    const madeBy = buffer.readUInt16LE(offset + 4);
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const crc = buffer.readUInt32LE(offset + 16);
    const compressedBytes = buffer.readUInt32LE(offset + 20);
    const uncompressedBytes = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const entryCommentLength = buffer.readUInt16LE(offset + 32);
    const startDisk = buffer.readUInt16LE(offset + 34);
    const externalAttributes = buffer.readUInt32LE(offset + 38);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const nextOffset = offset + 46 + nameLength + extraLength + entryCommentLength;
    requireBytes(buffer, offset + 46, nameLength + extraLength + entryCommentLength);
    const nameBytes = buffer.subarray(offset + 46, offset + 46 + nameLength);
    const name = decodeZipName(nameBytes);
    const isDirectory = name.endsWith("/");
    validateZipName(name, isDirectory);
    const unixMode = madeBy >> 8 === 3 ? externalAttributes >>> 16 : 0;
    if (
      startDisk !== 0 ||
      (flags & 0x41) !== 0 ||
      ![0, 8].includes(method) ||
      compressedBytes === 0xffffffff ||
      uncompressedBytes === 0xffffffff ||
      localOffset === 0xffffffff ||
      (unixMode & 0xf000) === 0xa000 ||
      seen.has(name)
    ) {
      throw new VoiceSetupFailure("archive");
    }
    seen.add(name);
    if (isDirectory) {
      if (uncompressedBytes !== 0 || compressedBytes !== 0) throw new VoiceSetupFailure("archive");
    } else if (expected.has(name)) {
      const file = expected.get(name)!;
      if (uncompressedBytes !== file.bytes || result.has(file.name)) throw new VoiceSetupFailure("archive");
      const dataOffset = getZipDataOffset(buffer, localOffset, nameBytes, method, flags);
      requireBytes(buffer, dataOffset, compressedBytes);
      const compressed = buffer.subarray(dataOffset, dataOffset + compressedBytes);
      const content = method === 0
        ? Buffer.from(compressed)
        : inflateRawSync(compressed, { maxOutputLength: file.bytes });
      if (
        content.byteLength !== file.bytes ||
        crc32(content) !== crc ||
        createHash("sha256").update(content).digest("hex") !== file.sha256
      ) {
        throw new VoiceSetupFailure("digest");
      }
      result.set(file.name, new Uint8Array(content));
    }
    offset = nextOffset;
  }
  if (offset !== directoryOffset + directorySize || result.size !== files.length) {
    throw new VoiceSetupFailure("archive");
  }
  return result;
}

export async function downloadVerifiedArtifact(
  url: string,
  destination: string,
  expectedBytes: number,
  expectedSha256: string,
  allowedOrigins: ReadonlySet<string>,
  signal: AbortSignal,
  onProgress: (receivedBytes: number) => void,
  fetcher: typeof fetch = fetch
): Promise<void> {
  let response: Response | null = null;
  let currentUrl = validateSourceUrl(url, allowedOrigins);
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    checkCancelled(signal);
    response = await fetcher(currentUrl, { redirect: "manual", signal }).catch(() => {
      throw new VoiceSetupFailure(signal.aborted ? "cancelled" : "network");
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirects === 5) throw new VoiceSetupFailure("network");
      currentUrl = validateSourceUrl(new URL(location, currentUrl).toString(), allowedOrigins);
      continue;
    }
    break;
  }
  if (!response?.ok || !response.body) throw new VoiceSetupFailure("network");

  const output = await open(destination, "wx", 0o600).catch(() => {
    throw new VoiceSetupFailure("disk");
  });
  const digest = createHash("sha256");
  let receivedBytes = 0;
  try {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      checkCancelled(signal);
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      receivedBytes += bytes.byteLength;
      if (receivedBytes > expectedBytes) throw new VoiceSetupFailure("digest");
      const write = await output.write(bytes).catch(() => {
        throw new VoiceSetupFailure("disk");
      });
      if (write.bytesWritten !== bytes.byteLength) throw new VoiceSetupFailure("disk");
      digest.update(bytes);
      onProgress(receivedBytes);
    }
    await output.sync().catch(() => {
      throw new VoiceSetupFailure("disk");
    });
    if (receivedBytes !== expectedBytes || digest.digest("hex") !== expectedSha256) {
      throw new VoiceSetupFailure("digest");
    }
  } catch (error) {
    await output.close().catch(() => undefined);
    await rm(destination, { force: true }).catch(() => undefined);
    throw error instanceof VoiceSetupFailure ? error : new VoiceSetupFailure("network");
  }
  await output.close();
}

export class VoiceSetupFailure extends Error {
  constructor(readonly code: NonNullable<VoiceSetupProgress["error"]> | "cancelled") {
    super(code);
  }
}

async function commitDirectory(
  staged: string,
  target: string,
  targetIsValid: boolean,
  signal: AbortSignal
): Promise<void> {
  if (targetIsValid) return;
  checkCancelled(signal);
  const info = await lstat(target).catch(() => null);
  if (info?.isSymbolicLink() || (info && !info.isDirectory())) throw new VoiceSetupFailure("permission");
  if (info) throw new VoiceSetupFailure("permission");
  checkCancelled(signal);
  try {
    await rename(staged, target);
  } catch {
    throw new VoiceSetupFailure("disk");
  }
}

async function isInstalledRuntimeDirectory(
  directory: string,
  files: readonly VoiceSetupPinnedFile[]
): Promise<boolean> {
  const releaseDirectory = path.join(directory, "Release");
  if (!await isExactDirectory(directory, ["Release"]) ||
      !await isExactDirectory(releaseDirectory, files.map((file) => file.name))) return false;
  for (const file of files) {
    if (!await matchesFile(path.join(releaseDirectory, file.name), file.bytes, file.sha256)) return false;
  }
  return true;
}

async function isInstalledModelDirectory(
  directory: string,
  model: VoiceSetupManifest["model"]
): Promise<boolean> {
  return await isExactDirectory(directory, [model.name]) &&
    await matchesFile(path.join(directory, model.name), model.bytes, model.sha256);
}

async function isExactDirectory(directory: string, expected: readonly string[]): Promise<boolean> {
  try {
    const metadata = await lstat(directory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) return false;
    const entries = await readdir(directory);
    return entries.length === expected.length && expected.every((name) => entries.includes(name));
  } catch {
    return false;
  }
}

async function matchesFile(filePath: string, expectedBytes: number, expectedSha256: string): Promise<boolean> {
  try {
    const metadata = await lstat(filePath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size !== expectedBytes) return false;
    const file = await readFile(filePath);
    return createHash("sha256").update(file).digest("hex") === expectedSha256;
  } catch {
    return false;
  }
}

async function writeNewFile(filePath: string, contents: Uint8Array): Promise<void> {
  const file = await open(filePath, "wx", 0o600);
  try {
    await file.writeFile(contents);
    await file.sync();
  } finally {
    await file.close();
  }
}

async function ensureRealDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new VoiceSetupFailure("permission");
}

async function removeSetupStaging(stageDirectory: string | null): Promise<boolean> {
  if (!stageDirectory) return true;
  try {
    const info = await lstat(stageDirectory);
    if (!info.isDirectory() || info.isSymbolicLink()) return false;
    await rm(stageDirectory, { recursive: true });
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

function validateManifest(manifest: VoiceSetupManifest): void {
  for (const artifact of [manifest.runtime, manifest.model]) {
    const url = new URL(artifact.url);
    if (
      url.protocol !== "https:" ||
      !Number.isSafeInteger(artifact.bytes) ||
      artifact.bytes <= 0 ||
      !/^[a-f0-9]{64}$/.test(artifact.sha256)
    ) throw new VoiceSetupFailure("archive");
  }
  if (
    !manifest.model.name ||
    path.basename(manifest.model.name) !== manifest.model.name ||
    manifest.runtime.files.length === 0 ||
    new Set(manifest.runtime.files.map((file) => file.name)).size !== manifest.runtime.files.length ||
    manifest.runtime.files.some((file) =>
      path.basename(file.name) !== file.name ||
      !Number.isSafeInteger(file.bytes) ||
      file.bytes <= 0 ||
      !/^[a-f0-9]{64}$/.test(file.sha256)
    )
  ) throw new VoiceSetupFailure("archive");
}

function validateSourceUrl(url: string, allowedOrigins: ReadonlySet<string>): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !allowedOrigins.has(parsed.origin) || parsed.username || parsed.password) {
      throw new Error();
    }
    return parsed.toString();
  } catch {
    throw new VoiceSetupFailure("network");
  }
}

function validateZipName(name: string, directory: boolean): void {
  const checked = directory ? name.slice(0, -1) : name;
  if (
    !checked ||
    checked.startsWith("/") ||
    checked.includes("\\") ||
    checked.includes("\0") ||
    /^[a-zA-Z]:/.test(checked) ||
    checked.split("/").some((part) => !part || part === "." || part === "..")
  ) throw new VoiceSetupFailure("archive");
}

function decodeZipName(name: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(name);
  } catch {
    throw new VoiceSetupFailure("archive");
  }
}

function getZipDataOffset(
  archive: Buffer,
  localOffset: number,
  expectedName: Uint8Array,
  expectedMethod: number,
  expectedFlags: number
): number {
  requireBytes(archive, localOffset, 30);
  if (archive.readUInt32LE(localOffset) !== 0x04034b50) throw new VoiceSetupFailure("archive");
  const flags = archive.readUInt16LE(localOffset + 6);
  const method = archive.readUInt16LE(localOffset + 8);
  const nameLength = archive.readUInt16LE(localOffset + 26);
  const extraLength = archive.readUInt16LE(localOffset + 28);
  requireBytes(archive, localOffset + 30, nameLength + extraLength);
  const localName = archive.subarray(localOffset + 30, localOffset + 30 + nameLength);
  if (
    flags !== expectedFlags ||
    method !== expectedMethod ||
    !localName.equals(Buffer.from(expectedName))
  ) throw new VoiceSetupFailure("archive");
  return localOffset + 30 + nameLength + extraLength;
}

function findEndRecord(archive: Buffer): number {
  const earliest = Math.max(0, archive.length - 65_557);
  for (let offset = archive.length - 22; offset >= earliest; offset -= 1) {
    if (archive.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new VoiceSetupFailure("archive");
}

function requireBytes(buffer: Buffer, offset: number, byteLength: number): void {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(byteLength) ||
    offset < 0 ||
    byteLength < 0 ||
    offset + byteLength > buffer.length
  ) throw new VoiceSetupFailure("archive");
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function checkCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new VoiceSetupFailure("cancelled");
}
