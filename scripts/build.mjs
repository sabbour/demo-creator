import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { ensureWebView2Sdk } from "./webview2-sdk.mjs";
import { prepareVendoredCopilotSdk } from "./prepare-vendored-copilot-sdk.mjs";

const root = process.cwd();
const output = resolve(root, "dist");

const sdkPackage = process.platform === "win32" ? await ensureWebView2Sdk(root) : undefined;
const { build } = await import("esbuild");
const { loadPolicy } = await import("@open-policy-agent/opa-wasm");
const { buildPackRuntime } = await import("./pack-build-runtime.mjs");

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await prepareVendoredCopilotSdk({ release: process.argv.includes("--release") });
if (process.argv.includes("--release")) await mkdir(resolve(output, "copilot-runtime", "win32-x64"), { recursive: true });

const permissionsPolicyPath = resolve(root, "src", "main", "permissions-policy.wasm");
const permissionsPolicy = await loadPolicy(await readFile(permissionsPolicyPath));
const policyInput = {
  capability: "network.fetch",
  target: "https://policy-check.invalid",
  facts: {
    kind: "network.fetch",
    origin: "https://policy-check.invalid",
    protocol: "https:",
    method: "GET",
    hasCredentials: false,
    httpAllowed: false
  },
  grants: []
};
const approval = permissionsPolicy.evaluate(policyInput)?.[0]?.result;
const allowed = permissionsPolicy.evaluate({
  ...policyInput,
  grants: [{
    capability: "network.fetch",
    target: "https://policy-check.invalid",
    scope: "always"
  }]
})?.[0]?.result;
const invalid = permissionsPolicy.evaluate({
  ...policyInput,
  facts: { ...policyInput.facts, hasCredentials: true },
  grants: [{
    capability: "network.fetch",
    target: "https://policy-check.invalid",
    scope: "always"
  }]
})?.[0]?.result;
if (approval?.outcome !== "request-approval" ||
    allowed?.outcome !== "allow" ||
    invalid?.outcome !== "deny" ||
    invalid?.reason !== "invalid-network-request") {
  throw new Error("The compiled OPA permissions policy failed its build check.");
}
await mkdir(resolve(output, "main"), { recursive: true });
await cp("src/main/pack-build-worker-package.json", resolve(output, "main", "package.json"));
await cp(permissionsPolicyPath, resolve(output, "main", "permissions-policy.wasm"));
await mkdir(resolve(output, "licenses"), { recursive: true });
await cp(resolve(root, "node_modules", "@open-policy-agent", "opa-wasm", "LICENSE"),
  resolve(output, "licenses", "opa-wasm-LICENSE"));
await cp(resolve(root, "node_modules", "foundry-local-sdk", "LICENSE"),
  resolve(output, "licenses", "foundry-local-sdk-LICENSE"));
await cp(resolve(root, "third-party", "copilot-sdk", "LICENSE"),
  resolve(output, "licenses", "copilot-sdk-LICENSE"));
await cp(resolve(root, "third-party", "dictation"), resolve(output, "licenses", "dictation"), { recursive: true });
for (const name of ["yauzl", "pend", "buffer-crc32", "tldts", "tldts-core"]) {
  await cp(resolve(root, "node_modules", name, "LICENSE"), resolve(output, "licenses", `${name}-LICENSE`));
}

