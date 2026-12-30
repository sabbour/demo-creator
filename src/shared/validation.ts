import { isAlias, isMap, isScalar, isSeq, parseAllDocuments, stringify } from "yaml";
import { z } from "zod";
import { actionKinds, type DemoProject, type Edition, type Story } from "./model.js";
import { a2uiChatMessagesSchema } from "./a2ui.js";
import { imageAnnotationBindingSchema, referenceLinkMetadataSchema } from "./reference-preview.js";
import { packDependencyPinSchemaV1 } from "./packs.js";

const nonBlankString = z.string().min(1).refine((value) => value.trim().length > 0);
const idSchema = nonBlankString;

const componentRefSchema = z.object({
  packId: nonBlankString,
  packVersion: nonBlankString,
  componentId: nonBlankString
}).strict();

export const prototypeVersionRefSchema = z.object({
  projectId: idSchema,
  prototypeId: idSchema,
  revision: z.number().int().positive(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/)
}).strict();

const prototypeInteractionInputSchema = z.preprocess((value, context) => {
  if (!isBoundedInteractionInput(value)) {
    context.addIssue({ code: "custom", message: "Prototype input must be JSON within 16 KiB and 16 levels." });
    return z.NEVER;
  }
  return value;
}, z.json());

export const prototypeInteractionSchema = z.object({
  interactionId: idSchema,
  input: prototypeInteractionInputSchema.optional()
}).strict();

const actionShape = z.object({
  id: idSchema,
  kind: z.enum(actionKinds),
  summary: nonBlankString,
  target: z.string().optional(),
  prototypeInteraction: prototypeInteractionSchema.optional()
}).strict();

export const actionSchema = actionShape.superRefine((action, context) => {
  if (action.kind === "hold" && action.prototypeInteraction !== undefined) {
    context.addIssue({ code: "custom", path: ["prototypeInteraction"], message: "A hold cannot have a Prototype interaction." });
  }
});

const cueShape = z.object({
  id: idSchema,
  narration: z.string(),
  actions: z.array(actionSchema),
  componentRef: componentRefSchema.optional(),
  prototypeScreenId: idSchema.optional()
}).strict();

export const cueSchema = cueShape.superRefine((cue, context) => {
  if (cue.componentRef !== undefined && cue.prototypeScreenId !== undefined) {
    context.addIssue({ code: "custom", path: ["prototypeScreenId"], message: "A cue cannot mix a Pack component and a Prototype screen." });
  }
});

export const storySchema = z.object({
  cues: z.array(cueSchema)
}).strict();

const generatedActionSchema = actionShape.extend({
  target: z.string().nullable(),
}).strict();

const generatedCueSchema = cueShape.extend({
  actions: z.array(generatedActionSchema),
  componentRef: componentRefSchema.nullable(),
}).strict();

export const generatedStorySchema = storySchema.extend({
  cues: z.array(generatedCueSchema)
}).strict();

const generatedDemoActionSchema = generatedActionSchema.extend({
  prototypeInteraction: prototypeInteractionSchema.nullable().optional(),
}).strict();
const generatedDemoCueSchema = generatedCueSchema.extend({
  actions: z.array(generatedDemoActionSchema),
  prototypeScreenId: idSchema.nullable().optional(),
}).strict();
const generatedDemoStorySchema = generatedStorySchema.extend({
  cues: z.array(generatedDemoCueSchema),
}).strict();

export const generatedChatResponseSchema = z.object({
  message: z.string().max(16_000),
  story: generatedStorySchema,
  // A refinement keeps the 32-message bound out of the model schema: some providers reject `maxItems`.
  a2uiMessages: z.array(z.string()).refine((messages) => messages.length <= 32, "Return at most 32 A2UI messages.")
}).strict();

export const generatedDemoChatResponseSchema = generatedChatResponseSchema.extend({
  story: generatedDemoStorySchema,
  clarification: z.strictObject({
    cueId: nonBlankString, message: nonBlankString,
    choices: z.array(z.strictObject({ interactionId: nonBlankString, target: nonBlankString })).min(1).max(32),
  }).nullable().optional(),
}).strict();

