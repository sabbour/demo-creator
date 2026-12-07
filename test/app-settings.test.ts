import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { AppSettingsStore, appSettingsReadErrorMessage } from "../src/main/app-settings-store.js";
import { registerAppSettingsIpc } from "../src/main/app-settings-ipc.js";
import { appSettingsChannels } from "../src/shared/app-settings.js";
import { defaultVoicePreferences, foundryDictationModel } from "../src/shared/voice.js";

async function fixture() {
  const directory = path.resolve("test", ".test-data", `app-settings-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  return directory;
}

test("model choice persists, concurrent writes serialize, and failed replacement keeps disk and memory", async () => {
  const directory = await fixture();
  try {
    const store = new AppSettingsStore(directory);
    await Promise.all([
      store.setChatModelPreference({ modelId: "first", reasoningEffort: "" }),
      store.setChatModelPreference({ modelId: "second", reasoningEffort: "high" })
    ]);
    const file = path.join(directory, "app-settings.json");
    const bytes = await readFile(file);
    assert.deepEqual(JSON.parse(bytes.toString()), {
      schemaVersion: 2, copilot: { modelId: "second", reasoningEffort: "high" }
    });
    const failing = new AppSettingsStore(directory, async () => { throw new Error("rename failed"); });
    await assert.rejects(failing.setChatModelPreference({ modelId: "third", reasoningEffort: "" }));
    assert.deepEqual(await readFile(file), bytes);
    assert.deepEqual((await failing.getChatModelPreference()).preference, { modelId: "second", reasoningEffort: "high" });
    assert.deepEqual(await readdir(directory), ["app-settings.json"]);
    assert.deepEqual((await new AppSettingsStore(directory).getChatModelPreference()).preference,
      { modelId: "second", reasoningEffort: "high" });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("close flush waits for settings writes, including a write still loading", async () => {
  const directory = await fixture();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const writing = new Promise<void>(resolve => { entered = resolve; });
  try {
    const store = new AppSettingsStore(directory, async (from, to) => {
      entered();
      await gate;
      await rename(from, to);
    });
    const save = store.setChatModelPreference({ modelId: "model", reasoningEffort: "high" });
    let closed = false;
    const close = store.flush().then(() => { closed = true; });
    await writing;
    assert.equal(closed, false, "Close must wait for the pending settings replacement.");
    release();
    await Promise.all([save, close]);
    assert.deepEqual((await new AppSettingsStore(directory).getChatModelPreference()).preference,
      { modelId: "model", reasoningEffort: "high" });
  } finally { release(); await rm(directory, { recursive: true, force: true }); }
});

test("the app close lifecycle waits for the real settings store with or without a window", async () => {
  const source = await readFile(path.join("src", "main", "app.ts"), "utf8");
  const file = ts.createSourceFile("app.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find(statement =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "flushForClose");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText;
  for (const window of [null, {}]) {
    const directory = await fixture();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const writing = new Promise<void>(resolve => { entered = resolve; });
    try {
      const store = new AppSettingsStore(directory, async (from, to) => {
        entered();
        await gate;
        await rename(from, to);
      });
      const context = {
        appSettingsStore: store, autosave: {},
        flushAutosaveBeforeClose: async () => true
      };
      runInNewContext(`${code}\nglobalThis.close = flushForClose;`, context);
      const save = store.setChatModelPreference({ modelId: "model", reasoningEffort: "high" });
      let closed = false;
      const close = (context as typeof context & { close: (window: unknown) => Promise<boolean> })
        .close(window).then(result => { closed = result; });
      await writing;
      assert.equal(closed, false);
      release();
      await Promise.all([save, close]);
      assert.equal(closed, true);
      assert.deepEqual((await new AppSettingsStore(directory).getChatModelPreference()).preference,
        { modelId: "model", reasoningEffort: "high" });
    } finally { release(); await rm(directory, { recursive: true, force: true }); }
  }
});

test("damaged, oversized, or newer settings stay untouched and reject writes", async () => {
  for (const contents of ["{", '{"schemaVersion":3}', '{"schemaVersion":1,"unknown":{}}',
    '{"schemaVersion":2,"showRequestDiagnostics":"true"}', " ".repeat(1_048_577)]) {
    const directory = await fixture();
    try {
      const file = path.join(directory, "app-settings.json");
      await writeFile(file, contents);
      const store = new AppSettingsStore(directory);
      assert.deepEqual(await store.getChatModelPreference(), { preference: null, storageError: appSettingsReadErrorMessage, migrationWarning: null });
      await assert.rejects(store.setChatModelPreference({ modelId: "model", reasoningEffort: "" }));
      assert.equal(await readFile(file, "utf8"), contents);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
});

test("an invalid model section falls back without blocking an explicit replacement", async () => {
  const directory = await fixture();
  try {
    const file = path.join(directory, "app-settings.json");
    const contents = '{"schemaVersion":2,"copilot":{"modelId":2}}';
    await writeFile(file, contents);
    const store = new AppSettingsStore(directory);
    assert.deepEqual(await store.getChatModelPreference(), { preference: null, storageError: null, migrationWarning: null });
    assert.equal(await readFile(file, "utf8"), contents);
    await store.setChatModelPreference({ modelId: "model", reasoningEffort: "" });
    assert.equal((await new AppSettingsStore(directory).getChatModelPreference()).preference?.modelId, "model");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("IPC checks the sender, payload, live model and supported effort", async () => {
  const directory = await fixture();
  try {
    const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
    const ipc = {
      handle: (name: string, fn: (...args: any[]) => Promise<unknown>) => { handlers.set(name, fn); },
      removeHandler: (name: string) => { handlers.delete(name); }
    };
    const unregister = registerAppSettingsIpc(ipc, event => {
      if (!(event as unknown as { trusted: boolean }).trusted) throw new Error("untrusted");
    }, new AppSettingsStore(directory), model => model === "model", (_model, effort) => effort === "high");
    const set = handlers.get(appSettingsChannels.setChatModel)!;
    await assert.rejects(set({ trusted: false }, "model", ""));
    await assert.rejects(set({ trusted: true }, 12, ""));
    await assert.rejects(set({ trusted: true }, "other", ""));
    await assert.rejects(set({ trusted: true }, "model", "low"));
    await set({ trusted: true }, "model", "high");
    assert.deepEqual(await handlers.get(appSettingsChannels.getChatModel)!({ trusted: true }),
      { preference: { modelId: "model", reasoningEffort: "high" }, storageError: null, migrationWarning: null });
    const getDiagnostics = handlers.get(appSettingsChannels.getRequestDiagnostics)!;
    const setDiagnostics = handlers.get(appSettingsChannels.setRequestDiagnostics)!;
    await assert.rejects(getDiagnostics({ trusted: false }));
    await assert.rejects(getDiagnostics({ trusted: true }, false));
    await assert.rejects(setDiagnostics({ trusted: false }, true));
    for (const args of [[], ["true"], [1], [true, false]]) {
      await assert.rejects(setDiagnostics({ trusted: true }, ...args));
    }
    assert.equal(await getDiagnostics({ trusted: true }), false);
    await setDiagnostics({ trusted: true }, true);
    assert.equal(await getDiagnostics({ trusted: true }), true);
    unregister();
    assert.equal(handlers.size, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("request diagnostics default off for new and older settings and persist independently of model choices", async () => {
  for (const schemaVersion of [undefined, 1, 2]) {
    const directory = await fixture();
    try {
      const file = path.join(directory, "app-settings.json");
      const preference = { modelId: "model", reasoningEffort: "" };
      if (schemaVersion) await writeFile(file, JSON.stringify({ schemaVersion, copilot: preference }));
      const store = new AppSettingsStore(directory);
      assert.equal(await store.getRequestDiagnostics(), false);
      await Promise.all([
        store.setRequestDiagnostics(true),
        store.setChatModelPreference(preference)
      ]);
      const reloaded = new AppSettingsStore(directory);
      assert.equal(await reloaded.getRequestDiagnostics(), true);
      assert.deepEqual((await reloaded.getChatModelPreference()).preference, preference);
      const failing = new AppSettingsStore(directory, async () => { throw new Error("rename failed"); });
      await assert.rejects(failing.setRequestDiagnostics(false));
      assert.equal(await failing.getRequestDiagnostics(), true);
      assert.equal(await new AppSettingsStore(directory).getRequestDiagnostics(), true);
      await reloaded.setRequestDiagnostics(false);
      assert.equal(await new AppSettingsStore(directory).getRequestDiagnostics(), false);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
});

test("voice settings persist the microphone, shortcut, push-to-talk, and selected model", async () => {
  const directory = await fixture();
  try {
    const store = new AppSettingsStore(directory);
    const preferences = {
      ...defaultVoicePreferences,
      deviceId: "opaque-microphone-id",
      shortcut: { key: "m", ctrl: true, alt: false, shift: true, meta: false },
      pushToTalk: true,
      selectedModel: foundryDictationModel
    };
    await store.setVoicePreferences(preferences);
    const file = path.join(directory, "app-settings.json");
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(saved.voice, preferences);
    assert.deepEqual(await new AppSettingsStore(directory).getVoicePreferences(), preferences);
    assert.throws(() => store.setVoicePreferences({
      ...preferences,
      deviceId: `invalid\u0000device`
    }));
    assert.throws(() => store.setVoicePreferences({
      ...preferences,
      shortcut: { key: "m", ctrl: false, alt: false, shift: false, meta: false }
    }));
    assert.throws(() => store.setVoicePreferences({
      ...preferences,
      shortcut: { key: "z", ctrl: true, alt: false, shift: false, meta: false }
    }));
    assert.throws(() => store.setVoicePreferences({
      ...preferences,
      shortcut: { key: "Enter", ctrl: true, alt: false, shift: false, meta: false }
    }));
    assert.throws(() => store.setVoicePreferences({
      ...preferences,
      shortcut: { key: "Enter", ctrl: true, alt: false, shift: true, meta: false }
    }));
    assert.deepEqual(await new AppSettingsStore(directory).getVoicePreferences(), preferences);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("agent alert switches default on and persist independently across older settings", async () => {
  for (const raw of [null, '{"schemaVersion":1,"copilot":{"modelId":"old","reasoningEffort":""}}', '{"schemaVersion":2}']) {
    const directory = await fixture();
    try {
      if (raw) await writeFile(path.join(directory, "app-settings.json"), raw);
      const store = new AppSettingsStore(directory);
      const defaults = {
        decisionChime: true,
        decisionPopup: true,
        completionChime: true,
        completionPopup: true,
      };
      assert.deepEqual(await store.getAlerts(), defaults);
      await store.setAlerts({ ...defaults, decisionPopup: false, completionChime: false });
      assert.deepEqual(await new AppSettingsStore(directory).getAlerts(), {
        ...defaults,
        decisionPopup: false,
        completionChime: false,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});
