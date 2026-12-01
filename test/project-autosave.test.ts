import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { IpcMainInvokeEvent } from "electron";
import { parse } from "yaml";
import { ProjectAutosave, type AutosaveClock } from "../src/main/project-autosave.js";
import { flushAutosaveBeforeClose, registerProjectAutosaveIpc } from "../src/main/project-autosave-ipc.js";
import { ExternalProjectEditError, ProjectStore, type OpenProjectContext, type ProjectStoreChange } from "../src/main/project-store.js";
import { autosaveIpcChannels, type AutosaveState } from "../src/shared/autosave.js";
import type { DemoProject } from "../src/shared/model.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

async function settle(): Promise<void> {
  for (let index = 0; index < 30; index++) await Promise.resolve();
}

class FakeClock implements AutosaveClock {
  private value = 100_000;
  private id = 0;
  private tasks = new Map<number, { at: number; callback: () => void }>();
  onScheduled: ((milliseconds: number) => void) | undefined;
  now(): number { return this.value; }
  setTimeout(callback: () => void, milliseconds: number): number {
    const id = ++this.id;
    this.tasks.set(id, { at: this.value + milliseconds, callback });
    this.onScheduled?.(milliseconds);
    return id;
  }
  clearTimeout(timer: unknown): void { this.tasks.delete(Number(timer)); }
  async advance(milliseconds: number): Promise<void> {
    const end = this.value + milliseconds;
    for (;;) {
      await settle();
      const next = [...this.tasks].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      this.value = next[1].at;
      this.tasks.delete(next[0]);
      next[1].callback();
    }
    this.value = end;
    await settle();
  }
}

