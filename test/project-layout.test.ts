import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";
import { ChatService } from "../src/main/chat-service.js";
import type { CopilotService } from "../src/main/copilot.js";
import { decodeProjectFiles, encodePhysicalProject, readProjectLayout } from "../src/main/project-layout.js";
import { stageProjectTransaction } from "../src/main/project-transaction.js";
import { ExternalProjectEditError, ProjectStore } from "../src/main/project-store.js";
import type { Edition } from "../src/shared/model.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

async function fixture() {
  const directory = await makeTestDirectory();
  const projectDirectory = path.join(directory.path, "project");
  await mkdir(projectDirectory);
  return { ...directory, projectDirectory, file: path.join(projectDirectory, "demo.yaml") };
}

function pinnedEdition(): Edition {
  return {
    schemaVersion: 1, id: "pinned-edition", name: "Pinned", referenceIds: [], reviewState: "draft",
    prototypeVersionRef: { projectId: "project-1", prototypeId: "prototype-1", revision: 3, contentHash: "b".repeat(64) },
    story: { cues: [{ id: "pinned-cue", narration: "Enter a value.", prototypeScreenId: "screen-1", actions: [
      { id: "pinned-action", kind: "type", summary: "Enter a value.", target: "name",
        prototypeInteraction: { interactionId: "set-name", input: { value: "kept" } } }
    ] }] }
  };
}

for (const layoutVersion of [1, 2] as const) {
  test(`Prototype pins and typed cues survive layout ${layoutVersion} saves and reopen`, async () => {
    const f = await fixture();
    try {
      const store = new ProjectStore();
      const project = sampleProject();
      project.editions.push(pinnedEdition());
      project.editions[1]!.story.cues[0]!.actions[0]!.prototypeInteraction!.input = { schemaVersion: "v1", value: "kept" };
      const created = await store.create(f.projectDirectory, project, layoutVersion);
      assert.deepEqual((await new ProjectStore().open(f.file)).project, created.snapshot.project);
      if (layoutVersion === 2) {
        const raw = parse(await readFile(path.join(f.projectDirectory, "editions", "pinned-edition", "edition.yaml"), "utf8"));
        assert.equal(raw.schemaVersion, 2);
        assert.deepEqual(raw.prototypeVersionRef, project.editions[1]!.prototypeVersionRef);
        assert.deepEqual(raw.story, project.editions[1]!.story);
      } else {
        const raw = parse(await readFile(f.file, "utf8"));
        assert.equal(raw.editions[1].schemaVersion, 1);
        assert.deepEqual(raw.editions[1].prototypeVersionRef, pinnedEdition().prototypeVersionRef);
      }
      const next = structuredClone(created.snapshot.project);
      next.editions[1]!.story.cues[0]!.actions[0]!.prototypeInteraction!.input = { value: "changed" };
      const saved = await store.save(next, created.snapshot.version);
      assert.deepEqual((await new ProjectStore().open(f.file)).project, next);
      assert.notEqual(saved.version, created.snapshot.version);
      assert.deepEqual(next.editions[0], created.snapshot.project.editions[0]);
      if (layoutVersion === 2) {
        const files = (await readProjectLayout(f.projectDirectory)).files;
        const editionPath = "editions/pinned-edition/edition.yaml";
        const edition = parse(files.get(editionPath)!.toString());
        delete edition.story.cues[0].prototypeScreenId;
        delete edition.story.cues[0].actions[0].target;
        delete edition.story.cues[0].actions[0].prototypeInteraction;
        files.set(editionPath, Buffer.from(stringify(edition)));
        assert.doesNotThrow(() => decodeProjectFiles(files));
        edition.reviewState = "reviewed";
        files.set(editionPath, Buffer.from(stringify(edition)));
        assert.throws(() => decodeProjectFiles(files), /needs a Prototype screen/);
      }
    } finally { await f.cleanup(); }
  });
}

