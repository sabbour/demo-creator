import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdir, readFile, readdir, rename, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { AppSettingsStore, appSettingsMigrationWarningMessage, appSettingsReadErrorMessage } from "../src/main/app-settings-store.js";
import { ProjectSettingsStore } from "../src/main/project-settings-store.js";
import { VideoToolsStore } from "../src/main/video-tools-store.js";
import { makeTestDirectory } from "./helpers.js";

const video = { schemaVersion: 2, mode: "automatic", configuredPath: null, discoveredPath: null, files: [] };
const choice = { modelId: "model", reasoningEffort: "high" };
const project = { schemaVersion: 1, autoEnrichResources: false };

function projectKey(file: string): string {
  const resolved = path.normalize(path.resolve(file));
  return createHash("sha256").update(process.platform === "win32" ? resolved.toLowerCase() : resolved).digest("hex");
}

test("v1 upgrade preserves the model, legacy video and each project without changing legacy bytes", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    const projectA = path.join(directory.path, "a", "demo.yaml");
    const projectB = path.join(directory.path, "b", "demo.yaml");
    const keyA = projectKey(projectA), keyB = projectKey(projectB);
    await mkdir(path.join(user, "project-settings"), { recursive: true });
    const oldVideo = JSON.stringify(video);
    const oldA = JSON.stringify(project), oldB = JSON.stringify({ ...project, autoEnrichResources: true });
    await writeFile(path.join(user, "app-settings.json"), JSON.stringify({ schemaVersion: 1, copilot: choice }));
    await writeFile(path.join(user, "video-tools.json"), oldVideo);
    await writeFile(path.join(user, "project-settings", `${keyA}.json`), oldA);
    await writeFile(path.join(user, "project-settings", `${keyB}.json`), oldB);

    const settings = new AppSettingsStore(user);
    const projects = new ProjectSettingsStore(user, {}, settings);
    const tools = new VideoToolsStore(user, undefined, undefined, settings);
    const [model, a, b, toolStatus] = await Promise.all([
      settings.getChatModelPreference(), projects.load(projectA), projects.load(projectB), tools.status()
    ]);
    assert.deepEqual(model, { preference: choice, storageError: null, migrationWarning: null });
    assert.equal(a.autoEnrichResources, false);
    assert.equal(b.autoEnrichResources, true);
    assert.equal(toolStatus.mode, "automatic");
    const output = JSON.parse(await readFile(path.join(user, "app-settings.json"), "utf8"));
    assert.deepEqual(output, { schemaVersion: 2, copilot: choice, videoTools: video, projects: { [keyA]: project, [keyB]: { ...project, autoEnrichResources: true } } });
    assert.equal(await readFile(path.join(user, "video-tools.json"), "utf8"), oldVideo);
    assert.equal(await readFile(path.join(user, "project-settings", `${keyA}.json`), "utf8"), oldA);
    assert.equal(await readFile(path.join(user, "project-settings", `${keyB}.json`), "utf8"), oldB);
  } finally { await directory.cleanup(); }
});

test("version 2 never reimports cleared settings, and concurrent owners preserve each section", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    const file = path.join(directory.path, "project", "demo.yaml");
    await mkdir(path.join(user, "project-settings"), { recursive: true });
    await writeFile(path.join(user, "video-tools.json"), JSON.stringify(video));
    await writeFile(path.join(user, "project-settings", `${projectKey(file)}.json`), JSON.stringify(project));
    await writeFile(path.join(user, "app-settings.json"), '{"schemaVersion":2}');
    const settings = new AppSettingsStore(user);
    assert.equal((await new ProjectSettingsStore(user, {}, settings).load(file)).status, "default");
    assert.equal((await new VideoToolsStore(user, undefined, undefined, settings).status()).state, "not-set-up");
    await Promise.all([
      settings.setChatModelPreference(choice),
      settings.setVideoTools(video),
      settings.setProjectSetting(projectKey(file), project)
    ]);
    await settings.setVideoTools(undefined);
    const output = JSON.parse(await readFile(path.join(user, "app-settings.json"), "utf8"));
    assert.deepEqual(output, { schemaVersion: 2, copilot: choice, projects: { [projectKey(file)]: project } });
    assert.equal(await new AppSettingsStore(user).getVideoTools(), undefined);
    assert.equal(await readFile(path.join(user, "video-tools.json"), "utf8"), JSON.stringify(video));
  } finally { await directory.cleanup(); }
});

