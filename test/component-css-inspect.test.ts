import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type CDPSession } from "playwright-core";
import { boundedCssResult, inspectComponentCss } from "../src/main/component-css-inspect.js";

const origin = "https://app.example";
const styles = `
  :root { --accent: #0078d4; --surface: #ffffff; --radius: 4px; }
  [data-theme="dark"] { --accent: #2899f5; --surface: #1b1a19; }
  @media (prefers-color-scheme: dark) { :root { --surface: #201f1e; } }
  .toolbar { display: flex; gap: 8px; padding: 4px 8px; background: var(--surface); }
  .btn { color: #242424; background: var(--surface); border-radius: var(--radius); transition: background-color 150ms ease; }
  .toolbar .btn { padding: 0 12px; }
  .btn:hover { background: var(--accent); color: #fff; }
  .btn:focus-visible { outline: 2px solid var(--accent); }
  .spinner { display: inline-block; width: 16px; height: 16px; animation: spin 1s linear infinite; }
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @media (max-width: 640px) { .toolbar { flex-direction: column; } }
`;
const page = `<!doctype html><html><head><style>${styles}</style></head><body>
  <div class="toolbar" role="toolbar" aria-label="Commands">
    <button class="btn" aria-label="Refresh" onclick="steal()">Refresh <span class="spinner"></span></button>
    <input class="search" value="secret-value@example.com" aria-label="Search">
  </div>
  <iframe src="${origin}/frame" width="400" height="120"></iframe>
</body></html>`;
const frame = `<!doctype html><html><head><style>
  :root { --frame-ink: #605e5c; }
  .tab { color: var(--frame-ink); border-bottom: 2px solid transparent; }
  .tab:hover { border-bottom-color: #0078d4; }
</style></head><body><a class="tab" role="tab" href="#">Overview</a></body></html>`;

test("CSS inspection reads matched rules, forced states, theme variables, media, keyframes, an outline, and frames", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 600 } });
    const tab = await context.newPage();
    await tab.route(`${origin}/**`, (route) => route.fulfill({
      contentType: "text/html",
      body: route.request().url().endsWith("/frame") ? frame : page,
    }));
    await tab.goto(`${origin}/`);
    await tab.frameLocator("iframe").locator(".tab").waitFor();

    const plain = JSON.parse(await inspectComponentCss(tab, ".btn", undefined));
    const button = plain.elements[0];
    const background = button.rules.flatMap((rule: { declarations: Array<{ name: string; value: string; wins?: true }> }) =>
      rule.declarations).filter((item: { name: string }) => item.name === "background");
    assert.deepEqual(background.map((item: { value: string; wins?: true }) => [item.value, item.wins ?? false]),
      [["var(--surface)", true]], "without a forced state the :hover rule does not match");
    assert.ok(button.rules.some((rule: { selector: string; specificity?: number[] }) =>
      rule.selector === ".toolbar .btn" && rule.specificity?.join() === "0,2,0"));
    assert.equal(plain.customProperties.resolved["--accent"], "#0078d4");
    assert.ok(plain.customProperties.scopes.some((scope: { scope: string; declarations: Record<string, string> }) =>
      scope.scope === "[data-theme=\"dark\"]" && scope.declarations["--accent"] === "#2899f5"));
    assert.ok(plain.customProperties.scopes.some((scope: { scope: string }) =>
      scope.scope.startsWith("@media (prefers-color-scheme: dark)")));
    assert.ok(plain.media.stylesheetBreakpoints.includes("(max-width: 640px)"));
    assert.deepEqual(plain.keyframes.map((item: { name: string }) => item.name), ["spin"]);
    assert.match(JSON.stringify(plain.elements[0].motion), /background-color 0\.15s/u);
    assert.equal(plain.outline.tag, "button");
    assert.deepEqual(plain.outline.aria, { "aria-label": "Refresh" });
    const text = JSON.stringify(plain);
    assert.doesNotMatch(text, /onclick|steal|secret-value/u, "no handlers or user values");
    assert.equal(await tab.locator("[data-pack-css-probe], [data-pack-css-doc]").count(), 0, "the page is left unchanged");

    const hovered = JSON.parse(await inspectComponentCss(tab, ".btn", "hover"));
    const winners = hovered.elements[0].rules.flatMap((rule: { selector: string; declarations: Array<{ name: string; wins?: true }> }) =>
      rule.declarations.filter((item) => item.wins).map((item) => `${rule.selector} ${item.name}`));
    assert.ok(winners.includes(".btn:hover background"), "the forced :hover rule wins");
    const focused = JSON.parse(await inspectComponentCss(tab, ".btn", "focus-visible"));
    assert.ok(focused.elements[0].rules.some((rule: { selector: string }) => rule.selector === ".btn:focus-visible"));
    assert.equal(await tab.locator(".btn:hover").count(), 0, "the forced state is removed afterward");

    const framed = JSON.parse(await inspectComponentCss(tab, ".tab", "hover", { frame: "1" }));
    assert.equal(framed.frame.id, "1");
    assert.ok(framed.elements[0].rules.some((rule: { selector: string }) => rule.selector === ".tab:hover"));
    assert.equal(framed.customProperties.resolved["--frame-ink"], "#605e5c");

    // Parallel calls each mark the document, so they must not overwrite each other's marks.
    const parallel = await Promise.all([
      inspectComponentCss(tab, ".btn", undefined),
      inspectComponentCss(tab, ".btn", "hover"),
      inspectComponentCss(tab, ".btn", "focus-visible"),
    ]);
    assert.equal(parallel.length, 3);
    assert.ok(parallel.every((text) => JSON.parse(text).elements.length > 0));
    assert.equal(await tab.locator("[data-pack-css-probe], [data-pack-css-doc]").count(), 0);
  } finally {
    await browser.close();
  }
});

