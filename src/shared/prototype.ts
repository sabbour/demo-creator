import { z } from "zod";
import { packDependencyPinSchemaV1 } from "./packs.js";
import { prototypeInteractionManifestSchemaV1 } from "./prototype-stage.js";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u);
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const filePath = z.string()
  .max(240)
  .regex(/^(?:src|fixtures)\/[A-Za-z0-9._/-]+$/u)
  .refine((value) => !value.split("/").includes("..") && !value.endsWith("/"), "Unsafe Prototype path.");

export const prototypeFileSchemaV1 = z.strictObject({
  path: filePath,
  content: z.string().max(256_000),
});
export type PrototypeFileV1 = z.infer<typeof prototypeFileSchemaV1>;

export const prototypeVersionSchemaV1 = z.strictObject({
  id: id,
  revision: z.number().int().positive(),
  contentHash: hash,
  createdAt: z.string().datetime(),
  packPins: z.array(packDependencyPinSchemaV1).max(32),
  files: z.array(prototypeFileSchemaV1).max(128),
});
export type PrototypeVersionV1 = z.infer<typeof prototypeVersionSchemaV1>;

export const prototypeTaskSchemaV1 = z.strictObject({
  id: z.string().min(1),
  parentSessionId: z.string().min(1),
  requestId: z.string().uuid(),
  inputHash: hash,
  projectVersion: hash,
  prototypeRevision: z.number().int().positive(),
  startedAt: z.string().datetime(),
  status: z.enum(["running", "needs-input", "done", "failed", "interrupted"]),
  message: z.string().max(4000),
  error: z.string().max(8000).optional(),
});
export type PrototypeTaskV1 = z.infer<typeof prototypeTaskSchemaV1>;

export const prototypeCandidateSchemaV1 = z.strictObject({
  id: id,
  taskId: z.string().min(1),
  requestId: z.string().uuid(),
  inputHash: hash,
  contentHash: hash,
  projectVersion: hash,
  prototypeId: id,
  prototypeRevision: z.number().int().positive(),
  packPins: z.array(packDependencyPinSchemaV1).max(32),
  files: z.array(prototypeFileSchemaV1).min(1).max(128),
  manifest: prototypeInteractionManifestSchemaV1.optional(),
  previewHtml: z.string().min(1).max(2_000_000),
  checks: z.array(z.strictObject({
    id: z.string().min(1).max(80),
    status: z.enum(["passing", "failing"]),
    message: z.string().max(4000),
  })).max(32),
  createdAt: z.string().datetime(),
});
export type PrototypeCandidateV1 = z.infer<typeof prototypeCandidateSchemaV1>;

export const prototypeDraftSchemaV1 = z.strictObject({
  id: id,
  name: z.string().trim().min(1).max(120),
  scenario: z.string().trim().min(1).max(12_000),
  revision: z.number().int().positive(),
  packPins: z.array(packDependencyPinSchemaV1).max(32),
  referenceIds: z.array(z.string().min(1).max(255)).max(128),
  files: z.array(prototypeFileSchemaV1).max(128),
  versions: z.array(prototypeVersionSchemaV1).max(256),
  task: prototypeTaskSchemaV1.optional(),
  candidate: prototypeCandidateSchemaV1.optional(),
});
export type PrototypeDraftV1 = z.infer<typeof prototypeDraftSchemaV1>;

export const prototypeStateSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  projectId: id,
  prototypes: z.array(prototypeDraftSchemaV1).max(128),
});
export type PrototypeStateV1 = z.infer<typeof prototypeStateSchemaV1>;

export const prototypeIpcChannels = {
  load: "prototype:load",
  create: "prototype:create",
  start: "prototype:start",
  refresh: "prototype:refresh",
  apply: "prototype:apply",
  discard: "prototype:discard",
  edit: "prototype:edit",
  stop: "prototype:stop",
} as const;

export const prototypeCreateRequestSchemaV1 = z.strictObject({
  name: z.string().trim().min(1).max(120),
  scenario: z.string().trim().min(1).max(12_000),
  referenceIds: z.array(z.string().min(1).max(255)).max(128).optional(),
});

export interface PrototypeApi {
  loadPrototypes(): Promise<PrototypeStateV1>;
  createPrototype(request: z.infer<typeof prototypeCreateRequestSchemaV1>): Promise<PrototypeStateV1>;
  startPrototype(prototypeId: string, message: string): Promise<PrototypeStateV1>;
  refreshPrototype(prototypeId: string): Promise<PrototypeStateV1>;
  applyPrototype(prototypeId: string, candidateId: string, candidateHash: string): Promise<PrototypeStateV1>;
  discardPrototype(prototypeId: string, candidateId: string): Promise<PrototypeStateV1>;
  editPrototype(
    prototypeId: string,
    expectedRevision: number,
    path: string,
    content: string,
  ): Promise<PrototypeStateV1>;
  stopPrototype(prototypeId: string): Promise<PrototypeStateV1>;
}
