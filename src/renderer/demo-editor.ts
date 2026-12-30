import type { Cue, DemoProject, Edition, PlannedAction, PrototypeInteractionInput, PrototypeVersionRef } from "../shared/model.js";

export type DemoManifest = {
  schemaVersion: 1;
  initialScreenId: string;
  screens: readonly { screenId: string; controls: readonly { target: string; kind: PlannedAction["kind"] }[] }[];
  interactions: readonly {
    interactionId: string;
    screenId: string;
    target: string;
    kind: PlannedAction["kind"];
    destinationScreenId?: string;
    input?: { type: "string"; required?: boolean; enum?: readonly string[] } |
      { type: "number"; required?: boolean; enum?: readonly number[] } |
      { type: "boolean"; required?: boolean; enum?: readonly boolean[] };
  }[];
};

export type DemoApplied = {
  prototypeId: string; revision: number; contentHash: string; stageId: string;
  previewHtml: string; manifest: DemoManifest;
};

export function sameDemoPin(left: PrototypeVersionRef | undefined, right: PrototypeVersionRef | undefined): boolean {
  return Boolean(left && right && left.projectId === right.projectId && left.prototypeId === right.prototypeId &&
    left.revision === right.revision && left.contentHash === right.contentHash);
}

export function demoManifestForEdition(edition: Edition, applied: DemoApplied | undefined): DemoManifest | undefined {
  const pin = edition.prototypeVersionRef;
  return pin && applied && pin.prototypeId === applied.prototypeId &&
    pin.revision === applied.revision && pin.contentHash === applied.contentHash ? applied.manifest : undefined;
}

export function copyDemoStory(source: Edition | undefined, pin: PrototypeVersionRef): { cues: Cue[] } {
  const same = sameDemoPin(source?.prototypeVersionRef, pin);
  return { cues: (source?.story.cues ?? []).map((cue) => ({
    id: cue.id,
    narration: cue.narration,
    ...(same && cue.prototypeScreenId ? { prototypeScreenId: cue.prototypeScreenId } : {}),
    actions: cue.actions.map((action) => ({
      id: action.id, kind: action.kind, summary: action.summary,
      ...(same && action.kind !== "hold" && action.target !== undefined ? { target: action.target } : {}),
      ...(same && action.kind !== "hold" && action.prototypeInteraction ? { prototypeInteraction: structuredClone(action.prototypeInteraction) } : {}),
    })),
  })) };
}

export function demoActionMapping(
  cue: Cue, action: PlannedAction, manifest: DemoManifest | undefined,
): DemoManifest["interactions"][number] | undefined {
  if (!manifest || action.kind === "hold" || !action.prototypeInteraction || !cue.prototypeScreenId) return undefined;
  const interaction = manifest.interactions.find((item) => item.screenId === cue.prototypeScreenId &&
    item.interactionId === action.prototypeInteraction?.interactionId);
  return interaction && interaction.target === action.target && interaction.kind === action.kind ? interaction : undefined;
}

export function unmapDemoCue(cue: Cue): Map<string, PrototypeInteractionInput> {
  const inputs = new Map<string, PrototypeInteractionInput>();
  for (const action of cue.actions) {
    const input = action.prototypeInteraction?.input;
    if (input !== undefined) inputs.set(action.id, structuredClone(input));
    delete action.target;
    delete action.prototypeInteraction;
  }
  return inputs;
}

