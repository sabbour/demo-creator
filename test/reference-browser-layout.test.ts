import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import { chromium } from "playwright-core";
import {
  browserPageArea,
  browserStatusRowHeight,
  browserViewportGutter,
  fitBrowserBounds,
  fitBrowserViewport,
  visibleBrowserBounds,
} from "../src/renderer/reference-browser-layout.js";
import { browserViewportPresets } from "../src/shared/browser-agent.js";
import { toPhysicalBounds } from "../src/main/reference-browser.js";
import { rendererErrorText } from "../src/renderer/renderer-error-text.js";
import {
  createBrowserEmptyState,
  resolveSystemOneBrowserDriver,
  systemOneDriverIndicatorState,
} from "../src/renderer/browser-canvas.js";

test("fitted browser lays the page out at exactly the preset size at any pane and display scale", () => {
  const panes = [
    { x: 266, y: 175.33334350585938, width: 768, height: 714 },
    { x: 266, y: 204.6666717529297, width: 428, height: 563.3333740234375 },
    { x: 370.4, y: 241.2, width: 1065.3, height: 990.7 },
    { x: 10, y: 20, width: 1800, height: 1200 },
    { x: 0, y: 0, width: 333, height: 1000 },
  ];
  for (const preset of [
    { width: 1920, height: 1080 },
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
    { width: 1600, height: 900 },
  ]) {
    for (const scaleFactor of [1, 1.25, 1.5, 1.75, 2]) {
      for (const pane of panes) {
        const fit = fitBrowserViewport(pane, preset, scaleFactor);
        const bounds = toPhysicalBounds({ ...fit, zoom: fit.scale, sequence: 1, overlayEpoch: 0 },
          4000, 4000, scaleFactor);
        // WebView2 rounds the view up to whole DIPs, then to whole device pixels, and lays out
        // that size / (RasterizationScale * ZoomFactor) page pixels.
        const viewSize = (devicePixels: number) =>
          Math.ceil(Math.ceil(devicePixels / scaleFactor - 1e-9) * scaleFactor - 1e-9);
        const layoutWidth = viewSize(bounds.width) / (scaleFactor * fit.scale);
        const layoutHeight = viewSize(bounds.height) / (scaleFactor * fit.scale);
        const label = JSON.stringify({ preset, scaleFactor, pane });
        assert.ok(Math.abs(layoutWidth - preset.width) < 1e-6, `${label} width ${layoutWidth}`);
        assert.ok(Math.abs(layoutHeight - preset.height) < 1e-6, `${label} height ${layoutHeight}`);
        assert.ok(fit.width <= pane.width + 1e-9 && fit.height <= pane.height + 1e-9, label);
        assert.ok(fit.width <= pane.width - browserViewportGutter * 2 + 1e-9, label);
        assert.ok(fit.height <= pane.height - browserViewportGutter * 2 + 1e-9, label);
        assert.ok(fit.x - pane.x >= browserViewportGutter - 1e-9, label);
        assert.ok(pane.x + pane.width - fit.x - fit.width >= browserViewportGutter - 1e-9, label);
        assert.ok(Math.abs((fit.x - pane.x) * 2 + fit.width - pane.width) < 1e-6, label);
        assert.ok(Math.abs((fit.y - pane.y) * 2 + fit.height - pane.height) < 1e-6, label);
      }
    }
  }
});

test("1280x800 is the default viewport and snaps cleanly at 1.25x and 1.5x DPI", () => {
  assert.deepEqual(browserViewportPresets[0], {
    id: "desktop-1280",
    label: "Desktop 1280 × 800",
    width: 1280,
    height: 800,
  });
  assert.equal(browserViewportPresets.some((preset) =>
    preset.id === "full-hd-1920" && preset.width === 1920 && preset.height === 1080), true,
  "an explicitly selected viewport remains available");
  const pane = { x: 20, y: 30, width: 768, height: 714 };
  for (const scaleFactor of [1.25, 1.5]) {
    const fit = fitBrowserViewport(pane, browserViewportPresets[0], scaleFactor);
    const bounds = toPhysicalBounds(
      { ...fit, zoom: fit.scale, sequence: 1, overlayEpoch: 0 },
      4000,
      4000,
      scaleFactor,
    );
    assert.ok(Math.abs(bounds.width / scaleFactor / fit.scale - browserViewportPresets[0].width) < 1e-9);
    assert.ok(Math.abs(bounds.height / scaleFactor / fit.scale - browserViewportPresets[0].height) < 1e-9);
    assert.equal(Number.isInteger(bounds.width), true);
    assert.equal(Number.isInteger(bounds.height), true);
  }
});

test("browser bounds follow the scroll viewport and hide outside it", () => {
  const clip = { x: 10, y: 20, width: 100, height: 80 };
  assert.deepEqual(visibleBrowserBounds({ x: 20, y: 40, width: 40, height: 40 }, clip),
    { x: 20, y: 40, width: 40, height: 40 });
  assert.deepEqual(visibleBrowserBounds({ x: 20, y: 0, width: 40, height: 40 }, clip),
    { x: 20, y: 20, width: 40, height: 20 });
  assert.equal(visibleBrowserBounds({ x: 20, y: 110, width: 40, height: 40 }, clip).height, 0);
  assert.deepEqual(visibleBrowserBounds(null, clip), { x: 0, y: 0, width: 0, height: 0 });
  assert.deepEqual(visibleBrowserBounds(clip, null), { x: 0, y: 0, width: 0, height: 0 });
  assert.deepEqual(fitBrowserBounds(
    { x: 0, y: 0, width: 800, height: 800 },
    { width: 1600, height: 900 },
  ), { x: 20, y: 186.25, width: 760, height: 427.5 });
  assert.deepEqual(fitBrowserBounds(
    { x: 10, y: 20, width: 1000, height: 300 },
    { width: 1600, height: 900 },
  ), { x: 278.8888888888889, y: 40, width: 462.2222222222222, height: 260 });
  assert.deepEqual(fitBrowserViewport(
    { x: 20, y: 10, width: 1060, height: 820 },
    { width: 1440, height: 900 },
  ), {
    x: 40,
    y: 101.25,
    width: 1020,
    height: 637.5,
    scale: 1020 / 1440,
  });
  assert.deepEqual(fitBrowserViewport(
    { x: 20, y: 10, width: 1800, height: 1200 },
    { width: 1440, height: 900 },
  ), { x: 200, y: 160, width: 1440, height: 900, scale: 1 });
});

test("browser fit centers the snapped page with equal gutters of at least 20 CSS pixels", () => {
  for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
    const pane = { x: 266, y: 175.33334350585938, width: 768, height: 714 };
    const fit = fitBrowserViewport(pane, { width: 1440, height: 900 }, dpr);
    const left = fit.x - pane.x;
    const right = pane.x + pane.width - fit.x - fit.width;
    const top = fit.y - pane.y;
    const bottom = pane.y + pane.height - fit.y - fit.height;
    assert.ok(Math.abs(left - right) < 1e-9, `${dpr}: ${left} ${right}`);
    assert.ok(Math.abs(top - bottom) < 1e-9, `${dpr}: ${top} ${bottom}`);
    assert.ok(Math.min(left, top) >= browserViewportGutter, String(dpr));
  }
  // At 150%, a 50% scale is the largest whole-pixel scale: 8 px of snap goes 4 px to each side.
  const fit = fitBrowserViewport({ x: 266, y: 183, width: 768, height: 706 }, { width: 1440, height: 900 }, 1.5);
  assert.equal(fit.scale, 0.5);
  assert.equal(fit.x - 266, 24);
});

test("page-load notices overlay the viewport and never move the fitted page box", async () => {
  const renderer = await readFile("src/renderer/browser-canvas.ts", "utf8");
  const shell = await readFile("src/renderer/index.ts", "utf8");
  const styles = await readFile("src/renderer/styles.css", "utf8");
  // The notice row lives inside the viewport, so showing it does not resize the viewport.
  assert.match(renderer, /statusRow\.append\(status\);\s*viewport\.prepend\(statusRow\);/);
  assert.doesNotMatch(renderer, /viewport\.before\(statusRow\)/);
  const row = styles.match(/\.reference-browser-status-row\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(row, /position:\s*absolute/);
  assert.match(row, new RegExp(`height:\\s*${browserStatusRowHeight}px`));
  assert.match(shell, /fitBrowserViewport\(browserPageArea\(bounds\)/);
  for (const pane of [
    { x: 266, y: 183, width: 768, height: 706 },
    { x: 266, y: 183, width: 1400, height: 520 },
  ]) {
    const fit = fitBrowserViewport(browserPageArea(pane), { width: 1440, height: 900 }, 1.5);
    assert.ok(fit.y >= pane.y + browserStatusRowHeight, JSON.stringify(pane));
    assert.ok(fit.y + fit.height <= pane.y + pane.height, JSON.stringify(pane));
  }
});

test("browser state messages render once per animation frame", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "receiveBrowserAgentState");
  assert.ok(declaration);
  let scheduled: FrameRequestCallback | null = null;
  let renders = 0;
  const context = {
    m1dBrowserAgentState: { browserId: null, sharing: false, error: null },
    m1dBrowserPaneOpen: true,
    browserAgentRenderFrame: null as number | null,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      scheduled = callback;
      return 1;
    },
    render: () => { renders++; },
    showBrowserForAgentTabOpen: () => {},
  };
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const receive = runInNewContext(`${code}; receiveBrowserAgentState`, context) as
    (state: { browserId: string; sharing: boolean; error: null }) => void;
  for (let index = 0; index < 100; index++) {
    receive({ browserId: `browser-${index}`, sharing: true, error: null });
  }
  assert.equal(renders, 0);
  assert.ok(scheduled);
  (scheduled as FrameRequestCallback | null)?.(0);
  assert.equal(renders, 1);
  assert.equal(context.m1dBrowserAgentState.browserId, "browser-99");
});

