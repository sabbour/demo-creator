import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import pinnedManifest from "../../scripts/windows-release/manifest.json";
import type { Session } from "electron";

type Dependency = {
  url: string;
  sha256?: string;
  sha512?: string;
  directory: string;
  files: Record<string, string>;
  terms: string;
  oneAuthTerms?: string;
  mirror?: string;
};
type Manifest = { copilot: Dependency; foundry: Dependency };
type Download = (url: string, destination: string) => Promise<void>;
type Fetcher = (url: string, options: RequestInit) => Promise<Response>;

const foundryDirectory = "app.asar.unpacked/node_modules/foundry-local-sdk/prebuilds/win32-x64";
const releaseHosts = ["github.com", "release-assets.githubusercontent.com", "registry.npmjs.org", "ms-feed-25.pkgs.visualstudio.com", "6puvsblobprodcus437.vsblob.vsassets.io"];
export const releaseManifest: Manifest = pinnedManifest;

export function installReleaseNetworkGuard(session: Pick<Session, "webRequest">): void {
  session.webRequest.onBeforeRequest({ urls: ["https://*/*"] }, (details, callback) => {
    const address = new URL(details.url);
    const allowed = releaseHosts.includes(address.hostname);
    if (!allowed) console.error(`Blocked release download host: ${address.hostname}`);
    callback({ cancel: !allowed });
  });
}

