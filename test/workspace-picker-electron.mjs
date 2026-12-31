import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const root = path.resolve(".");
const output = process.env.WORKSPACE_PICKER_ARTIFACTS || path.join(os.tmpdir(), "demo-creator-workspace-picker");
const scratch = await mkdtemp(path.join(os.tmpdir(), "demo-creator-workspace-picker-"));
const profile = path.join(scratch, "profile");
const temp = path.join(scratch, "temp");
const longProject = "Workspace".repeat(12);
await mkdir(profile, { recursive: true });
await mkdir(temp, { recursive: true });
await mkdir(output, { recursive: true });
await writeFile(path.join(profile, "recent-projects.json"), JSON.stringify({
  schemaVersion: 1,
  entries: [
    { name: "Workspace picker fixture", projectFilePath: path.join(scratch, "demo.yaml") },
    { name: longProject, projectFilePath: path.join(scratch, "long", "demo.yaml") },
  ],
}));

let app;
try {
  app = await electron.launch({
    executablePath: require("electron"),
    args: [root, `--user-data-dir=${profile}`],
    env: { ...process.env, TEMP: temp, TMP: temp },
  });
  const actualProfile = await app.evaluate(({ app }) => app.getPath("userData"));
  const actualTemp = await app.evaluate(({ app }) => app.getPath("temp"));
  assert.equal(path.resolve(actualProfile).toLowerCase(), profile.toLowerCase(), "The app must use the fixture profile.");
  assert.equal(path.resolve(actualTemp).toLowerCase(), temp.toLowerCase(), "The app must use the fixture temp directory.");
  const page = await app.firstWindow();
  await page.locator("#open-project-sidebar-button").waitFor();

  const picker = page.locator("#workspace-picker");
  const close = picker.getByRole("button", { name: "Close", exact: true });
  const focused = () => page.evaluate(() => document.activeElement?.id);
  const waitForPicker = async () => {
    await picker.waitFor({ state: "visible" });
    await picker.evaluate(async (dialog) => {
      await Promise.all(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished));
    });
  };
  const tabToClose = async () => {
    await page.keyboard.press("Tab");
    if (await focused() !== "workspace-picker-close") {
      await page.keyboard.press("Tab");
    }
    assert.equal(await focused(), "workspace-picker-close",
      await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 300)));
  };
  const layout = (scope) => picker.evaluate((dialog, selected) => {
    const rect = (element) => {
      const { x, y, width, height, right, bottom } = element.getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    };
    const section = dialog.querySelector(`[data-workspace-group="${selected}"]`);
    const other = dialog.querySelector(`[data-workspace-group="${selected === "projects" ? "library" : "projects"}"]`);
    const title = dialog.querySelector("h2");
    const close = dialog.querySelector("#workspace-picker-close");
    const actions = [...section.querySelectorAll("button")].map((button) => ({
      label: button.textContent.trim(), ...rect(button),
    }));
    return {
      title: title.textContent.trim(), titleBox: rect(title), close: rect(close), dialog: rect(dialog),
      scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth,
      section: rect(section), otherHidden: other.hidden, otherVisible: other.getClientRects().length > 0,
      columns: getComputedStyle(dialog.querySelector(".workspace-picker-groups")).gridTemplateColumns,
      actions,
      focus: document.activeElement?.id,
      label: dialog.getAttribute("aria-labelledby"),
      titleId: title.id,
      sectionLabel: section.getAttribute("aria-label"),
    };
  }, scope);
  const check = async (scope, labels) => {
    const state = await layout(scope);
    assert.equal(state.title, scope === "projects" ? "Open or add a Project" : "Open or add a Pack");
    assert.equal(state.label, state.titleId);
    assert.equal(state.sectionLabel, scope === "projects" ? "Projects" : "Packs");
    assert.equal(state.otherHidden, true);
    assert.equal(state.otherVisible, false);
    assert.equal(state.columns.split(" ").length, 1);
    assert.ok(state.scrollWidth <= state.clientWidth + 1, "The dialog must not scroll horizontally.");
    assert.deepEqual(state.actions.map(({ label }) => label), labels);
    assert.ok(state.titleBox.y + state.titleBox.height > state.close.y &&
      state.close.y + state.close.height > state.titleBox.y, "Close must share the title row.");
    assert.ok(state.close.right > state.titleBox.right, "Close must be to the right of the title.");
    assert.ok(state.dialog.right - state.close.right < 32, "Close must be at the dialog's right edge.");
    assert.ok(state.section.y >= state.titleBox.bottom && state.section.y >= state.close.bottom);
    assert.ok(state.dialog.width <= 360);
    assert.ok(state.section.width > state.dialog.width - 64);
    for (const action of state.actions) {
      assert.ok(Math.abs(action.x - state.section.x) <= 1, `${action.label} must start at the section edge.`);
      assert.ok(Math.abs(action.width - state.section.width) <= 1,
        `${action.label} must use the single column: ${JSON.stringify({ action, section: state.section })}.`);
      assert.ok(action.height >= 30, `${action.label}: ${JSON.stringify(action)}`);
    }
    return state;
  };
  const capture = async (name) => {
    await page.screenshot({ path: path.join(output, `${name}.png`) });
  };

  await page.locator("#open-project-sidebar-button").click();
  await waitForPicker();
  await picker.getByRole("button", { name: "Workspace picker fixture" }).waitFor();
  const projects = await check("projects", ["Workspace picker fixture", longProject, "Open", "Import", "New"]);
  assert.equal(projects.focus, "workspace-picker-close");
  assert.ok(projects.actions[1].height > 32, "The long owner must wrap within the column.");
  await capture("projects");

  await page.keyboard.press("Tab");
  assert.equal(await picker.getByRole("button", { name: "Workspace picker fixture" }).evaluate((button) =>
    button === document.activeElement), true);
  await page.keyboard.press("Tab");
  assert.equal(await picker.getByRole("button", { name: longProject }).evaluate((button) =>
    button === document.activeElement), true);
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "workspace-picker-project-open");
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "workspace-picker-project-import");
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "workspace-picker-project-new");
  await tabToClose();
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
  assert.equal(await focused(), "open-project-sidebar-button");

  await page.locator("#open-pack-sidebar-button").click();
  await waitForPicker();
  const packs = await check("library", ["Open", "Import", "New"]);
  assert.equal(packs.focus, "workspace-picker-close");
  await capture("packs");
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "workspace-picker-pack-open");
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "workspace-picker-pack-import");
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "workspace-picker-pack-new");
  await tabToClose();
  await close.click();
  await picker.waitFor({ state: "hidden" });
  assert.equal(await focused(), "open-pack-sidebar-button");

  await page.locator("#open-project-sidebar-button").click();
  await waitForPicker();
  await check("projects", ["Workspace picker fixture", longProject, "Open", "Import", "New"]);
  await close.click();
  await picker.waitFor({ state: "hidden" });
  await page.locator("#open-pack-sidebar-button").click();
  await waitForPicker();
  await picker.getByRole("button", { name: "Open", exact: true }).click();
  await picker.waitFor({ state: "hidden" });
  await page.locator(".pack-creator-header-actions").waitFor({ timeout: 10_000 });

  await writeFile(path.join(output, "geometry.json"), JSON.stringify({ projects, packs }, null, 2));
  console.log(`PASS: Projects and Packs layout, scope, focus, Escape, Close, and Pack Open; screenshots: ${output}`);
} finally {
  if (app) await app.close();
  await rm(scratch, { recursive: true, force: true });
}
