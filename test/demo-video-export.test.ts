import assert from "node:assert/strict";
import test from "node:test";
import type { Edition } from "../src/shared/model.js";
import type { DemoManifest } from "../src/shared/demo-actions.js";
import type { DemoVideoJob } from "../src/shared/demo-video-export.js";
import { demoVideoAutoChoice } from "../src/shared/demo-video-export.js";
import { captureVideoFrames, validateVideoChoices, videoChoices } from "../src/renderer/demo-video-export.js";

const manifest: DemoManifest = { schemaVersion: 1, initialScreenId: "home",
  screens: [{ screenId: "home", controls: [{ target: "name", kind: "type" }, { target: "open", kind: "click" }] }],
  interactions: [{ interactionId: "name", screenId: "home", target: "name", kind: "type", input: { type: "string", required: true } },
    { interactionId: "open", screenId: "home", target: "open", kind: "click" }] };
const edition: Edition = { schemaVersion: 1, id: "demo", name: "Demo", referenceIds: [], reviewState: "reviewed",
  story: { cues: [{ id: "cue", narration: "Type open", prototypeScreenId: "home", actions: [
    { id: "name", kind: "type", summary: "Type", target: "name", prototypeInteraction: { interactionId: "name", input: "Demo" } },
    { id: "open", kind: "click", summary: "Open", target: "open", prototypeInteraction: { interactionId: "open" } },
  ] }] } };
const job = (mode: "silent" | "narration" = "silent"): DemoVideoJob => ({ jobId: "job", editionId: "demo", version: "version",
  stageId: "stage", mode, cues: [{ cueId: "cue", narration: "Type open", actions: [{ id: "name", summary: "Type" }, { id: "open", summary: "Open" }] }],
  ...(mode === "narration" ? { clips: [{ cueId: "cue", durationMs: 4000, words: [
    { text: "Type", startMs: 800, endMs: 1100 }, { text: "open", startMs: 3200, endMs: 3500 },
  ] }] } : {}) });

function stage(duration = 3) {
  let frame = 0; let finish = 0; let active = false;
  const calls: string[] = [];
  return { calls, ready: Promise.resolve({ activeScreenId: "home", settled: true, visualState: "home",
    controls: [{ target: "name", kind: "type" as const, available: true }, { target: "open", kind: "click" as const, available: true }] }),
    async clock(index: number) { frame = index; }, close() {},
    async dispatch(action: import("../src/shared/prototype-stage.js").PrototypeStageDispatchV1) {
      calls.push(action.interactionId); active = true; finish = frame + duration;
      while (frame < finish) await new Promise((resolve) => setImmediate(resolve));
      active = false; return { activeScreenId: "home", settled: true, visualState: "home" };
    } };
}

test("silent timing shows the initial and settled frames and dispatches all actions once", async () => {
  const host = stage();
  const frames: number[] = [];
  const result = await captureVideoFrames({ edition, manifest, job: job(), choices: [], stage: host,
    capture: async (frame) => { frames.push(frame); await host.clock(frame); await new Promise((resolve) => setImmediate(resolve)); },
    progress: () => {}, signal: new AbortController().signal });
  assert.deepEqual(host.calls, ["name", "open"]);
  assert.equal(result.frames, 96);
  assert.deepEqual(result.actions.map((item) => item.start), [30, 63]);
  assert.deepEqual(frames, Array.from({ length: 96 }, (_, index) => index));
});

test("narration starts actions at measured word frames and moves later actions with their words", async () => {
  const narrated = job("narration");
  const host = stage();
  const result = await captureVideoFrames({ edition, manifest, job: narrated, choices: videoChoices(narrated, narrated.clips!),
    stage: host, capture: async (frame) => { await host.clock(frame); await new Promise((resolve) => setImmediate(resolve)); },
    progress: () => {}, signal: new AbortController().signal });
  assert.deepEqual(result.actions.map((item) => item.start), [54, 126]);
  assert.equal(result.frames, 150);
});

test("repeated or partial phrases require a choice and overlap identifies both actions", async () => {
  assert.equal(demoVideoAutoChoice("Open", [{ text: "open", startMs: 1, endMs: 2 }, { text: "open", startMs: 3, endMs: 4 }]), undefined);
  assert.equal(demoVideoAutoChoice("Open details", [{ text: "open", startMs: 1, endMs: 2 }]), undefined);
  assert.equal(demoVideoAutoChoice("Open details", [{ text: "open", startMs: 1, endMs: 2 }, { text: "details", startMs: 3, endMs: 4 }]), 0);
  const narrated = job("narration");
  narrated.clips![0]!.words = [{ text: "Type", startMs: 800, endMs: 1100 }, { text: "open", startMs: 900, endMs: 1100 }];
  const host = stage(8);
  await assert.rejects(captureVideoFrames({ edition, manifest, job: narrated, choices: videoChoices(narrated, narrated.clips!),
    stage: host, capture: async (frame) => { await host.clock(frame); await new Promise((resolve) => setImmediate(resolve)); },
    progress: () => {}, signal: new AbortController().signal }),
    /Action 2 in cue 1 overlaps name/u);
  assert.throws(() => validateVideoChoices(narrated, narrated.clips!, []), /Choose an increasing word/u);
});