export async function downloadReleaseArchive(url: string, destination: string, redirects = 5, fetcher: Fetcher = fetch): Promise<void> {
  const address = new URL(url);
  const hosts = address.hostname === "registry.npmjs.org" ? new Set(["registry.npmjs.org"])
    : address.hostname === "ms-feed-25.pkgs.visualstudio.com" || address.hostname === "6puvsblobprodcus437.vsblob.vsassets.io" ? new Set(["ms-feed-25.pkgs.visualstudio.com", "6puvsblobprodcus437.vsblob.vsassets.io"])
    : new Set(["github.com", "release-assets.githubusercontent.com"]);
  if (address.protocol !== "https:" || !hosts.has(address.hostname) || address.username || address.password) {
    throw new Error(`Unsupported download host: ${address.origin}`);
  }
  if (redirects < 0) throw new Error("The vendor download redirected too many times.");
  const response = await fetcher(address.href, {
    redirect: "follow",
    headers: { "User-Agent": "Demo-Creator-Windows-Setup/0.1.1" },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
    const next = new URL(response.headers.get("location")!, address);
    if (next.protocol !== "https:" || !hosts.has(next.hostname) || next.username || next.password) {
      throw new Error(`Unsupported download redirect: ${next.origin}`);
    }
    return downloadReleaseArchive(next.href, destination, redirects - 1, fetcher);
  }
  if (response.status !== 200) throw new Error(`Vendor download failed with HTTP ${response.status}.`);
  if (response.url) {
    const final = new URL(response.url);
    if (final.protocol !== "https:" || !hosts.has(final.hostname) || final.username || final.password) {
      throw new Error(`Unsupported download destination: ${final.origin}`);
    }
  }
  await writeFile(destination, Buffer.from(await response.arrayBuffer()));
}

export async function downloadReleaseDependency(item: Dependency, destination: string, download: Download = downloadReleaseArchive): Promise<string> {
  try {
    await download(item.url, destination);
    return item.url;
  } catch (error) {
    if (!item.mirror) throw error;
    console.warn(`The npm registry failed; using the public Microsoft npm mirror: ${error instanceof Error ? error.message : String(error)}`);
    await download(item.mirror, destination);
    return item.mirror;
  }
}

export async function hashFile(file: string, algorithm = "sha256", encoding: "hex" | "base64" = "hex"): Promise<string> {
  return createHash(algorithm).update(await readFile(file)).digest(encoding);
}

async function matches(file: string, expected: string): Promise<boolean> {
  return existsSync(file) && await hashFile(file) === expected;
}

async function ready(item: Dependency, destination: string): Promise<boolean> {
  for (const [name, hash] of Object.entries(item.files)) {
    if (!await matches(path.join(destination, name), hash)) return false;
  }
  return true;
}

function tar(archive: string, args: string[]): string {
  const result = spawnSync("tar.exe", [...args, archive], { encoding: "utf8", windowsHide: true });
  if (result.error) throw new Error(`Windows tar.exe is required: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`Windows tar.exe failed: ${result.stderr.trim() || result.stdout.trim()}`);
  return result.stdout;
}

export async function extractReleasePayload(archive: string, item: Dependency, destination: string): Promise<void> {
  const wanted = Object.keys(item.files).map((name) => `${item.directory}/${name}`);
  const lines = tar(archive, ["-tvzf"]).trim().split(/\r?\n/);
  const entries = new Map<string, string>();
  for (const line of lines) {
    const match = /^([^\s])\S*\s+.*?\s+(package\/.*)$/.exec(line);
    if (match?.[1] && match[2]) {
      if (entries.has(match[2])) throw new Error(`Duplicate archive entry: ${match[2]}`);
      entries.set(match[2], match[1]);
    }
  }
  for (const name of wanted) {
    if (entries.get(name) !== "-") throw new Error(`Archive does not contain a regular file: ${name}`);
  }
  const stage = await mkdtemp(path.join(os.tmpdir(), "demo-creator-extract-"));
  try {
    const args = ["-xzf", archive, "-C", stage, "--", ...wanted];
    const result = spawnSync("tar.exe", args, { encoding: "utf8", windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Windows tar.exe extraction failed: ${result.stderr.trim()}`);
    for (const [name, hash] of Object.entries(item.files)) {
      const source = path.join(stage, item.directory, name);
      if (!await matches(source, hash)) throw new Error(`Integrity check failed for ${name}${existsSync(source) ? ` (${await hashFile(source)})` : " (missing)"}.`);
    }
    await mkdir(destination, { recursive: true });
    for (const name of Object.keys(item.files)) {
      const source = path.join(stage, item.directory, name);
      const target = path.join(destination, name);
      const temp = `${target}.${process.pid}.tmp`;
      try {
        await copyFile(source, temp);
        await rename(temp, target);
      } finally {
        await rm(temp, { force: true });
      }
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function setupReleaseDependencies(options: {
  root: string;
  confirm: (manifest: Manifest) => Promise<boolean>;
  download?: Download;
  copilotArchive?: string;
  foundryArchive?: string;
  verifyOnly?: boolean;
  manifest?: Manifest;
}): Promise<void> {
  const resources = path.join(options.root, "resources");
  const manifest: Manifest = options.manifest ?? releaseManifest;
  const destinations = {
    copilot: path.join(resources, "copilot-runtime", "win32-x64"),
    foundry: path.join(resources, foundryDirectory),
  };
  const missing = {
    copilot: !await ready(manifest.copilot, destinations.copilot),
    foundry: !await ready(manifest.foundry, destinations.foundry),
  };
  if (options.verifyOnly) {
    if (missing.copilot || missing.foundry) throw new Error("Release dependencies are missing or failed integrity checks.");
    return;
  }
  if (!missing.copilot && !missing.foundry) return;
  if (!await options.confirm(manifest)) throw new Error("Setup stopped. No dependencies were downloaded.");
  const work = await mkdtemp(path.join(os.tmpdir(), "demo-creator-setup-"));
  try {
    const archives = {} as Record<keyof Manifest, string>;
    for (const key of ["copilot", "foundry"] as const) {
      if (!missing[key]) continue;
      const item = manifest[key];
      const supplied = key === "copilot" ? options.copilotArchive : options.foundryArchive;
      const archive = supplied ?? path.join(work, `${key}.tgz`);
      if (!supplied) await downloadReleaseDependency(item, archive, options.download ?? downloadReleaseArchive);
      const expected = item.sha512 ?? item.sha256;
      if (!expected || await hashFile(archive, item.sha512 ? "sha512" : "sha256", item.sha512 ? "base64" : "hex") !== expected) {
        throw new Error(`Integrity check failed for the ${key} archive.`);
      }
      archives[key] = archive;
    }
    for (const key of ["copilot", "foundry"] as const) {
      if (archives[key]) await extractReleasePayload(archives[key], manifest[key], destinations[key]);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
