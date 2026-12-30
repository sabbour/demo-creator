import assert from "node:assert/strict";
import test from "node:test";
import { acceptCandidate, planFingerprint, resetReviewState } from "../src/shared/drafts.js";
import type { DraftComparison } from "../src/shared/drafts.js";
import type { Edition } from "../src/shared/model.js";
import { sampleProject } from "./helpers.js";
import {
  generatedChatResponseSchema,
  normalizeGeneratedStory,
  parseProjectYaml,
  stringifyProjectYaml,
  validateProject,
  validateReviewedPlan,
  validateStory
} from "../src/shared/validation.js";

function prototypeEdition(): Edition {
  return {
    schemaVersion: 1, id: "prototype-edition", name: "Prototype Edition", referenceIds: [], reviewState: "draft",
    prototypeVersionRef: { projectId: "project-1", prototypeId: "prototype-1", revision: 7, contentHash: "a".repeat(64) },
    story: { cues: [{
      id: "prototype-cue", narration: "Enter the name.", prototypeScreenId: "screen-1",
      actions: [
        { id: "typed", kind: "type", summary: "Enter a name.", target: "name", prototypeInteraction: {
          interactionId: "set-name", input: { text: "demo", options: [null, true, 2, { key: "value" }] }
        } },
        { id: "held", kind: "hold", summary: "Pause." }
      ]
    }] }
  };
}

test("Prototype Editions round trip with typed targets and ordinary Editions stay unchanged", () => {
  const project = sampleProject();
  const legacy = project.editions[0]!;
  legacy.story.cues[0]!.componentRef = { packId: "pack-1", packVersion: "1.2.3", componentId: "overview" };
  legacy.story.cues[0]!.actions[0]!.target = "legacy target";
  project.editions.push(prototypeEdition());
  assert.deepEqual(parseProjectYaml(stringifyProjectYaml(project)), project);
  assert.deepEqual(validateProject(project), project);
  const generated = structuredClone(project.editions[1]!.story);
  const generatedCue = generated.cues[0]!;
  assert.deepEqual(normalizeGeneratedStory({
    cues: [{ ...generatedCue, componentRef: null, actions: generatedCue.actions.map((action) =>
      action.kind === "hold" ? { ...action, target: null } : action) }]
  }), project.editions[1]!.story);
  assert.doesNotThrow(() => generatedChatResponseSchema.toJSONSchema());
  const generatedLegacy = normalizeGeneratedStory({ cues: [{
    id: "cue", narration: "", actions: [{ id: "action", kind: "hold", summary: "Hold.", target: null }], componentRef: null
  }] });
  assert.deepEqual(generatedLegacy, { cues: [{ id: "cue", narration: "", actions: [{ id: "action", kind: "hold", summary: "Hold." }] }] });
});

