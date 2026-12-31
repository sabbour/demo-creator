import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ChatService } from "../src/main/chat-service.js";
import type { CopilotService } from "../src/main/copilot.js";
import { ProjectStore } from "../src/main/project-store.js";
import { buildStoryDiff, validateChatSinglePrompt } from "../src/shared/chat.js";
import { demoActionReview, demoMappingProblems, normalizeDemoProposal, prototypeGoalCoverageProblem, prototypeGoalPath, type DemoApplied, type DemoManifest } from "../src/shared/demo-actions.js";
import type { Edition, Story } from "../src/shared/model.js";
import { generatedDemoChatResponseSchema, normalizeGeneratedChatResponse, validateProject } from "../src/shared/validation.js";
import { makeTestDirectory, sampleProject } from "./helpers.js";

const pin = { projectId: "project-1", prototypeId: "prototype", revision: 2, contentHash: "a".repeat(64) };
const applied: DemoApplied = {
  prototypeId: pin.prototypeId, revision: pin.revision, contentHash: pin.contentHash, stageId: "b".repeat(64),
  previewHtml: "<html>preview</html>",
  manifest: { schemaVersion: 1, initialScreenId: "home", screens: [
    { screenId: "home", controls: [{ target: "name", kind: "type" }, { target: "go", kind: "click" }, { target: "other", kind: "click" }] },
    { screenId: "details", controls: [{ target: "back", kind: "click" }] },
  ], interactions: [
    { interactionId: "name", screenId: "home", target: "name", kind: "type", input: { type: "string", required: true } },
    { interactionId: "go", screenId: "home", target: "go", kind: "click", destinationScreenId: "details" },
    { interactionId: "other", screenId: "home", target: "other", kind: "click" },
    { interactionId: "back", screenId: "details", target: "back", kind: "click", destinationScreenId: "home" },
  ] },
};
const saved: Story = { cues: [{ id: "cue", narration: "Keep this narration.", actions: [
  { id: "action", kind: "type", summary: "Enter the inventory name." },
] }] };
const mapped: Story = { cues: [{ id: "cue", narration: "Keep this narration.", prototypeScreenId: "home", actions: [
  { id: "action", kind: "type", summary: "Enter the inventory name.", target: "name",
    prototypeInteraction: { interactionId: "name", input: "Inventory" } },
] }] };

async function setup(source: Story = saved) {
  const directory = await makeTestDirectory();
  const folder = path.join(directory.path, "project");
  await mkdir(folder);
  const project = sampleProject();
  project.editions[0] = { schemaVersion: 1, id: "edition-1", name: "Demo", referenceIds: [],
    reviewState: "draft", prototypeVersionRef: pin, story: structuredClone(source) };
  const store = new ProjectStore();
  const version = (await store.create(folder, project)).snapshot.version;
  let response: unknown = { message: "Review the actions.", story: mapped, a2uiMessages: [] };
  const prompts: string[] = [];
  const copilot = {
    isModelAvailable: () => true, getModelChoice: () => undefined,
    generateChat: async (prompt: string) => { prompts.push(prompt); return response; },
    retireCanvasOwner: async () => {},
  } as unknown as CopilotService;
  let artifact = structuredClone(applied);
  const loads: unknown[][] = [];
  const chat = new ChatService(store, copilot, undefined, undefined, async () => {}, undefined, undefined,
    async (requested) => { loads.push([requested.prototypeId, requested.revision, requested.contentHash]); return artifact; });
  return { directory, store, chat, prompts, loads, version, set: (value: unknown) => { response = value; },
    artifact: (value: DemoApplied) => { artifact = value; } };
}

test("D3 prompt and response preserve existing narration and identities and expose ordered action details", async () => {
  const state = await setup();
  try {
    const preview = await state.chat.prepareRequest("Map these cues.", "edition-1", "model");
    const prompt = validateChatSinglePrompt(JSON.parse(preview.prompt));
    assert.deepEqual(prompt.demo, { manifest: applied.manifest, rewriteNarration: false,
      goalPath: [{ screenId: "home", interactionId: "name" }] });
    assert.deepEqual(prompt.story, saved);
    assert.ok("clarification" in (preview.responseSchema.properties as Record<string, unknown>));
    const candidate = await state.chat.sendPreparedRequest(preview.consentId);
    assert.deepEqual(state.loads[0], [pin.prototypeId, pin.revision, pin.contentHash]);
    assert.deepEqual(candidate.story.cues[0]!.actions[0]!.prototypeInteraction, { interactionId: "name", input: "Inventory" });
    assert.equal(candidate.story.cues[0]!.narration, "Keep this narration.");
    assert.equal(candidate.demo?.actions[0]?.destination, "home");
    assert.equal(candidate.demo?.actions[0]?.input, "Inventory");
    assert.equal(state.store.getSavedProject().editions[0]!.story.cues[0]!.prototypeScreenId, undefined);
    assert.ok(candidate.diff.some((entry) => entry.id === "action:action:interaction"));
    const result = await state.chat.applyCandidate(candidate.candidateId);
    assert.deepEqual(result.snapshot.project.editions[0]!.story, mapped);
    assert.equal(result.snapshot.project.editions[0]!.reviewState, "draft");
  } finally { await state.directory.cleanup(); }
});

