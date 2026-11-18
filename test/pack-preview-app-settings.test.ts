import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PackPreviewSettingsStore } from "../src/main/pack-preview-settings-store.js";

test("saved non-isolated settings do not change the default mode or persist a session choice", async (t) => {
  const directory = path.resolve("test", ".test-data", `pack-settings-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  t.after(() => rm(directory, { recursive: true, force: true }));
  const oldSetting = JSON.stringify({
    schemaVersion: 1,
    enabled: false,
    revision: 5,
  });
  const oldSettingsDocument = JSON.stringify({
    schemaVersion: 2,
    packPreview: JSON.parse(oldSetting),
  });
  await writeFile(path.join(directory, "pack-preview-settings.json"), oldSetting);
  await writeFile(path.join(directory, "app-settings.json"), oldSettingsDocument);

  const makeStore = () => new PackPreviewSettingsStore("win32", "24.21.0", async () => ({
    state: "supported",
    reason: "checked fixture",
  }));
  const store = makeStore();
  const initial = await store.getStatus();
  assert.equal(initial.mode, "isolated");
  assert.equal(initial.effectiveMode, "split-sandboxed");

  const selected = await store.setEnabled(initial.revision, false);
  assert.equal(selected.mode, "non-isolated");
  assert.equal(selected.effectiveMode, "non-sandboxed");
  assert.equal((await makeStore().getStatus()).mode, "isolated");
  assert.equal(await readFile(path.join(directory, "pack-preview-settings.json"), "utf8"), oldSetting);
  assert.equal(await readFile(path.join(directory, "app-settings.json"), "utf8"), oldSettingsDocument);
});

test("Pack preview Settings keeps its checkbox and warning in the shared row layout", async () => {
  const source = await readFile(path.join(process.cwd(), "src", "renderer", "pack-preview.ts"), "utf8");
  assert.match(source, /settingsRow\("Preview mode"\)/u);
  assert.match(source, /fluentCheckbox\("Run Pack previews without isolation"/u);
  assert.match(source, /Isolated preview is selected, but isolation is unavailable\. Preview is blocked\./u);
  assert.match(source, /if \(isolationUnavailable\) \{\s*warningCallouts\.push\(fluentWarningCallout\(currentMode\)\);/u);
  assert.match(source, /fluentWarningCallout\("Pack preview runs without isolation as an ordinary Windows process\."/u);
  const headingIndex = source.indexOf('"Preview isolation"');
  const descriptionIndex = source.indexOf('"Applies to this app session. The checkbox takes effect immediately and resets when the app closes."');
  const rowAndWarningsIndex = source.indexOf("section.append(row.element, ...warningCallouts)");
  assert.ok(headingIndex >= 0 && headingIndex < descriptionIndex && descriptionIndex < rowAndWarningsIndex,
    "The section heading and description come before the row.");
  assert.match(source, /section\.append\(row\.element,\s*\.\.\.warningCallouts\)/u,
    "Warning callouts follow the row.");
});
