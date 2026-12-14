import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  BrowserCanvas,
  browserTabLabels,
  resolveSystemOneBrowserDriver,
  systemOneDriverIndicatorState,
  type BrowserCanvasDependencies,
} from "../src/renderer/browser-canvas.js";
import { ReferenceBrowserDialogs } from "../src/renderer/reference-browser-dialogs.js";
import { browserViewportPresets } from "../src/shared/browser-agent.js";
import type { ReferenceBrowserStateV3 } from "../src/shared/reference-browser.js";

type Listener = (event: Record<string, unknown>) => void;

class MockElement {
  id = "";
  className = "";
  private content = "";
  textContentWrites = 0;
  title = "";
  hidden = false;
  disabled = false;
  type = "";
  value = "";
  tabIndex = 0;
  open = false;
  src = "";
  alt = "";
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  listeners = new Map<string, Listener[]>();
  isConnected = true;

  constructor(public readonly tagName: string) {}

  get textContent(): string {
    return this.content;
  }

  set textContent(value: string) {
    this.content = value;
    this.textContentWrites++;
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get classList() {
    const classes = () => new Set(this.className.split(/\s+/u).filter(Boolean));
    return {
      add: (...names: string[]) => {
        const next = classes();
        for (const name of names) next.add(name);
        this.className = [...next].join(" ");
      },
      toggle: (name: string, force?: boolean) => {
        const next = classes();
        const enable = force ?? !next.has(name);
        if (enable) next.add(name);
        else next.delete(name);
        this.className = [...next].join(" ");
      },
      contains: (name: string) => classes().has(name)
    };
  }

  append(...items: MockElement[]): void {
    for (const item of items) {
      item.parentElement = this;
      this.children.push(item);
    }
  }

  prepend(...items: MockElement[]): void {
    for (const item of items) item.parentElement = this;
    this.children.unshift(...items);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    if (name === "src") return this.src.length > 0;
    return this.attributes.has(name);
  }

  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((entry) => entry !== listener));
  }

  dispatchEvent(event: Record<string, unknown>): void {
    for (const listener of [...(this.listeners.get(String(event.type)) ?? [])]) {
      listener(event);
    }
  }

  click(): void {
    this.dispatchEvent({ type: "click", target: this, preventDefault() {} });
  }

  focus(): void {}

  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.children.some((child) => child.contains(other));
  }

  querySelector<T = MockElement>(selector: string): T | null {
    return this.querySelectorAll<T>(selector)[0] ?? null;
  }

  querySelectorAll<T = MockElement>(selector: string): T[] {
    const matches = (el: MockElement): boolean => {
      if (selector.startsWith("#")) return el.id === selector.slice(1);
      if (selector.startsWith(".")) return el.classList.contains(selector.slice(1));
      if (selector === '[role="menuitemradio"]') {
        return el.getAttribute("role") === "menuitemradio";
      }
      return el.tagName.toLowerCase() === selector.toLowerCase();
    };
    const result: MockElement[] = [];
    const visit = (node: MockElement): void => {
      for (const child of node.children) {
        if (matches(child)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result as unknown as T[];
  }
}

function makeReadyState(overrides: Partial<ReferenceBrowserStateV3> = {}): ReferenceBrowserStateV3 {
  return {
    kind: "ready",
    protocolVersion: 3,
    browserId: "11111111-1111-4111-8111-111111111111",
    ownerGeneration: 1,
    navigationGeneration: 2,
    pageRevision: 3,
    navigationStatus: "loaded",
    address: "https://example.test/page",
    collectorCapabilities: { viewportRevision: "supported", textVisibility: "supported" },
    pageMode: "public",
    active: true,
    visible: true,
    manualInputEnabled: true,
    supplyState: "unreviewed",
    maySend: false,
    controlState: "manual",
    controlEpoch: 1,
    driverKind: "none",
    taskBound: false,
    overlayHidden: false,
    overlayEpoch: 4,
    connection: null,
    ...overrides
  };
}

function makeDependencies(): BrowserCanvasDependencies {
  return {
    button: (label, action, options) => {
      const el = new MockElement("button");
      el.textContent = label;
      if (options?.className) el.className = options.className;
      if (options?.disabled) el.disabled = options.disabled;
      el.addEventListener("click", () => { void action(); });
      return el as unknown as HTMLButtonElement;
    },
    iconButton: (label, _icon, action, disabled, id, options) => {
      const el = new MockElement("button");
      if (id) el.id = id;
      if (options?.className) el.className = options.className;
      if (options?.text) el.textContent = options.text;
      el.disabled = Boolean(disabled);
      el.setAttribute("aria-label", label);
      el.addEventListener("click", () => { void action(); });
      return el as unknown as HTMLButtonElement;
    },
    textElement: (tag, text, className) => {
      const el = new MockElement(tag);
      el.textContent = text;
      if (className) el.className = className;
      return el as unknown as HTMLElement;
    },
    fluentIcon: (_name, className) => {
      const el = new MockElement("span");
      if (className) el.className = className;
      return el as unknown as HTMLElement;
    },
    emptyState: (_icon, title, description) => {
      const el = new MockElement("div");
      el.className = "empty-state";
      el.textContent = `${title}: ${description}`;
      return el as unknown as HTMLElement;
    },
    errorText: (value) => value
  };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("browser tab labels use paths to distinguish same-host pages", () => {
  assert.deepEqual(browserTabLabels([
    { address: "https://cloud.google.com/products/compute" },
    { address: "https://cloud.google.com/products/storage" },
    { address: "https://cloud.google.com/products/compute" },
    { address: "https://example.test/" },
  ]), [
    "cloud.google.com · /products/compute · 1",
    "cloud.google.com · /products/storage",
    "cloud.google.com · /products/compute · 2",
    "example.test",
  ]);
});

test("browser footer reports the effective SystemOne driver and readiness", () => {
  assert.deepEqual(resolveSystemOneBrowserDriver("decision-1", "standard", true), {
    selected: true,
    ready: true,
  });
  assert.deepEqual(resolveSystemOneBrowserDriver(undefined, "decision-1", false), {
    selected: true,
    ready: false,
  });
  assert.deepEqual(resolveSystemOneBrowserDriver("standard", "decision-1", true), {
    selected: false,
    ready: true,
  });
  assert.match(
    systemOneDriverIndicatorState(true, false).accessibleLabel,
    /selected but its connection is not ready/u,
  );

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: (tag: string) => new MockElement(tag) },
  });
  const state = makeReadyState();
  const panel = BrowserCanvas({
    state,
    agentState: { browserId: state.browserId, sharing: false, error: null },
    addressValue: state.address ?? "",
    opening: false,
    operationPending: false,
    notice: "",
    packShareEligible: true,
    activeTurn: false,
    viewportPresets: browserViewportPresets,
    systemOneDriver: { selected: true, ready: true },
    sourceUrl: null,
    dependencies: makeDependencies(),
    observeViewport: () => {},
    onAddressChange: () => {},
    onSubmitAddress: () => {},
    onNavigateHistory: () => {},
    onSelectTab: () => {},
    onShare: () => {},
    onStopSharing: () => {},
    onHandoff: () => {},
    onClosePopup: () => {},
    onCloseBrowser: () => {},
    onShowAccessInformation: () => {},
    onSelectViewport: () => {},
  });
  const indicator = panel.querySelector("#m1d-browser-systemone") as unknown as MockElement | null;
  assert.equal(indicator?.textContent, "SystemOne · Enabled");
  assert.equal(indicator?.classList.contains("is-enabled"), true);
  assert.match(indicator?.getAttribute("aria-label") ?? "", /enabled/u);
  assert.equal(indicator?.getAttribute("role"), "status");
  delete (globalThis as { document?: unknown }).document;
});

