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

type GoalStep = { kind: PlannedAction["kind"]; actionId?: string; navigation: boolean };
type Interaction = DemoManifest["interactions"][number];

export function prototypeGoalReviewInput(interaction: Interaction, reviewInput?: PrototypeInteractionInput): PrototypeInteractionInput | undefined {
  return reviewInput ?? interaction.input?.enum?.[0] ??
    (interaction.input?.type === "string" ? "Prototype review" :
      interaction.input?.type === "number" ? 1 : interaction.input?.type === "boolean" ? true : undefined);
}

export function prototypeGoalRequirements(story: Story) {
  return story.cues.map((cue, index) => {
    const steps: GoalStep[] = [];
    for (const action of cue.actions) {
      const kind = action.prototypeInteraction ? action.kind : goalIntent(action.summary) ?? action.kind;
      if (kind !== "hold") steps.push({ kind, actionId: action.id,
        navigation: kind === "click" && !action.prototypeInteraction && goalNavigation(action.summary) });
    }
    const intent = goalIntent(cue.narration);
    if (intent && !steps.some((step) => step.kind === intent) && !cue.actions.some((action) => action.prototypeInteraction)) {
      steps.push({ kind: intent, navigation: intent === "click" && goalNavigation(cue.narration) });
    }
    const last = steps.at(-1);
    if (last?.kind === "click" && goalNavigation(cue.narration) &&
        !cue.actions.find((action) => action.id === last.actionId)?.prototypeInteraction) last.navigation = true;
    return { cue: index + 1, cueId: cue.id, steps };
  });
}

function namedDestinations(manifest: DemoManifest, position: string, tokens: string[]): string[] {
  let destinations: string[] = [];
  let best = 0;
  for (const { screenId } of manifest.screens) {
    if (screenId === position) continue;
    const words = goalTokens(screenId);
    if (!words.length || !words.every((word) => tokens.includes(word))) continue;
    const score = goalMatch(tokens, screenId);
    if (score > best) { destinations = [screenId]; best = score; }
    else if (score === best) destinations.push(screenId);
  }
  return destinations;
}

type GoalTie = { cue: number; choices: Set<string>; destination: string };
type GoalRoute = { screen: string; navigated: boolean; interactions: Interaction[];
  reviewInputs: (PrototypeInteractionInput | undefined)[]; ties: GoalTie[]; ambiguous?: number };

// When equal choices rejoin, both can finish every suffix that the preferred route can finish.
function mergeRoutes(preferred: GoalRoute, other: GoalRoute): GoalRoute {
  for (const tie of preferred.ties) {
    if (other.ties.some((peer) => peer.choices === tie.choices && peer.destination !== tie.destination)) {
      return { ...preferred, ambiguous: Math.min(preferred.ambiguous ?? tie.cue, tie.cue) };
    }
  }
  return preferred;
}

function initialRoutes(route: GoalRoute, outgoing: Map<string, Interaction[]>): GoalRoute[] {
  const queue = [route];
  const seen = new Set([route.screen]);
  for (const current of queue) {
    for (const item of outgoing.get(current.screen) ?? []) {
      if (!item.destinationScreenId || seen.has(item.destinationScreenId)) continue;
      seen.add(item.destinationScreenId);
      queue.push({ ...current, screen: item.destinationScreenId, navigated: true, interactions: [...current.interactions, item] });
    }
  }
  return queue;
}

