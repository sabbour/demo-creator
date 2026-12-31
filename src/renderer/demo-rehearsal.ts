import type { Cue, Edition, PlannedAction } from "../shared/model.js";
import { prototypeStageControlAvailable, prototypeStageInteractionMatches, type PrototypeStageDispatchV1, type PrototypeStageHost, type PrototypeStageSnapshotV1 } from "../shared/prototype-stage.js";
import { demoActionMapping, demoInputValid, type DemoManifest } from "../shared/demo-actions.js";

export type RehearsalPhase = "idle" | "checking" | "ready" | "running" | "finished" | "failed";
export interface RehearsalState {
  phase: RehearsalPhase;
  message: string;
  cueIndex: number;
  actionIndex: number;
  screenId: string;
}

type Step = { cue: Cue; action: PlannedAction; cueIndex: number; actionIndex: number };
type Stage = Pick<PrototypeStageHost, "ready" | "getSnapshot" | "dispatch" | "close"> & Partial<Pick<PrototypeStageHost, "cancel">>;
export const rehearsalDeadline = 10_000;

export function rehearsalSteps(edition: Edition, manifest: DemoManifest): Step[] {
  const steps: Step[] = [];
  for (const [cueIndex, cue] of edition.story.cues.entries()) {
    for (const [actionIndex, action] of cue.actions.entries()) {
      if (action.kind !== "hold") steps.push({ cue, action, cueIndex, actionIndex });
    }
  }
  if (!steps.length) throw new Error("Add at least one visible interaction before rehearsal.");
  let expected = manifest.initialScreenId;
  for (const [cueIndex, cue] of edition.story.cues.entries()) {
    if (cue.prototypeScreenId !== expected) {
      throw new Error(`Cue ${cueIndex + 1} must start on screen "${expected}".`);
    }
    for (const [actionIndex, action] of cue.actions.entries()) {
      if (action.kind === "hold") {
        if (action.target || action.prototypeInteraction) throw new Error(`Action ${actionIndex + 1} in cue ${cueIndex + 1}: a hold has no target.`);
        continue;
      }
      const label = `Action ${actionIndex + 1} in cue ${cueIndex + 1}`;
      const interaction = demoActionMapping(cue, action, manifest);
      if (!interaction) throw new Error(`${label}: choose a target and interaction on screen "${expected}".`);
      if (!demoInputValid(action.prototypeInteraction?.input, interaction.input)) {
        throw new Error(`${label}: invalid or missing interaction input.`);
      }
      if (interaction.destinationScreenId && interaction.destinationScreenId !== expected) {
        if (actionIndex !== cue.actions.length - 1) throw new Error(`${label}: navigation must end its cue.`);
        expected = interaction.destinationScreenId;
      }
    }
  }
  return steps;
}

function failure(step: Step, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(`Action ${step.actionIndex + 1} in cue ${step.cueIndex + 1}: ${detail}`);
}

function visible(before: PrototypeStageSnapshotV1, after: PrototypeStageSnapshotV1): boolean {
  if (before.activeScreenId !== after.activeScreenId) return true;
  return Boolean(before.visualState && after.visualState && before.visualState !== after.visualState);
}

async function deadline<T>(operation: Promise<T>, cancel?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => { cancel?.(); reject(new Error("The interaction did not settle within 10 seconds.")); }, rehearsalDeadline);
    })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

export class DemoRehearsal {
  private stage: Stage | undefined;
  private snapshot: PrototypeStageSnapshotV1 | undefined;
  private steps: Step[] = [];
  private position = 0;
  private lastVisible = -1;
  private generation = 0;
  private busy = false;
  private phase: RehearsalPhase = "idle";
  private message = "";

  constructor(
    private readonly edition: Edition,
    private readonly manifest: DemoManifest,
    private readonly factory: (disposable: boolean) => Stage,
    private readonly notify: (state: RehearsalState) => void,
  ) {}

  private emit(): void {
    const step = this.steps[Math.min(this.position, this.steps.length - 1)];
    this.notify({ phase: this.phase, message: this.message, cueIndex: step?.cueIndex ?? 0,
      actionIndex: step?.actionIndex ?? 0, screenId: this.snapshot?.activeScreenId ?? this.manifest.initialScreenId });
  }

