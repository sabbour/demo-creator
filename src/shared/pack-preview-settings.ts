import { z } from "zod";

const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const packPreviewSettingsStatusSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  mode: z.enum(["isolated", "non-isolated"]),
  revision,
  capability: z.strictObject({
    state: z.enum(["checking", "supported", "unsupported", "failed"]),
    reason: z.string().min(1).max(512),
  }),
  effectiveMode: z.enum(["split-sandboxed", "non-sandboxed"]).nullable(),
});
export type PackPreviewSettingsStatusV1 = z.infer<typeof packPreviewSettingsStatusSchemaV1>;

export const packPreviewSettingsChangeSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  expectedRevision: revision,
  enabled: z.boolean(),
});
export type PackPreviewSettingsChangeV1 = z.infer<typeof packPreviewSettingsChangeSchemaV1>;

export const packPreviewSettingsChannels = Object.freeze({
  status: "pack-preview-settings:status",
  change: "pack-preview-settings:change",
  changed: "pack-preview-settings:changed",
} as const);
