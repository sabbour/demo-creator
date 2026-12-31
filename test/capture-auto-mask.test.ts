import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Page } from "playwright-core";
import {
  applyCaptureMasks,
  planCaptureMasks,
  scanPageForCaptureMasks,
  type CaptureMaskScan,
} from "../src/main/capture-auto-mask.js";
import { alignPngPair, compareComponentPngs, compareTextRuns, decodeRgbaPng, encodeRgbaPng, type TextRun } from "../src/main/component-capture-tools.js";
import { previewTextRunsScript } from "../src/main/pack-preview-renderer-host.js";
import { cropPng, inwardPixelCrop } from "../src/main/capture-auto-mask.js";
import { cropCaptureMasking } from "../src/main/pack-creator-workspace.js";
import {
  captureFixtureFor,
  captureTextBoxes,
  capturedContentFromScan,
  resolveCaptureTokens,
  summarizeCapturedContent,
} from "../src/main/capture-content.js";

const pages: Record<string, string> = {
  "https://app.example/": `<!doctype html><body style="margin:0;font:14px sans-serif;background:#fff;color:#111">
    <header role="banner" style="height:48px;display:flex;align-items:center;padding:0 8px">
      <h1 id="title" style="font-size:16px;margin:0">Resource groups</h1>
      <button id="account" class="account-manager" style="margin-left:auto;width:240px;height:40px;background:#fff;border:0;text-align:left">
        <span>jordan.rivera@fabrikam.com</span><br><span>FABRIKAM INC</span>
      </button>
    </header>
    <p id="tenant-line" style="margin:8px">Directory: fabrikam.onmicrosoft.com</p>
    <p style="margin:8px"><a id="alias-resource" href="#">rivera-inference</a> <a id="other-resource" href="#">gpu-auto</a></p>
    <iframe id="blade" src="https://content.app.example/blade" style="position:absolute;left:40px;top:120px;width:500px;height:300px;border:0"></iframe>
    PLACEHOLDER
  </body>`,
  "https://content.app.example/blade": `<!doctype html><body style="margin:0;font:14px sans-serif;background:#fff;color:#111">
    <p id="owner" style="margin:8px">Owner: casey.lee@fabrikam.com</p>
    <input id="name" value="rg-casey-prod" style="margin:8px;width:200px">
    <p id="plain" style="margin:8px">Create a resource group</p>
  </body>`,
  "https://ads.other.example/ad": `<!doctype html><body><p>Third-party offer</p></body>`,
};

const isFrameAllowed = (origin: string) => origin === "https://content.app.example";

async function withPage(extra: string, run: (page: Page) => Promise<void>) {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1 });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      const body = url === "https://app.example/" ? pages[url]!.replace("PLACEHOLDER", extra) : pages[url];
      return body
        ? route.fulfill({ status: 200, contentType: "text/html", body })
        : route.fulfill({ status: 404, body: "" });
    });
    const page = await context.newPage();
    await page.goto("https://app.example/");
    await page.frameLocator("#blade").locator("#plain").waitFor();
    await run(page);
  } finally {
    await browser.close();
  }
}

type Box = { x: number; y: number; width: number; height: number };
const covers = (mask: Box, box: Box) =>
  mask.x <= box.x && mask.y <= box.y &&
  mask.x + mask.width >= box.x + box.width && mask.y + mask.height >= box.y + box.height;
const overlaps = (mask: Box, box: Box) =>
  mask.x < box.x + box.width && box.x < mask.x + mask.width &&
  mask.y < box.y + box.height && box.y < mask.y + mask.height;

async function textBox(page: Page, selector: string, frame = false): Promise<Box> {
  const root = frame ? page.frameLocator("#blade") : page;
  const box = await root.locator(selector).evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const rect = range.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  const offset = frame ? (await page.locator("#blade").boundingBox())! : { x: 0, y: 0 };
  return { ...box, x: box.x + offset.x, y: box.y + offset.y };
}