test("new prompt generates from an empty Story and manual proposal edits preserve typed values and undo snapshots", async () => {
  const state = await setup({ cues: [] });
  try {
    const preview = await state.chat.prepareRequest("Enter Inventory, then open details.", "edition-1", "model");
    const prompt = validateChatSinglePrompt(JSON.parse(preview.prompt));
    assert.deepEqual(prompt.story, { cues: [] });
    assert.equal(prompt.demo?.goalPath, undefined);
    const candidate = await state.chat.sendPreparedRequest(preview.consentId);
    const edited = await state.chat.editDemoProposal(candidate.candidateId, "cue", "action", "name", "");
    assert.equal(edited.story.cues[0]!.actions[0]!.prototypeInteraction?.input, "");
    const reverted = await state.chat.editDemoProposal(candidate.candidateId, "cue", "action", "name", "Inventory");
    assert.equal(reverted.story.cues[0]!.actions[0]!.prototypeInteraction?.input, "Inventory");
    await assert.rejects(state.chat.editDemoProposal(candidate.candidateId, "cue", "action", "go"), /interaction available/);
    await state.chat.applyCandidate(candidate.candidateId);
    assert.equal(state.store.getSavedProject().editions[0]!.story.cues[0]!.actions[0]!.prototypeInteraction?.input, "Inventory");
  } finally { await state.directory.cleanup(); }
});

test("invalid, stale and declined proposals do not change saved Story or review state", async () => {
  const state = await setup();
  try {
    const project = state.store.getSavedProject();
    const edition = project.editions[0]!;
    edition.reviewState = "reviewed";
    edition.story = mapped;
    const saved = await state.store.save(project, state.version);
    const before = structuredClone(state.store.getSavedProject());
    const invalid = structuredClone(mapped);
    invalid.cues[0]!.actions[0]!.target = "wrong";
    state.set({ message: "Review.", story: invalid, a2uiMessages: [] });
    await assert.rejects(state.chat.sendMessage("Map cues.", "edition-1", "model"), /unsupported target/);
    assert.deepEqual(state.store.getSavedProject(), before);
    state.set({ message: "Review.", story: { cues: [{ ...mapped.cues[0]!, narration: "Rewrite", actions: [
      { ...mapped.cues[0]!.actions[0]!, prototypeInteraction: { interactionId: "name", input: "New" } },
    ] }] }, a2uiMessages: [] });
    const candidate = (await state.chat.sendMessage("Map cues.", "edition-1", "model")).candidate;
    assert.equal(candidate.story.cues[0]!.narration, "Keep this narration.");
    state.chat.discardCandidate(candidate.candidateId);
    assert.deepEqual(state.store.getSavedProject(), before);
    const stale = (await state.chat.sendMessage("Map cues.", "edition-1", "model")).candidate;
    const changed = structuredClone(state.store.getSavedProject());
    changed.description = "Changed project";
    await state.store.save(changed, saved.version);
    await assert.rejects(state.chat.applyCandidate(stale.candidateId), /stale|changed/i);
    assert.deepEqual(state.store.getSavedProject().editions[0]!.story, before.editions[0]!.story);
    assert.equal(state.store.getSavedProject().editions[0]!.reviewState, "reviewed");
  } finally { await state.directory.cleanup(); }
});

