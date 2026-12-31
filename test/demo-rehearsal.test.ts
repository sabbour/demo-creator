import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import * as ts from "typescript";
import type { Edition, PlannedAction } from "../src/shared/model.js";
import type { PrototypeStageDispatchV1, PrototypeStageSnapshotV1 } from "../src/shared/prototype-stage.js";
import type { DemoManifest } from "../src/renderer/demo-editor.js";
import { DemoRehearsal, rehearsalSteps, type RehearsalState } from "../src/renderer/demo-rehearsal.js";
import { prototypeInteractionManifestSchemaV1, prototypeStageBridgeSource, upgradePrototypeStageBridge } from "../src/shared/prototype-stage.js";

const manifest: DemoManifest = {
  schemaVersion: 1, initialScreenId: "home",
  screens: [
    { screenId: "home", controls: [{ target: "name", kind: "type" }, { target: "next", kind: "click" }, { target: "noop", kind: "click" }] },
    { screenId: "details", controls: [{ target: "back", kind: "click" }] },
  ],
  interactions: [
    { interactionId: "name", screenId: "home", target: "name", kind: "type", input: { type: "string", required: true } },
    { interactionId: "next", screenId: "home", target: "next", kind: "click", destinationScreenId: "details" },
    { interactionId: "back", screenId: "details", target: "back", kind: "click", destinationScreenId: "home" },
    { interactionId: "noop", screenId: "home", target: "noop", kind: "click" },
  ],
};
const action = (id: string, kind: PlannedAction["kind"], input?: string): PlannedAction => ({
  id, kind, summary: id, ...(kind === "hold" ? {} : { target: id, prototypeInteraction: { interactionId: id, ...(input !== undefined ? { input } : {}) } }),
});
const edition = (): Edition => ({
  schemaVersion: 1, id: "demo", name: "Demo", referenceIds: [], reviewState: "reviewed",
  prototypeVersionRef: { projectId: "project", prototypeId: "stage", revision: 1, contentHash: "a".repeat(64) },
  story: { cues: [
    { id: "first", narration: "Enter a name.", prototypeScreenId: "home", actions: [action("hold", "hold"), action("name", "type", "sample")] },
    { id: "second", narration: "Open details.", prototypeScreenId: "home", actions: [action("next", "click")] },
    { id: "third", narration: "Return.", prototypeScreenId: "details", actions: [action("back", "click")] },
  ] },
});

