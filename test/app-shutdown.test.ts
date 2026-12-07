import assert from "node:assert/strict";
import test from "node:test";
import { runAppShutdown, runBoundedAppShutdown } from "../src/main/app-shutdown.js";

test("slow saves are not timed out before hung process cleanup is force-exited", async () => {
  let releaseSave!: (canClose: boolean) => void;
  let forceExits = 0;
  const save = new Promise<boolean>((resolve) => { releaseSave = resolve; });
  const shutdown = runAppShutdown({
    save: () => save,
    cleanup: () => new Promise<boolean>(() => undefined),
    quit: () => assert.fail("Hung cleanup must not quit normally."),
    cancel: () => assert.fail("A completed save must not cancel shutdown."),
    forceExit: () => { forceExits++; },
    timeoutMs: 10,
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(forceExits, 0, "The save must be allowed to outlive the cleanup timeout.");
  releaseSave(true);
  assert.equal(await shutdown, "forced");
  assert.equal(forceExits, 1);
});

test("save errors cancel shutdown without force-exit or process cleanup", async () => {
  let cancels = 0;
  let cleanups = 0;
  const errors: unknown[] = [];
  const result = await runAppShutdown({
    save: async () => { throw new Error("save failed"); },
    cleanup: async () => { cleanups++; return true; },
    quit: () => assert.fail("A failed save must not quit."),
    cancel: () => { cancels++; },
    forceExit: () => assert.fail("A failed save must not force-exit."),
    onSaveError: (error) => errors.push(error),
  });
  assert.equal(result, "cancelled");
  assert.equal(cancels, 1);
  assert.equal(cleanups, 0);
  assert.equal(errors.length, 1);
});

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