test("browser address fills the toolbar and risk details stay in the access dialog", async () => {
  const renderer = await readFile("src/renderer/browser-canvas.ts", "utf8");
  const shell = await readFile("src/renderer/index.ts", "utf8");
  const styles = await readFile("src/renderer/styles.css", "utf8");
  assert.match(styles, /\.reference-browser-address\s*\{[^}]*min-width:\s*140px;[^}]*flex:\s*1 1 0;[^}]*border-radius:[^}]*background:/s);
  assert.doesNotMatch(renderer, /m1d-reference-browser-go|reference-browser-address-go/);
  assert.doesNotMatch(styles, /\.reference-browser-address-go/);
  assert.match(renderer, /text: sharedHere \? "Shared" : "Share"/);
  assert.match(renderer, /THESIS: One quiet bar tells who drives; the toolbar only navigates\./);
  assert.doesNotMatch(renderer, /toolbar\.append\(viewportSelect\)/);
  assert.match(renderer, /statusBar\.append\(createViewportMenu\(props\)\)/);
  assert.match(styles, /\.reference-browser-status-bar\s*\{[^}]*height:\s*32px;[^}]*min-height:\s*32px/s);
  assert.match(styles, /\.reference-browser-status-bar\.is-agent-driving\s*\{[^}]*background:\s*var\(--colorBrandBackground2\)/s);
  assert.match(renderer, /\(props\.agentState\.tabs\?\.length \?\? 0\) > 1/);
  assert.match(styles, /\.reference-browser-viewport-select\s*\{[^}]*display:\s*flex;[^}]*height:\s*24px/s);
  assert.match(styles, /html,\s*body\s*\{[^}]*overflow:\s*hidden/s);
  assert.match(styles, /\.canvas-tabs\s*\{[^}]*overflow:\s*hidden/s);
  assert.match(styles, /@container browser-toolbar \(max-width:\s*520px\)[\s\S]*?reference-browser-share-button[\s\S]*?font-size:\s*0/s);
  assert.doesNotMatch(styles, /\.reference-browser-driver-label-compact/u);
  assert.match(styles, /\.browser-agent-tabs\s*\{[^}]*min-height:\s*36px;[^}]*overflow-x:\s*auto/s);
  assert.match(styles, /\.browser-agent-tab\s*\{[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap/s);
  assert.match(styles, /\.browser-agent-context-row\s*\{[^}]*flex:\s*0 0 auto;[^}]*align-items:\s*center[^}]*overflow:\s*hidden/s);
  assert.doesNotMatch(styles, /\.browser-agent-action-indicator\s*\{/);
  assert.match(renderer, /actionStatusRow\.append\(createBrowserTabs\(props\)\)/);
  assert.match(renderer, /actionStatusRow\.hidden = actionStatusRow\.childElementCount === 0/);
  assert.ok(renderer.indexOf("actionStatusRow.append(createBrowserTabs(props))") <
    renderer.indexOf('viewport.id = "m1d-reference-browser-viewport"'));
  assert.match(styles, /\.reference-browser-address:focus-within\s*\{[^}]*outline:\s*2px solid var\(--colorFocusRing\)/s);
  assert.match(styles, /\.reference-browser-address input:focus-visible\s*\{[^}]*outline:\s*0/s);
  assert.match(styles, /\.browser-host\s*\{[^}]*min-height:\s*0;[^}]*flex:\s*1 1 0/s);
  assert.match(styles, /\.reference-browser-viewport\s*\{[^}]*min-height:\s*0;[^}]*flex:\s*1 1 0/s);
  assert.match(styles, /\.reference-browser-viewport\s*\{[^}]*background:\s*var\(--colorNeutralBackground4\)/s);
  assert.match(styles, /\.reference-browser-address input\s*\{[^}]*margin:\s*0;[^}]*padding:\s*0;[^}]*font-size:\s*var\(--fontSizeBody\)/s);
  assert.doesNotMatch(renderer, /reference-browser-safety-line/);
  assert.doesNotMatch(styles, /reference-browser-safety-line/);
  assert.match(shell, /<dialog id="browser-safety-dialog"[\s\S]*?<h2 id="browser-safety-title">Browser access information<\/h2>[\s\S]*?Other local processes that can reach the port can control the page\./);
});

test("browser success status is hidden while loading and failure feedback remains visible", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["activeCanvasTurnId", "browserAgentIsDriving", "updateM1dReferenceBrowserPanel"]);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name && names.has(item.name.text));
  assert.equal(declarations.length, names.size);
  const status = { textContent: "", hidden: false, parentElement: null };
  const context = {
    document: { querySelector: (selector: string) => selector ===
      "#m1d-reference-browser-status" ? status : null },
    m1dPageAcquisitionRequest: null,
    m1dCancelledPageRequestId: null,
    m1dReferenceBrowserState: {
      kind: "ready",
      browserId: "browser",
      active: true,
      visible: true,
      overlayHidden: false,
      controlState: "app",
      popupGeneration: "",
      navigationStatus: "loaded",
    },
    m1dBrowserNotice: "Page loaded.",
    packScreen: false,
    packOwner: null,
    packIntakeState: null,
    packChatRequestId: null as string | null,
    packIntakeRequestId: null as string | null,
    chatRequestActive: false,
    activeChatMessageId: "",
    packChatToolStatus: null,
    packChatToolTaskId: null,
    m1dBrowserAgentState: { sharing: false, browserId: null },
    m1dBrowserOperationPending: false,
    updateFluentButton: () => {},
    HTMLButtonElement: class {},
    HTMLInputElement: class {},
    rendererErrorText,
    resolveSystemOneBrowserDriver,
    systemOneDriverIndicatorState,
    modelDefaults: {},
    packBrowserDriver: "standard",
    decisionConnectionReady: false,
  };
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const update = runInNewContext(`${code}; updateM1dReferenceBrowserPanel`, context) as () => void;
  update();
  assert.equal(status.hidden, true);
  assert.equal(status.textContent, "");
  context.m1dBrowserNotice = "The website failed to load.";
  update();
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, "The website failed to load.");
  context.m1dBrowserNotice = "Opening the page…";
  update();
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, "Opening the page…");
  context.m1dReferenceBrowserState = null as unknown as typeof context.m1dReferenceBrowserState;
  context.m1dBrowserNotice = "Browser closed.";
  update();
  assert.equal(status.hidden, true);
  assert.equal(status.textContent, "");
});

test("closed Browser uses a Pack source empty state and remains generic without one", async () => {
  type TestNode = {
    text: string;
    children: TestNode[];
    append(...children: TestNode[]): void;
    readonly textContent: string;
    action: (() => unknown) | undefined;
  };
  const makeNode = (text: string): TestNode => ({
    text,
    children: [],
    append(...children: TestNode[]) { this.children.push(...children); },
    get textContent() { return this.text + this.children.map((child) => child.textContent).join(""); },
    action: undefined,
  });
  let submitted = "";
  const props = {
    sourceUrl: "https://iconcloud.design/azure/" as string | null,
    dependencies: {
      emptyState: (_icon: string, title: string, description: string) =>
      makeNode(`${title} ${description}`),
      button: (label: string, action: () => unknown) => {
        const node = makeNode(label);
        node.action = action;
        return node;
      },
    },
    onAddressChange: (value: string) => { props.addressValue = value; },
    onSubmitAddress: async (url: string) => { submitted = url; },
    addressValue: "",
  };
  const create = () => createBrowserEmptyState(props as never) as unknown as TestNode;
  const packEmpty = create();
  assert.match(packEmpty.textContent, /The browser is closed/u);
  assert.match(packEmpty.textContent, /Reopen iconcloud\.design/u);
  packEmpty.children[0]?.action?.();
  assert.equal(props.addressValue, "https://iconcloud.design/azure/");
  await Promise.resolve();
  assert.equal(submitted, props.addressValue);

  props.sourceUrl = null;
  const genericEmpty = create();
  assert.match(genericEmpty.textContent, /Open a website/u);
  assert.doesNotMatch(genericEmpty.textContent, /Reopen/u);

  props.sourceUrl = "https://iconcloud.design/azure/";
  const intakeEmpty = create();
  assert.match(intakeEmpty.textContent, /Reopen iconcloud\.design/u);
});

test("closing the active Browser tab preserves the tab for its closed state", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["resetM1dReferenceBrowserState", "closeM1dReferenceBrowser"].includes(item.name.text));
  assert.equal(declarations.length, 2);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  for (const initiallyActive of [true, false]) {
    const state = { kind: "ready", browserId: "browser-1" };
    let renders = 0;
    const context = {
      m1dReferenceBrowserState: state as Record<string, unknown> | null,
      m1dLastHiddenBrowserLayoutKey: "browser-1\0old" as string | null,
      m1dBrowserPaneOpen: true,
      m1dBrowserTabActive: initiallyActive,
      packScreen: true,
      packChatWorkspaceSnapshot: { workspaceId: "pack-1" },
      m1dBrowserCleanup: { remember: () => {}, complete: () => {} },
      updateM1dCleanupButton: () => {},
      clearM1dPageData: () => {},
      m1dBrowserNotice: "",
      render: () => { renders++; },
      runM1dBrowserOperation: async (operation: () => Promise<void>) => operation(),
      window: { demoCreator: { referenceBrowser: { close: async () => ({ closed: true }) } } },
      canvasTabs: { querySelector: () => null },
      canvasTitle: { tabIndex: 0, focus: () => {} },
    };
    const close = runInNewContext(`${code}; closeM1dReferenceBrowser`, context) as
      () => Promise<void>;
    await close();
    assert.equal(context.m1dReferenceBrowserState, null);
    assert.equal(context.m1dBrowserPaneOpen, true);
    assert.equal(context.m1dBrowserTabActive, initiallyActive);
    assert.equal(renders, 1);
    assert.equal(context.m1dBrowserNotice, "Browser closed.");
  }
});

