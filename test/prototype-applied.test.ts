import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { PrototypeWorkspace } from "../src/main/prototype-workspace.js";
import type { Edition } from "../src/shared/model.js";
import { prototypeStageUrl, type PrototypeInteractionManifestV1, type PrototypeStageSnapshotV1 } from "../src/shared/prototype-stage.js";
import { makeTestDirectory } from "./helpers.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const manifest = {
  schemaVersion: 1 as const,
  initialScreenId: "home",
  screens: [
    { screenId: "home", controls: [{ target: "next", kind: "click" as const }] },
    { screenId: "details", controls: [] },
  ],
  interactions: [{ interactionId: "next", screenId: "home", target: "next", kind: "click" as const, destinationScreenId: "details" }],
};
const ready = (available = true) => ({
  activeScreenId: "home", settled: true,
  controls: [{ target: "next", kind: "click" as const, available }],
});
const instance = (candidate: { id: string }) => `${candidate.id}-00000000-0000-4000-8000-000000000001`;
const confirm = (workspace: PrototypeWorkspace, candidate: { prototypeId: string; id: string; contentHash: string }, available = true) =>
  workspace.confirmPrototypeStage(candidate.prototypeId, candidate.id, candidate.contentHash, instance(candidate), ready(available));
const apply = (workspace: PrototypeWorkspace, candidate: { prototypeId: string; id: string; contentHash: string }) =>
  workspace.apply(candidate.prototypeId, candidate.id, candidate.contentHash, instance(candidate));

async function fixture(t: Parameters<typeof makeTestDirectory>[0]) {
  const directory = (await makeTestDirectory(t, ".test-prototype-applied-")).path;
  await mkdir(path.join(directory, ".demo-creator"));
  const pin = { packId: "sample", version: "1.0.0", contentHash: hash("pack") };
  const project = {
    schemaVersion: 3 as const, id: randomUUID(), name: "Applied stage", description: "Build a stage.",
    references: [], editions: [] as Edition[], packDependencies: [pin],
  };
  let version = hash("project");
  const context = () => ({ filePath: path.join(directory, "demo.yaml"), project: structuredClone(project), version });
  const store = {
    getOpenProjectContext: context,
    withProjectWriteLock: async (action: () => Promise<unknown>) => action(),
    assertCurrentVersion: async (expected: string) => assert.equal(expected, version),
  };
  const files = [
    { path: "consumer/manifest.json", bytes: Buffer.from(JSON.stringify({
      schemaVersion: 2, packId: pin.packId, packVersion: pin.version, dependencies: [], dependencyComponents: [],
      dependencyTokens: [], dependencyIcons: [], componentIconUsage: [], templateIconUsage: [], scopeId: "sample",
      components: [{ componentId: "sample", sourcePath: "consumer/sample.tsx", exportName: "Sample", usage: "Render.",
        supportedProfiles: ["desktop-light"], api: { props: [], fieldRoles: [], slots: [], events: [], variants: [], states: [] },
        examplePath: "consumer/example.tsx" }], templates: [], identityMap: [],
      tokenFiles: { css: "consumer/tokens.css", json: "consumer/tokens.json" }, tokens: [],
      patterns: "design/patterns.json", api: "consumer/api.json", apiDocs: "consumer/API.md",
      guide: "consumer/guide.md", readme: "consumer/README.md",
    })) },
    { path: "design/patterns.json", bytes: Buffer.from(JSON.stringify({ schemaVersion: 1, patterns: [{
      patternId: "sample", name: "Sample", type: "list-browse", componentIds: [], tokenIds: [], evidence: [],
      layouts: [{ profileId: "desktop-light", stateId: "default", breakpoint: { minWidth: 320, maxWidth: 1280 },
        regions: [], placements: [], form: null }],
    }] })) },
    { path: "consumer/tokens.json", bytes: Buffer.from(JSON.stringify({ tokens: [] })) },
  ];
  const output = (label = "Original", withManifest = true) => JSON.stringify({
    files: [{ path: "src/App.tsx", content: `import React, {useState} from "react";
      export default function App(){const [screen,setScreen]=useState("home");
      return <main data-prototype-screen={screen}><h1>${label}</h1>{screen==="home" &&
      <button data-prototype-target="next" data-prototype-interaction="next" onClick={()=>setScreen("details")}>Next</button>}</main>;}` }],
    ...(withManifest ? { manifest } : {}),
    basePackId: pin.packId,
    compositions: [{ packId: pin.packId, composition: { patternId: "sample", profileId: "desktop-light",
      regions: [], gaps: [], validation: null } }],
  });
  let result = output();
  const workspace = () => new PrototypeWorkspace({
    projectStore: store as never,
    agentTasks: {
      startProject: async () => randomUUID(), parentSessionId: () => "parent",
      refresh: async () => {}, task: async () => ({ status: "completed", result }),
      cancelProject: async () => "stopped",
    } as never,
    ensureParentSession: async () => {},
    library: { load: async () => ({
      record: pin, manifest: { consumerManifestPath: "consumer/manifest.json", dependencies: [] }, files,
    } as never) },
  });
  const statePath = path.join(directory, ".demo-creator", "prototypes.json");
  const loadState = async () => JSON.parse(await readFile(statePath, "utf8"));
  const saveState = async (state: unknown) => writeFile(statePath, JSON.stringify(state));
  const candidate = async (workspace: PrototypeWorkspace, goalEditionId?: string) => {
    const state = await workspace.create({ name: "Stage", scenario: "Build a stage." });
    const id = state.prototypes[0]!.id;
    await workspace.start(id, "Build the stage.", goalEditionId);
    return (await workspace.refresh(id)).prototypes[0]!.candidate!;
  };
  return { workspace, candidate, loadState, saveState, setResult: (value: string) => { result = value; },
    output, setVersion: (value: string) => { version = value; },
    setPin: (value: string) => { pin.contentHash = value; }, project, manifest, directory };
}

