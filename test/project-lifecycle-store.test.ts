import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ProjectLifecycleStore } from "../src/main/project-lifecycle-store.js";
import { ProjectSettingsStore } from "../src/main/project-settings-store.js";
import { ProjectStore } from "../src/main/project-store.js";
import { RecentProjectsStore } from "../src/main/recent-projects-store.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

async function setup(
  root: string,
  trashItem?: (directoryPath: string) => Promise<void>,
  projectStore = new ProjectStore(),
  homeDirectory?: string
) {
  const userDataDirectory = path.join(root, "user-data");
  const projectsDirectory = homeDirectory
    ? path.join(homeDirectory, "projects")
    : path.join(root, "projects");
  await mkdir(userDataDirectory);
  await mkdir(projectsDirectory, { recursive: true });
  const recentProjects = new RecentProjectsStore(userDataDirectory);
  const settingsStore = new ProjectSettingsStore(userDataDirectory);
  const lifecycle = new ProjectLifecycleStore({
    userDataDirectory,
    ...(homeDirectory ? { homeDirectory } : {}),
    projectStore,
    recentProjects,
    settingsStore,
    protectedRoots: [path.join(root, "repository")],
    protectedSubtrees: [path.join(root, "repository")],
    ...(trashItem ? { trashItem } : {})
  });
  return { userDataDirectory, projectsDirectory, projectStore, recentProjects, settingsStore, lifecycle };
}

async function makeFakeTrash(root: string): Promise<(directoryPath: string) => Promise<void>> {
  const trashDirectory = path.join(root, "recycle-bin");
  await mkdir(trashDirectory);
  return async (directoryPath) => rename(directoryPath, path.join(trashDirectory, randomUUID()));
}

async function createOwnedProject(
  root: string,
  trashItem?: (directoryPath: string) => Promise<void>,
  projectStore?: ProjectStore
) {
  const context = await setup(root, trashItem, projectStore);
  const created = await context.lifecycle.createDedicated(context.projectsDirectory, sampleProject());
  assert.equal(created.ownershipRegistered, true, created.warnings.join(" "));
  await context.recentProjects.remember(created.snapshot.project.name, created.projectFilePath);
  return { ...context, created };
}

test("Project import stages an exact managed copy and leaves the source unchanged", async () => {
  const directory = await makeTestDirectory();
  try {
    const sourceDirectory = path.join(directory.path, "source");
    await mkdir(sourceDirectory);
    const sourceStore = new ProjectStore();
    await sourceStore.create(sourceDirectory, sampleProject());
    const sourcePath = path.join(sourceDirectory, "demo.yaml");
    const sourceBytes = await readFile(sourcePath);
    const context = await setup(directory.path);
    const imported = await context.lifecycle.importManaged(sourcePath);
    assert.notEqual(path.dirname(imported.projectFilePath), sourceDirectory);
    assert.deepEqual(await readFile(sourcePath), sourceBytes);
    assert.deepEqual(imported.project, sampleProject());
    assert.equal((await context.lifecycle.importManaged(sourcePath)).projectFilePath, imported.projectFilePath);

    const changed = structuredClone(sampleProject());
    changed.description = "Conflicting Project";
    await writeFile(path.join(sourceDirectory, "conflict.yaml"), "not selected");
    const conflictingDirectory = path.join(directory.path, "conflicting");
    await mkdir(conflictingDirectory);
    await new ProjectStore().create(conflictingDirectory, changed);
    await assert.rejects(
      context.lifecycle.importManaged(path.join(conflictingDirectory, "demo.yaml")),
      /different Project with this ID/i,
    );
  } finally {
    await directory.cleanup();
  }
});

test("Project import commit failure leaves no partial owner", async () => {
  const directory = await makeTestDirectory();
  try {
    const sourceDirectory = path.join(directory.path, "source");
    await mkdir(sourceDirectory);
    await new ProjectStore().create(sourceDirectory, sampleProject());
    const userData = path.join(directory.path, "user-data-failure");
    await mkdir(userData);
    const lifecycle = new ProjectLifecycleStore({
      userDataDirectory: userData,
      projectStore: new ProjectStore(),
      recentProjects: new RecentProjectsStore(userData),
      settingsStore: new ProjectSettingsStore(userData),
      renameProjectImport: async () => { throw Object.assign(new Error("Disk failure"), { code: "EIO" }); },
    });
    await assert.rejects(
      lifecycle.importManaged(path.join(sourceDirectory, "demo.yaml")),
      /Disk failure/i,
    );
    assert.equal((await readdir(path.join(userData, "imported-projects"))).length, 0);
  } finally {
    await directory.cleanup();
  }
});

