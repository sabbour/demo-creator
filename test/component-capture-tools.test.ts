import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type CDPSession } from "playwright-core";
import {
  captureComponentBreakpoints,
  captureComponentFonts,
  captureComponentSnapshot,
  capturePairedComponentSnapshot,
  captureComponentState,
  componentCaptureToolDefinitions,
  observeComponentOpenState,
  pairedComponentStructureDataGap,
  captureComponentStyles,
  compareComponentPngs,
  comparePatternStructure,
  compareTextRuns,
  compactComponentCaptureResult,
  compactComponentCssResult,
  captureReusedComponentRead,
  encodeRgbaPng,
  withTextCheck,
} from "../src/main/component-capture-tools.js";
import { previewStructureScript } from "../src/main/pack-preview-renderer-host.js";
import {
  packFullyMaskedComparisonReasonV1,
  packFullyMaskedComparisonRecoveryV1,
} from "../src/shared/pack-usability.js";

test("paired component capture links open-state structure to its image operation and redacts private values", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
    await page.setContent(`<button id="opener" aria-expanded="true">Open</button>
      <section id="menu" role="menu">
        <div role="menuitem" style="color: rgb(10, 20, 30); padding: 8px">First</div>
        <div role="menuitem">Private ada@example.test</div>
        <label>Owner email <input value="owner-secret@example.test"></label>
      </section>`);
    let revision = 1;
    const result = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#menu" },
      observe: async () => ({
        snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision },
        scopeKey: "pack",
        selector: "#menu",
        viewport: { width: 320, height: 240, scale: 1 },
      }),
      capture: async () => {
        assert.equal(await page.locator("#opener").getAttribute("aria-expanded"), "true");
        return { bytes: "image" };
      },
    });
    assert.equal(result.capture.bytes, "image");
    assert.equal(result.structure.status, "paired");
    assert.equal(result.structure.observation?.revision, 1);
    const nodes = result.structure.data?.nodes as Array<Record<string, unknown>>;
    assert.deepEqual(
      nodes.filter((node) => node.attributes &&
        (node.attributes as Record<string, string>).role === "menuitem")
        .map((node) => node.text),
      ["First", "Private alex@contoso.example"],
    );
    assert.doesNotMatch(JSON.stringify(result.structure), /owner-secret@example\.test/u);
    const styles = result.structure.data?.styles as Array<Record<string, string>>;
    assert.ok(styles.some((style) =>
      style.color === "rgb(10, 20, 30)" && style["padding-top"] === "8px"));
  } finally {
    await browser.close();
  }
});

test("viewport pairing rejects a scroll change while explicit body capture keeps the element limit", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 360 } });
    await page.setContent(`<header>Dashboard</header><main style="height:1200px">
      <div style="height:40px;overflow:hidden">
        <h2 style="margin:20px 0 0;height:40px">Partly visible</h2>
        <h3>Clipped</h3>
      </div>${"<div><span>Repeated content</span></div>".repeat(80)}</main>`);
    const observe = async () => ({
      snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: 1 },
      scopeKey: "pack",
      selector: "body",
      viewport: { width: 480, height: 360, scale: 1 },
    });
    const capture = () => page.screenshot();
    const target = { selector: "body", projection: "viewport-layout" as const };
    const still = await capturePairedComponentSnapshot({ page, target, observe, capture });
    assert.equal(still.structure.status, "paired", still.structure.gap);
    const regions = still.structure.data?.nodes as Array<{ tag: string; bounds: { height: number } }>;
    assert.equal(regions.find((node) => node.tag === "h2")?.bounds.height, 20);
    assert.equal(regions.some((node) => node.tag === "h3"), false);
    const component = await capturePairedComponentSnapshot({ page, target: { selector: "body" }, observe, capture });
    assert.equal(component.structure.status, "gap");
    assert.match(component.structure.gap ?? "", /structural read reached its limit/u);
    const moved = await capturePairedComponentSnapshot({
      page,
      target,
      observe,
      capture: async () => {
        await page.evaluate(() => window.scrollTo(0, 400));
        return capture();
      },
    });
    assert.equal(moved.structure.status, "gap");
    assert.equal(moved.structure.targetChanged, true);
    assert.equal(moved.structure.data, undefined);
    assert.ok(moved.capture.byteLength > 0);
  } finally {
    await browser.close();
  }
});

test("paired component capture keeps selected-root depth and retained parent indexes local to the subtree", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
    await page.setContent(`<div><div><div><div><div><div><div><div>
      <section id="deep-root" data-demo-target="deep" style="color:rgb(12, 34, 56);padding:3px">
        <button data-demo-target="deep-child">Deep</button>
      </section>
    </div></div></div></div></div></div></div></div>`);
    const observation = {
      snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: 1 },
      scopeKey: "pack",
      selector: "#deep-root",
      viewport: { width: 320, height: 240, scale: 1 },
    };
    const deep = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#deep-root" },
      observe: async () => observation,
      capture: async () => ({ bytes: "deep-image" }),
    });
    assert.equal(deep.structure.status, "paired");
    const deepNodes = deep.structure.data?.nodes as Array<Record<string, unknown>>;
    assert.equal(deepNodes.length, 2);
    assert.equal(deepNodes[0]?.parentIndex, null);
    assert.equal(deepNodes[1]?.parentIndex, 0);
    assert.equal(
      (deep.structure.data?.styles as Array<Record<string, string>>)[deepNodes[0]?.styleIndex as number]?.color,
      "rgb(12, 34, 56)",
    );
    const leaf = await capturePairedComponentSnapshot({
      page,
      target: { selector: '[data-demo-target="deep-child"]' },
      observe: async () => ({
        ...observation,
        selector: '[data-demo-target="deep-child"]',
        snapshot: { ...observation.snapshot, revision: 2 },
      }),
      capture: async () => ({ bytes: "leaf-image" }),
    });
    assert.equal(leaf.structure.status, "paired");
    assert.equal((leaf.structure.data?.nodes as unknown[]).length, 1);

    await page.setContent(`<section id="root" data-demo-target="root" style="width:280px;height:180px">
      <div data-demo-target="hidden" style="display:none"><span data-demo-target="hidden-child">Hidden</span></div>
      <div data-demo-target="zero" style="width:0;height:0">
        <span data-demo-target="after-zero" style="display:block;width:20px;height:20px">Visible overflow</span>
      </div>
      <div data-demo-target="depth-1"><div data-demo-target="depth-2"><div data-demo-target="depth-3">
        <div data-demo-target="depth-4"><div data-demo-target="depth-5">
          <span data-demo-target="depth-6">Too deep</span>
        </div></div>
      </div></div></div>
      <button data-demo-target="sibling">Sibling</button>
    </section>`);
    const tree = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#root" },
      observe: async () => ({ ...observation, selector: "#root", snapshot: { ...observation.snapshot, revision: 3 } }),
      capture: async () => ({ bytes: "tree-image" }),
    });
    assert.equal(tree.structure.status, "paired");
    const nodes = tree.structure.data?.nodes as Array<{ parentIndex: number | null; attributes: Record<string, string> }>;
    const indexOf = (target: string) => nodes.findIndex((node) => node.attributes["data-demo-target"] === target);
    assert.equal(indexOf("depth-5") >= 0, true);
    assert.equal(indexOf("depth-6"), -1);
    assert.equal(indexOf("hidden"), -1);
    assert.equal(indexOf("hidden-child"), -1);
    assert.equal(indexOf("zero"), -1);
    assert.equal(nodes[indexOf("after-zero")]?.parentIndex, indexOf("root"));
    assert.equal(nodes[indexOf("sibling")]?.parentIndex, indexOf("root"));
  } finally {
    await browser.close();
  }
});

test("paired component structure requires one root and earlier parent indexes", () => {
  const style = { color: "red" };
  const valid = {
    nodes: [
      { parentIndex: null, styleIndex: 0 },
      { parentIndex: 0, styleIndex: 0 },
    ],
    styles: [style],
  };
  assert.equal(pairedComponentStructureDataGap(valid), null);
  assert.match(pairedComponentStructureDataGap({
    nodes: [
      { parentIndex: null, styleIndex: 0 },
      { parentIndex: null, styleIndex: 0 },
    ],
    styles: [style],
  }) ?? "", /could not read/u);
  assert.match(pairedComponentStructureDataGap({
    nodes: [
      { parentIndex: null, styleIndex: 0 },
      { parentIndex: 1, styleIndex: 0 },
    ],
    styles: [style],
  }) ?? "", /could not read/u);
  assert.match(pairedComponentStructureDataGap({
    nodes: [
      { parentIndex: null, styleIndex: 0 },
      { parentIndex: 2, styleIndex: 0 },
    ],
    styles: [style],
  }) ?? "", /could not read/u);
  assert.match(pairedComponentStructureDataGap({
    nodes: [{ parentIndex: null, styleIndex: 0 }],
    styles: [{ color: "" }],
  }) ?? "", /could not read/u);
});

