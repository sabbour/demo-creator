import assert from "node:assert/strict";
import test from "node:test";
import { createPackIsolationAcceptanceRunnerV1 } from "../src/main/pack-isolation-acceptance.js";
import {
  PackPreviewLauncherV1,
  PackPreviewWebContentsViewLauncherV1,
  PackSplitPreviewIsolationV1,
} from "../src/main/pack-preview-launcher.js";
import { PackPreviewSettingsStore } from "../src/main/pack-preview-settings-store.js";
import type { PackDraftPackageV1 } from "../src/main/pack-store.js";
import type { PackPreviewRendererHostOpenV1 } from "../src/main/pack-preview-renderer-host.js";
import type { PackPreviewBindingV1 } from "../src/shared/pack-runtime.js";
import { packRuntimeProfileV1, type PackComponentManifest } from "../src/shared/packs.js";
import { sha256 } from "./pack-creator-fixtures.js";

function builtDraftPackage(): PackDraftPackageV1 {
  const componentId = "overview";
  const builtBytes = new TextEncoder().encode("export default function Overview() { return null; }");
  const builtHash = sha256(builtBytes);
  const entryPath = `build/${componentId}.js`;
  const sourceBytes = new TextEncoder().encode("export function Overview() { return null; }");
  const sourceHash = sha256(sourceBytes);
  const buildBinding = {
    candidateId: "candidate-main",
    candidateRevision: 1,
    candidateHash: "a".repeat(64),
    sourceHash,
    styleHash: "c".repeat(64),
    assetHash: "d".repeat(64),
    runtimeManifestHash: "e".repeat(64),
  };
  const outputs = [{
    path: entryPath,
    role: "built-js" as const,
    mime: "text/javascript" as const,
    byteCount: builtBytes.byteLength,
    sha256: builtHash,
  }];
  const buildHash = sha256(new TextEncoder().encode(JSON.stringify([
    buildBinding,
    outputs.map((output) => [output.path, output.byteCount, output.sha256]),
  ])));
  const files = [
    { path: "src/Overview.tsx", bytes: sourceBytes },
    { path: entryPath, bytes: builtBytes },
  ];
  const manifest: PackComponentManifest = {
    schemaVersion: 3,
    kind: "component-pack",
    status: "draft",
    identity: {
      packId: "pack-isolation-test",
      version: "0.1.0",
      name: "Isolation Test Pack",
      product: { productId: "prod-1", name: "Test Product" },
    },
    productBuild: { status: "captured", value: "build-1" },
    runtimeManifestHash: "e".repeat(64),
    compatibility: {
      runtime: packRuntimeProfileV1,
      renderProfiles: [{
        profileId: "desktop-100",
        width: 1280,
        height: 800,
        dpr: 1,
        uiScale: 100,
        theme: "light",
      }],
    },
    components: [{
      componentId,
      name: "Overview",
      sourceEntry: "src/Overview.tsx",
      builtEntry: entryPath,
      sourceHash,
      buildHash: builtHash,
      stylePaths: [],
      fixtureSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
      stateSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
      initialState: {},
      testFixtures: [],
      controls: [],
      targets: ["overview-root"],
      supportedStates: [{ stateId: "default", values: {} }],
      dependencies: { shells: [], tokens: [], themes: [], layouts: [], icons: [] },
      evidenceIds: [],
      assetIds: [],
    }],
    assets: [],
    references: [],
    bundledDependencyIcons: [],
    dependencies: [],
    build: {
      schemaVersion: 1,
      status: "succeeded",
      binding: buildBinding,
      runtime: packRuntimeProfileV1,
      options: {
        platform: "browser",
        format: "esm",
        target: "chrome132",
        jsx: "automatic",
        production: true,
        splitting: false,
      },
      diagnostics: [],
      outputs,
      buildHash,
    },
    files: [
      {
        path: "src/Overview.tsx",
        role: "source",
        mime: "text/typescript",
        byteCount: sourceBytes.byteLength,
        sha256: sourceHash,
      },
      outputs[0]!,
    ],
    validation: [],
    blockedReasons: [],
  };
  return {
    manifest,
    manifestYaml: "schemaVersion: 3\n",
    files,
  };
}

