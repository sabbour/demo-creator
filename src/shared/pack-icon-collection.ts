import { z } from "zod";
import {
  packCreationTaskSchemaV1,
  packWorkspaceBindingSchemaV1,
  type PackCreationTaskV1,
  type PackWorkspaceBindingV1,
} from "./pack-creator.js";
import {
  packCandidateOutputSchemaV2IconCollection,
  packHashSchema,
  packIdSchema,
  packIconSourceFileEvidenceReceiptSchemaV2,
  packIconCollectionValidationRecordSchemaV2,
  packLimitsIconCollectionV2,
  packRevisionSchema,
  packTextSchema,
  packVersionSchema,
} from "./packs.js";

export const packIconCollectionBriefSchemaV2 = z.strictObject({
  schemaVersion: z.literal(2),
  contentType: z.literal("icon-collection"),
  product: z.strictObject({ productId: packIdSchema, name: packTextSchema }),
  version: packVersionSchema,
  intendedContents: packTextSchema,
  sourceLabel: packTextSchema.optional(),
  sourceIds: z.array(packIdSchema).max(128),
});
export type PackIconCollectionBriefV2 = z.infer<typeof packIconCollectionBriefSchemaV2>;
export const packIconCollectionBriefUpdateSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  version: packVersionSchema,
  intendedContents: packTextSchema,
  references: z.array(z.string().url().max(2048)).max(128)
    .refine((references) => new Set(references).size === references.length),
  sourceLabel: z.string().trim().min(1).max(2048),
});
export type PackIconCollectionBriefUpdateV2 = z.infer<typeof packIconCollectionBriefUpdateSchemaV2>;

export const packIconCollectionIntakeSchemaV2 = z.strictObject({
  schemaVersion: z.literal(2),
  productName: packTextSchema,
  version: packVersionSchema.optional(),
  intendedContents: packTextSchema,
  references: z.array(z.string().max(8192)).max(128),
});
export type PackIconCollectionIntakeV2 = z.infer<typeof packIconCollectionIntakeSchemaV2>;

export const packIconCollectionSourceSchemaV2 = z.strictObject({
  sourceId: packIdSchema,
  name: packTextSchema,
  locator: z.strictObject({
    kind: z.enum(["opaque", "public-url"]),
    value: packTextSchema,
  }),
});
export type PackIconCollectionSourceV2 = z.infer<typeof packIconCollectionSourceSchemaV2>;

export const packIconWorkspaceAssetSchemaV2 = z.strictObject({
  assetId: packIdSchema,
  name: packTextSchema,
  sourceId: packIdSchema,
  stableId: z.string().trim().min(1).max(256).optional(),
  category: packTextSchema.optional(),
  keywords: z.array(packTextSchema).max(64).optional(),
  sourceName: packTextSchema.optional(),
  sourceUrl: z.string().url().max(2048).nullable().optional(),
  mime: z.enum(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]),
  selected: z.boolean(),
  rightsLicenseHash: packHashSchema.nullable().optional(),
  rightsGroupHash: packHashSchema.nullable().optional(),
  safety: z.strictObject({
    status: z.enum(["passing", "failing", "blocked", "not-run"]),
    reason: packTextSchema.nullable(),
  }),
  receipt: packIconSourceFileEvidenceReceiptSchemaV2,
});
export type PackIconWorkspaceAssetV2 = z.infer<typeof packIconWorkspaceAssetSchemaV2>;

export const packIconWorkspaceCandidateSchemaV2 = z.strictObject({
  candidateId: packIdSchema,
  revision: packRevisionSchema,
  contentHash: packHashSchema,
  packageContentHash: packHashSchema.nullable(),
  status: z.enum(["draft", "validated-candidate"]),
  output: packCandidateOutputSchemaV2IconCollection,
  validation: z.array(packIconCollectionValidationRecordSchemaV2).max(128),
});
export type PackIconWorkspaceCandidateV2 = z.infer<typeof packIconWorkspaceCandidateSchemaV2>;

