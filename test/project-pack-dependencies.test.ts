import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import {
  decodeProjectFiles,
  encodePhysicalProject,
  readProjectLayout
} from "../src/main/project-layout.js";
import {
  ExternalProjectEditError,
  ProjectStore
} from "../src/main/project-store.js";
import { stageProjectTransaction } from "../src/main/project-transaction.js";
import type { DemoProject } from "../src/shared/model.js";
import { validateProject } from "../src/shared/validation.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

const dependency = {
  packId: "azure-icons",
  version: "1.2.3",
  contentHash: "a".repeat(64)
};

async function fixture() {
  const directory = await makeTestDirectory();
  const projectDirectory = path.join(directory.path, "project");
  await mkdir(projectDirectory);
  return {
    ...directory,
    projectDirectory,
    file: path.join(projectDirectory, "demo.yaml")
  };
}

function projectWithBindings(): DemoProject {
  const project = sampleProject();
  project.references.push({
    id: "reference-1",
    kind: "webPage",
    uri: "https://example.test/product"
  });
  project.editions[0]!.referenceIds.push("reference-1");
  project.editions[0]!.story.cues[0]!.componentRef = {
    packId: "component-pack",
    packVersion: "2.0.0",
    componentId: "overview"
  };
  return project;
}

function linkedProject(project = projectWithBindings()): DemoProject {
  return {
    ...structuredClone(project),
    schemaVersion: 3,
    packDependencies: [structuredClone(dependency)]
  };
}

function userData(project: DemoProject): Omit<DemoProject, "schemaVersion" | "packDependencies"> {
  const { schemaVersion: _schemaVersion, packDependencies: _dependencies, ...data } =
    structuredClone(project);
  return data;
}

function assertPrePackManifestReaderRejects(source: string): void {
  const manifest = parse(source);
  if (!manifest || typeof manifest !== "object" ||
      ![1, 2].includes((manifest as { schemaVersion?: number }).schemaVersion ?? 0)) {
    throw new Error("This project layout version is not supported. No files were changed.");
  }
}

function assertPrePackJournalReaderRejects(source: string): void {
  const journal = JSON.parse(source) as { schemaVersion?: number };
  if (journal.schemaVersion !== 1) {
    throw new Error("This Project transaction journal version is not supported.");
  }
}

async function snapshotTree(root: string): Promise<Array<[string, string]>> {
  const result: Array<[string, string]> = [];
  async function visit(directory: string, relative = ""): Promise<void> {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name))) {
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      const child = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        result.push([`${childRelative}/`, "directory"]);
        await visit(child, childRelative);
      } else {
        result.push([childRelative, (await readFile(child)).toString("base64")]);
      }
    }
  }
  await visit(root);
  return result;
}

async function snapshotLiveProject(root: string): Promise<Array<[string, string]>> {
  return (await snapshotTree(root)).filter(([relative]) =>
    relative === "demo.yaml" || relative.startsWith("editions/"));
}

