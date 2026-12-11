import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, lstat, mkdir, open, opendir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  packBuildResultSchemaV1,
  packAuthorableFileRoleSchemaV1,
  packLimitsIconCollectionV2,
  packLimitsV1,
  packLimitsDependencyV1,
  packPathSchema,
  packSourceFileSchemaV1,
  type PackBuildResultV1,
  type PackSourceFileV1,
} from "../shared/packs.js";
import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";
import {
  PackBuildWorkerDecoderV1,
  encodePackBuildWorkerFrameV1,
  packBuildWorkerBindingSchemaV1,
  packBuildWorkerDigestV1,
  packBuildWorkerProtocolLimitsV1,
  packBuildWorkerTransferFramesV1,
  type PackBuildWorkerBindingV1,
} from "../shared/pack-build-worker-protocol.js";
import type { PackPreviewBindingV1 } from "../shared/pack-runtime.js";
import type { PackPreviewProcessLeaseV1 } from "../shared/pack-preview-process.js";
import type { PackBuildOutcomeV1, PackBuildService } from "./pack-build-service.js";
import type { PackDraftPackageV1 } from "./pack-store.js";
import {
  PackPreviewIsolationUnavailableError,
  type PackPreviewIsolationPortV1,
} from "./mxc-pack-preview-isolation.js";
import { validatePackPackageBytesForFormat, validatePackWorkspaceSnapshot } from "../shared/pack-validation.js";
import type {
  PackIconCollectionDraftPackageV2,
  PackIconCollectionWorkspaceSnapshotV2,
} from "../shared/pack-icon-collection.js";
import {
  packIconCollectionWorkspaceSnapshotSchemaV2,
} from "../shared/pack-icon-collection.js";
import {
  computePackContentHashV2IconCollection,
  parsePackManifestYamlForFormat,
  validatePackManifestV2IconCollection,
} from "../shared/pack-validation.js";
import type { PackIconStoredAssetV2 } from "./pack-icon-collection-store.js";
import { buildPackIconCollectionDraftPackage } from "./pack-icon-collection-workspace.js";

type BuildPort = Pick<PackBuildService, "build">;
export type PackChatToolWorkerStatusV1 = "running" | "idle" | "unavailable";
export type PackChatToolWorkerStatusListenerV1 =
  (status: PackChatToolWorkerStatusV1) => void;

interface SerializedBuildRequest {
  kind: "build";
  binding: PackBuildWorkerBindingV1;
  snapshot: PackWorkspaceSnapshotV1;
  draftPackage: PackDraftPackageV1;
}

export const packWorkspaceOperationSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("list") }),
  z.strictObject({ kind: z.literal("read"), path: packPathSchema }),
  z.strictObject({
    kind: z.literal("write"),
    path: packPathSchema,
    role: packAuthorableFileRoleSchemaV1,
    content: z.string().max(packLimitsV1.textBytes),
  }),
]);
export type PackWorkspaceOperationV1 = z.infer<typeof packWorkspaceOperationSchemaV1>;

interface SerializedWorkspaceRequest {
  kind: "workspace";
  binding: PackBuildWorkerBindingV1;
  snapshot: PackWorkspaceSnapshotV1;
  operation: PackWorkspaceOperationV1;
}

interface SerializedIconBuildRequest {
  kind: "icon-build";
  binding: PackBuildWorkerBindingV1;
  snapshot: PackIconCollectionWorkspaceSnapshotV2;
  assets: PackIconStoredAssetV2[];
}

interface SerializedIconWorkspaceRequest {
  kind: "icon-workspace";
  binding: PackBuildWorkerBindingV1;
  snapshot: PackIconCollectionWorkspaceSnapshotV2;
  files: PackSourceFileV1[];
  operation: PackWorkspaceOperationV1;
}

interface SerializedIconRunRequest {
  kind: "icon-run";
  binding: PackBuildWorkerBindingV1;
  snapshot: PackIconCollectionWorkspaceSnapshotV2;
  files: PackSourceFileV1[];
  entrypoint: string;
}

const maxIconRunLogBytes = 64 * 1024;
const packIconRunOutputFileSchemaV1 = z.strictObject({
  path: packPathSchema,
  content: z.string().max(packLimitsV1.textBytes),
});
const packIconRunResultSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  entrypoint: packPathSchema,
  exitCode: z.number().int().nullable(),
  stdout: z.string().max(maxIconRunLogBytes),
  stderr: z.string().max(maxIconRunLogBytes),
  outputs: z.array(packIconRunOutputFileSchemaV1).max(packLimitsV1.sourceFiles),
});
export type PackIconRunResultV1 = z.infer<typeof packIconRunResultSchemaV1>;

const packWorkspaceFileSchemaV1 = packSourceFileSchemaV1;
const packWorkspaceResultSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  operation: z.enum(["list", "read", "write"]),
  files: z.array(packWorkspaceFileSchemaV1).min(0).max(packLimitsV1.sourceFiles),
  result: z.union([
    z.strictObject({ kind: z.literal("list"), paths: z.array(packPathSchema) }),
    z.strictObject({
      kind: z.literal("read"),
      path: packPathSchema,
      content: z.string().max(packLimitsV1.textBytes),
    }),
    z.strictObject({ kind: z.literal("write"), path: packPathSchema }),
  ]),
});
export type PackWorkspaceOperationResultV1 = z.infer<typeof packWorkspaceResultSchemaV1>;

export class MxcPackBuildWorkerService implements BuildPort {
  private generation = 0;
  private active: object | undefined;
  private orphan: PackPreviewProcessLeaseV1 | undefined;

  constructor(
    private readonly isolation: PackPreviewIsolationPortV1,
    private readonly runtimeAcceptance: "pending" | "accepted" = "pending",
    private readonly verifyArtifacts: () => Promise<void> = async () => undefined,
    private readonly recordTiming: (event: string, details: Record<string, string | number>) => void =
      () => undefined,
  ) {}

