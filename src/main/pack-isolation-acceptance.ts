import { createHash, randomUUID } from "node:crypto";
import type {
  PackAcceptanceCheckRunnersV1,
  PackExternalAcceptanceCheckResultV1,
} from "./pack-creator-service.js";
import type { PackDraftPackageV1 } from "./pack-store.js";
import type { PackPreviewIsolationPortV1 } from "./mxc-pack-preview-isolation.js";
import {
  PackPreviewHost,
  type PackPreviewAssetV1,
  type PackPreviewHostHandle,
  type PackPreviewHostOpenV1,
  type PackPreviewResourceV1,
} from "./pack-preview-host.js";
import { selectPackPreviewBuildOutputs } from "./pack-preview-output-selection.js";
import type { PackPreviewProcessLeaseV1 } from "../shared/pack-preview-process.js";
import {
  packSurfaceSnapshotSchemaV1,
  type PackPreviewBindingV1,
  type PackSurfaceSnapshotV1,
} from "../shared/pack-runtime.js";
import { packLimitsV1 } from "../shared/packs.js";
import { validatePackPreviewCommand } from "../shared/pack-validation.js";

export interface PackIsolationAcceptanceRunnerOptionsV1 {
  isolation: PackPreviewIsolationPortV1;
  isLeaseCurrent(lease: PackPreviewProcessLeaseV1): boolean;
  claimBinding(binding: PackPreviewBindingV1): () => void;
  closeExistingPreview?: (() => Promise<void>) | undefined;
  sha256?: ((bytes: Uint8Array) => string) | undefined;
  timeoutMs?: number | undefined;
  now?: (() => number) | undefined;
}

function defaultSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function blockedResult(
  reason: string,
  effectiveMode: PackExternalAcceptanceCheckResultV1["effectiveMode"] = null,
): PackExternalAcceptanceCheckResultV1 {
  return {
    status: "blocked",
    reason,
    evidence: [],
    effectiveMode,
  };
}

