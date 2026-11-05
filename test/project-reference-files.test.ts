import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ProjectAutosave } from "../src/main/project-autosave.js";
import { readProjectLayout } from "../src/main/project-layout.js";
import { ProjectLifecycleStore } from "../src/main/project-lifecycle-store.js";
import { projectReferenceFiles } from "../src/main/project-reference-files.js";
import { ProjectSettingsStore } from "../src/main/project-settings-store.js";
import { ProjectStore } from "../src/main/project-store.js";
import { RecentProjectsStore } from "../src/main/recent-projects-store.js";
import { validateProject } from "../src/shared/validation.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const image = (suffix: number) => Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, suffix]);

async function fixture(layout: 1 | 2 = 2, suppliedStore?: ProjectStore) {
  const directory = await makeTestDirectory();
  const root = path.join(directory.path, "source");
  await mkdir(path.join(root, "references"), { recursive: true });
  const files = new Map([
    ["references/original.png", image(1)],
    ["references/1111.png", image(2)],
    ["references/2222.annotations.json", Buffer.from('{"schemaVersion":1,"marks":[]}')],
    ["references/3333.annotated.png", image(3)]
  ]);
  for (const [uri, bytes] of files) await writeFile(path.join(root, ...uri.split("/")), bytes);
  const thumbnail = files.get("references/1111.png")!;
  const record = files.get("references/2222.annotations.json")!;
  const rendered = files.get("references/3333.annotated.png")!;
  const project = sampleProject();
  project.references = [{
    id: "image", kind: "screenshot", uri: "references/original.png",
    annotations: {
      schemaVersion: 1, revisionId: randomUUID(),
      sourceSha256: "0".repeat(64), sourceByteLength: 99,
      sourceProjectVersion: "a".repeat(64),
      recordUri: "references/2222.annotations.json", recordSha256: digest(record), recordByteLength: record.length,
      renderedUri: "references/3333.annotated.png", renderedSha256: digest(rendered), renderedByteLength: rendered.length,
      reviewedRenderedSha256: digest(rendered)
    }
  }, {
    id: "link", kind: "webPage", uri: "https://example.test/guide",
    preview: {
      schemaVersion: 1, sourceUrl: "https://example.test/guide", kind: "documentation",
      status: "ready", treatment: "metadata-and-thumbnail", title: "Guide",
      thumbnail: { uri: "references/1111.png", mimeType: "image/png", sha256: digest(thumbnail), byteLength: thumbnail.length }
    }
  }];
  const store = suppliedStore ?? new ProjectStore();
  const created = await store.create(root, project, layout);
  return { ...directory, root, files, store, project: created.snapshot.project,
    version: created.snapshot.version, filePath: path.join(root, "demo.yaml") };
}

test("legacy and physical projects retain previews and annotation bindings without rejecting stale source hashes", async () => {
  for (const layout of [1, 2] as const) {
    const f = await fixture(layout);
    try {
      assert.equal(projectReferenceFiles(f.project).length, 4);
      assert.deepEqual((await new ProjectStore().open(f.filePath)).project, f.project);
      const edited = structuredClone(f.project);
      edited.name = "Metadata retained after a normal save";
      const saved = await f.store.save(edited, f.version);
      assert.notEqual(saved.version, f.version);
      assert.equal((await readProjectLayout(f.root)).layoutVersion, layout);
      assert.deepEqual((await new ProjectStore().open(f.filePath)).project, edited);
      for (const [uri, bytes] of f.files) assert.deepEqual(await readFile(path.join(f.root, ...uri.split("/"))), bytes);
    } finally { await f.cleanup(); }
  }
});

test("missing and changed auxiliary files block open and save without changing the saved manifest", async () => {
  const f = await fixture();
  try {
    const manifest = await readFile(f.filePath);
    for (const [uri, bytes] of [...f.files].filter(([uri]) => uri !== "references/original.png")) {
      const filePath = path.join(f.root, ...uri.split("/"));
      const changed = Buffer.from(bytes);
      changed[changed.length - 1] = changed[changed.length - 1]! ^ 1;
      await writeFile(filePath, changed);
      await assert.rejects(() => new ProjectStore().open(f.filePath), /SHA-256/);
      await assert.rejects(() => f.store.save(f.project, f.version), /SHA-256/);
      assert.deepEqual(await readFile(f.filePath), manifest);
      await unlink(filePath);
      await assert.rejects(() => new ProjectStore().open(f.filePath), /ENOENT/);
      await writeFile(filePath, bytes);
    }
    assert.deepEqual((await new ProjectStore().open(f.filePath)).project, f.project);
  } finally { await f.cleanup(); }
});

