import { z } from "zod";
import { packFidelityPolicySchemaV1 } from "./pack-usability.js";
import { isAllowedPublicReferenceUrl } from "./reference-browser.js";
import { packCaptureGroupLimit, packCaptureIdentitySchema } from "./pack-capture-identity.js";

export const packLimitsV1 = Object.freeze({
  sourceFiles: 64,
  sourceBytes: 8 * 1024 * 1024,
  outputBytes: 32 * 1024 * 1024,
  buildDeadlineMs: 30_000,
  previewDeadlineMs: 10_000,
  textBytes: 1024 * 1024,
  files: 42_000,
  diagnostics: 128,
  evidence: packCaptureGroupLimit * 3 + 128,
  componentEvidence: 128,
  modelEvidence: 128,
  jsonDepth: 12,
  jsonNodes: 4096,
});

export const packLimitsDependencyV1 = Object.freeze({
  dependencies: 16,
  icons: 20_000,
  packageBytes: 512 * 1024 * 1024,
  manifestBytes: 64 * 1024 * 1024,
  searchResults: 64,
  visualCandidates: 64,
  visualPixels: 4 * 1024 * 1024,
});

export const packLimitsIconCollectionV2 = Object.freeze({
  assets: 32_000,
  sources: 128,
  files: 64_100,
  fileBytes: 32 * 1024 * 1024,
  aggregateBytes: 256 * 1024 * 1024,
  manifestBytes: 64 * 1024 * 1024,
  diagnostics: 32_000,
  jsonDepth: 24,
  jsonNodes: 4_000_000,
  discoveryPageSize: 512,
  discoveryMaxPages: 64,
  acquisitionBatchSize: 32,
  acquisitionConcurrency: 4,
  acquisitionItemTimeoutMs: 10_000,
  acquisitionBaseTimeoutMs: 30_000,
  acquisitionPerIconTimeoutMs: 500,
  acquisitionMaxTimeoutMs: 5_400_000,
});

export function packIconAcquisitionTimeoutMs(iconCount: number): number {
  return Math.min(
    packLimitsIconCollectionV2.acquisitionMaxTimeoutMs,
    packLimitsIconCollectionV2.acquisitionBaseTimeoutMs +
      Math.max(0, iconCount) * packLimitsIconCollectionV2.acquisitionPerIconTimeoutMs,
  );
}

export const packIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z][A-Za-z0-9._-]*$/);
export const packTextSchema = z.string().min(1).max(4096).refine((s) => s.trim().length > 0);
export const packHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const packRevisionSchema = z.number().int().nonnegative();
export const packVersionFieldError = "Enter the version as three numbers separated by periods.";
export const packVersionSchema = z.string().max(128).regex(
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/,
  packVersionFieldError,
);

/**
 * Normalizes a displayed version to MAJOR.MINOR.PATCH.
 * Removes a leading "v" and pads a one- or two-part version with zeros. Returns null when the text is not a version.
 */
export function normalizePackVersion(value: string | null | undefined): string | null {
  const text = value?.trim().replace(/^v(?=\d)/i, "") ?? "";
  if (!text) return null;
  if (packVersionSchema.safeParse(text).success) return text;
  const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const normalized = [match[1]!, match[2] ?? "0", match[3] ?? "0"]
    .map((part) => String(Number.parseInt(part, 10)))
    .join(".");
  return packVersionSchema.safeParse(normalized).success ? normalized : null;
}

export function isSafePackPath(path: string): boolean {
  if (path.length === 0 || path.length > 240 || path.includes("\\")) return false;
  return path.split("/").every((part) =>
    part.length > 0 && part !== "." && part !== ".." &&
    !/[<>:"|?*\u0000-\u001f\u007f]/.test(part) && !/[ .]$/.test(part) &&
    !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
  );
}

// Serialized package paths use "/" on every host; they are not host paths.
export const packPathSchema = z.string().min(1).max(240).refine(isSafePackPath, "Unsafe Pack path.");
export const packTimeSchema = z.iso.datetime({ offset: true });

export type PackJsonValue = null | boolean | number | string | PackJsonValue[] | { [key: string]: PackJsonValue };
export const packJsonValueSchema: z.ZodType<PackJsonValue> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string().max(65_536),
  z.array(packJsonValueSchema).max(256),
  z.record(packIdSchema, packJsonValueSchema),
])).describe("Any JSON value: null, boolean, finite number, string, array of at most 256 values, or object with Pack ID keys.");

export type PackLocalSchemaV1 =
  | { type: "object"; properties: Record<string, PackLocalSchemaV1>; required: string[]; additionalProperties: false }
  | { type: "array"; items: PackLocalSchemaV1; minItems: number; maxItems: number }
  | { type: "string"; minLength: number; maxLength: number; enum?: string[] | undefined }
  | { type: "number" | "integer"; minimum: number; maximum: number; enum?: number[] | undefined }
  | { type: "boolean"; enum?: boolean[] | undefined };