test("clarifies ambiguous controls and rejects unsupported choices or altered pinned artifacts", async () => {
  const state = await setup();
  try {
    state.set({ message: "Choose a control.", story: saved, a2uiMessages: [], clarification: {
      cueId: "cue", message: "Which control should open details?", choices: [{ interactionId: "go", target: "go" }],
    } });
    const unmapped = (await state.chat.sendMessage("Map cues.", "edition-1", "model")).candidate;
    assert.equal(unmapped.demo?.clarification?.cueId, "cue");
    state.chat.discardCandidate(unmapped.candidateId);
    state.set({ message: "Choose a control.", story: mapped, a2uiMessages: [], clarification: {
      cueId: "cue", message: "Which control should open details?", choices: [{ interactionId: "go", target: "go" }],
    } });
    const candidate = (await state.chat.sendMessage("Map cues.", "edition-1", "model")).candidate;
    assert.equal(candidate.demo?.clarification?.cueId, "cue");
    assert.deepEqual(candidate.story, saved);
    await assert.rejects(state.chat.applyCandidate(candidate.candidateId), /ambiguous cue/);
    assert.deepEqual(state.store.getSavedProject().editions[0]!.story, saved);
    state.chat.discardCandidate(candidate.candidateId);
    state.set({ message: "Review.", story: mapped, a2uiMessages: [] });
    const ready = (await state.chat.sendMessage("Map cues.", "edition-1", "model")).candidate;
    state.artifact({ ...applied, manifest: { ...applied.manifest, screens: applied.manifest.screens.map((screen) =>
      screen.screenId === "home" ? { ...screen, controls: screen.controls.filter((control) => control.target !== "name") } : screen) } });
    await assert.rejects(state.chat.applyCandidate(ready.candidateId), /matching screen control|changed/i);
    assert.deepEqual(state.store.getSavedProject().editions[0]!.story, saved);
  } finally { await state.directory.cleanup(); }
});

test("normalization validates destinations, IDs and typed input without losing source cues", () => {
  const wrong = structuredClone(mapped);
  wrong.cues[0]!.actions[0]!.prototypeInteraction!.input = 0;
  assert.throws(() => normalizeDemoProposal(saved, wrong, applied.manifest), /invalid or missing input/);
  wrong.cues[0]!.actions[0]!.id = "changed";
  assert.throws(() => normalizeDemoProposal(saved, wrong, applied.manifest), /missing from the proposal/);
  const ordered = structuredClone(mapped);
  ordered.cues[0]!.actions.push({ id: "go", kind: "click", summary: "Open", target: "go",
    prototypeInteraction: { interactionId: "go" } });
  ordered.cues.push({ id: "second", narration: "Next.", prototypeScreenId: "details", actions: [] });
  assert.deepEqual(demoActionReview(ordered, applied.manifest).map((row) => row.destination), ["home", "details", "details"]);
  assert.deepEqual(demoMappingProblems({ ...sampleProject().editions[0]!, prototypeVersionRef: pin, story: ordered }, applied.manifest), []);
  assert.deepEqual(buildStoryDiff(saved, mapped).map((item) => item.id), ["cue:cue:screen", "action:action:target", "action:action:interaction"]);
  const generated = normalizeGeneratedChatResponse({ message: "Review.", story: { cues: [{ id: "cue", narration: "",
    prototypeScreenId: "home", componentRef: null, actions: [{ id: "action", kind: "type", summary: "Enter", target: "name",
      prototypeInteraction: { interactionId: "name", input: false } }] }] }, a2uiMessages: [] });
  assert.equal(generated.story.cues[0]!.actions[0]!.prototypeInteraction?.input, false);
  assert.equal(generatedDemoChatResponseSchema.parse({ message: "Review.", story: { cues: [] }, a2uiMessages: [],
    clarification: null }).clarification, null);
});

test("negative narration requests preserve narration and explicit manual unmapping stays unmapped", async () => {
  const state = await setup();
  try {
    state.set({ message: "Review.", story: { cues: [{ ...mapped.cues[0]!, narration: "Wrong" }] }, a2uiMessages: [] });
    const candidate = (await state.chat.sendMessage("Map these actions. Do not change the narration.", "edition-1", "model")).candidate;
    assert.equal(candidate.story.cues[0]!.narration, saved.cues[0]!.narration);
    assert.equal(validateChatSinglePrompt(JSON.parse(state.prompts.at(-1)!)).demo?.rewriteNarration, false);
    state.chat.discardCandidate(candidate.candidateId);
    const rewrite = await state.chat.prepareRequest("Rewrite the narration.", "edition-1", "model");
    assert.equal(validateChatSinglePrompt(JSON.parse(rewrite.prompt)).demo?.rewriteNarration, true);
    state.chat.cancelPreparedRequest(rewrite.consentId);
  } finally { await state.directory.cleanup(); }
  const empty = await setup({ cues: [] });
  try {
    empty.set({ message: "Review.", story: { cues: [{ id: "cue", narration: "Only narration", prototypeScreenId: "home", actions: [] }] }, a2uiMessages: [] });
    const preview = await empty.chat.prepareRequest("Generate only narration.", "edition-1", "model");
    await assert.rejects(empty.chat.sendPreparedRequest(preview.consentId), /at least one planned action/);
  } finally { await empty.directory.cleanup(); }
  const mappedBefore = structuredClone(mapped);
  const unmapped = structuredClone(mapped);
  delete unmapped.cues[0]!.actions[0]!.target;
  delete unmapped.cues[0]!.actions[0]!.prototypeInteraction;
  assert.equal(normalizeDemoProposal(mappedBefore, unmapped, applied.manifest, true, false).cues[0]!.actions[0]!.target, undefined);
});