  async build(
    snapshotValue: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
    signal: AbortSignal,
    onStatus?: PackChatToolWorkerStatusListenerV1,
    onExecutionStarted?: () => void,
  ): Promise<PackBuildOutcomeV1> {
    if (this.runtimeAcceptance !== "accepted") {
      onStatus?.("unavailable");
      throw new PackPreviewIsolationUnavailableError(
        "runtime-acceptance-pending",
        "The isolated Pack build worker remains disabled until its acceptance gate is approved.",
      );
    }
    let reservation: object;
    try {
      reservation = this.reserve();
    } catch (error) {
      onStatus?.("unavailable");
      throw error;
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) controller.abort();
    let lease: PackPreviewProcessLeaseV1 | undefined;
    let requestBytes: Uint8Array | undefined;
    let responseBytes: Uint8Array | undefined;
    let snapshot: PackWorkspaceSnapshotV1 | undefined;
    let binding: PackBuildWorkerBindingV1 | undefined;
    let error: unknown;
    let failed = false;
    try {
      await this.ensureOrphanClean();
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack build was cancelled.");
      }
      await this.verifyArtifacts();
      snapshot = validatePackWorkspaceSnapshot(snapshotValue, hash);
      const candidate = snapshot.candidate;
      if (!candidate) throw new Error("A Pack candidate is required before build.");
      const generation = ++this.generation;
      binding = packBuildWorkerBindingSchemaV1.parse({
        requestId: `build-${randomUUID()}`,
        generation,
        workspaceId: snapshot.workspaceId,
        workspaceRevision: snapshot.revision,
        candidateId: candidate.candidateId,
        candidateRevision: candidate.revision,
        candidateHash: candidate.contentHash,
        runtimeManifestHash: draftPackage.manifest.runtimeManifestHash,
        previewEpoch: snapshot.revision,
      });
      const processBinding: PackPreviewBindingV1 = {
        workspaceId: binding.workspaceId,
        workspaceRevision: binding.workspaceRevision,
        requestId: binding.requestId,
        candidateId: binding.candidateId,
        candidateRevision: binding.candidateRevision,
        candidateHash: binding.candidateHash,
        buildHash: "0".repeat(64),
        epoch: binding.previewEpoch,
      };
      lease = await this.isolation.launch({ binding: processBinding, generation, signal: controller.signal });
      onStatus?.("running");
      if (controller.signal.aborted) throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack build was cancelled.");
      const request: SerializedBuildRequest = { kind: "build", binding, snapshot, draftPackage };
      requestBytes = serialize(request);
      for (const frame of packBuildWorkerTransferFramesV1(binding, "request", requestBytes)) {
        await lease.pipe.write(frame, controller.signal);
      }
      responseBytes = await readTransfer(lease, binding, controller.signal, undefined, onExecutionStarted);
    } catch (caught) {
      error = caught;
      failed = true;
    } finally {
      signal.removeEventListener("abort", onAbort);
      requestBytes?.fill(0);
      if (lease) {
        try { await lease.pipe.close(); } catch { /* The owning lease still terminates the process tree. */ }
        let terminated = false;
        try { terminated = await lease.terminateAndWait(); } catch { /* Retain the lease for cleanup retry. */ }
        if (!terminated) {
          this.orphan = lease;
          error = new PackPreviewIsolationUnavailableError(
            "cleanup-unconfirmed",
            `The Pack build worker tree did not stop.${failed ? ` Build failure: ${error instanceof Error ? error.message : String(error)}` : ""}`,
            failed ? { cause: error } : undefined,
          );
          failed = true;
        } else if (this.orphan === lease) {
          this.orphan = undefined;
        }
        onStatus?.(terminated ? "idle" : "unavailable");
      } else if (failed && !lease) {
        onStatus?.("unavailable");
      }
      this.release(reservation);
    }
    if (failed) {
      responseBytes?.fill(0);
      throw error;
    }
    if (!responseBytes || !snapshot || !binding) {
      responseBytes?.fill(0);
      throw new Error("The Pack build worker returned no result.");
    }
    try {
      return validateOutcome(deserialize(responseBytes), snapshot, draftPackage, binding);
    } finally {
      responseBytes.fill(0);
    }
  }

  async operateWorkspace(
    snapshotValue: PackWorkspaceSnapshotV1,
    operationValue: PackWorkspaceOperationV1,
    signal: AbortSignal,
    onStatus?: PackChatToolWorkerStatusListenerV1,
    onExecutionStarted?: () => void,
  ): Promise<PackWorkspaceOperationResultV1> {
    const phases = {
      verifyArtifactsMs: 0,
      isolationLaunchMs: 0,
      requestResponseMs: 0,
      terminateAndWaitMs: 0,
    };
    const now = () => performance.now();
    if (this.runtimeAcceptance !== "accepted") {
      onStatus?.("unavailable");
      throw new PackPreviewIsolationUnavailableError(
        "runtime-acceptance-pending",
        "The isolated Pack workspace worker remains disabled until its acceptance gate is approved.",
      );
    }
    let reservation: object;
    try {
      reservation = this.reserve();
    } catch (error) {
      onStatus?.("unavailable");
      throw error;
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) controller.abort();
    let lease: PackPreviewProcessLeaseV1 | undefined;
    let requestBytes: Uint8Array | undefined;
    let responseBytes: Uint8Array | undefined;
    let snapshot: PackWorkspaceSnapshotV1 | undefined;
    let binding: PackBuildWorkerBindingV1 | undefined;
    let operation: PackWorkspaceOperationV1 | undefined;
    let error: unknown;
    let failed = false;
    try {
      await this.ensureOrphanClean();
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack workspace operation was cancelled.");
      }
      const verifyStartedAt = now();
      await this.verifyArtifacts();
      phases.verifyArtifactsMs = now() - verifyStartedAt;
      let requestResponseStartedAt = 0;
      snapshot = validatePackWorkspaceSnapshot(snapshotValue, hash);
      const candidate = snapshot.candidate;
      if (!candidate) throw new Error("A Pack candidate is required before using workspace tools.");
      operation = packWorkspaceOperationSchemaV1.parse(operationValue);
      validateWorkspaceInventory(candidate.output.files);
      const generation = ++this.generation;
      binding = createWorkspaceBinding(snapshot, generation);
      const processBinding: PackPreviewBindingV1 = {
        workspaceId: binding.workspaceId,
        workspaceRevision: binding.workspaceRevision,
        requestId: binding.requestId,
        candidateId: binding.candidateId,
        candidateRevision: binding.candidateRevision,
        candidateHash: binding.candidateHash,
        buildHash: "0".repeat(64),
        epoch: binding.previewEpoch,
      };
      const launchStartedAt = now();
      lease = await this.isolation.launch({ binding: processBinding, generation, signal: controller.signal });
      phases.isolationLaunchMs = now() - launchStartedAt;
      requestResponseStartedAt = now();
      onStatus?.("running");
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack workspace operation was cancelled.");
      }
      const request: SerializedWorkspaceRequest = { kind: "workspace", binding, snapshot, operation };
      requestBytes = serialize(request);
      for (const frame of packBuildWorkerTransferFramesV1(binding, "request", requestBytes)) {
        await lease.pipe.write(frame, controller.signal);
      }
      responseBytes = await readTransfer(lease, binding, controller.signal, undefined, onExecutionStarted);
      phases.requestResponseMs = now() - requestResponseStartedAt;
    } catch (caught) {
      error = caught;
      failed = true;
    } finally {
      signal.removeEventListener("abort", onAbort);
      requestBytes?.fill(0);
      if (lease) {
        try { await lease.pipe.close(); } catch { /* The owning lease still terminates the process tree. */ }
        let terminated = false;
        const terminationStartedAt = now();
        try { terminated = await lease.terminateAndWait(); } catch { /* Retain the lease for cleanup retry. */ }
        phases.terminateAndWaitMs = now() - terminationStartedAt;
        if (!terminated) {
          this.orphan = lease;
          error = new PackPreviewIsolationUnavailableError(
            "cleanup-unconfirmed",
            `The Pack workspace worker tree did not stop.${failed ? ` Operation failure: ${error instanceof Error ? error.message : String(error)}` : ""}`,
            failed ? { cause: error } : undefined,
          );
          failed = true;
        } else if (this.orphan === lease) {
          this.orphan = undefined;
        }
        onStatus?.(terminated ? "idle" : "unavailable");
      } else if (failed && !lease) {
        onStatus?.("unavailable");
      }
      this.release(reservation);
      try {
        this.recordTiming("workspace-worker-timing", {
          phase: "verifyArtifacts,isolationLaunch,requestResponse,terminateAndWait",
          operation: typeof operationValue === "object" && operationValue !== null &&
            "kind" in operationValue ? String(operationValue.kind) : "unknown",
          verifyArtifactsMs: Math.round(phases.verifyArtifactsMs),
          isolationLaunchMs: Math.round(phases.isolationLaunchMs),
          requestResponseMs: Math.round(phases.requestResponseMs),
          terminateAndWaitMs: Math.round(phases.terminateAndWaitMs),
        });
      } catch {}
    }
    if (failed) {
      responseBytes?.fill(0);
      throw error;
    }
    if (!responseBytes || !snapshot || !binding || !operation) {
      responseBytes?.fill(0);
      throw new Error("The Pack workspace worker returned no result.");
    }
    try {
      return validateWorkspaceOutcome(
        deserialize(responseBytes),
        snapshot.candidate!.output.files,
        operation,
      );
    } finally {
      responseBytes.fill(0);
    }
  }

  async operateIconWorkspace(
    snapshotValue: PackIconCollectionWorkspaceSnapshotV2,
    filesValue: readonly PackSourceFileV1[],
    operationValue: PackWorkspaceOperationV1,
    signal: AbortSignal,
    onStatus?: PackChatToolWorkerStatusListenerV1,
    onExecutionStarted?: () => void,
  ): Promise<PackWorkspaceOperationResultV1> {
    if (this.runtimeAcceptance !== "accepted") {
      onStatus?.("unavailable");
      throw new PackPreviewIsolationUnavailableError(
        "runtime-acceptance-pending",
        "The isolated icon Pack workspace worker remains disabled until its acceptance gate is approved.",
      );
    }
    let reservation: object;
    try {
      reservation = this.reserve();
    } catch (error) {
      onStatus?.("unavailable");
      throw error;
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) controller.abort();
    let lease: PackPreviewProcessLeaseV1 | undefined;
    let requestBytes: Uint8Array | undefined;
    let responseBytes: Uint8Array | undefined;
    let snapshot: PackIconCollectionWorkspaceSnapshotV2 | undefined;
    let files: PackSourceFileV1[] | undefined;
    let binding: PackBuildWorkerBindingV1 | undefined;
    let operation: PackWorkspaceOperationV1 | undefined;
    let error: unknown;
    let failed = false;
    try {
      await this.ensureOrphanClean();
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The icon Pack workspace operation was cancelled.");
      }
      await this.verifyArtifacts();
      snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse(snapshotValue);
      operation = packWorkspaceOperationSchemaV1.parse(operationValue);
      files = validateWorkspaceInventory(filesValue, 0);
      const generation = ++this.generation;
      binding = createIconWorkspaceBinding(snapshot, files, generation);
      lease = await this.isolation.launch({
        binding: {
          workspaceId: binding.workspaceId,
          workspaceRevision: binding.workspaceRevision,
          requestId: binding.requestId,
          candidateId: binding.candidateId,
          candidateRevision: binding.candidateRevision,
          candidateHash: binding.candidateHash,
          buildHash: "0".repeat(64),
          epoch: binding.previewEpoch,
        },
        generation,
        signal: controller.signal,
      });
      onStatus?.("running");
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The icon Pack workspace operation was cancelled.");
      }
      const request: SerializedIconWorkspaceRequest = {
        kind: "icon-workspace",
        binding,
        snapshot,
        files,
        operation,
      };
      requestBytes = serialize(request);
      for (const frame of packBuildWorkerTransferFramesV1(binding, "request", requestBytes)) {
        await lease.pipe.write(frame, controller.signal);
      }
      responseBytes = await readTransfer(lease, binding, controller.signal, undefined, onExecutionStarted);
    } catch (caught) {
      error = caught;
      failed = true;
    } finally {
      signal.removeEventListener("abort", onAbort);
      requestBytes?.fill(0);
      if (lease) {
        try { await lease.pipe.close(); } catch { /* The owning lease still terminates the process tree. */ }
        let terminated = false;
        try { terminated = await lease.terminateAndWait(); } catch { /* Retain the lease for cleanup retry. */ }
        if (!terminated) {
          this.orphan = lease;
          error = new PackPreviewIsolationUnavailableError(
            "cleanup-unconfirmed",
            `The icon Pack workspace worker tree did not stop.${failed ? ` Operation failure: ${error instanceof Error ? error.message : String(error)}` : ""}`,
            failed ? { cause: error } : undefined,
          );
          failed = true;
        } else if (this.orphan === lease) {
          this.orphan = undefined;
        }
        onStatus?.(terminated ? "idle" : "unavailable");
      } else if (failed && !lease) {
        onStatus?.("unavailable");
      }
      this.release(reservation);
    }
    if (failed) {
      responseBytes?.fill(0);
      throw error;
    }
    if (!responseBytes || !snapshot || !files || !binding || !operation) {
      responseBytes?.fill(0);
      throw new Error("The icon Pack workspace worker returned no result.");
    }
    try {
      return validateWorkspaceOutcome(
        deserialize(responseBytes),
        files,
        operation,
        0,
      );
    } finally {
      responseBytes.fill(0);
    }
  }

  async runIconWorkspace(
    snapshotValue: PackIconCollectionWorkspaceSnapshotV2,
    filesValue: readonly PackSourceFileV1[],
    entrypointValue: string,
    signal: AbortSignal,
    onStatus?: PackChatToolWorkerStatusListenerV1,
    onProgress?: (completed: number, total: number) => void,
    onExecutionStarted?: () => void,
  ): Promise<PackIconRunResultV1> {
    if (this.runtimeAcceptance !== "accepted") {
      onStatus?.("unavailable");
      throw new PackPreviewIsolationUnavailableError(
        "runtime-acceptance-pending",
        "The isolated icon Pack workspace runner remains disabled until its acceptance gate is approved.",
      );
    }
    let reservation: object;
    try {
      reservation = this.reserve();
    } catch (error) {
      onStatus?.("unavailable");
      throw error;
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) controller.abort();
    let lease: PackPreviewProcessLeaseV1 | undefined;
    let requestBytes: Uint8Array | undefined;
    let responseBytes: Uint8Array | undefined;
    let snapshot: PackIconCollectionWorkspaceSnapshotV2 | undefined;
    let files: PackSourceFileV1[] | undefined;
    let entrypoint: string | undefined;
    let binding: PackBuildWorkerBindingV1 | undefined;
    let error: unknown;
    let failed = false;
    try {
      await this.ensureOrphanClean();
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The icon Pack workspace run was cancelled.");
      }
      await this.verifyArtifacts();
      snapshot = packIconCollectionWorkspaceSnapshotSchemaV2.parse(snapshotValue);
      entrypoint = parseRunnableTaskEntrypoint(entrypointValue);
      files = validateWorkspaceInventory(filesValue, 1);
      if (!files.some((file) => file.path === entrypoint)) {
        throw new Error("The Pack workspace entrypoint does not exist.");
      }
      if (files.some((file) => file.path === "out" || file.path.startsWith("out/"))) {
        throw new Error("Pack workspace input files cannot reside in the output directory.");
      }
      const generation = ++this.generation;
      binding = createIconRunBinding(snapshot, files, entrypoint, generation);
      lease = await this.isolation.launch({
        binding: {
          workspaceId: binding.workspaceId,
          workspaceRevision: binding.workspaceRevision,
          requestId: binding.requestId,
          candidateId: binding.candidateId,
          candidateRevision: binding.candidateRevision,
          candidateHash: binding.candidateHash,
          buildHash: "0".repeat(64),
          epoch: binding.previewEpoch,
        },
        generation,
        signal: controller.signal,
        timeoutMs: 0,
      });
      onStatus?.("running");
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The icon Pack workspace run was cancelled.");
      }
      const request: SerializedIconRunRequest = {
        kind: "icon-run",
        binding,
        snapshot,
        files,
        entrypoint,
      };
      requestBytes = serialize(request);
      for (const frame of packBuildWorkerTransferFramesV1(binding, "request", requestBytes)) {
        await lease.pipe.write(frame, controller.signal);
      }
      responseBytes = await readTransfer(lease, binding, controller.signal, onProgress, onExecutionStarted);
    } catch (caught) {
      error = caught;
      failed = true;
    } finally {
      signal.removeEventListener("abort", onAbort);
      requestBytes?.fill(0);
      if (lease) {
        try { await lease.pipe.close(); } catch { /* The owning lease still terminates the process tree. */ }
        let terminated = false;
        try { terminated = await lease.terminateAndWait(); } catch { /* Retain the lease for cleanup retry. */ }
        if (!terminated) {
          this.orphan = lease;
          error = new PackPreviewIsolationUnavailableError(
            "cleanup-unconfirmed",
            `The icon Pack workspace runner tree did not stop.${failed ? ` Run failure: ${error instanceof Error ? error.message : String(error)}` : ""}`,
            failed ? { cause: error } : undefined,
          );
          failed = true;
        } else if (this.orphan === lease) {
          this.orphan = undefined;
        }
        onStatus?.(terminated ? "idle" : "unavailable");
      } else if (failed && !lease) {
        onStatus?.("unavailable");
      }
      this.release(reservation);
    }
    if (failed) {
      responseBytes?.fill(0);
      throw error;
    }
    if (!responseBytes || !snapshot || !files || !entrypoint || !binding) {
      responseBytes?.fill(0);
      throw new Error("The icon Pack workspace runner returned no result.");
    }
    try {
      return validateIconRunOutcome(deserialize(responseBytes), entrypoint);
    } finally {
      responseBytes.fill(0);
    }
  }

  async buildIconCollection(
    snapshot: PackIconCollectionWorkspaceSnapshotV2,
    assets: PackIconStoredAssetV2[],
    signal: AbortSignal,
    onStatus?: PackChatToolWorkerStatusListenerV1,
    onExecutionStarted?: () => void,
  ): Promise<PackIconCollectionDraftPackageV2> {
    if (this.runtimeAcceptance !== "accepted") {
      onStatus?.("unavailable");
      throw new PackPreviewIsolationUnavailableError(
        "runtime-acceptance-pending",
        "The isolated icon Pack worker remains disabled until its acceptance gate is approved.",
      );
    }
    let reservation: object;
    try {
      reservation = this.reserve();
    } catch (error) {
      onStatus?.("unavailable");
      throw error;
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) controller.abort();
    let lease: PackPreviewProcessLeaseV1 | undefined;
    let requestBytes: Uint8Array | undefined;
    let responseBytes: Uint8Array | undefined;
    let binding: PackBuildWorkerBindingV1 | undefined;
    let error: unknown;
    let failed = false;
    try {
      await this.ensureOrphanClean();
      await this.verifyArtifacts();
      validateIconBuildInput(snapshot, assets);
      const generation = ++this.generation;
      binding = createIconBuildBinding(snapshot, assets, generation);
      lease = await this.isolation.launch({
        binding: {
          workspaceId: binding.workspaceId,
          workspaceRevision: binding.workspaceRevision,
          requestId: binding.requestId,
          candidateId: binding.candidateId,
          candidateRevision: binding.candidateRevision,
          candidateHash: binding.candidateHash,
          buildHash: "0".repeat(64),
          epoch: binding.previewEpoch,
        },
        generation,
        signal: controller.signal,
        timeoutMs: 0,
      });
      onStatus?.("running");
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The icon Pack build was cancelled.");
      }
      const request: SerializedIconBuildRequest = { kind: "icon-build", binding, snapshot, assets };
      requestBytes = serialize(request);
      for (const frame of packBuildWorkerTransferFramesV1(binding, "request", requestBytes)) {
        await lease.pipe.write(frame, controller.signal);
      }
      responseBytes = await readTransfer(lease, binding, controller.signal, undefined, onExecutionStarted);
    } catch (caught) {
      error = caught;
      failed = true;
    } finally {
      signal.removeEventListener("abort", onAbort);
      requestBytes?.fill(0);
      if (lease) {
        try { await lease.pipe.close(); } catch { /* The owning lease still terminates the process tree. */ }
        let terminated = false;
        try { terminated = await lease.terminateAndWait(); } catch { /* Retain the lease for cleanup retry. */ }
        if (!terminated) {
          this.orphan = lease;
          error = new PackPreviewIsolationUnavailableError(
            "cleanup-unconfirmed",
            `The icon Pack worker tree did not stop.${failed ? ` Build failure: ${error instanceof Error ? error.message : String(error)}` : ""}`,
            failed ? { cause: error } : undefined,
          );
          failed = true;
        } else if (this.orphan === lease) {
          this.orphan = undefined;
        }
        onStatus?.(terminated ? "idle" : "unavailable");
      } else if (failed && !lease) {
        onStatus?.("unavailable");
      }
      this.release(reservation);
    }
    if (failed) {
      responseBytes?.fill(0);
      throw error;
    }
    if (!responseBytes || !binding) {
      responseBytes?.fill(0);
      throw new Error("The icon Pack worker returned no result.");
    }
    try {
      return validateIconBuildOutcome(deserialize(responseBytes), snapshot, assets, binding);
    } finally {
      responseBytes.fill(0);
    }
  }

  async ensureReady(): Promise<void> {
    const reservation = this.reserve();
    try {
      await this.ensureOrphanClean();
    } finally {
      this.release(reservation);
    }
  }

  private reserve(): object {
    if (this.active) {
      throw new PackPreviewIsolationUnavailableError("inspection-unknown", "A Pack build worker is already active.");
    }
    return this.active = {};
  }

  private release(reservation: object): void {
    if (this.active === reservation) this.active = undefined;
  }

  private async ensureOrphanClean(): Promise<void> {
    if (this.orphan && !await this.cleanOrphan()) {
      throw new PackPreviewIsolationUnavailableError("cleanup-unconfirmed", "The previous Pack build worker may still be running.");
    }
  }

  private async cleanOrphan(): Promise<boolean> {
    if (!this.orphan) return true;
    try {
      await this.orphan.pipe.close();
      if (!await this.orphan.terminateAndWait()) return false;
      this.orphan = undefined;
      return true;
    } catch {
      return false;
    }
  }
}