test("selecting Pack Editor resets the last hidden Browser layout key", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "selectPackViewTab");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const context = {
    canvasTabSelectionSequence: 0,
    m1dBrowserTabActive: true,
    m1dLastHiddenBrowserLayoutKey: "browser-1\0old" as string | null,
    packView: "editor",
    suppressCanvasAutoFollow: () => {},
    leaveBrowserBeforeCanvasChange: (change: () => void) => change(),
    renderCanvasHost: () => {},
    syncPanelLayout: () => {},
    updateHeader: () => {},
    document: {
      getElementById: () => ({ focus: () => {} }),
    },
  };
  const select = runInNewContext(`${code}; selectPackViewTab`, context) as
    (target: "editor") => void;

  select("editor");

  assert.equal(context.m1dBrowserTabActive, false);
  assert.equal(context.m1dLastHiddenBrowserLayoutKey, null);
});

test("an agent-closed Browser keeps the current canvas selected", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "receiveM1dReferenceBrowserState");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  for (const browserActive of [true, false]) {
    const ready = {
      kind: "ready",
      browserId: "browser-1",
      ownerGeneration: 1,
      navigationGeneration: 1,
      pageRevision: 1,
      controlEpoch: 1,
      overlayEpoch: 1,
      navigationStatus: "loaded",
      active: true,
      visible: true,
      overlayHidden: false,
      connection: null,
      popupStatus: "none",
      popupGeneration: "",
      address: "https://iconcloud.design/azure/",
    };
    const context = {
      m1dReferenceBrowserState: ready,
      m1dBrowserAgentState: { browserId: null, sharing: false, action: null },
      m1dBrowserTabActive: browserActive,
      m1dBrowserPaneOpen: true,
      m1dBrowserNotice: "",
      m1dBrowserCleanup: { remember: () => {} },
      updateM1dCleanupButton: () => {},
      clearM1dPageData: () => {},
      navigationNotice: () => null,
      updateM1dReferenceBrowserPanel: () => {},
      render: () => {},
      beginCanvasAutoFollowTurn: () => {},
      activeCanvasTurnId: () => "",
    };
    const receive = runInNewContext(
      `${code}; receiveM1dReferenceBrowserState`,
      context,
    ) as (state: Record<string, unknown>) => void;
    receive({
      ...ready,
      kind: "stopped",
      navigationGeneration: 2,
      pageRevision: 2,
      active: false,
      visible: false,
    });
    assert.equal(context.m1dBrowserTabActive, browserActive);
    assert.equal(context.m1dReferenceBrowserState.kind, "stopped");
  }
});

test("shared browser glows only while the agent controls that browser", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const styles = await readFile("src/renderer/styles.css", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["activeCanvasTurnId", "browserAgentIsDriving", "updateM1dReferenceBrowserPanel"]);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name && names.has(item.name.text));
  assert.equal(declarations.length, names.size);
  let glow = false;
  const viewport = {
    classList: {
      toggle: (name: string, force: boolean) => {
        assert.equal(name, "is-agent-controlled");
        glow = force;
        return force;
      },
    },
  };
  const retryControl = {};
  let retryDisabled: boolean | undefined;
  const context = {
    document: {
      querySelector: (selector: string) =>
        selector === "#m1d-reference-browser-viewport"
          ? viewport
          : selector === "#m1d-browser-take-control"
            ? retryControl
            : null,
    },
    m1dPageAcquisitionRequest: null,
    m1dCancelledPageRequestId: null,
    m1dReferenceBrowserState: {
      kind: "ready",
      browserId: "browser",
      active: true,
      visible: true,
      overlayHidden: false,
      controlState: "app",
      popupGeneration: "",
      navigationStatus: "loaded",
    },
    m1dBrowserNotice: "",
    m1dBrowserAgentState: {
      sharing: true,
      browserId: "browser",
      error: null as string | null,
      action: { label: "Inspecting page" } as { label: string } | null,
    },
    m1dBrowserOperationPending: false,
    packScreen: false,
    packOwner: null,
    packIntakeState: null,
    packChatRequestId: "turn-1" as string | null,
    packIntakeRequestId: null as string | null,
    chatRequestActive: false,
    activeChatMessageId: "",
    packChatToolStatus: null,
    packChatToolTaskId: null,
    updateFluentButton: (control: unknown, options: { disabled?: boolean }) => {
      if (control === retryControl) retryDisabled = options.disabled;
    },
    HTMLButtonElement: class {},
    HTMLInputElement: class {},
    resolveSystemOneBrowserDriver,
    systemOneDriverIndicatorState,
    modelDefaults: {},
    packBrowserDriver: "standard",
    decisionConnectionReady: false,
  };
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const update = runInNewContext(`${code}; updateM1dReferenceBrowserPanel`, context) as () => void;

  update();
  assert.equal(glow, true);

  context.packChatRequestId = null;
  update();
  assert.equal(glow, false);
  context.packChatRequestId = "turn-1";

  context.m1dBrowserAgentState.sharing = false;
  context.m1dBrowserOperationPending = true;
  update();
  assert.equal(glow, false);
  assert.equal(retryDisabled, false);

  context.m1dBrowserAgentState.sharing = true;
  context.m1dBrowserOperationPending = false;
  context.m1dBrowserAgentState.error = "The agent lost control of the browser.";
  update();
  assert.equal(glow, false);

  context.m1dBrowserAgentState.error = null;
  context.m1dBrowserAgentState.action = null;
  update();
  assert.equal(glow, true);
  context.m1dBrowserAgentState.action = { label: "Inspecting page" };
  context.m1dBrowserAgentState.sharing = true;
  context.m1dBrowserAgentState.browserId = "other-browser";
  update();
  assert.equal(glow, false);

  context.m1dBrowserAgentState.browserId = "browser";
  context.m1dReferenceBrowserState.kind = "stopped";
  update();
  assert.equal(glow, false);

  context.m1dReferenceBrowserState.kind = "ready";
  context.m1dReferenceBrowserState.active = true;
  context.m1dReferenceBrowserState.visible = false;
  update();
  assert.equal(glow, false);

  assert.match(styles, /\.reference-browser-page-frame\s*\{[^}]*box-shadow:\s*0 8px 24px/s);
  assert.match(styles, /\.reference-browser-viewport\.is-agent-controlled \.reference-browser-page-frame\s*\{[^}]*inset 0 0 16px 3px/s);
});

test("browser cleanup never creates user-facing controls or messages", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const styles = await readFile("src/renderer/styles.css", "utf8");
  assert.doesNotMatch(source, /Retry browser cleanup/);
  assert.doesNotMatch(source, /Browser cleanup is still pending|Finish browser cleanup/);
  assert.doesNotMatch(styles, /reference-browser-cleanup-retry/);
});

test("cleanup state does not reopen the browser from Home", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["isM1dBrowserVisible", "renderSharedBrowserPane"].includes(item.name.text));
  assert.equal(declarations.length, 2);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const panel = {};
  const releasedTokens: Array<{ token: object; open: boolean }> = [];
  const menuToken = {};
  const browserHost = {
    hidden: true,
    children: [] as unknown[],
    contains: () => false,
    replaceChildren: (...children: unknown[]) => { browserHost.children = children; },
  };
  const context = {
    m1dBrowserPaneOpen: false,
    m1dBrowserTabActive: false,
    m1dReferenceBrowserState: null,
    m1dBrowserCleanup: { remember: () => {} },
    m1dBrowserNotice: "",
    m1dViewportMenuOverlayTokens: new Set([menuToken]),
    browserHost,
    packScreen: false,
    canvasPanelCollapsed: false,
    document: { activeElement: null },
    HTMLInputElement: class {},
    HTMLTextAreaElement: class {},
    HTMLElement: class {},
    isHomeDestination: () => true,
    createM1dReferenceBrowserPanel: () => panel,
    setRendererOverlayOpen: (token: object, open: boolean) => {
      releasedTokens.push({ token, open });
    },
    updateM1dReferenceBrowserPanel: () => {},
    render: () => {},
  };
  context.render = runInNewContext(
    `${code}; renderSharedBrowserPane`,
    context,
  ) as () => void;
  context.render();
  assert.equal(browserHost.hidden, true);
  assert.equal(browserHost.children.length, 0);
  assert.deepEqual(releasedTokens, [{ token: menuToken, open: false }]);
  assert.equal(context.m1dViewportMenuOverlayTokens.size, 0);
});

