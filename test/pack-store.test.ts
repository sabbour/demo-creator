import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { BuildOptions, BuildResult } from "esbuild";
import { stringify as stringifyYaml } from "yaml";
import { PackBuildService } from "../src/main/pack-build-service.js";
import { PackCreatorEvidenceStore } from "../src/main/pack-creator-evidence.js";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { PackStore, type PackStoreFileSystem } from "../src/main/pack-store.js";
import type { ComponentScreenshotComparison } from "../src/main/component-capture-tools.js";
import { stringifyPackManifestYaml } from "../src/shared/pack-validation.js";
import { packCoveragePlanSchemaV1 } from "../src/shared/pack-creator.js";
import { componentPackCoverage, packDesignCategories } from "../src/shared/pack-component-coverage.js";
import { createPackIntakeState } from "../src/shared/pack-intake.js";
import {
  createPackChatState,
  resolvePackChoiceRequestSchemaV1,
} from "../src/shared/pack-chat.js";
import {
  makeBinding,
  makeCandidate,
  makeEvidenceMap,
  makeReceipt,
  makeReview,
  makeWorkspace,
  sha256,
} from "./pack-creator-fixtures.js";
import type { PackConsumerSmokeAdapter } from "../src/main/pack-consumer-smoke-test.js";
import type { PackEvidenceReceiptV1 } from "../src/shared/packs.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";

function makePassingConsumerCheckAdapter(): PackConsumerSmokeAdapter {
  return {
    async runAgent({ kit }) {
      const manifestFile = kit.files.find((file) => file.path === kit.manifest.consumerManifestPath);
      if (!manifestFile) throw new Error("Consumer manifest missing.");
      const manifest = JSON.parse(new TextDecoder().decode(manifestFile.bytes));
      return {
        files: [{
          path: "composition.tsx",
          content: `import Template from "kit-template"; export default () => <Template />;\n// ${JSON.stringify(manifest.identityMap)}`,
        }],
        usage: { modelRequests: 1, toolCalls: 1 },
      };
    },
    async render({ recipe, inputIndex, output }) {
      const values = Object.values(recipe.inputs[inputIndex]!.values).filter(
        (value): value is string => typeof value === "string");
      const identities = JSON.parse(output.files[0]!.content.split("// ")[1]!);
      return { identities, visibleText: values };
    },
  };
}

class MemoryFileSystem implements PackStoreFileSystem {
  private readonly directories = new Set<string>();
  private readonly files = new Map<string, Buffer>();
  readonly readCounts = new Map<string, number>();
  workspaceReads = 0;
  failNextWorkspaceRename = false;
  failNextWorkspaceReaddir = false;
  onCandidateRename?: (() => void) | undefined;
  renameFailures = new Map<string, string[]>();
  readonly renameAttempts = new Map<string, number>();
  blockCandidateRead: (() => Promise<void>) | null = null;

  async realpath(target: string): Promise<string> {
    const resolved = path.resolve(target);
    if (!this.directories.has(resolved) && !this.files.has(resolved)) {
      throw Object.assign(new Error("Missing path."), { code: "ENOENT" });
    }
    return resolved;
  }

  async mkdir(directory: string): Promise<void> {
    let current = path.resolve(directory);
    for (;;) {
      if (this.files.has(current)) throw new Error("Cannot create a directory over a file.");
      this.directories.add(current);
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }

  }

  async readdir(directory: string) {
    const root = path.resolve(directory);
    if (this.failNextWorkspaceReaddir && path.basename(path.dirname(root)) === "pack-workspaces") {
      this.failNextWorkspaceReaddir = false;
      throw new Error("Synthetic workspace pruning failure.");
    }
    if (!this.directories.has(root)) throw Object.assign(new Error("Missing directory."), { code: "ENOENT" });
    const names = new Set<string>();
    for (const candidate of this.directories) {
      if (path.dirname(candidate) === root) names.add(path.basename(candidate));
    }

    for (const candidate of this.files.keys()) {
      if (path.dirname(candidate) === root) names.add(path.basename(candidate));
    }

    return [...names].map((name) => {
      const directoryEntry = this.directories.has(path.join(root, name));
      return {
        name,
        isDirectory: () => directoryEntry,
        isSymbolicLink: () => false,
      };
    });
  }

  async lstat(file: string) {
    const key = path.resolve(file);
    const contents = this.files.get(key);
    if (contents) {
      return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, size: contents.length };
    }
    if (this.directories.has(key)) {
      return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, size: 0 };
    }
    throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
  }

  async readFile(file: string): Promise<Buffer> {
    const key = path.resolve(file);
    this.readCounts.set(key, (this.readCounts.get(key) ?? 0) + 1);
    if (path.basename(file) === "workspace.json") this.workspaceReads += 1;
    if (path.basename(file).startsWith("candidate-") && this.blockCandidateRead) {
      const block = this.blockCandidateRead;
      this.blockCandidateRead = null;
      await block();
    }
    const contents = this.files.get(key);
    if (!contents) throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
    return Buffer.from(contents);
  }

  async writeFile(file: string, data: Uint8Array, options: { flag: "wx" }): Promise<void> {
    const key = path.resolve(file);
    if (options.flag === "wx" && this.files.has(key)) {
      throw Object.assign(new Error("File exists."), { code: "EEXIST" });
    }
    if (!this.directories.has(path.dirname(key))) throw new Error("Parent directory is missing.");
    this.files.set(key, Buffer.from(data));
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = path.resolve(oldPath);
    const to = path.resolve(newPath);
    const targetName = path.basename(to);
    this.renameAttempts.set(targetName, (this.renameAttempts.get(targetName) ?? 0) + 1);
    if (this.failNextWorkspaceRename && path.basename(to) === "workspace.json") {
      this.failNextWorkspaceRename = false;
      throw Object.assign(new Error("Synthetic workspace replacement failure."), { code: "EIO" });
    }
    const failures = this.renameFailures.get(targetName);
    const failure = failures?.shift();
    if (failure) {
      throw Object.assign(new Error(`Synthetic ${failure} rename failure.`), { code: failure });
    }
    const contents = this.files.get(from);
    if (!contents) throw Object.assign(new Error("Missing staged file."), { code: "ENOENT" });
    if (!this.directories.has(path.dirname(to))) throw new Error("Target directory is missing.");
    this.files.delete(from);
    this.files.set(to, contents);
    if (targetName.startsWith("candidate-")) this.onCandidateRename?.();
  }

  async unlink(file: string): Promise<void> {
    const key = path.resolve(file);
    if (!this.files.delete(key)) throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
  }

  async rm(directory: string, _options: { recursive: boolean; force: boolean }): Promise<void> {
    const root = path.resolve(directory);
    for (const file of [...this.files.keys()]) {
      if (file === root || file.startsWith(`${root}${path.sep}`)) this.files.delete(file);
    }
    for (const item of [...this.directories]) {
      if (item === root || item.startsWith(`${root}${path.sep}`)) this.directories.delete(item);
    }
  }
}

