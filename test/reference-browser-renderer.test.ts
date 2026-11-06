import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ReferenceBrowserApi,
  ReferenceBrowserCapture,
  ReferenceBrowserReadyState,
  ReferenceBrowserState
} from "../src/shared/reference-browser.js";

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
