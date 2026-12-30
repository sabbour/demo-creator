import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { _electron as electron } from "playwright-core";
import { parse, stringify } from "yaml";

const require = createRequire(import.meta.url);
const root = path.resolve(".");
const output = process.env.CANVAS_LAYOUT_ARTIFACTS || path.join(os.tmpdir(), "demo-creator-canvas-layout");
const fixture = process.env.CANVAS_LAYOUT_FIXTURE;
const scratch = await mkdtemp(path.join(os.tmpdir(), "demo-creator-canvas-layout-"));
const project = path.join(scratch, "project");
const profile = path.join(scratch, "profile");
const baseline = process.argv.includes("--baseline");
const scale = process.argv.includes("--scale");
await mkdir(output, { recursive: true });
await mkdir(profile, { recursive: true });
if (fixture) {
  await cp(path.join(fixture, "equipment-inventory-project"), project, { recursive: true });
} else {
  const projectId = "canvas-layout-project";
  await mkdir(path.join(project, "editions", "default"), { recursive: true });
  await mkdir(path.join(project, ".demo-creator"), { recursive: true });
  await writeFile(path.join(project, "demo.yaml"), stringify({
    schemaVersion: 3, id: projectId, name: "Equipment Inventory Prototype", description: "Synthetic canvas fixture.",
    references: [], editionIds: ["default"], defaultEditionId: "default", revision: "canvas-layout",
  }));
  await writeFile(path.join(project, "editions", "default", "edition.yaml"), stringify({
    schemaVersion: 2, id: "default", name: "Default", referenceIds: [], reviewState: "draft",
    story: { cues: [{ id: "cue", narration: "Show the equipment list.", actions: [
      { id: "action", kind: "click", summary: "Open the equipment list.", target: "list" },
    ] }] },
  }));
  await writeFile(path.join(project, ".demo-creator", "prototypes.json"), JSON.stringify({
    schemaVersion: 1, projectId, prototypes: [{
      id: "prototype", name: "Equipment Inventory Prototype", scenario: "Synthetic canvas fixture.",
      revision: 2, packPins: [], referenceIds: [], files: [], versions: [{
        id: "prototype-v1", revision: 1, contentHash: "a".repeat(64),
        createdAt: new Date().toISOString(), packPins: [], files: [],
      }],
    }],
  }));
}
const projectFile = path.join(project, "demo.yaml");
const projectData = parse(await readFile(projectFile, "utf8"));
if (!projectData.packDependencies?.length) {
  projectData.packDependencies = [{ packId: "fixture", version: "1.0.0", contentHash: "a".repeat(64) }];
}
await writeFile(projectFile, stringify(projectData));
const editionId = projectData.defaultEditionId;
const editionFile = path.join(project, "editions", editionId, "edition.yaml");
const editionData = parse(await readFile(editionFile, "utf8"));
const prototypeFile = path.join(project, ".demo-creator", "prototypes.json");
const prototypeData = JSON.parse(await readFile(prototypeFile, "utf8"));
const prototype = prototypeData.prototypes.find((item) => item.versions.length);
assert.ok(prototype, "The canvas fixture needs an applied Prototype.");
const version = prototype.versions.at(-1);
if (!version.artifacts) {
  const previewHtml = "<!doctype html><html><body><h1>Equipment inventory</h1></body></html>";
  const manifest = { schemaVersion: 1, initialScreenId: "home", screens: [{ screenId: "home", controls: [] }], interactions: [] };
  const digest = (value) => createHash("sha256").update(value).digest("hex");
  const manifestJson = JSON.stringify(manifest);
  const previewHash = digest(previewHtml), manifestHash = digest(manifestJson);
  version.reviewHash = digest("canvas-layout-fixture");
  version.contentHash = digest(JSON.stringify({ reviewHash: version.reviewHash, previewHash, manifestHash }));
  version.artifacts = { previewHtml, previewHash, manifest, manifestHash };
}
await writeFile(prototypeFile, JSON.stringify(prototypeData));
editionData.prototypeVersionRef = {
  projectId: projectData.id, prototypeId: prototype.id, revision: version.revision, contentHash: version.contentHash,
};
await writeFile(editionFile, stringify(editionData));
await writeFile(path.join(profile, "recent-projects.json"), JSON.stringify({
  schemaVersion: 1, entries: [{ name: "Equipment Inventory Prototype", projectFilePath: path.join(project, "demo.yaml") }],
}));