async function waitFor(service: PackCreatorService): Promise<PackWorkspaceSnapshotV1> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const snapshot = service.currentSnapshot();
    if (snapshot.request?.status === "completed") return snapshot;
    if (snapshot.request?.status === "failed") assert.fail(
      `Pack candidate generation failed: ${snapshot.findings.map((finding) => finding.message).join("; ")}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.fail("Pack candidate generation did not finish.");
}

test("saves and lists a brief-only workspace without creating a candidate package", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-brief-test-root", fileSystem);
  const workspace = makeWorkspace([]);
  await store.saveBrief(workspace, {
    workspaceRevision: 0,
    candidateId: null,
    candidateRevision: null,
    candidateHash: null,
  });

  test("component Pack owner write persists Director recovery binding", async () => {
    const store = new PackStore("C:\\pack-director-binding-test", new MemoryFileSystem());
    const workspace = makeWorkspace([]);
    const creation = {
      schemaVersion: 1 as const,
      attemptId: "00000000-0000-4000-8000-000000000001",
      intakeId: "director-intake",
      confirmedRevision: 2,
      packKind: "components" as const,
      requestId: "00000000-0000-4000-8000-000000000002",
      lifetimeId: "00000000-0000-4000-8000-000000000003",
      workspaceId: workspace.workspaceId,
      packId: workspace.workspaceId,
    };
    await store.saveBrief(workspace, {
      workspaceRevision: 0,
      candidateId: null,
      candidateRevision: null,
      candidateHash: null,
    }, undefined, [], creation);
    const loaded = await store.loadWorkspace(workspace.workspaceId);
    assert.deepEqual(loaded?.directorCreation, creation);
  });

  fileSystem.readCounts.clear();
  fileSystem.workspaceReads = 0;
  const listed = await store.listWorkspaces();
  assert.equal(listed.length, 1);
  assert.equal(fileSystem.workspaceReads, 1);
  const listedDraft = listed.find((item) => item.kind === "draft");
  assert.ok(listedDraft);
  assert.equal(listedDraft.workspaceId, workspace.workspaceId);
  assert.equal(listedDraft.brief.request, workspace.brief.request);
  assert.equal(listedDraft.candidate, null);
  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(loaded?.snapshot.brief.request, workspace.brief.request);
  assert.equal(loaded?.draftPackage, null);
});

test("saves, lists, and reopens an incomplete Pack intake with its unsent draft", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-intake-test-root", fileSystem);
  const initial = createPackIntakeState("intake-store-test");
  const state = {
    ...initial,
    revision: 1,
    draft: "I will confirm the product and surfaces later.",
  };
  await store.savePackIntake(state, null);

  const listed = await store.listPackIntakes();
  assert.equal(listed.length, 1);
  assert.deepEqual(listed[0], state);
  assert.deepEqual(await store.loadPackIntake(state.intakeId), state);
  await assert.rejects(store.savePackIntake({
    ...state,
    revision: 2,
    draft: "Stale edit.",
  }, 0), /changed/i);
  assert.equal((await store.loadPackIntake(state.intakeId))?.draft, state.draft);
});

test("deletes an invalid draft by its listed workspace storage key", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-delete-invalid-test-root", fileSystem);
  const workspace = makeWorkspace([]);
  const directory = store.workspaceDirectory(workspace.workspaceId);
  await fileSystem.mkdir(directory);
  await fileSystem.writeFile(path.join(directory, "workspace.json"),
    Buffer.from(JSON.stringify({ invalid: true })), { flag: "wx" });
  const listed = await store.listWorkspaces();
  const invalid = listed.find((item) => item.kind === "invalid");
  assert.ok(invalid);
  assert.equal(invalid.workspaceId, path.basename(directory));
  assert.equal(await store.delete(invalid.workspaceId), true);
  await assert.rejects(fileSystem.lstat(directory), /Missing/u);
});

test("delete by storage hash waits for an in-flight reference write and fences later writes", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-delete-reference-race", fileSystem);
  const workspaceId = "workspace-reference-race";
  const referenceId = "reference-race";
  const originalWrite = fileSystem.writeFile.bind(fileSystem);
  let start!: () => void;
  let release!: () => void;
  const writeStarted = new Promise<void>((resolve) => { start = resolve; });
  const writeReleased = new Promise<void>((resolve) => { release = resolve; });
  fileSystem.writeFile = async (target, bytes, options) => {
    start();
    await writeReleased;
    await originalWrite(target, bytes, options);
  };

  const saving = store.saveReference(
    workspaceId,
    referenceId,
    "https://example.test/reference",
  );
  await writeStarted;
  const storageHash = sha256(Buffer.from(workspaceId, "utf8"));
  let deleteFinished = false;
  const deleting = store.delete(storageHash).then((result) => {
    deleteFinished = true;
    return result;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(deleteFinished, false);
  await assert.rejects(
    store.saveReference(workspaceId, "reference-late", "https://example.test/late"),
    /being deleted/u,
  );

  release();
  await saving;
  assert.equal(await deleting, true);
  assert.equal(await store.resolveReference(workspaceId, referenceId), null);
});

test("a missing Pack deletion releases its write fence", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-delete-missing-test-root", fileSystem);
  const workspaceId = "workspace-missing-delete";
  assert.equal(await store.delete(workspaceId), false);
  await store.saveReference(
    workspaceId,
    "reference-after-missing-delete",
    "https://example.test/reference",
  );
  assert.equal(
    await store.resolveReference(workspaceId, "reference-after-missing-delete"),
    "https://example.test/reference",
  );
});

test("loads hashless stored Pack intake choices as stale retry cards", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-intake-legacy-test-root", fileSystem);
  const initial = createPackIntakeState("intake-legacy-choice");
  const state: typeof initial = {
    ...initial,
    revision: 1,
    draft: "Keep this setup draft.",
    messages: [{
      messageId: "message-intake-legacy-choice",
      requestId: "request-intake-legacy-choice",
      role: "assistant",
      text: "Apply the older Pack proposal.",
      status: "complete",
      createdAt: "2026-11-24T12:00:00.000Z",
      choice: {
        choiceId: "choice-intake-legacy",
        requestId: "request-intake-legacy-choice",
        question: "Apply this proposal?",
        details: ["An older stored proposal."],
        contentHash: "f".repeat(64),
        options: [
          { optionId: "option-approve", label: "Approve", effect: "approve-change" },
          { optionId: "option-skip", label: "Skip", effect: "skip" },
        ],
        status: "pending",
        owner: { kind: "pack-intake", intakeId: initial.intakeId, revision: 1 },
      },
    }],
  };
  await store.savePackIntake(state, null);
  const directory = path.dirname(store.inventoryDirectory(state.intakeId, "intake"));
  const file = path.join(directory, "intake.json");
  const raw = structuredClone(state) as {
    messages: Array<{ choice?: { contentHash?: string } }>;
  };
  delete raw.messages[0]!.choice!.contentHash;
  await fileSystem.unlink(file);
  await fileSystem.writeFile(file, Buffer.from(JSON.stringify(raw)), { flag: "wx" });

  const listed = await store.listPackIntakes();
  const opened = await store.loadPackIntake(state.intakeId);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.messages[0]?.choice?.status, "stale");
  assert.match(listed[0]?.messages[0]?.choice?.staleReason ?? "", /Retry in Chat/u);
  assert.equal(opened?.messages[0]?.choice?.status, "stale");
  assert.ok(opened);
  assert.deepEqual(await store.savePackIntake(opened, opened.revision), opened);
  await assert.rejects(store.savePackIntake({
    ...opened,
    draft: "Edit without a revision increase.",
  }, opened.revision), /revision must increase/u);
  assert.deepEqual(await store.loadPackIntake(opened.intakeId), opened);
  assert.equal(resolvePackChoiceRequestSchemaV1.safeParse({
    choiceId: "choice-intake-legacy",
    optionId: "option-approve",
    owner: { kind: "pack-intake", intakeId: initial.intakeId, revision: 1 },
  }).success, false);
});

test("stores Pack Chat history separately for each saved workspace", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-chat-test-root", fileSystem);
  const first = makeWorkspace([]);
  const second = { ...makeWorkspace([]), workspaceId: "workspace-second" };
  for (const workspace of [first, second]) {
    await store.saveBrief(workspace, {
      workspaceRevision: workspace.revision,
      candidateId: null,
      candidateRevision: null,
      candidateHash: null,
    });
  }

  const firstChat = await store.loadChat(first.workspaceId);
  const secondChat = await store.loadChat(second.workspaceId);
  await store.saveChat({
    ...firstChat,
    revision: firstChat.revision + 1,
    draft: "A private Pack Chat draft.",
    messages: [{
      messageId: "message-chat-test",
      requestId: "request-chat-test",
      role: "user",
      text: "A private Pack Chat message.",
      status: "complete",
      createdAt: "2026-11-06T12:00:00.000Z",
    }],
  }, firstChat.revision);

  assert.equal((await store.loadChat(first.workspaceId)).draft, "A private Pack Chat draft.");
  assert.equal((await store.loadChat(second.workspaceId)).draft, secondChat.draft);
  await assert.rejects(store.saveChat({
    ...firstChat,
    revision: firstChat.revision + 1,
    draft: "Stale overwrite.",
  }, firstChat.revision), /changed/i);
  assert.equal((await store.loadChat(first.workspaceId)).draft, "A private Pack Chat draft.");
});

test("retries transient Pack Chat rename failures and fails non-transient errors immediately", async (t) => {
  await t.test("retries a transient EPERM rename failure", async () => {
    const fileSystem = new MemoryFileSystem();
    const store = new PackStore("C:\\pack-chat-retry-test-root", fileSystem);
    const workspace = makeWorkspace([]);
    await store.saveBrief(workspace, {
      workspaceRevision: workspace.revision,
      candidateId: null,
      candidateRevision: null,
      candidateHash: null,
    });
    const chat = await store.loadChat(workspace.workspaceId);
    fileSystem.renameFailures.set("chat.json", ["EPERM", "EBUSY"]);

    await store.saveChat({
      ...chat,
      revision: chat.revision + 1,
      draft: "Saved after Windows released the target file.",
    }, chat.revision);

    assert.equal(fileSystem.renameAttempts.get("chat.json"), 3);
    assert.equal(
      (await store.loadChat(workspace.workspaceId)).draft,
      "Saved after Windows released the target file.",
    );
  });

  await t.test("does not retry a non-transient rename failure", async () => {
    const fileSystem = new MemoryFileSystem();
    const store = new PackStore("C:\\pack-chat-error-test-root", fileSystem);
    const workspace = makeWorkspace([]);
    await store.saveBrief(workspace, {
      workspaceRevision: workspace.revision,
      candidateId: null,
      candidateRevision: null,
      candidateHash: null,
    });
    const chat = await store.loadChat(workspace.workspaceId);
    fileSystem.renameFailures.set("chat.json", ["EIO", "EPERM"]);

    await assert.rejects(store.saveChat({
      ...chat,
      revision: chat.revision + 1,
      draft: "This save must fail.",
    }, chat.revision), /EIO/u);

    assert.equal(fileSystem.renameAttempts.get("chat.json"), 1);
    assert.equal((await store.loadChat(workspace.workspaceId)).draft, chat.draft);
  });
});

test("loads hashless stored Pack Chat choices as stale retry cards", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-chat-legacy-test-root", fileSystem);
  const workspace = makeWorkspace([]);
  await store.saveBrief(workspace, {
    workspaceRevision: workspace.revision,
    candidateId: null,
    candidateRevision: null,
    candidateHash: null,
  });
  const state = createPackChatState(workspace.workspaceId);
  state.messages.push({
    messageId: "message-legacy-choice",
    requestId: "request-legacy-choice",
    role: "assistant",
    text: "Apply the older Pack proposal.",
    status: "complete",
    createdAt: "2026-11-24T12:00:00.000Z",
    choice: {
      choiceId: "choice-legacy",
      requestId: "request-legacy-choice",
      question: "Apply this proposal?",
      details: ["An older stored proposal."],
      contentHash: "f".repeat(64),
      options: [
        { optionId: "option-approve", label: "Approve", effect: "approve-change" },
        { optionId: "option-skip", label: "Skip", effect: "skip" },
      ],
      status: "pending",
      owner: { kind: "pack-workspace", binding: makeBinding(workspace) },
    },
  });
  const raw = structuredClone(state) as {
    messages: Array<{ choice?: { contentHash?: string } }>;
  };
  delete raw.messages[0]!.choice!.contentHash;
  const file = path.join(store.workspaceDirectory(workspace.workspaceId), "chat.json");
  await fileSystem.writeFile(file, Buffer.from(JSON.stringify(raw)), { flag: "wx" });

  const loaded = await store.loadChat(workspace.workspaceId);
  assert.equal(loaded.messages[0]?.choice?.status, "stale");
  assert.match(loaded.messages[0]?.choice?.staleReason ?? "", /Retry in Chat/u);
  assert.equal(resolvePackChoiceRequestSchemaV1.safeParse({
    choiceId: "choice-legacy",
    optionId: "option-approve",
    owner: { kind: "pack-workspace", binding: makeBinding(workspace) },
  }).success, false);
});

test("saves and restores selected evidence with a brief workspace", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-evidence-brief-test-root", fileSystem);
  const workspace = makeWorkspace();
  const content = makeEvidenceMap(workspace.selectedEvidence);
  const evidence = workspace.selectedEvidence.map((receipt) => ({
    receipt,
    ...content.get(receipt.evidenceId)!,
  }));
  await store.saveBrief(workspace, {
    workspaceRevision: workspace.revision,
    candidateId: null,
    candidateRevision: null,
    candidateHash: null,
  }, undefined, evidence);

  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(loaded);
  assert.deepEqual(loaded.snapshot.selectedEvidence, workspace.selectedEvidence);
  const restoredEvidence = loaded.evidence ?? [];
  assert.equal(restoredEvidence.length, 1);
  assert.equal(restoredEvidence[0]?.mimeType, "text/plain");
  assert.deepEqual(restoredEvidence[0]?.bytes, evidence[0]?.bytes);
  assert.deepEqual(restoredEvidence[0]?.licenseBytes, evidence[0]?.licenseBytes);
});

test("saves and reopens 512 local evidence records", async () => {
  const receipts = Array.from({ length: 512 }, (_, index) => ({
    ...makeReceipt(`evidence-large-${index}`),
    filePath: `references/evidence-large-${index}.txt`,
  }));
  const workspace = makeWorkspace(receipts);
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-evidence-large-test-root", fileSystem);
  const evidence = receipts.map((receipt) => ({
    receipt,
    bytes: new TextEncoder().encode("Selected evidence only."),
    mimeType: "text/plain",
  }));
  await store.saveBrief(workspace, {
    workspaceRevision: workspace.revision,
    candidateId: null,
    candidateRevision: null,
    candidateHash: null,
  }, undefined, evidence);

  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(loaded?.snapshot.selectedEvidence.length, 512);
  assert.equal(loaded?.evidence?.length, 512);
});

test("brief saves retain missing capture receipts and persist standalone rejection", async () => {
  const receipt = { ...makeReceipt("brief-missing"), representation: "screenshot" as const };
  const workspace = makeWorkspace([receipt]);
  const store = new PackStore("C:\\pack-missing-brief-root", new MemoryFileSystem());
  const evidence = new PackCreatorEvidenceStore();
  const model = { isModelAvailable: () => false, generatePackCandidate: async () => null };
  await store.saveBrief(workspace, {
    workspaceRevision: 0, candidateId: null, candidateRevision: null, candidateHash: null,
  });
  const reopened = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(reopened);
  assert.deepEqual(reopened.evidence, []);
  evidence.restoreReceipts(reopened.snapshot.selectedEvidence);
  const service = new PackCreatorService(reopened.snapshot, { model, store, evidenceReader: evidence },
    null, true, reopened.evidence);
  assert.throws(() => service.setDraftEvidenceReview(receipt.evidenceId, "reviewed", makeBinding(service.currentSnapshot())),
    /cannot take that review decision/u);
  const rejected = service.setDraftEvidenceReview(receipt.evidenceId, "rejected", makeBinding(service.currentSnapshot()));
  await service.saveBrief(makeBinding(rejected));
  const saved = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(saved?.snapshot.selectedEvidence[0]?.review, "rejected");
  assert.deepEqual(saved?.evidence, []);
  const reopenedService = new PackCreatorService(saved!.snapshot, { model, store, evidenceReader: evidence }, null, true);
  const withReference = await reopenedService.saveReference("replacement-reference", "https://example.test/new",
    makeBinding(reopenedService.currentSnapshot()));
  assert.ok(withReference.brief.sourceIds.includes("replacement-reference"));
  const afterReference = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(afterReference?.snapshot.selectedEvidence[0]?.review, "rejected");
  assert.deepEqual(afterReference?.evidence, []);
});

test("serializes a complete evidence subset for format 3 draft saves", () => {
  const store = new PackStore("C:\\pack-evidence-subset-test-root", new MemoryFileSystem());
  const workspace = makeWorkspace();
  const second = makeReceipt("evidence-second", "UNSELECTED SECRET");
  const receipts = [workspace.selectedEvidence[0]!, second];
  const content = makeEvidenceMap(receipts);
  const evidence = receipts.map((receipt) => ({ receipt, ...content.get(receipt.evidenceId)! }));
  const serialize = (store as unknown as {
    serializeEvidence: (
      values: typeof evidence,
      selected: typeof receipts,
      requireComplete?: boolean,
    ) => unknown[];
  }).serializeEvidence.bind(store);

  assert.equal(serialize([evidence[1]!], receipts, false).length, 1);
  assert.throws(() => serialize([evidence[1]!], receipts), /do not match the selected receipts/u);
  assert.throws(() => serialize([{
    ...evidence[1]!,
    receipt: { ...evidence[1]!.receipt, evidenceId: "not-selected" },
  }], receipts, false), /unselected receipt/u);
});

test("generates, builds, saves, and reloads a draft without claiming acceptance", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-source-build-test-root", fileSystem);
  const workspace = makeWorkspace();
  const evidence = makeEvidenceMap(workspace.selectedEvidence);
  const generatedCandidate = makeCandidate(workspace);
  generatedCandidate.components[0]!.stateSchema = {
    type: "object",
    properties: { enabled: { type: "boolean" }, selected: { type: "boolean" } },
    required: ["enabled", "selected"],
    additionalProperties: false,
  };
  generatedCandidate.components[0]!.initialState = { enabled: false, selected: false };
  generatedCandidate.components[0]!.supportedStates = [{
    stateId: "default",
    values: { enabled: false, selected: false },
  }];
  generatedCandidate.components[0]!.controls = [{
    controlId: "select-item",
    targetId: "overview-root",
    operation: "click",
    payloadSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    preconditions: [{ field: "enabled", equals: true }],
    assignments: [{ field: "selected", from: { kind: "literal", value: true } }],
    visibleResult: { description: "Selected state is visible.", stateFields: ["selected"] },
    semanticTags: [],
  }];
  const builder = new PackBuildService({
    resolveDirectory: "C:\\pack-source-build-test",
    loadEsbuild: async () => ({
      version: "0.28.2",
      async context(options: BuildOptions) {
        return {
          async rebuild() {
            const output = (name: string, contents: string) => ({
              path: path.join(options.outdir!, name),
              contents: new TextEncoder().encode(contents),
            });

            return {
              errors: [],
              warnings: [],
              outputFiles: [
                output("build/overview.js", "export default function Overview(){return null}"),
                output("build/overview.css", "main{display:block}"),
              ],
            } as unknown as BuildResult;
          },
          cancel() {},
          async dispose() {},
        };
      },
    }),
  });
  const service = new PackCreatorService(workspace, {
    model: {
      isModelAvailable: (modelId) => modelId === "model-live",
      async generatePackCandidate() { return generatedCandidate; },
    },
    evidenceReader: {
      async read(receipt) {
        const content = evidence.get(receipt.evidenceId);
        assert.ok(content, `Missing selected evidence ${receipt.evidenceId}.`);
        return content;
      },
    },
    store,
    consumerCheckAdapter: makePassingConsumerCheckAdapter(),
    builder,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const candidate = await waitFor(service);
  await service.saveDraft(makeBinding(candidate));

  const built = await service.build(makeBinding(candidate));
  assert.equal(built.build?.status, "succeeded");
  fileSystem.failNextWorkspaceRename = true;
  await assert.rejects(service.saveDraft(makeBinding(built)), /synthetic workspace replacement failure/i);
  const beforeRetry = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(beforeRetry?.snapshot.build, null);
  assert.equal(beforeRetry?.draftPackage?.manifest.build.status, "not-run");
  await service.saveDraft(makeBinding(built));

  const reloaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(reloaded?.snapshot.candidate?.contentHash, candidate.candidate?.contentHash);
  assert.equal(reloaded?.snapshot.build?.status, "succeeded");
  assert.equal(reloaded?.draftPackage?.manifest.build.status, "succeeded");
  assert.ok(reloaded?.draftPackage?.files.some((file) => file.path === "build/overview.js"));
  await service.saveDraft(makeBinding(built));
  const persisted = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(persisted?.draftPackage?.manifest.validation.some((record) => record.check === "rights"), false);
  assert.equal(persisted?.draftPackage?.files.some((file) => file.path.startsWith("rights/")), false);
  const reopenedService = new PackCreatorService(persisted!.snapshot, {
    model: {
      isModelAvailable: () => false,
      async generatePackCandidate() { throw new Error("Not used."); },
    },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
    builder,
  }, persisted!.draftPackage);
  await assert.rejects(
    store.saveDraft(
      { ...persisted!.snapshot, build: null },
      persisted!.draftPackage!,
      {
        workspaceRevision: persisted!.snapshot.revision,
        candidateId: persisted!.snapshot.candidate!.candidateId,
        candidateRevision: persisted!.snapshot.candidate!.revision,
        candidateHash: persisted!.snapshot.candidate!.contentHash,
      },
    ),
    /does not match its materialized package/i,
  );
  const checked = await reopenedService.validateCandidate(makeBinding(persisted!.snapshot));
  await reopenedService.saveDraft(makeBinding(checked));
  const checkedReloaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(checkedReloaded?.draftPackage?.manifest.status, "draft");
  assert.equal(checkedReloaded?.draftPackage?.manifest.validation.find((record) => record.check === "controls")?.status, "failing");
  assert.match(checkedReloaded?.draftPackage?.manifest.validation.find((record) => record.check === "controls")?.reason ?? "",
    /supported state that meets the preconditions/i);
  assert.ok(checkedReloaded?.draftPackage?.files.some((file) => file.path === "checks/fidelity.json"));
  assert.ok(checkedReloaded?.draftPackage?.files.some((file) => file.path === "checks/isolation.json"));
  const checkedService = new PackCreatorService(checkedReloaded!.snapshot, {
    model: {
      isModelAvailable: () => false,
      async generatePackCandidate() { throw new Error("Not used."); },
    },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
    builder,
  }, checkedReloaded!.draftPackage);
  const acceptance = checkedService.libraryAcceptanceData(makeBinding(checkedReloaded!.snapshot));
  assert.equal(acceptance.canAccept, false);
  assert.ok(acceptance.packageContentHash);
  assert.ok(acceptance.blockers.some((blocker) => blocker.includes("No product-capture fidelity runner is available")));
  assert.ok(acceptance.blockers.some((blocker) => blocker.includes("No native isolation acceptance runner is available")));

  const expected = {
    workspaceRevision: checkedReloaded!.snapshot.revision,
    candidateId: checkedReloaded!.snapshot.candidate!.candidateId,
    candidateRevision: checkedReloaded!.snapshot.candidate!.revision,
    candidateHash: checkedReloaded!.snapshot.candidate!.contentHash,
  };
  const forged = structuredClone(checkedReloaded!.draftPackage!);
  const forgedFidelity = forged.manifest.validation.find((record) => record.check === "fidelity")!;
  forgedFidelity.status = "passing";
  forgedFidelity.reason = null;
  forgedFidelity.fidelityThreshold = 0.9;
  forged.manifestYaml = stringifyPackManifestYaml(forged.manifest);
  await assert.rejects(
    store.saveDraft(checkedReloaded!.snapshot, forged, expected),
    /check report|validation artifact/i,
  );

  const missingReport = structuredClone(checkedReloaded!.draftPackage!);
  const missingFidelity = missingReport.manifest.validation.find((record) => record.check === "fidelity")!;
  missingFidelity.status = "passing";
  missingFidelity.reason = null;
  missingFidelity.fidelityThreshold = 0.9;
  missingReport.files = missingReport.files.filter((file) => file.path !== "checks/fidelity.json");
  missingReport.manifest.files = missingReport.manifest.files.filter((file) => file.path !== "checks/fidelity.json");
  missingFidelity.evidencePaths = missingReport.manifest.validation
    .find((record) => record.check === "build")!.evidencePaths;
  missingReport.manifestYaml = stringifyPackManifestYaml(missingReport.manifest);
  await assert.rejects(
    store.saveDraft(checkedReloaded!.snapshot, missingReport, expected),
    /current check report is required/i,
  );

  const staleReport = structuredClone(checkedReloaded!.draftPackage!);
  staleReport.manifest.validation.find((record) => record.check === "controls")!.inputHashes.source = "0".repeat(64);
  staleReport.manifestYaml = stringifyYaml(staleReport.manifest, { indent: 2, lineWidth: 0 });
  await assert.rejects(
    store.saveDraft(checkedReloaded!.snapshot, staleReport, expected),
    /stale source validation/i,
  );

  const storedCandidate = built.candidate!;
  const workspaceDirectory = path.join(
    "C:\\pack-source-build-test-root",
    "pack-workspaces",
    sha256(new TextEncoder().encode(workspace.workspaceId)),
  );
  const versionedName = `candidate-${sha256(new TextEncoder().encode(
    `${built.revision}\0${storedCandidate.candidateId}\0${storedCandidate.revision}\0${storedCandidate.contentHash}`,
  ))}.json`;
  const legacyName = `candidate-${sha256(new TextEncoder().encode(
    `${storedCandidate.candidateId}\0${storedCandidate.revision}\0${storedCandidate.contentHash}`,
  ))}.json`;
  await fileSystem.rename(
    path.join(workspaceDirectory, versionedName),
    path.join(workspaceDirectory, legacyName),
  );
  const legacyReloaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(legacyReloaded?.snapshot.build?.status, "succeeded");
  assert.ok(legacyReloaded?.draftPackage?.files.some((file) => file.path === "build/overview.js"));
});

test("round-trips Component Pack design values and reusable inventory", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-component-design-test-root", fileSystem);
  const workspace = makeWorkspace();
  const evidence = makeEvidenceMap(workspace.selectedEvidence);
  const candidate = makeCandidate(workspace);
  candidate.files.push(
    {
      path: "DESIGN.md",
      role: "design",
      content: "# Design System: Product Main\n\n## Components\n\n- Overview\n\n## Page and form patterns\n\n- Resource overview",
    },
    {
      path: "design/values.json",
      role: "design",
      content: JSON.stringify({ colors: { accent: "#0078d4" } }),
    },
    {
      path: "design/components.json",
      role: "design",
      content: JSON.stringify({ components: [{ componentId: "overview" }] }),
    },
    {
      path: "design/patterns.json",
      role: "design",
      content: JSON.stringify({
        schemaVersion: 1,
        patterns: [{
          patternId: "resource-overview",
          name: "Resource overview",
          type: "detail-overview",
          evidence: [{
            sourceUrl: "https://example.test/resource",
            evidenceId: "evidence-primary",
            profileId: "desktop-light",
            stateId: "default",
          }],
          layouts: [{
            profileId: "desktop-light",
            stateId: "default",
            breakpoint: { minWidth: 1024, maxWidth: 1280 },
            regions: [{
              regionId: "content",
              role: "content",
              parentRegionId: null,
              order: 0,
              bounds: { x: 0, y: 0, width: 1280, height: 800 },
              columns: 1,
              alignment: "stretch",
              density: "comfortable",
              scroll: "vertical",
              sticky: false,
              spacingTokenIds: ["spacing-gap"],
              componentPlacementIds: ["overview-placement"],
            }],
            placements: [{
              placementId: "overview-placement",
              componentId: "overview",
              regionId: "content",
              variantId: null,
              stateId: "default",
              order: 0,
              bounds: { x: 16, y: 16, width: 1248, height: 768 },
            }],
            form: null,
          }],
          componentIds: ["overview"],
          tokenIds: ["spacing-gap"],
        }],
      }),
    },
  );
  candidate.components[0]!.dependencies.tokens = ["design/spacing-gap.json"];
  candidate.files.push({
    path: "design/spacing-gap.json",
    role: "tokens",
    content: JSON.stringify({ tokenId: "spacing-gap", value: "12px" }),
  });
  const service = new PackCreatorService(workspace, {
    model: {
      isModelAvailable: () => true,
      async generatePackCandidate() { return candidate; },
    },
    evidenceReader: {
      async read(receipt) {
        const content = evidence.get(receipt.evidenceId);
        assert.ok(content);
        return content;
      },
    },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service);
  await service.saveDraft(makeBinding(generated));
  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(loaded);
  assert.deepEqual(
    loaded.snapshot.candidate?.output.files.filter((file) =>
      ["DESIGN.md", "design/values.json", "design/components.json", "design/patterns.json"].includes(file.path))
      .map((file) => file.path),
    ["DESIGN.md", "design/values.json", "design/components.json", "design/patterns.json"],
  );
  const patterns = JSON.parse(
    loaded.snapshot.candidate!.output.files.find((file) => file.path === "design/patterns.json")!.content,
  );
  assert.equal(patterns.patterns[0].layouts[0].regions[0].componentPlacementIds[0],
    "overview-placement");
});

test("stores a matched Component Pack screenshot comparison as fidelity evidence", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l2eWgQAAAABJRU5ErkJggg==",
    "base64",
  );
  const receipt = {
    ...makeReceipt(),
    representation: "screenshot" as const,
    filePath: "references/evidence-primary.png",
    byteCount: png.byteLength,
    sha256: sha256(png),
    captureGeometry: { cssWidth: 1280, cssHeight: 800, pixelRatio: 1, crop: { x: 0, y: 0, width: 1, height: 1 } },
    renderProfile: {
      profileId: "desktop-light",
      width: 1280,
      height: 800,
      dpr: 1,
      uiScale: 100 as const,
      theme: "light" as const,
    },
    locator: { kind: "public-url" as const, value: "https://example.test/resource" },
    provenance: {
      kind: "public-web" as const,
      workspaceId: "workspace-main",
      workspaceRevision: 0,
      workspaceGeneration: 1,
      browserId: "e6312725-7228-4a2d-bcb9-8485808d8432",
      browserOwnerGeneration: 1,
      navigationGeneration: 1,
      captureContext: {
        referenceId: "source-main",
        surfaceId: "overview",
        profileId: "desktop-light",
        stateDescription: "Default overview",
      },
      url: "https://example.test/resource",
    },
  };
  const workspace = makeWorkspace([receipt]);
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-component-fidelity-test-root", fileSystem);
  const candidate = makeCandidate(workspace);
  const service = new PackCreatorService(workspace, {
    model: {
      isModelAvailable: () => true,
      async generatePackCandidate() { return candidate; },
    },
    evidenceReader: {
      async read() {
        return {
          bytes: new Uint8Array(png),
          mimeType: "image/png",
          licenseBytes: new TextEncoder().encode("Fixture license text."),
        };
      },
    },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service);
  await service.saveDraft(makeBinding(generated));
  const compared = await service.recordFidelityComparison(makeBinding(generated), {
    evidenceId: receipt.evidenceId,
    componentId: "overview",
    profileId: "desktop-light",
    stateId: "default",
    previewPng: new Uint8Array(png),
    comparison: {
      status: "matched",
      threshold: 0.05,
      colorThreshold: 0.1,
      width: 1,
      height: 1,
      comparedPixels: 1,
      differingPixels: 0,
      differingPixelRatio: 0,
      maskedPixels: 0,
      maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 },
      gap: null,
      overlayPng: null,
    },
  });
  await service.saveDraft(makeBinding(compared));
  const confirmed = await service.recordFidelityComparison(makeBinding(compared), {
    evidenceId: receipt.evidenceId,
    componentId: "overview",
    profileId: "desktop-light",
    stateId: "default",
    previewPng: new Uint8Array(png),
    comparison: {
      status: "matched",
      threshold: 0.05,
      colorThreshold: 0.1,
      width: 1,
      height: 1,
      comparedPixels: 1,
      differingPixels: 0,
      differingPixelRatio: 0,
      maskedPixels: 0,
      maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 },
      gap: null,
      overlayPng: null,
    },
  });
  await service.saveDraft(makeBinding(confirmed));
  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(loaded?.snapshot.fidelity?.[0]?.status, "matched");
  const firstPaths = loaded!.snapshot.fidelity![0]!.evidencePaths;
  assert.ok(firstPaths.some((file) => file.endsWith("-comparison.json")));
  assert.ok(firstPaths.includes("checks/fidelity.json"));
  assert.ok(firstPaths.every((file) => loaded!.draftPackage!.manifest.files.some((item) => item.path === file)));
  assert.equal(
    loaded?.draftPackage?.manifest.validation.find((item) => item.check === "fidelity")?.status,
    "passing",
  );
  assert.ok(loaded?.draftPackage?.files.some((file) => file.path === "checks/fidelity.json"));
  const textFailed = await service.recordFidelityComparison(makeBinding(confirmed), {
    evidenceId: receipt.evidenceId,
    componentId: "overview",
    profileId: "desktop-light",
    stateId: "default",
    previewPng: new Uint8Array(png),
    comparison: {
      status: "differences-found",
      threshold: 0.05,
      colorThreshold: 0.1,
      width: 1,
      height: 1,
      comparedPixels: 1,
      differingPixels: 0,
      differingPixelRatio: 0,
      maskedPixels: 0,
      maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 },
      gap: "The text check found 1 difference: $capture.text.0 at 1,2 is missing in the preview.",
      textDifferences: [{ text: "$capture.text.0", property: "missing", source: "1,2", preview: null }],
      overlayPng: null,
    },
  });
  await service.saveDraft(makeBinding(textFailed));
  const failedPackage = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(failedPackage?.snapshot.fidelity?.[0]?.status,
    "differences-found", "a text-check failure within the pixel limit is saved");
  const failedPaths = failedPackage!.snapshot.fidelity![0]!.evidencePaths;
  assert.ok(failedPaths.some((file) => file.endsWith("-comparison.json") && !firstPaths.includes(file)));
  assert.ok(firstPaths.filter((file) => file !== "checks/fidelity.json")
    .every((file) => !failedPackage!.draftPackage!.files.some((item) => item.path === file)));
  const failedDiagnostics = new TextDecoder().decode(
    failedPackage!.draftPackage!.files.find((file) => file.path === "checks/fidelity.json")!.bytes,
  );
  assert.match(failedDiagnostics, /\$capture\.text\.0/u);
  assert.doesNotMatch(failedDiagnostics, /Name/u);
  const position = await service.recordFidelityComparison(makeBinding(textFailed), {
    evidenceId: receipt.evidenceId,
    componentId: "overview",
    profileId: "desktop-light",
    stateId: "default",
    previewPng: new Uint8Array(png),
    comparison: {
      status: "differences-found", threshold: 0.05, colorThreshold: 0.1, width: 1, height: 1,
      comparedPixels: 100, differingPixels: 2, differingPixelRatio: 0.02, maskedPixels: 0,
      maskedPixelRatio: 0, dimensionDelta: { width: 0, height: 0 }, gap: null, overlayPng: null,
      textDifferences: [{ text: "$capture.text.0", property: "position", source: "1,2", preview: "6,2" }],
    },
  });
  await service.saveDraft(makeBinding(position));
  assert.equal((await store.loadWorkspace(workspace.workspaceId))?.snapshot.fidelity?.[0]?.status,
    "differences-found", "a strict position failure within the pixel limit is saved");
  const pixelFailed = await service.recordFidelityComparison(makeBinding(position), {
    evidenceId: receipt.evidenceId,
    componentId: "overview",
    profileId: "desktop-light",
    stateId: "default",
    previewPng: new Uint8Array(png),
    comparison: {
      status: "differences-found", threshold: 0.05, colorThreshold: 0.1, width: 200, height: 50,
      comparedPixels: 10000, differingPixels: 700, differingPixelRatio: 0.07, maskedPixels: 0,
      maskedPixelRatio: 0, dimensionDelta: { width: 0, height: 0 },
      gap: "The source and isolated preview differ beyond the 5% pixel limit.",
      textDifferences: [],
      hotspots: [
        { x: 16, y: 0, width: 48, height: 16, differingPixels: 400 },
        { x: 96, y: 32, width: 16, height: 16, differingPixels: 180 },
        { x: 160, y: 0, width: 32, height: 16, differingPixels: 120 },
        { x: 0, y: 32, width: 16, height: 16, differingPixels: 50 },
      ],
      overlayPng: null,
    },
  });
  await service.saveDraft(makeBinding(pixelFailed));
  const pixelSaved = await store.loadWorkspace(workspace.workspaceId);
  const pixelResult = pixelSaved?.snapshot.fidelity?.[0];
  assert.equal(pixelResult?.status, "differences-found");
  assert.deepEqual(pixelResult?.textDifferences, [], "pixel failures retain the required text result array");
  assert.match(pixelResult?.reason ?? "", /700 of 10000 counted pixels differ \(7%, threshold 5%\)/u);
  assert.match(pixelResult?.reason ?? "",
    /x=16, y=0, width=48, height=16, differingPixels=400/u);
  assert.ok(!pixelResult?.reason?.includes("x=0, y=32"), "only the three largest locations are saved");
  assert.equal(pixelResult?.reason?.match(/The source and isolated preview differ beyond/gu)?.length ?? 0, 0);
  assert.equal(pixelSaved?.draftPackage?.manifest.validation.find((item) => item.check === "fidelity")?.reason,
    pixelResult?.reason);
  const pixelReopened = new PackCreatorService(pixelSaved!.snapshot, {
    model: { isModelAvailable: () => true, generatePackCandidate: async () => candidate },
    evidenceReader: { async read() { return { bytes: new Uint8Array(png), mimeType: "image/png" }; } },
    store,
  }, pixelSaved!.draftPackage).currentSnapshot();
  assert.equal(pixelReopened.fidelity?.[0]?.reason, pixelResult?.reason);
  const { componentFidelityReason, componentFidelitySafeDiagnostic } =
    await import("../src/shared/pack-component-coverage.js");
  assert.equal(componentFidelityReason(pixelReopened.fidelity![0]!, pixelReopened.fidelity![0]!.reason),
    pixelResult?.reason);
  assert.deepEqual(componentFidelitySafeDiagnostic(pixelReopened.fidelity![0]!)?.hotspots, [
    { x: 16, y: 0, width: 48, height: 16, differingPixels: 400 },
    { x: 96, y: 32, width: 16, height: 16, differingPixels: 180 },
    { x: 160, y: 0, width: 32, height: 16, differingPixels: 120 },
  ]);
  const { openFidelityCases } = await import("../src/main/pack-creator-workspace.js");
  assert.deepEqual(openFidelityCases(pixelReopened).componentCases, []);

  const textOnly = {
    status: "matched" as const, threshold: 0.05, colorThreshold: 0.1, width: 1, height: 1,
    comparedPixels: 0, differingPixels: 0, differingPixelRatio: null, maskedPixels: 0, maskedPixelRatio: 0,
    unmaskedShare: 1, countedShare: 0, textExcludedPixels: 1, textCoversUnmaskedPixels: true,
    dimensionDelta: { width: 0, height: 0 }, textDifferences: [], gap: null, overlayPng: null,
  };
  const recordText = (comparison: ComponentScreenshotComparison, binding = makeBinding(service.currentSnapshot())) =>
    service.recordFidelityComparison(binding, {
      evidenceId: receipt.evidenceId, componentId: "overview", profileId: "desktop-light", stateId: "default",
      previewPng: new Uint8Array(png), comparison,
    });
  const textMatched = await recordText(textOnly);
  assert.equal(textMatched.fidelity?.[0]?.status, "matched");
  assert.equal(textMatched.fidelity?.[0]?.differingPixelRatio, null);
  assert.equal(textMatched.fidelity?.[0]?.textCoversUnmaskedPixels, true);
  await service.saveDraft(makeBinding(textMatched));
  const reloaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(reloaded?.snapshot.fidelity?.[0]?.status, "matched");
  assert.equal(reloaded?.snapshot.fidelity?.[0]?.textCoversUnmaskedPixels, true);
  const textPath = reloaded!.snapshot.fidelity![0]!.evidencePaths.find((file) => file.endsWith("-comparison.json"))!;
  const textArtifact = reloaded!.draftPackage!.files.find((file) => file.path === textPath)!;
  assert.equal(JSON.parse(new TextDecoder().decode(textArtifact.bytes)).textCoversUnmaskedPixels, true);
  const reopened = new PackCreatorService(reloaded!.snapshot, {
    model: { isModelAvailable: () => true, generatePackCandidate: async () => candidate },
    evidenceReader: { async read() { return { bytes: new Uint8Array(png), mimeType: "image/png" }; } },
    store,
  }, reloaded!.draftPackage);
  const checked = await reopened.validateCandidate(makeBinding(reopened.currentSnapshot()));
  assert.equal(checked.fidelity?.[0]?.status, "matched");
  const relaxed = reopened.setStrictVisual(makeBinding(checked), false);
  assert.equal(relaxed.fidelity?.[0]?.status, "matched");
  const strict = reopened.setStrictVisual(makeBinding(relaxed), true);
  assert.equal(strict.fidelity?.[0]?.status, "matched");
  const missing = await recordText({ ...textOnly, textCoversUnmaskedPixels: false }, makeBinding(textMatched));
  assert.equal(missing.fidelity?.[0]?.status, "evidence-missing");
  assert.match(missing.fidelity?.[0]?.reason ?? "", /current comparison/u);
  assert.equal(missing.fidelity?.[0]?.differingPixelRatio, null);
  const knownDifference = await recordText({
    ...textOnly, status: "differences-found", textCoversUnmaskedPixels: false,
    textDifferences: [{ text: "$capture.text.0", property: "missing", source: "0,0", preview: null }],
  }, makeBinding(missing));
  assert.equal(knownDifference.fidelity?.[0]?.status, "differences-found");
  const knownRelaxed = service.setStrictVisual(makeBinding(knownDifference), false);
  assert.equal(knownRelaxed.fidelity?.[0]?.status, "differences-found");
  const knownStrict = service.setStrictVisual(makeBinding(knownRelaxed), true);
  assert.equal(knownStrict.fidelity?.[0]?.status, "differences-found");

  await service.saveDraft(makeBinding(knownStrict));
  const files = (fileSystem as unknown as { files: Map<string, Buffer> }).files;
  const workspacePath = [...files.keys()].find((file) => path.basename(file) === "workspace.json")!;
  const storedWorkspace = JSON.parse(files.get(workspacePath)!.toString("utf8"));
  storedWorkspace.snapshot.fidelity[0].textDifferences = [{
    text: "Private row", property: "missing", source: "0,0", preview: null,
  }];
  storedWorkspace.snapshot.fidelity[0].reason = 'The text check found "Private row".';
  files.set(workspacePath, Buffer.from(JSON.stringify(storedWorkspace), "utf8"));
  const reopenedLegacy = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(reopenedLegacy?.snapshot.fidelity?.[0]?.status, "evidence-missing");
  assert.equal(reopenedLegacy?.snapshot.fidelity?.[0]?.textDifferences, undefined);
  assert.deepEqual(reopenedLegacy?.snapshot.fidelity?.[0]?.evidencePaths, []);
  assert.doesNotMatch(JSON.stringify(reopenedLegacy?.snapshot), /Private row/u);
  assert.doesNotMatch(JSON.stringify(reopenedLegacy?.draftPackage?.files.map((file) =>
    new TextDecoder().decode(file.bytes))), /Private row/u);
  assert.equal(reopenedLegacy?.draftPackage?.files.some((file) => file.path === "checks/fidelity.json"), false);
  assert.equal(reopenedLegacy?.draftPackage?.manifest.validation.find((item) =>
    item.check === "fidelity")?.status, "blocked");
});

test("repeated fidelity cases retain all 15 paths through validation, save, and reopen", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l2eWgQAAAABJRU5ErkJggg==",
    "base64",
  );
  const profile = makeWorkspace().brief.requestedCompatibility.renderProfiles[0]!;
  const receipt = {
    ...makeReceipt(),
    representation: "screenshot" as const,
    filePath: "references/evidence-primary.png",
    byteCount: png.byteLength,
    sha256: sha256(png),
    renderProfile: profile,
    captureGeometry: { cssWidth: 1280, cssHeight: 800, pixelRatio: 1, crop: { x: 0, y: 0, width: 1, height: 1 } },
    provenance: {
      kind: "public-web" as const, workspaceId: "workspace-main", workspaceRevision: 0,
      workspaceGeneration: 1, browserId: "e6312725-7228-4a2d-bcb9-8485808d8432",
      browserOwnerGeneration: 1, navigationGeneration: 1,
      captureContext: {
        referenceId: "source-main", surfaceId: "overview", profileId: profile.profileId,
        stateDescription: "Overview",
      },
      url: "https://example.test/resource",
    },
  };
  const states = ["default", ...Array.from({ length: 14 }, (_, index) => `state-${index + 1}`)];
  const receipts = states.map((stateId) => stateId === "default" ? receipt : {
    ...receipt, evidenceId: `evidence-${stateId}`, filePath: `references/evidence-${stateId}.png`,
    provenance: { ...receipt.provenance, captureContext: { ...receipt.provenance.captureContext, stateId } },
  });
  const workspace = makeWorkspace(receipts);
  const candidate = makeCandidate(workspace);
  candidate.selectedEvidenceIds = receipts.map(({ evidenceId }) => evidenceId);
  candidate.components[0]!.evidenceIds = candidate.selectedEvidenceIds;
  candidate.components[0]!.supportedStates = states.map((stateId) => ({ stateId, values: {} }));
  const store = new PackStore("C:\\pack-repeated-fidelity-test-root", new MemoryFileSystem());
  const dependencies = {
    model: { isModelAvailable: () => true, generatePackCandidate: async () => candidate },
    evidenceReader: { async read() { return { bytes: new Uint8Array(png), mimeType: "image/png" }; } },
    store,
    builder: new PackBuildService({
      resolveDirectory: process.cwd(),
      loadEsbuild: async () => import("esbuild"),
    }),
  };
  const service = new PackCreatorService(workspace, dependencies);
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace, receipts) });
  let snapshot = await waitFor(service);
  const comparison = {
    status: "matched" as const, threshold: 0.05, colorThreshold: 0.1, width: 1, height: 1,
    comparedPixels: 1, differingPixels: 0, differingPixelRatio: 0, maskedPixels: 0,
    maskedPixelRatio: 0, dimensionDelta: { width: 0, height: 0 }, gap: null, overlayPng: null,
  };
  const record = (stateId: string) => service.recordFidelityComparison(makeBinding(snapshot), {
    evidenceId: receipts[states.indexOf(stateId)]!.evidenceId, componentId: "overview", profileId: profile.profileId, stateId,
    previewPng: new Uint8Array(png), comparison,
  });
  for (const state of states) snapshot = await record(state);
  const first = new Map(snapshot.fidelity!.map((item) => [item.stateId, item.evidencePaths]));
  for (const state of states) snapshot = await record(state);
  assert.deepEqual(new Map(snapshot.fidelity!.map((item) => [item.stateId, item.evidencePaths])), first);
  assert.equal(new Set(snapshot.fidelity!.flatMap((item) => item.evidencePaths)).size, 16);
  assert.ok(snapshot.fidelity!.every((item) => item.evidencePaths.some((file) => file.endsWith("-comparison.json"))));
  snapshot = await service.validateCandidate(makeBinding(snapshot));
  await service.saveDraft(makeBinding(snapshot));
  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(loaded?.draftPackage);
  assert.equal(loaded.draftPackage.manifest.validation.find((item) => item.check === "fidelity")?.status, "passing");
  assert.equal(loaded.draftPackage.manifest.validation.find((item) => item.check === "fidelity")?.evidencePaths.length, 16);
  assert.deepEqual(new Map(loaded.snapshot.fidelity!.map((item) => [item.stateId, item.evidencePaths])), first);
  const reopened = new PackCreatorService(loaded.snapshot, dependencies, loaded.draftPackage);
  const checked = await reopened.validateCandidate(makeBinding(reopened.currentSnapshot()));
  assert.equal(checked.fidelity?.length, 15);
  assert.deepEqual(new Map(checked.fidelity!.map((item) => [item.stateId, item.evidencePaths])), first);
  await reopened.saveDraft(makeBinding(checked));
  const legacy = new PackCreatorService({
    ...loaded.snapshot,
    fidelity: loaded.snapshot.fidelity!.map((item) => ({ ...item, evidencePaths: ["checks/fidelity.json"] })),
  }, dependencies, loaded.draftPackage);
  const recovered = await legacy.validateCandidate(makeBinding(legacy.currentSnapshot()));
  assert.deepEqual(new Map(recovered.fidelity!.map((item) => [item.stateId, item.evidencePaths])), first);

  const artifact = first.get("default")!.find((file) => file.endsWith("-comparison.json"))!;
  let changed = await reopened.recordFidelityComparison(makeBinding(checked), {
    evidenceId: receipt.evidenceId, componentId: "overview", profileId: profile.profileId, stateId: "default",
    previewPng: new Uint8Array(png),
    comparison: { ...comparison, differingPixelRatio: 0.01 },
  });
  const changedPath = changed.fidelity!.find((item) => item.stateId === "default")!.evidencePaths
    .find((file) => file.endsWith("-comparison.json"))!;
  assert.notEqual(changedPath, artifact);
  await reopened.saveDraft(makeBinding(changed));
  const savedChange = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(savedChange?.draftPackage);
  assert.ok(!savedChange.draftPackage.files.some((file) => file.path === artifact));
  assert.ok(savedChange.draftPackage.files.some((file) => file.path === changedPath));
  assert.ok([...first.values()].flat().filter((file) => file !== artifact && file !== "checks/fidelity.json")
    .every((file) => savedChange.draftPackage!.files.some((item) => item.path === file)));
  const missing = structuredClone(savedChange.draftPackage);
  missing.files = missing.files.filter((file) => file.path !== changedPath);
  const broken = new PackCreatorService(savedChange.snapshot, dependencies, missing);
  await assert.rejects(broken.validateCandidate(makeBinding(broken.currentSnapshot())), /missing|changed|inventory/u);
  const blocked = structuredClone(missing);
  const blockedRecord = blocked.manifest.validation.find((item) => item.check === "fidelity")!;
  blockedRecord.status = "blocked";
  blockedRecord.reason = "A current comparison is required.";
  const blockedService = new PackCreatorService(savedChange.snapshot, dependencies, blocked);
  await assert.rejects(blockedService.validateCandidate(makeBinding(blockedService.currentSnapshot())),
    /missing or changed/u);
  changed = await reopened.build(makeBinding(changed));
  assert.equal(changed.build?.status, "succeeded", JSON.stringify(changed.build?.diagnostics));
  assert.ok(changed.fidelity?.find((item) => item.stateId === "default")?.evidencePaths.includes(changedPath));
  await reopened.saveDraft(makeBinding(changed));
  const builtSaved = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(builtSaved?.draftPackage);
  assert.ok(builtSaved.draftPackage.files.some((file) => file.path === changedPath));
  assert.equal(builtSaved.draftPackage.files.filter((file) => file.path === changedPath).length, 1);

  const unrelated = reopened.replaceCandidate({
    ...changed.candidate!.output,
    files: [...changed.candidate!.output.files, { path: "notes/reuse.md", role: "design", content: "Unrelated note." }],
  }, makeBinding(changed));
  assert.equal(unrelated.fidelity?.length, 15);
  await reopened.saveDraft(makeBinding(unrelated));
  const unrelatedSaved = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(unrelatedSaved?.draftPackage?.files.some((file) => file.path === changedPath));
  const edited = reopened.replaceCandidate({
    ...unrelated.candidate!.output,
    files: unrelated.candidate!.output.files.map((file) =>
      file.path === "src/Overview.tsx" ? { ...file, content: "export default () => <main>Changed</main>;" } : file),
  }, makeBinding(unrelated));
  assert.deepEqual(edited.fidelity, []);
  await reopened.saveDraft(makeBinding(edited));
  const editedSaved = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(editedSaved?.draftPackage);
  assert.ok(!editedSaved.draftPackage.files.some((file) => file.path === changedPath));
  const withoutCases = await reopened.validateCandidate(makeBinding(edited));
  assert.equal(withoutCases.fidelity?.length, 0);
});

test("switching a component screenshot prunes the previous comparison and keeps the replacement", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l2eWgQAAAABJRU5ErkJggg==",
    "base64",
  );
  const profile = makeWorkspace().brief.requestedCompatibility.renderProfiles[0]!;
  const receipts = ["evidence-primary", "evidence-second"].map((id, index) => ({
    ...makeReceipt(id),
    representation: "screenshot" as const,
    filePath: `references/${id}.png`,
    byteCount: png.byteLength + index,
    sha256: sha256(Buffer.concat([png, Buffer.alloc(index)])),
    renderProfile: profile,
    captureGeometry: { cssWidth: 1280, cssHeight: 800, pixelRatio: 1, crop: { x: 0, y: 0, width: 1, height: 1 } },
    provenance: {
      kind: "public-web" as const, workspaceId: "workspace-main", workspaceRevision: 0,
      workspaceGeneration: 1, browserId: "e6312725-7228-4a2d-bcb9-8485808d8432",
      browserOwnerGeneration: 1, navigationGeneration: 1,
      captureContext: {
        referenceId: "source-main", surfaceId: "overview", profileId: profile.profileId,
        stateDescription: "Overview",
      },
      url: "https://example.test/resource",
    },
  }));
  const workspace = makeWorkspace(receipts);
  const candidate = makeCandidate(workspace);
  candidate.selectedEvidenceIds = receipts.map((item) => item.evidenceId);
  candidate.components[0]!.evidenceIds = [...candidate.selectedEvidenceIds];
  const store = new PackStore("C:\\pack-switched-fidelity-test-root", new MemoryFileSystem());
  const service = new PackCreatorService(workspace, {
    model: { isModelAvailable: () => true, generatePackCandidate: async () => candidate },
    evidenceReader: { async read(receipt) {
      return { bytes: Buffer.concat([png, Buffer.alloc(receipt.evidenceId === "evidence-second" ? 1 : 0)]), mimeType: "image/png" };
    } },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace, receipts) });
  let snapshot = await waitFor(service);
  const comparison = {
    status: "matched" as const, threshold: 0.05, colorThreshold: 0.1, width: 1, height: 1,
    comparedPixels: 1, differingPixels: 0, differingPixelRatio: 0, maskedPixels: 0,
    maskedPixelRatio: 0, dimensionDelta: { width: 0, height: 0 }, gap: null, overlayPng: null,
  };
  const record = (evidenceId: string) => service.recordFidelityComparison(makeBinding(snapshot), {
    evidenceId, componentId: "overview", profileId: profile.profileId, stateId: "default",
    previewPng: new Uint8Array(png), comparison,
  });
  snapshot = await record("evidence-primary");
  const first = snapshot.fidelity![0]!.evidencePaths.find((item) => item.endsWith("-comparison.json"))!;
  snapshot = await record("evidence-second");
  const second = snapshot.fidelity![0]!.evidencePaths.find((item) => item.endsWith("-comparison.json"))!;
  assert.notEqual(second, first);
  snapshot = await record("evidence-second");
  assert.deepEqual(snapshot.fidelity![0]!.evidencePaths, [second, "checks/fidelity.json"]);
  await service.saveDraft(makeBinding(snapshot));
  const saved = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(!saved?.draftPackage?.files.some((file) => file.path === first));
  assert.ok(saved?.draftPackage?.files.some((file) => file.path === second));
  assert.equal(saved?.draftPackage?.manifest.validation.find((item) => item.check === "fidelity")?.evidencePaths.length, 2);
  const validated = await service.validateCandidate(makeBinding(snapshot));
  assert.equal(validated.fidelity?.[0]?.evidenceId, "evidence-second");
});

test("reopening a saved screenshot capture restores its source receipt and packaged bytes", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l2eWgQAAAABJRU5ErkJggg==",
    "base64",
  );
  const receipt = {
    ...makeReceipt(),
    representation: "screenshot" as const,
    filePath: "references/evidence-primary.png",
    byteCount: png.byteLength,
    sha256: sha256(png),
    renderProfile: {
      profileId: "desktop-light",
      width: 1280,
      height: 800,
      dpr: 1,
      uiScale: 100 as const,
      theme: "light" as const,
    },
    provenance: {
      kind: "public-web" as const,
      workspaceId: "workspace-main",
      workspaceRevision: 0,
      workspaceGeneration: 1,
      browserId: "b8b3b9ef-8ea8-45b5-ac03-d2a6b83eab94",
      browserOwnerGeneration: 1,
      navigationGeneration: 1,
      captureContext: {
        referenceId: "source-main",
        surfaceId: "overview",
        profileId: "desktop-light",
        stateDescription: "Default overview",
      },
      url: "https://example.test/resource",
    },
    autoMask: { version: 1 as const, status: "masked" as const, reason: null, framesChecked: 1, masks: [] },
    captureGeometry: {
      cssWidth: 1280,
      cssHeight: 800,
      pixelRatio: 1,
      crop: null,
    },
  };
  const workspace = makeWorkspace([receipt]);
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-evidence-reopen-test-root", fileSystem);
  const service = new PackCreatorService(workspace, {
    model: {
      isModelAvailable: () => true,
      async generatePackCandidate() { return makeCandidate(workspace); },
    },
    evidenceReader: {
      async read() { return { bytes: new Uint8Array(png), mimeType: "image/png" }; },
    },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service);
  await service.saveDraft(makeBinding(generated));

  const reopened = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(reopened?.draftPackage);
  const packaged = reopened.draftPackage.manifest.references[0]!;
  assert.equal("filePath" in packaged, false);
  assert.equal(packaged.sha256, receipt.sha256);

  const evidence = new PackCreatorEvidenceStore();
  evidence.restoreDraft(reopened.draftPackage, reopened.snapshot.selectedEvidence);
  evidence.restoreEvidence(reopened.evidence ?? []);
  const restored = await evidence.read(receipt);
  assert.deepEqual(restored.bytes, new Uint8Array(png));
  assert.deepEqual(evidence.reviewItems([receipt.evidenceId])[0]?.receipt, receipt);
});

test("rejects missing grouped and standalone captures, persists detachment, and links only replacement evidence", async () => {
  const screenshot = (id: string, groupId?: string): PackEvidenceReceiptV1 => ({
    ...makeReceipt(id), representation: "screenshot", filePath: `references/${id}.png`,
    ...(groupId ? { groupId } : {}),
  });
  const text = (id: string, groupId: string, representation: "dom" | "styles"): PackEvidenceReceiptV1 => ({
    ...makeReceipt(id), representation, groupId, filePath: `references/${id}.json`,
  });
  const old = screenshot("old-shot", "old-shot");
  const oldDom = text("old-dom", old.evidenceId, "dom");
  const oldStyles = text("old-styles", old.evidenceId, "styles");
  const standalone = screenshot("standalone");
  const workspace = makeWorkspace([old, oldDom, oldStyles, standalone]);
  const store = new PackStore("C:\\pack-missing-captures-root", new MemoryFileSystem());
  const evidence = new PackCreatorEvidenceStore();
  const model = { isModelAvailable: () => false, generatePackCandidate: async () => null };
  const service = new PackCreatorService(workspace, { model, store, evidenceReader: evidence }, null, false);
  const candidate = makeCandidate(workspace, undefined, old.evidenceId);
  candidate.selectedEvidenceIds = workspace.selectedEvidence.map((item) => item.evidenceId);
  candidate.components[0]!.evidenceIds = [old.evidenceId, standalone.evidenceId];
  candidate.files.push({
    path: "design/patterns.json", role: "design",
    content: JSON.stringify({ schemaVersion: 1, patterns: [{
      patternId: "overview-pattern", name: "Overview", type: "detail-overview", componentIds: ["overview"],
      tokenIds: [], evidence: [{ sourceUrl: "https://example.test/", evidenceId: old.evidenceId,
        profileId: "desktop-light", stateId: "default" }],
      layouts: [{ profileId: "desktop-light", stateId: "default",
        breakpoint: { minWidth: 320, maxWidth: 1280 }, regions: [], placements: [], form: null }],
    }] }),
  }, {
    path: "DESIGN.md", role: "design", content: "# Design\n\n## Page and form patterns\n\n- Overview.",
  }, {
    path: "design/values.json", role: "design",
    content: JSON.stringify({ schemaVersion: 1, categories: {
      "color-brand": [{ role: "Primary", value: "#123456", evidenceId: oldDom.evidenceId }],
    } }),
  });
  const initial = service.replaceCandidate(candidate, makeBinding(service.currentSnapshot()));
  await service.saveDraft(makeBinding(initial));
  const reopened = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(reopened?.draftPackage);
  assert.deepEqual(reopened.evidence, []);
  evidence.restoreReceipts(reopened.snapshot.selectedEvidence);
  const restored = new PackCreatorService(reopened.snapshot, { model, store, evidenceReader: evidence },
    reopened.draftPackage, true, reopened.evidence);
  assert.throws(() => restored.setDraftEvidenceReview(old.evidenceId, "reviewed", makeBinding(restored.currentSnapshot()),
    { groupTextReviewed: true }),
    /capture is not available/u);
  const groupRejected = restored.setDraftEvidenceReview(old.evidenceId, "rejected", makeBinding(restored.currentSnapshot()));
  for (const id of [old.evidenceId, oldDom.evidenceId, oldStyles.evidenceId]) {
    assert.equal(groupRejected.selectedEvidence.find((item) => item.evidenceId === id)?.review, "rejected");
    assert.equal(groupRejected.candidate!.output.selectedEvidenceIds.includes(id), false);
  }
  assert.deepEqual(groupRejected.candidate!.output.components[0]!.evidenceIds, [standalone.evidenceId]);
  assert.deepEqual(JSON.parse(groupRejected.candidate!.output.files.find((file) => file.path === "design/patterns.json")!.content)
    .patterns[0].evidence, []);
  assert.equal(JSON.parse(groupRejected.candidate!.output.files.find((file) => file.path === "design/values.json")!.content)
    .categories["color-brand"][0].evidenceId, null);
  await restored.saveDraft(makeBinding(groupRejected));
  const groupReloaded = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(groupReloaded?.draftPackage);
  const second = new PackCreatorService(groupReloaded.snapshot, { model, store, evidenceReader: evidence },
    groupReloaded.draftPackage, true, groupReloaded.evidence);
  const standaloneRejected = second.setDraftEvidenceReview(standalone.evidenceId, "rejected", makeBinding(second.currentSnapshot()));
  assert.deepEqual(standaloneRejected.candidate!.output.selectedEvidenceIds, []);
  assert.deepEqual(standaloneRejected.candidate!.output.components[0]!.evidenceIds, []);
  await second.saveDraft(makeBinding(standaloneRejected));
  const finalReload = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(finalReload?.draftPackage);
  const third = new PackCreatorService(finalReload.snapshot, { model, store, evidenceReader: evidence },
    finalReload.draftPackage, true, finalReload.evidence);
  const relinked = third.replaceCandidate(initial.candidate!.output, makeBinding(third.currentSnapshot()));
  assert.deepEqual(relinked.candidate!.output.selectedEvidenceIds, []);
  assert.deepEqual(relinked.candidate!.output.components[0]!.evidenceIds, []);
  const replacement = { ...screenshot("new-shot", "new-shot"), review: "pending" as const };
  const replacementDom = { ...text("new-dom", replacement.evidenceId, "dom"), review: "pending" as const };
  const replacementStyles = { ...text("new-styles", replacement.evidenceId, "styles"), review: "pending" as const };
  for (const receipt of [replacement, replacementDom, replacementStyles]) {
    third.attachDraftEvidence(receipt, { bytes: new TextEncoder().encode("Selected evidence only."),
      mimeType: receipt.representation === "screenshot" ? "image/png" : "application/json" }, makeBinding(third.currentSnapshot()));
  }
  const linked = third.replaceCandidate({
    ...third.currentSnapshot().candidate!.output,
    selectedEvidenceIds: [replacement.evidenceId, replacementDom.evidenceId, replacementStyles.evidenceId],
    components: third.currentSnapshot().candidate!.output.components.map((component) =>
      ({ ...component, evidenceIds: [replacement.evidenceId] })),
  }, makeBinding(third.currentSnapshot()));
  await third.saveDraft(makeBinding(linked));
  const pending = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(pending?.draftPackage);
  assert.equal(pending.evidence?.length, 3);
  const approving = new PackCreatorService(pending.snapshot, { model, store, evidenceReader: evidence },
    pending.draftPackage, true, pending.evidence);
  const reviewed = approving.setDraftEvidenceReview(replacement.evidenceId, "reviewed", makeBinding(approving.currentSnapshot()),
    { groupTextReviewed: true });
  assert.equal(reviewed.candidate?.contentHash, pending.snapshot.candidate?.contentHash);
  assert.ok(reviewed.selectedEvidence.filter((item) => item.groupId === replacement.evidenceId)
    .every((item) => item.review === "reviewed"));
  await approving.saveDraft(makeBinding(reviewed));
  const saved = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(saved?.draftPackage);
  assert.ok(saved.draftPackage.manifest.references.every((item) => item.review === "reviewed"));
  assert.deepEqual(saved.draftPackage.manifest.references.map((item) => item.evidenceId),
    [replacement.evidenceId, replacementDom.evidenceId, replacementStyles.evidenceId]);
  assert.deepEqual(saved.evidence?.map((item) => item.receipt.evidenceId),
    [replacement.evidenceId, replacementDom.evidenceId, replacementStyles.evidenceId]);
  assert.ok(saved.evidence?.every((item) => item.receipt.review === "reviewed"));
});

test("persists page-pattern fidelity around 1% only when pixels and structure match", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l2eWgQAAAABJRU5ErkJggg==",
    "base64",
  );
  const receipt = {
    ...makeReceipt(),
    representation: "screenshot" as const,
    filePath: "references/evidence-pattern.png",
    byteCount: png.byteLength,
    sha256: sha256(png),
    renderProfile: {
      profileId: "desktop-light", width: 1280, height: 800, dpr: 1,
      uiScale: 100 as const, theme: "light" as const,
    },
  };
  const workspace = makeWorkspace([receipt]);
  const candidate = makeCandidate(workspace);
  candidate.files.push({
    path: "DESIGN.md",
    role: "design",
    content: "# Design System\n\n## Page and form patterns\n\n- Overview pattern",
  });
  candidate.files.push({
    path: "design/patterns.json",
    role: "layout",
    content: JSON.stringify({
      schemaVersion: 1,
      patterns: [{
        patternId: "overview-pattern",
        name: "Overview pattern",
        type: "detail-overview",
        evidence: [{
          sourceUrl: "https://example.test/resource",
          evidenceId: receipt.evidenceId,
          profileId: "desktop-light",
          stateId: "default",
        }],
        layouts: [{
          profileId: "desktop-light",
          stateId: "default",
          breakpoint: { minWidth: 320, maxWidth: 1280 },
          regions: [{
            regionId: "content", role: "content", parentRegionId: null, order: 0,
            bounds: { x: 0, y: 0, width: 1, height: 1 }, columns: 1,
            alignment: "stretch", density: "comfortable", scroll: "none",
            sticky: false, spacingTokenIds: [], componentPlacementIds: ["p1"],
          }],
          placements: [{
            placementId: "p1", componentId: "overview", regionId: "content",
            variantId: null, stateId: "default", order: 0,
            bounds: { x: 0, y: 0, width: 1, height: 1 },
          }],
          form: null,
        }],
        componentIds: ["overview"],
        tokenIds: [],
      }],
    }),
  });
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-pattern-fidelity-test-root", fileSystem);
  const service = new PackCreatorService(workspace, {
    model: { isModelAvailable: () => true, generatePackCandidate: async () => candidate },
    evidenceReader: { async read() {
      return { bytes: new Uint8Array(png), mimeType: "image/png" };
    } },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service);
  const input = {
    patternId: "overview-pattern",
    evidenceId: receipt.evidenceId,
    profileId: "desktop-light",
    stateId: "default",
    previewPng: new Uint8Array(png),
  };
  const matched = {
    ...input,
    status: "matched" as const,
    comparison: {
      status: "matched" as const, threshold: 0.05, colorThreshold: 0.1,
      width: 1, height: 1, comparedPixels: 1, differingPixels: 0,
      differingPixelRatio: 0.01, maskedPixels: 0, maskedPixelRatio: 0,
      dimensionDelta: { width: 0, height: 0 }, gap: null, overlayPng: null,
    },
    structureDifferences: [],
  };
  const compared = await service.recordPatternFidelityComparison(makeBinding(generated), matched);
  await service.saveDraft(makeBinding(compared));
  const repeated = await service.recordPatternFidelityComparison(makeBinding(compared), matched);
  assert.deepEqual(repeated.patternFidelity?.[0]?.evidencePaths, compared.patternFidelity?.[0]?.evidencePaths);
  assert.ok(repeated.patternFidelity?.[0]?.evidencePaths.some((file) => file.endsWith("-pattern-comparison.json")));
  await service.saveDraft(makeBinding(repeated));
  const failed = await service.recordPatternFidelityComparison(makeBinding(repeated), {
    ...matched,
    status: "differences-found",
    comparison: { ...matched.comparison, status: "differences-found", differingPixels: 1, differingPixelRatio: 0.011 },
    structureDifferences: [{
      field: "region-order", expected: "content", actual: "header|content",
    }],
  });
  await service.saveDraft(makeBinding(failed));
  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(loaded?.snapshot.patternFidelity?.[0]?.status, "differences-found");
  assert.equal(loaded?.snapshot.patternFidelity?.[0]?.structureDifferences.length, 1);
  assert.ok(!loaded?.draftPackage?.files.some((file) =>
    file.path === compared.patternFidelity?.[0]?.evidencePaths.find((item) => item.endsWith("-pattern-comparison.json"))));
  assert.ok(loaded?.snapshot.patternFidelity?.[0]?.evidencePaths.some((file) =>
    file.endsWith("-pattern-comparison.json") && loaded.draftPackage?.files.some((item) => item.path === file)));
  await assert.rejects(
    store.saveDraft(
      { ...failed, patternFidelity: [{
        ...failed.patternFidelity![0]!,
        status: "matched",
      }] } as PackWorkspaceSnapshotV1,
      loaded!.draftPackage!,
      { workspaceRevision: failed.revision, candidateId: failed.candidate!.candidateId,
        candidateRevision: failed.candidate!.revision, candidateHash: failed.candidate!.contentHash },
    ),
    /Matched limits/u,
  );
  const memoryFiles = (fileSystem as unknown as { files: Map<string, Buffer> }).files;
  const workspacePath = [...memoryFiles.keys()].find((file) => path.basename(file) === "workspace.json")!;
  const storedWorkspace = JSON.parse(memoryFiles.get(workspacePath)!.toString("utf8"));
  storedWorkspace.snapshot.patternFidelity[0].structureDifferences = [{
    field: "text", expected: "Private title: position 1,2", actual: "6,2",
  }];
  memoryFiles.set(workspacePath, Buffer.from(JSON.stringify(storedWorkspace), "utf8"));
  const reopenedLegacy = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(reopenedLegacy?.snapshot.patternFidelity?.[0]?.status, "evidence-missing");
  assert.deepEqual(reopenedLegacy?.snapshot.patternFidelity?.[0]?.structureDifferences, []);
  assert.doesNotMatch(JSON.stringify(reopenedLegacy), /Private title/u);
});


for (const review of ["reviewed", "auto-masked"] as const) test(`gates Component Pack preview and completion against the current ${review} evidence`, async () => {
  const profile = makeWorkspace().brief.requestedCompatibility.renderProfiles[0]!;
  const capture = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l2eWgQAAAABJRU5ErkJggg==";
  const sources = new Map(["evidence-primary", "evidence-second", "evidence-crop"].map((id, index) =>
    [id, Buffer.concat([Buffer.from(capture, "base64"), Buffer.from([index])])]));
  const evidence = [...sources].map(([id, bytes], index) => ({
    ...makeReceipt(id),
    review,
    ...(review === "auto-masked" ? { autoMask: {
      version: 1 as const, status: "masked" as const, reason: null, framesChecked: 1,
      masks: [{ x: 0, y: 0, width: 1, height: 1, kind: "account-control" as const }],
    } } : {}),
    representation: "screenshot" as const,
    filePath: `references/${id}.png`,
    sha256: sha256(bytes),
    byteCount: bytes.byteLength,
    renderProfile: profile,
    captureGeometry: {
      cssWidth: profile.width, cssHeight: profile.height, pixelRatio: profile.dpr,
      crop: id === "evidence-crop" ? { x: 0, y: 0, width: 1, height: 1 } : null,
    },
    provenance: {
      kind: "public-web" as const, url: `https://example.test/view-${index}`,
      workspaceId: "workspace-main", workspaceRevision: 0, workspaceGeneration: 1,
      browserId: "e6312725-7228-4a2d-bcb9-8485808d8432", browserOwnerGeneration: 1,
      navigationGeneration: index + 1,
      captureContext: {
        referenceId: "source-main", surfaceId: "overview", profileId: profile.profileId,
        stateId: "default", stateDescription: "Default view",
      },
    },
  }));
  const workspace = makeWorkspace(evidence);
  const candidate = makeCandidate(workspace);
  candidate.selectedEvidenceIds = evidence.map(({ evidenceId }) => evidenceId);
  candidate.components[0]!.evidenceIds = ["evidence-primary", "evidence-crop"];
  const values = {
    schemaVersion: 1,
    categories: Object.fromEntries(Object.keys(packDesignCategories).map((category) => [
      category, [{ role: category, value: "measured fixture", evidenceId: "evidence-primary" as string | null }],
    ])),
  };
  const bounds = { x: 0, y: 0, width: 10, height: 10 };
  const patterns = evidence.slice(0, 2).map(({ evidenceId, provenance }, index) => ({
    patternId: `overview-${index}`,
    name: `Overview ${index}`,
    type: "detail-overview",
    componentIds: ["overview"],
    tokenIds: [],
    evidence: [{ sourceUrl: provenance.url, evidenceId, stateId: "default", profileId: profile.profileId }],
    layouts: [{
      stateId: "default", profileId: profile.profileId, breakpoint: { minWidth: 320, maxWidth: 1280 },
      regions: [{
        regionId: "content", parentRegionId: null, role: "content", order: 0, bounds, columns: 1,
        alignment: "stretch", density: "comfortable", scroll: "none", sticky: false,
        spacingTokenIds: [], componentPlacementIds: ["placement"],
      }],
      placements: [{
        placementId: "placement", componentId: "overview", regionId: "content",
        variantId: null, stateId: "default", order: 0, bounds,
      }],
      form: null,
    }],
  }));
  patterns[0]!.evidence.push(patterns[1]!.evidence[0]!);
  const designFile = { path: "design/values.json", role: "tokens" as const, content: JSON.stringify(values) };
  const patternsFile = {
    path: "design/patterns.json", role: "layout" as const,
    content: JSON.stringify({ schemaVersion: 1, patterns }),
  };
  candidate.files.push(designFile, patternsFile, {
    path: "DESIGN.md", role: "design", content: "## Page and form patterns\n\n- Two overview layouts.",
  });
  const plan = packCoveragePlanSchemaV1.parse({
    schemaVersion: 1,
    buildingBlocks: [{
      blockId: "detail-overview-page",
      status: "supported",
      componentIds: ["overview"],
      patternIds: ["overview-0"],
      evidenceIds: ["evidence-primary"],
      reason: null,
    }],
    pages: { "detail-overview": { status: "planned", patternIds: ["overview-0", "overview-1"] } },
    components: [{
      componentId: "overview",
      states: { default: { status: "capture", stateId: "default" } },
    }],
  });
  let builds = 0;
  const store = new PackStore("C:\\pack-component-coverage", new MemoryFileSystem());
  const service = new PackCreatorService(workspace, {
    model: { isModelAvailable: () => true, generatePackCandidate: async () => candidate },
    evidenceReader: { async read(receipt) {
      return { bytes: sources.get(receipt.evidenceId)!, mimeType: "image/png" };
    } },
    store,
    consumerCheckAdapter: makePassingConsumerCheckAdapter(),
    builder: new PackBuildService({
      resolveDirectory: "C:\\pack-component-coverage-build",
      loadEsbuild: async () => ({
        version: "0.28.2",
        async context(options: BuildOptions) {
          return {
            async rebuild() {
              builds++;
              return {
                errors: [], warnings: [],
                outputFiles: [{
                  path: path.join(options.outdir!, "build/overview.js"),
                  contents: new TextEncoder().encode("export default function Overview(){return null}"),
                }],
              } as unknown as BuildResult;
            },
            cancel() {},
            async dispose() {},
          };
        },
      }),
    }),
  });
  let draft: PackWorkspaceSnapshotV1;
  if (review === "reviewed") {
    service.start({ binding: makeBinding(workspace), review: makeReview(workspace, evidence) });
    draft = await waitFor(service);
  } else {
    // Auto-masked captures cannot be sent to a model, so the agent path saves the candidate.
    assert.throws(() => service.start({ binding: makeBinding(workspace), review: makeReview(workspace, evidence) }),
      /reviewed model-context evidence/u);
    let current = service.currentSnapshot();
    for (const receipt of evidence) {
      current = service.attachDraftEvidence(receipt, { bytes: sources.get(receipt.evidenceId)!, mimeType: "image/png" },
        makeBinding(current));
    }
    draft = service.replaceCandidate(candidate, makeBinding(current));
  }
  await assert.rejects(service.buildForComponentAgent(makeBinding(draft), false), /Save a Component Pack coverage plan first/u);
  await assert.rejects(service.buildForComponentAgent(makeBinding(draft), true), /Save a Component Pack coverage plan first/u);
  const gapPlan = packCoveragePlanSchemaV1.parse({
    ...plan,
    components: [{ ...plan.components[0]!, states: {
      ...plan.components[0]!.states, hover: { status: "capture", stateId: "hover" },
    } }],
  });
  const withGap = service.updateCoveragePlan(gapPlan, makeBinding(draft));
  assert.ok(componentPackCoverage(withGap).blockers.length > 0);
  const early = await service.buildForComponentAgent(makeBinding(withGap), true);
  assert.equal(early.build?.status, "succeeded", "a preview build does not wait for full coverage");
  assert.equal(builds, 1);
  await assert.rejects(service.buildForComponentAgent(makeBinding(early), false), /Component Pack coverage is incomplete/u);
  // A capture after a preview build selects evidence again; the draft must stay consistent and savable.
  const reselected = service.selectEvidence(early.selectedEvidence, makeBinding(early));
  assert.equal(reselected.build, null);
  await service.saveDraft(makeBinding(reselected));
  const planned = service.updateCoveragePlan(plan, makeBinding(reselected));
  assert.deepEqual(componentPackCoverage(planned).blockers, [],
    "one page type, one mapped part, and its default state need no checklist padding");
  const incomplete = structuredClone(planned);
  const patchFile = (filePath: string, value: unknown) => {
    incomplete.candidate!.output.files.find((file) => file.path === filePath)!.content = JSON.stringify(value);
  };
  patchFile(patternsFile.path, {
    schemaVersion: 1, patterns: patterns.map((pattern) => ({ ...pattern, evidence: [patterns[0]!.evidence[0]!] })),
  });
  patchFile(designFile.path, { ...values, categories: { ...values.categories, motion: [
    { role: "menu", value: "100ms ease-out", evidenceId: null },
  ] } });
  incomplete.coveragePlan!.pages.settings = { status: "not-present", reason: "No settings.", evidenceIds: ["pending"] };
  const gaps = componentPackCoverage(incomplete).blockers;
  assert.ok(gaps.every((gap) => !gap.includes("1 of 2 distinct reviewed examples")));
  assert.ok(componentPackCoverage(incomplete).optionalGaps.some((gap) =>
    gap.includes("Motion durations and easing")));
  assert.ok(gaps.some((gap) => gap.includes("Settings pages: add reviewed absence evidence")));

  await assert.rejects(service.buildForComponentAgent(makeBinding(planned), false),
    /Overview: add a current comparison for the default state\./u);
  const buildsBefore = builds;
  const built = await service.buildForComponentAgent(makeBinding(planned), true);
  assert.equal(built.build?.status, "succeeded");
  await assert.rejects(service.buildForComponentAgent(makeBinding(built), false),
    /Overview 1: add a current comparison for this page state\./u);
  const comparison = {
    status: "matched" as const, threshold: 0.05, colorThreshold: 0.1,
    width: 1, height: 1, comparedPixels: 1, differingPixels: 0, differingPixelRatio: 0,
    maskedPixels: 0, maskedPixelRatio: 0, dimensionDelta: { width: 0, height: 0 },
    gap: null, overlayPng: null,
  };
  const { openFidelityCases, capturedStateChange, patternCaptureFollowUp } =
    await import("../src/main/pack-creator-workspace.js");
  const overview = built.candidate!.output.components[0]!;
  const stateChange = capturedStateChange(built, overview.evidenceIds[0]!, "hover", "hover");
  assert.deepEqual(stateChange.statesAdded, ["overview:hover"], "a captured state is added to its component");
  assert.deepEqual(stateChange.output!.components[0]!.supportedStates.at(-1),
    { stateId: "hover", values: overview.initialState });
  assert.deepEqual(stateChange.plan!.components[0]!.states.hover, { status: "capture", stateId: "hover" });
  assert.match(capturedStateChange(built, "evidence-unlinked", "hover").nextStep ?? "", /Link this capture/u);
  assert.deepEqual(patternCaptureFollowUp(built, "evidence-primary", profile.profileId, "default"), {});
  assert.match(patternCaptureFollowUp(built, "evidence-new", profile.profileId, "default").nextStep ?? "",
    /add its pattern to design\/patterns\.json/u);
  const open = openFidelityCases(built);
  assert.deepEqual(open.componentCases.map((item) => [item.componentId, item.stateId]), [["overview", "default"]],
    "the host compares each case that has matching accepted evidence after a preview build");
  assert.deepEqual(open.patternCases.map((item) => [item.patternId, item.evidenceId]), [
    ["overview-0", "evidence-primary"], ["overview-0", "evidence-second"], ["overview-1", "evidence-second"],
  ]);
  const first = await service.recordFidelityComparison(makeBinding(built), {
    componentId: "overview", evidenceId: "evidence-crop", profileId: profile.profileId, stateId: "default",
    previewPng: sources.get("evidence-crop")!, comparison,
  });
  assert.deepEqual(openFidelityCases(first).componentCases, [], "a recorded case is not compared again");
  assert.equal(open.componentCases[0]?.evidenceId, "evidence-crop");
  await assert.rejects(service.recordFidelityComparison(makeBinding(first), {
    componentId: "overview", ...patterns[0]!.evidence[0]!, previewPng: sources.get("evidence-primary")!, comparison,
  }), /targetId to overview/u);
  const pageOnly = structuredClone(first);
  pageOnly.selectedEvidence.find((item) => item.evidenceId === "evidence-crop")!.captureGeometry!.crop = null;
  pageOnly.fidelity![0]!.evidenceId = "evidence-primary";
  assert.deepEqual(openFidelityCases(pageOnly).componentCases, []);
  assert.match(openFidelityCases(pageOnly).missingComponents[0]?.nextStep ?? "", /targetId to overview/u);
  assert.ok(componentPackCoverage(pageOnly).gaps.some((gap) => gap.suggestedNextAction.includes("targetId to overview")));
  await service.saveDraft(makeBinding(first));
  const savedWithCrop = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(savedWithCrop?.draftPackage);
  const reopenedPageOnly = new PackCreatorService(pageOnly, {
    model: { isModelAvailable: () => false, generatePackCandidate: async () => null },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
  }, savedWithCrop.draftPackage).currentSnapshot();
  const { componentPackEditorModel, componentResultStatus } =
    await import("../src/renderer/component-pack-editor/model.js");
  const editor = componentPackEditorModel(reopenedPageOnly);
  assert.equal(componentResultStatus(editor, "overview"), "evidence-missing");
  assert.equal(editor.componentResults.size, 0, "the reopened draft has no page-based component score");
  for (const mismatch of [
    { targetId: "page-heading" }, { stateId: "hover" }, { profileId: "mobile-light" },
  ]) {
    const wrong = structuredClone(built);
    const crop = wrong.selectedEvidence.find((item) => item.evidenceId === "evidence-crop")!;
    assert.equal(crop.provenance?.kind, "public-web");
    Object.assign(crop.provenance.captureContext!, mismatch);
    assert.deepEqual(openFidelityCases(wrong).componentCases, [], JSON.stringify(mismatch));
    assert.equal(openFidelityCases(wrong).missingComponents[0]?.status, "evidence-missing");
  }
  let snapshot = first;
  for (const pattern of patterns) {
    for (const example of pattern.evidence) {
      const hasDifference = pattern.patternId === "overview-1";
      snapshot = await service.recordPatternFidelityComparison(makeBinding(snapshot), {
        patternId: pattern.patternId, evidenceId: example.evidenceId,
        profileId: example.profileId, stateId: example.stateId,
        previewPng: sources.get(example.evidenceId)!, comparison,
        status: hasDifference ? "differences-found" : "matched",
        structureDifferences: hasDifference ? [{ field: "region-order", expected: "content", actual: "header" }] : [],
      });
    }
  }
  const complete = await service.buildForComponentAgent(
    makeBinding(snapshot), false, undefined, undefined, undefined, { modelId: "model-live" },
  );
  assert.equal(builds, buildsBefore + 1, "Completion must not rebuild and invalidate fidelity evidence.");
  assert.deepEqual(complete.patternFidelity?.map((item) => [item.patternId, item.evidenceId]), [
    ["overview-0", "evidence-primary"], ["overview-0", "evidence-second"], ["overview-1", "evidence-second"],
  ]);
  assert.match(componentPackCoverage(complete).residualGaps[0] ?? "",
    /^Overview 1:(?: \(desktop-light, default\))? The page or form structure differs/u);
  assert.equal(service.libraryAcceptanceData(makeBinding(complete)).canAccept, false);
  await service.saveDraft(makeBinding(complete));
  const stored = await store.loadWorkspace(workspace.workspaceId);
  assert.deepEqual(stored?.snapshot.coveragePlan, plan);
  assert.ok(stored?.draftPackage);
  const reopened = new PackCreatorService({
    ...stored.snapshot, request: null, progress: [],
  }, {
    model: { isModelAvailable: () => false, generatePackCandidate: async () => null },
    evidenceReader: { async read() { throw new Error("Not used."); } },
    store,
  }, stored.draftPackage);
  const preview = await reopened.requestPreview(makeBinding(reopened.currentSnapshot()), "overview", profile.profileId, "default");
  assert.equal(preview.preview.status, "blocked");
  assert.equal(preview.preview.binding?.requestId, stored.snapshot.candidate!.candidateId);
  if (review !== "auto-masked") return;
  const unmasked = structuredClone(complete);
  unmasked.selectedEvidence = unmasked.selectedEvidence.map(({ autoMask: _autoMask, ...receipt }) => receipt);
  assert.ok(componentPackCoverage(unmasked).blockers.some((gap) => gap.includes("reviewed")),
    "auto-masked evidence without a masked record does not count");
  const rejected = service.setDraftEvidenceReview("evidence-second", "rejected", makeBinding(service.currentSnapshot()));
  assert.equal(rejected.selectedEvidence.find((item) => item.evidenceId === "evidence-second")?.review, "rejected");
  assert.equal(rejected.patternFidelity?.some((item) => item.evidenceId === "evidence-second"), false);
  assert.ok(componentPackCoverage(rejected).blockers.every((gap) =>
    !gap.includes("distinct reviewed examples")),
  "one remaining reviewed example satisfies the minimum");
});