export const packLocalSchemaV1: z.ZodType<PackLocalSchemaV1> = z.lazy(() => z.union([
  z.strictObject({
    type: z.literal("object"), properties: z.record(packIdSchema, packLocalSchemaV1),
    required: z.array(packIdSchema).max(128), additionalProperties: z.literal(false),
  }),
  z.strictObject({
    type: z.literal("array"), items: packLocalSchemaV1,
    minItems: z.number().int().nonnegative().max(256), maxItems: z.number().int().nonnegative().max(256),
  }),
  z.strictObject({
    type: z.literal("string"), minLength: z.number().int().nonnegative().max(65_536),
    maxLength: z.number().int().nonnegative().max(65_536), enum: z.array(z.string().max(65_536)).min(1).max(128).optional(),
  }),
  z.strictObject({
    type: z.enum(["number", "integer"]), minimum: z.number().finite(), maximum: z.number().finite(),
    enum: z.array(z.number().finite()).min(1).max(128).optional(),
  }),
  z.strictObject({ type: z.literal("boolean"), enum: z.array(z.boolean()).min(1).max(2).optional() }),
])).describe(
  "Pack local schema. Use exactly one form: " +
  "{\"type\":\"object\",\"properties\":{\"key\":<local schema>},\"required\":[\"key\"],\"additionalProperties\":false}; " +
  "{\"type\":\"array\",\"items\":<local schema>,\"minItems\":0,\"maxItems\":16}; " +
  "{\"type\":\"string\",\"minLength\":0,\"maxLength\":200,\"enum\":[\"optional\"]}; " +
  "{\"type\":\"number\" or \"integer\",\"minimum\":0,\"maximum\":100,\"enum\":[optional]}; " +
  "{\"type\":\"boolean\",\"enum\":[optional]}. Property keys are Pack IDs.",
);

export const packRuntimePinsV1 = Object.freeze({
  react: "19.3.1", reactDom: "19.3.1", fluent: "9.75.1", esbuild: "0.28.2", controlApi: 1,
} as const);
export const packStaticImportsV1 = Object.freeze([
  "react", "react/jsx-runtime", "react/jsx-dev-runtime", "@fluentui/react-components",
  "@demo-creator/pack-runtime", "@demo-creator/pack-primitives",
] as const);
export const packRuntimeProfileSchemaV1 = z.strictObject({
  sourceFormat: z.literal("react-tsx-css-v1"),
  runtime: z.literal("pack-react-v1"),
  buildProfile: z.literal("browser-esm-v1"),
  importProfile: z.literal("pack-static-imports-v1"),
  react: z.literal(packRuntimePinsV1.react),
  reactDom: z.literal(packRuntimePinsV1.reactDom),
  fluent: z.literal(packRuntimePinsV1.fluent),
  esbuild: z.literal(packRuntimePinsV1.esbuild),
  controlApi: z.literal(1),
});
export type PackRuntimeProfileV1 = z.infer<typeof packRuntimeProfileSchemaV1>;
export const packRuntimeProfileV1: PackRuntimeProfileV1 = Object.freeze(packRuntimeProfileSchemaV1.parse({
  sourceFormat: "react-tsx-css-v1", runtime: "pack-react-v1", buildProfile: "browser-esm-v1",
  importProfile: "pack-static-imports-v1", ...packRuntimePinsV1,
}));

export const packRenderProfileSchemaV1 = z.strictObject({
  profileId: packIdSchema,
  width: z.number().int().min(320).max(7680), height: z.number().int().min(200).max(4320),
  dpr: z.number().min(1).max(4), uiScale: z.union([z.literal(100), z.literal(125)]),
  theme: z.enum(["light", "dark"]),
});
export const packCompatibilitySchemaV1 = z.strictObject({
  runtime: packRuntimeProfileSchemaV1,
  renderProfiles: z.array(packRenderProfileSchemaV1).min(1).max(32),
});
export const packIdentitySchemaV1 = z.strictObject({
  packId: packIdSchema, version: packVersionSchema, name: packTextSchema,
  product: z.strictObject({ productId: packIdSchema, name: packTextSchema }),
});
export const packAssetRefSchema = z.strictObject({
  packId: packIdSchema, packVersion: packVersionSchema, assetId: packIdSchema,
});
export type PackAssetRef = z.infer<typeof packAssetRefSchema>;
export const packFindingSchemaV1 = z.strictObject({
  code: z.enum([
    "required-evidence", "rights-unresolved", "unsupported-control", "unsupported-import",
    "unsupported-runtime", "schema-failure", "model-failure", "build-failure", "denied-permission",
    "stale-identity", "browser-unavailable", "driver-unavailable", "isolation-unavailable",
    "preview-timeout", "preview-crash", "limit-reached", "persistence-failure", "fidelity-unverified",
  ]),
  severity: z.enum(["info", "warning", "error"]), message: packTextSchema,
  componentId: packIdSchema.nullable(), path: packPathSchema.nullable(),
});
export type PackFindingV1 = z.infer<typeof packFindingSchemaV1>;

