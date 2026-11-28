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

<a id="amendment-automatic-masking-of-agent-captures"></a>

## Amendment: Automatic masking of agent captures

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-27.

Screenshots that the agent captures with `pack_capture_evidence` stayed
pending, and the app gave the author no way to review them. The coverage
gate and fidelity comparison count only reviewed evidence, so an
unattended run could never finish. On 2026-11-27 the user chose to count
agent captures that pass automatic masking as reviewed.

| Option | Trade-off |
| --- | --- |
| Add an author review step for each agent capture. | A person checks every image. Unattended runs stop until the author reviews. |
| Count captures that pass automatic masking as reviewed. | Runs reach coverage and fidelity without a person. Detection decides what is hidden, so the author can still re-review or reject each capture. |

**Decision.** Main masks each agent capture before it saves the image:

1. Immediately before and after the screenshot, Main reads the visible
   text, form fields, and account controls of the top page and of each
   frame that the capture tools are allowed to read. The read uses the same
   detection as the text redaction in `capture-redaction.ts`.
2. Main paints an opaque fill over every element that the text redaction
   would replace: account, persona, and tenant controls, email addresses,
   names, IDs, tokens, and form values. Main also masks text that contains
   the email alias or name words shown in the account control, such as a
   resource named after the user. The receipt records each mask
   rectangle and its kind, with no source text.
3. The receipt gets the review value `auto-masked`. The coverage gate and
   fidelity comparison accept it. Comparisons ignore the masked pixels.
4. The capture stays `pending`, with the reason in the receipt and the
   tool result, when Main cannot place the masks safely. This applies when
   detection fails, a visible frame cannot be read, the page moves or
   changes during capture, the page has too much content to check, the
   capture size does not match the viewport, or more than 512 regions need
   masks.
5. The editor review queue lists agent captures. The author can accept or
   reject each one. A rejected capture no longer counts. A decision clears
   the comparison results that used the capture.

Model Send consent keeps its rules: Send requires an author review
and an explicit model-use approval. Auto-masked captures stay local.

**Consequences.**

- Unattended runs can reach coverage and fidelity.
- Detection gaps become pixel leaks rather than pending reviews. Text drawn
  on a canvas, text in closed shadow roots, and content that the page hides
  from the document model are not detected. The author review queue and the
  pending fallback limit this risk.
