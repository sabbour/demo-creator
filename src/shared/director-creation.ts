import { z } from "zod";
import {
  packHashSchema,
  packIdSchema,
  packTextSchema,
  packVersionSchema,
} from "./packs.js";

export const directorCreationIpcChannels = {
  load: "director-creation:load",
  prepare: "director-creation:prepare",
  send: "director-creation:send",
  edit: "director-creation:edit",
  confirm: "director-creation:confirm",
  stop: "director-creation:stop",
} as const;

export const directorCreationKindSchema = z.enum(["project", "pack"]);
export type DirectorCreationKind = z.infer<typeof directorCreationKindSchema>;

export const directorPackKindSchema = z.enum(["icons", "components"]);
export type DirectorPackKind = z.infer<typeof directorPackKindSchema>;

export const directorPackReferenceSchema = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  contentHash: packHashSchema,
  name: packTextSchema,
  kind: z.enum(["icon-collection", "component-pack"]),
  label: packTextSchema.optional(),
  summary: z.string().max(1000).optional(),
});
export type DirectorPackReference = z.infer<typeof directorPackReferenceSchema>;

export const directorCreationModeSchema = z.enum(["interactive", "plan", "autopilot"]);
export type DirectorCreationMode = z.infer<typeof directorCreationModeSchema>;

export const directorProjectProposalSchema = z.strictObject({
  kind: z.literal("project"),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(12_000),
});
export type DirectorProjectProposal = z.infer<typeof directorProjectProposalSchema>;

export const directorPackProposalSchema = z.strictObject({
  kind: z.literal("pack"),
  packKind: directorPackKindSchema,
  productName: z.string().trim().min(1).max(120),
  surfaces: z.array(z.string().trim().min(1).max(2048)).max(64),
  references: z.array(z.string().url().max(2048)).max(64),
  version: z.string().trim().max(128),
  intendedContents: z.string().trim().max(4096),
  approvedRequest: z.string().trim().min(1).max(16_384),
});
export type DirectorPackProposal = z.infer<typeof directorPackProposalSchema>;

export type DirectorCreationProposal =
  | DirectorProjectProposal
  | DirectorPackProposal;

export const directorCreationNeedsDetailsSchema = z.strictObject({
  kind: directorCreationKindSchema,
  packKind: directorPackKindSchema.optional(),
  productName: z.string().max(120).optional(),
  name: z.string().max(120).optional(),
  description: z.string().max(12_000).optional(),
  surfaces: z.array(z.string().max(2048)).max(64).optional(),
  references: z.array(z.string().max(2048)).max(64).optional(),
  version: z.string().max(128).optional(),
  intendedContents: z.string().max(4096).optional(),
  approvedRequest: z.string().max(16_384).optional(),
  missing: z.array(z.string().min(1).max(128)).max(16),
  message: z.string().trim().min(1).max(16_384),
});
export type DirectorCreationNeedsDetails =
  z.infer<typeof directorCreationNeedsDetailsSchema>;

export const directorCreationSetupDataSchema = z.discriminatedUnion("complete", [
  z.strictObject({
    complete: z.literal(true),
    proposal: z.union([directorProjectProposalSchema, directorPackProposalSchema]),
  }),
  z.strictObject({
    complete: z.literal(false),
    details: directorCreationNeedsDetailsSchema,
  }),
]);
export type DirectorCreationSetupData = z.infer<typeof directorCreationSetupDataSchema>;

export interface DirectorCreationDisclosure {
  summary: string;
  message: string;
  currentValues: Record<string, unknown>;
  modelId: string;
  mode: DirectorCreationMode;
}

export interface DirectorCreationPrepared {
  kind: "setup";
  requestId: string;
  attemptId: string;
  proposalRevision: number;
  disclosure: DirectorCreationDisclosure;
}

export interface DirectorCreationClarification {
  kind: "clarification";
  message: string;
}

export interface DirectorCreationInformation {
  kind: "information";
  message: string;
}