test("failed migration keeps values in memory, warns, retries, and preserves the old file", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    await mkdir(user, { recursive: true });
    const original = JSON.stringify({ schemaVersion: 1, copilot: choice });
    await writeFile(path.join(user, "app-settings.json"), original);
    await writeFile(path.join(user, "video-tools.json"), JSON.stringify(video));
    let fail = true;
    const settings = new AppSettingsStore(user, async (from, to) => {
      if (fail) throw new Error("Injected rename failure.");
      await rename(from, to);
    });
    assert.deepEqual(await settings.getChatModelPreference(),
      { preference: choice, storageError: null, migrationWarning: appSettingsMigrationWarningMessage });
    assert.deepEqual(await settings.getVideoTools(), video);
    assert.equal(await readFile(path.join(user, "app-settings.json"), "utf8"), original);
    await assert.rejects(settings.setChatModelPreference({ modelId: "other", reasoningEffort: "" }));
    assert.equal((await settings.getChatModelPreference()).migrationWarning, appSettingsMigrationWarningMessage);
    assert.equal(await readFile(path.join(user, "app-settings.json"), "utf8"), original);
    assert.equal((await readdir(user)).some(name => name.endsWith(".tmp")), false);
    fail = false;
    await settings.setChatModelPreference({ modelId: "other", reasoningEffort: "" });
    assert.equal((await settings.getChatModelPreference()).migrationWarning, null);
    assert.deepEqual(JSON.parse(await readFile(path.join(user, "app-settings.json"), "utf8")),
      { schemaVersion: 2, copilot: { modelId: "other", reasoningEffort: "" }, videoTools: video });
  } finally { await directory.cleanup(); }
});

test("a transient project directory read error blocks migration and the same store retries", async t => {
  const directory = await makeTestDirectory();
  const originalReaddir = fs.promises.readdir;
  try {
    const user = path.join(directory.path, "user");
    const projectDirectory = path.join(user, "project-settings");
    const file = path.join(directory.path, "project", "demo.yaml");
    const settingsFile = path.join(user, "app-settings.json");
    const legacy = JSON.stringify(project);
    const original = JSON.stringify({ schemaVersion: 1, copilot: choice });
    await mkdir(projectDirectory, { recursive: true });
    await writeFile(settingsFile, original);
    await writeFile(path.join(projectDirectory, `${projectKey(file)}.json`), legacy);
    let fail = true;
    t.mock.method(fs.promises, "readdir", (async (...args: Parameters<typeof originalReaddir>) => {
      if (fail && args[0] === projectDirectory) throw Object.assign(new Error("Access denied"), { code: "EACCES" });
      return originalReaddir(...args);
    }) as typeof originalReaddir);
    syncBuiltinESMExports();

    const settings = new AppSettingsStore(user);
    const projects = new ProjectSettingsStore(user, {}, settings);
    assert.equal((await projects.load(file)).status, "error");
    assert.equal((await settings.getChatModelPreference()).storageError, appSettingsReadErrorMessage);
    await assert.rejects(settings.setChatModelPreference(choice), { message: appSettingsReadErrorMessage });
    assert.equal(await readFile(settingsFile, "utf8"), original);
    assert.equal(await readFile(path.join(projectDirectory, `${projectKey(file)}.json`), "utf8"), legacy);
    fail = false;
    assert.equal((await projects.retry(file)).autoEnrichResources, false);
    assert.deepEqual(JSON.parse(await readFile(settingsFile, "utf8")),
      { schemaVersion: 2, copilot: choice, projects: { [projectKey(file)]: project } });
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await directory.cleanup();
  }
});

for (const kind of ["video", "project"] as const) {
  test(`a transient legacy ${kind} file read error leaves migration incomplete`, async t => {
    const directory = await makeTestDirectory();
    const originalReadFile = fs.promises.readFile;
    try {
      const user = path.join(directory.path, "user");
      const file = path.join(directory.path, "project", "demo.yaml");
      const legacyFile = kind === "video" ? path.join(user, "video-tools.json")
        : path.join(user, "project-settings", `${projectKey(file)}.json`);
      const legacy = JSON.stringify(kind === "video" ? video : project);
      await mkdir(path.dirname(legacyFile), { recursive: true });
      await writeFile(legacyFile, legacy);
      let fail = true;
      t.mock.method(fs.promises, "readFile", (async (...args: Parameters<typeof originalReadFile>) => {
        if (fail && args[0] === legacyFile) throw Object.assign(new Error("Read failed"), { code: "EIO" });
        return originalReadFile(...args);
      }) as typeof originalReadFile);
      syncBuiltinESMExports();
      const settings = new AppSettingsStore(user);
      assert.equal((await settings.getChatModelPreference()).storageError, appSettingsReadErrorMessage);
      await assert.rejects(settings.setVideoTools(undefined), { message: appSettingsReadErrorMessage });
      await assert.rejects(readFile(path.join(user, "app-settings.json")), { code: "ENOENT" });
      fail = false;
      assert.equal((await settings.getChatModelPreference()).storageError, null);
      const output = JSON.parse(await readFile(path.join(user, "app-settings.json"), "utf8"));
      assert.deepEqual(kind === "video" ? output.videoTools : output.projects[projectKey(file)],
        kind === "video" ? video : project);
      assert.equal(await readFile(legacyFile, "utf8"), legacy);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await directory.cleanup();
    }
  });
}

