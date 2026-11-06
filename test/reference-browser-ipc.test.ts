import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import test from "node:test";
import type { IpcMainInvokeEvent, IpcRenderer, IpcRendererEvent } from "electron";
import { isTrustedAppWindow } from "../src/main/trusted-app-window.js";
import {
  ReferenceBrowserController,
  type ReferenceBrowserWindow
} from "../src/main/reference-browser.js";
import { registerReferenceBrowserIpc } from "../src/main/reference-browser-ipc.js";
import { createReferenceBrowserApi } from "../src/preload/reference-browser.js";
import {
  referenceBrowserChannels,
  type ReferenceBrowserLayout
} from "../src/shared/reference-browser.js";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

class FakeHost {
  visible = false;
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  onTabOutListener?: (direction: "next" | "previous") => void;

  async init() {
    return { ready: true, loaded: false, processFailed: false };
  }
  async loadFixture() {}
  setBounds(x: number, y: number, width: number, height: number) {
    this.bounds = { x, y, width, height };
    return true;
  }
  setVisible(value: boolean) { this.visible = value; return true; }
  focus() { return this.visible; }
  releaseFocus() { return true; }
  async captureLocal() { return new Uint8Array(); }
  reportCaptureViewportMismatch() {}
  state() { return { ready: true, loaded: true, processFailed: false }; }
  onTabOut(listener: (direction: "next" | "previous") => void) {
    this.onTabOutListener = listener;
  }
  onProcessFailure() {}
  onDiagnostic() {}
  close() { this.visible = false; return true; }
  async waitForProcessExit() { return true; }
}

function makeWindow(id: number) {
  const emitter = new EventEmitter();
  const frame = { url: "file:///demo-creator/index.html" };
  const sent: unknown[][] = [];
  const webContents = {
    mainFrame: frame,
    getURL: () => frame.url,
    isDestroyed: () => false,
    send: (...args: unknown[]) => sent.push(args)
  };
  const window = Object.assign(emitter, {
    id,
    webContents,
    getNativeWindowHandle: () => Buffer.alloc(8),
    getContentSize: () => [100, 80] as [number, number],
    isDestroyed: () => false
  }) as unknown as ReferenceBrowserWindow;
  const event = {
    sender: webContents,
    senderFrame: frame
  } as unknown as IpcMainInvokeEvent;
  return { window, event, webContents, frame, sent };
}

function makeHarness() {
  const handlers = new Map<string, Handler>();
  const removed: string[] = [];
  const ipcMain = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => removed.push(channel)
  };
  const fixture = "<!doctype html>";
  const host = new FakeHost();
  const tempRoot = path.resolve("test/fixtures/reference-browser");
  const controller = new ReferenceBrowserController({
    tempDirectory: tempRoot,
    fixtures: new Map([["synthetic-reference", fixture]]),
    getContext: () => ({
      projectFilePath: path.join(tempRoot, "fixture-project", "demo.yaml"),
      projectVersion: "version-1",
      requestId: "test-request"
    }),
    getScaleFactor: () => 1,
    createProfile: async (root, prefix) => path.join(root, `${prefix}ipc`),
    removeProfile: async () => undefined,
    loadNativeAddon: () => ({
      runtimeVersion: () => "fixture-runtime",
      WebView2Host: class {
        constructor() { return host; }
      } as unknown as new (handle: Buffer, profile: string) => FakeHost
    })
  });
  const first = makeWindow(1);
  const second = makeWindow(2);
  const requireTrustedWindow = (event: IpcMainInvokeEvent): ReferenceBrowserWindow => {
    for (const candidate of [first, second]) {
      if (isTrustedAppWindow(event, candidate.window)) return candidate.window;
    }
    throw new Error("This operation is only available to the Demo Creator window.");
  };
  const dispose = registerReferenceBrowserIpc({
    ipcMain,
    controller,
    requireTrustedWindow
  });
  return { handlers, removed, host, controller, first, second, dispose };
}

async function invoke(
  handlers: Map<string, Handler>,
  channel: string,
  event: IpcMainInvokeEvent,
  ...args: unknown[]
): Promise<unknown> {
  const handler = handlers.get(channel);
  assert.ok(handler, `Missing browser IPC handler: ${channel}`);
  return handler(event, ...args);
}

