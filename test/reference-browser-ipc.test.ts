import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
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

import { makeTestDirectory } from "./helpers.js";
type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

class FakeHost {
  visible = false;
  manualInputEnabled = false;
  inputGateReady = true;
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  onTabOutListener?: (direction: "next" | "previous") => void;

  async init() {
    return {
      ready: true,
      loaded: false,
      processFailed: false,
      inputGateReady: this.inputGateReady,
      manualInputEnabled: this.manualInputEnabled
    };
  }
  async loadFixture() {}
  setBounds(x: number, y: number, width: number, height: number) {
    this.bounds = { x, y, width, height };
    return true;
  }
  setVisible(value: boolean) { this.visible = value; return true; }
  setManualInput(value: boolean) {
    if (value && !this.inputGateReady) return false;
    this.manualInputEnabled = value;
    return this.inputGateReady;
  }
  focus() { return this.visible && this.manualInputEnabled; }
  releaseFocus() { return true; }
  async captureLocal() { return new Uint8Array(); }
  reportCaptureViewportMismatch() {}
  state() {
    return {
      ready: true,
      loaded: true,
      processFailed: false,
      inputGateReady: this.inputGateReady,
      manualInputEnabled: this.manualInputEnabled
    };
  }
  onTabOut(listener: (direction: "next" | "previous") => void) {
    this.onTabOutListener = listener;
  }
  onProcessFailure() {}
  onDiagnostic() {}
  close() { this.visible = false; this.manualInputEnabled = false; return true; }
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
    send: (...args: unknown[]) => sent.push(args),
    on: () => undefined,
    removeListener: () => undefined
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
  const tempRoot = path.join(tmpdir(), `demo-creator-reference-browser-${process.pid}`);
  after(() => rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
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

  const eventChannels = new Set([
    referenceBrowserChannels.tabOut,
    referenceBrowserChannels.stateChanged,
    referenceBrowserChannels.stateChangedV3,
    referenceBrowserChannels.pageEvidenceChanged
  ]);
  for (const channel of Object.values(referenceBrowserChannels).filter(
    (value) => !eventChannels.has(value as typeof referenceBrowserChannels.tabOut)
  )) {
    await assert.rejects(invoke(handlers, channel, untrusted, "not-an-id"), /only available/);
    await assert.rejects(invoke(handlers, channel, subframe, "not-an-id"), /only available/);
    await assert.rejects(invoke(handlers, channel, staleUrl, "not-an-id"), /only available/);
  }
});

test("every reference-browser invoke channel has a registered main handler", () => {
  const { handlers } = makeHarness();
  const eventChannels = new Set<string>([
    referenceBrowserChannels.tabOut,
    referenceBrowserChannels.stateChanged,
    referenceBrowserChannels.stateChangedV3,
    referenceBrowserChannels.pageEvidenceChanged
  ]);
  const expected = Object.values(referenceBrowserChannels)
    .filter((channel) => !eventChannels.has(channel))
    .sort();
  assert.deepEqual([...handlers.keys()].sort(), expected);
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
    x: 0, y: 0, width: 10, height: 10, sequence: 1, overlayEpoch: 0, html: "<script>"
  };
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, extraField),
    /layout is invalid/
  );
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
      x: 0, y: 0, width: 10, height: 10, sequence: 0, overlayEpoch: 0
    }),
    /layout is invalid/
  );
  await invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
    x: 0, y: 0, width: 10, height: 10, sequence: 1, overlayEpoch: 0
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

  first.sent.length = 0;
  host.onTabOutListener?.("previous");
  assert.deepEqual(first.sent, [[referenceBrowserChannels.tabOut, {
    browserId: opened.browserId,
    direction: "previous"
  }]]);
});

