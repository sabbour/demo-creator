import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(
  process.env.USERPROFILE,
  ".copilot", "session-state", "9507db5d-f446-4160-9009-249970e92390",
  "files", "component-editor",
);
await build({
  entryPoints: [path.join(root, "scripts", "component-pack-editor-harness.ts")],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: ["chrome132"],
  outfile: path.join(root, "scripts", "component-pack-editor-harness.js"),
});
await mkdir(output, { recursive: true });
const assets = path.join(output, "assets");
await mkdir(assets, { recursive: true });
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png" };
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const componentIds = [
  "resource-group-picker", "command-bar", "resource-grid", "validation-message",
  "location-selector", "status-badge", "breadcrumb", "wizard-steps",
  "resource-overview", "page-title", "subscription-picker", "storage-name-field",
];
const stateIds = [
  "default", "hover", "focus-visible", "pressed", "open",
  "selected", "disabled", "invalid", "loading", "empty",
];
const mockComponents = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await mockComponents.goto(`file:///${path.join(root, ".impeccable", "mocks", "component-pack-editor-final-components.html").replaceAll("\\", "/")}`);
for (const [componentIndex, componentId] of componentIds.entries()) {
  await mockComponents.locator(`[data-action="component-${componentIndex}"]`).click();
  for (const [stateIndex, stateId] of stateIds.entries()) {
    await mockComponents.locator(`[data-action="state-${stateIndex}"]`).click();
    const original = mockComponents.locator(".pane.original .pick, .pane.original .placeholder").first();
    const rebuilt = mockComponents.locator(".pane.rebuilt .pick, .pane.rebuilt .placeholder").first();
    await original.screenshot({ path: path.join(assets, `evidence-${componentId}-${stateId}-desktop.png`) });
    await rebuilt.screenshot({ path: path.join(assets, `rebuild-${componentIndex}-${stateId}.png`) });
  }
}
await mockComponents.close();
const patternIds = [
  "storage-accounts", "storage-overview", "create-storage-account",
  "networking-settings", "tags-side-panel",
];
for (const [profileId, profileName] of [
  ["desktop", "Desktop · 1440 px"],
  ["narrow", "Narrow · 640 px"],
]) {
  const mockPatterns = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await mockPatterns.goto(`file:///${path.join(root, ".impeccable", "mocks", "component-pack-editor-final-patterns.html").replaceAll("\\", "/")}`);
  await mockPatterns.locator('[data-select="profile"]').selectOption(profileName);
  for (const [patternIndex, patternId] of patternIds.entries()) {
    await mockPatterns.locator(`[data-action="pattern-${patternIndex}"]`).click();
    await mockPatterns.locator(".pane.original .portal").screenshot({
      path: path.join(assets, `evidence-pattern-${patternId}-${profileId}.png`),
    });
    await mockPatterns.locator(".pane.rebuilt .portal").screenshot({
      path: path.join(assets, `rebuild-pattern-${patternId}-${profileId}.png`),
    });
  }
  await mockPatterns.close();
}
const server = createServer(async (request, response) => {
  try {
    const requested = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    const assetName = requested.match(/^\/fixture-assets\/(.+)\.png$/u)?.[1];
    const relative = requested.replace(/^\/+/u, "");
    const file = assetName
      ? path.join(assets, `${decodeURIComponent(assetName)}.png`)
      : path.resolve(root, relative);
    if (!assetName && !file.startsWith(root + path.sep)) throw new Error("Invalid path.");
    const bytes = await readFile(file);
    response.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream" });
    response.end(bytes);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;
try {
  for (const [name, width] of [["overview", 1600], ["components", 1600], ["patterns", 1600], ["narrow", 680]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
    page.on("response", (response) => {
      if (!response.ok()) console.error(response.status(), response.url());
    });
    await page.goto(
      `http://127.0.0.1:${port}/scripts/component-pack-editor-harness.html?mode=${name}`,
      { waitUntil: "load" },
    );
    await page.waitForTimeout(800);
    if (name === "components") {
      const loaded = await page.locator(".component-pack-state-image").count();
      if (loaded < 10) throw new Error(`Only ${loaded} component-state previews loaded.`);
    }
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(path.join(root, "scripts", "component-pack-editor-harness.js"), { force: true });
}
