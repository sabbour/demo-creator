import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import {
  packPreviewChannels,
  type PackPreviewBindingV1,
} from "../src/shared/pack-runtime.js";
import {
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
  PackPreviewProcessDecoderV1,
  type PackPreviewProcessHeaderV1,
  type PackPreviewProcessLeaseV1,
} from "../src/shared/pack-preview-process.js";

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
    dependencies: { shells: [], tokens: [], themes: [], layouts: [] },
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
  sent: Array<{ channel: string; value: unknown }> = [];
  windowOpenHandler: (() => { action: "deny" }) | undefined;
  destroyed = false;

  send(channel: string, value: unknown): void { this.sent.push({ channel, value }); }
  setWindowOpenHandler(handler: () => { action: "deny" }): void { this.windowOpenHandler = handler; }
  isDestroyed(): boolean { return this.destroyed; }
  on(event: string, listener: Listener): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }
}

class FakeWindow {
  readonly webContents = new FakeContents();
  url = "";
  shown = 0;
  destroyed = false;
  closedListener: (() => void) | undefined;
  loadURL(url: string): Promise<void> { this.url = url; return Promise.resolve(); }
  show(): void { this.shown += 1; }
  close(): void {
    this.destroyed = true;
    this.webContents.destroyed = true;
    this.closedListener?.();
  }
  isDestroyed(): boolean { return this.destroyed; }
  once(_event: "closed", listener: () => void): void { this.closedListener = listener; }
}

