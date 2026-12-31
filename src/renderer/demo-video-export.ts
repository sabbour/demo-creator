import type { Edition } from "../shared/model.js";
import type { DemoManifest } from "../shared/demo-actions.js";
import { demoActionMapping } from "../shared/demo-actions.js";
import { prototypeStageControlAvailable, prototypeStageInteractionMatches, type PrototypeStageHost, type PrototypeStageSnapshotV1 } from "../shared/prototype-stage.js";
import { rehearsalSteps } from "./demo-rehearsal.js";
import { demoVideoAutoChoice, type DemoVideoApi, type DemoVideoClip, type DemoVideoJob,
  type DemoVideoProgress, type DemoVideoStart } from "../shared/demo-video-export.js";

export const demoVideoFps = 30;
export const demoVideoWidth = 1280;
export const demoVideoHeight = 720;
export const demoVideoFrameMs = 1000 / demoVideoFps;
export type VideoStage = Pick<PrototypeStageHost, "ready" | "dispatch" | "close"> & {
  clock(frame: number): Promise<void>;
};
export type VideoChoices = { cueId: string; actionId: string; wordIndex: number }[];

export async function beginDemoVideo(
  api: DemoVideoApi,
  request: Omit<DemoVideoStart, "reservationId">,
  signal: AbortSignal,
): Promise<DemoVideoJob | null> {
  const reservationId = await api.reserveDemoVideo();
  const cancel = () => { void api.cancelDemoVideo(reservationId).catch(() => undefined); };
  if (signal.aborted) { cancel(); return null; }
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const job = await api.startDemoVideo({ ...request, reservationId });
    if (!signal.aborted) return job;
    if (job) await api.cancelDemoVideo(job.jobId).catch(() => undefined);
    return null;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export function videoChoices(job: DemoVideoJob, clips: DemoVideoClip[]): VideoChoices {
  return job.cues.flatMap((cue) => {
    const words = clips.find((clip) => clip.cueId === cue.cueId)?.words ?? [];
    return cue.actions.flatMap((action) => {
      const index = demoVideoAutoChoice(action.summary, words);
      return index === undefined ? [] : [{ cueId: cue.cueId, actionId: action.id, wordIndex: index }];
    });
  });
}

export function validateVideoChoices(job: DemoVideoJob, clips: DemoVideoClip[], choices: VideoChoices): void {
  for (const cue of job.cues) {
    const clip = clips.find((item) => item.cueId === cue.cueId);
    if (!clip) throw new Error(`Cue "${cue.cueId}" has no audio.`);
    let previous = -1;
    for (const action of cue.actions) {
      const selected = choices.filter((choice) => choice.cueId === cue.cueId && choice.actionId === action.id);
      const word = selected.length === 1 ? clip.words[selected[0]!.wordIndex] : undefined;
      if (!word || word.startMs <= previous) throw new Error(`Choose an increasing word for "${action.summary}" in cue "${cue.cueId}".`);
      previous = word.startMs;
    }
  }
  if (choices.some((choice) => !job.cues.some((cue) => cue.cueId === choice.cueId && cue.actions.some((action) => action.id === choice.actionId)))) {
    throw new Error("The word selection does not belong to this Story.");
  }
}

export async function videoPreflight(edition: Edition, manifest: DemoManifest, factory: () => VideoStage): Promise<void> {
  const steps = rehearsalSteps(edition, manifest);
  const stage = factory();
  try {
    let snapshot = await stage.ready;
    let visible = false;
    for (const step of steps) {
      const interaction = demoActionMapping(step.cue, step.action, manifest)!;
      if (snapshot.activeScreenId !== step.cue.prototypeScreenId || !snapshot.settled ||
        !prototypeStageControlAvailable(snapshot, interaction)) {
        throw new Error(`Action ${step.actionIndex + 1} in cue ${step.cueIndex + 1}: target is missing or the stage has not settled.`);
      }
      const next = await stage.dispatch({ interactionId: interaction.interactionId, preserve: true,
        ...(step.action.prototypeInteraction?.input !== undefined ? { input: step.action.prototypeInteraction.input } : {}) });
      if (!prototypeStageInteractionMatches(next, interaction)) {
        throw new Error(`Action ${step.actionIndex + 1} in cue ${step.cueIndex + 1}: the stage did not report interaction "${interaction.interactionId}".`);
      }
      if (!next.settled || (interaction.destinationScreenId && next.activeScreenId !== interaction.destinationScreenId) ||
        (!interaction.destinationScreenId && next.activeScreenId !== snapshot.activeScreenId)) {
        throw new Error(`Action ${step.actionIndex + 1} in cue ${step.cueIndex + 1}: the stage did not settle on the expected screen.`);
      }
      if (next.activeScreenId !== snapshot.activeScreenId || next.visualState !== snapshot.visualState) visible = true;
      snapshot = next;
    }
    if (!visible) throw new Error("The Story has no visible interaction. Add an action that changes the screen.");
  } finally { stage.close(); }
}

export async function captureVideoFrames(options: {
  edition: Edition; manifest: DemoManifest; job: DemoVideoJob; choices: VideoChoices;
  stage: VideoStage; capture(frame: number): Promise<void>; progress(state: DemoVideoProgress): void;
  cue?(cueId: string, frame: number): Promise<void>;
  signal: AbortSignal;
}): Promise<{ frames: number; actions: { cueId: string; actionId: string; start: number; end: number }[] }> {
  const { edition, manifest, job, choices, stage, capture, progress, signal, cue: markCue } = options;
  const steps = rehearsalSteps(edition, manifest);
  let frame = 0;
  const actions: { cueId: string; actionId: string; start: number; end: number }[] = [];
  const check = () => { if (signal.aborted) throw new Error("Video export was cancelled."); };
  const tick = async () => {
    check();
    await stage.clock(frame);
    await capture(frame);
    check();
    frame++;
  };
  const wait = async (count: number) => { for (let index = 0; index < count; index++) await tick(); };
  const dispatch = async (step: (typeof steps)[number]) => {
    const interaction = demoActionMapping(step.cue, step.action, manifest)!;
    const start = frame;
    let done = false;
    let failure: unknown;
    let result: PrototypeStageSnapshotV1 | undefined;
    const operation = stage.dispatch({ interactionId: interaction.interactionId, preserve: true, motion: true,
      ...(step.action.prototypeInteraction?.input !== undefined ? { input: step.action.prototypeInteraction.input } : {}) })
      .then((value) => { result = value; done = true; }, (error: unknown) => { failure = error; done = true; });
    while (!done) {
      if (frame - start >= 300) throw new Error(`Action ${step.actionIndex + 1} in cue ${step.cueIndex + 1}: the stage did not settle within 10 seconds.`);
      await tick();
    }
    await operation;
    if (failure) throw new Error(`Action ${step.actionIndex + 1} in cue ${step.cueIndex + 1}: ${failure instanceof Error ? failure.message : String(failure)}`);
    if (!result?.settled || (interaction.destinationScreenId && result.activeScreenId !== interaction.destinationScreenId) ||
      (!interaction.destinationScreenId && result.activeScreenId !== step.cue.prototypeScreenId)) {
      throw new Error(`Action ${step.actionIndex + 1} in cue ${step.cueIndex + 1}: the stage did not settle on the expected screen (${JSON.stringify(result)}).`);
    }
    actions.push({ cueId: step.cue.id, actionId: step.action.id, start, end: frame });
  };
  await stage.ready;
  await stage.clock(0);
  await wait(30);
  for (const [cueIndex, cue] of edition.story.cues.entries()) {
    progress({ phase: "capture", cue: cueIndex + 1 });
    await markCue?.(cue.id, frame);
    const clip = job.clips?.find((item) => item.cueId === cue.id);
    if (job.mode === "narration" && !clip) throw new Error(`Cue ${cueIndex + 1} has no audio.`);
    const cueStart = frame;
    const cueSteps = steps.filter((step) => step.cue.id === cue.id);
    for (const [actionIndex, action] of cue.actions.entries()) {
      if (action.kind === "hold") { if (!clip) await wait(30); continue; }
      const step = cueSteps.find((item) => item.action.id === action.id)!;
      if (clip) {
        const selected = choices.find((choice) => choice.cueId === cue.id && choice.actionId === step.action.id);
        const word = selected ? clip.words[selected.wordIndex] : undefined;
        if (!word) throw new Error(`Action ${step.actionIndex + 1} in cue ${cueIndex + 1}: choose a spoken word.`);
        const target = Math.ceil(word.startMs / demoVideoFrameMs);
        if (frame - cueStart > target) {
          const previous = actions.at(-1);
          throw new Error(`Action ${step.actionIndex + 1} in cue ${cueIndex + 1} overlaps ${previous?.actionId ?? "the previous action"}. Choose a later word.`);
        }

        await wait(target - (frame - cueStart));
      }
      progress({ phase: "capture", cue: cueIndex + 1, action: actionIndex + 1, frame });
      await dispatch(step);
      if (!clip) await wait(30);
    }
    if (clip) {
      const length = Math.ceil(clip.durationMs / demoVideoFrameMs);
      if (frame - cueStart < length) await wait(length - (frame - cueStart));
    } else if (!cue.actions.length) await wait(30);
  }
  return { frames: frame, actions };
}

export function demoVideoStage(api: import("../shared/demo-video-export.js").DemoVideoApi, jobId: string): VideoStage {
  return {
    ready: api.stageDemoVideo({ jobId, operation: "ready" }).then((snapshot) => {
      if (!snapshot) throw new Error("The capture stage did not become ready."); return snapshot;
    }),
    clock: async (frame) => { await api.stageDemoVideo({ jobId, operation: "clock", frame }); },
    dispatch: async (action) => {
      const snapshot = await api.stageDemoVideo({ jobId, operation: "dispatch", action });
      if (!snapshot) throw new Error("The capture stage did not return a snapshot."); return snapshot;
    },
    close: () => { void api.cancelDemoVideo(jobId).catch(() => undefined); },
  };
}
