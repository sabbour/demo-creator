import { z } from "zod";
import {
  isSafePackPath,
  packHashSchema,
  packIdSchema,
  packLimitsDependencyV1,
  packLimitsIconCollectionV2,
  packLimitsV1,
  packVersionSchema,
  type PackLibraryRecordV1,
} from "./packs.js";
import type { PackImportResult } from "./pack-workspace-ipc.js";

export const PACK_EXCHANGE_LIMITS = Object.freeze({
  maxZipBytes: 520 * 1024 * 1024,
  maxExpandedPackageBytes: 512 * 1024 * 1024,
  maxEntries: 65_536,
  maxPortableRecordBytes: 1024 * 1024,
  maxFileBytes: packLimitsV1.outputBytes,
  maxComponentManifestBytes: packLimitsDependencyV1.manifestBytes,
  maxIconManifestBytes: packLimitsIconCollectionV2.manifestBytes,
  maxComponentFiles: packLimitsV1.files,
  maxIconFiles: packLimitsIconCollectionV2.files,
  maxIconAggregateBytes: packLimitsIconCollectionV2.aggregateBytes,
});

export const portablePackLibraryRecordSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  packId: packIdSchema,
  version: packVersionSchema,
  contentHash: packHashSchema,
  inspectedValidationHashes: z.array(z.strictObject({
    validationId: packIdSchema,
    sha256: packHashSchema,
  })).min(1).max(128),
});

export type PortablePackLibraryRecordV1 = z.infer<typeof portablePackLibraryRecordSchemaV1>;

export const packExchangeGitHubHostSchema = z.string().trim().min(1).max(255).refine(
  (value) => /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/u.test(value) && !value.includes(".."),
  "Enter a valid GitHub hostname.",
);

export const packExchangeGitHubAccountSchema = z.string().trim().min(1).max(100).refine(
  (value) => /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/u.test(value) && !value.includes(".."),
  "Select a valid GitHub account.",
);

export const packExchangeGitHubOwnerSchema = z.string().trim().min(1).max(100).refine(
  (value) => /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/u.test(value) && !value.includes("--"),
  "Enter a valid GitHub owner or organization.",
);

export const packExchangeGitHubRepoSchema = z.string().trim().min(1).max(100).refine(
  (value) => /^[A-Za-z0-9._-]+$/u.test(value) && value !== "." && value !== ".." && !value.includes(".."),
  "Enter a valid GitHub repository name.",
);

export const packExchangeGitHubBranchSchema = z.string().trim().min(1).max(200).refine(
  (value) =>
    !value.startsWith("/") &&
    !value.endsWith("/") &&
    !value.startsWith(".") &&
    !value.endsWith(".") &&
    !value.endsWith(".lock") &&
    !value.includes("..") &&
    !value.includes("//") &&
    !value.includes("@{") &&
    !/[\u0000-\u0020\u007f~^:?*[\\]/u.test(value),
  "Enter a valid Git branch name.",
);

export const packExchangeGitCommitSchema = z.string().trim().refine(
  (value) => /^[a-f0-9]{40}$/u.test(value) || /^[a-f0-9]{64}$/u.test(value),
  "Enter an exact Git commit ID.",
);

export function packExchangeFolderPath(packId: string, version: string): string {
  const safePackId = packIdSchema.parse(packId);
  const safeVersion = packVersionSchema.parse(version);
  const folder = `packs/${safePackId}/${safeVersion}`;
  if (!isSafePackPath(folder)) {
    throw new Error("The Pack exchange folder path is invalid.");
  }
  return folder;
}

export const packExchangeZipExportRequestSchema = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  operationId: z.string().uuid().optional(),
});
export type PackExchangeZipExportRequest = z.infer<typeof packExchangeZipExportRequestSchema>;

export const packExchangeZipImportRequestSchema = z.strictObject({
  operationId: z.string().uuid().optional(),
});
export type PackExchangeZipImportRequest = z.infer<typeof packExchangeZipImportRequestSchema>;

export type PackExchangeZipExportResult =
  | { kind: "cancelled" }
  | {
      kind: "exported";
      filePath: string;
      packId: string;
      version: string;
      contentHash: string;
      fileCount: number;
      byteCount: number;
    }
  | {
      kind: "failed";
      reason: string;
    };