test("Chat Apply and review use the mapped Story immediately and preserve the audience across unrelated saves", async () => {
  const file = ts.createSourceFile("index.ts", await readFile("src/renderer/index.ts", "utf8"), ts.ScriptTarget.Latest, true);
  const names = new Set([
    "applyChatProposal", "isCurrentChatProposal", "isChatCandidateContextCurrent", "isChatActionOwnerCurrent", "projectPathIdentity",
    "applySnapshot", "renderContent", "renderEdition", "findEdition", "isDirty", "getDemoManifest", "ensureDemoManifest",
    "renderDemoRehearsal", "createDemoRehearsal", "closeDemoRehearsal", "updateDemoRehearsalEligibility", "openDemoVideo",
    "markReviewed", "planReviewBlockers", "updatePlanReviewControls", "updateReviewBadge", "editionReviewNote",
  ]);
  const functions = file.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name!.text))
    .map(node => node.getText(file)).join("\n");
  const mapped = edition();
  mapped.reviewState = "draft";
  const written = structuredClone(mapped);
  for (const cue of written.story.cues) {
    delete cue.prototypeScreenId;
    for (const action of cue.actions) {
      delete action.target;
      delete action.prototypeInteraction;
    }
  }
  const bundle = await build({ bundle: true, write: false, stdin: { loader: "ts", resolveDir: process.cwd(), contents: `
    import { DemoRehearsal } from "./src/renderer/demo-rehearsal";
    import { createPrototypeStageHost } from "./src/renderer/prototype-stage";
    import { beginDemoVideo, captureVideoFrames, demoVideoStage } from "./src/renderer/demo-video-export";
    import { demoManifestForEdition, demoMappingProblems, sameDemoPin } from "./src/shared/demo-actions";
    import { prototypeInteractionManifestSchemaV1 } from "./src/shared/prototype-stage";
    import { validateReviewedPlan } from "./src/shared/validation";
    ${functions}
    const content = document.body;
    let view = {kind:"edition", id:"demo"};
    let demoApplied = {...${JSON.stringify(mapped.prototypeVersionRef)}, stageId:"stage", manifest:${JSON.stringify(manifest)}};
    let demoAppliedLoading = "", demoAppliedErrorPin = "";
    const loadDemoApplied = (_, pin) => new Promise(resolve => {
      window.finishLoad = () => resolve({...demoApplied, ...pin, stageId:"other-stage"});
    });
    const prototypeStageUrl = () => "https://fixture.test/stage";
    const browserViewportPresets = [{width:800,height:600}], m1dBrowserAgentState = {};
    let project = {id:"project"}, savedProject, savedFingerprint, lastQueuedFingerprint, version, projectConflict;
    let resourceBatch, resourceDetails, demoRehearsal, demoAppliedError, reviewSavePendingEditionId, forceDirectorThreadToBottom;
    let referencePreviews = new Map(), previewDialog = {}, chatState = null, homeSelected = false, packScreen = false;
    let chatCandidate = null, chatBatchCandidate = null, actionFormDraft = null, saving = false, autosaveQueued = 0;
    const chatComposerParking = null, composerSettings = {}, copilotUsageControl = null, chatMicrophoneHost = null;
    const chatVoiceStatusRow = null, chatVoiceReview = null, reviewCopyInFlight = false;
    let projectAutosaveState = {};
    const noop = () => {}, isHomeDestination = () => false, isWorkspaceBusy = () => false;
    const updateHeader = () => updateDemoRehearsalEligibility(findEdition(view.id)), render = renderContent;
    const renderCopilotConnectionCard = noop, renderCopilotUsage = noop, parkFluentControlsBeforeReplace = noop;
    const updateReviewCopyControls = noop, layoutDemoRehearsalAudience = noop, renderEditionChanges = noop;
    const setNotice = noop, run = fn => fn(), renderEditorStoryCues = () => [];
    const textElement = (tag, text, className = "") => Object.assign(document.createElement(tag), {textContent:text, className});
    const button = (label, onclick, options = {}) => Object.assign(textElement("button", label), options, {onclick});
    const inputField = () => document.createElement("input"), fluentButton = label => button(label), labelFor = () => document.createElement("label");
    const makeSection = () => document.createElement("section"), cueInsertion = makeSection, documentMenu = makeSection;
    const editionMenuActions = noop, fluentCheckbox = () => {const label = labelFor(); label.append(inputField()); return label;};
    let activeProjectFilePath = "demo.yaml", metadataSaveQueue = Promise.resolve();
    let chatBusy, chatAppliedChange, chatUndoId;
    const captureChatActionUiState = noop, restoreChatActionUiState = noop, renderChatPanel = noop, retireChatProposal = noop;
    const openCanvas = noop, appendChatMessage = noop, persistChatState = noop;
    const saveProject = () => new Promise(resolve => {
      window.finishReview = () => { savedFingerprint = JSON.stringify(project); version = "reviewed"; resolve(); };
    });
    const other = ${JSON.stringify({ ...written, id: "other", prototypeVersionRef: { ...written.prototypeVersionRef, revision: 2 } })};
    const snapshot = (edition, version) => ({project:{id:"project", references:[], editions:[edition, other]}, version});
    window.exported = [];
    window.demoCreator = {
      applyChatCandidate: async () => ({snapshot:snapshot(${JSON.stringify(mapped)}, "applied"), warnings:[]}),
      reserveDemoVideo: async () => "reservation",
      startDemoVideo: request => window.exported.length ? new Promise(() => {}) : {...request, jobId:"video"},
      selectDemoVideo: noop, markDemoVideoCue: noop, captureDemoVideoFrame: noop, finishDemoVideo: () => "demo.mp4",
      stageDemoVideo: async ({action}) => {
        if (action) window.exported.push([action.interactionId, action.input ?? null]);
        return {settled:true, activeScreenId:action?.interactionId === "next" ? "details" : "home"};
      },
      cancelDemoVideo: async id => { window.cancelled = id; }};
    applySnapshot(snapshot(${JSON.stringify(written)}, "written"));
    view.id = "other"; render();
    view.id = "demo"; render();
    chatCandidate = {projectId:project.id, projectVersion:version, editionId:view.id, candidateId:"mapping", diff:[]};
    window.applyChat = applyChatProposal;
    window.apply = (edition, version) => applySnapshot(snapshot(edition, version));
  ` } });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", error => console.error(error.message));
    await page.route("https://fixture.test/**", route => route.fulfill({ contentType: "text/html", body:
      route.request().url().endsWith("/stage") ? `<script>${prototypeStageBridgeSource(prototypeInteractionManifestSchemaV1.parse(manifest))}</script>
        <main data-prototype-screen="home"><input data-prototype-target="name" data-prototype-interaction="name">
        <button data-prototype-target="next" data-prototype-interaction="next" onclick="this.parentElement.hidden=true;details.hidden=false">Next</button></main>
        <main id="details" hidden data-prototype-screen="details"><button data-prototype-target="back" data-prototype-interaction="back"
          onclick="this.parentElement.hidden=true;document.querySelector('main').hidden=false">Back</button></main>` : "<body></body>" }));
    await page.goto("https://fixture.test/");
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const apply = (value: Edition, version: string) => page.evaluate(`window.apply(${JSON.stringify(value)}, ${JSON.stringify(version)})`);
    const review = page.locator("#mark-plan-reviewed");
    assert.equal(await review.isDisabled(), true);
    await page.evaluate("window.applyChat()");
    await review.click();
    assert.equal(await page.locator("#demo-rehearse").isDisabled(), true);
    assert.equal(await page.locator("#demo-export-video").isDisabled(), true);
    await page.evaluate("window.finishReview()");
    await page.locator("#demo-rehearse").click();
    const status = page.locator(".demo-rehearsal-status");
    await page.waitForFunction(() => !document.querySelector(".demo-rehearsal-status")!.textContent!.startsWith("Checking"));
    assert.equal(await status.textContent(), "Ready · home");
    const next = page.locator("#demo-next");
    await next.click();
    const audience = page.frameLocator(".demo-rehearsal-frames iframe");
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>("#demo-next")!.disabled);
    assert.equal(await audience.locator("input").inputValue(), "sample");
    await page.locator("#demo-export-video").click();
    await page.getByText("Save MP4", { exact: true }).click();
    assert.deepEqual(await page.evaluate("window.exported"), [["name", "sample"], ["next", null], ["back", null]]);
    await page.getByText("Close", { exact: true }).click();
    await page.locator("#demo-export-video").click();
    await page.getByText("Save MP4", { exact: true }).click();
    await page.evaluate("window.finishLoad()");
    mapped.reviewState = "reviewed";
    await apply({ ...mapped, name: "Renamed" }, "renamed");
    assert.equal(await page.evaluate("window.cancelled"), "reservation");
    assert.equal(await page.locator(".demo-rehearsal-frames iframe").count(), 1);
    assert.equal(await audience.locator("input").inputValue(), "sample");
    await next.click();
    await audience.locator("#details").waitFor({ state: "visible" });
    mapped.story.cues[0]!.prototypeScreenId = "details";
    await apply(mapped, "invalid");
    await page.locator("#demo-rehearse").click();
    assert.equal(await status.textContent(), 'Cue 1 must start on screen "home".');
    assert.equal(await page.locator(".demo-rehearsal-frames iframe").count(), 0);
    mapped.story.cues[0]!.prototypeScreenId = "home";
    mapped.prototypeVersionRef!.revision++;
    await apply(mapped, "repinned");
    assert.equal(await status.textContent(), "Loading the applied Prototype stage…");
    assert.equal(await page.locator("#demo-rehearse").isDisabled(), true);
    assert.equal(await page.locator("#demo-export-video").isDisabled(), true);
  } finally { await browser.close(); }
});