test("review and Apply check each control on the visit when the Story uses it", async (t) => {
  const f = await fixture(t);
  const workspace = f.workspace();
  const interactions: PrototypeInteractionManifestV1["interactions"] = [
    { interactionId: "reveal", screenId: "home", target: "list", kind: "click" },
    { interactionId: "open", screenId: "home", target: "item", kind: "click", destinationScreenId: "details" },
    { interactionId: "return", screenId: "details", target: "back", kind: "click", destinationScreenId: "home" },
    { interactionId: "add", screenId: "home", target: "form", kind: "click", destinationScreenId: "form" },
    { interactionId: "enter", screenId: "form", target: "name", kind: "type", input: { type: "string", required: true } },
  ];
  const click = (target: string) => ({ target, kind: "click" as const });
  const field = { target: "name", kind: "type" as const };
  const screens = [
    { screenId: "home", controls: [click("list"), click("item"), click("form"), click("help")] },
    { screenId: "details", controls: [click("back")] },
    { screenId: "form", controls: [field] },
  ];
  f.setResult(JSON.stringify({ ...JSON.parse(f.output()), manifest: { ...manifest, screens, interactions } }));
  const story: Edition["story"] = { cues: interactions.map(({ interactionId, screenId, target, kind }) => ({
    id: interactionId, narration: interactionId, prototypeScreenId: screenId,
    actions: [{ id: interactionId, summary: interactionId, kind, target,
      prototypeInteraction: { interactionId, ...(kind === "type" ? { input: "Example" } : {}) } }],
  })) };
  story.cues.at(-1)!.actions.push({ id: "edit", summary: "Change the name", kind: "type", target: "name",
    prototypeInteraction: { interactionId: "enter", input: "Updated" } });
  f.project.editions.push({ schemaVersion: 1, id: "story", name: "Story", referenceIds: [], reviewState: "draft", story });
  const candidate = await f.candidate(workspace, "story");
  const snapshot = (activeScreenId: string, ...available: string[]): PrototypeStageSnapshotV1 => ({
    activeScreenId, settled: true,
    controls: screens.find((s) => s.screenId === activeScreenId)!.controls.map((control) =>
      ({ ...control, available: available.includes(control.target) })),
  });
  const initial = snapshot("home", "list", "help");
  const results = [
    snapshot("home", "item"), snapshot("details", "back"), snapshot("home", "item", "form"),
    snapshot("form", "name"), snapshot("form", "name"),
  ];
  for (const [index, { interactionId, screenId, target, kind }] of interactions.entries()) {
    results[index]!.observedInteraction = { interactionId, screenId, target, kind };
  }
  results[4]!.values = { name: "Example" };
  results.push({ ...results[4]!, values: { name: "Updated" } });
  const review = async (start: PrototypeStageSnapshotV1, evidence: PrototypeStageSnapshotV1[]) => {
    const state = await workspace.confirmPrototypeStage(candidate.prototypeId, candidate.id, candidate.contentHash,
      instance(candidate), start, evidence);
    return state.prototypes[0]!.candidate!.checks.find((item) => item.id === "stage-manifest")!;
  };

  assert.match((await review(snapshot("home", "list"), results)).message, /"help"/u);
  assert.match((await review(snapshot("home", "help"), results)).message, /"list"/u);
  assert.match((await review(initial, results.slice(1))).message, /Run the selected Story/u);
  for (const controls of [[], [{ ...click("item"), available: false }],
    [{ ...click("item"), available: true }, { ...click("item"), available: false }]]) {
    const evidence = structuredClone(results);
    evidence[0]!.controls = controls;
    assert.match((await review(initial, evidence)).message, /"item"/u);
  }
  for (const key of ["interactionId", "screenId", "target", "kind"] as const) {
    const evidence = structuredClone(results);
    evidence[2]!.observedInteraction = { ...evidence[2]!.observedInteraction!, [key]: key === "kind" ? "hover" : "wrong" };
    assert.match((await review(initial, evidence)).message, /"return"/u);
  }
  const reversed = structuredClone(results);
  [reversed[0], reversed[2]] = [reversed[2]!, reversed[0]!];
  assert.match((await review(initial, reversed)).message, /"reveal"/u);
  const wrongScreen = structuredClone(results);
  wrongScreen[2]!.activeScreenId = "details";
  assert.match((await review(initial, wrongScreen)).message, /"return"/u);
  for (const name of ["", "Example"]) {
    const reset = structuredClone(results);
    reset[5]!.values = { name };
    assert.match((await review(initial, reset)).message, /did not retain the value for "name"/u);
  }
  await assert.rejects(apply(workspace, candidate), /stage is not ready/u);

  assert.equal((await review(initial, results)).status, "passing");
  const saved = await f.loadState();
  const changed = structuredClone(saved);
  changed.prototypes[0].candidate.stageReadiness.goalSnapshots[2].controls = [];
  await f.saveState(changed);
  await assert.rejects(apply(workspace, candidate), /stage is not ready.*"form"/u);
  const stale = structuredClone(saved);
  stale.prototypes[0].candidate.stageReadiness.goalSnapshots[5].values.name = "Example";
  await f.saveState(stale);
  await assert.rejects(apply(workspace, candidate), /did not retain the value for "name"/u);
  await f.saveState(saved);
  await apply(workspace, candidate);
  const reopened = await f.workspace().loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash);
  assert.deepEqual(reopened.manifest.interactions, interactions);
  assert.equal(reopened.previewHtml, candidate.previewHtml);
});

