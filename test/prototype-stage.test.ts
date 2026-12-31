import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { ProjectStore } from "../src/main/project-store.js";
import { registerPackPreviewScheme } from "../src/main/pack-preview-renderer-host.js";
import {
  boundedPrototypeStageInput,
  prototypeInteractionManifestSchemaV1,
  prototypeStageBridgeSource,
  prototypeStageUrl,
  upgradePrototypeStageBridge,
} from "../src/shared/prototype-stage.js";
import { prototypeStageCandidateId } from "../src/main/prototype-stage.js";
import { stageFixtureDelayedSource, stageFixtureManifest, stageFixturePack, stageFixtureSource } from "./prototype-stage-fixture.js";
import { makeTestDirectory } from "./helpers.js";

test("the stage manifest validates scoped targets and bounded interaction input", () => {
  assert.deepEqual(prototypeInteractionManifestSchemaV1.parse(stageFixtureManifest), stageFixtureManifest);
  assert.equal(prototypeStageUrl("fixture"), "prototype-stage://preview/fixture");
  assert.equal(prototypeStageCandidateId("prototype-stage://preview/fixture"), "fixture");
  assert.equal(prototypeStageCandidateId("prototype-stage://preview/fixture?other"), undefined);
  assert.equal(prototypeStageCandidateId("https://example.invalid/fixture"), undefined);
  const registrations: Array<{ scheme: string }> = [];
  registerPackPreviewScheme({ registerSchemesAsPrivileged(schemes) { registrations.push(...schemes); } }, ["prototype-stage"]);
  assert.deepEqual(registrations.map((item) => item.scheme), ["pack-preview", "prototype-stage"]);
  assert.equal(boundedPrototypeStageInput({ value: ["Northwind", 1, true, null] }), true);
  assert.equal(boundedPrototypeStageInput("a".repeat(16_384)), false);
  assert.equal(boundedPrototypeStageInput({ value: Number.NaN }), false);
  let deep: unknown = "end";
  for (let index = 0; index < 17; index++) deep = [deep];
  assert.equal(boundedPrototypeStageInput(deep), false);
  assert.throws(() => prototypeInteractionManifestSchemaV1.parse({
    ...stageFixtureManifest,
    interactions: [{ ...stageFixtureManifest.interactions[0], destinationScreenId: "missing" }],
  }), /unknown destination/u);
  assert.throws(() => prototypeInteractionManifestSchemaV1.parse({
    ...stageFixtureManifest,
    interactions: [{ ...stageFixtureManifest.interactions[0], target: "missing" }],
  }), /no matching screen control/u);
});

test("stage bridge upgrades preserve legacy click handling and keep marked bridges strict", () => {
  const old = `<script id="bridge">${prototypeStageBridgeSource(stageFixtureManifest)}</script>`;
  assert.equal(
    upgradePrototypeStageBridge(old, stageFixtureManifest),
    `<script id="bridge">${prototypeStageBridgeSource(stageFixtureManifest, false)}</script>`,
  );
  const marked = `<script data-prototype-click-controls id="bridge">${prototypeStageBridgeSource(stageFixtureManifest)}</script>`;
  assert.equal(upgradePrototypeStageBridge(marked, stageFixtureManifest), marked);
});