test("Prototype Edition validation rejects invalid pins and mixed or incomplete targets", () => {
  const project = sampleProject();
  project.editions.push(prototypeEdition());
  const invalid = (mutate: (edition: Edition) => void, message: RegExp) => {
    const copy = structuredClone(project);
    mutate(copy.editions[1]!);
    assert.throws(() => validateProject(copy), message);
  };
  invalid((edition) => { edition.prototypeVersionRef!.revision = 0; }, /revision/);
  invalid((edition) => { edition.prototypeVersionRef!.revision = 1.5; }, /revision/);
  invalid((edition) => { edition.prototypeVersionRef!.contentHash = "A".repeat(64); }, /contentHash/);
  invalid((edition) => { edition.prototypeVersionRef!.contentHash = "short"; }, /contentHash/);
  invalid((edition) => { edition.prototypeVersionRef!.projectId = "different"; }, /not project/);
  invalid((edition) => { edition.prototypeVersionRef!.prototypeId = " "; }, /prototypeId/);
  invalid((edition) => { edition.story.cues[0]!.componentRef = { packId: "p", packVersion: "1.0.0", componentId: "c" }; }, /cannot mix/);
  invalid((edition) => { edition.reviewState = "reviewed"; delete edition.story.cues[0]!.prototypeScreenId; }, /needs a Prototype screen/);
  invalid((edition) => { delete edition.prototypeVersionRef; }, /need an Edition Prototype version pin/);
  invalid((edition) => { edition.reviewState = "reviewed"; delete edition.story.cues[0]!.actions[0]!.target; }, /needs a target/);
  invalid((edition) => { edition.story.cues[0]!.actions[0]!.target = " "; }, /cannot be empty/);
  invalid((edition) => { edition.reviewState = "reviewed"; delete edition.story.cues[0]!.actions[0]!.prototypeInteraction; }, /needs a Prototype interaction/);
  invalid((edition) => { edition.story.cues[0]!.actions[0]!.prototypeInteraction!.interactionId = " "; }, /interactionId/);
  invalid((edition) => { edition.story.cues[0]!.actions[1]!.target = "name"; }, /hold cannot have a target/);
  invalid((edition) => { edition.story.cues[0]!.actions[1]!.prototypeInteraction = { interactionId: "hold" }; }, /hold cannot have a Prototype interaction/);
  invalid((edition) => { edition.story.cues[0]!.actions[0]!.id = edition.story.cues[0]!.id; }, /Duplicate ID/);
});

test("Prototype drafts retain unresolved copied intent, while reviewed Stories require complete mappings", () => {
  const project = sampleProject();
  const source = project.editions[0]!;
  source.story.cues[0]!.componentRef = { packId: "pack-1", packVersion: "1.0.0", componentId: "component-1" };
  source.story.cues[0]!.actions[0]!.target = "legacy intent";
  project.editions.push(prototypeEdition());
  const edition = project.editions[1]!;
  const cue = edition.story.cues[0]!;
  delete cue.prototypeScreenId;
  const action = cue.actions[0]!;
  delete action.target;
  delete action.prototypeInteraction;
  assert.deepEqual(parseProjectYaml(stringifyProjectYaml(project)), project);
  assert.deepEqual(source.story.cues[0]!.componentRef, { packId: "pack-1", packVersion: "1.0.0", componentId: "component-1" });
  assert.equal(source.story.cues[0]!.actions[0]!.target, "legacy intent");
  assert.throws(() => validateReviewedPlan(edition), /needs a Prototype screen ID/);
  edition.reviewState = "reviewed";
  assert.throws(() => validateProject(project), /needs a Prototype screen ID/);
  edition.reviewState = "draft";
  action.target = "name";
  assert.doesNotThrow(() => validateProject(project));
  assert.throws(() => validateReviewedPlan(edition), /needs a Prototype interaction/);
  edition.reviewState = "reviewed";
  assert.throws(() => validateProject(project), /needs a Prototype interaction/);
  edition.reviewState = "draft";
  delete action.target;
  action.prototypeInteraction = { interactionId: "set-name" };
  assert.doesNotThrow(() => validateProject(project));
  assert.throws(() => validateReviewedPlan(edition), /needs a target/);
  edition.reviewState = "reviewed";
  assert.throws(() => validateProject(project), /needs a target/);
  action.target = "name";
  cue.prototypeScreenId = "screen-1";
  assert.doesNotThrow(() => validateProject(project));
  assert.doesNotThrow(() => validateReviewedPlan(edition));
});

