import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as ts from "typescript";
import type { DemoProject, Edition, PrototypeVersionRef } from "../src/shared/model.js";
import { validateProject } from "../src/shared/validation.js";
import {
  copyDemoStory, demoActionMapping, demoInputText, demoManifestForEdition, demoMappingProblems,
  loadDemoApplied, newDemoEdition, parseDemoInput, sameDemoPin, unmapDemoCue, type DemoApplied, type DemoManifest,
} from "../src/renderer/demo-editor.js";

const pin: PrototypeVersionRef = { projectId: "project", prototypeId: "prototype", revision: 2, contentHash: "a".repeat(64) };
const manifest: DemoManifest = {
  schemaVersion: 1, initialScreenId: "home",
  screens: [{ screenId: "home", controls: [{ target: "name", kind: "type" }, { target: "go", kind: "click" }] },
    { screenId: "details", controls: [{ target: "go", kind: "click" }] }],
  interactions: [
    { interactionId: "name", screenId: "home", target: "name", kind: "type", input: { type: "string", required: true } },
    { interactionId: "go", screenId: "home", target: "go", kind: "click", destinationScreenId: "details" },
    { interactionId: "go", screenId: "details", target: "go", kind: "click" },
  ],
};
const applied: DemoApplied = { prototypeId: pin.prototypeId, revision: pin.revision, contentHash: pin.contentHash,
  stageId: "b".repeat(64), previewHtml: "<html>not embedded</html>", manifest };
const source: Edition = {
  schemaVersion: 1, id: "source", name: "Source", referenceIds: [], reviewState: "reviewed",
  story: { cues: [{ id: "cue", narration: "Keep this narration.", componentRef: { packId: "old", packVersion: "1", componentId: "legacy" },
    actions: [{ id: "action", kind: "type", summary: "Enter the old written intent.", target: "legacy-field" },
      { id: "hold", kind: "hold", summary: "Pause" }] }] },
};
const project = (): DemoProject => ({ schemaVersion: 3, id: "project", name: "Project", description: "Description",
  packDependencies: [{ packId: "pack", version: "1.0.0", contentHash: "a".repeat(64) }], references: [], editions: [structuredClone(source)] });

test("copies source cues and action IDs without copying legacy targets or changing the source", () => {
  const owner = project();
  const before = structuredClone(owner);
  const edition = newDemoEdition(owner, pin, "  New demo  ", "source", "new");
  assert.equal(edition.name, "New demo");
  assert.deepEqual(edition.story.cues, [{ id: "cue", narration: "Keep this narration.", actions: [
    { id: "action", kind: "type", summary: "Enter the old written intent." }, { id: "hold", kind: "hold", summary: "Pause" },
  ] }]);
  assert.deepEqual(owner, before);
  assert.equal(edition.prototypeVersionRef?.revision, 2);
  assert.deepEqual(newDemoEdition(owner, pin, "Blank", "", "blank").story, { cues: [] });
  assert.throws(() => newDemoEdition(owner, { ...pin, projectId: "other" }, "Name", "", "new"), /another Project/);
  assert.throws(() => newDemoEdition(owner, pin, "Name", "missing", "new"), /no longer available/);
});

test("copies Prototype mappings only for the exact pin and keeps typed input independent", () => {
  const value = structuredClone(source);
  delete value.story.cues[0]!.componentRef;
  value.prototypeVersionRef = pin;
  value.story.cues[0]!.prototypeScreenId = "home";
  value.story.cues[0]!.actions[0] = { id: "action", kind: "type", summary: "Enter", target: "name",
    prototypeInteraction: { interactionId: "name", input: 0 } };
  const copy = copyDemoStory(value, pin);
  assert.deepEqual(copy.cues[0]!.actions[0]!.prototypeInteraction, { interactionId: "name", input: 0 });
  assert.equal(copy.cues[0]!.prototypeScreenId, "home");
  assert.equal(copyDemoStory(value, { ...pin, revision: 3 }).cues[0]!.actions[0]!.target, undefined);
  assert.equal(copyDemoStory(value, { ...pin, contentHash: "b".repeat(64) }).cues[0]!.prototypeScreenId, undefined);
  assert.notEqual(copy.cues[0]!.actions[0]!.prototypeInteraction, value.story.cues[0]!.actions[0]!.prototypeInteraction);
});

test("resolves targets by screen and kind and preserves false, zero and empty typed input", () => {
  const edition = newDemoEdition(project(), pin, "Demo", "", "new");
  edition.story.cues = [{ id: "cue", narration: "Cue", prototypeScreenId: "home", actions: [
    { id: "go", kind: "click", summary: "Go", target: "go", prototypeInteraction: { interactionId: "go" } },
    { id: "input", kind: "type", summary: "Name", target: "name", prototypeInteraction: { interactionId: "name", input: "" } },
  ] }];
  assert.deepEqual(demoMappingProblems(edition, manifest), ["Action 1 in cue 1 changes screen and must end the cue."]);
  assert.equal(demoActionMapping(edition.story.cues[0]!, edition.story.cues[0]!.actions[0]!, manifest)?.destinationScreenId, "details");
  edition.story.cues[0]!.prototypeScreenId = "details";
  assert.equal(demoActionMapping(edition.story.cues[0]!, edition.story.cues[0]!.actions[0]!, manifest)?.destinationScreenId, undefined);
  edition.story.cues[0]!.prototypeScreenId = "home";
  edition.story.cues[0]!.actions[0]!.target = "wrong";
  assert.ok(demoMappingProblems(edition, manifest).some((message) => /needs a target/.test(message)));
  assert.deepEqual(parseDemoInput("", { type: "string", required: true }), { value: "" });
  assert.deepEqual(parseDemoInput("", { type: "string" }, true), { value: "" });
  assert.deepEqual(parseDemoInput("", { type: "string" }, false), { value: undefined });
  assert.deepEqual(parseDemoInput("0", { type: "number" }), { value: 0 });
  assert.deepEqual(parseDemoInput("false", { type: "boolean" }), { value: false });
  assert.equal(demoInputText(false), "false");
  assert.equal(demoInputText(0), "0");
  assert.match(parseDemoInput("yes", { type: "boolean" }).error!, /true or false/);
});

