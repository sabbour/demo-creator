import assert from "node:assert/strict";
import { constants as fsConstants } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ExternalProjectEditError, ProjectStore } from "../src/main/project-store.js";
import { RecentProjectsStore } from "../src/main/recent-projects-store.js";
import type { Edition } from "../src/shared/model.js";
import { parseProjectYaml, stringifyProjectYaml } from "../src/shared/validation.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

for (const layoutVersion of [1, 2] as const) {
  test(`unlinking the last Pack preserves Prototype pins in layout ${layoutVersion}`, async () => {
    const directory = await makeTestDirectory();
    try {
      const projectDirectory = path.join(directory.path, "project");
      await mkdir(projectDirectory);
      const dependency = { packId: "pack-1", version: "1.0.0", contentHash: "a".repeat(64) };
      const project = sampleProject();
      const pinned: Edition = {
        schemaVersion: 1, id: "pinned", name: "Pinned", referenceIds: [], reviewState: "draft",
        prototypeVersionRef: { projectId: project.id, prototypeId: "prototype-1", revision: 2, contentHash: "b".repeat(64) },
        story: { cues: [{ id: "screen-cue", narration: "Screen.", prototypeScreenId: "screen-1", actions: [] }] }
      };
      project.editions.push(pinned);
      const store = new ProjectStore();
      const created = await store.create(projectDirectory, project, layoutVersion);
      const linked = await store.addPackDependency(dependency, created.snapshot.version);
      assert.deepEqual(linked.snapshot.project.editions[1], pinned);
      const unlinked = await store.removePackDependency(dependency, linked.snapshot.version);
      assert.equal(unlinked.snapshot.project.schemaVersion, 1);
      assert.equal(unlinked.snapshot.project.packDependencies, undefined);
      assert.deepEqual(unlinked.snapshot.project.editions[1], pinned);
      assert.deepEqual((await new ProjectStore().open(path.join(projectDirectory, "demo.yaml"))).project, unlinked.snapshot.project);
      const saved = await store.save(unlinked.snapshot.project, unlinked.snapshot.version);
      assert.deepEqual((await store.reload()).project.editions[1], pinned);
      assert.ok(saved.version);
    } finally { await directory.cleanup(); }
  });
}

test("media import collision keeps the existing destination bytes", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const existingBytes = Buffer.from("keep existing media");
    let destinationPath = "";
    const store = new ProjectStore(undefined, undefined, async (_source, destination, flags) => {
      destinationPath = String(destination);
      assert.equal(flags, fsConstants.COPYFILE_EXCL);
      await writeFile(destination, existingBytes);
      throw Object.assign(new Error("Destination already exists."), { code: "EEXIST" });
    });
    await store.create(projectDirectory, sampleProject());
    const projectFile = path.join(projectDirectory, "demo.yaml");
    const savedYaml = await readFile(projectFile);
    const sourceFile = path.join(testDirectory.path, "source.png");
    await writeFile(sourceFile, png);

    await assert.rejects(
      () => store.importMedia("screenshot", sourceFile),
      /Could not copy the selected file: Destination already exists/
    );
    assert.ok(destinationPath);
    assert.deepEqual(await readFile(destinationPath), existingBytes);
    assert.deepEqual(await readFile(projectFile), savedYaml);
    assert.deepEqual(await readFile(sourceFile), png);
  } finally {
    await testDirectory.cleanup();
  }
});

