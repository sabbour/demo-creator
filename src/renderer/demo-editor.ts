import type { Cue, DemoProject, Edition, PrototypeVersionRef } from "../shared/model.js";
import { sameDemoPin, type DemoApplied } from "../shared/demo-actions.js";
export { demoActionMapping, demoInputText, demoInputValid, demoManifestForEdition, demoMappingProblems,
  parseDemoInput, sameDemoPin, unmapDemoCue, type DemoApplied, type DemoManifest } from "../shared/demo-actions.js";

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
