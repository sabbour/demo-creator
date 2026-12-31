import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { Arch, build, Platform } from "electron-builder";
import { verifyWindowsRelease, verifyWindowsReleaseZip } from "./windows-release/verify.mjs";

const root = process.cwd();
const output = path.join(root, "release-public");
const packageFile = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const restricted = [
  "!**/copilot-sdk-win32-x64/**",
  "!**/copilot-runtime/**",
  "!**/Microsoft.Windows.AI.MachineLearning.dll",
  "!**/prebuilds/{darwin-*,linux-*,win32-arm64}/**",
];
const config = {
  directories: { output },
  files: restricted,
};
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await build({ targets: Platform.WINDOWS.createTarget("dir", Arch.x64), config, publish: "never" });
const unpacked = path.join(output, "win-unpacked");
await verifyWindowsRelease(unpacked);
const zip = path.join(output, `Demo-Creator-${packageFile.version}-win-x64.zip`);
const result = spawnSync("tar.exe", ["-a", "-c", "-f", zip, "-C", unpacked, "."], { stdio: "inherit", windowsHide: true });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error("Windows tar.exe failed to create the release ZIP.");
verifyWindowsReleaseZip(zip);
console.log(`Windows release: ${zip}`);
