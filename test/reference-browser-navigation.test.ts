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

test("loaded pages use a neutral success notice and stale snapshots keep review warnings", async () => {
  const loaded = { navigationStatus: "loaded" } as ReferenceBrowserStateV3;
  assert.equal(navigationNotice(loaded), "Page loaded.");
  assert.doesNotMatch(navigationNotice(loaded)!, /Read it again before review/);

  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /event\.state === "stale" \|\| event\.state === "cancelled"[\s\S]*clearM1dPageData\(\);[\s\S]*m1dBrowserNotice = "The page changed\. Read and review it again\."/);
  assert.match(source, /The reviewed-page request failed\. Review it again before sending\./);
  assert.match(source, /if \(!review \|\| !evidence \|\| !review\.maySend \|\| m1dPageReviewDirty\) \{[\s\S]*Update the selected page preview before Chat Send\./);
});

test("the address bar combines the current URL, page icon, and editable field", async () => {
  const source = await readFile("src/renderer/browser-canvas.ts", "utf8");
  const file = ts.createSourceFile("browser-canvas.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "createBrowserAddressBar");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  class Element {
    children: Element[] = [];
    attributes = new Map<string, string>();
    listeners = new Map<string, Array<(event: { preventDefault(): void }) => void>>();
    className = "";
    disabled = false;
    id = "";
    placeholder = "";
    parentElement: Element | null = null;
    textContent = "";
    type = "";
    value = "";
    tagName: string;
    selection: [number, number] = [0, 0];
    constructor(tagName: string) { this.tagName = tagName; }
    addEventListener(name: string, listener: (event: { preventDefault(): void }) => void) {
      const listeners = this.listeners.get(name) ?? [];
      listeners.push(listener);
      this.listeners.set(name, listeners);
    }
    dispatch(name: string): void {
      for (const listener of this.listeners.get(name) ?? []) listener({ preventDefault() {} });
    }
    append(...children: Element[]) {
      for (const child of children) {
        child.parentElement = this;
        this.children.push(child);
      }
    }
    click(): void {
      if (this.tagName === "button" && this.type === "submit") this.parentElement?.dispatch("submit");
    }
    pressEnter(): void {
      if (this.tagName === "input") this.parentElement?.dispatch("submit");
    }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    getAttribute(name: string) { return this.attributes.get(name) ?? null; }
    setSelectionRange(start: number, end: number) { this.selection = [start, end]; }
  }
  const submittedAddresses: string[] = [];
  const context = {
    document: { createElement: (tag: string) => new Element(tag) },
    exports: {},
  };
  const create = runInNewContext(
    `${code}; createBrowserAddressBar`,
    context
  ) as (props: Record<string, unknown>) => Element;
  let addressValue = "";
  const props = (state: ReferenceBrowserStateV3, operationPending = false) => ({
    state,
    addressValue,
    operationPending,
    dependencies: {
      fluentIcon: (_name: string, className: string) =>
        Object.assign(new Element("span"), { className }),
    },
    onAddressChange: (value: string) => { addressValue = value; },
    onSubmitAddress: async (value: string) => { submittedAddresses.push(value); },
  });
  const form = create(props({
    kind: "ready",
    browserId: "browser",
    ownerGeneration: 1,
    navigationGeneration: 2,
    pageRevision: 2,
    address: "https://contoso.com/final",
    navigationStatus: "loaded"
  } as ReferenceBrowserStateV3));
  const [icon, address] = form.children;
  assert.equal(form.getAttribute("aria-label"), "Address and navigation");
  assert.deepEqual(form.children.map((child) => child.tagName), ["span", "input"]);
  assert.equal(icon?.className, "reference-browser-address-icon");
  assert.equal(address?.id, "m1d-reference-browser-address");
  assert.equal(address?.value, "https://contoso.com/final");
  assert.equal(address?.placeholder, "Enter a URL");
  assert.equal(address?.getAttribute("aria-label"), "Website address");
  address!.value = "https://example.test/go";
  address!.pressEnter();
  assert.deepEqual(submittedAddresses, ["https://example.test/go"]);
  address!.value = "https://example.test/enter";
  address!.pressEnter();
  assert.deepEqual(submittedAddresses, ["https://example.test/go", "https://example.test/enter"]);

  const emptyForm = create(props({
    kind: "ready",
    browserId: "browser",
    ownerGeneration: 1,
    navigationGeneration: 3,
    pageRevision: 3,
    address: "",
    navigationStatus: "loaded"
  } as ReferenceBrowserStateV3));
  assert.equal(emptyForm.children[1]?.value, "");
  assert.equal(emptyForm.children[1]?.placeholder, "Enter a URL");
  assert.equal(emptyForm.children.length, 2);

  const pendingForm = create(props({
    kind: "ready",
    browserId: "browser",
    ownerGeneration: 1,
    navigationGeneration: 4,
    pageRevision: 4,
    address: "https://contoso.com/pending",
    navigationStatus: "loaded"
  } as ReferenceBrowserStateV3, true));
  assert.equal(pendingForm.children[1]?.disabled, true);
  assert.equal(pendingForm.children.length, 2);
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

test("completed link and redirect navigation updates the address bar", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "receiveM1dReferenceBrowserState");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const initial = {
    kind: "ready", browserId: "browser", ownerGeneration: 1, navigationGeneration: 1,
    pageRevision: 1, navigationStatus: "loaded", address: "https://contoso.com/start",
    controlEpoch: 1, overlayEpoch: 0, connection: null, popupStatus: "none",
    visible: true, overlayHidden: false
  };
  const context = {
    m1dReferenceBrowserState: initial,
    m1dBrowserAgentState: { browserId: null, sharing: false, action: null },
    m1dAddressValue: initial.address,
    m1dBrowserNotice: "",
    m1dBrowserCleanup: { remember: () => {} },
    packScreen: false,
    navigationNotice: () => null,
    clearM1dPageData: () => {},
    updateM1dCleanupButton: () => {},
    updateM1dReferenceBrowserPanel: () => {},
    render: () => {}
  };
  const receive = runInNewContext(
    `${code}; receiveM1dReferenceBrowserState`,
    context
  ) as (state: ReferenceBrowserStateV3) => void;

  receive({
    ...initial,
    navigationGeneration: 2,
    pageRevision: 2,
    address: "https://contoso.com/final",
    navigationStatus: "loaded"
  } as ReferenceBrowserStateV3);

  assert.equal(context.m1dAddressValue, "https://contoso.com/final");
});

