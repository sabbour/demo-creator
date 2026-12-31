import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const asar = require("@electron/asar");
const denied = new Set([
  "copilot-runtime.exe", "runtime.node", "MicrosoftAuthClientCore.dll",
  "MicrosoftAuthClientCore.dll.stamp.json", "OneAuthInterop.LICENSE.txt",
  "Unicode.LICENSE.txt", "Microsoft.Windows.AI.MachineLearning.dll",
].map((name) => name.toLowerCase()));
const normalize = (name) => name.replace(/^[\\/]+/, "").replace(/\\/g, "/");
const safeFoundry = [
  "foundry_local_node.node", "foundry_local_preload.node", "foundry_local.dll",
  "onnxruntime.dll", "onnxruntime-genai.dll", "onnxruntime_providers_shared.dll",
];

export async function verifyWindowsRelease(root, installed = false) {
  if (!existsSync(path.join(root, "Demo Creator.exe"))) throw new Error("Missing Demo Creator.exe.");
  const resources = path.join(root, "resources");
  const archive = path.join(resources, "app.asar");
  if (!existsSync(archive)) throw new Error("Missing resources/app.asar.");
  const all = new Set();
  async function walk(directory, prefix = "") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) await walk(path.join(directory, entry.name), `${name}/`);
      else if (entry.isFile()) all.add(name);
      else if (entry.isSymbolicLink()) throw new Error(`Unexpected release symlink: ${name}`);
    }
  }
  await walk(resources);
  const packed = asar.listPackage(archive);
  for (const name of packed) all.add(normalize(name));
  const expected = JSON.parse(await readFile(new URL("./manifest.json", import.meta.url), "utf8"));
  const allowed = new Set([
    ...Object.keys(expected.copilot.files).map((name) => `copilot-runtime/win32-x64/${name}`),
    ...Object.keys(expected.foundry.files).map((name) => `app.asar.unpacked/node_modules/foundry-local-sdk/prebuilds/win32-x64/${name}`),
  ].map((name) => name.toLowerCase()));
  for (const name of all) {
    const lower = name.toLowerCase();
    if (lower === "release-dependencies.json" || lower.endsWith("/release-dependencies.json")) throw new Error("Mutable release dependency manifest in public package.");
    if (denied.has(path.basename(lower)) && !(installed && allowed.has(lower))) throw new Error(`Restricted dependency in public release: ${name}`);
    if (/foundry-local-sdk\/prebuilds\/(?!win32-x64(?:\/|$))[^/]+/i.test(lower)) {
      throw new Error(`Unsupported Foundry architecture in public release: ${name}`);
    }
    if (lower.includes("copilot-sdk-win32-x64/")) throw new Error(`Duplicate Copilot runtime package in public release: ${name}`);
  }
  const foundry = "node_modules/foundry-local-sdk/prebuilds/win32-x64/";
  for (const name of safeFoundry) {
    if (!all.has(`app.asar.unpacked/${foundry}${name}`)) throw new Error(`Missing unpacked Foundry dependency: ${name}`);
  }
  if (installed) {
    for (const name of allowed) {
      const file = path.join(resources, name);
      const hash = name.startsWith("copilot-runtime/") ? Object.entries(expected.copilot.files).find(([file]) => file.toLowerCase() === path.basename(name))?.[1] : Object.entries(expected.foundry.files).find(([file]) => file.toLowerCase() === path.basename(name))?.[1];
      if (!existsSync(file) || createHash("sha256").update(await readFile(file)).digest("hex") !== hash) {
        throw new Error(`Missing or changed installed dependency: ${name}`);
      }
    }
  }
  const setupPath = packed.find((name) => normalize(name) === "dist/main/release-setup.cjs");
  if (!setupPath) throw new Error("Missing bundled dependency setup.");
  const setup = asar.extractFile(archive, setupPath.replace(/^[\\/]+/, "")).toString("utf8");
  if (!setup.includes(expected.copilot.sha256) || !setup.includes(expected.foundry.sha512) || !setup.includes(expected.copilot.oneAuthTerms)) throw new Error("Bundled setup does not include the pinned vendor data.");
  for (const name of ["copilot-sdk-LICENSE", "foundry-local-sdk-LICENSE", "dictation/windows-ml/license.txt"]) {
    if (!all.has(`app.asar.unpacked/dist/licenses/${name}`) && !all.has(`dist/licenses/${name}`)) {
      throw new Error(`Missing dependency notice: ${name}`);
    }
  }
}

export function verifyWindowsReleaseZip(zip) {
  const result = spawnSync("tar.exe", ["-tf", zip], { encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Windows tar.exe could not inspect the ZIP: ${result.stderr.trim()}`);
  const names = new Set();
  for (const entry of result.stdout.split(/\r?\n/).filter(Boolean)) {
    const name = normalize(entry).replace(/^\.\//, "");
    if (name.endsWith("/")) continue;
    if (names.has(name.toLowerCase())) throw new Error(`Duplicate ZIP entry: ${name}`);
    names.add(name.toLowerCase());
    if (denied.has(path.basename(name).toLowerCase())) throw new Error(`Restricted ZIP entry: ${name}`);
    if (/foundry-local-sdk\/prebuilds\/(?!win32-x64(?:\/|$))[^/]+/i.test(name)) throw new Error(`Unsupported Foundry ZIP entry: ${name}`);
  }
  for (const name of ["demo creator.exe", "resources/app.asar", ...safeFoundry.map((file) => `resources/app.asar.unpacked/node_modules/foundry-local-sdk/prebuilds/win32-x64/${file.toLowerCase()}`)]) {
    if (!names.has(name)) throw new Error(`Missing ZIP entry: ${name}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await verifyWindowsRelease(process.argv[2] ?? path.join(process.cwd(), "release-public", "win-unpacked"), process.argv.includes("--installed"));
}
