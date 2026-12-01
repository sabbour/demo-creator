import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, rename, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  assertRegularDirectory, bytesHash, decodeProjectFiles, editionFilePaths, folderIdSchema,
  isMissing, readRegularProjectFile
} from "./project-layout.js";

const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const entrySchema = z.object({
  path: z.string().refine((value) => value === "demo.yaml" ||
    (/^editions\/[^/]+\/edition\.yaml$/.test(value) && folderIdSchema.safeParse(value.split("/")[1]).success)),
  oldHash: hashSchema.nullable(),
  newHash: hashSchema.nullable()
}).strict().refine((entry) => entry.oldHash !== null || entry.newHash !== null);
const journalFields = {
  transactionId: z.string().uuid(),
  projectId: z.string().min(1),
  oldManifestHash: hashSchema.nullable(),
  newManifestHash: hashSchema,
  entries: z.array(entrySchema).min(1),
  createdDirectories: z.array(z.string().refine((value) => value === "editions" ||
    (/^editions\/[^/]+$/.test(value) && folderIdSchema.safeParse(value.split("/")[1]).success)))
};
const journalSchema = z.discriminatedUnion("schemaVersion", [
  z.object({ schemaVersion: z.literal(1), ...journalFields }).strict(),
  z.object({ schemaVersion: z.literal(2), ...journalFields }).strict()
]);
type Journal = z.infer<typeof journalSchema>;
type Entry = Journal["entries"][number];
const reservedName = ".demo-creator";
const transactionName = "transaction";

export async function withProjectDiskLock<T>(directory: string, action: () => Promise<T>): Promise<T> {
  const lockPath = path.join(directory, "demo.yaml.lock");
  let handle;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      handle = await open(lockPath, "wx", 0o600);
      break;
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
      const info = await lstat(lockPath);
      if (!info.isFile() || info.isSymbolicLink()) throw new Error("The project save lock is not a regular file.");
      const bytes = await readFile(lockPath, "utf8");
      if (!/^[1-9][0-9]*\n$/.test(bytes) || !Number.isSafeInteger(Number(bytes.trim()))) {
        throw new Error("The project save lock is malformed. Safe recovery is required.");
      }
      try {
        process.kill(Number(bytes.trim()), 0);
        throw new Error("Another save is in progress. Close other editors before continuing.");
      } catch (probeError) {
        if (!hasCode(probeError, "ESRCH")) throw probeError;
      }
      // Check the stale lock again before removing it.
      if (await readFile(lockPath, "utf8") !== bytes) throw new Error("The project save lock changed.");
      await unlink(lockPath);
    }
  }
  if (!handle) throw new Error("Could not acquire the project save lock.");
  const token = `${process.pid}\n`;
  try {
    await handle.writeFile(token);
    await handle.sync();
    return await action();
  } finally {
    await handle.close();
    if (await readFile(lockPath, "utf8").catch(() => null) === token) await unlink(lockPath);
  }
}

