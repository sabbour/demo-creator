import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import type { VerifiedVoiceRuntime } from "./voice-process-adapter.js";
import { voiceProductionApprovals } from "./voice-runtime-manifest.js";

export const pinnedVoiceRuntimeFiles = [
  {
    name: "whisper-cli.exe",
    bytes: 479_744,
    sha256: "331dba46d6427105d2b802cdbc7eae916ea1c5abf9b0d3b5cfe460d8db8e4366"
  },
  {
    name: "whisper.dll",
    bytes: 1_370_112,
    sha256: "034396d75bb5720c1851674ff64a96192b58f6927b68d334ebd254ce6cad9674"
  },
  {
    name: "ggml.dll",
    bytes: 62_464,
    sha256: "31fe18616d872af9b6134b47a6dff8072ae4ecbe5df0273f4f8dc36766c9db8e"
  },
  {
    name: "ggml-base.dll",
    bytes: 693_248,
    sha256: "bede0d6b2d387236ecd2b5dd676d51c8984b5b6e0ae461a12174e9c01345c5f0"
  },
  {
    name: "ggml-cpu-x64.dll",
    bytes: 866_816,
    sha256: "4b4b05caba40d4309b5d710ef74c59ba190516b8489f27bdb1ba11ae33c6e9d3"
  }
] as const;

export const pinnedVoiceModelFile = {
  bytes: 147_951_465,
  sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe"
} as const;

export interface LocalVoiceSetupPaths {
  root: string;
  runtimeDirectory: string;
  executablePath: string;
  modelPath: string;
}

export function getLocalVoiceSetupPaths(userDataDirectory: string): LocalVoiceSetupPaths {
  if (!path.isAbsolute(userDataDirectory)) {
    throw new Error("The local voice setup folder needs an absolute app-data path.");
  }
  const root = path.join(userDataDirectory, "local-voice");
  const runtimeDirectory = path.join(root, "runtime", "Release");
  return {
    root,
    runtimeDirectory,
    executablePath: path.join(runtimeDirectory, "whisper-cli.exe"),
    modelPath: path.join(root, "model", "ggml-base.bin")
  };
}

export class InstalledVoiceRuntimeProvider {
  private runtime: VerifiedVoiceRuntime | null = null;

  constructor(
    private readonly userDataDirectory: string,
    private readonly supervisorAvailable: () => boolean
  ) {}

  current(): VerifiedVoiceRuntime | null {
    return this.runtime;
  }

  async refresh(): Promise<boolean> {
    this.runtime = await resolveInstalledRuntime(
      this.userDataDirectory,
      this.supervisorAvailable()
    );
    return this.runtime !== null;
  }
}

async function resolveInstalledRuntime(
  userDataDirectory: string,
  supervisorAvailable: boolean
): Promise<VerifiedVoiceRuntime | null> {
  const paths = getLocalVoiceSetupPaths(userDataDirectory);
  const approvalsPass = Object.values(voiceProductionApprovals).every(Boolean);
  if (
    process.platform !== "win32" ||
    process.arch !== "x64" ||
    !supervisorAvailable ||
    !approvalsPass
  ) {
    return null;
  }

  if (!await areLocalVoiceFilesPresent(userDataDirectory)) return null;
  const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  if (!systemRoot) return null;

  return {
    manifestVerified: true,
    productionEligible: true,
    modelBytes: pinnedVoiceModelFile.bytes,
    executablePath: paths.executablePath,
    modelPath: paths.modelPath,
    workingDirectory: paths.runtimeDirectory,
    controlledEnvironment: { SystemRoot: systemRoot }
  };
}

export async function areLocalVoiceFilesPresent(userDataDirectory: string): Promise<boolean> {
  const paths = getLocalVoiceSetupPaths(userDataDirectory);
  if (
    !await isRealDirectory(paths.root) ||
    !await isRealDirectory(path.dirname(paths.runtimeDirectory)) ||
    !await hasExactFiles(paths.runtimeDirectory, pinnedVoiceRuntimeFiles.map((file) => file.name)) ||
    !await hasExactFiles(path.dirname(paths.modelPath), [path.basename(paths.modelPath)])
  ) return false;
  for (const file of pinnedVoiceRuntimeFiles) {
    if (!await matchesFile(path.join(paths.runtimeDirectory, file.name), file.bytes, file.sha256)) return false;
  }
  return matchesFile(paths.modelPath, pinnedVoiceModelFile.bytes, pinnedVoiceModelFile.sha256);
}

async function hasExactFiles(directory: string, expectedFiles: readonly string[]): Promise<boolean> {
  try {
    const metadata = await lstat(directory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) return false;
    const entries = await readdir(directory, { withFileTypes: true });
    return isExactVoiceFileSet(entries.map((entry) => ({
      name: entry.name,
      isFile: entry.isFile()
    })), expectedFiles);
  } catch {
    return false;
  }
}

export function isExactVoiceFileSet(
  entries: readonly { name: string; isFile: boolean }[],
  expectedFiles: readonly string[]
): boolean {
  const files = entries.filter((entry) => entry.isFile);
  return entries.length === expectedFiles.length &&
    files.length === expectedFiles.length &&
    expectedFiles.every((name) => files.some((entry) => entry.name === name));
}

async function isRealDirectory(directory: string): Promise<boolean> {
  try {
    const metadata = await lstat(directory);
    return metadata.isDirectory() && !metadata.isSymbolicLink();
  } catch {
    return false;
  }
}

async function matchesFile(filePath: string, expectedBytes: number, expectedDigest: string): Promise<boolean> {
  try {
    const metadata = await lstat(filePath);
    if (!metadata.isFile() || metadata.size !== expectedBytes) return false;
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(filePath)) digest.update(chunk);
    return digest.digest("hex") === expectedDigest;
  } catch {
    return false;
  }
}