test("auto masks cover account, email, tenant, and form text in the top page and a readable frame", async () => {
  await withPage("", async (page) => {
    const before = await scanPageForCaptureMasks(page, isFrameAllowed);
    const png = new Uint8Array(await page.screenshot({ type: "png" }));
    const after = await scanPageForCaptureMasks(page, isFrameAllowed);
    assert.equal(before.failure, null);
    assert.equal(before.framesChecked, 2);
    const plan = planCaptureMasks([before, after], { width: 900, height: 600, address: page.url() });
    assert.equal(plan.status, "masked", JSON.stringify(plan));
    if (plan.status !== "masked") return;

    const account = (await page.locator("#account").boundingBox())!;
    const blade = (await page.locator("#blade").boundingBox())!;
    const nameBox = (await page.frameLocator("#blade").locator("#name").boundingBox())!;
    const sensitive = [
      ["account button", account],
      ["tenant line", await textBox(page, "#tenant-line")],
      ["frame owner email", await textBox(page, "#owner", true)],
      ["frame form value", { ...nameBox, x: nameBox.x, y: nameBox.y }],
      ["resource name with the signed-in alias", await textBox(page, "#alias-resource")],
    ] as const;
    for (const [label, box] of sensitive) {
      assert.ok(plan.masks.some((mask) => covers(mask, box)), `${label} is masked`);
    }
    assert.ok(blade.x > 0);
    for (const box of [await textBox(page, "#title"), await textBox(page, "#other-resource"), await textBox(page, "#plain", true)]) {
      assert.equal(plan.masks.some((mask) => overlaps(mask, box)), false, "generic labels stay visible");
    }

    const masked = decodeRgbaPng(applyCaptureMasks(png, plan.masks));
    const original = decodeRgbaPng(png);
    const colors = (image: typeof masked, box: Box) => {
      const seen = new Set<string>();
      for (let y = Math.ceil(box.y); y < Math.floor(box.y + box.height); y++) {
        for (let x = Math.ceil(box.x); x < Math.floor(box.x + box.width); x++) {
          const offset = (y * image.width + x) * 4;
          seen.add(`${image.rgba[offset]},${image.rgba[offset + 1]},${image.rgba[offset + 2]},${image.rgba[offset + 3]}`);
        }
      }
      return seen;
    };
    for (const [label, box] of sensitive) {
      assert.ok(colors(original, box).size > 1, `${label} has visible content before masking`);
      assert.equal(colors(masked, box).size, 1, `${label} is one opaque color after masking`);
    }
  });
});

test("comparison fixtures fill captured text and icons, and masked text stays withheld", async () => {
  const icons = `<svg style="display:none"><symbol id="fx-close" viewBox="0 0 16 16"><path d="M2 2L14 14"/><path d="M14 2L2 14"/></symbol></svg>
    <button id="close" style="position:absolute;left:600px;top:60px;width:24px;height:24px;border:0;background:#fff">
      <svg width="16" height="16"><use href="#fx-close"></use></svg></button>`;
  await withPage(icons, async (page) => {
    const before = await scanPageForCaptureMasks(page, isFrameAllowed);
    const plan = planCaptureMasks([before, before], { width: 900, height: 600, address: page.url() });
    assert.equal(plan.status, "masked");
    if (plan.status !== "masked") return;
    const content = capturedContentFromScan(before, { x: 0, y: 0, width: 900, height: 600 }, plan.masks);
    assert.ok(content);
    const title = content.texts.findIndex((item) => item.text === "Resource groups");
    const owner = content.texts.findIndex((item) => item.text.includes("casey.lee@fabrikam.com"));
    assert.ok(title >= 0 && owner >= 0);
    assert.equal(content.texts[title]!.masked, false);
    assert.equal(content.texts[owner]!.masked, true, "the frame email is under a mask");
    assert.equal(content.icons.length, 1);
    assert.deepEqual(content.icons[0]!.viewBox, "0 0 16 16");
    assert.equal(content.icons[0]!.path, "M2 2L14 14 M14 2L2 14");

    const summary = JSON.stringify(summarizeCapturedContent(content));
    assert.match(summary, new RegExp(`\\$capture\\.text\\.${title}`, "u"));
    assert.match(summary, new RegExp(`\\$capture\\.text\\.${owner}.*masked`, "u"));
    assert.doesNotMatch(summary, /Resource groups|casey\.lee|fabrikam/iu,
      "captured values are not shown to the agent");

    const fixtures = [
      { fixtureId: "default", values: { title: "Sample" } },
      { fixtureId: "capture", values: { title: "$capture.text.0" } },
      {
        fixtureId: "capture-evidence-1",
        values: {
          title: `$capture.text.${title}`, owner: `$capture.text.${owner}`,
          close: { path: "$capture.icon.0.path", viewBox: "$capture.icon.0.viewBox" }, missing: "$capture.icon.3.path",
        },
      },
    ];
    assert.equal(captureFixtureFor(fixtures, "evidence-2")?.fixtureId, "capture");
    const chosen = captureFixtureFor(fixtures, "evidence-1")!;
    const filled = resolveCaptureTokens(chosen.values, content);
    const value = filled.value as { title: string; owner: string; close: { path: string; viewBox: string } };
    assert.equal(value.title, "Resource groups");
    assert.match(value.owner, /^x+$/u, "masked text renders as a neutral run");
    assert.deepEqual(value.close, { path: "M2 2L14 14 M14 2L2 14", viewBox: "0 0 16 16" });
    assert.deepEqual(filled.unresolved, ["$capture.icon.3.path"]);
    assert.equal(captureFixtureFor(fixtures.slice(0, 1), "evidence-1"), null);
  });
});

