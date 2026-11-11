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
  assert.equal(initial.effectiveMode, "sandboxed");

  const selected = await store.setEnabled(initial.revision, false);
  assert.equal(selected.mode, "non-isolated");
  assert.equal(selected.effectiveMode, "non-sandboxed");
  assert.equal((await makeStore().getStatus()).mode, "isolated");
  assert.equal(await readFile(path.join(directory, "pack-preview-settings.json"), "utf8"), oldSetting);
  assert.equal(await readFile(path.join(directory, "app-settings.json"), "utf8"), oldSettingsDocument);
});