const app = await electron.launch({
  executablePath: require("electron"),
  args: [root, `--user-data-dir=${profile}`, ...(scale ? ["--force-device-scale-factor=1.25"] : [])],
  env: { ...process.env, TEMP: output, TMP: output },
});
await app.firstWindow();
let page;
for (let attempt = 0; attempt < 100 && !page; attempt++) {
  page = app.windows().find((window) => window.url().endsWith("/index.html"));
  if (!page) await new Promise((resolve) => setTimeout(resolve, 200));
}
assert.ok(page, "The application canvas window did not open.");
page.on("pageerror", (error) => console.error(error.message));
const states = {};
const screenshot = async (name) => page.screenshot({ path: path.join(output, `${baseline ? "before" : "after"}-${name}.png`) });
const locate = (selector) => page.locator("#canvas-host").locator(selector);
const geometry = (selector) => locate(selector).first().evaluate((group) => {
  const rect = (element) => {
    const r = element.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
  };
  const controls = Array.from(group.querySelectorAll("button")).filter((button) =>
    button.getClientRects().length && getComputedStyle(button).visibility !== "hidden" &&
    !button.closest("[hidden]"));
  const fields = Array.from(group.querySelectorAll("select, input")).filter((field) =>
    field.getClientRects().length && !field.closest("[hidden]"));
  return {
    group: rect(group), width: group.clientWidth, scroll: group.scrollWidth,
    controls: controls.map((button) => ({
      label: button.getAttribute("aria-label") || button.textContent.trim(), ...rect(button),
      scroll: button.scrollWidth, client: button.clientWidth,
      whiteSpace: getComputedStyle(button).whiteSpace,
    })),
    fields: fields.map((field) => ({ label: field.getAttribute("aria-label"), ...rect(field) })),
  };
});
const check = (state) => {
  const sorted = [...state.controls, ...state.fields];
  for (let index = 0; index < sorted.length; index++) {
    for (let next = index + 1; next < sorted.length; next++) {
      const a = sorted[index], b = sorted[next];
      assert.ok(a.right <= b.x + 1 || b.right <= a.x + 1 || a.bottom <= b.y + 1 || b.bottom <= a.y + 1,
        `Controls overlap: ${a.label} / ${b.label} ${JSON.stringify(state)}`);
      if (Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 2) {
        assert.ok(a.right + 4 <= b.x || b.right + 4 <= a.x,
          `Controls touch: ${a.label} / ${b.label} ${JSON.stringify(state)}`);
      }
    }
    if (sorted[index].scroll !== undefined) {
      assert.ok(sorted[index].scroll <= sorted[index].client + 1, `Clipped control: ${JSON.stringify(sorted[index])}`);
    }
  }
  assert.ok(state.scroll <= state.width + 1, `Group overflows: ${JSON.stringify(state)}`);
};
const canvas = () => page.locator("#content").evaluate((element) =>
  ({ width: element.clientWidth, scroll: element.scrollWidth }));