export const packControlSchemaV1 = z.strictObject({
  controlId: packIdSchema, targetId: packIdSchema,
  operation: z.enum(["click", "type", "select", "scroll", "hover", "hold", "zoom"]),
  payloadSchema: packLocalSchemaV1,
  preconditions: z.array(z.strictObject({ field: packIdSchema, equals: packJsonValueSchema })).max(64),
  assignments: z.array(z.strictObject({
    field: packIdSchema,
    from: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("literal"), value: packJsonValueSchema }),
      z.strictObject({ kind: z.literal("payload"), field: packIdSchema }),
    ]),
  })).min(1).max(64),
  visibleResult: z.strictObject({ description: packTextSchema, stateFields: z.array(packIdSchema).min(1).max(64) }),
  semanticTags: z.array(packIdSchema).max(32),
});
export type PackControlV1 = z.infer<typeof packControlSchemaV1>;
export const packIconReferenceSchemaV1 = z.strictObject({
  packId: packIdSchema,
  iconId: packIdSchema,
});
export type PackIconReferenceV1 = z.infer<typeof packIconReferenceSchemaV1>;
export const packComponentSchemaV1 = z.strictObject({
  componentId: packIdSchema, name: packTextSchema,
  sourceEntry: packPathSchema, stylePaths: z.array(packPathSchema).max(64),
  fixtureSchema: packLocalSchemaV1, stateSchema: packLocalSchemaV1,
  initialState: packJsonValueSchema,
  testFixtures: z.array(z.strictObject({
    fixtureId: packIdSchema, purpose: z.literal("test-data"), values: packJsonValueSchema,
  })).max(32),
  controls: z.array(packControlSchemaV1).max(128),
  targets: z.array(packIdSchema).min(1).max(256),
  supportedStates: z.array(z.strictObject({ stateId: packIdSchema, values: packJsonValueSchema })).min(1).max(64),
  dependencies: z.strictObject({
    shells: z.array(packIdSchema).max(32),
    tokens: z.array(packPathSchema).max(32), themes: z.array(packPathSchema).max(32), layouts: z.array(packPathSchema).max(32),
    icons: z.array(packIconReferenceSchemaV1).max(128).optional().default([]),
  }),
  evidenceIds: z.array(packIdSchema).max(packLimitsV1.componentEvidence),
  assetIds: z.array(packIdSchema).max(128 + packLimitsDependencyV1.icons),
});
export type PackComponentV1 = z.infer<typeof packComponentSchemaV1>;
export const packDependencyPinSchemaV1 = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  contentHash: packHashSchema,
  kind: z.enum(["icons", "components"]).optional(),
});
export type PackDependencyPinV1 = z.infer<typeof packDependencyPinSchemaV1>;
export const packBundledDependencyIconSchemaV1 = z.strictObject({
  packId: packIdSchema,
  iconId: packIdSchema,
  assetId: packIdSchema,
  filePath: packPathSchema,
  originalFilePath: packPathSchema,
  sourceEvidenceId: packIdSchema,
  sourceReceiptHash: packHashSchema,
  name: packTextSchema.optional(),
  category: packTextSchema.optional(),
  keywords: z.array(packTextSchema).max(64).optional(),
});
export type PackBundledDependencyIconV1 = z.infer<typeof packBundledDependencyIconSchemaV1>;
export const packPatternExampleSchemaV1 = z.strictObject({
  sourceUrl: z.string().url().max(2048).refine(isAllowedPublicReferenceUrl,
    "The pattern source URL is not allowed.").refine((value) => {
      const url = new URL(value);
      return !url.search && !url.hash;
    }, "The pattern source URL must not contain query or fragment data."),
  evidenceId: packIdSchema,
  profileId: packIdSchema,
  stateId: packIdSchema,
});
export const packPatternPlacementSchemaV1 = z.strictObject({
  placementId: packIdSchema,
  componentId: packIdSchema,
  regionId: packIdSchema,
  variantId: packIdSchema.nullable(),
  stateId: packIdSchema.nullable(),
  order: z.number().int().nonnegative(),
  bounds: z.strictObject({
    x: z.number().finite(), y: z.number().finite(),
    width: z.number().finite().nonnegative(), height: z.number().finite().nonnegative(),
  }),
});
export const packPatternRegionSchemaV1 = z.strictObject({
  regionId: packIdSchema,
  role: packIdSchema,
  parentRegionId: packIdSchema.nullable(),
  order: z.number().int().nonnegative(),
  bounds: packPatternPlacementSchemaV1.shape.bounds,
  columns: z.union([z.number().int().positive(), z.array(z.number().finite().positive()).max(32)]).nullable(),
  alignment: z.enum(["start", "center", "end", "stretch", "space-between", "space-around", "space-evenly"]),
  density: z.enum(["compact", "comfortable", "spacious"]),
  scroll: z.enum(["none", "horizontal", "vertical", "both"]),
  sticky: z.boolean(),
  spacingTokenIds: z.array(packIdSchema).max(32),
  componentPlacementIds: z.array(packIdSchema).max(128),
});
export const packPatternFieldSchemaV1 = z.strictObject({
  placementId: packIdSchema,
  labelPlacement: z.enum(["top", "left", "inline"]),
  requiredMarkerPosition: z.enum(["label-start", "label-end", "input"]).nullable(),
  width: z.number().finite().positive(),
  column: z.number().int().positive().nullable(),
  helpPosition: z.enum(["top", "bottom", "left", "right", "inline"]).nullable(),
  validationPosition: z.enum(["top", "bottom", "left", "right", "inline"]).nullable(),
  spacingTokenIds: z.array(packIdSchema).max(32),
  states: z.array(z.enum(["empty", "filled", "invalid", "disabled", "readonly"])).max(5),
});
export const packPatternGroupSchemaV1 = z.strictObject({
  groupId: packIdSchema,
  name: packTextSchema,
  order: z.number().int().nonnegative(),
  fieldPlacementIds: z.array(packIdSchema).max(128),
});
export const packPatternActionSchemaV1 = z.strictObject({
  placementId: packIdSchema,
  role: z.enum(["primary", "secondary"]),
  order: z.number().int().nonnegative(),
  placement: z.enum(["inline", "action-area", "fixed"]),
});
export const packPatternStepSchemaV1 = z.strictObject({
  stepId: packIdSchema,
  name: packTextSchema,
  order: z.number().int().nonnegative(),
  current: z.boolean(),
  groupIds: z.array(packIdSchema).max(32),
  navigationActionPlacementIds: z.array(packIdSchema).max(16),
});
export const packPatternLayoutSchemaV1 = z.strictObject({
  profileId: packIdSchema,
  stateId: packIdSchema,
  breakpoint: z.strictObject({ minWidth: z.number().int().min(320).max(7680), maxWidth: z.number().int().min(320).max(7680) }),
  regions: z.array(packPatternRegionSchemaV1).max(32),
  placements: z.array(packPatternPlacementSchemaV1).max(128),
  form: z.strictObject({
    groups: z.array(packPatternGroupSchemaV1).max(32),
    steps: z.array(packPatternStepSchemaV1).max(32),
    fields: z.array(packPatternFieldSchemaV1).max(128),
    actions: z.array(packPatternActionSchemaV1).max(64),
  }).nullable(),
});
export const packPatternSchemaV1 = z.strictObject({
  patternId: packIdSchema,
  name: packTextSchema,
  type: z.enum([
    "list-browse", "detail-overview", "create-edit-form", "wizard",
    "settings", "dashboard", "empty-state", "dialog-side-panel",
    "dialog", "side-panel", "error-state",
  ]),
  evidence: z.array(packPatternExampleSchemaV1).max(32),
  layouts: z.array(packPatternLayoutSchemaV1).min(1).max(128),
  componentIds: z.array(packIdSchema).max(64),
  tokenIds: z.array(packIdSchema).max(256),
});
export const packPatternsSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  patterns: z.array(packPatternSchemaV1).max(64),
});
export type PackPatternsV1 = z.infer<typeof packPatternsSchemaV1>;
export const packAuthorableFileRoleSchemaV1 = z.enum([
  "source", "style", "tokens", "theme", "layout", "test-fixture", "design",
]);
export const packSourceFileSchemaV1 = z.strictObject({
  path: packPathSchema, role: packAuthorableFileRoleSchemaV1,
  content: z.string().max(packLimitsV1.textBytes),
});
export type PackSourceFileV1 = z.infer<typeof packSourceFileSchemaV1>;
export const packCandidateOutputSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  identity: packIdentitySchemaV1, compatibility: packCompatibilitySchemaV1,
  dependencies: z.array(packDependencyPinSchemaV1).max(packLimitsDependencyV1.dependencies).optional().default([]),
  // A draft can start with no components; the agent adds them as it captures the source.
  components: z.array(packComponentSchemaV1).max(64),
  files: z.array(packSourceFileSchemaV1).min(1).max(packLimitsV1.sourceFiles),
  selectedEvidenceIds: z.array(packIdSchema).max(packLimitsV1.evidence),
  selectedAssetIds: z.array(packIdSchema).max(128),
  findings: z.array(packFindingSchemaV1).max(packLimitsV1.diagnostics),
});
export type PackCandidateOutputV1 = z.infer<typeof packCandidateOutputSchemaV1>;
export const packCandidateOutputSchemaV2IconCollection = z.strictObject({
  schemaVersion: z.literal(2),
  kind: z.literal("icon-collection"),
  identity: packIdentitySchemaV1,
  components: z.array(z.never()).length(0),
  files: z.array(z.never()).length(0),
  selectedEvidenceIds: z.array(packIdSchema).min(1).max(packLimitsIconCollectionV2.assets),
  selectedAssetIds: z.array(packIdSchema).min(1).max(packLimitsIconCollectionV2.assets),
});
export type PackCandidateOutputV2IconCollection = z.infer<typeof packCandidateOutputSchemaV2IconCollection>;
export const packCandidateOutputSchemaV3ComponentPack = packCandidateOutputSchemaV1.extend({
  schemaVersion: z.literal(3),
  kind: z.literal("component-pack"),
});
export type PackCandidateOutputV3ComponentPack = z.infer<typeof packCandidateOutputSchemaV3ComponentPack>;
export const packCandidateOutputSchema = z.union([
  packCandidateOutputSchemaV1,
  packCandidateOutputSchemaV2IconCollection,
  packCandidateOutputSchemaV3ComponentPack,
]);
export type PackCandidateOutput = z.infer<typeof packCandidateOutputSchema>;

