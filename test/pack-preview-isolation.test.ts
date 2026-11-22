import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PassThrough, Writable } from "node:stream";
import test from "node:test";
import {
  createPackBuildWorkerCommandV1,
  createMxcPackPreviewRequestV1,
  MxcPackPreviewIsolation,
  MxcSdkPackPreviewBackend,
  PackPreviewIsolationUnavailableError,
  packBuildWorkerIdentityV1,
  type MxcOwnedHelperProcessPortV1,
  type MxcRequestedPolicyV1,
  type MxcReviewedBackendPortV1,
  type MxcSdkPackPreviewBackendOptionsV1,
  type PackPreviewIsolationRequestV1,
} from "../src/main/mxc-pack-preview-isolation.js";
import {
  PackPreviewLauncherV1,
  PackSplitPreviewIsolationV1,
} from "../src/main/pack-preview-launcher.js";
import { PackPreviewSettingsStore } from "../src/main/pack-preview-settings-store.js";
import type { PackPreviewBindingV1 } from "../src/shared/pack-runtime.js";
import type { ContainerRequest, ProbeOutput, ProcessContainerConfig } from "@microsoft/mxc-sdk/v1";

const binding: PackPreviewBindingV1 = {
  workspaceId: "workspace-main",
  workspaceRevision: 4,
  requestId: "request-main",
  candidateId: "candidate-main",
  candidateRevision: 2,
  candidateHash: "a".repeat(64),
  buildHash: "b".repeat(64),
  epoch: 4,
};

const runtimePaths = {
  appRuntimePaths: ["C:\\app\\resources\\app.asar.unpacked", "C:\\app\\resources\\app.asar", "C:\\app"],
  appRuntimeDirectory: "C:\\app\\resources\\app.asar.unpacked",
  buildWorkerScriptPath: "C:\\app\\resources\\app.asar.unpacked\\dist\\main\\pack-build-worker.js",
  appPackagePath: "C:\\app\\resources\\app.asar\\package.json",
  executablePath: "C:\\app\\DemoCreator.exe",
  tempDirectory: "C:\\Users\\test\\AppData\\Local\\Temp",
  systemRoot: "C:\\Windows",
};
const scratchDirectory = `${runtimePaths.tempDirectory}\\demo-creator-pack-preview-test`;
const probe: ProbeOutput = {
  tier: "base-container",
  warnings: [],
  probes: {} as ProbeOutput["probes"],
};

function request(command = createPackBuildWorkerCommandV1(runtimePaths)): ContainerRequest {
  return createMxcPackPreviewRequestV1(command, runtimePaths, scratchDirectory);
}

function policy(overrides: Partial<MxcRequestedPolicyV1> = {}): MxcRequestedPolicyV1 {
  return {
    basis: "sdk-request-and-platform-probe",
    platform: "win32",
    request: request(),
    probe,
    spawnOptions: { telemetry: { enabled: false } },
    appRuntimePaths: runtimePaths.appRuntimePaths,
    executablePath: runtimePaths.executablePath,
    processId: 42,
    identity: "helper-42",
    ...overrides,
  };
}

function makeProcess(review = policy()): MxcOwnedHelperProcessPortV1 {
  return {
    processId: 42,
    identity: "helper-42",
    policy: review,
    pipe: {
      read: async () => null,
      write: async () => undefined,
      close: async () => undefined,
    },
  };
}

function ordinaryLauncher(onLaunch: () => void) {
  return {
    async launch(request: PackPreviewIsolationRequestV1) {
      onLaunch();
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "ordinary-synthetic",
        pipe: makeProcess().pipe,
        terminateAndWait: async () => true,
      };
    },
  };
}

function backendFor(options: {
  policy?: MxcRequestedPolicyV1;
  terminate?: () => Promise<boolean>;
} = {}): MxcReviewedBackendPortV1 & { terminated: number } {
  let terminated = 0;
  return {
    terminated,
    async launchHelper() { return makeProcess(options.policy); },
    async inspectRequestedPolicy(process) { return process.policy; },
    async terminateTreeAndWait() {
      terminated += 1;
      return options.terminate ? options.terminate() : true;
    },
  } as MxcReviewedBackendPortV1 & { terminated: number };
}

function errorWithCode(code: string) {
  return (error: unknown) =>
    error instanceof PackPreviewIsolationUnavailableError && error.code === code;
}

