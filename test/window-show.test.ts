import assert from "node:assert/strict";
import test from "node:test";
import { showInNormalState } from "../src/main/window-show.js";

test("a window that starts minimized opens in its normal state", () => {
  const calls: string[] = [];
  let minimized = false;
  const window = {
    show: () => { calls.push("show"); minimized = true; },
    isMinimized: () => minimized,
    restore: () => { calls.push("restore"); minimized = false; },
    focus: () => calls.push("focus"),
  };
  showInNormalState(window);
  assert.deepEqual(calls, ["show", "restore", "focus"]);
  assert.equal(minimized, false);
});

test("a window that starts normal is shown without a restore", () => {
  const calls: string[] = [];
  showInNormalState({
    show: () => calls.push("show"),
    isMinimized: () => false,
    restore: () => calls.push("restore"),
    focus: () => calls.push("focus"),
  });
  assert.deepEqual(calls, ["show", "focus"]);
});