for (const packaged of [false, true]) test(packaged
  ? "the packaged app stage mounts a Pack and dispatches to a settled screen under app CSP"
  : "the real Electron stage mounts a Pack and dispatches to a settled screen under app CSP",
{ timeout: 60_000, skip: packaged && process.env.PROTOTYPE_STAGE_PACKAGED !== "1" }, async (t) => {
  const directory = (await makeTestDirectory(t, ".prototype-stage-")).path;
  await mkdir(directory, { recursive: true });
  const frame = await build({
    stdin: { contents: `${stageFixtureDelayedSource}\nimport { createRoot } from "react-dom/client";\ncreateRoot(document.getElementById("root")).render(<App />);`,
      loader: "tsx", resolveDir: process.cwd() },
    bundle: true, write: false, format: "iife", platform: "browser", target: "chrome132",
    plugins: [{
      name: "fixture-pack",
      setup(builder) {
        builder.onResolve({ filter: /^pack:sample-pack:/ }, () => ({ path: "fixture", namespace: "fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: stageFixturePack, loader: "tsx", resolveDir: process.cwd(),
        }));
      },
    }],
  });
  const javascript = frame.outputFiles[0]!.text.replaceAll("</script", "<\\/script");
  await writeFile(path.join(directory, "frame.html"), `<!doctype html><html><body><div id="root"></div><script>${prototypeStageBridgeSource(stageFixtureManifest)}</script><script>${javascript}</script></body></html>`);
  const index = await readFile(path.join(process.cwd(), "src", "renderer", "index.html"), "utf8");
  const csp = index.match(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?>/u)?.[0];
  assert.ok(csp, "the application CSP must be exercised");
  await writeFile(path.join(directory, "page.html"), `<!doctype html><html><head>${csp}</head><body><iframe sandbox="allow-scripts"></iframe><script src="./host.js"></script><script src="./runner.js"></script></body></html>`);
  await build({
    entryPoints: ["src/renderer/prototype-stage.ts"], bundle: true, format: "iife", globalName: "StageHost",
    platform: "browser", target: "chrome132", outfile: path.join(directory, "host.js"),
  });
  await build({
    entryPoints: ["src/main/prototype-stage.ts"], bundle: true, format: "cjs", platform: "node",
    outfile: path.join(directory, "main.cjs"),
  });
  await writeFile(path.join(directory, "runner.js"), `const frame = document.querySelector("iframe"); globalThis.stageHost = StageHost.createPrototypeStageHost(frame, ${JSON.stringify(stageFixtureManifest)}); frame.src = "prototype-stage://preview/fixture";`);
  await writeFile(path.join(directory, "manifest.json"), JSON.stringify(stageFixtureManifest));
  const requests: string[] = [];
  const server = createServer((request, response) => { requests.push(request.url ?? ""); response.end("unexpected"); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  if (packaged) {
    const projectDirectory = path.join(directory, "project");
    const profile = path.join(directory, "profile");
    await mkdir(projectDirectory, { recursive: true });
    await mkdir(profile, { recursive: true });
    const pin = { packId: "sample-pack", version: "1.2.3", contentHash: createHash("sha256").update("sample-pack").digest("hex") };
    const project = {
      schemaVersion: 3, id: randomUUID(), name: "Stage fixture", description: "Fixed two-screen Pack stage.",
      references: [], editions: [], packDependencies: [pin],
    };
    const created = await new ProjectStore().create(projectDirectory, project, 1, { initialPackDependencies: [pin] });
    const html = await readFile(path.join(directory, "frame.html"), "utf8");
    const candidateId = "fixture";
    const state = {
      schemaVersion: 1, projectId: project.id, prototypes: [{
        id: "fixture-prototype", name: "Stage fixture", scenario: project.description, revision: 1,
        packPins: [pin], referenceIds: [], files: [], versions: [],
        candidate: {
          id: candidateId, taskId: "fixture-task", requestId: randomUUID(), inputHash: pin.contentHash,
          contentHash: pin.contentHash, projectVersion: created.snapshot.version, prototypeId: "fixture-prototype",
          prototypeRevision: 1, packPins: [pin], files: [{ path: "src/App.tsx", content: stageFixtureSource }],
          previewHtml: html, manifest: stageFixtureManifest,
          checks: [{ id: "offline-build", status: "passing", message: "The offline Prototype build completed." }],
          createdAt: new Date().toISOString(),
        },
      }],
    };
    await mkdir(path.join(projectDirectory, ".demo-creator"), { recursive: true });
    await writeFile(path.join(projectDirectory, ".demo-creator", "prototypes.json"), JSON.stringify(state));
    const recent = JSON.stringify({ schemaVersion: 1, entries: [{ name: project.name, projectFilePath: path.join(projectDirectory, "demo.yaml") }] });
    for (const target of [profile, path.join(profile, "demo-creator"), path.join(profile, "Demo Creator"), path.join(profile, "AppData", "Roaming", "demo-creator"), path.join(profile, "AppData", "Roaming", "Demo Creator")]) {
      await mkdir(target, { recursive: true });
      await writeFile(path.join(target, "recent-projects.json"), recent);
    }
    const debugServer = createServer();
    await new Promise<void>((resolve) => debugServer.listen(0, "127.0.0.1", resolve));
    const debugAddress = debugServer.address();
    assert.ok(debugAddress && typeof debugAddress !== "string");
    await new Promise<void>((resolve) => debugServer.close(() => resolve()));
    const environment: NodeJS.ProcessEnv = {
      ...process.env, USERPROFILE: profile, APPDATA: path.join(profile, "AppData", "Roaming"),
      LOCALAPPDATA: path.join(profile, "AppData", "Local"), TEMP: directory, TMP: directory,
    };
    delete environment.ELECTRON_RUN_AS_NODE;
    const executable = path.join(process.cwd(), "release", "win-unpacked", "Demo Creator.exe");
    const child = spawn(executable, [`--remote-debugging-port=${debugAddress.port}`, `--user-data-dir=${profile}`], {
      cwd: process.cwd(), env: environment, stdio: ["ignore", "pipe", "pipe"],
    });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
    for (let attempt = 0; attempt < 60 && !browser; attempt++) {
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugAddress.port}`); }
      catch { await new Promise((resolve) => setTimeout(resolve, 250)); }
    }
    assert.ok(browser, stderr);
    try {
      const page = browser.contexts()[0]!.pages()[0]!;
      await page.waitForFunction(() => Boolean(document.querySelector("#open-project-sidebar-button")));
      await page.locator("#open-project-sidebar-button").click();
      await page.getByRole("button", { name: project.name, exact: true }).click();
      await page.locator(".project-prototype-review").waitFor();
      const frame = page.frameLocator("iframe.project-prototype-preview");
      await frame.getByRole("button", { name: "Open details" }).waitFor();
      const status = page.locator(".project-prototype-review [aria-live]");
      await status.getByText(/ready · home/u).waitFor();
      await page.getByRole("button", { name: "Run interaction" }).click();
      await frame.getByRole("heading", { name: "Details" }).waitFor();
      await page.getByRole("textbox", { name: "Interaction input" }).fill("Northwind");
      await page.getByRole("button", { name: "Run interaction" }).click();
      await frame.locator("output").getByText("Northwind").waitFor();
      assert.equal(await frame.locator("input").first().inputValue(), "Northwind");
      assert.equal(await frame.locator("h1").textContent(), "Details");
      assert.equal(await frame.locator("body").evaluate(() => typeof (window as unknown as { demoCreator?: unknown }).demoCreator), "undefined");
      assert.equal(await frame.locator("body").evaluate((_, port) =>
        fetch(`http://127.0.0.1:${port}/probe`).then(() => "allowed", () => "blocked"), address.port), "blocked");
      assert.equal(await frame.locator("body").evaluate(() => window.open("https://example.invalid") === null), true);
      await frame.locator("body").evaluate((_, port) => {
        setTimeout(() => { location.href = `http://127.0.0.1:${port}/navigation`; }, 0);
      }, address.port);
      try {
        await page.locator(".project-prototype-review [aria-live]").getByText(/navigation was blocked/u).waitFor({ timeout: 10_000 });
      } catch (error) {
        throw new Error(`${String(error)}\nstatus=${await status.textContent()}\nframe=${page.frames().map((item) => item.url()).join(",")}\n${stderr}`);
      }
      await frame.getByRole("button", { name: "Open details" }).waitFor();
      await page.getByRole("combobox", { name: "Prototype interaction" }).locator('option[value="open"]').waitFor({ state: "attached" });
      await page.getByRole("button", { name: "Run interaction" }).click();
      try { await frame.getByRole("heading", { name: "Details" }).waitFor({ timeout: 10_000 }); }
      catch (error) {
        throw new Error(`${String(error)}\nstatus=${await status.textContent()}\nframe=${await frame.locator("body").textContent()}\n${stderr}`);
      }
      await page.getByRole("textbox", { name: "Interaction input" }).waitFor();
      await page.getByRole("textbox", { name: "Interaction input" }).fill("Contoso");
      await page.getByRole("button", { name: "Run interaction" }).click();
      await frame.locator("output").getByText("Contoso").waitFor();
      assert.deepEqual(requests, []);
    } finally {
      await browser.close();
      child.kill();
    }
    return;
  }
  const electron = (await import("electron")).default;
  const environment: NodeJS.ProcessEnv = {
    ...process.env, PROTOTYPE_STAGE_TEST_ROOT: directory, PROTOTYPE_STAGE_TEST_PORT: String(address.port),
    PROTOTYPE_STAGE_TEST_STANDALONE: "1",
  };
  delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(String(electron), [path.join(process.cwd(), "test", "prototype-stage-electron.cjs")], {
    cwd: process.cwd(),
    env: environment,
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += String(chunk); });
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });
  const exit = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  assert.equal(exit, 0, `${stdout}\n${stderr}`);
  const resultLine = stdout.match(/STAGE_RESULT:(.+)/u);
  assert.ok(resultLine, stdout);
  const result = JSON.parse(resultLine[1]!);
  assert.equal(result.initial.activeScreenId, "home");
  assert.deepEqual(result.initial.controls, [{ target: "open", kind: "click", available: true }]);
  assert.equal(result.bridge, "undefined");
  assert.equal(result.network, "blocked");
  assert.equal(result.popup, true);
  assert.match(result.rejected, /not available/u);
  assert.match(result.failed, /disabled/u);
  assert.equal(result.afterFailed.observedInteraction, undefined);
  assert.equal(result.details.activeScreenId, "details");
  assert.deepEqual(result.details.controls, [{ target: "name", kind: "type", available: true }, { target: "other", kind: "type", available: true },
    { target: "choice", kind: "select", available: true }]);
  assert.equal(result.title, "Details");
  assert.equal(result.changed.activeScreenId, "details");
  assert.equal(result.retainedValue, "Northwind");
  assert.equal(result.field, "Northwind");
  assert.equal(result.output, "Northwind");
  assert.equal(result.second, "Second");
  assert.equal(result.retained, "Northwind");
  assert.match(result.readOnly, /not an editable field/u);
  assert.equal(result.readOnlySnapshot.controls[1].available, false);
  assert.match(result.badInput, /must be string/u);
  assert.equal(result.selectedValue, "second");
  assert.equal(result.selected.values.choice, "second");
  assert.equal(result.final.observedInteraction.interactionId, "choice");
  for (const invalid of result.rendered.invalid) {
    assert.equal(invalid.available, false);
    assert.equal(invalid.invalidClick, true);
    assert.match(invalid.error, /target "open"/u);
    assert.deepEqual(invalid.clicks, []);
  }
  for (const valid of [result.rendered.ordinary, result.rendered.motion]) {
    assert.equal(valid.error, "");
    assert.equal(valid.available, true);
    assert.deepEqual(valid.clicks, ["link-1"]);
  }
  assert.equal(result.rendered.motion.pressedLink, "link-1");
  for (const valid of [result.rendered.single, result.rendered.wrapped]) {
    assert.equal(valid.error, "");
    assert.equal(valid.pressedLink, "link-0");
    assert.deepEqual(valid.clicks, ["link-0"]);
  }
  assert.equal(result.afterNavigation, "prototype-stage://preview/fixture", stderr);
  assert.deepEqual(requests, []);
  const html = await readFile(path.join(directory, "frame.html"), "utf8");
  assert.match(html, /\("home"\)/u);
  await writeFile(path.join(directory, "frame.html"), html.replace('("home")', '("details")'));
  const wrong = spawn(String(electron), [path.join(process.cwd(), "test", "prototype-stage-electron.cjs")], {
    cwd: process.cwd(), env: { ...environment, PROTOTYPE_STAGE_TEST_WRONG: "1" }, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { if (wrong.exitCode === null) wrong.kill(); });
  let wrongOutput = "";
  wrong.stdout.on("data", (chunk) => { wrongOutput += String(chunk); });
  assert.equal(await new Promise<number | null>((resolve, reject) => {
    wrong.once("error", reject);
    wrong.once("exit", resolve);
  }), 0);
  assert.match(wrongOutput, /did not mount initial screen "home"/u);
});
