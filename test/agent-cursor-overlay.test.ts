import assert from "node:assert/strict";
import test from "node:test";
import {
  agentCursorIdleMs,
  agentCursorMotion,
  agentCursorOverlayPoint,
  agentCursorWindowPoint,
  isAgentCursorIncludedInCapture,
  isAgentCursorVisible,
} from "../src/shared/agent-cursor.js";
import { AgentCursorOverlay } from "../src/main/agent-cursor-overlay.js";

function fakeOverlayWindows() {
  const calls: string[] = [];
  const scripts: string[] = [];
  const overlay = {
    setBackgroundColor: () => undefined,
    setIgnoreMouseEvents: () => undefined,
    loadFile: async () => undefined,
    setParentWindow: (parent: unknown) => { calls.push(parent ? "parent" : "unparent"); },
    setBounds: (bounds: unknown) => { calls.push(`bounds ${JSON.stringify(bounds)}`); },
    showInactive: () => { calls.push("showInactive"); },
    moveTop: () => { calls.push("moveTop"); },
    hide: () => { calls.push("hide"); },
    isDestroyed: () => false,
    close: () => undefined,
    webContents: {
      on: () => undefined,
      isDestroyed: () => false,
      executeJavaScript: async (script: string) => { scripts.push(script); },
    },
  };
  const main = {
    isDestroyed: () => false,
    getContentBounds: () => ({ x: 100, y: 50, width: 1400, height: 900 }),
  };
  return { calls, scripts, overlay, main };
}

test("agent cursor overlay window covers the visible page and hides with it", async () => {
  const { calls, scripts, overlay, main } = fakeOverlayWindows();
  let bounds: { x: number; y: number; width: number; height: number; zoom: number } | null =
    { x: 240, y: 80, width: 720, height: 450, zoom: 0.5 };
  const cursor = new AgentCursorOverlay(main as never, {
    createWindow: () => overlay as never,
    getBounds: () => bounds,
  });
  cursor.show({ browserId: "b1", action: "click", point: { x: 200, y: 120 }, sequence: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    "parent",
    `bounds ${JSON.stringify({ x: 340, y: 130, width: 720, height: 450 })}`,
    "showInactive",
    "moveTop",
  ]);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0]!, /"show", \{"action":"click","point":\{"x":100,"y":60\}\}/u);

  // The browser pane is hidden, for example when another tab is active.
  calls.length = 0;
  bounds = null;
  cursor.sync("b1");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["hide"]);
  assert.match(scripts.at(-1)!, /"hide"/u);
});

test("agent cursor overlay stays hidden while the browser pane is not shown", async () => {
  const { calls, scripts, overlay, main } = fakeOverlayWindows();
  const cursor = new AgentCursorOverlay(main as never, {
    createWindow: () => overlay as never,
    getBounds: () => null,
  });
  cursor.show({ browserId: "b1", action: "click", point: { x: 10, y: 10 }, sequence: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  assert.deepEqual(scripts, []);
});

test("agent cursor converts page CSS coordinates through zoom and view offset", () => {
  const view = { x: 240, y: 80, width: 720, height: 450, zoom: 0.5 };
  assert.deepEqual(agentCursorWindowPoint({ x: 200, y: 120 }, view), {
    x: 340,
    y: 140,
  });
  assert.deepEqual(agentCursorOverlayPoint({ x: 200, y: 120 }, view), {
    x: 100,
    y: 60,
  });
});

test("agent cursor follows driving, takeover, turn end, and idle visibility rules", () => {
  const base = {
    agentDriving: true,
    userHasControl: false,
    turnEnded: false,
    lastActionAt: 1_000,
    now: 1_000 + agentCursorIdleMs,
  };
  assert.equal(isAgentCursorVisible(base), true);
  assert.equal(isAgentCursorVisible({ ...base, now: base.now + 1 }), false);
  assert.equal(isAgentCursorVisible({ ...base, agentDriving: false }), false);
  assert.equal(isAgentCursorVisible({ ...base, userHasControl: true }), false);
  assert.equal(isAgentCursorVisible({ ...base, turnEnded: true }), false);
});

test("agent cursor reduced motion removes glide and ripple", () => {
  assert.deepEqual(agentCursorMotion(false), { glideMs: 320, rippleMs: 360 });
  assert.deepEqual(agentCursorMotion(true), { glideMs: 0, rippleMs: 0 });
});

test("agent cursor stays outside every page capture path", () => {
  for (const capture of [
    "page-screenshot",
    "pack-evidence",
    "demo-capture",
    "video-capture",
  ] as const) {
    assert.equal(isAgentCursorIncludedInCapture(capture), false, capture);
  }
});
