import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import {
  captureComponentBreakpoints,
  captureComponentFonts,
  captureComponentSnapshot,
  captureComponentState,
  captureComponentStyles,
  compareComponentPngs,
  comparePatternStructure,
  compareTextRuns,
  encodeRgbaPng,
  withTextCheck,
} from "../src/main/component-capture-tools.js";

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

test("compares lossless screenshots at the one-percent differing-pixel limit", async () => {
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
    assert.equal(overLimit.status, "differences-found");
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
  assert.equal(changed.status, "differences-found");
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
  assert.equal(compareComponentPngs(source, glyphs).status, "differences-found", "without text boxes the glyphs count");

  // No band around text boxes: a change right beside the box counts against the remaining pixels.
  const beside = syntheticPng(20, 20, (x, y) => x === 14 && y >= 4 && y < 8 ? 0 : 255);
  const besideResult = compareComponentPngs(source, beside, { textBoxes });
  assert.equal(besideResult.differingPixels, 4);
  assert.equal(besideResult.differingPixelRatio, 4 / 360);
  assert.equal(besideResult.status, "differences-found");

  // Text that covers every unmasked pixel gives no pixel score, not a 0% difference or missing evidence.
  const allText = compareComponentPngs(source, glyphs, { textBoxes: [{ x: 0, y: 0, width: 20, height: 20 }] });
  assert.equal(allText.status, "matched");
  assert.equal(allText.differingPixelRatio, null);
  assert.equal(allText.unmaskedShare, 1);
});

test("checks text runs by text, computed style, and a 1 CSS pixel position tolerance", () => {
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
  assert.deepEqual(compareTextRuns(source, preview), [], "a 1 CSS pixel shift and masked text pass");

  for (const [property, key, value] of [
    ["font-family", "fontFamily", "Arial"], ["font-size", "fontSize", "15px"], ["font-weight", "fontWeight", "600"],
    ["color", "color", "rgb(0, 0, 0)"], ["line-height", "lineHeight", "22px"],
  ] as const) {
    const changed = preview.map((run) => run.text === "Create" ? { ...run, style: { ...style, [key]: value } } : run);
    assert.deepEqual(compareTextRuns(source, changed), [{ text: "Create", property, source: style[key], preview: value }]);
  }
  const shifted = preview.map((run) => run.text === "Create" ? { ...run, box: { ...run.box, x: 11.5 } } : run);
  assert.deepEqual(compareTextRuns(source, shifted), [{ text: "Create", property: "position", source: "10,40", preview: "11.5,40" }]);
  const renamed = preview.map((run) => run.text === "Create" ? { ...run, text: "New" } : run);
  assert.deepEqual(compareTextRuns(source, renamed).map((item) => item.property), ["missing", "extra"]);

  // A text difference fails the case even when the pixel check passes.
  const pixels = compareComponentPngs(syntheticPng(4, 4, () => 255), syntheticPng(4, 4, () => 255));
  const checked = withTextCheck(pixels, { differences: compareTextRuns(source, renamed) });
  assert.equal(checked.status, "differences-found");
  assert.match(checked.gap ?? "", /text "Create" at 10,40 is missing in the preview/u);
  assert.equal(withTextCheck(pixels, { differences: [] }).status, "matched");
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
