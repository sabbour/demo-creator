import { z } from "zod";
import {
  packIdSchema, packTextSchema, packRevisionSchema, packHashSchema, packFindingSchemaV1,
  packEvidenceReceiptSchemaV1, packCompatibilitySchemaV1, packCandidateOutputSchemaV1,
  packBuildResultSchemaV1, packRuntimeProfileSchemaV1, packLimitsV1, packPathSchema,
} from "./packs.js";
import { packPreviewStateSchemaV1 } from "./pack-runtime.js";
import { packCaptureSessionSchema } from "./pack-capture-identity.js";
import {
  packComponentBuildingBlockTaxonomy,
  packConsumerCheckResultSchemaV1,
  packComponentCoverageEntrySchemaV1,
  packFidelityPolicySchemaV1,
} from "./pack-usability.js";
export * from "./pack-usability.js";

export const packBriefSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), request: packTextSchema,
  product: z.strictObject({ productId: packIdSchema, name: packTextSchema }),
  surfaces: z.array(z.strictObject({ surfaceId: packIdSchema, description: packTextSchema })).min(1).max(64),
  tasks: z.array(z.strictObject({ taskId: packIdSchema, surfaceId: packIdSchema, description: packTextSchema })).max(128),
  sourceIds: z.array(packIdSchema).max(128), requestedCompatibility: packCompatibilitySchemaV1,
});
export type PackBriefV1 = z.infer<typeof packBriefSchemaV1>;
export const packWorkspaceIntakeSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  productName: packTextSchema,
  surfaces: z.array(packTextSchema).min(1).max(64),
  references: z.array(z.string().max(8192)).max(128),
  advanced: z.strictObject({
    request: z.string().max(4096).optional(),
    width: z.number().int().min(320).max(7680),
    height: z.number().int().min(200).max(4320),
    theme: z.enum(["light", "dark"]),
  }).optional(),
});
export type PackWorkspaceIntakeV1 = z.infer<typeof packWorkspaceIntakeSchemaV1>;
export const packPlanSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), requestId: packIdSchema,
  steps: z.array(z.strictObject({
    stepId: packIdSchema, surfaceId: packIdSchema, description: packTextSchema,
    evidenceIds: z.array(packIdSchema).max(128),
    status: z.enum(["planned", "running", "completed", "blocked", "cancelled"]),
  })).min(1).max(128),
});
export type PackPlanV1 = z.infer<typeof packPlanSchemaV1>;
export const packCoveragePageTypes = {
  "list-browse": "Lists and browse pages",
  "detail-overview": "Detail and overview pages",
  "create-edit-form": "Create and edit forms",
  wizard: "Wizards",
  settings: "Settings pages",
  "side-panel": "Blades and side panels",
  dialog: "Dialogs",
  "empty-state": "Empty states",
  "error-state": "Error states",
  dashboard: "Dashboards",
} as const;
export const packCoverageStates = [
  "default", "hover", "focus-visible", "pressed", "open", "selected",
  "disabled", "invalid", "loading", "empty",
] as const;
const coverageReason = z.strictObject({
  reason: z.string().trim().min(1).max(300),
  evidenceIds: z.array(packIdSchema).max(8),
});
export const packCoveragePlanSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  buildingBlocks: z.array(packComponentCoverageEntrySchemaV1)
    .max(packComponentBuildingBlockTaxonomy.length)
    .refine(
      (items) => new Set(items.map((item) => item.blockId)).size === items.length,
      "Each building block needs one coverage entry.",
    )
    .optional(),
  pages: z.partialRecord(z.enum(Object.keys(packCoveragePageTypes) as
    Array<keyof typeof packCoveragePageTypes>), z.discriminatedUnion("status", [
    z.strictObject({
      status: z.literal("planned"),
      patternIds: z.array(packIdSchema).max(64),
      requiredPatternIds: z.array(packIdSchema).min(1).max(64).optional(),
    }).refine(
      (entry) => !entry.requiredPatternIds ||
        entry.requiredPatternIds.every((id) => entry.patternIds.includes(id)) &&
          new Set(entry.requiredPatternIds).size === entry.requiredPatternIds.length,
      "Required pattern IDs must be unique IDs listed in patternIds.",
    ),
    coverageReason.extend({ status: z.literal("not-present") }),
  ])),
  components: z.array(z.strictObject({
    componentId: packIdSchema,
    states: z.partialRecord(z.enum(packCoverageStates), z.discriminatedUnion("status", [
      z.strictObject({ status: z.literal("capture"), stateId: packIdSchema }),
      coverageReason.extend({ status: z.enum(["not-applicable", "blocked"]) }),
    ])),
  })).max(64).refine(
    (items) => new Set(items.map((item) => item.componentId)).size === items.length,
    "Each component needs one state matrix.",
  ),
});
export type PackCoveragePlanV1 = z.infer<typeof packCoveragePlanSchemaV1>;
export const packCreatorWorkflowOutputSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({ schemaVersion: z.literal(1), kind: z.literal("plan"), plan: packPlanSchemaV1 }),
  z.strictObject({ schemaVersion: z.literal(1), kind: z.literal("candidate"), candidate: packCandidateOutputSchemaV1 }),
  z.strictObject({
    schemaVersion: z.literal(1), kind: z.enum(["needs-evidence", "unsupported", "blocked"]),
    findings: z.array(packFindingSchemaV1).min(1).max(packLimitsV1.diagnostics),
  }),
]);
export type PackCreatorWorkflowOutputV1 = z.infer<typeof packCreatorWorkflowOutputSchemaV1>;
export const packWorkspaceBindingSchemaV1 = z.strictObject({
  workspaceId: packIdSchema, expectedWorkspaceRevision: packRevisionSchema,
  requestId: packIdSchema.nullable(), candidateId: packIdSchema.nullable(),
  expectedCandidateRevision: packRevisionSchema.nullable(), candidateHash: packHashSchema.nullable(),
  browserEpoch: packRevisionSchema.nullable(),
});
export type PackWorkspaceBindingV1 = z.infer<typeof packWorkspaceBindingSchemaV1>;
export const packComponentFidelityResultSchemaV1 = z.strictObject({
  componentId: packIdSchema,
  evidenceId: packIdSchema,
  profileId: packIdSchema,
  stateId: packIdSchema,
  status: z.enum(["matched", "warning", "differences-found", "evidence-missing"]),
  threshold: z.number().min(0).max(1),
  differingPixelRatio: z.number().min(0).max(1).nullable(),
  differingPixels: z.number().int().nonnegative(),
  comparedPixels: z.number().int().nonnegative(),
  maskedPixelRatio: z.number().min(0).max(1).nullable(),
  dimensionDelta: z.strictObject({
    width: z.number().int().nonnegative().nullable(),
    height: z.number().int().nonnegative().nullable(),
  }),
  unmaskedShare: z.number().min(0).max(1).optional(),
  textExcludedPixels: z.number().int().nonnegative().optional(),
  textCoversUnmaskedPixels: z.boolean().optional(),
  textDifferences: z.array(z.strictObject({
    text: z.string().max(4096),
    property: z.enum(["missing", "extra", "font-family", "font-size", "font-weight", "color", "line-height", "position"]),
    source: z.string().max(4096).nullable(),
    preview: z.string().max(4096).nullable(),
  })).max(128).optional(),
  fidelityPolicy: packFidelityPolicySchemaV1.optional(),
  evidencePaths: z.array(packPathSchema).max(128),
  reason: packTextSchema.nullable(),
  comparedAt: z.iso.datetime({ offset: true }),
  inputKey: z.string().max(64).optional(),
});
export type PackComponentFidelityResultV1 = z.infer<typeof packComponentFidelityResultSchemaV1>;