export type PackExchangeStep =
  | "checking-files"
  | "writing-zip"
  | "reading-zip"
  | "checking-github"
  | "publishing-github"
  | "reading-github"
  | "installing";

export const packExchangeProgressEventSchema = z.strictObject({
  operationId: z.string().min(1).max(128),
  kind: z.enum(["export-zip", "import-zip", "publish-github", "import-github"]),
  packId: packIdSchema.optional(),
  version: packVersionSchema.optional(),
  step: z.enum([
    "checking-files",
    "writing-zip",
    "reading-zip",
    "checking-github",
    "publishing-github",
    "reading-github",
    "installing",
  ]),
  label: z.string().min(1).max(200),
  filesCompleted: z.number().int().nonnegative(),
  filesTotal: z.number().int().nonnegative().nullable(),
  bytesCompleted: z.number().int().nonnegative(),
  bytesTotal: z.number().int().nonnegative().nullable(),
});
export type PackExchangeProgressEvent = z.infer<typeof packExchangeProgressEventSchema>;

export interface PackExchangeToolStatus {
  gitInstalled: boolean;
  gitVersion: string | null;
  ghInstalled: boolean;
  ghVersion: string | null;
  ghSupported: boolean;
  ready: boolean;
  guidance: string | null;
}

export interface PackExchangeGitHubAccount {
  host: string;
  account: string;
  active: boolean;
}

export interface PackExchangeAccountsResult {
  tools: PackExchangeToolStatus;
  accounts: PackExchangeGitHubAccount[];
  lastSelectedByRepo: Record<string, { host: string; account: string }>;
  loginCommandTemplate: string;
}

export const packExchangeGitHubPublishPrepareRequestSchema = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  host: packExchangeGitHubHostSchema,
  account: packExchangeGitHubAccountSchema,
  owner: packExchangeGitHubOwnerSchema,
  repository: packExchangeGitHubRepoSchema,
  branch: packExchangeGitHubBranchSchema,
  createRepository: z.boolean().optional().default(false),
  visibility: z.enum(["private", "public"]).optional().default("private"),
  createBranch: z.boolean().optional().default(false),
  startingRef: packExchangeGitHubBranchSchema.optional(),
  operationId: z.string().uuid().optional(),
});
export type PackExchangeGitHubPublishPrepareRequest =
  z.infer<typeof packExchangeGitHubPublishPrepareRequestSchema>;

export interface PackExchangeGitHubPublishPlan {
  planId: string;
  host: string;
  account: string;
  owner: string;
  repository: string;
  visibility: "private" | "public";
  createRepository: boolean;
  branch: string;
  createBranch: boolean;
  reviewedTipOid: string | null;
  startingCommitOid: string | null;
  folderPath: string;
  packId: string;
  version: string;
  contentHash: string;
  fileCount: number;
  totalBytes: number;
  files: Array<{ path: string; byteCount: number }>;
  requiresPublicConfirmation: boolean;
}

export type PackExchangeBlockCode =
  | "tools-missing"
  | "auth-required"
  | "access-denied"
  | "secret-detected"
  | "limit-exceeded"
  | "unsafe-path"
  | "invalid-pack"
  | "repository-exists"
  | "repository-missing";

export type PackExchangeGitHubPublishPrepareResult =
  | { kind: "cancelled" }
  | {
      kind: "already-published";
      packId: string;
      version: string;
      contentHash: string;
      folderPath: string;
      commitId: string;
    }
  | {
      kind: "conflict";
      reason: string;
      folderPath: string;
      commitId: string | null;
    }
  | {
      kind: "blocked";
      code: PackExchangeBlockCode;
      reason: string;
      guidance?: string;
    }
  | {
      kind: "ready-for-approval";
      plan: PackExchangeGitHubPublishPlan;
    };

export const packExchangeGitHubPublishExecuteRequestSchema = z.strictObject({
  planId: z.string().uuid(),
  approved: z.literal(true),
  publicConfirmed: z.boolean().optional(),
  operationId: z.string().uuid().optional(),
});
export type PackExchangeGitHubPublishExecuteRequest =
  z.infer<typeof packExchangeGitHubPublishExecuteRequestSchema>;