export const packFileSchemaV1 = z.strictObject({
  path: packPathSchema,
  role: z.enum(["source", "style", "tokens", "theme", "layout", "test-fixture", "design", "built-js", "built-css",
    "source-map", "font", "icon-original", "icon-transformed", "capture", "test-evidence", "license"]),
  mime: z.enum(["text/typescript", "text/css", "application/json", "text/javascript",
    "image/png", "image/jpeg", "image/webp", "image/svg+xml", "font/woff2", "text/plain"]),
  byteCount: z.number().int().nonnegative().max(32 * 1024 * 1024), sha256: packHashSchema,
});
export type PackFileV1 = z.infer<typeof packFileSchemaV1>;
export const packCaptureRasterMimeTypes = Object.freeze(["image/png", "image/jpeg", "image/webp"] as const);
export function packInventoryContainsCapturePixels(
  files: readonly Pick<PackFileV1, "path" | "role" | "mime">[],
): boolean {
  return files.some((file) => {
    if (!packCaptureRasterMimeTypes.includes(file.mime as typeof packCaptureRasterMimeTypes[number])) return false;
    return file.role !== "icon-original" && file.role !== "icon-transformed";
  });
}
export const packIconCollectionFileSchemaV2 = packFileSchemaV1.refine((file) => {
  if (!["icon-original", "icon-transformed", "license", "test-evidence"].includes(file.role)) return false;
  return file.role !== "icon-transformed" || (file.mime === "image/svg+xml" && file.path.endsWith(".svg"));
});
export const packAssetRecordSchemaV1 = z.strictObject({
  assetId: packIdSchema,
  filePath: packPathSchema,
  evidenceId: packIdSchema,
  name: packTextSchema.optional(),
  category: packTextSchema.optional(),
  keywords: z.array(packTextSchema).max(64).optional(),
  sourceName: packTextSchema.optional(),
  sourceUrl: z.string().url().max(2048).nullable().optional(),
});
export type PackAssetRecordV1 = z.infer<typeof packAssetRecordSchemaV1>;
export const packAssetFormatCompatibilityV2 = "icon-image-v1" as const;
export const packIconCollectionValidationChecksV2 = [
  "schema", "asset-safety", "source-evidence", "icon-identity",
] as const;
export const packIconCollectionValidationCheckSchemaV2 = z.enum([
  ...packIconCollectionValidationChecksV2,
  "rights",
]);
export const packIconCollectionValidationBindingSchemaV2 = z.strictObject({
  assetInventory: packHashSchema,
  originals: packHashSchema,
  evidenceRights: packHashSchema,
  transformVersion: packVersionSchema,
  assetVerifierCompatibility: packVersionSchema,
});
export type PackIconCollectionValidationBindingV2 = z.infer<typeof packIconCollectionValidationBindingSchemaV2>;
export const packIconCollectionValidationRecordSchemaV2 = z.strictObject({
  validationId: packIdSchema,
  check: packIconCollectionValidationCheckSchemaV2,
  testId: packIdSchema,
  testVersion: packVersionSchema,
  status: z.enum(["passing", "failing", "blocked", "not-run"]),
  input: packIconCollectionValidationBindingSchemaV2,
  evidencePaths: z.array(packPathSchema).max(packLimitsIconCollectionV2.files),
  reason: packTextSchema.nullable(),
  decisionRecordId: packIdSchema.nullable(),
});
export type PackIconCollectionValidationRecordV2 = z.infer<typeof packIconCollectionValidationRecordSchemaV2>;
export const packBuildBindingSchemaV1 = z.strictObject({
  candidateId: packIdSchema, candidateRevision: packRevisionSchema, candidateHash: packHashSchema,
  sourceHash: packHashSchema, styleHash: packHashSchema, assetHash: packHashSchema,
  runtimeManifestHash: packHashSchema,
});
export const packDiagnosticSchemaV1 = z.strictObject({
  severity: z.enum(["info", "warning", "error"]), message: packTextSchema,
  path: packPathSchema.nullable(), line: z.number().int().positive().nullable(),
  column: z.number().int().nonnegative().nullable(),
});
const buildFields = {
  schemaVersion: z.literal(1), binding: packBuildBindingSchemaV1,
  runtime: packRuntimeProfileSchemaV1,
  options: z.strictObject({
    platform: z.literal("browser"), format: z.literal("esm"), target: z.literal("chrome132"),
    jsx: z.literal("automatic"), production: z.literal(true), splitting: z.boolean(),
  }),
  diagnostics: z.array(packDiagnosticSchemaV1).max(packLimitsV1.diagnostics),
};
export const packBuildResultSchemaV1 = z.discriminatedUnion("status", [
  z.strictObject({
    ...buildFields, status: z.literal("succeeded"), outputs: z.array(packFileSchemaV1).min(1).max(packLimitsV1.files),
    buildHash: packHashSchema,
  }),
  z.strictObject({
    ...buildFields, status: z.enum(["not-run", "blocked", "failed", "cancelled", "timed-out"]),
    outputs: z.array(packFileSchemaV1).max(0), reason: packTextSchema,
  }),
]);
export type PackBuildResultV1 = z.infer<typeof packBuildResultSchemaV1>;

