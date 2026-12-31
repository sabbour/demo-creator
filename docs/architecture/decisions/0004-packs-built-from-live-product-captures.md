# ADR 0004: Build product packs from live product captures

**Status:** Proposed.

The author confirmed the standalone LLM-powered creator and existing-browser
reuse direction on `2026-11-06T13:47:03.227-08:00`. The detailed contract below
remains Proposed. This record does not approve private Azure browsing, actual native
execution, or all downstream production contracts; implementation and runtime
acceptance remain Planned.

**Accepted amendment:** [ADR 0017](./0017-isolated-pack-preview-helper.md)
replaces this record's declarative-only bundle and preview approach with
generated React/TSX executed in an isolated interactive gallery. The wider
scope of this record remains Proposed; implementation and native acceptance
remain Planned.

## Context

Every Demo Creator surface must be a faithful, full-screen recreation of a real
Microsoft product, down to typography, spacing, and real icons. The products
change often. Surfaces must also be interactive: the cursor clicks real
targets, dropdowns open, and fixtures supply values.

Decision drivers:

- Fidelity that tests can measure against the real product.
- Interactive, fixture-driven surfaces, not static pictures.
- Reuse across demos and editions.
- A way to detect when the real product changes.
- Purposeful, versioned References and explicit permission to adapt existing
  source/assets without copying a source demo's facts into reusable defaults.

## Options considered

1. **Hand-build screens from screenshots.** A developer recreates each screen
   by eye. This needs no tooling, but fidelity depends on the developer, small
   differences in size and weight are common, icons are often substitutes, and
   each demo repeats the work.
2. **Screenshots or video with hotspots.** Use captured images as the screen
   and overlay clickable areas. This looks exact for the captured state, but
   can't show new fixture values, dropdowns, or states that weren't captured,
   and blurs when zoomed.
3. **Design kits.** Build screens from published design kits, such as Fluent UI
   kits in Figma. Kits give correct primitives, but often differ from the
   shipped product, lack product-specific icons and layouts, and still need a
   person to compose each screen.
4. **Packs built from live captures.** Capture live pages (DOM, computed
   styles, icons, and screenshots), harvest tokens and icons, have an LLM
   generate components from the captures using app-supported libraries and
   Pack primitives, and grade
   the result with deterministic fidelity tests. A drift watch re-captures pages
   on a schedule. This needs a capture browser, a builder, and test
   infrastructure, and a person still reviews each component. Selected
   permitted existing surface code/assets can seed a candidate, but do not
   replace current product evidence or acceptance.

For Component Pack acceptance, a screenshot-only check would reduce capture
work but lose the reviewed structure and style evidence. Keep all six checks.
Save the three representations together and verify that they describe the
same observation.

## Decision

Choose option 4. Each product pack contains shell components and primitives,
harvested design tokens, real harvested icons, a fixture schema with stable
targets, reference captures at 100% and 125%, fidelity tests, and a license
file. A component enters a pack only after it passes fidelity tests and the
author accepts its exact hash. Components also declare typed controls,
state/fixture schemas, transition preconditions/results, and runtime/render
compatibility so a saved edition can drive them without injected selectors.
Details are in the
[product packs specification](../../specs/product-packs.md), and captures come
from the [live capture browser](../../specs/live-capture-browser.md).

Pack Creator (called Pack Builder in the roadmap) is a standalone workflow
under that specification. It explicitly selects suitable Pack-owned
References or permitted source, records hashes/provenance/rights and
reviewed model supply, maps surfaces/actions, generates a candidate, validates
isolated states and fidelity, and presents author review. Unknown or unsupported
reference representations are not evidence of content understanding.
Accepted versions enter the shared local library through the
[Pack format and compatibility contract](../../specs/product-pack-format.md).
An edition selects an exact accepted version; updates create another reviewed
version rather than mutating existing published demos.

Use the existing Copilot orchestration with a Pack-specific, schema-constrained
request and bounded main-owned tools. The model adapts its plan to the author's
selected product, surfaces, tasks, and reviewed evidence; Azure portal is the
first author-run test, not a canned generator. Main validates structured output,
binds actual evidence receipts, and derives package hashes. A model response
cannot grant Send, browser, or library acceptance permission.