test("goal coverage rejects missing typing and follows reachable screens, without requiring fixture names", () => {
  const story: Story = { cues: [{ id: "first", narration: "Enter a sample name.", actions: [] }] };
  assert.equal(prototypeGoalCoverageProblem(story, applied.manifest), undefined);
  const noTyping = structuredClone(applied.manifest);
  noTyping.interactions = noTyping.interactions.filter((item) => item.kind !== "type");
  assert.match(prototypeGoalCoverageProblem(story, noTyping)!, /reachable type interaction/u);
  const disconnected = structuredClone(applied.manifest);
  disconnected.interactions = disconnected.interactions.filter((item) => item.interactionId !== "go");
  disconnected.screens = [disconnected.screens[0]!, { screenId: "details", controls: [{ target: "second", kind: "type" }] }];
  disconnected.interactions = [...disconnected.interactions, { interactionId: "second", screenId: "details", target: "second", kind: "type",
    input: { type: "string", required: true } }];
  assert.equal(prototypeGoalCoverageProblem(story, disconnected), undefined);
  assert.match(prototypeGoalCoverageProblem({ cues: [{ id: "first", narration: "Open details.", actions: [] },
    { id: "second", narration: "Enter a second value.", actions: [] }] }, disconnected)!, /reachable transition/u);
  const onlyInitial = structuredClone(applied.manifest);
  onlyInitial.interactions = onlyInitial.interactions.filter((item) => item.interactionId !== "back");
  assert.match(prototypeGoalCoverageProblem({ cues: [{ id: "first", narration: "Open details.", actions: [] },
    { id: "second", narration: "Enter a second value.", actions: [] }] }, onlyInitial)!, /reachable type interaction/u);
  assert.match(prototypeGoalCoverageProblem({ cues: [{ id: "first", narration: "Open the next screen.", actions: [] },
    { id: "second", narration: "Enter a second value.", actions: [] }] }, disconnected)!, /reachable transition/u);
});

const goalManifest: DemoManifest = {
  schemaVersion: 1, initialScreenId: "welcome",
  screens: [
    { screenId: "welcome", controls: [{ target: "show-records", kind: "click" }] },
    { screenId: "catalog", controls: [{ target: "open-record", kind: "click" }, { target: "open-entry-form", kind: "click" }] },
    { screenId: "record", controls: [{ target: "return-to-list", kind: "click" }] },
    { screenId: "entry-form", controls: [{ target: "entry-name", kind: "type" }] },
  ],
  interactions: [
    { interactionId: "show", screenId: "welcome", target: "show-records", kind: "click", destinationScreenId: "catalog" },
    { interactionId: "record", screenId: "catalog", target: "open-record", kind: "click", destinationScreenId: "record" },
    { interactionId: "return", screenId: "record", target: "return-to-list", kind: "click", destinationScreenId: "catalog" },
    { interactionId: "form", screenId: "catalog", target: "open-entry-form", kind: "click", destinationScreenId: "entry-form" },
    { interactionId: "name", screenId: "entry-form", target: "entry-name", kind: "type", input: { type: "string", required: true } },
  ],
};

const goalStory: Story = { cues: [
  { id: "1", narration: "Start with the sample records.", actions: [{ id: "a1", kind: "click", summary: "Show the synthetic record list." }] },
  { id: "2", narration: "Open a sample record to see its details.", actions: [{ id: "a2", kind: "click", summary: "Open one sample record." }] },
  { id: "3", narration: "Return to the record list.", actions: [{ id: "a3", kind: "click", summary: "Go back to the record list." }] },
  { id: "4", narration: "Show the blank entry form.", actions: [{ id: "a4", kind: "click", summary: "Open the entry form." }] },
  { id: "5", narration: "Enter the sample name.", actions: [{ id: "a5", kind: "type", summary: "Enter 'Example' as the sample entry name." }] },
] };

test("goal path combines narration and action intent and selects the complete ordered route in either manifest order", () => {
  const expected = ["show-records", "open-record", "return-to-list", "open-entry-form", "entry-name"];
  for (const manifest of [goalManifest, { ...goalManifest, interactions: [...goalManifest.interactions].reverse() }]) {
    const path = prototypeGoalPath(goalStory, manifest);
    assert.equal(path.problem, undefined);
    assert.deepEqual(path.interactions.map((item) => item.target), expected);
  }
  const actionOnly = structuredClone(goalStory);
  actionOnly.cues[3]!.narration = "Display a blank page.";
  actionOnly.cues[3]!.actions[0]!.summary = "Navigate to the entry-form!";
  assert.deepEqual(prototypeGoalPath(actionOnly, goalManifest).interactions.map((item) => item.target), expected);
  const narrationOnly = structuredClone(goalStory);
  narrationOnly.cues[3]!.narration = "Opening the entry: form.";
  narrationOnly.cues[3]!.actions[0]!.summary = "Continue.";
  assert.deepEqual(prototypeGoalPath(narrationOnly, goalManifest).interactions.map((item) => item.target), expected);
});

