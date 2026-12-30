import type { Cue, Edition, PlannedAction, PrototypeInteractionInput, PrototypeVersionRef, Story } from "./model.js";
import { prototypeInteractionManifestSchemaV1 } from "./prototype-stage.js";

export type DemoManifest = {
  schemaVersion: 1;
  initialScreenId: string;
  screens: readonly { screenId: string; controls: readonly { target: string; kind: PlannedAction["kind"] }[] }[];
  interactions: readonly {
    interactionId: string;
    screenId: string;
    target: string;
    kind: PlannedAction["kind"];
    destinationScreenId?: string | undefined;
    input?: { type: "string"; required?: boolean | undefined; enum?: readonly string[] | undefined } |
      { type: "number"; required?: boolean | undefined; enum?: readonly number[] | undefined } |
      { type: "boolean"; required?: boolean | undefined; enum?: readonly boolean[] | undefined } | undefined;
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

export function demoActionMapping(
  cue: Cue, action: PlannedAction, manifest: DemoManifest | undefined,
): DemoManifest["interactions"][number] | undefined {
  if (!manifest || action.kind === "hold" || !action.prototypeInteraction || !cue.prototypeScreenId) return undefined;
  const interaction = manifest.interactions.find((item) => item.screenId === cue.prototypeScreenId &&
    item.interactionId === action.prototypeInteraction?.interactionId);
  return interaction && interaction.target === action.target && interaction.kind === action.kind ? interaction : undefined;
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

export function parseDemoManifest(value: unknown): DemoManifest {
  return prototypeInteractionManifestSchemaV1.parse(value);
}

export function prototypeGoalCoverageProblem(story: Story, manifest: DemoManifest | undefined): string | undefined {
  return prototypeGoalPath(story, manifest).problem;
}

const goalGenericWords = new Set([
  "a", "an", "the", "and", "or", "of", "for", "to", "from", "on", "in", "at", "into", "onto", "by", "with", "as",
  "via", "is", "are", "be", "this", "that", "these", "those", "then", "current", "screen", "page",
  "view", "panel", "section", "button", "control", "interaction", "action", "click", "clicks", "clicked", "clicking",
  "press", "presses", "pressed", "pressing", "open", "opens", "opened", "opening", "go", "goes", "going", "went", "gone",
  "goto", "return", "returns", "returned", "returning", "navigate", "navigates", "navigated", "navigating", "navigation",
  "show", "shows", "showing", "display", "displays", "displaying", "visit", "visits", "visited", "visiting", "switch",
  "switches", "switched", "switching", "move", "moves", "moved", "moving", "proceed", "proceeds", "proceeded", "proceeding",
  "head", "heads", "headed", "heading", "please", "select", "selects", "selected", "selecting", "choose",
  "chooses", "choosing", "pick", "picks", "picked", "picking", "type", "types", "typing", "enter", "enters", "entering", "fill",
  "fills", "filling", "write", "writes", "writing", "input", "edit", "edits", "editing", "change", "changes", "changing",
]);

function goalNavigation(text: string): boolean {
  return /\b(?:open(?:s|ed|ing)?|go(?:es|ing)?\s+(?:to|back)|return(?:s|ed|ing)?(?:\s+(?:back\s+)?to)?|back\s+to|navigat(?:e|es|ed|ing|ion)|visit(?:s|ed|ing)?|switch(?:es|ed|ing)?\s+to|mov(?:e|es|ed|ing)\s+to|proceed(?:s|ed|ing)?\s+to|head(?:s|ed|ing)?\s+to)\b/iu.test(text);
}

function goalIntent(text: string): "type" | "select" | "click" | undefined {
  if (/\b(?:typ(?:e|es|ing)|enter(?:s|ing)?|fill(?:s|ing)?|writ(?:e|es|ing)|input|edit(?:s|ing)?|chang(?:e|es|ing) (?:the )?(?:name|text|value))\b/iu.test(text)) return "type";
  if (/\b(?:select(?:s|ing)?|choos(?:e|es|ing)|pick(?:s|ing)?)\b/iu.test(text)) return "select";
  if (/\b(?:click(?:s|ed|ing)?|press(?:es|ed|ing)?)\b/iu.test(text) || goalNavigation(text)) return "click";
  return undefined;
}

function goalTokens(text: string): string[] {
  const words = text.replace(/\bback\s+to\b/giu, "to")
    .replace(/\b(?:next|previous)\s+(?:screen|page|view|panel|section)\b/giu, "")
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((word) => !goalGenericWords.has(word)))];
}

function goalDestinationTokens(texts: readonly string[]): string[] {
  return goalTokens(texts.map((text) => text.replace(
    /\b(?:click(?:s|ed|ing)?|press(?:es|ed|ing)?|select(?:s|ed|ing)?|choos(?:e|es|ing)|pick(?:s|ed|ing)?)\s+[^.!?;,]*?\b(?:button|control|link)\b/giu, " ",
  )).join(" "));
}

function goalMatch(tokens: readonly string[], id: string): number {
  const words = goalTokens(id);
  const matches = words.filter((word) => tokens.includes(word)).length;
  return matches ? matches + matches / (words.length + 1) : 0;
}

function goalTarget<T extends { target: string }>(choices: readonly T[], tokens: readonly string[], target?: string): T | undefined {
  if (target !== undefined) {
    const exact = choices.find((item) => item.target === target);
    if (exact) return exact;
  }
  let selected: T | undefined;
  let best = 0;
  for (const item of choices) {
    const score = goalMatch(tokens, item.target);
    if (score > best) { selected = item; best = score; }
  }
  return selected;
}

function goalDirectedTarget<T extends { target: string; destinationScreenId?: string | undefined }>(
  choices: readonly T[], tokens: readonly string[], target?: string,
): T | undefined {
  const matching = goalTarget(choices, tokens, target);
  if (!matching) return undefined;
  const exact = matching.target === target;
  const score = goalMatch(tokens, matching.target);
  if (choices.some((item) => item.destinationScreenId !== matching.destinationScreenId &&
    (exact ? item.target === target : goalMatch(tokens, item.target) === score))) return undefined;
  return matching;
}

export function prototypeGoalPath(story: Story, manifest: DemoManifest | undefined): {
  interactions: DemoManifest["interactions"]; problem?: string;
} {
  if (!manifest) return { interactions: [], problem: "The Prototype goal needs a playable stage manifest." };
  const path: DemoManifest["interactions"][number][] = [];
  let position = manifest.initialScreenId;
  let navigated = false;
  for (const [index, cue] of story.cues.entries()) {
    const kinds = new Set<PlannedAction["kind"]>();
    const texts = [cue.narration, ...cue.actions.map((action) => action.summary)];
    const text = texts.join(" ");
    const tokens = goalTokens(text);
    const destinationTokens = goalDestinationTokens(texts);
    const directed = goalNavigation(text);
    for (const action of cue.actions) {
      const intent = action.prototypeInteraction ? undefined : goalIntent(action.summary);
      if (intent) kinds.add(intent);
      else if (action.kind !== "hold") kinds.add(action.kind);
    }
    const cueIntent = goalIntent(cue.narration);
    if (cueIntent && !cue.actions.some((action) => action.prototypeInteraction)) kinds.add(cueIntent);
    if (cue.prototypeScreenId && cue.prototypeScreenId !== position) {
      const transitions = manifest.interactions.filter((item) =>
        item.screenId === position && item.destinationScreenId === cue.prototypeScreenId);
      if (!transitions.length) {
        return { interactions: path, problem: `Cue ${index + 1} needs a reachable transition to screen "${cue.prototypeScreenId}".` };
      }
      path.push(goalTarget(transitions, tokens) ?? transitions[0]!);
      navigated = true;
      position = cue.prototypeScreenId;
    }
    for (const kind of kinds) {
      if (kind === "hold") continue;
      const available = (interaction: DemoManifest["interactions"][number]) => interaction.kind === kind &&
        (kind !== "type" || interaction.input?.type === "string") &&
        (kind !== "select" || Boolean(interaction.input));
      let candidates = manifest.interactions.filter((interaction) => interaction.screenId === position && available(interaction));
      const actions = cue.actions.filter((action) => action.kind === kind);
      const mappings = actions.filter((action) => action.prototypeInteraction);
      if (!candidates.length && !navigated && !cue.prototypeScreenId && kind !== "click" && !mappings.length) {
        const queue = [{ screen: position, route: [] as DemoManifest["interactions"][number][] }];
        const seen = new Set([position]);
        for (let index = 0; index < queue.length; index++) {
          const current = queue[index]!;
          for (const item of manifest.interactions.filter((item) => item.screenId === current.screen)) {
            if (!item.destinationScreenId || seen.has(item.destinationScreenId)) continue;
            seen.add(item.destinationScreenId);
            const route = [...current.route, item];
            if (manifest.interactions.some((next) => next.screenId === item.destinationScreenId && available(next))) {
              path.push(...route);
              position = item.destinationScreenId;
              candidates = manifest.interactions.filter((next) => next.screenId === position && available(next));
              navigated = true;
              break;
            }
            queue.push({ screen: item.destinationScreenId, route });
          }
          if (candidates.length) break;
        }
      }
      const explicit = mappings.flatMap((action) =>
        candidates.filter((item) => item.interactionId === action.prototypeInteraction?.interactionId &&
          (action.target === undefined || item.target === action.target)))[0];
      if (mappings.length && !explicit) {
        return { interactions: path, problem: kind === "click" && directed
          ? `Cue ${index + 1} needs a reachable transition.`
          : `Cue ${index + 1} needs a reachable ${kind} interaction on the selected Story path.` };
      }
      let destination: string | undefined;
      let selected = explicit;
      if (!selected) {
        const target = actions.find((action) => action.target !== undefined)?.target;
        if (kind === "click" && directed) {
          const transitions = candidates.filter((item) => item.destinationScreenId && item.destinationScreenId !== position);
          let destinations: string[] = [];
          let best = 0;
          for (const screen of manifest.screens) {
            if (screen.screenId === position) continue;
            const words = goalTokens(screen.screenId);
            if (!words.length || !words.every((word) => destinationTokens.includes(word))) continue;
            const score = goalMatch(destinationTokens, screen.screenId);
            if (score > best) { destinations = [screen.screenId]; best = score; }
            else if (score && score === best) destinations.push(screen.screenId);
          }
          if (destinations.length === 1) destination = destinations[0];
          if (destination) {
            const choices = transitions.filter((item) => item.destinationScreenId === destination);
            selected = goalTarget(choices, tokens, target) ?? choices[0];
          } else if (destinations.length > 1) {
            const choices = transitions.filter((item) => item.destinationScreenId && destinations.includes(item.destinationScreenId));
            selected = goalDirectedTarget(choices, tokens, target);
          } else {
            selected = goalDirectedTarget(transitions, tokens, target);
            if (!selected && !destinationTokens.length && transitions.length === 1 && target === undefined) {
              selected = transitions[0];
            }
          }
        } else {
          selected = goalTarget(candidates, tokens, target) ?? candidates[0];
        }
      }
      if (!selected) {
        return { interactions: path, problem: kind === "click" && directed
          ? `Cue ${index + 1} needs a reachable transition${destination ? ` to screen "${destination}"` : ""}.`
          : `Cue ${index + 1} needs a reachable ${kind} interaction on the selected Story path.` };
      }
      path.push(selected);
      if (selected.destinationScreenId) { position = selected.destinationScreenId; navigated = true; }
    }
  }
  return { interactions: path };
}

export function demoActionDestination(cue: Cue, action: PlannedAction, manifest: DemoManifest): string | undefined {
  if (action.kind === "hold") return cue.prototypeScreenId;
  return demoActionMapping(cue, action, manifest)?.destinationScreenId ?? cue.prototypeScreenId;
}

export function demoActionReview(story: Story, manifest: DemoManifest): Array<{
  cueId: string; narration: string; screen: string; actionId?: string; kind?: PlannedAction["kind"];
  target?: string; input?: PrototypeInteractionInput; destination?: string; unmapped?: boolean;
}> {
  return story.cues.flatMap<ReturnType<typeof demoActionReview>[number]>((cue) => {
    const screen = cue.prototypeScreenId ?? "Unmapped";
    if (!cue.actions.length) return [{ cueId: cue.id, narration: cue.narration, screen, destination: cue.prototypeScreenId ?? "Unmapped" }];
    return cue.actions.map((action) => {
      const mapping = demoActionMapping(cue, action, manifest);
      return {
        cueId: cue.id, narration: cue.narration, screen, actionId: action.id, kind: action.kind,
        ...(action.target !== undefined ? { target: action.target } : {}),
        ...(action.prototypeInteraction?.input !== undefined ? { input: action.prototypeInteraction.input } : {}),
        ...(action.kind === "hold" ? { destination: cue.prototypeScreenId ?? "Unmapped" } :
          mapping ? { destination: mapping.destinationScreenId ?? cue.prototypeScreenId ?? "Unmapped" } : { unmapped: true }),
      };
    });
  });
}

export function normalizeDemoProposal(before: Story, after: Story, manifest: DemoManifest, rewrite = false, preserveMappings = true): Story {
  const saved = new Map(before.cues.map((cue) => [cue.id, cue]));
  for (const cue of before.cues) {
    if (!after.cues.some((item) => item.id === cue.id)) throw new Error(`Cue "${cue.id}" is missing from the proposal.`);
    for (const action of cue.actions) {
      if (!after.cues.some((item) => item.actions.some((candidate) => candidate.id === action.id))) {
        throw new Error(`Action "${action.id}" from cue "${cue.id}" is missing from the proposal.`);
      }
    }
    if (before.cues.length && after.cues.map((cue) => cue.id).filter((id) => saved.has(id)).join("\0") !==
        before.cues.map((cue) => cue.id).join("\0")) {
      throw new Error("The proposal changed the order of existing cues.");
    }
  }
  const cues = after.cues.map((cue) => {
    const previous = saved.get(cue.id);
    if (!previous) return cue;
    const actions = new Map(previous.actions.map((action) => [action.id, action]));
    return {
      ...cue, ...(!rewrite ? { narration: previous.narration } : {}),
      ...(previous.prototypeScreenId && !cue.prototypeScreenId ? { prototypeScreenId: previous.prototypeScreenId } : {}),
      actions: cue.actions.map((action) => {
        const old = actions.get(action.id);
        if (!preserveMappings || !old || action.kind === "hold" || action.target !== undefined || action.prototypeInteraction !== undefined) return action;
        return {
          ...action, ...(old.target !== undefined ? { target: old.target } : {}),
          ...(old.prototypeInteraction ? { prototypeInteraction: structuredClone(old.prototypeInteraction) } : {}),
        };
      }),
    };
  });
  let expectedScreen = manifest.initialScreenId;
  for (const cue of cues) {
    if (cue.componentRef) throw new Error(`Cue "${cue.id}" cannot use a Pack component in a Prototype demo.`);
    if (cue.prototypeScreenId !== undefined && !manifest.screens.some((screen) => screen.screenId === cue.prototypeScreenId)) {
      throw new Error(`Cue "${cue.id}" names unsupported screen "${cue.prototypeScreenId}".`);
    }
    if (cue.prototypeScreenId !== undefined && cue.prototypeScreenId !== expectedScreen) {
      throw new Error(`Cue "${cue.id}" must start on screen "${expectedScreen}".`);
    }
    for (const [index, action] of cue.actions.entries()) {
      if (action.kind === "hold") {
        if (action.target !== undefined || action.prototypeInteraction) throw new Error(`Hold "${action.id}" in cue "${cue.id}" cannot have a target.`);
        continue;
      }
      if (action.target === undefined && !action.prototypeInteraction) continue;
      const mapping = demoActionMapping(cue, action, manifest);
      if (!mapping) throw new Error(`Action "${action.id}" in cue "${cue.id}" names an unsupported target or interaction.`);
      if (!demoInputValid(action.prototypeInteraction?.input, mapping.input)) {
        throw new Error(`Action "${action.id}" in cue "${cue.id}" has invalid or missing input.`);
      }
      if (mapping.destinationScreenId && mapping.destinationScreenId !== cue.prototypeScreenId) {
        if (index !== cue.actions.length - 1) throw new Error(`Action "${action.id}" in cue "${cue.id}" changes screen and must end the cue.`);
        expectedScreen = mapping.destinationScreenId;
      }
    }
  }
  return { cues };
}