test("guarded Apply and Undo use one physical revision and detect edits in an unselected edition", async () => {
  const f = await fixture();
  try {
    let manifestWrites = 0;
    const store = new ProjectStore(async (source, destination) => {
      if (String(destination) === f.file) manifestWrites++;
      await rename(source, destination);
    });
    const project = sampleProject();
    project.editions.push({ ...structuredClone(project.editions[0]!), id: "edition-2" });
    const created = await store.create(f.projectDirectory, project, 2);
    manifestWrites = 0;
    const revised = structuredClone(project.editions[0]!.story);
    revised.cues[0]!.narration = "Revised by fixture.";
    const copilot = {
      isModelAvailable: () => true,
      getModelChoice: () => undefined,
      generateChat: async () => ({ story: revised, a2uiMessages: [] })
    } as unknown as CopilotService;
    const chat = new ChatService(store, copilot, undefined, undefined, async () => {});
    const prepare = async () => {
      const request = await chat.prepareRequest("Revise the opening.", "edition-1", "fixture-model");
      return chat.sendPreparedRequest(request.consentId);
    };
    const candidate = await prepare();
    const applied = await chat.applyCandidate(candidate.candidateId);
    assert.equal(manifestWrites, 1);
    assert.deepEqual((await readProjectLayout(f.projectDirectory)).project.editions[0]!.story, revised);
    await chat.undoChange(applied.undoId);
    assert.equal(manifestWrites, 2);
    assert.deepEqual((await readProjectLayout(f.projectDirectory)).project, created.snapshot.project);

    const unselected = path.join(f.projectDirectory, "editions", "edition-2", "edition.yaml");
    const originalUnselected = await readFile(unselected);
    const staleCandidate = await prepare();
    const external = Buffer.concat([originalUnselected, Buffer.from("\n# external unselected edition edit\n")]);
    await writeFile(unselected, external);
    await assert.rejects(() => chat.applyCandidate(staleCandidate.candidateId), ExternalProjectEditError);
    assert.equal(manifestWrites, 2);
    assert.deepEqual(await readFile(unselected), external);
    await store.reload();
    chat.clearTransient();
    const next = await prepare();
    const nextApplied = await chat.applyCandidate(next.candidateId);
    const beforeUndo = await readFile(f.file);
    await writeFile(unselected, Buffer.concat([external, Buffer.from("\n# another edit\n")]));
    await assert.rejects(() => chat.undoChange(nextApplied.undoId), /Undo is no longer available because the saved project changed/);
    assert.deepEqual(await readFile(f.file), beforeUndo);
    assert.equal(manifestWrites, 3);
  } finally { await f.cleanup(); }
});

test("an interrupted new physical project rolls back safely and can be created again", async () => {
  const f = await fixture();
  try {
    const failing = new ProjectStore(async (source, destination) => {
      if (String(destination) === f.file) throw new Error("Creation interrupted");
      await rename(source, destination);
    });
    await assert.rejects(() => failing.create(f.projectDirectory, sampleProject(), 2), /Creation interrupted/);
    const store = new ProjectStore();
    const created = await store.create(f.projectDirectory, sampleProject(), 2);
    assert.deepEqual((await new ProjectStore().open(f.file)).project, created.snapshot.project);
  } finally { await f.cleanup(); }
});

test("ENOSPC while publishing a staged journal preserves source bytes and allows a later save", async () => {
  const f = await fixture();
  try {
    const initial = await new ProjectStore().create(f.projectDirectory, sampleProject(), 2);
    const before = await readProjectLayout(f.projectDirectory);
    const next = structuredClone(initial.snapshot.project);
    next.name = "Saved after staging failure";
    const noSpace = Object.assign(new Error("No space left on device"), { code: "ENOSPC" });
    await assert.rejects(() => stageProjectTransaction(
      f.projectDirectory,
      next.id,
      before.files,
      encodePhysicalProject(next),
      async (filePath, bytes) => {
        if (path.basename(filePath) === "journal.pending") throw noSpace;
        const handle = await open(filePath, "wx", 0o600);
        try {
          await handle.writeFile(bytes);
          await handle.sync();
        } finally {
          await handle.close();
        }
      }
    ), { code: "ENOSPC" });
    for (const [file, bytes] of before.files) {
      assert.deepEqual(await readFile(path.join(f.projectDirectory, ...file.split("/"))), bytes);
    }
    await assert.rejects(
      () => readdir(path.join(f.projectDirectory, ".demo-creator", "transaction")),
      { code: "ENOENT" }
    );
    const recovered = new ProjectStore();
    assert.deepEqual((await recovered.open(f.file)).project, initial.snapshot.project);
    await recovered.save(next, initial.snapshot.version);
    assert.deepEqual((await new ProjectStore().open(f.file)).project, next);
  } finally { await f.cleanup(); }
});