test("production Pack preview accepts the isolated runtime at all three gates", async () => {
  const source = await readFile("src/main/app.ts", "utf8");
  assert.match(source, /new MxcSdkPackPreviewBackend\([\s\S]*?runtimeAcceptance: "accepted"/);
  assert.match(source, /new MxcPackBuildWorkerService\([\s\S]*?new MxcPackPreviewIsolation\(packBuildWorkerBackend\),\s*"accepted"/);
  assert.match(source, /new PackSplitPreviewIsolationV1\(packBuilder, packPreviewDisplay, "accepted"\)/);
});

test("split preview has a closed admission gate and does not fall back", async () => {
  const calls: string[] = [];
  const display = {
    async ensureReady() { calls.push("display-ready"); },
    async launch(request: PackPreviewIsolationRequestV1) {
      calls.push("display-launch");
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "display-helper",
        pipe: makeProcess().pipe,
        terminateAndWait: async () => true,
      };
    },
  };
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
    state: "supported",
    reason: "Synthetic capability.",
  }));
  const split = new PackSplitPreviewIsolationV1(
    { async ensureReady() { calls.push("worker-ready"); } },
    display,
  );
  const launcher = new PackPreviewLauncherV1(settings, split, display);
  const launch = (generation: number) => ({
    binding,
    generation,
    signal: new AbortController().signal,
  });

  await assert.rejects(launcher.launch(launch(1)), errorWithCode("runtime-acceptance-pending"));
  assert.equal(calls.includes("display-launch"), false);

  await settings.setEnabled(0, false);
  const explicitNonIsolated = await launcher.launch(launch(2));
  assert.equal(explicitNonIsolated.mode, "non-sandboxed");
  assert.equal(calls.filter((call) => call === "display-launch").length, 1);
  assert.equal(await explicitNonIsolated.terminateAndWait(), true);
});

test("accepted split preview checks both leases and reports its split boundary", async () => {
  const calls: string[] = [];
  const display = {
    async ensureReady() { calls.push("display-ready"); },
    async launch(request: PackPreviewIsolationRequestV1) {
      calls.push("display-launch");
      return {
        binding: request.binding,
        generation: request.generation,
        identity: "display-helper",
        pipe: makeProcess().pipe,
        terminateAndWait: async () => true,
      };
    },
  };
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
    state: "supported",
    reason: "Synthetic capability.",
  }));
  const split = new PackSplitPreviewIsolationV1(
    { async ensureReady() { calls.push("worker-ready"); } },
    display,
    "accepted",
  );
  const launcher = new PackPreviewLauncherV1(settings, split, display);
  const lease = await launcher.launch({
    binding,
    generation: 1,
    signal: new AbortController().signal,
  });

  assert.equal(lease.mode, "split-sandboxed");
  assert.deepEqual(calls, [
    "worker-ready", "display-ready", "display-ready",
    "worker-ready", "display-ready", "display-launch",
  ]);
  assert.equal(await lease.terminateAndWait(), true);
});

test("production caller stays disabled until MXC runtime acceptance", async () => {
  let loaded = false;
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => runtimePaths,
    runtimeAcceptance: "pending",
    loadSdk: async () => {
      loaded = true;
      throw new Error("The native SDK must not load before acceptance.");
    },
  });
  await assert.rejects(backend.launchHelper({
    signal: new AbortController().signal,
  }), errorWithCode("runtime-acceptance-pending"));
  assert.equal(loaded, false);

  await assert.rejects(new MxcPackPreviewIsolation().launch({
    binding,
    generation: 1,
    signal: new AbortController().signal,
  }), (error: unknown) => {
    assert.ok(error instanceof PackPreviewIsolationUnavailableError);
    assert.equal(error.code, "enforcement-unverifiable");
    assert.match(error.message, /verified MXC Windows process-container backend is unavailable/i);
    assert.doesNotMatch(error.message, /installed|1\.0\.1/i);
    return true;
  });
});

test("MXC does not load on the Electron Node 20 runtime", async () => {
  let loaded = false;
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => runtimePaths,
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "20.19.0",
    loadSdk: async () => {
      loaded = true;
      throw new Error("Unsupported Node versions must not load native MXC.");
    },
  });
  await assert.rejects(backend.launchHelper({
    signal: new AbortController().signal,
  }), errorWithCode("sdk-runtime-unsupported"));
  assert.equal(loaded, false);
});