test("auxiliary schemas reject traversal, mismatched review digests, and inconsistent thumbnail types", async () => {
  const f = await fixture();
  try {
    const traversal = structuredClone(f.project);
    traversal.references[0]!.annotations!.recordUri = "references/../2222.annotations.json";
    assert.throws(() => validateProject(traversal));
    const unreviewed = structuredClone(f.project);
    unreviewed.references[0]!.annotations!.reviewedRenderedSha256 = "b".repeat(64);
    assert.throws(() => validateProject(unreviewed), /Review must match/);
    const wrongMime = structuredClone(f.project);
    wrongMime.references[1]!.preview!.thumbnail!.mimeType = "image/jpeg";
    await assert.rejects(() => f.store.save(wrongMime, f.version), /thumbnail type/);
  } finally { await f.cleanup(); }
});

test("explicit legacy layout migration includes auxiliary byte identities in its preflight", async () => {
  const f = await fixture(1);
  try {
    const before = await readFile(f.filePath);
    const plan = await f.store.prepareLayoutMigration(f.version);
    const uri = "references/2222.annotations.json";
    const filePath = path.join(f.root, ...uri.split("/"));
    await writeFile(filePath, Buffer.from("external annotation edit"));
    await assert.rejects(() => f.store.confirmLayoutMigration(plan.confirmationId, true), /SHA-256|reference|changed/);
    assert.deepEqual(await readFile(f.filePath), before);
    await writeFile(filePath, f.files.get(uri)!);
    const fresh = await f.store.prepareLayoutMigration(f.version);
    assert.equal((await f.store.confirmLayoutMigration(fresh.confirmationId, true)).kind, "migrated");
    for (const [uri, bytes] of f.files) assert.deepEqual(await readFile(path.join(f.root, ...uri.split("/"))), bytes);
  } finally { await f.cleanup(); }
});

test("copy migration preserves every auxiliary file; owned Delete refuses unknown JSON sidecars", async () => {
  const f = await fixture();
  try {
    const userDataDirectory = path.join(f.path, "user-data");
    await mkdir(userDataDirectory);
    const recentProjects = new RecentProjectsStore(userDataDirectory);
    const lifecycle = new ProjectLifecycleStore({
      userDataDirectory, projectStore: f.store, recentProjects,
      settingsStore: new ProjectSettingsStore(userDataDirectory),
      trashItem: async () => undefined,
      protectedRoots: [path.join(f.path, "protected")],
      protectedSubtrees: [path.join(f.path, "protected")]
    });
    const stale = await lifecycle.prepareMigration(f.filePath);
    assert.equal(stale.kind, "ready");
    if (stale.kind !== "ready") return;
    await writeFile(path.join(f.root, "references", "3333.annotated.png"), image(9));
    const refused = await lifecycle.confirmMigration(stale.confirmationId, true);
    assert.equal(refused.kind, "failed");
    if (refused.kind === "failed") assert.equal(refused.ownershipRegistered, false);
    await writeFile(path.join(f.root, "references", "3333.annotated.png"), f.files.get("references/3333.annotated.png")!);
    const plan = await lifecycle.prepareMigration(f.filePath);
    assert.equal(plan.kind, "ready");
    if (plan.kind !== "ready") return;
    for (const uri of f.files.keys()) assert.ok(plan.copiedFiles.includes(uri), uri);
    const copied = await lifecycle.confirmMigration(plan.confirmationId, true);
    assert.equal(copied.kind, "migrated", JSON.stringify(copied));
    if (copied.kind !== "migrated") return;
    await recentProjects.remember(copied.project.name, copied.projectFilePath);
    for (const [uri, bytes] of f.files) {
      assert.deepEqual(await readFile(path.join(copied.destinationDirectory, ...uri.split("/"))), bytes);
      assert.deepEqual(await readFile(path.join(f.root, ...uri.split("/"))), bytes);
    }
    const deletion = await lifecycle.prepareDelete(copied.projectFilePath);
    assert.equal(deletion.kind, "ready", JSON.stringify(deletion));
    const snapshot = await f.store.open(copied.projectFilePath);
    const autosave = new ProjectAutosave(f.store);
    try {
      const removed = structuredClone(snapshot.project);
      removed.references = [];
      autosave.queue(removed, snapshot.version);
      await autosave.flush();
      assert.deepEqual(f.store.getRetainedReferenceFiles(f.filePath), [],
        "History files must never authorize deletion in a different project.");
      const pinned = await lifecycle.prepareDelete(copied.projectFilePath);
      assert.equal(pinned.kind, "ready", JSON.stringify(pinned));
      if (pinned.kind === "ready") {
        assert.ok(pinned.plan.contents.some((entry) => entry.relativePath === "references/2222.annotations.json"));
      }
      await writeFile(path.join(copied.destinationDirectory, "references", "2222.annotations.json"), "changed");
      assert.equal((await lifecycle.prepareDelete(copied.projectFilePath)).kind, "unavailable",
        "Known history is not permission to delete changed annotation bytes.");
      await writeFile(path.join(copied.destinationDirectory, "references", "2222.annotations.json"),
        f.files.get("references/2222.annotations.json")!);
      await writeFile(path.join(copied.destinationDirectory, "references", "unknown.annotations.json"), "{}");
      const blocked = await lifecycle.prepareDelete(copied.projectFilePath);
      assert.equal(blocked.kind, "unavailable");
    } finally { autosave.dispose(); }
  } finally { await f.cleanup(); }
});