test("renderer lays out the active Demo and Pack browser tabs and ignores hidden stale events", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "receiveM1dReferenceBrowserState");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const layouts: string[] = [];
  const renders: string[] = [];
  const context = {
    m1dReferenceBrowserState: null as ReferenceBrowserStateV3 | null,
    m1dAddressValue: "",
    m1dBrowserNotice: "",
    m1dBrowserPaneOpen: false,
    m1dBrowserTabActive: false,
    m1dBrowserCleanup: {
      activate: () => {},
      remember: () => {},
    },
    m1dInitializedViewports: new Set<string>(),
    m1dBrowserAgentState: { sharing: false, viewport: { id: "desktop-1440" } },
    browserViewportPresets: [{ id: "desktop-1440" }],
    window: { demoCreator: { browserAgent: {
      selectViewport: async () => ({ browserId: null, sharing: false, error: null }),
    } } },
    packScreen: false,
    packChatWorkspaceSnapshot: null,
    requestAnimationFrame: (callback: () => void) => callback(),
    layoutM1dReferenceBrowser: async () => {
      const state = context.m1dReferenceBrowserState;
      if (state) layouts.push(state.browserId);
    },
    navigationNotice: () => null,
    clearM1dPageData: () => {},
    updateM1dCleanupButton: () => {},
    updateM1dReferenceBrowserPanel: () => {},
    render: () => renders.push(context.m1dReferenceBrowserState?.browserId ?? "none"),
    continuePackIntakeInWorkspace: async () => {},
    beginCanvasAutoFollowTurn: () => {},
    activeCanvasTurnId: () => "",
  };
  const receive = runInNewContext(
    `${code}; receiveM1dReferenceBrowserState`,
    context
  ) as (state: ReferenceBrowserStateV3) => void;
  const base = {
    kind: "ready", ownerGeneration: 3, navigationGeneration: 1,
    pageRevision: 1, navigationStatus: "loaded", controlEpoch: 1,
    overlayEpoch: 0, connection: null, popupStatus: "none",
    visible: true, overlayHidden: false,
  };
  receive({ ...base, active: true, browserId: "demo-a", address: "https://a.test/" } as ReferenceBrowserStateV3);
  context.packScreen = true;
  receive({ ...base, active: true, browserId: "pack-b", address: "https://b.test/" } as ReferenceBrowserStateV3);
  receive({ ...base, active: false, browserId: "pack-a", address: "https://a.test/" } as ReferenceBrowserStateV3);
  assert.equal(context.m1dReferenceBrowserState!.browserId, "pack-b");
  receive({ ...base, active: true, browserId: "pack-a", address: "https://a.test/" } as ReferenceBrowserStateV3);
  receive({ ...base, active: true, browserId: "pack-b", address: "https://b.test/" } as ReferenceBrowserStateV3);
  receive({
    ...base, active: true, browserId: "pack-a", ownerGeneration: 2, address: "https://stale.test/"
  } as ReferenceBrowserStateV3);
  assert.equal(context.m1dReferenceBrowserState!.browserId, "pack-b");
  assert.equal(context.m1dAddressValue, "https://b.test/");
  assert.deepEqual(layouts, ["demo-a", "pack-b", "pack-a", "pack-b"]);
  assert.deepEqual(renders, layouts);
});