test("Delete requires configured Recycle Bin support and registered ownership", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const { userDataDirectory, projectsDirectory, lifecycle, recentProjects, settingsStore } = await setup(testDirectory.path);
    const projectDirectory = path.join(projectsDirectory, "shared");
    await mkdir(projectDirectory);
    const store = new ProjectStore();
    const created = await store.create(projectDirectory, sampleProject());
    const projectFilePath = path.join(projectDirectory, "demo.yaml");
    await recentProjects.remember(created.snapshot.project.name, projectFilePath);

    const noTrash = await lifecycle.prepareDelete(projectFilePath);
    assert.deepEqual(noTrash, {
      kind: "unavailable",
      reason: "Recycle Bin support is not configured. Delete is disabled."
    });

    const noOwnershipLifecycle = new ProjectLifecycleStore({
      userDataDirectory,
      projectStore: new ProjectStore(),
      recentProjects,
      settingsStore,
      trashItem: async () => {},
      protectedRoots: [path.join(testDirectory.path, "repository")],
      protectedSubtrees: [path.join(testDirectory.path, "repository")]
    });
    const noOwnership = await noOwnershipLifecycle.prepareDelete(projectFilePath);
    assert.equal(noOwnership.kind, "unavailable");
    if (noOwnership.kind === "unavailable") {
      assert.match(noOwnership.reason, /no matching app-owned folder record/i);
    }
    assert.equal((await lstat(projectFilePath)).isFile(), true);
  } finally {
    await testDirectory.cleanup();
  }
});

test("dedicated projects under a user profile child folder remain eligible", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const profileDirectory = path.join(testDirectory.path, "synthetic-profile");
    const trash = await makeFakeTrash(testDirectory.path);
    const { projectsDirectory, lifecycle } = await setup(
      testDirectory.path,
      trash,
      new ProjectStore(),
      profileDirectory
    );
    const created = await lifecycle.createDedicated(projectsDirectory, sampleProject());
    assert.equal(created.ownershipRegistered, true);
    assert.equal(path.dirname(path.dirname(created.projectFilePath)), projectsDirectory);

    const prepared = await lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(prepared.kind, "ready");
  } finally {
    await testDirectory.cleanup();
  }
});

test("a retry opens the matching saved project before attempting another create", async () => {
  const directory = await makeTestDirectory();
  try {
    const projectStore = new ProjectStore();
    const create = projectStore.create.bind(projectStore);
    let createCount = 0;
    projectStore.create = async (...args) => {
      createCount += 1;
      return create(...args);
    };
    const { projectsDirectory, lifecycle } = await setup(directory.path, undefined, projectStore);
    const creationId = randomUUID();
    const project = { ...sampleProject(), id: randomUUID() };
    let recoveryDirectory = "";
    const first = await lifecycle.createDedicated(projectsDirectory, project, {
      creationId,
      onTargetChosen: async (target) => { recoveryDirectory = target; }
    });

    assert.equal(createCount, 1);
    assert.ok(recoveryDirectory);

    const retry = await lifecycle.createDedicated(projectsDirectory, project, {
      creationId,
      recoveryDirectory
    });

    assert.equal(createCount, 1, "A matching project must be opened instead of created again.");
    assert.equal(retry.projectFilePath, first.projectFilePath);
    assert.deepEqual(retry.snapshot.project, first.snapshot.project);

    await assert.rejects(
      lifecycle.createDedicated(projectsDirectory, {
        ...project,
        description: "Different project details."
      }, { creationId, recoveryDirectory }),
      /needs recovery/
    );
    assert.equal(createCount, 1, "A different project at the saved target must not be overwritten.");
  } finally {
    await directory.cleanup();
  }
});

test("Project Stop wins immediately before the first child-directory write", async () => {
  const directory = await makeTestDirectory();
  try {
    const { projectsDirectory, lifecycle } = await setup(directory.path);
    const creationId = randomUUID();
    let target = "";
    await assert.rejects(() => lifecycle.createDedicated(
      projectsDirectory,
      { ...sampleProject(), id: randomUUID() },
      {
        creationId,
        onTargetChosen: async (directoryPath) => { target = directoryPath; },
        beforeFirstWrite: () => { throw new Error("Creation stopped."); },
      },
    ), /Creation stopped/);
    await assert.rejects(() => lstat(target), { code: "ENOENT" });
  } finally {
    await directory.cleanup();
  }
});

