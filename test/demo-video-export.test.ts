import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Edition } from "../src/shared/model.js";
import type { DemoManifest } from "../src/shared/demo-actions.js";
import type { DemoVideoJob } from "../src/shared/demo-video-export.js";
import { demoVideoAutoChoice, demoVideoStartSchema } from "../src/shared/demo-video-export.js";
import { beginDemoVideo, captureVideoFrames, validateVideoChoices, videoChoices, videoPreflight } from "../src/renderer/demo-video-export.js";
import type { DemoVideoApi } from "../src/shared/demo-video-export.js";

const moduleMock = mock as unknown as {
  module(specifier: string, options: { exports: Record<string, unknown> }): unknown;
};
const saveDialog = { showSaveDialog: async (_options?: unknown): Promise<{ canceled: boolean; filePath?: string }> =>
  ({ canceled: true }) };
const fileSystem = {
  lstat: async (_path: string): Promise<never> => {
    throw Object.assign(new Error("not found"), { code: "ENOENT" });
  },
};
moduleMock.module("node:fs/promises", {
  exports: {
    link: async () => {},
    open: async () => { throw new Error("Unexpected file read during preflight."); },
    lstat: (path: string) => fileSystem.lstat(path),
    rm: async () => {},
    writeFile: async () => {},
  },
});
moduleMock.module("electron", {
  exports: {
    dialog: saveDialog,
    BrowserWindow: class {
      webContents = {
        setFrameRate() {},
        on() {},
        executeJavaScript: async () => ({}),
        capturePage: async () => ({ toPNG: () => Buffer.alloc(0) }),
      };
      private destroyed = false;
      async loadURL() {}
      isDestroyed() { return this.destroyed; }
      destroy() { this.destroyed = true; }
    },
  },
});
const mainModule = import("../src/main/demo-video-export.js");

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

function stage(duration: number | number[] = 3) {
  let frame = 0; let finish = 0; let active = false;
  const calls: string[] = [];
  return { calls, ready: Promise.resolve({ activeScreenId: "home", settled: true, visualState: "home",
    controls: [{ target: "name", kind: "type" as const, available: true }, { target: "open", kind: "click" as const, available: true }] }),
    async clock(index: number) { frame = index; }, close() {},
    async dispatch(action: import("../src/shared/prototype-stage.js").PrototypeStageDispatchV1) {
      const length = typeof duration === "number" ? duration : duration[calls.length]!;
      calls.push(action.interactionId); active = true; finish = frame + length;
      while (frame < finish) await new Promise((resolve) => setImmediate(resolve));
      active = false; return { activeScreenId: "home", settled: true, visualState: "home" };
    } };
}

test("video preflight checks ordered unique controls and exact observed actions", async () => {
  for (const [mode, message, calls] of [
    ["ready", undefined, ["name", "open"]],
    ["missing", /target is missing/u, ["name"]],
    ["disabled", /target is missing/u, ["name"]],
    ["duplicate", /target is missing/u, ["name"]],
    ["wrong", /did not report interaction "open"/u, ["name", "open"]],
  ] as const) {
    const dispatched: string[] = [];
    let closed = false;
    const controls = [{ target: "name", kind: "type" as const, available: true }, { target: "open", kind: "click" as const, available: true }];
    const ready = { activeScreenId: "home", settled: true, visualState: "home", controls };
    const host = { ready: Promise.resolve(ready), close: () => { closed = true; }, clock: async () => {},
      dispatch: async (action: import("../src/shared/prototype-stage.js").PrototypeStageDispatchV1) => {
        dispatched.push(action.interactionId);
        const { interactionId, screenId, target, kind } = manifest.interactions.find((item) => item.interactionId === action.interactionId)!;
        const nextControls = mode === "missing" ? [] : mode === "disabled" ? [{ target: "open", kind: "click" as const, available: false }]
          : mode === "duplicate" ? [controls[1]!, { ...controls[1]!, available: false }] : [controls[1]!];
        return { activeScreenId: "home", settled: true, visualState: action.interactionId, controls: nextControls,
          observedInteraction: { interactionId: mode === "wrong" && action.interactionId === "open" ? "name" : interactionId, screenId, target, kind } };
      } };
    const preflight = videoPreflight(edition, manifest, () => host);
    if (message) await assert.rejects(preflight, message);
    else await preflight;
    assert.deepEqual(dispatched, calls);
    assert.equal(closed, true);
  }
});

test("video start accepts only an omitted or boolean caption choice in both modes", () => {
  for (const mode of ["silent", "narration"]) {
    const request = { reservationId: "pending", editionId: "demo", version: "version", mode };
    assert.deepEqual(demoVideoStartSchema.parse(request), request);
    for (const captions of [true, false]) assert.deepEqual(demoVideoStartSchema.parse({ ...request, captions }), { ...request, captions });
    for (const captions of ["true", "false", 0, 1, null, {}, []]) {
      assert.equal(demoVideoStartSchema.safeParse({ ...request, captions }).success, false);
    }
  }
});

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

