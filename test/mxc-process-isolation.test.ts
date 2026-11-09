import assert from "node:assert/strict";
import test from "node:test";
import type { ContainerRequest, ProbeOutput, SpawnOptions } from "@microsoft/mxc-sdk/v1";
import {
  createMxcProcessRequestV1,
  MxcProcessIsolation,
  MxcProcessIsolationError,
  quoteWindowsArgument,
  supportsMxcWindowsStdio,
  type MxcProcessPolicyV1,
  type MxcProcessRuntimePathsV1,
  type MxcSdkV1Port
} from "../src/main/mxc-process-isolation.js";
import { createPackPreviewMxcPolicyV1 } from "../src/main/pack-preview-mxc-policy.js";

const paths: MxcProcessRuntimePathsV1 = {
  appRuntimePaths: ["C:\\app"],
  executablePath: "C:\\node\\node.exe",
  tempDirectory: "C:\\app-data\\tmp",
  systemRoot: "C:\\Windows"
};
const scratchDirectory = "C:\\app-data\\tmp\\mxc-test-1";

test("MXC requests require explicit network, UI, filesystem, environment, and timeout policy", () => {
  const request = createMxcProcessRequestV1(
    '"C:\\node\\node.exe" helper.js',
    paths,
    scratchDirectory,
    createPackPreviewMxcPolicyV1({ runtimePaths: paths, scratchDirectory }, 5000)
  );

  assert.deepEqual(request.network, {
    egress: { default: "deny" },
    ingress: { default: "deny", hostLoopback: "deny" }
  });
  assert.deepEqual(request.filesystem, {
    readonlyPaths: ["C:\\app", "C:\\node\\node.exe"],
    readwritePaths: [scratchDirectory],
    deniedPaths: [],
    clearPolicyOnExit: true
  });
  assert.equal(request.inheritDefaultEnvironment, false);
  assert.equal(request.timeoutMs, 5000);
});

test("MXC request builder preserves an explicit use-case network policy", () => {
  const policy: MxcProcessPolicyV1 = {
    network: {
      egress: {
        default: "deny",
        allow: [{ to: [{ cidr: "203.0.113.8/32" }], ports: [{ protocol: "tcp", port: 443 }] }]
      },
      ingress: { default: "deny", hostLoopback: "allow" }
    },
    ui: { disable: false, clipboard: "none", allowInputInjection: false },
    filesystem: {
      readonlyPaths: [],
      readwritePaths: ["C:\\app-data\\browser-profile"],
      deniedPaths: []
    },
    environment: {
      SystemRoot: paths.systemRoot,
      TEMP: scratchDirectory,
      TMP: scratchDirectory,
      USERPROFILE: "C:\\app-data\\browser-profile"
    },
    timeoutMs: 120_000
  };
  const request = createMxcProcessRequestV1("browser-helper", paths, scratchDirectory, policy);

  assert.deepEqual(request.network, policy.network);
  assert.deepEqual(request.ui, policy.ui);
  assert.equal(request.timeoutMs, 120_000);
  assert.equal(request.inheritDefaultEnvironment, false);
  assert.equal(request.filesystem?.readwritePaths?.includes("C:\\app-data\\browser-profile"), true);
});

test("MXC request builder rejects incomplete network policy and conflicting filesystem paths", () => {
  const policy = createPackPreviewMxcPolicyV1({ runtimePaths: paths, scratchDirectory }, 5000);
  const noLoopbackPolicy = {
    ...policy,
    network: { egress: { default: "deny" }, ingress: { default: "deny" } }
  } as unknown as MxcProcessPolicyV1;
  assert.throws(
    () => createMxcProcessRequestV1("helper", paths, scratchDirectory, noLoopbackPolicy),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "invalid-policy"
  );

  const conflictingPolicy: MxcProcessPolicyV1 = {
    ...policy,
    filesystem: {
      ...policy.filesystem,
      readonlyPaths: [scratchDirectory]
    }
  };
  assert.throws(
    () => createMxcProcessRequestV1("helper", paths, scratchDirectory, conflictingPolicy),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "invalid-policy"
  );

  const broadWritePolicy: MxcProcessPolicyV1 = {
    ...policy,
    filesystem: {
      ...policy.filesystem,
      readwritePaths: ["C:\\"]
    }
  };
  assert.throws(
    () => createMxcProcessRequestV1("helper", paths, scratchDirectory, broadWritePolicy),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "invalid-policy"
  );
});

test("MXC Windows stdio support gate accepts only tested runtime lines", () => {
  assert.equal(supportsMxcWindowsStdio("v24.21.0"), true);
  assert.equal(supportsMxcWindowsStdio("24.20.9"), false);
  assert.equal(supportsMxcWindowsStdio("26.8.0"), true);
  assert.equal(supportsMxcWindowsStdio("26.7.9"), false);
  assert.equal(supportsMxcWindowsStdio("25.0.0"), false);
});

test("Windows command arguments preserve spaces, quotes, and trailing backslashes", () => {
  assert.equal(quoteWindowsArgument(""), '""');
  assert.equal(quoteWindowsArgument("C:\\Program Files\\node.exe"), '"C:\\Program Files\\node.exe"');
  assert.equal(quoteWindowsArgument('a"b'), '"a\\"b"');
  assert.equal(quoteWindowsArgument("C:\\path\\"), '"C:\\path\\\\"');
});