const captureTextReference = /^\$capture\.text\.\d+$/u;
const textPosition = /^-?(?:\d+|\d+\.\d+),-?(?:\d+|\d+\.\d+)$/u;
const numericStyle = /^-?(?:\d+|\d+\.\d+)(?:px)?$/u;

/** Current text diagnostics carry capture tokens or positions, never captured or replayed values. */
export function packUsesLocalTextDiagnostics(
  result: {
    textDifferences?: PackComponentFidelityResultV1["textDifferences"];
    reason?: string | null;
  },
): boolean {
  const differences = result.textDifferences ?? [];
  const safeDifferences = differences.every((item) =>
    item.property === "extra"
      ? item.source === null && textPosition.test(item.text) && textPosition.test(item.preview ?? "")
      : captureTextReference.test(item.text) &&
        (item.property === "missing"
          ? textPosition.test(item.source ?? "") && item.preview === null
          : item.property === "position"
            ? textPosition.test(item.source ?? "") && textPosition.test(item.preview ?? "")
            : item.property === "font-family"
              ? item.source === null && item.preview === null
              : item.property === "color"
                ? item.source === null && item.preview === null
                : (item.source === null && item.preview === null) ||
                  (numericStyle.test(item.source ?? "") && numericStyle.test(item.preview ?? ""))));
  if (!safeDifferences) return false;
  if (differences.length) {
    const expected = `The text check found ${differences.length} difference${differences.length === 1 ? "" : "s"}: ` +
      differences.slice(0, 3).map(packDescribeTextDifference).join("; ");
    if (result.reason == null) return true;
    const withoutDetails = result.reason.replace(
      / Pixel details: \d+ of \d+ counted pixels differ \([\d.]+%, threshold [\d.]+%\)\.(?: Largest differing image-pixel areas: (?:x=-?\d+, y=-?\d+, width=-?\d+, height=-?\d+, differingPixels=\d+(?:; )?)+\.)?$/u,
      "",
    );
    const withoutPixelPrefix = withoutDetails.replace(
      /^The source and isolated preview differ beyond the [\d.]+% pixel limit\. /u,
      "",
    );
    return withoutPixelPrefix === `${expected}.`;
  }
  return !result.reason?.includes("The text check found");
}

