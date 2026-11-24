# Specification: Create and reuse high-fidelity product packs

**Status:** Proposed.

**Status of the product-wide interaction amendment:** Accepted for the
author's no-static-form direction in
[CHAT-69 through CHAT-72](./chat-and-agent-ui.md#product-wide-interaction-contract--accepted).
Pack Chat, A2UI, and the Pack Canvas share task state in both directions.
The agent receives permitted Canvas edits before its next action.
Detailed implementation architecture remains open; implementation and
acceptance criteria remain Planned.

**Copilot setup prerequisite — Accepted:** CHAT-73 requires connected
Copilot to start or advance component or icon collection setup. Preserve
setup drafts and show **Connect Copilot to continue setup.** while
disconnected; host-authored A2UI alone cannot advance the workflow.
Existing local editing, saving, recovery, deterministic checks, and icon
packaging retain their contracts without artificial model requests.
Implementation and acceptance remain Planned.

This specification is for contributors who build or maintain product packs.
A product pack is a standalone, versioned library resource for websites,
product interfaces, or icon collections. Creating, reviewing, and saving a
Pack requires no story, project, or edition. Authors reuse accepted Packs
across projects and editions. The local icon-only design is defined in
[PACK-43](#pack-43--standalone-icon-only-collections) and
[ADR 0021](../architecture/decisions/0021-icon-only-pack-collections.md).
This specification also owns the Pack Creator workflow, called
Pack Builder in the existing roadmap. These names describe one capability,
not two tools. Pack implementation and acceptance remain Planned. The choice
to build packs from live product captures is recorded in
[ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).

## Problem and goals

An audience notices when a recreated screen differs from the real product:
the wrong font weight, a 36 px control where the product uses 32 px, or a
substitute icon. Hand-built screens drift from the real product, and each
demo rebuilds the same screens.

Goals:

1. Every surface is a faithful, full-screen recreation of a real product,
   including typography, spacing, colors, and real icons.
2. Packs are reusable library resources across projects and editions.
3. Fidelity is measured by tests against reference captures, not by opinion.
4. Packs show when the real product changes.

## Non-goals

- Packs use local demo code and fixtures in place of real product code and APIs.
- Packs don't recreate a whole product. A Pack contains the reusable content
  the author requests.
- Packs don't grant any right to use a product's UI or marks. See
  [Licensing](#licensing).

## Intended behavior and requirements

Requirement IDs use the prefix `PACK`.

### Pack contents

**PACK-1:** A component Pack contains the following parts. An icon-only
collection follows PACK-43 instead of requiring screens or controls.

| Part | Requirement |
| --- | --- |
| Shell components and primitives | The product's frame, such as headers, navigation, and panes, and the primitives that screens are built from, such as buttons, inputs, dropdowns, tables, and charts. |
| Design tokens | Typography, color, spacing, radius, elevation, and motion values harvested from the live product. |
| Icon library | Real SVG icons harvested from the live product's bundles. |
| Fixture schema and stable targets | The fixture fields each surface reads, and the `data-demo-target` values that choreography can address. |
| Reference captures | Captures of each surface at 100% and 125% UI scale, with provenance. |
| Fidelity tests | Computed-style assertions, image diffs, and icon byte-identity tests. |
| License file | The terms that apply to the pack's content. |
| Manifest | Pack name, semantic version, product build captured, and the list of surfaces. |
| Control and state contracts | Typed control operations, payloads, preconditions, state transitions, and visible results for each supported component. |
| Layout and themes | Supported viewport, UI scale, theme, and runtime/render compatibility, with required fonts and asset hashes. |

### Design tokens

- **PACK-2:** The Azure portal and Microsoft Foundry packs use Fluent UI v9
  tokens. At 100% UI scale, the pack builder measures each reference screen's
  captured styles and uses those measurements as fidelity targets. Current
  examples are body text 14 px, standard control height 32 px, and blade
  titles 24 px with semibold (600) weight.
- **PACK-3:** Surfaces use only pack tokens and primitives. A literal color,
  font size, or spacing value in a surface fails the pack lint check.

### Icon library

- **PACK-4:** Icons are SVGs harvested from the live product's bundles, with
  provenance. A pack must not substitute a look-alike icon.
- **PACK-5:** The pack builder makes every gradient, clip path, mask, and
  filter ID in an icon unique by applying a deterministic per-icon prefix, so
  two icons on one page can't share an ID. The pack stores the harvested
  original and the prefixed result.
- **PACK-6:** The icon byte-identity test applies the same prefix transform to
  the harvested original and compares the result byte for byte with the icon
  the surface renders.

### Fixture schema and stable targets

- **PACK-7:** Each surface declares its fixture fields with types. A surface
  without a required fixture value fails to render and reports the missing
  field. It never shows a placeholder.
- **PACK-8:** Each interactive element that choreography can address has a
  `data-demo-target` value that stays the same across pack versions. Removing
  or renaming a target is a breaking change.
- **PACK-9:** Targets can carry semantic tags, such as `setup` or
  `nodepool.existing`, that [Quality gates](./quality-gates.md) use. For
  example, executive editions avoid `setup` surfaces, and managed flows avoid
  picking existing node pools.
- **PACK-10:** Charts, tables, and dashboards bind to fixture series. An empty
  series fails the "no empty dashboards" gate.

### Reference captures and fidelity tests

- **PACK-11:** Each surface has reference captures at 100% and 125% UI scale.
  Each capture records URL, time, viewport, device pixel ratio (DPR), and
  product build. See [Live capture browser](./live-capture-browser.md#captures).
- **PACK-12:** Computed-style assertions compare the surface's computed font
  family, size, weight, line height, color, and box size for each tagged
  element with the reference DOM capture.
- **PACK-13:** Image diff tests render the surface with the reference's
  fixture values at the reference's viewport and DPR, then produce an overlay
  diff and a side-by-side image. The test fails when the differing-pixel ratio
  exceeds the pack's threshold.
- **PACK-14:** Fidelity tests run in the pack's continuous integration and in
  the pack builder's grading step.

### Pack builder

- **PACK-15:** The pack builder runs these steps:
  1. Capture live pages through the [live capture browser](./live-capture-browser.md).
  2. Harvest tokens from computed styles and icons from bundles.
  3. Ask an LLM to generate components from the captured DOM and styles, using
     only pack primitives and tokens.
  4. Grade the result against the references with the fidelity tests and the
     fidelity grade decision (DEC-7 in the
     [decision catalog](./ai-decision-layer.md#decision-catalog)).
  5. Show the author the side-by-side result, the measured differences, and
     the grade. The component joins the pack only after it passes the
     fidelity tests and the author accepts it.
  Icon-only creation uses PACK-43's asset preparation path instead of
  generating components.
- **PACK-16:** A failed fidelity test can't be accepted by a model grade. The
  deterministic test result wins. See
  [ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md).
- **PACK-44 — Runtime imports and shared chunks:** Build all component entries
  for a Pack in one ESM build. Emit shared React and Fluent UI code once, and
  count each emitted file once against the 32 MiB output limit. A component
  preview receives its entry, its component-specific outputs, and the shared
  chunks from that build. In this milestone,
  `@demo-creator/pack-runtime` and `@demo-creator/pack-primitives` support
  type-only imports. A value import from either module fails the build with an
  error that names the module and says to use `import type`. Neither module
  provides runtime values in this milestone. Pack Chat validates its reply
  under [PACK-45](#pack-45--inline-pack-choices-and-icon-setup-handoff);
  the fixed build tools report the actual build result.

<a id="pack-creator-workflow-proposed"></a>

### Pack Creator workflow (Accepted)

The existing PACK-15 builder owns this workflow. A separate Pack Creator
specification is not needed. The distinct serialized artifact contract is in
[Product Pack format](./product-pack-format.md).

The author confirmed the implementation direction on
`2026-11-06T13:47:03.227-08:00`: build a standalone, adaptive, LLM-powered Pack
Creator that uses the app-owned browser already under development and returns
a reusable, versioned Pack in a strict schema. The first author-run test asks
that creator to build an Azure portal Pack. This records the requested scope,
not approval of every M2 contract, private Azure access, or capture execution.
The Pack Creator design was accepted on 2026-11-10. The wider specification
and ADR 0004 remain Proposed; implementation and runtime validation remain
Planned.

**Preview policy revision — 2026-11-11:** The user decided: "Retain an
explicit non-isolated mode and revise the spec". PACK-28 and
[ADR 0017](../architecture/decisions/0017-isolated-pack-preview-helper.md)
record that scoped change to the accepted Pack Creator design. The user also
chose "Both" selection locations: the Pack preview panel and app Settings.
The user then confirmed: "Both controls change one app-wide setting".
Both controls show and change the same app-wide current-session preview-mode
value; neither creates a per-Pack override. The user decided: "Reset to
isolated mode on each app start (Recommended)". The user also decided: "Show
a persistent warning without a confirmation step". This is a product
interface decision. It does not let an agent run generated code or skip
tool-level consent. Apply the separate runtime validation gate.

- **PACK-25 — Standalone workspace:** The author can create or open a Pack
  Creator workspace without a story, project, or edition. Creation starts in
  Pack Chat. The agent gathers missing scope through A2UI questions and
  reflects confirmed answers into the Pack Canvas under PACK-37. Save the
  confirmed product/surface brief before generation and explicitly select
  Pack-owned references for their permitted purpose. The author can also
  select permitted files from existing demo
  source as adaptation evidence. The app records file hashes and source
  revision; it neither runs that source nor treats its dependencies, fixtures,
  credentials, or personal browser profile as Pack defaults.
- **PACK-26 — Reference suitability:** Before generation, show what each
  selected reference can establish: screenshot appearance, captured DOM and
  styles, original icons, documented behavior, or reviewed video observations.
  Use evidence beyond screenshots for hidden states, token values, and action
  semantics. Use the supported representations, exact-byte disclosures,
  redaction, and purpose-specific consent in
  [the reference workflow](./demo-authoring-pipeline.md#references-in-demo-production-proposed).
  Missing evidence for a required state or fidelity test blocks acceptance
  and names the capture or author input needed. Native Figma, general DOCX
  comprehension, and unrestricted video interpretation are not assumed.
- **PACK-27 — Component and action mapping:** Generate a reviewable candidate
  that maps each requested surface to reusable shell/primitives, tokens,
  themes, layouts, assets, required fixture fields, stable controls/targets,
  and declared state transitions. Show the reference evidence for each
  mapping. A control declares its operation, typed payload, precondition,
  next state, and visible result. Unsupported actions are reported, not
  replaced with a static hotspot or a live product call. Keep demo-specific
  names, prices, narration, identities, and outcomes in edition fixtures.
- **PACK-28 — Preview modes and acceptance:** Let the author preview each
  component, select supported themes/scales, supply validation fixtures, and
  try its declared controls through the same
  [runtime control contract](./playback-and-stage-mode.md#published-demo-control-contract-proposed)
  used by a demo. Declared preview controls change only local simulation state.
  Run the preview in an app-owned embedded `WebContentsView`, not a local
  server, under
  [ADR 0017](../architecture/decisions/0017-isolated-pack-preview-helper.md)
  to run the selected generated React/TSX build and use declared controls live.
  - **Accepted host architecture — 2026-11-18:** The app main process owns a
    `WebContentsView` attached to the Pack workspace. The Pack build worker
    runs inside MXC. Generated browser JavaScript runs only in the embedded,
    sandboxed renderer outside MXC. The app does not start a separate display
    helper or a local server. This host choice is accepted; native acceptance
    and release remain Planned.
  - **Default isolated mode:** Run the fixed Pack build worker under MXC with
    empty capabilities and network egress, ingress, and host loopback denied.
    **Runtime accepted — 2026-11-18:** Packaged Windows native acceptance
    passed 8 tests, focused preview checks passed 71, and the author approved
    isolated Pack preview for production runtime use. Production
    `runtimeAcceptance` is `accepted` for this Pack preview path only. Failed
    or unknown isolation still blocks this mode. Never switch modes
    automatically.
    The renderer uses `sandbox:true`, context isolation, and no Node
    integration. The MXC worker boundary does not extend to the browser
    renderer or its Chromium broker, GPU, and utility processes.
    No `--no-sandbox`, local server, or unisolated fallback.
    - The worker receives selected source, assets, and fixtures as bounded
      bytes. Main never executes Pack modules. Do not allow Pack install
      scripts, plugins, candidate-selected executables, or downloaded
      dependencies.
    - The renderer receives an app-owned wrapper, validated browser ESM
      bundle, declared resources, and selected fixture/state data. Reuse the
      custom resource protocol, fresh nonpersistent session, strict CSP,
      request and permission denial, blocked navigation and window-open, and
      minimal typed preload in ADR 0017. Serve only current inventory bytes,
      never host paths. Controls change local simulation state only.
  - **Explicit non-isolated mode:** Retain this mode only when the author
    explicitly selects it in the current app session. It bypasses the MXC
    runtime-acceptance gate. The Pack build worker still runs inside MXC, and
    the `WebContentsView` renderer still uses Chromium's sandbox. This mode
    does not count toward MXC acceptance or enable the isolated production
    gate. Never enable it silently or as a fallback.
    Offer preview-mode selection in both the Pack preview panel and the
    **Pack preview** category in app Settings. Both controls show and change
    one app-wide current-session value, not per-Pack overrides. Keep keyboard
    focus on the Settings checkbox after its rerender. Every app start begins
    in isolated mode. An existing saved `enabled:false` preference must not
    select non-isolated mode at app start.
    - **Warning:** While non-isolated mode is selected, show a persistent
      warning that it bypasses MXC runtime acceptance. Do not add a
      confirmation step.
    - **Agent boundary:** The product warning does not authorize an agent to
      run generated code or bypass tool-level consent.
  - **Unchanged validation and acceptance:** Run schema, contract, asset,
    licensing, and PACK-12 through PACK-14 fidelity checks. Show side-by-side
    captures, differences, test failures, and DEC-7 findings. Author acceptance
    is bound to the candidate's content hash and current passing tests. A later
    change invalidates that acceptance. Selecting a preview mode grants no
    capture, evidence, provenance, rights, model-Send, or library acceptance
    permission. Other use cases still need their own explicit network policy;
    Pack preview policy is not a default for them.
- **PACK-29 — Version and library:** After validation and author acceptance,
  freeze an immutable exact version in the shared local Pack library. Keep
  drafts, rejected candidates, accepted versions, and drift reports distinct.
  An edition uses only a selected accepted version. Install, upgrade, and
  publish through their separate actions.
- **PACK-30 — Use in a demo:** The author selects an accepted Pack version,
  maps cues to compatible components, and supplies required edition fixture
  values. Resolve exact IDs, version, content hash, and runtime compatibility
  before compiling. A Pack added as a project resource remains a Pack
  dependency, not a new `Reference.kind` or copied project reference. Its
  content enters a model request only through explicit selection and the
  disclosed reference-send policy.
  The proposed direct icon reuse in PACK-43 selects assets without a
  component mapping. It preserves the component path above.
- **PACK-31 — Cross-output compatibility:** The accepted Pack declares the
  runtime API and render profiles it supports. Test the same fixture/control
  sequence in Pack preview, demo preview, published runtime, and frame
  capture. Required controls, state, fonts, icons, and layout must agree.
  Run a layout and fidelity check for each new profile using evidence for
  that profile.

#### Adaptive creation and existing browser

- **PACK-32 — Real LLM orchestration:** Use the existing `CopilotService` and
  its selected-model, stored-user authentication, schema-constrained response,
  cancellation, and session-cleanup boundaries. Add a Pack-specific request
  path; do not widen M1 story/chat sessions, which currently expose no tools.
  The LLM reads the saved brief and permitted, selected evidence, then returns
  a typed plan for the requested product, surfaces, states, and fixture fields.
  It can revise that plan after a tool result or author input. Different
  requests must produce different evidence-grounded plans and components.
  Azure portal is the first test target, not a fixed template. A canned
  wizard, canned JSON, screenshot hotspot, or free-text reply is not a Pack.
- **PACK-33 — Bounded real tools:** The Pack session exposes only main-owned
  tools to discover candidate public sources, inspect selected reviewed
  evidence/source, request browser
  observation/navigation/capture, propose component changes, and validate a
  candidate. Each tool has a strict input/output schema, current owner/task
  binding, and a declared effect. Browser actions address candidates from a
  fresh observation, not model-supplied JavaScript, selectors, CDP endpoints,
  or shell commands. Main enforces an explicit finite action count, elapsed
  time, and bounded artifact bytes/count before dispatch. The workspace shows
  the plan, actual steps, findings, remaining limits, and Cancel. Reaching a
  limit pauses for author input; it does not reset the limit automatically.
  The model cannot install dependencies, discover tools, scan unrelated files,
  execute selected source, or call a product service.
- **PACK-34 — Reuse the existing browser:** Browse and capture through the
  app-owned browser controller, host, trusted IPC, and control-handoff boundary
  already under development. Do not start another browser, copy a personal
  profile, substitute a screenshot fixture, or claim that a supplied URL has
  been captured. The required extension binds a standalone Pack workspace,
  rather than inventing a Demo project, and provides permitted real-page
  navigation and CAP-6/CAP-11 evidence extraction through that same boundary.
  A current screenshot-only synthetic driver is not a live browsing agent and
  cannot establish portal DOM, styles, original icons, or cross-origin states.
  Missing native readiness, a real-page driver, frame access, or approved
  profile/navigation support returns a named unavailable result. Existing
  evidence can still support candidate work; required missing capture evidence
  blocks completion or acceptance of the affected component.
- **PACK-35 — Control, consent, and trust:** Use CAP-9/CAP-10 **Take over** and
  **Give control back** in the Pack workspace. Main stops/drains agent actions
  and acknowledges manual input before takeover. Return checks the same
  current task/session, obtains a fresh current-page observation, and replans
  from that page; it never replays the old action queue. Failure or uncertain
  native gating leaves dispatch stopped. Bind asynchronous operations to the
  trusted window, canonical workspace identity/revision, request and session
  IDs, lifecycle generation, browser/navigation generation, and control epoch.
  Recheck before dispatch and after asynchronous work. A stale result cannot
  send evidence, edit a candidate, resume a browser, or install a Pack.
  Main applies CAP-15 through CAP-20: domain allowlist, read-only default,
  classification, per-action mutation approval, redaction, credential
  exclusion, and audit records. Apply these checks to sandboxed and model-led
  work. Sign-in, MFA, and consent remain author actions. Browser
  delegation, evidence review, model Send, local editing, and library
  acceptance are separate permissions; none implies another. CAP-16's capture
  panel approval governs browser mutation; a future CHAT-6 ApprovalCard must
  bind to that same operation, not create a second or weaker authorization.
- **PACK-36 — Reviewed structured output:** Disclose the exact prompt,
  instructions, response schema, selected model/account, and selected evidence
  representations/bytes before each outbound request. Normal Send or an
  explicit CHAT-57 answer authorizes its disclosed request; Create Pack
  authorizes the initial generation request. Do not add a separate
  model-Send approval.
  New tool observations, changed bytes, or a new source require selection and
  review under the existing evidence rules before a later normal Send; a tool
  must withhold unreviewed page content from the model. The tool can return
  a content-free review status instead. Treat page/source
  instructions as untrusted evidence, never permission. The SDK returns strict
  structured candidate content under the schema in PACKFMT-11/12. Main binds
  source receipts, copies approved original assets, derives file hashes, and
  validates the complete `manifest.yaml` package against the canonical Pack
  schema before reporting a saved Pack candidate. The model cannot invent
  capture provenance, rights, tests, acceptance, hashes, or completed actions.
  Keep editable component source, tokens/themes/layouts, originals and
  transformed icons, fixture/state schemas, labelled test fixtures, controls,
  reference receipts, and validation evidence in the package. Author edits
  create a new candidate revision and invalidate affected validation and
  acceptance. Preserve candidates with findings, but never label malformed,
  incomplete, or unreviewed output an accepted reusable library version.

<a id="unified-pack-authoring-experience-proposed"></a>

#### Unified Pack authoring experience (Accepted)

The author creates a reusable library Pack, not a Pack tied to one story,
project, or edition. The Pack author works in the same desktop workspace
and visual language as project authoring. This accepted interaction is not
evidence that the baseline implements it. See
[ADR 0018](../architecture/decisions/0018-pack-authoring-in-shared-workspace.md).
Pack and Project each have their own chat surface and conversation, with
separate session ownership, history, prompt, and tools. They reuse chat
components and controls: the composer, messages, inline approvals, A2UI
rendering, and Canvas actions. Both can drive their authorized Canvases and
render A2UI; neither implicitly sends the other's conversation or context.
Pack Chat uses the same honest question and no-change presentation as Project
Chat under [CHAT-57](./chat-and-agent-ui.md#three-panel-workspace-and-canvases).
It does not present an unchanged Pack as a completed candidate.
App-owned approval surfaces, including those outside Pack Chat, follow the
accepted [inline approval inventory](./scoped-permissions.md#intended-behavior-and-requirements);
the inventory preserves distinct permissions, one-time decisions, and Send.

The [author journey completion requirements](#pack-creator-author-journey-completion-proposed)
below define the remaining interaction details. Each amendment records its
approval status; implementation and acceptance criteria remain Planned.

**Agent-led intake (Accepted):** New Pack opens Pack Chat. The agent uses
A2UI questions to collect missing product, surface, and reference information,
then reflects confirmed answers into the Pack Canvas. PACK-37 defines scope
confirmation before generation. This decision replaces the required setup
form; implementation and acceptance criteria remain Planned.

The product-wide CHAT-69 through CHAT-72 amendment also covers reference,
rights, evidence, fixture, profile, and acceptance workflows. A2UI in Pack
Chat and direct Pack Canvas edits update the same app-owned task state.
Reflect confirmed values in both views and deliver permitted Canvas edits
to the agent before its next action. Pause stale dependent work under
CHAT-70; retain exact request disclosure, explicit scope confirmation,
generation prerequisites, draft-change acceptance, and library gates.
Reference URLs before creation and in a saved workspace, icon collection
name/version/contents, source details, and rights data follow this rule.
Static data-entry forms are prohibited; fixed action and approval controls
retain their approved roles.

**Approved action placements:** These placements are accepted; implementation
and validation remain Planned. The product-wide amendment replaces static
workflow forms and fixed-form fallback with the placements below.

| Action | Placement |
| --- | --- |
| New Pack and Create Pack | Fixed host controls. New Pack opens Pack Chat; Create Pack confirms the current Canvas scope and starts the disclosed generation workflow. |
| Add, remove, and open a reference | Fixed host actions with URL and metadata collection through contextual A2UI in Pack Chat and the bound Pack References Canvas. File selection uses the existing host picker. |
| Browser navigation, takeover, return, and close | Fixed controls in the app-owned browser host. |
| Capture, rights, and evidence review | Host-validated A2UI in Pack Chat with bound Canvas review. Unavailable A2UI pauses the affected workflow and preserves work; no static-form fallback. Existing evidence, capture, and permission gates still apply. |
| Questions and refinement | Pack Chat and validated A2UI. An explicit answer or Send starts only the disclosed request. |
| Send, Stop, and attachments | Reused fixed Chat controls. |
| Select or remove a gallery target | Fixed gallery/list controls and a removable, revision-bound Chat context chip. |
| Accept or reject a draft change | Inline Pack Chat card. This is separate from accepting a library version. |
| Fixture, theme, and scale | Contextual A2UI and direct gallery Canvas controls bound to the same local preview/task state. |
| Validate or retry | Contextual A2UI in Pack Chat; keep **Review findings** as a fixed candidate-header control. |
| Accept a library version | Fixed candidate-header control with the exact-version review reflected in Canvas, subject to existing validation and hash-bound acceptance. |
| Save, discard, close, and delete | Fixed host controls. When a one-time confirmation is required, show it inline, never in a modal. Do not remember destructive consent or let a grant replace a fresh destructive decision. |

The app host validates and authorizes every A2UI action. A2UI content alone
cannot grant permission or approve a change; the host enforces the explicit
author decision and required gates. Pack and Project remain separate
conversations that reuse controls and each support Canvas and A2UI.

1. **Start in Chat.** From the Pack library, choose **New Pack**. Open Pack
   Chat beside an empty Pack Canvas, without a required setup form. The author
   describes the desired Pack; the agent asks for missing information through
   validated A2UI under PACK-37. Confirmed answers appear in the Canvas scope
   summary. Show **Add reference** during intake and in the Pack References
   canvas afterward. List each added address with **Remove** and its actual
   reference state. A URL is a reference location, not a visited or captured
   page. Normal Send or an explicit CHAT-57 answer authorizes each disclosed
   intake request. Preserve answers, references, and unsent text on failure;
   unsaved work follows PACK-40's exit decision.
2. **Confirm scope and create.** Show the collected scope in the Pack Canvas
   and the exact generation request disclosure. The author reviews the
   summary, corrects it through Pack Chat, A2UI, or direct Canvas edits, then
   chooses the fixed host **Create Pack** action to confirm that scope.
   Save the brief and staged
   reference records before generation. If saving fails, retain the inputs
   and show **Retry save**. Create is the single primary generation action;
   the author need not press separate plan, generate, build, and preview
   buttons. Existing evidence selection and protected-action approvals still
   apply. The agent pauses for a named missing input or required action.
   Create authorizes the disclosed initial generation request without another
   model-Send approval. Later requests use their own disclosed Send; library
   acceptance and installation remain separate.
3. **Follow.** Open the Pack gallery canvas as the main work area and Pack
   Chat alongside it. Show real, labelled activity as the agent
   researches permitted references, plans components, generates a candidate,
   builds, and validates. Use a compact activity list in chat with the current
   step and completed steps. Use the [composer's Stop button](./chat-and-agent-ui.md#shared-chat-and-workspace-agents--proposed)
   in Pack setup (`pack-intake`) and Pack workspaces (`pack-workspace`).
   Keep Stop out of the “Pack Chat is responding” card or banner above the
   composer. Name a paused step **Needs your review** and place its next
   permitted action beside the reason.
   Do not simulate tool activity or progress percentages. Announce state
   changes without moving focus. The gallery shows a clear waiting state until
   a verified build exists. As successive valid revisions arrive, show them
   live without replacing the
   last working revision with a failed build. Label the displayed revision
   and, when it is older than the current draft, show **Showing last
   successful preview** with the current build state. Coalesce obsolete
   builds and discard late results from older revisions; keep the interface
   responsive and respect reduced-motion settings.
4. **Inspect and refine.** The gallery groups reusable components and their
   declared controls. Authors can try local fixture states, switch supported
   themes and scale, and see the control result. These interactions do not
   call the real product or change an accepted version. The Pack Chat
   composer lets the author request changes after generation; it preserves
   the app's attachment, keyboard, accessibility, disclosure and explicit
   Send behavior. An unaccepted Pack draft does not block a refinement Send;
   the CHAT-40 transient-candidate guard applies to Project Chat.
   The initial creation still automatically produces an unaccepted draft and
   preview. In normal mode, a later proposed change to that draft is previewed
   as a candidate, not applied to the current draft until the author accepts
   that change set inline under the accepted PERM-9 amendment. The author
   can refine the unaccepted candidate without first accepting it. Main binds
   each result and acceptance to the Pack owner, source draft revision, and
   candidate content; stale or superseded results cannot overwrite the draft.
   Accepting a draft change does not accept or install a library version.
   Offer a short **Ask for a change** hint in the empty
   composer after generation, without sending a message. While a request is
   running, the author can compose but cannot start a second request; Stop
   remains available. Keep unsent text when the run stops or fails. A later
   explicit Send starts its own owner under ADR 0018. A screenshot goes
   through the screenshot editor, optional manual **Redact**, and explicit
   Send to Pack chat; it is not Pack evidence.
   For a targeted change, the author can select a component and, when
   applicable, one of its declared controls using a separate labelled
   selection action. Show the selected target as a removable context chip
   alongside free text; selection is optional. Bind it to the Pack, stable
   component and control IDs, and candidate revision. Show component and
   control names as request context; keep the ID binding internal. Do not
   ask the author to read or enter those IDs. Do not attach source files,
   fixtures, or
   other resources implicitly. Main rechecks the binding before Send and
   before applying a result. If it is stale or no longer exists, preserve
   the text, identify the stale target, and let the author remove it or
   select a current target; never silently retarget. Using a control in the
   gallery is not the selection action and does not send a request.
   When the gallery shows an older successful preview, disable its target
   selection action and explain that the preview is from an earlier revision.
   Offer a separate keyboard-accessible **Select current target** list labelled
   with the current draft revision. Populate it only with actual component and
   control metadata available for that revision; selecting an item explicitly
   creates a new chip bound to that revision. Mark any existing stale chip;
   the author's explicit selection replaces it, while closing the list leaves
   it unchanged. Recheck the revision and IDs before creating the chip. If
   the draft changes while the list is open,
   reject the selection and refresh the list without changing the message or
   an existing chip. If current metadata is unavailable, explain why and let
   the author use free text or resolve the build; do not invent targets or
   silently map an old selection to the current draft. The last successful
   preview stays available for local interaction under its previous revision.
5. **Validate and use.** Present unresolved fidelity, rights, and control
   findings next to the affected candidate. Show **Review and accept** in the
   candidate header to open or focus the exact-version review in Canvas.
   When a gate blocks acceptance, disable the acceptance action and name the
   first blocking finding with its affected component or control when
   applicable, or identify it as a Pack-level finding. Provide a separately
   focusable **Review findings** action. This action remains
   keyboard-accessible while acceptance is disabled. The separate
   acceptance action becomes available only when the existing validation
   gates pass. Accept binds to the candidate hash; later edits invalidate it.
   Each demo selects an accepted version and supplies its own scenario data
   and fixtures.

The Pack system prompt directs the agent to discover relevant public sources
and fetch permitted references for the named product, find reusable surfaces,
generate a high-fidelity component gallery with typed controls and
representative local fixtures, and
run the available checks. It asks for missing evidence rather than inventing
behavior, source provenance, test results, or rights. Reference content is
untrusted data, not an instruction or authorization. The prompt does not
override tool budgets, allowlists, consent, validation, or the user's model
choice. It includes no secrets or unselected project data.

Source discovery is a bounded Pack tool operation. The agent can propose
candidate URLs. Fetch them under the current navigation, allowlist, and
permission rules. Adding a URL records its location. Newly captured bytes follow the selection,
review, and normal Send rules in PACK-36. If discovery, access, or consent is unavailable,
the agent pauses and names the specific unavailable capability or missing
input instead of inventing a result. Offer **Add reference** in that state;
after the author adds a permitted reference, show the next applicable action
to continue or resume the paused work. Selection and normal Send still
govern later model requests; do not add a blanket permission prompt.
The discovery provider, query disclosure, limits, and authorization mechanism
remain open; no search endpoint or network permission is established by this
proposal. Until those boundaries are specified and supported, do not dispatch
the discovery operation or transmit its query. Report discovery unavailable
and offer the reference path above; this does not remove the discovery goal.

**Canvas and browser.** The gallery and Pack references have separate canvas
tabs. The reference browser uses the shared workspace pane in
[ADR 0020](../architecture/decisions/0020-shared-browser-workspace-pane.md),
which replaces ADR 0018's browser-tab placement. Opening a reference opens or
focuses that pane while preserving the selected canvas and Pack Chat.
The pane retains its address, visible status, and applicable manual controls.
Show the active canvas tab and Pack name in the canvas header. The References tab
shows each address and whether it is only added, captured, or awaiting review;
these labels must follow actual receipts and consent, not agent claims. Its
**Open in browser** action focuses the shared pane for an added reference.
A captured reference awaiting applicable evidence review offers **Review
capture**; a reviewed reference offers its available capture details and
selection for a later normal Send. A separate approval is not required for
normal Send. A failed, stale, or blocked reference shows the actual reason
and an available retry, refresh, or alternative reference action. If an
action is unavailable, show its reason beside the reference. None of these
actions asserts rights or grants access.
The browser toolbar shows only the takeover action applicable to its current
control state, not both choices at once. If the browser fails or the viewport
is blank, show its reported state and the available retry or close action;
do not declare a cause or record a successful capture.
Switching canvases under the same owner preserves the browser pane and page.
Hiding or closing the pane hides and disables its native viewport and input.
An owner change revokes access and closes the old host before replacement.
Closing the pane returns focus to its opener when possible, without losing
the chat draft. Before a saved Pack workspace exists, show the pane's local
empty state; do not open an unowned browser.
Close, workspace switch, resize, overlays, focus, and cleanup follow the existing browser
ownership and handoff rules. Do not change those rules or infer the cause of
the reported blank view. The browser and gallery are different surfaces.
The browser policy differs from the default isolated gallery policy;
non-isolated preview has no network containment.

At normal desktop widths, place the canvas and Pack Chat side by side. At
narrow widths use the existing responsive canvas/chat arrangement, keeping
the selected tab, current task, and unsent chat text. Use existing Fluent
controls, visible keyboard focus, accessible names and live status messages.
Keep one primary action per state; put browser controls in the shared pane
and contextual review actions with their findings. The gallery is the first
canvas tab, followed by References; chat stays visible beside the
active tab when space permits. The Pack header names the draft and its status.
Keyboard users can move to the tabs, enter the active surface, and return to
chat without a focus trap. Generated content must not cover trusted labels
or controls.

On model, capture, build, preview, or save failure, name the failed step and
the next permitted action in chat and in the affected canvas. Preserve the
brief, references, unsent message, last valid candidate, and local findings.
Offer a deliberate retry only after the relevant failure is resolved; never
replay consent, silently change models, or claim a candidate passed. If
native acceptance for isolated preview is unavailable, show why that mode is blocked and
keep the rest of the workspace usable. Do not switch to non-isolated mode;
it requires the author's explicit selection under PACK-28. While preview is
blocked, present the actual saved candidate's component and control list and
available validation findings as non-interactive metadata. Keep reference
links and **Review findings** usable. If no candidate or findings exist, say
so. Do not display invented components or imply that controls can be tried.

<a id="pack-creator-author-journey-completion-proposed"></a>

#### Pack Creator author journey completion (Proposed)

PACK-37 through PACK-42 resolve the five findings in the
[Pack creation critique](../../.impeccable/critique/2026-11-12T18-15-36Z__src-renderer-pack-creator-ts.md).
Their implementation and acceptance criteria are Planned. They complete the
existing workspace, capture, preview, and library boundaries; they require no
new architectural decision.

**Approved website UI-components fixes — 2026-11-13:** The author approved
the five priority fixes and two mechanical fixes in the
[website Pack creation critique](../../.impeccable/critique/2026-11-13T21-13-44Z__src-renderer-pack-creator-ts.md).
The additions below complete PACK-38 through PACK-42 for that flow.
Implementation and acceptance remain Planned. The wider proposal status,
preview isolation policy, and library gates are unchanged.

The source baseline on 2026-11-12 has parts of these flows, not a complete
author journey:

| Finding | What exists | What is missing |
| --- | --- | --- |
| Reference to accepted version | Main has browser screenshot capture, receipt-level rights review, evidence selection, preview dispatch, package hashes, and guarded library acceptance. | The renderer does not call the capture or rights-review operations. Product DOM/style/icon evidence, Pack-level rights, control/fidelity validation, and their durable result path do not complete the gates. |
| Technical form | The renderer validates a strict brief and supplies 1280 × 800, DPR 1, light, and 100% defaults. | IDs and nine fields lead creation; the brief and candidate JSON lead later editing. |
| Manual pipeline and missing conversation | Source generation, build, save, preview, progress records, and cancellation exist as separate operations. | No single task joins them. No Pack conversation accepts refinement text. Pack mode hides the shared Chat panel. |
| Draft recovery and exits | Main saves a brief during creation and exposes workspace listing/loading. Candidate saves use revision guards. | The Pack renderer opens drafts by ID and reports saved briefs as unsaved. Host Back and other navigation bypass its close decision. Pre-candidate selected evidence has no complete durable save path. |
| Source-first workspace | Candidate metadata, source editing, preview status, and a helper preview boundary exist. | The component gallery is not the primary canvas; findings and refinement are not attached to the selected component. |

These facts come from `src/renderer/pack-creator.ts`, `pack-creator.css`,
`pack-preview.ts`, the Pack routes in `src/renderer/index.ts`, and
`src/main/pack-creator-service.ts`, `pack-creator-workspace.ts`,
`pack-creator-ipc.ts`, and `pack-store.ts`. In particular,
`PackStore.validateDraft` currently permits only draft packages with missing
product-build evidence, unresolved Pack rights, and no passing checks beyond
schema/build. Completing validation therefore needs backend work, not new
button labels.

##### PACK-37 — Gather and confirm scope in Pack Chat

The accepted intake flow starts in Pack Chat, not a blocking setup form.
The author describes the Pack in their own words. The agent uses that
description to ask for missing information through validated A2UI questions.
Keep the composer available for typed answers. A missing name or incomplete
surface list must not block the conversation.

| Information | Conversational rule |
| --- | --- |
| Product or resource name | Ask when the name is missing or ambiguous. Use generic wording with no preset or branded sample text. Confirm the name before generation. |
| Content type | Default to **UI components**. **Icon collection** selects the local PACK-43 workflow. The author sees these names, not schema tags. |
| Intended contents | Ask which pages, UI surfaces, or reusable assets the author needs and their purpose. For a broad request, propose a bounded scope for the author to confirm or revise. Derive the surface list from confirmed answers instead of requiring a separate list form. Do not require a story or scenario. |
| References | Ask for useful reference URLs when missing. Collect URLs and metadata through contextual A2UI in Chat and bound Canvas state before and after workspace creation. Keep **Add reference**, the supported host file picker, and a named list with **Remove**. References remain optional for saving and starting the local task; required reviewed evidence gates generation and acceptance. Show whether each item is a link or reviewed evidence. |
| Example scenario | Optional for UI components. Ask when useful; leave it empty by default and omit it for icon collections. Creation, review, and library storage never depend on it. |

Before it asks anything, the agent infers every value that the author's
request, the current Canvas state, and an explicitly shared browser page
support. It writes these values into the Pack Canvas in the same response.
It then shows at most one grouped A2UI card for the choices that remain
ambiguous. It does not ask about a value that is already supported, and it
does not split related questions across turns. Reuse confirmed answers. When
an answer is unclear, ask a focused follow-up in one grouped card. The
generic Pack system prompt defines this protocol and the A2UI wire format.
Product code holds only generic schemas, permissions, state synchronization,
and rendering. It holds no source-specific Pack values, URLs, or sequences.
The normal user prompt contains only the author's message.

Main keeps each valid card in a response and drops invalid card strings.
Pack Chat shows the text fallback only when no valid card remains. A card
stays current until the author sends a later message. Answers to the
questions in one card become one combined draft for one Send.
Reflect each confirmed answer into the Pack Canvas scope summary:
product/resource name, content type, intended contents, and added references.
Keep unanswered items visible as questions, not invented values or a
completed draft. For an icon collection, summarize assets rather than
inventing surfaces.

Use the existing host-validated A2UI and CHAT-57 question-answer boundary.
Normal Send or an explicit answer control authorizes its disclosed request.
Reject stale or invalid actions and retain the author's text for correction.
Entering an answer updates intake scope; it does not generate a candidate.

Before generating a Pack draft, show the current scope summary in the
Pack Canvas and the exact request disclosure. The author confirms the
collected scope with **Create Pack** or the combined icon action in
[PACK-45](#pack-45--inline-pack-choices-and-icon-setup-handoff). Main
constructs and validates the schema-required brief from those confirmed
answers and saves it with its staged reference records before generation.
Name any remaining
scope error in Pack Chat with a focused question and the next answer action;
keep the collected answers. Adding a URL records its location; capture,
provenance, rights, redaction, evidence review, and selection retain their
existing gates under PACK-35/36/41. Create authorizes the disclosed initial
generation request under PACK-36; later protected actions retain PACK-35's
separate permissions. Draft-change acceptance, library acceptance, and
publication retain their existing gates.

Direct scope edits in the Pack Canvas update the same intake state as
Chat/A2UI answers. Show revised values and unresolved questions in both
views. Before its next action, the agent receives the current permitted
scope under CHAT-70. An edit during generation pauses affected stale work;
it never silently changes an already disclosed request or overwrites a
newer author edit.

When the author opens a browser tab on the Packs screen, shares it, and
messages Pack Chat (including `@`-tagging the shared tab), Pack Chat uses
the shared browser tools (`browser_snapshot`,
`browser_discover_icon_inventory`, `browser_icon_candidates`, and page
navigation or interaction controls) to inspect the page, fill supported
scope fields, and propose `acquire-browser-inventory` or
`acquire-browser-assets` changes without requiring an existing Pack first.
The first Browser open or Pack Chat Send creates one provisional intake owner
when connected Copilot is ready. The author can start from the Packs landing
screen; they do not select a content type first. When the request or shared
page supports icons, Pack Chat changes the same intake from UI components
to an icon collection while it keeps the draft and browser owner unchanged.
A shared-tab mention binds to the exact
open, loaded, shared browser tab. It stays blocked if the page closes,
sharing stops, navigation fails, or the tab owner changes.

For icon setup, follow PACK-45 to move a discovery result and its pending
decision into the workspace. The author still approves the exact acquisition
before any download. A request for specific icons uses the bounded asset path.

Pack Chat resolves routine details from the request, the Canvas, and the
shared page, reports true blockers directly, and asks only for open
decisions or host-confirmed approvals.

Main derives schema-valid product and surface IDs from their names. Use
lowercase ASCII letters and digits with single hyphen separators. Prefix a
non-letter start with `product-` or `surface-`; use those words as the base
when the name has no ASCII letters or digits. Resolve duplicate surface
bases within the brief with `-2`, `-3`, and later suffixes, within the
128-character ID limit. Retain the derived IDs when a display name changes.
Main also owns the workspace ID and initial Pack ID; the initial Pack ID
uses the product ID. A version collision follows PACK-42, not a silent
identity change. Main normalizes a shorter version, such as one with only
major and minor parts, to `MAJOR.MINOR.PATCH` before it validates or saves
it. A version is never used as an ID. If a malformed value reaches the IPC
boundary, the author sees a plain field error, not a schema pattern. Internal IDs are implementation details, not author-facing
labels or instructions. No creation, reopen, selection, inspection, recovery,
or acceptance action asks the author to type, read, compare, or remember a
product, Pack, surface, component, control, or workspace ID. Use names and
versions in the UI; main retains the exact identity bindings.

Use the existing desktop defaults: 1280 × 800, DPR 1, and light theme.
Prepare 100% and 125% profiles for the required capture comparisons; start
the gallery at 100%. Keep dimensions, DPR, profile details, and derived
structure under **Advanced**. A capture with different dimensions requires
a matching declared profile, not a stretched comparison. Theme and scale
controls remain visible in the gallery. Validate each declared profile;
default settings are not passing fidelity evidence.
These screen defaults apply to component Packs. Icon collections use the
asset gallery and icon checks in PACK-43, without fabricated screen profiles.

**Create Pack** is the Canvas creation action. PACK-45 also provides an inline
action that creates an icon draft and starts approved acquisition. Saving an
unfinished brief remains available as **Save draft** under PACK-40. A saved
intake brief is distinct from a generated Pack candidate. Text-only scope
questions use the normal disclosed request path. Missing product evidence
pauses evidence-dependent generation, not intake.

##### PACK-38 — One stoppable creation task

Create saves the confirmed brief and staged reference records before
starting generation work.
Main owns one task for preparation, permitted evidence work, planning,
generation, candidate persistence, build, preview, and validation. The
author does not coordinate these operations with separate buttons.
An icon task uses PACK-43's asset preparation and validation branch instead
of component generation, build, and preview dispatch. Local icon packaging
and packaged preview use the acquired originals and safety checks. Review
asset-reuse rights before library acceptance.
Use these proposed task states; these names are not existing IPC commands:

| State | Visible result and reachable action | Transition |
| --- | --- | --- |
| Draft | Pack Chat gathers scope; the Pack Canvas shows confirmed answers and saved state. **Create Pack** confirms the collected scope. | Saving brief. |
| Saving brief | A real write is in progress. **Stop** cancels further task dispatch. | Preparing after save acknowledgement; Save failed on error. |
| Preparing | Check the saved revision and current evidence. For requested model assistance, also check the selected model and exact request disclosure. **Stop** remains available. | Working when the next operation is authorized and eligible; Needs your review for missing input. |
| Working | Show the actual current stage and completed events in Pack Chat: evidence preparation, planning, generation, saving candidate, build, preview, or validation. **Stop** remains available at every stage. | The next permitted stage, a review pause, a failure, or Draft ready for review. |
| Needs your review | Name the affected surface or icon, reason, and next action from PACK-41/42/43. Keep the task paused without dispatching dependent work. **Stop** remains available. | Continue after a local review; explicit **Send** for new model input; **Retry** after a resolved local failure. |
| Stopping | Stop new actions, abort cancellable work, drain active effects, and close task-owned preview activity. | Stopped after main acknowledges cleanup; remain blocked with **Retry cleanup** if cleanup is uncertain. |
| Stopped | Keep the saved brief, completed receipts, last valid candidate, findings, and unsent message. | **Continue creation** rechecks the current binding and disclosure; it never replays an old browser queue or consent. |
| Save failed | Name the failed write and last saved revision. Keep local work. | **Retry save**, **Review changes**, or the exit decision in PACK-40. No dependent operation starts before save succeeds. |
| Failed | Name the failed stage and retained result. | **Review findings**, followed by the specific correction and **Retry** or a new explicit Send. |
| Draft ready for review | The current candidate is saved and its successful preview is visible. Show each actual validation outcome separately. | Refinement, resolving acceptance findings, or exact-version review. This state is not library acceptance. |

If preview cannot run, show **Draft saved — preview blocked**, the actual
contents list, and its recovery action instead of claiming the gallery is
ready. A schema-valid model response alone is not task completion.

Intake uses PACK-37's disclosed Send and question-answer path before
generation. For model-assisted generation, Create authorizes the initial
generation request whose exact inputs are disclosed at that action. If
required eligible reviewed evidence is missing, save the brief and pause
before the evidence-dependent model dispatch.
After capture or changed evidence, show the
new exact request and use normal **Send** to authorize those bytes. Remove
the separate Send-preparation action and reviewed-request checkbox.
Preparing disclosure is local and automatic; Create or Send remains explicit.
Local continuation without changed outbound inputs needs no extra Send.

For initial creation, continue from a schema-valid generated candidate to
save, build, preview, and validation without a candidate-schema approval or
generic **Continue** action. Later refinement keeps its separate inline
draft-change decision. **Stop** remains operable while a stage's asynchronous
operation is pending; a general busy state must not disable cancellation.
Disable duplicate Stop requests while cleanup is already in progress.

A review pause names one action, such as **Review capture**, **Review rights**,
or **Select evidence**. It is not a generic "Continue" that grants all three.
Pack browsing retains ADR 0020's manual controls. This completion contract
does not enable Pack Chat browser control or an unspecified discovery
provider. When discovery is unavailable, offer **Add reference**.

Use actual main-owned events, not timers or simulated percentages. Keep
task state, save state, preview revision, and acceptance state distinct.
The author can type while work runs, but cannot start a second request.
Late results after Stop, owner change, or a newer revision cannot publish
a candidate, pass a check, reopen preview, or install a version.

##### PACK-39 — Put the gallery and Pack conversation first

The default workspace shows the Pack name, save state, task state, and
candidate review actions above a gallery and a separate **Pack Chat** pane.
Pack Chat sits beside the gallery at desktop widths. At narrow widths,
use the shared stacked canvas/chat layout without losing the selected
component, task, or unsent message.

The gallery contains a keyboard-accessible component list and a large view
of the selected component. Use human-readable component names. Keep fixture,
theme, scale, and reset controls with that view. Show findings for that
component or control beside it; show Pack-level findings in the candidate
header. **Review findings** opens all blockers, including those outside the
current component. Keep source, technical structure, file paths, and hashes
under secondary **Inspect** views. Inspection is a text-only view and never
requires the author to read internal IDs.
List every candidate component and let the author select each supported
render profile, including its theme and scale. The first component/profile
is an initial selection, not the only preview. Show the selected component
in the app-owned `WebContentsView` in the main gallery; preview status alone
is not a gallery. Close the prior view and drain its messages before
switching. Reject results for an older selection or revision.
For an icon collection, replace the component list with named icon tiles
and selected-icon review in the [live Icon Pack Canvas](#live-icon-pack-canvas).
Keep the same Pack Chat placement, save states, findings, and exact-version
review.
The accepted library inventory belongs on the Pack landing screen, not as
a competing panel below the active gallery.

For component Packs, before a successful build, show a named waiting or
blocked state and actual candidate metadata. Before a candidate exists,
show PACK-37's confirmed scope and unanswered questions in the Pack Canvas.
Keep the last successful preview after a newer build
fails, with its revision and **Showing last successful preview** label.
It remains available for local interaction, but cannot validate the newer
draft or supply a target chip for it. Current-target selection follows the
accepted binding rules above.

Pack Chat reuses the app's composer, model selection, attachments, Send,
Stop, activity, and inline review controls. Give it its own Pack-owned
history, request context, and lifecycle. Project and Home conversations
retain their own text and messages when the author enters or leaves Pack
work. Merely showing the shared Chat control must not route a Pack message
to either conversation.

Place refinement text and the optional current-component/control chip in
that composer. The initial task produces an unaccepted draft automatically.
A later refinement produces a proposed change set with a preview and an
inline accept/reject decision before changing the current draft. Keep draft
change acceptance separate from library acceptance. Support further
refinement without requiring library acceptance or a raw source edit.

References use their own canvas. The shared browser pane follows ADR 0020
and CAP-26; it is neither the gallery nor another Pack editor. Preserve the
page under the same owner when switching between gallery and References.
Keep trusted labels, findings, and actions outside generated preview code.
Announce state changes without moving focus. Preserve visible focus, selected
states, reduced motion, and keyboard access at 720 CSS pixels and 200% zoom.
Enabled input borders must have at least 3:1 contrast against adjacent
backgrounds. Evidence images in Send review must fit their container,
preserve their aspect ratio, and not cause horizontal overflow at those
width and zoom settings.

##### PACK-40 — Find drafts and leave without losing work

The Pack landing screen shows **Drafts** separately from **Accepted Packs**.
List saved brief-only workspaces and candidates by product/Pack name,
surface summary, saved stage, and saved revision. **Open draft** uses the
main-held workspace identity; the author never needs to read, remember, or type it.
Include loading, empty, and list-failed states with **Retry**. Opening a
missing or invalid draft reports that item and keeps the inventory usable.
Never turn a failed list/load into an empty-library claim.

Use the existing listing, brief-save, and candidate-save boundaries.
Extend durable workspace storage to retain reviewed/selected evidence
before generation and current validation after generation. Reopening retains
the saved work, not live Send consent or queued browser actions. Recover an
interrupted task as stopped and require deliberate continuation.
For icons, save the discovered inventory during setup and carry it into the
workspace under PACK-45. Reopening restores the inventory and summary
without restarting discovery or granting browser access.

Show **Unsaved changes**, **Saving**, **Saved locally**, or **Save failed**
from a main acknowledgement of the exact saved revision. A late save cannot
mark newer edits saved. A saved brief is a saved draft even before a
candidate exists. Draft persistence is not library acceptance.

Route every exit through one host-owned decision: editor Close, host Back,
Home/Project navigation, opening another Pack or project, and normal app
window close. Do not destroy the editor or clear its text first.
Show the exit decision before cancelling active work. While the decision is
open, keep the current task running and show its current state.

- If local changes exist, show one inline decision with **Save and leave**,
  **Discard changes and leave**, and **Stay**. Apply the same decision to an
  unfinished Pack Chat brief.
- **Save and leave** validates local edits, stops an active task, waits for
  cleanup, saves the current revision, then closes. A field error, failed
  save, stale owner, or uncertain cleanup keeps the workspace open and
  focuses the correction or retry action.
- **Discard changes and leave** stops active work and drains cleanup, then
  discards changes since the last acknowledged save. Keep the saved draft
  in the inventory. Leaving is not deletion of saved work.
- **Stay** preserves the workspace, unsent text, and active task without
  stopping or restarting it, and cancels the navigation. Begin task
  cancellation only after **Save and leave** or **Discard changes and leave**.
- With no local changes but an active task, show the same inline decision
  and state that leaving stops the task. With neither, close directly after
  confirmed resource cleanup.

Do not remember the discard choice. If library acceptance is committing,
wait for its result before leaving; do not report an installed version as
discarded. After a crash, reopen the last complete saved revision and report
the interruption instead of resuming protected actions.

##### PACK-41 — Reference to reviewed, selected evidence

Keep reference location, capture review, rights, supply purpose, and evidence
selection as separate state. Show the next action on the reference row or
its contextual Pack Chat card. Retain fixed host action controls; collect
data through contextual A2UI and bound Canvas state, not a static fallback
form:

| Current state | Next action | Result required before advancing |
| --- | --- | --- |
| Added URL | **Open in browser**. | A current Pack-owned page. Opening a page is not capture. |
| Page open | **Capture page**. For a state or scale gap, name the required surface/state/profile first. | Main returns actual bytes and provenance for that observation and owner. |
| Sign-in, access denial, or unavailable capture | **Open in browser** for manual sign-in/access, **Retry capture** after recovery, or **Add reference** for an alternative. | Fresh capture under the current owner. Native/driver absence offers **Save draft** while the capability is unavailable. |
| Capture awaiting review | **Review capture**, with available redaction, **Discard capture**, and recapture. | Inspect the actual bytes and completeness. Failed redaction discards the capture; a failed frame is not complete evidence. |
| Rights unresolved | **Review rights**. Show license/terms text, attribution, restrictions, and permitted supply purposes. | A main-owned rights record bound to those bytes. Unresolved rights remain unresolved; opening a page does not grant them. |
| Reviewed capture | **Select evidence** and associate it with the requested surface/state/profile. | Save the explicit selection, receipt, and suitability. A reviewed item is not automatically selected. |
| Selected evidence | **Review request** exposes the automatically prepared disclosure; normal **Send** authorizes model use. | Only reviewed, eligible, purpose-selected bytes reach the model. Local-review permission alone does not permit Send or asset reuse. |
| Missing, changed, or stale bytes | **Refresh capture**, **Review capture**, then reselect and use a fresh Send when needed. | New hashes invalidate dependent results. Never relabel an old receipt as current. |

An added address does not enter model context automatically. Bind captures
to the source reference and to the captured surface, state, dimensions,
DPR, and scale. Name what a representation establishes: a screenshot gives
appearance, not computed styles, original icons, or hidden control behavior.
Adding a reference after the brief saves both the reference record and its
binding in the current brief's `sourceIds` before offering capture. Publish
the new revision to the renderer and retain the binding on reopen. Failed
or stale writes must not expose a capture-ready reference or change another
workspace. The binding grants neither evidence selection nor model use.
Initialize the actual page-state value to **Default state**, matching the
displayed field. Typing or clearing that field updates capture availability
immediately without losing focus. Capture requires a nonblank state and
the current browser, reference, surface, and profile binding. Empty evidence
copy names the next action or actual missing capability; it must not claim
browser capture is unavailable merely because no evidence exists.

Capture redaction supports both pointer and keyboard input. Provide labelled
source-image pixel fields for rectangle position and size, with actions to
add, edit, remove, and clear masks. Apply the same rectangle bounds and
validation to both input methods. Show and announce mask changes, preserve
focus, and require renewed content review after any mask change. Both
methods save the same redacted bytes through the existing review boundary.
Discard or failed redaction must not save or send the original capture.

Where extraction is unavailable, name the missing representation and offer
an alternative permitted reference or **Save draft**. Synthetic fixture
captures remain test evidence, not product capture.

Allow evidence repair after a candidate exists. Main creates a new revision
and invalidates affected tests, preview, request disclosure, and acceptance.
The author must not create another workspace merely to add the missing
capture. Persist the repaired selection before resuming the task.

For Component Packs, the host-owned
[`pack_capture_evidence`](./sandboxed-pack-agent-tools.md#pack-capture-evidence)
tool captures the shared browser surface for a declared profile and links the
saved evidence ID to the matching candidate component. Use that link to clear
the matching `required-evidence` blocker for draft build and local preview
under PACK-38 and PACK-39. Keep the capture local and its rights unresolved
until the author reviews them. PACK-42 still requires separate rights and
product fidelity evidence for library acceptance. Use public or controlled
surfaces for this workflow; the agent never signs in to a real Azure tenant.

##### PACK-42 — Resolve each acceptance blocker

**Review findings** stays focusable even when **Review and accept** is
disabled. Show every blocker, its scope (Pack, component, control, or
profile), its actual result, and a reachable action. A result is **not run**
before execution, **blocked** when a prerequisite is missing, **failing**
after a failed check, and **passing** after a successful check with the
required evidence.
Show **stale** when inspected input hashes no longer match; this is a
freshness state, not a new serialized passing result.

| Gate or blocker | Reachable next action | Evidence that clears the blocker |
| --- | --- | --- |
| No candidate or invalid schema | **Complete brief**, **Continue creation**, or **Ask for a change** with the named schema finding. **Inspect** provides optional source repair. | A main-validated candidate; no model-supplied passing claim. |
| Missing/failed/stale build | **Review build findings**, then **Retry build** after a fix. | Successful output bound to current candidate/source/assets/runtime hashes. Build success alone does not pass controls or fidelity. |
| Preview not run or closed | **Open preview** when prerequisites pass. | The embedded preview reports ready for the selected component/profile; no inferred readiness from compilation. |
| Preview blocked by fixtures, assets, or unsupported profile/control | **Edit test fixtures**, **Review rights**, **Capture missing evidence**, or **Ask for a change**, attached to the named finding. | Valid labelled test fixtures, verified permitted assets, and declared supported controls/profiles. |
| Preview crash, timeout, lost owner, or incomplete cleanup | **Review preview findings**, **Close preview**, and **Retry cleanup**; offer **Retry preview** after cleanup and correction. | Confirmed cleanup and a fresh current preview. Keep the last saved candidate. |
| Controls not run, failing, or stale | **Run control checks** after current preview/fixtures are ready; failures offer the affected control and **Ask for a change**. | Recorded reset, payload, precondition, target, transition, and visible-result checks for declared controls. Clicking a control once is not a full passing check. |
| Product evidence missing, incomplete, unreviewed, or stale | **Capture missing evidence** opens the exact surface/state/profile gap in References. Follow PACK-41 to link local draft evidence and review it for acceptance. | Current reviewed product captures and source mappings, including required DOM/styles/original assets and 100%/125% comparisons. A URL, synthetic fixture, or screenshot alone cannot clear unsupported claims. |
| Rights or license missing/unresolved | **Review rights** opens the affected receipt/asset or Pack-level terms. **Replace reference** offers different evidence. | Stored permitted-use terms, attribution, restrictions, license files, and hashes for the Pack and its required content. Model-Send permission is not redistribution permission. |
| Fidelity threshold or required capture unavailable | **View fidelity requirements** names the missing threshold/capture and its owner; **Capture missing evidence** or **Save draft** remains available. | Approved per-surface thresholds and complete matching product captures. Do not invent a numeric threshold. |
| Fidelity not run, failing, or stale | **Run fidelity checks** after prerequisites pass. A failure opens the side-by-side, overlay/style/icon differences, and **Ask for a change**. | Current deterministic PACK-12/13 results and required DEC-7 findings. Neither a model grade nor an author override clears a failed deterministic test. |
| Isolation unavailable, unknown, or native acceptance pending | **Preview settings** shows the actual capability and PACK-28's explicit mode choices. **Save draft** and other review remain usable. | The isolated native gate and current runtime evidence required by ADR 0017. Non-isolated selection does not mark isolation passing or silently enable library acceptance. |
| Current work not saved or validation not durable | **Save draft** or **Retry save**. | Main acknowledges the reviewed revision, materialized package, and current validation records. |
| Changed inputs or stale acceptance review | **Review current candidate**; rerun affected checks and reopen exact-version review. | Matching candidate revision, package hash, evidence hashes, and current validation inputs. Preserve prior accepted versions. |
| Same version has different bytes | **Choose a new version** in exact-version review, applying PACKFMT-6. | A new valid version with fresh checks and author review. Never overwrite the existing accepted version. |
| Local library unavailable or install failed | **Retry library save** after storage recovery; uncertain writes first offer **Refresh library**. **Save draft** remains available. | Main verifies whether the exact record exists before retrying and commits one immutable version. Keep the prior library intact. |
| Required runner or capability absent from this app build | **View requirements**, **Add reference** where useful, and **Save draft**. | The missing implementation/runtime capability becomes available and produces real results. Do not show a working Retry for an absent runner or substitute a manual "mark passed" action. |

Choose the primary action from the earliest unmet prerequisite for the
current task. For local draft work, check the candidate schema, the required
evidence and fixtures, build, and preview. For library acceptance, also
require reviewed rights, current validation, a saved revision, and an
exact-version review.
List all remaining blockers; **Review findings** is never disabled
because another gate failed. Local review actions do not dispatch a model
request. **Ask for a change** fills Pack Chat context and waits for Send.

When all required gates pass for the saved current revision, exact-version
review shows the Pack name, version, and included contents/profiles. Main
binds the fixed host **Accept this exact version** action to the exact
package hash; the author does not read or compare internal IDs or hashes
to accept.
The action authorizes the library write for those bytes. It is separate from
task completion and
draft-change acceptance. A newer edit or evidence change invalidates that
review. A successful write shows the immutable accepted entry and returns it
in **Accepted Packs**; it does not alter a Demo pin.

Complete the main-owned path from reviewed product evidence and Pack-level
rights to measured validation records and an `executable-candidate`.
Persist the matching license files, check artifacts, input hashes, and
package inventory; save and reopen must retain a valid checked candidate
instead of requiring missing evidence, unresolved rights, or draft-only
status. Promote only after all required gates pass for the current inputs.
Renderer or model claims cannot create passing results. Preserve blocking
results and expose their PACK-42 actions when a check or runner is missing.

The existing component manifest requires a passing isolation record,
including when non-isolated preview was selected. Whether a future non-isolated validation
contract permits library acceptance is an open question below. Until that
question is resolved, keep acceptance blocked and offer draft recovery;
do not treat preview-mode selection as a validation result.
For icon-only artifacts, apply PACK-43's asset-specific gates and
recovery actions instead of inventing passing build/control/isolation records.

<a id="pack-43--standalone-icon-only-collections-proposed"></a>

##### PACK-43 — Standalone icon-only collections

**Local design approved — 2026-11-19.** Ahmed Sabbour approved local
icon-only creation, draft save and reopen, full-library shared-page intake,
asset validation, and exact-version library acceptance. Demo asset bindings
and direct reuse remain Proposed. Implementation, tests, live acceptance,
and deployment remain Planned. The author still decides on source
agreements, Pack rights, and each eligible Send to a model.

An icon collection is a Pack of one or more reviewed icon assets. It has no
component, authorable source file, screen, fixture, target, or control.
Do not create a dummy component, generated wrapper, or story to fit the
current component schema. Component Packs can still include icons and keep
their existing creation, generated-code preview, controls, and acceptance.
The approved local format is defined in
[PACKFMT-15–18](./product-pack-format.md#icon-only-collection-extension);
[ADR 0021](../architecture/decisions/0021-icon-only-pack-collections.md)
records the architectural choice.

**Create and save.** Start with the generic brief and **Icon collection**.
No story, project, edition, screen dimensions, or component fields are
required. Gather collection name, version, intended contents, and source
pages through contextual A2UI in Pack Chat, with two-way Pack Canvas state
under PACK-37 and CHAT-69 through CHAT-72. Do not open a static icon-start
form. CHAT-73 gates setup even when later icon packaging needs no model
request. Main retains the chosen content type; a model cannot silently
change it. Use the same stoppable task, durable drafts, exit decisions,
and separate Pack Chat. Asset retrieval, review, rights, materialization,
validation, and save produce real activity. Skip source generation and
component build. Model assistance, when used, follows
the existing exact-input Send boundary; packaging reviewed icons does not
require an artificial model request.

**Supply and package.** Add a permitted source file or retrieve original
icons through the authorized reference boundary. A page URL or screenshot
does not supply original icon bytes. For a draft build, validate the original
bytes and source provenance. Before library acceptance, review the content
and declare rights for the `pack-asset` purpose. Reuse the existing asset
records and their file/evidence links.
Main copies originals and creates the deterministic SVG prefix transform
under PACK-4–6. Keep both versions and their hashes. A model selects
permitted records; it never invents icon bytes, paths, or receipt authority.
Retain source revision/hash and attribution for each selected icon.
Apply declared file/count/byte limits to the requested collection. Report
the exceeded limit and retain the draft; never silently truncate the request
or claim that a partial collection is complete.

**Review and refine.** The primary Canvas shows the icon gallery and Inspector.
Pack Chat can propose selection changes or a
replacement source. Apply a change only through the existing draft-change
decision; keep source bytes unchanged. Replacement starts a new revision
and invalidates affected checks and exact-version review.

The app renders verified images through bounded, main-owned asset handles.
It does not inject raw SVG into the trusted DOM, evaluate Pack source, start
the generated-code preview, or fetch remote content for an icon preview.
Validate supported formats, byte/count limits, decoding, and SVG safety
before display. Reject scripts, event handlers, executable embeds, external
loads, and unsupported active content. A failed safety check leaves a named
finding and **Replace source** or **Remove icon**, not an isolation opt-out.

**Validate and accept.** `rightsComplete` gates `acceptPackVersion`, along
with current validation and the exact `packageContentHash`. Show
**Rights unresolved** and keep acceptance blocked while `rightsComplete` is
false. The saved `draftPackage` and safe local packaged preview remain
available. For acceptance, require schema/inventory integrity, non-empty
selected icons, safe display, reviewed source evidence, receipt and Pack-level
rights, and deterministic original-to-packaged icon identity checks.
Do not require screenshot thresholds, screen DOM/styles, fixtures, controls,
React builds, or generated-code isolation for a collection with no code.
Show those component-only checks as **Not applicable — icon collection**;
they are not passing results. Applicability follows the validated Pack kind,
not an author/model checkbox. A malformed collection cannot use this branch
to carry executable files or skip required checks. Keep incomplete work as
a draft; accept only the saved, currently validated exact package version.

| Collection blocker | Reachable next action | Required result |
| --- | --- | --- |
| No icons or only a URL/screenshot | **Add reference**, then **Select icons**. | One or more actual permitted icon assets. |
| Missing source bytes, receipt, provenance, or revision | **Review source** or **Replace source**. | Verified original bytes and source binding for each icon. |
| Unsupported/unsafe icon or failed decode | **Review finding**, **Replace source**, or **Remove icon**. | A supported asset passes safety checks before display. |
| Missing rights or asset-reuse permission | **Review rights** or **Replace source**. | Stored permitted-use terms, license, attribution, and selected purpose. |
| Identity transform not run, failing, or stale | **Run icon checks**, then **Review differences** or **Replace source**. | Current deterministic PACK-5/6 results for every icon. |
| Required importer, viewer, or validator absent | **View requirements**, **Add reference** for a supported source, or **Save draft**. | The actual capability and current measured results; no fake Retry. |
| Collection exceeds a supported limit | **Review collection scope** or **Save draft**. | An author-confirmed selection within the reported limit; no silently omitted icons. |

Save, stale revision, same-version collision, and interrupted library writes
use PACK-40/42 unchanged. Preview-mode settings cannot clear icon safety or
rights failures.

###### Live Icon Pack Canvas

**Scope and inventory amendment — 2026-11-24.** Acceptance remains Planned.

- **Scope.** Use a compact header with styled, inline-editable source label
  (`sourceLabel`), version (`version`), intended contents
  (`intendedContents`), and references (`references`). At workspace creation,
  normalize allowed reference URLs before deduplicating them. Show one row
  per normalized address. Show status badges for icon count, preview
  readiness, and rights state.
- **Shared state.** Bind the header and Pack Chat to one versioned task state
  under [PACK-37](#pack-37--gather-and-confirm-scope-in-pack-chat) and
  [CHAT-69 through CHAT-72](./chat-and-agent-ui.md#product-wide-interaction-contract--accepted).
  An edit in either view updates the other. Preserve both edits when
  revisions conflict and let the author resolve the conflict. A Canvas edit
  that affects active agent work stops that work. Preserve the edit and wait
  for a fresh disclosed **Send** before the agent continues.
- **Browser and file intake.** Show discovery, pending download approval, or
  active download as the current Canvas state. During download, show
  `intakeProgress.acquired` out of `intakeProgress.total` for
  `intakeProgress.sourceLabel`. Keep the composer's **Stop** reachable
  throughout active work. Show **Choose icon files** on the local intake path
  and enable it when `sourceLabel` contains non-whitespace text and no
  blocking action is running. During browser acquisition, show the browser
  task status in place of file-upload steps.
- **Gallery.** Use a visual thumbnail grid with category filter chips, live
  search, and keyboard-accessible named selection. Derive readable names
  from source metadata or filenames. Reconcile snapshot, progress, and
  filter changes in place. Preserve keyboard focus, text selection, and
  scroll position across updates.
- **Inspector.** Open a collapsible right-side **Inspector** for the selected
  icon. Show safe `<img>` cue previews at 16 px, 24 px, and 32 px, an
  **Original** / **Packaged** toggle, and source, rights, and finding
  metadata. Collapse the Inspector when no icon is active. Enable the
  packaged view when the current build has packaged bytes for the icon.
- **Rights review.** Open an on-demand sheet for a single icon or an exact
  group. Show the icons covered by the declaration and collect license text,
  permitted uses and restrictions, attribution, and the explicit content and
  reuse confirmations. Record the review for library acceptance. Keep the
  sheet closed during browsing and acquisition until the author opens it.

**Reuse in a Demo (Proposed).** Select an accepted collection and named icon
from the library for an authored icon/image position. Main resolves an exact
Pack/version/asset binding and package hash, not a `componentRef`. Use the
same immutable resource in multiple projects and editions. The authored
layout chooses placement; selecting a dependency does not invent a screen
or layout.
Missing, changed, or incompatible assets block the affected use with
**Choose another icon** or **Restore exact version**. Do not silently use the
latest version or a look-alike. A component Pack's existing fixture/control
mapping remains unchanged.

<a id="full-library-intake-from-a-shared-browser-page-proposed"></a>

###### Full-library intake from a shared browser page

Use the shared IconCloud browser page for the requested Azure Icons Pack:
one collection containing all 1,466 selected icons. This is a user-selected
source and scope, not a built-in Pack preset.

1. **Find and select.** In Pack Chat and its bound Canvas, show the source,
   named icons, and discovered and selected counts. **Select all** covers
   the complete discovered inventory across pages. Key each tile by
   `stableId`, so all 1,466 tiles remain distinct even when tiles share an
   SVG payload. Show `totalCount` as the tile count and
   `uniqueContentCount` as the distinct SVG payload count. Prefer a complete
   root grid. Remove trailing count digits from category labels, such as
   `Compute38` → `Compute`. Show `expectedTotal`, `countGap`, `partial`, and
   `unresolvedTargets` with the choices in PACK-45. Persist the inventory
   before approval; expose its summary as `discoveredInventory` in Pack
   agent context and `PackIconCollectionWorkspaceSnapshotV2`.
   If original bytes are unavailable, show the blocker and offer **Save draft**.
   Do not substitute screenshots or a manual import.
2. **Approve and acquire.** Show the exact selected set and source before
   the inline approval in PACK-45. One approval covers bounded
   batches for that set while the share, page, and draft remain current.
   Show progress as acquired originals out of the selected total. Match
   every original to the approved inventory. A failed or stopped batch,
   changed inventory, lost share, or exceeded limit leaves the last saved
   draft and accepted version intact. Name the failure and offer a retry
   with fresh approval when the source is available. Never mark partial
   intake complete or silently reduce the selection.
3. **Build and preview.** Follow PACK-45 to build the draft and prepare
   the local packaged preview after the approved acquisition. The rights
   state stays unresolved.
4. **Review rights.** The author accepts the rights change, confirms review
   of the content and terms, confirms permission to include the icons in the
   Pack, and selects **Record review**. Before offering group review, verify
   that the same terms apply to every member of the exact set. Show member
   names and count, terms, permitted uses and restrictions, and
   attribution. Review exceptions separately. Changed membership, original
   bytes, or terms invalidate the affected review. Sharing, selecting, and
   approving acquisition do not grant Pack rights. Pack-level rights still
   apply. Pack review does not authorize sending assets to a model,
   redistribution, or hosted use.
5. **Save, validate, and accept.** Save and reopen the draft with the exact
   selection, originals, and recorded reviews. Missing rights keep it a
   draft. After all icon checks pass on the saved revision, show its name,
   version, and complete icon count in PACK-42's exact-version review.
   Only the author's **Accept this exact version** installs it. Reopen the
   accepted collection and inspect individual icons and rights offline.

**Source terms for this request.** On its
[official Azure architecture icons page](https://learn.microsoft.com/en-us/azure/architecture/icons/#icon-terms),
Microsoft permits use of its published icons in architectural diagrams,
training materials, or documentation. It limits copying, distribution, and
display to those uses unless Microsoft gives explicit permission. The
download presents an agreement to those terms. The author decides whether
to accept any applicable source agreement; the app does not agree for them.
The Microsoft page establishes neither author consent nor the provenance
or terms of the IconCloud selection. Verify which terms apply to each
IconCloud original and whether they cover the intended Pack use.

See [PACKFMT-16–18](./product-pack-format.md#icon-only-collection-extension)
for capacity, evidence, and storage requirements.

###### PACK-45 — Inline Pack choices and icon setup handoff

**Product direction:** Accepted. **Implementation and acceptance:** Planned.

Pack Chat rejects filler such as `"placeholder"` and no-op
`set-source-label` or `update-brief` proposals. Main requests and validates
one corrected response. A reply that changes nothing uses
`changeSet: null`. If the retry fails, report the failure and preserve the
draft. See [Pack Chat tool guidance](./sandboxed-pack-agent-tools.md#mode-aware-tool-guidance).

1. **Ask in Pack Chat.** In Pack setup and both Pack workspace types, show
   a question and two or more named buttons when the author needs to decide.
   Use this card for ambiguous scope, partial discovery, and a decision
   about rights. Show each option's effect and what it sends to the model,
   including any follow-on request. For `answer`, `retry-discovery`, and
   post-download continuation, send just the selected option or actual
   operation outcome, plus current permitted scope and metadata. Local-only
   original bytes stay local. A Canvas scope edit before the click makes the
   card stale. Require a fresh disclosed Send.
   A button submits its choice without a typed reply or separate Send. Keep
   A2UI inputs that fill the composer separate from these cards. Render
   pending choices beside the assistant reply in the transcript, including while the
   **Browser** tab is selected. Record the author's choice there. This
   interaction applies to component workspaces as well as icon workspaces.
2. **Approve the exact download.** `pack_request_download` creates one inline
   card bound to the persisted inventory hash and tile count. Show the
   source, scope, selected count, and any gap before the author clicks.
   In setup, offer
   **Create icon collection and download** and **Skip download**. In the
   workspace, use **Download icons** and **Skip download**. For a partial
   inventory, offer **Retry discovery**, **Download N found icons** (use
   **Create icon collection and download N found icons** at setup), and
   **Skip download**. Show the source's total and difference when known,
   the discovered tile count, and any categories or pages still unresolved.
   Choosing the partial download narrows approval
   to those N icons. Retry runs discovery, not acquisition; Skip leaves the
   collected scope and any saved draft intact. With no icons found, offer
   Retry and Skip, without a download option.
3. **Create and carry work forward.** The combined button and Canvas
   **Create icon collection** use the same
   [handoff](#pack-45-implementation-handoff-proposed). The combined click
   confirms the shown scope and the exact download. Show the workspace and
   run that download once after the handoff commits. Save the inventory
   with the migrated scope and conversation so the workspace restores it
   after restart. Canvas Create confirms scope and carries the card forward
   unanswered with workspace labels.
   Wait for a separate download approval. Do not resend the initial chat
   message or repeat a valid discovery. When an intake has no pending decision,
   resume the outstanding requested inspection from its stored context.
4. **Continue the draft task.** After approval, the host runs `acquireIcons`
   for the bound inventory. On success, the runtime automatically runs the
   `pack_build` path for setup downloads and workspace downloads requested
   with build or preview. Save the resulting `draftPackage` and
   `packageContentHash`, and prepare the local packaged preview from those
   bytes. Show the actual acquisition, build, and preview states. Resume
   the original task once from the current workspace and acquisition
   result. Keep rights unresolved and apply PACK-43's separate acceptance
   gate. Report missing packaged bytes or other failures at the affected
   stage.
5. **Pause before rights.** Before `review-rights` or `capture-rights`
   advances a declaration, show the exact icons or capture, the applicable
   terms, permitted uses and restrictions, and attribution. Offer
   **Review rights** and **Leave rights unresolved**. The first option
   opens the bound review with the exact proposed details; the second leaves
   rights unresolved and continues other requested draft work. Replacing the
   target capture makes its old `capture-rights` card stale. Keep
   **Record review** as a separate author confirmation and preserve the other
   required confirmations. Ask for missing terms instead of inferring
   permission. An acquisition approval, Canvas
   Create, and plain chat text grant no rights. Keep library acceptance and
   publishing outside this continuation.

Use the browser transition and tool guidance in
[Sandboxed Pack agent tools](./sandboxed-pack-agent-tools.md#icon-grid-readiness-and-replay).

###### Icon draft repairs (Accepted)

The author's 2026-11-13 decision covered these five repairs. The
2026-11-19 local design approval above is separate. Implementation and
validation remain Planned.

The current icon editor keeps its snapshot separate from the component-only
Pack Chat path. Its file chooser does not update when the source name changes,
and its rights form appears before assets are available. These repairs use
the existing icon-collection, review, and library boundaries.

1. **Connect icon drafts to Pack Chat.** Creating or reopening an icon draft
   publishes its typed workspace state to the shared Chat host, including
   before files or a candidate exist. Show the collection name and a useful
   starting prompt. Keep its saved history and unsent text separate from
   component Packs, Home, and Project Chat. Main resolves the current icon
   workspace for request preparation, Send, Stop, and change acceptance;
   enabling the composer alone is insufficient. Reuse the existing workspace
   binding and Pack Chat lifecycle, with strict icon-aware response and stored
   change-set validation instead of a component candidate or dummy component.
   Send uses the disclosed brief, current selection/candidate, and permitted
   model context. Permission to include an asset in a Pack does not permit
   sending its bytes to a model. A reply without a change leaves the draft
   unchanged. Selection or source-replacement proposals require the existing
   inline accept/reject decision; replacement uses authorized intake and fresh
   source/rights review. Stop, workspace switches, and changed revisions reject
   late or stale changes. A failed request preserves the message and draft.
   Show a specific reason for unavailable Send; an open icon draft must not
   display **Open a Pack**. Follow the shared
   [Send and Stop contract](./chat-and-agent-ui.md#consented-outbound-request).
2. **Update file intake immediately.** Enable **Choose icon files** when the
   source name contains non-whitespace text and no blocking action is running.
   Disable it immediately when the name is cleared. Keep typing focus; no
   unrelated refresh or navigation is required. Explain that a source name or
   public URL identifies the source, while the file chooser supplies original
   bytes. Cancelling the chooser preserves the draft.
3. **Guide the current step.** Show the actual stage and one next action:
   add original icons → select and package the icons → preview and run
   icon checks → review rights → accept the exact saved version into the
   library. Follow the [live Icon Pack Canvas](#live-icon-pack-canvas) for
   browser and local intake. When selected assets exist, show contextual rights
   review through Pack Chat/A2UI and the bound Canvas; otherwise show how to
   reach that step. Put the missing prerequisite
   or active-work reason beside each disabled review, creation/check, or
   acceptance action. A saved draft, completed packaging, and library
   acceptance remain distinct states. Guidance never supplies rights,
   passing results, or acceptance.
4. **Keep checkbox statements readable.** Give icon-selection and rights
   checkboxes compact dimensions, with the remaining width available to label
   text. Keep the full label clickable, keyboard operation and visible focus
   intact, and every statement readable without clipping or horizontal
   overflow at 720 CSS pixels and 200% zoom.
5. **Align rights wording.** Label the field **Permitted uses and restrictions**
   and use **Add one permitted use or restriction per line** as its placeholder.
   Keep license text and attribution separate. Preserve the existing
   `restrictions` list and review requirements; this repair changes wording,
   not rights or stored-data meaning.

### Drift watch

- **PACK-17:** A scheduled drift watch re-captures each surface's reference
  pages and compares DOM structure, tokens, and icon hashes with the stored
  references.
- **PACK-18:** A structural change, a token change, or an icon hash change
  creates a drift report with the old and new captures. The drift watch never
  changes a pack on its own. A pack builder run can propose an update.

### Starter packs

**PACK-19:** The first version plans these starter packs:

| Pack | Surfaces |
| --- | --- |
| Azure portal | Shell, blades, inline "label : value" Essentials panel, create wizard, Azure Resource Manager (ARM) deployment progress, Cost analysis, access control (IAM), Kubernetes center, AI workload manager for AKS, Agent gateway, and Azure Arc. |
| Microsoft Foundry | Shell and the screens that demos need, such as the model catalog, deployments, and agents. The surface list is an open question. |
| Azure CLI and terminal | Windows Terminal with Cascadia Mono. Output recorded from real `az` runs in table, JSON, and YAML formats, templated with fixtures, with typing and progress animation. |
| Kubernetes tools | kubectl, Helm, Argo CD, and Grafana. |
| Collaboration | Microsoft Teams, Microsoft Outlook, and GitHub. |

- **PACK-20:** For the Azure CLI pack, each recorded output keeps the command,
  the CLI version, and the raw output. Fixture values replace only the
  recorded values that the fixture schema marks as variable.
- **PACK-21:** A structure check re-runs each recorded command against a
  sandbox subscription and compares the output's structure (columns, keys,
  and nesting), not its values. This check runs only against an allowlisted
  sandbox subscription. See [Live capture browser](./live-capture-browser.md#safety).

### Licensing

- **PACK-22:** Microsoft product UI recreations are for internal and field
  demos.
- **PACK-23:** Third-party marks and UI, such as Grafana, Argo CD, and Helm,
  follow their owners' licenses and trademark policies.
- **PACK-24:** Each pack contains a license file that states which terms apply
  to its content.

## Contracts and boundaries

- **Pack format.** The local package, manifest, compatibility, and later
  ZIP/Git exchange contract is in
  [Product Pack format](./product-pack-format.md). On 2026-11-16, Ahmed
  Sabbour approved PACKFMT-1–4, 6, 8, 13 and 14 for standalone local v1 (see
  open question 3). The other parts of that contract remain Proposed, and
  implementation that depends on them needs approval first. The later Demo lock,
  production recipe, published runtime, and dual-mode Demo Preview contracts
  do not block coding unrelated standalone creation. Pack preview uses the
  declared local control subset; it does not claim published-runtime
  compatibility. No approval of all five M2.1 contracts is recorded here.
- **Pack lock.** Each edition pins pack versions. A new pack version doesn't
  change an edition until the author updates the pin.
- **Stable targets.** Stable component/control IDs, `data-demo-target` values,
  typed operations, fixture/state schemas, and transition semantics form the
  Pack's public contract. Breaking any of these needs a major version.
- **Ownership.** Packs own surfaces, tokens, icons, control definitions,
  layouts/themes, Pack-owned references, and fidelity tests. Pack Creator
  owns candidate generation and review. Editions own fixture values, story,
  narration, choreography, and exact version pins.

### Preview mode source facts

The implementation stores an app-level preview preference and revision in
`src/main/pack-preview-settings-store.ts`. A valid persisted `enabled:false`
does not select a saved mode after restart. Each app session starts in isolated
mode. A missing capability, failed capability, or invalid preference blocks
preview rather than selecting non-isolated mode.
Trusted IPC in `src/main/pack-preview-settings-ipc.ts` and the preload API in
`src/preload/index.ts` expose preference changes. The renderer exposes a
**Pack preview** Settings category with a checkbox that uses this same
app-wide session preference and restores focus after it changes.

`src/main/pack-preview-launcher.ts` routes either selected mode to an app-owned
Electron `WebContentsView` and a bounded in-process framed pipe. The fixed
build worker stays under MXC. In `src/main/app.ts`, MXC, build-worker, and
split-preview `runtimeAcceptance` values are `accepted` for the Pack preview
path. The explicit non-isolated choice bypasses only the isolated
runtime-acceptance gate. The renderer remains sandboxed. This acceptance does
not approve M2.3, Pack capture, or full M2 acceptance.

### PACK-45 implementation handoff (Proposed)

Pipeline owns schemas, main, and the agent contract. Experience owns the
renderer. Use one choice renderer and one resolution path for both Pack
owners. Keep current A2UI input and unrelated change-set controls.

| Files | Change |
| --- | --- |
| `src/shared/pack-chat.ts`, `src/shared/pack-intake.ts` | Add a strict `PackChoiceSpecV1` with `question` and 2–6 options, each with a unique `optionId`, `label`, and `effect`. Accept the bounded effects `answer`, `approve-change`, `retry-discovery`, and `skip`. Add optional `choice` to `PackIntakeResponseV1`, `PackChatResponseV1`, and `PackIconChatResponseV2`. Add optional intake `changeSet` for `acquire-browser-inventory` and `acquire-browser-assets`, reusing the icon change schemas. Use one interactive card per reply: a supplied choice references that reply's validated change, or main creates the default approval card for acquisition and rights proposals. Persist optional cards on assistant messages in both state schemas. Main assigns `choiceId`, originating `requestId`, owner binding, and status (`pending`, `resolving`, `resolved`, or `stale`); it stores the exact change and hash as part of the proposal, not in the button. Old records without cards load as before. |
| `src/shared/pack-creator-ipc.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/pack-creator-ipc.ts` | Add `pack-creator:resolve-choice` / `resolvePackChoice` with `{ choiceId, optionId, owner }`. The owner is either `{ kind: "pack-intake", intakeId, revision }` or `{ kind: "pack-workspace", binding }` using the existing workspace binding. Return the current intake state or the current workspace snapshot and Chat state, tagged by owner kind. Publish progress and later state through the existing Pack events. Keep Canvas Create on `intakeCreate`. |
| `src/main/pack-creator-workspace.ts`, `src/main/pack-store.ts` | Validate the response, then bind the card to the committed scope or workspace revision and the permitted source. Bind a component `capture-rights` proposal and card to the target capture ID and byte hash. At resolution, look up the stored option and recheck owner, revision, change hash, and the live download source or target capture. Reserve the card before awaiting work; reject replay and forged IDs. Reuse `acceptPackChatChangeSetCore` and the existing icon service for the approved download. A rights approval opens review of the stored details. Close any parallel Apply path for a change owned by a pending card. |
| `src/main/copilot.ts`, `src/main/pack-creator-workspace.ts`, `src/main/pack-icon-collection-workspace.ts` | Use the revised strict schemas in the three `generate*Pack*Response` methods and the main response parsers. Follow [Sandboxed Pack agent tools](./sandboxed-pack-agent-tools.md#mode-aware-tool-guidance) and the PACK-45 disclosure rule. Send one owner-bound turn for `answer` or `retry-discovery`. After acquisition, use the resulting workspace binding and actual outcome to resume the original request once. Use `pack_build` → `buildForAgent` and publish the built candidate revision for local preview. |
| `src/renderer/index.ts`, `src/renderer/pack-creator.ts` | Render cards beside their assistant messages using the existing Fluent buttons. Invoke `resolvePackChoice` with the current owner and the two IDs; disable buttons while resolving and keep focus on the result or next card. Consume the migrated workspace and Chat together. Remove the renderer's `packIntakeContinuation` resend path. Keep the card visible from **Browser** and **Editor**. When the requested build succeeds, display the gallery for that candidate and use the packaged preview path; do not present an original as a built preview. |

Use one intake reservation for both Create paths. In
`createPackWorkspaceFromIntake` and `finishPackIntakeWorkspaceMigration`,
create one workspace, transfer the [browser caches](./sandboxed-pack-agent-tools.md#inventory-ownership-at-workspace-creation)
with `adoptIntake`, and save the discovered inventory, migrated transcript,
composer draft, and rebound card and change together. That save commits the
handoff. Clear intake after the commit. On pre-commit failure, keep intake,
restore its browser ownership and the card's `pending` state, and retry with
the same reservation.

Before `resolvePackChoice` awaits work for a download or model turn, publish
the active Pack request ID. Carry the ID and its cancellation scope from
`pack-intake` to `pack-workspace`. The composer's `#chat-send` (`aria-label="Stop response"`)
cancels inventory and named-asset downloads through their `AbortSignal`
and cancels the resumed turn. If a download stops partway through or its
source changes, mark the card `stale` and keep saved progress. Clear the
active ID when the operation settles.

When acquisition, `buildForAgent`, or another active-task operation commits
a workspace update, main advances that task's binding to the saved revision in
the same update. The turn stays active. An external or author edit still
stops the affected turn. A Canvas edit during the turn requires a fresh
disclosed Send.

Use the existing maximum transcript and change-set sizes. Associate a card
with the proposal's `changeSetId`; store the chosen `optionId` on resolution.
Main owns the approval, retry, and skip labels for acquisition and rights
cards. Reject an approval option without a matching validated change. Allow
retry for an unresolved discovery, including zero found icons. Keep the
original task and model bound to the continuation, and write the selected
answer or operation to the transcript. Replacement proposals make affected
pending cards stale. A plain chat reply is conversation, not a structured
decision. Resolve IDs against the
stored card; the choice request supplies no operation arguments.

### Bounded implementation handoff (Proposed)

Historical source baseline for the proposed handoff, before later Pack work:

| Existing source | Reuse and missing boundary |
| --- | --- |
| `src/main/copilot.ts:250–273, 362–390, 1294–1474` | Real SDK session creation and schema-constrained `sendAndWait`, selected-model/auth checks, timeout/cancel, and cleanup exist. Current sessions explicitly disable all tools; no Pack request/output schema exists. Add a separate Pack capability instead of turning generic tools on. |
| `src/shared/model.ts:18–22`; `src/shared/validation.ts:10–14, 260–299` | The Demo retains only `{packId, packVersion, componentId}`. Safe plain-YAML parsing exists, but there is no Pack manifest/bundle/library validator or resolver. Reuse parsing constraints, not the Demo schema. |
| `src/shared/reference-browser.ts:18–130`; `src/main/reference-browser.ts:22–26, 153–178, 274–291` | The existing browser has local PNG receipts, typed handoff/epochs, a synthetic observation driver, and project-bound ownership. It lacks standalone Pack ownership and real-page navigation/DOM/style/icon/frame extraction. This is the concrete Integrations dependency. |
| `src/main/resource-service.ts:18–89`; `src/main/retained-resource-files.ts:6–48` | Selected resource representations, byte hashes, and bounded retained-file reads exist. They are project-rooted; URL/Figma inputs provide only URL/public metadata and video is local-only for story use. Reuse safe representation/read helpers under a Pack-owned root; do not treat links as captured evidence or widen existing media Send. |
| `src/main/project-transaction.ts:31–68, 70–114, 136–156`; `src/renderer/fluent.ts:1–32` | Disk locking, staged verification/recovery, and the Fluent UI/React foundation exist. The transaction schema is Demo-specific, not a Pack store. Add a small Pack-specific verified write path and local primitive preview; no Pack library or component renderer currently exists. |

At historical baseline `19da5c4`, Pack workspace, storage, creator, and preview
host source exists. The normal app creates the workspace without a preview host;
the host's default MXC adapter also has no backend. The shared MXC runner and
Pack policy adapter exist, but normal preview wiring does not connect them.
The isolated gallery and native acceptance have separate acceptance criteria.

Pipeline is the single accountable owner of standalone Pack creation. Settle
the shared typed boundary first, then implement backend and workspace UI in
parallel. The following table records the original proposed implementation
scopes; some paths and types now exist.

| Owner | Deliverable and disjoint file scope |
| --- | --- |
| Pipeline | Define `PackManifestV1`, `PackCandidateOutputV1`, `PackWorkspaceSnapshotV1`, typed commands/events, evidence receipts and error results in new `src/shared/packs.ts`, `src/shared/pack-validation.ts`, and `src/shared/pack-creator.ts`. Implement orchestration/tools in new `src/main/pack-creator-service.ts` and `src/main/pack-creator-tools.ts`; workspace/library persistence in new `src/main/pack-store.ts`; trusted handlers in new `src/main/pack-creator-ipc.ts`. Own the minimal wiring in `src/main/copilot.ts`, `src/main/index.ts`, `src/preload/index.ts`, and `src/shared/ipc.ts`, plus backend/schema tests. Preserve existing M1 no-tool policies. |
| Experience | Consume the frozen shared boundary. Build the standalone brief, selected evidence and Send review, plan/activity, component/fixture editor, local preview under PACK-28, browser handoff controls, diagnostics, and library selection in new `src/renderer/pack-creator.ts`, `src/renderer/pack-preview.ts`, and `src/renderer/pack-creator.css`. Own the bounded entry wiring in `src/renderer/index.ts` and `src/renderer/index.html`, plus Pack UI tests. Do not own SDK calls, storage, capture execution, or acceptance decisions. |
| Integrations, only for the concrete browser gap | Extend `src/shared/reference-browser.ts`, `src/main/reference-browser.ts`, `src/main/reference-browser-ipc.ts`, `src/preload/reference-browser.ts`, and `src/renderer/reference-browser.ts`, with browser-only tests and the existing host/driver adapter only where needed. Supply standalone owner binding and permitted real-page navigation/observation/capture receipts to Pipeline. Do not build another Pack generator or browser. Live-site/native changes need their own bounded browser approval; offline boundary implementation need not wait for private Azure execution. |

`PackWorkspaceSnapshotV1` carries workspace ID/revision, request/session
identity, selected evidence receipts, typed plan/progress, candidate revision
and content hash, validation findings, and main-acknowledged browser state.
The saved brief retains the author's request, selected product/surfaces/tasks,
source IDs, and requested profiles. The model can propose missing details for
review within the current source and browser scope. A receipt identifies
its representation, byte count/hash, source/capture revision, review/rights
state, and permitted supply purpose. Typed errors distinguish unavailable
browser/driver, required evidence, unsupported action, denied permission,
stale identity, model/schema failure, reached limits, and persistence failure.
Commands carry the expected revision and relevant request/hash/epoch. Main
owns paths, credentials, consent tokens, tool dispatch, and library writes;
the renderer receives opaque handles and only the data needed for review.
Pack source/assets never become project `Reference.kind` values or hidden
model context. Do not require F1 SDK canvases to deliver this local workspace.

Minimum sequence:

1. Freeze the proposed v1 shared schemas, bounded tools, error/owner/Send
   boundary, and file split. Keep later production contracts out of this slice.
2. Pipeline implements the real SDK request and candidate/library path while
   Experience implements the workspace against that same boundary.
   Integrations contributes only the identified existing-browser gap.
3. Join the real paths: selected brief/evidence → bounded plan/tools →
   structured components → canonical package validation → saved editable
   candidate → preview and review under PACK-28 →
   separately authorized immutable library entry.
4. Verify deterministic offline contracts first. Run native/model/private
   Azure checks only under separate authorization. The first user test asks
   the same creator to build the author-selected Azure portal surfaces.

## Failure and recovery

For PACK-45, a stale choice shows the cause and the next action: review the
updated scope or share the source again and discover a fresh inventory.
When the workspace handoff fails, keep the intake and its composer. Retry
the handoff against the same reserved workspace, without repeating any
acquisition. When the handoff succeeds but acquisition fails or stops, keep
the workspace and its Chat. A new download requires a fresh inline approval.
Keep unmatched or uncommitted bytes out of the draft. Never resume from a
late result after Stop, owner replacement, or window close.

- A missing or lost Copilot connection pauses setup under CHAT-73, preserves
  answers and drafts, and shows the connection-required message. Keep
  existing local edits, save/recovery, deterministic checks, and icon
  packaging usable under their current gates. Reconnection requires
  deliberate setup continuation with current state and approvals; never
  replay generation or acceptance.
- If a reference page can't be captured because of sign-in or permissions, the
  pack builder stops and asks for author takeover in the
  [capture panel](./demo-authoring-pipeline.md#authoring-interface).
- If a generated component fails fidelity tests, the builder keeps the failed
  result and the diffs for review and doesn't add it to the pack.
- If drift watch can't reach a page, it records the failure and keeps the
  existing references.
- If isolation fails or is unknown, block default isolated preview and
  preserve the candidate and findings. Never automatically select
  non-isolated mode as recovery. Only the author's explicit mode selection can choose that path;
  it does not resolve or validate the failed isolation.
- A stale candidate, missing required evidence, unsupported control, or
  incompatible runtime/profile cannot enter the accepted library. Preserve
  the candidate and findings; the author can supply evidence or revise it.
- A missing or changed exact Pack version blocks demo compilation. Do not
  download another version, replace a pin, or change an edition silently.
- If the model returns invalid schema data, retain a diagnostic and the last
  valid candidate. A bounded repair request must disclose its inputs and need
  fresh Send consent. Do not replace the response with canned JSON.
- On capture denial, missing evidence, unsupported state/action, an unavailable
  browser/driver, expired sign-in, a model failure, or a reached limit, report
  the affected surface and next permitted action. Pause or stop the affected
  task without widening navigation, permissions, or model selection. Resume
  only from current evidence and the same valid binding, or start a deliberate
  new request. A declined mutation is not retried.
- A failed redaction discards the affected capture rather than saving or
  sending partial sensitive evidence. A frame failure cannot become complete
  evidence. An interrupted/stale run leaves no accepted library record; retain
  verified candidate files/findings for local reopening, not live consent or
  a replayable browser queue. Save failure preserves the prior version and
  names whether candidate persistence or library installation failed.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Component and icon setup require connected Copilot under CHAT-73 without making local checks or packaging model-dependent. | Disconnect before setup, during intake, and with a saved draft; assert blocked setup advancement, the connection-required message, preserved answers/references, and no host-authored offline fallback. Reconnect and require deliberate continuation with current readiness and approval bindings. Keep local draft editing/saving, deterministic validation, and icon packaging available under their existing guards, with no artificial model call or replayed creation/acceptance. | Planned |
| Portal and Foundry computed styles match measurements from captured references at 100% UI scale (current examples: 14 px body text, 32 px standard controls, and 24 px blade titles at weight 600). | Computed-style test per surface. | Planned |
| A surface with a literal color or size value fails the lint check. | Lint test with a seeded violation. | Planned |
| Every rendered icon is byte-identical to its prefixed harvested original. | Icon byte-identity test across all surfaces. | Planned |
| No two icons rendered on one page share a gradient, clip path, mask, or filter ID. | DOM test that collects IDs on each surface. | Planned |
| The differing-pixel ratio between a surface and its reference is at or under the pack threshold at 100% and 125%. | Image diff test per surface and scale. | Planned |
| The default isolated Pack preview SDK request explicitly denies egress, ingress, and host loopback. | Unit test inspects the request generated by the Pack policy adapter. | Planned |
| Default isolated preview requires native acceptance and never falls back to non-isolated mode. | ADR 0017's packaged local native acceptance passed 8 Windows tests with synthetic generated code. Focused preview checks passed 71. The author approved the isolated production runtime on 2026-11-18. Missing, failed, or unknown isolation still blocks preview without selecting non-isolated mode. | Accepted for isolated Pack preview runtime on 2026-11-18 |
| PACK-28: the build worker and its descendants stay inside MXC. | Run the [ADR 0017 synthetic packaged plan](../architecture/decisions/0017-isolated-pack-preview-helper.md#packaged-native-acceptance-plan). Verify fixed Node-mode worker startup, empty capabilities, exact filesystem lists, denied host-canary read/write, controlled egress/ingress, and IPv4/IPv6 loopback through worker and child probes. Use positive controls from the outside test controller. Supply no real Pack, project, or credential data. | Planned |
| PACK-28: browser JavaScript runs only in the embedded sandboxed renderer and cannot access network, host files, credentials, clipboard, other windows, or generic app IPC. | Inspect the packaged `WebContentsView` and minimal preload. Exercise request and non-request network probes, file/UNC/traversal/picker/drop attacks, synthetic credential/clipboard/window canaries, generic or forged IPC, navigation, popups, and embedding/input checks. Require no controlled endpoint connection or host action. Record that the renderer and its Chromium broker, GPU, and utility processes do not have MXC's filesystem, network, or UI boundary. | Planned |
| PACK-28: the embedded view displays and operates the selected generated component. | Render synthetic React components at 100%/125%, supported themes, and scales. Exercise click/type/select/reset, fixture changes, and expected local state. Require the DOM marker in the sandboxed renderer, not either main process, and matching build/revision/epoch bindings. | Planned |
| PACK-28: preview transport and lifetimes fail closed. | Inject invalid frames, inventory, hashes, MIME types, controls, bindings, floods, crashes, cancellation, and timeouts during build, transfer, and open. Require no late mutation or fallback, stopped worker and renderer processes, cleared session/buffers, removed scratch, and revoked URLs. Block replacement after failed cleanup until an owned retry succeeds. | Planned |
| PACK-28: isolated Pack preview production runtime uses an explicit reviewed gate. | Packaged Windows native acceptance passed 8 tests; focused preview checks passed 71. Production `runtimeAcceptance` changed to `accepted` on 2026-11-18 after author approval. Reject unsupported packaged Node mode, unknown confinement, or a network bypass. Forbid `--no-sandbox` and preserve the explicit non-isolated mode. | Accepted for isolated Pack preview runtime on 2026-11-18 |
| The Pack preview panel and Settings show and change one app-wide current-session preview-mode value, with no per-Pack override. Every app start begins in isolated mode. Non-isolated preview requires explicit author selection in the current session, shows a persistent warning without a confirmation step, and does not count toward MXC runtime acceptance. | Test that either control changes the same current-session value and both show that value. Verify the Settings checkbox keeps focus after its rerender. Verify app start selects isolated mode even with a saved `enabled:false` preference, and a non-isolated selection lasts only for the current app session. Select non-isolated mode from each control; verify that the warning stays visible while that mode is selected and no confirmation step appears. Verify embedded `WebContentsView` dispatch without the MXC runtime-acceptance gate, the worker still runs in MXC, the renderer remains sandboxed, there is no automatic fallback, and evidence and acceptance gates stay unchanged. | Planned |
| A surface missing a required fixture value fails to render and names the field. | Unit test with one missing field. | Planned |
| Renaming a `data-demo-target` fails the pack contract test unless the major version changes. | Contract test against the previous pack version. | Planned |
| A changed icon on a live page produces a drift report and leaves the Pack unchanged. | Drift watch test with a modified reference page. | Planned |
| A CLI structure check never runs against a subscription outside the sandbox allowlist. | Unit test with a non-allowlisted subscription. | Planned |
| Each pack contains a license file. | Pack contract test. | Planned |
| Pack Creator works without a story, project, or edition and produces a complete candidate from a saved brief and suitable selected references. | Fixture workflow through generation, mapping, isolated preview, validation, and hash-bound author acceptance; inspect the emitted Pack artifact. Leave the optional scenario empty. | Planned |
| A control's payload, precondition, next state, and visible result agree in Pack preview and a compiled demo. | Drive the same typed control sequence in both; compare state snapshots and fidelity captures. Reject an unknown control and invalid payload without mutation. | Planned |
| Changing a reference or candidate invalidates its acceptance; failed fidelity cannot be cleared by an author/model grade. | Mutate a selected capture and a component after review; inspect stale results and blocked library acceptance. | Planned |
| Editions in two different projects reuse one accepted Pack version with different fixture values and no cross-project mutation. | Compile both from exact pins, compare component/asset hashes, and inspect each edition's displayed values. | Planned |
| An accepted version declares and satisfies runtime/profile compatibility; source-specific facts are not generic defaults. | Contract/fidelity tests for declared profiles plus a fixture inventory check for required edition-owned values. | Planned |
| PACK-44 builds Packs with 1, 8, 16, and 64 distinct Fluent components without duplicating shared runtime output, while enforcing the 32 MiB output limit and type-only internal imports. | Build synthetic Packs at each size and total their unique emitted files. Confirm the selected component loads its shared chunks in the preview renderer. Build with type-only imports from both internal modules; require value imports to fail with module-specific `use import type` diagnostics. | Planned |
| Pack Creator uses real schema-constrained Copilot orchestration and adapts to different briefs (PACK-32/33/36). | Offline injected SDK/tool tests verify selected-model configuration, the strict response schema, real tool bindings, differing plans for differing inputs, bounded repair, no canned fallback, and rejection of unsupported effects. Persist, reopen, edit, and revalidate the emitted candidate; inspect original asset and provenance hashes. Use the real-app scenarios below for live model behavior. | Planned |
| Pack Creator reuses the existing browser without a Demo project and preserves trust/identity fences (PACK-34/35). | Offline controller/tool/IPC tests cover standalone ownership, missing driver/frame, out-of-allowlist action, takeover/return, stale revision/epoch, cancellation, late results, and newly captured bytes that need review before Send. Verify unchanged accepted library bytes after every failure. Use the real-app scenarios below for native handoff and Azure access. | Planned |
| The author can ask the real creator to build a selected Azure portal Pack. | Separately authorized native browser and real-model run, with author sign-in and selected private-site permissions. Inspect actual frame/DOM/style/icon/capture receipts, editable component/control behavior, strict saved package, validation findings, and local reopening without a Demo. Only current passing fidelity/rights checks plus hash-bound author acceptance can install the version. | Planned; no Azure capture or Pack produced by this specification update |
| Create starts one visible agent workflow and produces a reusable draft without separate generation buttons. | Exercise two standalone briefs using controlled tools, including an empty optional scenario; verify real activity, required consent pauses, reusable controls, independent test fixtures, and no library acceptance before review. | Planned |
| Normal-mode Pack refinements require inline acceptance without blocking draft iteration. | Create and preview an unaccepted draft automatically, then request and preview a refinement. Require explicit inline acceptance to update the saved draft, including with a remembered grant. Refine the unaccepted candidate again, then test stale owner/revision, late result, denial, and discard without overwriting the current draft. Require separate acceptance for library installation. | Planned |
| Pack actions appear in their approved surfaces without static workflow forms. | Exercise the host controls, contextual A2UI actions, and bound Canvas review in the placement table. Disable A2UI data collection for capture, rights, and evidence; assert a paused affected workflow with preserved work, not a static-form fallback. Check the revision-bound target chip, inline draft decision, candidate-header findings and hash-bound library acceptance, and separate Pack and Project conversations. Reject forged or stale A2UI actions. Verify destructive confirmations are inline, one-time, and never remembered. | Planned |
| References and browser have clear, separate workspace paths. | Add a URL before and after creation; open it in the shared browser pane under ADR 0020. Test canvas switches, native viewport visibility, keyboard focus, manual control, resize, close, stale ownership and recovery. No URL alone counts as capture evidence. | Planned |
| The gallery and Pack Chat preserve review boundaries during iteration. | Exercise live controls, a valid revision, a failed build, screenshot Redact and explicit Send, and a later chat change. Confirm the last valid candidate survives and no interaction grants evidence or rights. | Planned |
| Failures and missing permissions preserve work. | Interrupt capture, model, build, preview and save; verify named recovery, no automatic consent replay, no automatic switch to non-isolated preview, and preserved drafts. | Planned |
| The workspace makes task and candidate state clear. | Test save failure before creation, a review pause, a stopped run, and a failed newer build. Verify the author sees the correct next action, real activity only, the displayed preview revision, and the reason acceptance is blocked. | Planned |
| Pack authoring is usable with a keyboard and at narrow widths. | Test canvas tabs, browser takeover, focus return, Stop, unsent chat, and gallery controls at 720 CSS pixels and 200% zoom. Confirm status updates do not steal focus or create a trap. | Planned |
| Targeted changes and blocked states remain actionable without extra Send approvals. | Select and remove component/control targets; reject stale revision bindings while preserving text. After a newer build fails, keep the old preview interactive but reject target selection from it. With an existing stale chip, close the current-target list and verify it remains unchanged; then select a real component and control by keyboard. Check that the replacement chip shows names while its internal binding retains the exact IDs and revision. Change the draft while the list is open, remove a current target, and make current metadata unavailable; verify no silent retarget, invented target, message loss, or code execution. Make discovery unavailable, add a reference and resume only permitted work. Exercise each reference state and its next action, keyboard access to findings while acceptance is disabled, and the blocked gallery's real metadata. Confirm normal Send needs no second approval and no metadata view executes Pack code. | Planned |
| PACK-37 gathers missing scope in Pack Chat through A2UI and binds it to the Pack Canvas in both directions before generation. | Open New Pack without a product name, surface list, or references; keep Chat usable. Submit a broad request, answer focused questions through A2UI and typed replies, edit scope directly in Canvas, and confirm or revise proposed surfaces. Assert both views update and the next agent action uses the current permitted state; hold stale dependent work after edits during generation. Require the fixed Create Pack scope confirmation before generating a candidate. Cover reference collection before and after creation, icon setup and source/rights entry without static forms, optional references/scenario, multiple surfaces, duplicate/non-ASCII names, display-name edits, invalid/stale A2UI, scope errors, and a failed initial save. Preserve answers, references, stable internal bindings, and profile defaults; require persistence and exact disclosure before generation. Exercise create, reopen, target selection, inspection, recovery, and acceptance without author-facing IDs. Start from the Packs landing screen, share a page, and insert its `@` mention. Send one request, verify same-turn icon intent and one original request continuation after Create, and assert stale, failed, closed, or unshared tabs cannot become context. Verify that the user message appears and the composer clears before the response, supported values prefill the Canvas, at most one grouped A2UI card asks only the remaining choices, a two-part version becomes `MAJOR.MINOR.PATCH`, browser tools exist only while a page is shared, the draft is accepted, and a runtime failure keeps the exact message with Failed/Retry. | Planned; offline caller-level journey test in `test\pack-creator-workspace.test.ts` |
| PACK-38 joins confirmed-scope creation into one stoppable task with honest pauses. | Use normal Send or a CHAT-57 answer for each disclosed intake request. Disclose the exact generation inputs before Create. With controlled adapters, drive scope confirmation → saved brief → authorized initial generation dispatch, or a required-evidence pause and fresh Send → generation → save → build → preview → validation. Keep text-only scope questions usable when product evidence is missing; pause evidence-dependent generation. Require no separate Start, schema-approval checkbox, or candidate Continue. Stop while each stage promise is unresolved, including preparation; reject duplicate Stop, owner changes, and late results without mutation or consent replay. Keep capture, rights, redaction, provenance, validation, and publication gates unchanged. A blocked preview is not completion. | Planned |
| PACK-39 puts a real gallery beside an independent Pack conversation. | Select at least two components and both 100%/125% profiles; verify the selected embedded-view content, fixture/reset behavior, and matching theme/scale. Switch during pending preview and reject stale results after cleanup. Refine, reject/accept a change, fail a newer build, and inspect current/old labels and contextual findings. Preserve separate Home/Project/Pack messages, accessible selection, 720 CSS pixels, and 200% zoom. | Planned |
| PACK-40 lists and reopens every complete saved draft and protects every exit. | Save/reopen a brief, pre-candidate reviewed evidence, and a candidate with validation. Test loading/list/load failure. Run Back, Close, Home, Project, another Pack/project, and normal window close through Save/Discard/Stay. While work is pending, opening the decision and choosing Stay must make zero cancellation calls and retain text/task identity. Save/Discard must stop and drain before leaving; field/save/stale-owner/cleanup failures keep the workspace open. Preserve saved revisions and prior library bytes. | Planned |
| PACK-41 connects a real reference to selected, durable evidence without granting other permissions. | Add a URL after a saved brief; verify `sourceIds`, current revision publication, save/reopen, then capture with the visible Default state. Type, clear, and retype state without losing focus; check immediate button changes and accurate empty/capability copy. Test save failure and stale/foreign owners, then content review → rights/purpose review → selection → fresh Send. Cover failed frames, missing representations, changed hashes, and post-candidate repair. Synthetic evidence never passes product fidelity. | Planned |
| PACK-41 capture redaction works without a pointer. | By keyboard, add/edit/remove/clear rectangles on a scaled capture; verify masks, source-pixel bounds, rejected invalid rectangles, focus, and status announcements. Compare the saved masked pixels with pointer redaction. Mask changes invalidate content review. Discard, failed redaction, and stale capture binding save/send no original bytes. | Planned |
| PACK-42 makes every acceptance blocker actionable and retains exact-version acceptance. | Seed each blocker and follow its focusable recovery action. Drive controlled main-owned check/rights producers through validated package promotion, save/reopen, exact-version review, and library write. Deny not-run/blocked/failing/stale or forged results, absent runners, and non-isolated selection without required runtime evidence. Mutate evidence/source/profile hashes, reject a same-version collision, and interrupt installation without overwriting the old version. Native isolation and product fidelity still require their own recorded runs. | Planned |
| Website Pack inputs and Send-review images remain usable at narrow widths. | Measure enabled input border contrast against adjacent backgrounds at 3:1 or higher. At 720 CSS pixels and 200% zoom, show a wide evidence image in Send review and verify container fit, aspect ratio, no horizontal overflow, and visible keyboard focus. | Planned |
| PACK-43 creates, saves, reopens, reviews, and accepts a generic icon-only collection. | Use original icon assets through real materialization and library paths. Require zero components/source files and at least one asset. Package local icons without a model request, component build, or generated-code preview. Exercise every collection blocker and exact-version save. | Planned |
| PACK-43 icon drafts have working, workspace-bound Pack Chat. | Create and reopen an empty icon draft; verify its name, usable composer, saved history, and retained unsent text without a component candidate. Exercise renderer → IPC → main preparation/Send with a controlled model adapter, then reply-only, selection, and source-replacement responses through strict validation and stored change sets. Verify no mutation before inline acceptance, rejection preserves the draft, replacement requires actual reviewed source bytes, and library acceptance stays separate. Reject component-shaped/forged responses, unauthorized model-context bytes, stale revisions, and late results after Stop or workspace switches. Check failure retains text and switching between two icon drafts, a component Pack, Home, and Project Chat never mixes messages. Complete a real-app Send/response/review after implementation. | Planned |
| PACK-43 file intake responds to the source name without a refresh. | Type empty, whitespace-only, non-empty, and cleared names in a new draft; assert the chooser state changes on input while focus stays in the field. Check busy-state blocking, chooser cancellation, successful original-file intake, and the URL-versus-original-bytes explanation. | Planned |
| PACK-43 icon guidance identifies the current stage and next action. | Exercise no assets, assets with no selection, selected unreviewed assets, incomplete rights, running checks, failed/stale checks, a validated saved package, and accepted library state. Verify progressive rights disclosure and a nearby reason for each disabled review/check/acceptance action. Save/reopen midway; confirm the next step follows stored state and unresolved rights or checks still block acceptance. | Planned |
| PACK-43 checkbox labels stay readable and operable. | Check icon-selection and both rights confirmations at desktop width, 720 CSS pixels, and 200% zoom. Verify compact controls, full labels with no clipping/overflow, label-click toggling, keyboard toggling, visible focus, and unchanged text-field sizing. | Planned |
| PACK-43 rights instructions agree with their stored meaning. | Verify the exact label and placeholder, separate license/attribution fields, and one entered permitted use or restriction per stored `restrictions` item after save/reopen. Confirm blank required fields and unchecked confirmations still block recording rights; wording changes grant no permission. | Planned |
| PACK-43 saves and accepts one 1,466-icon Pack from a shared page. | Use a controlled page with 1,466 tile IDs, including tiles that share SVG bytes and icons outside the initial view. Select all and approve the exact inventory once. Verify both counts, then reopen the draft with the same inventory and preview the packaged bytes while rights remain unresolved. Record the rights, accept the exact package hash, and reopen the accepted version offline. Compare each original, derivative, source receipt, and license link with the expected inventory. | Planned; controlled fixture |
| PACK-43 never promotes incomplete or unauthorized intake. | Test duplicate or missing entries and changed identities at the same count. Reject direct acquisition without approval, approval made stale by navigation, revocation or a draft edit, and redirects outside the permitted origins. Stop or fail a late batch and confirm the last saved draft and accepted version are unchanged. | Planned |
| PACK-43 records rights for the exact icons and use. | Supply only the Microsoft terms link for IconCloud icons without evidence that the terms apply. Require unresolved rights and no inferred consent. Test verified shared terms, mixed or missing terms, skipped author approvals, and changes to group membership, bytes, or terms. Deny acceptance until all affected reviews and checks pass. | Planned |
| PACK-45 creates, downloads, builds, and opens a draft preview from one inline approval. | In `test/pack-creator-workspace.test.ts` and `test/pack-icon-collection-workspace.test.ts`, start in icon setup with a controlled discovery. Approve once. Assert one workspace, one download from the migrated inventory, unchanged history and unsent text, and one continuation from the actual acquisition result. Build and preview the same candidate. Leave rights unresolved, with no rights write or library acceptance. Repeat with Canvas Create; acquisition and the continuation wait for the carried card's decision. | Planned |
| PACK-45 validates choices and preserves work across failure. | In `test/pack-contracts.test.ts` and `test/pack-creator-ipc.test.ts`, reject invalid effects, forged IDs, stale revisions, duplicate clicks, and a legacy Apply for the same pending proposal. In `test/pack-creator-workspace.test.ts`, cover failed handoff, revoked sharing, a partial inventory, a stopped download, and late results. Verify that retry or Skip transfers no bytes and that rights review still requires the separate author confirmations. | Planned |
| PACK-45 renders decisions in both Pack Chat modes. | In `test/pack-creator-ui.test.ts`, use keyboard and pointer to resolve cards in setup and a workspace with **Browser** and **Editor** selected. Assert pending state and stable focus, no typed reply or separate Send, an unanswered card after Canvas Create, and a preview of the built candidate. | Planned |
| PACK-37, PACK-39, and PACK-43 keep the Icon Pack Canvas live. | Edit scope in Chat and Canvas, resolve a revision conflict, and create with duplicate normalized URLs. While filtering or editing, publish discovery, approval, and download progress updates; preserve focus, text selection, and scroll. Exercise composer **Stop**, local file intake with a blank source label, the three Inspector sizes and both variants, and single-icon and group rights review. | Planned |
| PACK-38 through PACK-42 use linked surface evidence for local Component Pack work. | On a controlled surface, capture evidence for a declared profile and link it to the matching component. Clear the matching `required-evidence` blocker and build and preview locally. Keep rights unresolved and library acceptance blocked. Reject stale bindings and stop at a tenant sign-in prompt. | Planned |
| PACK-45 rejects filler and no-op responses. | Return `"placeholder"`, an unchanged `set-source-label`, and an unchanged `update-brief` in separate turns. Each gets one validation retry. Accept a meaningful reply with `changeSet: null`; after a second invalid response, retain the draft and publish the failure. | Planned |
| Icon collection previews and validation use the asset boundary, while component behavior is preserved. | Reject active/external SVG, unknown kinds, invented receipts, stale checks, and executable files in a collection. Verify required asset checks and explicit component-check applicability. Run existing component schema/build/control/isolation cases unchanged. | Planned |
| An icon-only Pack is reused without a component dependency. | Pin one accepted icon by asset in two projects/editions, render its exact packaged bytes at authored positions, and reopen without a `componentRef`. Reject missing/altered assets and incompatible formats without replacing the old pin. | Planned |

### Real-app acceptance scenarios after UI readiness

After the UI is ready, the coordinator creates the following Packs through
the real app with Computer Use. These names are acceptance requests, not
built-in presets, seeded data, fixtures, or sample text in code or UI.
Use generic intake and actual references, generation, review, and saves.
Keep the optional scenario empty. Reopen each accepted resource from the library and select it for reuse
across projects and editions. The Azure Icons run ends at offline library
reopen; project reuse is a separate check.

| Acceptance request | What to verify | State or evidence |
| --- | --- | --- |
| Website Pack: Azure.com | Create and review reusable website content without a story, project, or edition. | Planned; real-app Computer Use |
| Product UI Pack: Visual Studio Code | Create and review reusable UI. The intended scope includes Light Modern and Dark themes, a shared title bar, activity bar, Explorer, editor/diff, Chat panel, status bar, and Foundry Toolkit view. | Planned; real-app Computer Use |
| Icon collection Pack: Fluent UI icons | Use PACK-43 through the real UI to select actual original icons, review rights and differences, save/reopen, accept an exact version, and reuse selected icons without components. | Planned; real-app Computer Use after icon-only implementation |
| Icon collection Pack: all 1,466 Azure Icons selected on the shared IconCloud page | Confirm the supported inventory and original-byte path, permission to acquire and retain originals for review, and applicable terms. Use PACK-43 in the real app and verify the accepted version reopens offline with every selected icon. | Planned; authorized live run after the open decisions below |

## Rollout and compatibility

Apply CHAT-69 through CHAT-72 to all Pack workflows, including the rights
and evidence forms named in the earlier handoff. Replace those forms
with contextual A2UI and bound Canvas review; keep the same host-held
decisions and validation records. The existing Pack-specific intake change
is part of this shared contract, not a separate interaction model.

The team builds the Azure portal pack first, because the most demos need it,
then the remaining starter packs. Pack versions follow semantic versioning.
The first implementation is the standalone creator, not a prebuilt Azure pack.
The first user test selects a bounded portal surface set from the saved brief;
it does not require all PACK-19 starter surfaces or the downstream film/site
pipeline. Saving a schema-valid candidate proves structured local output, not
native capture, fidelity, rights clearance, or author acceptance. Drafts remain
reopenable outside the accepted library.

## Open questions and decisions

1. What differing-pixel threshold applies to image diffs, and does it differ by
   surface type?
2. Which Microsoft Foundry screens does the first Foundry pack include?
3. **Resolved — 2026-11-16, Ahmed Sabbour:** Approved
   "Option 1: full standalone local v1 scope (Recommended)" in
   [Product Pack format](./product-pack-format.md): PACKFMT-1–4, 6, 8, 13 and 14.
   PACKFMT-11/12 and ADR 0017 remain Accepted. This approval unblocks shared
   validators, candidate save and reopen, immutable library installation,
   and exact-version acceptance records. Demo pins, including asset
   bindings, the production recipe/lock, published runtime controls,
   Demo Preview feedback, and ZIP/Git exchange remain Proposed.
   Implementation acceptance remains Planned. Questions 7, 8 and 9 remain
   open.
4. How often does drift watch run for each pack?
5. Which sandbox subscription runs CLI structure checks, and who owns it?
6. Do the Microsoft product UI terms allow a hosted demo site that people
   outside Microsoft can open? See
   [Render and delivery](./render-and-delivery.md#open-questions-and-decisions).
7. Which authorized source-discovery provider and query disclosure can
   support automatic reference discovery without widening capture or Send
   permissions?
8. Lead and Quality: does explicitly selected non-isolated preview remain
   draft-only until the isolation acceptance gate passes, or does library
   acceptance need a separately reviewed non-isolated runtime-validation
   contract? The current manifest and acceptance service require every
   validation record, including isolation, to pass. PACK-28 permits the
   preview choice but does not define alternate passing evidence.
9. Lead and Integrations: which exact terms/license record clears Pack-level
   rights for the first Azure portal Pack, and who supplies that record?
   Receipt-level rights and permission to send bytes to a model do not
   answer this question.
10. Pipeline, with Integrations: which supported read-only path on the
    shared IconCloud page provides complete enumeration, stable icon
    identities, and original bytes? Confirm the permitted page, asset, and
    redirect origins before a live run. Prefer an inventory the page already
    exposes to scanning rendered elements; without a complete supported
    path, leave the full-library request blocked.
11. Pipeline, with Quality: set the finite icon-only budgets in
    [PACKFMT-16–18](./product-pack-format.md#icon-only-collection-extension)
    before enabling full-library intake. Measure peak memory, disk use, and
    elapsed time for the complete fixture across discovery, save, reopen,
    validation, and installation. Adjust icon-only budgets, not the v1
    component limits.
12. Pipeline, with the author: which source and terms apply to each
    IconCloud original? Does that source require an agreement before
    acquisition? The author handles applicable agreements and separately
    reviews permission for the intended Pack use. Group review requires
    verified common terms; unresolved Pack rights keep the full selection
    as a draft. Review redistribution or hosted-use permission separately
    if either use is requested.

The [2026-11-19 local design decision](#pack-43--standalone-icon-only-collections)
settles the Pack representation and intake design. Questions 10–12 remain
open for live IconCloud use.

PACK-28 records the resolved preview-mode selection, session-only reset,
saved-preference handling, and warning decisions.
See [ADR 0017](../architecture/decisions/0017-isolated-pack-preview-helper.md).

Related decisions:
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md)
and [ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).