test("CSS inspection falls back to computed styles when CSS.enable stalls", async (t) => {
  const browser = await chromium.launch({ headless: true });
  try {
    const tab = await browser.newPage();
    await tab.setContent(`<style>.btn { color: #242424; }</style><button class="btn">Save</button>`);
    const context = tab.context();
    const realSession = await context.newCDPSession(tab);
    let detached = false;
    const originalLocator = tab.locator.bind(tab);
    let evaluateCalls = 0;
    t.mock.method(tab, "locator", (selector: string) => {
      const locator = originalLocator(selector);
      const originalEvaluate = locator.evaluate.bind(locator);
      t.mock.method(locator, "evaluate", (pageFunction: (...args: never[]) => unknown, ...args: never[]) => {
        evaluateCalls++;
        if (evaluateCalls === 2) assert.equal(detached, true, "the session detaches before computed fallback");
        return originalEvaluate(pageFunction as never, ...args);
      });
      return locator;
    });
    let stalled!: () => void;
    const cssEnableStarted = new Promise<void>((resolve) => { stalled = resolve; });
    t.mock.method(context, "newCDPSession", async () => ({
      on: realSession.on.bind(realSession),
      send: ((method: string, params?: Record<string, unknown>) =>
        method === "CSS.enable"
          ? new Promise(() => stalled())
          : realSession.send(method as never, params as never)) as CDPSession["send"],
      detach: async () => {
        detached = true;
        await realSession.detach();
      },
    }) as CDPSession);

    t.mock.timers.enable({ apis: ["setTimeout"] });
    const inspection = inspectComponentCss(tab, ".btn", undefined);
    await cssEnableStarted;
    t.mock.timers.tick(10_000);
    const result = JSON.parse(await inspection);
    assert.equal(result.stylesheetRulesUnavailable, true);
    assert.match(result.note, /CSS rules were unavailable due to a browser protocol timeout/u);
    assert.deepEqual(result.matchedRules, []);
    assert.deepEqual(result.elements[0].matchedRules, []);
    assert.equal(result.elements[0].computedStyle.color, "rgb(36, 36, 36)");
    assert.equal(result.outline.tag, "button");
    assert.equal(detached, true);
    assert.equal(await tab.locator("[data-pack-css-probe], [data-pack-css-doc]").count(), 0);
  } finally {
    t.mock.timers.reset();
    await browser.close();
  }
});