test("failed replacement keeps the last saved Pack candidate available after reload", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-store-test-root", fileSystem);
  const workspace = makeWorkspace();
  const outputs = [
    makeCandidate(workspace, "export default function Overview() { return <main>Version one</main>; }"),
    makeCandidate(workspace, "export default function Overview() { return <main>Version two</main>; }"),
  ];
  const model = {
    isModelAvailable: (modelId: string) => modelId === "model-live",
    async generatePackCandidate(_prompt: string, _modelId: string, _attachments: unknown[], signal: AbortSignal) {
      assert.equal(signal.aborted, false);
      return outputs.shift();
    },
  };
  const evidence = makeEvidenceMap(workspace.selectedEvidence);
  const evidenceReader = {
    async read(receipt: PackEvidenceReceiptV1) {
      const content = evidence.get(receipt.evidenceId);
      assert.ok(content);
      return content;
    },
  };
  const service = new PackCreatorService(workspace, { model, evidenceReader, store });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const first = await waitFor(service);
  const saves = await Promise.allSettled([
    service.saveDraft(makeBinding(first)),
    service.saveDraft(makeBinding(first)),
  ]);
  assert.equal(saves.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(saves.filter((result) => result.status === "rejected").length, 1);
  const saved = await store.loadWorkspace(workspace.workspaceId);
  assert.ok(saved?.draftPackage);
  const previousHash = saved.snapshot.candidate?.contentHash;
  assert.ok(previousHash);
  assert.match(Buffer.from(saved.draftPackage.files.find((file) => file.path === "src/Overview.tsx")!.bytes).toString("utf8"), /Version one/);

  service.start({ binding: makeBinding(first), review: makeReview(first) });
  const second = await waitFor(service);
  assert.notEqual(second.candidate?.contentHash, previousHash);
  fileSystem.failNextWorkspaceRename = true;
  await assert.rejects(service.saveDraft(makeBinding(second)), /synthetic workspace replacement failure/i);

  const recovered = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(recovered?.snapshot.candidate?.contentHash, previousHash);
  assert.match(Buffer.from(recovered!.draftPackage!.files.find((file) => file.path === "src/Overview.tsx")!.bytes).toString("utf8"), /Version one/);
});

