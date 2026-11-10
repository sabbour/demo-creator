import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ChatMetadataStore, projectContextForMetadata } from "../src/main/chat-metadata-store.js";
import { ChatService } from "../src/main/chat-service.js";
import type { CopilotService } from "../src/main/copilot.js";
import { ExternalProjectEditError, ProjectStore } from "../src/main/project-store.js";
import {
  buildStoryDiff,
  defaultChatUiState,
  type ChatUiState
} from "../src/shared/chat.js";
import { a2uiCatalogId } from "../src/shared/a2ui.js";
import type { Story } from "../src/shared/model.js";
import { parseProjectYaml, stringifyProjectYaml } from "../src/shared/validation.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

type ChatResponder = (prompt: string) => Promise<unknown>;
type ChatBatchResponder = (prompt: string) => Promise<unknown>;

function fakeCopilot(responder?: ChatResponder): {
  copilot: CopilotService;
  prompts: string[];
  setResponder: (next: ChatResponder) => void;
  setBatchResponder: (next: ChatBatchResponder) => void;
} {
  const prompts: string[] = [];
  let respond: ChatResponder = responder ?? (async (prompt) => {
    const payload = JSON.parse(prompt) as { story: Story };
    const story = structuredClone(payload.story);
    story.cues[0]!.narration = "A revised introduction.";
    return { story, a2uiMessages: [] };
  });
  let respondBatch: ChatBatchResponder = async (prompt) => {
    const payload = JSON.parse(prompt) as { editions: Array<{ editionId: string; story: Story }> };
    return {
      message: "Suggested story updates.",
      editions: payload.editions.map(({ editionId, story }) => {
        const revised = structuredClone(story);
        revised.cues[0]!.narration = `Revised ${editionId}.`;
        return { editionId, story: revised };
      })
    };
  };
  const copilot = {
    isModelAvailable: (modelId: string) => modelId === "model-1",
    getModelChoice: () => undefined,
    generateDescriptionChat: async (description: string) => {
      prompts.push(description);
      return { message: "Review the proposed changes.", story: await respond(description), a2uiMessages: [] };
    },
    generateChat: async (prompt: string) => {
      prompts.push(prompt);
      return { message: "Review the proposed changes.", ...await respond(prompt) as object };
    },
    generateChatBatch: async (prompt: string) => {
      prompts.push(prompt);
      return await respondBatch(prompt);
    },
    retireCanvasOwner: async () => {}
  } as unknown as CopilotService;
  return {
    copilot,
    prompts,
    setResponder: (next) => {
      respond = next;
    },
    setBatchResponder: (next) => {
      respondBatch = next;
    }
  };
}

async function setupProject(renameFile?: typeof rename): Promise<{
  directory: string;
  projectDirectory: string;
  projectFile: string;
  store: ProjectStore;
  version: string;
  testDirectory: Awaited<ReturnType<typeof makeTestDirectory>>;
}> {
  const testDirectory = await makeTestDirectory();
  const projectDirectory = path.join(testDirectory.path, "project");
  await mkdir(projectDirectory);
  const store = new ProjectStore(renameFile);
  const created = await store.create(projectDirectory, sampleProject());
  return {
    directory: testDirectory.path,
    projectDirectory,
    projectFile: path.join(projectDirectory, "demo.yaml"),
    store,
    version: created.snapshot.version,
    testDirectory
  };
}

function addSecondEdition(project: ReturnType<ProjectStore["getSavedProject"]>): void {
  project.editions.push({
    schemaVersion: 1,
    id: "edition-2",
    name: "Other edition",
    referenceIds: [],
    reviewState: "reviewed",
    story: { cues: [{ id: "cue-2", narration: "Keep this story.", actions: [] }] }
  });
}

function addThirdEdition(project: ReturnType<ProjectStore["getSavedProject"]>): void {
  project.editions.push({
    schemaVersion: 1,
    id: "edition-3",
    name: "Third edition",
    referenceIds: [],
    reviewState: "reviewed",
    story: { cues: [{ id: "cue-3", narration: "Keep the third story.", actions: [] }] }
  });
}

function makeChatService(...args: ConstructorParameters<typeof ChatService>): ChatService {
  const [store, copilot, resourceBusy, onStream, authorizeProjectApply] = args;
  return new ChatService(store, copilot, resourceBusy, onStream, authorizeProjectApply ?? (async () => {}));
}

