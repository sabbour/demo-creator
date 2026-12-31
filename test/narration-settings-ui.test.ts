import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";

test("Narration keeps the checked account, draft and sample together across refresh, edits and navigation", async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import { createNarrationSettingsPane } from "./src/renderer/narration-settings.ts";
        globalThis.createNarrationSettingsPane = createNarrationSettingsPane;
      `,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const html = await readFile("src/renderer/index.html", "utf8");
    await page.setContent(html.replace('<main id="app"></main>', '<main id="host"></main>'));
    const wav = Buffer.alloc(44 + 4_800);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(24_000, 24);
    wav.writeUInt32LE(48_000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(4_800, 40);
    await page.evaluate((wavBase64) => {
      (globalThis as unknown as { __name: (target: unknown) => unknown }).__name = target => target;
      let serial = 0;
      Object.defineProperty(globalThis.crypto, "randomUUID", {
        configurable: true,
        value: () => String(++serial),
      });
      const identity = {
        account: "author@example.com",
        tenantId: "tenant",
        principalId: "principal",
        subscriptionId: "subscription",
        resourceId: "/subscriptions/subscription/resourceGroups/group/providers/Microsoft.CognitiveServices/accounts/speech",
        region: "westus",
        voice: "en-US-JennyNeural",
        revision: "a".repeat(64),
      };
      const checked = { account: "checked@example.com", tenantId: "tenant", principalId: "current", subscriptionId: "subscription" };
      const local = { saved: identity, tested: null as typeof identity | null, ready: false,
        checkedIdentity: null as typeof checked | null, reason: "Test a voice." };
      const state = { cancelled: 0, saveCalls: 0, played: false, playbackFailed: false, paused: 0, checks: 0, tests: 0 };
      (globalThis as unknown as { __state: unknown }).__state = {
        counters: state, local,
      };
      const nativePause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.pause = function () {
        state.paused++;
        nativePause.call(this);
      };
      const nativePlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        const result = nativePlay.call(this);
        void result.then(
          () => { state.played = true; },
          () => { state.playbackFailed = true; },
        );
        return result;
      };
      const saveGate = new Promise<void>((resolve) => {
        (globalThis as any).__releaseSave = resolve;
      });
      (globalThis as unknown as { demoCreator: unknown }).demoCreator = {
        getNarrationSettings: async () => structuredClone(local),
        checkNarrationAccount: async () => {
          state.checks++;
          local.checkedIdentity = checked;
          return structuredClone(local);
        },
        testNarration: async ({ resourceId, region, voice, checkedIdentity }: import("../src/shared/narration.js").TestSpeechRequest) => {
          if (checkedIdentity.principalId !== checked.principalId) throw new Error("Wrong account");
          state.tests++;
          const tested = { ...identity, ...checked, resourceId, region, voice };
          const result = {
            testRevision: "b".repeat(64),
            requiresSave: true,
            tested,
            wavBase64,
            durationMs: 100,
            words: [{ text: "Hello", startMs: 0, endMs: 100 }],
          };
          if (state.tests === 1 || state.tests === 3) {
            await new Promise<void>((resolve) => {
              (globalThis as unknown as { __resolveTest: () => void }).__resolveTest = resolve;
            });
          } else {
            local.tested = tested;
          }
          return result;
        },
        cancelNarrationTest: async () => {
          state.cancelled++;
          local.tested = null;
        },
        saveNarration: async () => {
          state.saveCalls++;
          await saveGate;
          if (state.saveCalls === 2) {
            local.checkedIdentity = local.tested = null;
            throw new Error("Check the account again.");
          }
          throw new Error("The Narration settings could not be saved.");
        },
      };
    }, wav.toString("base64"));
    await page.evaluate(bundle.outputFiles[0]!.text);
    await page.evaluate(async () => {
      const pane = (globalThis as any).createNarrationSettingsPane();
      const host = document.querySelector("#host")!;
      host.append(pane.element);
      (globalThis as any).narrationPane = pane;
      await pane.refresh();
    });
    const refresh = () => page.evaluate(() => (globalThis as any).narrationPane.refresh());
    const hide = () => page.evaluate(() => (globalThis as any).narrationPane.hide());
    const counters = () => page.evaluate(() => (globalThis as any).__state.counters);
    const testVoice = page.locator("#settings-narration-test");
    const save = page.locator("#settings-narration-save");
    assert.equal(await testVoice.isDisabled(), true);
    assert.equal((await counters()).checks, 0);
    assert.equal((await counters()).tests, 0);
    await page.evaluate(() => {
      const app = (globalThis as any).demoCreator;
      const get = app.getNarrationSettings;
      app.getNarrationSettings = async () => {
        const snapshot = await get();
        await new Promise<void>(resolve => { (globalThis as any).__releaseRefresh = resolve; });
        return snapshot;
      };
      (globalThis as any).__pendingRefresh = (globalThis as any).narrationPane.refresh();
      app.getNarrationSettings = get;
    });
    await page.locator("#settings-narration-check-account").click();
    await page.evaluate(async () => {
      (globalThis as any).__releaseRefresh();
      await (globalThis as any).__pendingRefresh;
    });
    assert.equal(await testVoice.isEnabled(), true);
    await refresh();
    assert.equal(await testVoice.isEnabled(), true);
    assert.match(await page.locator("#host").innerText(), /checked@example\.com.*Principal: current/);
    assert.equal((await counters()).tests, 0);
    await page.locator("#settings-narration-resource").fill("");
    await page.locator("#settings-narration-region").fill("");
    await page.locator("#settings-narration-voice").fill("");
    await testVoice.click();
    assert.equal((await counters()).tests, 0);
    assert.equal(await page.locator("#settings-narration-resource").getAttribute("aria-invalid"), "true");
    assert.equal(await page.locator("#settings-narration-region").getAttribute("aria-invalid"), "true");
    assert.equal(await page.locator("#settings-narration-voice").getAttribute("aria-invalid"), "true");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "settings-narration-resource");
    await page.locator("#settings-narration-resource").fill("/resource/one");
    await page.locator("#settings-narration-region").fill("westus");
    await page.locator("#settings-narration-voice").fill("en-US-OtherNeural");
    assert.equal(await page.locator("#settings-narration-resource").getAttribute("aria-invalid"), null);
    await refresh();
    assert.equal(await page.locator("#settings-narration-voice").inputValue(), "en-US-OtherNeural");
    await page.locator("#settings-narration-test").click();
    await refresh();
    assert.equal(await page.locator("#settings-narration-resource").inputValue(), "/resource/one");
    assert.equal(await testVoice.isDisabled(), true);
    assert.equal(await save.isDisabled(), true);
    assert.equal(
      await page.evaluate(() => typeof (globalThis as any).__resolveTest),
      "function",
      await page.locator(".settings-status").textContent() ?? undefined,
    );
    await page.locator("#settings-narration-resource").fill("/resource/two");
    await page.evaluate(() => (globalThis as any).__resolveTest());
    await page.waitForFunction(() => !(document.querySelector("#settings-narration-test") as HTMLButtonElement).disabled);
    assert.equal(await page.locator("#settings-narration-save").isDisabled(), true);
    assert.match(await page.locator(".settings-status").textContent() ?? "", /Selection changed/);

    await page.locator("#settings-narration-test").click();
    await page.waitForFunction(() => !(document.querySelector("#settings-narration-save") as HTMLButtonElement).disabled);
    await refresh();
    assert.equal(await page.locator("#settings-narration-resource").inputValue(), "/resource/two");
    assert.equal(await save.isEnabled(), true);
    assert.match(await page.locator("#host").textContent() ?? "", /checked@example\.com/);
    await page.locator("#settings-narration-play").click();
    await page.waitForFunction(() =>
      (globalThis as any).__state.counters.played || (globalThis as any).__state.counters.playbackFailed);
    assert.equal((await counters()).played, true);
    await hide();
    assert.equal((await counters()).paused, 1);
    await refresh();
    assert.equal(await page.locator("#settings-narration-play").isHidden(), true);
    await page.locator("#settings-narration-save").click();
    await refresh();
    assert.equal(await page.locator("#settings-narration-resource").isDisabled(), true);
    assert.equal(await page.locator("#settings-narration-test").isDisabled(), true);
    await page.evaluate(() => (globalThis as any).__releaseSave());
    await page.waitForFunction(() => !(document.querySelector("#settings-narration-resource") as HTMLInputElement).disabled);
    assert.match(await page.locator(".settings-status").textContent() ?? "", /could not be saved/);
    assert.equal(await page.locator("#settings-narration-save").isDisabled(), false);
    await save.click();
    assert.equal(await save.isDisabled(), true);
    assert.equal(await testVoice.isDisabled(), true);
    assert.equal((await counters()).saveCalls, 2);
    await page.locator("#settings-narration-check-account").click();
    await testVoice.click();
    await hide();
    assert.equal((await counters()).cancelled, 3);
    await page.evaluate(() => (globalThis as any).__resolveTest());
    await refresh();
    assert.equal(await save.isDisabled(), true);
    assert.equal(await page.locator("#settings-narration-play").isHidden(), true);
    await testVoice.click();
    assert.equal(await save.isEnabled(), true);
    await page.locator("#settings-narration-voice").fill("en-US-ThirdNeural");
    assert.equal((await counters()).cancelled, 4);
    await refresh();
    assert.equal(await save.isDisabled(), true);
    assert.equal(await page.locator("#settings-narration-voice").inputValue(), "en-US-ThirdNeural");
    await page.evaluate(() => {
      const app = (globalThis as any).demoCreator;
      const test = app.testNarration;
      app.testNarration = (value: object) => test({ ...value, voice: "en-US-DifferentNeural" });
    });
    await testVoice.click();
    assert.equal(await save.isDisabled(), true);
    assert.equal(await page.locator("#settings-narration-play").isHidden(), true);
    assert.equal((await counters()).saveCalls, 2);
    await page.evaluate(() => {
      (globalThis as any).demoCreator.testNarration = async () => { throw new Error("provider echo fixture-secret"); };
    });
    await testVoice.click();
    assert.doesNotMatch(await page.locator(".settings-status").textContent() ?? "", /provider echo|fixture-secret/);
    assert.match(await page.locator(".settings-status").textContent() ?? "", /could not be tested/);
    await page.evaluate(() => {
      (globalThis as any).demoCreator.testNarration = async () => {
        throw new Error("Azure Speech is still stopping. Wait and try again. If it does not stop, restart Demo Creator.");
      };
    });
    await testVoice.click();
    assert.match(await page.locator(".settings-status").textContent() ?? "", /still stopping.*restart Demo Creator/);
  } finally {
    await browser.close();
  }
});