test("truncated capture suggests uncovered sibling regions before covered descendants", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<main id="catalog">${Array.from({ length: 4 }, (_, section) =>
      `<section data-section="${section}">${Array.from({ length: 60 }, (_, row) =>
        `<button>Row ${row}</button>`).join("")}</section>`).join("")}</main>`);
    const paired = await capturePairedComponentSnapshot({
      page, target: { selector: "#catalog" },
      observe: async () => ({
        snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: 1 },
        scopeKey: "pack", selector: "#catalog", viewport: { width: 800, height: 600, scale: 1 },
      }),
      capture: async () => "image",
    });
    assert.equal(paired.structure.status, "gap");
    const targets = paired.structure.captureTargets ?? [];
    assert.equal(targets.length, 4);
    for (const target of targets) {
      const section = await page.locator(target.selector).evaluate((element) =>
        element.closest("section")?.getAttribute("data-section"));
      assert.notEqual(section, null);
    }
    const sections = await Promise.all(targets.map((target) => page.locator(target.selector).evaluate((element) =>
      element.closest("section")?.getAttribute("data-section"))));
    assert.deepEqual([...new Set(sections)].sort(), ["0", "1", "2", "3"]);
  } finally { await browser.close(); }
});

test("paired component capture reports empty evidence as gaps while preserving screenshots", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
    await page.setContent(`<section id="root" style="width:100px;height:40px;color:red">Root</section>`);
    const observation = {
      snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: 1 },
      scopeKey: "pack",
      selector: "#root",
      viewport: { width: 320, height: 240, scale: 1 },
    };
    await page.evaluate(() => {
      const root = document.querySelector("#root") as HTMLElement;
      root.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    });
    const empty = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#root" },
      observe: async () => observation,
      capture: async () => ({ bytes: "empty-image" }),
    });
    assert.equal(empty.capture.bytes, "empty-image");
    assert.equal(empty.structure.status, "gap");
    assert.match(empty.structure.gap ?? "", /Demo Creator could not read the selected element/u);

    await page.evaluate(() => {
      const root = document.querySelector("#root") as HTMLElement;
      delete (root as unknown as { getBoundingClientRect?: () => DOMRect }).getBoundingClientRect;
      const getStyle = window.getComputedStyle;
      window.getComputedStyle = (element: Element, pseudoElement?: string | null) => {
        const style = getStyle(element, pseudoElement);
        Object.defineProperty(style, "getPropertyValue", { value: () => "" });
        return style;
      };
    });
    const emptyStyle = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#root" },
      observe: async () => observation,
      capture: async () => ({ bytes: "empty-style-image" }),
    });
    assert.equal(emptyStyle.capture.bytes, "empty-style-image");
    assert.equal(emptyStyle.structure.status, "gap");
    assert.match(emptyStyle.structure.gap ?? "", /Demo Creator could not read the selected element/u);
  } finally {
    await browser.close();
  }
});

test("paired component capture keeps its image but reports stale, failed, and truncated metadata as gaps", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
    await page.setContent(`<meta name="build-id" content="fixture-1"><section id="menu">${Array.from({ length: 60 }, (_, index) =>
      `<div role="menuitem">Row ${index}</div>`).join("")}</section>`);
    const observe = (revision: () => number) => async () => ({
      snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: revision() },
      scopeKey: "pack",
      selector: "#menu",
      viewport: { width: 320, height: 240, scale: 1 },
    });
    let staleRevision = 1;
    const stale = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#menu" },
      observe: observe(() => staleRevision),
      capture: async () => {
        staleRevision++;
        return { bytes: "image-stale" };
      },
    });
    assert.equal(stale.capture.bytes, "image-stale");
    assert.equal(stale.structure.status, "gap");
    assert.equal(stale.structure.targetChanged, true);
    assert.match(stale.structure.gap ?? "", /changed/u);

    const truncated = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#menu" },
      observe: observe(() => 2),
      capture: async () => ({ bytes: "image-truncated" }),
    });

    assert.equal(truncated.structure.status, "gap");
    assert.equal(truncated.structure.data?.truncated, true);
    assert.match(truncated.structure.gap ?? "", /limit/u);
    assert.equal(truncated.structure.captureTargets?.length, 4);
    assert.ok(truncated.structure.captureTargets?.every((target) => !target.selector.includes("#") &&
      target.selector.length <= 256));

    const failed = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#missing" },
      observe: async () => ({ ...await observe(() => 3)(), selector: "#missing" }),
      capture: async () => ({ bytes: "image-only" }),
    });
    assert.equal(failed.capture.bytes, "image-only");
    assert.equal(failed.structure.status, "gap");
    assert.equal(failed.structure.siteBuildId, "fixture-1");

    let release!: () => void;
    const stalledRead = new Promise<void>((resolve) => { release = resolve; });
    const timed = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#menu" },
      readTimeoutMs: 30,
      observe: async () => {
        await stalledRead;
        return observe(() => 4)();
      },
      capture: async () => ({ bytes: "image-timeout" }),
    });
    release();
    assert.equal(timed.capture.bytes, "image-timeout");
    assert.match(timed.structure.gap ?? "", /timed out/u);
  } finally {
    await browser.close();
  }
});

test("identical failing measurements do not repeat expensive work; changed observations and targets proceed", async () => {
  const page = {} as import("playwright-core").Page;
  let revision = 1;
  let calls = 0;
  let missing = true;
  const observe = async () => ({
    snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision },
    selector: "#region", viewport: { width: 800, height: 600, scale: 1 }, scopeKey: "pack:test",
  });
  const read = (selector = "#region") => captureReusedComponentRead({
    page, readType: "snapshot", target: { selector }, options: {}, observe, compact: (value) => value,
    capture: async () => {
      calls++;
      if (missing) throw new Error("The component selector must match exactly one visible region (matched 0 elements).");
      return JSON.stringify({ measured: true });
    },
  });
  await assert.rejects(read(), /matched 0/u);
  await assert.rejects(read(), /matched 0/u);
  assert.equal(calls, 1);
  missing = false;
  revision++;
  assert.equal(JSON.parse(await read()).measured, true);
  assert.equal(calls, 2);
  assert.equal(JSON.parse(await read("#another")).measured, true);
  assert.equal(calls, 3);
});

test("a single hidden selector is not measured", async () => {
  await fixture(async (page) => {
    await page.setContent(`<section id="hidden" style="visibility:hidden">Hidden</section>`);
    await assert.rejects(captureComponentStyles(page, "#hidden"), /hidden element/u);
    await assert.rejects(captureComponentSnapshot(page, "#hidden"), /hidden element/u);
  });
});

test("paired component capture stores complete structure above the agent output limit", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
    await page.setContent(`<section id="menu">${Array.from({ length: 36 }, (_, index) =>
      `<button style="color:rgb(${index},${index + 1},${index + 2});margin:${index}px;` +
      `padding:${index + 1}px;border:${index + 2}px solid rgb(${index + 3},0,0)">` +
      `Row ${index} ${"x".repeat(700)}</button>`).join("")}</section>`);
    const raw = await captureComponentSnapshot(page, "#menu");
    assert.equal(JSON.parse(raw).truncated, true);

    const paired = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#menu" },
      observe: async () => ({
        snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: 1 },
        scopeKey: "pack",
        selector: "#menu",
        viewport: { width: 320, height: 240, scale: 1 },
      }),
      capture: async () => ({ bytes: "image" }),
    });
    assert.equal(paired.structure.status, "paired");
    assert.equal((paired.structure.data?.nodes as unknown[]).length, 37);
    assert.equal(paired.structure.captureTargets?.length, 4);
  } finally {
    await browser.close();
  }
});

test("reuses browser capture results by revision and stable evidence id", async () => {
  const page = {} as import("playwright-core").Page;
  let revision = 4;
  let captures = 0;
  const observe = async (_page: import("playwright-core").Page, target: { elementId?: string; selector?: string }) => ({
    snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision },
    selector: target.elementId === "7" ? "#stable" : target.selector ?? "#stable",
    viewport: { width: 800, height: 600, scale: 1 },
    scopeKey: "pack:test",
  });
  const read = () => captureReusedComponentRead({
    page,
    readType: "styles",
    target: { elementId: "7" },
    options: {},
    capture: async () => {
      captures += 1;
      return JSON.stringify({ element: { properties: { color: "red" } } });
    },
    compact: compactComponentCaptureResult,
    observe,
  });
  const first = JSON.parse(await read());
  assert.equal(captures, 1);
  assert.equal(first.evidenceId.startsWith("capture-4-"), true);
  const repeated = JSON.parse(await read());
  assert.equal(repeated.evidenceId, first.evidenceId);
  assert.equal(repeated.cachedResult, true);
  assert.deepEqual(repeated.element, { styleIndex: 0 });
  const detail = JSON.parse(await captureReusedComponentRead({
    page, readType: "styles", options: {}, resultId: first.evidenceId,
    capture: async () => { throw new Error("must not recapture"); },
    compact: compactComponentCaptureResult, observe,
  }));
  assert.deepEqual(detail.element.properties, { color: "red" });
  revision += 1;
  await assert.rejects(captureReusedComponentRead({
    page, readType: "styles", options: {}, resultId: first.evidenceId,
    capture: async () => "", compact: compactComponentCaptureResult, observe,
  }), /stale/u);
});

test("frame captures bypass snapshot reuse and resultId replay", async () => {
  const page = {} as import("playwright-core").Page;
  let captures = 0;
  const observe = async () => ({
    snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: 1 },
    selector: "#inside-frame",
    viewport: { width: 800, height: 600, scale: 1 },
    scopeKey: "pack:test",
  });
  const read = () => captureReusedComponentRead({
    page,
    readType: "styles",
    target: { selector: "#inside-frame", frame: "1" },
    options: {},
    capture: async () => JSON.stringify({ count: ++captures }),
    compact: (value) => value,
    observe,
  });
  assert.equal(JSON.parse(await read()).count, 1);
  assert.equal(JSON.parse(await read()).count, 2);
  await assert.rejects(captureReusedComponentRead({
    page,
    readType: "styles",
    resultId: "capture-1-frame",
    options: {},
    capture: async () => "",
    compact: (value) => value,
    observe,
  }), /unavailable/u);
});

test("compact capture payloads deduplicate styles and css declarations under the size cap", () => {
  const styles = compactComponentCaptureResult(JSON.stringify({
    elements: Array.from({ length: 20 }, () => ({ properties: { display: "flex", color: "red" } })),
  }));
  const parsed = JSON.parse(styles);
  assert.equal(parsed.styles.length, 1);
  assert.ok(parsed.elements.every((item: { styleIndex: number }) => item.styleIndex === 0));
  assert.ok(Buffer.byteLength(styles) <= 18_000);

  const css = compactComponentCssResult(JSON.stringify({
    elements: [{
      rules: Array.from({ length: 20 }, () => ({
        declarations: [{ name: "color", value: "red", important: true }],
      })),
    }],
  }));
  const cssValue = JSON.parse(css);
  assert.equal(cssValue.declarations.length, 1);
  assert.ok(cssValue.elements[0].rules.every((rule: { declarationIndexes: number[] }) =>
    rule.declarationIndexes[0] === 0));
  assert.ok(Buffer.byteLength(css) <= 18_000);
});

test("capture reuse keeps independent read writes ordered on the same page key", async () => {
  const page = {} as import("playwright-core").Page;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  let active = 0;
  let maximum = 0;
  const observe = async () => ({
    snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: 1 },
    selector: "#one",
    viewport: { width: 800, height: 600, scale: 1 },
    scopeKey: "pack:test",
  });
  const read = () => captureReusedComponentRead({
    page,
    readType: "styles",
    target: { selector: "#one" },
    options: {},
    capture: async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      await gate;
      active -= 1;
      return JSON.stringify({ properties: {} });
    },
    compact: compactComponentCaptureResult,
    observe,
  });
  const first = read();
  const second = read();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(maximum, 1);
  finish();
  const [one, two] = await Promise.all([first, second]);
  assert.equal(JSON.parse(one).evidenceId, JSON.parse(two).evidenceId);
});

const layoutFixture = `<!doctype html><style>
  body { margin:0; } .region { border: 1px solid transparent; } #command { display:flex; gap:12px; margin-bottom:8px; }
  .columns { display:grid; grid-template-columns: 1fr 1fr; column-gap:16px; }
  fieldset { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
  .sticky { position:sticky; top:0; } .scroll { height:120px; overflow:auto; }
</style><main id="page" data-region-role="page">
  <header class="region" data-region-role="header" data-component-id="header"></header>
  <section class="region" data-region-role="command-bar" id="command"><button data-component-id="new-button">New</button><button>Refresh</button></section>
  <section class="region" data-region-role="filters" id="filters"><input data-component-id="filter-input" aria-label="Filter"></section>
  <section class="region columns scroll" data-region-role="content" id="content">
    <article data-component-id="result-grid" class="sticky">Grid</article>
  </section>
</main>`;

async function fixture<T>(run: (page: import("playwright-core").Page) => Promise<T>): Promise<T> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(`<!doctype html>
      <style>
        :root { --primary: #0078d4; --space: 12px; }
        body { margin: 0; font-family: Arial, sans-serif; }
        #component { color: var(--primary); padding: var(--space); font-family: "Fixture Face", Arial, sans-serif; }
        #component button { width: 180px; height: 32px; background: #0078d4; color: white;
          position: relative; z-index: 4; transition: opacity 160ms ease-out 20ms; }
        #component button:hover { background: #005a9e; }
        #component button:focus { outline: 3px solid #000; }
        #menu { display: none; height: 40px; }
        #component[data-open="true"] #menu { display: block; }
        @media (max-width: 480px) { #component button { width: 100px; } }
      </style>
      <section id="component" aria-label="Resource controls">
        <button id="open" aria-expanded="false">Open</button>
        <div id="menu" role="menu"><span>Resource details</span></div>
        <p>Subscription: private-tenant</p>
        <input type="password" value="secret-value" aria-label="Secret field">
        <form><button id="form-open" aria-expanded="false">Submit form</button></form>
      </section>
      <script>
        document.querySelector("#component").addEventListener("click", () => {
          const root = document.querySelector("#component");
          root.dataset.open = root.dataset.open === "true" ? "false" : "true";
          document.querySelector("#open").setAttribute("aria-expanded", root.dataset.open === "true");
        });
      </script>`);
    return await run(page);
  } finally {
    await browser.close();
  }
}

test("extracts measured values and font declarations from a local component fixture", async () => {
  await fixture(async (page) => {
    const styles = JSON.parse(await captureComponentStyles(page, "#component"));
    assert.equal(styles.elements[0].properties["padding-top"], "12px");
    assert.equal(styles.elements[0].properties.color, "rgb(0, 120, 212)");
    const button = styles.elements.find((element: { tag: string }) => element.tag === "button");
    assert.equal(button.properties["z-index"], "4");
    assert.equal(button.properties["transition-duration"], "0.16s");
    assert.equal(button.properties["transition-delay"], "0.02s");
    assert.equal(button.properties["transition-timing-function"], "ease-out");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(JSON.parse(await captureComponentStyles(page, "#component")).prefersReducedMotion, true);
    assert.ok(styles.customPropertyLinks.includes("--primary"));
    assert.ok(styles.customPropertyLinks.includes("--space"));

    const fonts = JSON.parse(await captureComponentFonts(page, "#component"));
    assert.deepEqual(fonts.declared[0].declaredStack, ['"Fixture Face"', "Arial", "sans-serif"]);
    assert.ok(
      typeof fonts.declared[0].renderedFace === "string",
      JSON.stringify(fonts.declared[0]) + JSON.stringify(fonts.fontEvidence),
    );
  });
});

test("font capture falls back when fonts.ready and CSS.enable stall", async (t) => {
  await fixture(async (page) => {
    await page.evaluate(`Object.defineProperty(document, "fonts", {
      configurable: true,
      value: {
        ready: new Promise(function () {}),
        check: function () { return false; },
        forEach: function () {}
      }
    })`);
    const context = page.context();
    const realSession = await context.newCDPSession(page);
    let detached = false;
    t.mock.method(context, "newCDPSession", async () => ({
      on: realSession.on.bind(realSession),
      send: ((method: string, params?: Record<string, unknown>) =>
        method === "CSS.enable"
          ? new Promise(() => undefined)
          : realSession.send(method as never, params as never)) as CDPSession["send"],
      detach: async () => {
        detached = true;
        await realSession.detach();
      },
    }) as CDPSession);

    const started = Date.now();
    const result = JSON.parse(await captureComponentFonts(page, "#component"));
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 15_000 && elapsed < 22_000, `font capture took ${elapsed}ms`);
    assert.equal(detached, true);
    assert.equal(result.fontEvidence.source, "declared-font-stacks");
    assert.ok(result.declared.length > 0);
  });
});

test("component selector errors report no matches and multiple matches", async () => {
  await fixture(async (page) => {
    const captures = [
      (selector: string) => captureComponentStyles(page, selector),
      (selector: string) => captureComponentFonts(page, selector),
      (selector: string) => captureComponentSnapshot(page, selector),
      (selector: string) => captureComponentSnapshot(page, selector, "layout"),
    ];
    for (const capture of captures) {
      await assert.rejects(
        capture(".missing"),
        {
          message: "The component selector must match exactly one visible region (matched 0 elements; check if the element is inside a frame or still loading).",
        },
      );
      await assert.rejects(
        capture("button"),
        {
          message: "The component selector must match exactly one visible region (matched 2 elements; narrow the selector to 1 element, or pass \"body\" for a layout read).",
        },
      );
    }
  });
});

test("component selectors support exact named roles with a visible filter", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<section role="region" aria-label="Resource groups" hidden>Hidden</section>
      <section role="region" aria-label="Resource groups">Visible</section>`);
    const result = JSON.parse(await captureComponentStyles(
      page,
      'region[name="Resource groups"]:visible',
    ));
    assert.equal(result.elements.length, 1);
    assert.equal(result.elements[0]?.tag, "section");
  } finally {
    await browser.close();
  }
});