test("Node 24 runtime boundaries preserve pending acceptance", async () => {
  for (const nodeVersion of ["24.19.0", "24.20.0"]) {
    let loaded = false;
    const backend = new MxcSdkPackPreviewBackend({
      getRuntimePaths: () => runtimePaths,
      runtimeAcceptance: "accepted",
      platform: "win32",
      nodeVersion,
      loadSdk: async () => {
        loaded = true;
        throw new Error("Unsupported Node versions must not load native MXC.");
      },
    });
    await assert.rejects(backend.launchHelper({
        signal: new AbortController().signal,
    }), errorWithCode("sdk-runtime-unsupported"));
    assert.equal(loaded, false);
  }

  for (const nodeVersion of ["24.21.0", "24.22.1"]) {
    let probes = 0;
    let spawns = 0;
    let removed = 0;
    const backend = new MxcSdkPackPreviewBackend({
      getRuntimePaths: () => runtimePaths,
      runtimeAcceptance: "pending",
      platform: "win32",
      nodeVersion,
      makeScratchDirectory: async () => scratchDirectory,
      removeScratchDirectory: async (directory) => {
        assert.equal(directory, scratchDirectory);
        removed += 1;
      },
      loadSdk: async () => ({
        getPlatformSupport: () => ({ isSupported: true }),
        probe(requestValue) {
          probes += 1;
          assert.equal(requestValue.containment?.type, "processcontainer");
          assert.equal(requestValue.command, createPackBuildWorkerCommandV1(runtimePaths));
          return probe;
        },
        async spawn() {
          spawns += 1;
          throw new Error("Capability checks must not spawn.");
        },
      }),
    });
    assert.deepEqual(await backend.checkCapability(), {
      state: "supported",
      reason: "MXC requested; capability checked. Runtime acceptance is pending.",
    });
    assert.equal(probes, 1);
    assert.equal(spawns, 0);
    assert.equal(removed, 1);

    if (nodeVersion === "24.22.1") {
      let loaded = false;
      const launchBackend = new MxcSdkPackPreviewBackend({
        getRuntimePaths: () => runtimePaths,
        runtimeAcceptance: "pending",
        platform: "win32",
        nodeVersion,
        loadSdk: async () => {
          loaded = true;
          throw new Error("Pending acceptance must block SDK loading.");
        },
      });
      await assert.rejects(launchBackend.launchHelper({
            signal: new AbortController().signal,
      }), errorWithCode("runtime-acceptance-pending"));
      assert.equal(loaded, false);
    }
  }
});

test("MXC worker request uses fixed Node mode, empty capabilities, denied network, and a build deadline", () => {
  const workerPaths = {
    ...runtimePaths,
    buildWorkerScriptPath: "C:\\app\\resources\\app.asar.unpacked\\dist\\main\\pack-build-worker.js",
    appPackagePath: "C:\\app\\resources\\app.asar\\package.json",
  };
  const command = createPackBuildWorkerCommandV1(workerPaths);
  const request = createMxcPackPreviewRequestV1(command, workerPaths, scratchDirectory, true);
  assert.equal(command, `"${workerPaths.executablePath}" --preserve-symlinks --preserve-symlinks-main "${workerPaths.buildWorkerScriptPath}"`);
  assert.equal(request.command, command);
  assert.equal(request.containment?.type, "processcontainer");
  assert.deepEqual(request.containment?.type === "processcontainer" ? request.containment.config : undefined, {
    learningMode: false,
    capabilities: [],
  });
  assert.deepEqual(request.network, {
    egress: { default: "deny" },
    ingress: { default: "deny", hostLoopback: "deny" },
  });
  assert.equal(request.timeoutMs, 30_000);
  assert.equal(request.inheritDefaultEnvironment, false);
  assert.equal(request.environment?.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(request.environment?.DEMO_CREATOR_APP_PACKAGE_PATH, workerPaths.appPackagePath);
  assert.equal(request.environment?.DEMO_CREATOR_APP_RUNTIME_DIRECTORY, workerPaths.appRuntimeDirectory);
  assert.equal(request.filesystem?.readwritePaths?.[0], scratchDirectory);
  assert.equal(packBuildWorkerIdentityV1, "dist/main/pack-build-worker.js");
  assert.throws(() => createMxcPackPreviewRequestV1(command, {
    ...workerPaths,
    appRuntimeDirectory: "C:\\untrusted",
  }, scratchDirectory, true), errorWithCode("unsupported-capability"));
});

test("MXC capability status probes the requested policy without spawning a helper", async () => {
  let probes = 0;
  let spawns = 0;
  let removed = 0;
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => runtimePaths,
    runtimeAcceptance: "pending",
    platform: "win32",
    nodeVersion: "v26.13.0",
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async (directory) => {
      assert.equal(directory, scratchDirectory);
      removed += 1;
    },
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe(requestValue) {
        probes += 1;
        assert.equal(requestValue.containment?.type, "processcontainer");
        return probe;
      },
      async spawn() { spawns += 1; throw new Error("Capability checks must not spawn."); },
    }),
  });
  assert.deepEqual(await backend.checkCapability(), {
    state: "supported",
    reason: "MXC requested; capability checked. Runtime acceptance is pending.",
  });
  assert.equal(probes, 1);
  assert.equal(spawns, 0);
  assert.equal(removed, 1);
});

test("request selects processcontainer, denies external and host-loopback access, and scopes files", () => {
  const built = request();
  assert.equal(built.command, createPackBuildWorkerCommandV1(runtimePaths));
  assert.equal(built.containment?.type, "processcontainer");
  assert.equal(built.containment?.type === "processcontainer" && built.containment.config?.learningMode, false);
  assert.deepEqual(built.containment?.type === "processcontainer" && built.containment.config?.capabilities, []);
  assert.deepEqual(built.network, {
    egress: { default: "deny" },
    ingress: { default: "deny", hostLoopback: "deny" },
  });
  assert.deepEqual(built.filesystem?.readwritePaths, [scratchDirectory]);
  assert.deepEqual(built.filesystem?.readonlyPaths, [
    ...runtimePaths.appRuntimePaths,
    runtimePaths.executablePath,
  ]);
  assert.equal(built.filesystem?.clearPolicyOnExit, true);
  assert.equal(built.inheritDefaultEnvironment, false);
  assert.deepEqual(built.environment, {
    SystemRoot: runtimePaths.systemRoot,
    TEMP: scratchDirectory,
    TMP: scratchDirectory,
    USERPROFILE: scratchDirectory,
    APPDATA: scratchDirectory,
    LOCALAPPDATA: scratchDirectory,
  });
  assert.equal(built.ui?.disable, false);
  assert.equal(built.ui?.clipboard, "none");
  assert.equal(built.ui?.allowInputInjection, false);
});