test("ENOSPC before the manifest commit rolls back every physical file and allows retry", async () => {
  const f = await fixture();
  try {
    const initial = await new ProjectStore().create(f.projectDirectory, sampleProject(), 2);
    const before = await readProjectLayout(f.projectDirectory);
    const failing = new ProjectStore(async (source, destination) => {
      if (String(destination) === f.file) {
        throw Object.assign(new Error("No space left on device"), { code: "ENOSPC" });
      }
      await rename(source, destination);
    });
    await failing.open(f.file);
    const next = structuredClone(initial.snapshot.project);
    next.editions[0]!.name = "Edited before ENOSPC";
    next.editions.push({ ...structuredClone(next.editions[0]!), id: "edition-2" });
    await assert.rejects(() => failing.save(next, initial.snapshot.version), { code: "ENOSPC" });
    const recovered = new ProjectStore();
    assert.deepEqual((await recovered.open(f.file)).project, initial.snapshot.project);
    for (const [file, bytes] of before.files) {
      assert.deepEqual(await readFile(path.join(f.projectDirectory, ...file.split("/"))), bytes);
    }
    assert.deepEqual(await readdir(path.join(f.projectDirectory, "editions")), ["edition-1"]);
    await recovered.save(next, initial.snapshot.version);
    assert.deepEqual((await new ProjectStore().open(f.file)).project, next);
  } finally { await f.cleanup(); }
});

test("migration cancellation preserves pre-existing empty source folders", async () => {
  const f = await fixture();
  try {
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, sampleProject());
    const folder = path.join(f.projectDirectory, "editions", "edition-1");
    await mkdir(folder, { recursive: true });
    const before = await readFile(f.file);
    const plan = await store.prepareLayoutMigration(initial.snapshot.version);
    assert.deepEqual(await store.confirmLayoutMigration(plan.confirmationId, false), { kind: "cancelled" });
    assert.deepEqual(await readdir(folder), []);
    assert.deepEqual(await readFile(f.file), before);
  } finally { await f.cleanup(); }
});

test("post-commit cleanup preserves unexpected staging data and reports a separate warning", async () => {
  const f = await fixture();
  try {
    const initial = await new ProjectStore().create(f.projectDirectory, sampleProject(), 2);
    const authorPath = path.join(f.projectDirectory, ".demo-creator", "transaction", "author.txt");
    const store = new ProjectStore(async (source, destination) => {
      await rename(source, destination);
      if (String(destination) === f.file) await writeFile(authorPath, "preserve unexpected author data");
    });
    await store.open(f.file);
    const project = initial.snapshot.project;
    project.name = "Verified commit";
    const saved = await store.save(project, initial.snapshot.version);
    assert.match(saved.warnings.join(" "), /revision was verified.*recovery files/);
    assert.equal((await readProjectLayout(f.projectDirectory)).project.name, "Verified commit");
    assert.equal(await readFile(authorPath, "utf8"), "preserve unexpected author data");
    await assert.rejects(() => new ProjectStore().open(f.file), /unexpected path/);
    assert.equal(await readFile(authorPath, "utf8"), "preserve unexpected author data");
  } finally { await f.cleanup(); }
});