const generatedChatResponseEnvelopeSchema = z.object({
  message: z.string().max(16_000),
  story: z.unknown(),
  a2uiMessages: z.unknown().optional()
}).strict();

const generatedDemoChatResponseEnvelopeSchema = generatedChatResponseEnvelopeSchema.extend({
  clarification: generatedDemoChatResponseSchema.shape.clarification,
}).strict();

export interface GeneratedChatResponse {
  message: string;
  story: Story;
  a2uiMessages: unknown;
  clarification?: z.infer<typeof generatedDemoChatResponseSchema>["clarification"];
}

export function normalizeGeneratedChatResponse(value: unknown): GeneratedChatResponse {
  const response = generatedDemoChatResponseEnvelopeSchema.parse(value);
  let messages: unknown = response.a2uiMessages;
  if (Array.isArray(messages) && messages.every((message) => typeof message === "string")) {
    try {
      messages = messages.map((message: string) => JSON.parse(message) as unknown);
    } catch {
      messages = undefined;
    }
  }
  const parsedMessages = a2uiChatMessagesSchema.safeParse(messages);
  return {
    message: response.message,
    story: normalizeGeneratedStory(response.story),
    a2uiMessages: parsedMessages.success ? parsedMessages.data : undefined,
    ...(response.clarification ? { clarification: response.clarification } : {})
  };
}

export const referenceSchema = z.object({
  id: idSchema,
  kind: z.enum(["webPage", "screenshot", "figma", "walkthroughVideo", "document"]),
  uri: nonBlankString,
  title: z.string().optional(),
  notes: z.string().optional(),
  byteLength: z.number().int().nonnegative().optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  formatStatus: z.literal("not-inspected").optional(),
  preview: referenceLinkMetadataSchema.optional(),
  annotations: imageAnnotationBindingSchema.optional()
}).strict().superRefine((reference, context) => {
  if (reference.kind === "document" &&
      (reference.byteLength === undefined || reference.sha256 === undefined ||
       reference.formatStatus !== "not-inspected")) {
    context.addIssue({ code: "custom", message: "A document needs its byte length, SHA-256, and inspection status." });
  }
  if (reference.kind === "webPage" || reference.kind === "figma") {
    try {
      const url = new URL(reference.uri);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        context.addIssue({ code: "custom", path: ["uri"], message: "Use an HTTP or HTTPS link." });
      }
    } catch {
      context.addIssue({ code: "custom", path: ["uri"], message: "Enter an absolute HTTP or HTTPS link." });
    }
    return;
  }

  const fileExtension = extension(reference.uri);
  const allowed = reference.kind === "screenshot"
    ? [".png", ".jpg", ".jpeg", ".webp", ".svg"]
    : reference.kind === "document" ? [".docx", ".md", ".markdown", ".txt"] : [".mp4", ".webm"];

  if (!isProjectReferencePath(reference.uri)) {
    context.addIssue({
      code: "custom",
      path: ["uri"],
      message: "Local media must use a path under references/."
    });
  } else if (!allowed.includes(fileExtension)) {
    context.addIssue({
      code: "custom",
      path: ["uri"],
      message: `This reference kind does not support ${fileExtension || "this file type"}.`
    });
  }
});

const editionShape = z.object({
  schemaVersion: z.literal(1),
  id: idSchema,
  name: nonBlankString,
  referenceIds: z.array(idSchema),
  reviewState: z.enum(["draft", "reviewed"]),
  story: storySchema,
  description: z.string().optional(),
  prototypeVersionRef: prototypeVersionRefSchema.optional()
}).strict();