function createHarness(options: {
  capability?: { state: "supported" | "unsupported" | "failed"; reason: string };
  enabled?: boolean;
  emitReady?: boolean;
  confirmClose?: boolean;
  closeExistingPreview?: () => Promise<void>;
  timeoutMs?: number;
} = {}) {
  const settings = new PackPreviewSettingsStore(
    "win32",
    "24.21.0",
    async () => options.capability ?? { state: "supported", reason: "MXC supported." },
  );
  const claimed = new Set<string>();
  let openCount = 0;
  let closeCount = 0;
  let lastOpenedBinding: PackPreviewBindingV1 | undefined;

  const display = new PackPreviewWebContentsViewLauncherV1({
    create: (_binding, onEvent) => ({
      open: async (input: PackPreviewRendererHostOpenV1) => {
        openCount += 1;
        lastOpenedBinding = input.binding;
        assert.equal(claimed.has(JSON.stringify(input.binding)), true);
        if (options.emitReady !== false) {
          queueMicrotask(() => {
            onEvent({
              schemaVersion: 1,
              binding: input.binding,
              kind: "ready",
              componentId: input.component.componentId,
            });
          });
        }
        return {
          binding: input.binding,
          close: async () => {
            closeCount += 1;
            if (options.confirmClose === false) {
              throw new Error("The Pack preview view did not close.");
            }
          },
          setLayout: async () => undefined,
          send: () => undefined,
        };
      },
    }),
  }, options.confirmClose === false ? 50 : 10_000);

  const workerReadyCalls: number[] = [];
  const launcher = new PackPreviewLauncherV1(
    settings,
    new PackSplitPreviewIsolationV1(
      {
        async ensureReady() {
          workerReadyCalls.push(1);
        },
      },
      display,
      "accepted",
    ),
    display,
  );

  const runIsolation = createPackIsolationAcceptanceRunnerV1({
    isolation: launcher,
    isLeaseCurrent: (lease) =>
      (lease.mode === "sandboxed" || lease.mode === "split-sandboxed" || lease.mode === "non-sandboxed") &&
      lease.preferenceRevision !== undefined &&
      settings.isLeaseCurrent(lease.mode, lease.preferenceRevision),
    claimBinding: (binding) => {
      const key = JSON.stringify(binding);
      claimed.add(key);
      return () => claimed.delete(key);
    },
    closeExistingPreview: options.closeExistingPreview,
    sha256,
    timeoutMs: options.timeoutMs,
  });

  return {
    settings,
    runIsolation,
    stats: () => ({
      openCount,
      closeCount,
      claimedCount: claimed.size,
      workerReadyCalls: workerReadyCalls.length,
      lastOpenedBinding,
    }),
  };
}

