import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { RecentProjectsStore } from "../src/main/recent-projects-store.js";
import { makeTestDirectory } from "./helpers.js";

test("recent projects start empty, keep most-recent-first order, and persist", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const first = path.join(testDirectory.path, "first", "demo.yaml");
    const second = path.join(testDirectory.path, "second", "demo.yaml");
    const store = new RecentProjectsStore(testDirectory.path);

    assert.deepEqual(await store.list(), { entries: [], error: null });
    assert.deepEqual(await store.remember("First", first), {
      entries: [{ name: "First", projectFilePath: first }],
      error: null
    });
    assert.deepEqual(await store.remember("Second", second), {
      entries: [
        { name: "Second", projectFilePath: second },
        { name: "First", projectFilePath: first }
      ],
      error: null
    });

    const restarted = new RecentProjectsStore(testDirectory.path);
    assert.deepEqual((await restarted.list()).entries, [
      { name: "Second", projectFilePath: second },
      { name: "First", projectFilePath: first }
    ]);
  } finally {
    await testDirectory.cleanup();
  }
});

test("Windows-equivalent paths deduplicate and copied project paths stay distinct", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const first = path.join(testDirectory.path, "first", "demo.yaml");
    const copied = path.join(testDirectory.path, "copy", "demo.yaml");
    const store = new RecentProjectsStore(testDirectory.path);
    await store.remember("Same name", first);

    const separatorVariant = first.replaceAll("\\", "/").replace("/first/demo.yaml", "/first/./demo.yaml");
    await store.remember("Same name", separatorVariant);
    if (process.platform === "win32") {
      await store.remember("Same name", first.toUpperCase());
    }
    const result = await store.remember("Same name", copied);

    assert.deepEqual(result.entries, [
      { name: "Same name", projectFilePath: copied },
      { name: "Same name", projectFilePath: path.normalize(first) }
    ]);
    assert.equal(result.entries.length, 2);
  } finally {
    await testDirectory.cleanup();
  }
});

test("rename updates only an existing catalog entry and preserves its order", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const first = path.join(testDirectory.path, "first", "demo.yaml");
    const second = path.join(testDirectory.path, "second", "demo.yaml");
    const store = new RecentProjectsStore(testDirectory.path);
    await store.remember("First", first);
    await store.remember("Second", second);

    const renamed = await store.renameExisting(first, "Renamed");
    assert.deepEqual(renamed.entries, [
      { name: "Second", projectFilePath: second },
      { name: "Renamed", projectFilePath: first }
    ]);
    assert.deepEqual((await store.renameExisting(path.join(testDirectory.path, "removed", "demo.yaml"), "Ignored")).entries,
      renamed.entries);
    assert.deepEqual((await new RecentProjectsStore(testDirectory.path).list()).entries, renamed.entries);
  } finally {
    await testDirectory.cleanup();
  }
});

test("removal persists only the entry change and does not touch project files", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    const referencesDirectory = path.join(projectDirectory, "references");
    await mkdir(referencesDirectory, { recursive: true });
    const projectFile = path.join(projectDirectory, "demo.yaml");
    const mediaFile = path.join(referencesDirectory, "screen.png");
    await writeFile(projectFile, "saved project");
    await writeFile(mediaFile, Buffer.from([137, 80, 78, 71]));
    const recentPath = path.join(testDirectory.path, "recent-projects.json");
    const store = new RecentProjectsStore(testDirectory.path);
    await store.remember("Project", projectFile);
    const savedProject = await readFile(projectFile);
    const savedMedia = await readFile(mediaFile);

    assert.deepEqual(await store.remove(projectFile), { entries: [], error: null });
    assert.deepEqual(await readFile(projectFile), savedProject);
    assert.deepEqual(await readFile(mediaFile), savedMedia);
    assert.deepEqual((await new RecentProjectsStore(testDirectory.path).list()).entries, []);
    assert.equal((await readFile(recentPath, "utf8")).includes("Project"), false);
  } finally {
    await testDirectory.cleanup();
  }
});

