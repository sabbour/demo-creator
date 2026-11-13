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
  sourceIds: z.array(packIdSchema).max(128),
});
export type PackIconCollectionBriefV2 = z.infer<typeof packIconCollectionBriefSchemaV2>;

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
  mime: z.enum(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]),
  selected: z.boolean(),
  rightsLicenseHash: packHashSchema.nullable(),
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
  assets: z.array(packIconWorkspaceAssetSchemaV2).max(128),
  candidate: packIconWorkspaceCandidateSchemaV2.nullable(),
  creationTask: packCreationTaskSchemaV1.nullable(),
  findings: z.array(packIconWorkspaceFindingSchemaV2).max(128),
});
export type PackIconCollectionWorkspaceSnapshotV2 = z.infer<typeof packIconCollectionWorkspaceSnapshotSchemaV2>;

export const packIconCollectionFileSelectionSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  sourceLabel: packTextSchema,
});
export type PackIconCollectionFileSelectionV2 = z.infer<typeof packIconCollectionFileSelectionSchemaV2>;

export const packIconCollectionRightsReviewSchemaV2 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  assetId: packIdSchema,
  contentReviewed: z.literal(true),
  licenseText: z.string().trim().min(1).max(1024 * 1024),
  restrictions: z.array(packTextSchema).min(1).max(32),
  attribution: packTextSchema,
  allowPackAsset: z.literal(true),
});
export type PackIconCollectionRightsReviewV2 = z.infer<typeof packIconCollectionRightsReviewSchemaV2>;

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
  assetIds: z.array(packIdSchema).max(128),
}).refine((value) => new Set(value.assetIds).size === value.assetIds.length, {
  message: "Icon names must be unique.",
  path: ["assetIds"],
});
export type PackIconCollectionSelectionV2 = z.infer<typeof packIconCollectionSelectionSchemaV2>;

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
  candidateName: string | null;
  status: "draft" | "invalid";
  diagnostic?: string;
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
