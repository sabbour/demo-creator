import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ReferenceBrowserApi,
  ReferenceBrowserCapture,
  ReferenceBrowserReadyState,
  ReferenceBrowserState
} from "../src/shared/reference-browser.js";

const { readFileSync } = require("node:fs") as typeof import("node:fs");
const { runInNewContext } = require("node:vm") as typeof import("node:vm");
const rendererHarnessSource = readFileSync(
  require.resolve("./native/reference-browser-renderer-harness.cjs"),
  "utf8"
).replace(/\r\n/g, "\n");

Object.defineProperty(globalThis, "matchMedia", {
  configurable: true,
  value: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {}
  })
});

const renderer = require("../src/renderer/reference-browser.ts") as
  typeof import("../src/renderer/reference-browser.js");

function readyState(
  overrides: Partial<ReferenceBrowserReadyState> = {}
): ReferenceBrowserReadyState {
  return {
    kind: "ready",
    protocolVersion: 2,
    browserId: "browser-1",
    ownerGeneration: 3,
    navigationGeneration: 4,
    visible: true,
    supplyState: "unreviewed",
    maySend: false,
    controlState: "agent",
    controlEpoch: 5,
    driverKind: "synthetic-fixture",
    taskBound: true,
    overlayHidden: false,
    overlayEpoch: 6,
    ...overrides
  };
}

function stoppedState(): ReferenceBrowserState {
  return {
    kind: "stopped",
    protocolVersion: 2,
    browserId: "browser-1",
    ownerGeneration: 3,
    navigationGeneration: 4,
    visible: false,
    supplyState: "unreviewed",
    maySend: false,
    controlState: "stopped",
    controlEpoch: 5,
    driverKind: "none",
    taskBound: false,
    overlayHidden: true,
    overlayEpoch: 6,
    reason: "cancelled"
  };
}

function mockApi(overrides: Partial<ReferenceBrowserApi>): ReferenceBrowserApi {
  return overrides as ReferenceBrowserApi;
}

function extractHarnessFunction(name: string, nextName: string): string {
  const start = rendererHarnessSource.indexOf(`  async function ${name}(`);
  const end = rendererHarnessSource.indexOf(`\n\n  async function ${nextName}`, start);
  assert.ok(start >= 0 && end > start);
  return rendererHarnessSource.slice(start, end).trim();
}

function createHarnessWaiter(
  deadlineMs: number,
  setTimer: (callback: () => void, delay: number) => ReturnType<typeof setTimeout> = setTimeout,
  clearTimer: (timer: ReturnType<typeof setTimeout>) => void = clearTimeout
): (check: () => unknown, failureMessage: string) => Promise<unknown> {
  const declaration = extractHarnessFunction("waitForSelfTest", "readOpenFailureStatus");
  return new Function(
    "selfTestStepDeadlineMs",
    "setTimeout",
    "clearTimeout",
    "closing",
    "selfTest",
    `${declaration}; return waitForSelfTest;`
  )(
    deadlineMs,
    setTimer,
    clearTimer,
    false,
    { closeHarnessControlRequested: false }
  ) as (check: () => unknown, failureMessage: string) => Promise<unknown>;
}

function createHarnessStatusReader(
  window: unknown,
  deadlineMs: number
): () => Promise<Record<string, unknown>> {
  const waitDeclaration = extractHarnessFunction("waitForSelfTest", "readOpenFailureStatus");
  const statusDeclaration = extractHarnessFunction("readOpenFailureStatus", "activateRendererControl");
  return new Function(
    "selfTestStepDeadlineMs",
    "setTimeout",
    "clearTimeout",
    "closing",
    "selfTest",
    "window",
    `${waitDeclaration}; ${statusDeclaration}; return readOpenFailureStatus;`
  )(
    deadlineMs,
    setTimeout,
    clearTimeout,
    false,
    { closeHarnessControlRequested: false },
    window
  ) as () => Promise<Record<string, unknown>>;
}

function pngHeader(width: number, height: number): Uint8Array {
  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const header = new DataView(png.buffer);
  header.setUint32(8, 13, false);
  png.set([0x49, 0x48, 0x44, 0x52], 12);
  header.setUint32(16, width, false);
  header.setUint32(20, height, false);
  return png;
}