export async function stageProjectTransaction(
  directory: string,
  projectId: string,
  oldFiles: Map<string, Buffer>,
  newFiles: Map<string, Buffer>,
  writeStagedFile: typeof writeSynced = writeSynced
): Promise<string> {
  const nextProject = decodeProjectFiles(newFiles);
  const previousProject = oldFiles.size > 0 ? decodeProjectFiles(oldFiles) : null;
  const requiresLinkJournal = nextProject.project.schemaVersion === 3 ||
    previousProject?.project.schemaVersion === 3;
  const parent = path.join(directory, reservedName);
  await ensureDirectory(parent);
  const staging = path.join(parent, transactionName);
  const entries = [...new Set([...oldFiles.keys(), ...newFiles.keys()])].sort()
    .map((relativePath) => ({
      path: relativePath,
      oldHash: oldFiles.has(relativePath) ? bytesHash(oldFiles.get(relativePath)!) : null,
      newHash: newFiles.has(relativePath) ? bytesHash(newFiles.get(relativePath)!) : null
    }));
  const journal = journalSchema.parse({
    schemaVersion: requiresLinkJournal ? 2 : 1,
    transactionId: randomUUID(),
    projectId,
    oldManifestHash: oldFiles.has("demo.yaml") ? bytesHash(oldFiles.get("demo.yaml")!) : null,
    newManifestHash: bytesHash(newFiles.get("demo.yaml")!),
    entries,
    createdDirectories: await missingEditionDirectories(directory, entries)
  });
  await mkdir(staging);
  let published = false;
  try {
    for (const [index, entry] of entries.entries()) {
      const old = oldFiles.get(entry.path);
      const next = newFiles.get(entry.path);
      if (old) await writeStagedFile(path.join(staging, `old-${index}`), old);
      if (next) await writeStagedFile(path.join(staging, `new-${index}`), next);
    }
    // Nothing is live until the complete, verified journal is published.
    await verifyStagedFiles(staging, journal, false);
    await writeStagedFile(path.join(staging, "journal.pending"), Buffer.from(JSON.stringify(journal)));
    await rename(path.join(staging, "journal.pending"), path.join(staging, "journal.json"));
    published = true;
    await preflight(directory, staging, journal);
    return journal.transactionId;
  } finally {
    if (!published) {
      // Incomplete or unexpected staging data needs safe recovery, not a
      // recursive delete that could discard an external write.
      await verifyStagedFiles(staging, journal, false)
        .then(() => discardVerifiedFiles(staging, journal, false))
        .catch(() => undefined);
    }
  }
}

export async function recoverProjectTransaction(
  directory: string,
  validate: () => Promise<void>,
  replace: typeof rename = rename
): Promise<string[]> {
  const pending = await readJournal(directory);
  if (!pending) return [];
  const { staging, journal } = pending;
  await preflight(directory, staging, journal);
  const manifestHash = await liveHash(directory, "demo.yaml");
  if (manifestHash !== journal.oldManifestHash && manifestHash !== journal.newManifestHash) {
    throw new Error("Recovery blocked: the project manifest changed. All recovery files were preserved.");
  }
  const direction = manifestHash === journal.newManifestHash ? "new" : "old";
  await install(directory, staging, journal, direction, replace);
  if (direction === "new" || journal.oldManifestHash !== null) await validate();
  return cleanup(directory, staging, journal, direction);
}

export async function commitProjectTransaction(
  directory: string,
  transactionId: string,
  validate: () => Promise<void>,
  replace: typeof rename = rename
): Promise<string[]> {
  const pending = await readJournal(directory);
  if (!pending || pending.journal.transactionId !== transactionId) {
    throw new Error("The staged project revision is missing or changed. Prepare it again.");
  }
  const { staging, journal } = pending;
  await preflight(directory, staging, journal);
  // A commit requires the exact source, not a partially applied revision.
  for (const entry of journal.entries) {
    if (await liveHash(directory, entry.path) !== entry.oldHash) {
      throw new Error("The project changed before commit. Recovery files were preserved.");
    }
  }
  await install(directory, staging, journal, "new", replace);
  await validate();
  return cleanup(directory, staging, journal, "new");
}

