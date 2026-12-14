import { createHash } from "node:crypto";
import { z } from "zod";
import {
  packHashSchema,
  packIdSchema,
  packPathSchema,
  packLimitsDependencyV1,
  packJsonValueSchema,
} from "./packs.js";
import {
  packPreviewBindingSchemaV1,
  packPreviewCommandSchemaV1,
  packPreviewEventSchemaV1,
  type PackPreviewBindingV1,
  type PackPreviewCommandV1,
} from "./pack-runtime.js";
import {
  packPreviewLayoutSchemaV1,
  type PackPreviewLayoutV1,
} from "./pack-preview-layout.js";

export const packPreviewProcessLimitsV1 = Object.freeze({
  frameBytes: 1024 * 1024,
  resourceChunkBytes: 256 * 1024,
  eventsPerSecond: 64,
  resourcesBytes: packLimitsDependencyV1.packageBytes,
});

const envelope = { schemaVersion: z.literal(1), binding: packPreviewBindingSchemaV1 };
const resourceIdSchema = packIdSchema;
export const packPreviewConsumerExampleSchemaV1 = z.strictObject({
  index: z.number().int().nonnegative().max(127),
  componentFixtures: z.record(packIdSchema, packJsonValueSchema),
  profileId: packIdSchema.optional(),
  stateId: packIdSchema.optional(),
});
const headerSchema = z.union([
  z.strictObject({ ...envelope, kind: z.literal("command"), command: packPreviewCommandSchemaV1 }),
  z.strictObject({ ...envelope, kind: z.literal("event"), event: packPreviewEventSchemaV1 }),
  z.strictObject({ ...envelope, kind: z.literal("layout"), layout: packPreviewLayoutSchemaV1 }),
  z.strictObject({
    ...envelope,
    kind: z.literal("resource-start"),
    resourceId: resourceIdSchema,
    resourceKind: z.literal("output"),
    ownerId: packIdSchema,
    path: packPathSchema,
    mimeType: z.string().min(1).max(128),
    sha256: packHashSchema,
    byteLength: z.number().int().min(0).max(packPreviewProcessLimitsV1.resourcesBytes),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal("resource-start"),
    resourceId: resourceIdSchema,
    resourceKind: z.literal("asset"),
    ownerId: packIdSchema,
    path: packPathSchema,
    mimeType: z.string().min(1).max(128),
    sha256: packHashSchema,
    byteLength: z.number().int().min(0).max(packPreviewProcessLimitsV1.resourcesBytes),
    assetId: packIdSchema,
    handle: packIdSchema,
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal("resource-chunk"),
    resourceId: resourceIdSchema,
    offset: z.number().int().min(0).max(packPreviewProcessLimitsV1.resourcesBytes),
    byteLength: z.number().int().min(1).max(packPreviewProcessLimitsV1.resourceChunkBytes),
    sha256: packHashSchema,
  }),
  z.strictObject({ ...envelope, kind: z.literal("resource-end"), resourceId: resourceIdSchema }),
  z.strictObject({
    ...envelope,
    kind: z.literal("open"),
    component: z.unknown(),
    profile: z.unknown(),
    build: z.unknown(),
    entryPath: packPathSchema,
    snapshot: z.unknown(),
    consumerExample: packPreviewConsumerExampleSchemaV1.optional(),
  }),
]);

export type PackPreviewProcessHeaderV1 = z.infer<typeof headerSchema>;
export type { PackPreviewLayoutV1 };
export type PackPreviewProcessFrameV1 = {
  header: PackPreviewProcessHeaderV1;
  payload: Uint8Array;
};

const prefixBytes = 8;

export function encodePackPreviewProcessFrame(
  headerValue: PackPreviewProcessHeaderV1,
  payload: Uint8Array = new Uint8Array(),
): Uint8Array {
  const header = headerSchema.parse(headerValue);
  if (!(payload instanceof Uint8Array) || payload.byteLength > packPreviewProcessLimitsV1.resourceChunkBytes) {
    throw new Error("The Pack preview process payload exceeds its limit.");
  }
  if (header.kind === "resource-chunk") {
    if (payload.byteLength !== header.byteLength || digest(payload) !== header.sha256) {
      throw new Error("The Pack preview resource chunk does not match its header.");
    }
  } else if (payload.byteLength !== 0) {
    throw new Error("This Pack preview process frame cannot carry a binary payload.");
  }
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const frameBytes = prefixBytes + headerBytes.byteLength + payload.byteLength;
  if (frameBytes > packPreviewProcessLimitsV1.frameBytes) {
    throw new Error("The Pack preview process frame exceeds its limit.");
  }
  const frame = new Uint8Array(frameBytes);
  const view = new DataView(frame.buffer);
  view.setUint32(0, headerBytes.byteLength);
  view.setUint32(4, payload.byteLength);
  frame.set(headerBytes, prefixBytes);
  frame.set(payload, prefixBytes + headerBytes.byteLength);
  return frame;
}

