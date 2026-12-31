import { z } from "zod";
import { a2uiChatComponentSchema } from "./a2ui.js";
import {
  packBriefSchemaV1,
  packWorkspaceBindingSchemaV1,
  type PackWorkspaceBindingV1,
} from "./pack-creator.js";
import {
  packCandidateOutputSchemaV1,
  packDependencyPinSchemaV1,
  packHashSchema,
  packIdSchema,
  packLimitsDependencyV1,
  packLimitsIconCollectionV2,
  packLimitsV1,
  packTextSchema,
  packVersionSchema,
} from "./packs.js";

export interface ActivePackChatRequestV1 {
  workspaceId: string;
  workspaceKind: "components" | "icons";
  requestId: string;
  startedAt: string;
  binding: PackWorkspaceBindingV1;
  message: string;
  mode?: "interactive" | "plan" | "autopilot";
  status?: "running" | "waiting-for-review";
  events: import("./chat-stream.js").ChatStreamEvent[];
}

export const packChatPackReferenceSchemaV1 = z.strictObject({
  packId: packIdSchema,
  version: packVersionSchema,
  contentHash: packHashSchema,
  name: packTextSchema,
  label: packTextSchema,
  kind: z.enum(["icon-collection", "component-pack"]).optional(),
  summary: z.string().max(1000).optional(),
  start: z.number().int().nonnegative().max(16_384),
  end: z.number().int().nonnegative().max(16_384),
}).refine((reference) => reference.end >= reference.start, {
  message: "The Pack mention range is invalid.",
});
export type PackChatPackReferenceV1 = z.infer<typeof packChatPackReferenceSchemaV1>;

export const packChatReviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  reviewId: packIdSchema,
  binding: packWorkspaceBindingSchemaV1,
  message: z.string().min(1).max(16_384).refine((value) => value.trim().length > 0),
  modelId: packIdSchema,
  contextSummary: packTextSchema,
  evidence: z.array(z.strictObject({ evidenceId: packIdSchema, sha256: packHashSchema })).max(packLimitsV1.modelEvidence),
  prompt: z.string().min(1).max(8 * 1024 * 1024),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional().default([]),
});
export type PackChatReviewV1 = z.infer<typeof packChatReviewSchemaV1>;

export const packChoiceOptionSpecSchemaV1 = z.strictObject({
  optionId: packIdSchema,
  label: z.string().trim().min(1).max(160),
  effect: z.enum(["answer", "approve-change", "retry-discovery", "skip"]),
  detail: packTextSchema.nullable().optional(),
  disclosure: packTextSchema.nullable().optional(),
});
export type PackChoiceOptionSpecV1 = z.infer<typeof packChoiceOptionSpecSchemaV1>;

export const packChoiceSpecSchemaV1 = z.strictObject({
  question: z.string().trim().min(1).max(1024),
  options: z.array(packChoiceOptionSpecSchemaV1).min(2).max(6)
    .refine((options) => new Set(options.map((option) => option.optionId)).size === options.length, {
      message: "Choice option IDs must be unique.",
      path: ["optionId"],
    }),
});
export type PackChoiceSpecV1 = z.infer<typeof packChoiceSpecSchemaV1>;

const packChatChoiceResponseSchemaV1 = packChoiceSpecSchemaV1.nullable().optional().describe(
  "A decision the author must make before work can continue, with 2 to 6 real options. " +
  "Set choice to null when no decision is needed; state the next step in message. " +
  "In Autopilot, set choice to null and continue the work.",
);

export const packChoiceOwnerSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("pack-intake"),
    intakeId: packIdSchema,
    revision: z.number().int().nonnegative(),
  }),
  z.strictObject({
    kind: z.literal("pack-workspace"),
    binding: packWorkspaceBindingSchemaV1,
  }),
]);
export type PackChoiceOwnerV1 = z.infer<typeof packChoiceOwnerSchemaV1>;

export const resolvePackChoiceRequestSchemaV1 = z.strictObject({
  choiceId: packIdSchema,
  optionId: packIdSchema,
  contentHash: z.string().max(64),
  owner: packChoiceOwnerSchemaV1,
});
export type ResolvePackChoiceRequestV1 = z.infer<typeof resolvePackChoiceRequestSchemaV1>;

export type ResolvePackChoiceResultV1 =
  | {
      kind: "pack-intake";
      state: import("./pack-intake.js").PackIntakeStateV1;
      activeRequestId?: string | null;
    }
  | {
      kind: "pack-workspace";
      snapshot: import("./pack-creator.js").PackWorkspaceSnapshotV1 |
        import("./pack-icon-collection.js").PackIconCollectionWorkspaceSnapshotV2;
      chat: PackChatStateV1;
      activeRequestId?: string | null;
    };

