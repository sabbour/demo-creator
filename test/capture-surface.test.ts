import assert from "node:assert/strict";
import test from "node:test";
import { resolveCaptureSurface, resolveCaptureTarget } from "../src/main/capture-surface.js";
import type { PackWorkspaceSnapshotV1 } from "../src/shared/pack-creator.js";

test("pack_capture_evidence maps a component or page-pattern ID to its surface and lists valid IDs otherwise", () => {
  const snapshot = {
    brief: { surfaces: [{ surfaceId: "surface-shell" }, { surfaceId: "surface-home" }] },
    candidate: {
      output: {
        components: [
          { componentId: "portal-search", targets: ["surface-shell"] },
          { componentId: "home-tiles", targets: ["surface-home"] },
        ],
        files: [{
          path: "design/patterns.json",
          content: JSON.stringify({ schemaVersion: 1, patterns: [
            { patternId: "portal-home", evidence: [], componentIds: ["home-tiles"] },
            { patternId: "resource-list", evidence: [{ evidenceId: "evidence-1" }], componentIds: [] },
          ] }),
        }],
      },
    },
    selectedEvidence: [{ evidenceId: "evidence-1", provenance: { captureContext: { surfaceId: "surface-shell" } } }],
    coveragePlan: { schemaVersion: 1, pages: { "list-browse": { status: "planned", patternIds: ["service-list"] } }, components: [] },
  } as unknown as PackWorkspaceSnapshotV1;

  assert.equal(resolveCaptureSurface(snapshot, "surface-home"), "surface-home");
  assert.equal(resolveCaptureSurface(snapshot, "portal-search"), "surface-shell");
  assert.equal(resolveCaptureSurface(snapshot, "portal-home"), "surface-home", "a pattern maps through its components");
  assert.equal(resolveCaptureSurface(snapshot, "resource-list"), "surface-shell", "a pattern maps through its evidence");
  assert.throws(() => resolveCaptureSurface(snapshot, "service-list"),
    (error: Error) =>
      /"service-list" has no linked surface\. Surfaces: surface-shell, surface-home\./u.test(error.message) &&
      /pass one listed surface ID as surfaceId and this ID as targetId/u.test(error.message));
  assert.throws(() => resolveCaptureSurface(snapshot, "unknown"), (error: Error) =>
    /is not a surface, component, or page pattern/u.test(error.message) &&
    /Components with a surface: portal-search, home-tiles/u.test(error.message) &&
    /Page patterns: portal-home, resource-list, service-list/u.test(error.message));
});

test("an explicit listed surface can capture an unlinked planned target but not an unknown or differently linked target", () => {
  const snapshot = {
    brief: { surfaces: [{ surfaceId: "first" }, { surfaceId: "second" }] },
    candidate: { output: { components: [{ componentId: "linked", targets: ["second"] }], files: [] } },
    coveragePlan: { pages: { list: { status: "planned", patternIds: ["planned-page"] } },
      components: [{ componentId: "planned-component" }] },
  } as unknown as PackWorkspaceSnapshotV1;
  assert.equal(resolveCaptureTarget(snapshot, "first", "planned-page"), "first");
  assert.equal(resolveCaptureTarget(snapshot, "first", "planned-component"), "first");
  assert.equal(resolveCaptureTarget(snapshot, "second", "linked"), "second");
  assert.throws(() => resolveCaptureTarget(snapshot, "first", "linked"), /linked to "second"/u);
  assert.throws(() => resolveCaptureTarget(snapshot, "first", "unknown"), /not a component or page pattern/u);
  assert.throws(() => resolveCaptureTarget(snapshot, "unknown", "planned-page"), /Use one listed surface ID/u);
});