test("adapter binds a requested-policy review to the preview identity and generation", async () => {
  const backend = backendFor();
  const lease = await new MxcPackPreviewIsolation(backend).launch({
    binding,
    generation: 9,
    signal: new AbortController().signal,
  });
  assert.deepEqual(lease.binding, binding);
  assert.equal(lease.generation, 9);
  assert.ok(lease.identity.length > 0);
  assert.equal(await lease.terminateAndWait(), true);
});

test("adapter rejects unsupported request policy and cleans the process tree", async () => {
  const cases: Array<[string, (value: MxcRequestedPolicyV1) => MxcRequestedPolicyV1]> = [
    ["unsupported-backend", (value) => ({
      ...value,
      request: { ...value.request, containment: { type: "process" } },
    })],
    ["unsupported-mode", (value) => ({
      ...value,
      request: { ...value.request, containment: { type: "processcontainer", config: { learningMode: true, capabilities: [] } } },
    })],
    ["telemetry-required", (value) => ({ ...value, spawnOptions: {} })],
    ["network-not-denied", (value) => ({
      ...value,
      request: { ...value.request, network: { egress: { default: "allow" } } },
    })],
    ["loopback-not-denied", (value) => ({
      ...value,
      request: {
        ...value.request,
        network: {
          egress: { default: "deny" },
          ingress: { default: "deny", hostLoopback: "allow" },
        },
      },
    })],
    ["filesystem-not-confined", (value) => ({
      ...value,
      request: { ...value.request, filesystem: { readwritePaths: [runtimePaths.tempDirectory] } },
    })],
    ["tree-not-owned", (value) => ({
      ...value,
      request: { ...value.request, timeoutMs: 60_000 },
    })],
    ["probe-failed", (value) => {
      const { tier: _tier, ...withoutTier } = value.probe;
      return { ...value, probe: withoutTier };
    }],
    ["probe-failed", (value) => ({
      ...value,
      probe: { ...value.probe, tier: "appcontainer-dacl", needsDaclAugmentation: true },
    })],
    ["unsupported-backend", (value) => ({ ...value, platform: "linux" })],
  ];
  for (const [code, change] of cases) {
    let terminated = 0;
    const backend = backendFor({ policy: change(policy()) });
    const original = backend.terminateTreeAndWait;
    backend.terminateTreeAndWait = async (process) => {
      terminated += 1;
      return original.call(backend, process);
    };
    const isolation = new MxcPackPreviewIsolation(backend);
    await assert.rejects(isolation.launch({
      binding,
      generation: 1,
      signal: new AbortController().signal,
    }), errorWithCode(code));
    assert.equal(terminated, 1, `${code} must terminate the rejected process tree`);
  }
});

const unapprovedProcessContainerOptions: Array<{
  name: string;
  apply(config: ProcessContainerConfig): ProcessContainerConfig;
}> = [
  {
    name: "permissive denial capture",
    apply: (config) => ({ ...config, captureDenials: { mode: "allow" } }),
  },
  {
    name: "host directory enumeration",
    apply: (config) => ({ ...config, filesystem: { enumeratePaths: ["C:\\host-sentinel"] } }),
  },
  {
    name: "inherited denial capture",
    apply: (config) => Object.assign(Object.create({ captureDenials: { mode: "allow" } }), config),
  },
  {
    name: "hidden denial capture",
    apply: (config) => Object.defineProperty({ ...config }, "captureDenials", {
      value: { mode: "allow" },
    }),
  },
  {
    name: "invalid capabilities",
    apply: (config) => ({ ...config, capabilities: { length: 0 } }) as unknown as ProcessContainerConfig,
  },
];
for (const override of unapprovedProcessContainerOptions) {
  test(`isolated dispatcher rejects ${override.name}`, async () => {
    const original = policy();
    const containment = original.request.containment;
    assert.equal(containment?.type, "processcontainer");
    if (containment?.type !== "processcontainer") throw new Error("Missing process-container policy.");
    assert.ok(containment.config);
    const review = {
      ...original,
      request: {
        ...original.request,
        containment: {
          ...containment,
          config: override.apply(containment.config),
        },
      },
    };
    let launched: MxcOwnedHelperProcessPortV1 | undefined;
    let terminated = 0;
    let writes = 0;
    let ordinaryLaunches = 0;
    const backend: MxcReviewedBackendPortV1 = {
      async launchHelper() {
        launched = {
          ...makeProcess(review),
          pipe: {
            read: async () => null,
            write: async () => { writes += 1; },
            close: async () => undefined,
          },
        };
        return launched;
      },
      async inspectRequestedPolicy(process) { return process.policy; },
      async terminateTreeAndWait(process) {
        assert.equal(process, launched);
        terminated += 1;
        return true;
      },
    };
    const launcher = new PackPreviewLauncherV1(
      new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
        state: "supported",
        reason: "Synthetic capability.",
      })),
      new MxcPackPreviewIsolation(backend),
      { async launch() { ordinaryLaunches += 1; throw new Error("Unexpected ordinary launch."); } },
    );

    await assert.rejects(
      launcher.launch({
        binding,
        generation: 1,
        signal: new AbortController().signal,
      }),
      errorWithCode("unsupported-mode"),
      override.name,
    );
    assert.equal(terminated, 1, "The rejected helper must be terminated.");
    assert.equal(writes, 0, "The rejected helper must not receive preview data.");
    assert.equal(ordinaryLaunches, 0, "The isolated route must not fall back to an ordinary process.");
  });
}