  async start(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.phase = "checking";
    this.message = "";
    const generation = ++this.generation;
    this.stage?.close();
    this.stage = undefined;
    this.snapshot = undefined;
    this.position = 0;
    this.lastVisible = -1;
    this.emit();
    try {
      this.steps = rehearsalSteps(this.edition, this.manifest);
      const preflight = this.factory(true);
      try {
        let snapshot = await deadline(preflight.ready);
        if (generation !== this.generation) return;
        let changed = false;
        for (const [index, step] of this.steps.entries()) {
          if (generation !== this.generation) return;
          const next = await this.execute(preflight, snapshot, step, false);
          if (visible(snapshot, next)) { changed = true; this.lastVisible = index; }
          snapshot = next;
        }
        if (!changed) throw new Error("The Story has no visible interaction. Add an action that changes the screen.");
      } finally { preflight.close(); }
      if (generation !== this.generation) return;
      const stage = this.factory(false);
      this.stage = stage;
      this.snapshot = await deadline(stage.ready);
      if (generation !== this.generation) return;
      if (this.snapshot.activeScreenId !== this.manifest.initialScreenId || !this.snapshot.settled) {
        throw new Error(`The audience stage must start on screen "${this.manifest.initialScreenId}".`);
      }
      this.phase = "ready";
    } catch (error) {
      if (generation !== this.generation) return;
      this.stage?.close();
      this.stage = undefined;
      this.phase = "failed";
      this.message = error instanceof Error ? error.message : String(error);
    } finally {
      if (generation === this.generation) { this.busy = false; this.emit(); }
    }
  }

  private async execute(stage: Stage, snapshot: PrototypeStageSnapshotV1, step: Step, motion: boolean): Promise<PrototypeStageSnapshotV1> {
    const interaction = demoActionMapping(step.cue, step.action, this.manifest)!;
    try {
      if (snapshot.activeScreenId !== step.cue.prototypeScreenId) {
        throw new Error(`Expected screen "${step.cue.prototypeScreenId}", found "${snapshot.activeScreenId}".`);
      }
      if (!prototypeStageControlAvailable(snapshot, interaction)) throw new Error(`Target "${interaction.target}" is missing, disabled, ambiguous, or unusable.`);
      if (!snapshot.settled) throw new Error("The preview has not settled.");
      const input = step.action.prototypeInteraction?.input;
      const action: PrototypeStageDispatchV1 = { interactionId: interaction.interactionId, preserve: true,
        ...(motion ? { motion: true } : {}), ...(input !== undefined ? { input } : {}) };
      const result = await deadline(stage.dispatch(action), stage.cancel);
      if (!result.settled) throw new Error("The preview has not settled.");
      if (!prototypeStageInteractionMatches(result, interaction)) throw new Error(`The preview did not report interaction "${interaction.interactionId}".`);
      if (interaction.destinationScreenId && result.activeScreenId !== interaction.destinationScreenId) {
        throw new Error(`Expected screen "${interaction.destinationScreenId}", found "${result.activeScreenId}".`);
      }
      if (!interaction.destinationScreenId && result.activeScreenId !== snapshot.activeScreenId) {
        throw new Error(`The action unexpectedly changed screen to "${result.activeScreenId}".`);
      }
      return result;
    } catch (error) { throw failure(step, error); }
  }

  async advance(): Promise<void> {
    if (this.busy || this.phase === "failed" || !this.stage || !this.snapshot || this.position > this.lastVisible) return;
    this.busy = true;
    this.phase = "running";
    this.message = "";
    const generation = this.generation;
    const stage = this.stage;
    this.emit();
    try {
      while (this.position <= this.lastVisible) {
        const step = this.steps[this.position]!;
        const snapshot = await stage.getSnapshot();
        if (generation !== this.generation) return;
        const next = await this.execute(stage, snapshot, step, true);
        if (generation !== this.generation) return;
        this.position += 1;
        const changed = visible(snapshot, next);
        if (changed) this.snapshot = next;
        if (changed || this.position > this.lastVisible) break;
      }
      this.phase = this.position > this.lastVisible ? "finished" : "ready";
    } catch (error) {
      if (generation !== this.generation) return;
      this.phase = "failed";
      this.message = error instanceof Error ? error.message : String(error);
    } finally {
      if (generation === this.generation) { this.busy = false; this.emit(); }
    }
  }

  close(): void {
    ++this.generation;
    this.stage?.close();
    this.stage = undefined;
    this.snapshot = undefined;
    this.busy = false;
    this.phase = "idle";
    this.message = "";
  }
}