test("handoff IPC accepts only typed epochs and requires layout after overlay release", async () => {
  const { handlers, first, host, controller } = makeHarness();
  const opened = await invoke(
    handlers,
    referenceBrowserChannels.open,
    first.event,
    "synthetic-reference"
  ) as { kind: string; browserId: string };
  assert.equal(opened.kind, "ready");
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.takeOver, first.event, opened.browserId, "0"),
    /control epoch is invalid/
  );
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.takeOver, first.event, opened.browserId, 0),
    /stale or unavailable/
  );
  const hidden = await invoke(
    handlers,
    referenceBrowserChannels.hideForOverlay,
    first.event,
    opened.browserId,
    0
  ) as { kind: string; overlayEpoch: number; overlayHidden: boolean };
  assert.equal(hidden.kind, "ready");
  assert.equal(hidden.overlayEpoch, 1);
  assert.equal(hidden.overlayHidden, true);
  assert.equal(host.visible, false);

  const released = await invoke(
    handlers,
    referenceBrowserChannels.releaseOverlay,
    first.event,
    opened.browserId,
    1
  ) as { kind: string; overlayEpoch: number; visible: boolean };
  assert.equal(released.overlayEpoch, 2);
  assert.equal(released.visible, false);
  await assert.rejects(
    invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
      x: 0, y: 0, width: 10, height: 10, sequence: 1, overlayEpoch: 1
    }),
    /overlay epoch is stale/
  );
  await invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
    x: 0, y: 0, width: 10, height: 10, sequence: 1, overlayEpoch: 2
  });
  assert.equal(host.visible, true);
  await controller.close(first.window, opened.browserId);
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
    "activeState", "beginPageReview", "canShowOverlay", "cancel", "cancelPageRead", "captureLocal",
    "captureOverlaySnapshot", "close", "closePopup",
    "completeSiteConnect", "connectSite", "disconnectSite",
    "focus", "giveControlBack", "goBack", "goForward", "hideForOverlay", "layout", "navigateReference",
    "onPageEvidenceStateChanged", "onStateChanged", "onStateChangedV3", "onTabOut",
    "open", "openOwned", "openPackReference", "openProjectReference", "packOwner",
    "pendingCleanup", "prepareReviewedPageRequest", "projectOwner",
    "readPageLocal", "releaseOverlay", "reloadReference", "retryCleanup", "sendWithReviewedPage", "state", "stateV3",
    "takeOver", "updatePageReview"
  ]);
  await api.open("synthetic-reference");
  assert.deepEqual(calls, [[referenceBrowserChannels.open, "synthetic-reference"]]);
  await api.closePopup("browser-id", "123");
  assert.deepEqual(calls[1], [referenceBrowserChannels.closePopup, "browser-id", "123"]);
  await api.pendingCleanup();
  await api.canShowOverlay(null);
  await api.retryCleanup("browser-id");
  assert.deepEqual(calls.slice(2), [
    [referenceBrowserChannels.pendingCleanup],
    [referenceBrowserChannels.canShowOverlay, null],
    [referenceBrowserChannels.retryCleanup, "browser-id"]
  ]);
  const unsubscribe = api.onTabOut(() => undefined);
  assert.ok(listeners.has(referenceBrowserChannels.tabOut));
  unsubscribe();
  assert.equal(removed.length, 1);
  const unsubscribeState = api.onStateChanged(() => undefined);
  assert.ok(listeners.has(referenceBrowserChannels.stateChanged));
  unsubscribeState();
  assert.equal(removed.length, 2);
});

test("IPC cleanup removes every handler but leaves no generic browser dispatch", () => {
  const { dispose, removed } = makeHarness();
  dispose();
  const eventChannels = new Set<string>([
    referenceBrowserChannels.tabOut,
    referenceBrowserChannels.stateChanged,
    referenceBrowserChannels.stateChangedV3,
    referenceBrowserChannels.pageEvidenceChanged
  ]);
  assert.deepEqual(removed.sort(), Object.values(referenceBrowserChannels)
    .filter((channel) => !eventChannels.has(channel))
    .sort());
  assert.equal(Object.values(referenceBrowserChannels).some((channel) =>
    /script|cdp|execute/i.test(channel)), false);
  assert.ok(Object.values(referenceBrowserChannels).includes(
    referenceBrowserChannels.navigateReference
  ));
});