test("applied stage survives candidate removal, a new Apply, and reopening; legacy versions stay readable", async (t) => {
  const f = await fixture(t);
  const first = f.workspace();
  const candidate = await f.candidate(first);
  assert.match(candidate.previewHtml, /demo-creator:prototype-stage/u);
  assert.deepEqual(candidate.manifest, f.manifest);
  assert.equal(candidate.checks.find((item) => item.id === "stage-manifest")?.status, "failing");
  await assert.rejects(apply(first, candidate), /stage is not ready/u);
  await confirm(first, candidate);
  const applied = await apply(first, candidate);
  assert.equal(applied.prototypes[0]!.candidate, undefined);
  assert.equal(applied.prototypes[0]!.versions[0]!.artifacts, undefined);
  const reopened = f.workspace();
  const artifacts = await reopened.loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash);
  assert.equal(artifacts.previewHtml, candidate.previewHtml);
  assert.deepEqual(artifacts.manifest, candidate.manifest);
  assert.equal(artifacts.stageId, hash(JSON.stringify([f.project.id, candidate.prototypeId, 1, candidate.contentHash])));
  assert.equal(prototypeStageUrl(artifacts.stageId), `prototype-stage://preview/${artifacts.stageId}`);
  assert.equal(await reopened.previewForStage(artifacts.stageId), candidate.previewHtml);
  assert.equal(await reopened.previewForStage(candidate.id), undefined);
  assert.equal(await reopened.previewForStage(hash("other")), undefined);

  f.setResult(f.output("Later"));
  await reopened.start(candidate.prototypeId, "Build a second stage.");
  const second = (await reopened.refresh(candidate.prototypeId)).prototypes[0]!.candidate!;
  await confirm(reopened, second);
  await apply(reopened, second);
  const exact = await f.workspace().loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash);
  assert.equal(exact.previewHtml, candidate.previewHtml);
  assert.notEqual((await f.workspace().loadAppliedPrototype(candidate.prototypeId, 2, second.contentHash)).previewHtml, candidate.previewHtml);

  const state = await f.loadState();
  state.prototypes[0].versions.push({ id: "legacy", revision: 3, contentHash: hash("legacy"), createdAt: new Date().toISOString(), packPins: [], files: [] });
  await f.saveState(state);
  assert.equal((await f.workspace().load()).prototypes[0]!.versions.at(-1)!.revision, 3);
  await assert.rejects(f.workspace().loadAppliedPrototype(candidate.prototypeId, 3, hash("legacy")), /no saved stage/u);
  await assert.rejects(f.workspace().loadAppliedPrototype(candidate.prototypeId, 1, hash("wrong")), /missing/u);
});