test("Cancel leaves an owned project and its recent entry unchanged", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const trash = await makeFakeTrash(testDirectory.path);
    const { created, lifecycle, recentProjects } = await createOwnedProject(testDirectory.path, trash);
    const projectFilePath = created.projectFilePath;
    const before = await readFile(projectFilePath);
    const prepared = await lifecycle.prepareDelete(projectFilePath);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") {
      return;
    }
    assert.equal(prepared.plan.projectDirectory, path.dirname(projectFilePath));
    assert.ok(prepared.plan.contents.some((entry) => entry.relativePath === "demo.yaml"));
    assert.ok(prepared.plan.contents.some((entry) => entry.relativePath === ".demo-creator-owner.json"));

    assert.deepEqual(await lifecycle.confirmDelete(prepared.plan.confirmationId, false), { kind: "cancelled" });
    assert.deepEqual(await readFile(projectFilePath), before);
    assert.equal((await recentProjects.list()).entries.length, 1);
    assert.deepEqual(await readdir(path.join(testDirectory.path, "recycle-bin")), []);
  } finally {
    await testDirectory.cleanup();
  }
});

test("confirmed Delete moves only the owned folder to the fake Recycle Bin", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const trash = await makeFakeTrash(testDirectory.path);
    const { created, lifecycle, recentProjects, projectStore } = await createOwnedProject(testDirectory.path, trash);
    const projectFilePath = created.projectFilePath;
    const prepared = await lifecycle.prepareDelete(projectFilePath);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") {
      return;
    }

    const result = await lifecycle.confirmDelete(prepared.plan.confirmationId, true);
    assert.equal(result.kind, "deleted");
    if (result.kind !== "deleted") {
      return;
    }
    assert.equal(result.catalogRemoved, true);
    assert.deepEqual(result.warnings, []);
    await assert.rejects(() => lstat(path.dirname(projectFilePath)), { code: "ENOENT" });
    assert.deepEqual((await recentProjects.list()).entries, []);
    assert.equal(projectStore.hasOpenProject(), false);
    assert.equal((await readdir(path.join(testDirectory.path, "recycle-bin"))).length, 1);
  } finally {
    await testDirectory.cleanup();
  }
});

test("Recycle Bin failure preserves the project and recent entry without fallback deletion", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const { created, lifecycle, recentProjects } = await createOwnedProject(
      testDirectory.path,
      async () => {
        throw new Error("Recycle Bin unavailable.");
      }
    );
    const saved = await readFile(created.projectFilePath);
    const prepared = await lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") {
      return;
    }

    const result = await lifecycle.confirmDelete(prepared.plan.confirmationId, true);
    assert.equal(result.kind, "failed");
    if (result.kind !== "failed") {
      return;
    }
    assert.equal(result.partial, false);
    assert.equal(result.catalogRetained, true);
    assert.deepEqual(await readFile(created.projectFilePath), saved);
    assert.equal((await recentProjects.list()).entries.length, 1);
  } finally {
    await testDirectory.cleanup();
  }
});

test("Delete rejects project contents that change after confirmation", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    let trashCalls = 0;
    const { created, lifecycle, projectStore } = await createOwnedProject(
      testDirectory.path,
      async () => {
        trashCalls += 1;
      }
    );
    const prepared = await lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") {
      return;
    }
    const yaml = await readFile(created.projectFilePath, "utf8");
    await writeFile(created.projectFilePath, yaml.replace("Sample project", "Changed project"));

    const result = await lifecycle.confirmDelete(prepared.plan.confirmationId, true);
    assert.equal(result.kind, "failed");
    if (result.kind === "failed") {
      assert.equal(result.stopUsingProject, true);
      assert.equal(result.catalogRetained, true);
    }
    assert.equal(trashCalls, 0);
    assert.equal(projectStore.hasOpenProject(), false);
    assert.equal((await lstat(created.projectFilePath)).isFile(), true);
  } finally {
    await testDirectory.cleanup();
  }
});