test("component captures accept top as the top-page frame alias", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<section id="surface">Resource groups</section>`);
    const result = JSON.parse(await captureComponentStyles(page, "#surface", { frame: "top" }));
    assert.equal(result.frame, undefined);
    assert.equal(result.elements[0]?.tag, "section");
  } finally {
    await browser.close();
  }
});

test("component tool schemas explain how selectors are scoped", () => {
  const definitions = componentCaptureToolDefinitions({
    compare: async () => {
      throw new Error("Not used.");
    },
  });
  const selectors = definitions.flatMap((definition) => {
    const selector = definition.properties.selector as { description?: string } | undefined;
    return selector ? [selector.description] : [];
  });
  assert.equal(selectors.length, 6);
  assert.ok(selectors.every((description) =>
    description === "A selector accepted directly by Playwright Locator, matching exactly 1 visible element. " +
      "Prefer an elementId from browser_snapshot. Do not pass locator code or options such as exact=true. " +
      "For a mode: \"layout\" page read, pass \"body\"."));
});

test("component reads prefer an element ID when a stale broad selector is also supplied", async () => {
  await fixture(async (page) => {
    const definitions = componentCaptureToolDefinitions({
      captureObservation: async (_page, target) => ({
        snapshot: { browserId: "browser", tabId: "tab", documentKey: "doc", revision: 1 },
        selector: target.elementId === "7" ? "#component" : target.selector ?? "#component",
        viewport: { width: 800, height: 600, scale: 1 },
        scopeKey: "pack:test",
      }),
      compare: async () => { throw new Error("Not used."); },
    });
    const styles = definitions.find((item) => item.name === "browser_component_styles")!;
    assert.ok(styles.source !== "saved-evidence");
    const result = JSON.parse(await styles.run(page, {
      elementId: "7",
      selector: "button",
    }));
    assert.equal(result.elements[0].tag, "section");
  });
});

test("snapshots component structure and restores hover, focus, and open states", async () => {
  await fixture(async (page) => {
    const snapshotText = await captureComponentSnapshot(page, "#component");
    assert.doesNotMatch(snapshotText, /secret-value/u);
    assert.doesNotMatch(snapshotText, /private-tenant/u);
    assert.doesNotMatch(snapshotText, /"role":"menu"/u);

    const hover = JSON.parse(await captureComponentState(page, "#open", "hover"));
    assert.match(JSON.stringify(hover), /rgb\(0, 90, 158\)/u);
    assert.equal(await page.locator("#open").evaluate((element) => element.matches(":hover")), false);
    const focus = JSON.parse(await captureComponentState(page, "#open", "focus"));
    assert.match(JSON.stringify(focus), /3px/u);
    assert.equal(focus.focusVisible, true);
    await assert.rejects(
      captureComponentState(page, "#component", "open", "#form-open"),
      /cannot establish that this open action is safe/u,
    );
    const open = JSON.parse(await captureComponentState(page, "#component", "open", "#open"));
    assert.match(JSON.stringify(open), /Resource details/u);
    assert.equal(await page.locator("#component").getAttribute("data-open"), "false");
  });
});

test("samples responsive widths and restores the original viewport", async () => {
  await fixture(async (page) => {
    const original = page.viewportSize();
    const result = JSON.parse(await captureComponentBreakpoints(
      page,
      "#component",
      [320, 800],
    ));
    assert.equal(result.samples[0].geometry.bounds.width, 320);
    assert.equal(result.samples[1].geometry.bounds.width, 800);
    assert.equal(result.restored, true);
    assert.deepEqual(page.viewportSize(), original);
  });
});

test("compares lossless screenshots at the shared five-percent differing-pixel limit", async () => {
  await fixture(async (page) => {
    await page.setViewportSize({ width: 100, height: 100 });
    await page.setContent(`<style>
      html,body { margin: 0; width: 100px; height: 100px; background: white; }
      #change { width: 10px; height: 10px; background: white; }
    </style><div id="change"></div>`);
    const source = await page.screenshot({ type: "png" });
    await page.locator("#change").evaluate((element) =>
      (element as HTMLElement).style.setProperty("background", "black"));
    const onePercentDifferent = await page.screenshot({ type: "png" });
    const pass = compareComponentPngs(source, onePercentDifferent);
    assert.equal(pass.status, "matched");
    assert.ok(Math.abs(pass.differingPixelRatio! - 0.01) < 0.00001);

    await page.locator("#change").evaluate((element) => {
      (element as HTMLElement).style.width = "11px";
    });
    const overLimit = compareComponentPngs(source, await page.screenshot({ type: "png" }));
    assert.equal(overLimit.status, "matched");
    const tooLarge = compareComponentPngs(source, syntheticPng(100, 100, (x, y) =>
      x >= 0 && x < 6 && y >= 0 && y < 100 ? 0 : 255));
    assert.equal(tooLarge.status, "differences-found");
    assert.ok(overLimit.overlayPng);
  });
});

function syntheticPng(width: number, height: number, paint: (x: number, y: number) => number) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = paint(x, y);
      rgba.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return encodeRgbaPng(width, height, rgba);
}

test("does not count anti-aliased text edges or small color shifts as differing pixels", () => {
  const bar = (x: number, y: number) => x >= 5 && x < 15 && y >= 8 && y < 11;
  const source = syntheticPng(20, 20, (x, y) => bar(x, y) ? 0 : 255);
  // A grayscale smoothing row along the bar edge, as one text renderer draws and the other does not.
  const smoothed = syntheticPng(20, 20, (x, y) => bar(x, y) ? 0 : y === 7 && x >= 5 && x < 15 ? 128 : 250);
  const result = compareComponentPngs(source, smoothed);
  assert.equal(result.status, "matched");
  assert.equal(result.differingPixels, 0);
  assert.equal(result.antiAliasedPixels, 10);
  assert.equal(result.colorThreshold, 0.1);

  const block = syntheticPng(20, 20, (x, y) => bar(x, y) || (x < 4 && y < 4) ? 0 : 255);
  const changed = compareComponentPngs(source, block);
  assert.equal(changed.status, "matched");
  assert.equal(changed.differingPixels, 16);
});

test("leaves a three-pixel band around each mask out of the count", () => {
  const mask = { x: 8, y: 8, width: 4, height: 4 };
  const ring = (x: number, y: number) => x >= 5 && x < 15 && y >= 5 && y < 15;
  const source = syntheticPng(20, 20, () => 255);
  const preview = syntheticPng(20, 20, (x, y) => ring(x, y) ? 0 : 255);
  const banded = compareComponentPngs(source, preview, { masks: [mask] });
  assert.equal(banded.status, "matched");
  assert.equal(banded.differingPixels, 0);
  assert.equal(banded.maskedPixels, 16);
  assert.equal(banded.maskBandPixels, 100 - 16);
  assert.equal(banded.comparedPixels, 400 - 100);
  const unbanded = compareComponentPngs(source, preview, { masks: [mask], maskBandPixels: 0 });
  assert.equal(unbanded.status, "differences-found");
  assert.equal(unbanded.comparedPixels, 400 - 16);
});

test("leaves captured text boxes out of the pixel count without a band and keeps the unmasked share", () => {
  const source = syntheticPng(20, 20, () => 255);
  // Letter shapes differ inside the text box only.
  const glyphs = syntheticPng(20, 20, (x, y) => x >= 4 && x < 14 && y >= 4 && y < 8 && (x + y) % 2 ? 0 : 255);
  const textBoxes = [{ x: 4, y: 4, width: 10, height: 4 }];
  const counted = compareComponentPngs(source, glyphs, { textBoxes });
  assert.equal(counted.status, "matched");
  assert.equal(counted.differingPixels, 0);
  assert.equal(counted.textExcludedPixels, 40);
  assert.equal(counted.countedShare, 360 / 400);
  assert.equal(counted.unmaskedShare, 1, "text boxes do not change the unmasked share");
  assert.equal(compareComponentPngs(source, glyphs).status, "matched", "without text boxes the glyphs count against the shared limit");

  // No band around text boxes: a change right beside the box counts against the remaining pixels.
  const beside = syntheticPng(20, 20, (x, y) => x === 14 && y >= 4 && y < 8 ? 0 : 255);
  const besideResult = compareComponentPngs(source, beside, { textBoxes });
  assert.equal(besideResult.differingPixels, 4);
  assert.equal(besideResult.differingPixelRatio, 4 / 360);
  assert.equal(besideResult.status, "matched");

  // Text that covers every unmasked pixel gives no pixel score until a separate text check passes.
  const allText = compareComponentPngs(source, glyphs, { textBoxes: [{ x: 0, y: 0, width: 20, height: 20 }] });
  assert.equal(allText.status, "evidence-missing");
  assert.equal(allText.differingPixelRatio, null);
  assert.equal(allText.unmaskedShare, 1);
  assert.equal(allText.textExcludedPixels, 400);
  assert.equal(allText.textCoversUnmaskedPixels, false);
  assert.match(allText.gap ?? "", /complete source and preview text check/u);
  assert.equal(withTextCheck(allText, null).status, "evidence-missing");
  assert.equal(withTextCheck(allText, { differences: [], complete: false }).status, "evidence-missing");
  const checked = withTextCheck(allText, { differences: [], complete: true });
  assert.equal(checked.status, "matched");
  assert.equal(checked.differingPixelRatio, null);
  assert.equal(checked.textCoversUnmaskedPixels, true);
  const mismatch = withTextCheck(allText, {
    differences: [{ text: "$capture.text.0", property: "missing", source: "0,0", preview: null }], complete: true,
  });
  assert.equal(mismatch.status, "differences-found");
  assert.match(mismatch.gap ?? "", /\$capture\.text\.0.*missing/u);
  const masked = compareComponentPngs(source, glyphs, {
    masks: [{ x: 0, y: 0, width: 20, height: 20 }],
    textBoxes: [{ x: 0, y: 0, width: 20, height: 20 }],
  });
  assert.equal(masked.status, "evidence-missing");
  assert.equal(masked.gap, packFullyMaskedComparisonReasonV1);
  assert.equal(masked.nextStep, packFullyMaskedComparisonRecoveryV1);
  assert.equal(withTextCheck(masked, { differences: [], complete: true }).status, "evidence-missing");
  assert.equal(withTextCheck(masked, { differences: [], complete: true }).nextStep,
    packFullyMaskedComparisonRecoveryV1);
  const partlyMasked = compareComponentPngs(source, glyphs, {
    masks: [{ x: 0, y: 0, width: 4, height: 4 }], maskBandPixels: 0,
    textBoxes: [{ x: 0, y: 0, width: 20, height: 20 }],
  });
  assert.equal(partlyMasked.textExcludedPixels, 384);
  assert.equal(withTextCheck(partlyMasked, { differences: [], complete: true }).status, "matched");
});

test("checks text runs by text, computed style, and a four CSS pixel position tolerance", () => {
  const style = { fontFamily: "\"Segoe UI\", sans-serif", fontSize: "14px", fontWeight: "400", color: "rgb(36, 36, 36)", lineHeight: "20px" };
  const source = [
    { text: "Resource groups", box: { x: 10, y: 4, width: 100, height: 20 }, style },
    { text: "Create", box: { x: 10, y: 40, width: 40, height: 20 }, style },
    { text: "ada@contoso.com", box: { x: 10, y: 70, width: 90, height: 20 }, style, masked: true },
  ];
  const preview = [
    { text: "Resource groups", box: { x: 11, y: 3, width: 100, height: 20 }, style },
    { text: "Create", box: { x: 10, y: 40, width: 40, height: 20 }, style },
    { text: "xxxxxxxxxxxxxxx", box: { x: 10, y: 70, width: 90, height: 20 }, style },
  ];
  assert.deepEqual(compareTextRuns(source, preview), [], "a position shift at or below the limit and masked text pass");

  for (const [property, key, value] of [
    ["font-family", "fontFamily", "Arial"], ["font-size", "fontSize", "15px"], ["font-weight", "fontWeight", "600"],
    ["color", "color", "rgb(0, 0, 0)"], ["line-height", "lineHeight", "22px"],
  ] as const) {
    const changed = preview.map((run) => run.text === "Create" ? { ...run, style: { ...style, [key]: value } } : run);
    assert.deepEqual(compareTextRuns(source, changed), [{
      text: "$capture.text.1", property,
      source: property === "font-family" || property === "color" ? null : style[key],
      preview: property === "font-family" || property === "color" ? null : value,
    }]);
  }
  const familyChanged = preview.map((run) => run.text === "Create"
    ? { ...run, style: { ...style, fontFamily: "Private display family" } } : run);
  const familyCheck = withTextCheck(
    compareComponentPngs(syntheticPng(4, 4, () => 255), syntheticPng(4, 4, () => 255)),
    { differences: compareTextRuns(source, familyChanged) },
  );
  assert.match(familyCheck.gap ?? "", /\$capture\.text\.1 font-family changed/u);
  assert.doesNotMatch(familyCheck.gap ?? "", /Private display family|Segoe UI/u);
  const shifted = preview.map((run) => run.text === "Create" ? { ...run, box: { ...run.box, x: 14.5 } } : run);
  assert.deepEqual(compareTextRuns(source, shifted), [{ text: "$capture.text.1", property: "position", source: "10,40", preview: "14.5,40" }]);
  const renamed = preview.map((run) => run.text === "Create" ? { ...run, text: "New" } : run);
  assert.deepEqual(compareTextRuns(source, renamed).map((item) => item.property), ["missing", "extra"]);

  // A text difference fails the case even when the pixel check passes.
  const pixels = compareComponentPngs(syntheticPng(4, 4, () => 255), syntheticPng(4, 4, () => 255));
  const checked = withTextCheck(pixels, { differences: compareTextRuns(source, renamed) });
  assert.equal(checked.status, "differences-found");
  assert.match(checked.gap ?? "", /\$capture\.text\.1 at 10,40 is missing in the preview/u);
  assert.doesNotMatch(checked.gap ?? "", /Resource groups|Create/u);
  assert.equal(withTextCheck(pixels, { differences: [] }).status, "matched");
});

test("truncated text diagnostics retain a blocking difference after position-only differences", () => {
  const runs = Array.from({ length: 31 }, (_, index) => ({
    text: `Text ${index}`, box: { x: 0, y: index * 20, width: 10, height: 10 },
  }));
  const shifted = runs.map((run) => ({ ...run, box: { ...run.box, x: 5 } }));
  const differences = compareTextRuns(runs, shifted.slice(0, 30));
  assert.equal(differences.length, 30);
  assert.ok(differences.some((item) => item.text === "$capture.text.30" && item.property === "missing"));
  assert.ok(differences.some((item) => item.property === "position"));
});

test("text diagnostics keep repeated source labels distinct and name extra replay runs by position", () => {
  const box = (x: number, y: number) => ({ x, y, width: 40, height: 20 });
  const source = [
    { text: "Repeated label", box: box(10, 10) },
    { text: "Private value", masked: true, box: box(10, 40) },
    { text: "Repeated label", box: box(10, 70) },
  ];
  const replay = [
    { text: "Repeated label", box: box(10, 10) },
    { text: "Another replay value", box: box(10, 100) },
  ];
  const differences = compareTextRuns(source, replay);
  assert.deepEqual(differences, [
    { text: "$capture.text.2", property: "missing", source: "10,70", preview: null },
    { text: "10,100", property: "extra", source: null, preview: "10,100" },
  ]);
  const text = JSON.stringify(differences);
  assert.doesNotMatch(text, /Repeated label|Private value|Another replay value/u);
});

test("captureComponentSnapshot keeps form fields with full styles and neutral synthetic values while scrubbing secrets", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await page.setContent(`<!doctype html>
      <style>
        #portal-blade input, #portal-blade textarea, #portal-blade select, #portal-blade [contenteditable] {
          border: 2px solid #0078d4;
          color: #242424;
          padding: 6px 10px;
          height: 32px;
        }
      </style>
      <section id="portal-blade">
        <label for="f-text">Resource name</label>
        <input id="f-text" type="text" placeholder="Enter resource name" value="prod-aks-cluster-eastus">
        <label for="f-email">Owner email</label>
        <input id="f-email" type="email" placeholder="owner@domain" value="ada@contoso.com" required>
        <label for="f-pass">Client secret</label>
        <input id="f-pass" type="password" value="superSecretPass123" aria-invalid="true">
        <label for="f-sub">Subscription select</label>
        <select id="f-sub" disabled>
          <option value="sub-1" selected>Contoso Production Subscription</option>
          <option value="sub-2">Contoso Dev</option>
        </select>
        <label for="f-notes">Deployment notes</label>
        <textarea id="f-notes" placeholder="Optional notes">Private customer rollout notes</textarea>
        <div id="f-ce-empty" contenteditable="">editable-empty-secret</div>
        <div id="f-ce-plain" contenteditable="plaintext-only"><span>plaintext-descendant-secret</span></div>
        <div><span>Tenant</span><span>Contoso Corp</span></div>
        <dl><dt>Directory</dt><dd>Default Directory Name</dd></dl>
        <div><div><span>Signed in as</span></div><div><strong>Ada Lovelace</strong></div></div>
        <div><span>Account</span><span>corp-prod-acct</span></div>
        <div><span>User</span><span>ada_admin</span></div>
        <div><span>Email</span><span>ada@contoso.com</span></div>
        <div><span>Subscription</span><span>Visual Studio Prod</span></div>
        <p>Token: Bearer superSecretBearerToken99</p>
        <p>JWT: eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sigValue12345</p>
        <p>SAS: https://acct.blob.core.windows.net/c/b?sv=2022-11-02&se=2026-12-01T00:00:00Z&sig=AbCdEf123456%2B%2F%3D</p>
        <p>Hex: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08</p>
        <p>Base64: c2VjcmV0LXRva2VuLXZhbHVlLTEyMzQ1Njc4OTA=</p>
        <p>GUID: 123e4567-e89b-12d3-a456-426614174000</p>
        <p>Visible UI heading</p>
      </section>`);
    const snapshotText = await captureComponentSnapshot(page, "#portal-blade");
    const parsed = JSON.parse(snapshotText) as {
      nodes: Array<{
        tag: string;
        attributes: Record<string, string>;
        text: string;
        value?: string;
        valueReplaced?: boolean;
        properties: Record<string, string>;
      }>;
    };

    for (const secret of [
      "prod-aks-cluster-eastus",
      "superSecretPass123",
      "Contoso Production Subscription",
      "Private customer rollout notes",
      "editable-empty-secret",
      "plaintext-descendant-secret",
      "Contoso Corp",
      "Default Directory Name",
      "Ada Lovelace",
      "corp-prod-acct",
      "ada_admin",
      "ada@contoso.com",
      "Visual Studio Prod",
      "superSecretBearerToken99",
      "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9",
      "2022-11-02",
      "2026-12-01T00:00:00Z",
      "AbCdEf123456",
      "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "c2VjcmV0LXRva2VuLXZhbHVlLTEyMzQ1Njc4OTA=",
      "123e4567-e89b-12d3-a456-426614174000",
    ]) {
      assert.equal(snapshotText.includes(secret), false, `Expected ${secret} to be replaced`);
    }

    const textInput = parsed.nodes.find((n) => n.tag === "input" && n.attributes.type === "text");
    const emailInput = parsed.nodes.find((n) => n.tag === "input" && n.attributes.type === "email");
    const passwordInput = parsed.nodes.find((n) => n.tag === "input" && n.attributes.type === "password");
    const selectEl = parsed.nodes.find((n) => n.tag === "select");
    const textareaEl = parsed.nodes.find((n) => n.tag === "textarea");
    const stylesOf = (n: { properties: Record<string, string>; stylesSameAsIndex?: number }) =>
      n.stylesSameAsIndex === undefined ? n.properties : parsed.nodes[n.stylesSameAsIndex]!.properties;
    const contentEditableHosts = parsed.nodes.filter((n) =>
      n.tag === "div" && Boolean(n.attributes.contenteditable) && stylesOf(n)["border-top-width"] === "2px");
    const replacedEditableNodes = parsed.nodes.filter((n) =>
      n.valueReplaced && /^Sample text/u.test(n.text));

    assert.ok(textInput, "text input retained");
    assert.equal(textInput.attributes.placeholder, "Enter resource name");
    assert.equal(textInput.valueReplaced, true);
    assert.match(textInput.value ?? "", /^Sample text/u);
    assert.equal(textInput.properties["border-top-color"], "rgb(0, 120, 212)");

    assert.ok(emailInput, "email input retained");
    assert.equal(emailInput.attributes.required, "true");
    assert.equal(emailInput.value, "name@example.com");
    assert.equal(emailInput.valueReplaced, true);

    assert.ok(passwordInput, "password input retained");
    assert.equal(passwordInput.attributes["aria-invalid"], "true");
    assert.match(passwordInput.value ?? "", /^•+$/u);
    assert.equal(passwordInput.valueReplaced, true);

    assert.ok(selectEl, "select field retained");
    assert.equal(selectEl.attributes.disabled, "true");
    assert.equal(selectEl.valueReplaced, true);
    assert.match(selectEl.value ?? "", /^Sample option/u);

    assert.ok(textareaEl, "textarea field retained");
    assert.equal(textareaEl.attributes.placeholder, "Optional notes");
    assert.equal(textareaEl.valueReplaced, true);
    assert.match(textareaEl.value ?? "", /^Sample text/u);

    assert.equal(contentEditableHosts.length, 2, "both contenteditable fields retained with styles");
    assert.ok(replacedEditableNodes.length >= 2, "contenteditable text and descendant replaced with neutral synthetic text");
    assert.match(snapshotText, /Resource name/u);
    assert.match(snapshotText, /Visible UI heading/u);
    assert.match(snapshotText, /00000000-0000-0000-0000-000000000000/u);
    assert.match(snapshotText, /Sample Tenant/u);
    assert.match(snapshotText, /Sample Subscription/u);
    assert.match(snapshotText, /Sample Directory/u);
  } finally {
    await browser.close();
  }
});

test("layout snapshot skips a child frame whose body read stalls", async (t) => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.setContent(`<!doctype html>
      <main id="page" data-region-role="page">
        <iframe id="child" srcdoc="<main data-region-role='content'>Child</main>"></iframe>
      </main>`);
    const child = page.frames().find((frame) => frame !== page.mainFrame())!;
    await child.locator("body").waitFor();
    const originalLocator = child.locator.bind(child);
    t.mock.method(child, "locator", (selector: string) => {
      const locator = originalLocator(selector);
      if (selector === "body") {
        t.mock.method(locator, "evaluate", async () => new Promise(() => undefined));
      }
      return locator;
    });

    t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
    const snapshot = captureComponentSnapshot(page, "#page", "layout");
    await Promise.resolve();
    t.mock.timers.tick(5_000);
    const result = JSON.parse(await snapshot);
    assert.equal(result.regions[0].regionId, "page");
    assert.equal(result.frames, undefined);
  } finally {
    t.mock.timers.reset();
    await browser.close();
  }
});

test("captureComponentState rejects form-associated, link, and destructive controls before clicking, prefers open/focus, and restores URL/history changes", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await page.setContent(`<!doctype html>
      <form id="ext-form"></form>
      <section id="controls">
        <button id="ext-form-btn" form="ext-form" aria-expanded="false">Options</button>
        <button id="submit-btn" type="submit" aria-expanded="false">Submit</button>
        <button id="reset-btn" type="reset" aria-expanded="false">Reset</button>
        <div id="wrap-form-child" role="button" aria-expanded="false"><input type="submit" value="Go"></div>
        <a id="link-btn" href="#dest" role="button" aria-expanded="false">Menu</a>
        <div id="wrap-link" role="button" aria-expanded="false"><a href="#dest">Nested link</a></div>
        <button id="del-btn" aria-expanded="false">Delete resource</button>
        <button id="signout-btn" aria-expanded="false" aria-label="Sign out">Account</button>
        <button id="purchase-btn" aria-expanded="false">Purchase plan</button>
        <button id="save-btn" aria-expanded="false">Save changes</button>
        <button id="already-open" aria-expanded="true">Menu open</button>
        <details id="details-open" open><summary>Details</summary><p>Open body</p></details>
        <button id="focus-open" aria-expanded="false">Focus menu</button>
        <div id="focus-panel" style="display:none">Focus content</div>
        <button id="nav-btn" aria-expanded="false">History drift</button>
      </section>
      <script>
        window.__clicks = 0;
        for (const el of document.querySelectorAll("#controls button, #controls [role='button']")) {
          if (el.id !== "nav-btn" && el.id !== "focus-open") {
            el.addEventListener("click", (e) => { e.preventDefault(); window.__clicks++; });
          }
        }
        document.querySelector("#focus-open").addEventListener("focus", () => {
          document.querySelector("#focus-open").setAttribute("aria-expanded", "true");
          document.querySelector("#focus-panel").style.display = "block";
        });
        document.querySelector("#focus-open").addEventListener("blur", () => {
          document.querySelector("#focus-open").setAttribute("aria-expanded", "false");
          document.querySelector("#focus-panel").style.display = "none";
        });
        document.querySelector("#nav-btn").addEventListener("click", () => {
          history.pushState({ step: 2 }, "", "#drifted");
        });
      </script>`);

    for (const unsafeId of [
      "#ext-form-btn",
      "#submit-btn",
      "#reset-btn",
      "#wrap-form-child",
      "#link-btn",
      "#wrap-link",
      "#del-btn",
      "#signout-btn",
      "#purchase-btn",
      "#save-btn",
    ]) {
      await assert.rejects(
        captureComponentState(page, "#controls", "open", unsafeId),
        /cannot establish that this open action is safe/u,
        `Expected ${unsafeId} to be rejected`,
      );
    }
    assert.equal(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks), 0);

    const existing = JSON.parse(await captureComponentState(page, "#controls", "open", "#already-open"));
    assert.equal(existing.source, "existing-open-state");
    assert.equal(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks), 0);

    const detailsOpen = JSON.parse(await captureComponentState(page, "#details-open", "open"));
    assert.equal(detailsOpen.source, "existing-open-state");
    assert.match(JSON.stringify(detailsOpen), /Open body/u);

    const focusOpen = JSON.parse(await captureComponentState(page, "#controls", "open", "#focus-open"));
    assert.equal(focusOpen.source, "keyboard-focus");
    assert.match(JSON.stringify(focusOpen), /Focus content/u);
    assert.equal(await page.locator("#focus-open").getAttribute("aria-expanded"), "false");

    const beforeNavUrl = page.url();
    await assert.rejects(
      captureComponentState(page, "#controls", "open", "#nav-btn"),
      /changed the page URL or history and was restored/u,
    );
    assert.equal(page.url(), beforeNavUrl);
  } finally {
    await browser.close();
  }
});

test("captureComponentState names the open-state refusal reasons and asks for a capture without an interaction", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<div data-testid="search-container"><input aria-label="Search resources"></div>`);
    await page.evaluate(() => {
      (window as unknown as { __clicks: number }).__clicks = 0;
      document.addEventListener("click", () => { (window as unknown as { __clicks: number }).__clicks += 1; }, true);
    });
    await assert.rejects(
      captureComponentState(page, "[data-testid='search-container']", "open"),
      (error: Error) => {
        assert.match(error.message, /cannot establish that this open action is safe/u);
        assert.match(error.message, /contains a form field/u);
        assert.match(error.message, /it is not a button/u);
        assert.match(error.message, /capture it again without an interaction/u);
        return true;
      },
    );
    assert.equal(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks), 0);
  } finally {
    await browser.close();
  }
});