test("renderer accepts only current protocol-v2 state and ignores stale epochs", () => {
  const current = readyState();
  assert.equal(renderer.isAcceptedReferenceBrowserState(current, "browser-1", 3), true);
  assert.equal(renderer.isAcceptedReferenceBrowserState(
    { ...current, protocolVersion: 1 },
    "browser-1",
    3
  ), false);
  assert.equal(renderer.isAcceptedReferenceBrowserState(current, "browser-2", 3), false);
  assert.equal(renderer.isAcceptedReferenceBrowserState(current, "browser-1", 4), false);
  assert.equal(renderer.isAcceptedReferenceBrowserState(
    readyState({ overlayEpoch: 5 }),
    "browser-1",
    3,
    current
  ), false);
  assert.equal(renderer.isAcceptedReferenceBrowserState(
    readyState({ navigationGeneration: 3 }),
    "browser-1",
    3,
    current
  ), false);
  assert.equal(renderer.isAcceptedReferenceBrowserState(
    { ...current, kind: "stopped", visible: true } as unknown as ReferenceBrowserState,
    "browser-1",
    3
  ), false);
  assert.equal(renderer.isAcceptedReferenceBrowserState(stoppedState(), "browser-1", 3), true);
  assert.equal(renderer.isAcceptedReferenceBrowserState(current, "browser-1", 3, stoppedState()), false);
});

test("handoff controls need a connected, task-bound synthetic fixture driver", () => {
  assert.deepEqual(renderer.getReferenceBrowserControlActions(readyState()), {
    takeOver: true,
    giveControlBack: false
  });
  assert.deepEqual(renderer.getReferenceBrowserControlActions(
    readyState({ controlState: "taking-over" })
  ), { takeOver: false, giveControlBack: false });
  assert.deepEqual(renderer.getReferenceBrowserControlActions(readyState(), true), {
    takeOver: false,
    giveControlBack: false
  });
  assert.deepEqual(renderer.getReferenceBrowserControlActions(
    readyState({ overlayHidden: true })
  ), { takeOver: false, giveControlBack: false });
  assert.deepEqual(renderer.getReferenceBrowserControlActions(
    readyState({ visible: false })
  ), { takeOver: false, giveControlBack: false });
  assert.deepEqual(renderer.getReferenceBrowserControlActions(
    readyState({ controlState: "manual" })
  ), { takeOver: false, giveControlBack: true });
  assert.deepEqual(renderer.getReferenceBrowserControlActions(
    readyState({ driverKind: "none", taskBound: false, controlState: "manual" })
  ), { takeOver: false, giveControlBack: false });
  assert.equal(
    renderer.getReferenceBrowserControlLabel(readyState()),
    "Playwright fixture driver is connected."
  );
  assert.equal(
    renderer.getReferenceBrowserControlLabel(
      readyState({ driverKind: "none", taskBound: false, controlState: "manual" })
    ),
    "Manual control. No agent task is connected."
  );
  assert.equal(
    renderer.getReferenceBrowserControlLabel(
      readyState({ driverKind: "none", taskBound: false })
    ),
    "No connected synthetic fixture driver."
  );
});

test("overlay appears only after hide acknowledgement", async () => {
  const calls: string[] = [];
  const state = readyState();
  const api = mockApi({
    hideForOverlay: async (browserId, epoch) => {
      calls.push(`hide:${browserId}:${epoch}`);
      return readyState({ overlayHidden: true, overlayEpoch: epoch + 1 });
    }
  });

  await renderer.hideOverlayAfterAcknowledgement(api, state, () => calls.push("show-overlay"));
  assert.deepEqual(calls, ["hide:browser-1:6", "show-overlay"]);

  const rejected = mockApi({
    hideForOverlay: async () => readyState({ overlayHidden: true, overlayEpoch: state.overlayEpoch })
  });
  await assert.rejects(
    renderer.hideOverlayAfterAcknowledgement(rejected, state, () => calls.push("unsafe-show")),
    /not acknowledged/
  );
  assert.equal(calls.includes("unsafe-show"), false);

  const alreadyHidden = mockApi({
    hideForOverlay: async () => {
      calls.push("duplicate-hide");
      return readyState({ overlayHidden: true, overlayEpoch: state.overlayEpoch + 1 });
    }
  });
  await assert.rejects(
    renderer.hideOverlayAfterAcknowledgement(
      alreadyHidden,
      readyState({ overlayHidden: true }),
      () => undefined
    ),
    /already hidden/
  );
  assert.equal(calls.includes("duplicate-hide"), false);
});

