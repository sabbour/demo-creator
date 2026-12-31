import type { PackWorkspaceSnapshotV1 } from "../shared/pack-creator.js";

/**
 * Maps the ID that the agent gives `pack_capture_evidence` to a surface of the Pack. The ID can be
 * a surface ID, a component ID (through the component's targets), or a page-pattern ID (through
 * the surfaces of its earlier evidence, then the targets of its components). An ID that maps to no
 * surface fails with the valid IDs of each kind.
 */
export function resolveCaptureSurface(snapshot: PackWorkspaceSnapshotV1, id: string): string {
  const surfaces = snapshot.brief.surfaces.map((surface) => surface.surfaceId);
  if (surfaces.includes(id)) return id;
  const components = snapshot.candidate?.output.components ?? [];
  const firstSurface = (ids: readonly string[]) => ids.find((item) => surfaces.includes(item));
  const componentSurface = (componentId: string) =>
    firstSurface(components.find((component) => component.componentId === componentId)?.targets ?? []);

  const component = components.find((item) => item.componentId === id);
  const fromComponent = component ? firstSurface(component.targets) : undefined;
  if (fromComponent) return fromComponent;

  const patterns = readPatterns(snapshot);
  const pattern = patterns.find((item) => item.patternId === id);
  if (pattern) {
    const evidenceSurfaces = pattern.evidenceIds.map((evidenceId) => {
      const provenance = snapshot.selectedEvidence.find((receipt) => receipt.evidenceId === evidenceId)?.provenance;
      return provenance && provenance.kind !== "accepted-pack" ? provenance.captureContext?.surfaceId ?? "" : "";
    });
    const fromPattern = firstSurface(evidenceSurfaces) ??
      pattern.componentIds.map(componentSurface).find((surfaceId) => surfaceId !== undefined);
    if (fromPattern) return fromPattern;
  }

  const plannedPatterns = Object.values(snapshot.coveragePlan?.pages ?? {})
    .flatMap((page) => page?.status === "planned" ? page.patternIds : []);
  const plannedComponents = snapshot.coveragePlan?.components.map((item) => item.componentId) ?? [];
  const known = Boolean(component || pattern) || plannedPatterns.includes(id) || plannedComponents.includes(id);
  // A planned ID with no linked surface still maps when the Pack has one surface.
  if (known && surfaces.length === 1) return surfaces[0]!;

  const list = (ids: readonly string[]) => [...new Set(ids)].slice(0, 12).join(", ") || "none";
  throw new Error(
    `"${id}" ${known ? "has no linked surface" : "is not a surface, component, or page pattern of this Pack"}. ` +
    `Surfaces: ${list(surfaces)}. ` +
    `Components with a surface: ${list(components.filter((item) => firstSurface(item.targets)).map((item) => item.componentId))}. ` +
    `Page patterns: ${list([...patterns.map((item) => item.patternId), ...plannedPatterns])}. ` +
    "For an unlinked or planned component or page pattern, pass one listed surface ID as surfaceId and this ID as targetId.",
  );
}

export function resolveCaptureTarget(snapshot: PackWorkspaceSnapshotV1, surfaceId: string, targetId: string): string {
  const surfaces = snapshot.brief.surfaces.map((surface) => surface.surfaceId);
  if (!surfaces.includes(surfaceId)) throw new Error(
    `"${surfaceId}" is not a surface of this Pack. Use one listed surface ID as surfaceId: ${surfaces.join(", ") || "none"}.`,
  );
  if (targetId === surfaceId) return surfaceId;
  const known = snapshot.candidate?.output.components.some((item) => item.componentId === targetId) ||
    readPatterns(snapshot).some((item) => item.patternId === targetId) ||
    snapshot.coveragePlan?.components.some((item) => item.componentId === targetId) ||
    Object.values(snapshot.coveragePlan?.pages ?? {}).some((page) =>
      page?.status === "planned" && page.patternIds.includes(targetId));
  if (!known) {
    throw new Error(`"${targetId}" is not a component or page pattern of this Pack. Use a listed target ID or omit targetId.`);
  }
  let linked: string | undefined;
  try { linked = resolveCaptureSurface(snapshot, targetId); } catch { /* An unlinked planned target is valid below. */ }
  if (linked && linked !== surfaceId) {
    throw new Error(`The capture target "${targetId}" is linked to "${linked}", not "${surfaceId}".`);
  }
  return surfaceId;
}

function readPatterns(snapshot: PackWorkspaceSnapshotV1) {
  const file = snapshot.candidate?.output.files.find((item) => item.path === "design/patterns.json");
  if (!file) return [];
  try {
    const parsed = JSON.parse(file.content) as {
      patterns?: Array<{ patternId?: unknown; evidence?: Array<{ evidenceId?: unknown }>; componentIds?: unknown }>;
    };
    return (parsed.patterns ?? []).flatMap((item) => typeof item.patternId === "string" ? [{
      patternId: item.patternId,
      evidenceIds: (item.evidence ?? []).flatMap((example) =>
        typeof example.evidenceId === "string" ? [example.evidenceId] : []),
      componentIds: Array.isArray(item.componentIds)
        ? item.componentIds.filter((value): value is string => typeof value === "string")
        : [],
    }] : []);
  } catch {
    return [];
  }
}
