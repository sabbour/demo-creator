import { z } from "zod";
import {
  a2uiChatComponentSchema,
  type A2UIChatComponent,
} from "./a2ui.js";
import { packIdSchema } from "./packs.js";
import {
  packChoiceCardSchemaV1,
  packChoiceSpecSchemaV1,
  packChatPackReferenceSchemaV1,
  packIconAcquisitionChangeSchemaV2,
} from "./pack-chat.js";

export const packIntakeScopeSchemaV1 = z.strictObject({
  productName: z.string().max(120),
  surfaces: z.array(z.string().trim().min(1).max(2048)).max(64),
  references: z.array(z.string().url()).max(64),
  version: z.string().max(128).optional(),
  intendedContents: z.string().max(4096).optional(),
});
export type PackIntakeScopeV1 = z.infer<typeof packIntakeScopeSchemaV1>;
export const packIntakeScopeUpdateRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  scope: packIntakeScopeSchemaV1,
  confirmedFields: z.array(
    z.enum(["productName", "surfaces", "references", "version", "intendedContents"]),
  ).max(5).optional(),
});
export type PackIntakeScopeUpdateRequestV1 = z.infer<typeof packIntakeScopeUpdateRequestSchemaV1>;

export const packIntakeA2UISurfaceSchemaV1 = z.strictObject({
  requestId: packIdSchema,
  intakeId: packIdSchema,
  intakeRevision: z.number().int().nonnegative(),
  sequence: z.number().int().nonnegative(),
  surfaceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
  root: z.literal("root"),
  components: z.array(a2uiChatComponentSchema).min(1).max(64),
});
export type PackIntakeA2UISurfaceV1 = z.infer<typeof packIntakeA2UISurfaceSchemaV1>;

const packIntakeMessageSchemaV1 = z.strictObject({
  messageId: packIdSchema,
  requestId: packIdSchema,
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1).max(16_384),
  status: z.enum(["sending", "complete", "failed", "stopped"]),
  createdAt: z.iso.datetime({ offset: true }),
  a2uiSurface: packIntakeA2UISurfaceSchemaV1.optional(),
  a2uiUnavailable: z.boolean().optional(),
  choice: packChoiceCardSchemaV1.optional(),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional(),
});
export type PackIntakeMessageV1 = z.infer<typeof packIntakeMessageSchemaV1>;

export const packIntakeStateSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  intakeId: packIdSchema,
  kind: z.enum(["components", "icons"]),
  revision: z.number().int().nonnegative(),
  draft: z.string().max(16_384),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional().default([]),
  scope: packIntakeScopeSchemaV1,
  confirmedScopeFields: z.array(
    z.enum(["productName", "surfaces", "references", "version", "intendedContents"]),
  ).max(5).optional(),
  admittedFromLibrary: z.boolean().optional(),
  messages: z.array(packIntakeMessageSchemaV1).max(200),
  changeSets: z.array(z.strictObject({
    changeSetId: packIdSchema,
    requestId: packIdSchema,
    owner: z.strictObject({
      kind: z.literal("pack-intake"),
      intakeId: packIdSchema,
      revision: z.number().int().nonnegative(),
    }),
    summary: z.string().trim().min(1).max(2048),
    change: packIconAcquisitionChangeSchemaV2,
    changeHash: z.string().regex(/^[a-f0-9]{64}$/u),
    status: z.enum(["proposed", "accepted", "rejected", "stale", "superseded"]),
  })).max(50).optional(),
});
export type PackIntakeStateV1 = z.infer<typeof packIntakeStateSchemaV1>;

export const packIntakeResponseSchemaV1 = z.strictObject({
  message: z.string().trim().min(1).max(16_384)
    .describe("Real user-facing text. Set changeSet to null when no workspace change is proposed. Never emit placeholder text."),
  kind: z.enum(["components", "icons"]).optional(),
  scope: z.strictObject({
    kind: z.enum(["components", "icons"]).optional(),
    productName: z.string().trim().min(1).max(120).nullable(),
    surfaces: z.array(z.string().trim().min(1).max(2048)).max(64).nullable(),
    references: z.array(z.string().trim().min(1).max(2048)).max(64).nullable().optional(),
    version: z.string().trim().min(1).max(128).nullable().optional(),
    intendedContents: z.string().trim().min(1).max(4096).nullable().optional(),
  }),
  continuation: z.enum(["answer", "clarify", "request-creation"]).optional(),
  confirmedScopeFields: z.array(
    z.enum(["productName", "surfaces", "references", "version", "intendedContents"]),
  ).max(5).optional(),
  changeSet: z.strictObject({
    summary: z.string().trim().min(1).max(2048).describe("A meaningful summary of the proposed workspace change."),
    change: packIconAcquisitionChangeSchemaV2,
  }).nullable().optional().describe("Set changeSet to null when no workspace change is proposed. Never emit placeholder text."),
  choice: packChoiceSpecSchemaV1.nullable().optional(),
  a2uiMessages: z.array(z.string().max(64 * 1024)).max(32),
});
export type PackIntakeResponseV1 = z.infer<typeof packIntakeResponseSchemaV1>;