test("single and batch Apply authorize exact project facts before saving", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const saveProject = setup.store.save.bind(setup.store);
    let saveCalls = 0;
    setup.store.save = async (value, expectedVersion) => {
      saveCalls += 1;
      return saveProject(value, expectedVersion);
    };
    const authorizations: Array<{ projectId: string; facts: object }> = [];
    const chat = new ChatService(setup.store, fakeCopilot().copilot, undefined, undefined,
      async (projectId, facts, stillCurrent) => {
        assert.equal(stillCurrent(), true);
        assert.equal(saveCalls, authorizations.length, "Authorization must finish before the project save.");
        authorizations.push({ projectId, facts: structuredClone(facts) });
      });

    const preview = await chat.prepareRequest("Revise the opening.", "edition-1", "model-1");
    const candidate = await chat.sendPreparedRequest(preview.consentId);
    const applied = await chat.applyCandidate(candidate.candidateId);
    assert.deepEqual(authorizations[0], {
      projectId: project.id,
      facts: {
        kind: "project.apply",
        format: "story-v1",
        projectId: project.id,
        targetIds: ["edition-1"],
        currentTargetIds: ["edition-1", "edition-2"],
        expectedRevision: saved.version,
        currentRevision: saved.version,
        proposalDigestValid: true
      }
    });
    assert.equal(saveCalls, 1);

    const batchPreview = await chat.prepareBatchRequest(
      "Revise both editions.",
      ["edition-1", "edition-2"],
      "model-1",
      applied.snapshot.version
    );
    const batchCandidate = await chat.sendPreparedBatchRequest(batchPreview.consentId);
    await chat.applyBatchCandidate(batchCandidate.candidateId);
    assert.deepEqual(authorizations[1], {
      projectId: project.id,
      facts: {
        kind: "project.apply",
        format: "story-v1",
        projectId: project.id,
        targetIds: ["edition-1", "edition-2"],
        currentTargetIds: ["edition-1", "edition-2"],
        expectedRevision: applied.snapshot.version,
        currentRevision: applied.snapshot.version,
        proposalDigestValid: true
      }
    });
    assert.equal(saveCalls, 2);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("Apply fails closed when project authorization is not wired", async () => {
  const setup = await setupProject();
  try {
    const chat = new ChatService(setup.store, fakeCopilot().copilot);
    const preview = await chat.prepareRequest("Revise the opening.", "edition-1", "model-1");
    const candidate = await chat.sendPreparedRequest(preview.consentId);
    const beforeApply = await readFile(setup.projectFile);

    await assert.rejects(chat.applyCandidate(candidate.candidateId), /authorization is unavailable/);
    assert.deepEqual(await readFile(setup.projectFile), beforeApply);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("buildStoryDiff matches a cross-cue action move and reports its field edits", () => {
  const before: Story = {
    cues: [
      {
        id: "cue-source",
        narration: "Source.",
        actions: [{ id: "action-1", kind: "click", summary: "Open", target: "#old" }]
      },
      { id: "cue-destination", narration: "Destination.", actions: [] }
    ]
  };
  const after: Story = {
    cues: [
      { id: "cue-source", narration: "Source.", actions: [] },
      {
        id: "cue-destination",
        narration: "Destination.",
        actions: [{ id: "action-1", kind: "type", summary: "Enter text", target: "#new" }]
      }
    ]
  };

  assert.deepEqual(buildStoryDiff(before, after), [
    {
      id: "action:action-1:order",
      kind: "moved",
      subject: "action",
      cueId: "cue-source",
      actionId: "action-1",
      label: "Action action-1 in cue cue-source location",
      before: "Cue cue-source, action position 1",
      after: "Cue cue-destination, action position 1"
    },
    {
      id: "action:action-1:kind",
      kind: "changed",
      subject: "action",
      cueId: "cue-source",
      actionId: "action-1",
      label: "Action action-1 in cue cue-source kind",
      before: "click",
      after: "type"
    },
    {
      id: "action:action-1:summary",
      kind: "changed",
      subject: "action",
      cueId: "cue-source",
      actionId: "action-1",
      label: "Action action-1 in cue cue-source summary",
      before: "Open",
      after: "Enter text"
    },
    {
      id: "action:action-1:target",
      kind: "changed",
      subject: "action",
      cueId: "cue-source",
      actionId: "action-1",
      label: "Action action-1 in cue cue-source target",
      before: "#old",
      after: "#new"
    }
  ]);
});

test("description-only draft uses the shared candidate Apply, Discard and guarded Undo pipeline", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    project.description = "Only this description may leave the app.";
    project.editions[0]!.reviewState = "reviewed";
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const generated: Story = { cues: [{ id: "new-cue", narration: "A new plan.", actions: [] }] };
    const copilot = fakeCopilot(async () => generated);
    const chat = makeChatService(setup.store, copilot.copilot);
    const edition = project.editions[0]!;
    const originalYaml = await readFile(setup.projectFile);
    const result = await chat.generateDescriptionDraft(edition.id, "model-1", saved.version);
    assert.deepEqual(copilot.prompts, [project.description]);
    assert.equal(result.details.prompt, project.description);
    assert.equal(result.details.editionId, edition.id);
    assert.equal(result.details.projectVersion, saved.version);
    assert.equal("sourceFilePath" in result.details, false);
    assert.deepEqual([...(result.details.responseSchema.required as string[])].sort(), ["a2uiMessages", "message", "story"]);
    assert.deepEqual(await readFile(setup.projectFile), originalYaml);
    assert.deepEqual(result.candidate.story, generated);
    assert.equal("descriptionOnly" in result.candidate, false);
    const applied = await chat.applyCandidate(result.candidate.candidateId);
    assert.deepEqual(applied.snapshot.project.editions[0]!.story, generated);
    assert.deepEqual(applied.snapshot.project.editions[1], project.editions[1]);
    const undone = await chat.undoChange(applied.undoId);
    assert.deepEqual(undone.snapshot.project.editions[0]!.story, edition.story);
    assert.equal(undone.snapshot.project.editions[0]!.reviewState, "reviewed");
    const second = await chat.generateDescriptionDraft(edition.id, "model-1", undone.snapshot.version);
    chat.discardCandidate(second.candidate.candidateId);
    await assert.rejects(() => chat.applyCandidate(second.candidate.candidateId), /no longer active/);
    assert.deepEqual(setup.store.getSavedProject().editions[0]!.story, edition.story);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("description-only stale Apply refreshes the comparison before a second explicit Apply", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    project.description = "Only this saved description may leave the app.";
    project.editions[0]!.reviewState = "reviewed";
    const saved = await setup.store.save(project, setup.version);
    const generated: Story = { cues: [{ id: "new-cue", narration: "Generated plan.", actions: [] }] };
    const prompts: string[] = [];
    const copilot = {
      isModelAvailable: (modelId: string) => modelId === "model-1",
      getModelChoice: () => undefined,
      generateDescriptionChat: async (description: string) => {
        prompts.push(description);
        return {
          message: "Review the proposed changes.",
          story: generated,
          a2uiMessages: [
            {
              version: "1.0",
              createSurface: { surfaceId: "surface", catalogId: a2uiCatalogId }
            },
            {
              version: "1.0",
              updateComponents: {
                surfaceId: "surface",
                components: [
                  { id: "root", component: "Column", children: ["button"] },
                  {
                    id: "button",
                    component: "Button",
                    child: "label",
                    action: {
                      functionCall: {
                        "@call": "reviewStory",
                        catalogId: a2uiCatalogId,
                        args: {}
                      }
                    }
                  },
                  { id: "label", component: "Text", text: "Review in editor" }
                ]
              }
            }
          ]
        };
      }
    } as unknown as CopilotService;
    const chat = makeChatService(setup.store, copilot);
    const result = await chat.generateDescriptionDraft("edition-1", "model-1", saved.version);
    const candidate = result.candidate;
    assert.ok(candidate.a2uiSurface);

    const manual = setup.store.getSavedProject();
    manual.name = "Manual project name.";
    manual.editions[0]!.story.cues[0]!.narration = "Manual story edit.";
    manual.editions[0]!.reviewState = "draft";
    const manualSave = await setup.store.save(manual, candidate.projectVersion);
    chat.invalidateForProjectWrite();
    const beforeFirstApply = await readFile(setup.projectFile);

    await assert.rejects(
      () => chat.applyCandidate(candidate.candidateId),
      /The plan changed since this comparison/
    );
    assert.deepEqual(await readFile(setup.projectFile), beforeFirstApply);

    const refreshed = await chat.refreshCandidate(candidate.candidateId);
    assert.equal(refreshed.projectVersion, manualSave.version);
    assert.deepEqual(refreshed.story, generated);
    assert.deepEqual(refreshed.diff, buildStoryDiff(manual.editions[0]!.story, generated));
    assert.equal(refreshed.a2uiSurface, undefined);
    assert.deepEqual(await readFile(setup.projectFile), beforeFirstApply);
    await assert.rejects(
      () => chat.authorizeA2UIAction(candidate.requestId, candidate.projectVersion, "reviewStory"),
      /no longer available/
    );
    assert.deepEqual(prompts, [project.description]);

    const applied = await chat.applyCandidate(refreshed.candidateId);
    assert.equal(applied.snapshot.project.name, manual.name);
    assert.deepEqual(applied.snapshot.project.editions[0]!.story, generated);
    assert.equal(applied.snapshot.project.editions[0]!.reviewState, "draft");
    const undone = await chat.undoChange(applied.undoId);
    assert.equal(undone.snapshot.project.name, manual.name);
    assert.deepEqual(undone.snapshot.project.editions[0]!.story, manual.editions[0]!.story);
    assert.equal(undone.snapshot.project.editions[0]!.reviewState, "draft");
    assert.deepEqual(prompts, [project.description]);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("description-only proposals reject a different project file or changed description", async () => {
  for (const mismatch of ["project-file", "description"] as const) {
    const setup = await setupProject();
    try {
      const project = setup.store.getSavedProject();
      project.description = "Bound source description.";
      const saved = await setup.store.save(project, setup.version);
      const fake = fakeCopilot(async () => ({
        cues: [{ id: "new-cue", narration: "Generated plan.", actions: [] }]
      }));
      const chat = makeChatService(setup.store, fake.copilot);
      const { candidate } = await chat.generateDescriptionDraft("edition-1", "model-1", saved.version);
      const originalYaml = await readFile(setup.projectFile);

      if (mismatch === "project-file") {
        const copiedDirectory = path.join(setup.testDirectory.path, "copied-project");
        await mkdir(copiedDirectory);
        const copiedFile = path.join(copiedDirectory, "demo.yaml");
        await writeFile(copiedFile, originalYaml);
        const copied = await setup.store.open(copiedFile);
        assert.equal(copied.version, candidate.projectVersion);
        assert.equal(setup.store.getOpenProjectContext().project.id, candidate.projectId);
        await assert.rejects(
          () => chat.applyCandidate(candidate.candidateId),
          /project or its description changed/
        );
        assert.deepEqual(await readFile(copiedFile), originalYaml);
        assert.deepEqual(await readFile(setup.projectFile), originalYaml);
      } else {
        const changed = setup.store.getSavedProject();
        changed.description = "A different saved description.";
        await setup.store.save(changed, candidate.projectVersion);
        chat.invalidateForProjectWrite();
        const changedYaml = await readFile(setup.projectFile);
        await assert.rejects(
          () => chat.refreshCandidate(candidate.candidateId),
          /project or its description changed/
        );
        assert.deepEqual(await readFile(setup.projectFile), changedYaml);
        await assert.rejects(
          () => chat.applyCandidate(candidate.candidateId),
          /no longer active/
        );
      }
      assert.deepEqual(fake.prompts, ["Bound source description."]);
    } finally {
      await setup.testDirectory.cleanup();
    }
  }
});

test("ordinary candidates refresh after unrelated project saves while batch candidates stay stale", async () => {
  const setup = await setupProject();
  try {
    const initial = setup.store.getSavedProject();
    addSecondEdition(initial);
    await setup.store.save(initial, setup.version);
    const copilot = fakeCopilot(async (prompt) => {
      const story = structuredClone((JSON.parse(prompt) as { story: Story }).story);
      story.cues[0]!.narration = "A revised introduction.";
      return {
        story,
        a2uiMessages: [
          {
            version: "1.0",
            createSurface: { surfaceId: "surface", catalogId: a2uiCatalogId }
          },
          {
            version: "1.0",
            updateComponents: {
              surfaceId: "surface",
              components: [
                { id: "root", component: "Column", children: ["button"] },
                {
                  id: "button",
                  component: "Button",
                  child: "label",
                  action: {
                    functionCall: {
                      "@call": "reviewStory",
                      catalogId: a2uiCatalogId,
                      args: {}
                    }
                  }
                },
                { id: "label", component: "Text", text: "Review in editor" }
              ]
            }
          }
        ]
      };
    });
    const chat = makeChatService(setup.store, copilot.copilot);
    const preview = await chat.prepareRequest("Change the introduction.", "edition-1", "model-1");
    const ordinary = await chat.sendPreparedRequest(preview.consentId);
    assert.ok(ordinary.a2uiSurface);

    const savedProject = setup.store.getSavedProject();
    savedProject.name = "Ordinary proposal source changed.";
    const saved = await setup.store.save(savedProject, ordinary.projectVersion);
    chat.invalidateForProjectWrite();
    await assert.rejects(() => chat.authorizeA2UIAction(
      ordinary.requestId,
      ordinary.projectVersion,
      "reviewStory"
    ), /no longer available/);

    const refreshed = await chat.refreshCandidate(ordinary.candidateId);
    assert.equal(refreshed.candidateId, ordinary.candidateId);
    assert.equal(refreshed.projectVersion, saved.version);
    assert.deepEqual(refreshed.story, ordinary.story);
    assert.deepEqual(refreshed.diff, ordinary.diff);
    assert.equal(refreshed.a2uiSurface, undefined);
    const applied = await chat.applyCandidate(refreshed.candidateId);
    assert.equal(applied.snapshot.project.name, savedProject.name);
    assert.deepEqual(applied.snapshot.project.editions[0]!.story, refreshed.story);
    assert.deepEqual(applied.snapshot.project.editions[1], savedProject.editions[1]);
    assert.equal(copilot.prompts.length, 1);

    const batchPreview = await chat.prepareBatchRequest(
      "Change both stories.",
      ["edition-1", "edition-2"],
      "model-1",
      applied.snapshot.version
    );
    const batch = await chat.sendPreparedBatchRequest(batchPreview.consentId);
    const changedAgain = setup.store.getSavedProject();
    changedAgain.name = "Batch proposal source changed.";
    await setup.store.save(changedAgain, batch.projectVersion);
    chat.invalidateForProjectWrite();
    await assert.rejects(
      () => chat.refreshBatchCandidate(batch.candidateId),
      /no longer active/
    );
    assert.equal(setup.store.getSavedProject().name, changedAgain.name);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("ordinary candidate refresh rejects a changed target story", async () => {
  const setup = await setupProject();
  try {
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const preview = await chat.prepareRequest("Change the introduction.", "edition-1", "model-1");
    const candidate = await chat.sendPreparedRequest(preview.consentId);
    const changedProject = setup.store.getSavedProject();
    changedProject.editions[0]!.story.cues[0]!.narration = "A manual story edit.";
    const saved = await setup.store.save(changedProject, candidate.projectVersion);
    chat.invalidateForProjectWrite();
    const savedYaml = await readFile(setup.projectFile);

    await assert.rejects(
      () => chat.refreshCandidate(candidate.candidateId),
      /selected story changed/
    );
    await assert.rejects(
      () => chat.applyCandidate(candidate.candidateId),
      /no longer active/
    );
    assert.deepEqual(await readFile(setup.projectFile), savedYaml);
    assert.equal(setup.store.getOpenProjectContext().version, saved.version);
    assert.equal(copilot.prompts.length, 1);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("ordinary candidates cannot refresh or apply on a same-ID project copy", async () => {
  for (const operation of ["refresh", "apply"] as const) {
    const setup = await setupProject();
    try {
      const chat = makeChatService(setup.store, fakeCopilot().copilot);
      const preview = await chat.prepareRequest("Change the introduction.", "edition-1", "model-1");
      const candidate = await chat.sendPreparedRequest(preview.consentId);
      const originalYaml = await readFile(setup.projectFile);
      const copiedDirectory = path.join(setup.testDirectory.path, "copied-project");
      await mkdir(copiedDirectory);
      const copiedFile = path.join(copiedDirectory, "demo.yaml");
      await writeFile(copiedFile, originalYaml);
      const copied = await setup.store.open(copiedFile);
      assert.equal(copied.version, candidate.projectVersion);
      assert.equal(setup.store.getOpenProjectContext().project.id, candidate.projectId);

      if (operation === "refresh") {
        await assert.rejects(
          () => chat.refreshCandidate(candidate.candidateId),
          /proposal is stale/
        );
      } else {
        await assert.rejects(
          () => chat.applyCandidate(candidate.candidateId),
          /different project file/
        );
      }

      assert.deepEqual(await readFile(copiedFile), originalYaml);
      assert.deepEqual(await readFile(setup.projectFile), originalYaml);
    } finally {
      await setup.testDirectory.cleanup();
    }
  }
});

test("description draft blocks stale versions, wrong models and changed results", async () => {
  const setup = await setupProject();
  try {
    const generated: Story = { cues: [{ id: "new-cue", narration: "A new plan.", actions: [] }] };
    const copilot = fakeCopilot(async () => generated);
    const chat = makeChatService(setup.store, copilot.copilot);
    const editionId = setup.store.getSavedProject().editions[0]!.id;
    await assert.rejects(() => chat.generateDescriptionDraft(editionId, "model-1", "0".repeat(64)), /project changed/);
    await assert.rejects(() => chat.generateDescriptionDraft(editionId, "auto", setup.version), /available model/);
    await assert.rejects(() => chat.generateDescriptionDraft("missing", "model-1", setup.version), /edition no longer exists/);
    assert.deepEqual(copilot.prompts, []);
    const project = setup.store.getSavedProject();
    project.description = "Generate this plan.";
    const restored = await setup.store.save(project, setup.version);
    copilot.setResponder(async () => {
      const changed = setup.store.getSavedProject();
      changed.description = "Changed while generating.";
      await setup.store.save(changed, restored.version);
      return generated;
    });
    await assert.rejects(() => chat.generateDescriptionDraft(editionId, "model-1", restored.version), /changed|reload/i);
    assert.deepEqual(setup.store.getSavedProject().editions[0]!.story, project.editions[0]!.story);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("chat sends only the consented message and selected edition story, then applies and undoes a reviewed replacement", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    project.editions[0]!.reviewState = "reviewed";
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const selected = setup.store.getSavedProject().editions[0]!;
    const originalYaml = await readFile(setup.projectFile);
    const message = "Make the opening cue simpler.";
    const preview = await chat.prepareRequest(message, selected.id, "model-1");

    assert.deepEqual(JSON.parse(preview.prompt), { message, story: selected.story });
    assert.deepEqual(Object.keys(JSON.parse(preview.prompt) as object).sort(), ["message", "story"]);
    assert.equal(preview.editionName, selected.name);
    assert.equal(preview.projectVersion, saved.version);
    await assert.rejects(() => chat.sendPreparedRequest("wrong-consent"), /approval is missing/);

    const candidate = await chat.sendPreparedRequest(preview.consentId);
    assert.equal(copilot.prompts.length, 1);
    assert.equal(copilot.prompts[0], preview.prompt);
    assert.deepEqual(await readFile(setup.projectFile), originalYaml);
    assert.ok(candidate.diff.some((entry) => entry.cueId === "cue-1"));

    const applied = await chat.applyCandidate(candidate.candidateId);
    const afterApply = parseProjectYaml(await readFile(setup.projectFile, "utf8"));
    assert.equal(afterApply.editions[0]?.story.cues[0]?.narration, "A revised introduction.");
    assert.equal(afterApply.editions[0]?.reviewState, "draft");
    assert.deepEqual(afterApply.editions[1], project.editions[1]);
    assert.equal(afterApply.name, project.name);
    await assert.rejects(
      () => chat.applyCandidate(candidate.candidateId),
      /no longer active/
    );

    const undone = await chat.undoChange(applied.undoId);
    const afterUndo = parseProjectYaml(await readFile(setup.projectFile, "utf8"));
    assert.deepEqual(afterUndo.editions[0]?.story, selected.story);
    assert.equal(afterUndo.editions[0]?.reviewState, "reviewed");
    assert.equal(undone.snapshot.version, setup.store.getOpenProjectContext().version);
    await assert.rejects(() => chat.undoChange(applied.undoId), /Undo is no longer available/);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("batch chat applies A and B in one save, leaves C unchanged, and undoes the whole batch", async () => {
  let failRename = false;
  const setup = await setupProject(async (source, destination) => {
    if (failRename) {
      failRename = false;
      throw new Error("Forced batch replacement failure.");
    }
    await rename(source, destination);
  });
  try {
    const project = setup.store.getSavedProject();
    project.editions[0]!.reviewState = "reviewed";
    addSecondEdition(project);
    addThirdEdition(project);
    project.references.push({
      id: "reference-1",
      kind: "webPage",
      uri: "https://example.test/guide",
      title: "Guide",
      notes: "Saved reference notes."
    });
    project.editions[0]!.referenceIds = ["reference-1"];
    project.editions[2]!.referenceIds = ["reference-1"];
    const saved = await setup.store.save(project, setup.version);
    const originalProject = setup.store.getSavedProject();
    const originalYaml = await readFile(setup.projectFile);
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const saveProject = setup.store.save.bind(setup.store);
    let saveCalls = 0;
    setup.store.save = async (value, expectedVersion) => {
      saveCalls += 1;
      return saveProject(value, expectedVersion);
    };

    const message = "Simplify editions A and B.";
    const preview = await chat.prepareBatchRequest(
      message,
      ["edition-1", "edition-2"],
      "model-1",
      saved.version
    );
    assert.deepEqual(JSON.parse(preview.prompt), {
      message,
      editions: [
        { editionId: "edition-1", story: originalProject.editions[0]!.story },
        { editionId: "edition-2", story: originalProject.editions[1]!.story }
      ]
    });
    assert.deepEqual(preview.editions.map(({ editionId }) => editionId), ["edition-1", "edition-2"]);
    assert.equal(preview.projectVersion, saved.version);
    assert.equal("sourceFilePath" in preview, false);
    assert.equal(preview.prompt.includes(setup.projectFile), false);
    assert.deepEqual(await readFile(setup.projectFile), originalYaml);

    const candidate = await chat.sendPreparedBatchRequest(preview.consentId);
    assert.deepEqual(copilot.prompts, [preview.prompt]);
    assert.deepEqual(candidate.editions.map(({ editionId }) => editionId), ["edition-1", "edition-2"]);
    assert.equal("projectFilePath" in candidate, false);
    await assert.rejects(
      () => chat.sendPreparedBatchRequest(preview.consentId),
      /approval is missing or no longer active/
    );
    assert.deepEqual(copilot.prompts, [preview.prompt], "A consumed batch approval must not replay the SDK request.");

    failRename = true;
    await assert.rejects(
      () => chat.applyBatchCandidate(candidate.candidateId),
      /Forced batch replacement failure/
    );
    assert.deepEqual(await readFile(setup.projectFile), originalYaml);
    assert.equal(saveCalls, 1);

    const refreshed = await chat.refreshBatchCandidate(candidate.candidateId);
    const applied = await chat.applyBatchCandidate(refreshed.candidateId);
    assert.equal(saveCalls, 2);
    const afterApply = parseProjectYaml(await readFile(setup.projectFile, "utf8"));
    assert.equal(afterApply.editions[0]?.story.cues[0]?.narration, "Revised edition-1.");
    assert.equal(afterApply.editions[1]?.story.cues[0]?.narration, "Revised edition-2.");
    assert.deepEqual(afterApply.editions[2], originalProject.editions[2]);
    assert.deepEqual(afterApply.editions.map(({ referenceIds }) => referenceIds),
      originalProject.editions.map(({ referenceIds }) => referenceIds));
    assert.deepEqual(afterApply.references, originalProject.references);
    assert.equal(afterApply.editions[0]?.reviewState, "draft");
    assert.equal(afterApply.editions[1]?.reviewState, "draft");
    await assert.rejects(
      () => chat.applyBatchCandidate(candidate.candidateId),
      /no longer active/
    );
    assert.equal(saveCalls, 2);

    const appliedYaml = await readFile(setup.projectFile);
    failRename = true;
    await assert.rejects(() => chat.undoBatchChange(applied.undoId), /Forced batch replacement failure/);
    assert.deepEqual(await readFile(setup.projectFile), appliedYaml);
    assert.equal(saveCalls, 3);

    const undone = await chat.undoBatchChange(applied.undoId);
    assert.equal(saveCalls, 4);
    assert.deepEqual(undone.snapshot.project, originalProject);
    assert.deepEqual(parseProjectYaml(await readFile(setup.projectFile, "utf8")), originalProject);
    await assert.rejects(() => chat.undoBatchChange(applied.undoId), /no longer available/);
    assert.equal(saveCalls, 4);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("selected Reference context does not change batch targets or edition links", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    project.references.push({
      id: "reference-1",
      kind: "webPage",
      uri: "https://example.test/guide",
      notes: "Saved reference notes."
    });
    project.editions[0]!.referenceIds = ["reference-1"];
    const saved = await setup.store.save(project, setup.version);
    const before = setup.store.getSavedProject();
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const references = [{
      referenceId: "reference-1",
      representation: { type: "text" as const, content: "Saved reference notes." }
    }];
    const preview = await chat.prepareBatchRequest(
      "Use the reference as context for A and B.",
      ["edition-1", "edition-2"],
      "model-1",
      saved.version,
      undefined,
      references
    );
    const payload = JSON.parse(preview.prompt) as {
      message: string;
      editions: Array<{ editionId: string; story: Story }>;
      references: typeof references;
    };
    assert.deepEqual(payload.editions.map(({ editionId }) => editionId), ["edition-1", "edition-2"]);
    assert.deepEqual(payload.references, references);
    assert.deepEqual(preview.references, references);
    assert.equal(preview.projectVersion, saved.version);

    const candidate = await chat.sendPreparedBatchRequest(preview.consentId);
    assert.deepEqual(candidate.editions.map(({ editionId }) => editionId), ["edition-1", "edition-2"]);
    assert.equal(candidate.message, "Suggested story updates.");
    const applied = await chat.applyBatchCandidate(candidate.candidateId);
    assert.deepEqual(applied.snapshot.project.references, before.references);
    assert.deepEqual(
      applied.snapshot.project.editions.map(({ referenceIds }) => referenceIds),
      before.editions.map(({ referenceIds }) => referenceIds)
    );
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("one target with a selected Reference uses one atomic batch Apply and Undo", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    project.references.push({
      id: "reference-1",
      kind: "webPage",
      uri: "https://example.test/guide",
      notes: "Saved reference notes."
    });
    const saved = await setup.store.save(project, setup.version);
    const before = setup.store.getSavedProject();
    const originalYaml = await readFile(setup.projectFile);
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const message = "Use the selected Reference for edition one.";
    const references = [{
      referenceId: "reference-1",
      representation: { type: "text" as const, content: "Saved reference notes." }
    }];
    const preview = await chat.prepareBatchRequest(
      message,
      ["edition-1"],
      "model-1",
      saved.version,
      undefined,
      references
    );
    assert.deepEqual(JSON.parse(preview.prompt), {
      message,
      editions: [{ editionId: "edition-1", story: before.editions[0]!.story }],
      references
    });
    assert.deepEqual(preview.references, references);

    const saveProject = setup.store.save.bind(setup.store);
    let saveCalls = 0;
    setup.store.save = async (value, expectedVersion) => {
      saveCalls += 1;
      return saveProject(value, expectedVersion);
    };
    const candidate = await chat.sendPreparedBatchRequest(preview.consentId);
    assert.deepEqual(candidate.editions.map(({ editionId }) => editionId), ["edition-1"]);
    assert.equal(candidate.message, "Suggested story updates.");
    assert.deepEqual(await readFile(setup.projectFile), originalYaml,
      "A one-target Reference response must not change the saved project before Apply.");

    const applied = await chat.applyBatchCandidate(candidate.candidateId);
    assert.equal(saveCalls, 1, "One batch Apply must call ProjectStore.save once.");
    const expected = structuredClone(before);
    const target = expected.editions.find((edition) => edition.id === "edition-1");
    assert.ok(target);
    target.story.cues[0]!.narration = "Revised edition-1.";
    target.reviewState = "draft";
    assert.deepEqual(applied.snapshot.project, expected);
    assert.deepEqual(await parseProjectYaml(await readFile(setup.projectFile, "utf8")), expected);
    assert.deepEqual(
      applied.snapshot.project.editions.find((edition) => edition.id === "edition-2"),
      before.editions.find((edition) => edition.id === "edition-2"),
      "The unselected edition must remain unchanged."
    );

    const undone = await chat.undoBatchChange(applied.undoId);
    assert.equal(saveCalls, 2, "One batch Undo must call ProjectStore.save once.");
    assert.deepEqual(undone.snapshot.project, before);
    assert.deepEqual(parseProjectYaml(await readFile(setup.projectFile, "utf8")), before);
    await assert.rejects(() => chat.undoBatchChange(applied.undoId), /no longer available/);
    assert.equal(saveCalls, 2);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("batch requests reject malformed, duplicate, missing, and stale stable targets", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);

    const changedDisclosure = setup.store.getSavedProject();
    changedDisclosure.name = "Changed after disclosure.";
    const refreshed = await setup.store.save(changedDisclosure, saved.version);
    await assert.rejects(
      () => chat.prepareBatchRequest(
        "Change both editions.",
        ["edition-1", "edition-2"],
        "model-1",
        saved.version
      ),
      /project changed after the target disclosure/
    );

    for (const invalidTargets of [
      ["edition-1"],
      ["edition-1", "edition-1"],
      ["edition-1", "missing-edition"],
      ["edition-1", null],
      null
    ]) {
      await assert.rejects(
        () => chat.prepareBatchRequest(
          "Change both editions.",
          invalidTargets,
          "model-1",
          refreshed.version
        )
      );
    }

    const preview = await chat.prepareBatchRequest(
      "Change both editions.",
      ["edition-1", "edition-2"],
      "model-1",
      refreshed.version
    );
    const changed = setup.store.getSavedProject();
    changed.editions = changed.editions.filter((edition) => edition.id !== "edition-2");
    await setup.store.save(changed, refreshed.version);
    await assert.rejects(
      () => chat.sendPreparedBatchRequest(preview.consentId),
      (error: unknown) => error instanceof ExternalProjectEditError
    );
    assert.deepEqual(copilot.prompts, []);
    assert.deepEqual(setup.store.getSavedProject().editions.map(({ id }) => id), ["edition-1"]);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("batch Apply rejects a proposal after an external project write", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const preview = await chat.prepareBatchRequest(
      "Change both editions.",
      ["edition-1", "edition-2"],
      "model-1",
      saved.version
    );
    const candidate = await chat.sendPreparedBatchRequest(preview.consentId);

    const externalEdit = setup.store.getSavedProject();
    externalEdit.name = "External edit after batch review.";
    await setup.store.save(externalEdit, saved.version);
    const externallySavedYaml = await readFile(setup.projectFile);

    await assert.rejects(
      () => chat.applyBatchCandidate(candidate.candidateId),
      (error: unknown) => error instanceof ExternalProjectEditError
    );
    assert.deepEqual(await readFile(setup.projectFile), externallySavedYaml,
      "A stale batch Apply must preserve the newer project revision.");
    assert.equal(copilot.prompts.length, 1);
    await assert.rejects(
      () => chat.applyBatchCandidate(candidate.candidateId),
      /no longer active/
    );
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("batch Undo refuses to overwrite a later project write", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const saveProject = setup.store.save.bind(setup.store);
    let saveCalls = 0;
    setup.store.save = async (value, expectedVersion) => {
      saveCalls += 1;
      return saveProject(value, expectedVersion);
    };
    const preview = await chat.prepareBatchRequest(
      "Change both editions.",
      ["edition-1", "edition-2"],
      "model-1",
      saved.version
    );
    const candidate = await chat.sendPreparedBatchRequest(preview.consentId);
    const applied = await chat.applyBatchCandidate(candidate.candidateId);

    const externalEdit = setup.store.getSavedProject();
    externalEdit.name = "External edit after batch Apply.";
    await setup.store.save(externalEdit, applied.snapshot.version);
    const externallySavedYaml = await readFile(setup.projectFile);
    const savesBeforeUndo = saveCalls;

    await assert.rejects(
      () => chat.undoBatchChange(applied.undoId),
      /Batch Undo is no longer available because the saved project changed/
    );
    assert.equal(saveCalls, savesBeforeUndo, "Stale Undo must not save over a newer project revision.");
    assert.deepEqual(await readFile(setup.projectFile), externallySavedYaml);
    const finalProject = parseProjectYaml(await readFile(setup.projectFile, "utf8"));
    assert.equal(finalProject.name, "External edit after batch Apply.");
    assert.equal(finalProject.editions[0]?.story.cues[0]?.narration, "Revised edition-1.");
    assert.equal(finalProject.editions[1]?.story.cues[0]?.narration, "Revised edition-2.");
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("batch preparation stays busy until its saved revision check finishes", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const assertVersion = setup.store.assertCurrentVersion.bind(setup.store);
    let markStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    setup.store.assertCurrentVersion = async (version) => {
      markStarted();
      await waiting;
      return assertVersion(version);
    };

    const sending = chat.sendBatchMessage(
      "Change both editions.",
      ["edition-1", "edition-2"],
      "model-1",
      saved.version
    );
    await started;
    assert.equal(chat.isBusy, true);
    await chat.cancelCurrentRequest();
    release();
    await assert.rejects(sending, /stopped before it was sent/);
    assert.deepEqual(copilot.prompts, []);
    assert.equal(chat.isBusy, false);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("batch results reject malformed, partial, duplicate, and extra editions as a whole", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const originalYaml = await readFile(setup.projectFile);
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const story = project.editions[0]!.story;
    const revised = structuredClone(story);
    revised.cues[0]!.narration = "A revised story.";
    const cases: unknown[] = [
      { message: "Incomplete.", editions: [{ editionId: "edition-1", story: revised }] },
      { message: "Duplicate.", editions: [
        { editionId: "edition-1", story: revised },
        { editionId: "edition-1", story: revised }
      ] },
      { message: "Extra edition.", editions: [
        { editionId: "edition-1", story: revised },
        { editionId: "edition-2", story: revised },
        { editionId: "edition-3", story: revised }
      ] },
      { message: "Invalid Story.", editions: [
        { editionId: "edition-1", story: revised },
        { editionId: "edition-2", story: {} }
      ] },
      {
        message: "Valid stories.",
        editions: [
          { editionId: "edition-1", story: revised },
          { editionId: "edition-2", story: revised }
        ],
        extra: true
      },
      {
        message: "Valid stories.",
        editions: [
          { editionId: "edition-1", story: revised, extra: true },
          { editionId: "edition-2", story: revised }
        ]
      },
      {
        editions: [
          { editionId: "edition-1", story: revised },
          { editionId: "edition-2", story: revised }
        ]
      },
      {
        message: "x".repeat(16_001),
        editions: [
          { editionId: "edition-1", story: revised },
          { editionId: "edition-2", story: revised }
        ]
      }
    ];

    for (const result of cases) {
      copilot.setBatchResponder(async () => result);
      const preview = await chat.prepareBatchRequest(
        "Change both editions.",
        ["edition-1", "edition-2"],
        "model-1",
        saved.version
      );
      await assert.rejects(() => chat.sendPreparedBatchRequest(preview.consentId));
      assert.equal(chat.isBusy, false);
      assert.deepEqual(await readFile(setup.projectFile), originalYaml);
    }
    assert.equal(copilot.prompts.length, cases.length);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("chat consent is one-use and rejects source changes before the SDK request", async () => {
  const setup = await setupProject();
  try {
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const cancelled = await chat.prepareRequest("Make one change.", "edition-1", "model-1");
    chat.cancelPreparedRequest(cancelled.consentId);
    await assert.rejects(() => chat.sendPreparedRequest(cancelled.consentId), /approval is missing/);
    assert.deepEqual(copilot.prompts, []);

    const changed = await chat.prepareRequest("Make another change.", "edition-1", "model-1");
    const externalEdit = setup.store.getSavedProject();
    externalEdit.editions[0]!.story.cues[0]!.narration = "Changed before consent.";
    await setup.store.save(externalEdit, setup.store.getOpenProjectContext().version);
    await assert.rejects(
      () => chat.sendPreparedRequest(changed.consentId),
      (error: unknown) => error instanceof ExternalProjectEditError
    );
    assert.deepEqual(copilot.prompts, []);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("chat rejects a changed on-disk source while a proposal is being generated", async () => {
  const setup = await setupProject();
  try {
    let markStarted!: () => void;
    let resolveResponse!: (story: unknown) => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const response = new Promise<unknown>((resolve) => {
      resolveResponse = resolve;
    });
    const copilot = fakeCopilot(async () => {
      markStarted();
      return response;
    });
    const chat = makeChatService(setup.store, copilot.copilot);
    const project = setup.store.getSavedProject();
    const preview = await chat.prepareRequest("Change the introduction.", "edition-1", "model-1");
    const sending = chat.sendPreparedRequest(preview.consentId);
    await started;
    project.name = "External edit";
    await writeFile(setup.projectFile, stringifyProjectYaml(project), "utf8");
    resolveResponse({ story: project.editions[0]!.story, a2uiMessages: [] });

    await assert.rejects(sending, (error: unknown) => error instanceof ExternalProjectEditError);
    assert.deepEqual(copilot.prompts, [preview.prompt]);
    assert.equal(chat.isBusy, false);
    await assert.rejects(() => chat.refreshCandidate("missing"), /no longer active/);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("chat rejects a proposal when the source changes during review", async () => {
  const setup = await setupProject();
  try {
    const chat = makeChatService(setup.store, fakeCopilot().copilot);
    const originalStory = setup.store.getSavedProject().editions[0]!.story;
    const preview = await chat.prepareRequest("Change the introduction.", "edition-1", "model-1");
    const candidate = await chat.sendPreparedRequest(preview.consentId);
    const externalEdit = setup.store.getSavedProject();
    externalEdit.name = "External edit during review";
    await writeFile(setup.projectFile, stringifyProjectYaml(externalEdit), "utf8");

    await assert.rejects(
      () => chat.applyCandidate(candidate.candidateId),
      (error: unknown) => error instanceof ExternalProjectEditError
    );
    const saved = parseProjectYaml(await readFile(setup.projectFile, "utf8"));
    assert.equal(saved.name, "External edit during review");
    assert.deepEqual(saved.editions[0]?.story, originalStory);
    assert.equal(chat.isBusy, false);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("invalid generated stories cannot become candidates or change the saved project", async () => {
  const setup = await setupProject();
  try {
    const copilot = fakeCopilot(async () => ({
      story: {
        cues: [
          { id: "duplicate", narration: "First.", actions: [] },
          { id: "duplicate", narration: "Second.", actions: [] }
        ]
      },
      a2uiMessages: []
    }));
    const chat = makeChatService(setup.store, copilot.copilot);
    const originalYaml = await readFile(setup.projectFile);
    const preview = await chat.prepareRequest("Add another cue.", "edition-1", "model-1");
    await assert.rejects(() => chat.sendPreparedRequest(preview.consentId), /duplicate/i);
    assert.deepEqual(await readFile(setup.projectFile), originalYaml);
    assert.equal(chat.isBusy, false);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("A2UI actions require the current candidate, source revision, and declared button binding", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    const story = project.editions[0]!.story;
    const copilot = fakeCopilot(async () => ({
      story,
      a2uiMessages: [
        {
          version: "1.0",
          createSurface: { surfaceId: "surface", catalogId: a2uiCatalogId }
        },
        {
          version: "1.0",
          updateComponents: {
            surfaceId: "surface",
            components: [
              { id: "root", component: "Column", children: ["button"] },
              {
                id: "button",
                component: "Button",
                child: "label",
                action: {
                  functionCall: {
                    "@call": "reviewStory",
                    catalogId: a2uiCatalogId,
                    args: {}
                  }
                }
              },
              { id: "label", component: "Text", text: "Review in editor" }
            ]
          }
        }
      ]
    }));
    const chat = makeChatService(setup.store, copilot.copilot);
    const preview = await chat.prepareRequest("Review the current story.", "edition-1", "model-1");
    const candidate = await chat.sendPreparedRequest(preview.consentId);
    assert.ok(candidate.a2uiSurface);
    assert.equal(candidate.a2uiSurface.requestId, candidate.requestId);
    assert.equal(candidate.a2uiSurface.projectVersion, candidate.projectVersion);

    await assert.rejects(() => chat.authorizeA2UIAction(
      "different-request",
      candidate.projectVersion,
      "reviewStory"
    ));
    await assert.rejects(() => chat.authorizeA2UIAction(
      candidate.requestId,
      candidate.projectVersion,
      "openCurrentEditor"
    ));
    assert.deepEqual(await chat.authorizeA2UIAction(
      candidate.requestId,
      candidate.projectVersion,
      "reviewStory"
    ), {
      action: "reviewStory",
      projectId: candidate.projectId,
      editionId: candidate.editionId
    });

    const changed = setup.store.getSavedProject();
    changed.name = "Changed source";
    await setup.store.save(changed, candidate.projectVersion);
    await assert.rejects(() => chat.authorizeA2UIAction(
      candidate.requestId,
      candidate.projectVersion,
      "reviewStory"
    ));
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("invalid A2UI does not hide a valid story candidate", async () => {
  const setup = await setupProject();
  try {
    const story = setup.store.getSavedProject().editions[0]!.story;
    story.cues[0]!.narration = "A valid story change.";
    const copilot = fakeCopilot(async () => ({
      story,
      a2uiMessages: [{
        version: "1.0",
        createSurface: { surfaceId: "surface" }
      }]
    }));
    const chat = makeChatService(setup.store, copilot.copilot);
    const preview = await chat.prepareRequest("Change the opening.", "edition-1", "model-1");
    const candidate = await chat.sendPreparedRequest(preview.consentId);

    assert.equal(candidate.story.cues[0]?.narration, "A valid story change.");
    assert.equal(candidate.a2uiSurface, undefined);
    assert.equal(candidate.a2uiUnavailable, true);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("failed YAML replacement keeps the candidate reviewable and preserves the saved source", async () => {
  let failRename = false;
  const setup = await setupProject(async (source, destination) => {
    if (failRename) {
      failRename = false;
      throw new Error("Forced project replacement failure.");
    }
    await rename(source, destination);
  });
  try {
    const copilot = fakeCopilot();
    const chat = makeChatService(setup.store, copilot.copilot);
    const before = await readFile(setup.projectFile);
    const preview = await chat.prepareRequest("Simplify the first cue.", "edition-1", "model-1");
    const candidate = await chat.sendPreparedRequest(preview.consentId);

    failRename = true;
    await assert.rejects(
      () => chat.applyCandidate(candidate.candidateId),
      /Forced project replacement failure/
    );
    assert.deepEqual(await readFile(setup.projectFile), before);
    assert.equal((await readdir(setup.projectDirectory)).some((name) => name.endsWith(".tmp")), false);

    const refreshed = await chat.refreshCandidate(candidate.candidateId);
    const applied = await chat.applyCandidate(refreshed.candidateId);
    assert.notEqual(applied.snapshot.version, setup.version);
    assert.equal(parseProjectYaml(await readFile(setup.projectFile, "utf8")).editions[0]?.story.cues[0]?.narration,
      "A revised introduction.");
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("undo refuses to overwrite a later save", async () => {
  const setup = await setupProject();
  try {
    const chat = makeChatService(setup.store, fakeCopilot().copilot);
    const preview = await chat.prepareRequest("Simplify the first cue.", "edition-1", "model-1");
    const candidate = await chat.sendPreparedRequest(preview.consentId);
    const applied = await chat.applyCandidate(candidate.candidateId);

    const manualEdit = setup.store.getSavedProject();
    manualEdit.name = "Newer saved project";
    await setup.store.save(manualEdit, applied.snapshot.version);
    await assert.rejects(() => chat.undoChange(applied.undoId), /Undo is no longer available/);

    const final = parseProjectYaml(await readFile(setup.projectFile, "utf8"));
    assert.equal(final.name, "Newer saved project");
    assert.equal(final.editions[0]?.story.cues[0]?.narration, "A revised introduction.");
  } finally {
    await setup.testDirectory.cleanup();
  }
});

function metadataState(projectId: string, version: string): ChatUiState {
  const state = defaultChatUiState(projectId, version, "project-canvas");
  state.canvases.push({
    instanceId: "edition-canvas",
    type: "edition",
    projectId,
    editionId: "edition-1",
    selectedCueId: "cue-1",
    selectedActionId: "action-1"
  });
  state.activeCanvasInstanceId = "edition-canvas";
  state.selectedEditionId = "edition-1";
  state.messages.push({
    id: "message-1",
    role: "user",
    text: "Make the first cue simpler.",
    createdAt: new Date().toISOString(),
    outcome: "pending"
  });
  return state;
}

test("chat metadata restores stable canvas selection and marks pending requests interrupted", async () => {
  const setup = await setupProject();
  try {
    const context = setup.store.getOpenProjectContext();
    const userData = path.join(setup.directory, "user-data");
    await mkdir(userData);
    const metadata = new ChatMetadataStore(userData);
    const state = metadataState(context.project.id, context.version);
    await metadata.save(context, state);

    const restored = await metadata.load(context);
    assert.equal(restored.state.activeCanvasInstanceId, "edition-canvas");
    assert.deepEqual(
      restored.state.canvases.find((canvas) => canvas.instanceId === "edition-canvas"),
      state.canvases[1]
    );
    assert.equal(restored.state.messages[0]?.outcome, "interrupted");
    assert.match(restored.notice, /interrupted/i);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("chat metadata restores an assistant reply at the response limit", async () => {
  const setup = await setupProject();
  try {
    const project = setup.store.getSavedProject();
    addSecondEdition(project);
    const saved = await setup.store.save(project, setup.version);
    const response = "x".repeat(16_000);
    const copilot = fakeCopilot();
    copilot.setBatchResponder(async (prompt) => {
      const payload = JSON.parse(prompt) as { editions: Array<{ editionId: string; story: Story }> };
      return {
        message: response,
        editions: payload.editions.map(({ editionId, story }) => {
          const revised = structuredClone(story);
          revised.cues[0]!.narration += " Updated.";
          return { editionId, story: revised };
        })
      };
    });
    const chat = makeChatService(setup.store, copilot.copilot);
    const candidate = await chat.sendBatchMessage(
      "Update both stories.", ["edition-1", "edition-2"], "model-1", saved.version
    );
    assert.equal(candidate.candidate.message, response);

    const context = setup.store.getOpenProjectContext();
    const userData = path.join(setup.directory, "user-data");
    await mkdir(userData);
    const metadata = new ChatMetadataStore(userData);
    const state = metadataState(context.project.id, context.version);
    state.messages[0]!.outcome = "sent";
    state.messages[0]!.text = "Update both stories.";
    state.messages.push({
      id: "assistant-response",
      role: "assistant",
      text: candidate.candidate.message,
      createdAt: new Date().toISOString(),
      outcome: "candidate"
    });

    await metadata.save(context, state);
    const restored = await new ChatMetadataStore(userData).load(context);
    assert.equal(restored.state.messages[1]?.text, response);
    assert.equal(restored.state.messages[1]?.outcome, "candidate");

    const oversizedUserMessage = structuredClone(state);
    oversizedUserMessage.messages[0]!.text = "x".repeat(12_001);
    assert.throws(() => metadata.save(context, oversizedUserMessage), /12,000 characters/);
    const oversizedAssistantReply = structuredClone(state);
    oversizedAssistantReply.messages[1]!.text = "x".repeat(16_001);
    assert.throws(() => metadata.save(context, oversizedAssistantReply), /16000/);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("unknown stored card kinds cannot restore active chat controls", async () => {
  const setup = await setupProject();
  try {
    const context = setup.store.getOpenProjectContext();
    const userData = path.join(setup.directory, "user-data");
    await mkdir(userData);
    const metadata = new ChatMetadataStore(userData);
    const state = metadataState(context.project.id, context.version);
    state.messages[0]!.cardKind = "candidate-diff";
    await metadata.save(context, state);

    const metadataDirectory = path.join(userData, "m1b-chat");
    const [fileName] = await readdir(metadataDirectory);
    assert.ok(fileName);
    const filePath = path.join(metadataDirectory, fileName);
    const record = JSON.parse(await readFile(filePath, "utf8")) as {
      messages: Array<Record<string, unknown>>;
    };
    record.messages[0]!.cardKind = "script";
    await writeFile(filePath, JSON.stringify(record), "utf8");

    const restored = await metadata.load(context);
    assert.equal(restored.state.messages.length, 0);
    assert.equal(restored.state.canvases[0]?.type, "project");
    assert.match(restored.notice, /could not be read/i);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("metadata save failure preserves the previous record and removes its temporary file", async () => {
  const setup = await setupProject();
  try {
    const context = setup.store.getOpenProjectContext();
    const userData = path.join(setup.directory, "user-data");
    await mkdir(userData);
    const metadata = new ChatMetadataStore(userData);
    const original = metadataState(context.project.id, context.version);
    await metadata.save(context, original);
    const replacement = structuredClone(original);
    replacement.messages[0]!.text = "A replacement message.";
    await metadata.save(context, replacement);

    const failing = new ChatMetadataStore(userData, async () => {
      throw new Error("Forced metadata replacement failure.");
    });
    const next = structuredClone(replacement);
    next.messages[0]!.text = "A newer message.";
    await assert.rejects(() => failing.save(context, next), /Forced metadata replacement failure/);
    assert.equal((await metadata.load(context)).state.messages[0]?.text, replacement.messages[0]?.text);
    const metadataDirectory = path.join(userData, "m1b-chat");
    assert.equal((await readdir(metadataDirectory)).some((name) => name.endsWith(".tmp")), false);
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("metadata replacement retries a transient Windows sharing error", async (t) => {
  if (process.platform !== "win32") {
    t.skip("Windows rename sharing errors are platform-specific.");
    return;
  }
  const setup = await setupProject();
  try {
    const context = setup.store.getOpenProjectContext();
    const userData = path.join(setup.directory, "user-data");
    await mkdir(userData);
    const metadata = new ChatMetadataStore(userData);
    const original = metadataState(context.project.id, context.version);
    await metadata.save(context, original);

    let attempts = 0;
    const retrying = new ChatMetadataStore(userData, async (source, destination) => {
      attempts += 1;
      if (attempts === 1) {
        throw Object.assign(new Error("Transient sharing violation."), { code: "EPERM" });
      }
      await rename(source, destination);
    });
    const updated = structuredClone(original);
    updated.messages[0]!.text = "Saved after retry.";
    await retrying.save(context, updated);
    assert.equal(attempts, 2);
    assert.equal((await metadata.load(context)).state.messages[0]?.text, "Saved after retry.");
  } finally {
    await setup.testDirectory.cleanup();
  }
});

test("metadata recovers missing canvas targets and marks old outcomes historical after a project revision", async () => {
  const setup = await setupProject();
  try {
    const context = setup.store.getOpenProjectContext();
    const userData = path.join(setup.directory, "user-data");
    await mkdir(userData);
    const metadata = new ChatMetadataStore(userData);
    const state = metadataState(context.project.id, context.version);
    state.messages[0]!.outcome = "applied";
    await metadata.save(context, state);

    const changedProject = structuredClone(context.project);
    changedProject.editions = [];
    const newerContext = projectContextForMetadata(
      context.filePath,
      changedProject,
      "a".repeat(64)
    );
    const recovered = await metadata.load(newerContext);
    assert.equal(recovered.state.canvases.length, 1);
    assert.equal(recovered.state.canvases[0]?.type, "project");
    assert.equal(recovered.state.activeCanvasInstanceId, recovered.state.canvases[0]?.instanceId);
    assert.equal(recovered.state.messages[0]?.outcome, "historical");
    assert.match(recovered.notice, /changed after|no longer exist/i);
    assert.deepEqual(parseProjectYaml(await readFile(setup.projectFile, "utf8")), context.project);
  } finally {
    await setup.testDirectory.cleanup();
  }
});