test("captureComponentBreakpoints clears CDP override when viewportSize is null and reports restored truthfully", async () => {
  const browser = await chromium.launch({ headless: true, args: ["--window-size=1440,900"] });
  try {
    const page = await browser.newPage({ viewport: null });
    assert.equal(page.viewportSize(), null);
    await page.setContent(`<!doctype html><div id="box" style="width:100%;height:40px">Responsive</div>`);
    assert.deepEqual(
      await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
      { width: 1440, height: 900 },
    );

    let hostRestoreCalled = 0;
    const restoredResult = JSON.parse(await captureComponentBreakpoints(
      page,
      "#box",
      [360, 720],
      {
        expectedViewport: { width: 1440, height: 900 },
        restoreViewport: async () => {
          hostRestoreCalled++;
          return { width: 1440, height: 900 };
        },
      },
    ));
    assert.equal(hostRestoreCalled, 1);
    assert.equal(restoredResult.restored, true);
    assert.deepEqual(restoredResult.restoredViewport, { width: 1440, height: 900 });
    assert.deepEqual(
      await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
      { width: 1440, height: 900 },
    );
  } finally {
    await browser.close();
  }

  // Truthfully reports restored: false when CDP emulation cannot be cleared and viewport stays resized.
  let widthNow = 1440;
  const fakeNullViewportPage = {
    viewportSize: () => null,
    setViewportSize: async ({ width }: { width: number }) => { widthNow = width; },
    waitForTimeout: async () => {},
    evaluate: async () => ({ width: widthNow, height: 900 }),
    locator: () => ({
      count: async () => 1,
      evaluate: async () => ({
        bounds: { x: 0, y: 0, width: widthNow, height: 40 },
        display: "block",
        wrapping: "wrap-allowed",
        overflowX: "visible",
        overflowY: "visible",
        scrollWidth: widthNow,
        clientWidth: widthNow,
      }),
    }),
    context: () => ({
      newCDPSession: async () => { throw new Error("CDP unavailable"); },
    }),
  } as unknown as import("playwright-core").Page;
  const failedRestore = JSON.parse(await captureComponentBreakpoints(
    fakeNullViewportPage,
    "#box",
    [480],
  ));
  assert.equal(failedRestore.restored, false);
});

