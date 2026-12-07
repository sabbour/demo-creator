import assert from "node:assert/strict";
import test from "node:test";
import { runBoundedAppShutdown } from "../src/main/app-shutdown.js";

test("bounded app shutdown force-exits when cleanup hangs", async () => {
  let quits = 0;
  let forceExits = 0;
  const result = await runBoundedAppShutdown({
    cleanup: () => new Promise<boolean>(() => undefined),
    quit: () => { quits++; },
    forceExit: () => { forceExits++; },
    timeoutMs: 10,
  });
  assert.equal(result, "forced");
  assert.equal(quits, 0);
  assert.equal(forceExits, 1);
});

test("bounded app shutdown cancels when the user declines cleanup", async () => {
  let cancels = 0;
  const result = await runBoundedAppShutdown({
    cleanup: async () => false,
    quit: () => assert.fail("Cancelled cleanup must not use normal quit."),
    cancel: () => { cancels++; },
    forceExit: () => assert.fail("Cancelled cleanup must not force-exit."),
    timeoutMs: 100,
  });
  assert.equal(result, "cancelled");
  assert.equal(cancels, 1);
});

test("bounded app shutdown force-exits when cleanup rejects", async () => {
  let forceExits = 0;
  const errors: unknown[] = [];
  const result = await runBoundedAppShutdown({
    cleanup: async () => { throw new Error("cleanup failed"); },
    quit: () => assert.fail("Failed cleanup must not use normal quit."),
    forceExit: () => { forceExits++; },
    onCleanupError: (error) => errors.push(error),
  });
  assert.equal(result, "forced");
  assert.equal(forceExits, 1);
  assert.equal(errors.length, 1);
});

test("bounded app shutdown quits normally after cleanup", async () => {
  let quits = 0;
  const result = await runBoundedAppShutdown({
    cleanup: async () => true,
    quit: () => { quits++; },
    forceExit: () => assert.fail("Confirmed cleanup must not force-exit."),
  });
  assert.equal(result, "quit");
  assert.equal(quits, 1);
});