test("media import write failure removes its partial copy and preserves saved bytes", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    const referencesDirectory = path.join(projectDirectory, "references");
    await mkdir(referencesDirectory, { recursive: true });
    const existingMedia = Buffer.from([...png, 0x7f]);
    await writeFile(path.join(referencesDirectory, "keep.png"), existingMedia);
    const project = sampleProject();
    project.references.push({
      id: "keep",
      kind: "screenshot",
      uri: "references/keep.png"
    });
    let destinationPath = "";
    const store = new ProjectStore(undefined, undefined, async (_source, destination, flags) => {
      destinationPath = String(destination);
      assert.equal(flags, fsConstants.COPYFILE_EXCL);
      await writeFile(destination, Buffer.from("partial copy"));
      throw Object.assign(new Error("Forced copy failure."), { code: "EIO" });
    });
    await store.create(projectDirectory, project);
    const projectFile = path.join(projectDirectory, "demo.yaml");
    const savedYaml = await readFile(projectFile);
    const sourceFile = path.join(testDirectory.path, "source.png");
    await writeFile(sourceFile, png);

    await assert.rejects(
      () => store.importMedia("screenshot", sourceFile),
      /Could not copy the selected file: Forced copy failure/
    );
    assert.ok(destinationPath);
    await assert.rejects(() => stat(destinationPath), { code: "ENOENT" });
    assert.deepEqual(await readFile(projectFile), savedYaml);
    assert.deepEqual(await readFile(path.join(referencesDirectory, "keep.png")), existingMedia);
    assert.deepEqual(await readFile(sourceFile), png);
    assert.deepEqual(await readdir(referencesDirectory), ["keep.png"]);
  } finally {
    await testDirectory.cleanup();
  }
});

test("create writes one project file and refuses to overwrite it", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const created = await store.create(projectDirectory, sampleProject());
    assert.equal(created.snapshot.project.name, "Sample project");
    assert.equal(created.snapshot.layoutVersion, 1);
    assert.deepEqual(parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8")), sampleProject());
    assert.equal((await new ProjectStore().open(path.join(projectDirectory, "demo.yaml"))).layoutVersion, 1);
    await assert.rejects(() => store.create(projectDirectory, sampleProject()), /EEXIST|already exists/i);
  } finally {
    await testDirectory.cleanup();
  }
});

test("new empty projects receive a stable Default edition", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "new-project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const created = await store.create(projectDirectory, {
      schemaVersion: 1,
      id: "new-project",
      name: "New project",
      description: "A new project.",
      references: [],
      editions: []
    });
    const edition = created.snapshot.project.editions[0];
    assert.ok(edition);
    assert.equal(edition.name, "Default");
    assert.equal(edition.reviewState, "draft");
    assert.deepEqual(edition.referenceIds, []);
    assert.deepEqual(edition.story, { cues: [] });
    assert.equal(created.snapshot.project.defaultEditionId, edition.id);

    const reopened = await new ProjectStore().open(path.join(projectDirectory, "demo.yaml"));
    assert.equal(reopened.project.defaultEditionId, edition.id);

    const renamed = structuredClone(created.snapshot.project);
    renamed.editions[0]!.name = "Renamed default";
    const renamedSave = await store.save(renamed, created.snapshot.version);
    assert.equal(renamedSave.version === created.snapshot.version, false);
    assert.equal(renamed.defaultEditionId, edition.id);

    const secondEdition = {
      schemaVersion: 1 as const,
      id: "edition-2",
      name: "Second",
      referenceIds: [],
      reviewState: "draft" as const,
      story: { cues: [] }
    };
    const changedDefault = structuredClone(renamed);
    changedDefault.editions.push(secondEdition);
    changedDefault.defaultEditionId = secondEdition.id;
    const changedDefaultSave = await store.save(changedDefault, renamedSave.version);
    const removedOldDefault = {
      ...changedDefault,
      editions: [secondEdition]
    };
    const removedOldDefaultSave = await store.save(removedOldDefault, changedDefaultSave.version);
    assert.equal(removedOldDefaultSave.version !== changedDefaultSave.version, true);

    const invalidDeletion = { ...removedOldDefault, editions: [] };
    const savedBytes = await readFile(path.join(projectDirectory, "demo.yaml"));
    await assert.rejects(() => store.save(invalidDeletion, removedOldDefaultSave.version), /default edition/i);
    assert.deepEqual(await readFile(path.join(projectDirectory, "demo.yaml")), savedBytes);
  } finally {
    await testDirectory.cleanup();
  }
});

