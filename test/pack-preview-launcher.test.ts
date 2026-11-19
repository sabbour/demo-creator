import assert from "node:assert/strict";
import test from "node:test";
import { PackPreviewWebContentsViewLauncherV1 } from "../src/main/pack-preview-launcher.js";
import type { PackPreviewBindingV1 } from "../src/shared/pack-runtime.js";

const binding: PackPreviewBindingV1 = {
  workspaceId: "workspace-main",
  workspaceRevision: 1,
  requestId: "request-main",
  candidateId: "candidate-main",
  candidateRevision: 1,
  candidateHash: "a".repeat(64),
  buildHash: "b".repeat(64),
  epoch: 1,
};

function launcher() {
  let created = 0;
  const instance = new PackPreviewWebContentsViewLauncherV1({
    create: () => {
      created += 1;
      return {
        open: async () => {
          throw new Error("The view must not open before the framed request arrives.");
        },
      };
    },
  });
  return { instance, get created() { return created; } };
}

test("app-owned preview launcher uses an in-process framed pipe and confirms cleanup", async () => {
  const harness = launcher();
  const lease = await harness.instance.launch({
    binding,
    generation: 1,
    signal: new AbortController().signal,
  });

  assert.match(lease.identity, /^web-contents-view:/);
  assert.equal(lease.mode, "non-sandboxed");
  assert.equal(harness.created, 0);
  assert.equal(await lease.terminateAndWait(), true);
  assert.equal(await lease.terminateAndWait(), true);
  assert.equal(harness.created, 0);
});

test("aborting a live preview closes its in-process pipe", async () => {
  const harness = launcher();
  const controller = new AbortController();
  const lease = await harness.instance.launch({
    binding,
    generation: 1,
    signal: controller.signal,
  });

  controller.abort();
  assert.equal(await lease.terminateAndWait(), true);
  await assert.rejects(
    lease.pipe.write(Uint8Array.of(1), new AbortController().signal),
    /closed/i,
  );
  assert.equal(harness.created, 0);
});

