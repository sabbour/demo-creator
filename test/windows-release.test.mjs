import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { setupReleaseDependencies, downloadReleaseArchive, downloadReleaseDependency, extractReleasePayload, hashFile } from "../src/main/release-setup.ts";
import { releaseSetupNeeded, releaseUserDataArguments } from "../src/main/release-setup-state.ts";
import { verifyWindowsRelease, verifyWindowsReleaseZip } from "../scripts/windows-release/verify.mjs";
import { PINNED_RUNTIME_FILES } from "../scripts/prepare-vendored-copilot-sdk.mjs";

const require = createRequire(import.meta.url);
const asar = require("@electron/asar");
const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(await readFile(path.join(root, "scripts/windows-release/manifest.json"), "utf8"));

async function temp(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "demo-creator-release-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function tar(args) {
  const result = spawnSync("tar.exe", args, { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
}

async function fixture(directory) {
  const resources = path.join(directory, "resources");
  const foundry = path.join(resources, "app.asar.unpacked/node_modules/foundry-local-sdk/prebuilds/win32-x64");
  await mkdir(foundry, { recursive: true });
  await writeFile(path.join(directory, "Demo Creator.exe"), "fixture");
  for (const name of ["foundry_local_node.node", "foundry_local_preload.node", "foundry_local.dll", "onnxruntime.dll", "onnxruntime-genai.dll", "onnxruntime_providers_shared.dll"]) {
    await writeFile(path.join(foundry, name), "safe fixture");
  }
  const source = path.join(directory, "asar-source");
  await mkdir(path.join(source, "dist/main"), { recursive: true });
  await mkdir(path.join(source, "dist/licenses/dictation/windows-ml"), { recursive: true });
  await writeFile(path.join(source, "dist/main/release-setup.cjs"), JSON.stringify(manifest));
  await writeFile(path.join(source, "dist/licenses/foundry-local-sdk-LICENSE"), "fixture");
  await writeFile(path.join(source, "dist/licenses/copilot-sdk-LICENSE"), "fixture");
  await writeFile(path.join(source, "dist/licenses/dictation/windows-ml/license.txt"), "fixture");
  await asar.createPackage(source, path.join(resources, "app.asar"));
  return { resources, foundry };
}

async function archive(directory, name, files) {
  const stage = path.join(directory, name);
  for (const [entry, content] of Object.entries(files)) {
    const file = path.join(stage, entry);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  const output = path.join(directory, `${name}.tgz`);
  tar(["-czf", output, "-C", stage, "package"]);
  return output;
}

test("public archive inventory rejects restricted and unsupported artifacts", async (t) => {
  const directory = await temp(t);
  const { resources, foundry } = await fixture(directory);
  await verifyWindowsRelease(directory);
  const zip = path.join(directory, "fixture.zip");
  tar(["-a", "-cf", zip, "-C", directory, "Demo Creator.exe", "resources"]);
  verifyWindowsReleaseZip(zip);
  const restricted = path.join(foundry, "Microsoft.Windows.AI.MachineLearning.dll");
  await writeFile(restricted, "restricted");
  await assert.rejects(verifyWindowsRelease(directory), /Restricted dependency/);
  await rm(restricted);
  await writeFile(path.join(foundry, "MICROSOFT.WINDOWS.AI.MACHINELEARNING.DLL"), "restricted");
  await assert.rejects(verifyWindowsRelease(directory), /Restricted dependency/);
  await rm(path.join(foundry, "MICROSOFT.WINDOWS.AI.MACHINELEARNING.DLL"));
  const arm = path.join(resources, "app.asar.unpacked/node_modules/foundry-local-sdk/prebuilds/win32-arm64");
  await mkdir(arm, { recursive: true });
  await writeFile(path.join(arm, "foundry_local.dll"), "wrong architecture");
  await assert.rejects(verifyWindowsRelease(directory), /Unsupported Foundry architecture/);
});

test("dependency setup refuses consent and never downloads", async (t) => {
  const directory = await temp(t);
  await fixture(directory);
  let downloads = 0;
  await assert.rejects(setupReleaseDependencies({ root: directory, confirm: async () => false, download: async () => { downloads++; } }), /Setup stopped/);
  assert.equal(downloads, 0);
  await assert.rejects(setupReleaseDependencies({ root: directory, confirm: async () => true, verifyOnly: true }), /missing/);
});

test("direct launch requests setup only when required files are absent and ignores mutable pins", async (t) => {
  const directory = await temp(t);
  const { resources, foundry } = await fixture(directory);
  assert.equal(releaseSetupNeeded(directory), true);
  const copilot = path.join(resources, "copilot-runtime/win32-x64");
  await mkdir(copilot, { recursive: true });
  for (const name of Object.keys(manifest.copilot.files)) await writeFile(path.join(copilot, name), "fixture");
  assert.equal(releaseSetupNeeded(directory), true);
  for (const name of Object.keys(manifest.foundry.files)) await writeFile(path.join(foundry, name), "fixture");
  assert.equal(releaseSetupNeeded(directory), true);
  const fake = structuredClone(manifest);
  for (const item of [fake.copilot, fake.foundry]) {
    for (const name of Object.keys(item.files)) item.files[name] = createHash("sha256").update("fixture").digest("hex");
  }
  assert.equal(releaseSetupNeeded(directory, fake), false);
  await writeFile(path.join(copilot, "runtime.node"), "changed");
  assert.equal(releaseSetupNeeded(directory, fake), true);
  await writeFile(path.join(resources, "release-dependencies.json"), JSON.stringify({ copilot: { url: "https://example.com" } }));
  await assert.rejects(setupReleaseDependencies({ root: directory, confirm: async () => true, verifyOnly: true }), /missing/);
  assert.deepEqual(releaseUserDataArguments(["Demo Creator.exe", "--user-data-dir", "C:\\temp profile"]), ["--user-data-dir", "C:\\temp profile"]);
  assert.deepEqual(releaseUserDataArguments(["--user-data-dir=C:\\temp profile"]), ["--user-data-dir=C:\\temp profile"]);
});

test("setup verifies archives and inner files before installing, and skips healthy dependencies", async (t) => {
  const directory = await temp(t);
  const { resources } = await fixture(directory);
  const copilotFiles = Object.fromEntries(Object.keys(manifest.copilot.files).map((name) => [`${manifest.copilot.directory}/${name}`, `copilot:${name}`]));
  const foundryFiles = Object.fromEntries(Object.keys(manifest.foundry.files).map((name) => [`${manifest.foundry.directory}/${name}`, `foundry:${name}`]));
  const copilotArchive = await archive(directory, "copilot", copilotFiles);
  const foundryArchive = await archive(directory, "foundry", foundryFiles);
  const fake = structuredClone(manifest);
  fake.copilot.sha256 = await hashFile(copilotArchive);
  fake.foundry.sha512 = await hashFile(foundryArchive, "sha512", "base64");
  for (const item of [fake.copilot, fake.foundry]) {
    for (const name of Object.keys(item.files)) item.files[name] = createHash("sha256").update(`${item === fake.copilot ? "copilot" : "foundry"}:${name}`).digest("hex");
  }
  const calls = [];
  const download = async (url, destination) => {
    calls.push(url);
    await copyFile(url === fake.copilot.url ? copilotArchive : foundryArchive, destination);
  };
  await setupReleaseDependencies({ root: directory, confirm: async () => true, download, manifest: fake });
  assert.deepEqual(calls, [fake.copilot.url, fake.foundry.url]);
  for (const name of Object.keys(fake.copilot.files)) assert.equal(await readFile(path.join(resources, "copilot-runtime/win32-x64", name), "utf8"), `copilot:${name}`);
  for (const name of Object.keys(fake.foundry.files)) assert.equal(await readFile(path.join(resources, "app.asar.unpacked/node_modules/foundry-local-sdk/prebuilds/win32-x64", name), "utf8"), `foundry:${name}`);
  await setupReleaseDependencies({ root: directory, confirm: async () => { throw new Error("consent should not repeat"); }, verifyOnly: true, manifest: fake });
  await setupReleaseDependencies({ root: directory, confirm: async () => { throw new Error("consent should not repeat"); }, download: async () => { throw new Error("download should not repeat"); }, manifest: fake });
  const bad = path.join(directory, "bad.tgz");
  await writeFile(bad, "bad");
  await rm(path.join(resources, "copilot-runtime/win32-x64/copilot-runtime.exe"));
  await assert.rejects(setupReleaseDependencies({ root: directory, confirm: async () => true, copilotArchive: bad, manifest: fake }), /Integrity check failed for the copilot archive/);
  assert.equal(existsSync(path.join(resources, "copilot-runtime/win32-x64/copilot-runtime.exe")), false);
  const changed = await archive(directory, "changed", { ...copilotFiles, [`${manifest.copilot.directory}/runtime.node`]: "changed" });
  fake.copilot.sha256 = await hashFile(changed);
  await assert.rejects(setupReleaseDependencies({ root: directory, confirm: async () => true, copilotArchive: changed, manifest: fake }), /Integrity check failed for runtime.node/);
  assert.equal(existsSync(path.join(resources, "copilot-runtime/win32-x64/copilot-runtime.exe")), false);
});

test("extraction only accepts exact regular files and refuses duplicate or symlink entries", async (t) => {
  const directory = await temp(t);
  const file = `${manifest.foundry.directory}/Microsoft.Windows.AI.MachineLearning.dll`;
  const valid = await archive(directory, "valid", { [file]: "safe", "package/other": "outside" });
  const item = { ...manifest.foundry, files: { "Microsoft.Windows.AI.MachineLearning.dll": createHash("sha256").update("safe").digest("hex") } };
  const destination = path.join(directory, "destination");
  await extractReleasePayload(valid, item, destination);
  assert.equal(existsSync(path.join(destination, "other")), false);
  const duplicate = path.join(directory, "duplicate.tgz");
  tar(["-czf", duplicate, "-C", path.join(directory, "valid"), file, file]);
  await assert.rejects(extractReleasePayload(duplicate, item, destination), /Duplicate archive entry/);
});

test("pinned manifest matches existing SDK hashes and rejects untrusted URLs", async () => {
  assert.deepEqual(manifest.copilot.files, PINNED_RUNTIME_FILES);
  assert.equal(manifest.copilot.sha256, "b7377c7b6cff6f23592d46180be0c7c658668e3e6493678bc676884a130aebac");
  assert.equal(manifest.foundry.sha512, "1ATdplivZjFcrdT1rbiUht2ajK9nZtwJu2ygsT0mccGerOV8anBEXLjTBNPPQ+t8SrUAkqRyBdloxETToz6/1w==");
  assert.equal(manifest.foundry.files["Microsoft.Windows.AI.MachineLearning.dll"], "b401a47552a745755d65100828faefcf3df3895c759f96ac625ddf990711c8dd");
  await assert.rejects(downloadReleaseArchive("https://example.com/remote", "unused"), /Unsupported download host/);
  const packageFile = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  assert.equal(packageFile.scripts["package:win"], "npm run build && electron-builder --win dir");
});

test("current release metadata and setup guide agree with the package version", async () => {
  const packageFile = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const lock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8"));
  const guide = await readFile(path.join(root, "docs/how-to/setup-windows-release.md"), "utf8");
  assert.equal(lock.version, packageFile.version);
  assert.equal(lock.packages[""].version, packageFile.version);
  assert.ok(guide.includes(`release-public\\Demo-Creator-${packageFile.version}-win-x64.zip`));
});

test("vendor redirects stay on the official host and downloads use only successful responses", async (t) => {
  const directory = await temp(t);
  const destination = path.join(directory, "download");
  const packageFile = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  let calls = 0;
  await downloadReleaseArchive(manifest.copilot.url, destination, 5, async (_url, options) => {
    calls++;
    assert.equal(new Headers(options.headers).get("User-Agent"), `Demo-Creator-Windows-Setup/${packageFile.version}`);
    return calls === 1 ? new Response(null, { status: 302, headers: { location: "https://release-assets.githubusercontent.com/file" } }) : new Response("downloaded");
  });
  assert.equal(await readFile(destination, "utf8"), "downloaded");
  await assert.rejects(downloadReleaseArchive(manifest.foundry.url, destination, 5, async () => new Response(null, { status: 302, headers: { location: "https://github.com/file" } })), /Unsupported download redirect/);
  await assert.rejects(downloadReleaseArchive(manifest.copilot.url, destination, 5, async () => new Response(null, { status: 403 })), /HTTP 403/);
  calls = 0;
  await downloadReleaseArchive(manifest.foundry.mirror, destination, 5, async () => {
    calls++;
    return calls === 1 ? new Response(null, { status: 302, headers: { location: "https://6puvsblobprodcus437.vsblob.vsassets.io/file" } }) : new Response("mirror");
  });
  assert.equal(await readFile(destination, "utf8"), "mirror");
  await assert.rejects(downloadReleaseArchive(manifest.foundry.mirror, destination, 5, async () => new Response(null, { status: 302, headers: { location: "https://example.com/file" } })), /Unsupported download redirect/);
});

test("only Foundry falls back to the pinned Microsoft npm mirror", async (t) => {
  const directory = await temp(t);
  const destination = path.join(directory, "download");
  assert.equal(await downloadReleaseDependency(manifest.foundry, destination, async (url) => {
    if (url === manifest.foundry.url) throw new Error("TLS failure");
    assert.equal(url, manifest.foundry.mirror);
  }), manifest.foundry.mirror);
  await assert.rejects(downloadReleaseDependency(manifest.copilot, destination, async () => { throw new Error("GitHub failure"); }), /GitHub failure/);
});
