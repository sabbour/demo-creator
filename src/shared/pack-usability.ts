import { z } from "zod";

const id = z.string().min(1).max(128).regex(/^[A-Za-z][A-Za-z0-9._-]*$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1).max(4096).refine((value) => value.trim().length > 0);

export const packComponentBuildingBlockTaxonomy = Object.freeze([
  "app-shell",
  "top-bar",
  "side-navigation",
  "breadcrumb",
  "page-header",
  "toolbar-command-bar",
  "tabs",
  "table-list",
  "filters",
  "search",
  "detail-panel",
  "key-value-summary",
  "form-field",
  "form-section",
  "multi-step-flow",
  "confirmation-dialog",
  "status-badge",
  "toast-banner",
  "empty-state",
  "loading-state",
  "list-page",
  "detail-overview-page",
  "create-edit-flow-page",
  "settings-page",
  "dashboard-page",
] as const);
export type PackComponentBuildingBlockId = typeof packComponentBuildingBlockTaxonomy[number];
export const packComponentBuildingBlockIdSchema = z.enum(packComponentBuildingBlockTaxonomy);

export const packComponentCoverageEntrySchemaV1 = z.discriminatedUnion("status", [
  z.strictObject({
    blockId: packComponentBuildingBlockIdSchema,
    status: z.literal("supported"),
    componentIds: z.array(id).max(64),
    patternIds: z.array(id).max(64),
    evidenceIds: z.array(id).min(1).max(128),
    reason: text.nullable(),
  }),
  z.strictObject({
    blockId: packComponentBuildingBlockIdSchema,
    status: z.literal("absent"),
    componentIds: z.array(id).max(0),
    patternIds: z.array(id).max(0),
    evidenceIds: z.array(id).min(1).max(128),
    reason: text,
  }),
  z.strictObject({
    blockId: packComponentBuildingBlockIdSchema,
    status: z.literal("blocked"),
    componentIds: z.array(id).max(64),
    patternIds: z.array(id).max(64),
    evidenceIds: z.array(id).max(128),
    reason: text,
  }),
]);
export type PackComponentCoverageEntryV1 = z.infer<typeof packComponentCoverageEntrySchemaV1>;

export const packComponentFieldRoleSchemaV1 = z.strictObject({
  field: id,
  role: z.enum(["content", "state", "action", "slot"]),
  valueType: z.enum(["scalar", "record", "array-scalar", "array-record"]),
  required: z.boolean(),
  itemFields: z.array(z.strictObject({
    field: id,
    role: z.enum(["content", "state", "action", "slot"]),
    valueType: z.enum(["string", "number", "boolean"]),
    required: z.boolean(),
  })).max(64).optional(),
}).refine(
  (value) => value.valueType === "array-record"
    ? (value.itemFields?.length ?? 0) > 0
    : value.itemFields === undefined,
  "Array record fields need itemFields; other field types cannot declare itemFields.",
);
export type PackComponentFieldRoleV1 = z.infer<typeof packComponentFieldRoleSchemaV1>;

export const packRenderedIdentityMapRecordSchemaV1 = z.strictObject({
  identityId: id,
  templateId: id,
  componentId: id,
  placementId: id,
  regionId: id,
  exportName: id,
});
export type PackRenderedIdentityMapRecordV1 = z.infer<typeof packRenderedIdentityMapRecordSchemaV1>;

export const packFidelityPolicyVersionV1 = "1.0.0" as const;
export const packFidelityPolicyDefaultsV1 = Object.freeze({
  maxDifferingPixelRatio: 0.05,
  maxPositionOrSizeDeltaCssPixels: 4,
} as const);
export const packFidelityPolicySchemaV1 = z.strictObject({
  policyVersion: z.literal(packFidelityPolicyVersionV1),
  maxDifferingPixelRatio: z.number().min(0).max(1),
  maxPositionOrSizeDeltaCssPixels: z.number().finite().nonnegative(),
});
export type PackFidelityPolicyV1 = z.infer<typeof packFidelityPolicySchemaV1>;

export const packResolvedKitDigestSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  sha256: hash,
  packageContentHash: hash,
  dependencyContentHashes: z.array(hash).max(32),
  runtimeHash: hash,
});
export type PackResolvedKitDigestV1 = z.infer<typeof packResolvedKitDigestSchemaV1>;

const consumerCheckCommon = {
  schemaVersion: z.literal(1),
  recipeId: id,
  seed: z.string().min(1).max(256),
  templateId: id,
  profileId: id,
  requiredComponentIds: z.array(id).min(1).max(64),
  expectedVisibleResults: z.array(text).min(1).max(64),
};
const consumerCheckInput = z.strictObject({
  inputId: id,
  values: z.record(id, z.unknown()),
});
export const packConsumerCheckRecipeSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({
    ...consumerCheckCommon,
    kind: z.literal("static"),
    inputs: z.array(consumerCheckInput).length(2),
    steps: z.array(z.strictObject({ kind: z.literal("render"), inputId: id })).length(2),
  }),
  z.strictObject({
    ...consumerCheckCommon,
    kind: z.literal("interactive"),
    inputs: z.array(consumerCheckInput).min(1).max(8),
    steps: z.array(z.strictObject({
      stepId: id,
      kind: z.enum(["render", "drive-control", "navigate"]),
      inputId: id.optional(),
      controlId: id.optional(),
      expectedResult: text.optional(),
    })).min(1).max(32),
  }),
]);
export type PackConsumerCheckRecipeV1 = z.infer<typeof packConsumerCheckRecipeSchemaV1>;

export const packConsumerCheckCheckerVersion = "1.0.0" as const;
export const packConsumerCheckDefaultLimitsV1 = Object.freeze({
  elapsedMs: 180_000,
  modelRequests: 4,
  toolCalls: 24,
} as const);
export const packComponentSnapshotRetentionCount = 2 as const;
export const packConsumerCheckLimitsUsedSchemaV1 = z.strictObject({
  elapsedMs: z.number().int().nonnegative(),
  modelRequests: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
});
export const packConsumerCheckResultSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  recipe: packConsumerCheckRecipeSchemaV1,
  status: z.enum(["passed", "failed", "unavailable", "stopped", "timed-out", "stale"]),
  limitsUsed: packConsumerCheckLimitsUsedSchemaV1,
  timings: z.strictObject({
    startedAt: z.iso.datetime({ offset: true }),
    completedAt: z.iso.datetime({ offset: true }),
    elapsedMs: z.number().int().nonnegative(),
  }),
  failureReasons: z.array(text).max(32),
  checkerVersion: z.literal(packConsumerCheckCheckerVersion),
  kitDigest: packResolvedKitDigestSchemaV1,
});
export type PackConsumerCheckResultV1 = z.infer<typeof packConsumerCheckResultSchemaV1>;
