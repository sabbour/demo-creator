import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cp, lstat, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { _electron as electron } from "playwright-core";
import { parse, stringify } from "yaml";
import { prototypeStageBridgeSource } from "../src/shared/prototype-stage.ts";

const require = createRequire(import.meta.url);
const root = path.resolve(".");
const packaged = process.env.DEMO_REHEARSAL_PACKAGED === "1";
const scratch = await import("node:fs/promises").then((fs) => fs.mkdtemp(path.join(os.tmpdir(), "demo-rehearsal-")));
const projectDir = path.join(scratch, "project");
const userData = path.join(scratch, "user-data");
const baseline = process.env.DEMO_REHEARSAL_BASELINE ??
  "Q:\\Copilot\\session-state\\b484164c-ed64-4f9f-bfcc-02203b6eaba0\\files\\demo-baseline";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const manifest = {
  schemaVersion: 1, initialScreenId: "home",
  screens: [
    { screenId: "home", controls: [{ target: "name", kind: "type" }, { target: "next", kind: "click" },
      { target: "visual", kind: "click" }, { target: "scroll", kind: "scroll" }] },
    { screenId: "details", controls: [{ target: "form", kind: "click" }] },
    { screenId: "form", controls: [{ target: "name", kind: "type" }] },
    { screenId: "wrong", controls: [] },
  ],
  interactions: [
    { interactionId: "name", screenId: "home", target: "name", kind: "type", input: { type: "string", required: true } },
    { interactionId: "next", screenId: "home", target: "next", kind: "click", destinationScreenId: "details" },
    { interactionId: "visual", screenId: "home", target: "visual", kind: "click" },
    { interactionId: "scroll", screenId: "home", target: "scroll", kind: "scroll", input: { type: "number", required: true } },
    { interactionId: "form", screenId: "details", target: "form", kind: "click", destinationScreenId: "form" },
    { interactionId: "name", screenId: "form", target: "name", kind: "type", input: { type: "string", required: true } },
  ],
};
const legacyBridge = prototypeStageBridgeSource(manifest).replace(/visualState:\s*visualState\(activeScreenId\),?/u, "");
assert.notEqual(legacyBridge, prototypeStageBridgeSource(manifest));
const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script>${legacyBridge}</script><script>
const root=document.getElementById('root'); let screen='home'; let name=''; let clicks=0; window.fixtureKeys=0; document.addEventListener('keydown',()=>window.fixtureKeys++);
function show(){root.innerHTML=screen==='home'?'<main data-prototype-screen="home"><h1>Home</h1><input data-prototype-target="name" data-prototype-interaction="name" value=""><button data-prototype-target="next" data-prototype-interaction="next">Details</button><button data-prototype-target="visual" data-prototype-interaction="visual">Visual</button><svg width="20" height="20"><rect width="20" height="20" fill="red"></rect></svg><div data-prototype-target="scroll" data-prototype-interaction="scroll" style="height:50px;overflow:auto"><div style="height:300px">Scrollable</div></div></main>':screen==='details'?'<main data-prototype-screen="details"><h1>Details</h1><button data-prototype-target="form" data-prototype-interaction="form">Form</button></main>':screen==='wrong'?'<main data-prototype-screen="wrong"><h1>Wrong</h1></main>':'<main data-prototype-screen="form"><h1>Form</h1><input data-prototype-target="name" data-prototype-interaction="name" value=""></main>';
const field=root.querySelector('input');if(field){field.value=name;field.addEventListener('input',()=>{name=field.value;if(window.fixtureUnexpected){screen='wrong';show();}});}
const button=root.querySelector('[data-prototype-target="next"],[data-prototype-target="form"]');if(button)button.addEventListener('click',()=>{clicks++;if(screen==='home')screen='details';else screen=window.fixtureFail?'wrong':'form';name='';show();});
const visual=root.querySelector('[data-prototype-target="visual"]');if(visual)visual.addEventListener('click',()=>root.querySelector('rect').setAttribute('fill','blue'));}
show();window.fixtureClicks=()=>clicks;
</script></body></html>`;

const action = (id, kind, target, input, interactionId = id) => ({ id, kind, summary: id, target,
  prototypeInteraction: { interactionId, ...(input !== undefined ? { input } : {}) } });
const edition = (id, pin) => ({
  schemaVersion: 2, id, name: "Rehearsal fixture", referenceIds: [], reviewState: "reviewed",
  prototypeVersionRef: pin,
  story: { cues: [
    { id: "cue-1", narration: "Enter the first name.", prototypeScreenId: "home", actions: [action("name", "type", "name", "Demo scanner")] },
    { id: "cue-2", narration: "Open details.", prototypeScreenId: "home", actions: [action("next", "click", "next")] },
    { id: "cue-3", narration: "Open the empty form.", prototypeScreenId: "details", actions: [action("form", "click", "form")] },
    { id: "cue-4", narration: "Enter the final name.", prototypeScreenId: "form", actions: [action("name-final", "type", "name", "Reviewed scanner", "name")] },
  ] },
});

let app;
try {
  await mkdir(userData, { recursive: true });
  try { await cp(path.join(baseline, "profile"), userData, { recursive: true }); } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let project;
  try {
    await cp(path.join(baseline, "generation", "equipment-inventory-project"), projectDir, { recursive: true });
    project = parse(await readFile(path.join(projectDir, "demo.yaml"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await mkdir(projectDir, { recursive: true });
    project = { schemaVersion: 3, id: "rehearsal-project", revision: "rehearsal-fixture", name: "Rehearsal fixture", description: "Local fixture.",
      references: [], editionIds: [], packDependencies: [{ packId: "fixture", version: "1.0.0", contentHash: hash("fixture") }] };
  }
  const reviewHash = hash("review");
  const manifestJson = JSON.stringify(manifest);
  const previewHash = hash(html);
  const manifestHash = hash(manifestJson);
  const contentHash = hash(JSON.stringify({ reviewHash, previewHash, manifestHash }));
  const pin = { projectId: project.id, prototypeId: "rehearsal-stage", revision: 1, contentHash };
  const missingHtml = html.replace('data-prototype-target="next"', 'data-prototype-target="missing"');
  const missingPreviewHash = hash(missingHtml);
  const missingContentHash = hash(JSON.stringify({ reviewHash, previewHash: missingPreviewHash, manifestHash }));
  const missingPin = { projectId: project.id, prototypeId: "missing-stage", revision: 1, contentHash: missingContentHash };
  project.editionIds.push("rehearsal-edition");
  project.editionIds.push("failure-edition");
  project.editionIds.push("draft-edition");
  project.editionIds.push("visual-edition");
  project.editionIds.push("noop-edition");
  project.defaultEditionId = "rehearsal-edition";
  await writeFile(path.join(projectDir, "demo.yaml"), stringify(project));
  await mkdir(path.join(projectDir, "editions", "rehearsal-edition"), { recursive: true });
  await writeFile(path.join(projectDir, "editions", "rehearsal-edition", "edition.yaml"), stringify(edition("rehearsal-edition", pin)));
  await mkdir(path.join(projectDir, "editions", "failure-edition"), { recursive: true });
  await writeFile(path.join(projectDir, "editions", "failure-edition", "edition.yaml"), stringify({ ...edition("failure-edition", missingPin),
    name: "Failed rehearsal fixture" }));
  await mkdir(path.join(projectDir, "editions", "draft-edition"), { recursive: true });
  await writeFile(path.join(projectDir, "editions", "draft-edition", "edition.yaml"), stringify({ ...edition("draft-edition", pin), reviewState: "draft" }));
  await mkdir(path.join(projectDir, "editions", "visual-edition"), { recursive: true });
  await writeFile(path.join(projectDir, "editions", "visual-edition", "edition.yaml"), stringify({ ...edition("visual-edition", pin),
    story: { cues: [{ id: "visual-cue", narration: "Scroll and change the chart.", prototypeScreenId: "home",
      actions: [action("scroll", "scroll", "scroll", 40), action("visual", "click", "visual")] }] } }));
  await mkdir(path.join(projectDir, "editions", "noop-edition"), { recursive: true });
  await writeFile(path.join(projectDir, "editions", "noop-edition", "edition.yaml"), stringify({ ...edition("noop-edition", pin),
    story: { cues: [{ id: "noop-cue", narration: "Keep the current position.", prototypeScreenId: "home",
      actions: [action("scroll", "scroll", "scroll", 0)] }] } }));
  await mkdir(path.join(projectDir, ".demo-creator"), { recursive: true });
  await writeFile(path.join(projectDir, ".demo-creator", "prototypes.json"), JSON.stringify({ schemaVersion: 1, projectId: project.id,
    prototypes: [{ id: pin.prototypeId, name: "Rehearsal stage", scenario: "Local rehearsal fixture.", revision: 2,
      packPins: project.packDependencies, referenceIds: [], files: [], versions: [{ id: "rehearsal-stage-v1", revision: 1, contentHash,
        createdAt: new Date().toISOString(), packPins: project.packDependencies, files: [], reviewHash,
        artifacts: { previewHtml: html, previewHash, manifest, manifestJson, manifestHash } }] },
      { id: missingPin.prototypeId, name: "Missing stage", scenario: "Local missing target fixture.", revision: 2,
        packPins: project.packDependencies, referenceIds: [], files: [], versions: [{ id: "missing-stage-v1", revision: 1, contentHash: missingContentHash,
          createdAt: new Date().toISOString(), packPins: project.packDependencies, files: [], reviewHash,
          artifacts: { previewHtml: missingHtml, previewHash: missingPreviewHash, manifest, manifestJson, manifestHash } }] }] }));
  const projectFile = path.join(projectDir, "demo.yaml");
  const recent = JSON.stringify({ schemaVersion: 1, entries: [{ name: project.name, projectFilePath: projectFile }] });
  for (const target of packaged ? [userData, path.join(userData, "demo-creator"), path.join(userData, "Demo Creator"),
    path.join(userData, "AppData", "Roaming", "demo-creator"), path.join(userData, "AppData", "Roaming", "Demo Creator")] : [userData]) {
    await mkdir(target, { recursive: true });
    await writeFile(path.join(target, "recent-projects.json"), recent);
  }
  app = await electron.launch({ executablePath: packaged ? path.join(root, "release", "win-unpacked", "Demo Creator.exe") : require("electron"),
    args: [...(packaged ? [] : [root]), `--user-data-dir=${userData}`],
    env: { ...process.env, ...(packaged ? { USERPROFILE: userData, APPDATA: path.join(userData, "AppData", "Roaming"),
      LOCALAPPDATA: path.join(userData, "AppData", "Local") } : {}), TEMP: scratch, TMP: scratch } });
  app.process().stderr.on("data", (data) => { if (String(data).includes("preload") || String(data).includes("Error")) console.error(String(data)); });
  const page = await app.firstWindow();
  page.on("pageerror", (error) => console.error(error.message));
  await page.getByRole("button", { name: `Open ${project.name}` }).click();
  try {
    await page.locator("#nav-edition-rehearsal-edition").click({ timeout: 10_000 });
  } catch (error) {
    console.error(await page.locator("body").innerText());
    console.error(await page.evaluate(async (file) => {
      try { const result = await window.demoCreator.openRecentProject(file); return JSON.stringify(result); }
      catch (error) { return String(error); }
    }, projectFile));
    throw error;
  }
  await page.locator("#demo-rehearse").waitFor();
  await page.waitForFunction(() => !document.querySelector("#demo-rehearse")?.disabled);
  if (process.env.DEMO_VIDEO_PACKAGED_PROOF) {
    const output = process.env.DEMO_VIDEO_PACKAGED_PROOF;
    await mkdir(path.dirname(output), { recursive: true });
    await assert.rejects(lstat(output), { code: "ENOENT" });
    const alias = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "Microsoft", "WinGet", "Links", "ffmpeg.exe");
    const executable = process.env.DEMO_VIDEO_FFMPEG ?? await realpath(alias);
    await page.evaluate(async (file) => {
      const status = await window.demoCreator.selectVideoTools(file);
      if (status.state !== "ready") throw new Error(status.reason);
    }, executable);
    await app.evaluate(({ dialog }, destination) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    }, output);
    await page.locator("#demo-export-video").click();
    const captions = page.getByRole("checkbox", { name: "Include captions" });
    assert.equal(await captions.isChecked(), false);
    await captions.check();
    assert.equal(await captions.isChecked(), true);
    await page.locator(".demo-video-panel").getByRole("button", { name: "Save MP4" }).click();
    await page.waitForFunction(() => document.querySelector(".demo-video-status")?.textContent?.startsWith("Saved:"), undefined, { timeout: 120_000 });
    const probe = spawnSync(path.join(path.dirname(executable), "ffprobe.exe"), ["-v", "error", "-show_streams", "-show_format", "-of", "json", output], { encoding: "utf8" });
    assert.equal(probe.status, 0, probe.stderr);
    const metadata = JSON.parse(probe.stdout);
    const video = metadata.streams.find((stream) => stream.codec_type === "video");
    assert.equal(video.codec_name, "h264");
    assert.equal(video.width, 1280);
    assert.equal(video.height, 720);
    assert.ok(Number(video.nb_frames) > 30);
    assert.equal(metadata.streams.filter((stream) => stream.codec_type === "subtitle").length, 1);
    assert.equal(metadata.streams.find((stream) => stream.codec_type === "subtitle").codec_name, "mov_text");
    assert.equal(metadata.streams.filter((stream) => stream.codec_type === "audio").length, 0);
    const decoded = spawnSync(executable, ["-v", "error", "-xerror", "-i", output, "-f", "null", "-"]);
    assert.equal(decoded.status, 0, decoded.stderr.toString());
    await page.locator(".demo-video-panel").getByRole("button", { name: "Close" }).click();
    await page.locator("#demo-export-video").click();
    assert.equal(await captions.isChecked(), false);
    await page.locator(".demo-video-panel").getByRole("button", { name: "Cancel" }).click();
    assert.equal(await page.locator(".demo-video-panel").count(), 0);
    console.log(`Packaged MP4 proof: ${output}`);
  }
  await page.locator("#demo-rehearse").click();
  try {
    await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"), { timeout: 15_000 });
  } catch (error) {
    console.error(await page.locator(".demo-rehearsal").innerText());
    console.error(page.frames().map((frame) => frame.url()));
    throw error;
  }
  const frame = () => page.frameLocator(".demo-rehearsal-frames iframe");
  assert.equal(await frame().locator("h1").textContent(), "Home");
  assert.equal(await frame().locator("input").inputValue(), "");
  assert.equal(await page.locator(".demo-rehearsal-preflight iframe").count(), 0);
  const windowState = () => app.evaluate(({ BrowserWindow, screen }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const bounds = window.getBounds();
    const display = screen.getDisplayMatching(bounds).bounds;
    return { fullScreen: window.isFullScreen(), maximized: window.isMaximized(), bounds, display };
  });
  const canvasFit = async () => {
    const bounds = await page.locator(".demo-rehearsal-frames").evaluate((element) => {
    const audience = element.parentElement.getBoundingClientRect();
    const frame = element.getBoundingClientRect();
    return { audience: { width: audience.width, height: audience.height }, frame: { width: frame.width, height: frame.height },
      left: frame.left - audience.left, top: frame.top - audience.top };
    });
    return { ...bounds, viewport: await frame().locator("body").evaluate(() => window.innerWidth) };
  };
  const fullBounds = async () => {
    await page.waitForFunction(() => document.querySelector(".demo-rehearsal")?.classList.contains("audience-open"));
    await page.waitForFunction(() => window.demoCreator.getWindowState().then((state) => state.fullScreen));
    const native = await windowState();
    const displayed = await page.locator(".demo-rehearsal-frames").evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    assert.deepEqual(native.bounds, native.display);
    assert.deepEqual(displayed, { x: 0, y: 0, width: native.display.width, height: native.display.height });
    return native;
  };
  const initialFit = await canvasFit();
  assert.ok(initialFit.frame.width <= initialFit.audience.width - 38);
  assert.ok(initialFit.left >= 19 && initialFit.top >= 19);
  assert.equal(initialFit.viewport, 1280);
  assert.equal(await frame().locator("body").evaluate(() => document.fullscreenEnabled), false);
  const initial = await windowState();
  assert.equal(initial.fullScreen, false);
  await page.locator("#demo-play").click();
  await fullBounds();
  await page.locator(".demo-rehearsal-frames iframe").focus();
  await frame().locator("body").evaluate(() => window.focus());
  await page.keyboard.press("F11");
  try {
    await page.waitForFunction(() => !document.querySelector(".demo-rehearsal")?.classList.contains("audience-open"), undefined, { timeout: 5_000 });
  } catch (error) {
    console.error(await page.evaluate(() => ({ active: document.activeElement?.outerHTML.slice(0, 150),
      audience: document.querySelector(".demo-rehearsal")?.className })), await windowState());
    throw error;
  }
  await page.waitForFunction(() => window.demoCreator.getWindowState().then((state) => !state.fullScreen));
  assert.deepEqual((await windowState()).bounds, initial.bounds);
  await page.evaluate(() => window.demoCreator.toggleWindowFullScreen());
  await page.waitForFunction(() => window.demoCreator.getWindowState().then((state) => state.fullScreen));
  await page.locator("#demo-play").click();
  await fullBounds();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  assert.equal(await frame().locator("input").inputValue(), "Demo scanner");
  await page.keyboard.press("r");
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  assert.equal(await frame().locator("input").inputValue(), "");
  await page.keyboard.press("F11");
  await page.waitForFunction(() => !document.querySelector(".demo-rehearsal")?.classList.contains("audience-open"));
  assert.equal((await windowState()).fullScreen, true);
  await page.waitForTimeout(200);
  await page.evaluate(() => { window.fullscreenKeys = []; document.addEventListener("keydown", (event) => window.fullscreenKeys.push(event.key), true);
    window.demoCreator.onWindowFullScreenKey(() => window.fullscreenKeys.push("ipc")); });
  await app.evaluate(({ BrowserWindow }) => { globalThis.fullscreenKeys = []; BrowserWindow.getAllWindows()[0].webContents.on("before-input-event",
    (_event, input) => globalThis.fullscreenKeys.push([input.key, input.type])); });
  await page.keyboard.press("F11");
  try { await fullBounds(); } catch (error) {
    console.error("fullscreen key trace", await page.evaluate(() => ({ keys: window.fullscreenKeys, active: document.activeElement?.outerHTML.slice(0, 150),
      status: document.querySelector(".demo-rehearsal-status")?.textContent, disabled: document.querySelector("#demo-audience")?.disabled })),
      await app.evaluate(() => globalThis.fullscreenKeys));
    throw error;
  }
  await page.waitForTimeout(200);
  await page.keyboard.press("F11");
  await page.waitForFunction(() => !document.querySelector(".demo-rehearsal")?.classList.contains("audience-open"));
  await page.locator("#window-maximize").click();
  await page.waitForFunction(() => window.demoCreator.getWindowState().then((state) => !state.fullScreen));
  await page.locator("#collapse-canvas").click();
  await page.waitForTimeout(200);
  await page.keyboard.press("F11");
  await fullBounds();
  assert.equal(await page.locator("#canvas-host").isVisible(), true);
  assert.equal(await page.locator(".demo-rehearsal-audience").evaluate((element) => document.activeElement === element), true);
  await page.keyboard.press("F11");
  await page.waitForFunction(() => !document.querySelector(".demo-rehearsal")?.classList.contains("audience-open"));
  await page.evaluate(() => {
    window.fullscreenMotion = [];
    document.querySelector(".demo-rehearsal-frames iframe")?.addEventListener("prototype-stage-motion",
      (event) => window.fullscreenMotion.push(event.detail.phase));
  });
  await page.locator("#demo-next").click();
  await page.waitForFunction(() => window.fullscreenMotion?.includes("approach"));
  await page.waitForTimeout(200);
  await page.keyboard.press("F11");
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  assert.equal(await frame().locator("input").inputValue(), "Demo scanner");
  await page.keyboard.press("F11");
  await page.waitForFunction(() => !document.querySelector(".demo-rehearsal")?.classList.contains("audience-open"));
  const split = page.locator("#chat-splitter");
  if (await split.isVisible()) {
    const before = await canvasFit();
    await split.focus();
    await page.keyboard.press("Home");
    await page.waitForFunction((width) => document.querySelector(".demo-rehearsal-audience")?.getBoundingClientRect().width > width, before.audience.width);
    await page.waitForFunction((width) => document.querySelector(".demo-rehearsal-frames")?.getBoundingClientRect().width > width, before.frame.width);
    const wider = await canvasFit();
    assert.equal(wider.viewport, 1280);
    await split.focus();
    await page.keyboard.press("End");
    await page.waitForFunction((width) => document.querySelector(".demo-rehearsal-audience")?.getBoundingClientRect().width < width, wider.audience.width);
    await page.waitForFunction((width) => document.querySelector(".demo-rehearsal-frames")?.getBoundingClientRect().width < width, wider.frame.width);
    const after = await canvasFit();
    assert.equal(after.viewport, 1280);
  }
  await page.evaluate(() => window.demoCreator.toggleWindowFullScreen());
  await page.waitForFunction(() => window.demoCreator.getWindowState().then((state) => state.fullScreen));
  await page.locator("#demo-rehearse").click();
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  assert.equal(await frame().locator("h1").textContent(), "Home");
  assert.equal(await frame().locator("input").inputValue(), "");
  await page.evaluate(() => window.demoCreator.toggleWindowFullScreen());
  await page.waitForFunction(() => window.demoCreator.getWindowState().then((state) => !state.fullScreen));
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", repeat: true, bubbles: true })));
  assert.equal(await frame().locator("input").inputValue(), "");
  await page.locator("#demo-audience").click();
  assert.equal(await page.locator(".demo-rehearsal").evaluate((element) => element.classList.contains("audience-open")), true);
  await page.locator(".demo-rehearsal-frames iframe").evaluate((element) => {
    window.motionEvents = [];
    element.addEventListener("prototype-stage-motion", (event) => window.motionEvents.push(event.detail));
  });
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
  await frame().locator("[data-demo-motion-pointer]").waitFor();
  await page.waitForTimeout(170);
  assert.ok(await page.evaluate(() => window.motionEvents.filter((event) => event.phase === "approach").length > 2));
  assert.equal(await frame().locator("input").inputValue(), "");
  try {
    await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"), { timeout: 5_000 });
  } catch (error) {
    console.error(await page.locator(".demo-rehearsal").innerText());
    console.error(page.frames().map((item) => item.url()));
    throw error;
  }
  assert.equal(await frame().locator("input").inputValue(), "Demo scanner");
  assert.equal(await frame().locator("h1").textContent(), "Home");
  assert.ok(await page.evaluate(() => window.motionEvents.some((event) => event.phase === "type" && event.progress > 0)));
  assert.equal(await frame().locator("body").evaluate(() => document.activeElement?.tagName), "INPUT");
  assert.equal(await frame().locator("body").evaluate(() => window.fixtureKeys), 0);
  await page.locator(".demo-rehearsal-shield").click({ position: { x: 15, y: 15 } });
  assert.equal(await frame().locator("h1").textContent(), "Home");
  await page.keyboard.press("ArrowRight");
  await frame().locator("h1").getByText("Details").waitFor();
  assert.equal(await page.evaluate(() => window.motionEvents.filter((event) => event.phase === "activate").length), 1);
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  await page.keyboard.press("ArrowRight");
  await frame().locator("h1").getByText("Form").waitFor();
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  assert.equal(await frame().locator("input").inputValue(), "");
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Finished"));
  assert.equal(await frame().locator("input").inputValue(), "Reviewed scanner");
  await page.keyboard.press("ArrowRight");
  assert.equal(await frame().locator("input").inputValue(), "Reviewed scanner");
  await page.keyboard.press("r");
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  assert.equal(await frame().locator("h1").textContent(), "Home");
  assert.equal(await frame().locator("input").inputValue(), "");
  assert.equal(await frame().locator("[data-demo-motion-pointer]").count(), 0);
  await page.keyboard.press("F11");
  assert.equal(await page.locator(".demo-rehearsal").evaluate((element) => element.classList.contains("audience-open")), false);
  await page.locator("#demo-rehearse").click();
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  await page.keyboard.press("ArrowRight");
  try {
    await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"), { timeout: 5_000 });
  } catch (error) {
    console.error(await page.locator(".demo-rehearsal").innerText());
    throw error;
  }
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+y");
  assert.equal(await frame().locator("input").inputValue(), "Demo scanner");
  await page.keyboard.press("ArrowRight");
  await frame().locator("h1").getByText("Details").waitFor();
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  await frame().locator("body").evaluate(() => { window.fixtureFail = true; });
  await page.keyboard.press("ArrowRight");
  await frame().locator("[data-prototype-transaction]").waitFor({ timeout: 15_000 });
  assert.equal(await frame().locator("[data-prototype-transaction] h1").textContent(), "Details");
  assert.equal(await frame().locator("[data-prototype-transaction]").evaluate((element) => {
    const rect = element.getBoundingClientRect(); const style = getComputedStyle(element);
    return rect.left <= 20 && rect.top <= 20 && rect.right > 20 && rect.bottom > 20 &&
      style.visibility === "visible" && style.opacity === "1" && Number(style.zIndex) > 0;
  }), true);
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Action 1 in cue 3"), { timeout: 15_000 });
  try {
    await frame().locator("#root h1").getByText("Details").waitFor({ timeout: 5_000 });
  } catch (error) {
    console.error(await frame().locator("body").evaluate(() => ({ root: document.querySelector("#root")?.outerHTML,
      overlays: Array.from(document.querySelectorAll("[data-prototype-transaction]"), (element) => element.outerHTML) })));
    throw error;
  }
  assert.equal(await page.locator("#demo-replay").isEnabled(), true);
  await page.locator("#demo-replay").click();
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  assert.equal(await frame().locator("input").inputValue(), "");
  await frame().locator("body").evaluate(() => { window.fixtureUnexpected = true; });
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("unexpectedly changed screen"));
  assert.equal(await frame().locator("#root h1").textContent(), "Home");
  assert.equal(await frame().locator("#root input").inputValue(), "");
  await page.locator("#nav-edition-visual-edition").click();
  await page.waitForFunction(() => !document.querySelector("#demo-rehearse")?.disabled);
  await page.locator("#demo-rehearse").click();
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Ready"));
  assert.equal(await frame().locator('[data-prototype-target="scroll"]').evaluate((element) => element.scrollTop), 40);
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Finished"));
  assert.equal(await frame().locator("rect").getAttribute("fill"), "blue");
  await page.locator("#nav-edition-noop-edition").click();
  await page.waitForFunction(() => !document.querySelector("#demo-rehearse")?.disabled);
  await page.locator("#demo-rehearse").click();
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("no visible interaction"));
  assert.equal(await page.locator(".demo-rehearsal-frames iframe").count(), 0);
  await page.locator("#nav-edition-draft-edition").click();
  await page.waitForFunction(() => document.querySelector("#demo-rehearse")?.disabled);
  await page.locator("#mark-plan-reviewed").click();
  await page.waitForFunction(() => !document.querySelector("#demo-rehearse")?.disabled);
  await page.locator("#nav-edition-failure-edition").click();
  await page.waitForFunction(() => !document.querySelector("#demo-rehearse")?.disabled);
  await page.locator("#demo-rehearse").click();
  await page.waitForFunction(() => document.querySelector(".demo-rehearsal-status")?.textContent?.includes("Action 1 in cue 2"));
  assert.match(await page.locator("p.demo-rehearsal-status").textContent(), /missing, disabled, ambiguous/u);
  assert.equal(await page.locator(".demo-rehearsal-frames iframe").count(), 0);
  await app.close();
  app = undefined;
  console.log(`PASS: ${packaged ? "Packaged Windows" : "Electron"} preflight, fresh audience, native bounds, F11 restoration, canvas fit, four Right Arrow screens and values, and Replay.`);
} finally {
  if (app) await app.close();
  await rm(scratch, { recursive: true, force: true });
}