test("Delete waits for a queued save and rejects its stale confirmation plan", async () => {
  const testDirectory = await makeTestDirectory();
  let releaseRename!: () => void;
  let notifyRenameStarted!: () => void;
  let blockRename = false;
  const renameGate = new Promise<void>((resolve) => {
    releaseRename = resolve;
  });
  const renameStarted = new Promise<void>((resolve) => {
    notifyRenameStarted = resolve;
  });
  const projectStore = new ProjectStore(async (source, destination) => {
    if (blockRename) {
      blockRename = false;
      notifyRenameStarted();
      await renameGate;
    }
    return rename(source, destination);
  });

  try {
    let trashCalls = 0;
    const { created, lifecycle } = await createOwnedProject(testDirectory.path, async () => {
      trashCalls += 1;
    }, projectStore);
    const prepared = await lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") {
      return;
    }

    blockRename = true;
    const updatedProject = projectStore.getSavedProject();
    updatedProject.name = "Saved while delete was queued";
    const save = projectStore.save(updatedProject, projectStore.getOpenProjectContext().version);
    await renameStarted;
    const deletion = lifecycle.confirmDelete(prepared.plan.confirmationId, true);
    releaseRename();

    await save;
    const result = await deletion;
    assert.equal(result.kind, "failed");
    assert.equal(trashCalls, 0);
    assert.equal(projectStore.hasOpenProject(), false);
    assert.equal((await projectStore.open(created.projectFilePath)).project.name, "Saved while delete was queued");
  } finally {
    releaseRename();
    await testDirectory.cleanup();
  }
});

test("Delete rejects a replaced folder even when its project files look the same", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    let trashCalls = 0;
    const { created, lifecycle } = await createOwnedProject(testDirectory.path, async () => {
      trashCalls += 1;
    });
    const prepared = await lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") {
      return;
    }

    const directoryPath = path.dirname(created.projectFilePath);
    const movedDirectory = `${directoryPath}-old`;
    await rename(directoryPath, movedDirectory);
    await mkdir(directoryPath);
    for (const name of ["demo.yaml", ".demo-creator-owner.json"]) {
      await writeFile(path.join(directoryPath, name), await readFile(path.join(movedDirectory, name)));
    }

    const result = await lifecycle.confirmDelete(prepared.plan.confirmationId, true);
    assert.equal(result.kind, "failed");
    assert.equal(trashCalls, 0);
    assert.equal((await lstat(created.projectFilePath)).isFile(), true);
  } finally {
    await testDirectory.cleanup();
  }
});

test("Delete refuses a symbolic link in the project folder", async (t) => {
  const testDirectory = await makeTestDirectory();
  try {
    const trash = await makeFakeTrash(testDirectory.path);
    const { created, lifecycle } = await createOwnedProject(testDirectory.path, trash);
    const external = path.join(testDirectory.path, "external");
    await mkdir(external);
    try {
      await symlink(external, path.join(path.dirname(created.projectFilePath), "references"), "junction");
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? String((error as NodeJS.ErrnoException).code)
        : "";
      if (code === "EPERM" || code === "EACCES") {
        t.skip("This Windows environment does not allow test junctions.");
        return;
      }
      throw error;
    }

    const prepared = await lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(prepared.kind, "unavailable");
    assert.equal((await lstat(external)).isDirectory(), true);
  } finally {
    await testDirectory.cleanup();
  }
});

test("Delete lists valid unreferenced imported media and refuses unrelated files", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const trash = await makeFakeTrash(testDirectory.path);
    const valid = await createOwnedProject(testDirectory.path, trash);
    const referencesDirectory = path.join(path.dirname(valid.created.projectFilePath), "references");
    await mkdir(referencesDirectory);
    await writeFile(path.join(referencesDirectory, "unused.png"), png);

    const plan = await valid.lifecycle.prepareDelete(valid.created.projectFilePath);
    assert.equal(plan.kind, "ready");
    if (plan.kind === "ready") {
      assert.ok(plan.plan.contents.some((entry) => entry.relativePath === "references/unused.png"));
    }

    const unrelatedDirectory = await makeTestDirectory();
    try {
      const unrelated = await createOwnedProject(unrelatedDirectory.path, await makeFakeTrash(unrelatedDirectory.path));
      await writeFile(path.join(path.dirname(unrelated.created.projectFilePath), "notes.txt"), "not app media");
      const refused = await unrelated.lifecycle.prepareDelete(unrelated.created.projectFilePath);
      assert.equal(refused.kind, "unavailable");
    } finally {
      await unrelatedDirectory.cleanup();
    }
  } finally {
    await testDirectory.cleanup();
  }
});