import { packChatExecutionModeSchema } from "./pack-chat.js";

export const packIntakePrepareRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(16_384),
  modelId: packIdSchema,
  preserveDraft: z.boolean().optional(),
  mode: packChatExecutionModeSchema.optional(),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional(),
});
export type PackIntakePrepareRequestV1 = z.infer<typeof packIntakePrepareRequestSchemaV1>;

export const packIntakeReviewSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  reviewId: packIdSchema,
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  message: z.string().min(1).max(16_384),
  modelId: packIdSchema,
  contextSummary: z.string().min(1).max(2048),
  prompt: z.string().min(1).max(128 * 1024),
  packReferences: z.array(packChatPackReferenceSchemaV1).max(32).optional().default([]),
});
export type PackIntakeReviewV1 = z.infer<typeof packIntakeReviewSchemaV1>;


export const packIntakeSendRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  reviewId: packIdSchema,
});
export type PackIntakeSendRequestV1 = z.infer<typeof packIntakeSendRequestSchemaV1>;

export const packIntakeAnswerRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
  requestId: packIdSchema,
  surfaceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
  buttonId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
});
export type PackIntakeAnswerRequestV1 = z.infer<typeof packIntakeAnswerRequestSchemaV1>;

export const packIntakeStopRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  requestId: packIdSchema,
});
export type PackIntakeStopRequestV1 = z.infer<typeof packIntakeStopRequestSchemaV1>;

export const packIntakeCreateRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  revision: z.number().int().nonnegative(),
});
export type PackIntakeCreateRequestV1 = z.infer<typeof packIntakeCreateRequestSchemaV1>;

export const directorPackCreationBindingSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  attemptId: z.string().uuid(),
  intakeId: packIdSchema,
  confirmedRevision: z.number().int().nonnegative(),
  packKind: z.enum(["icons", "components"]),
  requestId: z.string().uuid(),
  lifetimeId: z.string().uuid(),
  workspaceId: packIdSchema,
  packId: packIdSchema,
});
export type DirectorPackCreationBindingV1 =
  z.infer<typeof directorPackCreationBindingSchemaV1>;

export const packIntakeReferenceRequestSchemaV1 = z.strictObject({
  intakeId: packIdSchema,
  url: z.string().url().max(2048),
});
export type PackIntakeReferenceRequestV1 = z.infer<typeof packIntakeReferenceRequestSchemaV1>;

export function createPackIntakeState(
  intakeId: string,
  kind: PackIntakeStateV1["kind"] = "components",
): PackIntakeStateV1 {
  return packIntakeStateSchemaV1.parse({
    schemaVersion: 1,
    intakeId,
    kind,
    revision: 0,
    draft: "",
    packReferences: [],
    scope: {
      productName: "",
      surfaces: [],
      references: [],
      version: "",
      intendedContents: "",
    },
    confirmedScopeFields: [],
    admittedFromLibrary: false,
    messages: [],
  });
}

export function isPackIntakeAnswerComponent(
  component: A2UIChatComponent,
): component is Extract<A2UIChatComponent, { component: "Button" }> {
  return component.component === "Button" &&
    component.action.functionCall["@call"] === "answerQuestion";
}

/**
 * Adds one A2UI answer to the composer draft. When the card shows a question heading
 * before the chosen button, the line holds the question and the answer and replaces an earlier
 * answer to the same question, so one Send can carry every answer in a grouped card.
 */
export function composePackAnswerDraft(
  draft: string,
  components: readonly A2UIChatComponent[],
  buttonId: string,
): string | null {
  const byId = new Map(components.map((component) => [component.id, component]));
  const button = byId.get(buttonId);
  if (!button || !isPackIntakeAnswerComponent(button)) return null;
  const label = byId.get(button.child);
  if (!label || label.component !== "Text" || !label.text.trim()) return null;
  const answer = label.text.trim().replace(/\s+/gu, " ");
  const parents = new Map<string, Extract<A2UIChatComponent, { component: "Row" | "Column" }>>();
  for (const component of components) {
    if (component.component === "Row" || component.component === "Column") {
      for (const child of component.children) parents.set(child, component);
    }
  }
  let question = "";
  for (let branch = buttonId, parent = parents.get(branch); parent && !question;
    branch = parent.id, parent = parents.get(branch)) {
    for (let index = parent.children.indexOf(branch) - 1; index >= 0; index -= 1) {
      const sibling = byId.get(parent.children[index]!);
      if (sibling?.component === "Text" && sibling.text.trim()) {
        question = sibling.text.trim().split(/\r?\n/u)[0]!.replace(/\s+/gu, " ").replace(/[\s:]+$/u, "");
        break;
      }
    }
  }
  const lines = draft.split(/\r?\n/u).filter((line) => line.trim());
  if (!question) {
    if (lines.includes(answer)) return draft;
    return [...lines, answer].join("\n");
  }
  const prefix = question.endsWith("?") ? `${question} ` : `${question}: `;
  const line = `${prefix}${answer}`;
  const existing = lines.findIndex((item) => item.startsWith(prefix));
  if (existing >= 0) lines[existing] = line;
  else lines.push(line);
  return lines.join("\n");
}