export async function runPackBuildWorker(
  pipe: PackPreviewProcessLeaseV1["pipe"],
  builder: BuildPort,
  signal: AbortSignal,
  workspaceDirectory = process.cwd(),
): Promise<void> {
  const decoder = new PackBuildWorkerDecoderV1();
  let binding: PackBuildWorkerBindingV1 | undefined;
  let expectedBytes = 0;
  let offset = 0;
  let expectedHash = "";
  let requestBytes: Uint8Array | undefined;
  try {
    while (!signal.aborted) {
      const chunk = await pipe.read(signal);
      if (chunk === null) {
        decoder.finish();
        return;
      }
      const frames = decoder.push(chunk);
      for (let frameIndex = 0; frameIndex < frames.length; frameIndex += 1) {
        const frame = frames[frameIndex]!;
        const header = frame.header;
        if (!binding) {
          if (header.kind !== "transfer-start" || header.direction !== "request") {
            throw new Error("The Pack build worker expected a request start frame.");
          }
          binding = header.binding;
          expectedBytes = header.byteLength;
          expectedHash = header.sha256;
          requestBytes = new Uint8Array(expectedBytes);
          continue;
        }
        if (JSON.stringify(binding) !== JSON.stringify(header.binding)) {
          throw new Error("The Pack build worker binding changed.");
        }
        if (header.kind === "transfer-chunk" && header.direction === "request" &&
            header.offset === offset && offset + frame.payload.byteLength <= expectedBytes) {
          requestBytes!.set(frame.payload, offset);
          offset += frame.payload.byteLength;
          continue;
        }
        if (header.kind !== "transfer-end" || header.direction !== "request" ||
            offset !== expectedBytes || packBuildWorkerDigestV1(requestBytes!) !== expectedHash) {
          throw new Error("The Pack build worker request transfer is invalid.");
        }
        if (frameIndex !== frames.length - 1) {
          throw new Error("The Pack build worker received data after the request.");
        }
        decoder.finish();
        const request = deserialize(requestBytes!) as
          | SerializedBuildRequest
          | SerializedWorkspaceRequest
          | SerializedIconBuildRequest
          | SerializedIconWorkspaceRequest
          | SerializedIconRunRequest;
        validateRequest(request, binding);
        if (signal.aborted) {
          throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack build worker was cancelled.");
        }
        await pipe.write(
          encodePackBuildWorkerFrameV1({
            schemaVersion: 1,
            binding,
            kind: "execution-started",
          }),
          signal,
        );
        let progressWrites = Promise.resolve();
        const emitProgress = (completed: number, total: number) => {
          const frame = encodePackBuildWorkerFrameV1({
            schemaVersion: 1,
            binding: binding!,
            kind: "progress",
            completed,
            total,
          });
          progressWrites = progressWrites
            .then(() => pipe.write(frame, signal))
            .catch(() => {});
        };
        const output = request.kind === "build"
          ? await builder.build(request.snapshot, request.draftPackage, signal)
          : request.kind === "workspace"
            ? await runWorkspaceOperation(workspaceDirectory, request.snapshot, request.operation)
            : request.kind === "icon-workspace"
              ? await runWorkspaceOperationFiles(workspaceDirectory, request.files, request.operation, 0)
              : request.kind === "icon-run"
                ? await runIconEntrypoint(workspaceDirectory, request.files, request.entrypoint, signal, emitProgress)
                : buildPackIconCollectionDraftPackage(request.snapshot, request.assets);
        await progressWrites;
        const resultBytes = serialize(output);
        try {
          for (const responseFrame of packBuildWorkerTransferFramesV1(binding, "result", resultBytes)) {
            await pipe.write(responseFrame, signal);
          }
        } finally {
          resultBytes.fill(0);
        }
        return;
      }
    }
  } catch (error) {
    binding ??= decoder.getBinding();
    if (!signal.aborted && binding) {
      const frame = encodePackBuildWorkerFrameV1({
        schemaVersion: 1,
        binding,
        kind: "failure",
        code: "build-failed",
        reason: "The Pack build worker failed.",
      });
      try { await pipe.write(frame, signal); } catch { /* The owner terminates the worker after a pipe failure. */ }
    }
    throw error;
  } finally {
    requestBytes?.fill(0);
    try { await pipe.close(); } catch { /* The owner terminates the worker tree. */ }
  }
}

