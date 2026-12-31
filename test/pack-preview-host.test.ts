import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import {
  packPreviewChannels,
  type PackPreviewBindingV1,
  type PackPreviewEventV1,
} from "../src/shared/pack-runtime.js";
import {
  packLimitsV1,
  packRuntimeProfileV1,
  type PackBuildResultV1,
  type PackComponentV1,
} from "../src/shared/packs.js";
import {
  PackPreviewHost as IsolatedPackPreviewHost,
  PackPreviewIsolationError,
  PackPreviewIsolationUnavailableError,
  type PackPreviewHostOpenV1,
} from "../src/main/pack-preview-host.js";
import {
  PackPreviewRendererHost,
  type PackPreviewRendererHostOptions,
  type PackPreviewWindowOptionsV1,
} from "../src/main/pack-preview-renderer-host.js";
import {
  encodePackPreviewProcessFrame,
  PackPreviewProcessDecoderV1,
  type PackPreviewProcessHeaderV1,
  type PackPreviewProcessLeaseV1,
} from "../src/shared/pack-preview-process.js";
import type { PackPreviewLayoutV1 } from "../src/shared/pack-preview-layout.js";
import {
  PackPreviewLauncherV1,
  PackPreviewWebContentsViewLauncherV1,
} from "../src/main/pack-preview-launcher.js";
import { PackPreviewSettingsStore } from "../src/main/pack-preview-settings-store.js";

type Listener = (...args: any[]) => void;

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function fixture(): PackPreviewHostOpenV1 {
  const component = {
    componentId: "overview",
    name: "Overview",
    sourceEntry: "src/Overview.tsx",
    stylePaths: [],
    fixtureSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    stateSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    initialState: {},
    testFixtures: [],
    controls: [],
    targets: ["overview-root"],
    supportedStates: [{ stateId: "default", values: {} }],
    dependencies: { shells: [], tokens: [], themes: [], layouts: [], icons: [] },
    evidenceIds: [],
    assetIds: [],
  } as PackComponentV1;
  const entryPath = "build/overview.js";
  const outputBytes = new TextEncoder().encode("export default function Preview() {};");
  const outputHash = hash(outputBytes);
  const buildBinding = {
    candidateId: "candidate-main",
    candidateRevision: 1,
    candidateHash: "a".repeat(64),
    sourceHash: "b".repeat(64),
    styleHash: "c".repeat(64),
    assetHash: "d".repeat(64),
    runtimeManifestHash: "e".repeat(64),
  };
  const outputs = [{
    path: entryPath,
    role: "built-js" as const,
    mime: "text/javascript" as const,
    byteCount: outputBytes.byteLength,
    sha256: outputHash,
  }];
  const buildHash = hash(new TextEncoder().encode(JSON.stringify([
    buildBinding,
    outputs.map((output) => [output.path, output.byteCount, output.sha256]),
  ])));
  const build: PackBuildResultV1 = {
    schemaVersion: 1,
    status: "succeeded",
    binding: buildBinding,
    runtime: packRuntimeProfileV1,
    options: {
      platform: "browser",
      format: "esm",
      target: "chrome132",
      jsx: "automatic",
      production: true,
      splitting: false,
    },
    diagnostics: [],
    outputs,
    buildHash,
  };
  const binding: PackPreviewBindingV1 = {
    workspaceId: "workspace-main",
    workspaceRevision: 2,
    requestId: "request-main",
    candidateId: buildBinding.candidateId,
    candidateRevision: buildBinding.candidateRevision,
    candidateHash: buildBinding.candidateHash,
    buildHash,
    epoch: 2,
  };
  return {
    binding,
    component,
    profile: {
      profileId: "desktop-light",
      width: 1280,
      height: 800,
      dpr: 1,
      uiScale: 100,
      theme: "light",
    },
    build,
    entryPath,
    snapshot: {
      schemaVersion: 1,
      componentId: "overview",
      fixture: {},
      state: {},
      assets: [],
    },
    assets: [],
    resources: [{
      path: entryPath,
      mimeType: "text/javascript",
      sha256: outputHash,
      bytes: outputBytes,
    }],
  };
}

function assetFixture(cssText: string): PackPreviewHostOpenV1 {
  const input = fixture();
  const component = { ...input.component, assetIds: ["asset-image"] } as PackComponentV1;
  const assetBytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const cssBytes = new TextEncoder().encode(cssText);
  const cssOutput = {
    path: "build/overview.css",
    role: "built-css" as const,
    mime: "text/css" as const,
    byteCount: cssBytes.byteLength,
    sha256: hash(cssBytes),
  };
  const build = input.build as Extract<PackBuildResultV1, { status: "succeeded" }>;
  const outputs = [...build.outputs, cssOutput];
  const buildHash = hash(new TextEncoder().encode(JSON.stringify([
    build.binding,
    outputs.map((output) => [output.path, output.byteCount, output.sha256]),
  ])));
  input.component = component;
  input.build = { ...build, outputs, buildHash };
  input.binding = { ...input.binding, buildHash };
  input.snapshot = {
    ...input.snapshot,
    assets: [{ assetId: "asset-image", handle: "asset-handle-1", sha256: hash(assetBytes) }],
  };
  input.resources = [
    ...input.resources,
    { path: cssOutput.path, mimeType: cssOutput.mime, sha256: cssOutput.sha256, bytes: cssBytes },
  ];
  input.assets = [{
    assetId: "asset-image",
    handle: "asset-handle-1",
    mimeType: "image/png",
    sha256: hash(assetBytes),
    bytes: assetBytes,
  }];
  return input;
}

class FakeContents {
  readonly listeners = new Map<string, Listener[]>();
  readonly mainFrame = { url: "" };
  sent: Array<{ channel: string; value: unknown }> = [];
  windowOpenHandler: (() => { action: "deny" }) | undefined;
  webrtcPolicy: string | undefined;
  destroyed = false;

  send(channel: string, value: unknown): void { this.sent.push({ channel, value }); }
  setWindowOpenHandler(handler: () => { action: "deny" }): void { this.windowOpenHandler = handler; }
  setWebRTCIPHandlingPolicy(policy: "disable_non_proxied_udp"): void { this.webrtcPolicy = policy; }
  isDestroyed(): boolean { return this.destroyed; }
  on(event: string, listener: Listener): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  once(event: string, listener: Listener): void {
    const onceListener: Listener = (...args) => {
      this.listeners.set(event, (this.listeners.get(event) ?? []).filter((item) => item !== onceListener));
      listener(...args);
    };
    this.on(event, onceListener);
  }
  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }
}