test("overlay release hides the overlay before a fresh matching-epoch layout", async () => {
  const calls: string[] = [];
  const state = readyState({ overlayHidden: true });
  const api = mockApi({
    releaseOverlay: async (browserId, epoch) => {
      calls.push(`release:${browserId}:${epoch}`);
      return readyState({ overlayHidden: false, overlayEpoch: epoch + 1 });
    }
  });

  await renderer.releaseOverlayBeforeLayout(
    api,
    state,
    () => {
      calls.push("hide-overlay");
      return true;
    },
    async (epoch) => {
      calls.push(`layout:${epoch}`);
    }
  );
  assert.deepEqual(calls, [
    "release:browser-1:6",
    "hide-overlay",
    "layout:7"
  ]);

  const failed = mockApi({
    releaseOverlay: async () => readyState({ overlayHidden: true, overlayEpoch: state.overlayEpoch })
  });
  await assert.rejects(
    renderer.releaseOverlayBeforeLayout(failed, state, () => true, async () => {
      calls.push("stale-layout");
    }),
    /not acknowledged/
  );
  assert.equal(calls.includes("stale-layout"), false);
});

test("capture validation rejects stale, hidden, disposed, oversized, or send-enabled image data", () => {
  const state = readyState();
  const capture: ReferenceBrowserCapture = {
    kind: "local-only",
    captureId: "capture-1",
    browserId: state.browserId,
    png: pngHeader(1, 1),
    pixelWidth: 1,
    pixelHeight: 1,
    capturedAt: "2026-11-06T08:00:00.000Z",
    sha256: "a".repeat(64),
    ownerGeneration: state.ownerGeneration,
    navigationGeneration: state.navigationGeneration,
    supplyState: "unreviewed",
    maySend: false
  };
  assert.equal(renderer.isCurrentLocalCapture(capture, state), true);
  assert.equal(renderer.isCurrentLocalCapture(capture, readyState({ navigationGeneration: 5 })), false);
  assert.equal(renderer.isCurrentLocalCapture(capture, readyState({ visible: false })), false);
  assert.equal(renderer.isCurrentLocalCapture(capture, readyState({ overlayHidden: true })), false);
  assert.equal(renderer.isCurrentLocalCapture(capture, state, false), false);
  assert.equal(renderer.isCurrentLocalCapture(
    capture,
    readyState({ controlState: "taking-over" })
  ), false);
  assert.equal(renderer.isCurrentLocalCapture(
    { ...capture, ownerGeneration: state.ownerGeneration + 1 },
    state
  ), false);
  assert.equal(renderer.isCurrentLocalCapture(
    { ...capture, png: pngHeader(2, 1) },
    state
  ), false);
  assert.equal(renderer.isCurrentLocalCapture(
    { ...capture, capturedAt: "2".repeat(65) },
    state
  ), false);
  assert.equal(renderer.isCurrentLocalCapture(
    { ...capture, maySend: true } as unknown as ReferenceBrowserCapture,
    state
  ), false);
  assert.equal(renderer.isCurrentLocalCapture(
    { ...capture, png: new Uint8Array(8 * 1024 * 1024 + 1) },
    state
  ), false);
});

test("close and cancel report cleanup-pending and failed results without retrying", async () => {
  const calls: string[] = [];
  const api = mockApi({
    close: async (browserId) => {
      calls.push(`close:${browserId}`);
      return { kind: "cleanup-pending" };
    },
    cancel: async (browserId) => {
      calls.push(`cancel:${browserId}`);
      throw new Error("cancel failed");
    }
  });

  assert.deepEqual(
    await renderer.closeReferenceBrowser(api, "browser-1", "close"),
    { kind: "cleanup-pending" }
  );
  assert.equal(await renderer.closeReferenceBrowser(api, "browser-1", "cancel"), null);
  assert.deepEqual(calls, ["close:browser-1", "cancel:browser-1"]);

  assert.deepEqual(
    await renderer.closeReferenceBrowser(mockApi({
      cancel: async () => ({ kind: "closed" })
    }), "browser-1", "cancel"),
    { kind: "closed" }
  );
});

test("capture object URLs are released when the image is replaced or cleared", () => {
  const revoked: string[] = [];
  renderer.revokeCaptureObjectUrl("blob:old-capture", (url) => revoked.push(url));
  renderer.revokeCaptureObjectUrl(null, (url) => revoked.push(url));
  assert.deepEqual(revoked, ["blob:old-capture"]);
});