export function packDescribeTextDifference(
  item: NonNullable<PackComponentFidelityResultV1["textDifferences"]>[number],
): string {
  if (item.property === "missing") return `${item.text} at ${item.source} is missing in the preview`;
  if (item.property === "extra") return `replay run at ${item.preview} is not in the source`;
  if (item.property === "font-family") return `${item.text} font-family changed`;
  return `${item.text} ${item.property}: source ${item.source}; preview ${item.preview}`;
}

export function packUsesLocalPatternDiagnostics(
  result: {
    structureDifferences: PackPatternFidelityResultV1["structureDifferences"];
    reason?: string | null;
  },
): boolean {
  const safeStructure = result.structureDifferences.every((item) => item.field !== "text" ||
    (/^\$capture\.text\.\d+: position -?(?:\d+|\d+\.\d+),-?(?:\d+|\d+\.\d+)$/u.test(item.expected) &&
      /^-?(?:\d+|\d+\.\d+),-?(?:\d+|\d+\.\d+)$/u.test(item.actual)) ||
    (/^\$capture\.text\.\d+: missing at -?(?:\d+|\d+\.\d+),-?(?:\d+|\d+\.\d+)$/u.test(item.expected) &&
      item.actual === "(missing)") ||
    (/^replay run: extra at -?(?:\d+|\d+\.\d+),-?(?:\d+|\d+\.\d+)$/u.test(item.expected) &&
      /^-?(?:\d+|\d+\.\d+),-?(?:\d+|\d+\.\d+)$/u.test(item.actual)) ||
    (/^\$capture\.text\.\d+: font-family changed$/u.test(item.expected) && item.actual === "(changed)") ||
    (/^\$capture\.text\.\d+: (?:font-size|font-weight|color|line-height)(?: (?:-?(?:\d+|\d+\.\d+)(?:px)?|changed))?$/u.test(item.expected) &&
      /^(?:-?(?:\d+|\d+\.\d+)(?:px)?|\(changed\))$/u.test(item.actual)));
  if (!safeStructure) return false;
  return result.reason == null ||
    /^(?:The page or form (?:pattern differs in pixels or structure|structure differs from the captured pattern)\.|The source and isolated preview differ beyond the [\d.]+% pixel limit\.|Run a current comparison for this page\.)$/u
      .test(result.reason);
}
export const packPatternStructureDifferenceSchemaV1 = z.strictObject({
  field: z.enum(["region-order", "component-placement", "form-group", "form-action", "wizard-step", "text"]),
  expected: z.string().max(4096),
  actual: z.string().max(4096),
});
export const packPatternFidelityResultSchemaV1 = z.strictObject({
  patternId: packIdSchema,
  evidenceId: packIdSchema,
  profileId: packIdSchema,
  stateId: packIdSchema,
  status: z.enum(["matched", "warning", "differences-found", "evidence-missing"]),
  threshold: z.number().min(0).max(1),
  differingPixelRatio: z.number().min(0).max(1).nullable(),
  dimensionDelta: z.strictObject({
    width: z.number().int().nonnegative().nullable(),
    height: z.number().int().nonnegative().nullable(),
  }).optional(),
  structureDifferences: z.array(packPatternStructureDifferenceSchemaV1).max(128),
  fidelityPolicy: packFidelityPolicySchemaV1.optional(),
  evidencePaths: z.array(packPathSchema).max(128),
  reason: packTextSchema.nullable(),
  comparedAt: z.iso.datetime({ offset: true }),
  inputKey: z.string().max(64).optional(),
});
export type PackPatternFidelityResultV1 = z.infer<typeof packPatternFidelityResultSchemaV1>;
export const packSaveAcknowledgementSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  workspaceId: packIdSchema,
  workspaceRevision: packRevisionSchema,
  candidateId: packIdSchema.nullable(),
  candidateRevision: packRevisionSchema.nullable(),
  candidateHash: packHashSchema.nullable(),
});
export type PackSaveAcknowledgementV1 = z.infer<typeof packSaveAcknowledgementSchemaV1>;
export const packCreationTaskSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  taskId: packIdSchema,
  sequence: packRevisionSchema,
  binding: packWorkspaceBindingSchemaV1,
  status: z.enum(["running", "paused", "completed", "stopped", "failed"]),
  stage: z.enum([
    "saving-brief", "preparing-send", "send-review", "generating",
    "candidate-review", "saving-candidate", "building", "previewing",
    "preparing-icons", "checking-icons", "review",
  ]),
  pauseReason: z.enum([
    "evidence", "send-review", "candidate-review", "preview-review", "capability", "author-input", "save",
  ]).nullable(),
  message: packTextSchema,
  updatedAt: z.iso.datetime({ offset: true }).optional(),
  lastSaved: packSaveAcknowledgementSchemaV1.nullable(),
});
export type PackCreationTaskV1 = z.infer<typeof packCreationTaskSchemaV1>;
export const packBrowserAcknowledgementSchemaV1 = z.strictObject({
  ownerId: packIdSchema, workspaceId: packIdSchema, workspaceRevision: packRevisionSchema,
  requestId: packIdSchema, lifecycleGeneration: packRevisionSchema, epoch: packRevisionSchema,
  status: z.enum(["available", "takeover", "returned", "unavailable", "closed"]),
});
export const packSendReviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), binding: packWorkspaceBindingSchemaV1,
  briefHash: packHashSchema,
  evidence: z.array(z.strictObject({ evidenceId: packIdSchema, sha256: packHashSchema, purpose: z.literal("model-context") })).max(packLimitsV1.modelEvidence),
  modelId: packIdSchema,
});
export type PackSendReviewV1 = z.infer<typeof packSendReviewSchemaV1>;
export const packCreatorToolRequestSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({
    schemaVersion: z.literal(1), kind: z.literal("read-selected-evidence"),
    binding: packWorkspaceBindingSchemaV1, evidenceId: packIdSchema,
  }),
  z.strictObject({
    schemaVersion: z.literal(1), kind: z.literal("request-browser-observation"),
    binding: packWorkspaceBindingSchemaV1, surfaceId: packIdSchema,
    sourceId: packIdSchema, representation: z.enum(["screenshot", "dom", "styles", "icon"]),
  }),
]);
export type PackCreatorToolRequestV1 = z.infer<typeof packCreatorToolRequestSchemaV1>;
const commandEnvelope = { schemaVersion: z.literal(1), binding: packWorkspaceBindingSchemaV1 };
export const packCreatorCommandSchemaV1 = z.discriminatedUnion("kind", [
  z.strictObject({ ...commandEnvelope, kind: z.literal("update-brief"), brief: packBriefSchemaV1 }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("replace-source"), candidate: packCandidateOutputSchemaV1 }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("review-send"), review: packSendReviewSchemaV1 }),
  z.strictObject({
    ...commandEnvelope,
    kind: z.literal("validate-candidate"),
    modelId: packIdSchema,
  }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("build") }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("save-draft") }),
  z.strictObject({
    ...commandEnvelope, kind: z.literal("open-preview"), componentId: packIdSchema, profileId: packIdSchema,
    stateId: packIdSchema.optional(),
  }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("close-preview") }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("cancel") }),
  z.strictObject({ ...commandEnvelope, kind: z.literal("accept-library"), packageContentHash: packHashSchema }),
]);
export type PackCreatorCommandV1 = z.infer<typeof packCreatorCommandSchemaV1>;
export const packWorkspaceSnapshotSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1), workspaceId: packIdSchema, revision: packRevisionSchema,
  strictVisual: z.boolean().optional(),
  request: z.strictObject({
    requestId: packIdSchema, sessionId: packIdSchema.nullable(), modelId: packIdSchema,
    status: z.enum(["idle", "planning", "generating", "completed", "blocked", "failed", "cancelled"]),
  }).nullable(),
  brief: packBriefSchemaV1, selectedEvidence: z.array(packEvidenceReceiptSchemaV1).max(packLimitsV1.evidence),
  captureSession: packCaptureSessionSchema.optional(),
  plan: packPlanSchemaV1.nullable(),
  coveragePlan: packCoveragePlanSchemaV1.nullable().optional(),
  progress: z.array(z.strictObject({
    sequence: packRevisionSchema, requestId: packIdSchema, stepId: packIdSchema.nullable(),
    status: z.enum(["started", "completed", "blocked", "failed", "cancelled"]), message: packTextSchema,
  })).max(256),
  candidate: z.strictObject({
    candidateId: packIdSchema, revision: packRevisionSchema, contentHash: packHashSchema,
    output: packCandidateOutputSchemaV1,
  }).nullable(),
  runtime: packRuntimeProfileSchemaV1,
  build: packBuildResultSchemaV1.nullable(),
  preview: packPreviewStateSchemaV1,
  findings: z.array(packFindingSchemaV1).max(packLimitsV1.diagnostics),
  browser: packBrowserAcknowledgementSchemaV1.nullable(),
  fidelity: z.array(packComponentFidelityResultSchemaV1).max(128).optional(),
  patternFidelity: z.array(packPatternFidelityResultSchemaV1).max(128).optional(),
  consumerCheck: packConsumerCheckResultSchemaV1.nullable().optional(),
  creationTask: packCreationTaskSchemaV1.nullable().optional(),
});
export type PackWorkspaceSnapshotV1 = z.infer<typeof packWorkspaceSnapshotSchemaV1>;