test("layout capture records list regions, order, spacing, placement, scroll, and sticky behavior", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.setContent(layoutFixture);
    const parsed = JSON.parse(await captureComponentSnapshot(page, "#page", "layout")) as {
      regions: Array<Record<string, unknown> & { role: string; regionId: string }>;
      componentPlacements: Array<Record<string, unknown> & { componentId: string; regionId: string }>;
      form: { present: boolean };
      density: string;
    };
    assert.deepEqual(parsed.regions.map((region) => region.role),
      ["page", "header", "command-bar", "filters", "content"]);
    assert.ok(parsed.regions.some((region) => region.role === "command-bar" &&
      (region as { spacingToNext?: unknown }).spacingToNext));
    const content = parsed.regions.find((region) => region.role === "content")!;
    assert.equal(content.sticky, false);
    assert.equal((content.scroll as { overflowY: string }).overflowY, "auto");
    assert.equal(parsed.componentPlacements.find((item) => item.componentId === "filter-input")?.regionId,
      "filters");
    assert.ok(parsed.density);
    assert.equal(parsed.form.present, true);
  } finally {
    await browser.close();
  }
});

test("layout capture preserves create wizard fields, groups, labels, validation, actions, and synthetic values", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.setContent(`<main id="wizard" data-region-role="page">
      <nav><span data-wizard-step aria-current="step">Basics</span><span data-wizard-step>Review</span></nav>
      <form data-region-role="form"><fieldset id="details" data-form-group><legend>Details</legend>
        <div class="form-field" data-field><label for="name">Resource name *</label>
          <input id="name" required data-component-id="resource-name" value="prod-private-name" aria-describedby="name-help name-error">
          <span id="name-help">Choose a unique name</span><span id="name-error" role="alert">prod-private-name is invalid</span>
        </div>
        <div class="form-field"><label for="region">Region</label><select id="region" disabled data-component-id="region-field"><option selected>Contoso Prod</option></select></div>
      </fieldset><footer><button data-component-id="back-button">Back</button><button type="submit" data-component-id="next-button">Next</button></footer></form>
    </main>`);
    const parsed = JSON.parse(await captureComponentSnapshot(page, "#wizard", "layout"));
    assert.equal(parsed.form.groups.length, 1);
    assert.equal(parsed.form.steps.length, 2);
    assert.equal(parsed.form.fields.length, 2);
    assert.deepEqual(parsed.form.actions.map((action: { role: string }) => action.role), ["secondary", "primary"]);
    const field = parsed.form.fields.find((item: { placementId: string }) =>
      parsed.componentPlacements.some((placement: { placementId: string; componentId: string }) =>
        placement.placementId === item.placementId && placement.componentId === "resource-name"));
    assert.ok(field.required);
    assert.equal(field.valueReplaced, true);
    assert.match(field.value, /^Sample text/u);
    assert.doesNotMatch(JSON.stringify(parsed), /prod-private-name|Contoso Prod/u);
    assert.equal(field.validation[0].position, "right");
  } finally {
    await browser.close();
  }
});