test("renderer harness times out a stalled self-test predicate and clears its timer", async () => {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let clearedTimers = 0;
  const trackedSetTimeout = (callback: () => void, delay: number) => {
    let timer: ReturnType<typeof setTimeout>;
    timer = setTimeout(() => {
      timers.delete(timer);
      callback();
    }, delay);
    timers.add(timer);
    return timer;
  };
  const trackedClearTimeout = (timer: ReturnType<typeof setTimeout>) => {
    clearedTimers++;
    timers.delete(timer);
    clearTimeout(timer);
  };
  const waitForSelfTest = createHarnessWaiter(20, trackedSetTimeout, trackedClearTimeout);
  const startedAt = Date.now();
  await assert.rejects(
    waitForSelfTest(() => new Promise<never>(() => undefined), "stalled predicate"),
    /stalled predicate/
  );
  assert.ok(Date.now() - startedAt < 500);
  assert.equal(clearedTimers, 1);
  assert.equal(timers.size, 0);
});

test("renderer control sends Space only for a visible, enabled, focused button", async () => {
  let activeElement: unknown;
  let buttonPresent = true;
  let visibilityState = "hidden";
  const rendererStatus = { textContent: "Fixture bridge status" };
  class FixtureButton {
    disabled = false;
    focus() {
      activeElement = this;
    }
  }
  const button = new FixtureButton();
  const document = {
    get visibilityState() {
      return visibilityState;
    },
    get activeElement() {
      return activeElement;
    },
    getElementById(id: string) {
      if (id === "browser-control-status") return rendererStatus;
      return buttonPresent && id === "open-browser" ? button : null;
    }
  };
  const inputEvents: unknown[] = [];
  const fakeWindow = {
    isDestroyed: () => false,
    show() {},
    focus() {},
    webContents: {
      focus() {},
      executeJavaScript(expression: string) {
        const result = runInNewContext(expression, {
          document,
          HTMLButtonElement: FixtureButton
        });
        return Promise.resolve(JSON.parse(JSON.stringify(result)));
      },
      sendInputEvent(event: unknown) {
        inputEvents.push(event);
      }
    }
  };
  const selfTest = { closeHarnessControlRequested: false, controlsActivated: [] as string[] };
  const declaration = extractHarnessFunction("activateRendererControl", "waitForState");
  const activateRendererControl = new Function(
    "window",
    "selfTest",
    "waitForSelfTest",
    `${declaration}; return activateRendererControl;`
  )(fakeWindow, selfTest, createHarnessWaiter(30)) as (buttonId: string) => Promise<void>;
  let focusDiagnostic: unknown;

  assert.equal(button.disabled, false);
  await assert.rejects(
    activateRendererControl("open-browser"),
    (error: unknown) => {
      focusDiagnostic = (error as { selfTestDiagnostic?: unknown }).selfTestDiagnostic;
      return error instanceof Error && /not ready for keyboard activation/.test(error.message);
    }
  );
  const hiddenDiagnostic = focusDiagnostic as {
    lastCheckStatus: string;
    lastCompletedCheck: Record<string, unknown> | null;
  };
  assert.ok(["false", "hung"].includes(hiddenDiagnostic.lastCheckStatus));
  assert.deepEqual(hiddenDiagnostic.lastCompletedCheck, {
    ready: false,
    reason: "visibilitystate",
    visibilityState: "hidden",
    rendererStatus: "Fixture bridge status"
  });
  assert.deepEqual(inputEvents, []);
  assert.deepEqual(selfTest.controlsActivated, []);

  buttonPresent = false;
  await assert.rejects(
    activateRendererControl("open-browser"),
    (error: unknown) => {
      focusDiagnostic = (error as { selfTestDiagnostic?: unknown }).selfTestDiagnostic;
      return error instanceof Error && /not ready for keyboard activation/.test(error.message);
    }
  );
  const missingDiagnostic = focusDiagnostic as {
    lastCheckStatus: string;
    lastCompletedCheck: Record<string, unknown> | null;
  };
  assert.ok(["false", "hung"].includes(missingDiagnostic.lastCheckStatus));
  assert.deepEqual(missingDiagnostic.lastCompletedCheck, {
    ready: false,
    reason: "missing",
    rendererStatus: "Fixture bridge status"
  });
  assert.deepEqual(inputEvents, []);
  assert.deepEqual(selfTest.controlsActivated, []);

  buttonPresent = true;
  visibilityState = "visible";
  await activateRendererControl("open-browser");
  assert.equal(activeElement, button);
  assert.deepEqual(inputEvents, [
    { type: "keyDown", keyCode: "Space" },
    { type: "keyUp", keyCode: "Space" }
  ]);
  assert.deepEqual(selfTest.controlsActivated, ["open-browser"]);
});

