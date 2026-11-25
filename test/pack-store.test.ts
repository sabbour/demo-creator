import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { BuildOptions, BuildResult } from "esbuild";
import { stringify as stringifyYaml } from "yaml";
import { PackBuildService } from "../src/main/pack-build-service.js";
import { PackCreatorService } from "../src/main/pack-creator-service.js";
import { PackStore, type PackStoreFileSystem } from "../src/main/pack-store.js";
import { stringifyPackManifestYaml } from "../src/shared/pack-validation.js";
import { createPackIntakeState } from "../src/shared/pack-intake.js";
import {
  createPackChatState,
  resolvePackChoiceRequestSchemaV1,
} from "../src/shared/pack-chat.js";
import {
  makeBinding,
  makeCandidate,
  makeEvidenceMap,
  makeReview,
  makeWorkspace,
  sha256,
} from "./pack-creator-fixtures.js";
import type { PackEvidenceReceiptV1 } from "../src/shared/packs.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";

class MemoryFileSystem implements PackStoreFileSystem {
  private readonly directories = new Set<string>();
  private readonly files = new Map<string, Buffer>();
  failNextWorkspaceRename = false;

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
    const contents = this.files.get(path.resolve(file));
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
    if (this.failNextWorkspaceRename && path.basename(to) === "workspace.json") {
      this.failNextWorkspaceRename = false;
      throw Object.assign(new Error("Synthetic workspace replacement failure."), { code: "EIO" });
    }
    const contents = this.files.get(from);
    if (!contents) throw Object.assign(new Error("Missing staged file."), { code: "ENOENT" });
    if (!this.directories.has(path.dirname(to))) throw new Error("Target directory is missing.");
    this.files.delete(from);
    this.files.set(to, contents);
  }

  async unlink(file: string): Promise<void> {
    const key = path.resolve(file);
    if (!this.files.delete(key)) throw Object.assign(new Error("Missing file."), { code: "ENOENT" });
  }
}

async function waitFor(service: PackCreatorService): Promise<PackWorkspaceSnapshotV1> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const snapshot = service.currentSnapshot();
    if (snapshot.request?.status === "completed") return snapshot;
    if (snapshot.request?.status === "failed") assert.fail("Pack candidate generation failed.");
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

  const listed = await store.listWorkspaces();
  assert.equal(listed.length, 1);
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
  missingFidelity.evidencePaths = [missingReport.manifest.references[0]!.filePath];
  missingReport.files = missingReport.files.filter((file) => file.path !== "checks/fidelity.json");
  missingReport.manifest.files = missingReport.manifest.files.filter((file) => file.path !== "checks/fidelity.json");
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
