import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";
import * as ts from "typescript";
import { normalizeBrowserAddress } from "../src/renderer/browser-address.js";
import { navigationNotice } from "../src/renderer/reference-browser-navigation.js";
import type { ReferenceBrowserStateV3 } from "../src/shared/reference-browser.js";

test("navigation reports the actual error and never calls a pending page loaded", () => {
  const state = { navigationStatus: "failed", navigationError: 13 } as ReferenceBrowserStateV3;
  assert.match(navigationNotice(state)!, /address could not be resolved/);
  assert.match(navigationNotice(state)!, /press Enter/);
  assert.match(navigationNotice({ ...state, navigationStatus: "loading" })!, /Opening/);
  assert.match(navigationNotice({ ...state, navigationError: 999 })!, /could not load/);
});

test("late navigation IPC response cannot overwrite a completed failure", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "navigateM1dReferenceBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  let resolve!: (state: object) => void;
  const pending = new Promise<object>((done) => { resolve = done; });
  let requestedAddress = "";
  const initial = {
    kind: "ready", browserId: "browser", ownerGeneration: 1, navigationGeneration: 1,
    pageRevision: 1, navigationStatus: "loaded"
  };
  const context = {
    m1dReferenceBrowserState: initial,
    m1dAddressValue: "",
    m1dBrowserNotice: "",
    normalizeBrowserAddress,
    runM1dBrowserOperation: async (action: () => Promise<void>) => action(),
    updateM1dReferenceBrowserPanel: () => {},
    clearM1dPageData: () => {},
    window: { demoCreator: { referenceBrowser: {
      navigateReference: async (_browserId: string, address: string) => {
        requestedAddress = address;
        return pending;
      }
    } } }
  };
  const navigate = runInNewContext(`${code}; navigateM1dReferenceBrowser`, context) as
    (value: string) => Promise<void>;
  const operation = navigate("example.test");
  assert.equal(context.m1dAddressValue, "https://example.test");
  assert.match(context.m1dBrowserNotice, /Opening/);
  context.m1dReferenceBrowserState = {
    ...initial, navigationGeneration: 2, pageRevision: 2, navigationStatus: "failed"
  };
  context.m1dBrowserNotice = "The website address could not be resolved.";
  resolve({ ...initial, navigationGeneration: 2, pageRevision: 2, navigationStatus: "loading" });
  await operation;
  assert.equal(requestedAddress, "https://example.test");
  assert.equal(context.m1dReferenceBrowserState.navigationStatus, "failed");
  assert.match(context.m1dBrowserNotice, /could not be resolved/);
});

test("native completion is scoped to the current WebView navigation id", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const completion = source.slice(source.indexOf("add_NavigationCompleted"),
    source.indexOf("hasNavigationCompletedToken_ = true"));
  assert.match(completion, /navigationRequested_ \|\| !hasNavigationId_/);
  assert.match(completion, /navigationId != navigationId_/);
  assert.match(completion, /navigationError_/);
});