export const directorCreationRouteSchema = z.enum([
  "new-project",
  "new-pack",
  "owner",
  "clarification",
  "information",
]);
export type DirectorCreationRoute = z.infer<typeof directorCreationRouteSchema>;

export const directorCreationRouteResponseSchema = z.strictObject({
  route: directorCreationRouteSchema,
  message: z.string().trim().min(1).max(1000),
});
export type DirectorCreationRouteResponse =
  z.infer<typeof directorCreationRouteResponseSchema>;

export interface DirectorCreationRouteReview {
  kind: "route";
  requestId: string;
  disclosure: DirectorCreationDisclosure;
}

export type DirectorCreationRouteResult =
  | { kind: "owner" }
  | DirectorCreationClarification
  | DirectorCreationInformation;

export type DirectorCreationPrepareResult =
  | DirectorCreationPrepared
  | DirectorCreationRouteReview
  | { kind: "owner" }
  | DirectorCreationClarification
  | DirectorCreationInformation;

export interface DirectorCreationUserMessage {
  text: string;
  sentAt: string;
}

export const MAX_DIRECTOR_CREATION_MESSAGES = 50;

export interface DirectorCreationState {
  schemaVersion: 1;
  lifetimeId: string;
  attemptId: string;
  requestId: string;
  kind: DirectorCreationKind;
  proposalRevision: number;
  confirmationRevision: number | null;
  mode: DirectorCreationMode;
  modelId: string;
  createdAt?: string;
  draft: string;
  /** Every user message sent for this attempt, oldest first. `draft` is the latest one. */
  messages?: DirectorCreationUserMessage[];
  proposal: DirectorCreationProposal | null;
  details: DirectorCreationNeedsDetails | null;
  packReferences?: DirectorPackReference[];
  message: string;
  existingPack?: {
    ownerId: string;
    packId: string;
    workspaceId: string;
    revision: number;
    name: string;
  };
  status: "review" | "needs-details" | "setup-running" | "creating" | "stopped" | "created" | "recovery";
  stopped: boolean;
  intakeId?: string;
  projectId?: string;
  expectedWorkspaceId?: string;
  targetDirectory?: string;
  result?: {
    kind: DirectorCreationKind;
    ownerId: string;
    workspaceId?: string;
    packId?: string;
    projectFilePath?: string;
    warnings: string[];
    nextAction?: {
      target: {
        kind: "project" | "pack";
        projectId?: string;
        editionId?: string;
        packId?: string;
        lifecycle: "draft";
        workspaceId?: string;
        draftRevision?: number;
      };
      requestText: string;
      structuredValues: Record<string, unknown>;
    };
  };
  error?: string;
}

const directorCreationResultSchema = z.strictObject({
  kind: directorCreationKindSchema,
  ownerId: z.string().min(1).max(255),
  workspaceId: z.string().min(1).max(255).optional(),
  packId: z.string().min(1).max(255).optional(),
  projectFilePath: z.string().min(1).max(32_767).optional(),
  warnings: z.array(z.string().max(16_384)).max(100),
  nextAction: z.strictObject({
    target: z.strictObject({
      kind: directorCreationKindSchema,
      projectId: z.string().uuid().optional(),
      editionId: z.string().min(1).max(255).optional(),
      packId: z.string().min(1).max(255).optional(),
      lifecycle: z.literal("draft"),
      workspaceId: z.string().min(1).max(255).optional(),
      draftRevision: z.number().int().nonnegative().optional(),
    }),
    requestText: z.string().min(1).max(16_384),
    structuredValues: z.record(z.string(), z.unknown()),
  }).optional(),
});

export interface DirectorCreationNextAction {
  target: NonNullable<DirectorCreationState["result"]>["nextAction"] extends
    { target: infer T } | undefined ? T : never;
  requestText: string;
  structuredValues: Record<string, unknown>;
}