class FakeView {
  readonly webContents = new FakeContents();
  url = "";
  visible = false;
  visibilityChanges: boolean[] = [];
  focused = 0;
  bounds: PackPreviewLayoutV1["bounds"] | undefined;
  destroyed = false;
  closedListener: (() => void) | undefined;
  loadURL(url: string): Promise<void> {
    this.url = url;
    this.webContents.mainFrame.url = url;
    return Promise.resolve();
  }
  setBounds(bounds: PackPreviewLayoutV1["bounds"]): void { this.bounds = { ...bounds }; }
  setVisible(visible: boolean): void {
    this.visible = visible;
    this.visibilityChanges.push(visible);
  }
  focus(): void { this.focused += 1; }
  close(): Promise<void> {
    this.destroyed = true;
    this.webContents.destroyed = true;
    this.webContents.emit("destroyed");
    this.closedListener?.();
    return Promise.resolve();
  }
  isDestroyed(): boolean { return this.destroyed; }
  once(_event: "closed", listener: () => void): void { this.closedListener = listener; }
}

class FakeSession {
  requestFilter: { urls: string[] } | undefined;
  requestListener: ((details: { url: string; method: string }, callback: (response: { cancel: boolean }) => void) => void) | null = null;
  protocolHandler: ((request: { url: string; method: string }) => Response) | undefined;
  protocolScheme: string | undefined;
  permissionRequestHandler: Listener | null = null;
  permissionCheckHandler: Listener | null = null;
  devicePermissionHandler: Listener | null = null;
  downloadListener: Listener | undefined;
  cleared = 0;
  connectionsClosed = 0;

  webRequest = {
    onBeforeRequest: (
      filter: { urls: string[] },
      listener: ((details: { url: string; method: string }, callback: (response: { cancel: boolean }) => void) => void) | null,
    ) => {
      this.requestFilter = filter;
      this.requestListener = listener;
    },
  };
  protocol = {
    handle: (scheme: string, handler: (request: { url: string; method: string }) => Response) => {
      this.protocolScheme = scheme;
      this.protocolHandler = handler;
    },
    unhandle: (scheme: string) => {
      if (this.protocolScheme === scheme) this.protocolHandler = undefined;
    },
  };
  setPermissionRequestHandler(handler: Listener | null): void { this.permissionRequestHandler = handler; }
  setPermissionCheckHandler(handler: Listener | null): void { this.permissionCheckHandler = handler; }
  setDevicePermissionHandler(handler: Listener | null): void { this.devicePermissionHandler = handler; }
  on(_event: "will-download", listener: Listener): void { this.downloadListener = listener; }
  off(_event: "will-download", listener: Listener): void {
    if (this.downloadListener === listener) this.downloadListener = undefined;
  }
  clearStorageData(): Promise<void> { this.cleared += 1; return Promise.resolve(); }
  clearCache(): Promise<void> { this.cleared += 1; return Promise.resolve(); }
  closeAllConnections(): Promise<void> { this.connectionsClosed += 1; return Promise.resolve(); }
}

function makeHarness(options: {
  loadBootstrap?: () => Promise<Uint8Array>;
  onNativeSandboxProbe?: (sandboxed: boolean) => void;
} = {}) {
  let current = true;
  let now = 0;
  let watchdog: (() => void) | undefined;
  let watchdogCleared = false;
  let intervalMs = 0;
  const sessions: FakeSession[] = [];
  const windows: FakeView[] = [];
  const windowOptions: PackPreviewWindowOptionsV1[] = [];
  const partitions: string[] = [];
  const closedReasons: string[] = [];
  const events: unknown[] = [];
  const host = new PackPreviewRendererHost({
    preloadPath: "C:\\app\\dist\\preload\\pack-preview.cjs",
    loadPreviewBootstrap: options.loadBootstrap ?? (async () => new TextEncoder().encode("globalThis.previewFixture = true;")),
    createSession: (partition) => {
      partitions.push(partition);
      const session = new FakeSession();
      sessions.push(session);
      return session as unknown as ReturnType<PackPreviewRendererHostOptions["createSession"]>;
    },
    createView: (windowOptionsValue) => {
      windowOptions.push(windowOptionsValue);
      const window = new FakeView();
      windows.push(window);
      return window as unknown as ReturnType<PackPreviewRendererHostOptions["createView"]>;
    },
    isCurrent: () => current,
    onEvent: (event) => events.push(event),
    onNativeSandboxProbe: options.onNativeSandboxProbe,
    onClosed: (reason) => closedReasons.push(reason),
    now: () => now,
    setInterval: (callback, milliseconds) => {
      watchdog = callback;
      intervalMs = milliseconds;
      return 1 as unknown as ReturnType<typeof setInterval>;
    },
    clearInterval: () => { watchdogCleared = true; },
  });

  return {
    host,
    sessions,
    windows,
    windowOptions,
    partitions,
    closedReasons,
    events,
    get watchdog() { return watchdog; },
    get watchdogCleared() { return watchdogCleared; },
    get intervalMs() { return intervalMs; },
    setNow(value: number) { now = value; },
    setCurrent(value: boolean) { current = value; },
  };
}

function emitReady(window: FakeView, binding: PackPreviewBindingV1): void {
  window.webContents.emit("ipc-message", ipcEvent(window.webContents), packPreviewChannels.event, {
    schemaVersion: 1,
    binding,
    kind: "ready",
    componentId: "overview",
  });
}

function ipcEvent(
  contents: FakeContents,
  sender: unknown = contents,
  senderFrame: FakeContents["mainFrame"] | null = contents.mainFrame,
) {
  return { sender, senderFrame };
}

test("production preview remains unavailable until an MXC enforcement adapter is supplied", async () => {
  const host = new IsolatedPackPreviewHost({
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
  });
  await assert.rejects(host.open(fixture()), PackPreviewIsolationError);
});

test("preview rejects stale builds and resources that do not match build hashes", async () => {
  const harness = makeHarness();
  const staleBuild = fixture();
  staleBuild.build = {
    ...staleBuild.build,
    binding: { ...staleBuild.build.binding, candidateHash: "f".repeat(64) },
  } as PackBuildResultV1;
  await assert.rejects(harness.host.open(staleBuild), /candidate|build/i);

  const badResource = fixture();
  badResource.resources[0]!.bytes[0] = (badResource.resources[0]!.bytes[0] ?? 0) ^ 0xff;
  await assert.rejects(harness.host.open(badResource), /resource|hash/i);

  const badBuildHash = fixture();
  badBuildHash.build = {
    ...(badBuildHash.build as Extract<PackBuildResultV1, { status: "succeeded" }>),
    buildHash: "f".repeat(64),
  };
  badBuildHash.binding = { ...badBuildHash.binding, buildHash: "f".repeat(64) };
  await assert.rejects(harness.host.open(badBuildHash), /build hash/i);
  assert.equal(harness.sessions.length, 0);
});