test("draft saves prune snapshots to the current candidate and retention limit", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-store-pruning-root", fileSystem);
  const workspace = makeWorkspace();
  const outputs = ["one", "two", "three", "four", "five"].map((version) =>
    makeCandidate(workspace, `export default function Overview() { return <main>${version}</main>; }`));
  const service = new PackCreatorService(workspace, {
    model: {
      isModelAvailable: () => true,
      async generatePackCandidate() {
        return outputs.shift()!;
      },
    },
    evidenceReader: {
      async read(receipt) {
        return makeEvidenceMap(workspace.selectedEvidence).get(receipt.evidenceId)!;
      },
    },
    store,
  });

  for (let index = 0; index < 5; index++) {
    const current = service.currentSnapshot();
    service.start({ binding: makeBinding(current), review: makeReview(current) });
    const generated = await waitFor(service);
    await service.saveDraft(makeBinding(generated));
  }
  const directory = store.workspaceDirectory(workspace.workspaceId);
  const snapshots = (await fileSystem.readdir(directory))
    .filter((entry) => /^candidate-[a-f0-9]{64}\.json$/u.test(entry.name));
  assert.equal(snapshots.length, 1 + 2);
  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(
    snapshots.some((entry) =>
      entry.name === `candidate-${sha256(new TextEncoder().encode(
        `${loaded!.snapshot.revision}\0${loaded!.snapshot.candidate!.candidateId}\0` +
        `${loaded!.snapshot.candidate!.revision}\0${loaded!.snapshot.candidate!.contentHash}`,
      ))}.json`),
    true,
  );
});