test("isolation acceptance runner passes with native evidence from split-sandboxed mode and cleans up", async () => {
  const harness = createHarness();
  let closedExisting = false;
  const draft = builtDraftPackage();

  const runWithClose = createPackIsolationAcceptanceRunnerV1({
    isolation: new PackPreviewLauncherV1(
      harness.settings,
      new PackSplitPreviewIsolationV1(
        { async ensureReady() {} },
        new PackPreviewWebContentsViewLauncherV1({
          create: (_binding, onEvent) => ({
            open: async (input) => {
              queueMicrotask(() => {
                onEvent({
                  schemaVersion: 1,
                  binding: input.binding,
                  kind: "ready",
                  componentId: input.component.componentId,
                });
              });
              return {
                binding: input.binding,
                close: async () => undefined,
                setLayout: async () => undefined,
                send: () => undefined,
              };
            },
          }),
        }),
        "accepted",
      ),
      new PackPreviewWebContentsViewLauncherV1({
        create: () => ({
          open: async () => {
            throw new Error("Ordinary launcher must not run in split-sandboxed mode.");
          },
        }),
      }),
    ),
    isLeaseCurrent: (lease) =>
      lease.mode === "split-sandboxed" &&
      lease.preferenceRevision !== undefined &&
      harness.settings.isLeaseCurrent(lease.mode, lease.preferenceRevision),
    claimBinding: () => () => undefined,
    closeExistingPreview: async () => {
      closedExisting = true;
    },
    sha256,
  });

  const result = await runWithClose(draft, new AbortController().signal);
  assert.equal(closedExisting, true);
  assert.equal(result.status, "passing");
  assert.equal(result.reason, null);
  assert.equal(result.effectiveMode, "split-sandboxed");
  assert.equal(result.evidence.length, 1);
  assert.equal(result.evidence[0]?.mime, "application/json");
  const recorded = JSON.parse(new TextDecoder().decode(result.evidence[0]!.bytes)) as {
    effectiveMode: string;
    buildHash: string;
    componentId: string;
    cleanupConfirmed: boolean;
    leaseIdentity: string;
  };
  assert.equal(recorded.effectiveMode, "split-sandboxed");
  assert.equal(recorded.buildHash, draft.manifest.build.status === "succeeded" ? draft.manifest.build.buildHash : "");
  assert.equal(recorded.componentId, "overview");
  assert.equal(recorded.cleanupConfirmed, true);
  assert.ok(recorded.leaseIdentity.length > 0);
});

test("isolation acceptance runner blocks without fallback when preview runs in non-sandboxed mode", async () => {
  const harness = createHarness();
  const initial = await harness.settings.getStatus();
  await harness.settings.setEnabled(initial.revision, false);

  const result = await harness.runIsolation(builtDraftPackage(), new AbortController().signal);
  assert.equal(result.status, "blocked");
  assert.match(result.reason ?? "", /non-sandboxed.*split-sandboxed/i);
  assert.equal(result.evidence.length, 0);
  assert.equal(result.effectiveMode, "non-sandboxed");
  assert.equal(harness.stats().claimedCount, 0);
});

test("isolation acceptance runner blocks without fallback when MXC capability is unsupported", async () => {
  const harness = createHarness({
    capability: { state: "unsupported", reason: "MXC processcontainer is unavailable on this host." },
  });

  const result = await harness.runIsolation(builtDraftPackage(), new AbortController().signal);
  assert.equal(result.status, "blocked");
  assert.match(result.reason ?? "", /MXC processcontainer is unavailable/);
  assert.equal(result.evidence.length, 0);
  assert.equal(result.effectiveMode, null);
  assert.equal(harness.stats().openCount, 0);
  assert.equal(harness.stats().claimedCount, 0);
});

test("isolation acceptance runner blocks when preview cleanup is unconfirmed", async () => {
  const harness = createHarness({ confirmClose: false });

  const result = await harness.runIsolation(builtDraftPackage(), new AbortController().signal);
  assert.equal(result.status, "blocked");
  assert.match(result.reason ?? "", /still be running|close/i);
  assert.equal(result.evidence.length, 0);
  assert.equal(harness.stats().claimedCount, 0);
});

test("isolation acceptance runner bounds execution with timeout and cleans up", async () => {
  const harness = createHarness({ emitReady: false, timeoutMs: 40 });

  const result = await harness.runIsolation(builtDraftPackage(), new AbortController().signal);
  assert.equal(result.status, "blocked");
  assert.match(result.reason ?? "", /timed out/i);
  assert.equal(result.evidence.length, 0);
  assert.equal(harness.stats().openCount, 1);
  assert.equal(harness.stats().closeCount, 1);
  assert.equal(harness.stats().claimedCount, 0);
});

test("isolation acceptance runner honors AbortSignal and cleans up", async () => {
  const harness = createHarness({ emitReady: false, timeoutMs: 5_000 });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 30);

  const result = await harness.runIsolation(builtDraftPackage(), controller.signal);
  assert.equal(result.status, "blocked");
  assert.match(result.reason ?? "", /cancelled/i);
  assert.equal(result.evidence.length, 0);
  assert.equal(harness.stats().openCount, 1);
  assert.equal(harness.stats().closeCount, 1);
  assert.equal(harness.stats().claimedCount, 0);
});
