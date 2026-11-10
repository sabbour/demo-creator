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
const probeFacts: ProbeOutput["probes"] = {
  baseContainerApiPresent: true,
  nativeCaptureAvailable: false,
  guardedCaptureAvailable: false,
  bfscfgPresent: false,
  bfsCompiledIn: false,
  baseContainerSupportsDenyPaths: true,
  baseContainerSupportsEnumeratePaths: true,
  baseContainerSupportsIngressHostLoopbackAllow: true,
  baseContainerSupportsIdentitylessLoopbackProxy: true,
  isolationSessionAvailable: false,
  hyperlightAvailable: false,
  uiCapabilities: {
    canBlockClipboardRead: true,
    canBlockClipboardWrite: true,
    canBlockInputInjection: true,
    canBlockInputMethodChanges: true,
    canBlockExternalUiObjects: true,
    canBlockGlobalUiNamespace: true,
    canBlockDesktopSwitching: true,
    canBlockLogoffOrShutdown: true,
    canBlockSystemParameterChanges: true,
    canBlockDisplaySettingsChanges: true
  }
};

function probeOutput(
  warnings: string[] = [],
  overrides: Partial<ProbeOutput["probes"]> = {}
): ProbeOutput {
  return {
    tier: "base-container",
    needsDaclAugmentation: false,
    warnings,
    probes: {
      ...probeFacts,
      ...overrides,
      uiCapabilities: { ...probeFacts.uiCapabilities, ...overrides.uiCapabilities }
    }
  };
}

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
  const probe = probeOutput();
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

test("MXC runner allows process warnings, cleans up terminal timeouts, and permits a later launch", async () => {
  let spawnCount = 0;
  let disposed = 0;
  let scratchRemoved = 0;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => probeOutput(),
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
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { scratchRemoved += 1; }
  });

  const lease = await isolation.launch("warning-helper", new AbortController().signal);
  assert.deepEqual(await lease.wait(), { exitCode: 1, timedOut: true });
  assert.equal(await lease.terminateAndWait(), true);
  const nextLease = await isolation.launch("next-helper", new AbortController().signal);
  assert.equal(await nextLease.terminateAndWait(), true);

  assert.equal(spawnCount, 2);
  assert.equal(disposed, 2);
  assert.equal(scratchRemoved, 2);
});

test("MXC runner keeps a terminal process fail-closed when scratch cleanup fails", async () => {
  let spawned = 0;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => probeOutput(),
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
    probe: () => probeOutput(),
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

test("MXC runner rejects unsupported platforms and runtimes before loading the SDK", async () => {
  for (const [platform, nodeVersion, code] of [
    ["linux", "24.21.0", "unsupported-platform"],
    ["win32", "24.20.9", "unsupported-runtime"]
  ] as const) {
    let loaded = false;
    const isolation = new MxcProcessIsolation({
      getRuntimePaths: () => paths,
      createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
      platform,
      nodeVersion,
      loadSdk: async () => {
        loaded = true;
        throw new Error("The SDK must not load before runtime checks pass.");
      },
      makeScratchDirectory: async () => scratchDirectory,
      removeScratchDirectory: async () => {}
    });
    await assert.rejects(
      isolation.launch("helper", new AbortController().signal),
      (error: unknown) => error instanceof MxcProcessIsolationError && error.code === code
    );
    assert.equal(loaded, false);
  }
});

test("MXC runner allows optional and unclassified warnings when required facts are intact", async () => {
  let spawned = false;
  let scratchRemoved = false;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => probeOutput([
      "failed to query identity-less loopback proxy support: capability query failed",
      "unclassified diagnostic"
    ], { baseContainerSupportsIdentitylessLoopbackProxy: false }),
    spawn: async () => {
      spawned = true;
      return {
        id: 43,
        standardInput: null,
        standardOutput: null,
        standardError: null,
        warnings: ["warning"],
        kill: () => {},
        wait: async () => ({ exitCode: 0, timedOut: false }),
        dispose: () => {}
      };
    }
  };
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { scratchRemoved = true; }
  });

  const lease = await isolation.launch("helper", new AbortController().signal);
  assert.equal(spawned, true);
  assert.equal(scratchRemoved, false);
  assert.equal(await lease.terminateAndWait(), true);
  assert.equal(scratchRemoved, true);
});