test("full-viewport table diagnostics use local tokens for repeated labels and positions", async () => {
  const table = `<table id="local-table" style="position:absolute;left:40px;top:450px;border-collapse:collapse">
    <tr id="first-row"><td>Repeated label</td></tr>
    <tr id="second-row"><td>Repeated label</td></tr>
  </table>`;
  await withPage(table, async (page) => {
    const scan = await scanPageForCaptureMasks(page, isFrameAllowed);
    const plan = planCaptureMasks([scan, scan], { width: 900, height: 600, address: page.url() });
    assert.equal(plan.status, "masked");
    if (plan.status !== "masked") return;
    const content = capturedContentFromScan(scan, { x: 0, y: 0, width: 900, height: 600 }, plan.masks)!;
    const repeated = content.texts.flatMap((item, index) =>
      item.text === "Repeated label" ? [index] : []);
    assert.equal(repeated.length, 2);
    assert.ok(content.texts.some((item, index) => item.masked && index < repeated[1]!),
      "a masked scan run precedes the omitted repeated label");
    const omitted = repeated[1]!;
    const summary = JSON.stringify(summarizeCapturedContent(content));
    assert.match(summary, new RegExp(`\\$capture\\.text\\.${omitted}`, "u"));
    assert.doesNotMatch(summary, /Repeated label/u);

    const fixture = { fixtureId: "capture-table", values: { label: `$capture.text.${omitted}` } };
    assert.equal((resolveCaptureTokens(fixture.values, content).value as { label: string }).label,
      "Repeated label");
    const replay = content.texts.flatMap((item, index) => item.masked || index === omitted
      ? []
      : [{ text: item.text, box: item.box, style: item.style }]);
    const differences = compareTextRuns(content.texts, replay);
    const missing = differences.find((item) => item.property === "missing" && item.text === `$capture.text.${omitted}`);
    assert.ok(missing);
    assert.equal(missing.source, `${Math.round(content.texts[omitted]!.box.x * 10) / 10},` +
      `${Math.round(content.texts[omitted]!.box.y * 10) / 10}`);
    assert.doesNotMatch(JSON.stringify(differences), /Repeated label/u);
  });
});

test("element crops keep only whole pixels inside the element, not a neighbor's edge row", () => {
  const width = 20;
  const rgba = new Uint8Array(width * 20 * 4);
  for (let pixel = 0; pixel < width * 20; pixel++) {
    // A blue header covers rows 0-4; the element starts at y 4.6, inside header row 4.
    rgba.set(Math.floor(pixel / width) <= 4 ? [0, 120, 212, 255] : [255, 255, 255, 255], pixel * 4);
  }
  const bytes = encodeRgbaPng(width, 20, rgba);
  const masking = { bytes: null, autoMask: { version: 1 as const, status: "masked" as const, reason: null, framesChecked: 1, masks: [] } };
  const cropped = cropCaptureMasking(masking, { width, height: 20, bytes }, { x: 2.5, y: 4.6, width: 10, height: 8 }, 1);
  assert.deepEqual(cropped.crop, { x: 3, y: 5, width: 9, height: 7 });
  const image = decodeRgbaPng(cropped.bytes!);
  for (let pixel = 0; pixel < image.width * image.height; pixel++) {
    assert.equal(image.rgba[pixel * 4 + 2], 255, "no header pixel is in the crop");
    assert.equal(image.rgba[pixel * 4], 255, "no header pixel is in the crop");
  }
  // A whole-pixel box at 4.0000001 keeps its first row.
  assert.deepEqual(inwardPixelCrop({ x: 0, y: 4.0000001, width: 4, height: 2 }, 1, { width: 20, height: 20 }),
    { x: 0, y: 4, width: 4, height: 2 });
});