for (const layoutVersion of [1, 2] as const) {
  test(`Pack links upgrade and restore layout ${layoutVersion} without changing Project records`, async () => {
    const f = await fixture();
    try {
      const store = new ProjectStore();
      const original = projectWithBindings();
      const created = await store.create(f.projectDirectory, original, layoutVersion);
      const added = await store.addPackDependency(dependency, created.snapshot.version);

      assert.equal(added.snapshot.project.schemaVersion, 3);
      assert.deepEqual(added.snapshot.project.packDependencies, [dependency]);
      assert.deepEqual(userData(added.snapshot.project), userData({
        ...original,
        ...(layoutVersion === 2 ? { defaultEditionId: "edition-1" } : {})
      }));
      let manifest = parse(await readFile(f.file, "utf8"));
      assert.equal(manifest.schemaVersion, 3);
      assert.deepEqual(manifest.packDependencies, [dependency]);
      if (layoutVersion === 1) {
        assert.ok(Array.isArray(manifest.editions));
        assert.equal(manifest.editions[0].schemaVersion, 1);
        assert.equal(manifest.editionIds, undefined);
        assert.equal(manifest.revision, undefined);
      } else {
        assert.equal(manifest.editions, undefined);
        assert.deepEqual(manifest.editionIds, ["edition-1"]);
        assert.equal(typeof manifest.revision, "string");
        const edition = parse(await readFile(
          path.join(f.projectDirectory, "editions", "edition-1", "edition.yaml"),
          "utf8"
        ));
        assert.equal(edition.schemaVersion, 2);
        assert.deepEqual(edition.story.cues[0].componentRef, original.editions[0]!.story.cues[0]!.componentRef);
      }

      const edited = structuredClone(added.snapshot.project);
      edited.name = "Linked Project";
      const saved = await store.save(edited, added.snapshot.version);
      const bypass = structuredClone(edited) as unknown as Record<string, unknown>;
      bypass.schemaVersion = 1;
      delete bypass.packDependencies;
      const linkedBeforeBypass = await snapshotTree(f.projectDirectory);
      await assert.rejects(
        () => store.save(bypass, saved.version),
        /Project Pack action/
      );
      assert.deepEqual(await snapshotTree(f.projectDirectory), linkedBeforeBypass);
      const removed = await store.removePackDependency(dependency, saved.version);
      assert.equal(removed.snapshot.project.schemaVersion, 1);
      assert.equal(removed.snapshot.project.packDependencies, undefined);
      assert.deepEqual(userData(removed.snapshot.project), userData(edited));
      manifest = parse(await readFile(f.file, "utf8"));
      assert.equal(manifest.schemaVersion, layoutVersion);
      assert.equal(manifest.packDependencies, undefined);
      if (layoutVersion === 1) {
        assert.ok(Array.isArray(manifest.editions));
      } else {
        assert.deepEqual(manifest.editionIds, ["edition-1"]);
        assert.equal(
          parse(await readFile(
            path.join(f.projectDirectory, "editions", "edition-1", "edition.yaml"),
            "utf8"
          )).schemaVersion,
          2
        );
      }
      assert.deepEqual((await new ProjectStore().open(f.file)).project, removed.snapshot.project);
    } finally {
      await f.cleanup();
    }
  });
}

test("Pack dependency validation rejects malformed, empty, and mixed version-three shapes", () => {
  const valid = linkedProject();
  for (const mutation of [
    { ...valid, packDependencies: [] },
    { ...valid, packDependencies: [{ ...dependency, packId: "../escape" }] },
    { ...valid, packDependencies: [{ ...dependency, version: "1.2" }] },
    { ...valid, packDependencies: [{ ...dependency, contentHash: "not-a-hash" }] },
    { ...valid, packDependencies: [dependency, dependency] },
    { ...valid, packDependencies: [dependency], extra: true },
    { ...valid, schemaVersion: 1, packDependencies: [dependency] }
  ]) {
    assert.throws(() => validateProject(mutation));
  }

  assert.throws(() => decodeProjectFiles(new Map([[
    "demo.yaml",
    Buffer.from(stringify({
      ...valid,
      editionIds: ["edition-1"],
      revision: "mixed"
    }))
  ]])), /mix|unrecognized|edition/i);

  const split = encodePhysicalProject(valid);
  const splitManifest = parse(split.get("demo.yaml")!.toString("utf8"));
  for (const mutation of [
    { ...splitManifest, packDependencies: [] },
    { ...splitManifest, packDependencies: undefined },
    { ...splitManifest, editions: valid.editions }
  ]) {
    const files = new Map(split);
    files.set("demo.yaml", Buffer.from(stringify(mutation)));
    assert.throws(() => decodeProjectFiles(files));
  }
});

test("Project creation starts without Pack links", async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      () => new ProjectStore().create(f.projectDirectory, linkedProject()),
      /without Pack links/
    );
    assert.deepEqual(await readdir(f.projectDirectory), []);
  } finally {
    await f.cleanup();
  }
});