class FakeSession {
  requestFilter: { urls: string[] } | undefined;
  requestListener: ((details: { url: string }, callback: (response: { cancel: boolean }) => void) => void) | null = null;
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
      listener: ((details: { url: string }, callback: (response: { cancel: boolean }) => void) => void) | null,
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
} = {}) {
  let current = true;
  let now = 0;
  let watchdog: (() => void) | undefined;
  let watchdogCleared = false;
  let intervalMs = 0;
  const sessions: FakeSession[] = [];
  const windows: FakeWindow[] = [];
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
    createWindow: (windowOptionsValue) => {
      windowOptions.push(windowOptionsValue);
      const window = new FakeWindow();
      windows.push(window);
      return window as unknown as ReturnType<PackPreviewRendererHostOptions["createWindow"]>;
    },
    isCurrent: () => current,
    onEvent: (event) => events.push(event),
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

function emitReady(window: FakeWindow, binding: PackPreviewBindingV1): void {
  window.webContents.emit("ipc-message", undefined, packPreviewChannels.event, {
    schemaVersion: 1,
    binding,
    kind: "ready",
    componentId: "overview",
  });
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
  assert.equal(harness.windowOptions[0]!.show, false);
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.webSecurity, true);
  assert.equal(preferences.webviewTag, false);
  assert.equal(preferences.allowRunningInsecureContent, false);
  assert.equal(preferences.preload, "C:\\app\\dist\\preload\\pack-preview.cjs");
  assert.equal(window.shown, 0);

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
  assert.match(pageText, /HTMLInputElement\.prototype/);
  assert.match(pageText, /showOpenFilePicker/);
  assert.match(page.headers.get("permissions-policy") ?? "", /clipboard-read=\(\)/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  const bootstrapUrl = window.url.replace("/index.html", "/preview-bootstrap.js");
  const bootstrap = await session.protocolHandler!({ url: bootstrapUrl, method: "GET" });
  assert.equal(bootstrap.status, 200);
  assert.equal(await bootstrap.text(), "globalThis.previewFixture = true;");

  let requestCancelled: boolean | undefined;
  session.requestListener!({ url: window.url }, ({ cancel }) => {
    requestCancelled = cancel;
  });
  assert.equal(requestCancelled, false);
  session.requestListener!({ url: "https://example.invalid/" }, ({ cancel }) => {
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
  emitReady(window, input.binding);
  assert.equal(window.shown, 1);
  assert.equal(harness.events.length, 1);
  harness.setNow(9_000);
  harness.watchdog!();
  assert.deepEqual(harness.closedReasons, []);
  window.webContents.emit("ipc-message", undefined, packPreviewChannels.event, {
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

test("main transfers immutable resources only through the binding-held process lease", async () => {
  const input = assetFixture(".logo{}");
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
  await assert.rejects(handle.close(), /termination/i);
  await assert.rejects(host.open(input), /current Pack preview/i);
});

for (const renderFirst of [true, false]) {
  test(`preview bootstrap waits for both the module and initial render (render first: ${renderFirst})`, async () => {
    const source = await readFile("src/main/pack-preview-bootstrap.ts", "utf8");
    const javascript = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText.replace("import(moduleUrl.href)", "loadPreviewModule(moduleUrl.href)")
      .replace(/export \{\};?/u, "");
    let receive!: (command: unknown) => void;
    let finishImport!: (module: unknown) => void;
    const imported = new Promise((resolve) => { finishImport = resolve; });
    const events: unknown[] = [];
    const mounts: unknown[] = [];
    let unsubscribed = 0;
    const input = fixture();
    runInNewContext(javascript, {
      URL,
      window: {
        location: { href: "pack-preview://owned/index.html" },
        packPreviewConfig: { binding: input.binding, componentId: "overview", entryPath: input.entryPath },
        packPreviewBridge: {
          onCommand(listener: typeof receive) { receive = listener; return () => { unsubscribed++; }; },
          emitEvent(event: unknown) { events.push(event); },
        },
      },
      loadPreviewModule: () => imported,
    });
    const render = { kind: "render", binding: input.binding, snapshot: input.snapshot };
    const module = { mountPackSurface: (_bridge: unknown, _binding: unknown, snapshot: unknown) => mounts.push(snapshot) };
    if (renderFirst) receive(render);
    else finishImport(module);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(events, []);
    assert.deepEqual(mounts, []);
    if (renderFirst) finishImport(module);
    else receive(render);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(events, []);
    assert.deepEqual(mounts, [input.snapshot]);
    assert.equal(unsubscribed, 1);
  });
}

for (const cleanupSucceeds of [true, false]) {
  test(`app quit waits for preview cleanup and stops on failure (cleanup succeeds: ${cleanupSucceeds})`, async () => {
    const source = await readFile("src/main/index.ts", "utf8");
    const registration = source.slice(source.indexOf('app.on("before-quit"'),
      source.indexOf('app.on("window-all-closed"'));
    assert.ok(registration);
    const javascript = ts.transpileModule(registration, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    let handleQuit!: (event: { preventDefault(): void }) => void;
    let finishCleanup!: () => void;
    let failCleanup!: (error: Error) => void;
    const cleanup = new Promise<void>((resolve, reject) => {
      finishCleanup = resolve;
      failCleanup = reject;
    });
    const calls: string[] = [];
    const errors: unknown[] = [];
    const context = {
      closing: false, mainWindow: null, quitRequested: false, closeRequested: false, shutdownFlushing: false,
      app: { on(_event: string, handler: typeof handleQuit) { handleQuit = handler; }, quit() { calls.push("quit"); } },
      flushForClose: async () => true,
      packPreviewHost: { close() { calls.push("preview"); return cleanup; } },
      referenceBrowser: { dispose: async () => { calls.push("browser"); } },
      copilot: { stop: async () => { calls.push("copilot"); } },
      console: { error: (...args: unknown[]) => errors.push(args) },
    };
    runInNewContext(javascript, context);
    handleQuit({ preventDefault() {} });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ["preview"]);
    assert.equal(context.closing, false);
    if (cleanupSucceeds) finishCleanup();
    else failCleanup(new Error("The Pack preview process tree did not confirm termination."));
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, cleanupSucceeds ? ["preview", "browser", "copilot", "quit"] : ["preview"]);
    assert.equal(context.closing, cleanupSucceeds);
    assert.equal(errors.length, cleanupSucceeds ? 0 : 1);
  });
}