export const packRightsSchemaV1 = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("reviewed"), licensePath: packPathSchema, restrictions: z.array(packTextSchema).min(1).max(32),
    attribution: packTextSchema, sourceRevisionHash: packHashSchema.nullable(),
  }),
  z.strictObject({ status: z.literal("unresolved"), reason: packTextSchema }),
]);
const packBrowserEvidenceProvenanceBaseV1 = {
  workspaceId: packIdSchema,
  workspaceRevision: packRevisionSchema,
  workspaceGeneration: packRevisionSchema,
  browserId: z.string().uuid(),
  browserOwnerGeneration: packRevisionSchema,
  navigationGeneration: packRevisionSchema,
  captureContext: z.strictObject({
    referenceId: packIdSchema,
    surfaceId: packIdSchema,
    targetId: packIdSchema.optional(),
    profileId: packIdSchema,
    stateDescription: packTextSchema,
    stateId: packIdSchema.optional(),
  }).optional(),
};
export const packEvidenceProvenanceSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({
    ...packBrowserEvidenceProvenanceBaseV1,
    kind: z.literal("synthetic-browser-fixture"),
    fixtureId: packIdSchema,
  }),
  z.strictObject({
    ...packBrowserEvidenceProvenanceBaseV1,
    kind: z.literal("public-web"),
    url: z.string().url().refine(isAllowedPublicReferenceUrl, "The public capture URL is not allowed."),
  }),
  z.strictObject({
    kind: z.literal("accepted-pack"),
    packId: packIdSchema,
    version: packVersionSchema,
    contentHash: packHashSchema,
  }),
]);
export const packEvidenceAutoMaskKinds = ["form-value", "account-control", "sensitive-text", "placeholder"] as const;
export const packEvidenceAutoMaskSchemaV1 = z.strictObject({
  version: z.literal(1),
  status: z.enum(["masked", "pending"]),
  reason: packTextSchema.nullable(),
  framesChecked: z.number().int().min(0).max(64),
  masks: z.array(z.strictObject({
    x: z.number().int().nonnegative().max(16_384),
    y: z.number().int().nonnegative().max(16_384),
    width: z.number().int().positive().max(16_384),
    height: z.number().int().positive().max(16_384),
    kind: z.enum(packEvidenceAutoMaskKinds),
  })).max(512),
});
export type PackEvidenceAutoMaskV1 = z.infer<typeof packEvidenceAutoMaskSchemaV1>;
export const packEvidenceReceiptSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), evidenceId: packIdSchema, sourceId: packIdSchema, assetId: packIdSchema.nullable(),
  groupId: packIdSchema.optional(),
  representation: z.enum(["screenshot", "dom", "styles", "icon", "font", "source", "document"]),
  filePath: packPathSchema, byteCount: z.number().int().nonnegative().max(32 * 1024 * 1024),
  sha256: packHashSchema, sourceRevision: packRevisionSchema, captureRevision: packRevisionSchema,
  locator: z.strictObject({ kind: z.enum(["opaque", "public-url"]), value: packTextSchema }),
  capturedAt: packTimeSchema, productBuild: packTextSchema,
  captureIdentity: packCaptureIdentitySchema.optional(),
  renderProfile: packRenderProfileSchemaV1.nullable(),
  redaction: z.enum(["reviewed", "not-required"]), review: z.enum(["pending", "reviewed", "auto-masked", "rejected"]),
  rights: packRightsSchemaV1.optional(), supplyPurposes: z.array(z.enum(["local-review", "model-context", "pack-asset"])).min(1).max(3),
  provenance: packEvidenceProvenanceSchemaV1.optional(),
  autoMask: packEvidenceAutoMaskSchemaV1.optional(),
  /** CSS viewport and pixel scale of a browser capture, and the element crop when one was taken. */
  captureGeometry: z.strictObject({
    cssWidth: z.number().int().positive().max(16_384),
    cssHeight: z.number().int().positive().max(16_384),
    pixelRatio: z.number().positive().max(16),
    crop: z.strictObject({
      x: z.number().int().nonnegative().max(16_384),
      y: z.number().int().nonnegative().max(16_384),
      width: z.number().int().positive().max(16_384),
      height: z.number().int().positive().max(16_384),
    }).nullable(),
    /** The captured element's CSS box in the viewport, which keeps its sub-pixel position. */
    element: z.strictObject({
      x: z.number().min(-16_384).max(16_384),
      y: z.number().min(-16_384).max(16_384),
      width: z.number().positive().max(16_384),
      height: z.number().positive().max(16_384),
    }).optional(),
  }).optional(),
});
export type PackEvidenceReceiptV1 = z.infer<typeof packEvidenceReceiptSchemaV1>;