function stages(options: { fail?: string; unavailable?: boolean; duplicate?: string; duplicateAfter?: string; wrong?: string;
  noVisible?: boolean; failAudience?: boolean } = {}) {
  const calls: { disposable: boolean; action: PrototypeStageDispatchV1 }[] = [];
  const instances: { disposable: boolean; closed: boolean; state: PrototypeStageSnapshotV1 }[] = [];
  const factory = (disposable: boolean) => {
    const instance = { disposable, closed: false, state: {
      activeScreenId: "home", settled: true, visualState: "empty",
      controls: manifest.screens[0]!.controls.map((item) => ({ ...item, available: !options.unavailable || !disposable })),
    } as PrototypeStageSnapshotV1 };
    if (options.duplicate === "name" && disposable) instance.state.controls!.push({ target: "name", kind: "type", available: true });
    instances.push(instance);
    return {
      ready: Promise.resolve(instance.state),
      getSnapshot: async () => structuredClone(instance.state),
      close: () => { instance.closed = true; },
      dispatch: async (request: PrototypeStageDispatchV1) => {
        calls.push({ disposable, action: request });
        if (request.interactionId === options.fail && (options.failAudience ? !disposable : disposable)) throw new Error("The target failed.");
        if (request.interactionId === "name") {
          if (!options.noVisible) instance.state.visualState = String(request.input);
          if (options.duplicateAfter === "name" && disposable && options.duplicate === "next") {
            instance.state.controls!.push({ target: "next", kind: "click", available: false });
          }
        } else if (request.interactionId === "next" || request.interactionId === "back") {
          if (request.interactionId === "next") instance.state.activeScreenId = "details";
          if (request.interactionId === "back") instance.state.activeScreenId = "home";
          instance.state.visualState = instance.state.activeScreenId;
          instance.state.controls = manifest.screens.find((item) => item.screenId === instance.state.activeScreenId)!.controls
            .map((item) => ({ ...item, available: true }));
        }
        const { interactionId, screenId, target, kind } = manifest.interactions.find((item) => item.interactionId === request.interactionId)!;
        instance.state.observedInteraction = { interactionId, screenId, target, kind };
        if (options.wrong === request.interactionId && disposable) instance.state.observedInteraction.interactionId = "wrong";
        return structuredClone(instance.state);
      },
    };
  };
  return { factory, calls, instances };
}

