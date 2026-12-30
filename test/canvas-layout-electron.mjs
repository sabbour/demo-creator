import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { _electron as electron } from "playwright-core";
import { build } from "esbuild";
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
const projectProof = process.argv.includes("--project-proof");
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
if (projectProof) {
  const hash = "b".repeat(64);
  const now = new Date().toISOString();
  prototype.name = "Equipment Inventory Prototype prototype";
  prototype.scenario = "Equipment Inventory flow";
  prototype.task = {
    id: "task-input", parentSessionId: "session-input", requestId: "00000000-0000-4000-8000-000000000001",
    inputHash: hash, projectVersion: hash, prototypeRevision: prototype.revision, startedAt: now,
    status: "needs-input", message: `Prototype ${prototype.name}`,
  };
  const previewHtml = "<!doctype html><html><body><h1>Equipment inventory</h1></body></html>";
  const files = [{ path: "src/index.ts", content: "export const inventory = [];" }];
  prototypeData.prototypes.push({
    id: "pack-list-flow", name: "Pack list flow verification",
    scenario: "Build a small local equipment list and detail flow from the pinned Workshop Retest Component Pack. Do not include a form.",
    revision: 2, packPins: [], referenceIds: [], files, versions: [],
    task: {
      id: "task-review", parentSessionId: "session-review", requestId: "00000000-0000-4000-8000-000000000002",
      inputHash: hash, projectVersion: hash, prototypeRevision: 2, startedAt: now,
      status: "done", message: "Review the candidate.",
    },
    candidate: {
      id: "00000000-0000-4000-8000-000000000003", taskId: "task-review",
      requestId: "00000000-0000-4000-8000-000000000002", inputHash: hash, contentHash: hash, projectVersion: hash,
      prototypeId: "pack-list-flow", prototypeRevision: 2, packPins: [], files, previewHtml,
      checks: [{ id: "pack-regions", status: "passing", message: "Pack regions, placement, spacing, and recovery checks pass." }],
      createdAt: now,
    },
  });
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
const packProof = async () => {
  const bundle = await build({
    stdin: { contents: `
      export { renderComponentPackEditor } from "./src/renderer/component-pack-editor/editor.ts";
      export { componentPackCaptureHistoryFixture } from "./test/component-pack-editor-fixture.ts";
    `, loader: "ts", resolveDir: root },
    bundle: true, format: "iife", globalName: "canvasPackFixture", platform: "browser", target: "es2022", write: false,
    banner: { js: "window.__name = (target) => target;" },
  });
  const bundleFile = path.join(root, "dist", "renderer", "canvas-pack-proof.js");
  await writeFile(bundleFile, bundle.outputFiles[0].text);
  await page.locator("#content").evaluate((host) => {
    host.innerHTML = `<div class="pack-creator-host"><div class="pack-creator">
      <header class="pack-creator-header"><div><h1>Equipment inventory</h1></div></header>
      <div class="component-pack-editor-host"></div></div></div>`;
  });
  await page.evaluate(() => new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "./canvas-pack-proof.js";
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  }));
  await page.evaluate(() => {
    const fixture = window.canvasPackFixture;
    fixture.renderComponentPackEditor(document.querySelector(".component-pack-editor-host"), fixture.componentPackCaptureHistoryFixture(), {
      onDraftChat() {}, onOpenBrowser() {}, async onPreview() {}, async onRetryPreview() {},
      async loadEvidence() { return { mimeType: "image/png", bytes: new Uint8Array() }; },
      async onReviewEvidence() {}, onReviewAcceptance() {},
    });
  });
  await page.setViewportSize({ width: 2560, height: 1440 });
  await setChat(1810);
  await page.evaluate(() => {
    for (const selector of ["#content", ".pack-creator-host", ".component-pack-content"]) {
      document.querySelector(selector).scrollTop = 0;
    }
  });
  const getGeometry = () => page.evaluate(() => {
    const rect = (selector) => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right };
    };
    const history = document.querySelector(".component-pack-capture-history");
    const rows = Array.from(history.querySelectorAll(".component-pack-agent-capture-row"));
    const search = document.querySelector(".component-pack-search input");
    return {
      canvas: rect("#canvas-host"), nav: rect(".component-pack-navigator"), content: rect(".component-pack-content"),
      heading: rect(".component-pack-page h2"), next: rect(".component-pack-next"),
      action: rect(".component-pack-next button"), nextLabel: document.querySelector(".component-pack-next button").textContent.trim(),
      history: rect(".component-pack-capture-history"),
      historyOpen: history.open, rows: rows.length,
      counts: history.querySelector("p").textContent.trim(),
      search: { client: search.clientWidth, scroll: search.scrollWidth, width: search.getBoundingClientRect().width },
      rowHeight: rows[0]?.getBoundingClientRect().height,
      labels: rows.slice(0, 5).map((row) => row.querySelector("strong").textContent),
    };
  });
  const collapsed = await getGeometry();
  await screenshot("pack-history-collapsed-2560");
  const history = locate(".component-pack-capture-history");
  await history.locator("summary").first().click();
  await history.locator(".component-pack-agent-capture-row").last().waitFor();
  await page.evaluate(() => {
    for (const selector of ["#content", ".pack-creator-host", ".component-pack-content"]) {
      document.querySelector(selector).scrollTop = 0;
    }
  });
  const expanded = await getGeometry();
  await screenshot("pack-history-expanded-2560");
  if (!baseline) {
    assert.equal(collapsed.historyOpen, false);
    assert.equal(expanded.rows, 37);
    assert.equal(collapsed.nextLabel, "Review Pack acceptance");
    assert.equal(collapsed.counts, "20 auto-masked · 14 accepted · 3 rejected");
    assert.ok(collapsed.nav.width >= 220);
    assert.ok(collapsed.heading.x - collapsed.nav.right >= 20);
    assert.ok(collapsed.action.y < collapsed.history.y);
    assert.ok(expanded.rowHeight <= 72, `Capture history row is too tall: ${expanded.rowHeight}`);
    assert.ok(collapsed.search.scroll <= collapsed.search.client + 1);
  }
  states["pack-history-collapsed-2560"] = collapsed;
  states["pack-history-expanded-2560"] = expanded;
  for (const width of [720, 420]) {
    await setChat(width);
    const narrow = await getGeometry();
    states[`pack-history-${width}`] = narrow;
    await screenshot(`pack-history-${width}`);
    if (!baseline) assert.ok(narrow.canvas.width <= width + 20);
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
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
  if (projectProof) {
    await page.setViewportSize({ width: 2560, height: 1440 });
    await setChat(1810);
    const cards = locate(".project-prototype-card");
    assert.equal(await cards.count(), 2);
    assert.equal(await cards.nth(0).locator(".fui-Badge").innerText(), "Needs input");
    assert.equal(await cards.nth(1).locator(".fui-Badge").innerText(), "Needs review");
    assert.equal(await page.getByText("No editor open").count(), 0);
    assert.equal(await cards.nth(0).getByText(`Prototype ${prototype.name}`, { exact: true }).count(), 0);
    assert.equal(await cards.nth(1).locator(".project-prototype-review").getAttribute("open"), "");
    assert.equal(await cards.nth(1).locator(".project-prototype-preview").count(), 1);
    assert.ok((await cards.nth(1).locator(".project-prototype-preview").boundingBox()).height <= 360);
    const projectWidth = await page.evaluate(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return { x: box.x, right: box.right, width: box.width };
      };
      return { page: rect(".project-overview"), section: rect(".project-prototypes"),
        card: rect(".project-prototype-card"), preview: rect(".project-prototype-preview") };
    });
    assert.ok(Math.abs(projectWidth.page.width - projectWidth.section.width) <= 2);
    assert.ok(Math.abs(projectWidth.section.width - projectWidth.card.width) <= 2);
    assert.ok(projectWidth.preview.width >= projectWidth.card.width - 48);
    assert.ok(projectWidth.section.width > 1000);
    const aligned = async () => {
      const field = await cards.nth(0).locator("select").boundingBox();
      const action = await cards.nth(0).getByRole("button", { name: "Send a new request" }).boundingBox();
      const refresh = await cards.nth(0).getByRole("button", { name: "Refresh status" }).boundingBox();
      assert.ok(Math.abs(field.y + field.height - action.y - action.height) <= 2);
      assert.ok(Math.abs(action.y - refresh.y) <= 2);
    };
    await aligned();
    await screenshot("project-two-states-wide");
    await screenshot("project-two-states-2560");
    await setChat(720);
    await aligned();
    await screenshot("project-two-states-split");
    await setChat(420);
    await screenshot("project-two-states-narrow");
    await writeFile(path.join(output, `${baseline ? "before" : "after"}-geometry.json`), JSON.stringify(states, null, 2));
  }
  if (!projectProof) {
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
    if (!baseline) await packProof();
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
  }
} catch (error) {
  console.error(await page.locator("body").innerText());
  app.process().kill();
  throw error;
} finally {
  if (app.process().exitCode === null) await app.close();
  await rm(path.join(root, "dist", "renderer", "canvas-pack-proof.js"), { force: true });
}