export function demoMappingProblems(edition: Edition, manifest: DemoManifest | undefined): string[] {
  if (!edition.prototypeVersionRef) return [];
  if (!manifest) return ["The applied Prototype stage is unavailable. Reopen the project or apply a demo-ready version."];
  const problems: string[] = [];
  let expectedScreen = manifest.initialScreenId;
  for (const [index, cue] of edition.story.cues.entries()) {
    const screen = manifest.screens.find((item) => item.screenId === cue.prototypeScreenId);
    if (!screen) problems.push(`Cue ${index + 1} needs a screen.`);
    else if (cue.prototypeScreenId !== expectedScreen) problems.push(`Cue ${index + 1} must start on screen "${expectedScreen}".`);
    for (const [actionIndex, action] of cue.actions.entries()) {
      if (action.kind === "hold") continue;
      const mapping = demoActionMapping(cue, action, manifest);
      if (!mapping) {
        problems.push(`Action ${actionIndex + 1} in cue ${index + 1} needs a target and interaction.`);
      } else if (action.prototypeInteraction?.input !== undefined &&
          !demoInputValid(action.prototypeInteraction.input, mapping.input)) {
        problems.push(`Action ${actionIndex + 1} in cue ${index + 1} has invalid input.`);
      } else if (mapping.input?.required &&
          action.prototypeInteraction?.input === undefined) {
        problems.push(`Action ${actionIndex + 1} in cue ${index + 1} needs input.`);
      }
      if (mapping?.destinationScreenId && mapping.destinationScreenId !== cue.prototypeScreenId) {
        if (actionIndex !== cue.actions.length - 1) problems.push(`Action ${actionIndex + 1} in cue ${index + 1} changes screen and must end the cue.`);
        expectedScreen = mapping.destinationScreenId;
      }
    }
  }
  return problems;
}

export function demoInputValid(value: PrototypeInteractionInput | undefined, rule: DemoManifest["interactions"][number]["input"]): boolean {
  if (value === undefined) return !rule?.required;
  if (!rule) return false;
  if (rule.type === "string" ? typeof value !== "string" : rule.type === "number" ?
    typeof value !== "number" || !Number.isFinite(value) : typeof value !== "boolean") return false;
  return !rule.enum || (rule.enum as readonly unknown[]).includes(value);
}

export function demoInputText(value: PrototypeInteractionInput | undefined): string {
  return value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
}

export function parseDemoInput(value: string, rule: DemoManifest["interactions"][number]["input"], provided = true):
  { value: PrototypeInteractionInput | undefined; error?: never } | { value?: never; error: string } {
  if (value === "" && !rule?.required && !provided) return { value: undefined };
  if (!rule) return value === "" ? { value: undefined } : { error: "This interaction does not accept input." };
  if (rule.type === "string") return demoInputValid(value, rule) ? { value } : { error: "Choose one of the declared values." };
  if (rule.type === "boolean") {
    if (value !== "true" && value !== "false") return { error: "Enter true or false." };
    return demoInputValid(value === "true", rule) ? { value: value === "true" } : { error: "Choose one of the declared values." };
  }
  if (!value.trim() || !Number.isFinite(Number(value))) return { error: "Enter a number." };
  const parsed = Number(value);
  return demoInputValid(parsed, rule) ? { value: parsed } : { error: "Choose one of the declared values." };
}

export function newDemoEdition(project: DemoProject, pin: PrototypeVersionRef, name: string, sourceId: string, id: string): Edition {
  if (pin.projectId !== project.id) throw new Error("This Prototype belongs to another Project.");
  if (!name.trim()) throw new Error("Enter an Edition name.");
  const source = sourceId ? project.editions.find((edition) => edition.id === sourceId) : undefined;
  if (sourceId && !source) throw new Error("The source Story is no longer available.");
  return { schemaVersion: 1, id, name: name.trim(), referenceIds: [], reviewState: "draft",
    prototypeVersionRef: { ...pin }, story: copyDemoStory(source, pin) };
}

export async function loadDemoApplied(api: object, pin: PrototypeVersionRef): Promise<DemoApplied> {
  const load: unknown = Reflect.get(api, "loadAppliedPrototype");
  if (typeof load !== "function") throw new Error("This app version cannot load an applied Prototype stage.");
  const result: unknown = await load.call(api, pin.prototypeId, pin.revision, pin.contentHash);
  if (!result || typeof result !== "object" || !("manifest" in result) || !result.manifest ||
      typeof result.manifest !== "object" || !("initialScreenId" in result.manifest) ||
      !("screens" in result.manifest) || !Array.isArray(result.manifest.screens) ||
      !("interactions" in result.manifest) || !Array.isArray(result.manifest.interactions) ||
      !("prototypeId" in result) || result.prototypeId !== pin.prototypeId ||
      !("revision" in result) || result.revision !== pin.revision ||
      !("contentHash" in result) || result.contentHash !== pin.contentHash) {
    throw new Error("The applied Prototype stage does not match this Edition.");
  }
  return result as DemoApplied;
}