test("preflight closes before a fresh audience, Right Arrow advances, and Replay restores values", async () => {
  const run = stages();
  const states: RehearsalState[] = [];
  const rehearsal = new DemoRehearsal(edition(), manifest, run.factory, (state) => states.push(state));
  await rehearsal.start();
  assert.deepEqual(run.instances.map(({ disposable, closed }) => [disposable, closed]), [[true, true], [false, false]]);
  assert.equal(run.instances[1]!.state.visualState, "empty");
  assert.deepEqual(run.calls.filter((call) => call.disposable).map((call) => call.action.interactionId), ["name", "next", "back"]);
  assert.ok(run.calls.filter((call) => call.disposable).every((call) => !call.action.motion));
  await rehearsal.advance();
  assert.equal(run.instances[1]!.state.visualState, "sample");
  assert.equal(run.calls.find((call) => !call.disposable)?.action.motion, true);
  await rehearsal.advance();
  assert.equal(run.instances[1]!.state.activeScreenId, "details");
  await rehearsal.advance();
  assert.equal(run.instances[1]!.state.activeScreenId, "home");
  assert.equal(states.at(-1)?.phase, "finished");
  await rehearsal.advance();
  assert.equal(run.calls.filter((call) => !call.disposable).length, 3);
  await rehearsal.start();
  assert.equal(run.instances[1]!.closed, true);
  assert.equal(run.instances[3]!.state.visualState, "empty");
  assert.equal(states.at(-1)?.phase, "ready");
});

test("preflight reports cue/action and never opens audience on target failure", async () => {
  const run = stages({ unavailable: true });
  const states: RehearsalState[] = [];
  const rehearsal = new DemoRehearsal(edition(), manifest, run.factory, (state) => states.push(state));
  await rehearsal.start();
  assert.equal(run.instances.length, 1);
  assert.equal(run.instances[0]!.closed, true);
  assert.equal(states.at(-1)?.phase, "failed");
  assert.match(states.at(-1)!.message, /Action 2 in cue 1.*missing, disabled, ambiguous/u);
});

