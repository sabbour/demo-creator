import { createHash } from "node:crypto";
import { z } from "zod";
import { packHashSchema, packIdSchema, packLimitsIconCollectionV2 } from "./packs.js";

export const packBuildWorkerProtocolLimitsV1 = Object.freeze({
  frameBytes: 1024 * 1024,
  chunkBytes: 256 * 1024,
  transferBytes: 512 * 1024 * 1024,
});

export const packBuildWorkerBindingSchemaV1 = z.strictObject({
  requestId: packIdSchema,
  generation: z.number().int().positive(),
  workspaceId: packIdSchema,
  workspaceRevision: z.number().int().nonnegative(),
  candidateId: packIdSchema,
  candidateRevision: z.number().int().nonnegative(),
  candidateHash: packHashSchema,
  runtimeManifestHash: packHashSchema,
  previewEpoch: z.number().int().nonnegative(),
});
export type PackBuildWorkerBindingV1 = z.infer<typeof packBuildWorkerBindingSchemaV1>;

const transferHeaderSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    schemaVersion: z.literal(1), binding: packBuildWorkerBindingSchemaV1,
    kind: z.literal("transfer-start"), direction: z.enum(["request", "result"]),
    byteLength: z.number().int().min(1).max(packBuildWorkerProtocolLimitsV1.transferBytes),
    sha256: packHashSchema,
  }),
  z.strictObject({
    schemaVersion: z.literal(1), binding: packBuildWorkerBindingSchemaV1,
    kind: z.literal("transfer-chunk"), direction: z.enum(["request", "result"]),
    offset: z.number().int().min(0).max(packBuildWorkerProtocolLimitsV1.transferBytes),
    byteLength: z.number().int().min(1).max(packBuildWorkerProtocolLimitsV1.chunkBytes),
    sha256: packHashSchema,
  }),
  z.strictObject({
    schemaVersion: z.literal(1), binding: packBuildWorkerBindingSchemaV1,
    kind: z.literal("transfer-end"), direction: z.enum(["request", "result"]),
  }),
  z.strictObject({
    schemaVersion: z.literal(1), binding: packBuildWorkerBindingSchemaV1,
    kind: z.literal("execution-started"),
  }),
  z.strictObject({
    schemaVersion: z.literal(1), binding: packBuildWorkerBindingSchemaV1,
    kind: z.literal("progress"),
    completed: z.number().int().min(1).max(packLimitsIconCollectionV2.assets),
    total: z.number().int().min(1).max(packLimitsIconCollectionV2.assets),
  }),
  z.strictObject({
    schemaVersion: z.literal(1), binding: packBuildWorkerBindingSchemaV1,
    kind: z.literal("failure"), code: z.enum(["build-failed", "invalid-request"]),
    reason: z.string().min(1).max(4096),
  }),
]);
export type PackBuildWorkerHeaderV1 = z.infer<typeof transferHeaderSchema>;
export type PackBuildWorkerFrameV1 = { header: PackBuildWorkerHeaderV1; payload: Uint8Array };

const prefixBytes = 8;

export function encodePackBuildWorkerFrameV1(
  headerValue: PackBuildWorkerHeaderV1,
  payload: Uint8Array = new Uint8Array(),
): Uint8Array {
  const header = transferHeaderSchema.parse(headerValue);
  if (payload.byteLength > packBuildWorkerProtocolLimitsV1.chunkBytes ||
      (header.kind === "transfer-chunk"
        ? payload.byteLength !== header.byteLength || digest(payload) !== header.sha256
        : payload.byteLength !== 0)) {
    throw new Error("The Pack build worker frame payload is invalid.");
  }
  const json = new TextEncoder().encode(JSON.stringify(header));
  if (prefixBytes + json.byteLength + payload.byteLength > packBuildWorkerProtocolLimitsV1.frameBytes) {
    throw new Error("The Pack build worker frame exceeds its limit.");
  }
  const frame = new Uint8Array(prefixBytes + json.byteLength + payload.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, json.byteLength);
  view.setUint32(4, payload.byteLength);
  frame.set(json, prefixBytes);
  frame.set(payload, prefixBytes + json.byteLength);
  return frame;
}