test("migration copies a validated project and preserves explicit OFF without changing the source", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const { projectsDirectory, projectStore, recentProjects, settingsStore, lifecycle } =
      await setup(testDirectory.path);
    const sourceDirectory = path.join(projectsDirectory, "shared");
    const referencesDirectory = path.join(sourceDirectory, "references");
    await mkdir(referencesDirectory, { recursive: true });
    await writeFile(path.join(referencesDirectory, "screen.png"), png);
    const project = sampleProject();
    project.references.push({
      id: "image-1",
      kind: "screenshot",
      uri: "references/screen.png"
    });
    const created = await projectStore.create(sourceDirectory, project);
    const projectFilePath = path.join(sourceDirectory, "demo.yaml");
    const originalYaml = await readFile(projectFilePath);
    const originalImage = await readFile(path.join(referencesDirectory, "screen.png"));
    await recentProjects.remember(created.snapshot.project.name, projectFilePath);
    await settingsStore.setAutoEnrichResources(projectFilePath, false);

    const prepared = await lifecycle.prepareMigration(projectFilePath);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") {
      return;
    }
    assert.deepEqual(prepared.copiedFiles, ["demo.yaml", "references/screen.png"]);

    const result = await lifecycle.confirmMigration(prepared.confirmationId, true);
    assert.equal(result.kind, "migrated", JSON.stringify(result));
    if (result.kind !== "migrated") {
      return;
    }
    assert.deepEqual(await readFile(projectFilePath), originalYaml);
    assert.deepEqual(
      await readFile(path.join(result.destinationDirectory, "references", "screen.png")),
      originalImage
    );
    assert.equal((await lstat(path.join(result.destinationDirectory, ".demo-creator-owner.json"))).isFile(), true);
    assert.equal((await settingsStore.load(result.projectFilePath)).autoEnrichResources, false);
    assert.equal((await recentProjects.list()).entries.length, 1);
    assert.equal(projectStore.getOpenProjectContext().filePath, projectFilePath);
  } finally {
    await testDirectory.cleanup();
  }
});

test("migration cancellation and stale source checks create no ownership claim", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const { projectsDirectory, projectStore, recentProjects, lifecycle } = await setup(testDirectory.path);
    const sourceDirectory = path.join(projectsDirectory, "shared");
    await mkdir(sourceDirectory);
    const created = await projectStore.create(sourceDirectory, sampleProject());
    const sourcePath = path.join(sourceDirectory, "demo.yaml");
    await recentProjects.remember(created.snapshot.project.name, sourcePath);

    const cancelled = await lifecycle.prepareMigration(sourcePath);
    assert.equal(cancelled.kind, "ready");
    if (cancelled.kind !== "ready") {
      return;
    }
    assert.deepEqual(await lifecycle.confirmMigration(cancelled.confirmationId, false), { kind: "cancelled" });
    await assert.rejects(() => lstat(cancelled.destinationDirectory), { code: "ENOENT" });

    const stale = await lifecycle.prepareMigration(sourcePath);
    assert.equal(stale.kind, "ready");
    if (stale.kind !== "ready") {
      return;
    }
    await writeFile(sourcePath, Buffer.from("source changed"));
    const failed = await lifecycle.confirmMigration(stale.confirmationId, true);
    assert.equal(failed.kind, "failed");
    if (failed.kind === "failed") {
      assert.equal(failed.ownershipRegistered, false);
      assert.equal(failed.destinationDirectory, "");
    }
    await assert.rejects(() => lstat(stale.destinationDirectory), { code: "ENOENT" });
  } finally {
    await testDirectory.cleanup();
  }
});