test("preview rejects a source-map resource outside the selected build output", async () => {
  const input = fixture();
  const mapBytes = new TextEncoder().encode("{\"version\":3}");
  const mapOutput = {
    path: "build/overview.js.map",
    role: "source-map" as const,
    mime: "application/json" as const,
    byteCount: mapBytes.byteLength,
    sha256: hash(mapBytes),
  };
  const build = input.build as Extract<PackBuildResultV1, { status: "succeeded" }>;
  const outputs = [...build.outputs, mapOutput];
  const buildHash = hash(new TextEncoder().encode(JSON.stringify([
    build.binding,
    outputs.map((output) => [output.path, output.byteCount, output.sha256]),
  ])));
  input.build = { ...build, outputs, buildHash };
  input.binding = { ...input.binding, buildHash };
  input.resources = [
    ...input.resources,
    {
      path: mapOutput.path,
      mimeType: mapOutput.mime,
      sha256: mapOutput.sha256,
      bytes: mapBytes,
    },
  ];
  await assert.rejects(
    makeHarness().host.open(input),
    /resources do not match the selected build output/i,
  );
});

test("preview uses a sandboxed window, scoped resources, strict CSP, and denies external requests", async () => {
  const harness = makeHarness();
  const input = fixture();
  const handle = await harness.host.open(input);
  const session = harness.sessions[0]!;
  const window = harness.windows[0]!;
  const preferences = harness.windowOptions[0]!.webPreferences;

  assert.equal(harness.partitions.length, 1);
  assert.match(harness.partitions[0]!, /^pack-preview-/);
  assert.ok(!harness.partitions[0]!.startsWith("persist:"));
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.devTools, false);
  assert.equal(preferences.webSecurity, true);
  assert.equal(preferences.webviewTag, false);
  assert.equal(preferences.disableBlinkFeatures, "WebRTC");
  assert.equal(preferences.allowRunningInsecureContent, false);
  assert.equal(preferences.preload, "C:\\app\\dist\\preload\\pack-preview.cjs");
  assert.equal(window.visible, false);
  assert.equal(window.focused, 0);
  assert.equal(window.webContents.webrtcPolicy, "disable_non_proxied_udp");

  window.webContents.emit("did-finish-load");
  assert.equal(window.webContents.sent[0]?.channel, packPreviewChannels.command);
  const page = await session.protocolHandler!({ url: window.url, method: "GET" });
  const pageText = await page.text();
  assert.equal(page.status, 200);
  assert.match(pageText, /pack-preview-root/);
  assert.match(pageText, /preview-bootstrap\.js/);
  const csp = page.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
  assert.doesNotMatch(csp, /unsafe-(?:eval|inline)/);
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(page.headers.get("permissions-policy") ?? "", /fullscreen=\(\)/);
  assert.match(pageText, /HTMLInputElement\.prototype/);
  assert.match(pageText, /showOpenFilePicker/);
  assert.match(pageText, /RTCPeerConnection/);
  assert.match(pageText, /XMLHttpRequest/);
  assert.match(pageText, /WebSocket/);
  assert.match(page.headers.get("permissions-policy") ?? "", /clipboard-read=\(\)/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  const bootstrapUrl = window.url.replace("/index.html", "/preview-bootstrap.js");
  const bootstrap = await session.protocolHandler!({ url: bootstrapUrl, method: "GET" });
  assert.equal(bootstrap.status, 200);
  assert.equal(await bootstrap.text(), "globalThis.previewFixture = true;");

  let requestCancelled: boolean | undefined;
  session.requestListener!({ url: window.url, method: "GET" }, ({ cancel }) => {
    requestCancelled = cancel;
  });
  assert.equal(requestCancelled, false);
  session.requestListener!({ url: "https://example.invalid/", method: "GET" }, ({ cancel }) => {
    requestCancelled = cancel;
  });
  assert.equal(requestCancelled, true);
  await handle.close();
  assert.deepEqual(harness.closedReasons, ["policy"]);
  assert.equal(session.protocolHandler, undefined);
  assert.equal(session.requestListener, null);
  assert.equal(session.permissionRequestHandler, null);
  assert.equal(session.permissionCheckHandler, null);
  assert.equal(session.devicePermissionHandler, null);
  assert.equal(session.downloadListener, undefined);
  assert.equal(session.cleared, 2);
  assert.equal(session.connectionsClosed, 1);
  assert.equal(harness.watchdogCleared, true);
  await handle.close();
});

test("preview rejects non-GET requests even for an inventoried URL", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const session = harness.sessions[0]!;
  const window = harness.windows[0]!;
  let requestCancelled: boolean | undefined;
  session.requestListener!({ url: window.url, method: "POST" }, ({ cancel }) => {
    requestCancelled = cancel;
  });
  assert.equal(requestCancelled, true);
  await handle.close();
});

