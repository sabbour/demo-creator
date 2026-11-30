import { packCoveragePageTypes, packCoverageStates, type PackWorkspaceSnapshotV1 } from "../../shared/pack-creator.js";
import { componentPackCoverage } from "../../shared/pack-component-coverage.js";
import {
  packPatternsSchemaV1,
  type PackComponentV1,
  type PackDependencyPinV1,
  type PackPatternsV1,
} from "../../shared/packs.js";

export type ComponentPackEditorView =
  "overview" | "design" | "components" | "patterns" | "dependencies" | "coverage" | "sources";
export type ComponentPackPreviewSide = "original" | "rebuild";

export interface ComponentPackEditorState {
  view: ComponentPackEditorView;
  query: string;
  result: "all" | "matched" | "differences-found" | "evidence-missing";
  category: string;
  componentId: string;
  stateId: string;
  profileId: string;
  patternId: string;
  patternStateId: string;
  patternStepId: string;
  showRegions: boolean;
  showPixels: boolean;
  previewSide: ComponentPackPreviewSide;
  navigatorOpen: boolean;
  visibleLimit: number;
  scrollTop: number;
}

export interface ComponentPackDesignValue {
  role: string;
  value: string;
  evidenceId: string | null;
}

export interface ComponentPackPlannedComponent {
  componentId: string;
  states: Map<string, "capture" | "not-applicable" | "blocked">;
}

export interface ComponentPackEditorModel {
  snapshot: PackWorkspaceSnapshotV1;
  components: PackComponentV1[];
  /** Components in the coverage plan that the draft does not contain yet. */
  plannedComponents: ComponentPackPlannedComponent[];
  patterns: PackPatternsV1["patterns"];
  values: Record<string, ComponentPackDesignValue[]>;
  coverage: ReturnType<typeof componentPackCoverage>;
  componentResults: Map<string, NonNullable<PackWorkspaceSnapshotV1["fidelity"]>[number]>;
  patternResults: Map<string, NonNullable<PackWorkspaceSnapshotV1["patternFidelity"]>[number]>;
  evidenceById: Map<string, PackWorkspaceSnapshotV1["selectedEvidence"][number]>;
  sampleValue: boolean;
  dependencies: PackDependencyPinV1[];
}

export interface ComponentPackCoverageGroup {
  title: string;
  summary: string;
  missing: string[];
  complete: string[];
  prompt: string;
}

export function componentPackCoverageGroups(
  coverage: ReturnType<typeof componentPackCoverage>,
): ComponentPackCoverageGroup[] {
  const pagesComplete = coverage.pages.filter((item) => item.count >= item.target);
  const designComplete = coverage.design.filter((item) => item.count > 0);
  const statesComplete = coverage.componentStates.filter((item) => item.count >= item.total);
  const groupedPrefixes = [
    ...coverage.pages.map((item) => `${item.label}:`),
    ...coverage.design.map((item) => `${item.label}:`),
    ...coverage.componentStates.flatMap((item) => [`${item.label}:`, `${item.componentId}:`]),
  ];
  const otherChecks = [
    ...coverage.blockers.filter((gap) => !groupedPrefixes.some((prefix) => gap.startsWith(prefix))),
    ...coverage.fidelityMissing,
  ];
  return [
    {
      title: "Page types",
      summary: `${pagesComplete.length} of ${coverage.pages.length} page types have enough examples`,
      missing: coverage.pages.flatMap((item) => item.gap ? [item.gap] : []),
      complete: pagesComplete.map((item) => `${item.label}: complete`),
      prompt: "Recapture the missing page-type examples in Coverage. Ask me which page to use before capturing.",
    },
    {
      title: "Design values",
      summary: `${designComplete.length} of ${coverage.design.length} design value groups are complete`,
      missing: coverage.design.flatMap((item) => item.gap ? [item.gap] : []),
      complete: designComplete.map((item) => item.label),
      prompt: "Capture the missing design values and link each value to reviewed evidence.",
    },
    {
      title: "Component states",
      summary: `${statesComplete.length} of ${coverage.componentStates.length} components have all required states`,
      missing: coverage.componentStates.flatMap((item) => item.gap ? [item.gap] : []),
      complete: statesComplete.map((item) => `${item.label}: all states complete`),
      prompt: "Review or capture the missing component states in Coverage. Use the component display names.",
    },
    {
      title: "Comparison checks",
      summary: `${otherChecks.length ? `${otherChecks.length} checks need attention` : "All comparison checks are complete"}`,
      missing: otherChecks,
      complete: otherChecks.length ? [] : ["All saved cases have a current comparison."],
      prompt: "Review the missing comparison checks in Coverage and recapture only the required evidence.",
    },
  ];
}

const componentStateLabels: Record<string, string> = {
  default: "Default",
  hover: "Hover",
  "focus-visible": "Focus-visible",
  pressed: "Pressed",
  open: "Open",
  selected: "Selected",
  disabled: "Disabled",
  invalid: "Error",
  loading: "Loading",
  empty: "Empty",
};