test("physical projects reopen in manifest order and retain stable edition folders", async () => {
  const f = await fixture();
  try {
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, sampleProject(), 2);
    assert.equal(initial.snapshot.layoutVersion, 2);
    assert.equal((await store.open(f.file)).layoutVersion, 2);
    const manifest = parse(await readFile(f.file, "utf8"));
    assert.equal(manifest.schemaVersion, 2);
    assert.equal(manifest.editions, undefined);
    assert.deepEqual(manifest.editionIds, ["edition-1"]);
    assert.equal(manifest.defaultEditionId, "edition-1");
    const editionFile = path.join(f.projectDirectory, "editions", "edition-1", "edition.yaml");
    assert.equal(parse(await readFile(editionFile, "utf8")).schemaVersion, 2);
    const project = initial.snapshot.project;
    project.editions.push({ ...structuredClone(project.editions[0]!), id: "edition-2", name: "Second" });
    project.editions.reverse();
    project.editions[1]!.name = "Renamed";
    project.defaultEditionId = "edition-2";
    const saved = await store.save(project, initial.snapshot.version);
    const reopened = await new ProjectStore().open(f.file);
    assert.deepEqual(reopened.project, project);
    assert.equal(reopened.version, saved.version);
    assert.equal(reopened.layoutVersion, 2);
    assert.equal(parse(await readFile(editionFile, "utf8")).name, "Renamed");
    assert.notEqual(parse(await readFile(f.file, "utf8")).revision, manifest.revision);
    project.editions = project.editions.slice(0, 1);
    await store.save(project, saved.version);
    await assert.rejects(() => readFile(editionFile), { code: "ENOENT" });
    assert.deepEqual((await new ProjectStore().open(f.file)).project.editions.map((item) => item.id), ["edition-2"]);
  } finally { await f.cleanup(); }
});

test("edition-only external bytes invalidate expected versions for guarded writes", async () => {
  const f = await fixture();
  try {
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, sampleProject(), 2);
    const edition = path.join(f.projectDirectory, "editions", "edition-1", "edition.yaml");
    const before = await readFile(f.file);
    const external = Buffer.concat([await readFile(edition), Buffer.from("\n# user edit\n")]);
    await writeFile(edition, external);
    await assert.rejects(() => store.assertCurrentVersion(initial.snapshot.version), ExternalProjectEditError);
    await assert.rejects(() => store.save(initial.snapshot.project, initial.snapshot.version), ExternalProjectEditError);
    assert.deepEqual(await readFile(edition), external);
    assert.deepEqual(await readFile(f.file), before);
    assert.notEqual((await store.reload()).version, initial.snapshot.version);
  } finally { await f.cleanup(); }
});

test("legacy save never migrates; explicit preparation and cancellation preserve exact source bytes", async () => {
  const f = await fixture();
  try {
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, sampleProject());
    await writeFile(f.file, Buffer.concat([await readFile(f.file), Buffer.from("\n# author comment\n")]));
    const opened = await store.reload();
    const old = await readFile(f.file);
    const plan = await store.prepareLayoutMigration(opened.version);
    assert.deepEqual(await readFile(f.file), old);
    const staging = path.join(f.projectDirectory, ".demo-creator", "transaction");
    const journal = JSON.parse(await readFile(path.join(staging, "journal.json"), "utf8"));
    const backupIndex = journal.entries.findIndex((entry: { path: string }) => entry.path === "demo.yaml");
    assert.deepEqual(await readFile(path.join(staging, `old-${backupIndex}`)), old);
    assert.deepEqual(await store.confirmLayoutMigration(plan.confirmationId, false), { kind: "cancelled" });
    assert.deepEqual(await readFile(f.file), old);
    const saved = await store.save(initial.snapshot.project, opened.version);
    assert.equal(parse(await readFile(f.file, "utf8")).schemaVersion, 1);
    const next = await store.prepareLayoutMigration(saved.version);
    const migrated = await store.confirmLayoutMigration(next.confirmationId, true);
    assert.equal(migrated.kind, "migrated");
    if (migrated.kind === "migrated") assert.equal(migrated.snapshot.layoutVersion, 2);
    assert.equal(parse(await readFile(f.file, "utf8")).schemaVersion, 2);
    const reopened = await new ProjectStore().open(f.file);
    assert.equal(reopened.project.editions[0]!.id, "edition-1");
    assert.equal(reopened.layoutVersion, 2);
    await assert.rejects(
      () => store.prepareLayoutMigration(reopened.version),
      /already uses physical edition folders/
    );
  } finally { await f.cleanup(); }
});