export const packChoiceCardSchemaV1 = z.strictObject({
  choiceId: packIdSchema,
  requestId: packIdSchema,
  question: z.string().trim().min(1).max(1024),
  details: z.array(z.string().trim().min(1).max(2048)).max(32),
  outboundDisclosure: z.string().trim().max(2048).optional(),
  contentHash: packHashSchema,
  options: z.array(packChoiceOptionSpecSchemaV1.pick({
    optionId: true,
    label: true,
    effect: true,
  })).min(2).max(6),
  changeSetId: packIdSchema.optional(),
  selectedOptionId: packIdSchema.optional(),
  staleReason: packTextSchema.optional(),
  status: z.enum(["pending", "resolving", "resolved", "stale", "superseded"]),
  owner: packChoiceOwnerSchemaV1,
  modelId: packIdSchema.optional(),
  target: z.strictObject({
    kind: z.literal("capture"),
    evidenceId: packIdSchema.nullable(),
    captureId: packIdSchema,
    sha256: packHashSchema,
  }).optional(),
});
export type PackChoiceCardV1 = z.infer<typeof packChoiceCardSchemaV1>;

export const packChatResponseSchemaV1 = z.strictObject({
  message: z.string().min(1).max(16_384).refine((value) => value.trim().length > 0)
    .describe("Real user-facing text. Set changeSet to null when no workspace change is proposed. Never emit placeholder text."),
  changeSet: z.union([
    z.strictObject({ summary: packTextSchema.describe("A meaningful summary of the proposed workspace change."), candidate: packCandidateOutputSchemaV1 }),
    z.strictObject({ summary: packTextSchema.describe("A meaningful summary of the proposed workspace change."), brief: packBriefSchemaV1 }),
    z.strictObject({
      summary: packTextSchema.describe("A meaningful summary of the proposed workspace change."),
      change: z.strictObject({
        kind: z.literal("capture-setup"),
        referenceId: packIdSchema,
        surfaceId: packIdSchema,
        profileId: packIdSchema,
        stateDescription: packTextSchema,
      }),
    }),
  ]).nullable().describe("Set changeSet to null when no workspace change is proposed. Never emit placeholder text."),
  choice: packChatChoiceResponseSchemaV1,
  a2uiMessages: z.array(z.string().max(64 * 1024)).max(32).optional(),
});
export type PackChatResponseV1 = z.infer<typeof packChatResponseSchemaV1>;

const packIconAcquisitionChangeSchemaV2 = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("acquire-browser-assets"),
    sourceLabel: z.string().trim().min(1).max(2048),
    assets: z.array(z.strictObject({
      name: z.string().trim().min(1).max(120),
      selector: z.string().trim().min(1).max(4000),
      tabId: z.string().trim().min(1).max(128).optional(),
    })).min(1).max(32),
  }),
  z.strictObject({
    kind: z.literal("acquire-browser-inventory"),
    sourceLabel: z.string().trim().min(1).max(2048),
    pageUrl: z.string().url().max(2048),
    inventoryHash: packHashSchema,
    expectedCount: z.number().int().min(0).max(packLimitsIconCollectionV2.assets),
    sourceTotal: z.number().int().nonnegative().max(packLimitsIconCollectionV2.assets).nullable().optional(),
    unresolved: z.array(packTextSchema).max(64).nullable().optional(),
    autoBuildAfterAcquire: z.boolean().optional(),
  }),
]);
export { packIconAcquisitionChangeSchemaV2 };

const packIconChatActiveChangeSchemaV2 = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("update-brief"),
    version: packVersionSchema,
    intendedContents: packTextSchema,
    references: z.array(z.string().url().max(2048)).max(128)
      .refine((references) => new Set(references).size === references.length),
    sourceLabel: z.string().trim().min(1).max(2048),
  }),
  z.strictObject({
    kind: z.literal("select-icons"),
    assetIds: z.array(packIdSchema).min(1).max(packLimitsIconCollectionV2.assets)
      .refine((assetIds) => new Set(assetIds).size === assetIds.length),
  }),
  z.strictObject({
    kind: z.literal("replace-source"),
    assetId: packIdSchema,
    sourceLabel: z.string().trim().min(1).max(2048),
  }),
  z.strictObject({
    kind: z.literal("set-source-label"),
    sourceLabel: z.string().trim().min(1).max(2048),
  }),
  ...packIconAcquisitionChangeSchemaV2.options,
]);
export const packIconChatChangeSchemaV2 = z.discriminatedUnion("kind", [
  ...packIconChatActiveChangeSchemaV2.options,
]);
export type PackIconChatChangeV2 = z.infer<typeof packIconChatChangeSchemaV2>;