test("rename uses normal save semantics and keeps the recent entry in place", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    const firstProjectFile = path.join(projectDirectory, "demo.yaml");
    const secondProjectFile = path.join(testDirectory.path, "second", "demo.yaml");
    await mkdir(projectDirectory);
    const projectStore = new ProjectStore();
    const created = await projectStore.create(projectDirectory, sampleProject());
    const recentProjects = new RecentProjectsStore(testDirectory.path);
    await recentProjects.remember("First", firstProjectFile);
    await recentProjects.remember("Second", secondProjectFile);

    const renamed = structuredClone(created.snapshot.project);
    renamed.name = "Renamed first";
    const saved = await projectStore.save(renamed, created.snapshot.version);
    const catalog = await recentProjects.renameExisting(firstProjectFile, renamed.name);

    assert.equal(saved.version === created.snapshot.version, false);
    assert.deepEqual(catalog.entries, [
      { name: "Second", projectFilePath: secondProjectFile },
      { name: "Renamed first", projectFilePath: firstProjectFile }
    ]);
    assert.equal(parseProjectYaml(await readFile(firstProjectFile, "utf8")).name, "Renamed first");
  } finally {
    await testDirectory.cleanup();
  }
});

test("save detects external edits and preserves the disk version", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const created = await store.create(projectDirectory, sampleProject());
    const external = structuredClone(created.snapshot.project);
    external.name = "External edit";
    await writeFile(path.join(projectDirectory, "demo.yaml"), stringifyProjectYaml(external));

    const local = structuredClone(created.snapshot.project);
    local.name = "Local edit";
    await assert.rejects(
      () => store.save(local, created.snapshot.version),
      (error: unknown) => error instanceof ExternalProjectEditError
    );
    assert.equal(parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8")).name, "External edit");
  } finally {
    await testDirectory.cleanup();
  }
});

test("concurrent saves with one version allow only the first write", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const created = await store.create(projectDirectory, sampleProject());
    const first = structuredClone(created.snapshot.project);
    const second = structuredClone(created.snapshot.project);
    first.name = "First save";
    second.name = "Second save";

    const results = await Promise.allSettled([
      store.save(first, created.snapshot.version),
      store.save(second, created.snapshot.version)
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.filter((result) => result.status === "rejected").length, 1);
    const final = parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8"));
    assert.equal(final.name, "First save");
  } finally {
    await testDirectory.cleanup();
  }
});

test("failed atomic replacement leaves the project file and media intact", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const normalStore = new ProjectStore();
    const created = await normalStore.create(projectDirectory, sampleProject());
    const sourceFile = path.join(testDirectory.path, "source.png");
    await writeFile(sourceFile, png);
    const uri = await normalStore.importMedia("screenshot", sourceFile);
    const withMedia = structuredClone(created.snapshot.project);
    withMedia.references.push({ id: "image-1", kind: "screenshot", uri });
    const saved = await normalStore.save(withMedia, created.snapshot.version);
    const mediaPath = path.join(projectDirectory, ...uri.split("/"));

    const failingStore = new ProjectStore(async () => {
      throw new Error("Forced replacement failure.");
    });
    await failingStore.open(path.join(projectDirectory, "demo.yaml"));
    const withoutMedia = structuredClone(withMedia);
    withoutMedia.references = [];
    await assert.rejects(() => failingStore.save(withoutMedia, saved.version), /Forced replacement failure/);
    assert.equal((await stat(mediaPath)).isFile(), true);
    assert.equal(parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8")).references.length, 1);
    const siblings = await readdir(projectDirectory);
    assert.equal(siblings.some((name) => name.endsWith(".tmp")), false);

    await normalStore.save(withoutMedia, saved.version);
    await assert.rejects(() => stat(mediaPath), { code: "ENOENT" });
    assert.equal(parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8")).references.length, 0);
  } finally {
    await testDirectory.cleanup();
  }
});