test("rejected process with unconfirmed cleanup blocks replacement and fallback", async () => {
  const original = policy();
  const containment = original.request.containment;
  assert.equal(containment?.type, "processcontainer");
  if (containment?.type !== "processcontainer") throw new Error("Missing process-container policy.");
  const review = {
    ...original,
    request: {
      ...original.request,
      containment: {
        ...containment,
        config: { ...containment.config, captureDenials: { mode: "allow" as const } },
      },
    },
  };
  let launches = 0;
  let cleanupAttempts = 0;
  let ordinaryLaunches = 0;
  const isolation = new MxcPackPreviewIsolation({
    async launchHelper() { launches += 1; return makeProcess(review); },
    async inspectRequestedPolicy(process) { return process.policy; },
    async terminateTreeAndWait() { cleanupAttempts += 1; return false; },
  });
  const launcher = new PackPreviewLauncherV1(
    new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
      state: "supported",
      reason: "Synthetic capability.",
    })),
    isolation,
    { async launch() { ordinaryLaunches += 1; throw new Error("Unexpected ordinary launch."); } },
  );
  for (const generation of [1, 2]) {
    await assert.rejects(
      launcher.launch({ binding, generation, signal: new AbortController().signal }),
      errorWithCode("cleanup-unconfirmed"),
    );
  }
  assert.equal(launches, 1);
  assert.equal(cleanupAttempts, 2);
  assert.equal(ordinaryLaunches, 0);
});

test("cross-mode cleanup blocks an ordinary launch until the rejected MXC helper stops", async () => {
  let helperLaunches = 0;
  let cleanupAttempts = 0;
  let ordinaryLaunches = 0;
  let cleanupConfirmed = false;
  const review = policy({ spawnOptions: {} });
  const isolation = new MxcPackPreviewIsolation({
    async launchHelper() { helperLaunches += 1; return makeProcess(review); },
    async inspectRequestedPolicy(process) { return process.policy; },
    async terminateTreeAndWait() { cleanupAttempts += 1; return cleanupConfirmed; },
  });
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
    state: "supported",
    reason: "Synthetic capability.",
  }));
  const launcher = new PackPreviewLauncherV1(settings, isolation, ordinaryLauncher(() => { ordinaryLaunches += 1; }));
  const request = (generation: number) => ({
    binding, generation, signal: new AbortController().signal,
  });

  await assert.rejects(launcher.launch(request(1)), errorWithCode("cleanup-unconfirmed"));
  await settings.setEnabled(0, false);
  await assert.rejects(launcher.launch(request(2)), errorWithCode("cleanup-unconfirmed"));
  assert.equal(ordinaryLaunches, 0);
  assert.equal(helperLaunches, 1);
  assert.equal(cleanupAttempts, 2);

  cleanupConfirmed = true;
  const lease = await launcher.launch(request(3));
  assert.equal(lease.mode, "non-sandboxed");
  assert.equal(cleanupAttempts, 3);
  assert.equal(helperLaunches, 1);
  assert.equal(ordinaryLaunches, 1);
  assert.equal(await lease.terminateAndWait(), true);
});