/** Returns the sanitized origin for a public-url receipt, "" for an invalid URL, or null otherwise. */
export function publicReceiptOrigin(receipt: Pick<PackEvidenceReceiptV1, "locator">): string | null {
  if (receipt.locator.kind !== "public-url") return null;
  try { return new URL(receipt.locator.value).origin; } catch { return ""; }
}

/** Sanitizes a site-supplied build ID: 1..128 chars from [A-Za-z0-9._+-], else null. */
export function sanitizeSiteBuildId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  return /^[A-Za-z0-9._+-]{1,128}$/u.test(trimmed) ? trimmed : null;
}

/**
 * Author-reviewed evidence, or agent evidence that the host masked automatically (ADR 0030 amendment).
 * Model Send still requires `review: "reviewed"`.
 */
export function isAcceptedPackEvidenceReview(
  receipt: Pick<PackEvidenceReceiptV1, "review" | "autoMask">,
): boolean {
  return receipt.review === "reviewed" ||
    (receipt.review === "auto-masked" && receipt.autoMask?.status === "masked");
}
export const packIconSourceFileEvidenceReceiptSchemaV2 = z.strictObject({
  schemaVersion: z.literal(2),
  evidenceId: packIdSchema,
  sourceId: packIdSchema,
  assetId: packIdSchema,
  representation: z.literal("icon"),
  filePath: packPathSchema,
  byteCount: z.number().int().nonnegative().max(32 * 1024 * 1024),
  sha256: packHashSchema,
  locator: packEvidenceReceiptSchemaV1.shape.locator,
  recordedAt: packTimeSchema,
  redaction: packEvidenceReceiptSchemaV1.shape.redaction,
  review: z.enum(["pending", "reviewed", "rejected"]),
  rights: packRightsSchemaV1.optional(),
  supplyPurposes: packEvidenceReceiptSchemaV1.shape.supplyPurposes,
  provenance: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("source-file"),
      sourceRevisionHash: packHashSchema,
    }),
    z.strictObject({
      kind: z.literal("shared-browser"),
      pageUrl: z.string().url().refine(isAllowedPublicReferenceUrl, "The shared page URL is not allowed."),
      sourceUrl: z.string().url().refine(isAllowedPublicReferenceUrl, "The shared asset URL is not allowed.").nullable(),
      selector: z.string().trim().min(1).max(4000),
      sourceRevisionHash: packHashSchema,
    }),
  ]),
});
export type PackIconSourceFileEvidenceReceiptV2 = z.infer<typeof packIconSourceFileEvidenceReceiptSchemaV2>;
export const packIconCollectionEvidenceReceiptSchemaV2 = z.union([
  packEvidenceReceiptSchemaV1,
  packIconSourceFileEvidenceReceiptSchemaV2,
]);
export type PackIconCollectionEvidenceReceiptV2 = z.infer<typeof packIconCollectionEvidenceReceiptSchemaV2>;
export const packValidationChecksV1 = ["schema", "build", "controls", "evidence", "fidelity", "isolation"] as const;
export const packValidationInputHashesSchemaV1 = z.strictObject({
  source: packHashSchema, controls: packHashSchema, references: packHashSchema,
  profile: packHashSchema, runtime: packHashSchema,
  candidate: packHashSchema.optional(), rights: packHashSchema.optional(), build: packHashSchema.optional(),
});
export type PackValidationInputHashesV1 = z.infer<typeof packValidationInputHashesSchemaV1>;
export const packValidationRecordSchemaV1 = z.strictObject({
  validationId: packIdSchema, check: z.enum([...packValidationChecksV1, "rights"]),
  testId: packIdSchema, testVersion: packVersionSchema,
  status: z.enum(["passing", "failing", "blocked", "not-run"]),
  inputHashes: packValidationInputHashesSchemaV1,
  evidencePaths: z.array(packPathSchema).max(packLimitsV1.files),
  scope: z.enum(["offline", "native", "product-capture"]),
  fidelityThreshold: z.number().min(0).max(1).nullable(),
  fidelityPolicy: packFidelityPolicySchemaV1.optional(),
  reason: packTextSchema.nullable(), decisionRecordId: packIdSchema.nullable(),
});
export type PackValidationRecordV1 = z.infer<typeof packValidationRecordSchemaV1>;
export const packValidationArtifactSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  validationId: packIdSchema,
  check: z.enum([...packValidationChecksV1, "rights"]),
  testId: packIdSchema,
  testVersion: packVersionSchema,
  status: z.enum(["passing", "failing", "blocked", "not-run"]),
  inputHashes: packValidationInputHashesSchemaV1,
  scope: z.enum(["offline", "native", "product-capture"]),
  fidelityThreshold: z.number().min(0).max(1).nullable(),
  fidelityPolicy: packFidelityPolicySchemaV1.optional(),
  reason: packTextSchema.nullable(),
  effectiveMode: z.enum(["sandboxed", "split-sandboxed", "non-sandboxed"]).nullable(),
  evidence: z.array(z.strictObject({
    path: packPathSchema,
    role: z.enum(["source", "style", "tokens", "theme", "layout", "test-fixture", "design", "built-js", "built-css",
      "source-map", "font", "icon-original", "icon-transformed", "capture", "test-evidence", "license"]),
    mime: packFileSchemaV1.shape.mime,
    byteCount: z.number().int().nonnegative().max(packLimitsV1.outputBytes),
    sha256: packHashSchema,
  })).max(packLimitsV1.files),
  details: packJsonValueSchema,
});
export type PackValidationArtifactV1 = z.infer<typeof packValidationArtifactSchemaV1>;
const packManifestComponentSchemaV1 = packComponentSchemaV1.extend({
  builtEntry: packPathSchema.nullable(), sourceHash: packHashSchema, buildHash: packHashSchema.nullable(),
});
const manifestFields = {
  schemaVersion: z.literal(1), identity: packIdentitySchemaV1, compatibility: packCompatibilitySchemaV1,
  runtimeManifestHash: packHashSchema,
  productBuild: z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("captured"), value: packTextSchema,
      kind: z.enum(["site", "fingerprint"]).optional(), sessionId: packIdSchema.optional() }),
    z.strictObject({ status: z.literal("missing"), reason: packTextSchema }),
  ]),
  components: z.array(packManifestComponentSchemaV1).max(64),
  files: z.array(packFileSchemaV1).min(1).max(packLimitsV1.files),
  references: z.array(packEvidenceReceiptSchemaV1).max(
    128 + packLimitsDependencyV1.icons),
  assets: z.array(packAssetRecordSchemaV1).max(
    128 + packLimitsDependencyV1.icons),
  dependencies: z.array(packDependencyPinSchemaV1).max(packLimitsDependencyV1.dependencies).optional().default([]),
  bundledDependencyIcons: z.array(packBundledDependencyIconSchemaV1)
    .max(packLimitsDependencyV1.icons).optional().default([]),
  consumerManifestPath: packPathSchema.optional(),
  rights: packRightsSchemaV1.optional(),
  validation: z.array(packValidationRecordSchemaV1).min(1).max(128),
  build: packBuildResultSchemaV1,
};
export const packManifestSchemaV1 = z.discriminatedUnion("status", [
  z.strictObject({ ...manifestFields, status: z.literal("draft"), blockedReasons: z.array(packTextSchema).min(1).max(128) }),
  z.strictObject({
    ...manifestFields,
    components: z.array(packManifestComponentSchemaV1).min(1).max(64),
    status: z.literal("executable-candidate"),
    blockedReasons: z.array(packTextSchema).max(0),
  }),
]);
export type PackManifestV1 = z.infer<typeof packManifestSchemaV1>;
export const packEvidenceMetadataSchemaV3 = packEvidenceReceiptSchemaV1.omit({ filePath: true }).extend({
  schemaVersion: z.literal(3),
});
export type PackEvidenceMetadataV3 = z.infer<typeof packEvidenceMetadataSchemaV3>;
export const packFormat3ReferenceSchema = z.union([
  packEvidenceMetadataSchemaV3,
  packEvidenceReceiptSchemaV1.refine(
    (receipt) => receipt.representation !== "screenshot",
    "Format 3 screenshot evidence must use pathless metadata.",
  ),
]);
export type PackFormat3Reference = z.infer<typeof packFormat3ReferenceSchema>;
const manifestFieldsV3 = {
  ...manifestFields,
  schemaVersion: z.literal(3),
  kind: z.literal("component-pack"),
  files: z.array(packFileSchemaV1).min(1).max(packLimitsV1.files).refine(
    (files) => !packInventoryContainsCapturePixels(files),
    "Format 3 package inventories cannot contain capture pixels.",
  ),
  references: z.array(packFormat3ReferenceSchema).max(128 + packLimitsDependencyV1.icons),
};
export const packManifestSchemaV3ComponentPack = z.discriminatedUnion("status", [
  z.strictObject({
    ...manifestFieldsV3,
    status: z.literal("draft"),
    blockedReasons: z.array(packTextSchema).min(1).max(128),
  }),
  z.strictObject({
    ...manifestFieldsV3,
    components: z.array(packManifestComponentSchemaV1).min(1).max(64),
    status: z.literal("executable-candidate"),
    blockedReasons: z.array(packTextSchema).max(0),
  }),
]);
export type PackManifestV3ComponentPack = z.infer<typeof packManifestSchemaV3ComponentPack>;
export type PackComponentManifest = PackManifestV1 | PackManifestV3ComponentPack;
const iconCollectionManifestFieldsV2 = {
  schemaVersion: z.literal(2),
  kind: z.literal("icon-collection"),
  identity: packIdentitySchemaV1,
  assetFormatCompatibility: z.literal(packAssetFormatCompatibilityV2),
  transformVersion: packVersionSchema,
  assetVerifierCompatibility: packVersionSchema,
  components: z.array(z.never()).length(0),
  files: z.array(packIconCollectionFileSchemaV2).min(1).max(packLimitsIconCollectionV2.files),
  references: z.array(packIconCollectionEvidenceReceiptSchemaV2).min(1).max(packLimitsIconCollectionV2.assets),
  assets: z.array(packAssetRecordSchemaV1).min(1).max(packLimitsIconCollectionV2.assets),
  rights: packRightsSchemaV1.optional(),
  validation: z.array(packIconCollectionValidationRecordSchemaV2).min(packIconCollectionValidationChecksV2.length).max(128),
};
export const packManifestSchemaV2IconCollection = z.discriminatedUnion("status", [
  z.strictObject({
    ...iconCollectionManifestFieldsV2,
    status: z.literal("draft"),
    blockedReasons: z.array(packTextSchema).min(1).max(packLimitsIconCollectionV2.diagnostics),
  }),
  z.strictObject({
    ...iconCollectionManifestFieldsV2,
    status: z.literal("validated-candidate"),
    blockedReasons: z.array(packTextSchema).max(0),
  }),
]);
export type PackManifestV2IconCollection = z.infer<typeof packManifestSchemaV2IconCollection>;
export const packManifestSchema = z.union([
  packManifestSchemaV1,
  packManifestSchemaV2IconCollection,
  packManifestSchemaV3ComponentPack,
]);
export type PackManifest = z.infer<typeof packManifestSchema>;