async function readJournal(directory: string): Promise<{ staging: string; journal: Journal } | null> {
  const parent = path.join(directory, reservedName);
  try {
    await assertRegularDirectory(parent);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  const staging = path.join(parent, transactionName);
  try {
    await assertRegularDirectory(staging);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  try {
    const journal = journalSchema.parse(JSON.parse(
      (await readRegularProjectFile(staging, "journal.json")).toString("utf8")
    ));
    const paths = journal.entries.map((entry) => entry.path.toLowerCase());
    if (new Set(paths).size !== paths.length) throw new Error("Duplicate transaction paths.");
    const manifest = journal.entries.find((entry) => entry.path === "demo.yaml");
    if (!manifest || manifest.oldHash !== journal.oldManifestHash || manifest.newHash !== journal.newManifestHash) {
      throw new Error("The transaction manifest hashes do not match.");
    }
    const parents = new Set(journal.entries.flatMap((entry) => entry.path === "demo.yaml"
      ? [] : ["editions", entry.path.split("/").slice(0, -1).join("/")]));
    if (new Set(journal.createdDirectories).size !== journal.createdDirectories.length ||
        journal.createdDirectories.some((folder) => !parents.has(folder))) {
      throw new Error("The transaction contains an unrelated directory.");
    }
    return { staging, journal };
  } catch (error) {
    throw new Error(`Recovery blocked: invalid transaction journal. Files were preserved. ${message(error)}`);
  }
}

async function verifyStagedFiles(staging: string, journal: Journal, published = true): Promise<void> {
  const allowed = new Set(published ? ["journal.json"] : []);
  const oldFiles = new Map<string, Buffer>();
  const newFiles = new Map<string, Buffer>();
  for (const [index, entry] of journal.entries.entries()) {
    for (const direction of ["old", "new"] as const) {
      const expected = entry[direction === "old" ? "oldHash" : "newHash"];
      if (expected !== null) {
        const name = `${direction}-${index}`;
        allowed.add(name);
        const bytes = await readRegularProjectFile(staging, name);
        if (bytesHash(bytes) !== expected) throw new Error("Recovery blocked: staged bytes do not match their hash.");
        (direction === "old" ? oldFiles : newFiles).set(entry.path, bytes);
      }
    }
    const pending = `replace-${index}`;
    try {
      const bytes = await readRegularProjectFile(staging, pending);
      if (![entry.oldHash, entry.newHash].includes(bytesHash(bytes))) {
        throw new Error("Recovery blocked: replacement bytes changed.");
      }
      allowed.add(pending);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  if ((await readdir(staging)).some((name) => !allowed.has(name))) {
    throw new Error("Recovery blocked: the transaction contains an unexpected path.");
  }
  const next = decodeProjectFiles(newFiles);
  if (next.project.id !== journal.projectId) throw new Error("Recovery blocked: staged project ID mismatch.");
  const previous = oldFiles.size > 0 ? decodeProjectFiles(oldFiles) : null;
  if (previous && previous.project.id !== journal.projectId) {
    throw new Error("Recovery blocked: backup project ID mismatch.");
  }
  const expectedJournalVersion = next.project.schemaVersion === 3 ||
    previous?.project.schemaVersion === 3 ? 2 : 1;
  if (journal.schemaVersion !== expectedJournalVersion) {
    throw new Error("Recovery blocked: the transaction journal version is incompatible with the project.");
  }
}

async function preflight(directory: string, staging: string, journal: Journal): Promise<void> {
  await verifyStagedFiles(staging, journal);
  const paths = new Set(journal.entries.map((entry) => entry.path));
  for (const file of await editionFilePaths(directory)) {
    if (!paths.has(file)) throw new Error("Recovery blocked: an edition file is not covered by the journal.");
  }
  for (const entry of journal.entries) await assertAllowedState(directory, entry);
}

async function assertAllowedState(directory: string, entry: Entry): Promise<void> {
  const current = await liveHash(directory, entry.path);
  if (current !== entry.oldHash && current !== entry.newHash) {
    throw new Error(`Recovery blocked: "${entry.path}" changed outside Demo Creator. All files were preserved.`);
  }
}

async function install(
  directory: string, staging: string, journal: Journal, direction: "old" | "new", replace: typeof rename
): Promise<void> {
  const ordered = journal.entries.map((entry, index) => ({ entry, index }))
    .sort((a, b) => Number(a.entry.path === "demo.yaml") - Number(b.entry.path === "demo.yaml"));
  for (const { entry, index } of ordered) {
    const targetHash = entry[direction === "old" ? "oldHash" : "newHash"];
    await assertAllowedState(directory, entry);
    if (await liveHash(directory, entry.path) === targetHash) continue;
    const target = path.join(directory, ...entry.path.split("/"));
    if (targetHash === null) {
      await assertAllowedState(directory, entry);
      await unlink(target);
      continue;
    }
    await ensureParents(directory, entry.path);
    const bytes = await readRegularProjectFile(staging, `${direction}-${index}`);
    if (bytesHash(bytes) !== targetHash) throw new Error("Recovery blocked: staged bytes changed.");
    const pending = path.join(staging, `replace-${index}`);
    try {
      await unlink(pending);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    await writeSynced(pending, bytes);
    await assertAllowedState(directory, entry);
    await replace(pending, target);
  }
  for (const entry of journal.entries) {
    if (await liveHash(directory, entry.path) !== entry[direction === "old" ? "oldHash" : "newHash"]) {
      throw new Error("The installed project revision did not match its journal.");
    }
  }
}

async function liveHash(directory: string, relativePath: string): Promise<string | null> {
  try {
    return bytesHash(await readRegularProjectFile(directory, relativePath));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function ensureParents(directory: string, relativePath: string): Promise<void> {
  let current = directory;
  await assertRegularDirectory(current);
  for (const part of relativePath.split("/").slice(0, -1)) {
    current = path.join(current, part);
    await ensureDirectory(current);
  }
}

async function ensureDirectory(directory: string): Promise<void> {
  try {
    await mkdir(directory);
  } catch (error) {
    if (!hasCode(error, "EEXIST")) throw error;
  }
  await assertRegularDirectory(directory);
}

async function writeSynced(filePath: string, bytes: Buffer): Promise<void> {
  const handle = await open(filePath, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function cleanup(directory: string, staging: string, journal: Journal, direction: "old" | "new"): Promise<string[]> {
  const warnings: string[] = [];
  const removedFolders = direction === "old" ? journal.createdDirectories : journal.entries
    .filter((entry) => entry.path !== "demo.yaml" && entry.oldHash !== null && entry.newHash === null)
    .map((entry) => entry.path.split("/").slice(0, -1).join("/"));
  for (const relativePath of [...removedFolders].sort((a, b) => b.length - a.length)) {
    try {
      const folder = path.join(directory, ...relativePath.split("/"));
      await assertRegularDirectory(folder);
      await rmdir(folder);
    } catch (error) {
      if (!isMissing(error)) warnings.push("An empty edition folder could not be removed.");
    }
  }
  try {
    // Detach verified recovery state before cleanup; a partial cleanup cannot
    // leave an active journal that asks recovery to use a deleted backup.
    await verifyStagedFiles(staging, journal);
    const verified = path.join(path.dirname(staging), `verified-${journal.transactionId}`);
    await rename(staging, verified);
    await discardVerifiedFiles(verified, journal, true);
    await rmdir(path.dirname(staging)).catch(() => undefined);
  } catch {
    warnings.push("The project revision was verified, but recovery files could not be removed.");
  }
  return warnings;
}

async function discardVerifiedFiles(directory: string, journal: Journal, published: boolean): Promise<void> {
  const files = await readdir(directory);
  for (const name of files.filter((file) => file !== "journal.json")) {
    const match = /^(old|new|replace)-([0-9]+)$/.exec(name);
    if (!match) throw new Error("Recovery cleanup found an unexpected file.");
    const entry = journal.entries[Number(match[2])];
    if (!entry) throw new Error("Recovery cleanup found an unknown file index.");
    const bytes = await readRegularProjectFile(directory, name);
    const expected = match[1] === "old" ? [entry.oldHash] :
      match[1] === "new" ? [entry.newHash] : [entry.oldHash, entry.newHash];
    if (!expected.includes(bytesHash(bytes))) throw new Error("Recovery cleanup bytes changed.");
    await unlink(path.join(directory, name));
  }
  if (published) {
    const bytes = await readRegularProjectFile(directory, "journal.json");
    const current = journalSchema.parse(JSON.parse(bytes.toString("utf8")));
    if (JSON.stringify(current) !== JSON.stringify(journal)) throw new Error("Recovery cleanup journal changed.");
    await unlink(path.join(directory, "journal.json"));
  }
  await rmdir(directory);
}

async function missingEditionDirectories(directory: string, entries: Entry[]): Promise<string[]> {
  const folders = new Set(entries.filter((entry) => entry.path !== "demo.yaml" && entry.newHash !== null)
    .flatMap((entry) => ["editions", entry.path.split("/").slice(0, -1).join("/")]));
  const missing: string[] = [];
  for (const folder of folders) {
    try {
      await assertRegularDirectory(path.join(directory, ...folder.split("/")));
    } catch (error) {
      if (!isMissing(error)) throw error;
      missing.push(folder);
    }
  }
  return missing;
}

function hasCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