for (const layoutVersion of [1, 2] as const) {
  test(`older Project readers and stale layout-${layoutVersion} saves preserve linked bytes`, async () => {
    const f = await fixture();
    try {
      const staleStore = new ProjectStore();
      const initial = await staleStore.create(f.projectDirectory, projectWithBindings(), layoutVersion);
      const supportingStore = new ProjectStore();
      await supportingStore.open(f.file);
      await supportingStore.addPackDependency(dependency, initial.snapshot.version);
      const linkedBytes = await snapshotLiveProject(f.projectDirectory);

      const linkedManifest = await readFile(f.file, "utf8");
      assert.throws(() => assertPrePackManifestReaderRejects(linkedManifest), /not supported/);

      const stale = structuredClone(initial.snapshot.project);
      stale.name = "An older snapshot must not overwrite the Pack link.";
      await assert.rejects(
        () => staleStore.save(stale, initial.snapshot.version),
        (error: unknown) => error instanceof ExternalProjectEditError
      );
      assert.deepEqual(await snapshotLiveProject(f.projectDirectory), linkedBytes);
    } finally {
      await f.cleanup();
    }
  });
}

for (const committed of [false, true]) {
  test(`interrupted linked split save ${committed ? "rolls forward" : "rolls back"} through journal version 2`, async () => {
    const f = await fixture();
    try {
      const initial = await new ProjectStore().create(f.projectDirectory, projectWithBindings(), 2);
      const failing = new ProjectStore(async (source, destination) => {
        if (String(destination) === f.file) {
          if (committed) await rename(source, destination);
          throw new Error("Interrupted link save.");
        }
        await rename(source, destination);
      });
      await failing.open(f.file);
      await assert.rejects(
        () => failing.addPackDependency(dependency, initial.snapshot.version),
        /Interrupted link save/
      );
      const transaction = path.join(f.projectDirectory, ".demo-creator", "transaction");
      const journalBytes = await readFile(path.join(transaction, "journal.json"), "utf8");
      const journal = JSON.parse(journalBytes);
      assert.equal(journal.schemaVersion, 2);
      const interruptedBeforeOldReader = await snapshotTree(f.projectDirectory);
      assert.throws(
        () => assertPrePackJournalReaderRejects(journalBytes),
        /journal version is not supported/
      );
      assert.deepEqual(await snapshotTree(f.projectDirectory), interruptedBeforeOldReader);

      const reopened = await new ProjectStore().open(f.file);
      assert.equal(reopened.project.schemaVersion, committed ? 3 : 1);
      assert.deepEqual(reopened.project.packDependencies, committed ? [dependency] : undefined);
      assert.equal(
        parse(await readFile(f.file, "utf8")).schemaVersion,
        committed ? 3 : 2
      );
      await assert.rejects(() => readdir(transaction), { code: "ENOENT" });
    } finally {
      await f.cleanup();
    }
  });

  test(`interrupted last-link removal ${committed ? "rolls forward" : "rolls back"} with journal version 2`, async () => {
    const f = await fixture();
    try {
      const store = new ProjectStore();
      const created = await store.create(f.projectDirectory, projectWithBindings(), 2);
      const linked = await store.addPackDependency(dependency, created.snapshot.version);
      const failing = new ProjectStore(async (source, destination) => {
        if (String(destination) === f.file) {
          if (committed) await rename(source, destination);
          throw new Error("Interrupted link removal.");
        }
        await rename(source, destination);
      });
      await failing.open(f.file);
      await assert.rejects(
        () => failing.removePackDependency(dependency, linked.snapshot.version),
        /Interrupted link removal/
      );
      const transaction = path.join(f.projectDirectory, ".demo-creator", "transaction");
      const journalBytes = await readFile(path.join(transaction, "journal.json"), "utf8");
      assert.equal(JSON.parse(journalBytes).schemaVersion, 2);
      const beforeOldReader = await snapshotTree(f.projectDirectory);
      assert.throws(
        () => assertPrePackJournalReaderRejects(journalBytes),
        /journal version is not supported/
      );
      assert.deepEqual(await snapshotTree(f.projectDirectory), beforeOldReader);

      const reopened = await new ProjectStore().open(f.file);
      assert.equal(reopened.project.schemaVersion, committed ? 1 : 3);
      assert.deepEqual(reopened.project.packDependencies, committed ? undefined : [dependency]);
      assert.equal(parse(await readFile(f.file, "utf8")).schemaVersion, committed ? 2 : 3);
      await assert.rejects(() => readdir(transaction), { code: "ENOENT" });
    } finally {
      await f.cleanup();
    }
  });
}

