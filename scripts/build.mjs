import { build } from "esbuild";
import { loadPolicy } from "@open-policy-agent/opa-wasm";
import { spawnSync } from "node:child_process";
import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { ensureWebView2Sdk } from "./webview2-sdk.mjs";

const root = process.cwd();
const output = resolve(root, "dist");

const sdkPackage = process.platform === "win32" ? await ensureWebView2Sdk(root) : undefined;

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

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
await cp(permissionsPolicyPath, resolve(output, "main", "permissions-policy.wasm"));
await mkdir(resolve(output, "licenses"), { recursive: true });
await cp(resolve(root, "node_modules", "@open-policy-agent", "opa-wasm", "LICENSE"),
  resolve(output, "licenses", "opa-wasm-LICENSE"));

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
}

await build({
  entryPoints: ["src/main/index.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron", "@github/copilot-sdk", "@microsoft/mxc-sdk", "@resvg/resvg-js", "playwright-core"],
  outfile: "dist/main/index.js"
});

await build({
  entryPoints: ["src/preload/index.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron"],
  outfile: "dist/preload/index.cjs"
});

await build({
  entryPoints: ["src/main/pack-preview-helper.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron", "@microsoft/mxc-sdk"],
  outfile: "dist/main/pack-preview-helper.js"
});
await mkdir(resolve(output, "pack-preview-helper-app"), { recursive: true });
await cp("src/main/pack-preview-helper-app/package.json", "dist/pack-preview-helper-app/package.json");
await build({
  entryPoints: ["src/preload/pack-preview.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron"],
  outfile: "dist/preload/pack-preview.cjs"
});
await build({
  entryPoints: ["src/main/pack-preview-bootstrap.ts"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: ["chrome132"],
  outfile: "dist/renderer/pack-preview-bootstrap.js"
});

await build({
  entryPoints: ["src/renderer/index.ts"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: ["chrome132"],
  outfile: "dist/renderer/index.js"
});

await mkdir(resolve(output, "renderer"), { recursive: true });
await cp("src/renderer/index.html", "dist/renderer/index.html");
await cp("src/renderer/styles.css", "dist/renderer/styles.css");
await cp("src/renderer/pack-creator.css", "dist/renderer/pack-creator.css");
await cp("src/renderer/icon-licenses.txt", "dist/renderer/icon-licenses.txt");
await cp("THIRD_PARTY_NOTICES.md", "dist/THIRD_PARTY_NOTICES.md");