test("migration rejects changed source assets before commit without rewriting legacy bytes", async () => {
  const f = await fixture();
  try {
    await mkdir(path.join(f.projectDirectory, "references"));
    const asset = path.join(f.projectDirectory, "references", "screen.png");
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    await writeFile(asset, png);
    const project = sampleProject();
    project.references.push({ id: "screen", kind: "screenshot", uri: "references/screen.png" });
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, project);
    const source = await readFile(f.file);
    const plan = await store.prepareLayoutMigration(initial.snapshot.version);
    await writeFile(asset, Buffer.concat([png, Buffer.from("external")]));
    await assert.rejects(() => store.confirmLayoutMigration(plan.confirmationId, true), /source reference changed/i);
    assert.deepEqual(await readFile(f.file), source);
    assert.equal(parse(source.toString()).schemaVersion, 1);
  } finally { await f.cleanup(); }
});

for (const committed of [false, true]) {
  test(`restart ${committed ? "finishes committed" : "rolls back uncommitted"} physical revision`, async () => {
    const f = await fixture();
    try {
      const store = new ProjectStore();
      const initial = await store.create(f.projectDirectory, sampleProject(), 2);
      const before = await readProjectLayout(f.projectDirectory);
      const failing = new ProjectStore(async (source, destination) => {
        if (String(destination) === f.file) {
          if (committed) await rename(source, destination);
          throw new Error("Simulated interruption");
        }
        await rename(source, destination);
      });
      await failing.open(f.file);
      const next = structuredClone(initial.snapshot.project);
      next.name = "Next revision";
      next.editions[0]!.name = "Changed edition";
      next.editions.push({ ...structuredClone(next.editions[0]!), id: "new-edition" });
      await assert.rejects(() => failing.save(next, initial.snapshot.version), /Simulated interruption/);
      const reopened = await new ProjectStore().open(f.file);
      assert.equal(reopened.project.name, committed ? "Next revision" : "Sample project");
      assert.equal(reopened.project.editions.length, committed ? 2 : 1);
      if (!committed) {
        for (const [file, bytes] of before.files) {
          assert.deepEqual(await readFile(path.join(f.projectDirectory, ...file.split("/"))), bytes);
        }
      }
      assert.deepEqual(await new ProjectStore().open(f.file), reopened);
      await assert.rejects(() => readdir(path.join(f.projectDirectory, ".demo-creator", "transaction")), { code: "ENOENT" });
    } finally { await f.cleanup(); }
  });
}

for (const committed of [false, true]) {
  test(`interrupted explicit migration ${committed ? "completes folders" : "restores exact legacy source"}`, async () => {
    const f = await fixture();
    try {
      await new ProjectStore().create(f.projectDirectory, sampleProject());
      const old = Buffer.concat([await readFile(f.file), Buffer.from("\n# retain exact author bytes\n")]);
      await writeFile(f.file, old);
      const store = new ProjectStore(async (source, destination) => {
        if (String(destination) === f.file) {
          if (committed) await rename(source, destination);
          throw new Error("Migration interrupted");
        }
        await rename(source, destination);
      });
      const opened = await store.open(f.file);
      const plan = await store.prepareLayoutMigration(opened.version);
      await assert.rejects(() => store.confirmLayoutMigration(plan.confirmationId, true), /Migration interrupted/);
      const reopened = await new ProjectStore().open(f.file);
      assert.equal(parse(await readFile(f.file, "utf8")).schemaVersion, committed ? 2 : 1);
      if (!committed) assert.deepEqual(await readFile(f.file), old);
      assert.equal(reopened.project.editions[0]!.id, "edition-1");
    } finally { await f.cleanup(); }
  });
}

test("recovery repeats the state check before each replacement and keeps a concurrent edit", async () => {
  const f = await fixture();
  try {
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, sampleProject(), 2);
    const failing = new ProjectStore(async (source, destination) => {
      if (String(destination) === f.file) throw new Error("Interrupted");
      await rename(source, destination);
    });
    await failing.open(f.file);
    const next = structuredClone(initial.snapshot.project);
    next.editions[0]!.name = "New edition name";
    await assert.rejects(() => failing.save(next, initial.snapshot.version), /Interrupted/);
    const externalManifest = Buffer.concat([await readFile(f.file), Buffer.from("\n# later author edit\n")]);
    const recovery = new ProjectStore(async (source, destination) => {
      await rename(source, destination);
      await writeFile(f.file, externalManifest);
    });
    await assert.rejects(() => recovery.open(f.file), /Recovery blocked/);
    assert.deepEqual(await readFile(f.file), externalManifest);
    assert.ok((await readdir(path.join(f.projectDirectory, ".demo-creator", "transaction"))).includes("journal.json"));
  } finally { await f.cleanup(); }
});

