import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import { z } from "zod";
import type { DemoProject } from "../shared/model.js";
import { editionSchemaForLayout, parsePlainYaml, referenceSchema, validateProject } from "../shared/validation.js";
import { packDependencyPinSchemaV1 } from "../shared/packs.js";

// IDs become folder names. Reject Windows aliases as well as traversal.
export const folderIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
  .refine((id) => !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id));
const text = z.string().refine((value) => value.trim().length > 0);
const manifestBaseSchema = z.object({
  schemaVersion: z.literal(2),
  id: text,
  name: text,
  description: text,
  references: z.array(referenceSchema),
  editionIds: z.array(folderIdSchema),
  defaultEditionId: folderIdSchema.optional(),
  revision: text
}).strict();
const manifestV3Schema = manifestBaseSchema.extend({
  schemaVersion: z.literal(3),
  packDependencies: z.array(packDependencyPinSchemaV1).min(1)
}).strict();
const physicalEditionSchema = editionSchemaForLayout({ schemaVersion: z.literal(2), id: folderIdSchema });

export interface ProjectLayout {
  project: DemoProject;
  layoutVersion: 1 | 2;
  files: Map<string, Buffer>;
  version: string;
}

export function bytesHash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function layoutHash(files: Map<string, Buffer>): string {
  if (files.size === 1) return bytesHash(files.get("demo.yaml")!);
  return bytesHash(Buffer.from(JSON.stringify([...files].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, bytes]) => [name, bytesHash(bytes)]))));
}

export function encodePhysicalProject(value: DemoProject): Map<string, Buffer> {
  const project = validateProject(value);
  const { editions, schemaVersion, packDependencies, ...metadata } = project;
  const manifest = schemaVersion === 3
    ? manifestV3Schema.parse({
        ...metadata,
        packDependencies,
        defaultEditionId: editions.length > 0 ? project.defaultEditionId ?? editions[0]!.id : undefined,
        schemaVersion: 3,
        editionIds: editions.map((edition) => edition.id),
        revision: randomUUID()
      })
    : manifestBaseSchema.parse({
        ...metadata,
        defaultEditionId: editions.length > 0 ? project.defaultEditionId ?? editions[0]!.id : undefined,
        schemaVersion: 2,
        editionIds: editions.map((edition) => edition.id),
        revision: randomUUID()
      });
  const files = new Map<string, Buffer>();
  for (const edition of editions) {
    const record = physicalEditionSchema.parse({ ...edition, schemaVersion: 2 });
    files.set(`editions/${record.id}/edition.yaml`, Buffer.from(stringify(record, { lineWidth: 0 })));
  }
  files.set("demo.yaml", Buffer.from(stringify(manifest, { lineWidth: 0 })));
  decodeProjectFiles(files);
  return files;
}

export function decodeProjectFiles(files: Map<string, Buffer>): ProjectLayout {
  const data = parsePlainYaml(files.get("demo.yaml")!.toString("utf8"));
  if (!data || typeof data !== "object" || !("schemaVersion" in data)) {
    throw new Error("The project schema version is missing.");
  }
  if (data.schemaVersion === 1) {
    const project = validateProject(data);
    if (files.size !== 1) throw new Error("A legacy project cannot contain indexed edition files.");
    return { project, files, version: layoutHash(files), layoutVersion: 1 };
  }
  if (data.schemaVersion === 3 && "editions" in data) {
    if ("editionIds" in data || "revision" in data) {
      throw new Error("A linked project cannot mix nested and split layout fields.");
    }
    const project = validateProject(data);
    if (files.size !== 1) throw new Error("A linked nested project cannot contain indexed edition files.");
    return { project, files, version: layoutHash(files), layoutVersion: 1 };
  }
  if (data.schemaVersion === 3 && !("editionIds" in data)) {
    throw new Error("A linked Project needs either nested editions or a split edition index.");
  }
  if (data.schemaVersion !== 2 && data.schemaVersion !== 3) {
    throw new Error("This project layout version is not supported. No files were changed.");
  }
  const manifest = data.schemaVersion === 3
    ? manifestV3Schema.parse(data)
    : manifestBaseSchema.parse(data);
  if (new Set(manifest.editionIds.map((id) => id.toLowerCase())).size !== manifest.editionIds.length) {
    throw new Error("Duplicate edition IDs.");
  }
  if ((manifest.editionIds.length > 0 && !manifest.defaultEditionId) ||
      (manifest.editionIds.length === 0 && manifest.defaultEditionId !== undefined)) {
    throw new Error("The manifest default edition must match its edition list.");
  }
  if (manifest.editionIds.length > 0 &&
      manifest.defaultEditionId &&
      !manifest.editionIds.includes(manifest.defaultEditionId)) {
    throw new Error("The manifest default edition must match its edition list.");
  }
  const editions = manifest.editionIds.map((id) => {
    const file = files.get(`editions/${id}/edition.yaml`);
    if (!file) throw new Error(`Edition "${id}" is missing.`);
    const edition = physicalEditionSchema.parse(parsePlainYaml(file.toString("utf8")));
    if (edition.id !== id) throw new Error(`Edition "${id}" has a mismatched ID.`);
    return { ...edition, schemaVersion: 1 as const };
  });
  if (files.size !== editions.length + 1) throw new Error("The project contains an unindexed edition file.");
  const { editionIds: _ids, revision: _revision, ...metadata } = manifest;
  const project = validateProject({
    ...metadata,
    schemaVersion: manifest.schemaVersion === 3 ? 3 : 1,
    editions
  });
  return { project, files, version: layoutHash(files), layoutVersion: 2 };
}

export async function readProjectLayout(directory: string): Promise<ProjectLayout> {
  const manifest = await readRegularProjectFile(directory, "demo.yaml");
  const data = parsePlainYaml(manifest.toString("utf8"));
  const files = new Map([["demo.yaml", manifest]]);
  if (data && typeof data === "object" && "schemaVersion" in data &&
      (data.schemaVersion === 2 || (data.schemaVersion === 3 && "editionIds" in data))) {
    for (const relativePath of await editionFilePaths(directory)) {
      files.set(relativePath, await readRegularProjectFile(directory, relativePath));
    }
  } else if (data && typeof data === "object" && "schemaVersion" in data &&
      data.schemaVersion === 3 && "editions" in data &&
      (await editionFilePaths(directory)).length > 0) {
    throw new Error("A linked nested Project cannot contain indexed edition files.");
  }
  return decodeProjectFiles(files);
}

export async function editionFilePaths(directory: string): Promise<string[]> {
  const root = path.join(directory, "editions");
  try {
    await assertRegularDirectory(root);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const files: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    folderIdSchema.parse(entry.name);
    const folder = path.join(root, entry.name);
    await assertRegularDirectory(folder);
    for (const child of await readdir(folder)) {
      if (child !== "edition.yaml") throw new Error("The editions folder contains an unexpected path.");
      files.push(`editions/${entry.name}/edition.yaml`);
    }
  }
  return files.sort();
}

export async function assertRegularDirectory(directory: string): Promise<void> {
  const info = await lstat(directory);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Not a regular project folder: ${directory}`);
}

export async function readRegularProjectFile(directory: string, relativePath: string): Promise<Buffer> {
  const parts = relativePath.split("/");
  let current = directory;
  await assertRegularDirectory(current);
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    await assertRegularDirectory(current);
  }
  const target = path.join(current, parts.at(-1)!);
  const info = await lstat(target);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error(`Not a regular project file: ${relativePath}`);
  return readFile(target);
}

export function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