test("a late start response keeps the final redirected address", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = ["navigateM1dReferenceBrowser", "receiveM1dReferenceBrowserState"].map((name) => {
    const declaration = file.statements.find((item) =>
      ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(declaration);
    return declaration.getText(file);
  });
  const code = ts.transpileModule(declarations.join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  let resolve!: (state: object) => void;
  const pending = new Promise<object>((done) => { resolve = done; });
  const initial = {
    kind: "ready", browserId: "browser", ownerGeneration: 1, navigationGeneration: 1,
    pageRevision: 1, navigationStatus: "loaded", address: "https://contoso.com/start",
    controlEpoch: 1, overlayEpoch: 0, connection: null, popupStatus: "none",
    visible: true, overlayHidden: false
  };
  const context = {
    m1dReferenceBrowserState: initial,
    m1dBrowserAgentState: { browserId: null, sharing: false, action: null },
    m1dAddressValue: initial.address,
    m1dBrowserNotice: "",
    m1dBrowserCleanup: { remember: () => {} },
    packScreen: false,
    navigationNotice: () => null,
    clearM1dPageData: () => {},
    updateM1dCleanupButton: () => {},
    updateM1dReferenceBrowserPanel: () => {},
    render: () => {},
    normalizeBrowserAddress,
    runM1dBrowserOperation: async (action: () => Promise<void>) => action(),
    window: { demoCreator: { referenceBrowser: {
      navigateReference: async () => pending
    } } }
  };
  const api = runInNewContext(
    `${code}; ({ navigateM1dReferenceBrowser, receiveM1dReferenceBrowserState })`,
    context
  ) as {
    navigateM1dReferenceBrowser(value: string): Promise<void>;
    receiveM1dReferenceBrowserState(state: ReferenceBrowserStateV3): void;
  };

  const navigation = api.navigateM1dReferenceBrowser("contoso.com");
  api.receiveM1dReferenceBrowserState({
    ...initial,
    navigationGeneration: 2,
    pageRevision: 2,
    address: "https://contoso.com/final",
    navigationStatus: "loaded"
  } as ReferenceBrowserStateV3);
  resolve({
    ...initial,
    navigationGeneration: 2,
    pageRevision: 2,
    navigationStatus: "loading"
  });
  await navigation;

  assert.equal(context.m1dAddressValue, "https://contoso.com/final");
});

test("native completion is scoped to the current WebView navigation id", async () => {
  const source = await readFile("native/webview2-host/src/addon.cc", "utf8");
  const completion = source.slice(source.indexOf("add_NavigationCompleted"),
    source.indexOf("hasNavigationCompletedToken_ = true"));
  assert.match(completion, /navigationRequested_ \|\| !hasNavigationId_/);
  assert.match(completion, /navigationId != navigationId_/);
  assert.match(completion, /navigationError_/);
});
