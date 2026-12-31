import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import * as ts from "typescript";

const endpoint = "https://resource.example.test";
const deployment = "decision-deployment";
const key = "fixture-key-not-a-secret";
let app: ElectronApplication;
let profile: string;
let bundle: string;

before(async () => {
  const result = await build({
    stdin: {
      contents: `
        import { customModelSettings } from "./src/renderer/custom-model-settings.ts";
        import { installFluentProvider } from "./src/renderer/fluent.ts";
        globalThis.customModelSettings = customModelSettings;
        globalThis.installFluentProvider = installFluentProvider;
      `,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
  });
  bundle = result.outputFiles[0]!.text;
  profile = await mkdtemp(path.join(process.env.DEMO_CREATOR_TEST_TEMP ?? tmpdir(), "decision-settings-"));
  app = await _electron.launch({
    executablePath: require("electron"),
    args: ["--no-sandbox", "test/fixtures/decision-settings/electron.cjs"],
    env: { ...process.env, DECISION_SETTINGS_TEST_PROFILE: profile },
  });
});

after(async () => {
  await app?.close();
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function openSettings(): Promise<Page> {
  const page = await app.firstWindow();
  await page.goto("about:blank");
  await page.setContent('<div id="app"><div id="host"></div></div>');
  await page.evaluate(() => {
    (globalThis as unknown as { __name: (target: unknown) => unknown }).__name = target => target;
    let serial = 0;
    Object.defineProperty(globalThis.crypto, "randomUUID", {
      configurable: true, value: () => String(++serial),
    });
  });
  await page.evaluate(bundle);
  await page.evaluate(() => {
    const globals = globalThis as typeof globalThis & {
      customModelSettings: typeof import("../src/renderer/custom-model-settings.js").customModelSettings;
      installFluentProvider: typeof import("../src/renderer/fluent.js").installFluentProvider;
      decisionPane: ReturnType<typeof globals.customModelSettings>;
      decisionState: {
        saved: { endpoint: string; deployment: string; keySaved: boolean; configRevision?: string } | null;
        calls: Array<{ action: string; endpoint: string; deployment: string; key: string | undefined; revision: string | undefined }>;
        fail?: "save" | "test";
        delaySave?: boolean;
        releaseSave?: () => void;
        delayLoad?: boolean;
        releaseLoad?: () => void;
        pendingRefresh?: Promise<void>;
      };
    };
    globals.decisionState = { saved: null, calls: [] };
    const state = globals.decisionState;
    const waitForSave = async () => {
      if (state.delaySave) await new Promise<void>(resolve => { state.releaseSave = resolve; });
    };
    globals.decisionPane = globals.customModelSettings({
      list: async () => [],
      save: async () => {},
      remove: async () => {},
      test: async () => "",
      decision: {
        load: async () => {
          if (state.delayLoad) await new Promise<void>(resolve => { state.releaseLoad = resolve; });
          return state.saved ? { ...state.saved } : null;
        },
        save: async (endpoint, deployment, key, revision) => {
          state.calls.push({ action: "save", endpoint, deployment, key, revision });
          await waitForSave();
          if (state.fail === "save") throw new Error("The connection could not be saved.");
          state.saved = { endpoint, deployment, keySaved: Boolean(key || state.saved?.keySaved), configRevision: "fixture-revision" };
          return { keySaved: state.saved.keySaved, ...(state.saved.configRevision ? { configRevision: state.saved.configRevision } : {}) };
        },
        test: async (endpoint, deployment, key, revision) => {
          state.calls.push({ action: "test", endpoint, deployment, key, revision });
          if (state.fail === "test") throw new Error("The connection test failed.");
          return "Connection succeeded.";
        },
      },
    });
    document.querySelector("#host")!.append(globals.decisionPane.host);
    globals.installFluentProvider(document.querySelector<HTMLElement>("#app")!);
  });
  await refresh(page);
  return page;
}

async function refresh(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await (globalThis as any).decisionPane.refresh();
  });
}

async function fill(page: Page, values = { endpoint, deployment, key }): Promise<void> {
  await page.locator("#decision-model-endpoint").fill(values.endpoint);
  await page.locator("#decision-model-deployment").fill(values.deployment);
  await page.locator("#decision-model-key").fill(values.key);
}

async function values(page: Page): Promise<string[]> {
  return Promise.all(["endpoint", "deployment", "key"].map(id =>
    page.locator(`#decision-model-${id}`).inputValue()));
}

async function calls(page: Page): Promise<Array<{ action: string; endpoint: string; deployment: string; key: string | undefined; revision: string | undefined }>> {
  return page.evaluate(() => (globalThis as any).decisionState.calls);
}

async function action(page: Page, name: "Save connection" | "Test connection"): Promise<void> {
  await page.getByRole("button", { name, exact: true }).click();
  await page.waitForFunction(() => {
    const buttons = Array.from(document.querySelectorAll("button"));
    return buttons.some(button => button.textContent === "Save connection") &&
      buttons.some(button => button.textContent === "Test connection");
  });
}

test("Decision-1 saves populated Fluent fields, then tests without retyping the saved key and reloads after close", async () => {
  const page = await openSettings();
  try {
    await fill(page);
    await page.evaluate(() => {
      (globalThis as any).decisionState.delaySave = true;
    });
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await page.waitForFunction(() => Boolean((globalThis as any).decisionState.releaseSave));
    assert.deepEqual((await calls(page))[0], {
      action: "save", endpoint, deployment, key, revision: undefined,
    });
    await page.evaluate(() => (globalThis as any).decisionState.releaseSave());
    await page.waitForFunction(() => document.querySelector("#custom-model-settings")?.getAttribute("aria-busy") === "false");
    assert.deepEqual(await values(page), [endpoint, deployment, ""]);
    assert.match(await page.locator(".custom-decision-hosted").innerText(), /A saved key is configured\./);
    assert.doesNotMatch(await page.locator(".custom-decision-hosted").textContent() ?? "", new RegExp(key));
    await action(page, "Test connection");
    assert.deepEqual((await calls(page))[1], {
      action: "test", endpoint, deployment, key: undefined, revision: "fixture-revision",
    });
    assert.match(await page.locator(".custom-decision-hosted .settings-status").innerText(), /Connection succeeded/);
    await page.evaluate(() => (globalThis as any).decisionPane.dispose());
    await refresh(page);
    assert.deepEqual(await values(page), [endpoint, deployment, ""]);
    assert.match(await page.locator(".custom-decision-hosted").innerText(), /A saved key is configured\./);
    await action(page, "Test connection");
    assert.deepEqual((await calls(page))[2], {
      action: "test", endpoint, deployment, key: undefined, revision: "fixture-revision",
    });
  } finally { await page.goto("about:blank"); }
});

test("Decision-1 reports required fields for both actions without sending requests", async () => {
  const page = await openSettings();
  try {
    for (const name of ["Save connection", "Test connection"] as const) {
      for (const [endpointValue, deploymentValue] of [["", ""], ["   ", "   "], [endpoint, ""], ["", deployment]]) {
        await fill(page, { endpoint: endpointValue!, deployment: deploymentValue!, key });
        await action(page, name);
        assert.deepEqual(await values(page), [endpointValue, deploymentValue, key]);
        assert.deepEqual(await calls(page), []);
        const endpointInput = page.locator("#decision-model-endpoint");
        const deploymentInput = page.locator("#decision-model-deployment");
        if (!endpointValue?.trim()) {
          assert.equal(await endpointInput.getAttribute("aria-invalid"), "true");
          assert.match(await page.locator(".custom-decision-hosted").innerText(), /Enter an endpoint URL\./);
          assert.equal(await page.evaluate(() => document.activeElement?.id), "decision-model-endpoint");
        } else {
          assert.notEqual(await endpointInput.getAttribute("aria-invalid"), "true");
        }
        if (!deploymentValue?.trim()) {
          assert.equal(await deploymentInput.getAttribute("aria-invalid"), "true");
          assert.match(await page.locator(".custom-decision-hosted").innerText(), /Enter a deployment name\./);
          if (endpointValue?.trim()) assert.equal(await page.evaluate(() => document.activeElement?.id), "decision-model-deployment");
        } else {
          assert.notEqual(await deploymentInput.getAttribute("aria-invalid"), "true");
        }
        assert.doesNotMatch(await page.locator(".custom-decision-hosted").innerText(), /too_small|connection\.endpoint|connection\.deployment/);
        if (!endpointValue?.trim()) {
          await endpointInput.fill(endpoint);
          assert.notEqual(await endpointInput.getAttribute("aria-invalid"), "true");
          assert.equal(await page.locator("#decision-model-endpoint-error").count(), 0);
        }
        if (!deploymentValue?.trim()) {
          await deploymentInput.fill(deployment);
          assert.notEqual(await deploymentInput.getAttribute("aria-invalid"), "true");
          assert.equal(await page.locator("#decision-model-deployment-error").count(), 0);
        }
      }
    }
    await fill(page);
    await action(page, "Test connection");
    assert.deepEqual(await values(page), [endpoint, deployment, key]);
    assert.deepEqual(await calls(page), [{ action: "test", endpoint, deployment, key, revision: undefined }]);
  } finally { await page.goto("about:blank"); }
});

test("Decision-1 keeps drafts on failed Save and Test and external refresh", async () => {
  const page = await openSettings();
  try {
    await fill(page);
    for (const failure of ["save", "test"] as const) {
      await page.evaluate(value => { (globalThis as any).decisionState.fail = value; }, failure);
      await action(page, failure === "save" ? "Save connection" : "Test connection");
      assert.deepEqual(await values(page), [endpoint, deployment, key]);
      assert.match(await page.locator(".custom-decision-hosted .settings-status").innerText(), /could not be saved|test failed/);
      await refresh(page);
      assert.deepEqual(await values(page), [endpoint, deployment, key]);
    }
    await page.evaluate(() => { (globalThis as any).decisionState.fail = undefined; });
    await action(page, "Test connection");
    assert.deepEqual(await values(page), [endpoint, deployment, key]);
  } finally { await page.goto("about:blank"); }
});

test("Decision-1 restores the saved revision and untouched field when edited during Settings reopen", async () => {
  const page = await openSettings();
  try {
    await page.evaluate(({ endpoint, deployment }) => {
      const state = (globalThis as any).decisionState;
      state.saved = { endpoint, deployment, keySaved: true, configRevision: "saved-revision" };
      (globalThis as any).decisionPane.dispose();
      state.delayLoad = true;
      state.pendingRefresh = (globalThis as any).decisionPane.refresh();
    }, { endpoint, deployment });
    await page.waitForFunction(() => Boolean((globalThis as any).decisionState.releaseLoad));
    const editedEndpoint = "https://edited.example.test";
    await page.locator("#decision-model-endpoint").fill(editedEndpoint);
    await page.evaluate(async () => {
      const state = (globalThis as any).decisionState;
      state.releaseLoad();
      await state.pendingRefresh;
    });
    assert.deepEqual(await values(page), [editedEndpoint, deployment, ""]);
    await action(page, "Save connection");
    assert.deepEqual((await calls(page))[0], {
      action: "save", endpoint: editedEndpoint, deployment, key: undefined, revision: "saved-revision",
    });
  } finally { await page.goto("about:blank"); }
});

test("Decision-1 Settings reloads on opening and uses saved-key status separately from readiness", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /keySaved: status\.keyStatus\.configured/u);
  assert.match(source, /decisionConnectionReady = status\.connection\?\.ready === true &&\s*status\.keyStatus\.configured && status\.keyStatus\.available/u);
  assert.match(source, /if \(!settingsDialog\.open\) \{\s*settingsDialog\.showModal\(\);\s*void customModelsPane\.refresh\(\)/u);
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find(statement =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "refreshHostedDecisionReadiness");
  assert.ok(declaration && ts.isFunctionDeclaration(declaration));
  const javascript = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const state = { connection: { ready: false }, keyStatus: { configured: true, available: true } };
  const context = {
    window: { demoCreator: { getDecisionConnection: async () => state } },
    decisionConnectionReady: false,
    refreshDefaultModelsSettings() {},
    updateM1dReferenceBrowserPanel() {},
    packScreen: null,
  };
  runInNewContext(`${javascript}\nglobalThis.refresh = refreshHostedDecisionReadiness;`, context);
  const refresh = (context as typeof context & { refresh(): Promise<void> }).refresh;
  await refresh();
  assert.equal(context.decisionConnectionReady, false);
  state.connection.ready = true;
  await refresh();
  assert.equal(context.decisionConnectionReady, true);
  state.keyStatus.available = false;
  await refresh();
  assert.equal(context.decisionConnectionReady, false);
});