export const directorCreationPrepareRequestSchema = z.strictObject({
  message: z.string().trim().min(1).max(12_000),
  modelId: z.string().min(1).max(255),
  mode: directorCreationModeSchema.optional(),
  kind: directorCreationKindSchema.optional(),
  ownerSelected: z.boolean().optional(),
  route: directorCreationRouteSchema.optional(),
  attemptId: z.string().uuid().optional(),
  packReferences: z.array(directorPackReferenceSchema).max(32).optional(),
});

export const directorCreationSendRequestSchema = z.strictObject({
  requestId: z.string().uuid(),
  attemptId: z.string().uuid().optional(),
  packReferences: z.array(directorPackReferenceSchema).max(32).optional(),
});

export const directorCreationConfirmRequestSchema = z.strictObject({
  attemptId: z.string().uuid(),
  proposalRevision: z.number().int().nonnegative(),
  lifetimeId: z.string().uuid(),
});

export const directorCreationEditRequestSchema = z.strictObject({
  attemptId: z.string().uuid(),
  proposalRevision: z.number().int().nonnegative(),
  proposal: z.unknown(),
  packReferences: z.array(directorPackReferenceSchema).max(32).optional(),
});

export const directorCreationStopRequestSchema = z.strictObject({
  attemptId: z.string().uuid(),
});

export const directorCreationStateSchema: z.ZodType<DirectorCreationState> =
  z.lazy(() => z.strictObject({
    schemaVersion: z.literal(1),
    lifetimeId: z.string().uuid(),
    attemptId: z.string().uuid(),
    requestId: z.string().uuid(),
    kind: directorCreationKindSchema,
    proposalRevision: z.number().int().nonnegative(),
    confirmationRevision: z.number().int().nonnegative().nullable(),
    mode: directorCreationModeSchema,
    modelId: z.string().min(1),
    createdAt: z.string().datetime().optional(),
    draft: z.string().max(16_384),
    messages: z.array(z.strictObject({
      text: z.string().max(16_384),
      sentAt: z.string().datetime(),
    })).max(MAX_DIRECTOR_CREATION_MESSAGES).optional(),
    proposal: z.union([directorProjectProposalSchema, directorPackProposalSchema]).nullable(),
    details: directorCreationNeedsDetailsSchema.nullable(),
    packReferences: z.array(directorPackReferenceSchema).max(32).optional(),
    message: z.string().max(16_384),
    existingPack: z.strictObject({
      ownerId: z.string().min(1).max(255),
      packId: z.string().min(1).max(255),
      workspaceId: z.string().min(1).max(255),
      revision: z.number().int().nonnegative(),
      name: z.string().min(1).max(120),
    }).optional(),
    status: z.enum(["review", "needs-details", "setup-running", "creating", "stopped", "created", "recovery"]),
    stopped: z.boolean(),
    intakeId: z.string().min(1).max(255).optional(),
    projectId: z.string().uuid().optional(),
    expectedWorkspaceId: z.string().min(1).max(255).optional(),
    targetDirectory: z.string().min(1).max(32_767).optional(),
    result: directorCreationResultSchema.optional(),
    error: z.string().max(16_384).optional(),
  })) as z.ZodType<DirectorCreationState>;

export function directorCreationCurrentValues(
  proposal: DirectorCreationProposal | null,
  details: DirectorCreationNeedsDetails | null,
  packReferences: readonly DirectorPackReference[] = [],
): Record<string, unknown> {
  const value = proposal ?? details;
  const references = packReferences.length ? { packReferences } : {};
  if (!value) return references;
  if (value.kind === "project") {
    return { name: value.name ?? "", description: value.description ?? "", ...references };
  }
  return {
    packType: value.packKind ?? "",
    productName: value.productName ?? "",
    intendedSurfaces: value.surfaces ?? [],
    referenceUrls: value.references ?? [],
    version: value.version ?? "",
    intendedContents: value.intendedContents ?? "",
    request: value.approvedRequest ?? "",
    ...references,
  };
}