class FakeStore {
  private listeners = new Set<(change: ProjectStoreChange) => void>();
  private context: OpenProjectContext = { filePath: "project\\demo.yaml", project: sampleProject(), version: "version-0" };
  private revision = 0;
  disk = structuredClone(this.context);
  attempts = 0;
  writes: DemoProject[] = [];
  failures: Error[] = [];
  hold: (() => Promise<void>) | undefined;
  retained: (() => DemoProject[]) | undefined;
  activeWrites = 0;
  maxActiveWrites = 0;
  hasOpenProject(): boolean { return true; }
  getOpenProjectContext(): OpenProjectContext { return structuredClone(this.context); }
  onDidChange(listener: (change: ProjectStoreChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  retainHistoryFiles(provider: () => DemoProject[]): void { this.retained = provider; }
  async assertCurrentVersion(version: string): Promise<void> {
    if (version !== this.context.version || version !== this.disk.version) throw new ExternalProjectEditError();
  }
  async save(project: DemoProject, version: string) {
    this.attempts++;
    this.activeWrites++;
    this.maxActiveWrites = Math.max(this.maxActiveWrites, this.activeWrites);
    try {
      await this.hold?.();
      await this.assertCurrentVersion(version);
      const failure = this.failures.shift();
      if (failure) throw failure;
      this.context = { ...this.context, project: structuredClone(project), version: `version-${++this.revision}` };
      this.disk = structuredClone(this.context);
      this.writes.push(structuredClone(project));
      for (const listener of this.listeners) listener({ kind: "saved", context: this.getOpenProjectContext() });
      return { version: this.context.version, warnings: [] };
    } finally { this.activeWrites--; }
  }
  reload(): void {
    this.context = structuredClone(this.disk);
    for (const listener of this.listeners) listener({ kind: "opened", context: this.getOpenProjectContext() });
  }

  changePackDependencies(project: DemoProject, version: string): void {
    this.context = { ...this.context, project: structuredClone(project), version };
    this.disk = structuredClone(this.context);
    for (const listener of this.listeners) listener({
      kind: "saved",
      context: this.getOpenProjectContext(),
      packDependenciesChanged: true
    });
  }
}

function draft(name: string): DemoProject { return { ...sampleProject(), name }; }

test("Pack dependency mutations reset autosave history and reject stale editor snapshots", () => {
  const store = new FakeStore();
  const autosave = new ProjectAutosave(store, { debounceMs: 800 });
  const current = store.getOpenProjectContext();
  autosave.queue(draft("Pending local edit"), current.version);
  const linked = {
    ...current.project,
    schemaVersion: 3 as const,
    packDependencies: [{
      packId: "accepted-icons",
      version: "1.0.0",
      contentHash: "a".repeat(64)
    }]
  };
  store.changePackDependencies(linked, "pack-version");
  assert.equal(autosave.getState().version, "pack-version");
  assert.equal(autosave.getState().pending, false);
  assert.throws(
    () => autosave.queue(draft("Stale local edit"), current.version),
    ExternalProjectEditError
  );
  autosave.dispose();
});

test("800ms debounce coalesces editor bursts and publishes Saving then Saved with the saved time", async () => {
  const store = new FakeStore();
  const clock = new FakeClock();
  const autosave = new ProjectAutosave(store, { clock });
  const states: AutosaveState[] = [];
  autosave.onState((state) => states.push(state));
  autosave.queue(draft("first"), "version-0");
  await clock.advance(400);
  autosave.queue(draft("latest"), "version-0");
  await clock.advance(799);
  assert.equal(store.writes.length, 0);
  assert.equal(autosave.getState().status, "saving");
  await clock.advance(1);
  assert.deepEqual(store.writes.map((project) => project.name), ["latest"]);
  assert.equal(autosave.getState().status, "saved");
  assert.equal(autosave.getState().savedAt, 101_200);
  assert.equal(autosave.getState().version, "version-1");
  assert.equal(autosave.getState().pending, false);
  assert.ok(states.some((state) => state.status === "saving"));
  autosave.dispose();
});

test("flush-on-blur or switch saves immediately, and repeated flushes never overlap writes", async () => {
  const store = new FakeStore();
  const clock = new FakeClock();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  store.hold = () => gate;
  const autosave = new ProjectAutosave(store, { clock });
  autosave.queue(draft("first"), "version-0");
  const firstFlush = autosave.flush();
  await settle();
  autosave.queue(draft("second"), "version-0");
  autosave.queue(draft("latest"), "version-0");
  const secondFlush = autosave.flush();
  release();
  const result = await firstFlush;
  await secondFlush;
  assert.equal(store.maxActiveWrites, 1);
  assert.deepEqual(store.writes.map((project) => project.name), ["first", "latest"]);
  assert.equal(result.snapshot?.project.name, "latest");
  await clock.advance(1000);
  assert.equal(store.writes.length, 2);
  autosave.dispose();
});

test("transient writes retry with bounded 250/750/1500ms backoff", async () => {
  const store = new FakeStore();
  const clock = new FakeClock();
  store.failures = ["EBUSY", "EIO", "EPERM"].map((code) => Object.assign(new Error(code), { code }));
  const autosave = new ProjectAutosave(store, { clock });
  autosave.queue(draft("saved after retry"), "version-0");
  const flushing = autosave.flush();
  await settle();
  assert.equal(store.attempts, 1);
  await clock.advance(249);
  assert.equal(store.attempts, 1);
  await clock.advance(1);
  assert.equal(store.attempts, 2);
  await clock.advance(750);
  assert.equal(store.attempts, 3);
  await clock.advance(1500);
  await flushing;
  assert.equal(store.attempts, 4);
  assert.equal(store.disk.project.name, "saved after retry");
  autosave.dispose();
});

test("nontransient errors preserve the latest pending draft for explicit Retry", async () => {
  const store = new FakeStore();
  const clock = new FakeClock();
  store.failures = [Object.assign(new Error("Disk is full."), { code: "ENOSPC" })];
  const autosave = new ProjectAutosave(store, { clock });
  autosave.queue(draft("not lost"), "version-0");
  await assert.rejects(() => autosave.flush(), /Disk is full/);
  assert.equal(store.attempts, 1);
  assert.equal(store.disk.project.name, "Sample project");
  assert.equal(autosave.getState().status, "error");
  assert.equal(autosave.getState().error, "Disk is full.");
  assert.equal(autosave.getState().pending, true);
  assert.equal((await autosave.flush()).snapshot?.project.name, "not lost");
  autosave.dispose();
});

test("retry exhaustion preserves the draft and later manual Retry starts a fresh attempt", async () => {
  const store = new FakeStore();
  const clock = new FakeClock();
  store.failures = Array.from({ length: 4 }, () => Object.assign(new Error("Busy."), { code: "EBUSY" }));
  const autosave = new ProjectAutosave(store, { clock });
  autosave.queue(draft("eventual save"), "version-0");
  const rejected = assert.rejects(() => autosave.flush(), /Busy/);
  await clock.advance(2500);
  await rejected;
  assert.equal(store.attempts, 4);
  assert.equal(autosave.getState().pending, true);
  assert.equal(autosave.getState().status, "error");
  await autosave.flush();
  assert.equal(store.attempts, 5);
  assert.equal(store.disk.project.name, "eventual save");
  autosave.dispose();
});

test("a failed older write never replaces a newer pending editor snapshot", async () => {
  const store = new FakeStore();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  store.hold = () => gate;
  store.failures = [new Error("Cannot write old edit.")];
  const autosave = new ProjectAutosave(store, { clock: new FakeClock() });
  autosave.queue(draft("older edit"), "version-0");
  const failed = assert.rejects(() => autosave.flush(), /Cannot write old edit/);
  await settle();
  autosave.queue(draft("latest retained edit"), "version-0");
  release();
  await failed;
  assert.equal((await autosave.flush()).snapshot?.project.name, "latest retained edit");
  assert.deepEqual(store.writes.map((project) => project.name), ["latest retained edit"]);
  autosave.dispose();
});

test("invalid editor drafts cancel older debounce work and block close until fixed or explicitly discarded", async () => {
  const store = new FakeStore();
  const clock = new FakeClock();
  const autosave = new ProjectAutosave(store, { clock });
  autosave.queue(draft("older valid title"), "version-0");
  assert.throws(() => autosave.queue(draft(""), "version-0"), /name/);
  await clock.advance(1000);
  assert.equal(store.writes.length, 0);
  assert.equal(autosave.getState().status, "error");
  assert.equal(autosave.getState().pending, true);
  assert.equal(await flushAutosaveBeforeClose(autosave, async () => "cancel"), false);
  autosave.queue(draft("corrected title"), "version-0");
  assert.equal((await autosave.flush()).snapshot?.project.name, "corrected title");
  autosave.dispose();
});

test("confirmed Reload discards queued edits without writing them and waits for an active write", async () => {
  const store = new FakeStore();
  const clock = new FakeClock();
  const autosave = new ProjectAutosave(store, { clock });
  autosave.queue(draft("discard before debounce"), "version-0");
  await autosave.discardAfterCurrentSave();
  await clock.advance(1000);
  assert.equal(store.writes.length, 0);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  store.hold = () => gate;
  autosave.queue(draft("already writing"), "version-0");
  const flushing = autosave.flush();
  await settle();
  autosave.queue(draft("discard later edit"), "version-0");
  let done = false;
  const discarded = autosave.discardAfterCurrentSave().then(() => { done = true; });
  await settle();
  assert.equal(done, false);
  release();
  await Promise.all([flushing, discarded]);
  assert.deepEqual(store.writes.map((project) => project.name), ["already writing"]);
  assert.equal(autosave.getState().pending, false);
  autosave.dispose();
});

test("external version conflicts never retry or overwrite disk and reload resets history", async () => {
  const store = new FakeStore();
  const clock = new FakeClock();
  const autosave = new ProjectAutosave(store, { clock });
  autosave.queue(draft("local draft"), "version-0");
  store.disk = { ...store.disk, project: draft("external author edit"), version: "external-version" };
  await assert.rejects(() => autosave.flush(), ExternalProjectEditError);
  assert.equal(store.attempts, 1);
  assert.equal(autosave.getState().pending, true);
  await clock.advance(10000);
  assert.equal(store.disk.project.name, "external author edit");
  autosave.discardPending();
  store.reload();
  assert.equal(autosave.getState().canUndo, false);
  assert.equal(autosave.getState().version, "external-version");
  assert.throws(() => autosave.queue(draft("stale"), "version-0"), ExternalProjectEditError);
  assert.equal(autosave.getState().pending, true);
  assert.equal(autosave.getState().status, "error");
  await assert.rejects(() => autosave.flush(), ExternalProjectEditError,
    "A rejected stale draft must block close instead of being silently lost.");
  assert.equal(await flushAutosaveBeforeClose(autosave, async () => "cancel"), false);
  assert.equal(store.disk.project.name, "external author edit");
  autosave.dispose();
});

test("close flush prompts only on failure and supports Retry, Cancel, and Quit without saving", async () => {
  const store = new FakeStore();
  const autosave = new ProjectAutosave(store, { clock: new FakeClock() });
  autosave.queue(draft("close save"), "version-0");
  assert.equal(await flushAutosaveBeforeClose(autosave, async () => { throw new Error("Must not prompt."); }), true);
  assert.equal(store.disk.project.name, "close save");
  store.failures.push(new Error("Cannot write."));
  autosave.queue(draft("retry close"), "version-1");
  let prompts = 0;
  assert.equal(await flushAutosaveBeforeClose(autosave, async (reason) => {
    prompts++;
    assert.equal(reason, "Cannot write.");
    return "retry";
  }), true);
  assert.equal(prompts, 1);
  assert.equal(store.disk.project.name, "retry close");
  store.failures.push(new Error("Still cannot write."));
  autosave.queue(draft("cancel close"), "version-2");
  assert.equal(await flushAutosaveBeforeClose(autosave, async () => "cancel"), false);
  assert.equal(autosave.getState().pending, true);
  store.failures.push(new Error("Still cannot write."));
  assert.equal(await flushAutosaveBeforeClose(autosave, async () => "discard"), true);
  assert.equal(autosave.getState().pending, false);
  assert.equal(store.disk.project.name, "retry close");
  autosave.dispose();
});

test("bounded Undo/Redo save through the same authority and new edits replace the redo branch", async () => {
  const store = new FakeStore();
  const autosave = new ProjectAutosave(store, { clock: new FakeClock(), historyLimit: 3 });
  for (const name of ["one", "two", "three"]) {
    autosave.queue(draft(name), store.getOpenProjectContext().version);
    await autosave.flush();
  }
  assert.equal((await autosave.undo()).snapshot?.project.name, "two");
  assert.equal((await autosave.undo()).snapshot?.project.name, "one");
  await assert.rejects(() => autosave.undo(), /not available/);
  assert.equal((await autosave.redo()).snapshot?.project.name, "two");
  autosave.queue(draft("new branch"), store.getOpenProjectContext().version);
  await autosave.flush();
  assert.equal(autosave.getState().canRedo, false);
  await assert.rejects(() => autosave.redo(), /not available/);
  assert.equal(store.disk.project.name, "new branch");
  assert.ok((store.retained?.().length ?? 0) <= 3);
  autosave.dispose();
});

test("Undo first saves the pending edit, while proposal Apply and guarded Undo share history", async () => {
  const store = new FakeStore();
  const autosave = new ProjectAutosave(store, { clock: new FakeClock() });
  autosave.queue(draft("typed"), "version-0");
  assert.equal((await autosave.undo()).snapshot?.project.name, "Sample project");
  assert.equal(store.writes.length, 2);
  await autosave.redo();
  const before = store.getOpenProjectContext();
  await store.save(draft("proposal applied"), before.version);
  assert.equal(autosave.getState().canUndo, true);
  await store.save(before.project, store.getOpenProjectContext().version);
  assert.equal(autosave.getState().canRedo, true);
  assert.equal((await autosave.undo()).snapshot?.project.name, "Sample project");
  assert.equal((await autosave.redo()).snapshot?.project.name, "typed");
  autosave.dispose();
});

test("unchanged snapshots do not write or invalidate a guarded proposal", async () => {
  const store = new FakeStore();
  let invalidations = 0;
  const autosave = new ProjectAutosave(store, { clock: new FakeClock(), onSaved: () => { invalidations++; } });
  autosave.queue(sampleProject(), "version-0");
  await autosave.flush();
  assert.equal(store.writes.length, 0);
  assert.equal(invalidations, 0);
  autosave.dispose();
});

test("autosave IPC rejects untrusted callers before queue, flush, history, or state operations", async () => {
  const store = new FakeStore();
  const autosave = new ProjectAutosave(store, { clock: new FakeClock() });
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
  const trusted = {} as IpcMainInvokeEvent;
  const states: AutosaveState[] = [];
  const unsubscribe = registerProjectAutosaveIpc({
    handle: (channel, handler) => { handlers.set(channel, handler); }
  }, autosave, (event) => {
    if (event !== trusted) throw new Error("Untrusted window.");
  }, (state) => states.push(state));
  for (const channel of Object.values(autosaveIpcChannels).filter((value) => value !== autosaveIpcChannels.changed)) {
    assert.throws(() => handlers.get(channel)!({} as IpcMainInvokeEvent, draft("forged"), "version-0"), /Untrusted/);
  }
  assert.throws(() => handlers.get(autosaveIpcChannels.queue)!(trusted, draft("bad"), null), /version/);
  handlers.get(autosaveIpcChannels.queue)!(trusted, draft("trusted save"), "version-0");
  const result = await handlers.get(autosaveIpcChannels.flush)!(trusted);
  assert.equal(store.disk.project.name, "trusted save");
  assert.ok(result);
  assert.ok(states.some((state) => state.status === "saved" && state.version === "version-1"));
  unsubscribe();
  autosave.dispose();
});

test("real v2 autosave and Undo retain original resource files, and legacy autosave never converts layout", async () => {
  const directory = await makeTestDirectory();
  try {
    for (const layoutVersion of [1, 2] as const) {
      const root = path.join(directory.path, `project-${layoutVersion}`);
      await mkdir(path.join(root, "references"), { recursive: true });
      const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
      const media = path.join(root, "references", "screen.png");
      await writeFile(media, png);
      const project = sampleProject();
      project.references.push({ id: "image", kind: "screenshot", uri: "references/screen.png" });
      const store = new ProjectStore();
      const created = await store.create(root, project, layoutVersion);
      const autosave = new ProjectAutosave(store, { clock: new FakeClock() });
      const edited = created.snapshot.project;
      edited.name = "Automatically saved";
      edited.references = [];
      autosave.queue(edited, created.snapshot.version);
      await autosave.flush();
      const file = path.join(root, "demo.yaml");
      assert.equal(parse(await readFile(file, "utf8")).schemaVersion, layoutVersion);
      assert.deepEqual(await readFile(media), png);
      await autosave.undo();
      assert.equal((await new ProjectStore().open(file)).project.references[0]!.uri, "references/screen.png");
      assert.deepEqual(await readFile(media), png);
      if (layoutVersion === 1) assert.ok(!(await readdir(root)).includes("editions"));
      autosave.dispose();
    }
  } finally { await directory.cleanup(); }
});

test("transient v2 manifest replacement failure recovers its journal before retrying autosave", async () => {
  const directory = await makeTestDirectory();
  try {
    let fail = false;
    const store = new ProjectStore(async (source, destination) => {
      if (fail && path.basename(String(destination)) === "demo.yaml") {
        fail = false;
        throw Object.assign(new Error("Sharing violation."), { code: "EBUSY" });
      }
      await rename(source, destination);
    });
    const created = await store.create(directory.path, sampleProject(), 2);
    const clock = new FakeClock();
    const autosave = new ProjectAutosave(store, { clock });
    let markRetryScheduled!: () => void;
    const retryScheduled = new Promise<void>((resolve) => { markRetryScheduled = resolve; });
    clock.onScheduled = (milliseconds) => { if (milliseconds === 250) markRetryScheduled(); };
    fail = true;
    const project = created.snapshot.project;
    project.editions[0]!.story.cues[0]!.narration = "Automatic durable edit";
    autosave.queue(project, created.snapshot.version);
    const flushing = autosave.flush();
    await retryScheduled;
    await clock.advance(250);
    const result = await flushing;
    assert.equal(result.state.status, "saved");
    const reopened = await new ProjectStore().open(path.join(directory.path, "demo.yaml"));
    assert.equal(reopened.project.editions[0]!.story.cues[0]!.narration, "Automatic durable edit");
    autosave.dispose();
  } finally { await directory.cleanup(); }
});