test("overlay snapshot IPC captures active owned browser and rejects stale or invalid requests", async () => {
  const { createHash } = await import("node:crypto");
  const { crc32 } = await import("node:zlib");
  const { writeFile, mkdir } = await import("node:fs/promises");
  const { makeTestDirectory } = await import("./helpers.js");
  const { ProjectReferenceOwnerResolverV3 } = await import("../src/main/project-reference-owner.js");
  function makePng(width: number, height: number): Uint8Array {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const chunk = (type: string, data: Buffer) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length, 0);
      const kind = Buffer.from(type, "ascii");
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(Buffer.concat([kind, data])) >>> 0, 0);
      return Buffer.concat([length, kind, data, crc]);
    };
    return new Uint8Array(Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])),
      chunk("IEND", Buffer.alloc(0))
    ]));
  }

  // Fixture browser is rejected for overlay snapshots.
  const fixtureHarness = makeHarness();
  const fixtureOpened = await invoke(
    fixtureHarness.handlers,
    referenceBrowserChannels.open,
    fixtureHarness.first.event,
    "synthetic-reference"
  ) as { browserId: string; state: { ownerGeneration: number; overlayEpoch: number } };
  await assert.rejects(
    invoke(fixtureHarness.handlers, referenceBrowserChannels.captureOverlaySnapshot, fixtureHarness.first.event, {
      browserId: fixtureOpened.browserId,
      expectedOwnerGeneration: fixtureOpened.state.ownerGeneration,
      expectedOverlayEpoch: fixtureOpened.state.overlayEpoch
    }),
    /embedded workspace browser/
  );
  await fixtureHarness.controller.close(fixtureHarness.first.window, fixtureOpened.browserId);

  const fixtureDir = await makeTestDirectory();
  try {
    const handlers = new Map<string, Handler>();
    const ipcMain = {
      handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
      removeHandler: () => undefined
    };
    const host = new FakeHost() as FakeHost & {
      loadReferenceBlank?: () => Promise<void>;
      onNavigationCompleted?: () => void;
    };
    host.loadReferenceBlank = async () => {};
    host.onNavigationCompleted = () => {};
    const validPng = makePng(10, 10);
    host.captureLocal = async () => new Uint8Array(validPng);
    const ownerVersion = createHash("sha256").update("v1").digest("hex");
    let currentProjectVersion = ownerVersion;
    const projectDir = path.join(fixtureDir.path, "project");
    const tempDir = path.join(fixtureDir.path, "temp");
    await mkdir(projectDir, { recursive: true });
    await mkdir(tempDir, { recursive: true });
    const projectFilePath = path.join(projectDir, "demo.yaml");
    await writeFile(projectFilePath, "name: test\n", "utf8");
    const projectOwnerResolver = new ProjectReferenceOwnerResolverV3({
      getOpenProjectContext: () => ({
        filePath: projectFilePath,
        project: { id: "project-1" } as never,
        version: currentProjectVersion
      }),
      assertCurrentVersion: async (version) => {
        if (version !== currentProjectVersion) throw new Error("The project version changed.");
      }
    });
    const controller = new ReferenceBrowserController({
      tempDirectory: tempDir,
      fixtures: new Map([["synthetic-reference", "<!doctype html>"]]),
      projectOwnerResolver,
      getContext: () => ({
        projectFilePath,
        projectVersion: currentProjectVersion,
        requestId: "test-request"
      }),
      getScaleFactor: () => 1,
      loadNativeAddon: () => ({
        runtimeVersion: () => "fixture-runtime",
        WebView2Host: class {
          constructor() { return host; }
        } as unknown as new (handle: Buffer, profile: string) => FakeHost
      })
    });
    const first = makeWindow(1);
    const second = makeWindow(2);
    projectOwnerResolver.associate(first.window, {
      filePath: projectFilePath,
      project: { id: "project-1" } as never,
      version: currentProjectVersion
    });
    registerReferenceBrowserIpc({
      ipcMain,
      controller,
      requireTrustedWindow: (event) => {
        for (const candidate of [first, second]) {
          if (isTrustedAppWindow(event, candidate.window)) return candidate.window;
        }
        throw new Error("This operation is only available to the Demo Creator window.");
      }
    });

    // Project-owned browser opens and captures cleanly.
    const owner = await invoke(handlers, referenceBrowserChannels.projectOwner, first.event) as {
      projectVersion: string;
      ownerGeneration: number;
    };
    const opened = await invoke(handlers, referenceBrowserChannels.openOwned, first.event, {
      kind: "project",
      expectedOwnerVersion: owner.projectVersion,
      expectedOwnerGeneration: owner.ownerGeneration
    }) as { kind: string; browserId: string; ownerGeneration: number; overlayEpoch: number };
    assert.equal(opened.kind, "ready");
    await invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
      x: 0, y: 0, width: 10, height: 10, sequence: 1, overlayEpoch: opened.overlayEpoch
    });

    // Malformed requests fail validation at the IPC boundary.
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, first.event, null),
      /overlay capture request is invalid/
    );
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, first.event, {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch,
        extra: true
      }),
      /overlay capture request is invalid/
    );
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, first.event, {
        browserId: "not-a-uuid",
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch
      }),
      /browser ID is invalid/
    );

    // Unrelated window is rejected.
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, second.event, {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch
      }),
      /not available to this window/
    );

    // Stale ownerGeneration and stale overlayEpoch are rejected.
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, first.event, {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration + 1,
        expectedOverlayEpoch: opened.overlayEpoch
      }),
      /stale/
    );
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, first.event, {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch + 1
      }),
      /stale/
    );

    // Valid request returns the narrow snapshot payload.
    const snapshot = await invoke(
      handlers,
      referenceBrowserChannels.captureOverlaySnapshot,
      first.event,
      {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch
      }
    ) as Record<string, unknown>;
    assert.deepEqual(Object.keys(snapshot).sort(), [
      "browserId",
      "kind",
      "navigationGeneration",
      "overlayEpoch",
      "ownerGeneration",
      "pixelHeight",
      "pixelWidth",
      "png"
    ]);
    assert.equal(snapshot.kind, "overlay-snapshot");
    assert.equal(snapshot.browserId, opened.browserId);
    assert.equal(snapshot.ownerGeneration, opened.ownerGeneration);
    assert.equal(snapshot.overlayEpoch, opened.overlayEpoch);
    assert.equal(snapshot.pixelWidth, 10);
    assert.equal(snapshot.pixelHeight, 10);
    assert.ok(snapshot.png instanceof Uint8Array && snapshot.png.byteLength > 0);

    // Hidden for overlay rejects capture.
    await invoke(
      handlers,
      referenceBrowserChannels.hideForOverlay,
      first.event,
      opened.browserId,
      opened.overlayEpoch
    );
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, first.event, {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch + 1
      }),
      /Show the browser before capturing/
    );
    await invoke(
      handlers,
      referenceBrowserChannels.releaseOverlay,
      first.event,
      opened.browserId,
      opened.overlayEpoch + 1
    );
    await invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
      x: 0, y: 0, width: 10, height: 10, sequence: 2, overlayEpoch: opened.overlayEpoch + 2
    });

    // Owner replacement invalidates capture.
    currentProjectVersion = createHash("sha256").update("v2").digest("hex");
    projectOwnerResolver.associate(first.window, {
      filePath: projectFilePath,
      project: { id: "project-2" } as never,
      version: currentProjectVersion
    });
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, first.event, {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch + 2
      }),
      /owner changed|not available/
    );
    await controller.close(first.window, opened.browserId);
  } finally {
    await fixtureDir.cleanup();
  }
});

