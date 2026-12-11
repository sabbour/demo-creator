import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { chromium, type Page } from "playwright-core";

// Regression for the 1,435-icon Pack that could not scroll: the virtual grid
// wrote its heights with setAttribute("style"), which the app CSP
// (style-src-attr 'none') blocks, so the scroll area collapsed.

const origin = "http://pack-grid.test";
const iconCount = 1435;
const categoryCount = 30;

function iconSnapshot() {
  const sourceId = "source-grid";
  return {
    schemaVersion: 2,
    kind: "icon-collection",
    workspaceId: "workspace-large-grid",
    revision: 1,
    brief: {
      schemaVersion: 2,
      contentType: "icon-collection",
      product: { productId: "product-grid", name: "Azure Icons" },
      version: "1.0.0",
      intendedContents: "Reusable icon resources.",
      sourceIds: [sourceId],
    },
    sources: [{ sourceId, name: "Icon source", locator: { kind: "opaque", value: "Icon source" } }],
    references: [],
    assets: Array.from({ length: iconCount }, (_, index) => {
      const category = `Category ${String(index % categoryCount).padStart(2, "0")}`;
      const assetId = `asset-grid-${index}`;
      const sha256 = index.toString(16).padStart(64, "0");
      return {
        assetId,
        name: `Icon ${index}.svg`,
        stableId: `${category}/Icon ${index}`,
        category,
        sourceId,
        mime: "image/svg+xml",
        selected: true,
        rightsLicenseHash: null,
        safety: { status: "passing", reason: null },
        receipt: {
          schemaVersion: 2,
          evidenceId: `evidence-grid-${index}`,
          sourceId,
          assetId,
          representation: "icon",
          filePath: `icons/${category}/${index}.svg`,
          byteCount: 1,
          sha256,
          locator: { kind: "opaque", value: "Icon source" },
          recordedAt: "2026-11-24T00:21:11.561-08:00",
          redaction: "not-required",
          review: "pending",
          rights: { status: "unresolved", reason: "Review source rights." },
          supplyPurposes: ["local-review"],
          provenance: { kind: "source-file", sourceRevisionHash: sha256 },
        },
      };
    }),
    candidate: null,
    creationTask: null,
    findings: [],
  };
}

async function openGrid(page: Page, simulateStyleAttributes: boolean) {
  return page.evaluate(async ({ snapshot, simulateStyleAttributes }) => {
    const violations: string[] = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      violations.push(event.violatedDirective);
    });
    if (simulateStyleAttributes) {
      // Route the virtual grid's height writes through style attributes, as
      // the regressed renderer did.
      let owner: object = HTMLElement.prototype;
      while (!Object.getOwnPropertyDescriptor(owner, "style")) owner = Object.getPrototypeOf(owner);
      const descriptor = Object.getOwnPropertyDescriptor(owner, "style")!;
      Object.defineProperty(owner, "style", {
        configurable: true,
        get(this: HTMLElement) {
          const style = descriptor.get!.call(this) as CSSStyleDeclaration;
          if (!this.matches(".pack-virtual-spacer, .pack-contact-sheet-grid")) return style;
          return new Proxy(style, {
            set: (target, property, value) => {
              if (typeof property !== "string") return Reflect.set(target, property, value);
              const name = property.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
              this.setAttribute("style", `${this.getAttribute("style") ?? ""}${name}:${String(value)};`);
              return true;
            },
            get: (target, property) => {
              const value = Reflect.get(target, property);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
        },
      });
    }
    const svg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>',
    );
    const stub = (): unknown => new Proxy({}, {
      get(_target, property) {
        if (property === "then" || typeof property === "symbol") return undefined;
        const key = String(property);
        if (key === "packWorkspace" || key === "referenceBrowser") return stub();
        if (key.startsWith("on")) return () => () => {};
        return async (request: { assetId?: string }) => {
          if (key === "getPackIconCollection") return snapshot;
          if (key === "pagePackIconCollection") {
            return {
              workspaceId: snapshot.workspaceId,
              revision: snapshot.revision,
              list: "active",
              page: 1,
              pageCount: 1,
              total: snapshot.assets.length,
              pageStart: 1,
              pageEnd: snapshot.assets.length,
              rows: snapshot.assets.map((asset) => ({
                assetId: asset.assetId,
                name: asset.name,
                displayName: asset.name.replace(/\.svg$/u, ""),
                category: asset.category,
                imageHash: asset.receipt.sha256,
                mime: asset.mime,
                selected: asset.selected,
              })),
              safetyRows: [],
              categories: Array.from({ length: 30 }, (_, index) => ({
                name: `Category ${String(index).padStart(2, "0")}`,
                count: Math.ceil(snapshot.assets.length / 30),
              })),
              validMarkedAssetIds: [],
            };
          }
          if (key.startsWith("list")) return [];
          if (key === "previewPackIcon") return { handleId: request.assetId };
          if (key === "readPackIconPreview") return { mime: "image/svg+xml", bytes: svg };
          if (key === "getPackPreviewSettings") {
            return {
              schemaVersion: 1,
              mode: "isolated",
              revision: 0,
              capability: { state: "unsupported", reason: "Test." },
              effectiveMode: null,
            };
          }
          return null;
        };
      },
    });
    const scrollHost = document.querySelector<HTMLElement>(".pack-creator-host")!;
    scrollHost.style.setProperty("overflow-y", "auto");
    const host = scrollHost.firstElementChild as HTMLElement;
    (window as unknown as { packGrid: { mountPackCreator: Function } }).packGrid.mountPackCreator(host, {
      api: stub(),
      getCopilotState: () => ({ state: "failed", ready: false, message: "No account.", models: [], selectedModelId: "" }),
      refreshCopilot: async () => {},
      getDemoTarget: () => null,
      addPackToDemo: async () => {},
    });
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const waitFor = async (predicate: () => boolean, timeoutMs: number) => {
      const end = performance.now() + timeoutMs;
      while (performance.now() < end) {
        if (predicate()) return true;
        await frame();
      }
      return false;
    };
    const tilesInView = () => {
      const box = scrollHost.getBoundingClientRect();
      return Array.from(document.querySelectorAll<HTMLElement>(".pack-icon-tile"))
        .filter((tile) => {
          const rect = tile.getBoundingClientRect();
          return rect.height > 0 && rect.bottom > box.top && rect.top < box.bottom;
        })
        .map((tile) => Number(tile.getAttribute("aria-posinset")));
    };

    const opened = await waitFor(() => tilesInView().length > 0, 30_000);
    if (simulateStyleAttributes) {
      const grid = document.querySelector<HTMLElement>(".pack-contact-sheet-grid");
      grid?.setAttribute("style", "height: 120px;");
      for (const style of Array.from(document.querySelectorAll<HTMLStyleElement>(".pack-contact-sheet-canvas > style"))) {
        style.remove();
      }
    }
    const mountedAtOpen = document.querySelectorAll(".pack-icon-tile").length;
    const scrollHeight = scrollHost.scrollHeight;
    const clientHeight = scrollHost.clientHeight;
    scrollHost.scrollTop = Math.floor(scrollHeight / 2);
    const middleShown = await waitFor(() => tilesInView().some((position) => position > 600), 3_000);
    const middle = tilesInView();
    scrollHost.scrollTop = scrollHost.scrollHeight;
    const lastShown = await waitFor(() => tilesInView().includes(snapshot.assets.length), 3_000);
    return {
      opened,
      mountedAtOpen,
      scrollHeight,
      clientHeight,
      middleShown,
      middleBlank: middle.length === 0,
      lastShown,
      styleAttributeViolations: violations.filter((directive) => directive.startsWith("style-src-attr")).length,
    };
  }, { snapshot: iconSnapshot(), simulateStyleAttributes });
}

