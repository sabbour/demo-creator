import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  packBuildResultSchemaV1,
  packLimitsV1,
  type PackBuildResultV1,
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
import { validatePackPackageBytes, validatePackWorkspaceSnapshot } from "../shared/pack-validation.js";

type BuildPort = Pick<PackBuildService, "build">;

interface SerializedBuildRequest {
  binding: PackBuildWorkerBindingV1;
  snapshot: PackWorkspaceSnapshotV1;
  draftPackage: PackDraftPackageV1;
}

export class MxcPackBuildWorkerService implements BuildPort {
  private generation = 0;
  private active: object | undefined;
  private orphan: PackPreviewProcessLeaseV1 | undefined;

  constructor(
    private readonly isolation: PackPreviewIsolationPortV1,
    private readonly runtimeAcceptance: "pending" | "accepted" = "pending",
    private readonly verifyArtifacts: () => Promise<void> = async () => undefined,
  ) {}

  async build(
    snapshotValue: PackWorkspaceSnapshotV1,
    draftPackage: PackDraftPackageV1,
    signal: AbortSignal,
  ): Promise<PackBuildOutcomeV1> {
    if (this.runtimeAcceptance !== "accepted") {
      throw new PackPreviewIsolationUnavailableError(
        "runtime-acceptance-pending",
        "The isolated Pack build worker remains disabled until its acceptance gate is approved.",
      );
    }
    const reservation = this.reserve();
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) controller.abort();
    let lease: PackPreviewProcessLeaseV1 | undefined;
    let requestBytes: Uint8Array | undefined;
    let responseBytes: Uint8Array | undefined;
    let result: PackBuildOutcomeV1 | undefined;
    let error: unknown;
    let failed = false;
    try {
      await this.ensureOrphanClean();
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack build was cancelled.");
      }
      await this.verifyArtifacts();
      if (controller.signal.aborted) {
        throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack build was cancelled.");
      }
      const snapshot = validatePackWorkspaceSnapshot(snapshotValue, hash);
      const candidate = snapshot.candidate;
      if (!candidate) throw new Error("A Pack candidate is required before build.");
      const generation = ++this.generation;
      const binding = packBuildWorkerBindingSchemaV1.parse({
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
      if (controller.signal.aborted) throw new PackPreviewIsolationUnavailableError("cancelled", "The Pack build was cancelled.");
      const request: SerializedBuildRequest = { binding, snapshot, draftPackage };
      requestBytes = serialize(request);
      for (const frame of packBuildWorkerTransferFramesV1(binding, "request", requestBytes)) {
        await lease.pipe.write(frame, controller.signal);
      }
      responseBytes = await readTransfer(lease, binding, controller.signal);
      result = validateOutcome(deserialize(responseBytes), snapshot, draftPackage, binding);
    } catch (caught) {
      error = caught;
      failed = true;
    } finally {
      signal.removeEventListener("abort", onAbort);
      requestBytes?.fill(0);
      responseBytes?.fill(0);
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
          result = undefined;
        } else if (this.orphan === lease) {
          this.orphan = undefined;
        }
      }
      this.release(reservation);
    }
    if (failed) throw error;
    if (!result) throw new Error("The Pack build worker returned no result.");
    return result;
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
        const request = deserialize(requestBytes!) as SerializedBuildRequest;
        validateRequest(request, binding);
        const output = await builder.build(request.snapshot, request.draftPackage, signal);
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
): Promise<Uint8Array> {
  const decoder = new PackBuildWorkerDecoderV1();
  let bytes: Uint8Array | undefined;
  let expectedHash = "";
  let offset = 0;
  let complete = false;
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

function validateRequest(request: SerializedBuildRequest, binding: PackBuildWorkerBindingV1): void {
  if (!request || JSON.stringify(request.binding) !== JSON.stringify(binding) ||
      request.snapshot.workspaceId !== binding.workspaceId ||
      request.snapshot.revision !== binding.workspaceRevision ||
      request.snapshot.candidate?.candidateId !== binding.candidateId ||
      request.snapshot.candidate.revision !== binding.candidateRevision ||
      request.snapshot.candidate.contentHash !== binding.candidateHash ||
      request.draftPackage.manifest.runtimeManifestHash !== binding.runtimeManifestHash ||
      request.draftPackage.manifest.build.binding.candidateId !== binding.candidateId ||
      request.draftPackage.manifest.build.binding.candidateRevision !== binding.candidateRevision ||
      request.draftPackage.manifest.build.binding.candidateHash !== binding.candidateHash) {
    throw new Error("The Pack build worker request binding is invalid.");
  }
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
    if (totalBytes > packLimitsV1.outputBytes + packLimitsV1.sourceBytes) {
      throw new Error("The Pack build worker output exceeds its byte limit.");
    }
    fileMap.set(file.path, file.bytes);
  }
  const manifestBytes = new TextEncoder().encode(outcome.draftPackage.manifestYaml);
  const inspected = validatePackPackageBytes(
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