test("goal path distinguishes destinations and targets, prefers whole tokens and keeps ties stable", () => {
  const manifest = structuredClone(goalManifest);
  manifest.screens[1]!.controls = [...manifest.screens[1]!.controls, { target: "open-entry-form-alternate", kind: "click" }];
  manifest.interactions = [manifest.interactions[0]!,
    { interactionId: "alternate", screenId: "catalog", target: "open-entry-form-alternate", kind: "click", destinationScreenId: "entry-form" },
    ...manifest.interactions.slice(1)];
  assert.equal(prototypeGoalPath(goalStory, manifest).interactions[3]?.interactionId, "form");
  const same = structuredClone(manifest);
  same.screens[1]!.controls = [...same.screens[1]!.controls, { target: "form-shortcut", kind: "click" }];
  same.interactions = [same.interactions[0]!, { interactionId: "shortcut", screenId: "catalog", target: "form-shortcut",
    kind: "click", destinationScreenId: "entry-form" }, ...same.interactions.slice(1)];
  assert.equal(prototypeGoalPath(goalStory, same).interactions[3]?.interactionId, "form");
  same.interactions = same.interactions.filter((item) => item.interactionId !== "form");
  same.interactions = same.interactions.map((item) => item.interactionId === "alternate" ?
    { ...item, target: "entry-form" } : item);
  same.screens[1]!.controls = same.screens[1]!.controls.map((item) => item.target === "open-entry-form-alternate" ?
    { ...item, target: "entry-form" } : item);
  assert.equal(prototypeGoalPath(goalStory, same).interactions[3]?.interactionId, "alternate");
  same.interactions = same.interactions.filter((item) => item.interactionId !== "shortcut");
  same.interactions = [...same.interactions, { interactionId: "also-form", screenId: "catalog", target: "entry_form", kind: "click",
    destinationScreenId: "entry-form" }];
  same.screens[1]!.controls = [...same.screens[1]!.controls, { target: "entry_form", kind: "click" }];
  assert.equal(prototypeGoalPath(goalStory, same).interactions[3]?.interactionId, "alternate");
  assert.equal(prototypeGoalPath(goalStory, { ...same, interactions: [...same.interactions].reverse() })
    .interactions[3]?.interactionId, "also-form");
});

test("goal path preserves explicit mappings and rejects a missing named destination rather than a weaker route", () => {
  const explicit = structuredClone(goalStory);
  explicit.cues[3]!.actions[0]!.target = "open-record";
  explicit.cues[3]!.actions[0]!.prototypeInteraction = { interactionId: "record" };
  const mapped = prototypeGoalPath(explicit, goalManifest);
  assert.equal(mapped.interactions[3]?.interactionId, "record");
  assert.match(mapped.problem!, /Cue 5.*reachable type/u);

  const missing = structuredClone(goalManifest);
  missing.interactions = missing.interactions.filter((item) => item.interactionId !== "form");
  missing.screens[1]!.controls = [...missing.screens[1]!.controls, { target: "open-form", kind: "click" }];
  missing.interactions = [...missing.interactions, { interactionId: "weaker", screenId: "catalog", target: "open-form", kind: "click",
    destinationScreenId: "record" }];
  const negative = prototypeGoalPath(goalStory, missing);
  assert.match(negative.problem!, /Cue 4.*reachable transition.*entry-form/u);
  assert.deepEqual(negative.interactions.map((item) => item.target), ["show-records", "open-record", "return-to-list"]);
  const disconnected = structuredClone(goalManifest);
  disconnected.interactions = disconnected.interactions.filter((item) => item.interactionId !== "name");
  assert.match(prototypeGoalPath(goalStory, disconnected).problem!, /Cue 5.*reachable type/u);
});