async function readTransfer(
  lease: PackPreviewProcessLeaseV1,
  expectedBinding: PackBuildWorkerBindingV1,
  signal: AbortSignal,
  onProgress?: (completed: number, total: number) => void,
  onExecutionStarted?: () => void,
): Promise<Uint8Array> {
  const decoder = new PackBuildWorkerDecoderV1();
  let bytes: Uint8Array | undefined;
  let expectedHash = "";
  let offset = 0;
  let complete = false;
  let executionStarted = false;
  let lastCompleted = 0;
  let declaredTotal: number | undefined;
  let progressEvents = 0;
  while (!signal.aborted) {
    const chunk = await lease.pipe.read(signal);
    if (chunk === null) {
      decoder.finish();
      if (complete && bytes) return bytes;
      throw new Error("The Pack build worker closed before returning a result.");
    }
    const frames = decoder.push(chunk);
    for (const frame of frames) {
      const header = frame.header;
      if (complete) throw new Error("The Pack build worker wrote data after its result.");
      if (JSON.stringify(header.binding) !== JSON.stringify(expectedBinding)) {
        throw new Error("The Pack build worker returned a stale binding.");
      }
      if (header.kind === "failure") throw new Error(header.reason);
      if (header.kind === "execution-started") {
        if (bytes || executionStarted) {
          throw new Error("The Pack build worker sent an unexpected execution acknowledgment.");
        }
        if (lease.mode === "non-sandboxed" ||
            lease.generation !== expectedBinding.generation ||
            lease.binding.workspaceId !== expectedBinding.workspaceId ||
            lease.binding.workspaceRevision !== expectedBinding.workspaceRevision ||
            lease.binding.requestId !== expectedBinding.requestId ||
            lease.binding.candidateId !== expectedBinding.candidateId ||
            lease.binding.candidateRevision !== expectedBinding.candidateRevision ||
            lease.binding.candidateHash !== expectedBinding.candidateHash ||
            lease.binding.epoch !== expectedBinding.previewEpoch) {
          throw new Error("The Pack build worker lease does not match the isolated execution.");
        }
        executionStarted = true;
        onExecutionStarted?.();
        continue;
      }
      if (header.kind === "progress") {
        if (!onProgress || bytes || header.completed < 1 || header.completed > header.total ||
            header.total > packLimitsIconCollectionV2.assets ||
            progressEvents >= packLimitsIconCollectionV2.assets ||
            (declaredTotal !== undefined && header.total !== declaredTotal) ||
            header.completed <= lastCompleted) {
          throw new Error("The Pack build worker progress frame is invalid.");
        }
        declaredTotal ??= header.total;
        lastCompleted = header.completed;
        progressEvents += 1;
        onProgress(header.completed, header.total);
        continue;
      }
      if (!bytes) {
        if (header.kind !== "transfer-start" || header.direction !== "result") {
          throw new Error("The Pack build worker result start frame is invalid.");
        }
        bytes = new Uint8Array(header.byteLength);
        expectedHash = header.sha256;
        continue;
      }
      if (header.kind === "transfer-chunk" && header.direction === "result" &&
          header.offset === offset && offset + frame.payload.byteLength <= bytes.byteLength) {
        bytes.set(frame.payload, offset);
        offset += frame.payload.byteLength;
        continue;
      }
      if (header.kind === "transfer-end" && header.direction === "result" &&
          offset === bytes.byteLength && packBuildWorkerDigestV1(bytes) === expectedHash) {
        complete = true;
        continue;
      }
      throw new Error("The Pack build worker result transfer is invalid.");
    }
  }
  throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack build was cancelled.");
}