test("media replacement keeps the old file on save failure and deletes it after a successful save", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    let failNextRename = false;
    const store = new ProjectStore(async (source, destination) => {
      if (failNextRename) {
        failNextRename = false;
        throw new Error("Forced replacement failure.");
      }
      await rename(source, destination);
    });
    const created = await store.create(projectDirectory, sampleProject());
    const oldSource = path.join(testDirectory.path, "old.png");
    const newSource = path.join(testDirectory.path, "new.png");
    await writeFile(oldSource, Buffer.from([...png, 1]));
    await writeFile(newSource, Buffer.from([...png, 2]));
    const oldUri = await store.importMedia("screenshot", oldSource);
    const withOldMedia = structuredClone(created.snapshot.project);
    withOldMedia.references.push({ id: "image-1", kind: "screenshot", uri: oldUri });
    const savedOldMedia = await store.save(withOldMedia, created.snapshot.version);
    const oldPath = path.join(projectDirectory, ...oldUri.split("/"));

    const newUri = await store.importMedia("screenshot", newSource);
    const replacement = structuredClone(withOldMedia);
    replacement.references[0]!.uri = newUri;
    const newPath = path.join(projectDirectory, ...newUri.split("/"));
    failNextRename = true;
    await assert.rejects(() => store.save(replacement, savedOldMedia.version), /Forced replacement failure/);

    assert.equal((await stat(oldPath)).isFile(), true);
    assert.equal((await stat(newPath)).isFile(), true);
    assert.equal(
      parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8"))
        .references[0]?.uri,
      oldUri
    );
    assert.equal((await readdir(projectDirectory)).some((name) =>
      name.endsWith(".tmp") || name.endsWith(".lock")
    ), false);

    const savedReplacement = await store.save(replacement, savedOldMedia.version);
    assert.deepEqual(savedReplacement.warnings, []);
    await assert.rejects(() => stat(oldPath), { code: "ENOENT" });
    assert.equal((await stat(newPath)).isFile(), true);
    assert.equal(
      parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8"))
        .references[0]?.uri,
      newUri
    );
  } finally {
    await testDirectory.cleanup();
  }
});

test("media deletion failure warns after YAML commits with the replacement still linked", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const created = await store.create(projectDirectory, sampleProject());
    const oldSource = path.join(testDirectory.path, "old.png");
    const newSource = path.join(testDirectory.path, "new.png");
    await writeFile(oldSource, Buffer.from([...png, 1]));
    await writeFile(newSource, Buffer.from([...png, 2]));
    const oldUri = await store.importMedia("screenshot", oldSource);
    const withOldMedia = structuredClone(created.snapshot.project);
    withOldMedia.references.push({ id: "image-1", kind: "screenshot", uri: oldUri });
    const savedOldMedia = await store.save(withOldMedia, created.snapshot.version);
    const oldPath = path.join(projectDirectory, ...oldUri.split("/"));
    const newUri = await store.importMedia("screenshot", newSource);
    const replacement = structuredClone(withOldMedia);
    replacement.references[0]!.uri = newUri;
    const replacementStore = new ProjectStore(undefined, async () => {
      throw new Error("Forced media deletion failure.");
    });
    await replacementStore.open(path.join(projectDirectory, "demo.yaml"));

    const result = await replacementStore.save(replacement, savedOldMedia.version);
    assert.deepEqual(result.warnings, [
      `The project was saved, but ${path.basename(oldUri)} could not be deleted.`
    ]);
    assert.equal((await stat(oldPath)).isFile(), true);
    assert.equal(
      parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8"))
        .references[0]?.uri,
      newUri
    );
    assert.equal((await stat(path.join(projectDirectory, ...newUri.split("/")))).isFile(), true);
  } finally {
    await testDirectory.cleanup();
  }
});

test("open rejects references that escape the project folder", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const invalidYaml = stringifyProjectYaml(sampleProject()).replace(
      "references: []",
      "references:\n  - id: unsafe\n    kind: screenshot\n    uri: ../outside.png"
    );
    await writeFile(path.join(projectDirectory, "demo.yaml"), invalidYaml);

    const store = new ProjectStore();
    await assert.rejects(() => store.open(path.join(projectDirectory, "demo.yaml")), /references/i);
  } finally {
    await testDirectory.cleanup();
  }
});

