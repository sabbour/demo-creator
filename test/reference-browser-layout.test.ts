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

test("browser address fills the toolbar and risk details stay in the access dialog", async () => {
  const renderer = await readFile("src/renderer/index.ts", "utf8");
  const styles = await readFile("src/renderer/styles.css", "utf8");
  assert.match(styles, /\.reference-browser-address\s*\{[^}]*min-width:\s*0;[^}]*flex:\s*1 1 0;[^}]*border-radius:[^}]*background:/s);
  assert.match(styles, /\.reference-browser-address:focus-within\s*\{[^}]*outline:\s*2px solid var\(--colorFocusRing\)/s);
  assert.match(styles, /\.reference-browser-address input:focus-visible\s*\{[^}]*outline:\s*0/s);
  assert.match(styles, /\.browser-host\s*\{[^}]*min-height:\s*0;[^}]*flex:\s*1 1 0/s);
  assert.match(styles, /\.reference-browser-viewport\s*\{[^}]*min-height:\s*0;[^}]*flex:\s*1 1 0/s);
  assert.match(styles, /\.reference-browser-address input\s*\{[^}]*margin:\s*0;[^}]*padding:\s*0;[^}]*font-size:\s*var\(--fontSizeBody\)/s);
  assert.doesNotMatch(renderer, /reference-browser-safety-line/);
  assert.doesNotMatch(styles, /reference-browser-safety-line/);
  assert.match(renderer, /<dialog id="browser-safety-dialog"[\s\S]*?<h2 id="browser-safety-title">Browser access information<\/h2>[\s\S]*?Other local processes that can reach the port can control the page\./);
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
    canvasHost: {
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
    packSnapshot: null as { workspaceId: string; revision: number } | null,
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
          packOwner: async () => ({ workspaceId: "pack-1", revision: 4, ownerGeneration: 7 }),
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
  assert.equal(context.m1dBrowserPaneOpen, true);
  assert.equal(context.m1dReferenceBrowserState?.browserId, "browser-1");

  context.packScreen = true;
  context.packSnapshot = { workspaceId: "pack-1", revision: 4 };
  context.packOwner = { workspaceId: "pack-1", revision: 4, ownerGeneration: 7 };
  await open();
  assert.deepEqual(JSON.parse(JSON.stringify(ownerRequests[1])), {
    kind: "pack",
    expectedRevision: 4,
    expectedOwnerGeneration: 7
  });
  assert.equal(context.m1dReferenceBrowserState?.browserId, "browser-2");
});

test("the browser share control exposes its acknowledged state", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) =>
    ts.isFunctionDeclaration(item) && item.name?.text === "appendBrowserAgentControls");
  assert.ok(declaration);
  class Element {
    children: Element[] = [];
    attributes = new Map<string, string>();
    className = "";
    label = "";
    disabled = false;
    hidden = false;
    id = "";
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
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    addEventListener() {}
  }
  const context = {
    m1dBrowserAgentState: { browserId: "browser", sharing: false, error: null },
    packScreen: false,
    m1dBrowserOperationPending: false,
    document: { createElement: () => new Element() },
    browserSafetyDialog: { showModal: () => {} },
    browserIconButton: (label: string, _icon: string, _action: () => void,
      disabled = false) => Object.assign(new Element(), { label, disabled }),
    button: (label: string, _action: () => void, options: { disabled?: boolean } = {}) =>
      Object.assign(new Element(), { label, disabled: options.disabled ?? false }),
    updateFluentButton: () => {},
    fluentIconContainerElement: () => new Element(),
    fluentTextElement: (_tag: string, label: string) => Object.assign(new Element(), { label }),
    textElement: (_tag: string, label: string) => Object.assign(new Element(), { label })
  };
  const code = ts.transpileModule(declaration.getText(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const render = runInNewContext(`${code}; appendBrowserAgentControls`, context) as (
    panel: Element, toolbar: Element, state: Record<string, unknown>
  ) => void;
  const state = {
    kind: "ready", browserId: "browser", controlState: "app", visible: true,
    overlayHidden: false, navigationStatus: "loaded"
  };
  const renderState = () => {
    const toolbar = new Element();
    render(new Element(), toolbar, state);
    return toolbar.children[0]?.children[0];
  };

  assert.equal(renderState()?.attributes.get("aria-pressed"), "false");
  context.m1dBrowserAgentState.sharing = true;
  assert.equal(renderState()?.attributes.get("aria-pressed"), "true");
  context.packScreen = true;
  const packShare = renderState();
  assert.equal(packShare?.attributes.get("aria-pressed"), "false");
  assert.equal(packShare?.disabled, true);
  assert.equal(packShare?.label, "Share page with agent");
  assert.equal(packShare?.classList.contains("is-shared"), false);
});