export const componentPackStateLabels = componentStateLabels;

function parseJsonFile(snapshot: PackWorkspaceSnapshotV1, path: string): unknown {
  const content = snapshot.candidate?.output.files.find((file) => file.path === path)?.content;
  if (!content) return undefined;
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

export function createComponentPackEditorState(
  snapshot: PackWorkspaceSnapshotV1,
): ComponentPackEditorState {
  const component = snapshot.candidate?.output.components[0];
  const patterns = packPatternsSchemaV1.safeParse(parseJsonFile(snapshot, "design/patterns.json")).data?.patterns ?? [];
  const pattern = patterns.find((item) => item.type === "wizard") ?? patterns[0];
  return {
    view: "overview",
    query: "",
    result: "all",
    category: "all",
    componentId: component?.componentId ?? snapshot.coveragePlan?.components[0]?.componentId ?? "",
    stateId: component?.supportedStates.find((item) => item.stateId === "open")?.stateId
      ?? component?.supportedStates[0]?.stateId ?? "",
    profileId: snapshot.candidate?.output.compatibility.renderProfiles[0]?.profileId ?? "",
    patternId: pattern?.patternId ?? "",
    patternStateId: pattern?.evidence[0]?.stateId ?? "",
    patternStepId: pattern?.layouts[0]?.form?.steps[0]?.stepId ?? "",
    showRegions: true,
    showPixels: false,
    previewSide: "rebuild",
    navigatorOpen: false,
    visibleLimit: 60,
    scrollTop: 0,
  };
}

export function componentPackEditorModel(snapshot: PackWorkspaceSnapshotV1): ComponentPackEditorModel {
  const patterns = packPatternsSchemaV1.safeParse(parseJsonFile(snapshot, "design/patterns.json")).data?.patterns ?? [];
  const parsedValues = parseJsonFile(snapshot, "design/values.json") as {
    categories?: Record<string, ComponentPackDesignValue[]>;
  } | undefined;
  const componentResults = new Map(
    (snapshot.fidelity ?? []).map((result) => [
      `${result.componentId}\0${result.profileId}\0${result.stateId}`,
      result,
    ]),
  );
  const patternResults = new Map(
    (snapshot.patternFidelity ?? []).map((result) => [
      `${result.patternId}\0${result.profileId}\0${result.stateId}\0${result.evidenceId}`,
      result,
    ]),
  );
  const components = snapshot.candidate?.output.components ?? [];
  const savedIds = new Set(components.map((component) => component.componentId));
  return {
    snapshot,
    components,
    plannedComponents: (snapshot.coveragePlan?.components ?? [])
      .filter((item) => !savedIds.has(item.componentId))
      .map((item) => ({
        componentId: item.componentId,
        states: new Map(Object.entries(item.states).flatMap(([state, entry]) =>
          entry ? [[state, entry.status] as const] : [])),
      })),
    patterns,
    values: parsedValues?.categories ?? {},
    coverage: componentPackCoverage(snapshot),
    componentResults,
    patternResults,
    evidenceById: new Map(snapshot.selectedEvidence.map((item) => [item.evidenceId, item])),
    sampleValue: JSON.stringify(parsedValues ?? snapshot.candidate?.output ?? "").includes("valueReplaced"),
    dependencies: snapshot.candidate?.output.dependencies ?? [],
  };
}

export function componentResultStatus(
  model: ComponentPackEditorModel,
  componentId: string,
): "matched" | "differences-found" | "evidence-missing" {
  const results = [...model.componentResults.values()].filter((item) => item.componentId === componentId);
  if (results.some((item) => item.status === "differences-found")) return "differences-found";
  if (!results.length || results.some((item) => item.status === "evidence-missing")) return "evidence-missing";
  return "matched";
}

export function patternResultStatus(
  model: ComponentPackEditorModel,
  patternId: string,
): "matched" | "differences-found" | "evidence-missing" {
  const results = [...model.patternResults.values()].filter((item) => item.patternId === patternId);
  if (results.some((item) => item.status === "differences-found")) return "differences-found";
  if (!results.length || results.some((item) => item.status === "evidence-missing")) return "evidence-missing";
  return "matched";
}

export function resultLabel(status: ReturnType<typeof componentResultStatus>): string {
  return status === "matched" ? "Matched"
    : status === "differences-found" ? "Differences found"
      : "Evidence missing";
}

export function componentCategory(component: PackComponentV1): string {
  const tags = component.controls.flatMap((control) => control.semanticTags);
  return tags.find((tag) => ["inputs", "navigation", "data-display", "feedback"].includes(tag)) ?? "components";
}

export function pageTypeLabel(type: string): string {
  return packCoveragePageTypes[type as keyof typeof packCoveragePageTypes] ?? type;
}

export function fullComponentStates(): readonly string[] {
  return packCoverageStates;
}