test("preview blocks clipboard shortcuts and the native context menu", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const window = harness.windows[0]!;
  let prevented = false;
  window.webContents.emit("before-input-event", { preventDefault: () => { prevented = true; } }, {
    key: "v", control: true, meta: false, shift: false,
  });
  assert.equal(prevented, true);
  prevented = false;
  window.webContents.emit("context-menu", { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  await handle.close();
});

test("preview serves no resource outside its generated scope", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const session = harness.sessions[0]!;
  const window = harness.windows[0]!;
  const wrongScopeUrl = window.url.replace(/\/\/[^/]+\//, "//another-scope/");
  const response = await session.protocolHandler!({ url: wrongScopeUrl, method: "GET" });
  assert.equal(response.status, 404);
  await handle.close();
  assert.deepEqual(harness.closedReasons, ["policy"]);
});

test("preview rejects forged-frame and oversized renderer messages", async () => {
  const forgedHarness = makeHarness();
  const forgedHandle = await forgedHarness.host.open(fixture());
  const forgedWindow = forgedHarness.windows[0]!;
  forgedWindow.webContents.emit(
    "ipc-message",
    ipcEvent(forgedWindow.webContents, {}, forgedWindow.webContents.mainFrame),
    packPreviewChannels.event,
    { schemaVersion: 1 },
  );
  await forgedHandle.close();
  assert.deepEqual(forgedHarness.closedReasons, ["policy"]);
  assert.equal(forgedHarness.events.length, 0);

  const oversizedHarness = makeHarness();
  const oversizedHandle = await oversizedHarness.host.open(fixture());
  const oversizedWindow = oversizedHarness.windows[0]!;
  oversizedWindow.webContents.emit(
    "ipc-message",
    ipcEvent(oversizedWindow.webContents),
    packPreviewChannels.event,
    {
      schemaVersion: 1,
      binding: oversizedHandle.binding,
      kind: "findings",
      findings: Array.from({ length: 20 }, () => ({
        code: "unsupported-control",
        severity: "warning",
        message: "x".repeat(4096),
        componentId: null,
        path: null,
      })),
    },
  );
  await oversizedHandle.close();
  assert.deepEqual(oversizedHarness.closedReasons, ["policy"]);
  assert.equal(oversizedHarness.events.length, 0);
});

test("preview accepts one enabled native sandbox probe from its main frame", async () => {
  const reports: boolean[] = [];
  const harness = makeHarness({ onNativeSandboxProbe: (value) => reports.push(value) });
  const handle = await harness.host.open(fixture());
  const window = harness.windows[0]!;
  window.webContents.emit("ipc-message", ipcEvent(window.webContents), "pack-preview:native-sandbox-probe", true);
  assert.deepEqual(reports, [true]);
  assert.deepEqual(harness.closedReasons, []);
  handle.setLayout({
    schemaVersion: 1,
    visible: true,
    bounds: { x: 20, y: 30, width: 640, height: 480 },
  });
  emitReady(window, handle.binding);
  assert.equal(window.visible, true);
  assert.deepEqual(window.bounds, { x: 20, y: 30, width: 640, height: 480 });
  assert.equal(window.focused, 1);
  await handle.close();
});

test("embedded preview applies workspace bounds, visibility, focus, and close cleanup", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const view = harness.windows[0]!;
  const session = harness.sessions[0]!;

  assert.equal(view.visible, false);
  assert.equal(view.bounds, undefined);
  handle.setLayout({
    schemaVersion: 1,
    visible: true,
    bounds: { x: 24, y: 36, width: 720, height: 480 },
  });
  assert.equal(view.visible, false);
  view.webContents.emit("did-finish-load");
  emitReady(view, handle.binding);
  assert.equal(view.visible, true);
  assert.deepEqual(view.bounds, { x: 24, y: 36, width: 720, height: 480 });
  assert.equal(view.focused, 1);

  handle.setLayout({
    schemaVersion: 1,
    visible: true,
    bounds: { x: 28, y: 40, width: 640, height: 420 },
  });
  assert.deepEqual(view.bounds, { x: 28, y: 40, width: 640, height: 420 });
  assert.equal(view.focused, 1);
  handle.setLayout({
    schemaVersion: 1,
    visible: false,
    bounds: { x: 28, y: 40, width: 640, height: 420 },
  });
  assert.equal(view.visible, false);
  handle.setLayout({
    schemaVersion: 1,
    visible: true,
    bounds: { x: 28, y: 40, width: 640, height: 420 },
  });
  assert.equal(view.visible, true);
  assert.equal(view.focused, 2);

  await handle.close();
  assert.equal(view.isDestroyed(), true);
  assert.equal(session.protocolHandler, undefined);
  assert.equal(session.requestListener, null);
  assert.equal(session.connectionsClosed, 1);
  assert.equal(session.cleared, 2);
  assert.equal(harness.watchdogCleared, true);
  assert.deepEqual(harness.closedReasons, ["closed"]);
});

test("viewport screenshot capture keeps the embedded preview hidden", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const view = harness.windows[0]!;
  view.webContents.emit("did-finish-load");
  emitReady(view, handle.binding);
  Object.assign(view.webContents.mainFrame, {
    executeJavaScript: async (code: string) => {
      assert.doesNotMatch(code, /requestAnimationFrame/);
      return null;
    },
  });
  const png = Buffer.alloc(24);
  png.writeUInt32BE(320, 16);
  png.writeUInt32BE(200, 20);
  const captureOptions: Array<{ stayHidden?: boolean }> = [];
  Object.assign(view.webContents, {
    capturePage: (_rect: unknown, opts: { stayHidden?: boolean }) => {
      captureOptions.push(opts);
      return Promise.resolve({ toPNG: () => png });
    },
  });

  const result = await harness.host.captureAtViewport(handle.binding, {
    cssWidth: 320,
    cssHeight: 200,
    crop: "viewport",
  });

  assert.equal(result.pixelRatio, 1);
  assert.deepEqual(captureOptions, [{ stayHidden: true }]);
  assert.equal(view.visible, false);
  assert.equal(view.visibilityChanges.includes(true), false);
  await handle.close();
});

test("viewport text scans distinguish empty, capped and overlong evidence", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const view = harness.windows[0]!;
  view.webContents.emit("did-finish-load");
  emitReady(view, handle.binding);
  let runs: unknown[] = [];
  Object.assign(view.webContents.mainFrame, { executeJavaScript: async () => runs });
  const png = Buffer.alloc(24);
  png.writeUInt32BE(320, 16);
  png.writeUInt32BE(200, 20);
  Object.assign(view.webContents, { capturePage: async () => ({ toPNG: () => png }) });
  const capture = () => harness.host.captureAtViewport(handle.binding, {
    cssWidth: 320, cssHeight: 200, crop: "viewport", textRuns: true,
  });
  const style = { fontFamily: "Arial", fontSize: "14px", fontWeight: "400", color: "rgb(0, 0, 0)", lineHeight: "20px" };
  const run = (text: string) => ({ text, style, box: { x: 0, y: 0, width: 10, height: 10 } });
  assert.equal((await capture()).textScanComplete, true);
  runs = [run("Heading")];
  assert.equal((await capture()).textScanComplete, true);
  runs = [run("x".repeat(401))];
  const long = await capture();
  assert.equal(long.textScanComplete, false);
  assert.equal(long.textRuns?.[0]?.text.length, 400);
  runs = Array.from({ length: 400 }, () => run("Heading"));
  assert.equal((await capture()).textScanComplete, false);
  await handle.close();
});