function validateRequest(
  request:
    | SerializedBuildRequest
    | SerializedWorkspaceRequest
    | SerializedIconBuildRequest
    | SerializedIconWorkspaceRequest
    | SerializedIconRunRequest,
  binding: PackBuildWorkerBindingV1,
): void {
  if (!request || request.kind === undefined) {
    throw new Error("The Pack build worker request kind is invalid.");
  }
  if (!request || JSON.stringify(request.binding) !== JSON.stringify(binding) ||
      request.snapshot.workspaceId !== binding.workspaceId ||
      request.snapshot.revision !== binding.workspaceRevision) {
    throw new Error("The Pack build worker request binding is invalid.");
  }
  if (request.kind === "icon-build") {
    validateIconBuildInput(request.snapshot, request.assets);
    if (JSON.stringify(binding) !== JSON.stringify(
      createIconBuildBinding(request.snapshot, request.assets, binding.generation, binding.requestId),
    )) {
      throw new Error("The icon Pack worker request binding is invalid.");
    }
    return;
  }
  if (request.kind === "icon-workspace") {
    packIconCollectionWorkspaceSnapshotSchemaV2.parse(request.snapshot);
    packWorkspaceOperationSchemaV1.parse(request.operation);
    const files = validateWorkspaceInventory(request.files, 0);
    if (JSON.stringify(binding) !== JSON.stringify(
      createIconWorkspaceBinding(request.snapshot, files, binding.generation, binding.requestId),
    )) {
      throw new Error("The icon Pack workspace worker request binding is invalid.");
    }
    return;
  }
  if (request.kind === "icon-run") {
    packIconCollectionWorkspaceSnapshotSchemaV2.parse(request.snapshot);
    const entrypoint = parseRunnableTaskEntrypoint(request.entrypoint);
    const files = validateWorkspaceInventory(request.files, 1);
    if (!files.some((file) => file.path === entrypoint) ||
        files.some((file) => file.path === "out" || file.path.startsWith("out/"))) {
      throw new Error("The icon Pack workspace runner entrypoint is invalid.");
    }
    if (JSON.stringify(binding) !== JSON.stringify(
      createIconRunBinding(request.snapshot, files, entrypoint, binding.generation, binding.requestId),
    )) {
      throw new Error("The icon Pack workspace runner request binding is invalid.");
    }
    return;
  }
  if (
      request.snapshot.candidate?.candidateId !== binding.candidateId ||
      request.snapshot.candidate.revision !== binding.candidateRevision ||
      request.snapshot.candidate.contentHash !== binding.candidateHash ||
      (request.kind === "build" && (
        request.draftPackage.manifest.runtimeManifestHash !== binding.runtimeManifestHash ||
        request.draftPackage.manifest.build.binding.candidateId !== binding.candidateId ||
        request.draftPackage.manifest.build.binding.candidateRevision !== binding.candidateRevision ||
        request.draftPackage.manifest.build.binding.candidateHash !== binding.candidateHash
      )) ||
      (request.kind === "workspace" &&
        binding.runtimeManifestHash !== workspaceRuntimeManifestHash(request.snapshot))) {
    throw new Error("The Pack build worker request binding is invalid.");
  }
  if (request.kind === "workspace") {
    packWorkspaceOperationSchemaV1.parse(request.operation);
    validateWorkspaceInventory(request.snapshot.candidate!.output.files);
  } else if (request.kind !== "build") {
    throw new Error("The Pack build worker request kind is invalid.");
  }
}

async function runWorkspaceOperation(
  workspaceDirectory: string,
  snapshot: PackWorkspaceSnapshotV1,
  operation: PackWorkspaceOperationV1,
): Promise<PackWorkspaceOperationResultV1> {
  return runWorkspaceOperationFiles(workspaceDirectory, snapshot.candidate!.output.files, operation, 1);
}

async function runWorkspaceOperationFiles(
  workspaceDirectory: string,
  filesValue: readonly PackSourceFileV1[],
  operation: PackWorkspaceOperationV1,
  minFiles: number,
): Promise<PackWorkspaceOperationResultV1> {
  const files = validateWorkspaceInventory(filesValue, minFiles);
  const root = resolve(workspaceDirectory);
  for (const file of files) {
    const target = workspacePath(root, file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content, { encoding: "utf8", flag: "wx", mode: 0o600 });
  }
  if (operation.kind === "write") {
    const target = workspacePath(root, operation.path);
    const existing = files.find((file) => file.path === operation.path);
    if (existing && existing.role !== operation.role) {
      throw new Error("The Pack workspace file role cannot change.");
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, operation.content, { encoding: "utf8", flag: existing ? "w" : "wx", mode: 0o600 });
  }
  const paths = await listWorkspaceFiles(root);
  const expectedPaths = new Set(files.map((file) => file.path));
  if (operation.kind === "write") expectedPaths.add(operation.path);
  if (paths.length !== expectedPaths.size || paths.some((path) => !expectedPaths.has(path))) {
    throw new Error("The Pack workspace file inventory changed unexpectedly.");
  }
  const nextFiles: Array<z.infer<typeof packWorkspaceFileSchemaV1>> = [];
  for (const path of paths) {
    const target = workspacePath(root, path);
    const info = await lstat(target);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error("The Pack workspace contains a non-file entry.");
    }
    const bytes = await readFile(target);
    if (bytes.byteLength > packLimitsV1.textBytes) {
      throw new Error("The Pack workspace file exceeds its byte limit.");
    }
    nextFiles.push({
      path,
      role: operation.kind === "write" && operation.path === path
        ? operation.role
        : files.find((file) => file.path === path)!.role,
      content: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    });
  }
  const nextInventory = validateWorkspaceInventory(nextFiles, minFiles);
  if (operation.kind === "list") {
    return {
      schemaVersion: 1,
      operation: "list",
      files: nextInventory,
      result: { kind: "list", paths },
    };
  }
  if (operation.kind === "read") {
    const file = nextInventory.find((item) => item.path === operation.path);
    if (!file) throw new Error("The Pack workspace file does not exist.");
    return {
      schemaVersion: 1,
      operation: "read",
      files: nextInventory,
      result: { kind: "read", path: file.path, content: file.content },
    };
  }
  return {
    schemaVersion: 1,
    operation: "write",
    files: nextInventory,
    result: { kind: "write", path: operation.path },
  };
}

