import assert from "node:assert/strict";
import test from "node:test";
import type { ProbeOutput } from "@microsoft/mxc-sdk/v1";
import { MxcProcessIsolation } from "../src/main/mxc-process-isolation.js";
import { createPackPreviewMxcPolicyV1 } from "../src/main/pack-preview-mxc-policy.js";
import { getSandboxStatus, onSandboxStatus, reportSandboxStatus } from "../src/main/sandbox-status.js";

test("sandbox aggregation retains cleanup uncertainty while another runner is active", () => {
  const first = {}, second = {};
  reportSandboxStatus(first, "active");
  reportSandboxStatus(second, "cleanup-unconfirmed");
  assert.equal(getSandboxStatus(), "cleanup-unconfirmed");
  reportSandboxStatus(first, "idle");
  assert.equal(getSandboxStatus(), "cleanup-unconfirmed");
  reportSandboxStatus(second, "idle");
  assert.equal(getSandboxStatus(), "idle");
});

test("MXC lifecycle reports launch, confirmed active, cleanup failure, and confirmed recovery", async () => {
  const states: string[] = [];
  const unsubscribe = onSandboxStatus((status) => states.push(status));
  let cleanupFails = true;
  const runner = new MxcProcessIsolation({
    platform: "win32", nodeVersion: "24.21.0", runtimeAcceptance: "accepted",
    getRuntimePaths: () => ({ appRuntimePaths: ["C:\\app"], executablePath: "C:\\node\\node.exe",
      tempDirectory: "C:\\tmp", systemRoot: "C:\\Windows" }),
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    makeScratchDirectory: async () => "C:\\tmp\\mxc-test",
    removeScratchDirectory: async () => { if (cleanupFails) throw new Error("Busy scratch."); },
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => ({ tier: "base-container", warnings: [], probes: {} as ProbeOutput["probes"] }),
      spawn: async () => ({ id: 12, warnings: [], standardInput: null, standardOutput: null,
        standardError: null, kill: () => {}, dispose: () => {},
        wait: async () => ({ exitCode: 0, timedOut: false }) })
    })
  });
  try {
    const lease = await runner.launch("helper", new AbortController().signal);
    assert.equal(getSandboxStatus(), "active");
    await assert.rejects(() => lease.wait(), /cleanup/);
    assert.equal(getSandboxStatus(), "cleanup-unconfirmed");
    assert.equal(await lease.terminateAndWait(), false);
    assert.equal(getSandboxStatus(), "cleanup-unconfirmed");
    cleanupFails = false;
    const recovered = await runner.launch("helper", new AbortController().signal);
    await recovered.terminateAndWait();
    assert.equal(getSandboxStatus(), "idle");
    assert.equal(await recovered.terminateAndWait(), true);
    assert.equal(await lease.terminateAndWait(), true);
    assert.equal(getSandboxStatus(), "idle");
    assert.deepEqual(states.slice(0, 4), ["launching", "active", "cleaning", "cleanup-unconfirmed"]);
    assert.equal(states.at(-1), "idle");
  } finally { unsubscribe(); }
});