test("candidate pruning failure does not fail a committed workspace save", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-store-pruning-failure-root", fileSystem);
  const workspace = makeWorkspace();
  const candidate = makeCandidate(workspace);
  const service = new PackCreatorService(workspace, {
    model: { isModelAvailable: () => true, async generatePackCandidate() { return candidate; } },
    evidenceReader: {
      async read(receipt) { return makeEvidenceMap(workspace.selectedEvidence).get(receipt.evidenceId)!; },
    },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service);
  await service.saveDraft(makeBinding(generated));
  const next = service.replaceCandidate({
    ...candidate, files: candidate.files.map((file) => file.path === "src/Overview.tsx"
      ? { ...file, content: 'export default function Overview() { return <main>Next</main>; }' } : file),
  }, makeBinding(generated));
  fileSystem.failNextWorkspaceReaddir = true;
  await service.saveDraft(makeBinding(next));
  assert.equal(service.isPersisted(), true);
  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(loaded?.snapshot.candidate?.contentHash, next.candidate?.contentHash);
  assert.equal(loaded?.snapshot.revision, next.revision);
});

test("brief pruning failure does not fail a committed workspace save", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-store-brief-pruning-failure-root", fileSystem);
  const workspace = makeWorkspace([]);
  fileSystem.failNextWorkspaceReaddir = true;
  await store.saveBrief(workspace, {
    workspaceRevision: 0, candidateId: null, candidateRevision: null, candidateHash: null,
  });
  const loaded = await store.loadWorkspace(workspace.workspaceId);
  assert.equal(loaded?.snapshot.revision, workspace.revision);
});

