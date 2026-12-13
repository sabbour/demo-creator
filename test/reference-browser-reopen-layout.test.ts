import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { browserViewportPresets } from "../src/shared/browser-agent.js";
import {
  browserPageArea,
  browserViewportGutter,
  fitBrowserViewport,
} from "../src/renderer/reference-browser-layout.js";

test("the page box keeps the 20 px gutter on reopen, after load, and on resize", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const isVisible = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "isM1dBrowserVisible");
  const layout = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "layoutM1dReferenceBrowser");
  assert.ok(isVisible && layout);
  let pane = { x: 266, y: 183.33334350585938, width: 608, height: 616.6666870117188 };
  const frame = { hidden: true, style: {} as Record<string, string> };
  const viewport = {
    getClientRects: () => [1],
    getBoundingClientRect: () => pane,
    querySelector: (selector: string) => selector === ".reference-browser-page-frame" ? frame : null,
  };
  const calls: Array<{ x: number; y: number; width: number; height: number; zoom: number }> = [];
  const context = {
    // A reopened browser is ready before the agent state reports its viewport preset.
    m1dReferenceBrowserState: {
      kind: "ready",
      browserId: "reopened",
      address: "https://iconcloud.design/",
      overlayEpoch: 0,
    } as { kind: string; browserId?: string; address?: string; overlayEpoch?: number },
    m1dBrowserAgentState: {} as { viewport?: { label: string; width: number; height: number } },
    m1dLayoutSequence: 0,
    m1dBrowserPaneOpen: true,
    m1dBrowserTabActive: true,
    packScreen: false,
    canvasPanelCollapsed: false,
    isHomeDestination: () => false,
    browserHost: { hidden: false },
    m1dBrowserViewportBounds: null,
    browserViewportPresets,
    fitBrowserViewport,
    browserPageArea,
    document: { querySelector: (selector: string) =>
      selector === "#m1d-reference-browser-viewport" ? viewport : null },
    window: {
      devicePixelRatio: 1.5,
      demoCreator: { referenceBrowser: {
        layout: async (_id: string, value: typeof calls[number]) => { calls.push(value); },
      } },
    },
  };
  const code = ts.transpileModule(`${isVisible.getText()}\n${layout.getText()}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const run = runInNewContext(`${code}; layoutM1dReferenceBrowser`, context) as () => Promise<void>;
  const assertGutter = (label: string) => {
    const call = calls.at(-1)!;
    const left = call.x - pane.x;
    const right = pane.x + pane.width - call.x - call.width;
    const bottom = pane.y + pane.height - call.y - call.height;
    assert.ok(call.width > 0 && call.height > 0, label);
    assert.ok(Math.min(left, right, bottom) >= browserViewportGutter - 1e-6, `${label}: ${left}`);
    assert.ok(Math.abs(left - right) < 1e-6, `${label}: ${left} ${right}`);
    assert.equal(frame.hidden, false, label);
    assert.equal(frame.style.left, `${left}px`, label);
    assert.equal(frame.style.width, `${call.width}px`, label);
  };

  await run();
  assertGutter("reopen before the preset arrives");

  context.m1dBrowserAgentState = { viewport: browserViewportPresets[2] };
  await run();
  assertGutter("after the preset arrives");

  pane = { x: 266, y: 183, width: 1400, height: 520 };
  await run();
  assertGutter("after a resize");

  context.m1dReferenceBrowserState = { kind: "closed" };
  await run();
  assert.equal(frame.hidden, true, "closed browser hides the page box");
});

test("float32 display ratios keep the fitted page at full size", () => {
  const pane = { x: 266, y: 215, width: 608, height: 585 };
  const preset = { width: 1440, height: 900 };
  for (const [noisy, exact] of [[1.0000000298023224, 1], [1.100000023841858, 1.1]]) {
    const fit = fitBrowserViewport(pane, preset, noisy);
    assert.deepEqual(fit, fitBrowserViewport(pane, preset, exact), String(noisy));
    const left = fit.x - pane.x;
    assert.ok(left >= browserViewportGutter, String(noisy));
    assert.ok(Math.abs(left - (pane.x + pane.width - fit.x - fit.width)) < 1e-9, String(noisy));
  }
});

test("default 1280x800 viewport uses the exact page size and equal 20 pixel or larger gutters", () => {
  const pane = { x: 0, y: 0, width: 2000, height: 1120 };
  const fit = fitBrowserViewport(pane, browserViewportPresets[0], 1);
  assert.deepEqual(fit, { x: 360, y: 160, width: 1280, height: 800, scale: 1 });
  assert.equal(fit.x - pane.x, pane.x + pane.width - fit.x - fit.width);
  assert.equal(fit.y - pane.y, pane.y + pane.height - fit.y - fit.height);
  assert.ok(fit.x - pane.x >= browserViewportGutter);
  assert.ok(fit.y - pane.y >= browserViewportGutter);
});