test("layout follows scroll and view changes without exposing a hidden surface", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /content\.addEventListener\("scroll",/);
  assert.match(source, /new ResizeObserver\([\s\S]*?\)\.observe\(content\)/);
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const isVisible = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "isM1dBrowserVisible");
  const layout = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "layoutM1dReferenceBrowser");
  const sync = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "syncPanelLayout");
  assert.ok(isVisible && layout && sync);
  assert.match(sync.getText(), /layoutM1dReferenceBrowser\(\)/);
  let viewport: { getClientRects(): number[]; getBoundingClientRect(): object } | null = {
    getClientRects: () => [1],
    getBoundingClientRect: () => ({ x: 20, y: 0, width: 40, height: 40 })
  };
  const calls: Array<{ width: number; height: number; zoom?: number; sequence: number }> = [];
  const context = {
    m1dReferenceBrowserState: { kind: "ready", browserId: "browser", overlayEpoch: 0 },
    m1dLastHiddenBrowserLayoutKey: null as string | null,
    m1dBrowserAgentState: {
      viewport: { id: "wide-1600", label: "Wide 1600 × 900", width: 1600, height: 900 }
    },
    m1dLayoutSequence: 0,
    m1dBrowserPaneOpen: true,
    m1dBrowserTabActive: true,
    packScreen: false,
    canvasPanelCollapsed: false,
    isHomeDestination: () => false,
    browserHost: { hidden: false },
    m1dBrowserViewportBounds: null as { x: number; y: number; width: number; height: number } | null,
    visibleBrowserBounds,
    fitBrowserViewport,
    browserPageArea,
    document: { querySelector: (selector: string) =>
      selector === "#m1d-reference-browser-viewport" ? viewport : null },
    content: {
      getClientRects: () => [1],
      getBoundingClientRect: () => ({ x: 10, y: 20, width: 100, height: 80 })
    },
    canvasHost: {
      getClientRects: () => [1],
      getBoundingClientRect: () => ({ x: 10, y: 20, width: 100, height: 80 })
    },
    window: { demoCreator: { referenceBrowser: {
      layout: async (_id: string, value: typeof calls[number]) => { calls.push(value); }
    } } }
  };
  const code = ts.transpileModule(`${isVisible.getText()}\n${layout.getText()}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const run = runInNewContext(`${code}; layoutM1dReferenceBrowser`, context) as () => Promise<void>;
  await run();
  assert.deepEqual(Object.keys(calls[0] ?? {}).sort(),
    ["height", "overlayEpoch", "sequence", "width", "x", "y"]);
  assert.equal(calls[0]?.height, 0);
  assert.equal("zoom" in (calls[0] ?? {}), false);
  viewport = null;
  await run();
  assert.equal(calls.length, 1);
  context.m1dBrowserTabActive = false;
  await run();
  assert.equal(calls.length, 1);
});

test("the shared pane opens under the active Project or Pack owner", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "openSharedBrowser");
  assert.ok(declaration);
  const ownerRequests: unknown[] = [];
  const states = new Map<string, { kind: string; browserId: string; ownerGeneration: number }>();
  const context = {
    m1dBrowserPaneOpen: false,
    m1dBrowserTabActive: false,
    canvasPanelCollapsed: false,
    m1dBrowserOperationPending: false,
    m1dBrowserOpening: null as Promise<void> | null,
    m1dBrowserCleanup: {
      pending: new Set<string>(),
      get size() { return this.pending.size; },
      remember(id: string) { this.pending.add(id); },
      activate(id: string) { this.pending.delete(id); }
    },
    m1dBrowserCleanupRestoring: false,
    m1dBrowserCleanupRestoreError: null,
    m1dDialogs: { busy: false },
    m1dBrowserNotice: "",
    packScreen: false,
    packChatWorkspaceSnapshot: null as { workspaceId: string; revision: number } | null,
    packIntakeState: null as { intakeId: string; revision: number } | null,
    packOwner: null as { workspaceId: string; revision: number; ownerGeneration: number } | null,
    project: { id: "project-1" } as { id: string } | null,
    activeProjectFilePath: "C:\\projects\\demo.yaml",
    version: "project-version",
    m1dReferenceBrowserState: null as typeof states extends Map<string, infer T> ? T | null : never,
    m1dReferenceId: "saved-reference",
    m1dAddressValue: "",
    m1dOpeningClosePending: new Set<string>(),
    window: {
      demoCreator: {
        referenceBrowser: {
          projectOwner: async () => ({ projectVersion: "project-version", ownerGeneration: 3 }),
          packOwner: async () => ({ kind: "pack-workspace", workspaceId: "pack-1", revision: 4, ownerGeneration: 7 }),
          openOwned: async (request: Record<string, unknown>) => {
            ownerRequests.push(request);
            const state = {
              kind: "ready",
              browserId: `browser-${ownerRequests.length}`,
              ownerGeneration: request.expectedOwnerGeneration as number
            };
            states.set(state.browserId, state);
            return state;
          },
          stateV3: async (browserId: string) => states.get(browserId)!
        }
      }
    },
    setPanelCollapsed: () => {},
    render: () => {},
    updateM1dCleanupButton: () => {},
    clearM1dPageData: () => {},
    navigationNotice: () => null,
    layoutM1dReferenceBrowser: async () => {},
    requestAnimationFrame: () => {},
    document: { getElementById: () => null }
  };
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const open = runInNewContext(`${code}; openSharedBrowser`, context) as () => Promise<void>;

  await open();
  assert.deepEqual(JSON.parse(JSON.stringify(ownerRequests[0])), {
    kind: "project",
    expectedOwnerVersion: "project-version",
    expectedOwnerGeneration: 3
  });

  test("an agent browser open shows the Browser tab before the native tab exists", async () => {
    const source = await readFile("src/renderer/index.ts", "utf8");
    const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
    const declarations = file.statements.filter((item) =>
      ts.isFunctionDeclaration(item) &&
      ["showBrowserForAgentTabOpen", "keepAgentBrowserVisible"].includes(item.name?.text ?? ""));
    assert.equal(declarations.length, 2);
    const context = {
      handledVisibleBrowserActionSequence: 0,
      m1dBrowserAgentState: {
        action: { sequence: 4, label: "Opening target tab", requiresVisibleBrowser: true },
      },
      m1dReferenceBrowserState: null,
      m1dBrowserPaneOpen: true,
      m1dBrowserTabActive: true,
      render: () => {},
      requestAnimationFrame: (callback: () => void) => callback(),
      layoutM1dReferenceBrowser: async () => { layouts += 1; },
      receiveM1dReferenceBrowserState: () => {},
      window: { demoCreator: { referenceBrowser: { activeState: async () => ({
        kind: "ready",
        protocolVersion: 3,
        browserId: "browser-4",
      }) } } },
      setTimeout,
    };
    let layouts = 0;
    const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText;
    const show = runInNewContext(`${code}; showBrowserForAgentTabOpen`, context) as () => void;

    show();

    assert.equal(context.m1dBrowserPaneOpen, true);
    assert.equal(context.m1dBrowserTabActive, true);
    assert.equal(context.handledVisibleBrowserActionSequence, 4);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(layouts >= 1);
  });

  test("production wiring resolves an owned manual browser for author viewport changes", async () => {
    const source = await readFile("src/main/app.ts", "utf8");
    assert.match(source,
      /getTarget:\s*\([^)]*\)\s*=>\s*referenceBrowser\.ownedControlTarget\(\s*window as ReferenceBrowserWindow(?:,\s*selectedBrowserId)?\s*\)/u);
    assert.doesNotMatch(source,
      /getTarget:\s*\(\)\s*=>\s*referenceBrowser\.agentControlTarget/u);
  });
  assert.equal(context.m1dBrowserPaneOpen, true);
  assert.equal(context.m1dReferenceBrowserState?.browserId, "browser-1");

  context.packScreen = true;
  context.packChatWorkspaceSnapshot = { workspaceId: "pack-1", revision: 4 };
  context.packIntakeState = null;
  context.packOwner = { workspaceId: "pack-1", revision: 4, ownerGeneration: 7 };
  await open();
  assert.deepEqual(JSON.parse(JSON.stringify(ownerRequests[1])), {
    kind: "pack",
    expectedRevision: 4,
    expectedOwnerGeneration: 7
  });
  assert.equal(context.m1dReferenceBrowserState?.browserId, "browser-2");
});

test("the Pack browser footer keeps status and SystemOne visible at wide and narrow widths", async () => {
  const styles = await readFile("src/renderer/styles.css", "utf8");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(`<!doctype html><html><head><style>${styles}</style></head>
      <body>
        <div id="status" class="reference-browser-status-bar is-agent-driving" style="width:640px">
          <div class="reference-browser-driver">
            <span class="reference-browser-driver-icon"></span>
            <span id="label" class="reference-browser-driver-label">Agent is selecting on the page</span>
          </div>
          <span id="systemone" class="reference-browser-systemone is-enabled">SystemOne · Enabled</span>
          <button id="takeover" class="button button-quiet reference-browser-driver-action">Take over</button>
        </div>
      </body></html>`);
    await page.addScriptTag({ content: "window.__name = (target) => target;" });

    const measure = async () => page.evaluate(() => {
      const status = document.querySelector<HTMLElement>("#status")!;
      const label = document.querySelector<HTMLElement>("#label")!;
      const systemOne = document.querySelector<HTMLElement>("#systemone")!;
      const takeOver = document.querySelector<HTMLElement>("#takeover")!;
      const rect = (element: HTMLElement) => element.getBoundingClientRect();
      const statusRect = rect(status);
      const systemRect = rect(systemOne);
      const takeOverRect = rect(takeOver);
      const labelRect = rect(label);
      const systemStyle = getComputedStyle(systemOne);
      const labelStyle = getComputedStyle(label);
      return {
        statusHeight: statusRect.height,
        statusScrollHeight: status.scrollHeight,
        statusClientHeight: status.clientHeight,
        labelText: label.textContent,
        labelWidth: labelRect.width,
        labelClientWidth: label.clientWidth,
        labelScrollWidth: label.scrollWidth,
        labelTextOverflow: labelStyle.textOverflow,
        labelWhiteSpace: labelStyle.whiteSpace,
        labelFullyVisible: labelRect.left >= statusRect.left &&
          labelRect.right <= statusRect.right &&
          label.scrollWidth <= label.clientWidth,
        systemOneFullyVisible: systemRect.left >= statusRect.left &&
          systemRect.right <= statusRect.right &&
          systemOne.scrollWidth <= systemOne.clientWidth,
        takeOverFullyVisible: takeOverRect.left >= statusRect.left &&
          takeOverRect.right <= statusRect.right &&
          takeOver.scrollWidth <= takeOver.clientWidth,
        systemOneWhiteSpace: systemStyle.whiteSpace,
      };
    });

    const wide = await measure();
    assert.equal(wide.statusHeight, 32);
    assert.equal(wide.statusScrollHeight <= wide.statusClientHeight, true);
    assert.equal(wide.labelText, "Agent is selecting on the page");
    assert.equal(wide.labelFullyVisible, true);
    assert.equal(wide.systemOneFullyVisible, true);
    assert.equal(wide.takeOverFullyVisible, true);
    assert.equal(wide.labelTextOverflow, "ellipsis");
    assert.equal(wide.labelWhiteSpace, "nowrap");
    assert.equal(wide.systemOneWhiteSpace, "nowrap");

    await page.locator("#status").evaluate((element) => {
      (element as HTMLElement).style.width = "360px";
    });
    const narrow = await measure();
    assert.equal(narrow.statusHeight, 32);
    assert.equal(narrow.statusScrollHeight <= narrow.statusClientHeight, true);
    assert.equal(narrow.labelScrollWidth > narrow.labelClientWidth, true);
    assert.equal(narrow.labelTextOverflow, "ellipsis");
    assert.equal(narrow.systemOneFullyVisible, true);
    assert.equal(narrow.takeOverFullyVisible, true);
  } finally {
    await browser.close();
  }
});

test("the browser status bar exposes the driver and share action", async () => {
  const source = await readFile("src/renderer/browser-canvas.ts", "utf8");
  const file = ts.createSourceFile("browser-canvas.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["appendBrowserCanvasControls", "browserAgentActionStatus",
      "systemOneDriverIndicatorState",
      "browserAgentIsDriving", "browserDriverStatusText",
      "browserUserHasControl", "createViewportMenu"].includes(item.name.text));
  assert.equal(declarations.length, 7);
  class Element {
    children: Element[] = [];
    attributes = new Map<string, string>();
    className = "";
    label = "";
    title = "";
    disabled = false;
    hidden = false;
    id = "";
    style: Record<string, string> = {};
    action: (() => void) | null = null;
    classes = new Set<string>();
    classList = {
      add: (...names: string[]) => { for (const name of names) this.classes.add(name); },
      remove: (...names: string[]) => { for (const name of names) this.classes.delete(name); },
      toggle: (name: string, force?: boolean) => {
        const enabled = force ?? !this.classes.has(name);
        if (enabled) this.classes.add(name);
        else this.classes.delete(name);
        return enabled;
      },
      contains: (name: string) => this.classes.has(name)
    };
    append(...children: Element[]) { this.children.push(...children); }
    prepend(...children: Element[]) { this.children.unshift(...children); }
    querySelector(_selector: string): Element | null { return null; }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    addEventListener() {}
  }
  const context = {
    agentState: {
      browserId: "browser",
      sharing: false,
      error: null,
      action: null as { label: string } | null,
    },
    activeTurn: true,
    packShareEligible: true,
    document: { createElement: () => new Element() },
    dependencies: {
      iconButton: (label: string, _icon: string, action: () => void,
      disabled = false, id?: string) => Object.assign(new Element(), {
        label, disabled, id: id ?? "", action
      }),
      button: (label: string, action: () => void, options: { disabled?: boolean } = {}) =>
        Object.assign(new Element(), { label, disabled: options.disabled ?? false, action }),
      fluentIcon: () => new Element(),
      textElement: (_tag: string, label: string) => Object.assign(new Element(), { label }),
      errorText: (value: string) => value,
      emptyState: () => new Element(),
    },
    viewportPresets: [
      { id: "desktop-1440", label: "Desktop 1440 × 900", width: 1440, height: 900 }
    ],
    operationPending: false,
    onShare: async (browserId: string) => {
      assert.equal(browserId, "browser");
    },
    onStopSharing: async () => {},
    onTakeOver: async () => {},
    onHandoff: async () => {},
    onClosePopup: async () => {},
    onCloseBrowser: async () => {},
    onShowAccessInformation: async () => {},
    onSelectViewport: async () => {},
    exports: {},
  };
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const render = runInNewContext(`${code}; appendBrowserCanvasControls`, context) as (
    panel: Element, toolbar: Element, props: Record<string, unknown>
  ) => void;
  const state = {
    kind: "ready", browserId: "browser", controlState: "app", active: true, visible: true,
    overlayHidden: false, navigationStatus: "loaded", manualInputEnabled: false
  };
  let takeovers = 0;
  const onTakeOver = async (browserId: string) => {
    assert.equal(browserId, "browser");
    takeovers++;
  };
  const renderState = () => {
    const toolbar = new Element();
    const panel = new Element();
    render(panel, toolbar, {
      state,
      ...context,
      onTakeOver,
    });
    const statusBar = panel.children.find((child) =>
      child.className.includes("reference-browser-status-bar"));
    const controls = toolbar.children[0];
    const share = controls?.children.find((child) => child.id === "m1d-browser-share");
    const takeOver = panel.children.flatMap((child) => [child, ...child.children])
      .find((child) => child.id === "m1d-browser-takeover");
    return { statusBar, share, takeOver };
  };

  assert.equal(renderState().share?.label, "Share");
  assert.equal(renderState().share?.attributes.get("aria-pressed"), "false");
  renderState().share?.action?.();
  assert.doesNotMatch(renderState().statusBar?.className ?? "", /is-agent-driving/);
  context.agentState.sharing = true;
  context.agentState.action = {
    label: "Discovering icons 1,064 of 1,466",
  };
  assert.equal(renderState().share?.label, "Shared");
  assert.equal(renderState().share?.attributes.get("aria-pressed"), "true");
  assert.equal(renderState().takeOver?.label, "Take over");
  await renderState().takeOver?.action?.();
  assert.equal(takeovers, 1);
  assert.match(renderState().statusBar?.className ?? "", /is-agent-driving/);
  const activityLabels = renderState().statusBar?.children
    .flatMap((child) => child.children)
    .map((child) => child.label) ?? [];
  assert.match(activityLabels.join(" "), /Agent is discovering icons/u);
  assert.doesNotMatch(activityLabels.join(" "), /Agent is using this tab/u);
  assert.equal(activityLabels.filter((label) => label === "Agent").length, 0);
  const activity = renderState().statusBar?.children
    .flatMap((child) => child.children)
    .find((child) => child.label.startsWith("Agent is"));
  assert.equal(activity?.title, "Agent is discovering icons");
  const progress = renderState().statusBar?.children
    .flatMap((child) => child.children)
    .find((child) => child.attributes.get("role") === "progressbar");
  assert.equal(progress?.attributes.get("aria-valuenow"), "1064");
  assert.equal(progress?.attributes.get("aria-valuemax"), "1466");
  context.agentState.action = null;
  assert.match(renderState().statusBar?.className ?? "", /is-agent-driving/);
  assert.equal(renderState().takeOver?.hidden, false);
  context.agentState.action = { label: "Agent is using the browser" };
  context.activeTurn = false;
  const ended = renderState();
  assert.doesNotMatch(ended.statusBar?.className ?? "", /is-agent-driving/);
  const endedLabels = ended.statusBar?.children
    .flatMap((child) => child.children)
    .map((child) => child.label) ?? [];
  assert.doesNotMatch(endedLabels.join(" "), /You are browsing/u);
  assert.match(endedLabels.join(" "), /App controls this tab/u);
  assert.equal(ended.takeOver, undefined);
  state.controlState = "manual";
  state.manualInputEnabled = true;
  const manualLabels = renderState().statusBar?.children
    .flatMap((child) => child.children)
    .map((child) => child.label) ?? [];
  assert.match(manualLabels.join(" "), /You are browsing/u);
  state.controlState = "app";
  state.manualInputEnabled = false;
  context.packShareEligible = false;
  const packShare = renderState();
  assert.equal(packShare.share?.disabled, true);
  assert.equal(packShare.share?.label, "Share");
  context.packShareEligible = true;
  context.activeTurn = true;
  const eligiblePackShare = renderState();
  assert.equal(eligiblePackShare.share?.disabled, false);
  assert.equal(eligiblePackShare.share?.label, "Shared");
});

test("browser and Pack canvases follow the agent until the author chooses a tab", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "activeCanvasTurnId",
    "beginCanvasAutoFollowTurn",
    "suppressCanvasAutoFollow",
    "showAgentBrowserCanvasWhenActive",
    "showBuiltPackCanvas",
  ]);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name && names.has(item.name.text));
  assert.equal(declarations.length, names.size);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const context = {
    packChatRequestId: "turn-1",
    packIntakeRequestId: null as string | null,
    chatRequestActive: false,
    activeChatMessageId: "",
    packChatToolStatus: null,
    packChatToolTaskId: null,
    canvasAutoFollowTurn: "",
    canvasAutoFollowSuppressed: false,
    canvasAutoFollowLastBrowserAction: "",
    canvasAutoFollowPackStates: new Map<string, string>(),
    canvasAutoFollowCompletedTasks: new Set<string>(),
    m1dReferenceBrowserState: {
      kind: "ready",
      browserId: "browser-1",
    },
    m1dBrowserAgentState: {
      sharing: true,
      error: null as string | null,
      browserId: "browser-1",
      action: { label: "Opening target tab", sequence: 3 },
    },
    m1dBrowserPaneOpen: false,
    m1dBrowserTabActive: false,
    packScreen: true,
    packView: "references",
    renders: 0,
    render: () => { context.renders++; },
  };
  const api = runInNewContext(
    `${code}; ({
      showAgentBrowserCanvasWhenActive,
      showBuiltPackCanvas,
      suppressCanvasAutoFollow
    })`,
    context,
  ) as {
    showAgentBrowserCanvasWhenActive(): void;
    showBuiltPackCanvas(snapshot: Record<string, unknown>): void;
    suppressCanvasAutoFollow(): void;
  };

  api.showAgentBrowserCanvasWhenActive();
  assert.equal(context.m1dBrowserTabActive, true);
  assert.equal(context.m1dBrowserPaneOpen, true);

  api.showBuiltPackCanvas({
    workspaceId: "pack-1",
    creationTask: { taskId: "task-1", sequence: 0, status: "running" },
    kind: "icon-collection",
  });
  const firstBuild = {
    workspaceId: "pack-1",
    creationTask: { taskId: "task-1", sequence: 1, status: "completed" },
    kind: "icon-collection",
  };
  assert.equal(context.m1dBrowserTabActive, true);
  context.m1dBrowserAgentState.action = { label: "Inspecting shared page", sequence: 4 };
  api.showAgentBrowserCanvasWhenActive();
  assert.equal(context.m1dBrowserTabActive, true);
  api.showAgentBrowserCanvasWhenActive();
  assert.equal(context.m1dBrowserTabActive, true);

  api.showBuiltPackCanvas(firstBuild);
  assert.equal(context.m1dBrowserTabActive, false);
  assert.equal(context.packView, "editor");
  assert.equal(context.renders, 3);

  context.m1dBrowserAgentState.action = { label: "Opening target tab", sequence: 5 };
  api.showAgentBrowserCanvasWhenActive();
  assert.equal(context.m1dBrowserTabActive, true);

  api.showBuiltPackCanvas(firstBuild);
  assert.equal(context.m1dBrowserTabActive, true);
  assert.equal(context.renders, 4);
  api.showBuiltPackCanvas({
    ...firstBuild,
    creationTask: { ...firstBuild.creationTask, sequence: 2 },
  });
  assert.equal(context.m1dBrowserTabActive, true);
  assert.equal(context.renders, 4);
  context.m1dBrowserAgentState.action = { label: "Inspecting icons", sequence: 6 };
  api.showAgentBrowserCanvasWhenActive();
  assert.equal(context.m1dBrowserTabActive, true);

  api.showBuiltPackCanvas({
    workspaceId: "pack-1",
    creationTask: { taskId: "task-2", sequence: 0, status: "running" },
    kind: "icon-collection",
  });
  api.showBuiltPackCanvas({
    workspaceId: "pack-1",
    creationTask: { taskId: "task-2", sequence: 1, status: "completed" },
    kind: "icon-collection",
  });
  assert.equal(context.m1dBrowserTabActive, false);
  assert.equal(context.packView, "editor");
  assert.equal(context.renders, 6);

  context.m1dBrowserAgentState.action = { label: "Opening another tab", sequence: 7 };
  api.suppressCanvasAutoFollow();
  api.showAgentBrowserCanvasWhenActive();
  assert.equal(context.m1dBrowserTabActive, false);
  api.showBuiltPackCanvas({
    workspaceId: "pack-1",
    creationTask: { taskId: "task-3", sequence: 1, status: "completed" },
    kind: "icon-collection",
  });
  assert.equal(context.m1dBrowserTabActive, false);
  assert.equal(context.renders, 6);
});

test("intake promotion and build updates preserve an active agent browser", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set([
    "activeCanvasTurnId",
    "beginCanvasAutoFollowTurn",
    "suppressCanvasAutoFollow",
    "showAgentBrowserCanvasWhenActive",
    "showBuiltPackCanvas",
  ]);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name && names.has(item.name.text));
  assert.equal(declarations.length, names.size);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const context = {
    packChatRequestId: null as string | null,
    packIntakeRequestId: "intake-turn" as string | null,
    chatRequestActive: false,
    activeChatMessageId: "",
    packChatToolStatus: null,
    packChatToolTaskId: null,
    canvasAutoFollowTurn: "",
    canvasAutoFollowSuppressed: false,
    canvasAutoFollowLastBrowserAction: "",
    canvasAutoFollowPackStates: new Map<string, string>(),
    canvasAutoFollowCompletedTasks: new Set<string>(),
    m1dReferenceBrowserState: { kind: "ready", browserId: "browser-1" },
    m1dBrowserAgentState: {
      sharing: true,
      error: null as string | null,
      browserId: "browser-1",
      action: { label: "Opening target tab", sequence: 10 },
    },
    m1dBrowserPaneOpen: false,
    m1dBrowserTabActive: false,
    packScreen: true,
    packView: "editor",
    renders: 0,
    render: () => { context.renders++; },
  };
  const api = runInNewContext(
    `${code}; ({
      showAgentBrowserCanvasWhenActive,
      showBuiltPackCanvas
    })`,
    context,
  ) as {
    showAgentBrowserCanvasWhenActive(): void;
    showBuiltPackCanvas(snapshot: Record<string, unknown>): void;
  };

  api.showAgentBrowserCanvasWhenActive();
  assert.equal(context.m1dBrowserTabActive, true);

  context.packIntakeRequestId = null;
  context.packChatRequestId = "intake-turn";
  api.showBuiltPackCanvas({
    workspaceId: "pack-promoted",
    kind: "icon-collection",
    creationTask: { taskId: "download", sequence: 0, status: "running", stage: "preparing-icons" },
  });
  assert.equal(context.m1dBrowserTabActive, true);

  api.showBuiltPackCanvas({
    workspaceId: "pack-promoted",
    kind: "icon-collection",
    creationTask: { taskId: "download", sequence: 1, status: "running", stage: "building" },
  });
  assert.equal(context.m1dBrowserTabActive, true);

  api.showBuiltPackCanvas({
    workspaceId: "pack-promoted",
    kind: "icon-collection",
    creationTask: { taskId: "download", sequence: 2, status: "failed", stage: "review" },
    build: { status: "succeeded" },
  });
  assert.equal(context.m1dBrowserTabActive, true);
  assert.equal(context.packView, "editor");

  api.showBuiltPackCanvas({
    workspaceId: "pack-promoted",
    kind: "icon-collection",
    creationTask: { taskId: "download", sequence: 3, status: "completed", stage: "review" },
  });
  assert.equal(context.m1dBrowserTabActive, false);
  assert.equal(context.packView, "editor");
  assert.equal(context.renders, 2);
  api.showBuiltPackCanvas({
    workspaceId: "pack-promoted",
    kind: "icon-collection",
    creationTask: { taskId: "download", sequence: 3, status: "completed", stage: "review" },
  });
  assert.equal(context.renders, 2);
});

test("hidden or nonselected browser sends 0x0 and never revives cached bounds", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["isM1dBrowserVisible", "layoutM1dReferenceBrowser"].includes(item.name.text));
  assert.equal(declarations.length, 2);
  const calls: Array<{ x: number; y: number; width: number; height: number; zoom: number }> = [];
  const context = {
    m1dReferenceBrowserState: { kind: "ready", browserId: "browser-1", overlayEpoch: 0 },
    m1dLastHiddenBrowserLayoutKey: null as string | null,
    m1dBrowserAgentState: {
      viewport: { id: "wide-1600", label: "Wide 1600 × 900", width: 1600, height: 900 },
    },
    m1dLayoutSequence: 0,
    m1dBrowserPaneOpen: true,
    m1dBrowserTabActive: false,
    packScreen: true,
    canvasPanelCollapsed: false,
    isHomeDestination: () => false,
    browserHost: { hidden: true },
    m1dBrowserViewportBounds: { x: 286, y: 263, width: 1128, height: 705 },
    fitBrowserViewport,
    browserPageArea,
    document: {
      querySelector: (selector: string) => selector === "#m1d-reference-browser-viewport"
        ? {
            getClientRects: () => [1],
            getBoundingClientRect: () => ({ x: 286, y: 263, width: 1128, height: 705 }),
          }
        : null,
    },
    window: {
      devicePixelRatio: 1,
      demoCreator: {
        referenceBrowser: {
          layout: async (_id: string, value: typeof calls[number]) => { calls.push(value); },
        },
      },
    },
  };
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const run = runInNewContext(`${code}; layoutM1dReferenceBrowser`, context) as () => Promise<void>;

  await run();
  assert.deepEqual(
    { x: calls[0]?.x, y: calls[0]?.y, width: calls[0]?.width, height: calls[0]?.height },
    { x: 0, y: 0, width: 0, height: 0 },
  );

  // Also when m1dBrowserTabActive is true on Home, hidden browserHost still sends 0x0.
  context.m1dBrowserTabActive = true;
  context.packScreen = false;
  context.isHomeDestination = () => true;
  await run();
  assert.equal(calls.length, 1);
});

test("failed or stale openSharedBrowser restores only its own flags and preserves a newer owner", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "openSharedBrowser");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;

  // Case 1: openOwned fails -> flags revert to false/false and no orphan browser stays open.
  const retired: string[] = [];
  const failContext = {
    m1dBrowserPaneOpen: false,
    m1dBrowserTabActive: false,
    canvasPanelCollapsed: false,
    m1dBrowserOperationPending: false,
    m1dBrowserOpening: null as Promise<void> | null,
    m1dBrowserCleanup: { remember: () => {}, complete: () => {}, activate: () => {} },
    m1dDialogs: { busy: false },
    m1dBrowserNotice: "",
    packScreen: true,
    packLibraryChatState: null,
    packChatWorkspaceSnapshot: { workspaceId: "pack-1", revision: 1 },
    packIntakeState: null,
    packOwner: null,
    project: null,
    activeProjectFilePath: "",
    version: "",
    m1dReferenceBrowserState: null as { kind: string; browserId: string; ownerGeneration: number } | null,
    m1dReferenceId: null,
    m1dAddressValue: "",
    m1dOpeningClosePending: new Set<string>(),
    window: {
      demoCreator: {
        referenceBrowser: {
          packOwner: async () => ({ kind: "pack-workspace", workspaceId: "pack-1", revision: 1, ownerGeneration: 1 }),
          openOwned: async () => { throw new Error("Failed to open"); },
          close: async (id: string) => { retired.push(id); return { kind: "closed" }; },
        },
      },
    },
    setPanelCollapsed: () => {},
    render: () => {},
    updateM1dCleanupButton: () => {},
    clearM1dPageData: () => {},
    navigationNotice: () => null,
    layoutM1dReferenceBrowser: async () => {},
    requestAnimationFrame: () => {},
    rendererErrorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
    document: { getElementById: () => null },
  };
  await (runInNewContext(`${code}; openSharedBrowser`, failContext) as () => Promise<void>)();
  assert.equal(failContext.m1dBrowserPaneOpen, false);
  assert.equal(failContext.m1dBrowserTabActive, false);
  assert.equal(failContext.m1dReferenceBrowserState, null);

  // Case 2: stale owner response arrives after a newer owner's valid browser is already active.
  let resolveOwned!: (value: unknown) => void;
  const staleContext = {
    ...failContext,
    m1dOpeningClosePending: new Set<string>(),
    window: {
      demoCreator: {
        referenceBrowser: {
          packOwner: async () => ({ kind: "pack-workspace", workspaceId: "pack-1", revision: 1, ownerGeneration: 1 }),
          openOwned: () => new Promise((resolve) => { resolveOwned = resolve; }),
          stateV3: async (browserId: string) => ({ kind: "ready", browserId, ownerGeneration: 1 }),
          close: async (id: string) => { retired.push(id); return { kind: "closed" }; },
        },
      },
    },
  };
  const pendingOpen = (runInNewContext(`${code}; openSharedBrowser`, staleContext) as () => Promise<void>)();
  await new Promise((r) => setTimeout(r, 0));
  // Simulate newer owner taking over mid-flight.
  staleContext.m1dReferenceBrowserState = { kind: "ready", browserId: "newer-browser", ownerGeneration: 2 };
  staleContext.m1dBrowserPaneOpen = true;
  staleContext.m1dBrowserTabActive = true;
  resolveOwned({ kind: "ready", browserId: "stale-browser", ownerGeneration: 1 });
  await pendingOpen;
  assert.equal(staleContext.m1dBrowserPaneOpen, true);
  assert.equal(staleContext.m1dBrowserTabActive, true);
  assert.equal(staleContext.m1dReferenceBrowserState?.browserId, "newer-browser");
  assert.deepEqual(retired, ["stale-browser"]);
});

test("app and transition states never report You are browsing and expose truthful Take control", async () => {
  const source = await readFile("src/renderer/browser-canvas.ts", "utf8");
  const file = ts.createSourceFile("browser-canvas.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["appendBrowserCanvasControls", "browserAgentActionStatus",
      "systemOneDriverIndicatorState",
      "browserAgentIsDriving", "browserDriverStatusText",
      "browserUserHasControl", "createViewportMenu"].includes(item.name.text));
  assert.equal(declarations.length, 7);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;

  class Element {
    id = "";
    className = "";
    hidden = false;
    disabled = false;
    label = "";
    action: (() => unknown) | undefined;
    attributes = new Map<string, string>();
    children: Element[] = [];
    append(...items: Array<Element | string>) {
      for (const item of items) if (item instanceof Element) this.children.push(item);
    }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    addEventListener() {}
    querySelector() { return null; }
  }
  const makeProps = (state: Record<string, unknown>) => ({
    state,
    agentState: { sharing: false, browserId: null, error: null, action: null },
    packShareEligible: true,
    activeTurn: false,
    operationPending: false,
    viewportPresets: [{ id: "wide-1600", label: "Wide 1600 × 900", width: 1600, height: 900 }],
    onShare: () => {},
    onStopSharing: () => {},
    onHandoff: () => {},
    onClosePopup: () => {},
    onCloseBrowser: () => {},
    onShowAccessInformation: () => {},
    onSelectViewport: () => {},
    dependencies: {
      button: (label: string, action: () => unknown, options: { className?: string; disabled?: boolean } = {}) => {
        const el = new Element();
        el.label = label;
        el.className = options.className ?? "";
        el.disabled = Boolean(options.disabled);
        el.action = action;
        return el;
      },
      iconButton: (label: string, _icon: string, _action: unknown, disabled = false, id = "") => {
        const el = new Element();
        el.id = id;
        el.label = label;
        el.disabled = disabled;
        return el;
      },
      textElement: (_tag: string, text: string, className = "") => {
        const el = new Element();
        el.label = text;
        el.className = className;
        return el;
      },
      fluentIcon: () => new Element(),
      errorText: (v: string) => v,
    },
  });
  const render = runInNewContext(
    `${code}; appendBrowserCanvasControls`,
    { exports: {}, document: { createElement: () => new Element() }, browserViewportPresets: [] },
  ) as (panel: Element, toolbar: Element, props: Record<string, unknown>) => void;

  const inspect = (state: Record<string, unknown>) => {
    const panel = new Element();
    const toolbar = new Element();
    render(panel, toolbar, makeProps(state));
    const all = (root: Element): Element[] => [root, ...root.children.flatMap(all)];
    const nodes = [...all(panel), ...all(toolbar)];
    const statusLabel = nodes.find((n) => n.className.includes("reference-browser-driver-label"))?.label ?? "";
    const takeControl = nodes.find((n) => n.id === "m1d-browser-take-control");
    return { statusLabel, takeControl };
  };

  for (const [state, expectedLabel] of [
    [{ kind: "ready", browserId: "b1", controlState: "app", active: true, visible: true, overlayHidden: false, manualInputEnabled: false }, "App controls this tab"],
    [{ kind: "ready", browserId: "b1", controlState: "taking-over", active: true, visible: true, overlayHidden: false, manualInputEnabled: false }, "Taking control…"],
    [{ kind: "ready", browserId: "b1", controlState: "returning", active: true, visible: true, overlayHidden: false, manualInputEnabled: false }, "Returning control…"],
    [{ kind: "ready", browserId: "b1", controlState: "manual", active: true, visible: false, overlayHidden: false, manualInputEnabled: false }, "Browser view is hidden"],
    [{ kind: "ready", browserId: "b1", controlState: "manual", active: true, visible: true, overlayHidden: false, manualInputEnabled: false }, "Browser input is disabled"],
    [{ kind: "ready", browserId: "b1", controlState: "manual", active: true, visible: true, overlayHidden: false }, "Browser input is disabled"],
  ] as const) {
    const res = inspect(state as Record<string, unknown>);
    assert.notEqual(res.statusLabel, "You are browsing");
    assert.equal(res.statusLabel, expectedLabel);
    if (state.controlState === "app") {
      assert.equal(res.takeControl?.disabled, false);
    } else {
      assert.equal(res.takeControl, undefined);
    }
  }

  const sharedState = {
    kind: "ready",
    browserId: "b1",
    controlState: "app",
    active: true,
    visible: true,
    overlayHidden: false,
  };
  const renderSharedTakeover = (takeoverPending: boolean) => {
    const panel = new Element();
    const toolbar = new Element();
    const props = {
      ...makeProps(sharedState),
      agentState: { sharing: true, browserId: "b1", error: null, action: null },
      activeTurn: true,
      operationPending: true,
      takeoverPending,
      onTakeOver: () => {},
    };
    render(panel, toolbar, props);
    const all = (root: Element): Element[] => [root, ...root.children.flatMap(all)];
    return all(panel).concat(all(toolbar)).find((node) => node.id === "m1d-browser-takeover");
  };
  assert.equal(renderSharedTakeover(false)?.disabled, false);
  assert.equal(renderSharedTakeover(true)?.disabled, true);
  const sharedTakeoverProps = {
    ...makeProps(sharedState),
    agentState: { sharing: true, browserId: "b1", error: null, action: null },
    activeTurn: true,
    operationPending: false,
    takeoverPending: true,
    onTakeOver: () => {},
  };
  const pendingPanel = new Element();
  const pendingToolbar = new Element();
  render(pendingPanel, pendingToolbar, sharedTakeoverProps);
  const pendingNodes = (function all(root: Element): Element[] {
    return [root, ...root.children.flatMap(all)];
  })(pendingPanel).concat((function all(root: Element): Element[] {
    return [root, ...root.children.flatMap(all)];
  })(pendingToolbar));
  assert.equal(
    pendingNodes.find((node) => node.id === "m1d-browser-share")?.disabled,
    true,
  );
  const retryCalls: string[] = [];
  const retryPanel = new Element();
  const retryToolbar = new Element();
  render(retryPanel, retryToolbar, {
    ...makeProps(sharedState),
    operationPending: true,
    onTakeOver: () => { retryCalls.push("takeover"); },
    onHandoff: () => { retryCalls.push("handoff"); },
  });
  const retryNodes = [...(function all(root: Element): Element[] {
    return [root, ...root.children.flatMap(all)];
  })(retryPanel), ...(function all(root: Element): Element[] {
    return [root, ...root.children.flatMap(all)];
  })(retryToolbar)];
  const retry = retryNodes.find((node) => node.id === "m1d-browser-take-control");
  assert.equal(retry?.disabled, false);
  retry?.action?.();
  assert.deepEqual(retryCalls, ["takeover"]);

  const manual = inspect({
    kind: "ready", browserId: "b1", controlState: "manual",
    active: true, visible: true, overlayHidden: false, manualInputEnabled: true,
  });
  assert.equal(manual.statusLabel, "You are browsing");
});

test("openM1dReferenceBrowser closes new orphan on rejection, preserves reused browser, and leaves newer owner intact", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["resetM1dReferenceBrowserState", "openM1dReferenceBrowser"].includes(item.name.text));
  assert.equal(declarations.length, 2);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;

  const makeContext = (opts: {
    existing?: { kind: string; browserId: string; ownerGeneration: number } | null;
    openOwned: () => Promise<unknown>;
    openProjectReference: () => Promise<unknown>;
    closed: string[];
  }) => ({
    m1dBrowserOperationPending: false,
    m1dBrowserPaneOpen: Boolean(opts.existing),
    m1dBrowserTabActive: Boolean(opts.existing),
    m1dBrowserOpening: null as Promise<void> | null,
    m1dBrowserCleanup: { remember: () => {}, complete: () => {}, activate: () => {} },
    m1dDialogs: { busy: false },
    m1dBrowserNotice: "",
    resourceNotice: "",
    packScreen: false,
    view: { kind: "references" },
    project: { id: "p1" },
    activeProjectFilePath: "C:\\demo.yaml",
    version: "v1",
    m1dReferenceBrowserState: opts.existing ?? null,
    m1dLastHiddenBrowserLayoutKey: null as string | null,
    m1dReferenceId: null as string | null,
    m1dAddressValue: "",
    m1dOpeningClosePending: new Set<string>(),
    window: {
      demoCreator: {
        referenceBrowser: {
          projectOwner: async () => ({ projectVersion: "v1", ownerGeneration: 1 }),
          openOwned: opts.openOwned,
          openProjectReference: opts.openProjectReference,
          stateV3: async (id: string) => ({ kind: "ready", browserId: id, ownerGeneration: 1 }),
          close: async (id: string) => { opts.closed.push(id); return { kind: "closed" }; },
        },
      },
    },
    render: () => {},
    updateM1dCleanupButton: () => {},
    clearM1dPageData: () => {},
    navigationNotice: () => null,
    layoutM1dReferenceBrowser: async () => {},
    requestAnimationFrame: () => {},
    rendererErrorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  });

  // 1. New browser B opened, then openProjectReference rejects -> B must be closed and state cleared.
  const closed1: string[] = [];
  const ctx1 = makeContext({
    existing: null,
    closed: closed1,
    openOwned: async () => ({ kind: "ready", browserId: "new-B", ownerGeneration: 1 }),
    openProjectReference: async () => { throw new Error("Reference failed"); },
  });
  await (runInNewContext(`${code}; openM1dReferenceBrowser`, ctx1) as (id: string) => Promise<void>)("ref-1");
  assert.deepEqual(closed1, ["new-B"]);
  assert.equal(ctx1.m1dReferenceBrowserState, null);
  assert.equal(ctx1.m1dBrowserPaneOpen, false);
  assert.equal(ctx1.m1dBrowserTabActive, false);

  // 2. Reused previous browser A, then openProjectReference rejects -> A must NOT be closed or cleared.
  const closed2: string[] = [];
  const reusedA = { kind: "ready", browserId: "reused-A", ownerGeneration: 1 };
  const ctx2 = makeContext({
    existing: reusedA,
    closed: closed2,
    openOwned: async () => reusedA,
    openProjectReference: async () => { throw new Error("Reference failed"); },
  });
  await (runInNewContext(`${code}; openM1dReferenceBrowser`, ctx2) as (id: string) => Promise<void>)("ref-2");
  assert.deepEqual(closed2, []);
  assert.equal(ctx2.m1dReferenceBrowserState?.browserId, "reused-A");
  assert.equal(ctx2.m1dBrowserPaneOpen, true);

  // 3. Newer owner arrives while openProjectReference is awaiting -> newer owner is never closed or cleared.
  const closed3: string[] = [];
  let rejectRef!: (err: Error) => void;
  const ctx3 = makeContext({
    existing: null,
    closed: closed3,
    openOwned: async () => ({ kind: "ready", browserId: "old-B", ownerGeneration: 1 }),
    openProjectReference: () => new Promise((_res, rej) => { rejectRef = rej; }),
  });
  const pending = (runInNewContext(`${code}; openM1dReferenceBrowser`, ctx3) as (id: string) => Promise<void>)("ref-3");
  await new Promise((r) => setTimeout(r, 0));
  ctx3.version = "v2";
  ctx3.m1dReferenceBrowserState = { kind: "ready", browserId: "newer-C", ownerGeneration: 2 };
  ctx3.m1dBrowserPaneOpen = true;
  ctx3.m1dBrowserTabActive = true;
  rejectRef(new Error("Owner changed"));
  await pending;
  assert.deepEqual(closed3, ["old-B"]);
  assert.equal(ctx3.m1dReferenceBrowserState?.browserId, "newer-C");
  assert.equal(ctx3.m1dBrowserPaneOpen, true);
  assert.equal(ctx3.m1dBrowserTabActive, true);
});

test("background-eligible Pack runs do not switch views in renderer", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const decl = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "showAgentBrowserCanvasWhenActive");
  assert.ok(decl);
  const code = ts.transpileModule(decl.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const context = {
    m1dReferenceBrowserState: { kind: "ready", browserId: "browser-1" },
    m1dBrowserAgentState: {
      sharing: true,
      error: null,
      browserId: "browser-1",
      backgroundEligible: true,
      action: { label: "Agent is opening a browser tab", sequence: 1 },
    },
    m1dBrowserPaneOpen: false,
    m1dBrowserTabActive: false,
    canvasAutoFollowSuppressed: false,
    canvasAutoFollowLastBrowserAction: "",
    beginCanvasAutoFollowTurn: () => {},
    render: () => { throw new Error("render must not be called for background-eligible Pack runs"); },
  };
  const show = runInNewContext(`${code}; showAgentBrowserCanvasWhenActive`, context) as () => void;
  show();
  assert.equal(context.m1dBrowserPaneOpen, false);
  assert.equal(context.m1dBrowserTabActive, false);
});

test("Active work row renders live site, thumbnail when available, Open browser, and Stop", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /openDirectorWorkBrowser/);
  assert.match(source, /stopDirectorWorkRow/);
  assert.match(source, /director-row-thumbnail/);
  assert.match(source, /button\("Open browser"/);
  assert.match(source, /button\("Stop"/);
  assert.match(source, /This browser session is no longer active\./);
});

test("layoutM1dReferenceBrowser ignores stale overlay epoch race and retries latest epoch while surfacing real errors", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const isVisible = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "isM1dBrowserVisible");
  const layout = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "layoutM1dReferenceBrowser");
  assert.ok(isVisible && layout);
  const calls: Array<{ overlayEpoch: number }> = [];
  let failMode: "stale-once" | "stale-always" | "transition-once" | "active-state-fail" | "real-error" | "none" = "stale-once";
  let rafScheduled: (() => void) | null = null;
  let activeStateMode: "none" | "fail" = "none";
  const context = {
    requestAnimationFrame: (cb: () => void) => { rafScheduled = cb; return 1; },
    m1dReferenceBrowserState: { kind: "ready", browserId: "browser-1", overlayEpoch: 1, address: "https://example.test/" },
    m1dLastHiddenBrowserLayoutKey: null as string | null,
    m1dBrowserAgentState: {
      viewport: { id: "wide-1600", label: "Wide 1600 × 900", width: 1600, height: 900 },
    },
    m1dLayoutSequence: 0,
    m1dBrowserPaneOpen: true,
    m1dBrowserTabActive: true,
    m1dBrowserNotice: "",
    packScreen: true,
    canvasPanelCollapsed: false,
    isHomeDestination: () => false,
    browserHost: { hidden: false },
    m1dBrowserViewportBounds: null as { x: number; y: number; width: number; height: number } | null,
    fitBrowserViewport,
    browserPageArea,
    rendererErrorText: (err: unknown) => err instanceof Error ? err.message : String(err),
    document: {
      querySelector: (selector: string) => selector === "#m1d-reference-browser-viewport"
        ? {
            getClientRects: () => [1],
            getBoundingClientRect: () => ({ x: 20, y: 20, width: 800, height: 600 }),
            querySelector: () => null,
          }
        : null,
    },
    window: {
      devicePixelRatio: 1,
      demoCreator: {
        referenceBrowser: {
          activeState: async () => {
            if (activeStateMode === "fail") {
              throw new Error("activeState IPC failed");
            }
            return null;
          },
          layout: async (_id: string, value: { overlayEpoch: number }) => {
            calls.push({ overlayEpoch: value.overlayEpoch });
            if (failMode === "stale-once") {
              failMode = "none";
              context.m1dReferenceBrowserState = {
                ...context.m1dReferenceBrowserState,
                overlayEpoch: 2,
              };
              throw new Error("Error invoking remote method 'reference-browser:layout': Error: The browser layout overlay epoch is stale.");
            }
            if (failMode === "stale-always") {
              context.m1dReferenceBrowserState = {
                ...context.m1dReferenceBrowserState,
                overlayEpoch: context.m1dReferenceBrowserState.overlayEpoch + 1,
              };
              throw new Error("The browser layout overlay epoch is stale.");
            }
            if (failMode === "transition-once") {
              failMode = "none";
              throw new Error("Error invoking remote method 'reference-browser:layout': Error: The browser overlay transition is in progress.");
            }
            if (failMode === "active-state-fail") {
              throw new Error("The browser layout overlay epoch is stale.");
            }
            if (failMode === "real-error") {
              throw new Error("Invalid layout bounds.");
            }
          },
        },
      },
    },
  };
  const code = ts.transpileModule(`${isVisible.getText()}\n${layout.getText()}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const run = runInNewContext(`${code}; layoutM1dReferenceBrowser`, context) as () => Promise<void>;

  await run();
  assert.deepEqual(calls, [{ overlayEpoch: 1 }, { overlayEpoch: 2 }]);
  assert.equal(context.m1dBrowserNotice, "");

  // Transition in progress before local epoch advances schedules a retry without surfacing an error.
  failMode = "transition-once";
  await run();
  assert.equal(context.m1dBrowserNotice, "");
  assert.ok(rafScheduled);
  (rafScheduled as () => void)();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, [{ overlayEpoch: 1 }, { overlayEpoch: 2 }, { overlayEpoch: 2 }, { overlayEpoch: 2 }]);

  failMode = "real-error";
  await run();
  assert.equal(context.m1dBrowserNotice, "Invalid layout bounds.");

  // Exhausted retries surface the unresolved stale error instead of swallowing it.
  context.m1dBrowserNotice = "";
  failMode = "stale-always";
  await run();
  assert.match(context.m1dBrowserNotice, /overlay epoch is stale/u);

  // activeState failure is surfaced in m1dBrowserNotice instead of propagating or being swallowed.
  context.m1dBrowserNotice = "";
  failMode = "active-state-fail";
  activeStateMode = "fail";
  await run();
  assert.match(context.m1dBrowserNotice, /activeState IPC failed/u);
});