test("overlay snapshot IPC captures Pack-owned browser without enabling captureLocal", async () => {
  const { crc32 } = await import("node:zlib");
  const { mkdir } = await import("node:fs/promises");
  const { makeTestDirectory } = await import("./helpers.js");
  const { PackCreatorBrowserOwnerRegistry } = await import("../src/main/pack-creator-owner.js");
  function makePng(width: number, height: number): Uint8Array {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const chunk = (type: string, data: Buffer) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length, 0);
      const kind = Buffer.from(type, "ascii");
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(Buffer.concat([kind, data])) >>> 0, 0);
      return Buffer.concat([length, kind, data, crc]);
    };
    return new Uint8Array(Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])),
      chunk("IEND", Buffer.alloc(0))
    ]));
  }

  const fixtureDir = await makeTestDirectory();
  try {
    const tempDir = path.join(fixtureDir.path, "temp");
    await mkdir(tempDir, { recursive: true });
    const handlers = new Map<string, Handler>();
    const ipcMain = {
      handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
      removeHandler: () => undefined
    };
    const host = new FakeHost() as FakeHost & {
      loadReferenceBlank?: () => Promise<void>;
      onNavigationCompleted?: () => void;
    };
    host.loadReferenceBlank = async () => {};
    host.onNavigationCompleted = () => {};
    const validPng = makePng(10, 10);
    host.captureLocal = async () => new Uint8Array(validPng);
    const packOwners = new PackCreatorBrowserOwnerRegistry();
    const first = makeWindow(1);
    const binding = packOwners.bindLibrary(first.window);
    const controller = new ReferenceBrowserController({
      tempDirectory: tempDir,
      fixtures: new Map([["synthetic-reference", "<!doctype html>"]]),
      packOwners,
      getScaleFactor: () => 1,
      loadNativeAddon: () => ({
        runtimeVersion: () => "fixture-runtime",
        WebView2Host: class {
          constructor() { return host; }
        } as unknown as new (handle: Buffer, profile: string) => FakeHost
      })
    });
    registerReferenceBrowserIpc({
      ipcMain,
      controller,
      requireTrustedWindow: (event) => {
        if (isTrustedAppWindow(event, first.window)) return first.window;
        throw new Error("This operation is only available to the Demo Creator window.");
      }
    });

    const opened = await invoke(handlers, referenceBrowserChannels.openOwned, first.event, {
      kind: "pack-library",
      expectedRevision: 0,
      expectedOwnerGeneration: binding.ownerGeneration
    }) as { kind: string; browserId: string; ownerGeneration: number; overlayEpoch: number };
    assert.equal(opened.kind, "ready");
    await invoke(handlers, referenceBrowserChannels.layout, first.event, opened.browserId, {
      x: 0, y: 0, width: 10, height: 10, sequence: 1, overlayEpoch: opened.overlayEpoch
    });

    // Existing captureLocal policy still rejects Pack screenshots.
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureLocal, first.event, opened.browserId),
      /Pack browser screenshots are not available/
    );

    // Dedicated overlay snapshot path succeeds for the active Pack-owned browser.
    const snapshot = await invoke(
      handlers,
      referenceBrowserChannels.captureOverlaySnapshot,
      first.event,
      {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch
      }
    ) as Record<string, unknown>;
    assert.deepEqual(Object.keys(snapshot).sort(), [
      "browserId",
      "kind",
      "navigationGeneration",
      "overlayEpoch",
      "ownerGeneration",
      "pixelHeight",
      "pixelWidth",
      "png"
    ]);
    assert.equal(snapshot.kind, "overlay-snapshot");
    assert.equal(snapshot.browserId, opened.browserId);
    assert.equal(snapshot.ownerGeneration, opened.ownerGeneration);
    assert.equal(snapshot.pixelWidth, 10);
    assert.equal(snapshot.pixelHeight, 10);

    // Clearing Pack ownership invalidates overlay capture.
    packOwners.clear(first.window);
    await assert.rejects(
      invoke(handlers, referenceBrowserChannels.captureOverlaySnapshot, first.event, {
        browserId: opened.browserId,
        expectedOwnerGeneration: opened.ownerGeneration,
        expectedOverlayEpoch: opened.overlayEpoch
      }),
      /owner changed|not available/
    );
    await controller.close(first.window, opened.browserId);
  } finally {
    await fixtureDir.cleanup();
  }
});
