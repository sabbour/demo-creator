import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const root = process.cwd();
const sdkRoot = resolve(root, "third-party", "copilot-sdk", "nodejs");
const srcRoot = join(sdkRoot, "src");
const distRoot = join(sdkRoot, "dist");
const cjsRoot = join(distRoot, "cjs");

export const PINNED_RUNTIME_BUILD = "1.0.124-3";

export const PINNED_RUNTIME_FILES = Object.freeze({
  "copilot-runtime.exe": "c13efce78db7d88cd8ae130ac6eee243ef62c13fc1882a8a2fd67a212f138d36",
  "runtime.node": "5c25d4e62eb07f37897c8cf9456dfc14e7e5f278866cd511d4a4ce8704201488",
  "MicrosoftAuthClientCore.dll": "83646c4086a94932d75e2d41f6589b49e549df4dadad8c1fe877f1e0f2c3930d",
  "MicrosoftAuthClientCore.dll.stamp.json": "5da4e1857fcebf1af66e13679a4389391e22395f9af2f4157455dfb9b50a3cd1",
  "OneAuthInterop.LICENSE.txt": "0fe665c2ada5962fd01190ab5b2947b9a9d2c625a9f8225577441eb3256e14e3",
  "Unicode.LICENSE.txt": "e7a93b009565cfce55919a381437ac4db883e9da2126fa28b91d12732bc53d96",
});

function collectTsFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      files.push(full);
    }
  }
  return files;
}

export function verifyRuntimeDirectory(dir, expectedFiles = PINNED_RUNTIME_FILES) {
  for (const [fileName, expectedSha256] of Object.entries(expectedFiles)) {
    const filePath = join(dir, fileName);
    if (!existsSync(filePath)) {
      throw new Error(`Required Copilot runtime file "${fileName}" is missing at ${filePath}.`);
    }
    const actualSha256 = createHash("sha256").update(readFileSync(filePath)).digest("hex");
    if (actualSha256 !== expectedSha256) {
      throw new Error(
        `Copilot runtime file "${fileName}" at ${filePath} failed SHA-256 verification (expected ${expectedSha256}, got ${actualSha256}).`,
      );
    }
  }
}

export async function prepareVendoredCopilotSdk({ release = false } = {}) {
  const tscResult = spawnSync(
    process.execPath,
    [resolve(root, "node_modules", "typescript", "bin", "tsc"), "-p", join(sdkRoot, "tsconfig.json")],
    { cwd: root, stdio: "inherit", windowsHide: true },
  );
  if (tscResult.error) throw tscResult.error;
  if (tscResult.status !== 0) {
    throw new Error("Failed to emit TypeScript declarations for vendored @microsoft/copilot-sdk.");
  }

  const entryPoints = collectTsFiles(srcRoot);
  await build({
    entryPoints,
    outdir: distRoot,
    outbase: srcRoot,
    format: "esm",
    platform: "node",
    target: "node20.19",
    sourcemap: false,
  });
  await build({
    entryPoints,
    outdir: cjsRoot,
    outbase: srcRoot,
    format: "cjs",
    platform: "node",
    target: "node20.19",
    sourcemap: false,
  });
  mkdirSync(cjsRoot, { recursive: true });
  writeFileSync(join(cjsRoot, "package.json"), JSON.stringify({ type: "commonjs" }, null, 2) + "\n");

  if (process.platform === "win32" && !release) {
    ensureWin32Runtime();
  }
}

function ensureWin32Runtime() {
  const packagedRuntimeDir = resolve(root, "dist", "copilot-runtime", "win32-x64");
  const devPkgRoot = resolve(root, "node_modules", "@microsoft", "copilot-sdk-win32-x64");
  const devPrebuildDir = join(devPkgRoot, "prebuilds", "win32-x64");

  const localAppData = process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? "", "AppData", "Local");
  const sourceDir = join(localAppData, "copilot-sdk", "cli", PINNED_RUNTIME_BUILD);
  if (!existsSync(sourceDir)) {
    throw new Error(
      `Pinned Copilot runtime build "${PINNED_RUNTIME_BUILD}" not found at ${sourceDir}.`,
    );
  }
  verifyRuntimeDirectory(sourceDir);

  for (const targetDir of [packagedRuntimeDir, devPrebuildDir]) {
    mkdirSync(targetDir, { recursive: true });
    for (const file of Object.keys(PINNED_RUNTIME_FILES)) {
      cpSync(join(sourceDir, file), join(targetDir, file));
    }
    verifyRuntimeDirectory(targetDir);
  }

  writeFileSync(
    join(devPkgRoot, "package.json"),
    JSON.stringify({ name: "@microsoft/copilot-sdk-win32-x64", version: "1.0.124", os: ["win32"], cpu: ["x64"] }, null, 2) + "\n",
  );
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("prepare-vendored-copilot-sdk.mjs")) {
  await prepareVendoredCopilotSdk();
}