test("MXC runner passes the caller policy, rejects overlap, and owns cleanup", async () => {
  let launchedRequest: ContainerRequest | undefined;
  let spawnOptions: SpawnOptions | undefined;
  let killed = false;
  let disposed = false;
  let scratchRemoved = false;
  let markScratchStarted!: () => void;
  let releaseScratch!: () => void;
  const scratchStarted = new Promise<void>((resolve) => { markScratchStarted = resolve; });
  const scratchGate = new Promise<void>((resolve) => { releaseScratch = resolve; });
  const probe: ProbeOutput = {
    tier: "base-container",
    warnings: [],
    probes: {} as ProbeOutput["probes"]
  };
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: (request) => {
      launchedRequest = request;
      return probe;
    },
    spawn: async (request, options) => {
      launchedRequest = request;
      spawnOptions = options;
      return {
        id: 42,
        standardInput: null,
        standardOutput: null,
        standardError: null,
        warnings: [],
        kill: () => { killed = true; },
        wait: async () => ({ exitCode: 0, timedOut: false }),
        dispose: () => { disposed = true; }
      };
    }
  };
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => {
      markScratchStarted();
      await scratchGate;
      return scratchDirectory;
    },
    removeScratchDirectory: async () => { scratchRemoved = true; }
  });

  const firstLaunch = isolation.launch("helper", new AbortController().signal);
  await scratchStarted;
  await assert.rejects(
    isolation.launch("other-helper", new AbortController().signal),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "process-active"
  );
  releaseScratch();
  const lease = await firstLaunch;
  assert.equal(lease.processId, 42);
  assert.deepEqual(launchedRequest?.network, {
    egress: { default: "deny" },
    ingress: { default: "deny", hostLoopback: "deny" }
  });
  assert.deepEqual(spawnOptions, { telemetry: { enabled: false } });
  assert.equal(await lease.terminateAndWait(), true);
  assert.equal(killed, true);
  assert.equal(disposed, true);
  assert.equal(scratchRemoved, true);
});

test("MXC runner cleans up terminal timeouts and permits a later launch", async () => {
  let spawnCount = 0;
  let disposed = 0;
  let scratchRemoved = 0;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => ({
      tier: "base-container",
      warnings: [],
      probes: {} as ProbeOutput["probes"]
    }),
    spawn: async () => {
      spawnCount += 1;
      return {
        id: 41 + spawnCount,
        standardInput: null,
        standardOutput: null,
        standardError: null,
        warnings: spawnCount === 1 ? ["warning"] : [],
        kill: () => {},
        wait: async () => ({ exitCode: 1, timedOut: true }),
        dispose: () => { disposed += 1; }
      };
    }
  };
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { scratchRemoved += 1; }
  });

  await assert.rejects(
    isolation.launch("warning-helper", new AbortController().signal),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "unsupported-capability"
  );
  const lease = await isolation.launch("helper", new AbortController().signal);
  assert.deepEqual(await lease.wait(), { exitCode: 1, timedOut: true });
  assert.equal(await lease.terminateAndWait(), true);
  const nextLease = await isolation.launch("next-helper", new AbortController().signal);
  assert.equal(await nextLease.terminateAndWait(), true);

  assert.equal(spawnCount, 3);
  assert.equal(disposed, 3);
  assert.equal(scratchRemoved, 3);
});

test("MXC runner keeps a terminal process fail-closed when scratch cleanup fails", async () => {
  let spawned = 0;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => ({
      tier: "base-container",
      warnings: [],
      probes: {} as ProbeOutput["probes"]
    }),
    spawn: async () => {
      spawned += 1;
      return {
        id: 42,
        standardInput: null,
        standardOutput: null,
        standardError: null,
        warnings: [],
        kill: () => {},
        wait: async () => ({ exitCode: 1, timedOut: true }),
        dispose: () => {}
      };
    }
  };
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { throw new Error("cleanup failed"); }
  });
  const lease = await isolation.launch("helper", new AbortController().signal);

  await assert.rejects(
    lease.wait(),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "cleanup-unconfirmed"
  );
  await assert.rejects(
    isolation.launch("next-helper", new AbortController().signal),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "cleanup-unconfirmed"
  );
  assert.equal(spawned, 1);
});

test("MXC runner keeps a process fail-closed when its wait rejects", async () => {
  let spawned = 0;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => ({
      tier: "base-container",
      warnings: [],
      probes: {} as ProbeOutput["probes"]
    }),
    spawn: async () => {
      spawned += 1;
      return {
        id: 42,
        standardInput: null,
        standardOutput: null,
        standardError: null,
        warnings: [],
        kill: () => {},
        wait: async () => { throw new Error("wait failed"); },
        dispose: () => {}
      };
    }
  };
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => {}
  });
  const lease = await isolation.launch("helper", new AbortController().signal);

  assert.equal(await lease.terminateAndWait(), false);
  await assert.rejects(
    isolation.launch("next-helper", new AbortController().signal),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "cleanup-unconfirmed"
  );
  assert.equal(spawned, 1);
});

test("MXC runner does not launch before runtime acceptance", async () => {
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    runtimeAcceptance: "pending",
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => {
      throw new Error("The SDK must not load before runtime acceptance.");
    },
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => {}
  });
  await assert.rejects(
    isolation.launch("helper", new AbortController().signal),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "runtime-acceptance-pending"
  );
});

test("MXC runner rejects a warned probe before starting a process", async () => {
  let spawned = false;
  let scratchRemoved = false;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => ({
      tier: "base-container",
      warnings: ["degraded capability"],
      probes: {} as ProbeOutput["probes"]
    }),
    spawn: async () => {
      spawned = true;
      throw new Error("The probe should have blocked launch.");
    }
  };
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { scratchRemoved = true; }
  });

  await assert.rejects(
    isolation.launch("helper", new AbortController().signal),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "probe-failed"
  );
  assert.equal(spawned, false);
  assert.equal(scratchRemoved, true);
});