test("cross-mode cleanup retries an MXC process that failed before a lease was returned", async () => {
  let cleanupConfirmed = false;
  let waits = 0;
  let disposed = 0;
  let removed = 0;
  let ordinaryLaunches = 0;
  const fakeProcess = {
    id: 64,
    standardInput: new PassThrough(),
    standardOutput: new PassThrough(),
    warnings: ["Synthetic launch warning."],
    kill() {},
    async wait() { waits += 1; return { exitCode: 1, timedOut: !cleanupConfirmed }; },
    dispose() { disposed += 1; },
  };
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => runtimePaths,
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "26.13.0",
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { removed += 1; },
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => probe,
      async spawn() { return fakeProcess as never; },
    }),
  });
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
    state: "supported",
    reason: "Synthetic capability.",
  }));
  const launcher = new PackPreviewLauncherV1(
    settings, new MxcPackPreviewIsolation(backend), ordinaryLauncher(() => { ordinaryLaunches += 1; }),
  );
  const request = (generation: number) => ({
    binding, generation, signal: new AbortController().signal,
  });

  await assert.rejects(launcher.launch(request(1)), errorWithCode("cleanup-unconfirmed"));
  await settings.setEnabled(0, false);
  await assert.rejects(launcher.launch(request(2)), errorWithCode("cleanup-unconfirmed"));
  assert.equal(ordinaryLaunches, 0);
  assert.equal(removed, 0);

  cleanupConfirmed = true;
  const lease = await launcher.launch(request(3));
  assert.equal(lease.mode, "non-sandboxed");
  assert.ok(waits >= 3);
  assert.equal(disposed, 1);
  assert.equal(removed, 1);
  assert.equal(ordinaryLaunches, 1);
  assert.equal(await lease.terminateAndWait(), true);
});

test("progress-managed MXC worker launch uses timeoutMs 0 instead of 30s build deadline", async () => {
  const workerPaths = {
    ...runtimePaths,
    buildWorkerScriptPath: "C:\\app\\resources\\app.asar.unpacked\\dist\\main\\pack-build-worker.js",
    appPackagePath: "C:\\app\\resources\\app.asar\\package.json",
  };
  const command = createPackBuildWorkerCommandV1(workerPaths);
  const progressRequest = createMxcPackPreviewRequestV1(command, workerPaths, scratchDirectory, true, 0);
  assert.equal(progressRequest.timeoutMs, 0);

  let spawnedTimeoutMs: number | undefined;
  const fakeProcess = {
    id: 72,
    standardInput: new PassThrough(),
    standardOutput: new PassThrough(),
    warnings: [],
    kill() {},
    async wait() { return { exitCode: 0, timedOut: false }; },
    dispose() {},
  };
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => workerPaths,
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "26.13.0",
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => undefined,
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => probe,
      async spawn(request) {
        spawnedTimeoutMs = request.timeoutMs;
        return fakeProcess as never;
      },
    }),
  });
  const isolation = new MxcPackPreviewIsolation({
    launchHelper: (input) => backend.launchHelper(input),
    inspectRequestedPolicy: (proc, signal) => backend.inspectRequestedPolicy(proc, signal),
    terminateTreeAndWait: (proc) => backend.terminateTreeAndWait(proc),
  });
  const lease = await isolation.launch({
    binding,
    generation: 1,
    signal: new AbortController().signal,
    timeoutMs: 0,
  });
  assert.equal(spawnedTimeoutMs, 0);
  assert.equal(await lease.terminateAndWait(), true);

  await assert.rejects(
    isolation.launch({
      binding,
      generation: 2,
      signal: new AbortController().signal,
      timeoutMs: 60_000 as unknown as 0,
    }),
    errorWithCode("tree-not-owned"),
  );
});

test("cross-mode cleanup retains scratch when the capability check cannot remove it", async () => {
  let cleanupConfirmed = false;
  let cleanupAttempts = 0;
  let ordinaryLaunches = 0;
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => runtimePaths,
    runtimeAcceptance: "pending",
    platform: "win32",
    nodeVersion: "26.13.0",
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async (path) => {
      assert.equal(path, scratchDirectory);
      cleanupAttempts += 1;
      if (!cleanupConfirmed) throw new Error("Synthetic cleanup failure.");
    },
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => probe,
      async spawn() { throw new Error("The capability check must not spawn."); },
    }),
  });
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", () => backend.checkCapability());
  const launcher = new PackPreviewLauncherV1(
    settings, new MxcPackPreviewIsolation(backend), ordinaryLauncher(() => { ordinaryLaunches += 1; }),
  );
  const request = (generation: number) => ({
    binding, generation, signal: new AbortController().signal,
  });

  const status = await settings.getStatus();
  assert.equal(status.capability.state, "failed");
  await settings.setEnabled(status.revision, false);
  await assert.rejects(launcher.launch(request(1)), errorWithCode("cleanup-unconfirmed"));
  assert.equal(cleanupAttempts, 2);
  assert.equal(ordinaryLaunches, 0);

  cleanupConfirmed = true;
  const lease = await launcher.launch(request(2));
  assert.equal(lease.mode, "non-sandboxed");
  assert.equal(cleanupAttempts, 3);
  assert.equal(ordinaryLaunches, 1);
  assert.equal(await lease.terminateAndWait(), true);
});

