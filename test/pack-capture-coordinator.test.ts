import assert from "node:assert/strict";
import test from "node:test";
import {
  isPackCaptureTimeoutError,
  PackCaptureCoordinator,
} from "../src/main/pack-capture-coordinator.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function abortRemovalCount(signal: AbortSignal): () => number {
  const original = signal.removeEventListener.bind(signal);
  let count = 0;
  Object.defineProperty(signal, "removeEventListener", {
    configurable: true,
    value: (...args: Parameters<typeof original>) => {
      count += 1;
      return original(...args);
    },
  });
  return () => count;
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
  const unwind = deferred<void>();
  const late = deferred<string>();
  let cleanupSignal: AbortSignal | undefined;
  const first = coordinator.run("pack:p1", {
    timeoutMs: 5,
    run: async (_signal, trackDrain) => {
      await unwind.promise;
      trackDrain(late.promise);
      return "finished after timeout";
    },
    cleanup: async (signal) => {
      cleanupSignal = signal;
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
  unwind.resolve();
  await tick();
  assert.equal(started, false);
  late.resolve("late");
  assert.equal(await replacement, "replacement");
  assert.equal(started, true);
  assert.equal(cleanupSignal?.aborted, true);
  assert.equal(isPackCaptureTimeoutError(cleanupSignal?.reason), true);
});

test("an already-aborted request never starts capture work", async () => {
  const coordinator = new PackCaptureCoordinator();
  const controller = new AbortController();
  controller.abort();
  let starts = 0;

  await assert.rejects(coordinator.run("pack:p1", {
    signal: controller.signal,
    timeoutMs: 1_000,
    run: async () => {
      starts += 1;
      return "started";
    },
  }), /stopped before it started/u);

  assert.equal(starts, 0);
  assert.equal(coordinator.isBusy("pack:p1"), false);
});

test("Stop clears waiters and waits for cleanup", async () => {
  const coordinator = new PackCaptureCoordinator();
  const operation = deferred<string>();
  const cleanup = deferred<void>();
  const waiterSignal = new AbortController().signal;
  const waiterRemovals = abortRemovalCount(waiterSignal);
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
    signal: waiterSignal,
    timeoutMs: 10_000,
    run: async () => "waiting",
  });
  await tick();

  const stop = coordinator.stop("pack:p1");
  await assert.rejects(first, /Pack capture stopped/u);
  await assert.rejects(waiting, /stopped while waiting/u);
  assert.equal(waiterRemovals(), 1);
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

test("Stop clears every tab scope belonging to the Pack", async () => {
  const coordinator = new PackCaptureCoordinator();
  const gates = [deferred<string>(), deferred<string>()];
  const stopped = [false, false];
  const jobs = ["one", "two"].map((tab, index) =>
    coordinator.run(`pack:p1:browser-tab:${tab}`, {
      timeoutMs: 10_000,
      run: async (signal) => {
        signal.addEventListener("abort", () => { stopped[index] = true; }, { once: true });
        return gates[index]!.promise;
      },
    }));
  await tick();
  const stop = coordinator.stop("pack:p1");
  await Promise.all(jobs.map((job) => assert.rejects(job, /Pack capture stopped/u)));
  gates.forEach((gate) => gate.resolve("late"));
  await stop;
  assert.deepEqual(stopped, [true, true]);
  assert.equal(coordinator.isBusy("pack:p1:browser-tab:one"), false);
  assert.equal(coordinator.isBusy("pack:p1:browser-tab:two"), false);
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

test("cleanup failure keeps the Pack blocked and reports the incomplete cleanup", async () => {
  const coordinator = new PackCaptureCoordinator();
  const active = deferred<void>();
  const waiterSignal = new AbortController().signal;
  const waiterRemovals = abortRemovalCount(waiterSignal);
  const first = coordinator.run("pack:p1", {
    timeoutMs: 1_000,
    run: async () => active.promise,
    cleanup: async () => {
      throw new Error("cleanup did not finish");
    },
  });
  const waiting = coordinator.run("pack:p1", {
    signal: waiterSignal,
    timeoutMs: 1_000,
    run: async () => "waiting",
  });
  active.resolve();
  await assert.rejects(first, /cleanup failed/u);
  await assert.rejects(waiting, /cleanup failed/u);
  assert.equal(waiterRemovals(), 1);
  assert.equal(coordinator.isBusy("pack:p1"), true);
  await assert.rejects(coordinator.run("pack:p1", {
    timeoutMs: 1_000,
    run: async () => "replacement",
  }), /cleanup failed/u);
});