test("linked edition files are refused without reading or rewriting the target", async (t) => {
  const f = await fixture();
  try {
    await new ProjectStore().create(f.projectDirectory, sampleProject(), 2);
    const edition = path.join(f.projectDirectory, "editions", "edition-1", "edition.yaml");
    const outside = path.join(f.path, "outside.yaml");
    const bytes = await readFile(edition);
    await writeFile(outside, bytes);
    await rm(edition);
    try { await symlink(outside, edition, "file"); }
    catch (error) {
      if (process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM") {
        t.skip("Creating symbolic links needs Windows developer mode or elevation.");
        return;
      }
      throw error;
    }
    await assert.rejects(() => new ProjectStore().open(f.file), /regular project file/);
    assert.deepEqual(await readFile(outside), bytes);
  } finally { await f.cleanup(); }
});

for (const attack of ["third-edition", "third-manifest", "unexpected-stage", "corrupt-stage", "uncovered-edition", "duplicate-journal"]) {
  test(`recovery preflight refuses ${attack} and preserves every live and staged byte`, async () => {
    const f = await fixture();
    try {
      const initialStore = new ProjectStore();
      const initial = await initialStore.create(f.projectDirectory, sampleProject(), 2);
      const failing = new ProjectStore(async (source, destination) => {
        if (String(destination) === f.file) throw new Error("Interrupt");
        await rename(source, destination);
      });
      await failing.open(f.file);
      const next = structuredClone(initial.snapshot.project);
      next.editions[0]!.name = "Changed";
      await assert.rejects(() => failing.save(next, initial.snapshot.version), /Interrupt/);
      const stage = path.join(f.projectDirectory, ".demo-creator", "transaction");
      const edition = path.join(f.projectDirectory, "editions", "edition-1", "edition.yaml");
      if (attack === "third-edition") await writeFile(edition, "author bytes");
      if (attack === "third-manifest") await writeFile(f.file, "author manifest");
      if (attack === "unexpected-stage") await writeFile(path.join(stage, "user.txt"), "keep");
      if (attack === "corrupt-stage") await writeFile(path.join(stage, "old-0"), "damaged backup");
      if (attack === "uncovered-edition") {
        const folder = path.join(f.projectDirectory, "editions", "other");
        await mkdir(folder);
        await writeFile(path.join(folder, "edition.yaml"), "keep unexpected");
      }
      if (attack === "duplicate-journal") {
        const file = path.join(stage, "journal.json");
        const journal = JSON.parse(await readFile(file, "utf8"));
        journal.entries.push(journal.entries[0]);
        await writeFile(file, JSON.stringify(journal));
      }
      const liveBefore = [await readFile(f.file), await readFile(edition)];
      const stageBefore = await Promise.all((await readdir(stage)).sort().map(async (name) =>
        [name, (await readFile(path.join(stage, name))).toString("base64")]));
      await assert.rejects(() => new ProjectStore().open(f.file), /Recovery blocked|recovery/i);
      assert.deepEqual([await readFile(f.file), await readFile(edition)], liveBefore);
      assert.deepEqual(await Promise.all((await readdir(stage)).sort().map(async (name) =>
        [name, (await readFile(path.join(stage, name))).toString("base64")])), stageBefore);
    } finally { await f.cleanup(); }
  });
}