export function prototypeGoalPath(story: Story, manifest: DemoManifest | undefined): {
  interactions: DemoManifest["interactions"]; reviewInputs?: GoalRoute["reviewInputs"]; problem?: string;
} {
  if (!manifest) return { interactions: [], problem: "The Prototype goal needs a playable stage manifest." };
  const outgoing = new Map<string, Interaction[]>();
  for (const item of manifest.interactions) {
    const controls = outgoing.get(item.screenId) ?? [];
    controls.push(item);
    outgoing.set(item.screenId, controls);
  }
  let routes: GoalRoute[] = [{ screen: manifest.initialScreenId, navigated: false, interactions: [], reviewInputs: [], ties: [] }];
  for (const { cue: number, steps } of prototypeGoalRequirements(story)) {
    const cue = story.cues[number - 1]!;
    const start = cue.prototypeScreenId;
    if (start) {
      const tokens = goalTokens([cue.narration, ...cue.actions.map((action) => action.summary)].join(" "));
      const previous = routes[0]!;
      routes = routes.flatMap((route) => {
        if (route.screen === start) return [route];
        const transition = outgoing.get(route.screen)?.filter((item) => item.destinationScreenId === start)
          .sort((a, b) => goalMatch(tokens, b.target) - goalMatch(tokens, a.target))[0];
        return transition ? [{ ...route, screen: start, navigated: true, interactions: [...route.interactions, transition] }] : [];
      });
      if (!routes.length) return { interactions: previous.interactions,
        ...(previous.reviewInputs.length ? { reviewInputs: previous.reviewInputs } : {}),
        problem: `Cue ${number} needs a reachable transition to screen "${start}".` };
    }
    for (const [index, step] of steps.entries()) {
      const { kind, navigation } = step;
      const action = cue.actions.find((item) => item.id === step.actionId);
      const mapping = action?.prototypeInteraction;
      const texts = [cue.narration, action?.summary ?? ""];
      const tokens = goalTokens(texts.join(" "));
      const destinationTokens = goalDestinationTokens(texts);
      const available = (item: Interaction) => item.kind === kind &&
        (kind !== "type" || item.input?.type === "string") && (kind !== "select" || Boolean(item.input)) &&
        (!item.destinationScreenId || item.destinationScreenId === item.screenId || index === steps.length - 1);
      const next = new Map<string, GoalRoute>();
      let problem: string | undefined;
      for (const route of routes) {
        const { screen } = route;
        const destinations = navigation && !mapping ? namedDestinations(manifest, screen, destinationTokens) : [];
        const destination = destinations.length === 1 ? destinations[0] : undefined;
        const implicit = !route.navigated && !start && kind !== "click" && !mapping &&
          !outgoing.get(screen)?.some(available);
        for (const current of implicit ? initialRoutes(route, outgoing) : [route]) {
          const controls = outgoing.get(current.screen) ?? [];
          const choices = controls.filter((item) => available(item) &&
            (action?.target === undefined || item.target === action.target) &&
            (!navigation || item.destinationScreenId && item.destinationScreenId !== current.screen) &&
            (!destinations.length || item.destinationScreenId && destinations.includes(item.destinationScreenId)) &&
            (!mapping || item.interactionId === mapping.interactionId));
          const ranked = choices.map((item) => ({ item, score: item.interactionId === action?.id
            ? Number.MAX_SAFE_INTEGER : goalMatch(tokens, item.target) }))
            .sort((a, b) => b.score - a.score);
          const destinationsByScore = new Map<number, Set<string>>();
          if (navigation) for (const { item, score } of ranked) {
            const group = destinationsByScore.get(score) ?? new Set<string>();
            group.add(item.destinationScreenId!);
            destinationsByScore.set(score, group);
          }
          for (const { item, score } of ranked) {
            if (navigation && !destination && !score && action?.target === undefined &&
                (destinationTokens.length || choices.length !== 1)) continue;
            if (!score && ranked[0]?.score && !destination) continue;
            const screen = item.destinationScreenId ?? current.screen;
            const navigated = current.navigated || Boolean(item.destinationScreenId);
            const group = destinationsByScore.get(score);
            const ties = group && group.size > 1
              ? [...current.ties, { cue: number, choices: group, destination: screen }] : current.ties;
            // Keep manifest references intact; inputs belong to path positions, not interaction IDs.
            const reviewInputs = mapping?.input === undefined ? current.reviewInputs : [...current.reviewInputs];
            if (mapping?.input !== undefined) reviewInputs[current.interactions.length] = mapping.input;
            const candidate = { ...current, screen, navigated, ties, interactions: [...current.interactions, item], reviewInputs };
            const key = `${screen}:${navigated}`;
            const preferred = next.get(key);
            next.set(key, preferred ? mergeRoutes(preferred, candidate) : candidate);
          }
        }
        problem ??= navigation
          ? `Cue ${number} needs a reachable transition${destination ? ` to screen "${destination}"` : ""} from screen "${screen}".`
          : `Cue ${number} needs a reachable ${kind} interaction on screen "${screen}".` +
            (kind === "type" ? " Add a writable field, a matching type control and a type interaction with string input." : "");
      }
      if (!next.size) return { interactions: routes[0]!.interactions,
        ...(routes[0]!.reviewInputs.length ? { reviewInputs: routes[0]!.reviewInputs } : {}), problem: problem! };
      routes = [...next.values()];
    }
  }
  const best = routes.reduce(mergeRoutes);
  if (best.ambiguous) return { interactions: [],
    problem: `Cue ${best.ambiguous} has multiple reachable destinations. Identify the intended transition.` };
  return { interactions: best.interactions, ...(best.reviewInputs.length ? { reviewInputs: best.reviewInputs } : {}) };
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
  const path = preserveMappings && !rewrite ? prototypeGoalPath(before, manifest) : undefined;
  const required = path && !path.problem ? path.interactions : [];
  let matched = 0;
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
      if (mapping === required[matched]) matched++;
      if (mapping.destinationScreenId && mapping.destinationScreenId !== cue.prototypeScreenId) {
        if (index !== cue.actions.length - 1) throw new Error(`Action "${action.id}" in cue "${cue.id}" changes screen and must end the cue.`);
        expectedScreen = mapping.destinationScreenId;
      }
    }
  }
  const missing = required[matched];
  if (missing) {
    throw new Error(`The proposal needs the ${missing.kind} interaction "${missing.interactionId}" on screen "${missing.screenId}" in Story order.`);
  }
  return { cues };
}