test("Apply rejects changed candidate bytes, stale project revision, and interrupted writes without publishing artifacts", async (t) => {
  const f = await fixture(t);
  const workspace = f.workspace();
  const candidate = await f.candidate(workspace);
  await confirm(workspace, candidate);
  const original = await f.loadState();
  const unreadied = structuredClone(original);
  unreadied.prototypes[0].candidate.stageReadiness.snapshot.controls[0].available = false;
  await f.saveState(unreadied);
  await assert.rejects(apply(workspace, candidate), /stage is not ready/u);
  await f.saveState(original);
  const changed = structuredClone(original);
  changed.prototypes[0].candidate.previewHtml += "changed";
  await f.saveState(changed);
  await assert.rejects(apply(workspace, candidate), /bytes changed/u);
  assert.equal((await f.loadState()).prototypes[0].versions.length, 0);
  await f.saveState(original);
  f.setVersion(hash("new-project"));
  await assert.rejects(apply(workspace, candidate), /input changed/u);
  await f.saveState(original);
  f.setVersion(hash("project"));
  f.setPin(hash("changed-pack"));
  await assert.rejects(apply(workspace, candidate), /exact Pack pins changed/u);
  f.setPin(hash("pack"));
  Object.defineProperty(workspace, "writeState", { value: async () => { throw new Error("interrupted write"); } });
  await assert.rejects(apply(workspace, candidate), /interrupted write/u);
  assert.equal((await f.loadState()).prototypes[0].versions.length, 0);
  assert.equal((await f.loadState()).prototypes[0].candidate.id, candidate.id);
});