test("layout capture recognizes overview and settings page region relationships", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    for (const fixture of [
      {
        id: "overview",
        html: `<main id="overview" data-region-role="page">
          <header data-region-role="title"><h1>Resource overview</h1></header>
          <section data-region-role="summary"><article data-component-id="resource-card">Status</article></section>
          <section data-region-role="content" style="display:grid;grid-template-columns:2fr 1fr;gap:24px">
            <article data-component-id="activity-grid">Activity</article>
            <aside data-component-id="health-panel">Health</aside>
          </section>
        </main>`,
        roles: ["page", "title", "summary", "content", "side-panel"],
        placements: ["resource-card", "activity-grid", "health-panel"],
      },
      {
        id: "settings",
        html: `<main id="settings" data-region-role="page">
          <nav data-region-role="navigation" style="position:sticky;top:0"><button>General</button></nav>
          <form data-region-role="form"><fieldset data-form-group><legend>Preferences</legend>
            <label for="enabled">Enabled</label><input id="enabled" type="checkbox" data-component-id="enabled-setting">
          </fieldset><footer data-region-role="action-bar"><button data-component-id="save-settings">Save</button></footer></form>
        </main>`,
        roles: ["page", "navigation", "form", "action-bar"],
        placements: ["button-1", "enabled-setting", "save-settings"],
      },
    ]) {
      await page.setContent(fixture.html);
      const parsed = JSON.parse(await captureComponentSnapshot(page, `#${fixture.id}`, "layout"));
      assert.deepEqual(parsed.regions.map((region: { role: string }) => region.role), fixture.roles);
      if (fixture.id === "overview") {
        assert.match(parsed.regions.find((item: { role: string }) => item.role === "content").gridColumns,
          /^\d/u);
      }
      assert.deepEqual(parsed.componentPlacements.map((item: { componentId: string }) => item.componentId),
        fixture.placements);
      if (fixture.id === "settings") {
        assert.equal(parsed.regions.find((item: { role: string }) => item.role === "navigation").sticky, true);
      }
    }
  } finally {
    await browser.close();
  }
});

test("pattern structural comparison fails on region, placement, and form order", () => {
  const expected = {
    regions: [{ regionId: "header", parentRegionId: null, role: "header" },
      { regionId: "content", parentRegionId: null, role: "content" }],
    placements: [{ placementId: "p1", componentId: "title", regionId: "content", order: 0 }],
    form: {
      groups: [{ groupId: "g1", fieldPlacementIds: ["p1"] }],
      actions: [{ placementId: "p1", role: "primary", order: 0 }],
      steps: [{ stepId: "s1", groupIds: ["g1"], navigationActionPlacementIds: ["p1"] }],
    },
  };
  assert.equal(comparePatternStructure(expected, structuredClone(expected)).status, "matched");
  const reordered = structuredClone(expected);
  reordered.regions.reverse();
  reordered.placements[0]!.regionId = "header";
  reordered.form.actions[0]!.role = "secondary";
  const result = comparePatternStructure(expected, reordered);
  assert.equal(result.status, "differences-found");
  assert.ok(result.differences.some((item) => item.field === "region-order"));
  assert.ok(result.differences.some((item) => item.field === "component-placement"));
  assert.ok(result.differences.some((item) => item.field === "form-action"));
});

const previewStructure = async (html: string) => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(html);
    return await page.evaluate(previewStructureScript) as Record<string, unknown>;
  } finally {
    await browser.close();
  }
};

test("preview structure assigns a wrapped component and its submit action to the Pack placement", async () => {
  const actual = await previewStructure(`<div data-pack-placement="placement-3" data-pack-component="equipment-fields">
    <main data-region-role="main">
      <section data-component-id="equipment-fields">
        <input><select><option>One</option></select><button type="submit">Save</button>
      </section>
    </main>
  </div>`) as {
    placements: Array<{ placementId: string; componentId: string }>;
    form: { actions: Array<{ placementId: string; role: string; order: number }> };
  };
  assert.deepEqual(actual.form.actions, [
    { placementId: "placement-3", role: "primary", order: 0 },
  ]);
  assert.equal(
    actual.placements.find((placement) => placement.placementId === "placement-3")?.componentId,
    "equipment-fields",
  );
});