function buildIsolationPreviewInput(
  draftPackage: PackDraftPackageV1,
  sha256: (bytes: Uint8Array) => string,
): PackPreviewHostOpenV1 {
  const { manifest, files } = draftPackage;
  if (manifest.build.status !== "succeeded") {
    throw new Error("Build the current Pack candidate before running the isolation check.");
  }
  const component = manifest.components[0];
  const profile = manifest.compatibility.renderProfiles[0];
  if (!component || !profile) {
    throw new Error("A built component and render profile are required to run the isolation check.");
  }

  const binding: PackPreviewBindingV1 = {
    workspaceId: manifest.identity.packId,
    workspaceRevision: 0,
    requestId: `isolation-${randomUUID()}`,
    candidateId: manifest.build.binding.candidateId,
    candidateRevision: manifest.build.binding.candidateRevision,
    candidateHash: manifest.build.binding.candidateHash,
    buildHash: manifest.build.buildHash,
    epoch: 1,
  };

  const filesByPath = new Map(files.map((file) => [file.path, file]));
  const recordsByPath = new Map(manifest.files.map((record) => [record.path, record]));
  const entryPath = `build/${component.componentId}.js`;
  const selectedOutputs = selectPackPreviewBuildOutputs(manifest.build.outputs, entryPath);
  if (!selectedOutputs.some((output) => output.path === entryPath)) {
    throw new Error(`The built Pack is missing its entry file (${entryPath}).`);
  }

  const resources: PackPreviewResourceV1[] = selectedOutputs.map((output) => {
    const file = filesByPath.get(output.path);
    const record = recordsByPath.get(output.path);
    if (!file || !record ||
        record.role !== output.role ||
        record.mime !== output.mime ||
        record.byteCount !== output.byteCount ||
        record.sha256 !== output.sha256 ||
        file.bytes.byteLength !== output.byteCount ||
        sha256(file.bytes) !== output.sha256) {
      throw new Error(`A Pack build file failed its hash check (${output.path}).`);
    }
    return {
      path: output.path,
      mimeType: output.mime,
      sha256: output.sha256,
      bytes: new Uint8Array(file.bytes),
    };
  });

  const dependencyAssets = manifest.bundledDependencyIcons
    .filter((icon) => component.dependencies.icons.some((reference) =>
      reference.packId === icon.packId && reference.iconId === icon.iconId))
    .map((icon) => icon.assetId);
  const {
    builtEntry: _builtEntry,
    sourceHash: _sourceHash,
    buildHash: _buildHash,
    ...componentFields
  } = component;
  const previewComponent = {
    ...componentFields,
    assetIds: [...new Set([...component.assetIds, ...dependencyAssets])],
  };
  const manifestAssets = new Map(manifest.assets.map((asset) => [asset.assetId, asset]));
  const receipts = new Map(manifest.references.map((receipt) => [receipt.evidenceId, receipt]));
  const assets: PackPreviewAssetV1[] = [];
  const surfaceAssets: PackSurfaceSnapshotV1["assets"] = [];

  for (const assetId of previewComponent.assetIds) {
    const asset = manifestAssets.get(assetId);
    const receipt = asset ? receipts.get(asset.evidenceId) : undefined;
    const file = asset ? filesByPath.get(asset.filePath) : undefined;
    const record = asset ? recordsByPath.get(asset.filePath) : undefined;
    if (!asset || !receipt || !file || !record ||
        receipt.assetId !== assetId ||
        receipt.review !== "reviewed" ||
        !receipt.supplyPurposes.includes("pack-asset") ||
        file.bytes.byteLength !== record.byteCount ||
        sha256(file.bytes) !== record.sha256) {
      throw new Error("A Pack preview asset is missing Pack permission or has an invalid hash.");
    }
    const handle = `asset-${randomUUID()}`;
    assets.push({
      assetId,
      handle,
      mimeType: record.mime,
      sha256: record.sha256,
      bytes: new Uint8Array(file.bytes),
    });
    surfaceAssets.push({ assetId, handle, sha256: record.sha256 });
  }

  const snapshot = packSurfaceSnapshotSchemaV1.parse({
    schemaVersion: 1,
    componentId: component.componentId,
    fixture: component.testFixtures[0]?.values ?? {},
    state: component.initialState,
    assets: surfaceAssets,
  });
  validatePackPreviewCommand({
    schemaVersion: 1,
    binding,
    kind: "render",
    snapshot,
  }, binding, previewComponent);

  return {
    binding,
    component: previewComponent,
    profile,
    build: manifest.build,
    entryPath,
    snapshot,
    resources,
    assets,
  };
}