test("saved preview and manifest hashes reject altered bytes even when an artifact hash is also changed", async (t) => {
  const f = await fixture(t);
  const workspace = f.workspace();
  const candidate = await f.candidate(workspace);
  await confirm(workspace, candidate);
  await apply(workspace, candidate);
  const original = await f.loadState();
  const changed = structuredClone(original);
  changed.prototypes[0].versions[0].artifacts.previewHtml += "changed";
  await f.saveState(changed);
  await assert.rejects(workspace.loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash), /hashes do not match/u);
  changed.prototypes[0].versions[0].artifacts.previewHash = hash(changed.prototypes[0].versions[0].artifacts.previewHtml);
  await f.saveState(changed);
  await assert.rejects(workspace.previewForStage(hash(JSON.stringify([f.project.id, candidate.prototypeId, 1, candidate.contentHash]))), /hashes do not match/u);
  await f.saveState(original);
  const manifestChange = structuredClone(original);
  manifestChange.prototypes[0].versions[0].artifacts.manifest.screens[1].controls = [{ target: "other", kind: "click" }];
  await f.saveState(manifestChange);
  await assert.rejects(workspace.loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash), /hashes do not match/u);
  await f.saveState(original);
  const bytesChange = structuredClone(original);
  bytesChange.prototypes[0].versions[0].artifacts.manifestJson += " ";
  await f.saveState(bytesChange);
  await assert.rejects(workspace.loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash), /hashes do not match/u);
  await f.saveState(original);
  const missingReviewHash = structuredClone(original);
  delete missingReviewHash.prototypes[0].versions[0].reviewHash;
  await f.saveState(missingReviewHash);
  await assert.rejects(workspace.loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash), /hashes do not match/u);
});

test("new manifestless candidates fail; historical manifestless candidates still apply", async (t) => {
  const f = await fixture(t);
  f.setResult(f.output("Legacy", false));
  const workspace = f.workspace();
  const candidate = await f.candidate(workspace);
  assert.equal(candidate.manifest, undefined);
  await assert.rejects(workspace.apply(candidate.prototypeId, candidate.id, candidate.contentHash), /needs a stage manifest/u);
  const historical = await f.loadState();
  delete historical.prototypes[0].candidate.reviewHash;
  delete historical.prototypes[0].candidate.compositions;
  historical.prototypes[0].candidate.checks = historical.prototypes[0].candidate.checks.filter((item: { id: string }) => item.id !== "stage-manifest");
  await f.saveState(historical);
  const applied = await workspace.apply(candidate.prototypeId, candidate.id, candidate.contentHash);
  assert.equal(applied.prototypes[0]!.versions[0]!.artifacts, undefined);
  await assert.rejects(workspace.loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash), /no saved stage/u);
});

test("an older stage candidate without verified bytes requires fresh review", async (t) => {
  const f = await fixture(t);
  const workspace = f.workspace();
  const candidate = await f.candidate(workspace);
  const state = await f.loadState();
  delete state.prototypes[0].candidate.compositions;
  delete state.prototypes[0].candidate.reviewHash;
  await f.saveState(state);
  await assert.rejects(apply(workspace, candidate), /no verified stage bytes/u);
  assert.equal((await f.loadState()).prototypes[0].versions.length, 0);
});

test("a live stage with a missing control fails confirmation and cannot Apply", async (t) => {
  const f = await fixture(t);
  const workspace = f.workspace();
  const candidate = await f.candidate(workspace);
  const failed = await confirm(workspace, candidate, false);
  assert.match(failed.prototypes[0]!.candidate!.checks.find((item) => item.id === "stage-manifest")!.message, /missing, disabled, or ambiguous/u);
  await assert.rejects(apply(workspace, candidate), /missing, disabled, or ambiguous/u);
  await confirm(workspace, candidate);
  assert.equal((await apply(workspace, candidate)).prototypes[0]!.versions.length, 1);
});