test("cross-mode cleanup blocks an ordinary launch while the isolated lease is active", async () => {
  let ordinaryLaunches = 0;
  const settings = new PackPreviewSettingsStore("win32", "26.13.0", async () => ({
    state: "supported",
    reason: "Synthetic capability.",
  }));
  const launcher = new PackPreviewLauncherV1(
    settings, new MxcPackPreviewIsolation(backendFor()), ordinaryLauncher(() => { ordinaryLaunches += 1; }),
  );
  const request = (generation: number) => ({
    binding, generation, signal: new AbortController().signal,
  });

  const isolated = await launcher.launch(request(1));
  await settings.setEnabled(0, false);
  await assert.rejects(launcher.launch(request(2)), errorWithCode("inspection-unknown"));
  assert.equal(ordinaryLaunches, 0);
  assert.equal(await isolated.terminateAndWait(), true);
  const ordinary = await launcher.launch(request(3));
  assert.equal(ordinary.mode, "non-sandboxed");
  assert.equal(ordinaryLaunches, 1);
  assert.equal(await ordinary.terminateAndWait(), true);
});

test("adapter reserves a cleanup retry and honors cancellation before a new launch", async () => {
  let helperLaunches = 0;
  let cleanupAttempts = 0;
  let resolveCleanup!: (confirmed: boolean) => void;
  let markCleanupStarted!: () => void;
  const cleanup = new Promise<boolean>((resolve) => { resolveCleanup = resolve; });
  const started = new Promise<void>((resolve) => { markCleanupStarted = resolve; });
  const isolation = new MxcPackPreviewIsolation({
    async launchHelper() { helperLaunches += 1; return makeProcess(policy({ spawnOptions: {} })); },
    async inspectRequestedPolicy(process) { return process.policy; },
    async terminateTreeAndWait() {
      cleanupAttempts += 1;
      if (cleanupAttempts === 1) return false;
      markCleanupStarted();
      return cleanup;
    },
  });
  await assert.rejects(isolation.launch({
    binding, generation: 1, signal: new AbortController().signal,
  }), errorWithCode("cleanup-unconfirmed"));

  const controller = new AbortController();
  const retry = isolation.launch({ binding, generation: 2, signal: controller.signal });
  await started;
  await assert.rejects(isolation.launch({
    binding, generation: 3, signal: new AbortController().signal,
  }), errorWithCode("inspection-unknown"));
  controller.abort();
  resolveCleanup(true);
  await assert.rejects(retry, errorWithCode("cancelled"));
  assert.equal(helperLaunches, 1);
  assert.equal(cleanupAttempts, 2);
});

test("capability checks reserve the MXC backend until scratch cleanup finishes", async () => {
  let resolveScratch!: (path: string) => void;
  let markScratchStarted!: () => void;
  let removals = 0;
  let spawns = 0;
  const scratch = new Promise<string>((resolve) => { resolveScratch = resolve; });
  const started = new Promise<void>((resolve) => { markScratchStarted = resolve; });
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => runtimePaths,
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "26.13.0",
    makeScratchDirectory: async () => { markScratchStarted(); return scratch; },
    removeScratchDirectory: async () => { removals += 1; },
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => probe,
      async spawn() { spawns += 1; throw new Error("The capability check must not spawn."); },
    }),
  });

  const checking = backend.checkCapability();
  await started;
  await assert.rejects(backend.launchHelper({
    signal: new AbortController().signal,
  }), errorWithCode("inspection-unknown"));
  assert.equal((await backend.checkCapability()).state, "failed");
  resolveScratch(scratchDirectory);
  assert.equal((await checking).state, "supported");
  assert.equal(removals, 1);
  assert.equal(spawns, 0);
});

test("adapter retries unconfirmed tree cleanup before it permits another launch", async () => {
  let attempts = 0;
  let launches = 0;
  const backend: MxcReviewedBackendPortV1 = {
    async launchHelper() { launches += 1; return makeProcess(); },
    async inspectRequestedPolicy(process) { return process.policy; },
    async terminateTreeAndWait() { attempts += 1; return attempts > 1; },
  };
  const isolation = new MxcPackPreviewIsolation(backend);
  const lease = await isolation.launch({ binding, generation: 1, signal: new AbortController().signal });
  assert.equal(await lease.terminateAndWait(), false);
  assert.equal(launches, 1);
  const next = await isolation.launch({ binding, generation: 2, signal: new AbortController().signal });
  assert.equal(attempts, 2);
  assert.equal(launches, 2);
  assert.equal(await next.terminateAndWait(), true);
});

test("adapter rejects a cancelled launch before starting the helper", async () => {
  let launched = false;
  const backend: MxcReviewedBackendPortV1 = {
    async launchHelper() { launched = true; return makeProcess(); },
    async inspectRequestedPolicy(process) { return process.policy; },
    async terminateTreeAndWait() { return true; },
  };
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(new MxcPackPreviewIsolation(backend).launch({
    binding,
    generation: 1,
    signal: controller.signal,
  }), errorWithCode("cancelled"));
  assert.equal(launched, false);
});