test("the source text scan and the preview text runs agree on the same menu, and a style change is caught", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1 });
    await page.setContent(`<body style="margin:0;font:14px/20px sans-serif;color:rgb(36,36,36)">
      <div id="pack-preview-root" style="position:absolute;left:12.5px;top:8px;width:200px">
        <div role="menu"><div role="menuitem" id="first">Overview</div><div role="menuitem">Activity log</div>
        <div role="menuitem" style="font-weight:600">Access control</div></div></div></body>`);
    const scan = await scanPageForCaptureMasks(page, () => false);
    const root = (await page.locator("#pack-preview-root").boundingBox())!;
    const content = capturedContentFromScan(scan, root, [])!;
    assert.deepEqual(content.texts.map((item) => item.text), ["Overview", "Activity log", "Access control"]);
    assert.equal(content.texts[2]!.style?.fontWeight, "600");
    const runs = () => page.evaluate(previewTextRunsScript({ x: root.x, y: root.y })) as Promise<TextRun[]>;
    const sourceRuns = content.texts.map((item) => ({ text: item.text, box: item.box, style: item.style }));
    assert.deepEqual(compareTextRuns(sourceRuns, await runs()), []);
    await page.locator("#first").evaluate((element) => { (element as HTMLElement).style.fontWeight = "700"; });
    assert.deepEqual(compareTextRuns(sourceRuns, await runs()).map((item) => [item.text, item.property, item.preview]),
      [["$capture.text.0", "font-weight", "700"]]);
  } finally {
    await browser.close();
  }
});

test("text boxes map to capture pixels with the same scale and crop as masks", () => {
  const content = { texts: [
    { text: "Create", masked: false, box: { x: 5, y: 3, width: 20, height: 10 } },
    { text: "Secret", masked: true, box: { x: 0, y: 0, width: 100, height: 100 } },
  ], icons: [] };
  assert.deepEqual(
    captureTextBoxes(content, { pixelRatio: 2, crop: { x: 21, y: 41 }, element: { x: 10.5, y: 20.25 } }),
    [{ x: 10, y: 5.5, width: 40, height: 20 }],
  );
  assert.deepEqual(captureTextBoxes(content, { pixelRatio: 1.25, crop: null }), [{ x: 6.25, y: 3.75, width: 25, height: 12.5 }]);
  assert.equal(captureTextBoxes(content, { pixelRatio: 1, crop: { x: 0, y: 0 } }), null, "an old crop has no element origin");
});

test("source text scans mark capped runs and long text as incomplete", () => {
  const region = { x: 0, y: 0, width: 100, height: 100 };
  const scan = (texts: string[]): CaptureMaskScan => ({
    address: "", viewport: { width: 100, height: 100 }, scroll: { x: 0, y: 0 }, framesChecked: 1, failure: null,
    candidates: texts.map((text) => ({
      kind: "text", text, rects: [{ x: 1, y: 1, width: 1, height: 1 }], accountContext: false, bannerControl: false,
    })),
  });
  assert.equal(capturedContentFromScan(scan([]), region, [])?.textScanComplete, true);
  assert.equal(capturedContentFromScan(scan(["Heading"]), region, [])?.textScanComplete, true);
  assert.equal(capturedContentFromScan(scan(["x".repeat(401)]), region, [])?.textScanComplete, false);
  assert.equal(capturedContentFromScan(scan(Array.from({ length: 400 }, () => "Heading")), region, [])?.textScanComplete, false);
});