test("preview structure avoids collisions between wrapper and explicit placement IDs", async () => {
  const actual = await previewStructure(`<div data-pack-placement="placement-3" data-pack-component="equipment-fields">
    <main data-region-role="main">
      <section data-component-id="equipment-fields">
        <input><button type="submit" data-placement-id="placement-3">Save</button>
      </section>
    </main>
  </div>`) as Record<string, any>;
  const placement = actual.placements.find((item: { placementId: string }) =>
    item.placementId === "placement-3");
  assert.equal(actual.placements.filter((item: { placementId: string }) =>
    item.placementId === "placement-3").length, 1);
  assert.equal(placement.componentId, "equipment-fields");
  assert.equal(comparePatternStructure({
    regions: actual.regions,
    placements: [{
      ...placement,
      order: 0,
    }],
    form: {
      groups: [],
      actions: [{ placementId: "placement-3", role: "primary", order: 0 }],
      steps: [],
    },
  }, actual).status, "matched");
});

test("preview structure measures a placement wrapper whose component has no data-component-id", async () => {
  const actual = await previewStructure(`<section id="grid" data-region-role="table" style="position:relative;height:200px">
    <div data-pack-placement="grid-placement" data-pack-component="resource-grid"
      style="position:absolute;left:20px;top:30px;width:300px;height:100px"><table><tr><td>Row</td></tr></table></div>
  </section>`) as { placements: Array<Record<string, any>> };
  const placement = actual.placements.find((item) => item.placementId === "grid-placement");
  assert.equal(placement?.componentId, "resource-grid");
  assert.equal(placement?.regionId, "grid");
  assert.deepEqual(placement?.bounds, { x: 28, y: 38, width: 300, height: 100 });
});

test("preview structure marks the submit text action as primary regardless of DOM order", async () => {
  const actual = await previewStructure(`<main data-region-role="main">
    <button type="button">Cancel</button><button type="submit">Save</button>
  </main>`) as {
    form: { actions: Array<{ placementId: string; role: string; order: number }> };
  };
  assert.deepEqual(actual.form.actions.map(({ role }) => role), ["secondary", "primary"]);
});

test("capture and preview honor explicit form action roles before text heuristics", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<main id="actions" data-region-role="page">
      <button data-component-id="cancel" data-pack-form-action="secondary">Next</button>
      <button data-component-id="review" data-pack-form-action="primary">Review</button>
      <button data-component-id="fallback">Next</button>
    </main>`);
    const captured = JSON.parse(await captureComponentSnapshot(page, "#actions", "layout"));
    const preview = await page.evaluate(previewStructureScript) as {
      form: { actions: Array<{ role: string }> };
    };
    assert.deepEqual(captured.form.actions.map((action: { role: string }) => action.role),
      ["secondary", "primary", "primary"]);
    assert.deepEqual(preview.form.actions.map((action) => action.role),
      ["secondary", "primary", "primary"]);
  } finally {
    await browser.close();
  }
});

test("native wizard steps share current, group, and navigation ownership between capture and preview", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<main id="wizard" data-region-role="page"><div id="step" data-state="current" role="step">
      <fieldset id="group"><legend>Group</legend><input></fieldset><button>Next</button>
    </div></main>`);
    const captured = JSON.parse(await captureComponentSnapshot(page, "#wizard", "layout"));
    const preview = await page.evaluate(previewStructureScript) as {
      form: { steps: Array<{ current: boolean; groupIds: string[]; navigationActionPlacementIds: string[] }>; actions: Array<{ placementId: string }> };
    };
    assert.deepEqual(preview.form.steps, [{
      stepId: "step", current: true, groupIds: ["group"], navigationActionPlacementIds: [preview.form.actions[0]!.placementId],
    }]);
    assert.equal(captured.form.steps[0].current, true);
    assert.deepEqual(captured.form.steps[0].groupIds, ["group"]);
    assert.equal(captured.form.steps[0].navigationActionPlacementIds.length, 1);
  } finally {
    await browser.close();
  }
});

test("preview retains every wrapped placement and action beyond 32 repeated controls", async () => {
  const actual = await previewStructure(`<main data-region-role="page">${Array.from({ length: 33 }, (_, index) =>
    `<div data-pack-placement="placement-${index}" data-pack-component="control" style="height:25px"><button data-component-id="control">Action ${index}</button></div>`).join("")}</main>`) as {
      placements: Array<{ placementId: string }>;
      form: { actions: Array<{ placementId: string }> };
    };
  assert.equal(actual.placements.length, 33);
  assert.equal(actual.form.actions.length, 33);
  assert.equal(actual.form.actions[32]!.placementId, "placement-32");
});

