import assert from "node:assert/strict";
import test from "node:test";
import type { Edition, PlannedAction } from "../src/shared/model.js";
import type { PrototypeStageDispatchV1, PrototypeStageSnapshotV1 } from "../src/shared/prototype-stage.js";
import type { DemoManifest } from "../src/renderer/demo-editor.js";
import { DemoRehearsal, rehearsalSteps, type RehearsalState } from "../src/renderer/demo-rehearsal.js";
import { prototypeInteractionManifestSchemaV1, upgradePrototypeStageBridge } from "../src/shared/prototype-stage.js";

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