- Masks reduce the pixels that fidelity compares. Each result reports the
  unmasked share of the image. A capture that masks cover completely
  reports missing evidence. (Changed on 2026-11-27: masks over more than
  5% of the image no longer skip the comparison.) The
  [like-for-like comparison](#amendment-like-for-like-fidelity-comparison)
  also excludes text boxes without changing the mask check.

<a id="amendment-source-css-inspection-for-reference"></a>

## Amendment: Source CSS inspection for reference

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-27.

The agent rebuilt components from computed values and screenshots alone.
Its repairs stayed several percent away from the 1% limit, because it could
not see which rules, tokens, and states produce the source appearance. On
2026-11-27 the user approved a read-only tool that reads the source CSS and
HTML structure of a component as reference.

| Option | Trade-off |
| --- | --- |
| Keep computed values and screenshots only. | No source code reaches the agent. Repairs are guesses from pixels. |
| Read matched CSS rules, tokens, and a sanitized outline as reference. | The agent sees the real cascade, tokens, and states. Source code reaches the agent's context, so the agent must not copy it into the Pack. |

**Decision.** Add `browser_component_css` to the Component Pack capture tools:

1. Main reads the rules through the browser's developer protocol for one
   scoped component and up to 10 visible elements. It returns selectors,
   specificity, stylesheet origin, media conditions, and the winning
   declaration for each property. It also returns resolved custom properties,
   theme scopes, media queries, transitions, and keyframes.
2. An optional state forces `:hover`, `:focus`, `:focus-visible`, or
   `:active` on the component for the read. Main removes the forced state and
   its probe attributes afterward, so the page does not change.
3. The HTML outline keeps tags, roles, `aria-*` attributes, class names, and
   structure. It has no text, scripts, event handlers, `data-*` attributes,
   or field values. Capture redaction applies to the whole result.
4. The tool reads only frames that the capture tools may read, and it stays
   under the tool output limit with a hint to narrow the scope.
5. The agent's skills tell it to read the rules before it writes or repairs
   a component, to write its own React and CSS, and to name tokens by role.
   The Pack contains no copied source selectors, class names, or markup.

**Consequences.**

- Repairs can target the rule or token that causes a difference.
- Source CSS text reaches the model context. The skills and the tool result
  mark it as reference only.

<a id="amendment-like-for-like-fidelity-comparison"></a>

## Amendment: Like-for-like fidelity comparison

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-27.

**Exclude-and-check amendment — accepted on 2026-11-27.** Exclude captured
text boxes from the pixel comparison and check their text, styles, and
positions separately. Browsers and runs can draw the same letter shapes
differently. A Component Pack cannot control this rasterization. Keep the
pixel comparison focused on layout, spacing, borders, corner radii,
focus rings, icon size and position, and visible states.

Every comparison stayed between 3% and 10% over the limit. A root-cause
analysis found that the two renderers draw the same HTML identically, but
about 55% of the differing pixels came from text anti-aliasing (the shared
browser drew grayscale text; the preview drew subpixel text), about 28% came
from sample text and placeholder icons in the preview, and the comparator
counted any channel step over 8 out of 255.

| Option | Trade-off |
| --- | --- |
| Keep the comparator and renderers. | No case passes, so repairs have no target. |
| Raise the 1% limit. | Hides real design differences together with rendering noise. |
| Compare like for like: check text separately and use a perceptual comparator for the remaining pixels. | Layout and visual differences stay visible without counting letter-shape differences. Text checks still catch content, style, and position errors. |

**Decision.**

1. **Captured text and icons.** Main records the visible text runs and SVG
   icon paths of each masked capture from the mask scan and keeps them in
   memory, not in the Pack. The capture result lists the unmasked text and
   the icons. A comparison renders the component's test fixture
   `capture-<evidenceId>`, or `capture`, when it exists. Main replaces its
   `$capture.text.N`, `$capture.icon.N.path`, and `$capture.icon.N.viewBox`
   values with the captured content and checks the result against the
   fixture schema before the preview runs. Text under a mask never reaches
   the agent; its token renders as a neutral run of the same length.
2. **Differing pixel.** A pixel differs when its perceptual YIQ color
   difference is above the threshold **0.1** and neither image shows it as
   anti-aliasing at an edge (the published pixelmatch method). Masked pixels
   and a **3-pixel** band around each mask are not counted. Also exclude the
   boxes of text runs from the source capture's text scan on the shared
   pixel grid. The pixel check passes when at most **1%** of the remaining
   counted pixels differ. Do not treat text boxes as masks when checking or
   reporting the unmasked share.
3. **Text.** Match each visible, unmasked text run against the source.
   Require exact text and exact computed font family, size, weight, color,
   and line height. Compare each text box's position with the existing
   structure check and its **1 CSS pixel** tolerance. Keep masked text
   under the existing redaction rules.
4. **Grayscale text.** The shared WebView2 browser always starts with
   `--disable-lcd-text`, and the Electron app appends the same switch before
   it starts, so both paths draw grayscale text.

**Consequences.**

- Before text exclusion, the perceptual comparator alone returned 0.5% to
  4.4% on the five analyzed cases. The analysis projected 0.5% to 2.6%
  with matching text.
- Text-heavy menus keep the same unmasked share as before. They still
  fail fidelity when a text property or position check fails.
- All app text uses grayscale anti-aliasing.
- Components take their text and icons from fixture props, which also makes
  them reusable with other content.

## Related decisions

- [ADR 0017](./0017-isolated-pack-preview-helper.md): isolated Pack preview.
- [ADR 0019](./0019-main-owned-live-browser-control.md): host-owned browser control.
- [ADR 0022](./0022-mxc-sandboxed-pack-agent-tools.md): offline Pack workspace tools.
- [ADR 0024](./0024-agent-led-pack-creation-and-single-source-approval.md): Pack site approval.
- [ADR 0026](./0026-pack-assets-record-source-only.md): readiness after build.
- [ADR 0029](./0029-bounded-tools-for-download-based-icon-sources.md): bounded icon downloads.
- [Architecture decision index](../overview.md#9-architecture-decisions).