if (process.platform === "win32") {
  const sdkNotices = resolve(output, "licenses", "webview2");
  await mkdir(sdkNotices, { recursive: true });
  await cp(resolve(sdkPackage, "LICENSE.txt"), resolve(sdkNotices, "LICENSE.txt"));
  await cp(resolve(sdkPackage, "NOTICE.txt"), resolve(sdkNotices, "NOTICE.txt"));
  const nativeRoot = resolve(root, "native", "video-tools-paths");
  const electronVersion = JSON.parse(await readFile(resolve(root, "node_modules", "electron", "package.json"), "utf8")).version;
  const nodeGyp = resolve(root, "node_modules", "node-gyp", "bin", "node-gyp.js");
  const result = spawnSync(process.execPath, [
    nodeGyp, "rebuild", "--directory", nativeRoot,
    `--target=${electronVersion}`, "--dist-url=https://electronjs.org/headers"
  ], { cwd: root, stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("The Windows video-tool path helper did not build for this Electron version.");
  const nativeOutput = resolve(output, "native");
  await mkdir(nativeOutput, { recursive: true });
  await cp(resolve(nativeRoot, "build", "Release", "video-tools-paths.node"),
    resolve(nativeOutput, "video-tools-paths.node"));
  const browserRoot = resolve(root, "native", "webview2-host");
  const browserBuild = spawnSync(process.execPath, [
    nodeGyp, "rebuild", "--directory", browserRoot,
    `--target=${electronVersion}`, "--dist-url=https://electronjs.org/headers"
  ], { cwd: root, stdio: "inherit", windowsHide: true });
  if (browserBuild.error) throw browserBuild.error;
  if (browserBuild.status !== 0) throw new Error("The Windows reference browser host did not build for this Electron version.");
  await cp(resolve(browserRoot, "build", "Release", "webview2_host.node"),
    resolve(nativeOutput, "webview2_host.node"));
  const voiceSupervisorRoot = resolve(root, "native", "voice-process-supervisor");
  const voiceSupervisorBuild = spawnSync(process.execPath, [
    nodeGyp, "rebuild", "--directory", voiceSupervisorRoot,
    `--target=${electronVersion}`, "--dist-url=https://electronjs.org/headers"
  ], { cwd: root, stdio: "inherit", windowsHide: true });
  if (voiceSupervisorBuild.error) throw voiceSupervisorBuild.error;
  if (voiceSupervisorBuild.status !== 0) throw new Error("The Windows voice process supervisor did not build.");
  const helperPath = resolve(nativeOutput, "voice-process-supervisor.exe");
  await cp(resolve(voiceSupervisorRoot, "build", "Release", "voice-process-supervisor.exe"), helperPath);
  const helperBytes = await readFile(helperPath);
  await writeFile(resolve(nativeOutput, "voice-process-supervisor.manifest.json"), JSON.stringify({
    schemaVersion: 1,
    fileName: "voice-process-supervisor.exe",
    byteLength: helperBytes.byteLength,
    sha256: createHash("sha256").update(helperBytes).digest("hex")
  }, null, 2) + "\n");
}

await build({
  entryPoints: ["src/main/index.ts"],
  bundle: true,
  define: { "process.env.NODE_ENV": "\"production\"" },
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron", "esbuild", "@microsoft/copilot-sdk", "@microsoft/mxc-sdk", "@resvg/resvg-js", "playwright-core"],
  outfile: "dist/main/index.js"
});
await build({
  entryPoints: ["src/main/release-setup.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20.19",
  outfile: "dist/main/release-setup.cjs"
});

await build({
  entryPoints: ["src/main/app.ts"],
  bundle: true,
  define: { "process.env.NODE_ENV": "\"production\"" },
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron", "esbuild", "@microsoft/copilot-sdk", "@microsoft/mxc-sdk", "@resvg/resvg-js", "playwright-core"],
  outfile: "dist/main/app.js"
});

await build({
  entryPoints: ["src/main/voice-foundry-worker.mts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20.19",
  external: ["foundry-local-sdk"],
  outfile: "dist/main/voice-foundry-worker.mjs"
});

await build({
  entryPoints: ["src/preload/index.ts"],
  bundle: true,
  define: { "process.env.NODE_ENV": "\"production\"" },
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron"],
  outfile: "dist/preload/index.cjs"
});

await build({
  entryPoints: ["src/main/pack-build-worker-entry.ts"],
  bundle: true,
  define: { "process.env.NODE_ENV": "\"production\"" },
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["esbuild", "@resvg/resvg-js"],
  outfile: "dist/main/pack-build-worker.js"
});
await build({
  entryPoints: ["src/main/file-download-worker.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20.19",
  outfile: "dist/main/file-download-worker.js"
});
if (process.platform === "win32") {
  const runtimeArtifacts = await buildPackRuntime(root, output);
  const workerArtifacts = [
    "dist/main/pack-build-worker.js",
    "dist/main/file-download-worker.js",
    "dist/main/package.json",
    "node_modules/@esbuild/win32-x64/esbuild.exe",
    ...runtimeArtifacts,
    "node_modules/@resvg/resvg-js/index.js",
    "node_modules/@resvg/resvg-js/js-binding.js",
    "node_modules/@resvg/resvg-js-win32-x64-msvc/resvgjs.win32-x64-msvc.node",
  ];
  const compilerVersion = JSON.parse(await readFile(resolve(root, "node_modules", "esbuild", "package.json"), "utf8")).version;
  await writeFile(resolve(output, "main", "pack-build-worker.manifest.json"), JSON.stringify({
    schemaVersion: 1,
    compilerVersion,
    artifacts: await Promise.all(workerArtifacts.map(async (artifactPath) => {
      const bytes = await readFile(resolve(root, ...artifactPath.split("/")));
      return {
        path: artifactPath,
        byteLength: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex")
      };
    }))
  }, null, 2) + "\n");
}
await build({
  entryPoints: ["src/preload/pack-preview.ts"],
  bundle: true,
  define: { "process.env.NODE_ENV": "\"production\"" },
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron"],
  outfile: "dist/preload/pack-preview.cjs"
});
await build({
  entryPoints: ["src/main/pack-preview-bootstrap.ts"],
  bundle: true,
  define: { "process.env.NODE_ENV": "\"production\"" },
  platform: "browser",
  format: "iife",
  target: ["chrome132"],
  outfile: "dist/renderer/pack-preview-bootstrap.js"
});

await build({
  entryPoints: ["src/renderer/index.ts"],
  bundle: true,
  define: { "process.env.NODE_ENV": "\"production\"" },
  platform: "browser",
  format: "iife",
  target: ["chrome132"],
  outfile: "dist/renderer/index.js"
});

await build({
  entryPoints: ["src/renderer/agent-cursor-overlay.ts"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: ["chrome132"],
  outfile: "dist/renderer/agent-cursor-overlay.js"
});

await mkdir(resolve(output, "renderer"), { recursive: true });
await cp("src/renderer/index.html", "dist/renderer/index.html");
await cp("src/renderer/agent-cursor-overlay.html", "dist/renderer/agent-cursor-overlay.html");
await cp("src/renderer/agent-cursor-overlay.css", "dist/renderer/agent-cursor-overlay.css");
await cp("src/renderer/styles.css", "dist/renderer/styles.css");
await cp("src/renderer/pack-creator.css", "dist/renderer/pack-creator.css");
await mkdir(resolve(output, "renderer", "component-pack-editor"), { recursive: true });
await cp(
  "src/renderer/component-pack-editor/component-pack-editor.css",
  "dist/renderer/component-pack-editor/component-pack-editor.css",
);
await cp("src/renderer/icon-licenses.txt", "dist/renderer/icon-licenses.txt");
await cp("THIRD_PARTY_NOTICES.md", "dist/THIRD_PARTY_NOTICES.md");

const inputPaths = [...new Set([
  ...(await listFiles(resolve(root, "src"))),
  ...(await listFiles(resolve(root, "scripts"))),
  ...(await listFiles(resolve(root, "third-party", "dictation"))),
  ...(await listFiles(resolve(root, "native"), true)),
  resolve(root, "package.json"),
  resolve(root, "package-lock.json"),
  resolve(root, "THIRD_PARTY_NOTICES.md"),
])].sort();
const outputPaths = (await listFiles(output)).filter((path) =>
  path !== resolve(output, "main", "pack-native-build.manifest.json"),
);
const hashFiles = async (paths) => {
  const records = [];
  for (const path of paths) {
    const bytes = await readFile(path);
    records.push({
      path: relative(root, path).split(sep).join("/"),
      byteLength: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  return records;
};
await writeFile(resolve(output, "main", "pack-native-build.manifest.json"), JSON.stringify({
  schemaVersion: 1,
  inputs: await hashFiles(inputPaths),
  outputs: await hashFiles(outputPaths),
}, null, 2) + "\n");

async function listFiles(directory, skipBuildDirectories = false) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (skipBuildDirectories && entry.isDirectory() && ["build", "node_modules"].includes(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(path, skipBuildDirectories));
    else files.push(path);
  }
  return files;
}
