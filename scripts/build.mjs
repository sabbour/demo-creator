import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const output = resolve(root, "dist");

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

await build({
  entryPoints: ["src/main/index.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20.19",
  external: ["electron", "@github/copilot-sdk", "@resvg/resvg-js"],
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
await cp("src/renderer/icon-licenses.txt", "dist/renderer/icon-licenses.txt");
await cp("THIRD_PARTY_NOTICES.md", "dist/THIRD_PARTY_NOTICES.md");