test("failed ownership registry writes leave Delete disabled", async () => {
  const testDirectory = await makeTestDirectory();
  try {
    const userDataDirectory = path.join(testDirectory.path, "user-data");
    const projectsDirectory = path.join(testDirectory.path, "projects");
    await mkdir(userDataDirectory);
    await mkdir(projectsDirectory);
    const projectStore = new ProjectStore();
    const recentProjects = new RecentProjectsStore(userDataDirectory);
    const lifecycle = new ProjectLifecycleStore({
      userDataDirectory,
      projectStore,
      recentProjects,
      settingsStore: new ProjectSettingsStore(userDataDirectory),
      trashItem: async () => {},
      protectedRoots: [path.join(testDirectory.path, "repository")],
      protectedSubtrees: [path.join(testDirectory.path, "repository")],
      renameOwnershipFile: async () => {
        throw new Error("Injected registry write failure.");
      }
    });

    const creationId = randomUUID();
    let recoveryDirectory = "";
    const created = await lifecycle.createDedicated(projectsDirectory, sampleProject(), {
      creationId,
      onTargetChosen: async (target) => { recoveryDirectory = target; },
    });
    assert.equal(created.ownershipRegistered, false);
    assert.ok(created.warnings.some((warning) => /Delete is disabled/.test(warning)));
    await recentProjects.remember(created.snapshot.project.name, created.projectFilePath);

    const prepared = await lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(prepared.kind, "unavailable");
    assert.ok((await readdir(path.dirname(created.projectFilePath))).includes(".demo-creator-owner.json"));
    const retried = await lifecycle.createDedicated(projectsDirectory, sampleProject(), {
      creationId,
      recoveryDirectory,
    });
    assert.equal(retried.projectFilePath, created.projectFilePath);
    assert.deepEqual(await readdir(projectsDirectory), [path.basename(recoveryDirectory)]);
  } finally {
    await testDirectory.cleanup();
  }
});

test("physical project copy retains edition bytes and original opaque DOCX bytes", async () => {
  const directory = await makeTestDirectory();
  try {
    const context = await setup(directory.path, await makeFakeTrash(directory.path));
    const created = await context.lifecycle.createDedicated(context.projectsDirectory, sampleProject());
    const root = path.dirname(created.projectFilePath);
    await mkdir(path.join(root, "references"));
    const bytes = Buffer.from("opaque DOCX with no parsing");
    await writeFile(path.join(root, "references", "original.docx"), bytes);
    const project = created.snapshot.project;
    project.references.push({
      id: "document", kind: "document", uri: "references/original.docx",
      byteLength: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
      formatStatus: "not-inspected", notes: "Original author resource."
    });
    await context.projectStore.save(project, created.snapshot.version);
    await context.recentProjects.remember(project.name, created.projectFilePath);
    const sourceManifest = await readFile(created.projectFilePath);
    const sourceEdition = await readFile(path.join(root, "editions", "edition-1", "edition.yaml"));
    const prepared = await context.lifecycle.prepareMigration(created.projectFilePath);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") return;
    assert.ok(prepared.copiedFiles.includes("editions/edition-1/edition.yaml"));
    assert.ok(prepared.copiedFiles.includes("references/original.docx"));
    const copied = await context.lifecycle.confirmMigration(prepared.confirmationId, true);
    assert.equal(copied.kind, "migrated");
    if (copied.kind !== "migrated") return;
    assert.deepEqual(await readFile(copied.projectFilePath), sourceManifest);
    assert.deepEqual(await readFile(path.join(copied.destinationDirectory, "editions", "edition-1", "edition.yaml")), sourceEdition);
    assert.deepEqual(await readFile(path.join(copied.destinationDirectory, "references", "original.docx")), bytes);
    assert.deepEqual((await new ProjectStore().open(copied.projectFilePath)).project, project);
    const deletion = await context.lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(deletion.kind, "ready");
    if (deletion.kind !== "ready") return;
    assert.ok(deletion.plan.contents.some((entry) => entry.relativePath === "references/original.docx"));
    assert.ok(deletion.plan.contents.some((entry) => entry.relativePath === "editions/edition-1/edition.yaml"));
    await writeFile(path.join(root, "editions", "edition-1", "edition.yaml"), "external edit");
    const result = await context.lifecycle.confirmDelete(deletion.plan.confirmationId, true);
    assert.equal(result.kind, "failed");
    assert.equal(await readFile(path.join(root, "editions", "edition-1", "edition.yaml"), "utf8"), "external edit");
    assert.deepEqual(await readFile(path.join(root, "references", "original.docx")), bytes);
  } finally { await directory.cleanup(); }
});

test("owned physical folders still refuse unrelated edition and recovery paths", async () => {
  const directory = await makeTestDirectory();
  try {
    const context = await setup(directory.path, await makeFakeTrash(directory.path));
    const created = await context.lifecycle.createDedicated(context.projectsDirectory, sampleProject());
    const root = path.dirname(created.projectFilePath);
    await mkdir(path.join(root, "editions", "unindexed"));
    const extra = await context.lifecycle.prepareDelete(created.projectFilePath);
    assert.equal(extra.kind, "unavailable");
    if (extra.kind === "unavailable") assert.match(extra.reason, /unindexed/);
  } finally { await directory.cleanup(); }
});