test("owner loss after candidate staging cleans up and allows a retry", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-store-owner-loss-root", fileSystem);
  const workspace = makeWorkspace();
  const candidate = makeCandidate(workspace);
  const service = new PackCreatorService(workspace, {
    model: { isModelAvailable: () => true, async generatePackCandidate() { return candidate; } },
    evidenceReader: {
      async read(receipt) { return makeEvidenceMap(workspace.selectedEvidence).get(receipt.evidenceId)!; },
    },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service);
  let ownerCurrent = true;
  const assertOwner = () => { if (!ownerCurrent) throw new Error("Workspace owner changed."); };
  fileSystem.onCandidateRename = () => { ownerCurrent = false; };
  await assert.rejects(service.saveDraft(makeBinding(generated), assertOwner), /workspace owner changed/i);
  const directory = store.workspaceDirectory(workspace.workspaceId);
  assert.equal((await fileSystem.readdir(directory)).some((entry) => entry.name.startsWith("candidate-")), false);
  ownerCurrent = true;
  fileSystem.onCandidateRename = undefined;
  await service.saveDraft(makeBinding(generated), assertOwner);
  assert.equal((await store.loadWorkspace(workspace.workspaceId))?.snapshot.candidate?.contentHash,
    generated.candidate?.contentHash);
});

