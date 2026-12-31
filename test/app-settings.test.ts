import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { AppSettingsStore, appSettingsReadErrorMessage } from "../src/main/app-settings-store.js";
import { registerAppSettingsIpc } from "../src/main/app-settings-ipc.js";
import {
  ModelEndpointSecretStore,
  credentialSlot,
  readCredentials,
  parseCustomHeaders,
  endpointSecretKeyId,
  DECISION_SECRET_KEY_ID,
  type SafeStorageLike,
} from "../src/main/model-endpoint-secret-store.js";
import { appSettingsChannels, customModelEndpointSchema } from "../src/shared/app-settings.js";
import { defaultVoicePreferences, foundryDictationModel } from "../src/shared/voice.js";
import { makeTestDirectory } from "./helpers.js";

function createFakeSafeStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => Buffer.from(`enc:${Buffer.from(plainText, "utf8").toString("hex")}`, "utf8"),
    decryptString: (encrypted: Buffer) => {
      const text = encrypted.toString("utf8");
      if (!text.startsWith("enc:")) throw new Error("Invalid encrypted payload");
      return Buffer.from(text.slice(4), "hex").toString("utf8");
    },
  };
}

async function fixture() {
  const { path: directory } = await makeTestDirectory(undefined, 'app-settings-');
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
      await assert.rejects(store.getSpeechConfiguration(), new RegExp(appSettingsReadErrorMessage));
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

test("Narration settings persist identifiers without credentials", async () => {
  const directory = await fixture();
  try {
    const store = new AppSettingsStore(directory);
    const saved = {
      resourceId: "/subscriptions/sub/resourceGroups/group/providers/Microsoft.CognitiveServices/accounts/speech",
      region: "westus",
      voice: "en-US-JennyNeural",
      account: "author@example.com",
      tenantId: "tenant",
      principalId: "principal",
      subscriptionId: "sub",
      revision: "a".repeat(64),
    };
    await store.setSpeechConfiguration(saved);
    const raw = JSON.parse(await readFile(path.join(directory, "app-settings.json"), "utf8"));
    assert.deepEqual(raw.narration, saved);
    assert.equal("token" in raw.narration, false);
    assert.deepEqual(await new AppSettingsStore(directory).getSpeechConfiguration(), saved);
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

test("custom model endpoint schema enforces base modelId, token limits, unique IDs, and API key auth", () => {
  const validModel = {
    id: "gpt-4o-custom",
    deployment: "gpt-4o-deploy",
    label: "GPT-4o Custom",
    modelId: "gpt-4o",
    capabilities: {
      structuredOutput: true,
      toolCalling: true,
      vision: { enabled: true, supportedMediaTypes: ["image/png"], maxPromptImages: 4, maxPromptImageSize: 1024_000 },
      reasoningEfforts: [],
    },
    limits: {
      maxPromptTokens: 64_000,
      maxContextWindowTokens: 128_000,
      maxOutputTokens: 16_384,
    },
  };

  assert.equal(
    customModelEndpointSchema.safeParse({
      id: "foundry-east",
      name: "Foundry East",
      type: "openai",
      wireApi: "responses",
      baseUrl: "https://contoso.services.ai.azure.com/openai/v1",
      auth: "apiKey",
      models: [validModel],
    }).success,
    true,
  );

  // Missing base modelId when structuredOutput / toolCalling / reasoningEfforts enabled
  assert.equal(
    customModelEndpointSchema.safeParse({
      id: "foundry-east",
      name: "Foundry East",
      type: "openai",
      baseUrl: "https://contoso.services.ai.azure.com/openai/v1",
      auth: "apiKey",
      models: [{ ...validModel, modelId: undefined }],
    }).success,
    false,
  );

  // Prompt or output limits exceeding context limit
  assert.equal(
    customModelEndpointSchema.safeParse({
      id: "foundry-east",
      name: "Foundry East",
      type: "openai",
      baseUrl: "https://contoso.services.ai.azure.com/openai/v1",
      auth: "apiKey",
      models: [{ ...validModel, limits: { maxPromptTokens: 200_000, maxContextWindowTokens: 128_000, maxOutputTokens: 1000 } }],
    }).success,
    false,
  );

  // Slash in endpoint or model ID rejected
  assert.equal(
    customModelEndpointSchema.safeParse({
      id: "bad/id",
      name: "Bad",
      type: "openai",
      baseUrl: "https://api.openai.com/v1",
      auth: "apiKey",
      models: [validModel],
    }).success,
    false,
  );

  // Custom endpoints accept only API key authentication.
  assert.equal(
    customModelEndpointSchema.safeParse({
      id: "anth",
      name: "Anthropic",
      type: "anthropic",
      baseUrl: "https://api.anthropic.com",
      auth: "entra",
      models: [validModel],
    }).success,
    false,
  );
});

test("custom endpoints keep metadata and keys separate, keep key on label edit, clear key on destination change or removal, and return secret-free IPC replies", async () => {
  const directory = await fixture();
  try {
    const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
    const ipc = {
      handle: (name: string, fn: (...args: any[]) => Promise<unknown>) => { handlers.set(name, fn); },
      removeHandler: (name: string) => { handlers.delete(name); },
    };
    const store = new AppSettingsStore(directory);
    const secretStore = new ModelEndpointSecretStore(directory, async () => createFakeSafeStorage(true));
    const unregister = registerAppSettingsIpc(
      ipc,
      event => {
        if (!(event as unknown as { trusted: boolean }).trusted) throw new Error("untrusted");
      },
      store,
      () => true,
      () => true,
      undefined,
      () => false,
      undefined,
      { secretStore },
    );

    const secretA = "sk-secret-value-alpha-12345";
    const secretB = "sk-secret-value-bravo-67890";
    const trusted = { trusted: true };

    const endpointA = {
      id: "foundry-a",
      name: "Foundry A",
      type: "openai" as const,
      wireApi: "responses" as const,
      baseUrl: "https://contoso-a.services.ai.azure.com/openai/v1/",
      auth: "apiKey" as const,
      models: [{
        id: "m1",
        deployment: "gpt-deploy-1",
        label: "Model One",
        modelId: "gpt-4o",
        capabilities: { structuredOutput: true, toolCalling: true, vision: { enabled: false }, reasoningEfforts: [] },
        limits: { maxPromptTokens: 32000, maxContextWindowTokens: 64000, maxOutputTokens: 4096 },
      }],
    };
    const endpointB = {
      ...endpointA,
      id: "foundry-b",
      name: "Foundry B",
      baseUrl: "https://contoso-b.cognitiveservices.azure.com/openai/v1",
      auth: "apiKey" as const,
    };

    const save = handlers.get(appSettingsChannels.saveCustomModelEndpoint)!;
    const list = handlers.get(appSettingsChannels.listCustomModelEndpoints)!;
    const keyStatus = handlers.get(appSettingsChannels.getCustomModelEndpointKeyStatus)!;
    const remove = handlers.get(appSettingsChannels.removeCustomModelEndpoint)!;

    const savedA = await save(trusted, { endpoint: endpointA, apiKey: secretA });
    const savedB = await save(trusted, { endpoint: endpointB });
    assert.equal(JSON.stringify(savedA).includes(secretA), false);
    assert.equal(JSON.stringify(savedB).includes(secretB), false);

    // Check disk files never contain plaintext key
    const settingsText = await readFile(path.join(directory, "app-settings.json"), "utf8");
    const keysText = await readFile(path.join(directory, "model-endpoint-keys.json"), "utf8");
    assert.equal(settingsText.includes(secretA), false);
    assert.equal(keysText.includes(secretA), false);
    assert.equal(settingsText.includes("https://contoso-a.services.ai.azure.com/openai/v1"), true);

    const listed = await list(trusted) as Array<{ endpoint: unknown; keyStatus: { configured: boolean } }>;
    assert.equal(listed.length, 2);
    assert.equal(listed[0]!.keyStatus.configured, true);
    assert.equal(listed[1]!.keyStatus.configured, false);
    assert.equal(JSON.stringify(listed).includes(secretA), false);

    // Label edit preserves key
    await save(trusted, { endpoint: { ...await store.getCustomModelEndpoint(endpointA.id), name: "Foundry A Renamed" } });
    assert.deepEqual(await keyStatus(trusted, { endpointId: "foundry-a" }), {
      configured: true,
      available: true,
      error: null,
    });

    const original = (await store.getCustomModelEndpoint("foundry-a"))!;
    assert.equal((await readCredentials(secretStore, original)).apiKey, secretA);
    assert.equal(await secretStore.getKey(endpointSecretKeyId("foundry-a")), null);

    // Destination change deletes old key
    const changed = { ...original, baseUrl: "https://contoso-other.services.ai.azure.com/openai/v1" };
    await assert.rejects(save(trusted, { endpoint: changed }), /Replace or clear/);
    await save(trusted, { endpoint: changed, keyAction: "clear" });
    assert.deepEqual(await keyStatus(trusted, { endpointId: "foundry-a" }), {
      configured: false,
      available: true,
      error: null,
    });
    assert.equal(await secretStore.getKey(credentialSlot(original)), null);

    // Re-save key, then remove endpoint -> key deleted
    await save(trusted, { endpoint: await store.getCustomModelEndpoint(endpointA.id), apiKey: secretB });
    const replaced = (await store.getCustomModelEndpoint("foundry-a"))!;
    assert.equal((await readCredentials(secretStore, replaced)).apiKey, secretB);
    await remove(trusted, { endpointId: "foundry-a" });
    assert.equal(await secretStore.getKey(credentialSlot(replaced)), null);

    unregister();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("custom headers reject duplicate, unsafe and oversized fields", () => {
  for (const raw of [
    '{"A":"a","A":"b"}', '{"A":"a","\\u0061":"b"}', '{"Cookie":"x"}', '{"X-Forwarded-Host":"x"}',
    '{"host":"x"}', '{"a":"x\\r\\ny"}', '{"Authorization":"x"}', '{"API-Key":"x"}', '{"Content-Length":"1"}',
    '{"X bad":"x"}', '{"X":1}', '{"Proxy-Authorization":"x"}', '{"Sec-X":"x"}', '{"Connection":"x"}',
    JSON.stringify({ ["a".repeat(65)]: "x" }), JSON.stringify({ valid: "x".repeat(4097) }),
    JSON.stringify(Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`x-${i}`, "a"]))),
    JSON.stringify(Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`x-${i}`, "a".repeat(4096)]))),
  ]) assert.throws(() => parseCustomHeaders(raw), /custom headers/);
  assert.equal(parseCustomHeaders('{"X-Project":"a:b"}')["x-project"], "a:b");
});

test("unbound keys require re-entry and draft tests cannot borrow credentials across bindings", async () => {
  const directory = await fixture();
  try {
    const settings = new AppSettingsStore(directory);
    let writable = true;
    let readable = true;
    const secrets = new ModelEndpointSecretStore(directory, async () => createFakeSafeStorage(readable),
      async (from, to) => {
        if (!writable) throw new Error("fixture storage failure");
        await rename(from, to);
      });
    const endpoint = customModelEndpointSchema.parse({
      id: "stable", name: "Example", type: "azure", baseUrl: "https://demo.openai.azure.com/legacy",
      auth: "apiKey", models: [{
        id: "m", label: "M", deployment: "prod",
        capabilities: { structuredOutput: false, toolCalling: false, vision: { enabled: false }, reasoningEfforts: [] },
        limits: { maxPromptTokens: 100, maxContextWindowTokens: 500, maxOutputTokens: 100 },
      }],
    });
    await settings.saveCustomModelEndpoint(endpoint);
    await settings.setModelDefault("chat", "stable/m");
    await secrets.setKey(endpointSecretKeyId(endpoint.id), "legacy-other-destination");
    const handlers = new Map<string, (...args: any[]) => Promise<any>>();
    const hits: Array<{ path: string; headers?: Record<string, string> }> = [];
    registerAppSettingsIpc({
      handle: (name, fn) => { handlers.set(name, fn); }, removeHandler: name => { handlers.delete(name); },
    }, () => undefined, settings, () => true, () => true, undefined, undefined, undefined, {
      secretStore: secrets,
      pinnedFetch: async (path, options) => {
        hits.push({ path, ...options?.headers ? { headers: options.headers } : {} });
        return { status: 200, headers: {}, selectedAddress: "192.0.2.1",
          bodyText: JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "OK" } }] }) };
      },
    });
    const save = handlers.get(appSettingsChannels.saveCustomModelEndpoint)!;
    const probe = handlers.get(appSettingsChannels.testCustomModelEndpointModel)!;
    const selection = { endpointId: endpoint.id, modelId: "m" };
    assert.deepEqual(await probe({}, selection), {
      ok: false, code: "key_required", message: "Enter the API key again and save this connection.", field: "key",
    });
    assert.equal(hits.length, 0);
    const draft = { keyAction: "replace", customHeadersAction: "replace", customHeaders: '{"X-Project":"fixture-value"}' };
    assert.equal((await probe({}, { ...selection, endpoint, ...draft, draftKey: "new-key" })).ok, true);
    const saved = await save({}, { endpoint, ...draft, apiKey: "new-key" });
    assert.deepEqual(saved.readyModelIds, ["m"]);
    assert.equal(await secrets.getKey(endpointSecretKeyId(endpoint.id)), null);
    assert.equal((await probe({}, selection)).ready, true);
    assert.equal(hits[1]?.path, "https://demo.openai.azure.com/legacy/chat/completions");
    assert.equal(hits[1]?.headers?.["api-key"], "new-key");
    assert.equal(hits[1]?.headers?.["x-project"], "fixture-value");
    assert.doesNotMatch(JSON.stringify(saved) + await readFile(path.join(directory, "app-settings.json"), "utf8"),
      /new-key|fixture-value|legacy-other-destination/);
    for (const edit of [
      { baseUrl: `${endpoint.baseUrl}/other` }, { type: "openai" }, { auth: "none" },
      { wireApi: "responses" }, { role: "decision" }, { baseUrl: "https://other.openai.azure.com" },
    ]) {
      const result = await probe({}, { ...selection, endpoint: { ...saved.endpoint, ...edit }, keyAction: "keep" });
      assert.equal(result.ok, false);
    }
    assert.equal(hits.length, 2);
    readable = false;
    assert.equal((await probe({}, selection)).code, "store_unavailable");
    assert.equal(hits.length, 2);
    readable = true;
    writable = false;
    await assert.rejects(save({}, { endpoint: saved.endpoint, apiKey: "replacement" }), /storage/i);
    await assert.rejects(handlers.get(appSettingsChannels.removeCustomModelEndpoint)!({}, { endpointId: endpoint.id }), /storage/i);
    const restarted = new AppSettingsStore(directory);
    assert.equal((await restarted.getModelDefaults()).defaults.chat, "stable/m");
    const current = (await restarted.getCustomModelEndpoint(endpoint.id))!;
    assert.equal(current.credentialRevision, saved.endpoint.credentialRevision);
    assert.equal((await readCredentials(secrets, current)).apiKey, "new-key");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Browser selections persist independently, and a late Test cannot approve an edited connection", async () => {
  const directory = await fixture();
  try {
    const settings = new AppSettingsStore(directory);
    const handlers = new Map<string, (...args: any[]) => Promise<any>>();
    let finish!: () => void;
    let started!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const requested = new Promise<void>(resolve => { started = resolve; });
    let url = "";
    registerAppSettingsIpc({
      handle: (name, fn) => { handlers.set(name, fn); }, removeHandler: name => { handlers.delete(name); },
    }, () => undefined, settings, () => false, () => false, undefined, undefined, undefined, {
      pinnedFetch: async target => {
        url = target;
        started();
        await pending;
        return { status: 200, selectedAddress: "192.0.2.1", headers: {}, bodyText: JSON.stringify({
          status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: '{"ready":{"yes":1,"no":0}}' }] }],
        }) };
      },
    });

    const endpoint = customModelEndpointSchema.parse({
      id: "browser-id", role: "decision", type: "azure", auth: "none", name: "Browser",
      baseUrl: "https://demo.openai.azure.com", models: [{
        id: "rank", label: "Rank", deployment: "first",
        capabilities: { structuredOutput: false, toolCalling: false, vision: { enabled: false }, reasoningEfforts: [] },
        limits: { maxPromptTokens: 100, maxContextWindowTokens: 200, maxOutputTokens: 100 },
      }],
    });
    const save = handlers.get(appSettingsChannels.saveCustomModelEndpoint)!;
    const probe = handlers.get(appSettingsChannels.testCustomModelEndpointModel)!;
    const select = handlers.get(appSettingsChannels.setModelDefault)!;
    const saved = (await save({}, { endpoint })).endpoint;
    await settings.setModelDefault("chat", "copilot-choice");
    await select({}, { role: "browser", modelId: "browser-id/rank" });
    const testPayload = { endpointId: endpoint.id, modelId: "rank" };
    const late = probe({}, testPayload);
    await requested;
    assert.equal(url, "https://demo.openai.azure.com/openai/v1/responses");
    const stale = { ...structuredClone(saved), name: "Older edit" };
    saved.models[0].deployment = "second";
    saved.readyModelIds = ["rank"];
    const updated = (await save({}, { endpoint: saved })).endpoint;
    assert.equal(updated.credentialRevision, stale.credentialRevision);
    assert.notEqual(updated.configRevision, stale.configRevision);
    await assert.rejects(save({}, { endpoint: stale }), /saved connection changed/);
    assert.equal((await probe({}, { ...testPayload, endpoint: stale })).code, "endpoint_invalid");
    assert.equal((await settings.getCustomModelEndpoint(endpoint.id))?.models[0]?.deployment, "second");
    finish();
    assert.equal((await late).ok, false);
    assert.deepEqual((await settings.getCustomModelEndpoint(endpoint.id))?.readyModelIds, []);
    assert.equal((await probe({}, testPayload)).ready, true);
    const restarted = new AppSettingsStore(directory);
    assert.deepEqual((await restarted.getCustomModelEndpoint(endpoint.id))?.readyModelIds, ["rank"]);
    assert.deepEqual((await restarted.getModelDefaults()).defaults, { chat: "copilot-choice", browser: "browser-id/rank" });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("Decision-1 rechecks saved state after a provider response so a late test cannot overwrite a newer connection", async () => {
  const directory = await fixture();
  try {
    const settings = new AppSettingsStore(directory);
    const handlers = new Map<string, (...args: any[]) => Promise<any>>();
    const secrets = new ModelEndpointSecretStore(directory, async () => createFakeSafeStorage(true));
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const requested = new Promise<void>(resolve => { started = resolve; });
    registerAppSettingsIpc({
      handle: (name, handler) => { handlers.set(name, handler); }, removeHandler: name => { handlers.delete(name); },
    }, () => undefined, settings, () => true, () => true, undefined, undefined, undefined, {
      secretStore: secrets,
      decisionTestClient: { testConnection: async () => {
        started();
        await gate;
        return { ok: true, code: "ok", message: "Decision connection works." };
      } },
    });
    const save = handlers.get(appSettingsChannels.saveDecisionConnection)!;
    const probe = handlers.get(appSettingsChannels.testDecisionConnection)!;
    const connection = { endpoint: "https://contoso.services.ai.azure.com", deployment: "first", auth: "apiKey" as const };
    const saved = await save({}, { connection, apiKey: "fixture" });
    const pending = probe({}, {});
    await requested;
    await save({}, { connection: { ...saved.connection, deployment: "second" } });
    release();
    assert.deepEqual(await pending, { ok: false, code: "endpoint_invalid", message: "Settings changed. Test again." });
    const current = (await settings.getDecisionConnection()).connection;
    assert.equal(current?.deployment, "second");
    assert.equal(current?.ready, false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("Decision-1 distinguishes a first missing key from unavailable storage and raw provider failures", async () => {
  const directory = await fixture();
  try {
    const settings = new AppSettingsStore(directory);
    const handlers = new Map<string, (...args: any[]) => Promise<any>>();
    let storage = true;
    let providerCalls = 0;
    let failProvider = false;
    const secrets = new ModelEndpointSecretStore(directory, async () => createFakeSafeStorage(storage));
    registerAppSettingsIpc({
      handle: (name, handler) => { handlers.set(name, handler); }, removeHandler: name => { handlers.delete(name); },
    }, () => undefined, settings, () => true, () => true, undefined, undefined, undefined, {
      secretStore: secrets,
      decisionTestClient: {
        testConnection: async () => {
          providerCalls++;
          if (failProvider) throw new Error("provider echo fixture-secret");
          return { ok: true, code: "ok", message: "Decision connection works." };
        },
      },
    });
    const connection = { endpoint: "https://contoso.services.ai.azure.com", deployment: "Decision-1", auth: "apiKey" as const };
    const probe = handlers.get(appSettingsChannels.testDecisionConnection)!;
    assert.deepEqual(await probe({}, { connection }), {
      ok: false, code: "key_required", message: "Enter an API key to test this connection.", field: "key",
    });
    assert.equal(providerCalls, 0);
    await settings.saveDecisionConnection(connection);
    storage = false;
    assert.deepEqual(await probe({}, {}), {
      ok: false, code: "store_unavailable", message: "Protected credential storage is unavailable on this device.",
    });
    await settings.removeDecisionConnection();
    storage = false;
    assert.equal((await probe({}, { connection, draftKey: "fixture" })).code, "ok");
    failProvider = true;
    assert.deepEqual(await probe({}, { connection, draftKey: "fixture" }), {
      ok: false, code: "provider_unavailable", message: "The connection could not be tested. Try again.",
    });
    storage = true;
    await handlers.get(appSettingsChannels.saveDecisionConnection)!({}, { connection, apiKey: "fixture" });
    storage = false;
    assert.deepEqual(await probe({}, {}), {
      ok: false, code: "store_unavailable", message: "Protected credential storage is unavailable on this device.",
    });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("settings migrate custom endpoint sign-in auth to API key auth without losing endpoint data", async () => {
  const directory = await fixture();
  try {
    const endpoint = {
      id: "migrated-endpoint",
      name: "Preserved endpoint",
      type: "openai",
      baseUrl: "https://contoso.services.ai.azure.com/openai/v1",
      auth: "entra",
      models: [{
        id: "model",
        deployment: "deployment",
        label: "Preserved model",
        capabilities: {
          structuredOutput: false,
          toolCalling: false,
          vision: { enabled: false },
          reasoningEfforts: [],
        },
        limits: {
          maxPromptTokens: 1000,
          maxContextWindowTokens: 2000,
          maxOutputTokens: 1000,
        },
      }],
    };
    await writeFile(
      path.join(directory, "app-settings.json"),
      JSON.stringify({ schemaVersion: 2, customModelEndpoints: [endpoint] }),
    );
    const store = new AppSettingsStore(directory);
    assert.deepEqual(await store.getCustomModelEndpoints(), [{
      ...endpoint,
      auth: "apiKey",
    }]);
    const persisted = JSON.parse(await readFile(
      path.join(directory, "app-settings.json"),
      "utf8",
    ));
    assert.equal(persisted.customModelEndpoints[0].auth, "apiKey");
    assert.equal(persisted.customModelEndpoints[0].models[0].label, "Preserved model");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("settings migrate the saved Browser driver into the Browser role default", async () => {
  const directory = await fixture();
  try {
    await writeFile(
      path.join(directory, "app-settings.json"),
      JSON.stringify({ schemaVersion: 2, packBrowserDriver: "decision-1" }),
    );
    const store = new AppSettingsStore(directory);
    assert.deepEqual((await store.getModelDefaults()).defaults, {
      browser: "decision-1",
    });
    const persisted = JSON.parse(await readFile(
      path.join(directory, "app-settings.json"),
      "utf8",
    ));
    assert.equal(persisted.modelDefaults.browser, "decision-1");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Decision-1 connection record, packBrowserDriver, and unavailable safeStorage behave safely", async () => {
  const directory = await fixture();
  try {
    const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
    const ipc = {
      handle: (name: string, fn: (...args: any[]) => Promise<unknown>) => { handlers.set(name, fn); },
      removeHandler: (name: string) => { handlers.delete(name); },
    };
    const store = new AppSettingsStore(directory);
    const unavailableSecretStore = new ModelEndpointSecretStore(directory, async () => createFakeSafeStorage(false));
    const unregister = registerAppSettingsIpc(
      ipc,
      () => undefined,
      store,
      () => true,
      () => true,
      undefined,
      () => false,
      undefined,
      { secretStore: unavailableSecretStore },
    );

    const saveDecision = handlers.get(appSettingsChannels.saveDecisionConnection)!;
    const getDecision = handlers.get(appSettingsChannels.getDecisionConnection)!;
    const removeDecision = handlers.get(appSettingsChannels.removeDecisionConnection)!;
    const getDriver = handlers.get(appSettingsChannels.getPackBrowserDriver)!;
    const setDriver = handlers.get(appSettingsChannels.setPackBrowserDriver)!;

    assert.deepEqual(await getDriver({}), { driver: "standard", storageError: null });
    assert.deepEqual(await setDriver({}, "decision-1"), { driver: "decision-1", storageError: null });
    assert.deepEqual(await getDriver({}), { driver: "decision-1", storageError: null });

    await assert.rejects(
      saveDecision({}, {
        connection: {
          endpoint: "https://contoso.services.ai.azure.com",
          deployment: "Microsoft-Decision-1.1",
          auth: "apiKey",
        },
        apiKey: "decision-secret",
      }),
    );

    // Without apiKey, metadata saves and keyStatus reports unavailable
    const saved = await saveDecision({}, {
      connection: {
        endpoint: "https://contoso.services.ai.azure.com",
        deployment: "Microsoft-Decision-1.1",
        auth: "apiKey",
      },
    }) as { connection: { endpoint: string }; keyStatus: { configured: boolean; available: boolean } };
    assert.equal(saved.connection.endpoint, "https://contoso.services.ai.azure.com/providers/microsoft/v1/systemone");
    assert.equal(saved.keyStatus.configured, false);
    assert.equal(saved.keyStatus.available, false);

    const state = await getDecision({}) as { connection: { deployment: string } | null };
    assert.equal(state.connection?.deployment, "Microsoft-Decision-1.1");

    await removeDecision({});
    assert.equal((await getDecision({}) as { connection: unknown }).connection, null);
    assert.equal(await unavailableSecretStore.getKey(DECISION_SECRET_KEY_ID), null);

    unregister();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("registerAppSettingsIpc invokes onDecisionConfigChanged when Decision settings, browser model default, or driver change", async () => {
  const directory = await fixture();
  try {
    const store = new AppSettingsStore(directory);
    const keys = new Map<string, string>();
    const invalidationsAtDelete: number[] = [];
    let failDelete = false;
    const secretStore = {
      isAvailable: () => true,
      getKeyStatus: async (id: string) => ({ configured: keys.has(id), available: true, error: null }),
      getKey: async (id: string) => keys.get(id) ?? null,
      setKey: async (id: string, value: string) => { keys.set(id, value); },
      removeKey: async (id: string) => {
        invalidationsAtDelete.push(invalidations);
        if (failDelete) throw new Error("Storage unavailable.");
        keys.delete(id);
      },
    } as unknown as ModelEndpointSecretStore;

    const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
    let invalidations = 0;
    const unregister = registerAppSettingsIpc(
      {
        handle: (channel: string, handler: (...args: any[]) => Promise<unknown>) => {
          handlers.set(channel, handler);
        },
        removeHandler: (channel: string) => { handlers.delete(channel); },
      },
      () => undefined,
      store,
      () => true,
      () => true,
      undefined,
      () => false,
      undefined,
      { secretStore, onDecisionConfigChanged: () => { invalidations += 1; } },
    );

    await handlers.get(appSettingsChannels.setModelDefault)!({}, { role: "chat", modelId: "gpt-5" });
    assert.equal(invalidations, 0);

    await handlers.get(appSettingsChannels.setModelDefault)!({}, { role: "browser", modelId: "decision-1" });
    assert.equal(invalidations, 1);

    await handlers.get(appSettingsChannels.setPackBrowserDriver)!({}, "decision-1");
    assert.equal(invalidations, 2);

    await handlers.get(appSettingsChannels.saveDecisionConnection)!({}, {
      connection: {
        endpoint: "https://contoso.services.ai.azure.com",
        deployment: "Microsoft-Decision-1.1",
        auth: "apiKey",
      },
      apiKey: "secret-1",
    });
    assert.equal(invalidations, 3);

    await handlers.get(appSettingsChannels.setDecisionConnectionKey)!({}, { apiKey: "secret-2" });
    assert.equal(invalidations, 4);
    assert.deepEqual(invalidationsAtDelete, [4]);

    await handlers.get(appSettingsChannels.removeDecisionConnectionKey)!({});
    assert.equal(invalidations, 5);

    await handlers.get(appSettingsChannels.removeDecisionConnection)!({});
    assert.equal(invalidations, 6);

    await handlers.get(appSettingsChannels.saveDecisionConnection)!({}, {
      connection: { endpoint: "https://contoso.services.ai.azure.com", deployment: "original", auth: "apiKey" },
      apiKey: "fixture",
    });
    const original = (await store.getDecisionConnection()).connection!;
    failDelete = true;
    await assert.rejects(handlers.get(appSettingsChannels.removeDecisionConnection)!({}), /storage/i);
    assert.equal(invalidationsAtDelete.at(-1), 8);
    assert.equal(invalidations, 9);
    assert.deepEqual((await store.getDecisionConnection()).connection, original);
    assert.equal((await readCredentials(secretStore, original)).apiKey, "fixture");

    unregister();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