test("rendered SystemOne footer changes from enabled to dim without replacing its live region", async () => {
  const state = makeReadyState();
  let panel: MockElement;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: (tag: string) => new MockElement(tag),
      querySelector: (selector: string) =>
        selector === ".reference-browser-status-bar"
          ? panel.querySelector(selector)
          : null,
    },
  });
  try {
    panel = BrowserCanvas({
      state,
      agentState: { browserId: state.browserId, sharing: false, error: null },
      addressValue: state.address ?? "",
      opening: false,
      operationPending: false,
      notice: "",
      packShareEligible: true,
      activeTurn: false,
      viewportPresets: browserViewportPresets,
      systemOneDriver: { selected: true, ready: true },
      sourceUrl: null,
      dependencies: makeDependencies(),
      observeViewport: () => {},
      onAddressChange: () => {},
      onSubmitAddress: () => {},
      onNavigateHistory: () => {},
      onSelectTab: () => {},
      onShare: () => {},
      onStopSharing: () => {},
      onHandoff: () => {},
      onClosePopup: () => {},
      onCloseBrowser: () => {},
      onShowAccessInformation: () => {},
      onSelectViewport: () => {},
    }) as unknown as MockElement;
    const indicator = panel.querySelector<MockElement>("#m1d-browser-systemone")!;
    const initialWrites = indicator.textContentWrites;
    const { runInNewContext } = await import("node:vm");
    const ts = await import("typescript");
    const source = await readFile("src/renderer/index.ts", "utf8");
    const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
    const declaration = file.statements.find((item) =>
      ts.isFunctionDeclaration(item) &&
      item.name?.text === "updateM1dReferenceBrowserPanel"
    );
    assert.ok(declaration);
    const code = ts.transpileModule(declaration.getText(), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText;
    const context = {
      document: globalThis.document,
      m1dPageAcquisitionRequest: null,
      m1dCancelledPageRequestId: null,
      m1dReferenceBrowserState: state,
      m1dBrowserNotice: "",
      packScreen: false,
      packOwner: null,
      packIntakeState: null,
      m1dBrowserAgentState: { browserId: null, sharing: false, error: null },
      m1dBrowserOperationPending: false,
      modelDefaults: { browser: "decision-1" },
      packBrowserDriver: "standard",
      decisionConnectionReady: true as boolean,
      resolveSystemOneBrowserDriver,
      systemOneDriverIndicatorState,
      browserAgentActionStatus: () => ({ label: "", completed: null, total: null }),
      browserDriverStatusText: () => "",
      browserAgentIsDriving: () => false,
      activeCanvasTurnId: () => "",
      rendererErrorText: (value: string) => value,
      syncM1dViewportMenuSnapshot: () => {},
      updateFluentButton: () => {},
      HTMLButtonElement: MockElement,
      HTMLInputElement: MockElement,
    };
    const update = runInNewContext(`${code}; updateM1dReferenceBrowserPanel`, context) as
      () => void;

    update();
    assert.equal(indicator.textContent, "SystemOne · Enabled");
    assert.equal(indicator.classList.contains("is-enabled"), true);
    assert.equal(indicator.textContentWrites, initialWrites);
    update();
    assert.equal(indicator.textContentWrites, initialWrites);

    context.decisionConnectionReady = false;
    update();
    assert.equal(
      panel.querySelector("#m1d-browser-systemone"),
      indicator,
      "the live region must remain mounted",
    );
    assert.equal(indicator.textContent, "SystemOne · Disabled");
    assert.equal(indicator.classList.contains("is-disabled"), true);
    assert.match(indicator.getAttribute("aria-label") ?? "", /not ready/u);
    assert.equal(indicator.textContentWrites, initialWrites + 1);
  } finally {
    delete (globalThis as { document?: unknown }).document;
  }
});