test("malformed, unsupported, or invalid list data stays byte-identical and blocks writes", async (t) => {
  const invalidDocuments = [
    Buffer.from("{broken"),
    Buffer.from(JSON.stringify({ schemaVersion: 2, entries: [] })),
    Buffer.from(JSON.stringify({
      schemaVersion: 1,
      entries: [{ name: "Bad", projectFilePath: "relative/demo.yaml" }]
    })),
    Buffer.from(JSON.stringify({
      schemaVersion: 1,
      entries: [
        { name: "One", projectFilePath: "C:\\one\\demo.yaml" },
        { name: "Duplicate", projectFilePath: "C:\\one\\.\\demo.yaml" }
      ]
    }))
  ];

  for (const [index, bytes] of invalidDocuments.entries()) {
    await t.test(`invalid fixture ${index + 1}`, async () => {
      const testDirectory = await makeTestDirectory();
      try {
        const filePath = path.join(testDirectory.path, "recent-projects.json");
        await writeFile(filePath, bytes);
        const store = new RecentProjectsStore(testDirectory.path);
        const listed = await store.list();
        assert.ok(listed.error);
        assert.deepEqual(listed.entries, []);
        assert.equal((await store.remember("Project", path.join(testDirectory.path, "demo.yaml"))).error, listed.error);
        assert.equal((await store.remove(path.join(testDirectory.path, "demo.yaml"))).error, listed.error);
        assert.deepEqual(await readFile(filePath), bytes);
      } finally {
        await testDirectory.cleanup();
      }
    });
  }
});

test("unreadable list storage reports an error and does not create replacement data", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const filePath = path.join(testDirectory.path, "recent-projects.json");
    const original = Buffer.from("preserve these bytes");
    await writeFile(filePath, original);
    const store = new RecentProjectsStore(testDirectory.path, {
      readFile: async (target) => {
        if (target === filePath) {
          throw Object.assign(new Error("Access denied."), { code: "EACCES" });
        }
        return readFile(target);
      }
    });

    assert.ok((await store.list()).error);
    assert.ok((await store.remember("Project", path.join(testDirectory.path, "demo.yaml"))).error);
    assert.deepEqual(await readFile(filePath), original);
  } finally {
    await testDirectory.cleanup();
  }
});

test("failed replacement or temporary-file validation keeps the last good bytes", async (t) => {
  await t.test("replacement failure", async () => {
    const testDirectory = await makeTestDirectory();
    try {
      const projectFile = path.join(testDirectory.path, "demo.yaml");
      const normalStore = new RecentProjectsStore(testDirectory.path);
      await normalStore.remember("Project", projectFile);
      const listFile = path.join(testDirectory.path, "recent-projects.json");
      const saved = await readFile(listFile);
      const failingStore = new RecentProjectsStore(testDirectory.path, {
        rename: async () => {
          throw new Error("Injected rename failure.");
        }
      });

      const result = await failingStore.remove(projectFile);
      assert.ok(result.error);
      assert.deepEqual(result.entries, [{ name: "Project", projectFilePath: projectFile }]);
      assert.deepEqual(await readFile(listFile), saved);
      assert.deepEqual((await readdir(testDirectory.path)).filter((name) => name.endsWith(".tmp")), []);
    } finally {
      await testDirectory.cleanup();
    }
  });

  await t.test("invalid temporary replacement", async () => {
    const testDirectory = await makeTestDirectory();
    try {
      const projectFile = path.join(testDirectory.path, "demo.yaml");
      const normalStore = new RecentProjectsStore(testDirectory.path);
      await normalStore.remember("Project", projectFile);
      const listFile = path.join(testDirectory.path, "recent-projects.json");
      const saved = await readFile(listFile);
      const failingStore = new RecentProjectsStore(testDirectory.path, {
        readFile: async (target) => target === listFile
          ? readFile(target)
          : Buffer.from("invalid temporary data")
      });

      const result = await failingStore.remove(projectFile);
      assert.ok(result.error);
      assert.deepEqual(await readFile(listFile), saved);
      assert.deepEqual((await readdir(testDirectory.path)).filter((name) => name.endsWith(".tmp")), []);
    } finally {
      await testDirectory.cleanup();
    }
  });
});

test("queued updates do not lose concurrent additions or removals", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const first = path.join(testDirectory.path, "first", "demo.yaml");
    const second = path.join(testDirectory.path, "second", "demo.yaml");
    const third = path.join(testDirectory.path, "third", "demo.yaml");
    const store = new RecentProjectsStore(testDirectory.path);
    await store.remember("First", first);

    await Promise.all([
      store.remember("Second", second),
      store.remember("Third", third),
      store.remove(first)
    ]);

    assert.deepEqual((await store.list()).entries.map((entry) => entry.projectFilePath), [third, second]);
  } finally {
    await testDirectory.cleanup();
  }
});