test("active readers protect the candidate they are loading until the read finishes", async () => {
  const fileSystem = new MemoryFileSystem();
  const store = new PackStore("C:\\pack-store-reader-root", fileSystem);
  const workspace = makeWorkspace();
  const outputs = ["one", "two"].map((version) =>
    makeCandidate(workspace, `export default function Overview() { return <main>${version}</main>; }`));
  const service = new PackCreatorService(workspace, {
    model: {
      isModelAvailable: () => true,
      async generatePackCandidate() { return outputs.shift()!; },
    },
    evidenceReader: {
      async read(receipt) {
        return makeEvidenceMap(workspace.selectedEvidence).get(receipt.evidenceId)!;
      },
    },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const first = await waitFor(service);
  await service.saveDraft(makeBinding(first));

  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  fileSystem.blockCandidateRead = () => blocked;
  const reading = store.loadWorkspace(workspace.workspaceId);
  await new Promise((resolve) => setTimeout(resolve, 0));

  service.start({ binding: makeBinding(first), review: makeReview(first) });
  const second = await waitFor(service);
  await service.saveDraft(makeBinding(second));
  const beforeRelease = (await fileSystem.readdir(store.workspaceDirectory(workspace.workspaceId)))
    .filter((entry) => /^candidate-[a-f0-9]{64}\.json$/u.test(entry.name));
  assert.equal(beforeRelease.length, 2);

  release();
  assert.equal((await reading)?.snapshot.candidate?.contentHash, first.candidate?.contentHash);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const afterRelease = (await fileSystem.readdir(store.workspaceDirectory(workspace.workspaceId)))
    .filter((entry) => /^candidate-[a-f0-9]{64}\.json$/u.test(entry.name));
  assert.equal(afterRelease.length, 2);
});

async function realCandidateStore(t: { after(fn: () => Promise<void>): void }, fileSystem: PackStoreFileSystem) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "pack-candidate-race-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new PackStore(directory, fileSystem);
  const workspace = makeWorkspace();
  const candidate = makeCandidate(workspace);
  const service = new PackCreatorService(workspace, {
    model: { isModelAvailable: () => true, async generatePackCandidate() { return candidate; } },
    evidenceReader: { async read(receipt) { return makeEvidenceMap(workspace.selectedEvidence).get(receipt.evidenceId)!; } },
    store,
  });
  service.start({ binding: makeBinding(workspace), review: makeReview(workspace) });
  const generated = await waitFor(service);
  await service.saveDraft(makeBinding(generated));
  const loaded = (await store.loadWorkspace(workspace.workspaceId))!;
  const snapshot = loaded.snapshot;
  const draft = loaded.draftPackage!;
  let currentRevision = snapshot.revision;
  const save = async (revision: number, expectedRevision = currentRevision) => {
    await store.saveDraft({ ...snapshot, revision }, draft, {
      workspaceRevision: expectedRevision,
      candidateId: snapshot.candidate!.candidateId,
      candidateRevision: snapshot.candidate!.revision,
      candidateHash: snapshot.candidate!.contentHash,
    });
    currentRevision = revision;
  };
  const fileName = (revision: number) => `candidate-${sha256(new TextEncoder().encode(
    `${revision}\0${snapshot.candidate!.candidateId}\0${snapshot.candidate!.revision}\0${snapshot.candidate!.contentHash}`,
  ))}.json`;
  return { store, workspace, snapshot, draft, save, fileName };
}

test("deferred pruning cannot delete the candidate committed by a concurrent save", async (t) => {
  const original = { mkdir, readdir, lstat, readFile, writeFile, rename, unlink, rm, realpath };
  let blockRead = false;
  let blockList = false;
  let armed = false;
  let releaseRead!: () => void;
  let releaseList!: () => void;
  let readStarted!: () => void;
  let listStarted!: () => void;
  const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
  const listGate = new Promise<void>((resolve) => { releaseList = resolve; });
  const readReady = new Promise<void>((resolve) => { readStarted = resolve; });
  const listReady = new Promise<void>((resolve) => { listStarted = resolve; });
  const fileSystem: PackStoreFileSystem = {
    ...original,
    async readFile(file) {
      if (blockRead && path.basename(file).startsWith("candidate-")) {
        blockRead = false;
        readStarted();
        await readGate;
      }
      return original.readFile(file);
    },
    async readdir(directory, options) {
      if (armed && !blockList && path.basename(directory) === sha256(new TextEncoder().encode("workspace-main"))) {
        blockList = true;
        listStarted();
        await listGate;
      }
      return original.readdir(directory, options);
    },
  };
  const { store, workspace, snapshot, save, fileName } = await realCandidateStore(t, fileSystem);
  for (let revision = snapshot.revision + 1; revision <= 8; revision++) await save(revision);
  blockRead = true;
  const reading = store.loadWorkspace(workspace.workspaceId);
  await readReady;
  await save(9);
  const prior = (await original.readdir(store.workspaceDirectory(workspace.workspaceId)))
    .filter((name) => name.startsWith("candidate-") && name !== fileName(9)).sort().reverse();
  assert.ok(prior[1]);
  let target = 10;
  while (fileName(target) > prior[1]!) target++;
  armed = true;
  releaseRead();
  await listReady;
  let committed = false;
  let read = false;
  const reader = store.loadWorkspace(workspace.workspaceId).then((value) => { read = true; return value; });
  const saving = save(target).then(() => { committed = true; });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const committedBeforeRelease = committed;
  const readBeforeRelease = read;
  releaseList();
  await saving;
  await reading;
  assert.ok((await reader)?.draftPackage);
  assert.equal((await store.loadWorkspace(workspace.workspaceId))?.snapshot.revision, target);
  const names = (await original.readdir(store.workspaceDirectory(workspace.workspaceId))).filter((name) =>
    name.startsWith("candidate-"));
  assert.ok(names.includes(fileName(target)));
  assert.ok(names.includes(fileName(9)));
  assert.equal(committedBeforeRelease, false);
  assert.equal(readBeforeRelease, false);
});

test("a reader waits for pruning and a nested Chat save releases pending pruning without deadlock", async (t) => {
  const original = { mkdir, readdir, lstat, readFile, writeFile, rename, unlink, rm, realpath };
  let blockRead = false;
  let readStarted!: () => void;
  let releaseRead!: () => void;
  const readReady = new Promise<void>((resolve) => { readStarted = resolve; });
  const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
  const fileSystem: PackStoreFileSystem = {
    ...original,
    async readFile(file) {
      if (blockRead && path.basename(file).startsWith("candidate-")) {
        blockRead = false;
        readStarted();
        await readGate;
      }
      return original.readFile(file);
    },
  };
  const { store, workspace, snapshot, save } = await realCandidateStore(t, fileSystem);
  for (let revision = snapshot.revision + 1; revision <= 5; revision++) await save(revision);
  blockRead = true;
  const reading = store.loadWorkspace(workspace.workspaceId);
  await readReady;
  await save(6);
  const chat = await store.loadChat(workspace.workspaceId);
  const chatSave = store.saveChat({ ...chat, revision: chat.revision + 1 }, chat.revision);
  releaseRead();
  await reading;
  const saved = await Promise.race([
    chatSave,
    new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error("Nested Chat save deadlocked.")), 1000);
      timer.unref();
    }),
  ]);
  assert.equal(saved.revision, 1);
  const names = (await original.readdir(store.workspaceDirectory(workspace.workspaceId))).filter((name) =>
    name.startsWith("candidate-"));
  assert.equal(names.length, 3);
  assert.equal((await store.loadWorkspace(workspace.workspaceId))?.snapshot.revision, 6);
});