async function readBoundedRunnerOutputFile(target: string, maxAllowedBytes: number): Promise<Uint8Array> {
  const handle = await open(target, constants.O_RDONLY);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) {
      throw new Error("The icon Pack workspace runner output contains a linked or non-file entry.");
    }
    if (info.size > maxAllowedBytes) {
      throw new Error("The icon Pack workspace runner output exceeds its byte limit.");
    }
    const chunkSize = Math.min(64 * 1024, maxAllowedBytes + 1);
    const buffer = Buffer.allocUnsafe(chunkSize);
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(chunkSize, maxAllowedBytes - total + 1), null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxAllowedBytes) {
        throw new Error("The icon Pack workspace runner output exceeds its byte limit.");
      }
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await handle.close();
  }
}

async function listRunnerOutputFiles(root: string): Promise<string[]> {
  const maxDepth = 16;
  const maxPathLength = 240;
  const maxEntries = packLimitsV1.files;
  const files: string[] = [];
  let entries = 0;
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new Error("The icon Pack workspace runner output directory is invalid.");
  }
  const visit = async (directory: string, depth: number) => {
    if (depth > maxDepth) {
      throw new Error("The icon Pack workspace runner output exceeds its directory depth limit.");
    }
    const dir = await opendir(directory);
    for await (const entry of dir) {
      entries += 1;
      if (entries > maxEntries) {
        throw new Error("The icon Pack workspace runner output exceeds its directory entry limit.");
      }
      const target = resolve(directory, entry.name);
      if (!isWithin(root, target)) throw new Error("The Pack workspace path escaped its root.");
      if (entry.isSymbolicLink()) throw new Error("The Pack workspace contains a link.");
      const relPath = relative(root, target).split(sep).join("/");
      if (`out/${relPath}`.length > maxPathLength) {
        throw new Error("The icon Pack workspace runner output exceeds its path length limit.");
      }
      if (entry.isDirectory()) {
        const dirInfo = await lstat(target);
        if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) {
          throw new Error("The Pack workspace contains a link.");
        }
        await visit(target, depth + 1);
      } else if (entry.isFile()) {
        if (files.length >= packLimitsV1.sourceFiles) {
          throw new Error("The icon Pack workspace runner output exceeds its file count limit.");
        }
        files.push(relPath);
      } else {
        throw new Error("The Pack workspace contains an unsupported entry.");
      }
    }
  };
  await visit(root, 0);
  return files.sort((left, right) => left.localeCompare(right));
}

async function listWorkspaceFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const target = resolve(directory, entry.name);
      if (!isWithin(root, target)) throw new Error("The Pack workspace path escaped its root.");
      if (entry.isSymbolicLink()) throw new Error("The Pack workspace contains a link.");
      if (entry.isDirectory()) await visit(target);
      else if (entry.isFile()) files.push(relative(root, target).split(sep).join("/"));
      else throw new Error("The Pack workspace contains an unsupported entry.");
    }
  };
  await visit(root);
  return files.sort((left, right) => left.localeCompare(right));
}

function workspacePath(root: string, pathValue: string): string {
  const path = packPathSchema.parse(pathValue);
  const target = resolve(root, ...path.split("/"));
  if (!isWithin(root, target)) throw new Error("The Pack workspace path escaped its root.");
  return target;
}

function isWithin(root: string, target: string): boolean {
  const relativePath = relative(root, target);
  return relativePath !== "" && relativePath !== ".." &&
    !relativePath.startsWith(`..${sep}`);
}

function parseRunnableTaskEntrypoint(pathValue: string): string {
  const parsed = packPathSchema.parse(pathValue);
  if (parsed === "out" || parsed.startsWith("out/") || !/\.(?:mjs|cjs|js)$/u.test(parsed)) {
    throw new Error("Pack workspace runner requires a relative .js, .mjs, or .cjs entrypoint outside out/.");
  }
  return parsed;
}

function createIconRunBinding(
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
  files: readonly PackSourceFileV1[],
  entrypoint: string,
  generation: number,
  requestId = `icon-run-${randomUUID()}`,
): PackBuildWorkerBindingV1 {
  const candidateHash = hashJson([snapshot.workspaceId, snapshot.revision, files, entrypoint]);
  return packBuildWorkerBindingSchemaV1.parse({
    requestId,
    generation,
    workspaceId: snapshot.workspaceId,
    workspaceRevision: snapshot.revision,
    candidateId: `icon-run-${candidateHash.slice(0, 48)}`,
    candidateRevision: snapshot.revision,
    candidateHash,
    runtimeManifestHash: "0".repeat(64),
    previewEpoch: snapshot.revision,
  });
}

const packIconRunProgressSchemaV1 = z.strictObject({
  completed: z.number().int().min(1).max(packLimitsIconCollectionV2.assets),
  total: z.number().int().min(1).max(packLimitsIconCollectionV2.assets),
}).refine((value) => value.completed <= value.total);

async function runIconEntrypoint(
  workspaceDirectory: string,
  filesValue: readonly PackSourceFileV1[],
  entrypointValue: string,
  signal: AbortSignal,
  onProgress?: (completed: number, total: number) => void,
): Promise<PackIconRunResultV1> {
  const entrypoint = parseRunnableTaskEntrypoint(entrypointValue);
  const files = validateWorkspaceInventory(filesValue, 1);
  if (!files.some((file) => file.path === entrypoint) ||
      files.some((file) => file.path === "out" || file.path.startsWith("out/"))) {
    throw new Error("The Pack workspace entrypoint is invalid.");
  }
  const root = resolve(workspaceDirectory);
  for (const file of files) {
    const target = workspacePath(root, file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content, { encoding: "utf8", flag: "wx", mode: 0o600 });
  }
  const outDir = resolve(root, "out");
  await mkdir(outDir, { recursive: true });
  const entrypointTarget = workspacePath(root, entrypoint);
  const env: NodeJS.ProcessEnv = {
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    TEMP: root,
    TMP: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    ELECTRON_RUN_AS_NODE: "1",
    PACK_TASK_OUTPUT_DIR: "out",
    PACK_TASK_PROGRESS_FD: "3",
  };
  const { exitCode, stdout, stderr } = await new Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
  }>((resolveRun, rejectRun) => {
    const child = spawn(
      process.execPath,
      ["--preserve-symlinks", "--preserve-symlinks-main", entrypointTarget],
      { cwd: root, shell: false, windowsHide: true, env, stdio: ["ignore", "pipe", "pipe", "pipe"] },
    );
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const appendChunk = (chunks: Buffer[], current: number, chunk: Buffer): number => {
      if (current >= maxIconRunLogBytes) return current;
      const slice = chunk.subarray(0, maxIconRunLogBytes - current);
      chunks.push(slice);
      return current + slice.byteLength;
    };
    child.stdout?.on("data", (chunk: Buffer) => { stdoutBytes = appendChunk(stdoutChunks, stdoutBytes, chunk); });
    child.stderr?.on("data", (chunk: Buffer) => { stderrBytes = appendChunk(stderrChunks, stderrBytes, chunk); });
    const progressStream = child.stdio[3];
    let progressBuffer = "";
    let discardUntilNewline = false;
    let progressEvents = 0;
    let lastCompleted = 0;
    let declaredTotal: number | undefined;
    let progressClosed = !progressStream;
    let childExited = false;
    let exitResult: number | null = null;
    const maybeResolve = () => {
      if (!childExited || !progressClosed) return;
      signal.removeEventListener("abort", onAbort);
      if (signal.aborted) {
        rejectRun(new PackPreviewIsolationUnavailableError("cancelled", "The icon Pack workspace run was cancelled."));
        return;
      }
      resolveRun({
        exitCode: exitResult,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    };
    const handleProgressLine = (line: string) => {
      if (progressEvents >= packLimitsIconCollectionV2.assets || line.length > 1024) return;
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const parsed = packIconRunProgressSchemaV1.parse(JSON.parse(trimmed));
        if (declaredTotal !== undefined && parsed.total !== declaredTotal) return;
        if (parsed.completed > lastCompleted) {
          declaredTotal ??= parsed.total;
          lastCompleted = parsed.completed;
          progressEvents += 1;
          onProgress?.(parsed.completed, parsed.total);
        }
      } catch {
        // Ignore malformed or non-monotonic progress lines.
      }
    };
    if (progressStream && "on" in progressStream) {
      progressStream.on("data", (chunk: Buffer) => {
        if (progressEvents >= packLimitsIconCollectionV2.assets) return;
        progressBuffer += chunk.toString("utf8");
        let start = 0;
        let newline = progressBuffer.indexOf("\n", start);
        while (newline >= 0) {
          if (discardUntilNewline) {
            discardUntilNewline = false;
          } else {
            handleProgressLine(progressBuffer.slice(start, newline));
          }
          start = newline + 1;
          newline = progressBuffer.indexOf("\n", start);
        }
        progressBuffer = progressBuffer.slice(start);
        if (progressBuffer.length > 1024) {
          progressBuffer = "";
          discardUntilNewline = true;
        }
      });
      progressStream.once("close", () => {
        if (!discardUntilNewline && progressBuffer) handleProgressLine(progressBuffer);
        progressBuffer = "";
        progressClosed = true;
        maybeResolve();
      });
    }
    const onAbort = () => { child.kill(); };
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) child.kill();
    child.once("error", (err) => {
      signal.removeEventListener("abort", onAbort);
      rejectRun(err);
    });
    child.once("close", (code) => {
      childExited = true;
      exitResult = code;
      maybeResolve();
    });
  });

  const outPaths = await listRunnerOutputFiles(outDir);
  const outputs: Array<{ path: string; content: string }> = [];
  let totalOutputBytes = 0;
  for (const relPath of outPaths) {
    const target = workspacePath(outDir, relPath);
    const linkInfo = await lstat(target);
    if (!linkInfo.isFile() || linkInfo.isSymbolicLink() || linkInfo.nlink !== 1) {
      throw new Error("The icon Pack workspace runner output contains a linked or non-file entry.");
    }
    const maxAllowed = Math.min(packLimitsV1.textBytes, packLimitsV1.sourceBytes - totalOutputBytes);
    const bytes = await readBoundedRunnerOutputFile(target, maxAllowed);
    totalOutputBytes += bytes.byteLength;
    outputs.push({
      path: packPathSchema.parse(`out/${relPath}`),
      content: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    });
  }
  return {
    schemaVersion: 1,
    entrypoint,
    exitCode,
    stdout,
    stderr,
    outputs,
  };
}