for (const kind of ["video", "project"] as const) {
  test(`newer legacy ${kind} settings block migration without losing data and allow retry`, async () => {
    const directory = await makeTestDirectory();
    try {
      const user = path.join(directory.path, "user");
      const file = path.join(directory.path, "project", "demo.yaml");
      const legacyFile = kind === "video" ? path.join(user, "video-tools.json")
        : path.join(user, "project-settings", `${projectKey(file)}.json`);
      const original = JSON.stringify({ schemaVersion: 1, copilot: choice });
      const future = JSON.stringify(kind === "video"
        ? { schemaVersion: 3, mode: "future", custom: "retain" }
        : { schemaVersion: 2, autoEnrichResources: false, custom: "retain" });
      await mkdir(path.dirname(legacyFile), { recursive: true });
      await writeFile(path.join(user, "app-settings.json"), original);
      await writeFile(legacyFile, future);
      const settings = new AppSettingsStore(user);
      assert.equal((await settings.getChatModelPreference()).storageError, appSettingsReadErrorMessage);
      await assert.rejects(settings.setVideoTools(undefined), { message: appSettingsReadErrorMessage });
      assert.equal(await readFile(path.join(user, "app-settings.json"), "utf8"), original);
      assert.equal(await readFile(legacyFile, "utf8"), future);
      await writeFile(legacyFile, JSON.stringify(kind === "video" ? video : project));
      assert.equal((await settings.getChatModelPreference()).storageError, null);
      const output = JSON.parse(await readFile(path.join(user, "app-settings.json"), "utf8"));
      assert.deepEqual(kind === "video" ? output.videoTools : output.projects[projectKey(file)],
        kind === "video" ? video : project);
    } finally { await directory.cleanup(); }
  });
}

test("an oversized legacy video file does not finalize migration", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    const legacy = JSON.stringify({ schemaVersion: 3, data: "x".repeat(16_384) });
    await mkdir(user, { recursive: true });
    await writeFile(path.join(user, "video-tools.json"), legacy);
    const settings = new AppSettingsStore(user);
    assert.equal((await settings.getChatModelPreference()).storageError, appSettingsReadErrorMessage);
    await assert.rejects(readFile(path.join(user, "app-settings.json")), { code: "ENOENT" });
    assert.equal(await readFile(path.join(user, "video-tools.json"), "utf8"), legacy);
  } finally { await directory.cleanup(); }
});

test("invalid legacy files stay invalid and damaged shared settings block each owner", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    const file = path.join(directory.path, "project", "demo.yaml");
    await mkdir(path.join(user, "project-settings"), { recursive: true });
    await writeFile(path.join(user, "project-settings", `${projectKey(file)}.json`), '{"autoEnrichResources":false}');
    await writeFile(path.join(user, "video-tools.json"), "{bad");
    const settings = new AppSettingsStore(user);
    assert.equal((await new ProjectSettingsStore(user, {}, settings).load(file)).status, "error");
    assert.equal((await new VideoToolsStore(user, undefined, undefined, settings).status()).state, "failed");
    const output = JSON.parse(await readFile(path.join(user, "app-settings.json"), "utf8"));
    assert.deepEqual(output.videoTools, { invalidLegacyFile: true });
    assert.deepEqual(output.projects[projectKey(file)], { invalidLegacyFile: true });

    await writeFile(path.join(user, "app-settings.json"), "{bad");
    const damaged = new AppSettingsStore(user);
    const projectStore = new ProjectSettingsStore(user, {}, damaged);
    const videoStore = new VideoToolsStore(user, undefined, undefined, damaged);
    assert.equal((await damaged.getChatModelPreference()).storageError, appSettingsReadErrorMessage);
    assert.equal((await projectStore.load(file)).status, "error");
    assert.equal((await projectStore.setAutoEnrichResources(file, false)).status, "pending");
    assert.equal((await videoStore.status()).state, "failed");
    assert.equal((await videoStore.select("")).state, "failed");
    assert.equal(await readFile(path.join(user, "app-settings.json"), "utf8"), "{bad");
  } finally { await directory.cleanup(); }
});