test("viewport screenshot falls back to CDP when hidden native capture is empty", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const view = harness.windows[0]!;
  view.webContents.emit("did-finish-load");
  emitReady(view, handle.binding);
  Object.assign(view.webContents.mainFrame, {
    executeJavaScript: async () => null,
  });
  const png = Buffer.alloc(24);
  png.writeUInt32BE(320, 16);
  png.writeUInt32BE(200, 20);
  let attached = false;
  Object.assign(view.webContents, {
    capturePage: async () => ({ toPNG: () => Buffer.alloc(0) }),
    debugger: {
      isAttached: () => attached,
      attach: () => { attached = true; },
      detach: () => { attached = false; },
      sendCommand: async (method: string, params: Record<string, unknown>) => {
        assert.equal(method, "Page.captureScreenshot");
        assert.deepEqual(params.clip, { x: 0, y: 0, width: 320, height: 200, scale: 1 });
        return { data: png.toString("base64") };
      },
    },
  });

  const result = await harness.host.captureAtViewport(handle.binding, {
    cssWidth: 320,
    cssHeight: 200,
    crop: "viewport",
  });
  assert.equal(result.pixelRatio, 1);
  assert.equal(attached, false);
  assert.equal(view.visible, false);
  await handle.close();
});

function readyHiddenPreviewWithStuckRenderer(harness: ReturnType<typeof makeHarness>, handle: { binding: PackPreviewBindingV1 }) {
  const view = harness.windows[0]!;
  view.webContents.emit("did-finish-load");
  emitReady(view, handle.binding);
  Object.assign(view.webContents.mainFrame, {
    executeJavaScript: async () => true,
  });
  Object.assign(view.webContents, { capturePage: () => new Promise(() => undefined) });
  return view;
}

test("a preview capture whose page never paints closes the preview within the deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const view = readyHiddenPreviewWithStuckRenderer(harness, handle);

  const capture = assert.rejects(
    harness.host.captureAtViewport(handle.binding, { cssWidth: 320, cssHeight: 200, crop: "viewport" }),
    /did not render within 10 seconds\. Run the comparison again\./,
  );
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(packLimitsV1.previewDeadlineMs);
  await capture;
  await handle.close();

  assert.equal(view.isDestroyed(), true);
  assert.equal(view.focused, 0);
  assert.deepEqual(harness.closedReasons, ["timeout"]);
  await assert.rejects(harness.host.capturePng(handle.binding), /not ready for capture/);
});

test("closing the preview releases a pending capture at once", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  readyHiddenPreviewWithStuckRenderer(harness, handle);

  const capture = harness.host.captureAtViewport(handle.binding, { cssWidth: 320, cssHeight: 200, crop: "viewport" });
  await new Promise((resolve) => setImmediate(resolve));
  await handle.close();
  await assert.rejects(capture, /closed during capture\. Run the comparison again\./);
});

test("embedded preview reports unconfirmed session cleanup", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  harness.sessions[0]!.clearStorageData = async () => {
    throw new Error("Synthetic storage cleanup failure.");
  };

  await assert.rejects(handle.close(), /Synthetic storage cleanup failure/);
  assert.equal(harness.windows[0]!.isDestroyed(), true);
  assert.deepEqual(harness.closedReasons, ["closed"]);
});

test("preview rejects unauthorized, malformed, and repeated native sandbox probes", async () => {
  for (const kind of ["disabled", "sender", "frame", "url", "payload", "extra", "repeat", "channel", "stale"]) {
    const reports: boolean[] = [];
    const harness = makeHarness(kind === "disabled" ? {} : { onNativeSandboxProbe: (value) => reports.push(value) });
    const handle = await harness.host.open(fixture());
    const contents = harness.windows[0]!.webContents;
    if (kind === "repeat") {
      contents.emit("ipc-message", ipcEvent(contents), "pack-preview:native-sandbox-probe", true);
    }
    if (kind === "url") contents.mainFrame.url = "https://attacker.invalid/";
    if (kind === "stale") harness.setCurrent(false);
    const event = kind === "sender" ? ipcEvent(contents, {}) :
      kind === "frame" ? ipcEvent(contents, contents, { url: contents.mainFrame.url }) : ipcEvent(contents);
    const channel = kind === "channel" ? "pack-preview:other" : "pack-preview:native-sandbox-probe";
    const args = kind === "extra" ? [true, false] : [kind === "payload" ? "true" : true];
    contents.emit("ipc-message", event, channel, ...args);
    await handle.close();
    assert.deepEqual(harness.closedReasons, ["policy"], kind);
    assert.deepEqual(reports, kind === "repeat" ? [true] : [], kind);
  }
});

test("preview rewrites CSS to a scoped hash-checked declared asset handle", async () => {
  const harness = makeHarness();
  const input = assetFixture(".logo{background:url(pack-asset://asset-image)}");
  const handle = await harness.host.open(input);
  const session = harness.sessions[0]!;
  const window = harness.windows[0]!;
  const cssUrl = window.url.replace("/index.html", "/build/overview.css");
  const css = await session.protocolHandler!({ url: cssUrl, method: "GET" });
  assert.equal(css.status, 200);
  assert.match(await css.text(), /pack-preview:\/\/[^/]+\/assets\/asset-handle-1/);

  const assetUrl = window.url.replace("/index.html", "/assets/asset-handle-1");
  const asset = await session.protocolHandler!({ url: assetUrl, method: "GET" });
  assert.equal(asset.status, 200);
  assert.deepEqual([...new Uint8Array(await asset.arrayBuffer())], [...input.assets[0]!.bytes]);
  await handle.close();
});

test("preview rejects CSS references to undeclared assets before creating a session", async () => {
  const harness = makeHarness();
  await assert.rejects(
    harness.host.open(assetFixture(".logo{background:url(pack-asset://asset-unknown)}")),
    /undeclared asset/i,
  );
  assert.equal(harness.sessions.length, 0);
  assert.equal(harness.windows.length, 0);
});

test("preview denies permissions, downloads, navigation, and new windows", async () => {
  const harness = makeHarness();
  const handle = await harness.host.open(fixture());
  const session = harness.sessions[0]!;
  const window = harness.windows[0]!;
  let granted = true;
  session.permissionRequestHandler!(undefined, "media", (value: boolean) => { granted = value; });
  assert.equal(granted, false);
  assert.equal(session.permissionCheckHandler!(undefined, "clipboard-read"), false);
  assert.equal(session.devicePermissionHandler!(undefined), false);
  assert.deepEqual(window.webContents.windowOpenHandler!(), { action: "deny" });

  let prevented = false;
  let cancelled = false;
  session.downloadListener!({ preventDefault() { prevented = true; } }, { cancel() { cancelled = true; } });
  assert.equal(prevented, true);
  assert.equal(cancelled, true);

  const navigationEvent = { preventDefault() { prevented = true; } };
  window.webContents.emit("will-navigate", navigationEvent, "https://example.invalid/");
  assert.equal(prevented, true);
  await handle.close();
  assert.deepEqual(harness.closedReasons, ["policy"]);
});