test("CSS inspection does not wait for a slow cleanupSubtree", async (t) => {
  const browser = await chromium.launch({ headless: true });
  try {
    const tab = await browser.newPage();
    await tab.setContent(`<style>.btn { color: #242424; }</style><button class="btn">Save</button>`);
    const context = tab.context();
    const realSession = await context.newCDPSession(tab);
    let stalled!: () => void;
    const cssEnableStarted = new Promise<void>((resolve) => { stalled = resolve; });
    t.mock.method(context, "newCDPSession", async () => ({
      on: realSession.on.bind(realSession),
      send: ((method: string, params?: Record<string, unknown>) =>
        method === "CSS.enable"
          ? new Promise(() => stalled())
          : realSession.send(method as never, params as never)) as CDPSession["send"],
      detach: async () => realSession.detach(),
    }) as CDPSession);
    const originalLocator = tab.locator.bind(tab);
    let cleanupStarted!: () => void;
    const cleanupBeginning = new Promise<void>((resolve) => { cleanupStarted = resolve; });
    t.mock.method(tab, "locator", (selector: string) => {
      const locator = originalLocator(selector);
      const originalEvaluate = locator.evaluate.bind(locator);
      let evaluateCount = 0;
      t.mock.method(locator, "evaluate", (pageFunction: (...args: never[]) => unknown, ...args: never[]) => {
        evaluateCount++;
        if (evaluateCount === 3) {
          cleanupStarted();
          return new Promise(() => undefined);
        }
        return originalEvaluate(pageFunction as never, ...args);
      });
      return locator;
    });

    t.mock.timers.enable({ apis: ["setTimeout"] });
    const inspection = inspectComponentCss(tab, ".btn", undefined);
    await cssEnableStarted;
    t.mock.timers.tick(10_000);
    await cleanupBeginning;
    t.mock.timers.tick(3_000);
    const result = JSON.parse(await inspection);
    assert.equal(result.stylesheetRulesUnavailable, true);
  } finally {
    t.mock.timers.reset();
    await browser.close();
  }
});

test("a CSS inspection result that is too large is shortened with a narrow-scope hint", () => {
  const declarations = Array.from({ length: 40 }, (_, index) => ({ name: `--token-${index}`, value: "x".repeat(200) }));
  const bounded = JSON.parse(boundedCssResult({
    selector: ".big",
    elements: Array.from({ length: 10 }, (_, index) => ({ index, rules: [{ selector: ".big", declarations }] })),
    customProperties: { resolved: {}, scopes: [] },
    outline: { tag: "div" },
  }));
  assert.equal(bounded.truncated, true);
  assert.match(bounded.hint, /Narrow the selector/u);
  assert.ok(Buffer.byteLength(JSON.stringify(bounded)) <= 18_000);
});

test("CSS selector errors report no matches and multiple matches", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const tab = await browser.newPage();
    await tab.setContent("<button class=\"duplicate\">One</button><button class=\"duplicate\">Two</button>");
    await assert.rejects(
      inspectComponentCss(tab, ".missing", undefined),
      {
        message: "The component selector must match exactly one visible region (matched 0 elements; check if the element is inside a frame or still loading).",
      },
    );
    await assert.rejects(
      inspectComponentCss(tab, ".duplicate", undefined),
      {
        message: "The component selector must match exactly one visible region (matched 2 elements; narrow the selector to 1 element, or pass \"body\" for a layout read).",
      },
    );
  } finally {
    await browser.close();
  }
});