export const packIconChatResponseSchemaV2 = z.strictObject({
  message: z.string().min(1).max(16_384).refine((value) => value.trim().length > 0)
    .describe("Real user-facing text. Set changeSet to null when no workspace change is proposed. Never emit placeholder text."),
  changeSet: z.strictObject({
    summary: packTextSchema.describe("A meaningful summary of the proposed workspace change."),
    change: packIconChatActiveChangeSchemaV2,
  }).nullable().describe("Set changeSet to null when no workspace change is proposed. Never emit placeholder text."),
  choice: packChatChoiceResponseSchemaV1,
  a2uiMessages: z.array(z.string().max(64 * 1024)).max(32).optional(),
});
export type PackIconChatResponseV2 = z.infer<typeof packIconChatResponseSchemaV2>;

export const packChatMessageSchemaV1 = z.strictObject({
  messageId: packIdSchema,
  requestId: packIdSchema,
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1).max(16_384),
  status: z.enum(["sending", "complete", "failed", "stopped"]),
  delivery: z.literal("steering").optional(),
  clientTurnId: packIdSchema.optional(),
  createdAt: z.iso.datetime({ offset: true }),
  a2uiSurface: z.strictObject({
    requestId: packIdSchema,
    binding: packWorkspaceBindingSchemaV1,
    sequence: z.number().int().nonnegative(),
    surfaceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
    root: z.literal("root"),
    components: z.array(a2uiChatComponentSchema).min(1).max(64),
  }).optional(),
  a2uiUnavailable: z.boolean().optional(),
  choice: packChoiceCardSchemaV1.optional(),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional(),
});
export type PackChatMessageV1 = z.infer<typeof packChatMessageSchemaV1>;

export const packChatChangeSetSchemaV1 = z.strictObject({
  changeSetId: packIdSchema,
  requestId: packIdSchema,
  binding: packWorkspaceBindingSchemaV1,
  summary: packTextSchema,
  candidate: packCandidateOutputSchemaV1,
  candidateHash: packHashSchema,
  contentHash: packHashSchema.optional(),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional(),
  dependencyBaseline: z.array(packDependencyPinSchemaV1)
    .max(packLimitsDependencyV1.dependencies).optional(),
  mode: z.enum(["interactive", "plan", "autopilot"]).optional(),
  status: z.enum(["proposed", "accepted", "rejected", "stale", "superseded"]),
});
export type PackChatChangeSetV1 = z.infer<typeof packChatChangeSetSchemaV1>;

export const packChatBriefChangeSetSchemaV1 = z.strictObject({
  changeSetId: packIdSchema,
  requestId: packIdSchema,
  binding: packWorkspaceBindingSchemaV1,
  summary: packTextSchema,
  brief: packBriefSchemaV1,
  briefHash: packHashSchema,
  contentHash: packHashSchema.optional(),
  status: z.enum(["proposed", "accepted", "rejected", "stale", "superseded"]),
});
export type PackChatBriefChangeSetV1 = z.infer<typeof packChatBriefChangeSetSchemaV1>;

export const packChatWorkspaceChangeSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("add-reference"), url: z.string().url().max(2048) }),
  z.strictObject({ kind: z.literal("remove-reference"), referenceId: packIdSchema }),
  z.strictObject({
    kind: z.literal("capture-setup"),
    referenceId: packIdSchema,
    surfaceId: packIdSchema,
    profileId: packIdSchema,
    stateDescription: packTextSchema,
  }),
]);
export type PackChatWorkspaceChangeV1 = z.infer<typeof packChatWorkspaceChangeSchemaV1>;

export const packChatWorkspaceChangeSetSchemaV1 = z.strictObject({
  changeSetId: packIdSchema,
  requestId: packIdSchema,
  binding: packWorkspaceBindingSchemaV1,
  summary: packTextSchema,
  change: packChatWorkspaceChangeSchemaV1,
  changeHash: packHashSchema,
  contentHash: packHashSchema.optional(),
  status: z.enum(["proposed", "accepted", "rejected", "stale", "superseded"]),
});
export type PackChatWorkspaceChangeSetV1 = z.infer<typeof packChatWorkspaceChangeSetSchemaV1>;

export const packIconChatChangeSetSchemaV2 = z.strictObject({
  changeSetId: packIdSchema,
  requestId: packIdSchema,
  binding: packWorkspaceBindingSchemaV1,
  summary: packTextSchema,
  change: packIconChatChangeSchemaV2,
  changeHash: packHashSchema,
  contentHash: packHashSchema.optional(),
  status: z.enum(["proposed", "accepted", "rejected", "stale", "superseded"]),
});
export type PackIconChatChangeSetV2 = z.infer<typeof packIconChatChangeSetSchemaV2>;