test("Prototype interaction input accepts JSON values and rejects unbounded or non-JSON values", () => {
  const project = sampleProject();
  project.editions.push(prototypeEdition());
  const edition = project.editions[1]!;
  const interaction = edition.story.cues[0]!.actions[0]!.prototypeInteraction!;
  for (const input of [null, false, 0, "", [], {}]) {
    interaction.input = input;
    assert.deepEqual(parseProjectYaml(stringifyProjectYaml(project)), project);
  }
  interaction.input = { schemaVersion: "v1", prototypeInteraction: { input: { schemaVersion: "custom" } } };
  assert.deepEqual(parseProjectYaml(stringifyProjectYaml(project)), project);
  for (const input of [undefined, NaN, Infinity, new Date(), () => 1, { key: undefined }, { key: new Date() }]) {
    if (input === undefined) {
      delete interaction.input;
      assert.doesNotThrow(() => validateProject(project));
    } else {
      Object.assign(interaction, { input });
      assert.throws(() => validateProject(project));
    }
  }
  Object.assign(interaction, { input: "x".repeat(16_384) });
  assert.throws(() => validateProject(project), /16 KiB/);
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  Object.assign(interaction, { input: cycle });
  assert.throws(() => validateProject(project), /16 levels/);
  let nested: unknown = null;
  for (let index = 0; index < 17; index++) nested = [nested];
  Object.assign(interaction, { input: nested });
  assert.throws(() => validateProject(project), /16 levels/);
});

test("valid project keeps cue and action order", () => {
  const project = sampleProject();
  project.editions[0]!.story.cues.push({
    id: "cue-2",
    narration: "Show the detail.",
    actions: [
      { id: "action-2", kind: "type", summary: "Enter a search term." },
      { id: "action-3", kind: "select", summary: "Choose a result." }
    ]
  });
  const parsed = validateProject(project);
  assert.deepEqual(parsed.editions[0]?.story.cues.map((cue) => cue.id), ["cue-1", "cue-2"]);
  assert.deepEqual(parsed.editions[0]?.story.cues[1]?.actions.map((action) => action.id), ["action-2", "action-3"]);
});

test("YAML parser rejects unsafe data and non-integer project or edition versions", () => {
  const base = [
    "schemaVersion: 1",
    "id: project-1",
    "name: Sample",
    "description: A description",
    "references: []",
    "editions:",
    "  - schemaVersion: 1",
    "    id: edition-1",
    "    name: Edition",
    "    referenceIds: []",
    "    reviewState: draft",
    "    story:",
    "      cues: []"
  ].join("\n");
  assert.throws(() => parseProjectYaml(`${base}\nname: Changed`), /duplicate|Could not parse YAML/i);
  const aliasYaml = [
    "schemaVersion: 1",
    "id: project-1",
    "name: Sample",
    "description: A description",
    "references: &refs []",
    "editions: *refs"
  ].join("\n");
  assert.throws(() => parseProjectYaml(aliasYaml), /alias|Could not read YAML/i);
  assert.throws(() => parseProjectYaml(base.replace("name: Sample", "name: !unsafe Sample")), /tag/i);
  assert.throws(() => parseProjectYaml(base.replace("schemaVersion: 1", "schemaVersion: 1.0")), /integer/i);
  assert.throws(() => parseProjectYaml(base.replace(
    "schemaVersion: 1",
    'schemaVersion: "1"'
  )), /schemaVersion|integer/i);
  assert.throws(() => parseProjectYaml(base.replace(
    "  - schemaVersion: 1",
    '  - schemaVersion: "1"'
  )), /schemaVersion|integer/i);
});

test("project validation rejects unsafe links and local reference paths", () => {
  const project = sampleProject();
  project.references.push(
    { id: "bad-url", kind: "webPage", uri: "javascript:alert(1)" },
    { id: "bad-path", kind: "screenshot", uri: "../outside.png" }
  );
  assert.throws(() => validateProject(project), /HTTP or HTTPS|references/i);
});

test("edition links reject unknown and duplicate project reference IDs", () => {
  const missing = sampleProject();
  missing.editions[0]!.referenceIds = ["missing-reference"];
  assert.throws(() => validateProject(missing), /links to missing reference/i);

  const duplicate = sampleProject();
  duplicate.references.push({
    id: "reference-1",
    kind: "webPage",
    uri: "https://example.test/guide"
  });
  duplicate.editions[0]!.referenceIds = ["reference-1", "reference-1"];
  assert.throws(() => validateProject(duplicate), /Duplicate ID.*referenceIds/i);
});