test("resolution menu captures before hiding, shows snapshot, and clears on close paths", async () => {
  const docListeners = new Map<string, Listener[]>();
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let urlCounter = 0;
  let state: ReferenceBrowserStateV3 | null = makeReadyState();
  const callLog: string[] = [];
  const notices: Array<{ text: string; isError: boolean }> = [];
  const tokens = new Set<object>();
  let snapshotState: {
    token: object;
    browserId: string;
    ownerGeneration: number;
    navigationGeneration: number;
    url: string;
  } | null = null;
  let panel!: MockElement;

  const syncSnapshot = () => {
    if (snapshotState && (
      !state || state.kind !== "ready" || !tokens.has(snapshotState.token) ||
      state.browserId !== snapshotState.browserId ||
      state.ownerGeneration !== snapshotState.ownerGeneration ||
      state.navigationGeneration !== snapshotState.navigationGeneration ||
      state.navigationStatus === "loading"
    )) {
      revokedUrls.push(snapshotState.url);
      snapshotState = null;
    }
    const img = panel.querySelector<MockElement>(".reference-browser-overlay-snapshot");
    if (!img) return;
    if (snapshotState && state?.kind === "ready" && state.overlayHidden) {
      img.src = snapshotState.url;
      img.hidden = false;
    } else {
      img.hidden = true;
      img.removeAttribute("src");
    }
  };
  const clearSnapshot = (token?: object) => {
    if (!snapshotState || (token && snapshotState.token !== token)) return;
    revokedUrls.push(snapshotState.url);
    snapshotState = null;
    syncSnapshot();
  };

  let captureImpl = async () => ({
    kind: "overlay-snapshot" as const,
    browserId: state!.browserId,
    ownerGeneration: state!.ownerGeneration,
    navigationGeneration: state!.navigationGeneration,
    overlayEpoch: state!.overlayEpoch,
    png: new Uint8Array([137, 80, 78, 71]),
    pixelWidth: 100,
    pixelHeight: 80
  });
  let hideShouldFail = false;

  const dialogs = new ReferenceBrowserDialogs<{
    browserId: string;
    ownerGeneration: number;
    overlayEpoch: number;
  }>({
    waitForOpening: async () => {},
    hide: async () => {
      callLog.push("hide");
      if (hideShouldFail) throw new Error("Hide failed");
      state = makeReadyState({ visible: false, overlayHidden: true, overlayEpoch: state!.overlayEpoch + 1 });
      return {
        browserId: state.browserId,
        ownerGeneration: state.ownerGeneration,
        overlayEpoch: state.overlayEpoch
      };
    },
    release: async (held) => {
      callLog.push("release");
      state = makeReadyState({ visible: true, overlayHidden: false, overlayEpoch: held.overlayEpoch + 1 });
    },
    onError: (error) => {
      notices.push({ text: error instanceof Error ? error.message : String(error), isError: true });
    }
  });

  const previousDocument = globalThis.document;
  const previousNode = globalThis.Node;
  const previousUrl = globalThis.URL;
  Object.defineProperty(globalThis, "Node", { configurable: true, value: MockElement });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: (tag: string) => new MockElement(tag),
      addEventListener: (type: string, listener: Listener) => {
        const list = docListeners.get(type) ?? [];
        list.push(listener);
        docListeners.set(type, list);
      },
      removeEventListener: (type: string, listener: Listener) => {
        const list = docListeners.get(type) ?? [];
        docListeners.set(type, list.filter((entry) => entry !== listener));
      }
    }
  });
  Object.defineProperty(globalThis, "URL", {
    configurable: true,
    value: {
      createObjectURL: () => {
        const url = `blob:snapshot-${++urlCounter}`;
        createdUrls.push(url);
        return url;
      },
      revokeObjectURL: (url: string) => {
        revokedUrls.push(url);
      }
    }
  });

  try {
    panel = BrowserCanvas({
      state,
      agentState: { browserId: state.browserId, sharing: false, error: null, viewport: browserViewportPresets[0] },
      addressValue: state.address ?? "",
      opening: false,
      operationPending: false,
      notice: "",
      packShareEligible: true,
      activeTurn: false,
      viewportPresets: browserViewportPresets,
      sourceUrl: null,
      dependencies: makeDependencies(),
      observeViewport: () => {},
      onAddressChange: () => {},
      onSubmitAddress: () => {},
      onNavigateHistory: () => {},
      onSelectTab: () => {},
      onShare: () => {},
      onStopSharing: () => {},
      onHandoff: () => {},
      onClosePopup: () => {},
      onCloseBrowser: () => {},
      onShowAccessInformation: () => {},
      onViewportMenuOpenChange: async (token, open) => {
        if (!open) {
          tokens.delete(token);
          clearSnapshot(token);
          await dialogs.closeOverlay(token);
          return true;
        }
        tokens.add(token);
        try {
          callLog.push("capture");
          const snapshot = await captureImpl();
          if (!tokens.has(token)) return false;
          clearSnapshot();
          snapshotState = {
            token,
            browserId: snapshot.browserId,
            ownerGeneration: snapshot.ownerGeneration,
            navigationGeneration: snapshot.navigationGeneration,
            url: URL.createObjectURL(new Blob([new Uint8Array(snapshot.png)], { type: "image/png" }))
          };
          await dialogs.openOverlay(token);
          syncSnapshot();
          return true;
        } catch (error) {
          clearSnapshot(token);
          tokens.delete(token);
          notices.push({ text: error instanceof Error ? error.message : String(error), isError: true });
          return false;
        }
      },
      onSelectViewport: async (presetId) => {
        callLog.push(`select:${presetId}`);
      }
    }) as unknown as MockElement;

    const menu = panel.querySelector<MockElement>("#m1d-browser-viewport")!;
    const trigger = panel.querySelector<MockElement>(".reference-browser-viewport-select")!;
    const img = panel.querySelector<MockElement>(".reference-browser-overlay-snapshot")!;
    assert.ok(menu && trigger && img);
    assert.equal(img.hidden, true);

    // 1. Capture failure surfaces notice, never hides browser, never opens menu.
    captureImpl = async () => { throw new Error("Capture failed"); };
    trigger.click();
    await tick();
    assert.equal(menu.open, false);
    assert.equal(img.hidden, true);
    assert.deepEqual(callLog, ["capture"]);
    assert.equal(notices.at(-1)?.text, "Capture failed");

    // 2. Retry succeeds: captures before hide, shows snapshot under open menu.
    callLog.length = 0;
    captureImpl = async () => ({
      kind: "overlay-snapshot" as const,
      browserId: state!.browserId,
      ownerGeneration: state!.ownerGeneration,
      navigationGeneration: state!.navigationGeneration,
      overlayEpoch: state!.overlayEpoch,
      png: new Uint8Array([137, 80, 78, 71]),
      pixelWidth: 100,
      pixelHeight: 80
    });
    trigger.click();
    await tick();
    menu.dispatchEvent({ type: "toggle" });
    assert.deepEqual(callLog, ["capture", "hide"]);
    assert.equal(menu.open, true);
    assert.equal(img.hidden, false);
    assert.equal(img.src, "blob:snapshot-1");

    // 3. Preset selection clears snapshot and restores live browser.
    const option = menu.querySelectorAll<MockElement>('[role="menuitemradio"]')[1]!;
    option.click();
    await tick();
    assert.equal(menu.open, false);
    assert.equal(img.hidden, true);
    assert.equal(img.src, "");
    assert.ok(revokedUrls.includes("blob:snapshot-1"));
    assert.equal(state?.overlayHidden, false);
    assert.ok(callLog.includes("release"));

    // 4. Escape clears snapshot and restores live browser.
    trigger.click();
    await tick();
    menu.dispatchEvent({ type: "toggle" });
    assert.equal(menu.open, true);
    assert.equal(img.hidden, false);
    menu.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
    await tick();
    assert.equal(menu.open, false);
    assert.equal(img.hidden, true);
    assert.equal(state?.overlayHidden, false);

    // 5. Outside click clears snapshot and restores live browser.
    trigger.click();
    await tick();
    menu.dispatchEvent({ type: "toggle" });
    assert.equal(menu.open, true);
    assert.equal(img.hidden, false);
    for (const listener of [...(docListeners.get("click") ?? [])]) {
      listener({ type: "click", target: panel });
    }
    await tick();
    assert.equal(menu.open, false);
    assert.equal(img.hidden, true);
    assert.equal(state?.overlayHidden, false);

    // 6. Second trigger click closes menu, clears snapshot, restores live browser.
    trigger.click();
    await tick();
    menu.dispatchEvent({ type: "toggle" });
    assert.equal(menu.open, true);
    trigger.click();
    await tick();
    assert.equal(menu.open, false);
    assert.equal(img.hidden, true);
    assert.equal(state?.overlayHidden, false);

    // 7. Failed opening (hide fails) clears snapshot and keeps menu closed.
    hideShouldFail = true;
    const beforeFailRevokes = revokedUrls.length;
    trigger.click();
    await tick();
    assert.equal(menu.open, false);
    assert.equal(img.hidden, true);
    assert.ok(revokedUrls.length > beforeFailRevokes);
    hideShouldFail = false;

    // 8. Navigation and owner replacement invalidate any active snapshot.
    trigger.click();
    await tick();
    assert.equal(img.hidden, false);
    state = makeReadyState({ navigationGeneration: 99, visible: false, overlayHidden: true });
    syncSnapshot();
    assert.equal(img.hidden, true);
    assert.equal(snapshotState, null);
  } finally {
    Object.defineProperty(globalThis, "document", { configurable: true, value: previousDocument });
    Object.defineProperty(globalThis, "Node", { configurable: true, value: previousNode });
    Object.defineProperty(globalThis, "URL", { configurable: true, value: previousUrl });
  }
});

