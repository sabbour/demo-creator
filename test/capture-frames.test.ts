import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import {
  captureComponentSnapshot,
  captureComponentStyles,
} from "../src/main/component-capture-tools.js";

const pages: Record<string, string> = {
  "https://app.example/": `<!doctype html><body style="margin:0">
    <header data-region-role="header" style="height:40px">Shell</header>
    <iframe id="content" src="https://content.app.example/blade" style="position:absolute;left:100px;top:60px;width:400px;height:300px;border:0"></iframe>
    <iframe id="ad" src="https://ads.other.example/ad" style="position:absolute;left:520px;top:60px;width:200px;height:200px;border:0"></iframe>
  </body>`,
  "https://content.app.example/blade": `<!doctype html><body style="margin:0">
    <main data-region-role="content"><section data-region-role="command-bar">
      <button id="inner-button" data-component-id="create" style="width:120px;height:32px">Create</button>
    </section></main></body>`,
  "https://ads.other.example/ad": `<!doctype html><body><button id="ad-button">Third-party offer</button></body>`,
};

async function withFramedPage(run: (page: import("playwright-core").Page) => Promise<void>) {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
    await context.route("**/*", (route) => {
      const body = pages[route.request().url()];
      return body
        ? route.fulfill({ status: 200, contentType: "text/html", body })
        : route.fulfill({ status: 404, body: "" });
    });
    const page = await context.newPage();
    await page.goto("https://app.example/");
    await page.frameLocator("#content").locator("#inner-button").waitFor();
    await page.frameLocator("#ad").locator("#ad-button").waitFor();
    await run(page);
  } finally {
    await browser.close();
  }
}

const isFrameAllowed = (origin: string) => origin === "https://content.app.example";

test("layout reads include approved frames with frame ids and top-page bounds, and skip third-party frames", async () => {
  await withFramedPage(async (page) => {
    const text = await captureComponentSnapshot(page, "body", "layout", { isFrameAllowed });
    const parsed = JSON.parse(text) as {
      frames: Array<{
        frame: { id: string; origin: string; offset: { x: number; y: number } };
        componentPlacements: Array<{ componentId: string; bounds: { x: number; y: number } }>;
      }>;
      skippedFrameCount: number;
    };
    assert.equal(parsed.frames.length, 1);
    assert.equal(parsed.frames[0]!.frame.origin, "https://content.app.example");
    assert.deepEqual(parsed.frames[0]!.frame.offset, { x: 100, y: 60 });
    const create = parsed.frames[0]!.componentPlacements.find((item) => item.componentId === "create")!;
    assert.ok(create.bounds.x >= 100 && create.bounds.y >= 60);
    assert.equal(parsed.skippedFrameCount, 1);
    assert.doesNotMatch(text, /Third-party offer|ads\.other\.example/u);
  });
});

test("large capture results stay under the inline tool output size as valid JSON", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<main id="grid" data-region-role="content">${
      Array.from({ length: 120 }, (_, index) =>
        `<button data-component-id="cell-${index}" style="margin:2px">Cell ${index}</button>`).join("")
    }</main>`);
    for (const [index, text] of [
      await captureComponentStyles(page, "#grid"),
      await captureComponentSnapshot(page, "#grid", "layout"),
    ].entries()) {
      assert.ok(Buffer.byteLength(text) <= 18_000, `${Buffer.byteLength(text)} bytes`);
      const parsed = JSON.parse(text) as { truncated?: boolean; result?: unknown };
      if (index === 0) assert.equal(parsed.truncated, true);
      assert.equal(parsed.result, undefined);
    }
  } finally {
    await browser.close();
  }
});

test("component reads find a selector inside one readable frame and refuse unapproved frames", async () => {
  await withFramedPage(async (page) => {
    const styles = JSON.parse(await captureComponentStyles(page, "#inner-button", { isFrameAllowed })) as {
      frame: { id: string };
      elements: Array<{ bounds: { x: number; y: number } }>;
    };
    assert.equal(styles.frame.id, "1");
    assert.deepEqual([styles.elements[0]!.bounds.x, styles.elements[0]!.bounds.y], [100, 60]);

    await assert.rejects(captureComponentStyles(page, "#inner-button"),
      /must match exactly one visible region/u);
    await assert.rejects(captureComponentStyles(page, "#ad-button", { isFrameAllowed }),
      /must match exactly one visible region/u);
    await assert.rejects(captureComponentStyles(page, "#ad-button", { isFrameAllowed, frame: "2" }),
      /Frame 2 is not available/u);
  });

  test("capture selectors fail closed when top and child frames both match", async () => {
    await withFramedPage(async (page) => {
      await page.evaluate(() => {
        const button = document.createElement("button");
        button.id = "inner-button";
        button.textContent = "Top";
        document.body.append(button);
      });
      await assert.rejects(captureComponentStyles(page, "#inner-button", { isFrameAllowed }),
        /frames main, 1/u);
      const explicit = JSON.parse(await captureComponentStyles(page, "#inner-button", { isFrameAllowed, frame: "1" }));
      assert.equal(explicit.frame.id, "1");
      const top = JSON.parse(await captureComponentStyles(page, "#inner-button", { isFrameAllowed, frame: "main" }));
      assert.equal(top.frame, undefined);
    });
  });
});