test("normal split saves keep journal version one", async () => {
  const f = await fixture();
  try {
    const initial = await new ProjectStore().create(f.projectDirectory, projectWithBindings(), 2);
    const next = structuredClone(initial.snapshot.project);
    next.name = "Journal one";
    const before = await readProjectLayout(f.projectDirectory);
    await stageProjectTransaction(
      f.projectDirectory,
      next.id,
      before.files,
      encodePhysicalProject(next)
    );
    const journal = JSON.parse(await readFile(
      path.join(f.projectDirectory, ".demo-creator", "transaction", "journal.json"),
      "utf8"
    ));
    assert.equal(journal.schemaVersion, 1);
    const reopened = await new ProjectStore().open(f.file);
    assert.equal(reopened.project.schemaVersion, 1);
    assert.equal(reopened.project.name, initial.snapshot.project.name);
    await assert.rejects(() => readdir(path.join(
      f.projectDirectory,
      ".demo-creator",
      "transaction"
    )), { code: "ENOENT" });
  } finally {
    await f.cleanup();
  }
});

for (const committed of [false, true]) {
  for (const target of ["manifest", "edition"] as const) {
  test(`linked recovery refuses a third-hash ${target} after ${committed ? "commit" : "rollback"}`, async () => {
    const f = await fixture();
    try {
      const initial = await new ProjectStore().create(f.projectDirectory, projectWithBindings(), 2);
      const failing = new ProjectStore(async (source, destination) => {
        if (String(destination) === f.file) {
          if (committed) await rename(source, destination);
          throw new Error("Interrupted link save.");
        }
        await rename(source, destination);
      });
      await failing.open(f.file);
      await assert.rejects(
        () => failing.addPackDependency(dependency, initial.snapshot.version),
        /Interrupted link save/
      );
      const changedPath = target === "manifest"
        ? f.file
        : path.join(f.projectDirectory, "editions", "edition-1", "edition.yaml");
      await writeFile(changedPath, `third-hash ${target} bytes`);
      const before = await snapshotTree(f.projectDirectory);
      await assert.rejects(() => new ProjectStore().open(f.file), /Recovery blocked/);
      assert.deepEqual(await snapshotTree(f.projectDirectory), before);
    } finally {
      await f.cleanup();
    }
  });
  }
}

test("recovery refuses an incompatible journal before changing linked Project files", async () => {
  const f = await fixture();
  try {
    const initial = await new ProjectStore().create(f.projectDirectory, projectWithBindings(), 2);
    const failing = new ProjectStore(async (source, destination) => {
      if (String(destination) === f.file) throw new Error("Interrupted link save.");
      await rename(source, destination);
    });
    await failing.open(f.file);
    await assert.rejects(
      () => failing.addPackDependency(dependency, initial.snapshot.version),
      /Interrupted link save/
    );
    const journalPath = path.join(
      f.projectDirectory,
      ".demo-creator",
      "transaction",
      "journal.json"
    );
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    assert.equal(journal.schemaVersion, 2);
    journal.schemaVersion = 1;
    await writeFile(journalPath, JSON.stringify(journal));
    const before = await snapshotTree(f.projectDirectory);
    await assert.rejects(
      () => new ProjectStore().open(f.file),
      /journal version is incompatible/
    );
    assert.deepEqual(await snapshotTree(f.projectDirectory), before);

    assert.equal(journal.schemaVersion, 1);
  } finally {
    await f.cleanup();
  }
});
