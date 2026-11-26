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