test("preflight rejects duplicate controls and stale observations at their turn", async () => {
  for (const [options, message, calls] of [
    [{ duplicate: "name" }, /Action 2 in cue 1.*ambiguous/u, []],
    [{ duplicateAfter: "name", duplicate: "next" }, /Action 1 in cue 2.*ambiguous/u, ["name"]],
    [{ wrong: "next" }, /Action 1 in cue 2.*did not report interaction "next"/u, ["name", "next"]],
  ] as const) {
    const run = stages(options);
    const states: RehearsalState[] = [];
    await new DemoRehearsal(edition(), manifest, run.factory, (state) => states.push(state)).start();
    assert.equal(states.at(-1)?.phase, "failed");
    assert.match(states.at(-1)!.message, message);
    assert.deepEqual(run.calls.map((item) => item.action.interactionId), calls);
    assert.equal(run.instances.length, 1);
    assert.equal(run.instances[0]!.closed, true);
  }
});

test("audience transition failure keeps last settled state and Replay remains possible", async () => {
  const run = stages({ fail: "next", failAudience: true });
  const states: RehearsalState[] = [];
  const rehearsal = new DemoRehearsal(edition(), manifest, run.factory, (state) => states.push(state));
  await rehearsal.start();
  await rehearsal.advance();
  await rehearsal.advance();
  assert.equal(run.instances[1]!.state.visualState, "sample");
  assert.equal(states.at(-1)?.screenId, "home");
  assert.match(states.at(-1)!.message, /Action 1 in cue 2.*target failed/u);
  assert.equal(states.at(-1)?.phase, "failed");
  await rehearsal.start();
  assert.equal(run.instances[1]!.closed, true);
  assert.equal(run.instances[3]!.state.visualState, "empty");
});

test("a no-op action is skipped through the next visible action and trailing no-ops do not require a key", async () => {
  const story = edition();
  story.story.cues[0]!.actions.unshift(action("noop", "click"));
  story.story.cues.push({ id: "last", narration: "No change.", prototypeScreenId: "home", actions: [action("noop", "click")] });
  const run = stages();
  const states: RehearsalState[] = [];
  const rehearsal = new DemoRehearsal(story, manifest, run.factory, (state) => states.push(state));
  await rehearsal.start();
  await rehearsal.advance();
  assert.equal(run.instances[1]!.state.visualState, "sample");
  assert.deepEqual(rehearsalSteps(story, manifest).map((item) => item.action.id), ["noop", "name", "next", "back", "noop"]);
  await rehearsal.advance();
  await rehearsal.advance();
  assert.equal(states.at(-1)?.phase, "finished");
  await rehearsal.advance();
  assert.deepEqual(run.calls.filter((call) => !call.disposable).map((call) => call.action.interactionId), ["noop", "name", "next", "back"]);
});

test("a Story with no visible effect fails preflight and wrong-screen actions are rejected", async () => {
  const story = edition();
  story.story.cues = [story.story.cues[0]!];
  const run = stages({ noVisible: true });
  const states: RehearsalState[] = [];
  const rehearsal = new DemoRehearsal(story, manifest, run.factory, (state) => states.push(state));
  await rehearsal.start();
  assert.match(states.at(-1)!.message, /no visible interaction/u);
  assert.equal(run.instances.length, 1);
  const wrong = edition();
  wrong.story.cues[1]!.prototypeScreenId = "details";
  assert.throws(() => rehearsalSteps(wrong, manifest), /Cue 2 must start/u);
});

test("applied previews upgrade only the embedded stage bridge without changing application scripts", () => {
  const html = '<script>const unrelated = "demo-creator:prototype-stage";</script><script id="bridge">const channel = "demo-creator:prototype-stage"; const screen = "[data-prototype-screen]"; port.postMessage({});</script><script>run();</script>';
  const upgraded = upgradePrototypeStageBridge(html, prototypeInteractionManifestSchemaV1.parse(manifest));
  assert.match(upgraded, /<script id="bridge">.*visualState.*<\/script><script>run\(\);<\/script>/u);
  assert.match(upgraded, /const unrelated = "demo-creator:prototype-stage";/u);
  assert.match(upgraded, /<script>run\(\);<\/script>/u);
});