test("save rejects copied media when the file signature does not match", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const created = await store.create(projectDirectory, sampleProject());
    const refs = path.join(projectDirectory, "references");
    await mkdir(refs);
    await writeFile(path.join(refs, "bad.png"), Buffer.from("not a PNG"));
    const invalid = structuredClone(created.snapshot.project);
    invalid.references.push({ id: "bad-image", kind: "screenshot", uri: "references/bad.png" });
    await assert.rejects(() => store.save(invalid, created.snapshot.version), /contents do not match/i);
    assert.equal(parseProjectYaml(await readFile(path.join(projectDirectory, "demo.yaml"), "utf8")).references.length, 0);
  } finally {
    await testDirectory.cleanup();
  }
});

test("imports with the same source filename use fresh paths and do not overwrite", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    const firstSourceDirectory = path.join(testDirectory.path, "first");
    const secondSourceDirectory = path.join(testDirectory.path, "second");
    await mkdir(projectDirectory);
    await mkdir(firstSourceDirectory);
    await mkdir(secondSourceDirectory);
    const firstBytes = Buffer.from([...png, 1]);
    const secondBytes = Buffer.from([...png, 2]);
    const firstSource = path.join(firstSourceDirectory, "screen.png");
    const secondSource = path.join(secondSourceDirectory, "screen.png");
    await writeFile(firstSource, firstBytes);
    await writeFile(secondSource, secondBytes);

    const store = new ProjectStore();
    await store.create(projectDirectory, sampleProject());
    const firstUri = await store.importMedia("screenshot", firstSource);
    const secondUri = await store.importMedia("screenshot", secondSource);
    assert.notEqual(firstUri, secondUri);
    assert.deepEqual(await readFile(path.join(projectDirectory, ...firstUri.split("/"))), firstBytes);
    assert.deepEqual(await readFile(path.join(projectDirectory, ...secondUri.split("/"))), secondBytes);
  } finally {
    await testDirectory.cleanup();
  }
});

test("shared media remains until the final project reference is removed", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const created = await store.create(projectDirectory, sampleProject());
    const sourceFile = path.join(testDirectory.path, "source.png");
    await writeFile(sourceFile, png);
    const uri = await store.importMedia("screenshot", sourceFile);
    const withTwoReferences = structuredClone(created.snapshot.project);
    withTwoReferences.references.push(
      { id: "image-1", kind: "screenshot", uri },
      { id: "image-2", kind: "screenshot", uri }
    );
    const saved = await store.save(withTwoReferences, created.snapshot.version);
    const mediaPath = path.join(projectDirectory, ...uri.split("/"));

    const withOneReference = structuredClone(withTwoReferences);
    withOneReference.references = withOneReference.references.slice(1);
    const savedOne = await store.save(withOneReference, saved.version);
    assert.equal((await stat(mediaPath)).isFile(), true);

    await store.save({ ...withOneReference, references: [] }, savedOne.version);
    await assert.rejects(() => stat(mediaPath), { code: "ENOENT" });
  } finally {
    await testDirectory.cleanup();
  }
});

test("Windows path casing does not unlink media that another reference still uses", {
  skip: process.platform !== "win32"
}, async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const projectDirectory = path.join(testDirectory.path, "project");
    const referencesDirectory = path.join(projectDirectory, "references");
    await mkdir(projectDirectory);
    await mkdir(referencesDirectory);
    const mediaPath = path.join(referencesDirectory, "Screen.png");
    await writeFile(mediaPath, png);

    const store = new ProjectStore();
    const created = await store.create(projectDirectory, sampleProject());
    const withTwoReferences = structuredClone(created.snapshot.project);
    withTwoReferences.references.push(
      { id: "image-upper", kind: "screenshot", uri: "references/Screen.png" },
      { id: "image-lower", kind: "screenshot", uri: "references/screen.png" }
    );
    const saved = await store.save(withTwoReferences, created.snapshot.version);

    const withOneReference = structuredClone(withTwoReferences);
    withOneReference.references = withOneReference.references.slice(1);
    const savedOne = await store.save(withOneReference, saved.version);
    assert.equal((await stat(mediaPath)).isFile(), true);

    await store.save({ ...withOneReference, references: [] }, savedOne.version);
    await assert.rejects(() => stat(mediaPath), { code: "ENOENT" });
  } finally {
    await testDirectory.cleanup();
  }
});