test("saved-state Undo pins original, thumbnail, record, and flattened bytes", async () => {
  const f = await fixture();
  const autosave = new ProjectAutosave(f.store);
  try {
    const removed = structuredClone(f.project);
    removed.references = [];
    autosave.queue(removed, f.version);
    await autosave.flush();
    for (const [uri, bytes] of f.files) assert.deepEqual(await readFile(path.join(f.root, ...uri.split("/"))), bytes);
    const undone = await autosave.undo();
    assert.deepEqual(undone.snapshot?.project, f.project);
    assert.deepEqual((await new ProjectStore().open(f.filePath)).project, f.project);
  } finally { autosave.dispose(); await f.cleanup(); }
});

test("registered stages allow only exact auxiliary bytes in active-project Delete plans", async () => {
  const f = await fixture();
  try {
    const userDataDirectory = path.join(f.path, "user-data");
    const projectsDirectory = path.join(f.path, "projects");
    await mkdir(userDataDirectory);
    await mkdir(projectsDirectory);
    const recentProjects = new RecentProjectsStore(userDataDirectory);
    const lifecycle = new ProjectLifecycleStore({
      userDataDirectory, projectStore: f.store, recentProjects,
      settingsStore: new ProjectSettingsStore(userDataDirectory),
      trashItem: async () => undefined,
      protectedRoots: [path.join(f.path, "protected")],
      protectedSubtrees: [path.join(f.path, "protected")]
    });
    const owned = await lifecycle.createDedicated(projectsDirectory, sampleProject());
    const root = path.dirname(owned.projectFilePath);
    await mkdir(path.join(root, "references"));
    const staged = structuredClone(f.project.references[0]!);
    staged.annotations!.recordUri = "references/5555.annotations.json";
    staged.annotations!.renderedUri = "references/6666.annotated.png";
    const record = f.files.get("references/2222.annotations.json")!;
    const rendered = f.files.get("references/3333.annotated.png")!;
    await writeFile(path.join(root, "references", "5555.annotations.json"), record);
    await writeFile(path.join(root, "references", "6666.annotated.png"), rendered);
    assert.equal((await lifecycle.prepareDelete(owned.projectFilePath)).kind, "unavailable");
    await assert.rejects(() => f.store.registerStagedReferenceFiles(f.filePath, staged), /open project/);
    const invalid = structuredClone(staged);
    invalid.annotations!.renderedSha256 = "b".repeat(64);
    invalid.annotations!.reviewedRenderedSha256 = "b".repeat(64);
    await assert.rejects(() => f.store.registerStagedReferenceFiles(owned.projectFilePath, invalid), /SHA-256/);
    assert.deepEqual(f.store.getRetainedReferenceFiles(owned.projectFilePath), [],
      "A later failed file check must not register an earlier validated record.");
    await f.store.registerStagedReferenceFiles(owned.projectFilePath, staged);
    await f.store.registerStagedReferenceFiles(owned.projectFilePath, staged);
    assert.equal(f.store.getRetainedReferenceFiles(owned.projectFilePath).length, 2);
    assert.equal((await lifecycle.prepareDelete(owned.projectFilePath)).kind, "ready",
      "Exact staged sidecars must not require a saved YAML reference.");
    const reviewed = structuredClone(staged);
    reviewed.annotations!.recordUri = "references/7777.annotations.json";
    const reviewedBytes = Buffer.from('{"schemaVersion":1,"reviewed":true}');
    reviewed.annotations!.recordSha256 = digest(reviewedBytes);
    reviewed.annotations!.recordByteLength = reviewedBytes.length;
    await writeFile(path.join(root, "references", "7777.annotations.json"), reviewedBytes);
    await f.store.registerStagedReferenceFiles(owned.projectFilePath, reviewed);
    assert.equal(f.store.getRetainedReferenceFiles(owned.projectFilePath).length, 3,
      "Review must keep the original stage record and the new reviewed record.");
    const snapshot = f.store.getOpenProjectContext();
    await f.store.save({ ...snapshot.project, name: "Saved while stages remain" }, snapshot.version);
    assert.equal((await lifecycle.prepareDelete(owned.projectFilePath)).kind, "ready");
    const changed = Buffer.from('{"external":"edit"}');
    await writeFile(path.join(root, "references", "5555.annotations.json"), changed);
    assert.equal((await lifecycle.prepareDelete(owned.projectFilePath)).kind, "unavailable");
    const takeover = structuredClone(staged);
    takeover.annotations!.recordSha256 = digest(changed);
    takeover.annotations!.recordByteLength = changed.length;
    await assert.rejects(() => f.store.registerStagedReferenceFiles(owned.projectFilePath, takeover), /different byte identity/);
    await writeFile(path.join(root, "references", "5555.annotations.json"), record);
    await writeFile(path.join(root, "references", "unknown.annotations.json"), "{}");
    assert.equal((await lifecycle.prepareDelete(owned.projectFilePath)).kind, "unavailable");
    await unlink(path.join(root, "references", "unknown.annotations.json"));
    await f.store.reload();
    assert.deepEqual(f.store.getRetainedReferenceFiles(owned.projectFilePath), []);
    assert.equal((await lifecycle.prepareDelete(owned.projectFilePath)).kind, "unavailable",
      "Reopen must not invent durable ownership of unsaved records.");
    for (const uri of ["5555.annotations.json", "7777.annotations.json"]) {
      assert.ok((await readFile(path.join(root, "references", uri))).length > 0);
    }
  } finally { await f.cleanup(); }
});