The minimum proposed v1 bundle in
[PACKFMT-11/12](../../specs/product-pack-format.md#structured-creation-and-minimum-v1-bundle-proposed)
proposes editable generated React/TSX components, typed fixtures/local
controls, tokens, layouts, and packaged original assets. The proposed
ADR 0017 approach runs the selected hash-bound build in an isolated gallery;
intake does not execute it and preview does not install dependencies.
Generated code is untrusted and the isolated boundary must pass native
acceptance before the production gate changes. Keep drafts outside immutable
accepted library versions and retain source, provenance, validation findings,
and hash-bound review.

Live capture retains ADR 0005's app-owned profile and explicit approval.
Manual personal-browser profile copies in the reference work are not a product
capture default. Pack Creator uses the browser controller/host under
development, with its acknowledged takeover/return and current task/owner
checks, not another browser or a fixture presented as live capture. A bounded
extension is needed for standalone workspace ownership and permitted real-page
navigation, cross-origin observation, and capture. ADR 0014's synthetic,
screenshot-only fixture does not authorize that extension or prove native
Return, persistent sign-in, or Azure evidence extraction. Missing browser
readiness or live-site approval blocks actual execution and affected evidence,
not unrelated schema/workspace/orchestration implementation.
Pack-owned evidence remains separate from project References;
the [production reference workflow](../../specs/demo-authoring-pipeline.md#references-in-demo-production-proposed)
owns purposeful selection, traceability, refresh and invalidation.

### Component Pack acceptance amendment — Proposed

Keep schema, build, controls, evidence, fidelity, and isolation as separate
checks. Main binds each reviewed screenshot, DOM, and styles group to one
observation and one product build identity. The
[Pack format](../../specs/product-pack-format.md#component-pack-format-3-evidence--proposed)
stores sanitized metadata. The capture payloads stay local. Use the
[product build identity rule](../../specs/product-packs.md#product-build-identity--proposed)
for a site ID or a session fingerprint. Requiring identical file lists would
reject pages that load scripts on demand. Instead, freeze the reviewed groups
the candidate uses. Include each group's actual document, script, and
stylesheet hashes. Reject conflicting bytes for a shared URL and missing
required responses. This identifies the observed selection, not files the
browser never loaded.

Keep earlier attempts in the local draft so recovery does not require the
author to delete evidence. Use the recorded target and state to find a
replacement. Require its own review and comparison. A new capture
invalidates the frozen fingerprint and its bound results. Do not treat a page
hash as a release ID.

Wire the native runner from `app.ts` through `PackCreatorWorkspaceService`.
Use the worker and renderer boundary in [ADR 0017](./0017-isolated-pack-preview-helper.md).
Bind the actual worker result, preview readiness, and confirmed cleanup to
the build hash. A non-isolated result does not pass.

Use one [acceptance workflow](../../specs/product-packs.md#component-pack-acceptance-workflow--proposed)
for the Pack screen and Autopilot. Main validates and saves the candidate
before running the consumer smoke test on the buildable saved kit under
[ADR 0046](./0046-verify-component-pack-usability-before-completion.md).
Evidence and isolation findings block acceptance, not the smoke test.
Main checks the current binding and saved package hash again before the
library write. Require all six checks and a passing smoke result for that
exact saved package. The author controls acceptance through the Pack screen
or through their Autopilot choice.

## Consequences

- Fidelity is measured, not judged, and a pack shows when the real product
  changes.
- Packs are reusable, so later demos cost less.
- The approach depends on the
  [app-owned capture browser](./0005-app-owned-capture-browser-profile.md) and
  on access to the live products.
- Generated components can still be wrong in ways tests don't measure, so
  author review stays necessary.
- A source revision or product change makes dependent fidelity evidence
  stale; acceptance is hash-bound and must be refreshed for a new version.
- The proposed amendment keeps capture payloads available for local review
  and excludes them from distribution. It requires a new capture when the
  saved evidence cannot establish a complete, reviewed group.
- Scenario narration, names, metrics and outcomes stay edition-owned. Pack
  test fixtures are labelled test data, not inferred product facts.
- Pipeline owns Pack creation; Experience contributes the standalone workspace.
  Integrations contributes only the concrete existing-browser boundary gap.
  The shared Pack/schema/local-control/Send/library contract comes first.
  Later Demo locks, recipes, published runtime, and dual-mode Demo Preview are
  not prerequisites for unrelated standalone Pack code. Their approvals remain
  separate, and offline checks do not prove native/model/private Azure use.
- Recreating Microsoft product UI is limited to internal and field demos, and
  third-party UI follows its owners' terms. Each pack states its terms in a
  license file.

## Related decisions

- [ADR 0003: Treat deterministic gates as authoritative](./0003-deterministic-gates-are-authoritative.md)
- [ADR 0005: Capture live references with an app-owned browser profile](./0005-app-owned-capture-browser-profile.md)
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
- [ADR 0017: Show an isolated interactive Pack gallery](./0017-isolated-pack-preview-helper.md)
- [ADR 0046: Verify Component Pack usability before completion](./0046-verify-component-pack-usability-before-completion.md)