test("browser IPC rejects untrusted, subframe, and stale-window callers first", async () => {
  const { handlers, first } = makeHarness();
  const untrusted = { sender: {}, senderFrame: first.frame } as unknown as IpcMainInvokeEvent;
  const subframe = {
    sender: first.webContents,
    senderFrame: { url: first.frame.url }
  } as unknown as IpcMainInvokeEvent;
  const staleUrl = {
    sender: first.webContents,
    senderFrame: first.frame
  } as unknown as IpcMainInvokeEvent;
  first.webContents.getURL = () => "file:///demo-creator/index.html";
  first.frame.url = "file:///demo-creator/other.html";

  for (const channel of Object.values(referenceBrowserChannels).filter(
    (value) => value !== referenceBrowserChannels.tabOut
  )) {
    await assert.rejects(invoke(handlers, channel, untrusted, "not-an-id"), /only available/);
    await assert.rejects(invoke(handlers, channel, subframe, "not-an-id"), /only available/);
    await assert.rejects(invoke(handlers, channel, staleUrl, "not-an-id"), /only available/);
  }
});

test("IPC accepts only registered fixtures and exact bounded layout data", async () => {
  const { handlers, first, host } = makeHarness();
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.open, first.event, "https://example.test"),
    /not registered/
  );
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.open, first.event, "synthetic-reference", "<html>"),
    /invalid arguments/
  );
  const opened = await invoke(
    handlers,
    referenceBrowserChannels.open,
    first.event,
    "synthetic-reference"
  ) as { kind: string; browserId: string };
  assert.equal(opened.kind, "ready");
  assert.match(opened.browserId, /^[0-9a-f-]{36}$/i);

  const extraField: ReferenceBrowserLayout & { html: string } = {
    x: 0, y: 0, width: 10, height: 10, sequence: 1, html: "<script>"
  };
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, extraField),
    /layout is invalid/
  );
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
      x: 0, y: 0, width: 10, height: 10, sequence: 0
    }),
    /layout is invalid/
  );
  await invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
    x: 0, y: 0, width: 10, height: 10, sequence: 1
  });
  assert.deepEqual(host.bounds, { x: 0, y: 0, width: 10, height: 10 });
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.focus, first.event, opened.browserId, "extra"),
    /invalid arguments/
  );
});

test("browser IDs stay bound to the opening window and tab-out keeps its direction", async () => {
  const { handlers, first, second, host } = makeHarness();
  const opened = await invoke(
    handlers,
    referenceBrowserChannels.open,
    first.event,
    "synthetic-reference"
  ) as { browserId: string };
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.state, second.event, opened.browserId),
    /not available to this window/
  );

  host.onTabOutListener?.("previous");
  assert.deepEqual(first.sent, [[referenceBrowserChannels.tabOut, {
    browserId: opened.browserId,
    direction: "previous"
  }]]);
});

test("preload exposes only typed operations through its factory", async () => {
  const calls: unknown[][] = [];
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const removed: unknown[] = [];
  const ipcRenderer = {
    invoke: (...args: unknown[]) => {
      calls.push(args);
      return Promise.resolve(undefined);
    },
    on: (channel: string, listener: (...args: unknown[]) => void) => listeners.set(channel, listener),
    removeListener: (channel: string, listener: (...args: unknown[]) => void) =>
      removed.push([channel, listener])
  } as unknown as Pick<IpcRenderer, "invoke" | "on" | "removeListener">;
  const api = createReferenceBrowserApi(ipcRenderer);

  assert.deepEqual(Object.keys(api).sort(), [
    "cancel", "captureLocal", "close", "focus", "layout", "onTabOut", "open", "state"
  ]);
  await api.open("synthetic-reference");
  assert.deepEqual(calls, [[referenceBrowserChannels.open, "synthetic-reference"]]);
  const unsubscribe = api.onTabOut(() => undefined);
  assert.ok(listeners.has(referenceBrowserChannels.tabOut));
  unsubscribe();
  assert.equal(removed.length, 1);
});

test("IPC cleanup removes every handler but leaves no generic browser dispatch", () => {
  const { dispose, removed } = makeHarness();
  dispose();
  assert.deepEqual(removed.sort(), [
    referenceBrowserChannels.cancel,
    referenceBrowserChannels.captureLocal,
    referenceBrowserChannels.close,
    referenceBrowserChannels.focus,
    referenceBrowserChannels.layout,
    referenceBrowserChannels.open,
    referenceBrowserChannels.state
  ].sort());
  assert.equal(Object.values(referenceBrowserChannels).some((channel) =>
    /script|cdp|navigate|execute/i.test(channel)), false);
});