test("renderer status diagnostic reads local state and bounds a stalled read", async () => {
  const operationStatus = { textContent: "Opening browser", hidden: false };
  const controlStatus = { textContent: "Fixture controls ready" };
  const openButton = { disabled: false };
  const appRoot = { getAttribute: (name: string) => name === "aria-busy" ? "true" : null };
  const document = {
    documentElement: { getAttribute: () => null },
    getElementById(id: string) {
      return ({
        app: appRoot,
        "browser-operation-status": operationStatus,
        "browser-control-status": controlStatus,
        "open-browser": openButton
      } as Record<string, unknown>)[id] ?? null;
    }
  };
  const reader = createHarnessStatusReader({
    isDestroyed: () => false,
    webContents: {
      executeJavaScript(expression: string) {
        const result = runInNewContext(expression, { document });
        return Promise.resolve(JSON.parse(JSON.stringify(result)));
      }
    }
  }, 30);

  assert.deepEqual(await reader(), {
    status: "available",
    operationStatusText: "Opening browser",
    operationStatusHidden: false,
    controlStatusText: "Fixture controls ready",
    rootAriaBusy: "true",
    openButtonDisabled: false
  });

  let readCount = 0;
  const stalledReader = createHarnessStatusReader({
    isDestroyed: () => false,
    webContents: {
      executeJavaScript() {
        readCount++;
        return new Promise<never>(() => undefined);
      }
    }
  }, 20);
  const startedAt = Date.now();
  const stalledResult = await stalledReader();
  assert.ok(Date.now() - startedAt < 500);
  assert.equal(readCount, 1);
  assert.deepEqual(stalledResult, {
    status: "unavailable",
    error: "The renderer status diagnostic did not complete.",
    waitDiagnostic: {
      lastCheckStatus: "hung",
      lastCompletedCheck: null
    }
  });
});