test("a blank manifest or a different stage instance cannot confirm a candidate", async (t) => {
  const f = await fixture(t);
  const workspace = f.workspace();
  const candidate = await f.candidate(workspace);
  await assert.rejects(workspace.confirmPrototypeStage(candidate.prototypeId, candidate.id, candidate.contentHash,
    `${randomUUID()}-${randomUUID()}`, ready()), /does not belong/u);
  const blank = JSON.parse(f.output());
  blank.manifest = { schemaVersion: 1, initialScreenId: "home", screens: [{ screenId: "home", controls: [] }], interactions: [] };
  f.setResult(JSON.stringify(blank));
  await workspace.discard(candidate.prototypeId, candidate.id);
  await workspace.start(candidate.prototypeId, "Build a blank stage.");
  const next = (await workspace.refresh(candidate.prototypeId)).prototypes[0]!.candidate!;
  const result = await workspace.confirmPrototypeStage(next.prototypeId, next.id, next.contentHash,
    `${next.id}-${randomUUID()}`, { activeScreenId: "home", settled: true, controls: [] });
  assert.match(result.prototypes[0]!.candidate!.checks.find((item) => item.id === "stage-manifest")!.message, /live interaction/u);
});

test("closing or reopening the stage invalidates readiness and a different instance cannot apply", async (t) => {
  const f = await fixture(t);
  const workspace = f.workspace();
  const candidate = await f.candidate(workspace);
  await confirm(workspace, candidate);
  await assert.rejects(workspace.apply(candidate.prototypeId, candidate.id, candidate.contentHash, `${candidate.id}-${randomUUID()}`), /stage is not ready/u);
  await workspace.closePrototypeStage(candidate.prototypeId, candidate.id, instance(candidate));
  await assert.rejects(apply(workspace, candidate), /stage is not ready/u);
  await confirm(workspace, candidate);
  const reopened = f.workspace();
  assert.equal((await reopened.load()).prototypes[0]!.candidate!.checks.find((item) => item.id === "stage-manifest")!.status, "failing");
  await assert.rejects(apply(reopened, candidate), /stage is not ready/u);
  await confirm(reopened, candidate);
  assert.equal((await apply(reopened, candidate)).prototypes[0]!.versions.length, 1);
});

test("real Electron serves the exact applied stage after candidate removal", { timeout: 60_000 }, async (t) => {
  const f = await fixture(t);
  const workspace = f.workspace();
  const candidate = await f.candidate(workspace);
  await confirm(workspace, candidate);
  await apply(workspace, candidate);
  const artifacts = await workspace.loadAppliedPrototype(candidate.prototypeId, 1, candidate.contentHash);
  await build({ entryPoints: ["src/main/prototype-workspace.ts"], bundle: true, platform: "node", format: "cjs",
    external: ["esbuild"], outfile: path.join(f.directory, "workspace.cjs") });
  await build({ entryPoints: ["src/main/prototype-stage.ts"], bundle: true, platform: "node", format: "cjs",
    outfile: path.join(f.directory, "stage.cjs") });
  const electron = (await import("electron")).default;
  const environment: NodeJS.ProcessEnv = { ...process.env, APPLIED_STAGE_TEST_ROOT: f.directory, APPLIED_STAGE_TEST_ID: artifacts.stageId,
    APPLIED_STAGE_TEST_PROJECT: f.project.id };
  delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(String(electron), [path.join(process.cwd(), "test", "prototype-applied-electron.cjs")],
    { cwd: process.cwd(), env: environment, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += String(chunk); });
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });
  const exit = await new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
  assert.equal(exit, 0, `${stdout}\n${stderr}`);
  assert.match(stdout, /APPLIED_STAGE:Original/u);
});