test("project validation rejects duplicate reference, edition, cue, and action IDs", () => {
  const duplicateReferences = sampleProject();
  duplicateReferences.references.push(
    { id: "reference-1", kind: "webPage", uri: "https://example.test/one" },
    { id: "reference-1", kind: "webPage", uri: "https://example.test/two" }
  );
  assert.throws(() => validateProject(duplicateReferences), /Duplicate ID "reference-1"/);

  const duplicateEditions = sampleProject();
  duplicateEditions.editions.push(structuredClone(duplicateEditions.editions[0]!));
  assert.throws(() => validateProject(duplicateEditions), /Duplicate ID "edition-1"/);

  const duplicateCues = sampleProject();
  duplicateCues.editions[0]!.story.cues.push(
    structuredClone(duplicateCues.editions[0]!.story.cues[0]!)
  );
  assert.throws(() => validateProject(duplicateCues), /Duplicate ID "cue-1"/);

  const duplicateActions = sampleProject();
  duplicateActions.editions[0]!.story.cues[0]!.actions.push(
    structuredClone(duplicateActions.editions[0]!.story.cues[0]!.actions[0]!)
  );
  assert.throws(() => validateProject(duplicateActions), /Duplicate ID "action-1"/);
});

test("project validation rejects unsupported project and edition schema versions", () => {
  const unsupportedProject = sampleProject();
  Object.assign(unsupportedProject, { schemaVersion: 2 });
  assert.throws(() => validateProject(unsupportedProject), /schemaVersion|Invalid input/i);

  const unsupportedEdition = sampleProject();
  Object.assign(unsupportedEdition.editions[0]!, { schemaVersion: 2 });
  assert.throws(() => validateProject(unsupportedEdition), /schemaVersion|Invalid input/i);
});

test("default edition IDs must resolve, while legacy projects stay unchanged", () => {
  const legacy = sampleProject();
  assert.equal(validateProject(legacy).defaultEditionId, undefined);
  assert.deepEqual(parseProjectYaml(stringifyProjectYaml(legacy)), legacy);

  const emptyLegacy = sampleProject();
  emptyLegacy.editions = [];
  assert.deepEqual(parseProjectYaml(stringifyProjectYaml(emptyLegacy)), emptyLegacy);

  const project = sampleProject();
  project.editions.push({
    schemaVersion: 1,
    id: "edition-2",
    name: "Second",
    referenceIds: [],
    reviewState: "draft",
    story: { cues: [] }
  });
  project.defaultEditionId = "edition-2";
  assert.equal(validateProject(project).defaultEditionId, "edition-2");
  assert.deepEqual(parseProjectYaml(stringifyProjectYaml(project)), project);

  project.defaultEditionId = "missing";
  assert.throws(() => validateProject(project), /default edition.*not in this project/i);
});

test("reviewed plans need a cue, narration, and a summary for each action", () => {
  const project = sampleProject();
  const edition = project.editions[0]!;
  edition.reviewState = "reviewed";
  edition.story.cues = [];
  assert.throws(() => validateProject(project), /at least one cue/i);
  edition.story.cues = [{ id: "cue-1", narration: " ", actions: [] }];
  assert.throws(() => validateProject(project), /needs narration/i);
  edition.story.cues = [{
    id: "cue-1",
    narration: "A cue.",
    actions: [{ id: "action-1", kind: "click", summary: " " }]
  }];
  assert.throws(() => validateReviewedPlan(edition), /needs a summary/i);
});