test("renderer harness sends an early window close request to cleanup", () => {
  const start = rendererHarnessSource.indexOf('    window.on("close", (event) => {');
  const bodyStart = rendererHarnessSource.indexOf("{", start) + 1;
  const end = rendererHarnessSource.indexOf("\n    });", bodyStart);
  assert.ok(start >= 0 && bodyStart > start && end > bodyStart);
  const body = rendererHarnessSource.slice(bodyStart, end);
  let finishCalls = 0;
  let closePrevented = false;
  const selfTest = { closeHarnessControlRequested: false, windowCloseStarted: false };
  const createHandler = new Function(
    "selfTest",
    "finish",
    `let closing = false; let phase = "renderer-ready"; return (event) => {${body}\n};`
  );
  const handler = createHandler(selfTest, () => { finishCalls++; }) as (
    event: { preventDefault(): void }
  ) => void;
  handler({ preventDefault: () => { closePrevented = true; } });
  assert.equal(closePrevented, true);
  assert.equal(selfTest.windowCloseStarted, true);
  assert.equal(finishCalls, 1);
});
test("renderer harness finish awaits cleanup of a session on a destroyed window", async () => {
  const start = rendererHarnessSource.indexOf("  async function finish() {");
  const end = rendererHarnessSource.indexOf("\n}\n\nfunction isPngViewport", start);
  assert.ok(start >= 0 && end > start);
  const declaration = rendererHarnessSource.slice(start, end);
  type CloseResult = { kind: string };
  const run = async (options: {
    invalidate?: Promise<CloseResult> | null;
    pending?: string[];
    retry?: Promise<CloseResult>;
    lastCloseResult?: CloseResult;
    remainingProfiles?: string[];
  }) => {
    const events: string[] = [];
    const output: Record<string, unknown>[] = [];
    const destroyMode = options.remainingProfiles !== undefined;
    const selfTest: Record<string, unknown> = destroyMode
      ? { phase: "window-destroyed", sessionActiveAtDestroy: true }
      : {
          phase: "complete",
          windowCloseStarted: true,
          closeHarnessControlRequested: true,
          savedReferenceBrowser: { status: "passed" }
        };
    const window = { isDestroyed: () => true };
    const controller = {
      listPendingCleanup: (owner: unknown) => {
        assert.equal(owner, window);
        return options.pending ?? [];
      },
      invalidate: (owner: unknown) => {
        assert.equal(owner, window);
        return options.invalidate ?? null;
      },
      retryCleanup: (owner: unknown, browserId: string) => {
        assert.equal(owner, window);
        events.push(`retry:${browserId}`);
        return options.retry!;
      }
    };
    const finish = new Function(
      "selfTest", "controller", "window", "lastCloseResult", "app", "writeJson", "process",
      "getFailureDiagnostics", "addFailureDiagnostics", "disposeStateObserver", "disposeIpc",
      "startedAt", "windowDestroyMode", "createdProfiles", "fs", "nativeCloseTrace",
      `let exitCode = 0; let taskActive = true; let loopbackDebugOperations = 0;
       let externalRequestCount = 0; let localFixtureRequestCount = 0; let fakeTransport;
       let savedReferenceController; let savedPageFixture; let savedProjectDirectory;
       let harnessDirectory;
       ${declaration}; return finish;`
    )(
      selfTest, controller, window, options.lastCloseResult,
      { exit: (code: number) => { events.push(`exit:${code}`); } },
      (_stream: unknown, value: Record<string, unknown>) => {
        events.push("write");
        output.push(value);
      },
      { stdout: {} },
      () => ({ rendererConsoleErrors: [], windowState: null }),
      () => undefined,
      () => undefined,
      () => undefined,
      Date.now(),
      destroyMode,
      destroyMode ? ["profile-1"] : [],
      { existsSync: (profile: string) => options.remainingProfiles?.includes(profile) ?? false },
      {}
    ) as () => Promise<void>;
    const done = finish();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return { done, events, output, selfTest };
  };
  const deferred = () => {
    let resolve!: (value: CloseResult) => void;
    const promise = new Promise<CloseResult>((settle) => { resolve = settle; });
    return { promise, resolve };
  };

  const open = deferred();
  const openRun = await run({ invalidate: open.promise });
  assert.deepEqual(openRun.events, []);
  open.resolve({ kind: "closed" });
  await openRun.done;
  assert.deepEqual(openRun.events, ["write", "exit:0"]);
  assert.equal(openRun.output[0]?.status, "harness-closed");
  assert.equal(openRun.selfTest.status, "passed");

  const failed = deferred();
  const failedRun = await run({ invalidate: failed.promise, lastCloseResult: { kind: "closed" } });
  assert.deepEqual(failedRun.events, []);
  failed.resolve({ kind: "cleanup-pending" });
  await failedRun.done;
  assert.deepEqual(failedRun.events, ["write", "exit:3"]);
  assert.equal(failedRun.output[0]?.status, "cleanup-pending");
  assert.equal(failedRun.selfTest.status, "failed");

  const closing = deferred();
  const closingRun = await run({ pending: ["browser-1"], retry: closing.promise });
  assert.deepEqual(closingRun.events, ["retry:browser-1"]);
  closing.resolve({ kind: "closed" });
  await closingRun.done;
  assert.deepEqual(closingRun.events, ["retry:browser-1", "write", "exit:0"]);

  const idleRun = await run({});
  await idleRun.done;
  assert.deepEqual(idleRun.events, ["write", "exit:0"]);
  assert.equal(idleRun.output[0]?.closeResult, "closed");

  const destroyed = deferred();
  const destroyedRun = await run({ invalidate: destroyed.promise, remainingProfiles: [] });
  assert.deepEqual(destroyedRun.events, []);
  destroyed.resolve({ kind: "closed" });
  await destroyedRun.done;
  assert.deepEqual(destroyedRun.events, ["write", "exit:0"]);
  assert.equal(destroyedRun.selfTest.status, "passed");
  assert.equal(destroyedRun.selfTest.profilesRemaining, 0);

  const leftover = deferred();
  const leftoverRun = await run({ invalidate: leftover.promise, remainingProfiles: ["profile-1"] });
  leftover.resolve({ kind: "closed" });
  await leftoverRun.done;
  assert.deepEqual(leftoverRun.events, ["write", "exit:1"]);
  assert.equal(leftoverRun.selfTest.status, "failed");
  assert.equal(leftoverRun.selfTest.profilesRemaining, 1);
});