test("preview close commands revoke the host session and stale owners close on the watchdog", async () => {
  const commandHarness = makeHarness();
  const input = fixture();
  const handle = await commandHarness.host.open(input);
  handle.send({ schemaVersion: 1, binding: input.binding, kind: "close" });
  await handle.close();
  assert.deepEqual(commandHarness.closedReasons, ["closed"]);
  assert.equal(commandHarness.sessions[0]?.protocolHandler, undefined);

  const staleHarness = makeHarness();
  const staleHandle = await staleHarness.host.open(fixture());
  staleHarness.setCurrent(false);
  staleHarness.watchdog!();
  await staleHandle.close();
  assert.deepEqual(staleHarness.closedReasons, ["stale"]);
});

test("preview rejects invalid and stale events and keeps the watchdog active after ready", async () => {
  const harness = makeHarness();
  const input = fixture();
  const handle = await harness.host.open(input);
  const window = harness.windows[0]!;
  assert.ok(harness.watchdog);
  assert.equal(harness.intervalMs, 1000);
  window.webContents.emit("did-finish-load");
  handle.setLayout({
    schemaVersion: 1,
    visible: true,
    bounds: { x: 0, y: 0, width: 800, height: 600 },
  });
  emitReady(window, input.binding);
  assert.equal(window.visible, true);
  assert.equal(window.focused, 1);
  assert.equal(harness.events.length, 1);
  harness.setNow(9_000);
  harness.watchdog!();
  assert.deepEqual(harness.closedReasons, []);
  window.webContents.emit("ipc-message", ipcEvent(window.webContents), packPreviewChannels.event, {
    schemaVersion: 1,
    binding: { ...input.binding, workspaceRevision: input.binding.workspaceRevision - 1 },
    kind: "ready",
    componentId: "overview",
  });
  await handle.close();
  assert.deepEqual(harness.closedReasons, ["policy"]);

  const timeoutHarness = makeHarness();
  const timeoutHandle = await timeoutHarness.host.open(fixture());
  const timeoutWindow = timeoutHarness.windows[0]!;
  timeoutWindow.webContents.emit("did-finish-load");
  emitReady(timeoutWindow, fixture().binding);
  timeoutHarness.setNow(10_000);
  timeoutHarness.watchdog!();
  await timeoutHandle.close();
  assert.deepEqual(timeoutHarness.closedReasons, ["timeout"]);
  assert.equal(timeoutHarness.watchdogCleared, true);
});

test("closing a pending launch invalidates it before candidate transfer", async () => {
  let resolveLaunch!: (value: PackPreviewProcessLeaseV1) => void;
  let markStarted!: () => void;
  let generation = 0;
  let writes = 0;
  let terminated = 0;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const pendingLaunch = new Promise<PackPreviewProcessLeaseV1>((resolve) => { resolveLaunch = resolve; });
  const host = new IsolatedPackPreviewHost({
    isolation: {
      launch: async (request) => {
        markStarted();
        generation = request.generation;
        return pendingLaunch;
      },
    },
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
  });
  const pending = host.open(fixture());
  await started;
  const closing = host.close();
  const input = fixture();
  resolveLaunch({
    binding: input.binding,
    generation,
    identity: "lease-1",
    pipe: {
      read: async () => null,
      write: async () => { writes += 1; },
      close: async () => undefined,
    },
    terminateAndWait: async () => { terminated += 1; return true; },
  });
  await closing;
  await assert.rejects(pending, PackPreviewIsolationError);
  assert.equal(writes, 0);
  assert.equal(terminated, 1);
});

function unclaimedCleanupHarness() {
  const input = fixture();
  let resolveRetry!: (confirmed: boolean) => void;
  let markRetryStarted!: () => void;
  let launches = 0;
  let cleanupAttempts = 0;
  let writes = 0;
  const retry = new Promise<boolean>((resolve) => { resolveRetry = resolve; });
  const retryStarted = new Promise<void>((resolve) => { markRetryStarted = resolve; });
  const host = new IsolatedPackPreviewHost({
    isolation: {
      async launch(request) {
        const first = ++launches === 1;
        return {
          binding: request.binding,
          generation: request.generation + (first ? 1 : 0),
          identity: `synthetic-helper-${launches}`,
          pipe: {
            read: async () => new Promise<Uint8Array | null>(() => undefined),
            write: async () => { writes += 1; },
            close: async () => undefined,
          },
          async terminateAndWait() {
            if (!first) return true;
            cleanupAttempts += 1;
            if (cleanupAttempts === 1) return false;
            markRetryStarted();
            return retry;
          },
        };
      },
    },
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
    setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
  });
  return {
    host, input, retryStarted, resolveRetry,
    get launches() { return launches; },
    get cleanupAttempts() { return cleanupAttempts; },
    get writes() { return writes; },
  };
}

test("a malformed renderer event confirms cleanup and permits a replacement preview", async () => {
  let previewCount = 0;
  let closeCount = 0;
  let markClosed!: () => void;
  let firstLease: PackPreviewProcessLeaseV1 | undefined;
  const viewClosed = new Promise<void>((resolve) => { markClosed = resolve; });
  const launcher = new PackPreviewWebContentsViewLauncherV1({
    create(binding, onEvent) {
      previewCount += 1;
      return {
        async open() {
          if (previewCount === 1) queueMicrotask(() => onEvent({ invalid: true }));
          return {
            binding,
            send() {},
            setLayout() {},
            async close() {
              closeCount += 1;
              if (closeCount === 1) markClosed();
            },
          };
        },
      };
    },
  });
  const host = new IsolatedPackPreviewHost({
    isolation: launcher,
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
    onLease: (lease) => { firstLease ??= lease; },
    setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
  });

  const first = await host.open(fixture());
  await viewClosed;
  assert.equal(await firstLease!.terminateAndWait(), true);
  await first.close();
  const second = await host.open(fixture());
  await second.close();

  assert.equal(previewCount, 2);
  assert.equal(closeCount, 2);
});