export class PackPreviewProcessDecoderV1 {
  private pending: Uint8Array<ArrayBufferLike> = new Uint8Array();
  private expectedFrameBytes: number | undefined;

  push(chunk: Uint8Array): PackPreviewProcessFrameV1[] {
    if (!(chunk instanceof Uint8Array)) throw new Error("The Pack preview process data is invalid.");
    const output: PackPreviewProcessFrameV1[] = [];
    let offset = 0;
    while (offset < chunk.byteLength) {
      const target = this.expectedFrameBytes ?? prefixBytes;
      const take = Math.min(target - this.pending.byteLength, chunk.byteLength - offset);
      this.pending = concatenate(this.pending, chunk.subarray(offset, offset + take));
      offset += take;
      if (this.pending.byteLength < prefixBytes) continue;

      if (this.expectedFrameBytes === undefined) {
        const view = new DataView(this.pending.buffer, this.pending.byteOffset, prefixBytes);
        const headerBytes = view.getUint32(0);
        const payloadBytes = view.getUint32(4);
        if (headerBytes === 0 || headerBytes > packPreviewProcessLimitsV1.frameBytes ||
            payloadBytes > packPreviewProcessLimitsV1.resourceChunkBytes ||
            prefixBytes + headerBytes + payloadBytes > packPreviewProcessLimitsV1.frameBytes) {
          throw new Error("The Pack preview process frame length is invalid.");
        }
        this.expectedFrameBytes = prefixBytes + headerBytes + payloadBytes;
      }

      if (this.pending.byteLength !== this.expectedFrameBytes) continue;
      const view = new DataView(this.pending.buffer, this.pending.byteOffset, prefixBytes);
      const headerBytes = view.getUint32(0);
      const payloadBytes = view.getUint32(4);
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(
          this.pending.subarray(prefixBytes, prefixBytes + headerBytes),
        ));
      } catch {
        throw new Error("The Pack preview process header is invalid.");
      }
      const header = headerSchema.parse(parsed);
      const payload = this.pending.slice(prefixBytes + headerBytes);
      if (header.kind === "resource-chunk") {
        if (payloadBytes !== header.byteLength || digest(payload) !== header.sha256) {
          throw new Error("The Pack preview resource chunk is invalid.");
        }
      } else if (payloadBytes !== 0) {
        throw new Error("This Pack preview process frame cannot carry a binary payload.");
      }
      output.push({ header, payload });
      this.pending = new Uint8Array();
      this.expectedFrameBytes = undefined;
    }
    return output;
  }

  finish(): void {
    if (this.pending.byteLength !== 0) throw new Error("The Pack preview process pipe ended mid-frame.");
  }
}

export interface PackPreviewProcessPipeV1 {
  read(signal: AbortSignal): Promise<Uint8Array | null>;
  write(bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

export interface PackPreviewProcessLeaseV1 {
  readonly binding: PackPreviewBindingV1;
  readonly generation: number;
  readonly identity: string;
  readonly mode?: "sandboxed" | "split-sandboxed" | "non-sandboxed";
  readonly preferenceRevision?: number;
  readonly pipe: PackPreviewProcessPipeV1;
  terminateAndWait(): Promise<boolean>;
}

type PackPreviewCommandFrameV1 = Extract<PackPreviewProcessHeaderV1, { kind: "command" }>;

export function processCommandFrame(
  binding: PackPreviewBindingV1,
  command: PackPreviewCommandV1,
): PackPreviewCommandFrameV1 {
  return { schemaVersion: 1, binding, kind: "command", command: packPreviewCommandSchemaV1.parse(command) };
}

function concatenate(left: Uint8Array, right: Uint8Array): Uint8Array {
  if (left.byteLength + right.byteLength > packPreviewProcessLimitsV1.frameBytes) {
    throw new Error("The Pack preview process frame exceeds its limit.");
  }
  const result = new Uint8Array(left.byteLength + right.byteLength);
  result.set(left);
  result.set(right, left.byteLength);
  return result;
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