function validateIconRunOutcome(value: unknown, entrypoint: string): PackIconRunResultV1 {
  const result = packIconRunResultSchemaV1.parse(value);
  if (result.entrypoint !== entrypoint || !parseRunnableTaskEntrypoint(result.entrypoint)) {
    throw new Error("The icon Pack workspace runner returned a different entrypoint.");
  }
  const paths = new Set<string>();
  let totalBytes = 0;
  for (const output of result.outputs) {
    if (!output.path.startsWith("out/") || paths.has(output.path)) {
      throw new Error("The icon Pack workspace runner returned an invalid output path.");
    }
    paths.add(output.path);
    totalBytes += Buffer.byteLength(output.content, "utf8");
    if (totalBytes > packLimitsV1.sourceBytes) {
      throw new Error("The icon Pack workspace runner output exceeds its total byte limit.");
    }
  }
  return result;
}

function validateOutcome(
  value: unknown,
  snapshot: PackWorkspaceSnapshotV1,
  inputPackage: PackDraftPackageV1,
  binding: PackBuildWorkerBindingV1,
): PackBuildOutcomeV1 {
  if (!value || typeof value !== "object") throw new Error("The Pack build worker result is invalid.");
  const outcome = value as PackBuildOutcomeV1;
  const result = packBuildResultSchemaV1.parse(outcome.result);
  if (!outcome.draftPackage || !Array.isArray(outcome.draftPackage.files) ||
      outcome.draftPackage.files.length > packLimitsV1.files ||
      result.binding.candidateId !== binding.candidateId ||
      result.binding.candidateRevision !== binding.candidateRevision ||
      result.binding.candidateHash !== binding.candidateHash ||
      result.binding.runtimeManifestHash !== binding.runtimeManifestHash ||
      outcome.draftPackage.manifest.runtimeManifestHash !== binding.runtimeManifestHash) {
    throw new Error("The Pack build worker result binding is invalid.");
  }
  const fileMap = new Map<string, Uint8Array>();
  let totalBytes = 0;
  for (const file of outcome.draftPackage.files) {
    if (!(file.bytes instanceof Uint8Array) || fileMap.has(file.path)) {
      throw new Error("The Pack build worker returned an invalid file inventory.");
    }
    totalBytes += file.bytes.byteLength;
    if (totalBytes > packLimitsDependencyV1.packageBytes) {
      throw new Error("The Pack build worker output exceeds its byte limit.");
    }
    fileMap.set(file.path, file.bytes);
  }
  const manifestBytes = new TextEncoder().encode(outcome.draftPackage.manifestYaml);
  const inspected = validatePackPackageBytesForFormat(
    manifestBytes,
    outcome.draftPackage.files.map((file) => ({ ...file, kind: "file" as const })),
    hash,
  );
  if (!isDeepStrictEqual(inspected.manifest, outcome.draftPackage.manifest)) {
    throw new Error("The Pack build worker manifest does not match its files.");
  }
  if (result.status === "succeeded") {
    const calculated = hashJson([
      result.binding,
      result.outputs.map((output) => [output.path, output.byteCount, output.sha256]),
    ]);
    if (calculated !== result.buildHash) throw new Error("The Pack build worker hash is invalid.");
    for (const output of result.outputs) {
      const bytes = fileMap.get(output.path);
      if (!bytes || bytes.byteLength !== output.byteCount || hash(bytes) !== output.sha256) {
        throw new Error("The Pack build worker output bytes do not match their hashes.");
      }
    }
  } else if (result.outputs.length !== 0) {
    throw new Error("A failed Pack build worker result contains executable output.");
  }
  if (snapshot.workspaceId !== binding.workspaceId ||
      inputPackage.manifest.build.binding.candidateHash !== binding.candidateHash) {
    throw new Error("The Pack build worker result is stale.");
  }
  return { result, draftPackage: outcome.draftPackage };
}

function createWorkspaceBinding(
  snapshot: PackWorkspaceSnapshotV1,
  generation: number,
): PackBuildWorkerBindingV1 {
  const candidate = snapshot.candidate!;
  return packBuildWorkerBindingSchemaV1.parse({
    requestId: `workspace-${randomUUID()}`,
    generation,
    workspaceId: snapshot.workspaceId,
    workspaceRevision: snapshot.revision,
    candidateId: candidate.candidateId,
    candidateRevision: candidate.revision,
    candidateHash: candidate.contentHash,
    runtimeManifestHash: workspaceRuntimeManifestHash(snapshot),
    previewEpoch: snapshot.revision,
  });
}

function createIconWorkspaceBinding(
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
  files: readonly PackSourceFileV1[],
  generation: number,
  requestId = `icon-workspace-${randomUUID()}`,
): PackBuildWorkerBindingV1 {
  const candidateHash = hashJson([snapshot.workspaceId, snapshot.revision, files]);
  return packBuildWorkerBindingSchemaV1.parse({
    requestId,
    generation,
    workspaceId: snapshot.workspaceId,
    workspaceRevision: snapshot.revision,
    candidateId: `icon-workspace-${candidateHash.slice(0, 48)}`,
    candidateRevision: snapshot.revision,
    candidateHash,
    runtimeManifestHash: "0".repeat(64),
    previewEpoch: snapshot.revision,
  });
}

function createIconBuildBinding(
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
  assets: PackIconStoredAssetV2[],
  generation: number,
  requestId = `icon-build-${randomUUID()}`,
): PackBuildWorkerBindingV1 {
  const candidateHash = hashJson([snapshot, assets.map((asset) => [
    asset.assetId,
    hash(asset.original),
    asset.license ? hash(asset.license) : null,
  ])]);
  return packBuildWorkerBindingSchemaV1.parse({
    requestId,
    generation,
    workspaceId: snapshot.workspaceId,
    workspaceRevision: snapshot.revision,
    candidateId: `icon-candidate-${candidateHash.slice(0, 48)}`,
    candidateRevision: 0,
    candidateHash,
    runtimeManifestHash: "0".repeat(64),
    previewEpoch: snapshot.revision,
  });
}