test("caption cue marks follow varied silent actions and exclude the opening sample", async () => {
  const multi = structuredClone(edition);
  multi.story.cues = [
    { ...multi.story.cues[0]!, id: "first", actions: [multi.story.cues[0]!.actions[0]!] },
    { ...multi.story.cues[0]!, id: "second", actions: [multi.story.cues[0]!.actions[1]!] },
  ];
  const current = job();
  current.cues = multi.story.cues.map((cue) => ({ cueId: cue.id, narration: cue.narration,
    actions: cue.actions.map((action) => ({ id: action.id, summary: action.summary })) }));
  const host = stage([17, 16]);
  const marks: [string, number][] = [];
  const result = await captureVideoFrames({ edition: multi, manifest, job: current, choices: [], stage: host,
    capture: async (frame) => { await host.clock(frame); await new Promise((resolve) => setImmediate(resolve)); },
    cue: async (id, frame) => { marks.push([id, frame]); },
    progress: () => {}, signal: new AbortController().signal });
  assert.deepEqual(marks, [["first", 30], ["second", 77]]);
  assert.deepEqual(result.actions, [
    { cueId: "first", actionId: "name", start: 30, end: 47 },
    { cueId: "second", actionId: "open", start: 77, end: 93 },
  ]);
  assert.equal(result.frames, 123);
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((settle, fail) => { resolve = settle; reject = fail; });
  return { promise, resolve, reject };
}

async function serviceHarness() {
  const closes: string[] = [];
  const calls = { speechStatus: 0, synthesize: 0 };
  const context = {
    filePath: "C:\\project\\demo.yaml",
    version: "version",
    project: {
      id: "project", editions: [{ ...structuredClone(edition), prototypeVersionRef: {
        projectId: "project", prototypeId: "prototype", revision: 1, contentHash: "hash",
      } }],
    },
  };
  const tools = {
    directory: "C:\\tools",
    guard: { check: async () => {}, close: async () => { closes.push("close"); } },
  };
  const { DemoVideoExport } = await mainModule;
  const service = new DemoVideoExport(
    { getOpenProjectContext: () => context } as never,
    { loadAppliedPrototype: async () => ({ stageId: "stage", manifest }) } as never,
    { requireReady: async () => tools } as never,
    {
      getStatus: async () => { calls.speechStatus++; return {
        ready: true, revision: "speech", resourceId: "resource", voice: "voice", region: "region",
      }; },
      synthesize: async () => { calls.synthesize++; throw new Error("Speech must not run."); },
    } as never,
  );
  const internal = service as unknown as {
    checkTools(): Promise<void>;
    preflight(): Promise<void>;
  };
  internal.checkTools = async () => {};
  internal.preflight = async () => {};
  return { service, context, calls, closes };
}

test("renderer cancels a reservation that arrives after panel disposal", async () => {
  const reserved = deferred<string>();
  const cancelled: string[] = [];
  const api = {
    reserveDemoVideo: () => reserved.promise,
    cancelDemoVideo: async (id: string) => { cancelled.push(id); },
    startDemoVideo: async () => { throw new Error("Start must not run."); },
  } as unknown as DemoVideoApi;
  const controller = new AbortController();
  const operation = beginDemoVideo(api, { editionId: "demo", version: "version", mode: "silent" }, controller.signal);
  controller.abort();
  reserved.resolve("late-reservation");
  assert.equal(await operation, null);
  assert.deepEqual(cancelled, ["late-reservation"]);
});

test("renderer cancels a late start result after disposal", async () => {
  const started = deferred<DemoVideoJob>();
  const cancelled: string[] = [];
  let startRequest: import("../src/shared/demo-video-export.js").DemoVideoStart | undefined;
  const api = {
    reserveDemoVideo: async () => "pending",
    startDemoVideo: (request: import("../src/shared/demo-video-export.js").DemoVideoStart) => {
      startRequest = request; return started.promise;
    },
    cancelDemoVideo: async (id: string) => { cancelled.push(id); },
  } as unknown as DemoVideoApi;
  const controller = new AbortController();
  const operation = beginDemoVideo(api, { editionId: "demo", version: "version", mode: "silent" }, controller.signal);
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  const lateJob = job();
  started.resolve(lateJob);
  assert.equal(await operation, null);
  assert.equal(startRequest?.reservationId, "pending");
  assert.deepEqual(cancelled, ["pending", lateJob.jobId]);
});

test("cancel returns while preflight is pending and a late preflight cannot commit", async () => {
  const { service } = await serviceHarness();
  const internal = service as unknown as { preflight(): Promise<void> };
  const pending = deferred<void>();
  internal.preflight = () => pending.promise;
  const id = service.reserve(7);
  const start = service.start({ reservationId: id, editionId: "demo", version: "version", mode: "silent" }, 7);
  await new Promise((resolve) => setImmediate(resolve));
  await service.cancel(id, 7);
  pending.resolve();
  await assert.rejects(start, /cancelled/u);
  assert.match(service.reserve(8), /[0-9a-f-]{36}/u);
  await service.cancel((service as never as { pending: { id: string } }).pending.id, 8);
});

test("cancel releases immediately and a late picker cannot clear a newer reservation", async () => {
  const { service, closes } = await serviceHarness();
  const picker = deferred<{ canceled: boolean; filePath?: string }>();
  saveDialog.showSaveDialog = () => picker.promise;
  const id = service.reserve(7);
  const start = service.start({ reservationId: id, editionId: "demo", version: "version", mode: "silent" }, 7);
  await new Promise((resolve) => setImmediate(resolve));
  await service.cancel(id, 7);
  assert.deepEqual(closes, ["close"]);
  const retry = service.reserve(8);
  picker.resolve({ canceled: false, filePath: "C:\\export\\late.mp4" });
  await assert.rejects(start, /cancelled/u);
  assert.throws(() => service.reserve(9), /Another video export/u);
  await service.cancel(retry, 8);
  assert.deepEqual(closes, ["close"]);
});

test("cancel during destination validation cannot commit a job", async () => {
  const { service } = await serviceHarness();
  const validation = deferred<void>();
  const entered = deferred<void>();
  fileSystem.lstat = async () => {
    entered.resolve();
    await validation.promise;
    throw Object.assign(new Error("not found"), { code: "ENOENT" });
  };
  saveDialog.showSaveDialog = async () => ({ canceled: false, filePath: "C:\\export\\late.mp4" });
  const id = service.reserve(6);
  const start = service.start({ reservationId: id, editionId: "demo", version: "version", mode: "silent" }, 6);
  await entered.promise;
  await service.cancel(id, 6);
  const retry = service.reserve(7);
  validation.resolve();
  await assert.rejects(start, /cancelled/u);
  assert.throws(() => service.reserve(8), /Another video export/u);
  await service.cancel(retry, 7);
  fileSystem.lstat = async () => {
    throw Object.assign(new Error("not found"), { code: "ENOENT" });
  };
});

test("failed picker and preflight release the reservation", async () => {
  const { service } = await serviceHarness();
  saveDialog.showSaveDialog = async () => ({ canceled: true });
  const first = service.reserve(1);
  assert.equal(await service.start({ reservationId: first, editionId: "demo", version: "version", mode: "silent" }, 1), null);
  const second = service.reserve(1);
  (service as unknown as { preflight(): Promise<void> }).preflight = async () => { throw new Error("preflight failed"); };
  await assert.rejects(
    service.start({ reservationId: second, editionId: "demo", version: "version", mode: "silent" }, 1),
    /preflight failed/u,
  );
  const third = service.reserve(1);
  await service.cancel(third, 1);
});

test("cancelling before video tools resolve closes their late guard once", async () => {
  const { service } = await serviceHarness();
  const ready = deferred<{ directory: string; guard: { check(): Promise<void>; close(): Promise<void> } }>();
  const closes: string[] = [];
  (service as unknown as { tools: { requireReady(): Promise<unknown> } }).tools = {
    requireReady: () => ready.promise,
  };
  const id = service.reserve(3);
  const start = service.start({ reservationId: id, editionId: "demo", version: "version", mode: "silent" }, 3);
  await new Promise((resolve) => setImmediate(resolve));
  await service.cancel(id, 3);
  ready.resolve({
    directory: "C:\\tools",
    guard: { check: async () => {}, close: async () => { closes.push("close"); } },
  });
  await assert.rejects(start, /cancelled/u);
  assert.deepEqual(closes, ["close"]);
});

test("main process permits one pending or active export globally", async () => {
  const { service } = await serviceHarness();
  saveDialog.showSaveDialog = async () => ({ canceled: false, filePath: "C:\\export\\active.mp4" });
  const pending = service.reserve(4);
  assert.throws(() => service.reserve(5), /Another video export/u);
  const result = await service.start({ reservationId: pending, editionId: "demo", version: "version", mode: "silent" }, 4);
  assert.ok(result);
  assert.throws(() => service.reserve(5), /Another video export/u);
  await service.cancel(result.jobId, 5);
  assert.throws(() => service.reserve(5), /Another video export/u);
  await service.cancel(result.jobId, 4);
  service.reserve(5);
});

test("cancelled narration start never calls Speech", async () => {
  const { service, calls } = await serviceHarness();
  const internal = service as unknown as { prototypes?: never };
  const loaded = deferred<never>();
  (internal as unknown as { prototypes: { loadAppliedPrototype(): Promise<never> } }).prototypes =
    { loadAppliedPrototype: () => loaded.promise };
  const id = service.reserve(9);
  const start = service.start({ reservationId: id, editionId: "demo", version: "version", mode: "narration" }, 9);
  await new Promise((resolve) => setImmediate(resolve));
  await service.cancel(id, 9);
  loaded.reject(new Error("load stopped"));
  await assert.rejects(start, /load stopped/u);
  assert.equal(calls.speechStatus, 0);
  assert.equal(calls.synthesize, 0);
});

test.after(() => mock.restoreAll());
