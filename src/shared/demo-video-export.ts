import { z } from "zod";
import { prototypeStageDispatchSchemaV1 } from "./prototype-stage.js";

export const demoVideoChannels = {
  reserve: "demo-video:reserve", start: "demo-video:start", speech: "demo-video:speech", select: "demo-video:select",
  frame: "demo-video:frame", cancel: "demo-video:cancel", stage: "demo-video:stage", finish: "demo-video:finish", cue: "demo-video:cue",
} as const;

const id = z.string().min(1).max(128);
export const demoVideoStartSchema = z.strictObject({
  reservationId: id, editionId: id, version: z.string().min(1).max(128), mode: z.enum(["silent", "narration"]),
  captions: z.boolean().optional(),
});
export type DemoVideoStart = z.infer<typeof demoVideoStartSchema>;
export const demoVideoSelectionSchema = z.strictObject({
  jobId: id, choices: z.array(z.strictObject({ cueId: id, actionId: id, wordIndex: z.number().int().nonnegative() })).max(1024),
});
export type DemoVideoSelection = z.infer<typeof demoVideoSelectionSchema>;
export const demoVideoFrameSchema = z.strictObject({ jobId: id, frame: z.number().int().nonnegative() });
export type DemoVideoFrame = z.infer<typeof demoVideoFrameSchema>;
export const demoVideoCueSchema = z.strictObject({ jobId: id, cueId: id, frame: z.number().int().nonnegative() });
export const demoVideoStageSchema = z.strictObject({ jobId: id, operation: z.enum(["ready", "dispatch", "clock"]),
  frame: z.number().int().nonnegative().optional(), action: prototypeStageDispatchSchemaV1.optional() });
export type DemoVideoStage = z.infer<typeof demoVideoStageSchema>;

export type DemoVideoWord = { text: string; startMs: number; endMs: number };
export type DemoVideoClip = { cueId: string; durationMs: number; words: readonly DemoVideoWord[] };
export type DemoVideoCue = { cueId: string; narration: string; actions: { id: string; summary: string }[] };
export type DemoVideoJob = {
  jobId: string; mode: "silent" | "narration"; editionId: string; version: string; stageId: string;
  cues: DemoVideoCue[]; speech?: { revision: string; resourceId: string; voice: string; region: string };
  clips?: DemoVideoClip[]; destination?: string; captions?: boolean;
};
export type DemoVideoProgress = { phase: string; cue?: number; action?: number; frame?: number; message?: string };

export interface DemoVideoApi {
  reserveDemoVideo(): Promise<string>;
  startDemoVideo(request: DemoVideoStart): Promise<DemoVideoJob | null>;
  generateDemoVideoSpeech(jobId: string): Promise<DemoVideoClip[]>;
  selectDemoVideo(selection: DemoVideoSelection): Promise<void>;
  captureDemoVideoFrame(request: DemoVideoFrame): Promise<void>;
  markDemoVideoCue(request: z.infer<typeof demoVideoCueSchema>): Promise<void>;
  finishDemoVideo(jobId: string): Promise<string>;
  stageDemoVideo(request: DemoVideoStage): Promise<import("./prototype-stage.js").PrototypeStageSnapshotV1 | undefined>;
  cancelDemoVideo(jobId: string): Promise<void>;
}

export function demoVideoWords(text: string): string[] {
  return text.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
}

export function demoVideoAutoChoice(summary: string, words: readonly DemoVideoWord[]): number | undefined {
  const expected = demoVideoWords(summary);
  if (!expected.length) return undefined;
  const spoken = words.map((word) => demoVideoWords(word.text));
  const matches: number[] = [];
  for (let index = 0; index < spoken.length; index++) {
    if (spoken[index]!.join(" ") === expected[0] && expected.every((word, offset) =>
      spoken[index + offset]?.join(" ") === word)) matches.push(index);
  }
  return matches.length === 1 ? matches[0] : undefined;
}