test("missing exact candidates fail closed with safe revisions and never use another candidate", async (t) => {
  const fileSystem = { mkdir, readdir, lstat, readFile, writeFile, rename, unlink, rm, realpath };
  const { store, workspace, snapshot, save, fileName } = await realCandidateStore(t, fileSystem);
  const next = snapshot.revision + 1;
  await save(next);
  await unlink(path.join(store.workspaceDirectory(workspace.workspaceId), fileName(next)));
  await assert.rejects(store.loadWorkspace(workspace.workspaceId),
    new RegExp(`saved Pack candidate is missing \\(workspace revision ${next}, candidate revision ${snapshot.candidate!.revision}\\)`));
  const listed = await store.listWorkspaces();
  assert.equal(listed[0]?.kind, "invalid");
  assert.match(listed[0]!.kind === "invalid" ? listed[0]!.diagnostic : "", /candidate is missing/);
});

test("an unchanged draft from before workspace revision metadata remains resavable", async (t) => {
  const fileSystem = { mkdir, readdir, lstat, readFile, writeFile, rename, unlink, rm, realpath };
  const { store, workspace, snapshot, draft, fileName } = await realCandidateStore(t, fileSystem);
  const target = path.join(store.workspaceDirectory(workspace.workspaceId), fileName(snapshot.revision));
  const stored = JSON.parse(await readFile(target, "utf8")) as Record<string, unknown>;
  delete stored.workspaceRevision;
  await writeFile(target, JSON.stringify(stored), "utf8");
  assert.equal((await store.loadWorkspace(workspace.workspaceId))?.snapshot.revision, snapshot.revision);
  await store.saveDraft(snapshot, draft, {
    workspaceRevision: snapshot.revision,
    candidateId: snapshot.candidate!.candidateId,
    candidateRevision: snapshot.candidate!.revision,
    candidateHash: snapshot.candidate!.contentHash,
  });
  assert.equal((await store.loadWorkspace(workspace.workspaceId))?.snapshot.revision, snapshot.revision);
});

test("a cleanup failure does not reject waiting readers or saves", async (t) => {
  const original = { mkdir, readdir, lstat, readFile, writeFile, rename, unlink, rm, realpath };
  let armed = false;
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const fileSystem: PackStoreFileSystem = {
    ...original,
    async readdir(directory, options) {
      if (armed && path.basename(directory) === sha256(new TextEncoder().encode("workspace-main"))) {
        armed = false;
        started();
        await gate;
        throw new Error("Synthetic candidate cleanup failure.");
      }
      return original.readdir(directory, options);
    },
  };
  const { store, workspace, snapshot, save } = await realCandidateStore(t, fileSystem);
  armed = true;
  const first = save(snapshot.revision + 1);
  await ready;
  const reading = store.loadWorkspace(workspace.workspaceId);
  const second = save(snapshot.revision + 2, snapshot.revision + 1);
  release();
  await Promise.all([first, reading, second]);
  assert.equal((await store.loadWorkspace(workspace.workspaceId))?.snapshot.revision, snapshot.revision + 2);
});

test("fidelity repair history counts attempts per turn and a match after a failure as a repair", async () => {
  const { advanceFidelityRepair } = await import("../src/main/pack-creator-workspace.js");
  let step = advanceFidelityRepair(undefined, "turn-1", false);
  assert.deepEqual([step.note.repairAttempt, step.note.attemptsLeft, step.note.repaired], [0, 2, false]);
  step = advanceFidelityRepair(step.entry, "turn-1", false);
  assert.deepEqual([step.note.repairAttempt, step.note.attemptsLeft], [1, 1]);
  step = advanceFidelityRepair(step.entry, "turn-1", false);
  assert.equal(step.note.attemptsLeft, 0);
  assert.match(step.note.nextStep, /continue with the next page/u);
  step = advanceFidelityRepair(step.entry, "turn-2", true);
  assert.deepEqual([step.note.repairAttempt, step.note.repaired], [1, true], "a new turn allows new attempts");
  step = advanceFidelityRepair(step.entry, "turn-2", true);
  assert.equal(step.note.repaired, false, "a repeated match is not a second repair");
  assert.equal(step.entry.repaired, true);
});

test("saveDraftTextFile writes regular files, enforces revision checks, and blocks escaping links and junctions", async (t) => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "pack-store-path-safety-"));
  try {
    const userDataDir = path.join(tempRoot, "user-data");
    const outsideDir = path.join(tempRoot, "outside");
    await mkdir(userDataDir, { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    const outsideFile = path.join(outsideDir, "secret.txt");
    await writeFile(outsideFile, "untouched", "utf8");

    const store = new PackStore(userDataDir);
    const workspace = makeWorkspace([]);
    await store.saveBrief(workspace, {
      workspaceRevision: 0,
      candidateId: null,
      candidateRevision: null,
      candidateHash: null,
    });
    const workspaceDir = store.workspaceDirectory(workspace.workspaceId);

    const savedNested = await store.saveDraftTextFile(
      workspace.workspaceId,
      "src/components/Button.tsx",
      "export const Button = () => null;\n",
      "0",
    );
    assert.equal(savedNested.workspaceRevision, "1");
    assert.equal(
      await readFile(path.join(workspaceDir, "src", "components", "Button.tsx"), "utf8"),
      "export const Button = () => null;\n",
    );

    await assert.rejects(
      store.saveDraftTextFile(workspace.workspaceId, "src/components/Button.tsx", "stale", "0"),
      /Reload before saving/i,
    );

    for (const unsafePath of ["", "../outside/escape.txt", "src/../outside/escape.txt", "C:\\escape.txt", "src/file.txt:ads", "src/"]) {
      await assert.rejects(
        store.saveDraftTextFile(workspace.workspaceId, unsafePath, "blocked", "1"),
        /escapes the workspace root/i,
      );
    }

    await t.test("blocks directory junction or directory symlink escape", async () => {
      const linkDir = path.join(workspaceDir, "linked-dir");
      await symlink(outsideDir, linkDir, process.platform === "win32" ? "junction" : "dir");

      await assert.rejects(
        store.saveDraftTextFile(workspace.workspaceId, "linked-dir/escape.txt", "pwned", "1"),
        /Symbolic links and reparse points are not allowed/i,
      );
      await assert.rejects(
        store.saveDraftTextFile(workspace.workspaceId, "linked-dir/nested/escape.txt", "pwned", "1"),
        /Symbolic links and reparse points are not allowed/i,
      );
      await assert.rejects(readFile(path.join(outsideDir, "escape.txt"), "utf8"), /ENOENT/);
      await assert.rejects(readFile(path.join(outsideDir, "nested", "escape.txt"), "utf8"), /ENOENT/);
    });

    await t.test("blocks file symlink escape when supported", async (subtest) => {
      const linkFile = path.join(workspaceDir, "linked-file.txt");
      try {
        await symlink(outsideFile, linkFile, "file");
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && (error.code === "EPERM" || error.code === "EACCES")) {
          subtest.skip("File symlinks require elevated privileges or Developer Mode on this host.");
          return;
        }
        throw error;
      }

      await assert.rejects(
        store.saveDraftTextFile(workspace.workspaceId, "linked-file.txt", "pwned", "1"),
        /Symbolic links and reparse points are not allowed/i,
      );
      assert.equal(await readFile(outsideFile, "utf8"), "untouched");
    });

    assert.equal((await store.loadWorkspace(workspace.workspaceId))?.snapshot.revision, 1);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