test("goal path treats punctuation and camel case as boundaries without matching substrings", () => {
  const manifest = structuredClone(goalManifest);
  manifest.screens = manifest.screens.map((screen) => screen.screenId === "entry-form" ?
    { ...screen, screenId: "entryForm" } : screen);
  manifest.interactions = manifest.interactions.map((item) => item.destinationScreenId === "entry-form" ?
    { ...item, destinationScreenId: "entryForm" } : item.screenId === "entry-form" ? { ...item, screenId: "entryForm" } : item);
  const story = structuredClone(goalStory);
  story.cues[3]!.narration = "Show the blank entry, form.";
  story.cues[3]!.actions[0]!.summary = "Open: the entry/form.";
  assert.equal(prototypeGoalPath(story, manifest).interactions[3]?.destinationScreenId, "entryForm");
  const partial = structuredClone(manifest);
  partial.screens[3]!.screenId = "entry-formal";
  partial.interactions = partial.interactions.map((item) => item.destinationScreenId === "entryForm" ?
    { ...item, destinationScreenId: "entry-formal", target: "open-formal" } : item);
  partial.interactions = partial.interactions.map((item) => item.screenId === "entryForm" ? { ...item, screenId: "entry-formal" } : item);
  assert.match(prototypeGoalPath(story, partial).problem!, /Cue 4.*reachable transition/u);
});

test("directed goal clicks ignore local controls and recognize navigation inflections", () => {
  const manifest: DemoManifest = { schemaVersion: 1, initialScreenId: "home", screens: [
    { screenId: "home", controls: [{ target: "open-list", kind: "click" }, { target: "return-to-list", kind: "click" }] },
    { screenId: "catalog", controls: [] },
  ], interactions: [
    { interactionId: "local", screenId: "home", target: "open-list", kind: "click" },
    { interactionId: "return", screenId: "home", target: "return-to-list", kind: "click", destinationScreenId: "catalog" },
  ] };
  const story: Story = { cues: [{ id: "1", narration: "Return to the list.", actions: [] }] };
  assert.equal(prototypeGoalPath(story, manifest).interactions[0]?.interactionId, "return");
  const visit: Story = { cues: [{ id: "1", narration: "Visit catalog.", actions: [] }] };
  assert.equal(prototypeGoalPath(visit, manifest).interactions[0]?.interactionId, "return");
  const disconnected = { ...manifest, interactions: manifest.interactions.filter((item) => item.interactionId !== "return") };
  assert.match(prototypeGoalPath(visit, disconnected).problem!, /Cue 1.*reachable transition.*catalog/u);
  const inflected: Story = { cues: [{ id: "1", narration: "Continue.", actions: [
    { id: "action", kind: "click", summary: "The user returns to catalog." },
  ] }] };
  assert.equal(prototypeGoalPath(inflected, manifest).interactions[0]?.interactionId, "return");
});

test("goal matching preserves distinguishing destination words and control names", () => {
  const manifest: DemoManifest = { schemaVersion: 1, initialScreenId: "home", screens: [
    { screenId: "home", controls: [{ target: "open-settings", kind: "click" }, { target: "next", kind: "click" },
      { target: "cancel", kind: "click" }, { target: "back", kind: "click" }] },
    { screenId: "settings", controls: [] }, { screenId: "user-settings", controls: [] },
  ], interactions: [
    { interactionId: "settings", screenId: "home", target: "open-settings", kind: "click", destinationScreenId: "settings" },
    { interactionId: "cancel", screenId: "home", target: "cancel", kind: "click" },
    { interactionId: "next", screenId: "home", target: "next", kind: "click" },
    { interactionId: "back", screenId: "home", target: "back", kind: "click", destinationScreenId: "settings" },
  ] };
  const cue = (narration: string): Story => ({ cues: [{ id: "1", narration, actions: [] }] });
  assert.match(prototypeGoalPath(cue("Open user settings."), manifest).problem!, /Cue 1.*reachable transition.*user-settings/u);
  assert.equal(prototypeGoalPath(cue("Click Next."), manifest).interactions[0]?.interactionId, "next");
  assert.equal(prototypeGoalPath(cue("Click Back."), manifest).interactions[0]?.interactionId, "back");
});

test("explicit goal mappings retain their declared kind and invalid mappings do not fall back", () => {
  const manifest: DemoManifest = { schemaVersion: 1, initialScreenId: "home", screens: [
    { screenId: "home", controls: [{ target: "open-list", kind: "click" }, { target: "other", kind: "click" }] },
    { screenId: "list", controls: [] },
  ], interactions: [
    { interactionId: "other", screenId: "home", target: "other", kind: "click", destinationScreenId: "list" },
    { interactionId: "open-list", screenId: "home", target: "open-list", kind: "click", destinationScreenId: "list" },
  ] };
  const story: Story = { cues: [{ id: "1", narration: "Continue.", actions: [
    { id: "action", kind: "click", summary: "Select the list.", target: "open-list",
      prototypeInteraction: { interactionId: "open-list" } },
  ] }] };
  assert.equal(prototypeGoalPath(story, manifest).interactions[0]?.interactionId, "open-list");
  story.cues[0]!.narration = "Select the list.";
  assert.equal(prototypeGoalPath(story, manifest).interactions[0]?.interactionId, "open-list");
  const invalid = structuredClone(story);
  invalid.cues[0]!.actions[0]!.prototypeInteraction = { interactionId: "missing" };
  assert.match(prototypeGoalPath(invalid, manifest).problem!, /Cue 1.*reachable/u);
});