test("project schema accepts only HTTP(S) links and the full local media extension matrix", () => {
  const references = [
    { id: "web", kind: "webPage", uri: "https://example.test/guide" },
    { id: "figma", kind: "figma", uri: "http://example.test/design" },
    { id: "png", kind: "screenshot", uri: "references/screen.png" },
    { id: "jpg", kind: "screenshot", uri: "references/screen.jpg" },
    { id: "jpeg", kind: "screenshot", uri: "references/screen.jpeg" },
    { id: "webp", kind: "screenshot", uri: "references/screen.webp" },
    { id: "svg", kind: "screenshot", uri: "references/screen.svg" },
    { id: "mp4", kind: "walkthroughVideo", uri: "references/demo.mp4" },
    { id: "webm", kind: "walkthroughVideo", uri: "references/demo.webm" }
  ] as const;
  for (const reference of references) {
    const project = sampleProject();
    project.references.push(reference);
    assert.equal(validateProject(project).references[0]?.uri, reference.uri);
  }

  for (const reference of [
    { id: "gif", kind: "screenshot", uri: "references/screen.gif" },
    { id: "fig-file", kind: "figma", uri: "references/design.fig" }
  ] as const) {
    const project = sampleProject();
    project.references.push(reference);
    assert.throws(() => validateProject(project), /HTTP or HTTPS|does not support/i);
  }
});

test("review reset changes a reviewed edition to Draft and leaves Draft unchanged", () => {
  const project = sampleProject();
  const edition = project.editions[0]!;
  edition.reviewState = "reviewed";
  resetReviewState(edition);
  assert.equal(edition.reviewState, "draft");
  resetReviewState(edition);
  assert.equal(edition.reviewState, "draft");
});

test("candidate acceptance leaves the edition in Draft state and rejects a stale plan", () => {
  const project = sampleProject();
  const edition = project.editions[0]!;
  const candidate: DraftComparison = {
    editionId: edition.id,
    story: {
      cues: [{ id: "candidate-cue", narration: "A new story.", actions: [] }]
    },
    fingerprint: planFingerprint(edition),
    sourceDescription: project.description
  };
  const accepted = acceptCandidate(project, candidate);
  assert.equal(accepted.kind, "accepted");
  if (accepted.kind === "accepted") {
    assert.equal(accepted.project.editions[0]?.reviewState, "draft");
    assert.equal(accepted.project.editions[0]?.story.cues[0]?.narration, "A new story.");
    assert.equal(project.editions[0]?.story.cues[0]?.narration, "Introduce the product.");
  }

  edition.story.cues[0]!.narration = "Changed after comparison.";
  const stale = acceptCandidate(project, candidate);
  assert.equal(stale.kind, "stale");
});

test("candidate acceptance rejects changed source text and invalid stories", () => {
  const project = sampleProject();
  const edition = project.editions[0]!;
  const candidate: DraftComparison = {
    editionId: edition.id,
    story: { cues: [] },
    fingerprint: planFingerprint(edition),
    sourceDescription: "A different description."
  };
  assert.throws(() => acceptCandidate(project, candidate), /description changed/i);
  assert.throws(() => validateStory({ cues: [{ id: "x", narration: "n", actions: [], unexpected: true }] }), /unrecognized/i);
});

test("YAML round trip preserves the project contract", () => {
  const project = sampleProject();
  assert.deepEqual(parseProjectYaml(stringifyProjectYaml(project)), project);
});
test("saved documents require safe retained paths, exact metadata, and supported extensions", () => {
  const project = sampleProject();
  const document = {
    id: "document", kind: "document", uri: "references/original.docx",
    byteLength: 0, sha256: "a".repeat(64), formatStatus: "not-inspected"
  };
  for (const suffix of [".docx", ".md", ".markdown", ".txt"]) {
    assert.equal(validateProject({ ...project, references: [{ ...document, uri: `references/original${suffix}` }] }).references[0]!.kind, "document");
  }
  for (const change of [
    { uri: "../escape.docx" }, { uri: "references/executable.exe" },
    { byteLength: -1 }, { byteLength: 1.5 }, { sha256: "bad" }, { sha256: "A".repeat(64) },
    { sha256: undefined }, { byteLength: undefined }, { formatStatus: undefined },
    { formatStatus: "extracted" }, { extractedText: "not permitted" }
  ]) {
    assert.throws(() => validateProject({ ...project, references: [{ ...document, ...change }] }));
  }
});