test("MXC runner blocks an identity-less proxy request when its probe warning leaves support unknown", async () => {
  let spawned = false;
  let scratchRemoved = false;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => probeOutput([
      "failed to query identity-less loopback proxy support: capability query failed"
    ], { baseContainerSupportsIdentitylessLoopbackProxy: false }),
    spawn: async () => {
      spawned = true;
      throw new Error("The required proxy capability was not established.");
    }
  };
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => ({
      ...createPackPreviewMxcPolicyV1(context, 5000),
      network: {
        egress: { default: "deny" },
        ingress: { default: "allow", hostLoopback: "allow" },
        runtimeConfig: { networkProxy: "http://127.0.0.1:8080" }
      }
    }),
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { scratchRemoved = true; }
  });

  await assert.rejects(
    isolation.launch("helper", new AbortController().signal),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "unsupported-capability"
  );
  assert.equal(spawned, false);
  assert.equal(scratchRemoved, true);
});

test("MXC runner terminates a process that reports permissive learning mode", async () => {
  let killed = false;
  let disposed = false;
  let scratchRemoved = false;
  const sdk: MxcSdkV1Port = {
    getPlatformSupport: () => ({ isSupported: true }),
    probe: () => probeOutput(),
    spawn: async () => ({
      id: 43,
      standardInput: null,
      standardOutput: null,
      standardError: null,
      warnings: [
        "*** SECURITY WARNING *** permissiveLearningMode is ENABLED: every access check is logged AND ALLOWED (audit mode); the container is not enforcing deny-by-default."
      ],
      kill: () => { killed = true; },
      wait: async () => ({ exitCode: 0, timedOut: false }),
      dispose: () => { disposed = true; }
    })
  };
  const isolation = new MxcProcessIsolation({
    getRuntimePaths: () => paths,
    createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
    platform: "win32",
    nodeVersion: "24.21.0",
    loadSdk: async () => sdk,
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { scratchRemoved = true; }
  });

  await assert.rejects(
    isolation.launch("helper", new AbortController().signal),
    (error: unknown) => error instanceof MxcProcessIsolationError && error.code === "unsupported-capability"
  );
  assert.equal(killed, true);
  assert.equal(disposed, true);
  assert.equal(scratchRemoved, true);
});

test("MXC runner blocks failed probes, missing tiers, and DACL augmentation", async () => {
  const invalidProbes: Array<{ probe: ProbeOutput; code: string }> = [
    {
      probe: Object.assign(probeOutput(), { error: "Required probe failed." }),
      code: "probe-failed"
    },
    {
      probe: { warnings: [], probes: {} as ProbeOutput["probes"] } as ProbeOutput,
      code: "probe-failed"
    },
    {
      probe: {
        tier: "appcontainer-dacl",
        warnings: [],
        probes: probeFacts
      } as ProbeOutput,
      code: "unsupported-capability"
    },
    {
      probe: Object.assign(probeOutput(), { needsDaclAugmentation: true }),
      code: "unsupported-capability"
    }
  ];

  for (const { probe, code } of invalidProbes) {
    let spawned = false;
    let scratchRemoved = false;
    const sdk: MxcSdkV1Port = {
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => probe,
      spawn: async () => {
        spawned = true;
        throw new Error("A rejected probe must not start a process.");
      }
    };
    const isolation = new MxcProcessIsolation({
      getRuntimePaths: () => paths,
      createPolicy: (context) => createPackPreviewMxcPolicyV1(context, 5000),
      platform: "win32",
      nodeVersion: "24.21.0",
      loadSdk: async () => sdk,
      makeScratchDirectory: async () => scratchDirectory,
      removeScratchDirectory: async () => { scratchRemoved = true; }
    });

    await assert.rejects(
      isolation.launch("helper", new AbortController().signal),
      (error: unknown) => error instanceof MxcProcessIsolationError && error.code === code
    );
    assert.equal(spawned, false);
    assert.equal(scratchRemoved, true);
  }
});