export type PackManifestCompatibility = {
  format: "legacy-component-pack" | "icon-collection-v2" | "component-pack-v3" | "unsupported";
  canLoad: boolean;
  canRebuildDraft: boolean;
  metadataOnlyEvidenceImport: boolean;
  exportAllowed: boolean;
  exportReason: "allowed" | "capture-pixels" | "unsupported-format";
};
export function classifyPackManifestCompatibility(manifest: {
  schemaVersion?: unknown;
  kind?: unknown;
  files?: readonly Pick<PackFileV1, "path" | "role" | "mime">[];
}): PackManifestCompatibility {
  if (manifest.schemaVersion === 3 && manifest.kind === "component-pack") {
    const containsPixels = packInventoryContainsCapturePixels(manifest.files ?? []);
    return {
      format: "component-pack-v3",
      canLoad: true,
      canRebuildDraft: true,
      metadataOnlyEvidenceImport: true,
      exportAllowed: !containsPixels,
      exportReason: containsPixels ? "capture-pixels" : "allowed",
    };
  }
  if (manifest.schemaVersion === 1) {
    const containsPixels = packInventoryContainsCapturePixels(manifest.files ?? []);
    return {
      format: "legacy-component-pack",
      canLoad: true,
      canRebuildDraft: true,
      metadataOnlyEvidenceImport: false,
      exportAllowed: !containsPixels,
      exportReason: containsPixels ? "capture-pixels" : "allowed",
    };
  }
  if (manifest.schemaVersion === 2 && manifest.kind === "icon-collection") {
    return {
      format: "icon-collection-v2",
      canLoad: true,
      canRebuildDraft: false,
      metadataOnlyEvidenceImport: false,
      exportAllowed: true,
      exportReason: "allowed",
    };
  }
  return {
    format: "unsupported",
    canLoad: false,
    canRebuildDraft: false,
    metadataOnlyEvidenceImport: false,
    exportAllowed: false,
    exportReason: "unsupported-format",
  };
}
export const packLibraryRecordSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), status: z.literal("accepted"),
  packId: packIdSchema, version: packVersionSchema, contentHash: packHashSchema,
  packageLocator: packIdSchema,
  acceptance: z.strictObject({
    actor: z.literal("local-author"), authorId: packIdSchema, acceptedAt: packTimeSchema, contentHash: packHashSchema,
  }),
  inspectedValidationHashes: z.array(z.strictObject({ validationId: packIdSchema, sha256: packHashSchema })).min(1).max(128),
});
export type PackLibraryRecordV1 = z.infer<typeof packLibraryRecordSchemaV1>;

// The SDK shape is derived from the same authorable definitions as the manifest.
export const packCandidateOutputJsonSchemaV1 = z.toJSONSchema(packCandidateOutputSchemaV1, {
  target: "draft-7", unrepresentable: "any",
});
export const packCandidateOutputJsonSchemaV2IconCollection = z.toJSONSchema(packCandidateOutputSchemaV2IconCollection, {
  target: "draft-7", unrepresentable: "any",
});
