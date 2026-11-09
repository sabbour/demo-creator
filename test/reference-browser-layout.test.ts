import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { visibleBrowserBounds } from "../src/renderer/reference-browser-layout.js";

test("browser bounds follow the scroll viewport and hide outside it", () => {
  const clip = { x: 10, y: 20, width: 100, height: 80 };
  assert.deepEqual(visibleBrowserBounds({ x: 20, y: 40, width: 40, height: 40 }, clip),
    { x: 20, y: 40, width: 40, height: 40 });
  assert.deepEqual(visibleBrowserBounds({ x: 20, y: 0, width: 40, height: 40 }, clip),
    { x: 20, y: 20, width: 40, height: 20 });
  assert.equal(visibleBrowserBounds({ x: 20, y: 110, width: 40, height: 40 }, clip).height, 0);
  assert.deepEqual(visibleBrowserBounds(null, clip), { x: 0, y: 0, width: 0, height: 0 });
  assert.deepEqual(visibleBrowserBounds(clip, null), { x: 0, y: 0, width: 0, height: 0 });
});

test("layout follows scroll and view changes without exposing a hidden surface", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /content\.addEventListener\("scroll",/);
  assert.match(source, /new ResizeObserver\([\s\S]*?\)\.observe\(content\)/);
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const layout = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "layoutM1dReferenceBrowser");
  const sync = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "syncPanelLayout");
  assert.ok(layout && sync);
  assert.match(sync.getText(), /layoutM1dReferenceBrowser\(\)/);
  let viewport: { getClientRects(): number[]; getBoundingClientRect(): object } | null = {
    getClientRects: () => [1],
    getBoundingClientRect: () => ({ x: 20, y: 0, width: 40, height: 40 })
  };
  const calls: Array<{ width: number; height: number; sequence: number }> = [];
  const context = {
    m1dReferenceBrowserState: { kind: "ready", browserId: "browser", overlayEpoch: 0 },
    m1dLayoutSequence: 0,
    visibleBrowserBounds,
    document: { querySelector: () => viewport },
    content: {
      getClientRects: () => [1],
      getBoundingClientRect: () => ({ x: 10, y: 20, width: 100, height: 80 })
    },
    window: { demoCreator: { referenceBrowser: {
      layout: async (_id: string, value: typeof calls[number]) => { calls.push(value); }
    } } }
  };
  const code = ts.transpileModule(layout.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const run = runInNewContext(`${code}; layoutM1dReferenceBrowser`, context) as () => Promise<void>;
  await run();
  assert.equal(calls[0]?.height, 20);
  viewport = null;
  await run();
  assert.equal(calls[1]?.width, 0);
  assert.equal(calls[1]?.height, 0);
  assert.equal(calls[1]?.sequence, 2);
});