export function validateEditionTargets(
  edition: Pick<Edition, "story" | "prototypeVersionRef" | "reviewState">,
  context: z.RefinementCtx,
): void {
  const reviewed = edition.reviewState === "reviewed";
  for (const [cueIndex, cue] of edition.story.cues.entries()) {
    const cuePath = ["story", "cues", cueIndex];
    if (edition.prototypeVersionRef === undefined) {
      if (cue.prototypeScreenId !== undefined || cue.actions.some((action) => action.prototypeInteraction !== undefined)) {
        context.addIssue({ code: "custom", path: cuePath, message: "Prototype cue fields need an Edition Prototype version pin." });
      }
      continue;
    }
    if (cue.componentRef !== undefined) {
      context.addIssue({ code: "custom", path: [...cuePath, "componentRef"], message: "A Prototype Edition cue must use a Prototype screen, not a Pack component." });
    }
    if (reviewed && cue.prototypeScreenId === undefined) {
      context.addIssue({ code: "custom", path: [...cuePath, "prototypeScreenId"], message: "A Prototype Edition cue needs a Prototype screen ID." });
    }
    for (const [actionIndex, action] of cue.actions.entries()) {
      const actionPath = [...cuePath, "actions", actionIndex];
      if (action.kind === "hold") {
        if (action.target !== undefined || action.prototypeInteraction !== undefined) {
          context.addIssue({ code: "custom", path: actionPath, message: "A Prototype hold cannot have a target or interaction." });
        }
      } else {
        if (action.target !== undefined && action.target.trim() === "") {
          context.addIssue({ code: "custom", path: [...actionPath, "target"], message: "A Prototype action target cannot be empty." });
        } else if (reviewed && action.target === undefined) {
          context.addIssue({ code: "custom", path: [...actionPath, "target"], message: "A targeted Prototype action needs a target." });
        }
        if (reviewed && action.prototypeInteraction === undefined) {
          context.addIssue({ code: "custom", path: [...actionPath, "prototypeInteraction"], message: "A targeted Prototype action needs a Prototype interaction." });
        }
      }
    }
  }
}

export const editionSchema = editionShape.superRefine(validateEditionTargets);

export function editionSchemaForLayout(shape: { schemaVersion: z.ZodLiteral<2>; id: z.ZodType<string> }) {
  return editionShape.extend(shape).strict().superRefine(validateEditionTargets);
}

const projectBaseSchema = z.object({
  schemaVersion: z.literal(1),
  id: idSchema,
  name: nonBlankString,
  description: nonBlankString,
  references: z.array(referenceSchema),
  editions: z.array(editionSchema),
  defaultEditionId: idSchema.optional()
}).strict();
export const projectPackDependencySchema = packDependencyPinSchemaV1;
const projectSchema = z.discriminatedUnion("schemaVersion", [
  projectBaseSchema,
  projectBaseSchema.extend({
    schemaVersion: z.literal(3),
    packDependencies: z.array(projectPackDependencySchema).min(1)
  }).strict()
]);

const allowedYamlTags = new Set([
  "tag:yaml.org,2002:map",
  "tag:yaml.org,2002:seq",
  "tag:yaml.org,2002:str",
  "tag:yaml.org,2002:int",
  "tag:yaml.org,2002:float",
  "tag:yaml.org,2002:bool",
  "tag:yaml.org,2002:null"
]);

export function isProjectReferencePath(uri: string): boolean {
  if (!uri.startsWith("references/") || uri.includes("\\") || uri.includes("\0")) {
    return false;
  }
  const parts = uri.split("/");
  return parts.length > 1 && parts.slice(1).every((part) =>
    part.length > 0 && part !== "." && part !== ".." && !part.includes(":")
  );
}

export function extension(uri: string): string {
  const leaf = uri.split("/").at(-1) ?? "";
  const index = leaf.lastIndexOf(".");
  return index < 0 ? "" : leaf.slice(index).toLowerCase();
}

export function validateStory(value: unknown): Story {
  const parsed = storySchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(formatIssues(parsed.error.issues));
  }

  const ids = new Set<string>();
  for (const [cueIndex, cue] of parsed.data.cues.entries()) {
    addUniqueId(ids, cue.id, `story.cues[${cueIndex}].id`);
    for (const [actionIndex, action] of cue.actions.entries()) {
      addUniqueId(ids, action.id, `story.cues[${cueIndex}].actions[${actionIndex}].id`);
    }
  }
  return parsed.data;
}