test("version two schemas reject unindexed, mismatched, unsafe, duplicate, and future records", () => {
  const files = encodePhysicalProject(sampleProject());
  const manifest = parse(files.get("demo.yaml")!.toString());
  for (const mutation of [
    { ...manifest, extra: true },
    { ...manifest, schemaVersion: 3 },
    { ...manifest, editionIds: ["../escape"] },
    { ...manifest, editionIds: ["edition-1", "edition-1"] },
    { ...manifest, defaultEditionId: undefined }
  ]) {
    const changed = new Map(files);
    changed.set("demo.yaml", Buffer.from(stringify(mutation)));
    assert.throws(() => decodeProjectFiles(changed));
  }
  const mismatched = new Map(files);
  const editionPath = "editions/edition-1/edition.yaml";
  mismatched.set(editionPath, Buffer.from(stringify({ ...parse(files.get(editionPath)!.toString()), id: "other" })));
  assert.throws(() => decodeProjectFiles(mismatched), /mismatched/);
  const unindexed = new Map(files);
  unindexed.set("editions/extra/edition.yaml", files.get(editionPath)!);
  assert.throws(() => decodeProjectFiles(unindexed), /unindexed/);
});

test("future layouts are refused without rewrite and stale locks recover only for absent processes", async () => {
  const f = await fixture();
  try {
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, sampleProject());
    const future = Buffer.from("schemaVersion: 42\nid: future\n");
    await writeFile(f.file, future);
    await assert.rejects(() => store.save(initial.snapshot.project, initial.snapshot.version));
    await assert.rejects(() => new ProjectStore().open(f.file), /not supported/);
    assert.deepEqual(await readFile(f.file), future);
    await writeFile(f.file, "schemaVersion: 1\n");
    await rm(f.file);
    await store.create(f.projectDirectory, sampleProject());
    const lock = `${f.file}.lock`;
    await writeFile(lock, "malformed");
    await assert.rejects(() => new ProjectStore().open(f.file), /malformed/);
    assert.equal(await readFile(lock, "utf8"), "malformed");
    await writeFile(lock, `${process.pid}\n`);
    await assert.rejects(() => new ProjectStore().open(f.file), /save is in progress/);
    await writeFile(lock, "2147483647\n");
    assert.equal((await new ProjectStore().open(f.file)).project.id, "project-1");
  } finally { await f.cleanup(); }
});

test("opaque DOCX persistence checks exact original bytes and removes only unshared assets", async () => {
  const f = await fixture();
  try {
    await mkdir(path.join(f.projectDirectory, "references"));
    const file = path.join(f.projectDirectory, "references", "original.docx");
    const bytes = Buffer.from("opaque DOCX bytes; no extraction");
    await writeFile(file, bytes);
    const project = sampleProject();
    const document = {
      id: "doc-1", kind: "document" as const, uri: "references/original.docx",
      byteLength: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
      formatStatus: "not-inspected" as const
    };
    project.references.push(document, { ...document, id: "doc-2" });
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, project, 2);
    assert.deepEqual((await new ProjectStore().open(f.file)).project.references, project.references);
    project.references.shift();
    const saved = await store.save(project, initial.snapshot.version);
    assert.deepEqual(await readFile(file), bytes);
    await writeFile(file, "edited outside");
    await assert.rejects(() => new ProjectStore().open(f.file), /SHA-256|byte length/);
    await writeFile(file, bytes);
    project.references = [];
    await store.save(project, saved.version);
    await assert.rejects(() => readFile(file), { code: "ENOENT" });
  } finally { await f.cleanup(); }
});

test("removing a saved document preserves external edits with a cleanup warning", async () => {
  const f = await fixture();
  try {
    await mkdir(path.join(f.projectDirectory, "references"));
    const file = path.join(f.projectDirectory, "references", "original.docx");
    const bytes = Buffer.from("original opaque bytes");
    await writeFile(file, bytes);
    const project = sampleProject();
    project.references.push({
      id: "doc", kind: "document", uri: "references/original.docx", byteLength: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"), formatStatus: "not-inspected"
    });
    const store = new ProjectStore();
    const initial = await store.create(f.projectDirectory, project, 2);
    await writeFile(file, "external user edit");
    project.references = [];
    const saved = await store.save(project, initial.snapshot.version);
    assert.match(saved.warnings.join(" "), /could not be deleted/);
    assert.equal(await readFile(file, "utf8"), "external user edit");
    assert.deepEqual((await new ProjectStore().open(f.file)).project.references, []);
  } finally { await f.cleanup(); }
});