test("capture counts logical wrapped placements instead of their descendant controls", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<main id="page">${Array.from({ length: 49 }, (_, index) =>
      `<div data-pack-placement="placement-${index}" data-pack-component="control" style="height:25px"><div data-component-id="control"><button>Action ${index}</button></div></div>`).join("")}</main>`);
    const captured = JSON.parse(await captureComponentSnapshot(page, "#page", "layout"));
    assert.equal(captured.componentPlacements.length, 49);
    assert.equal(captured.form.actions.length, 49);
    assert.equal(captured.truncated, false);
  } finally {
    await browser.close();
  }
});

test("preview structure limits group fields to input owners", async () => {
  const actual = await previewStructure(`<main data-region-role="main">
    <div data-pack-placement="placement-3" data-pack-component="equipment-fields">
      <fieldset id="equipment">
        <section data-component-id="equipment-fields"><input><button type="submit">Save</button></section>
      </fieldset>
    </div>
  </main>`) as {
    form: { groups: Array<{ groupId: string; fieldPlacementIds: string[] }> };
  };
  assert.deepEqual(actual.form.groups[0]?.fieldPlacementIds, ["placement-3"]);
});

test("pattern structural comparison names missing, misplaced, and misordered items with boxes", () => {
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  const expected = {
    regions: [
      { regionId: "header", parentRegionId: null, role: "header", bounds: box(0, 0, 1280, 40), spacingTokenIds: ["space-s"] },
      { regionId: "toolbar", parentRegionId: null, role: "toolbar", bounds: box(0, 40, 1280, 44) },
      { regionId: "grid", parentRegionId: null, role: "content", bounds: box(0, 84, 1280, 600) },
    ],
    placements: [
      { placementId: "top", componentId: "top-bar", regionId: "header", order: 0, bounds: box(0, 0, 1280, 40) },
      { placementId: "commands", componentId: "command-bar", regionId: "toolbar", order: 1, bounds: box(0, 40, 1280, 44) },
    ],
  };
  const actual = {
    regions: [
      { regionId: "header", parentRegionId: null, role: "header", bounds: box(0, 0, 1280, 40) },
      { regionId: "region-2", parentRegionId: null, role: "content", bounds: box(0, 140, 1280, 600) },
    ],
    placements: [
      { placementId: "placement-1", componentId: "top-bar", regionId: "header", order: 0, bounds: box(0, 0, 1280, 40) },
    ],
  };
  const result = comparePatternStructure(expected, actual);
  const lines = result.differences.map((item) => `${item.field}: ${item.expected} => ${item.actual}`);
  assert.ok(lines.some((line) => /region toolbar \(toolbar\) at 0,40 1280x44 => missing: render an element with id="toolbar"/u.test(line)), lines.join("\n"));
  assert.ok(lines.some((line) => /region grid \(content\) at 0,84 1280x600 => region region-2 \(content\) at 0,140 1280x600 \(misplaced\)/u.test(line)), lines.join("\n"));
  assert.ok(lines.some((line) => /command-bar in region toolbar .* => missing: .*data-component-id="command-bar"/u.test(line)), lines.join("\n"));
  assert.ok(!lines.some((line) => line.includes("top-bar in region header")), "a generated placement ID matches by component");
});

test("CAP-28 inspects separate opener without tainting by unrelated crop descendants, supports Playwright selectors, and blocks hidden/multiple/unbounded targets", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await page.setContent(`<!doctype html>
      <section id="stage">
        <div data-testid="global-search-container">
          <span>Search bar region</span>
          <input aria-label="Search resources" placeholder="Search">
          <a href="#delete-link">Delete item</a>
          <button id="search-opener" type="button" aria-label="Open search suggestions" aria-expanded="false">Search</button>
          <div id="search-popup" role="listbox" style="display:none">Results</div>
        </div>
        <button id="incomplete-opener" type="button">Filter menu</button>
        <div id="incomplete-panel" role="menu" style="display:none">Filter options</div>
        <div id="large-crop">
          <button id="unrelated-generic" type="button">Do unrelated thing</button>
          <div id="other-area"><div role="menu" style="display:none">Other menu</div></div>
        </div>
        <div id="open-with-form" data-open="true"><form><input type="text"></form><a href="#x">Link</a></div>
        <div id="generic-wrap"><button id="generic-btn" type="button" data-state="closed">Generic action</button></div>
        <form id="default-form"><button id="default-submit">Open in form</button><div role="menu" style="display:none">Item</div></form>
        <button id="hidden-btn" type="button" aria-expanded="false" style="display:none">Hidden</button>
        <button class="dup-btn" type="button" aria-expanded="false">Dup 1</button>
        <button class="dup-btn" type="button" aria-expanded="false">Dup 2</button>
      </section>
      <script>
        window.__clicks = [];
        window.__focuses = [];
        const opener = document.getElementById("search-opener");
        opener.addEventListener("click", () => {
          window.__clicks.push("search-opener");
          const open = opener.getAttribute("aria-expanded") === "true";
          opener.setAttribute("aria-expanded", String(!open));
          document.getElementById("search-popup").style.display = open ? "none" : "block";
        });
        const inc = document.getElementById("incomplete-opener");
        inc.addEventListener("focus", () => window.__focuses.push("incomplete-opener"));
        inc.addEventListener("click", () => {
          window.__clicks.push("incomplete-opener");
          document.getElementById("incomplete-panel").style.display = "block";
        });
      </script>`);

    // 1. Playwright text= / :has-text() selector works without document.querySelector SyntaxError,
    // and unrelated <input> / <a> / Delete label in crop region do not taint separate opener.
    const opened = JSON.parse(await captureComponentState(
      page,
      "[data-testid='global-search-container']:has-text('Search bar region')",
      "open",
      "#search-opener",
    ));
    assert.equal(opened.state, "open");
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks), ["search-opener", "search-opener"]);

    // 2. Hidden single match and multiple matches are rejected for both selector and actionSelector.
    await assert.rejects(
      captureComponentState(page, "#hidden-btn", "open"),
      /hidden element/u,
    );
    await assert.rejects(
      captureComponentState(page, "#stage", "open", "#hidden-btn"),
      /hidden element/u,
    );
    await assert.rejects(
      captureComponentState(page, ".dup-btn", "open"),
      /match exactly one visible element/u,
    );
    await assert.rejects(
      captureComponentState(page, "#stage", "open", ".dup-btn"),
      /match exactly one visible element/u,
    );

    // 3. Generic button with data-state alone, unrelated button in large crop with sibling popup, and default-submit button cannot be approved even with Allow all or approve-once.
    for (const [regionSel, blockedSelector] of [
      ["#generic-wrap", "#generic-btn"],
      ["#large-crop", "#unrelated-generic"],
      ["#default-form", "#default-submit"],
    ] as const) {
      await assert.rejects(
        captureComponentState(page, regionSel, "open", blockedSelector, {}, undefined, {
          isAutoApproveEnabled: () => true,
          requestActionApproval: async () => ({ decision: "approve-once" }),
        }),
        /cannot establish that this open action is safe/u,
      );
    }

    // 3b. Already-open crop containing a form and link is read without input or prompt.
    const alreadyOpenWithForm = JSON.parse(await captureComponentState(page, "#open-with-form", "open"));
    assert.equal(alreadyOpenWithForm.source, "existing-open-state");
    assert.equal(alreadyOpenWithForm.observedOpen, true);

    // 4. Identified presentation control with incomplete semantics prompts, executes ONE click (no focus, no second toggle), and reports remainingState.
    await page.evaluate(() => {
      (window as unknown as { __clicks: string[] }).__clicks = [];
      (window as unknown as { __focuses: string[] }).__focuses = [];
    });
    const prompts: Array<{ controlLabel: string; inputKind: string }> = [];
    const approved = JSON.parse(await captureComponentState(
      page,
      "#stage",
      "open",
      "#incomplete-opener",
      {},
      undefined,
      {
        isAutoApproveEnabled: () => false,
        requestActionApproval: async (req) => {
          prompts.push({ controlLabel: req.controlLabel, inputKind: req.inputKind });
          return { decision: "approve-once" };
        },
      },
    ));
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0]!.controlLabel, "Filter menu");
    assert.equal(prompts[0]!.inputKind, "click");
    assert.equal(approved.restored, false);
    assert.equal(approved.remainingState, "open");
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks), ["incomplete-opener"]);

    // 5. Read-only observeComponentOpenState checks visible panel with zero synthetic input.
    await page.evaluate(() => {
      (window as unknown as { __clicks: string[] }).__clicks = [];
      (window as unknown as { __focuses: string[] }).__focuses = [];
    });
    const observed = await observeComponentOpenState(page, "#stage", "#incomplete-opener");
    assert.equal(observed.observedOpen, true);
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks), []);
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __focuses: string[] }).__focuses), []);

    // 6. Replacement with same selector during pending approval invalidates without clicking.
    await page.evaluate(() => {
      document.getElementById("incomplete-panel")!.style.display = "none";
      (window as unknown as { __clicks: string[] }).__clicks = [];
    });
    await assert.rejects(
      captureComponentState(page, "#stage", "open", "#incomplete-opener", {}, undefined, {
        isAutoApproveEnabled: () => false,
        requestActionApproval: async () => {
          await page.evaluate(() => {
            const old = document.getElementById("incomplete-opener")!;
            const replacement = old.cloneNode(true) as HTMLElement;
            old.replaceWith(replacement);
          });
          return { decision: "approve-once" };
        },
      }),
      /replaced or reloaded/u,
    );
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks), []);

    // 7. Stop between focus() and click() rejects with zero clicks.
    const abortController = new AbortController();
    await page.evaluate(() => {
      const btn = document.getElementById("search-opener")!;
      btn.setAttribute("aria-expanded", "false");
      document.getElementById("search-popup")!.style.display = "none";
      (window as unknown as { __clicks: string[] }).__clicks = [];
      btn.addEventListener("focus", () => {
        (window as unknown as { __abortOnFocus?: () => void }).__abortOnFocus?.();
      }, { once: true });
    });
    await page.exposeFunction("__triggerAbortOnFocus", () => abortController.abort());
    await page.evaluate(() => {
      (window as unknown as { __abortOnFocus: () => void }).__abortOnFocus =
        () => (window as unknown as { __triggerAbortOnFocus: () => void }).__triggerAbortOnFocus();
    });
    await assert.rejects(
      captureComponentState(page, "[data-testid='global-search-container']", "open", "#search-opener", {}, undefined, {
        signal: abortController.signal,
      }),
      /stopped/u,
    );
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks), []);

    // 8. Iframe clear open, uncertain open, and read-only observation run in owning frame document.
    await page.route("https://frame.test/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/frame") {
        return route.fulfill({
          status: 200,
          contentType: "text/html",
          body: `<!doctype html><div id="f-wrap">
            <button id="f-clear" type="button" aria-expanded="false">Frame clear</button>
            <div id="f-clear-panel" role="menu" style="display:none">Clear items</div>
            <button id="f-uncertain" type="button">Frame uncertain</button>
            <div id="f-uncertain-panel" role="menu" style="display:none">Uncertain items</div>
          </div>
          <script>
            document.getElementById("f-clear").addEventListener("click", () => {
              const btn = document.getElementById("f-clear");
              const open = btn.getAttribute("aria-expanded") === "true";
              btn.setAttribute("aria-expanded", String(!open));
              document.getElementById("f-clear-panel").style.display = open ? "none" : "block";
            });
            document.getElementById("f-uncertain").addEventListener("click", () => {
              document.getElementById("f-uncertain-panel").style.display = "block";
            });
          </script>`,
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `<!doctype html><iframe id="f" style="width:600px;height:400px" src="https://frame.test/frame"></iframe>`,
      });
    });
    await page.goto("https://frame.test/");
    await page.locator("#f").waitFor({ state: "visible" });
    const frameClear = JSON.parse(await captureComponentState(page, "#f-wrap", "open", "#f-clear", { frame: "1" }));
    assert.equal(frameClear.frame.id, "1");
    const frameUncertain = JSON.parse(await captureComponentState(
      page,
      "#f-wrap",
      "open",
      "#f-uncertain",
      { frame: "1" },
      undefined,
      {
        isAutoApproveEnabled: () => false,
        requestActionApproval: async () => ({ decision: "approve-once" }),
      },
    ));
    assert.equal(frameUncertain.restored, false);
    const frameObserved = await observeComponentOpenState(page, "#f-wrap", "#f-uncertain", { frame: "1" });
    assert.equal(frameObserved.observedOpen, true);

    // 9. Regression A: fake no-op opener inside region with unrelated open menu must NOT falsely succeed or run whileApplied.
    await page.setContent(`<!doctype html><section id="region"><button id="opener" type="button" aria-expanded="false">Menu</button><div><div role="menu">Unrelated open menu</div></div></section>`);
    let evidenceCalled = false;
    await assert.rejects(
      captureComponentState(page, "#region", "open", "#opener", {}, async () => { evidenceCalled = true; }),
      /requested open state was not observed/u,
    );
    assert.equal(evidenceCalled, false);

    // 10. Regression B: selector === opener with adjacent sibling panel observes open state and runs whileApplied once with one click.
    await page.setContent(`<!doctype html><button id="opener" type="button" onclick="window.__bClicks=(window.__bClicks||0)+1;document.getElementById('panel').style.display='block'">Filter menu</button><div id="panel" role="menu" style="display:none">Options</div>`);
    let bEvidenceCalls = 0;
    const bResult = JSON.parse(await captureComponentState(
      page,
      "#opener",
      "open",
      undefined,
      {},
      async () => { bEvidenceCalls++; },
      { requestActionApproval: async () => ({ decision: "approve-once" }) },
    ));
    assert.equal(bResult.restored, false);
    assert.equal(bEvidenceCalls, 1);
    assert.equal(await page.evaluate(() => (window as unknown as { __bClicks: number }).__bClicks), 1);

    // 11. Regression C: focus-opened adjacent panel is detected by evaluateOpenStateHandles with zero clicks and evidence called once.
    await page.setContent(`<!doctype html><button id="opener" type="button" aria-haspopup="menu" onfocus="document.getElementById('panel').style.display='block'" onclick="window.__cClicks=(window.__cClicks||0)+1;document.getElementById('panel').style.display='none'">Filter menu</button><div id="panel" role="menu" style="display:none">Options</div>`);
    let cEvidenceCalls = 0;
    let cObservedWhileOpen = false;
    const cResult = JSON.parse(await captureComponentState(page, "#opener", "open", undefined, {}, async () => {
      cEvidenceCalls++;
      cObservedWhileOpen = await page.locator("#panel").isVisible();
    }));
    assert.equal(cResult.source, "keyboard-focus");
    assert.equal(cEvidenceCalls, 1);
    assert.equal(cObservedWhileOpen, true);
    assert.equal(await page.evaluate(() => (window as unknown as { __cClicks?: number }).__cClicks ?? 0), 0);
  } finally {
    await browser.close();
  }
});

test("capturePairedComponentSnapshot reads and sanitizes meta build-id and rejects mid-capture build-id change", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
    await page.setContent(`<!doctype html><html><head><meta name="build-id" content="rel-2026.12.15+1"></head><body><section id="box">Ready</section></body></html>`);
    const observe = async () => ({
      snapshot: { browserId: "b1", tabId: "t1", documentKey: "doc-1", revision: 1 },
      selector: "#box",
      viewport: { width: 320, height: 240, scale: 1 },
      scopeKey: "top",
    });
    const valid = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#box" },
      observe,
      capture: async () => "ok",
    });
    assert.equal(valid.structure.status, "paired");
    assert.equal(valid.structure.siteBuildId, "rel-2026.12.15+1");

    await page.setContent(`<!doctype html><html><head><meta name="build-id" content="bad build id!"></head><body><section id="box">Ready</section></body></html>`);
    const invalid = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#box" },
      observe,
      capture: async () => "ok",
    });
    assert.equal(invalid.structure.status, "paired");
    assert.equal(invalid.structure.siteBuildId, null);

    await page.setContent(`<!doctype html><html><head><meta name="build-id" content="build-a"></head><body><section id="box">Ready</section></body></html>`);
    const changed = await capturePairedComponentSnapshot({
      page,
      target: { selector: "#box" },
      observe,
      capture: async () => {
        await page.evaluate(() => {
          document.querySelector('meta[name="build-id"]')?.setAttribute("content", "build-b");
        });
        return "ok";
      },
    });
    assert.equal(changed.structure.status, "gap");
  } finally {
    await browser.close();
  }
});