const canvasCheck = (state) => assert.ok(state.scroll <= state.width + 1, `Canvas overflows: ${JSON.stringify(state)}`);
const sameRow = (state, labels) => {
  const controls = labels.map((label) => state.controls.find((control) => control.label === label));
  assert.ok(controls.every(Boolean), `Missing controls: ${labels.join(", ")} ${JSON.stringify(state)}`);
  assert.ok(controls.every((control) => Math.abs(control.y - controls[0].y) <= 1),
    `Controls are not on the same row: ${labels.join(", ")} ${JSON.stringify(state)}`);
};
const capture = async (name, selector) => {
  await screenshot(name);
  const group = await geometry(selector);
  states[name] = { group, canvas: await canvas() };
  if (!baseline) { check(group); canvasCheck(states[name].canvas); }
};
const setChat = async (width) => {
  if (await page.locator("#show-chat").isVisible()) await page.locator("#show-chat").click();
  await page.evaluate((value) => {
    const body = document.querySelector(".workspace-body");
    body.classList.remove("chat-collapsed");
    const workspace = document.querySelector(".workspace");
    const sidebar = document.querySelector(".sidebar").getBoundingClientRect().width;
    const chat = Math.max(280, window.innerWidth - sidebar - value - 6);
    body.style.setProperty("--chat-width", `${chat}px`);
    body.style.gridTemplateColumns = `minmax(0, 1fr) 6px ${chat}px`;
    const panel = document.querySelector("#chat-panel");
    panel.hidden = false;
    if (workspace) workspace.dataset.canvasLayoutTest = "true";
  }, width);
  await page.waitForTimeout(180);
};
try {
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].maximize(); });
  await page.waitForFunction(() => Boolean(window.demoCreator), undefined, { timeout: 20_000 });
  await page.getByRole("button", { name: "Open Equipment Inventory Prototype" }).click({ timeout: 20_000 });
  await page.locator(".project-overview").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(300);
  await capture("project-wide", ".project-prototype-actions");
  if (!baseline) sameRow(states["project-wide"].group, ["New Prototype", "Create demo"]);
  const prototypes = locate(".project-prototype-controls");
  if (await prototypes.count()) {
    await capture("prototype-wide", ".project-prototype-controls");
    assert.ok(states["prototype-wide"].group.fields.some((field) => field.label === "Prototype goal Story"));
  }
  await setChat(720);
  await capture("project-split", ".project-prototype-actions");
  if (await prototypes.count()) await capture("prototype-split", ".project-prototype-controls");
  await page.locator("#collapse-chat").click();
  await page.waitForTimeout(180);
  await page.evaluate(() => { document.querySelector(".workspace-body").style.removeProperty("grid-template-columns"); });
  await capture("project-closed", ".project-prototype-actions");
  await page.getByRole("button", { name: "Create demo", exact: true }).click();
  await locate(".demo-creation-actions").waitFor();
  await capture("creation-wide", ".demo-creation-actions");
  await setChat(420);
  await capture("creation-narrow", ".demo-creation-actions");
  await locate(".demo-creation-actions").getByRole("button", { name: "Cancel", exact: true }).click();
  await page.locator("#collapse-chat").click();
  await page.evaluate(() => { document.querySelector(".workspace-body").style.removeProperty("grid-template-columns"); });
  await page.locator("#open-pack-sidebar-button").click();
  await page.locator("#workspace-picker-pack-open").click();
  await locate(".pack-creator-header-actions").waitFor({ timeout: 10_000 });
  await capture("packs-wide", ".pack-creator-header-actions");
  await setChat(720);
  await capture("packs-split", ".pack-creator-header-actions");
  await setChat(420);
  await capture("packs-narrow", ".pack-creator-header-actions");
  await page.locator("#collapse-chat").click();
  await page.evaluate(() => { document.querySelector(".workspace-body").style.removeProperty("grid-template-columns"); });
  await page.locator("#nav-project-overview").click();
  await page.locator(".project-overview").waitFor({ timeout: 10_000 });
  const edition = page.locator('[id^="nav-edition-"]').first();
  await edition.click();
  await locate(".edition-heading-actions").waitFor();
  await capture("story-wide", ".edition-heading-actions");
  if (!baseline) sameRow(states["story-wide"].group, ["Mark reviewed", "Copy for review"]);
  await setChat(720);
  await capture("story-split", ".edition-heading-actions");
  await locate(".demo-rehearsal-controls").waitFor();
  assert.equal(await locate(".demo-rehearsal-controls button").count(), 4);
  await capture("rehearsal-split", ".demo-rehearsal-controls");
  await setChat(420);
  await capture("story-narrow", ".edition-heading-actions");
  await capture("rehearsal-narrow", ".demo-rehearsal-controls");
  const action = locate(".action-row").first();
  if (await action.count()) {
    await action.locator(".action-row-main button").first().click();
    await capture("action-narrow", ".action-form-controls");
    await locate(".action-form-controls").getByRole("button", { name: "Cancel", exact: true }).click();
  }
  await writeFile(path.join(output, `${baseline ? "before" : "after"}-geometry.json`), JSON.stringify(states, null, 2));
} catch (error) {
  console.error(await page.locator("body").innerText());
  app.process().kill();
  throw error;
} finally {
  if (app.process().exitCode === null) await app.close();
}
