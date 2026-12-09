import assert from "node:assert/strict";
import test from "node:test";
import { PackCaptureCoordinator } from "../src/main/pack-capture-coordinator.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

test("limits one Pack to one active capture and two waiters across tabs", async () => {
  const coordinator = new PackCaptureCoordinator();
  const active = deferred<string>();
  const starts: string[] = [];
  const first = coordinator.run("pack:p1", {
    timeoutMs: 1_000,
    run: async () => {
      starts.push("tab-1");
      return active.promise;
    },
  });
  const second = coordinator.run("pack:p1", {
    timeoutMs: 1_000,
    run: async () => {
      starts.push("tab-2");
      return "second";
    },
  });
  const third = coordinator.run("pack:p1", {
    timeoutMs: 1_000,
    run: async () => {
      starts.push("tab-3");
      return "third";
    },
  });

  await assert.rejects(
    coordinator.run("pack:p1", {
      timeoutMs: 1_000,
      run: async () => "overflow",
    }),
    /one active capture and two waiting captures/u,
  );
  assert.deepEqual(starts, ["tab-1"]);

  active.resolve("first");
  assert.equal(await first, "first");
  assert.equal(await second, "second");
  assert.equal(await third, "third");
  assert.deepEqual(starts, ["tab-1", "tab-2", "tab-3"]);
});

test("timeout reports promptly but keeps the Pack blocked until late work drains", async () => {
  const coordinator = new PackCaptureCoordinator();
  const late = deferred<string>();
  const first = coordinator.run("pack:p1", {
    timeoutMs: 5,
    run: async (_signal, trackDrain) => {
      trackDrain(late.promise);
      return late.promise;
    },
  });

  await assert.rejects(first, /exceeded its 0.005-second limit/u);
  let started = false;
  const replacement = coordinator.run("pack:p1", {
    timeoutMs: 1_000,
    run: async () => {
      started = true;
      return "replacement";
    },
  });
  await tick();
  assert.equal(started, false);
  late.resolve("late");
  assert.equal(await replacement, "replacement");
  assert.equal(started, true);
});

test("Stop clears waiters and waits for cleanup", async () => {
  const coordinator = new PackCaptureCoordinator();
  const operation = deferred<string>();
  const cleanup = deferred<void>();
  let activeStopped = false;
  const first = coordinator.run("pack:p1", {
    timeoutMs: 10_000,
    run: async (signal) => {
      signal.addEventListener("abort", () => { activeStopped = true; }, { once: true });
      return operation.promise;
    },
    cleanup: async () => cleanup.promise,
  });
  const waiting = coordinator.run("pack:p1", {
    timeoutMs: 10_000,
    run: async () => "waiting",
  });
  await tick();

  const stop = coordinator.stop("pack:p1");
  await assert.rejects(first, /Pack capture stopped/u);
  await assert.rejects(waiting, /stopped while waiting/u);
  await tick();
  assert.equal(activeStopped, true);
  assert.equal(coordinator.isBusy("pack:p1"), true);
  operation.resolve("late");
  await tick();
  assert.equal(coordinator.isBusy("pack:p1"), true);
  cleanup.resolve();
  await stop;
  assert.equal(coordinator.isBusy("pack:p1"), false);
});

test("does not serialize another Pack", async () => {
  const coordinator = new PackCaptureCoordinator();
  const first = deferred<void>();
  let secondStarted = false;
  const one = coordinator.run("pack:p1", {
    timeoutMs: 1_000,
    run: async () => first.promise,
  });
  const two = coordinator.run("pack:p2", {
    timeoutMs: 1_000,
    run: async () => {
      secondStarted = true;
      return "second";
    },
  });
  assert.equal(await two, "second");
  assert.equal(secondStarted, true);
  first.resolve();
  await one;
});