test("cleanup retains shared thumbnails and externally changed annotation records", async () => {
  const f = await fixture();
  try {
    const shared = structuredClone(f.project);
    shared.references.push({ ...structuredClone(shared.references[1]!), id: "shared-link" });
    let version = (await f.store.save(shared, f.version)).version;
    shared.references.splice(1, 1);
    version = (await f.store.save(shared, version)).version;
    assert.deepEqual(await readFile(path.join(f.root, "references", "1111.png")), f.files.get("references/1111.png"));
    const changedRecord = Buffer.from("external record changes must survive cleanup");
    await writeFile(path.join(f.root, "references", "2222.annotations.json"), changedRecord);
    shared.references.shift();
    const saved = await f.store.save(shared, version);
    assert.ok(saved.warnings.some((warning) => warning.includes("2222.annotations.json")));
    assert.deepEqual(await readFile(path.join(f.root, "references", "2222.annotations.json")), changedRecord);
    await assert.rejects(() => readFile(path.join(f.root, "references", "original.png")), { code: "ENOENT" });
    await assert.rejects(() => readFile(path.join(f.root, "references", "3333.annotated.png")), { code: "ENOENT" });
  } finally { await f.cleanup(); }
});

test("retirement removes only superseded registered bytes and preserves replacement, saved, and history files", async () => {
  const f = await fixture();
  const autosave = new ProjectAutosave(f.store);
  try {
    const staged = structuredClone(f.project.references[0]!);
    staged.annotations!.recordUri = "references/8888.annotations.json";
    const oldPath = path.join(f.root, "references", "8888.annotations.json");
    const record = f.files.get("references/2222.annotations.json")!;
    await writeFile(oldPath, record);
    await f.store.registerStagedReferenceFiles(f.filePath, staged);
    const reviewed = structuredClone(staged);
    reviewed.annotations!.recordUri = "references/9999.annotations.json";
    const newPath = path.join(f.root, "references", "9999.annotations.json");
    await writeFile(newPath, record);
    await f.store.registerStagedReferenceFiles(f.filePath, reviewed);
    await assert.rejects(() => f.store.retireStagedReferenceFiles(path.join(f.path, "wrong", "demo.yaml"), staged),
      /open project/);
    const unregistered = structuredClone(staged);
    unregistered.id = "unregistered-binding";
    await assert.rejects(() => f.store.retireStagedReferenceFiles(f.filePath, unregistered), /not registered/);
    await writeFile(oldPath, "external edits");
    await assert.rejects(() => f.store.retireStagedReferenceFiles(f.filePath, staged), /SHA-256/);
    assert.equal((await readFile(oldPath)).toString(), "external edits");
    assert.deepEqual(await readFile(newPath), record);
    await writeFile(oldPath, record);
    const manifest = await readFile(f.filePath);
    await writeFile(f.filePath, Buffer.concat([manifest, Buffer.from("\n# external edit\n")]));
    await assert.rejects(() => f.store.retireStagedReferenceFiles(f.filePath, staged), /changed outside/);
    assert.deepEqual(await readFile(oldPath), record);
    await writeFile(f.filePath, manifest);
    await f.store.retireStagedReferenceFiles(f.filePath, staged);
    await assert.rejects(() => readFile(oldPath), { code: "ENOENT" });
    assert.deepEqual(await readFile(newPath), record);
    assert.deepEqual(await readFile(path.join(f.root, "references", "3333.annotated.png")),
      f.files.get("references/3333.annotated.png"), "Replacement registration must pin a shared rendering.");
    const replacement = structuredClone(f.project);
    replacement.references[0] = reviewed;
    autosave.queue(replacement, f.store.getOpenProjectContext().version);
    await autosave.flush();
    await f.store.retireStagedReferenceFiles(f.filePath, reviewed);
    assert.deepEqual(await readFile(newPath), record, "Saved bindings must never be retired from disk.");
    const savedBinding = f.project.references[0]!;
    await f.store.registerStagedReferenceFiles(f.filePath, savedBinding);
    await f.store.retireStagedReferenceFiles(f.filePath, savedBinding);
    for (const [uri, bytes] of f.files) {
      assert.deepEqual(await readFile(path.join(f.root, ...uri.split("/"))), bytes,
        "Original and history-pinned bytes must remain unchanged.");
    }
    assert.deepEqual((await new ProjectStore().open(f.filePath)).project, replacement);
  } finally { autosave.dispose(); await f.cleanup(); }
});

test("failed atomic saves preserve staged auxiliary files for recovery", async () => {
  let fail = false;
  const store = new ProjectStore(async (source, destination) => {
    if (fail && String(destination).endsWith("demo.yaml")) throw new Error("Injected save failure");
    await rename(source, destination);
  });
  const f = await fixture(2, store);
  try {
    const before = await readFile(f.filePath);
    const draft = structuredClone(f.project);
    const stagedUri = "references/4444.png";
    const staged = image(4);
    await writeFile(path.join(f.root, "references", "4444.png"), staged);
    draft.references[1]!.preview!.thumbnail = {
      uri: stagedUri, mimeType: "image/png", byteLength: staged.length, sha256: digest(staged)
    };
    fail = true;
    await assert.rejects(() => store.save(draft, f.version), /Injected save failure/);
    assert.deepEqual(await readFile(f.filePath), before);
    assert.deepEqual(await readFile(path.join(f.root, "references", "4444.png")), staged);
    assert.deepEqual((await new ProjectStore().open(f.filePath)).project, f.project);
    assert.deepEqual(await readFile(path.join(f.root, "references", "4444.png")), staged);
  } finally { await f.cleanup(); }
});
