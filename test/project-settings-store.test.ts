import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ProjectSettingsStore } from "../src/main/project-settings-store.js";
import { makeTestDirectory } from "./helpers.js";

test("missing settings default ON and saved OFF survives a new store", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const userData = path.join(testDirectory.path, "user-data");
    const projectFile = path.join(testDirectory.path, "projects", "demo.yaml");
    await mkdir(userData);
    const store = new ProjectSettingsStore(userData);

    assert.deepEqual(await store.load(projectFile), {
      autoEnrichResources: true,
      status: "default",
      suspendAutomaticEnrichment: false,
      error: null
    });
    assert.deepEqual(await store.setAutoEnrichResources(projectFile, false), {
      autoEnrichResources: false,
      status: "saved",
      suspendAutomaticEnrichment: false,
      error: null
    });
    assert.equal((await new ProjectSettingsStore(userData).load(projectFile)).autoEnrichResources, false);
  } finally {
    await testDirectory.cleanup();
  }
});

test("failed OFF writes stay pending and suspend automatic enrichment until retry", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const userData = path.join(testDirectory.path, "user-data");
    const projectFile = path.join(testDirectory.path, "project", "demo.yaml");
    await mkdir(userData);
    let fail = true;
    const store = new ProjectSettingsStore(userData, {
      rename: async (source, destination) => {
        if (fail) {
          throw new Error("Injected settings write failure.");
        }
        await rename(source, destination);
      }
    });

    const pending = await store.setAutoEnrichResources(projectFile, false);
    assert.equal(pending.autoEnrichResources, false);
    assert.equal(pending.status, "pending");
    assert.equal(pending.suspendAutomaticEnrichment, true);
    assert.ok(pending.error);
    assert.deepEqual(await store.load(projectFile), pending);

    fail = false;
    assert.deepEqual(await store.retry(projectFile), {
      autoEnrichResources: false,
      status: "saved",
      suspendAutomaticEnrichment: false,
      error: null
    });
    assert.equal((await new ProjectSettingsStore(userData).load(projectFile)).autoEnrichResources, false);
    assert.deepEqual((await readdir(path.join(userData, "project-settings"))).filter((name) => name.endsWith(".tmp")), []);
  } finally {
    await testDirectory.cleanup();
  }
});

test("invalid settings suspend enrichment instead of applying the ON default", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const userData = path.join(testDirectory.path, "user-data");
    const projectFile = path.join(testDirectory.path, "project", "demo.yaml");
    await mkdir(path.join(userData, "project-settings"), { recursive: true });
    const canonicalPath = path.normalize(path.resolve(projectFile));
    const identity = process.platform === "win32" ? canonicalPath.toLowerCase() : canonicalPath;
    const key = createHash("sha256").update(identity).digest("hex");
    const settingsFile = path.join(userData, "project-settings", `${key}.json`);
    const original = Buffer.from('{"schemaVersion":1,"autoEnrichResources":"false"}');
    await writeFile(settingsFile, original);

    const store = new ProjectSettingsStore(userData);
    const state = await store.load(projectFile);
    assert.equal(state.status, "error");
    assert.equal(state.autoEnrichResources, false);
    assert.equal(state.suspendAutomaticEnrichment, true);
    assert.deepEqual(await readFile(settingsFile), original);
  } finally {
    await testDirectory.cleanup();
  }
});