export const packIconWorkspaceFindingSchemaV2 = z.strictObject({
  assetId: packIdSchema.nullable(),
  severity: z.enum(["info", "warning", "error"]),
  message: packTextSchema,
});
export type PackIconWorkspaceFindingV2 = z.infer<typeof packIconWorkspaceFindingSchemaV2>;

export const packIconDiscoveredInventorySchemaV2 = z.strictObject({
  pageUrl: z.string().url(),
  inventoryHash: packHashSchema,
  totalCount: z.number().int().nonnegative(),
  uniqueContentCount: z.number().int().nonnegative(),
  expectedTotal: z.number().int().nonnegative().nullable(),
  countGap: z.number().int().nonnegative().nullable(),
  partial: z.boolean(),
  unresolvedTargets: z.array(z.unknown()).max(4096),
  discoveredAt: z.iso.datetime({ offset: true }),
});
export type PackIconDiscoveredInventoryV2 = z.infer<
  typeof packIconDiscoveredInventorySchemaV2
>;

export function normalizePackIconDiscoveredInventoryV2(
  summary: {
    pageUrl: string;
    inventoryHash: string;
    totalCount: number;
    uniqueContentCount: number;
    expectedTotal: number | null;
    countGap: number | null;
    partial: boolean;
    unresolvedTargets: unknown[];
    discoveredAt: string;
  },
): PackIconDiscoveredInventoryV2 {
  return packIconDiscoveredInventorySchemaV2.parse({
    pageUrl: summary.pageUrl,
    inventoryHash: summary.inventoryHash,
    totalCount: summary.totalCount,
    uniqueContentCount: summary.uniqueContentCount,
    expectedTotal: summary.expectedTotal,
    countGap: summary.countGap,
    partial: summary.partial,
    unresolvedTargets: summary.unresolvedTargets,
    discoveredAt: summary.discoveredAt,
  });
}

export const packIconCollectionWorkspaceSnapshotSchemaV2 = z.strictObject({
  schemaVersion: z.literal(2),
  kind: z.literal("icon-collection"),
  workspaceId: packIdSchema,
  revision: packRevisionSchema,
  brief: packIconCollectionBriefSchemaV2,
  sources: z.array(packIconCollectionSourceSchemaV2).max(128),
  references: z.array(z.strictObject({
    referenceId: packIdSchema,
    url: z.string().url(),
  })).max(128),
  assets: z.array(packIconWorkspaceAssetSchemaV2).max(packLimitsIconCollectionV2.assets),
  candidate: packIconWorkspaceCandidateSchemaV2.nullable(),
  creationTask: packCreationTaskSchemaV1.nullable(),
  intakeProgress: z.strictObject({
    acquired: z.number().int().nonnegative(),
    total: z.number().int().positive(),
    sourceLabel: packTextSchema,
  }).nullable().optional(),
  discoveredInventory: packIconDiscoveredInventorySchemaV2.nullable().optional(),
  findings: z.array(packIconWorkspaceFindingSchemaV2).max(packLimitsIconCollectionV2.diagnostics),
});
export type PackIconCollectionWorkspaceSnapshotV2 = z.infer<typeof packIconCollectionWorkspaceSnapshotSchemaV2>;

export const packIconCollectionPageSizeV2 = 64;

export interface PackIconCollectionBrowserSnapshotV2
  extends Omit<PackIconCollectionWorkspaceSnapshotV2, "assets" | "findings"> {
  assets: never[];
  findings: never[];
  assetCount: number;
  activeAssetCount: number;
  removedAssetCount: number;
  skippedAssetCount: number;
  lastRemovedAssetId: string | null;
  inventoryHash: string;
}

export const packIconCollectionPageRequestSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  list: z.enum(["active", "removed", "safety"]),
  page: z.number().int().positive(),
  query: z.string().max(256).optional(),
  category: z.string().max(120).optional(),
  markedAssetIds: z.array(packIdSchema).max(packLimitsIconCollectionV2.assets).optional(),
});
export type PackIconCollectionPageRequestV2 =
  z.infer<typeof packIconCollectionPageRequestSchemaV2>;