for (const closeMethod of ["close", "closeBinding"] as const) {
  test(`${closeMethod} cancels an open waiting for previous cleanup`, async () => {
    const harness = unclaimedCleanupHarness();
    await assert.rejects(harness.host.open(harness.input), PackPreviewIsolationError);
    const opening = harness.host.open(harness.input);
    await harness.retryStarted;
    const closing = closeMethod === "close"
      ? harness.host.close()
      : harness.host.closeBinding(harness.input.binding);
    const results = Promise.allSettled([opening, closing]);
    harness.resolveRetry(true);
    const [opened, closed] = await results;
    if (opened.status === "fulfilled") await opened.value.close();
    assert.equal(opened.status, "rejected");
    if (opened.status === "rejected") assert.equal(opened.reason.code, "stale-binding");
    assert.equal(closed.status, "fulfilled");
    assert.equal(harness.launches, 1);
    assert.equal(harness.writes, 0);
  });
}

test("concurrent opens cannot both pass a pending cleanup retry", async () => {
  const harness = unclaimedCleanupHarness();
  await assert.rejects(harness.host.open(harness.input), PackPreviewIsolationError);
  const first = harness.host.open(harness.input);
  await harness.retryStarted;
  const second = harness.host.open(harness.input);
  const resultsPromise = Promise.allSettled([first, second]);
  harness.resolveRetry(true);
  const results = await resultsPromise;
  for (const result of results) {
    if (result.status === "fulfilled") await result.value.close();
  }
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(harness.launches, 2);
  assert.equal(harness.cleanupAttempts, 2);
});

for (const closeMethod of ["close", "closeBinding"] as const) {
  test(`${closeMethod} reports an unconfirmed cleanup during a pending launch`, async () => {
    const harness = unclaimedCleanupHarness();
    const opening = harness.host.open(harness.input);
    const closing = closeMethod === "close"
      ? harness.host.close()
      : harness.host.closeBinding(harness.input.binding);
    const [opened, closed] = await Promise.allSettled([opening, closing]);
    assert.equal(opened.status, "rejected");
    if (opened.status === "rejected") assert.equal(opened.reason.code, "cleanup-unconfirmed");
    assert.equal(closed.status, "rejected");
    if (closed.status === "rejected") assert.equal(closed.reason.code, "cleanup-unconfirmed");
    assert.equal(harness.launches, 1);
    assert.equal(harness.writes, 0);
  });
}

test("a settings change cancels a preview queued for launch admission", async () => {
  let launches = 0;
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
    state: "supported",
    reason: "Synthetic capability.",
  }));
  const launcher = new PackPreviewLauncherV1(settings, {
    async launch() { launches += 1; throw new Error("The isolated helper must not start."); },
  }, {
    async launch() { launches += 1; throw new Error("The ordinary helper must not start."); },
  });
  const host = new IsolatedPackPreviewHost({
    isolation: launcher,
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
    setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
  });
  settings.setOnChange(() => host.close("stale"));

  const changing = settings.setEnabled(0, false);
  const opening = host.open(fixture());
  let timer!: ReturnType<typeof setTimeout>;
  const [changed, opened] = await Promise.race([
    Promise.allSettled([changing, opening]),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Settings and preview admission deadlocked.")), 2_000);
    }),
  ]).finally(() => clearTimeout(timer));
  assert.equal(changed.status, "fulfilled");
  assert.equal(opened.status, "rejected");
  if (opened.status === "rejected") assert.equal(opened.reason.code, "cancelled");
  await settings.withLaunchAdmission(async () => undefined);
  assert.equal(launches, 0);
});

test("a failed cleanup does not leave a rejected mode change enabled", async () => {
  const harness = unclaimedCleanupHarness();
  await assert.rejects(harness.host.open(harness.input), PackPreviewIsolationError);
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
    state: "supported",
    reason: "Synthetic capability.",
  }));
  settings.setOnChange(() => harness.host.close("stale"));

  await assert.rejects(settings.setEnabled(0, false), (error: unknown) =>
    error instanceof PackPreviewIsolationError && error.code === "cleanup-unconfirmed");
  const status = await settings.getStatus();
  assert.equal(status.mode, "isolated");
  assert.equal(status.effectiveMode, "split-sandboxed");
  assert.equal(settings.isLeaseCurrent("split-sandboxed", 0), false);
  assert.equal(harness.launches, 1);
});

for (const cleanupConfirmed of [true, false]) test(`close waits for admitted cleanup: ${cleanupConfirmed ? "confirmed" : "unconfirmed"}`, async () => {
  let markStarted!: () => void;
  let finishCleanup!: () => void;
  let failCleanup!: (error: Error) => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const cleanup = new Promise<void>((resolve, reject) => { finishCleanup = resolve; failCleanup = reject; });
  let launches = 0;
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
    state: "supported",
    reason: "Synthetic capability.",
  }));
  const launcher = new PackPreviewLauncherV1(settings, {
    async ensureReady() { markStarted(); await cleanup; },
    async launch() { launches += 1; throw new Error("The isolated helper must not start."); },
  }, {
    async launch() { launches += 1; throw new Error("The ordinary helper must not start."); },
  });
  const host = new IsolatedPackPreviewHost({
    isolation: launcher,
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
    setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
  });

  const opening = host.open(fixture());
  await started;
  const closing = host.close();
  let closeFinished = false;
  void closing.then(() => { closeFinished = true; }, () => { closeFinished = true; });
  const results = Promise.allSettled([opening, closing]);
  await Promise.resolve();
  assert.equal(closeFinished, false);
  if (cleanupConfirmed) finishCleanup();
  else failCleanup(new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "Synthetic cleanup failure."));
  const [opened, closed] = await results;
  assert.equal(opened.status, "rejected");
  if (opened.status === "rejected") assert.equal(opened.reason.code, cleanupConfirmed ? "cancelled" : "cleanup-unconfirmed");
  assert.equal(closed.status, cleanupConfirmed ? "fulfilled" : "rejected");
  if (closed.status === "rejected") assert.equal(closed.reason.code, "cleanup-unconfirmed");
  assert.equal(launches, 0);
});

test("main transfers immutable resources only through the binding-held process lease", async () => {
  const input = assetFixture(".logo{}");
  input.consumerExample = {
    index: 3,
    componentFixtures: { overview: { title: "Captured title" } },
  };
  const decoder = new PackPreviewProcessDecoderV1();
  const sent: PackPreviewProcessHeaderV1[] = [];
  let launched = false;
  let terminated = 0;
  const host = new IsolatedPackPreviewHost({
    isolation: {
      async launch(request) {
        assert.deepEqual(request.binding, input.binding);
        assert.equal(request.generation, 1);
        launched = true;
        return {
          binding: request.binding,
          generation: request.generation,
          identity: "owned-process-1",
          pipe: {
            read: async () => new Promise<Uint8Array | null>(() => undefined),
            write: async (bytes) => {
              assert.equal(launched, true);
              sent.push(...decoder.push(bytes).map((frame) => frame.header));
            },
            close: async () => undefined,
          },
          terminateAndWait: async () => { terminated += 1; return true; },
        };
      },
    },
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
    setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
  });
  const handle = await host.open(input);
  assert.ok(sent.some((header) =>
    header.kind === "resource-start" &&
    header.resourceKind === "asset" &&
    header.assetId === "asset-image" &&
    header.handle === "asset-handle-1"));
  assert.equal(sent.at(-1)?.kind, "open");
  const openHeader = sent.at(-1);
  assert.deepEqual(
    openHeader?.kind === "open" ? openHeader.consumerExample : undefined,
    input.consumerExample,
  );
  await handle.close();
  assert.equal(terminated, 1);
});

