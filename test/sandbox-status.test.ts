import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import type { ProbeOutput } from "@microsoft/mxc-sdk/v1";
import { MxcProcessIsolation } from "../src/main/mxc-process-isolation.js";
import { createPackPreviewMxcPolicyV1 } from "../src/main/pack-preview-mxc-policy.js";
import { getSandboxStatus, onSandboxStatus, reportSandboxStatus } from "../src/main/sandbox-status.js";

test("chat shows sandbox details for active status and hides the icon for idle", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  assert.doesNotMatch(source, /id="sandbox-status"/u);
  assert.match(source, /id="chat-sandbox-status"/u);
  assert.match(source, /"shield"/u);

  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter((item) =>
    ts.isFunctionDeclaration(item) && item.name &&
    ["sandboxStatusTooltip", "renderChatSandboxStatus"].includes(item.name.text));
  assert.equal(declarations.length, 2);
  const code = ts.transpileModule(declarations.map((item) => item.getText()).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const host = { hidden: true };
  const button = {};
  const updates: unknown[] = [];
  const context = {
    chatSandboxStatus: host,
    chatSandboxButton: button,
    updateFluentButton: (target: unknown, update: unknown) => {
      assert.equal(target, button);
      updates.push(update);
    },
  };
  const render = runInNewContext(`${code}; renderChatSandboxStatus`, context) as
    (status: "idle" | "active") => void;

  render("active");
  assert.equal(host.hidden, false);
  assert.deepEqual(JSON.parse(JSON.stringify(updates.at(-1))), {
    ariaLabel: "Pack builds and previews run in a sandbox (Windows isolated process). Status: running.",
    tooltip: "Pack builds and previews run in a sandbox (Windows isolated process). Status: running.",
  });
  render("idle");
  assert.equal(host.hidden, true);
  assert.equal(updates.length, 1);
});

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
    platform: "win32", nodeVersion: "24.21.0",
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