export const packChatChangeSetSchema = z.union([
  packChatChangeSetSchemaV1,
  packChatBriefChangeSetSchemaV1,
  packChatWorkspaceChangeSetSchemaV1,
  packIconChatChangeSetSchemaV2,
]);

export const packChatStateSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  workspaceId: packIdSchema,
  revision: z.number().int().nonnegative(),
  draft: z.string().max(16_384),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional(),
  messages: z.array(packChatMessageSchemaV1).max(200),
  changeSets: z.array(packChatChangeSetSchema).max(50),
});
export type PackChatStateV1 = z.infer<typeof packChatStateSchemaV1>;

const storedPackChoiceCardSchemaV1 = packChoiceCardSchemaV1.omit({ contentHash: true }).extend({
  contentHash: packHashSchema.optional(),
});
const storedPackChatMessageSchemaV1 = packChatMessageSchemaV1
  .omit({ choice: true })
  .extend({ choice: storedPackChoiceCardSchemaV1.optional() });
const storedPackChatStateSchemaV1 = packChatStateSchemaV1.extend({
  messages: z.array(storedPackChatMessageSchemaV1).max(200),
});

export function parseStoredPackChoiceCardV1(value: unknown): PackChoiceCardV1 {
  const stored = storedPackChoiceCardSchemaV1.parse(value);
  return packChoiceCardSchemaV1.parse({
    ...stored,
    contentHash: stored.contentHash ?? "0".repeat(64),
    ...(stored.contentHash ? {} : {
      status: "stale" as const,
      staleReason: "This choice is out of date. Retry in Chat.",
    }),
  });
}

export function parseStoredPackChatStateV1(value: unknown): PackChatStateV1 {
  const stored = storedPackChatStateSchemaV1.parse(value);
  return packChatStateSchemaV1.parse({
    ...stored,
    messages: stored.messages.map((message) => {
      if (!message.choice) return message;
      return {
        ...message,
        choice: parseStoredPackChoiceCardV1(message.choice),
      };
    }),
  });
}

export const packChatSendRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  reviewId: packIdSchema,
});
export type PackChatSendRequestV1 = z.infer<typeof packChatSendRequestSchemaV1>;

export const packChatSteerRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  requestId: packIdSchema,
  message: z.string().trim().min(1).max(16_384),
  clientTurnId: packIdSchema,
});
export type PackChatSteerRequestV1 = z.infer<typeof packChatSteerRequestSchemaV1>;

export const packChatSteerResultSchemaV1 = z.strictObject({
  chat: z.lazy(() => packChatStateSchemaV1),
  messageId: packIdSchema,
  clientTurnId: packIdSchema,
});
export type PackChatSteerResultV1 = z.infer<typeof packChatSteerResultSchemaV1>;

export const packChatExecutionModeSchema = z.enum(["interactive", "plan", "autopilot"]);
export type PackChatExecutionMode = z.infer<typeof packChatExecutionModeSchema>;

export const packChatPrepareRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  message: z.string().trim().min(1).max(16_384),
  modelId: packIdSchema,
  preserveDraft: z.boolean().optional(),
  mode: packChatExecutionModeSchema.optional(),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional(),
});
export type PackChatPrepareRequestV1 = z.infer<typeof packChatPrepareRequestSchemaV1>;

export const packChatStopRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  requestId: packIdSchema,
});
export type PackChatStopRequestV1 = z.infer<typeof packChatStopRequestSchemaV1>;

export const packChatChangeSetRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  changeSetId: packIdSchema,
  contentHash: z.string().max(64),
});
export type PackChatChangeSetRequestV1 = z.infer<typeof packChatChangeSetRequestSchemaV1>;

export const packChatCanvasEditRequestSchemaV1 = z.strictObject({
  binding: packWorkspaceBindingSchemaV1,
  summary: packTextSchema,
  change: z.union([packChatWorkspaceChangeSchemaV1, packIconChatChangeSchemaV2]),
});
export type PackChatCanvasEditRequestV1 = z.infer<typeof packChatCanvasEditRequestSchemaV1>;

export function createPackChatState(workspaceId: string): PackChatStateV1 {
  return packChatStateSchemaV1.parse({
    schemaVersion: 1,
    workspaceId,
    revision: 0,
    draft: "",
    packReferences: [],
    messages: [],
    changeSets: [],
  });
}

export function samePackChatBinding(
  left: PackWorkspaceBindingV1,
  right: PackWorkspaceBindingV1,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