test("renderer wires captureOverlaySnapshot and clears snapshots on navigation and owner changes", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.match(source, /captureOverlaySnapshot\(/);
  assert.match(source, /clearM1dViewportMenuSnapshot/);
  assert.match(source, /syncM1dViewportMenuSnapshot/);
});

test("quick reopen ignores stale in-flight capture and zeroes PNG buffers on discard and Blob creation", async () => {
  const { runInNewContext } = await import("node:vm");
  const ts = await import("typescript");
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const extractFn = (name: string) => {
    const decl = file.statements.find((s) => ts.isFunctionDeclaration(s) && s.name?.text === name);
    assert.ok(decl && ts.isFunctionDeclaration(decl), `Missing ${name}`);
    return ts.transpileModule(decl.getText(), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
    }).outputText;
  };

  type ViewportChangeFn = (token: object, open: boolean) => Promise<boolean>;
  let capturedOnChange: ViewportChangeFn | undefined;
  const img = new MockElement("img");
  const overlayCalls: Array<{ token: object; open: boolean }> = [];
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  const state = makeReadyState();
  let urlSeq = 0;

  type CapturePromise = {
    png: Uint8Array;
    resolve: () => void;
  };
  const pendingCaptures: CapturePromise[] = [];

  const context: Record<string, unknown> = {
    m1dReferenceBrowserState: state,
    m1dBrowserAgentState: { browserId: state.browserId, sharing: false, error: null },
    m1dAddressValue: state.address ?? "",
    m1dBrowserOpening: null,
    m1dBrowserOperationPending: false,
    m1dBrowserNotice: "",
    packScreen: false,
    packOwner: null,
    packIntakeState: null,
    activeCanvasTurnId: () => "",
    browserViewportPresets,
    resolveSystemOneBrowserDriver,
    modelDefaults: {},
    packBrowserDriver: "standard",
    decisionConnectionReady: false,
    m1dBrowserSourceUrl: () => null,
    button: () => new MockElement("button"),
    browserIconButton: () => new MockElement("button"),
    textElement: () => new MockElement("span"),
    fluentIcon: () => new MockElement("span"),
    emptyState: () => new MockElement("div"),
    rendererErrorText: (err: unknown, fallback: string) =>
      err instanceof Error ? err.message : fallback,
    submitM1dBrowserAddress: () => {},
    navigateM1dBrowserHistory: () => {},
    shareBrowserWithAgent: () => {},
    stopSharingBrowserAgent: () => {},
    handoffM1dBrowser: () => {},
    closeM1dPopup: () => {},
    closeM1dReferenceBrowser: () => {},
    browserSafetyDialog: { showModal: () => {} },
    m1dReferenceId: null,
    updateM1dReferenceBrowserPanel: () => {},
    m1dViewportMenuOverlayTokens: new Set<object>(),
    m1dViewportMenuOpenAttempt: 0,
    m1dViewportMenuSnapshot: null,
    setNotice: () => {},
    setRendererOverlayOpen: async (token: object, open: boolean) => {
      overlayCalls.push({ token, open });
      context.m1dReferenceBrowserState = makeReadyState({
        visible: !open,
        overlayHidden: open,
        overlayEpoch: state.overlayEpoch + (open ? 1 : 2)
      });
    },
    BrowserCanvas: (props: {
      onViewportMenuOpenChange: ViewportChangeFn;
    }) => {
      capturedOnChange = props.onViewportMenuOpenChange;
      return new MockElement("section");
    },
    URL: {
      createObjectURL: () => {
        const u = `blob:real-${++urlSeq}`;
        createdUrls.push(u);
        return u;
      },
      revokeObjectURL: (u: string) => { revokedUrls.push(u); }
    },
    Blob,
    Uint8Array,
    document: {
      querySelector: (selector: string) =>
        selector.includes("reference-browser-overlay-snapshot") ? img : null
    },
    window: {
      demoCreator: {
        referenceBrowser: {
          captureOverlaySnapshot: () => new Promise((resolve) => {
            const snapState = context.m1dReferenceBrowserState as ReferenceBrowserStateV3;
            const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
            pendingCaptures.push({
              png,
              resolve: () => resolve({
                kind: "overlay-snapshot",
                browserId: snapState.browserId,
                ownerGeneration: snapState.ownerGeneration,
                navigationGeneration: snapState.navigationGeneration,
                overlayEpoch: snapState.overlayEpoch,
                png,
                pixelWidth: 100,
                pixelHeight: 80
              })
            });
          })
        }
      }
    }
  };

  runInNewContext(
    [
      extractFn("syncM1dViewportMenuSnapshot"),
      extractFn("clearM1dViewportMenuSnapshot"),
      extractFn("createM1dReferenceBrowserPanel"),
      "createM1dReferenceBrowserPanel();"
    ].join("\n"),
    context
  );

  assert.ok(capturedOnChange);
  const onChange = capturedOnChange;
  const sharedToken = {};

  // 1. Open (capture 1 pending) -> Cancel -> Reopen with same token (capture 2 pending).
  const firstAttempt = onChange(sharedToken, true);
  await tick();
  assert.equal(pendingCaptures.length, 1);

  await onChange(sharedToken, false);
  const secondAttempt = onChange(sharedToken, true);
  await tick();
  assert.equal(pendingCaptures.length, 2);

  // Resolve stale capture 1: must be rejected, zeroed, and never hide or install snapshot.
  const staleCapture = pendingCaptures[0]!;
  staleCapture.resolve();
  assert.equal(await firstAttempt, false);
  assert.deepEqual([...staleCapture.png], new Array(8).fill(0));
  assert.equal(overlayCalls.filter((c) => c.open).length, 0);
  assert.equal(createdUrls.length, 0);

  // Resolve current capture 2: succeeds, shows snapshot, and zeroes returned PNG after Blob creation.
  const freshCapture = pendingCaptures[1]!;
  freshCapture.resolve();
  assert.equal(await secondAttempt, true);
  assert.deepEqual([...freshCapture.png], new Array(8).fill(0));
  assert.equal(overlayCalls.filter((c) => c.open).length, 1);
  assert.equal(createdUrls.length, 1);
  assert.equal(img.hidden, false);
  assert.equal(img.src, "blob:real-1");

  // 2. Stale navigation during capture zeroes PNG and never hides browser.
  await onChange(sharedToken, false);
  assert.ok(revokedUrls.includes("blob:real-1"));
  const navAttempt = onChange(sharedToken, true);
  await tick();
  const navCapture = pendingCaptures[2]!;
  context.m1dReferenceBrowserState = makeReadyState({ navigationGeneration: 99 });
  navCapture.resolve();
  assert.equal(await navAttempt, false);
  assert.deepEqual([...navCapture.png], new Array(8).fill(0));
  assert.equal(overlayCalls.filter((c) => c.open).length, 1);
});