test("a control named in a click summary does not override the destination named in navigation", () => {
  const manifest: DemoManifest = { schemaVersion: 1, initialScreenId: "home", screens: [
    { screenId: "home", controls: [{ target: "advanced", kind: "click" }, { target: "billing-settings", kind: "click" }] },
    { screenId: "billing", controls: [] }, { screenId: "billing-settings", controls: [] },
  ], interactions: [
    { interactionId: "advanced", screenId: "home", target: "advanced", kind: "click", destinationScreenId: "billing-settings" },
    { interactionId: "billing-settings", screenId: "home", target: "billing-settings", kind: "click", destinationScreenId: "billing" },
  ] };
  const story: Story = { cues: [{ id: "1", narration: "Open billing.", actions: [
    { id: "action", kind: "click", summary: "Click the Billing Settings button." },
  ] }] };
  assert.equal(prototypeGoalPath(story, manifest).interactions[0]?.interactionId, "billing-settings");
  story.cues[0]!.actions[0]!.summary = "Open the billing button.";
  assert.equal(prototypeGoalPath(story, manifest).interactions[0]?.interactionId, "billing-settings");
});

test("a declared return with a different name exposes the missing writable step, not a missing return", () => {
  const manifest = structuredClone(goalManifest);
  manifest.screens[2]!.controls = [{ target: "return-to-catalog", kind: "click" }];
  manifest.interactions = manifest.interactions.map((item) => item.interactionId === "return"
    ? { ...item, target: "return-to-catalog", interactionId: "a3" } : item);
  const story = structuredClone(goalStory);
  story.cues[4]!.actions = [];
  const path = prototypeGoalPath(story, manifest);
  assert.equal(path.problem, undefined);
  assert.deepEqual(path.interactions.map((item) => item.interactionId), ["show", "record", "a3", "form", "name"]);
  manifest.interactions = manifest.interactions.filter((item) => item.kind !== "type");
  const broken = prototypeGoalPath(story, manifest);
  assert.match(broken.problem!, /Cue 5.*reachable type interaction.*entry-form.*writable/u);
  assert.deepEqual(broken.interactions, path.interactions.slice(0, 4));
  manifest.interactions = manifest.interactions.map((item) => item.interactionId === "a3"
    ? { ...item, destinationScreenId: "record" } : item);
  assert.match(prototypeGoalPath(story, manifest).problem!, /Cue 3.*reachable transition/u);
});

test("orientation stays on the initial screen and later cues disambiguate competing click branches", () => {
  const story: Story = { cues: [
    { id: "start", narration: "Start with the workspace.", actions: [] },
    { id: "browse", narration: "Open a project.", actions: [] },
    { id: "edit", narration: "Enter the sample name.", actions: [] },
  ] };
  const manifest: DemoManifest = { schemaVersion: 1, initialScreenId: "home", screens: [
    { screenId: "home", controls: [{ target: "project", kind: "click" }, { target: "project-beta", kind: "click" }] },
    { screenId: "archive", controls: [{ target: "back", kind: "click" }] },
    { screenId: "draft", controls: [{ target: "title", kind: "type" }] },
  ], interactions: [
    { interactionId: "first", screenId: "home", target: "project", kind: "click", destinationScreenId: "archive" },
    { interactionId: "second", screenId: "home", target: "project-beta", kind: "click", destinationScreenId: "draft" },
    { interactionId: "back", screenId: "archive", target: "back", kind: "click", destinationScreenId: "home" },
    { interactionId: "edit", screenId: "draft", target: "title", kind: "type", input: { type: "string", required: true } },
  ] };
  for (const interactions of [manifest.interactions, [...manifest.interactions].reverse()]) {
    const path = prototypeGoalPath(story, { ...manifest, interactions });
    assert.equal(path.problem, undefined);
    assert.deepEqual(path.interactions.map((item) => item.interactionId), ["second", "edit"]);
  }
  story.cues[1]!.actions = [{ id: "selected", kind: "click", summary: "Open a project.", target: "project" }];
  assert.match(prototypeGoalPath(story, manifest).problem!, /Cue 3.*reachable type interaction.*archive/u);
  story.cues[1]!.actions = [];
  story.cues[1]!.narration = "Open the archive.";
  assert.match(prototypeGoalPath(story, manifest).problem!, /Cue 3.*reachable type interaction.*archive/u);
  story.cues[1]!.narration = "Open notifications.";
  assert.match(prototypeGoalPath(story, manifest).problem!, /Cue 2.*reachable transition/u);
  story.cues[1]!.narration = "Open a project.";
  manifest.interactions = manifest.interactions.map((item) => item.interactionId === "first"
    ? { ...item, target: "project-alpha" } : item);
  manifest.screens[0]!.controls = [{ target: "project-alpha", kind: "click" }, { target: "project-beta", kind: "click" }];
  assert.deepEqual(prototypeGoalPath(story, manifest).interactions.map((item) => item.interactionId), ["second", "edit"]);
  story.cues.pop();
  assert.match(prototypeGoalPath(story, manifest).problem!, /Cue 2.*multiple reachable destinations/u);
  story.cues.push({ id: "return", narration: "Return to home.", actions: [] });
  manifest.screens[2]!.controls = [...manifest.screens[2]!.controls, { target: "back", kind: "click" }];
  manifest.interactions = [...manifest.interactions,
    { interactionId: "back", screenId: "draft", target: "back", kind: "click", destinationScreenId: "home" }];
  assert.match(prototypeGoalPath(story, manifest).problem!, /Cue 2.*multiple reachable destinations/u);
});

