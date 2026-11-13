import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const root = path.resolve(".");
const fixture = path.join(root, "test", `pack-app-${randomUUID()}`);
const userData = path.join(fixture, "user-data");
const scratch = path.join(fixture, "scratch");
await mkdir(userData, { recursive: true });
await mkdir(scratch, { recursive: true });
const projectPath = path.join(fixture, "demo.yaml");
await writeFile(projectPath, JSON.stringify({
  schemaVersion: 1, id: "pack-smoke-project", name: "Fixture project",
  description: "Project preserved during Pack creation.", references: [], editions: []
}));
await writeFile(path.join(userData, "recent-projects.json"), JSON.stringify({
  schemaVersion: 1, entries: [{ name: "Fixture project", projectFilePath: projectPath }]
}));
let visits = 0;
const server = createServer((_request, response) => {
  visits++;
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><title>Local Pack fixture</title><p>Local Pack fixture</p>");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = `http://127.0.0.1:${server.address().port}/`;
let app;
let pending = [];
try {
  app = await electron.launch({
    executablePath: require("electron"),
    args: [root, `--user-data-dir=${userData}`],
    env: { ...process.env, TEMP: scratch, TMP: scratch }
  });
  const actualUserData = await app.evaluate(({ app }) => app.getPath("userData"));
  assert.equal(path.resolve(actualUserData).toLowerCase(), userData.toLowerCase(), "App did not use fixture user data");
  const actualScratch = await app.evaluate(({ app }) => app.getPath("temp"));
  assert.equal(path.resolve(actualScratch).toLowerCase(), scratch.toLowerCase(), "App did not use fixture scratch");
  const page = await app.firstWindow();
  await page.getByRole("button", { name: "Open Fixture project" }).click();
  await page.locator("#project-name").fill("Edited fixture project");
  await page.getByRole("button", { name: "New Pack", exact: true }).click();
  await page.getByRole("heading", { name: "Pack workspace", exact: true }).first().waitFor();
  assert.equal(await page.locator("#chat-panel").isVisible(), false, "Pack must not use the project chat");
  await page.getByLabel("Product ID").fill("fixture-product");
  await page.getByLabel("Product name").fill("Fixture product");
  await page.getByLabel("Creation request").fill("Create a fixture screen.");
  await page.getByLabel("Surface ID").fill("overview");
  await page.getByLabel("Surface description").fill("Fixture surface");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.locator("#content").getByRole("button", { name: "Close workspace" }).waitFor();
  await page.locator("#content").getByRole("button", { name: "References", exact: true }).click();
  await page.getByLabel("Website address").fill(address);
  await page.locator("#content").getByRole("button", { name: "Add reference" }).click();
  await page.getByText(address, { exact: true }).waitFor();
  const oldOwner = await page.evaluate(() => window.demoCreator.packWorkspace.owner());
  await page.getByRole("button", { name: "Back", exact: true }).click();
  assert.equal(await page.locator("#chat-panel").isVisible(), true, "Project chat did not return");
  assert.equal(await page.locator("#project-name").inputValue(), "Edited fixture project",
    "The open project edit was not preserved");
  await page.getByRole("button", { name: "New Pack", exact: true }).click();
  await page.getByRole("button", { name: "Fixture product" }).click();
  await page.locator("#content").getByRole("button", { name: "Close workspace" }).waitFor();
  await page.locator("#content").getByRole("button", { name: "References", exact: true }).click();
  await page.getByText(address, { exact: true }).waitFor();
  const staleError = await page.evaluate(async (previous) => {
    const owner = await window.demoCreator.packWorkspace.owner();
    const [reference] = await window.demoCreator.packWorkspace.references(owner);
    try {
      await window.demoCreator.packWorkspace.openReference(reference.referenceId, previous);
      return "";
    } catch (error) {
      return String(error);
    }
  }, oldOwner);
  assert.match(staleError, /owner changed/i);
  console.log("PASS: real app created, saved, and reopened a standalone Pack and URL.");
  await page.evaluate(() => {
    window.__packSmokeStates = [];
    window.demoCreator.referenceBrowser.onStateChangedV3((state) => window.__packSmokeStates.push(state));
  });
  await page.getByRole("button", { name: "Open in browser" }).click();
  await page.getByRole("region", { name: "Website viewport" }).waitFor({ timeout: 20_000 });
  await page.getByRole("region", { name: "Website viewport" }).scrollIntoViewIfNeeded();
  const browserAddress = page.getByRole("textbox", { name: "Website address" });
  await browserAddress.waitFor({ state: "visible" });
  assert.ok((await browserAddress.inputValue()).startsWith(address),
    "The browser address bar did not show the current page.");
  const layout = await page.evaluate(() => {
    const bounds = (selector) => {
      const { top, bottom } = document.querySelector(selector).getBoundingClientRect();
      return { top, bottom };
    };
    return {
      host: bounds("#browser-host"),
      panel: bounds("#shared-browser-panel"),
      viewport: bounds("#m1d-reference-browser-viewport"),
      status: bounds("#m1d-reference-browser-status")
    };
  });
  assert.ok(Math.abs(layout.host.bottom - layout.panel.bottom) <= 1, JSON.stringify(layout));
  assert.ok(Math.abs(layout.viewport.bottom - layout.status.top) <= 1, JSON.stringify(layout));
  assert.ok(Math.abs(layout.panel.bottom - layout.status.bottom) <= 1, JSON.stringify(layout));
  if (process.env.PACK_SMOKE_SCREENSHOT) {
    await page.screenshot({ path: process.env.PACK_SMOKE_SCREENSHOT });
  }
  for (let attempt = 0; attempt < 100 && visits === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(visits > 0, `Local fixture received no browser request. Status: ${
    await page.locator("#m1d-reference-browser-status").textContent()
  }`);
  assert.equal((await readdir(scratch)).filter((name) => name.startsWith("demo-creator-reference-browser-")).length, 1,
    "The browser did not create its isolated profile");
  const takeOver = page.getByRole("button", { name: "Take over", exact: true });
  const giveBack = page.getByRole("button", { name: "Give control back", exact: true });
  const closeBrowser = page.getByRole("button", { name: "Close browser", exact: true });
  await takeOver.waitFor({ state: "visible" });
  try {
    await page.waitForFunction(() => !document.querySelector("#pack-browser-give-back")?.disabled);
  } catch (error) {
    console.error("Browser state:", await page.evaluate(() => window.__packSmokeStates.slice(-3)));
    throw error;
  }
  assert.equal(await takeOver.isDisabled(), true);
  await giveBack.click();
  await page.waitForFunction(() => !document.querySelector("#pack-browser-take-over")?.disabled);
  await takeOver.click();
  await page.waitForFunction(() => !document.querySelector("#pack-browser-give-back")?.disabled);
  assert.equal(await takeOver.isDisabled(), true);
  assert.equal(await closeBrowser.isEnabled(), true, "Close browser stayed disabled after Take over");
  const hidden = await page.evaluate(async () => {
    const state = window.__packSmokeStates.at(-1);
    return window.demoCreator.referenceBrowser.hideForOverlay(state.browserId, state.overlayEpoch);
  });
  await page.waitForFunction(() => document.querySelector("#pack-browser-give-back")?.disabled);
  await page.evaluate(async (state) => {
    await window.demoCreator.referenceBrowser.releaseOverlay(state.browserId, state.overlayEpoch);
    window.dispatchEvent(new Event("resize"));
  }, hidden);
  await page.waitForFunction(() => !document.querySelector("#pack-browser-give-back")?.disabled);
  await giveBack.click();
  await page.waitForFunction(() => !document.querySelector("#pack-browser-take-over")?.disabled);
  assert.equal(await giveBack.isDisabled(), true);
  assert.equal(await closeBrowser.isEnabled(), true, "Close browser stayed disabled after Give control back");
  await closeBrowser.click();
  await page.getByRole("region", { name: "Website viewport" }).waitFor({ state: "detached" });
  pending = await page.evaluate(() => window.demoCreator.referenceBrowser.pendingCleanup());
  for (let attempt = 0; pending.length && attempt < 5; attempt++) {
    await page.locator("#pack-retry-browser-cleanup").click();
    await new Promise((resolve) => setTimeout(resolve, 500));
    pending = await page.evaluate(() => window.demoCreator.referenceBrowser.pendingCleanup());
  }
  assert.deepEqual(pending, [], "Browser cleanup did not complete");
  assert.equal((await readdir(scratch)).filter((name) => name.startsWith("demo-creator-reference-browser-")).length, 0,
    `The browser profile was not removed; pending cleanup: ${JSON.stringify(pending)}`);
  console.log(`PASS: native Pack browser loaded the local fixture (${visits} requests) and closed.`);
} finally {
  if (app) await app.close().catch(() => undefined);
  await new Promise((resolve) => server.close(resolve));
  if (pending.length === 0) await rm(fixture, { recursive: true, force: true });
  else console.error(`Browser cleanup is pending. Fixture preserved at ${fixture}`);
}