export function createPackIsolationAcceptanceRunnerV1(
  options: PackIsolationAcceptanceRunnerOptionsV1,
): PackAcceptanceCheckRunnersV1["runIsolation"] {
  const sha256 = options.sha256 ?? defaultSha256;
  const timeoutMs = options.timeoutMs ?? packLimitsV1.previewDeadlineMs;

  return async (draftPackage, signal) => {
    if (signal.aborted) {
      return blockedResult("The isolation check was cancelled.");
    }

    let input: PackPreviewHostOpenV1;
    try {
      input = buildIsolationPreviewInput(draftPackage, sha256);
    } catch (error) {
      return blockedResult(
        error instanceof Error ? error.message : "The Pack candidate is not ready for isolation testing.",
      );
    }

    try {
      await options.closeExistingPreview?.();
    } catch (error) {
      return blockedResult(
        error instanceof Error ? error.message : "Close the active Pack preview before running the isolation check.",
      );
    }
    if (signal.aborted) {
      return blockedResult("The isolation check was cancelled.");
    }

    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    timer.unref?.();

    const releaseBinding = options.claimBinding(input.binding);
    let observedLease: PackPreviewProcessLeaseV1 | undefined;
    let closingRequested = false;
    let settled = false;
    let resolveReady!: (componentId: string) => void;
    let rejectReady!: (error: Error) => void;
    const readyPromise = new Promise<string>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // Prevent unhandled rejection if open() fails before awaiting readyPromise.
    readyPromise.catch(() => undefined);

    const failReady = (error: Error) => {
      if (settled) return;
      settled = true;
      rejectReady(error);
    };
    const onControllerAbort = () => {
      failReady(new Error(
        timedOut
          ? "The split-sandboxed Pack preview timed out before becoming ready."
          : "The isolation check was cancelled.",
      ));
    };
    controller.signal.addEventListener("abort", onControllerAbort, { once: true });

    const host = new PackPreviewHost({
      isolation: options.isolation,
      isCurrent: (binding) =>
        !controller.signal.aborted &&
        JSON.stringify(binding) === JSON.stringify(input.binding),
      isLeaseCurrent: options.isLeaseCurrent,
      onLease: (lease) => {
        observedLease = lease;
      },
      onEvent: (event) => {
        if (event.kind === "ready") {
          if (!settled) {
            settled = true;
            resolveReady(event.componentId);
          }
          return;
        }
        if (event.kind === "closed") {
          failReady(new Error(
            event.reason?.message || "The split-sandboxed Pack preview closed before becoming ready.",
          ));
        }
      },
      onClosed: (reason) => {
        if (!closingRequested) {
          failReady(new Error(`The split-sandboxed Pack preview closed (${reason}) before becoming ready.`));
        }
      },
      ...(options.now ? { now: options.now } : {}),
    });

    let handle: PackPreviewHostHandle | undefined;
    try {
      handle = await host.open(input);
      if (observedLease?.mode !== "split-sandboxed") {
        const mode = observedLease?.mode ?? null;
        return blockedResult(
          mode
            ? `Pack preview ran in ${mode} mode instead of split-sandboxed mode. Enable isolated Pack preview in Preview settings and retry.`
            : "The Pack preview host did not report an effective isolation mode.",
          mode,
        );
      }

      const readyComponentId = await readyPromise;
      closingRequested = true;
      await handle.close();
      handle = undefined;
      await host.close();

      if (signal.aborted) {
        return blockedResult("The isolation check was cancelled.");
      }

      const evidencePayload = {
        schemaVersion: 1,
        kind: "pack-preview-isolation-acceptance",
        effectiveMode: observedLease.mode,
        leaseIdentity: observedLease.identity,
        preferenceRevision: observedLease.preferenceRevision ?? null,
        binding: input.binding,
        buildHash: input.binding.buildHash,
        componentId: input.component.componentId,
        profileId: input.profile.profileId,
        readyComponentId,
        cleanupConfirmed: true,
        observedAt: new Date(options.now?.() ?? Date.now()).toISOString(),
      };

      return {
        status: "passing",
        reason: null,
        effectiveMode: "split-sandboxed",
        evidence: [{
          label: "split-sandboxed-preview-isolation",
          mime: "application/json",
          bytes: new TextEncoder().encode(JSON.stringify(evidencePayload, null, 2)),
        }],
        details: {
          effectiveMode: observedLease.mode,
          leaseIdentity: observedLease.identity,
          preferenceRevision: observedLease.preferenceRevision ?? null,
          buildHash: input.binding.buildHash,
          componentId: input.component.componentId,
          profileId: input.profile.profileId,
          readyComponentId,
          cleanupConfirmed: true,
        },
      };
    } catch (error) {
      if (signal.aborted) {
        return blockedResult("The isolation check was cancelled.");
      }
      if (timedOut) {
        return blockedResult(
          "The split-sandboxed Pack preview timed out before becoming ready.",
          observedLease?.mode ?? null,
        );
      }
      const message = error instanceof Error
        ? error.message
        : "The split-sandboxed Pack preview failed.";
      return blockedResult(
        message,
        observedLease?.mode ?? null,
      );
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      controller.signal.removeEventListener("abort", onControllerAbort);
      closingRequested = true;
      if (handle) {
        await handle.close().catch(() => undefined);
      }
      await host.close().catch(() => undefined);
      releaseBinding();
    }
  };
}