test("concrete backend probes before spawning and owns scratch until confirmed cleanup", async () => {
  const order: string[] = [];
  let receivedRequest: ContainerRequest | undefined;
  let receivedOptions: unknown;
  let killed = 0;
  let waited = 0;
  let disposed = 0;
  let removed = 0;
  const input = new PassThrough();
  const output = new PassThrough();
  const fakeProcess = {
    id: 64,
    standardInput: input,
    standardOutput: output,
    warnings: [],
    kill() { killed += 1; },
    async wait() { waited += 1; return { exitCode: 1, timedOut: false }; },
    dispose() { disposed += 1; },
  };
  const options: MxcSdkPackPreviewBackendOptionsV1 = {
    getRuntimePaths: () => runtimePaths,
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "v26.13.0",
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async (path) => {
      assert.equal(path, scratchDirectory);
      removed += 1;
    },
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe(requestValue) {
        order.push("probe");
        receivedRequest = requestValue;
        return probe;
      },
      async spawn(requestValue, spawnOptions) {
        order.push("spawn");
        assert.equal(requestValue, receivedRequest);
        receivedOptions = spawnOptions;
        return fakeProcess as never;
      },
    }),
  };
  const backend = new MxcSdkPackPreviewBackend(options);
  const process = await backend.launchHelper({
    signal: new AbortController().signal,
  });
  assert.deepEqual(order, ["probe", "spawn"]);
  assert.equal(receivedRequest?.containment?.type, "processcontainer");
  assert.deepEqual(receivedRequest?.network, {
    egress: { default: "deny" },
    ingress: { default: "deny", hostLoopback: "deny" },
  });
  assert.deepEqual(receivedRequest?.filesystem?.readwritePaths, [scratchDirectory]);
  assert.deepEqual(receivedOptions, { telemetry: { enabled: false } });
  assert.equal(process.policy.basis, "sdk-request-and-platform-probe");
  assert.equal(await backend.terminateTreeAndWait(process), true);
  assert.equal(killed, 1);
  assert.equal(waited, 1);
  assert.equal(disposed, 1);
  assert.equal(removed, 1);
});

test("MXC worker input reports a stream error after the write callback without an unhandled EPIPE", async () => {
  const failure = Object.assign(new Error("broken pipe"), { code: "EPIPE" });
  const input = new Writable({
    write(_chunk, _encoding, callback) { callback(failure); },
  });
  const sdkErrors: Error[] = [];
  input.on("error", (error: Error) => sdkErrors.push(error));
  let finishWrite!: (error?: Error | null) => void;
  const delayedInput = new Writable({
    write(_chunk, _encoding, callback) { finishWrite = callback; },
  });
  delayedInput.on("error", (error: Error) => sdkErrors.push(error));
  let launches = 0;
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => ({
      ...runtimePaths,
      buildWorkerScriptPath: "C:\\app\\resources\\app.asar.unpacked\\dist\\main\\pack-build-worker.js",
      appPackagePath: "C:\\app\\resources\\app.asar",
    }),
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "v26.13.0",
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => {},
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => probe,
      async spawn() {
        return {
          id: 64 + launches, standardInput: launches++ === 0 ? input : delayedInput,
          standardOutput: new PassThrough(), warnings: [],
          kill() {}, async wait() { return { exitCode: 1, timedOut: false }; }, dispose() {},
        } as never;
      },
    }),
  });
  const process = await backend.launchHelper({
    signal: new AbortController().signal,
  });
  await assert.rejects(process.pipe.write(Uint8Array.of(1), new AbortController().signal), (error) => error === failure);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(sdkErrors, [failure]);
  await assert.rejects(process.pipe.write(Uint8Array.of(2), new AbortController().signal));
  await process.pipe.close();
  assert.equal(await backend.terminateTreeAndWait(process), true);

  const second = await backend.launchHelper({
    signal: new AbortController().signal,
  });
  const pendingWrite = second.pipe.write(Uint8Array.of(3), new AbortController().signal);
  delayedInput.emit("error", failure);
  await assert.rejects(pendingWrite, (error) => error === failure);
  finishWrite();
  await second.pipe.close();
  assert.equal(await backend.terminateTreeAndWait(second), true);
});

test("concrete backend rejects a failed probe before spawn and removes its scratch directory", async () => {
  let spawned = false;
  let removed = 0;
  const backend = new MxcSdkPackPreviewBackend({
    getRuntimePaths: () => runtimePaths,
    runtimeAcceptance: "accepted",
    platform: "win32",
    nodeVersion: "v26.13.0",
    makeScratchDirectory: async () => scratchDirectory,
    removeScratchDirectory: async () => { removed += 1; },
    loadSdk: async () => ({
      getPlatformSupport: () => ({ isSupported: true }),
      probe: () => {
        const { tier: _tier, ...withoutTier } = probe;
        return withoutTier;
      },
      async spawn() {
        spawned = true;
        throw new Error("A failed probe must not spawn.");
      },
    }),
  });
  await assert.rejects(backend.launchHelper({
    signal: new AbortController().signal,
  }), errorWithCode("probe-failed"));
  assert.equal(spawned, false);
  assert.equal(removed, 1);
});