export class PackBuildWorkerDecoderV1 {
  private pending: Uint8Array<ArrayBufferLike> = new Uint8Array();
  private expected: number | undefined;
  private lastBinding: PackBuildWorkerBindingV1 | undefined;

  getBinding(): PackBuildWorkerBindingV1 | undefined {
    return this.lastBinding;
  }

  push(chunk: Uint8Array): PackBuildWorkerFrameV1[] {
    if (!(chunk instanceof Uint8Array)) throw new Error("The Pack build worker data is invalid.");
    const result: PackBuildWorkerFrameV1[] = [];
    for (let offset = 0; offset < chunk.byteLength;) {
      const target = this.expected ?? prefixBytes;
      const count = Math.min(target - this.pending.byteLength, chunk.byteLength - offset);
      this.pending = join(this.pending, chunk.subarray(offset, offset + count));
      offset += count;
      if (this.pending.byteLength < prefixBytes) continue;
      if (this.expected === undefined) {
        const view = new DataView(this.pending.buffer, this.pending.byteOffset, prefixBytes);
        const headerBytes = view.getUint32(0);
        const payloadBytes = view.getUint32(4);
        const length = prefixBytes + headerBytes + payloadBytes;
        if (!headerBytes || length > packBuildWorkerProtocolLimitsV1.frameBytes ||
            payloadBytes > packBuildWorkerProtocolLimitsV1.chunkBytes) {
          throw new Error("The Pack build worker frame length is invalid.");
        }
        this.expected = length;
      }
      if (this.pending.byteLength !== this.expected) continue;
      const view = new DataView(this.pending.buffer, this.pending.byteOffset, prefixBytes);
      const headerBytes = view.getUint32(0);
      const payloadBytes = view.getUint32(4);
      const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(
        this.pending.subarray(prefixBytes, prefixBytes + headerBytes),
      ));
      const header = transferHeaderSchema.parse(parsed);
      this.lastBinding = header.binding;
      const payload = this.pending.slice(prefixBytes + headerBytes);
      if (header.kind === "transfer-chunk"
        ? payload.byteLength !== header.byteLength || payloadBytes !== header.byteLength || digest(payload) !== header.sha256
        : payloadBytes !== 0) {
        throw new Error("The Pack build worker frame payload is invalid.");
      }
      result.push({ header, payload });
      this.pending = new Uint8Array();
      this.expected = undefined;
    }
    return result;
  }

  finish(): void {
    if (this.pending.byteLength) throw new Error("The Pack build worker pipe ended mid-frame.");
  }
}

export function packBuildWorkerDigestV1(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function* packBuildWorkerTransferFramesV1(
  binding: PackBuildWorkerBindingV1,
  direction: "request" | "result",
  bytes: Uint8Array,
): IterableIterator<Uint8Array> {
  if (bytes.byteLength === 0 || bytes.byteLength > packBuildWorkerProtocolLimitsV1.transferBytes) {
    throw new Error("The Pack build worker transfer size is invalid.");
  }
  yield encodePackBuildWorkerFrameV1({
    schemaVersion: 1, binding, kind: "transfer-start", direction,
    byteLength: bytes.byteLength, sha256: packBuildWorkerDigestV1(bytes),
  });
  for (let offset = 0; offset < bytes.byteLength; offset += packBuildWorkerProtocolLimitsV1.chunkBytes) {
    const payload = bytes.subarray(offset, Math.min(offset + packBuildWorkerProtocolLimitsV1.chunkBytes, bytes.byteLength));
    yield encodePackBuildWorkerFrameV1({
      schemaVersion: 1, binding, kind: "transfer-chunk", direction,
      offset, byteLength: payload.byteLength, sha256: packBuildWorkerDigestV1(payload),
    }, payload);
  }
  yield encodePackBuildWorkerFrameV1({
    schemaVersion: 1, binding, kind: "transfer-end", direction,
  });
}

function join(left: Uint8Array, right: Uint8Array): Uint8Array {
  if (left.byteLength + right.byteLength > packBuildWorkerProtocolLimitsV1.frameBytes) {
    throw new Error("The Pack build worker frame exceeds its limit.");
  }
  const result = new Uint8Array(left.byteLength + right.byteLength);
  result.set(left);
  result.set(right, left.byteLength);
  return result;
}

function digest(bytes: Uint8Array): string {
  return packBuildWorkerDigestV1(bytes);
}