function validateIconBuildInput(
  snapshotValue: unknown,
  assetsValue: unknown,
): asserts snapshotValue is PackIconCollectionWorkspaceSnapshotV2 {
  packIconCollectionWorkspaceSnapshotSchemaV2.parse(snapshotValue);
  const assets = z.array(z.strictObject({
    assetId: z.string().min(1).max(128),
    original: z.instanceof(Uint8Array),
    license: z.instanceof(Uint8Array).nullable(),
  })).max(packLimitsIconCollectionV2.assets).parse(assetsValue);
  let bytes = 0;
  for (const asset of assets) {
    bytes += asset.original.byteLength + (asset.license?.byteLength ?? 0);
    if (bytes > packBuildWorkerProtocolLimitsV1.transferBytes) {
      throw new Error("The icon Pack worker input exceeds its transfer limit.");
    }
  }
}

function validateIconBuildOutcome(
  value: unknown,
  snapshot: PackIconCollectionWorkspaceSnapshotV2,
  assets: PackIconStoredAssetV2[],
  binding: PackBuildWorkerBindingV1,
): PackIconCollectionDraftPackageV2 {
  if (JSON.stringify(binding) !== JSON.stringify(createIconBuildBinding(
    snapshot,
    assets,
    binding.generation,
    binding.requestId,
  ))) {
    throw new Error("The icon Pack worker output binding is stale.");
  }
  if (!value || typeof value !== "object") throw new Error("The icon Pack worker result is invalid.");
  const draft = value as PackIconCollectionDraftPackageV2;
  if (!draft.manifest || typeof draft.manifestYaml !== "string" ||
      !Array.isArray(draft.files) || draft.files.length > packLimitsIconCollectionV2.files) {
    throw new Error("The icon Pack worker returned an invalid package.");
  }
  let bytes = 0;
  const files = new Map<string, Uint8Array>();
  for (const file of draft.files) {
    if (!file || typeof file.path !== "string" || !(file.bytes instanceof Uint8Array) ||
        files.has(file.path) || file.bytes.byteLength > 32 * 1024 * 1024) {
      throw new Error("The icon Pack worker returned an invalid file inventory.");
    }
    bytes += file.bytes.byteLength;
    if (bytes > packBuildWorkerProtocolLimitsV1.transferBytes) {
      throw new Error("The icon Pack worker output exceeds its transfer limit.");
    }
    files.set(file.path, file.bytes);
  }
  const manifest = validatePackManifestV2IconCollection(draft.manifest, hash);
  const parsed = parsePackManifestYamlForFormat(draft.manifestYaml, hash);
  if (parsed.schemaVersion !== 2 || parsed.kind !== "icon-collection" ||
      !isDeepStrictEqual(parsed, manifest) ||
      manifest.identity.packId !== snapshot.brief.product.productId ||
      manifest.identity.version !== snapshot.brief.version) {
    throw new Error("The icon Pack worker manifest does not match the task.");
  }
  const manifestPaths = new Set(manifest.files.map((file) => file.path));
  if (files.size !== manifestPaths.size ||
      [...files.keys()].some((path) => !manifestPaths.has(path))) {
    throw new Error("The icon Pack worker file inventory does not match its manifest.");
  }
  const selected = snapshot.assets.filter((asset) => asset.selected);
  if (manifest.references.length !== selected.length ||
      manifest.assets.length !== selected.length) {
    throw new Error("The icon Pack worker asset inventory is stale.");
  }
  for (const asset of selected) {
    const stored = assets.find((item) => item.assetId === asset.assetId);
    const receipt = manifest.references.find((item) => item.assetId === asset.assetId);
    const record = manifest.assets.find((item) => item.assetId === asset.assetId);
    const original = files.get(asset.receipt.filePath);
    if (!stored || !receipt || !record || !original ||
        !isDeepStrictEqual(receipt, asset.receipt) ||
        hash(stored.original) !== asset.receipt.sha256 ||
        hash(original) !== asset.receipt.sha256 ||
        record.evidenceId !== receipt.evidenceId) {
      throw new Error("The icon Pack worker changed selected source evidence.");
    }
  }
  const contentHash = computePackContentHashV2IconCollection(
    new TextEncoder().encode(draft.manifestYaml),
    manifest.files,
    hash,
  );
  if (!contentHash || !manifest.files.every((file) => {
    const bytes = files.get(file.path);
    return bytes && bytes.byteLength === file.byteCount && hash(bytes) === file.sha256;
  })) {
    throw new Error("The icon Pack worker output bytes do not match their manifest.");
  }
  return draft;
}

function workspaceRuntimeManifestHash(snapshot: PackWorkspaceSnapshotV1): string {
  return hashJson([
    snapshot.candidate!.contentHash,
    snapshot.candidate!.output.compatibility,
  ]);
}

function validateWorkspaceInventory(
  filesValue: unknown,
  minFiles = 1,
): Array<z.infer<typeof packWorkspaceFileSchemaV1>> {
  const files = z.array(packWorkspaceFileSchemaV1).min(minFiles).max(packLimitsV1.sourceFiles).parse(filesValue);
  const paths = new Set<string>();
  let totalBytes = 0;
  for (const file of files) {
    if (paths.has(file.path)) throw new Error("The Pack workspace file inventory contains a duplicate path.");
    paths.add(file.path);
    totalBytes += Buffer.byteLength(file.content, "utf8");
    if (totalBytes > packLimitsV1.sourceBytes) {
      throw new Error("The Pack workspace exceeds its byte limit.");
    }
  }
  return files.slice().sort((left, right) => left.path.localeCompare(right.path));
}

function validateWorkspaceOutcome(
  value: unknown,
  baselineValue: unknown,
  operation: PackWorkspaceOperationV1,
  minFiles = 1,
): PackWorkspaceOperationResultV1 {
  const baseline = validateWorkspaceInventory(baselineValue, minFiles);
  const result = packWorkspaceResultSchemaV1.parse(value);
  const files = validateWorkspaceInventory(result.files, minFiles);
  if (result.operation !== operation.kind || result.result.kind !== operation.kind) {
    throw new Error("The Pack workspace worker returned a different operation.");
  }
  const before = new Map(baseline.map((file) => [file.path, file]));
  const after = new Map(files.map((file) => [file.path, file]));
  if (operation.kind === "list") {
    if (result.result.kind !== "list" ||
        !isDeepStrictEqual(result.result.paths, files.map((file) => file.path))) {
      throw new Error("The Pack workspace listing does not match its files.");
    }
  } else if (operation.kind === "read") {
    const file = after.get(operation.path);
    if (!file || result.result.kind !== "read" ||
        result.result.path !== operation.path || result.result.content !== file.content) {
      throw new Error("The Pack workspace read result is invalid.");
    }
  } else {
    const file = after.get(operation.path);
    if (!file || result.result.kind !== "write" || result.result.path !== operation.path ||
        file.role !== operation.role || file.content !== operation.content) {
      throw new Error("The Pack workspace write result is invalid.");
    }
  }
  if (operation.kind !== "write" && !isDeepStrictEqual(files, baseline)) {
    throw new Error("The Pack workspace read-only operation changed files.");
  }
  if (operation.kind === "write") {
    if (after.size !== before.size && after.size !== before.size + 1) {
      throw new Error("The Pack workspace write created an invalid file inventory.");
    }
    for (const [path, file] of before) {
      if (path !== operation.path && !isDeepStrictEqual(after.get(path), file)) {
        throw new Error("The Pack workspace write changed another file.");
      }
    }
    if (before.has(operation.path) && after.size !== before.size) {
      throw new Error("The Pack workspace write changed the file count.");
    }
  }
  return { ...result, files };
}

function serialize(value: unknown): Uint8Array {
  const json = JSON.stringify(value, function (key, item) {
    const bytes = item instanceof Uint8Array ? item : this[key] instanceof Uint8Array ? this[key] : undefined;
    return bytes ? { __packBytesV1: Buffer.from(bytes).toString("base64") } : item;
  });
  const bytes = new TextEncoder().encode(json);
  if (bytes.byteLength > packBuildWorkerProtocolLimitsV1.transferBytes) {
    throw new Error("The Pack build worker transfer exceeds its byte limit.");
  }
  return bytes;
}

function deserialize(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes), (_key, value) => {
    if (value && typeof value === "object" && Object.keys(value).length === 1 &&
        typeof value.__packBytesV1 === "string" &&
        value.__packBytesV1.length <= packBuildWorkerProtocolLimitsV1.transferBytes * 2) {
      return new Uint8Array(Buffer.from(value.__packBytesV1, "base64"));
    }
    return value;
  });
}

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hashJson(value: unknown): string {
  return hash(new TextEncoder().encode(JSON.stringify(value)));
}