test("captures stay pending when a visible frame cannot be read", async () => {
  await withPage(
    `<iframe id="ad" src="https://ads.other.example/ad" style="position:absolute;left:600px;top:120px;width:200px;height:200px;border:0"></iframe>`,
    async (page) => {
      await page.frameLocator("#ad").locator("p").waitFor();
      const scan = await scanPageForCaptureMasks(page, isFrameAllowed);
      const plan = planCaptureMasks([scan, scan], { width: 900, height: 600, address: page.url() });
      assert.equal(plan.status, "pending");
      assert.match(plan.status === "pending" ? plan.reason : "", /another site/u);
    },
  );
});

test("captures stay pending when detection fails or the page moves", async () => {
  const failing = {
    url: () => "https://app.example/",
    mainFrame: () => ({
      url: () => "https://app.example/",
      childFrames: () => [],
      evaluate: async () => { throw new Error("Execution context was destroyed."); },
    }),
  } as unknown as Page;
  const failed = await scanPageForCaptureMasks(failing, isFrameAllowed);
  const failedPlan = planCaptureMasks([failed, failed], { width: 900, height: 600, address: "https://app.example/" });
  assert.deepEqual(failedPlan.status === "pending" && failedPlan.reason,
    "The page could not be checked for sensitive content.");

  const scan: CaptureMaskScan = {
    address: "https://app.example/", viewport: { width: 900, height: 600 }, scroll: { x: 0, y: 0 },
    framesChecked: 1, candidates: [], failure: null,
  };
  const moved = planCaptureMasks([scan, { ...scan, scroll: { x: 0, y: 120 } }],
    { width: 900, height: 600, address: scan.address });
  assert.match(moved.status === "pending" ? moved.reason : "", /moved or changed/u);
  const missing = planCaptureMasks([], { width: 900, height: 600, address: scan.address });
  assert.equal(missing.status, "pending");
});

test("comparison scales the preview to the source pixel ratio and crops the shared size", () => {
  const draw = (width: number, height: number, scale: number) => {
    const rgba = new Uint8Array(width * height * 4).fill(255);
    for (let y = 2 * scale; y < 4 * scale; y++) {
      for (let x = 2 * scale; x < 6 * scale; x++) rgba.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    return encodeRgbaPng(width, height, rgba);
  };
  const source = draw(21, 12, 2);
  const preview = draw(20, 12, 2);
  const aligned = alignPngPair(source, preview, 1);
  assert.equal(decodeRgbaPng(aligned.source).width, 20);
  assert.equal(compareComponentPngs(aligned.source, aligned.preview).status, "matched");
  assert.equal(compareComponentPngs(source, preview).status, "evidence-missing");
  const scaled = alignPngPair(source, draw(10, 6, 1), 2);
  assert.equal(decodeRgbaPng(scaled.preview).width, 20);
  const cropped = decodeRgbaPng(cropPng(source, { x: 4, y: 4, width: 8, height: 4 }));
  assert.deepEqual([cropped.width, cropped.height, cropped.rgba[0]], [8, 4, 0]);
});

test("comparison uses only unmasked pixels, reports their share, and locates the differing area", () => {
  const image = (paint: (x: number, y: number) => number) => {
    const rgba = new Uint8Array(64 * 64 * 4);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const value = paint(x, y);
        rgba.set([value, value, value, 255], (y * 64 + x) * 4);
      }
    }
    return encodeRgbaPng(64, 64, rgba);
  };
  const source = image(() => 255);
  // The left half differs only under a mask that covers 50% of the image.
  const maskedChange = image((x) => x < 32 ? 0 : 255);
  const masks = [{ x: 0, y: 0, width: 32, height: 64 }];
  const masked = compareComponentPngs(source, maskedChange, { masks });
  assert.equal(masked.status, "matched", "masks above 5% no longer skip the comparison");
  assert.equal(masked.unmaskedShare, 29 / 64, "the mask and its 3-pixel band are left out");
  const changed = compareComponentPngs(source, image((x, y) => x >= 40 && x < 56 && y >= 16 && y < 48 ? 0 : 255), { masks });
  assert.equal(changed.status, "differences-found");
  assert.deepEqual(changed.hotspots?.[0], { x: 32, y: 16, width: 32, height: 32, differingPixels: 512 });
  const covered = compareComponentPngs(source, maskedChange, { masks: [{ x: 0, y: 0, width: 64, height: 64 }] });
  assert.equal(covered.status, "evidence-missing");
});
