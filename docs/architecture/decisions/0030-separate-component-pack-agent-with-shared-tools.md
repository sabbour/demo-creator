# ADR 0030: Separate Component Pack agent with shared tools

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-25.

## Context

Pack intake, icon collection, and component authoring use the same `pack`
agent profile with different tasks and skills. Icons need original asset
bytes and stable inventory. Components need evidence of how an interface
looks and behaves, plus reusable code that reproduces it. Both use the
same Pack Chat, Canvas, browser approvals, and local build workflow. The
first live Component Pack target is the Azure portal.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep one agent profile with a mode switch. | Reuses the current profile and routing. The top-level instructions still cover jobs with different evidence, output, and tool needs. Mode-specific checks remain necessary in Main. |
| Use separate agent profiles with shared host tools. | Gives each job focused instructions, skills, and a tool list. Requires a profile handoff and routing tests without adding another Chat, browser, or build service. |
| Use per-site recipes. | A recipe can name known surfaces and states. Recipes break as sites change and require upkeep for every target. Use the Azure scope to test the shared agent, not to define its runtime. |

## Decision

Use a dedicated Component Pack profile. Keep shared intake and the existing
Icon Pack profile. Main selects the component profile from the verified Pack
type for authoring and candidate generation. The handoff stays in the same
Pack Chat and Canvas. The profiles share tools by contract, not by an
identical tool list. Add bounded, host-owned component capture and local
fidelity comparison. The
[Component Pack specification](../../specs/product-packs.md#component-pack-agent)
defines the instructions, skills, evidence record, and comparison rules.

**Fidelity limit.** Use one 1% differing-pixel limit for all Component Pack
comparison cases. Review the limit after the first Azure portal results.

**Browser boundary.** Keep the current Pack site approval and redirect rules.
Bind each capture to the active Pack, request, shared tab, and settled
document. Capture is read-only: Main runs fixed probes and allows only
non-mutating observation of states. The author handles sign-in and any
action outside that boundary. Do not capture credentials or private account
data. Review, redaction, and Send stay separate from site approval.

**Execution and storage boundary.** Keep browser access in Main. Build
through the offline Microsoft eXecution Containers (MXC) workspace. Compare
against the isolated Pack preview. Deny network and credential access for
both the offline worker and the preview. Do not execute source site code
in preview. Main validates the generated files and saves the versioned
Pack. The agent cannot write to the library directly.

## Consequences

- Component authoring gets a clear quality bar without changing how authors
  start, edit, or reopen a Pack. Icon collection keeps its acquisition flow.
- Main must test that each profile exposes only its tool list and that
  handoff preserves the Pack owner, approval, and current task state.
- Scoped probes and local comparison add work to the Component Pack build.
  Bound capture size and comparison passes. Missing states, inaccessible
  assets, and fidelity differences stay visible in the Canvas.
- The stored design record and exact version pins let demos reuse the
  components without contacting the original site. Fidelity results do not
  replace build and safety checks or add a manual Pack approval.

<a id="proposed-amendment-page-and-form-layout-capture"></a>

## Amendment: Page and form layout capture

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-26.

A component snapshot does not show how sibling regions and controls fit
together. Extend the Component Pack snapshot tool with a read-only layout
mode rather than exposing a full-page tree or adding a separate browser
tool. Main runs fixed, bounded probes on one selected page or overlay at a
time. Return region roles, order, geometry, component locations, and scroll
and sticky behavior. Reuse the existing Pack, request, tab, and settled
document bindings, site approval, and review and Send rules. The mode makes
no changes to the live page. It applies the same form value replacement rules
as component capture.

Keep pattern records and fidelity checks in the existing versioned Pack and
offline preview flow. The
[Page and form patterns specification](../../specs/product-packs.md#pack-52--page-and-form-patterns)
defines the layout artifact and applies the original 1% limit to each
page-level case. Add coverage for layout bounds, privacy, and evidence
binding without expanding browser permissions.

## Related decisions

- [ADR 0017](./0017-isolated-pack-preview-helper.md): isolated Pack preview.
- [ADR 0019](./0019-main-owned-live-browser-control.md): host-owned browser control.
- [ADR 0022](./0022-mxc-sandboxed-pack-agent-tools.md): offline Pack workspace tools.
- [ADR 0024](./0024-agent-led-pack-creation-and-single-source-approval.md): Pack site approval.
- [ADR 0026](./0026-pack-assets-record-source-only.md): readiness after build.
- [ADR 0029](./0029-bounded-tools-for-download-based-icon-sources.md): bounded icon downloads.
- [Architecture decision index](../overview.md#9-architecture-decisions).