export function normalizeGeneratedStory(value: unknown): Story {
  const generated = generatedDemoStorySchema.parse(value);
  return validateStory({
    cues: generated.cues.map(({ componentRef, prototypeScreenId, actions, ...cue }) => ({
      ...cue,
      actions: actions.map(({ target, prototypeInteraction, ...action }) => ({
        ...action,
        ...(target === null ? {} : { target }),
        ...(prototypeInteraction === null || prototypeInteraction === undefined ? {} : { prototypeInteraction })
      })),
      ...(componentRef === null ? {} : { componentRef }),
      ...(prototypeScreenId === null || prototypeScreenId === undefined ? {} : { prototypeScreenId })
    }))
  });
}

export function validateProject(value: unknown): DemoProject {
  const parsed = projectSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(formatIssues(parsed.error.issues));
  }

  const project = parsed.data;
  if ("packDependencies" in project) {
    const packIds = new Set<string>();
    for (const dependency of project.packDependencies) {
      addUniqueId(packIds, dependency.packId, `packDependencies.${dependency.packId}`);
    }
  }
  const referenceIds = new Set<string>();
  for (const reference of project.references) {
    addUniqueId(referenceIds, reference.id, `references.${reference.id}`);
  }

  const editionIds = new Set<string>();
  for (const edition of project.editions) {
    addUniqueId(editionIds, edition.id, `editions.${edition.id}`);
    if (edition.prototypeVersionRef && edition.prototypeVersionRef.projectId !== project.id) {
      throw new Error(`Edition "${edition.id}" pins Prototype project "${edition.prototypeVersionRef.projectId}", not project "${project.id}".`);
    }
    const linkedIds = new Set<string>();
    for (const referenceId of edition.referenceIds) {
      if (!referenceIds.has(referenceId)) {
        throw new Error(`Edition "${edition.name}" links to missing reference "${referenceId}".`);
      }
      addUniqueId(linkedIds, referenceId, `editions.${edition.id}.referenceIds`);
    }

    validateStory(edition.story);
    if (edition.reviewState === "reviewed") {
      validateReviewedPlan(edition);
    }
  }

  if (project.defaultEditionId && !editionIds.has(project.defaultEditionId)) {
    throw new Error(`The default edition "${project.defaultEditionId}" is not in this project.`);
  }

  return project;
}

export function validateReviewedPlan(edition: Edition): void {
  if (edition.story.cues.length === 0) {
    throw new Error(`Edition "${edition.name}" needs at least one cue before review.`);
  }
  if (edition.prototypeVersionRef !== undefined) {
    const parsed = editionSchema.safeParse({ ...edition, reviewState: "reviewed" });
    if (!parsed.success) throw new Error(formatIssues(parsed.error.issues));
  }
  for (const [cueIndex, cue] of edition.story.cues.entries()) {
    if (cue.narration.trim().length === 0) {
      throw new Error(`Cue ${cueIndex + 1} needs narration before review.`);
    }
    for (const [actionIndex, action] of cue.actions.entries()) {
      if (action.summary.trim().length === 0) {
        throw new Error(`Action ${actionIndex + 1} in cue ${cueIndex + 1} needs a summary before review.`);
      }
    }
  }
}

export function parseProjectYaml(source: string): DemoProject {
  return validateProject(parsePlainYaml(source));
}

export function parsePlainYaml(source: string): unknown {
  let documents;
  try {
    documents = parseAllDocuments(source, {
      version: "1.2",
      schema: "core",
      strict: true,
      uniqueKeys: true,
    });
  } catch (error) {
    throw new Error(`Could not parse YAML: ${errorMessage(error)}`);
  }
  if (documents.length !== 1) {
    throw new Error("A project file must contain one YAML document.");
  }

  const document = documents[0];
  if (!document) {
    throw new Error("The project file is empty.");
  }
  if (document.errors.length > 0 || document.warnings.length > 0) {
    const issue = document.errors[0] ?? document.warnings[0];
    throw new Error(`Could not parse YAML: ${issue?.message ?? "Invalid YAML."}`);
  }

  assertPlainYaml(document.contents);
  assertIntegerVersionNodes(document.contents);

  let data: unknown;
  try {
    data = document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    throw new Error(`Could not read YAML data: ${errorMessage(error)}`);
  }
  return data;
}

export function stringifyProjectYaml(project: DemoProject): string {
  const validated = validateProject(project);
  return stringify(validated, { indent: 2, lineWidth: 0 });
}