test("main rejects a lease from an old preference revision before transferring resources", async () => {
  const input = fixture();
  let writes = 0;
  let terminated = 0;
  const host = new IsolatedPackPreviewHost({
    isolation: {
      async launch(request) {
        return {
          binding: request.binding,
          generation: request.generation,
          identity: "ordinary-helper-1",
          mode: "non-sandboxed",
          preferenceRevision: 4,
          pipe: {
            async read() { return null; },
            async write() { writes += 1; },
            async close() {},
          },
          async terminateAndWait() { terminated += 1; return true; },
        };
      },
    },
    isCurrent: () => true,
    isLeaseCurrent: () => false,
    onEvent: () => undefined,
    onClosed: () => undefined,
  });
  await assert.rejects(host.open(input), /identity changed/i);
  assert.equal(writes, 0);
  assert.equal(terminated, 1);
});

test("main does not transfer candidate bytes when owner validation or isolation fails", async () => {
  const input = fixture();
  let launches = 0;
  const makeHost = (current: boolean) => new IsolatedPackPreviewHost({
    isolation: {
      async launch() {
        launches += 1;
        throw new PackPreviewIsolationUnavailableError("inspection-unknown", "No verified enforcement evidence.");
      },
    },
    isCurrent: () => current,
    onEvent: () => undefined,
    onClosed: () => undefined,
  });
  await assert.rejects(makeHost(false).open(input), /stale/i);
  await assert.rejects(makeHost(true).open(input), /enforcement evidence/i);
  assert.equal(launches, 1);
});

test("main blocks replacement previews when process-tree cleanup is unconfirmed", async () => {
  const input = fixture();
  const host = new IsolatedPackPreviewHost({
    isolation: {
      async launch(request) {
        return {
          binding: request.binding,
          generation: request.generation,
          identity: "owned-process-2",
          pipe: {
            read: async () => new Promise<Uint8Array | null>(() => undefined),
            write: async () => undefined,
            close: async () => undefined,
          },
          terminateAndWait: async () => false,
        };
      },
    },
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
    setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
  });
  const handle = await host.open(input);
  await assert.rejects(handle.close(), /may still be running/i);
  await assert.rejects(host.open(input), /current Pack preview/i);
});

test("failed cleanup preserves that the component load request may have run", async () => {
  const decoder = new PackPreviewProcessDecoderV1();
  const host = new IsolatedPackPreviewHost({
    isolation: {
      async launch(request) {
        return {
          binding: request.binding,
          generation: request.generation,
          identity: "synthetic-helper",
          pipe: {
            read: async () => new Promise<Uint8Array | null>(() => undefined),
            write: async (bytes) => {
              if (decoder.push(bytes).some((frame) => frame.header.kind === "open")) {
                throw new Error("Synthetic pipe failure after the load request.");
              }
            },
            close: async () => undefined,
          },
          terminateAndWait: async () => false,
        };
      },
    },
    isCurrent: () => true,
    onEvent: () => undefined,
    onClosed: () => undefined,
    setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
  });

  await assert.rejects(host.open(fixture()), (error: unknown) => {
    assert.ok(error instanceof PackPreviewIsolationError);
    assert.equal(error.code, "cleanup-unconfirmed");
    assert.equal(error.candidateMayHaveRun, true);
    return true;
  });
  await assert.rejects(host.open(fixture()), /current Pack preview/i);
});

test("pre-ready closed event preserves preview-crash finding while other pre-ready events close for policy", async () => {
  const sendPreReadyEvent = async (event: PackPreviewEventV1) => {
    const input = fixture();
    const events: PackPreviewEventV1[] = [];
    const closedReasons: string[] = [];
    let closedResolve!: () => void;
    const closedDone = new Promise<void>((resolve) => { closedResolve = resolve; });
    const frame = encodePackPreviewProcessFrame({
      schemaVersion: 1,
      binding: input.binding,
      kind: "event",
      event,
    });
    let sent = false;
    const host = new IsolatedPackPreviewHost({
      isolation: {
        async launch(request) {
          return {
            binding: request.binding,
            generation: request.generation,
            identity: "pre-ready-helper",
            pipe: {
              async read() {
                if (!sent) {
                  sent = true;
                  return frame;
                }
                return new Promise<Uint8Array | null>(() => undefined);
              },
              async write() {},
              async close() {},
            },
            async terminateAndWait() { return true; },
          };
        },
      },
      isCurrent: () => true,
      onEvent: (received) => events.push(received),
      onClosed: (reason) => {
        closedReasons.push(reason);
        closedResolve();
      },
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
      clearInterval: () => undefined,
    });
    await host.open(input);
    await closedDone;
    return { events, closedReasons };
  };

  const baseBinding = fixture().binding;
  const crashResult = await sendPreReadyEvent({
    schemaVersion: 1,
    binding: baseBinding,
    kind: "closed",
    reason: {
      code: "preview-crash",
      severity: "error",
      message: "The Pack component did not load: synthetic crash",
      componentId: "overview",
      path: null,
    },
  });
  assert.equal(crashResult.events.length, 1);
  assert.equal(crashResult.events[0]?.kind, "closed");
  if (crashResult.events[0]?.kind === "closed") {
    assert.equal(crashResult.events[0].reason?.code, "preview-crash");
    assert.match(crashResult.events[0].reason?.message ?? "", /synthetic crash/);
  }
  assert.deepEqual(crashResult.closedReasons, ["crash"]);

  const policyResult = await sendPreReadyEvent({
    schemaVersion: 1,
    binding: baseBinding,
    kind: "findings",
    findings: [{
      code: "preview-crash",
      severity: "error",
      message: "Premature findings",
      componentId: "overview",
      path: null,
    }],
  });
  assert.deepEqual(policyResult.events, []);
  assert.deepEqual(policyResult.closedReasons, ["policy"]);
});