export const packIconCollectionSafetyPageRequestSchemaV2 = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  contentHash: packHashSchema,
  page: z.number().int().positive(),
});
export type PackIconCollectionSafetyPageRequestV2 =
  z.infer<typeof packIconCollectionSafetyPageRequestSchemaV2>;

export interface PackIconCollectionPageRowV2 {
  assetId: string;
  name: string;
  displayName: string;
  category: string;
  imageHash: string;
  mime: PackIconWorkspaceAssetV2["mime"];
  selected: boolean;
}

export interface PackIconCollectionSafetyRowV2 {
  id: string;
  name: string;
  reason: string;
}

export interface PackIconCollectionPageV2 {
  workspaceId: string;
  revision: number;
  list: "active" | "removed" | "safety";
  page: number;
  pageCount: number;
  total: number;
  pageStart: number;
  pageEnd: number;
  rows: PackIconCollectionPageRowV2[];
  safetyRows: PackIconCollectionSafetyRowV2[];
  categories: Array<{ name: string; count: number }>;
  validMarkedAssetIds: string[];
}

export interface PackIconCollectionSafetyPageV2 {
  packId: string;
  version: string;
  contentHash: string;
  page: number;
  pageCount: number;
  total: number;
  pageStart: number;
  pageEnd: number;
  rows: PackIconCollectionSafetyRowV2[];
}

export interface PackIconCollectionAcceptedSummaryV2 {
  record: import("./packs.js").PackLibraryRecordV1;
  manifest: Omit<import("./packs.js").PackManifestV2IconCollection, "assets" | "files"> & {
    assetCount: number;
  };
  contentHash: string;
  skippedAssetCount: number;
}

export const packIconCollectionFileSelectionSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  sourceLabel: packTextSchema,
});
export type PackIconCollectionFileSelectionV2 = z.infer<typeof packIconCollectionFileSelectionSchemaV2>;

export const packIconPreviewHandleSchemaV2 = z.strictObject({
  handleId: z.string().uuid(),
  mime: z.enum(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]),
  byteCount: z.number().int().positive().max(32 * 1024 * 1024),
});
export type PackIconPreviewHandleV2 = z.infer<typeof packIconPreviewHandleSchemaV2>;

export const packIconPreviewRequestSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  assetId: packIdSchema,
  variant: z.enum(["original", "packaged"]),
  displaySize: z.number().positive().max(2048).optional(),
  pixelRatio: z.number().positive().max(8).optional(),
});
export type PackIconPreviewRequestV2 = z.infer<typeof packIconPreviewRequestSchemaV2>;

export const packIconPreviewHandleReadSchemaV2 = z.strictObject({
  handleId: z.string().uuid(),
});
export type PackIconPreviewHandleReadV2 = z.infer<typeof packIconPreviewHandleReadSchemaV2>;

export const packIconCollectionCreateCandidateSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
});
export type PackIconCollectionCreateCandidateV2 = z.infer<typeof packIconCollectionCreateCandidateSchemaV2>;

export const packIconCollectionLibraryAcceptanceSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  packageContentHash: packHashSchema,
});
export type PackIconCollectionLibraryAcceptanceV2 = z.infer<typeof packIconCollectionLibraryAcceptanceSchemaV2>;

export const packIconCollectionSelectionSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  assetIds: z.array(packIdSchema).max(packLimitsIconCollectionV2.assets),
}).refine((value) => new Set(value.assetIds).size === value.assetIds.length, {
  message: "Icon names must be unique.",
  path: ["assetIds"],
});
export type PackIconCollectionSelectionV2 = z.infer<typeof packIconCollectionSelectionSchemaV2>;

export const packIconCollectionChangeSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  assetIds: z.array(packIdSchema).min(1).max(packLimitsIconCollectionV2.assets),
}).refine((value) => new Set(value.assetIds).size === value.assetIds.length, {
  message: "Icon names must be unique.",
  path: ["assetIds"],
});
export type PackIconCollectionChangeV2 = z.infer<typeof packIconCollectionChangeSchemaV2>;

export const packIconCollectionBrowserAssetRequestSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  sourceLabel: packTextSchema,
  assets: z.array(z.strictObject({
    name: z.string().trim().min(1).max(120),
    selector: z.string().trim().min(1).max(4000),
    tabId: z.string().trim().min(1).max(128).optional(),
  })).min(1).max(32),
});
export type PackIconCollectionBrowserAssetRequestV2 =
  z.infer<typeof packIconCollectionBrowserAssetRequestSchemaV2>;

export const packIconCollectionBrowserInventoryItemSchemaV2 = z.strictObject({
  stableId: z.string().trim().min(1).max(256),
  name: z.string().trim().min(1).max(120),
  selector: z.string().trim().min(1).max(4000),
  pageUrl: z.string().url().max(2048),
  categoryPath: z.array(packTextSchema).max(16).optional(),
  keywords: z.array(packTextSchema).max(64).optional(),
  sourceName: packTextSchema.optional(),
});
export type PackIconCollectionBrowserInventoryItemV2 =
  z.infer<typeof packIconCollectionBrowserInventoryItemSchemaV2>;

export const packIconCollectionBrowserInventoryRequestSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  sourceLabel: packTextSchema,
  pageUrl: z.string().url().max(2048),
  inventoryHash: packHashSchema,
  expectedCount: z.number().int().min(1).max(packLimitsIconCollectionV2.assets),
  items: z.array(packIconCollectionBrowserInventoryItemSchemaV2)
    .min(1).max(packLimitsIconCollectionV2.assets)
    .refine((items) => new Set(items.map((item) => item.stableId)).size === items.length, {
      message: "Discovered icon identities must be unique.",
      path: ["items"],
    })
    .optional(),
});
export type PackIconCollectionBrowserInventoryRequestV2 =
  z.infer<typeof packIconCollectionBrowserInventoryRequestSchemaV2>;

export interface PackIconCollectionSourceFileV2 {
  fileName: string;
  bytes: Uint8Array;
}

export interface PackIconCollectionStoredEvidenceV2 {
  receipt: z.infer<typeof packIconSourceFileEvidenceReceiptSchemaV2>;
  mime: PackIconWorkspaceAssetV2["mime"];
  bytes: Uint8Array;
  licenseBytes?: Uint8Array;
}

export interface PackIconCollectionDraftListItemV2 {
  workspaceId: string;
  name: string;
  revision: number;
  packId?: string | null;
  candidateName: string | null;
  status: "draft" | "invalid";
  diagnostic?: string;
  creationTaskStatus?: "running" | "paused" | "completed" | "stopped" | "failed";
  creationTaskUpdatedAt?: string;
  creationTaskMessage?: string;
  iconCount?: number;
  previewIcons?: PackIconListPreviewV1[];
}

export interface PackIconListPreviewV1 {
  assetId: string;
  name: string;
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";
  dataBase64: string;
}

export function selectPackIconPreviewAssets<T extends {
  assetId: string;
  category?: string | undefined;
}>(
  assets: readonly T[],
  limit = 4,
): T[] {
  if (limit <= 0) return [];
  const selected: T[] = [];
  const selectedIds = new Set<string>();
  const categories = new Set<string>();
  for (const asset of assets) {
    const category = asset.category?.trim() || "";
    if (categories.has(category)) continue;
    selected.push(asset);
    selectedIds.add(asset.assetId);
    categories.add(category);
    if (selected.length === limit) return selected;
  }
  for (const asset of assets) {
    if (selectedIds.has(asset.assetId)) continue;
    selected.push(asset);
    selectedIds.add(asset.assetId);
    if (selected.length === limit) break;
  }
  return selected;
}

export interface PackIconCollectionDraftPackageV2 {
  manifest: import("./packs.js").PackManifestV2IconCollection;
  manifestYaml: string;
  files: Array<{ path: string; bytes: Uint8Array }>;
}

export interface PackIconCollectionSnapshotBindingV2 {
  workspaceId: string;
  revision: number;
  candidateId: string | null;
  candidateRevision: number | null;
  candidateHash: string | null;
}

export type PackIconCollectionTaskV2 = PackCreationTaskV1;