test("a cue can click a local control before its final navigation", () => {
  const story: Story = { cues: [{ id: "browse", narration: "Click Other, then open details.", actions: [
    { id: "first", kind: "click", summary: "Click Other.", target: "other", prototypeInteraction: { interactionId: "other" } },
    { id: "second", kind: "click", summary: "Open details.", target: "go", prototypeInteraction: { interactionId: "go" } },
  ] }] };
  const clicks = () => prototypeGoalPath(story, applied.manifest).interactions.map((item) => item.interactionId);
  assert.deepEqual(clicks(), ["other", "go"]);
  for (const action of story.cues[0]!.actions) delete action.prototypeInteraction;
  assert.deepEqual(clicks(), ["other", "go"]);
  story.cues[0]!.actions.reverse();
  assert.match(prototypeGoalPath(story, applied.manifest).problem!, /Cue 1.*transition/u);
});

test("a generated proposal must keep required interactions in order even for narration-only cues", async () => {
  const story: Story = { cues: [{ id: "first", narration: "Enter a name.", actions: [] },
    { id: "second", narration: "Click Other.", actions: [] }] };
  const state = await setup(story);
  try {
    const after: Story = { cues: story.cues.map((cue) => ({ ...cue, prototypeScreenId: "home" })) };
    after.cues[1]!.actions = [{ id: "other", kind: "click", summary: "Click Other.", target: "other",
      prototypeInteraction: { interactionId: "other" } }];
    state.set({ message: "Review.", story: after, a2uiMessages: [] });
    await assert.rejects(state.chat.sendMessage("Generate actions.", "edition-1", "model"), /needs the type interaction "name".*home/u);
    after.cues[1]!.actions.push(mapped.cues[0]!.actions[0]!);
    assert.throws(() => normalizeDemoProposal(story, after, applied.manifest), /click interaction "other".*Story order/u);
    after.cues[0]!.actions = [after.cues[1]!.actions.pop()!];
    assert.deepEqual(normalizeDemoProposal(story, after, applied.manifest), after);
    assert.deepEqual(state.store.getSavedProject().editions[0]!.story, story);
  } finally { await state.directory.cleanup(); }
});

test("action generation receives the complete pinned path and never a failed prefix", async () => {
  const state = await setup(goalStory);
  try {
    state.artifact({ ...applied, manifest: goalManifest });
    const preview = await state.chat.prepareRequest("Generate actions.", "edition-1", "model");
    const prompt = validateChatSinglePrompt(JSON.parse(preview.prompt));
    assert.deepEqual(prompt.demo?.goalPath, [
      { screenId: "welcome", interactionId: "show" }, { screenId: "catalog", interactionId: "record" },
      { screenId: "record", interactionId: "return" }, { screenId: "catalog", interactionId: "form" },
      { screenId: "entry-form", interactionId: "name" },
    ]);
    assert.deepEqual(prompt.story, goalStory);
    state.chat.cancelPreparedRequest(preview.consentId);
    state.artifact({ ...applied, manifest: { ...goalManifest, interactions: goalManifest.interactions.slice(0, -1) } });
    const missing = await state.chat.prepareRequest("Generate actions.", "edition-1", "model");
    assert.equal(validateChatSinglePrompt(JSON.parse(missing.prompt)).demo?.goalPath, undefined);
  } finally { await state.directory.cleanup(); }
});