function isBoundedInteractionInput(value: unknown): boolean {
  const active = new Set<object>();
  const encoder = new TextEncoder();
  let size = 0;
  function visit(item: unknown, depth: number): boolean {
    if (depth > 16) return false;
    if (item === null || typeof item === "boolean" || typeof item === "number") {
      size += String(item).length;
    } else if (typeof item === "string") {
      size += encoder.encode(JSON.stringify(item)).length;
    } else if (Array.isArray(item) || (typeof item === "object" && item !== null &&
        (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null))) {
      if (active.has(item)) return false;
      active.add(item);
      size += 2;
      if (size > 16_384) return false;
      if (Array.isArray(item)) {
        for (const [index, value] of item.entries()) {
          if (index > 0) size++;
          if (size > 16_384 || !visit(value, depth + 1)) return false;
        }
      } else {
        for (const [index, key] of Object.keys(item).entries()) {
          size += encoder.encode(JSON.stringify(key)).length + 1 + (index > 0 ? 1 : 0);
          if (size > 16_384 || !visit((item as Record<string, unknown>)[key], depth + 1)) return false;
        }
      }
      active.delete(item);
    } else {
      return true;
    }
    return size <= 16_384;
  }
  return visit(value, 0);
}

function assertPlainYaml(node: unknown): void {
  if (node === null || node === undefined) {
    throw new Error("The project file must contain plain YAML data.");
  }
  if (isAlias(node)) {
    throw new Error("YAML aliases are not supported.");
  }
  if (isScalar(node)) {
    if (node.tag && !allowedYamlTags.has(node.tag)) {
      throw new Error(`YAML tag "${node.tag}" is not supported.`);
    }
    return;
  }
  if (isSeq(node)) {
    if (node.tag && !allowedYamlTags.has(node.tag)) {
      throw new Error(`YAML tag "${node.tag}" is not supported.`);
    }
    for (const item of node.items) {
      assertPlainYaml(item);
    }
    return;
  }
  if (isMap(node)) {
    if (node.tag && !allowedYamlTags.has(node.tag)) {
      throw new Error(`YAML tag "${node.tag}" is not supported.`);
    }
    for (const pair of node.items) {
      if (!isScalar(pair.key) || typeof pair.key.value !== "string") {
        throw new Error("Project mappings must use string keys.");
      }
      assertPlainYaml(pair.value);
    }
    return;
  }
  throw new Error("The project file must contain plain mappings, lists, and scalar values.");
}

function assertIntegerVersionNodes(node: unknown, parentKey?: string): void {
  if (isSeq(node)) {
    for (const item of node.items) {
      assertIntegerVersionNodes(item, parentKey);
    }
    return;
  }
  if (!isMap(node)) {
    return;
  }

  for (const pair of node.items) {
    const key = isScalar(pair.key) && typeof pair.key.value === "string" ? pair.key.value : undefined;
    if (key === "input" && parentKey === "prototypeInteraction") continue;
    if (key === "schemaVersion") {
      if (!isScalar(pair.value) || typeof pair.value.value !== "number" ||
          !Number.isInteger(pair.value.value) ||
          pair.value.tag === "tag:yaml.org,2002:float" ||
          isDecimalFloatSource(pair.value.source)) {
        throw new Error("schemaVersion must be an integer YAML value.");
      }
    }
    assertIntegerVersionNodes(pair.value, key);
  }
}

function isDecimalFloatSource(source: string | null | undefined): boolean {
  if (!source) {
    return false;
  }
  const normalized = source.replaceAll("_", "");
  return /[.eE]/.test(normalized) &&
    /^[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?$/.test(normalized);
}

function addUniqueId(ids: Set<string>, id: string, field: string): void {
  if (ids.has(id)) {
    throw new Error(`Duplicate ID "${id}" at ${field}.`);
  }
  ids.add(id);
}

function formatIssues(issues: Array<{ path: PropertyKey[]; message: string }>): string {
  return issues
    .map((issue) => `${issue.path.map(String).join(".") || "project"}: ${issue.message}`)
    .join("; ");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
