import { z } from "zod";
import {
  packIdSchema, packHashSchema, packRevisionSchema, packJsonValueSchema, packLimitsDependencyV1,
  packFindingSchemaV1, packLimitsV1, type PackJsonValue,
} from "./packs.js";

export {
  packRuntimeProfileV1, packRuntimeProfileSchemaV1, packRuntimePinsV1, packStaticImportsV1,
  packBuildResultSchemaV1, packBuildBindingSchemaV1,
  type PackRuntimeProfileV1, type PackBuildResultV1,
} from "./packs.js";

export const packAssetHandleSchemaV1 = z.strictObject({
  assetId: packIdSchema, handle: packIdSchema, sha256: packHashSchema,
});
export const packLocalControlRequestSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), componentId: packIdSchema, controlId: packIdSchema, targetId: packIdSchema,
  operation: z.enum(["click", "type", "select", "scroll", "hover", "hold", "zoom"]),
  payload: packJsonValueSchema,
});
export type PackLocalControlRequestV1 = z.infer<typeof packLocalControlRequestSchemaV1>;
export const packSurfaceSnapshotSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), componentId: packIdSchema,
  fixture: packJsonValueSchema, state: packJsonValueSchema,
  assets: z.array(packAssetHandleSchemaV1).max(128 + packLimitsDependencyV1.icons),
});
export type PackSurfaceSnapshotV1 = z.infer<typeof packSurfaceSnapshotSchemaV1>;
export interface PackSurfacePropsV1 extends PackSurfaceSnapshotV1 {
  requestControl(request: PackLocalControlRequestV1): void;
}

export const packPreviewBindingSchemaV1 = z.strictObject({
  workspaceId: packIdSchema, workspaceRevision: packRevisionSchema,
  requestId: packIdSchema, candidateId: packIdSchema, candidateRevision: packRevisionSchema,
  candidateHash: packHashSchema, buildHash: packHashSchema, epoch: packRevisionSchema,
});
export type PackPreviewBindingV1 = z.infer<typeof packPreviewBindingSchemaV1>;
const envelope = { schemaVersion: z.literal(1), binding: packPreviewBindingSchemaV1 };
export const packPreviewCommandSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({ ...envelope, kind: z.literal("render"), snapshot: packSurfaceSnapshotSchemaV1 }),
  z.strictObject({ ...envelope, kind: z.literal("control"), request: packLocalControlRequestSchemaV1 }),
  z.strictObject({ ...envelope, kind: z.literal("reset"), snapshot: packSurfaceSnapshotSchemaV1 }),
  z.strictObject({ ...envelope, kind: z.literal("status") }),
  z.strictObject({ ...envelope, kind: z.literal("close") }),
]);
export type PackPreviewCommandV1 = z.infer<typeof packPreviewCommandSchemaV1>;
export const packPreviewEventSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({ ...envelope, kind: z.literal("ready"), componentId: packIdSchema }),
  z.strictObject({ ...envelope, kind: z.literal("control-request"), request: packLocalControlRequestSchemaV1 }),
  z.strictObject({ ...envelope, kind: z.literal("state"), snapshot: packSurfaceSnapshotSchemaV1 }),
  z.strictObject({ ...envelope, kind: z.literal("heartbeat"), sequence: packRevisionSchema }),
  z.strictObject({ ...envelope, kind: z.literal("findings"), findings: z.array(packFindingSchemaV1).max(packLimitsV1.diagnostics) }),
  z.strictObject({ ...envelope, kind: z.literal("closed"), reason: packFindingSchemaV1.nullable() }),
]);
export type PackPreviewEventV1 = z.infer<typeof packPreviewEventSchemaV1>;
export const packPreviewChannels = Object.freeze({
  command: "pack-preview:command",
  event: "pack-preview:event",
} as const);
export interface PackPreviewBridgeV1 {
  onCommand(listener: (command: PackPreviewCommandV1) => void): () => void;
  emitEvent(event: PackPreviewEventV1): void;
}
export const packPreviewStateSchemaV1 = z.discriminatedUnion("status", [
  z.strictObject({ schemaVersion: z.literal(1), status: z.literal("not-run") }),
  z.strictObject({
    schemaVersion: z.literal(1), status: z.enum(["blocked", "closed", "failed"]),
    binding: packPreviewBindingSchemaV1.nullable(), findings: z.array(packFindingSchemaV1).min(1).max(packLimitsV1.diagnostics),
    effectiveMode: z.enum(["sandboxed", "split-sandboxed", "non-sandboxed"]).optional(),
    preferenceRevision: z.number().int().min(0).optional(),
  }),
  z.strictObject({
    schemaVersion: z.literal(1), status: z.enum(["initializing", "ready"]),
    binding: packPreviewBindingSchemaV1, findings: z.array(packFindingSchemaV1).max(packLimitsV1.diagnostics),
    effectiveMode: z.enum(["sandboxed", "split-sandboxed", "non-sandboxed"]).optional(),
    preferenceRevision: z.number().int().min(0).optional(),
  }),
]);
export type PackPreviewStateV1 = z.infer<typeof packPreviewStateSchemaV1>;
export type PackLocalSnapshotV1 = { fixture: PackJsonValue; state: PackJsonValue };