export type PackExchangeGitHubPublishExecuteResult =
  | { kind: "cancelled" }
  | {
      kind: "published";
      host: string;
      owner: string;
      repository: string;
      branch: string;
      folderPath: string;
      commitId: string;
      packId: string;
      version: string;
      contentHash: string;
      repositoryCreated: boolean;
    }
  | {
      kind: "tip-moved";
      reason: string;
      repositoryCreated: boolean;
    }
  | {
      kind: "protected-branch";
      reason: string;
      repositoryCreated: boolean;
    }
  | {
      kind: "uncertain-destination";
      reason: string;
      repositoryCreated: boolean;
      destinationStatus: "not-published" | "unknown";
    }
  | {
      kind: "failed";
      reason: string;
      repositoryCreated: boolean;
      offerZipExport?: boolean;
      guidance?: string;
    };

export const packExchangeGitHubImportPrepareRequestSchema = z.strictObject({
  host: packExchangeGitHubHostSchema,
  account: packExchangeGitHubAccountSchema,
  owner: packExchangeGitHubOwnerSchema,
  repository: packExchangeGitHubRepoSchema,
  commitId: packExchangeGitCommitSchema,
  packId: packIdSchema,
  version: packVersionSchema,
});
export type PackExchangeGitHubImportPrepareRequest =
  z.infer<typeof packExchangeGitHubImportPrepareRequestSchema>;

export interface PackExchangeGitHubImportPlan {
  planId: string;
  host: string;
  account: string;
  owner: string;
  repository: string;
  commitId: string;
  folderPath: string;
  packId: string;
  version: string;
}

export type PackExchangeGitHubImportPrepareResult =
  | {
      kind: "blocked";
      code: PackExchangeBlockCode;
      reason: string;
      guidance?: string;
    }
  | {
      kind: "ready-for-approval";
      plan: PackExchangeGitHubImportPlan;
    };

export const packExchangeGitHubImportExecuteRequestSchema = z.strictObject({
  planId: z.string().uuid(),
  approved: z.literal(true),
  operationId: z.string().uuid().optional(),
});
export type PackExchangeGitHubImportExecuteRequest =
  z.infer<typeof packExchangeGitHubImportExecuteRequestSchema>;

export const packExchangeIpcChannels = {
  exportZip: "pack-exchange:export-zip",
  importZip: "pack-exchange:import-zip",
  listGitHubAccounts: "pack-exchange:list-github-accounts",
  prepareGitHubPublish: "pack-exchange:prepare-github-publish",
  executeGitHubPublish: "pack-exchange:execute-github-publish",
  prepareGitHubImport: "pack-exchange:prepare-github-import",
  executeGitHubImport: "pack-exchange:execute-github-import",
  cancel: "pack-exchange:cancel",
  progress: "pack-exchange:progress",
} as const;

export interface PackExchangeApi {
  exportZip(request: PackExchangeZipExportRequest): Promise<PackExchangeZipExportResult>;
  importZip(request?: PackExchangeZipImportRequest): Promise<PackImportResult>;
  listGitHubAccounts(): Promise<PackExchangeAccountsResult>;
  prepareGitHubPublish(
    request: PackExchangeGitHubPublishPrepareRequest,
  ): Promise<PackExchangeGitHubPublishPrepareResult>;
  executeGitHubPublish(
    request: PackExchangeGitHubPublishExecuteRequest,
  ): Promise<PackExchangeGitHubPublishExecuteResult>;
  prepareGitHubImport(
    request: PackExchangeGitHubImportPrepareRequest,
  ): Promise<PackExchangeGitHubImportPrepareResult>;
  executeGitHubImport(
    request: PackExchangeGitHubImportExecuteRequest,
  ): Promise<PackImportResult>;
  cancel(operationId: string): Promise<boolean>;
  onProgress(listener: (event: PackExchangeProgressEvent) => void): () => void;
}

export type PackExchangeInstalledRecord = PackLibraryRecordV1;