test("a failed video clear preserves the saved selection and file bytes", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    await mkdir(user, { recursive: true });
    const original = JSON.stringify({ schemaVersion: 2, copilot: choice, videoTools: video });
    await writeFile(path.join(user, "app-settings.json"), original);
    const settings = new AppSettingsStore(user, async () => { throw new Error("Injected rename failure."); });
    const tools = new VideoToolsStore(user, undefined, undefined, settings);
    assert.equal((await tools.status()).mode, "automatic");
    const failed = await tools.select("");
    assert.equal(failed.state, "failed");
    assert.equal(failed.mode, "automatic");
    assert.deepEqual(await settings.getVideoTools(), video);
    assert.equal(await readFile(path.join(user, "app-settings.json"), "utf8"), original);
    assert.equal((await readdir(user)).some(name => name.endsWith(".tmp")), false);
  } finally { await directory.cleanup(); }
});

test("a linked legacy project directory stays invalid instead of applying the default", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    const external = path.join(directory.path, "other");
    const file = path.join(directory.path, "project", "demo.yaml");
    await mkdir(user, { recursive: true });
    await mkdir(external);
    await symlink(external, path.join(user, "project-settings"), process.platform === "win32" ? "junction" : "dir");
    const settings = new AppSettingsStore(user);
    const status = await new ProjectSettingsStore(user, {}, settings).load(file);
    assert.equal(status.status, "error");
    assert.equal(status.suspendAutomaticEnrichment, true);
    const output = JSON.parse(await readFile(path.join(user, "app-settings.json"), "utf8"));
    assert.deepEqual(output.projects, { invalidLegacyFile: true });
    assert.deepEqual(await readdir(external), []);
  } finally { await directory.cleanup(); }
});

test("oversized serialized settings leave the disk and in-memory values unchanged", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    await mkdir(user, { recursive: true });
    const original = JSON.stringify({ schemaVersion: 2, copilot: choice });
    await writeFile(path.join(user, "app-settings.json"), original);
    const settings = new AppSettingsStore(user);
    await assert.rejects(settings.setVideoTools({ padding: Array(160_000).fill(0) }), /size limit/);
    assert.equal(await readFile(path.join(user, "app-settings.json"), "utf8"), original);
    assert.equal(await settings.getVideoTools(), undefined);
    assert.deepEqual((await settings.getChatModelPreference()).preference, choice);
    assert.deepEqual(await readdir(user), ["app-settings.json"]);
  } finally { await directory.cleanup(); }
});

test("v1 upgrade and v2 reload preserve or default customModelEndpoints, decisionConnection, and packBrowserDriver", async () => {
  const directory = await makeTestDirectory();
  try {
    const user = path.join(directory.path, "user");
    await mkdir(user, { recursive: true });
    await writeFile(path.join(user, "app-settings.json"), JSON.stringify({ schemaVersion: 1, copilot: choice }));

    const settings = new AppSettingsStore(user);
    assert.deepEqual(await settings.getCustomModelEndpoints(), []);
    assert.deepEqual(await settings.getDecisionConnection(), { connection: null, storageError: null });
    assert.deepEqual(await settings.getPackBrowserDriver(), { driver: "standard", storageError: null });

    await settings.saveCustomModelEndpoint({
      id: "foundry-1",
      name: "Foundry One",
      type: "openai",
      wireApi: "responses",
      baseUrl: "https://contoso.services.ai.azure.com/openai/v1/",
      auth: "apiKey",
      models: [{
        id: "gpt-4o",
        deployment: "gpt-4o-deploy",
        label: "GPT-4o",
        modelId: "gpt-4o",
        capabilities: { structuredOutput: true, toolCalling: true, vision: { enabled: false }, reasoningEfforts: [] },
        limits: { maxPromptTokens: 32000, maxContextWindowTokens: 64000, maxOutputTokens: 4096 },
      }],
    });
    await settings.saveDecisionConnection({
      endpoint: "https://contoso.cognitiveservices.azure.com",
      deployment: "Microsoft-Decision-1.1",
      auth: "apiKey",
    });
    await settings.setPackBrowserDriver("decision-1");

    const reloaded = new AppSettingsStore(user);
    const endpoints = await reloaded.getCustomModelEndpoints();
    assert.equal(endpoints.length, 1);
    assert.equal(endpoints[0]!.baseUrl, "https://contoso.services.ai.azure.com/openai/v1");
    assert.deepEqual(await reloaded.getDecisionConnection(), {
      connection: {
        endpoint: "https://contoso.cognitiveservices.azure.com/providers/microsoft/v1/systemone",
        deployment: "Microsoft-Decision-1.1",
        auth: "apiKey",
      },
      storageError: null,
    });
    assert.deepEqual(await reloaded.getPackBrowserDriver(), { driver: "decision-1", storageError: null });
  } finally { await directory.cleanup(); }
});