test("changing a cue screen clears mappings but retains typed input for explicit remapping", () => {
  const cue = { id: "cue", narration: "Cue", prototypeScreenId: "home", actions: [
    { id: "go", kind: "click" as const, summary: "Go", target: "go", prototypeInteraction: { interactionId: "go" } },
    { id: "input", kind: "type" as const, summary: "Name", target: "name", prototypeInteraction: { interactionId: "name", input: false } },
  ] };
  const inputs = unmapDemoCue(cue);
  assert.equal(inputs.get("input"), false);
  assert.deepEqual(cue.actions.map((action) => [action.target, action.prototypeInteraction]), [[undefined, undefined], [undefined, undefined]]);
});

test("stale manifest identity and missing stage cannot satisfy review or overwrite a Story", async () => {
  const edition = newDemoEdition(project(), pin, "Demo", "", "new");
  edition.story.cues = [{ id: "cue", narration: "Cue", actions: [] }];
  const before = structuredClone(edition);
  assert.equal(demoManifestForEdition(edition, { ...applied, revision: 3 }), undefined);
  assert.equal(demoManifestForEdition(edition, { ...applied, contentHash: "c".repeat(64) }), undefined);
  assert.match(demoMappingProblems(edition, undefined)[0]!, /unavailable/);
  assert.deepEqual(edition, before);
  const calls: unknown[][] = [];
  const api = { loadAppliedPrototype: async (...args: unknown[]) => { calls.push(args); return applied; } };
  assert.equal(await loadDemoApplied(api, pin), applied);
  assert.deepEqual(calls, [[pin.prototypeId, pin.revision, pin.contentHash]]);
  await assert.rejects(loadDemoApplied({ loadAppliedPrototype: async () => ({ ...applied, revision: 3 }) }, pin), /does not match/);
  await assert.rejects(loadDemoApplied({}, pin), /cannot load/);
  const owner = project(); owner.editions.push(edition);
  assert.doesNotThrow(() => validateProject(owner));
});

test("Create demo confirmation binds its initial revision and writes nothing when stale", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === "confirmDemoCreation");
  assert.ok(declaration);
  const js = ts.transpileModule(declaration.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const owner = project();
  let writes = 0;
  const context = {
    demoCreation: { projectId: owner.id, version: "old", prototypeId: pin.prototypeId, revision: "2",
      name: "Demo", sourceId: "source", busy: false, error: "" },
    project: owner, version: "new", prototypeState: { prototypes: [{ id: pin.prototypeId, versions: [{ revision: 2, contentHash: pin.contentHash }] }] },
    isDirty: () => false, render() {}, newDemoEdition, newId: () => "new", loadDemoApplied,
    window: { demoCreator: { saveProject: async () => { writes++; } } },
  };
  runInNewContext(`${js}\nglobalThis.confirm = confirmDemoCreation;`, context);
  await (context as typeof context & { confirm: () => Promise<void> }).confirm();
  assert.equal(writes, 0);
  assert.match(context.demoCreation.error, /Project changed/);
});

test("a failed stage load is cached by pin until an explicit retry", async () => {
  const source = await readFile("src/renderer/index.ts", "utf8");
  const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === "ensureDemoManifest");
  assert.ok(declaration);
  const js = ts.transpileModule(declaration.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const edition = newDemoEdition(project(), pin, "Demo", "", "new");
  let calls = 0;
  let renders = 0;
  const context = {
    project: { id: "project", editions: [edition] }, view: { kind: "edition", id: edition.id },
    demoApplied: undefined, demoAppliedLoading: "", demoAppliedError: "", demoAppliedErrorPin: "",
    demoManifestForEdition, sameDemoPin, rendererErrorText: (error: Error) => error.message,
    window: { demoCreator: {} }, loadDemoApplied: async () => { calls++; throw new Error("missing"); },
    render: () => { renders++; },
  };
  runInNewContext(`${js}\nglobalThis.ensure = ensureDemoManifest;`, context);
  const ensure = (context as typeof context & { ensure: (value: Edition) => Promise<void> }).ensure;
  await ensure(edition);
  await ensure(edition);
  assert.equal(calls, 1);
  assert.equal(renders, 1);
  assert.equal(context.demoAppliedError, "missing");
  context.demoAppliedErrorPin = "";
  await ensure(edition);
  assert.equal(calls, 2);
});