test("a 1,435-icon virtual grid scrolls to its last icon under the app CSP", { timeout: 120_000 }, async () => {
  const indexHtml = await readFile("src/renderer/index.html", "utf8");
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/u.exec(indexHtml)?.[1];
  assert.ok(csp?.includes("style-src-attr 'none'"), "The app CSP must block style attributes.");
  const bundle = await build({
    stdin: {
      contents: 'export { mountPackCreator } from "./src/renderer/pack-creator.ts";',
      loader: "ts",
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: "iife",
    globalName: "packGrid",
    platform: "browser",
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
    write: false,
  });
  const [appCss, packCss] = await Promise.all([
    readFile("src/renderer/styles.css", "utf8"),
    readFile("src/renderer/pack-creator.css", "utf8"),
  ]);
  const files: Record<string, { type: string; body: string | Uint8Array }> = {
    "/": {
      type: "text/html",
      body: `<!doctype html><html><head>
        <meta http-equiv="Content-Security-Policy" content="${csp}">
        <link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/pack-creator.css">
        <link rel="stylesheet" href="/fixture.css">
        </head><body><div class="fixture-shell"><div class="pack-creator-host"><div></div></div></div>
        <script src="/pack-grid.js"></script></body></html>`,
    },
    "/styles.css": { type: "text/css", body: appCss },
    "/pack-creator.css": { type: "text/css", body: packCss },
    "/fixture.css": {
      type: "text/css",
      body: "html, body { margin: 0; } .fixture-shell { display: flex; flex-direction: column; width: 1400px; height: 860px; }",
    },
    "/pack-grid.js": { type: "text/javascript", body: bundle.outputFiles[0]!.contents },
  };

  const browser = await chromium.launch({ headless: true });
  try {
    const run = async (simulateStyleAttributes: boolean) => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      // tsx adds __name() calls to functions that page.evaluate serializes.
      await page.addInitScript("globalThis.__name = (target) => target;");
      await page.route(`${origin}/**`, async (route) => {
        const file = files[new URL(route.request().url()).pathname];
        if (!file) return route.fulfill({ status: 404 });
        return route.fulfill({ status: 200, contentType: file.type, body: Buffer.from(file.body) });
      });
      await page.goto(`${origin}/`);
      await page.waitForFunction(() => "packGrid" in window);
      try {
        return await openGrid(page, simulateStyleAttributes);
      } finally {
        await page.close();
      }
    };

    const grid = await run(false);
    assert.equal(grid.opened, true, "The contact sheet shows icons.");
    assert.equal(grid.styleAttributeViolations, 0, "The virtual grid writes no blocked style attributes.");
    assert.ok(grid.mountedAtOpen < 300, `The grid mounts a window of tiles, not all ${iconCount}: ${grid.mountedAtOpen}.`);
    assert.ok(grid.scrollHeight > 10 * grid.clientHeight, `The scroll area keeps its virtual height: ${grid.scrollHeight}px.`);
    assert.equal(grid.middleShown, true, "Scrolling to the middle shows mid-list icons.");
    assert.equal(grid.middleBlank, false);
    assert.equal(grid.lastShown, true, "Scrolling to the end shows the last icon.");

    // Control: the same grid with style-attribute writes collapses under this CSP.
    const regressed = await run(true);
    assert.ok(regressed.styleAttributeViolations > 0);
    assert.ok(regressed.scrollHeight < 3 * regressed.clientHeight, `Collapsed height: ${regressed.scrollHeight}px.`);
    assert.equal(regressed.lastShown, false);
  } finally {
    await browser.close();
  }
});
