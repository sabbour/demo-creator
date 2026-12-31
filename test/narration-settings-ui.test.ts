import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";

test("Narration Settings rejects a late edit result and keeps a failed Save testable", async () => {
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
      Object.defineProperty(globalThis.crypto, "randomUUID", {
        configurable: true,
        value: () => "00000000-0000-4000-8000-000000000001",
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
      let call = 0;
      (globalThis as unknown as { __state: unknown }).__state = {
        cancelled: 0, saveCalls: 0, played: false, playbackFailed: false,
      };
      const nativePlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        const result = nativePlay.call(this);
        void result.then(
          () => { (globalThis as any).__state.played = true; },
          () => { (globalThis as any).__state.playbackFailed = true; },
        );
        return result;
      };
      const saveGate = new Promise<void>((resolve) => {
        (globalThis as any).__releaseSave = resolve;
      });
      (globalThis as unknown as { demoCreator: unknown }).demoCreator = {
        getNarrationSettings: async () => ({
          saved: null, tested: null, ready: false, reason: "Test a voice."
        }),
        testNarration: async () => {
          call++;
          const result = {
            testRevision: "b".repeat(64),
            requiresSave: true,
            tested: identity,
            wavBase64,
            durationMs: 100,
            words: [{ text: "Hello", startMs: 0, endMs: 100 }],
          };
          if (call === 1) {
            await new Promise<void>((resolve) => {
              (globalThis as unknown as { __resolveTest: () => void }).__resolveTest = resolve;
            });
          }
          return result;
        },
        cancelNarrationTest: async () => {
          (globalThis as any).__state.cancelled++;
        },
        saveNarration: async () => {
          (globalThis as any).__state.saveCalls++;
          await saveGate;
          throw new Error("The Narration settings could not be saved.");
        },
      };
    }, wav.toString("base64"));
    await page.evaluate(bundle.outputFiles[0]!.text);
    await page.evaluate(() => {
      const pane = (globalThis as any).createNarrationSettingsPane();
      document.querySelector("#host")!.append(pane.element);
      (globalThis as any).pane = pane;
    });
    await page.locator("#settings-narration-resource").fill("/resource/one");
    await page.locator("#settings-narration-region").fill("westus");
    await page.locator("#settings-narration-voice").fill("en-US-JennyNeural");
    await page.locator("#settings-narration-test").click();
    await page.waitForTimeout(50);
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
    assert.match(await page.locator("#host").textContent() ?? "", /author@example\.com/);
    await page.locator("#settings-narration-play").click();
    await page.waitForFunction(() =>
      (globalThis as any).__state.played || (globalThis as any).__state.playbackFailed);
    assert.equal(await page.evaluate(() => (globalThis as any).__state.played), true);
    assert.equal(await page.evaluate(() => (globalThis as any).__state.playbackFailed), false);
    await page.locator("#settings-narration-save").click();
    assert.equal(await page.locator("#settings-narration-resource").isDisabled(), true);
    assert.equal(await page.locator("#settings-narration-test").isDisabled(), true);
    await page.evaluate(() => (globalThis as any).__releaseSave());
    await page.waitForFunction(() => !(document.querySelector("#settings-narration-resource") as HTMLInputElement).disabled);
    assert.match(await page.locator(".settings-status").textContent() ?? "", /could not be saved/);
    assert.equal(await page.locator("#settings-narration-save").isDisabled(), false);
    assert.deepEqual(await page.evaluate(() => (globalThis as any).__state), {
      cancelled: 1,
      saveCalls: 1,
      played: true,
      playbackFailed: false,
    });
  } finally {
    await browser.close();
  }
});
