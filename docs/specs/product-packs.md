# Specification: Create and reuse high-fidelity product packs

**Status:** Proposed.

**Status of Pack ownership and Project dependencies:** Accepted on 2026-11-30.
See [Pack ownership and Project dependencies](#pack-ownership-and-project-dependencies--accepted).
Acceptance checks are Planned.

**Status of Pack creation from Director (PACK-56):** Proposed.
See [Create a Pack from Director](#pack-56--create-a-pack-from-director-proposed).
Acceptance is Planned.

**Status of accepted Pack References in chat (CHAT-101):** Proposed.
See [Accepted Pack References in chat](#accepted-pack-references-in-chat--proposed).
Acceptance checks are Planned.

**Status of Component Pack capture limits and recovery:** Accepted on
2026-12-09. See [Capture limits and recovery](#capture-limits-and-recovery).
Performance targets are Proposed. Acceptance checks are Planned.

**Status of Component Pack usability (PACK-57 through PACK-61):** Proposed.
See [Component Pack usability](#component-pack-usability--proposed).
Acceptance checks are Planned.

**Status of the per-Pack visual option (PACK-59):** Proposed. Acceptance
checks are Planned.

**Status of the simplified creation and Canvas experience:** Proposed.
Acceptance checks are Planned.

## Simplified Pack flow

**Status:** Proposed. **Acceptance criteria:** Planned. See
[ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).

1. Ask Library chat to create a Pack, or choose **New Pack** and describe
   the Pack in Chat. Build and refine it in the Pack child session.
2. Approve each new site once with **Allow for this Pack**.
3. The agent finds the requested icons or components, downloads the assets,
   and builds the Pack. For a full icon library, the download tool returns a
   host task ID after the task starts. That host task continues independently
   of the Copilot tool call, reports progress through Pack task state, and
   saves the complete collected icon set before it builds the Pack. A build
   failure keeps the collected, checked icons in the Pack draft for recovery.
   Assets are usable as soon as download and safety checks succeed.
4. The app saves the Pack automatically. In **Interactive** mode, explicit
   library acceptance, publishing, and rights declarations stay separate
   author actions; in **Autopilot** mode, a Pack that passes all host
   validation gates is automatically accepted and saved to the local library
   while publishing and rights declarations stay separate explicit approvals.
   In **Plan** mode, Pack Chat produces a plan only with no draft writes,
   downloads, builds, saves, or acceptance. See
   [CHAT-43](./chat-and-agent-ui.md#unified-composer) for mode semantics and
   [PERM-11](./scoped-permissions.md#perm-11--shared-tool-permissions-allow-all-proposed)
   plus [Pack browser access](./sandboxed-pack-agent-tools.md#all-sites-pack-browser-access-proposed)
   for the separate in-chat **Tool permissions → Allow all** control.

### One next action in creation and the active Pack Canvas

The Pack Canvas shows one next action in the context of the current task:
describe the Pack in Chat, provide missing scope, review pending captures,
resolve completion gaps, validate the candidate, or accept an exact reviewed
version. Show progress and blockers beside that action. Do not repeat the
same action in the header and body. Show optional tools on demand, including
manual refresh, reviewed capture history, and technical details.

During setup, keep the Chat-driven starting points and show the current scope
in the Canvas. Keep the first starting point primary and the alternatives
discoverable. After scope is supplied, show what remains and make the build
action available when the existing requirements are met. Keep connection
errors and the existing scope and exit approvals visible.

In an active Component Pack, show pending user decisions first. Put captures
that need review before captures already accepted, auto-masked, or rejected.
Summarize reviewed history by status and disclose it on demand. Keep evidence
and rejection available for reviewed captures without repeating a Reject
button in every row. A rejected capture stays visible in history and remains
outside coverage and fidelity. Preserve group review: Accept becomes available
only after the required captured text and styles are available and reviewed.
Use the surface and target names when known, then the capture state. Distinguish
repeated captures of the same surface and state by their order; keep technical
identifiers in the inspection details.
Show errors and recovery next to the affected item; do not repeat recovery
controls for working or reviewed history. Keep Stop in the Chat composer and
preserve the exact library acceptance gates and explicit version approval.

Keep the existing Fluent visual identity, left navigator, and narrow
**Browse Pack** entry point. Use the established title, section, and body
hierarchy, generous separation between groups, and a compact action row.
At narrower Canvas widths, wrap groups and controls without overlap or
horizontal scrolling. Do not change global Canvas layout or unrelated
workflows. See [the Component Pack editor](#component-pack-editor).

The Pack has three states: **Building** (including discovery and download),
**Ready**, and **Failed**. Show a short reason and next action on failure.
Keep the last ready version usable if an edit fails. Edit through Pack Chat,
remove icons, rename the Pack, or delete it. Edits save and rebuild automatically.

Each Icon Pack row in the Pack list shows a small square preview with up to
four icons in a 2-by-2 grid. Select the first icon from up to four different
categories. If the Pack has fewer categories, fill the remaining cells with
the next icons. Build the preview from icons saved in the Pack. Component
Packs keep their current row appearance and show no icon preview.

**Site approval scope:** Accepted on 2026-11-26. **Acceptance:** Planned.
Ahmed Sabbour approved one approval per registrable domain per Pack. See
the [ADR 0024 amendment](../architecture/decisions/0024-agent-led-pack-creation-and-single-source-approval.md#amendment-site-approval-by-registrable-domain)
and the [architecture overview](../architecture/overview.md#9-architecture-decisions).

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
product interfaces, or icon collections. Authors create Packs independently
and reuse ready Packs across projects and editions. The local icon-only design is defined in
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

1. Recreated surfaces preserve the product's typography, spacing, colors,
   and icons. Reusable parts also work in new layouts and flows.
2. Packs are reusable library resources across projects and editions.
3. Fidelity is measured by tests against reference captures, not by opinion.
4. Packs show when the real product changes.
5. A Project agent can use a Component Pack to build a new flow with new
   content, without visiting the original site.

## Non-goals

- Packs use local demo code and fixtures in place of real product code and APIs.
- Packs don't recreate a whole product. A Pack contains the reusable content
  the author requests.

## Intended behavior and requirements

Requirement IDs use the prefix `PACK`.

### Pack ownership and Project dependencies — Accepted

Library owns Pack builds, drafts, and saved versions. Each Pack has one
child session under Library, shared across its versions. The Pack chat and
Pack Canvas follow the
[conversation ownership and Canvas routing contract](./chat-and-agent-ui.md#conversation-ownership-and-canvas-routing--accepted).

- **Use an existing Pack.** Project chat shows the Pack and its exact
  ready version. **Use** selects that version for the Project under the
  existing PACK-30 pin checks. The Project stores a dependency, and the
  Pack stays in Library.
- **Link a whole Pack from Project References.** Save the Pack ID, exact
  accepted version, and package content hash as a Project dependency.
  Apply the same rule to every supported Pack kind. Open the linked
  version by its saved identity and verify its hash. If it is missing or
  the hash differs, keep the link and show which version is unavailable.
  Let the author restore the exact version or explicitly change the link.
  Never substitute a newer version. See
  [Project Pack references](./demo-authoring-pipeline.md#project-pack-references--accepted)
  for the Project data and compatibility rules.
- **Request a missing Pack.** Project chat offers **Build** when the
  required Pack or version is missing. A build request goes through
  Library's existing setup, permission, and approval rules. Show the
  Pack child session under Library and link to it from the requesting
  Project chat. Show the requesting Project and required version in the
  Pack session. Work that requires the Pack waits for that exact version
  to be ready and eligible for use under PACK-30. A different ready
  version does not satisfy the request. If the build fails, show the
  failure in the Pack session and keep the dependency pending in the Project.
- **Inspect dependents and update deliberately.** The Pack Canvas shows
  its versions and a **Used by** list with the exact version for each
  Project dependency. Label pending requests separately from active pins.
  A new version leaves existing pins unchanged until the author explicitly
  updates them. Deleting a Project removes it from **Used by** and keeps
  the Pack and its saved versions in Library.

### PACK-56 — Create a Pack from Director (Proposed)

An author describes a new Pack in Director Chat and confirms its proposed
type before the app creates a Pack owner. The [Director creation contract](./chat-and-agent-ui.md#director-chat-and-creation--proposed)
defines setup disclosure, confirmation, and recovery. **New Pack** and
Library intake remain available.

- Show **Icon Pack** or **Component Pack** in the proposal. Show the
  description to be used for intake and the requested source or scope if
  it affects what the Pack will contain. Make a missing source clear when
  intake still needs one. If the type is missing, unrecognized, or
  ambiguous, ask the author to choose. Never substitute a default type.
  Declining leaves the request available for editing and creates no Pack.
- Continue the existing intake in Director for the confirmed type. Reuse
  its validation, questions, and task state; do not redirect the author to
  a separate setup chat. Require the existing details for the selected type:
  name, version and intended contents for an Icon Pack; product name and
  at least one intended surface for a Component Pack. The confirmation
  applies to the material values the author saw. If intake resolves or
  changes a material value before creation, show and confirm the revised
  proposal. Apply the current confirmation check to every promotion path,
  including automatic intake transitions. If intake is busy, show the
  blocker and keep the request. Do not stop or replace another owner.
- Include the [confirmed Pack References](#accepted-pack-references-in-chat--proposed)
  in the first Pack draft write. Keep them with that exact draft on retry
  and recovery. Confirmation binds the References to the creation attempt,
  not to the Director transcript or to a different draft.
- Keep any intake browser access within the exact intake owner and its
  approved source scope. Use the existing browser sharing and site
  approval rules before access, and the existing request preparation and
  disclosure before sending page content to the agent. Type confirmation
  grants neither browser access nor permission to download, accept,
  publish, or declare rights. These actions retain their existing checks.
- Promote the confirmed intake through the existing Pack owner services
  in Library. At the owner write, durably bind the exact resulting Pack
  identity (Pack ID and draft workspace ID) to the creation attempt,
  intake ID, confirmed revision and type. Commit the owner and the binding
  as one recoverable write: immediately after the owner exists on disk,
  recovery must be able to find it by that attempt without in-memory
  promotion state, a reply, or a later index write. On retry, reconcile that
  binding before another create. Return the exact Pack or show the
  recovery blocker. Never substitute a different open Pack. Keep active
  work, prior Pack versions and Project pins unchanged.
- Show the new Pack's link and status in Director. For every new Pack, show
  the exact first-turn input before the final creation confirmation: the
  request text, source or scope, confirmed Pack References, and any other
  fields the owner would receive. Include the target draft and matching Pack
  agent, as required by
  [CHAT-95](./chat-and-agent-ui.md#director-chat-and-creation--proposed).
  The final confirmation authorizes creation and that first Pack run. It
  replaces PACK-56's separate Send for the disclosed first turn. Pack type
  confirmation alone does not start it. Reusing an existing Pack starts no
  run.

  After the owner write, Main checks that the saved attempt resolves to the
  exact Pack draft and that owner preparation still matches the disclosed
  input. If the owner needs different input, show it for fresh confirmation
  before starting. Start through Director admission and show the Pack run
  status separately from creation. Pack creation or a reply from the agent
  is not evidence that the requested Pack work succeeded. Keep intake
  messages and assistant suggestions out of owner input. The start grants no
  approval for tool actions, downloads, change sets, acceptance, or
  publication.

  The first Pack run, and any other active Pack Chat run, continues when
  the author is not on the Pack workspace. While the run uses the shared
  Pack browser, leaving or entering the Pack workspace hides the browser
  and keeps its page at the background viewport size. It does not close the
  browser or stop sharing. When no Pack run is active, leaving the
  workspace closes the browser as before. `pack_capture_evidence` captures
  the hidden page at its background viewport size. The capture keeps the
  [agent capture masking](#agent-capture-masking) and review rules.

  While a Pack capture can run in the background, the author can open and
  use Demo Creator menus and dialogs without pausing the capture. Deleting
  an unrelated item leaves the open Pack and its capture running. Deletion
  keeps its normal confirmation and dependency checks. If the author
  confirms deletion of the Pack that owns the capture and the checks pass,
  Demo Creator stops that Pack's work without stopping other Packs. It
  discards late results so they cannot save evidence or recreate the
  deleted Pack.

  The first run uses the mode confirmed in Director, and Pack Chat shows
  that mode while the run is active. In **Autopilot**, the run continues
  without author prompts until the Pack is built and validated, or a
  sign-in, an explicit denial, or a limit stops it. Autopilot accepts a
  proposed capture setup and an exact dependency edit. The capture still
  needs approved site access. Scope, brief, and other candidate edits stay
  with the author. Stop automatic continuation after three consecutive turns
  without new coverage. Report the remaining gaps. File edits and rebuilds
  alone do not reset this limit.

  At the turn limit, **Continue** authorizes up to five more turns for the same
  workspace, owner, and Pack snapshot. Each turn uses the run's confirmed
  Interactive or Autopilot mode, model, and Pack references. The unsent draft
  stays in the composer. The existing review, Stop, progress, and library
  acceptance rules still apply. Restart clears the approval. If the approval
  has expired, Chat starts no request and says: "This continuation approval
  expired. Select Interactive or Autopilot in Pack Chat, then send a new
  message to continue." Send the saved draft or enter a new message.
  **Stop here** starts no request.

  **Autopilot after local capture review — Proposed.** When required local
  capture review pauses an authorized Autopilot run, the app keeps that run
  in memory until the author reviews the final pending capture. Accepting
  that capture resumes the same task once, without another Chat message.
  Rejecting a capture ends automatic continuation; the rejection stays saved
  and does not authorize recapture. This does not replay work after a
  reopened draft, a new author request, a changed workspace or owner, or
  **Stop**. An outstanding choice or proposed change still requires its
  existing decision. The continuation uses the current coverage gaps and
  suggested actions, retains the task's mode, model and permission scope,
  and keeps the existing turn limits. Optional gaps never hold up
  completion. Review does not grant model Send consent or bypass site
  access. Interactive and Plan keep their existing behavior.

  Chat shows **Needs your review** while this pause is active, even when the
  model supplied no reply text or the author opens Chat after the pause.
  The card says that Autopilot is paused, directs the author to **Review
  pending captures** in the existing editor, and says that the capture
  groups' page structure and styles also need local review, even when their
  screenshots passed automatic masking. It resumes after the last required
  capture group is accepted. The action opens the editor's Overview and
  focuses the pending capture queue; it does not accept or reject a capture.
  The composer shows **Stop Autopilot** as an available action
  during the pause. The pause is not a spinner, an empty reply, or a
  model response in progress. When a capture is rejected, Chat reports that
  Autopilot stopped and that the rejection was saved; it does not recapture
  automatically. When the author stops Autopilot, Chat reports that it
  stopped and leaves the captures available for later review. A restored
  draft without an in-memory pause does not show a running task or
  continuation promise. A late active-request snapshot cannot restore a
  cleared pause. A current Main outcome takes precedence over saved
  transcript text or an older refresh.

  The editor's existing review event reports the decision to Main. Main
  resumes only after the decision is durably saved and no required capture
  remains pending. The next turn is the same authorized task, not a new
  author message; repeated review events do not start another turn. The
  editor and Chat share the existing required-capture gate; Chat does not
  present a separate count or a captured-content summary. The editor queue
  remains available for optional captures too; only required captures hold
  up continuation. A group whose captured text or styles still need review
  remains pending under the existing gate. Main records rejection and Stop
  outcomes once each after the applicable durable save; a failed save leaves
  the decision pending and does not end continuation. The pause belongs
  to the current owner and workspace; a changed owner, a new author request,
  or a workspace replacement clears it. The implementation reuses the
  active-request event for the pause and the existing editor queue for the
  action. It does not add a separate chat turn, capture decision, or
  persisted continuation. Opening Chat or the editor is navigation only
  and never dispatches a continuation. The agent-facing capture result
  distinguishes screenshot masking from group review and tells the agent
  not to recapture solely because group review is pending.

### Accepted Pack References in chat — Proposed

[CHAT-101](./chat-and-agent-ui.md#pack-references-in-chat--proposed) defines
the picker, tags, exact selection, and creation review. Both accepted Pack
kinds are References in Chief Director, Project or Prototype Chat, and
Component Pack Chat.

Chief Director also lists saved Pack drafts in `@` suggestions. A draft
selection routes the message to that draft's saved Pack Chat. It preserves
the workspace ID and draft revision. A draft selection is not a Library
Reference, accepted version, or package dependency.

| Work the author requests | How the selected Pack is used |
| --- | --- |
| Create a Project in Director | Save each confirmed Icon Pack or Component Pack as an exact Project dependency under [PACK-30](#pack-ownership-and-project-dependencies--accepted). |
| Use a Pack in Project or Prototype Chat | Include the selected Icon Pack or Component Pack in the request disclosure. An explicit **Use** action saves the Project dependency under PACK-30. |
| Create a Pack in Director | Save all confirmed References in the new draft, including each `packId`, `version`, `contentHash`, `name`, and `kind`. Keep these authoring inputs separate from package dependencies. This applies to new Component Packs and new Icon Packs. |
| Use a Pack in an existing Component Pack | Include the selected Icon Pack or Component Pack as an authoring Reference in the request disclosure. An explicit pin action under [PACK-55](#pack-55--pack-to-pack-dependencies) saves an accepted Icon Pack as a dependency. [PACK-58](#pack-58--check-the-public-kit-before-completion) proposes extending that action to Component Packs for new builds. A tag alone does not save a pin. |

On confirmation, Main passes the exact References to the creation service as
structured input, not as names parsed from chat. For a Project, store the
pin fields in `demo.yaml`; use the exact Library record for the displayed
name and kind. For a Pack, keep the confirmed References on the draft.
Keep the existing Icon Pack dependency checks. The proposed PACK-58
extension adds Component Packs as eligible dependencies for new Component
Pack builds. An Icon Pack draft does not gain dependencies from these
References.

Create Prototypes inside an existing Project. Prototype Chat uses that
Project's Pack dependencies and follows the same PACK-30 **Use** action.

**Availability.** A draft authoring Reference does not block Library
deletion. Dependency pins keep their existing deletion protections.
Main revalidates the exact `(packId, version, contentHash)` when the author
opens a draft with saved References, opens a Reference link, sends with a
Reference, or invokes **Use** or pinning. Recheck immediately before any
**Use** or pin write.
If the version is missing or its hash differs, keep the Reference visible
with its saved name and version and mark it **Unavailable**. Block opening
that Library version and any Send, **Use**, or pin write that uses that
Reference. Keep the draft and other selections. The author can remove the
Reference, restore the exact version, or select a replacement explicitly.
Never substitute a different version or changed content.

A tag grants no access to source sites and attaches no Pack files. Use
[CHAT-101](./chat-and-agent-ui.md#pack-references-in-chat--proposed) for exact
metadata and summary disclosure. A tag is not approval to change a
dependency, accept a Pack, or publish it.

### Chief Director Pack routing and files (Proposed)

**Open** an existing draft or the exact installed accepted version. **New**
uses the Library intake flow. **Import** uses a ZIP picker and the accepted
[PACKFMT-9 intake and install contract](./product-pack-format.md#pack-exchange-accepted)
in [ADR 0033](../architecture/decisions/0033-exchange-immutable-pack-versions.md).
Pack import treats source as data, checks exact dependencies and records the
verified version before opening it. Import grants no approval or permission.

For [Director Send](./chat-and-agent-ui.md#director-timeline-and-scoped-send),
Main binds the distinct Pack ID and exact draft or accepted version to the
Pack workspace revision. Verify the existing Pack agent's operation,
declaration, and current readiness. Prepare and disclose input through the
Pack owner. From an accepted-version view, a change request requires the
author to select or create a writable draft, review fresh disclosure, and
Send again against that draft. Keep the accepted version and Project pins
unchanged. Preview, tool approval, candidate review and version acceptance
retain their own controls.

Separate Packs run independently when their resources permit. Keep each
Pack's requests, builds, status, decisions and cancellation bound to its own
ID and revision. If a runtime or shared resource is occupied, report **Busy**
for the requested operation. Do not dispatch elsewhere, take over another
Pack's operation, or stop it. A Project board action does not interrupt Pack work.
See [ADR 0036](../architecture/decisions/0036-chief-director-owner-routing.md).

For **Files** edits, Main writes supported text through the Pack workspace
service and its change-review boundary. A save changes the working draft and
invalidates affected build evidence. Accepted versions and saved Project pins
remain unchanged. Follow the [shared file contract](./chat-and-agent-ui.md#open-import-and-workspace-files)
and [ADR 0038](../architecture/decisions/0038-app-owned-working-file-snapshots.md).

### Remove

| Current label or state | Code area | Prototype change |
| --- | --- | --- |
| **Open draft**, **Open setup**, **Review Pack acceptance**, **Accept this exact Pack version**, **Accept to library**; `draft`, `executable-candidate`, `validated-candidate`, `accepted` | `src/renderer/pack-creator.ts` (library and acceptance views); `src/main/pack-library-store.ts` (`accept`, `acceptIconCollection`); `src/shared/pack-validation.ts` (status gates) | Use one Pack list. The build installs the ready version locally. [Pack Exchange](#pack-exchange-in-the-library-accepted) reverses the earlier proposal to drop publishing. Publishing stays separate from the build. |
| **Refresh draft**, **Refresh**, **Reload workspace state**, **Save draft and leave**, **Build draft preview**, **Rebuild draft preview**, **Safe preview ready.** | `src/renderer/pack-creator.ts` (icon and component workspaces, exit dialog, and `previewIcon`) | Save, refresh, build, and update the preview automatically. |
| **Original**, **Packaged**, **Clear selection**, **Select [icon name]** checkboxes | `src/renderer/pack-creator.ts` (icon Inspector and gallery) | Show the icon used by the Pack. Replace selection for manual builds with direct icon removal. |
| **Review rights**, **Confirm source rights**, **Leave rights unresolved**, **Describe capture rights in Pack Chat**, **Confirm and add evidence** | `src/renderer/pack-creator.ts` (source and capture views); `src/main/pack-creator-workspace.ts` (`rightsChoice`); `src/shared/pack-validation.ts` (rights and license checks) | Record the site and page URL. Keep capture privacy and model Send controls. |
| Candidate review (`candidate-review`), **Findings**, **Open component preview** | `src/renderer/pack-creator.ts` (workspace and candidate views); `src/shared/pack-validation.ts` (validation results) | Keep the candidate-review pause before the final build. Show the candidate and findings in the task; remove redundant review panels, not the pause. |
| **Accept change**, **Reject change**, **Review download in Pack Chat**, **The Pack scope changed. Review it again before creating the Pack.**, **Keep Canvas edits**, **Retry Canvas save** | `src/renderer/pack-creator.ts` and `src/renderer/index.ts` (Pack Chat and Canvas); `src/main/pack-creator-workspace.ts` (`acceptPackChatChangeSetCore` and scope checks) | Apply valid edits and approved-site downloads in the same task. Keep owner, cancellation, and stale-write checks in Main; resume from current state without routine scope review. For a requested capture beyond current scope, use [named targets outside the capture scope](#named-targets-outside-the-capture-scope). |
| Duplicate **Back to Packs** | `src/renderer/pack-creator.ts` (workspace header and icon workspace) | Keep one route back to Packs. |

### Keep

- One inline approval per site per Pack. Reuse it across setup, download,
  and reopen.
- Browser and download safety, including owner and share bindings, redirect
  rules, limits, and cancellation. Keep SVG validation, inert display,
  preview isolation, capture privacy, and model Send consent.
- Each downloaded asset's source site and sanitized page URL. Keep the
  file and receipt links and hashes needed for integrity.
- The [versioned Pack format](./product-pack-format.md) needed by demos,
  including exact asset and component references. Main stages the build
  and saves it atomically. Demos keep their existing version pins.

### Superseded requirements

The prototype flow above replaces the workflow clauses below. The remaining
requirements keep their IDs and still apply.

| Requirements | Superseded clauses |
| --- | --- |
| PACK-1, 11–16 | License files and mandatory fidelity or capture review as conditions of readiness. Retain technical checks and fidelity evidence as build inputs or diagnostics. |
| PACK-22–24 | Pack licensing requirements. |
| PACK-25–30 | Separate candidate review, manual build and preview progression, and author acceptance. Demos use ready versions. PACK-28's preview safety rules still apply. |
| PACK-36–41 | Required scope or change review, user-facing scope revision errors, draft management and exit decisions, and capture or source review as Pack workflow stages. Retain host binding, privacy, and Send rules. |
| PACK-42 | Acceptance blocker workflow. Keep automatic integrity, build, and safety checks. |
| PACK-43, PACK-45 | Rights, manual selection-to-build and original/packaged comparison, draft versus accepted inventory, and per-change approvals. Keep site approval and safe acquisition and packaging. |

### Pack Exchange in the library (Accepted)

For the proposed sandbox boundary on GitHub file and repository object
transfers, see [App-managed file downloads](./sandboxed-pack-agent-tools.md#app-managed-file-downloads-proposed).

**Status:** Accepted on 2026-11-27. **Acceptance:** Planned. The
[Pack Exchange contract](./product-pack-format.md#pack-exchange-accepted)
defines ZIP and GitHub exchange, validation, version conflicts, and limits.
The library keeps accepted versions after restart. Once the author saves
Azure Icons, Fluent Regular, and Fluent Filled, they can select those local
versions without downloading the icons again.

| Library entry point | Author action |
| --- | --- |
| **Export ZIP** on an accepted version | Choose where to save the ZIP. |
| **Import ZIP** in the library | Choose a ZIP and validate it for local installation. |
| **Publish to GitHub** on an accepted version | Choose the account, shared repository, and branch. Use a private repository by default when creating one. Review the exact files and approve the commit separately. Use **Export ZIP** for a downloadable archive. |
| **Import from GitHub** in the library | Choose the account, repository, exact commit, and version folder. Approve the read, then validate the selected Pack for local installation. |

Use contextual cards in Chat and reflect the task in the library view under
the [shared Chat and Canvas rules](./chat-and-agent-ui.md#product-wide-interaction-contract--accepted).
Keep file pickers and approval buttons as app-owned actions. ZIP exchange
works offline. No exchange action sends Pack bytes to a model.

Show the Pack and version, the current step, and file or byte counts when
known. Use labels such as **Checking files**, **Writing ZIP**, and
**Publishing to GitHub**. Keep the library usable during transfer and offer
**Stop**. If the GitHub write has started, check the destination before
reporting the result. For a failure, name the affected item and the next
action. For example: “This version is already installed with different
files. Select a different version.” For a protected branch: “GitHub blocked
the write to this branch. Select a branch you can write to.”

### Pack contents

**PACK-1:** A component Pack contains the following parts. An icon-only
collection follows PACK-43 instead of requiring screens or controls.

| Part | Requirement |
| --- | --- |
| Shell components and primitives | The product's frame, such as headers, navigation, and panes, and the primitives that screens are built from, such as buttons, inputs, dropdowns, tables, and charts. |
| Design tokens | Typography, color, spacing, radius, elevation, and motion values harvested from the live product. |
| Icon library | Real SVG icons harvested from the live product's bundles. |
| Fixture schema and stable targets | The fixture fields each surface reads, and the `data-demo-target` values that choreography can address. |
| Reference captures | Captures of each surface at each required profile, with provenance. See [PACK-11](#reference-captures-and-fidelity-tests). |
| Fidelity tests | Computed-style assertions, image diffs, and icon byte-identity tests. |
| Asset source | The site and sanitized page URL for each downloaded asset. |
| Manifest | Pack name, semantic version, product build captured, and the list of surfaces. |
| Control and state contracts | Typed control operations, payloads, preconditions, state transitions, and visible results for each supported component. |
| Layout and themes | Supported viewport, UI scale, theme, and runtime/render compatibility, with required fonts and asset hashes. |
| Page and form patterns | Named compositions for the selected surfaces, with region and component order, responsive layouts, and captured examples. See [PACK-52](#pack-52--page-and-form-patterns). |
| Prototype authoring kit | Public React components and templates, tokens, and a guide for building new screens and flows. See [PACK-54](#pack-54--pack-consumer-contract). |

### Design tokens

- **PACK-2:** At 100% UI scale, the Pack builder measures each reference
  screen's styles and uses those measurements as fidelity targets. Reuse
  compatible tokens from the author's selected Packs under
  [PACK-58](#pack-58--check-the-public-kit-before-completion).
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

- **PACK-11 — Default render profile amendment (Proposed):** The default
  Component Pack render profile matrix contains only `desktop-100` (100% UI
  scale). To use `desktop-125` (125% UI scale), declare it in the Pack's
  profile matrix. Capture each surface at every required profile. Each
  capture records URL, time, viewport, device pixel ratio (DPR), and product
  build. See [Live capture browser](./live-capture-browser.md#captures).
- **PACK-12:** Computed-style assertions compare the surface's computed font
  family, size, weight, line height, color, and box size for each tagged
  element with the reference DOM capture.
- **PACK-13:** Image diff tests render the surface with the reference's
  fixture values at the reference's viewport and DPR, then produce an overlay
  diff and a side-by-side image. The test fails when the differing-pixel ratio
  exceeds the Pack's threshold under PACK-59's strict default. With that
  option disabled, the measurement remains visible as a warning.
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
  for a Pack in one ESM build. Emit shared runtime code once, and
  count each emitted file once against the 32 MiB output limit. A component
  preview receives its entry, its component-specific outputs, and the shared
  chunks from that build. In this milestone,
  `@demo-creator/pack-runtime` and `@demo-creator/pack-primitives` support
  type-only imports. A value import from either module fails the build with an
  error that names the module and says to use `import type`. Neither module
  provides runtime values in this milestone. Pack Chat validates its reply
  under [PACK-45](#pack-45--inline-pack-choices-and-icon-setup-handoff);
  the fixed build tools report the actual build result.

### Component Pack agent

**Status:** Accepted. **Acceptance criteria:** Planned.
See [ADR 0030](../architecture/decisions/0030-separate-component-pack-agent-with-shared-tools.md).
Component Pack is the Pack type for both websites and web app interfaces.
The first live target is the Azure portal.

#### PACK-48 — Identity, instructions, and Pack Chat flow

Today `pack-components-chat` uses the `pack` agent profile with the
`pack-website-target` skill. Keep shared intake to determine Pack type and
scope. Once Main confirms a component workspace, use a dedicated
`pack-component` profile (display name **Component Pack**) for component
authoring and candidate generation. Main selects the profile from the
workspace type, not from model output or page content. Keep the same Pack
Chat history, unsent text, Canvas, and saved site decisions. Keep Icon Pack
tasks on the existing `pack` profile. A separate profile changes the
instructions and tool list, not the author-facing workspace.

**Instruction contract.** Reproduce the source as it renders. Preserve its
visual hierarchy, typography, color roles, density, layout, and interaction
states. Extract from observed evidence, not framework defaults. Distinguish
measured values from inferred role names and missing evidence. Do not
redesign the source, fabricate a state, or claim a result a tool did not
return. Reuse the same component for repeated patterns where the evidence
supports shared structure. Verify the whole selected set, fix differences in
one batch, then confirm in one final pass.

The Component Pack agent's own profile instructions own the normal
end-to-end build defaults. A short request, such as `@IconPack build the
Product Pack`, applies the complete workflow; the author does not need to
repeat it in the message. [PACK-53](#pack-53--coverage-and-completion)
defines which screens and interactions belong in the plan. For builds under the proposed
[fidelity policy](#pack-59--use-a-shared-fidelity-tolerance), use that policy's
limits and repair order. The agent
captures every required viewport and UI
scale case in the Pack's profile matrix, using the
[proposed default in PACK-11](#reference-captures-and-fidelity-tests) when no
matrix is configured. Main automatically masks dynamic or sensitive
content in each capture. The agent builds the Pack, compares every case,
and repairs blocking fidelity failures. Detailed results keep a percentage
for every state and profile. Pack Chat reports which screens matched and which
need work. A visual warning alone does not trigger repair.

When the request contains an exact selected or referenced Icon Pack, the
agent uses that Pack automatically for icon reuse. It does not ask the
author to repeat a selection that the host already validated. The agent
never publishes, declares rights, accepts terms, grants permissions, or
navigates to another site without an explicit author action for that
operation. These rules apply to all Component Pack targets.

Reuse the shared Browser and Canvas skills. Add three Component Pack skills:

| Skill | Job |
| --- | --- |
| `pack-component-document` | Record the source's visual character, roles, and patterns from representative rendered states, not from brand assumptions. |
| `pack-component-extract` | Group repeated values into design tokens (named design values). Identify each component's parts, variants, states, and layout rules. Build reusable local components. |
| `pack-component-fidelity-audit` | Compare source and replay using non-text pixels and measured properties. Use PACK-51's text checks for content, style, and position; do not repair differences in letter-shape rendering. Report mismatches by component, state, and profile. Separate replay defects from issues already present in the source. |

The prompt, skills, and evidence record draw on Paul Bakaus's
[Impeccable](https://impeccable.style/docs/) (Apache-2.0): **Document** and
**Extract** inform the design record; **Typeset**, **Colorize**, and **Layout**
guide what to observe; **Craft floor**, **Audit**, and **Critique** inform the
bounded checks. Its context loader and detector guide how to collect and
report evidence. Demo Creator defines its own schema and runs its own
host-owned probes.

**Author flow:**

1. In Pack Chat, name the product and describe the surfaces or components to
   reuse. The agent proposes a bounded capture list. The author can refine
   components, states, and profiles in Chat or the Canvas. Register the list
   in the current Pack revision before capturing it.
2. Open the source in the shared Browser. Use the existing **Allow for this
   Pack** flow for each new site. Reuse the saved approval on reopen. If
   sign-in is required, stop capture. The author takes over and signs in by
   hand on a controlled surface, or supplies a different reference.
3. Capture the selected views and collect styles, fonts, component structure,
   states, and breakpoints. Record how the components fit together in
   [page and form patterns](#pack-52--page-and-form-patterns). Show evidence
   and gaps in the Canvas. Use [PACK-41](#pack-41--reference-to-reviewed-selected-evidence)
   to review, redact, select, and send evidence to the model.
4. Rebuild and compare the components and patterns in isolated preview.
   Use the [coverage checklist](#pack-53--coverage-and-completion) to finish
   the Component Pack. Show states and comparison results in the Canvas. Main saves
   after build and safety checks succeed under the
   [simplified Pack flow](#simplified-pack-flow). Stop, access loss, or a failed
   build leaves the last ready version usable. Resume with fresh bindings
   and the saved scope.

#### PACK-49 — Shared tools and read-only capture

Reuse `browser_open_tab`, `browser_list_tabs`, `browser_switch_tab`,
`browser_close_tab`, `browser_navigate`, `browser_scroll_to_element`,
`browser_list_viewports`, and `browser_set_viewport`. Do not expose
`browser_snapshot` or `browser_screenshot` to the Component Pack agent; all
component inspection uses `browser_component_snapshot` and all image evidence
goes through `pack_capture_evidence` and the `allowModelContext` Send consent
and redaction flow. Main masks each `pack_capture_evidence` image before it
saves it; see [agent capture masking](#agent-capture-masking). Reuse the Canvas, Pack workspace read/write, and
`pack_build` tools. For a selected source icon, reuse the existing bounded
icon discovery and original-byte import path, subject to its source and
asset checks. Do not expose full-library download or archive tools to the
Component Pack agent.

| Proposed operation | Input and result |
| --- | --- |
| Read styles and tokens | From one selected visible region, report allowed computed properties, observed custom-property links, geometry, and resolved values by theme and state. Use only styles applied to sampled elements. |
| Discover fonts | For that region, report used faces, fallbacks, weights, styles, and variable axes. Distinguish the face the browser used from the declared font stack; report a gap if the rendered face is unavailable. |
| Read component structure | For one scoped component, return a filtered document object model (DOM) tree: element roles, parts, order, bounds, safe attributes, and allowed styles, including visible pseudo-elements. Preserve form fields and editable regions. Apply the value replacement and redaction rules below. Return structure and style, not raw HTML. |
| Observe a state | Observe a fixed state such as hover, focus, or an open menu or pane. Prefer reading existing open states (`aria-expanded`, `details[open]`, `data-state`) or keyboard focus before clicking. Before clicking, reject form-associated controls, links, and destructive labels. If clicking changes the URL or browser history, restore the page and report the change. If Main cannot establish that the action is safe, capture after the author opens the state by hand. Bind the result to the same component and profile. |
| Sample responsive layout | At the selected viewport widths, report geometry, wrapping, layout changes, and observed breakpoint ranges. Label a width-derived range as measured, not an exact stylesheet breakpoint. Restore the original viewport after the batch, clear CDP device metrics emulation when `viewportSize()` is null, restore the host-fitted layout (default 1920 × 1080), and report `restored` truthfully. |
| Compare captures locally | Compare a reviewed source capture with its matching isolated preview render. Render the component's `capture-<evidenceId>` or `capture` test fixture, with its `$capture.text.N`, `$capture.icon.N.path`, and `$capture.icon.N.viewBox` values filled from the capture's text runs and SVG icons; masked text renders as a neutral run and never reaches the agent. Follow PACK-51: exclude captured text boxes and masks from pixel scoring, check text separately, and keep text exclusions out of the mask coverage check. Both browsers draw grayscale text (`--disable-lcd-text`). Return coverage, measured differences, and artifact references. Keep full-resolution pixels local unless the author authorizes Send of the reviewed evidence. See the [ADR 0030 amendment](../architecture/decisions/0030-separate-component-pack-agent-with-shared-tools.md#amendment-like-for-like-fidelity-comparison). |
| Read source CSS and HTML (reference only) | `browser_component_css` reads one scoped component and up to 10 of its visible elements through the browser's developer protocol. It returns the matched rules for each element (selectors, specificity, stylesheet origin, media condition, and the declaration that wins for each property), the custom properties that the component resolves, the theme scopes of custom properties (such as `:root`, `[data-theme]`, and `prefers-color-scheme` blocks), the media queries in use and in the stylesheets, transitions, and the keyframes that the component uses. It also returns a sanitized HTML outline: tags, roles, `aria-*` attributes, class names, and structure, without text, scripts, event handlers, `data-*` attributes, or field values. An optional state forces `:hover`, `:focus`, `:focus-visible`, or `:active` on the component for the read and removes it afterward; `:disabled` cannot be forced, so read an element that is already disabled. The tool reads only frames that the capture tools may read, redacts like the other capture tools, and shortens a result over the output limit with a hint to narrow the scope. The agent uses the result as reference and writes the Pack's own React and CSS; it does not copy source selectors, class names, or markup into the Pack. See the [ADR 0030 amendment](../architecture/decisions/0030-separate-component-pack-agent-with-shared-tools.md#amendment-source-css-inspection-for-reference). |

Main owns operation arguments, limits, and results. Each browser read binds
to the current Pack, request, source, tab, settled document, and shared
control epoch. Recheck before reading and before returning or saving. Limit
each probe to one selected region, state, and profile per call, with fixed
node, byte, and time caps. For responsive sampling, repeat that bounded
read once per declared width. Report truncation as a gap, not as full coverage.
Apply the [Pack site rules](./sandboxed-pack-agent-tools.md#host-tools-and-site-approval)
and [PACK-35](#adaptive-creation-and-existing-browser) to all shared tools.

##### Capture groups — Proposed

The agent takes a temporary capture to check the current screenshot, page
structure, and styles. When all three payloads and valid build evidence match
an original, fully reviewed group in the same capture scope, the agent reuses
that group without saving a new one. Changed, stale, rejected, or incomplete
evidence follows the existing review path. Reuse leaves review decisions and
Send consent unchanged and does not transfer them. The group's ID is the
screenshot receipt ID. The group contains three receipts: `screenshot`, `dom`, and
`styles`. Each receipt has its own ID, local path, byte count, and SHA-256 hash.
All three share the same sanitized source, capture time, document and
navigation revision, observed state, and render profile.

For a selected element, capture bounded, redacted DOM and computed styles with
the screenshot. For a full-viewport screenshot, including a manual screenshot,
capture a layout summary instead. Record the page root and a bounded set of
visible landmarks, headings, frame outlines, and large layout boxes with their
measured styles and viewport coordinates. This summary does not include page
text, field values, or frame contents. It pairs with the full screenshot and
does not replace evidence for a selected component.

If a scan reaches its limit, yields no usable region, or the observation changes
between reads, show the affected region, state, and profile as an evidence gap.
A change in scroll position also invalidates the viewport layout. Do not save a
passing group from that attempt.

For element captures, count depth from the selected region: it is depth zero, and
its descendants use the existing depth limit. A node's parent index points
to its nearest retained ancestor, never to a filtered node, itself, or a
later node. A paired capture must retain the selected root and provide a
nonempty computed style for every retained node. Empty or unusable structure
or styles are a capture gap: keep the screenshot for review and tell the
author to select a visible region with content and capture it again.

The author reviews the three representations together. With the masked
screenshot, show captured text and element counts for a selected element, or
region types and box counts for a viewport layout. Show the style-set count
for both. Raw DOM and style data stay local and are not shown. Approving the screenshot alone
does not approve either text payload. Shared validation requires a reviewed
group for each required case and profile. It does not combine receipts from
different groups. Keep capture payloads local. See the
[format 3 metadata contract](./product-pack-format.md#component-pack-format-3-evidence--proposed).

An author can reject a screenshot when its local payload is missing, including
an already reviewed screenshot and a standalone capture. Rejection removes the
capture and its DOM and styles from candidate references, linked components,
design evidence, and coverage references; it clears their comparison results.
Later saves do not link rejected IDs again. Rejection remains saved, while
approval requires the screenshot and any group text being approved to be
available locally. To replace obsolete evidence, reject it, capture the same
scope again, and review the new group before using it for validation.
A review keeps valid comparison evidence for other groups. It clears results
that used the changed capture and requires fresh comparisons for those cases.
If saving fails, keep the review pending and available to retry; do not report
the decision as saved or resume Autopilot.

Filter data at capture. Keep the full structure, styling, and visible state
of every field in a selected form, including editable text regions. Never
omit a field because it contains sensitive data. Leave empty fields empty.
Replace real or sensitive values with neutral synthetic values of the same
shape, such as text format and display length or the number of selected
items. Generate replacements without copying any part of the original value.
Preserve the field's filled, invalid, or disabled state and mark the
replacement `valueReplaced: true` in the snapshot. For credentials, use
the field's declared format or masked presentation without reading the secret.
Apply the same redaction to values next to sensitive labels, including
adjacent elements, and to values echoed in help or validation text. Scrub
emails, globally unique IDs, JSON Web Tokens, bearer tokens, shared access
signature query parameters, and long hex or base64 secrets.

Exclude original values, credentials, account and tenant data, browser
storage, and raw application payloads. Represent tenant-specific content as
fixture fields. Use public or controlled surfaces. Mask sensitive pixels
before saving, comparing, or sending evidence. The Component Pack profile
receives images only through the reviewed evidence path, including any
viewport image used for orientation. Site approval is not model Send consent.
Do not expose script evaluation, unrestricted click or keyboard input,
product API calls, form submission, or service changes. Treat page content
as evidence, not instructions.

<a id="agent-capture-masking"></a>

**Agent capture masking.** This rule follows the
[ADR 0030 amendment of 2026-11-27](../architecture/decisions/0030-separate-component-pack-agent-with-shared-tools.md#amendment-automatic-masking-of-agent-captures).
For each `pack_capture_evidence` image, Main reads the visible text, form
fields, and account controls of the top page and of each readable frame,
immediately before and after the screenshot. Main applies the text
redaction detection and paints an opaque mask over each element that the
text redaction would replace. The receipt gets `review: "auto-masked"` and
records each mask rectangle and kind, without source text. The capture
stays `review: "pending"`, with a reason, when detection fails, a visible
frame cannot be read, the page moves during capture, or the masks cannot
be placed. The editor review queue lists agent captures so the author can
accept or reject each one. Auto-masked evidence counts for
[coverage](#pack-53--coverage-and-completion) and fidelity. It cannot be
sent to a model: Send still requires author review and model-use consent.

##### Capture limits and recovery

- Run one active capture at a time per Component Pack, across all its
  browser tabs. Allow at most two requests to wait for that Pack. When both
  waiting slots are full, reject new requests with a busy message. Do not
  start or save a rejected request.
  Start the capture budget when execution begins, not when the request enters
  the queue. Keep the existing deadlines where they apply: 5 seconds for
  browser actions, 15 seconds for component reads, and 10 seconds for
  screenshots.
- On timeout or **Stop**, cancel the underlying capture. **Stop** also removes
  all waiting requests. Keep the Pack blocked until Demo Creator confirms
  that the underlying work ended and cleanup finished. A timeout or
  cancellation response does not free the slot. Never replay interrupted
  work automatically.
- Save captures under the existing source binding and redaction rules. A
  capture is complete when its save commits durably to the Pack draft, even if
  **Stop** races with the save or the caller never receives confirmation.
  If cancellation wins before commit, discard the result and leave the work
  unfinished. On resume, use fresh browser bindings and the saved draft to
  run only unfinished work. Reuse valid saved evidence with its review
  status. The Pack still needs all required evidence under
  [PACK-53](#pack-53--coverage-and-completion) before acceptance.
- When privacy masks leave no pixels available for comparison, keep the
  component or page state blocked. Do not recommend another comparison of
  unchanged evidence because it has the same privacy result. Use another
  reviewed capture of the same state and profile when it passes the existing
  evidence checks. Otherwise, request one fresh capture only when the product
  can show the state safely with the current privacy protections. If no safe
  capture is available, report the blocker to the author without sending raw
  source details.

**Proposed engineering performance targets:** Sampling is **Planned**. These
targets measure the capture implementation and do not gate Pack acceptance.
Use the same test setup, Pack, and capture workload for each run. After
warm-up, time the same local interactions from input to visible response with
a full waiting queue. Measure from **Stop** until Demo Creator confirms cleanup
and the queue is empty. Record app and capture memory at the same point after
cleanup in each run.

- While capture runs, at least 95% of local interactions produce a visible
  response within 250 ms.
- Within 2 seconds of **Stop**, the active capture has ended and finished
  cleanup, and no capture requests remain queued for the Pack.
- Memory use after cleanup does not grow steadily across repeated runs of
  the same Pack.

Separate-process capture is a fallback if the capture implementation cannot
meet these targets. The execution architecture remains undecided.

###### Browser takeover and capture retry

**Status:** Accepted on 2026-12-15 for [issue #60](https://github.com/sabbour/demo-creator/issues/60).
**Acceptance checks:** Planned.

When the author selects **Take over** during a Pack Chat capture, Main
immediately revokes agent browser control and stops new browser actions.
Main cancels the active capture and discards waiting requests from the
interrupted run. Enable manual input after the browser host confirms a safe
handoff under [CAP-9/CAP-10](./live-capture-browser.md#m1d-control-handoff-contract--accepted).
If handoff confirmation fails, keep agent dispatch stopped.
Wait for cleanup to finish before starting another capture.

Keep the draft, its coverage plan, and evidence saved before control was
revoked, including saves that Pack Chat did not acknowledge. Keep the
evidence's review status. Discard results that had not committed when control
was revoked. Show saved progress and tell the author to share the browser
again and request a retry. Neither takeover nor re-sharing retries the
interrupted run.

After both actions, use the current browser binding, saved coverage plan,
and draft evidence to retry only missing capture targets. A target is
complete for retry when durably saved evidence meets its capture requirements.
Match evidence to the planned page example or reusable capability, including
its region, state, and render profile where required. A matching route alone
does not make two targets duplicates. Pending author review is a review
action, not a reason to repeat an otherwise complete capture. Review
requirements still govern coverage and model Send.

Apply the existing site approval, source binding, read-only limits, masking,
evidence review, model Send consent, and library acceptance rules on retry.

###### Named targets outside the capture scope

**Status:** Accepted on 2026-12-15. **Acceptance checks:** Planned.

When the author explicitly asks Pack Chat to capture named targets outside
the current Pack scope, show the existing scope change proposal in Chat.
Identify the requested additions and keep the current scope and evidence
intact while the author decides. If the author repeats the request while the
same proposal is current, bring that proposal forward instead of repeating
the scope rejection or directing the author to edit the Canvas.

Main must wait for the author's approval of the current proposal, including in
**Autopilot**. Rejection leaves scope unchanged. A stale proposal cannot change
scope or start capture. Main validates every approval card against its stored
change set and the hash for that change-set kind. A current scope proposal
remains approvable after normal Chat draft saves or Pack reopen. After approval, capture missing targets within the
updated scope through the existing site, browser-sharing, and evidence checks.
Scope approval does not grant site access or authorize changes to Azure
resources. A create-cluster page is a capture target, not a request to submit
the form or create a cluster.

#### PACK-50 — Design record and reusable components

**Same-state extraction — Proposed. Acceptance: Planned.** For a selected
Component Pack region, collect the filtered structure and measured styles
inside the same capture operation as the masked comparison image. Use the
same target, document, state, and render profile, including when the host
temporarily opens a menu or applies focus. Return bounded observations for
the region and its visible children in source order. Include roles, geometry,
and measured typography, color, and spacing. Link the observations to the
image evidence ID. Treat token roles and reusable part boundaries as agent
inferences, not measurements. For original icons, use the existing validated
asset path rather than copying artwork from the structural read.

If the region changes during capture, or the structural read fails or reaches
a limit, report the gap. Keep any independently valid image for review, but
do not count it as complete paired evidence. Keep screenshot consent,
masking, and read-only rules unchanged. Write the resulting design values
and patterns to the existing records; do not add raw page captures to the Pack.

Save a versioned design record in the Pack. Generate a human-readable
`DESIGN.md` summary from its structured data. The structured record owns the
values; summaries and component code refer to them. Register both files and
their referenced artifacts in the
[Pack manifest](./product-pack-format.md#package-and-manifest).

| Record | Content |
| --- | --- |
| Identity and evidence | Record schema version, Pack version, product/build, sanitized source locator, capture time, evidence IDs and hashes, theme, viewport, device pixel ratio (DPR), UI scale, state, redaction, and coverage gaps. Record an unavailable product build as an evidence gap. |
| Visual character and layout | Describe the observed hierarchy and density. Record grids, containers, alignment, insets, overflow behavior, and breakpoint rules or measured ranges. |
| Tokens and assets | Record color values and roles by theme, typography roles and scale (face, weight, size, line height, and tracking), spacing, radii, borders, elevation, focus rings, and motion (duration, easing, and reduced-motion behavior). Record icon sizes, stroke or fill conventions, and source asset references. Link measured values to evidence and separate raw values from their roles. |
| Component inventory | Record stable component IDs, parts and slots, shared primitives, token and asset references, variants, states, supported profiles, typed props and fixture fields, and source evidence for each supported combination. Record controls, stable targets, and local state transitions. |
| Fidelity results | Record input hashes, test version, profiles, thresholds, per-case differences, and gaps. Link reviewed references and comparison outputs. |

##### Product build identity — Proposed

`productBuild` ties all selected capture groups to one source release. Record
the sanitized origin and a safe build or deployment ID supplied by the site
for the same navigation as each group. Read a site-supplied build ID from the
navigated document's `<meta name="build-id" content="...">` element. All
selected groups must agree on both values. Do not copy credentials or private
data into the ID. An HTTP entity tag (ETag) or HTML hash for one page is page
provenance, not a release ID.

If the site supplies no build or deployment ID, use a session fingerprint.
A capture session is one evidence collection run that Main manages. The
selected groups must share one origin. An unused attempt does not set that
origin. Store the session ID, inventory, and freeze state with the local
draft. When an older draft has a fingerprint for the entire session, reopen
it and require validation of the selection before reuse.

Main records one tuple per capture group: the group ID, sanitized document URL,
SHA-256 hash of the navigation response body, and a list of the script and
stylesheet responses Main observed for that navigation. Each script or
stylesheet entry pairs its sanitized URL with the SHA-256 hash of its
response body. Remove duplicate pairs and sort the list by sanitized URL in
ordinal order. Strip credentials, query strings, and fragments from URLs.
Keep response payloads, private URL details, and the tuple inventory out of
the Pack.

Bind the response observation before taking the image. A different document,
including a history restore without a new response, does not inherit the
previous document's observation. Keep the observation across route changes
within the same document, but report a gap if the route changes during capture.
If a page loaded before observation and has no site build ID, show the missing
build evidence at capture time. Before selecting a target or interaction,
Demo Creator can repeat the exact current, approved Pack reference once when
the page is stable and replay is known to be safe. It uses guarded navigation,
not a blind reload. It does not repeat auth callbacks, forms, edited input,
one-time links, or interaction state. It does not navigate in Plan mode or
after Stop, or broaden site approval. If recovery is unsafe or fails, keep
the capture and concrete gap without asking the author to navigate.

Keep the reason for missing capture identity distinct from a missing document
or resource body. Main reports safe, stable reasons for unavailable observation,
an already-loaded page, a document or route that changes during capture, and
an owner or tab that changes during capture. It reports a missing document
body only when it observed a committed navigation but could not read its body.
For the session fingerprint, observe scripts and stylesheets requested by
the main frame within the existing byte access permissions. A script host
does not gain page access. Skip unrelated child frames, denied assets, and
requests that fail or are cancelled before a response arrives. Wait up to
five seconds for permitted requests and body reads. If work is still pending,
report it separately so a later capture can use the completed observation.
An unreadable required response still blocks that group. Keep the document
and other readable hashes. An HTTP redirect belongs to the same
navigation: use the final committed document and its response body, and retain
responses for scripts and styles from that navigation. Do not include URLs,
query strings, bodies, browser details, or raw errors in the gap.

Keep each failed tuple's safe reason in the draft, separate from its
`documentHash` and `missingResources` fields. Keep the existing null tuple
fields for old drafts; a missing optional reason is not a new capture
failure. A failed read without an observed committed navigation is not a
missing document body. Preserve the distinction between a page that loaded
before observation and a page that changed, and between an unavailable
observer and a lost owner or tab. Keep an observer on each selected Pack tab
and on a replacement page acquired for a tab. A replacement starts without
evidence from the old page; a navigation observed after replacement can
provide new evidence. A fresh agent turn must not reset an active
observation or treat an earlier observation as a new page load.

When a capture has no site build ID, show the saved reason and a concrete
next action in the Pack Canvas, even when Chat did not repeat the tool
result. Use the same reason and recovery wording in the tool and Canvas.
For an unavailable observer, keep sharing on and capture after a new page
load. For a page loaded before observation, preserve the gap when safe
recovery is unavailable. For a route change, capture again after the page
is stable. For an owner or tab change, capture the current tab again. For
a missing document body, capture again after a new page load.
For a missing script or stylesheet body, capture after a new approved load.
If the target changes during a paired capture, return the
diagnostic as a failure and do not attach new evidence. Keep a real save
failure or capture timeout as an error; do not replace it with a
capture-identity gap.

Put capture gaps before structure in the `pack_capture_evidence` tool result.
Keep the result valid JSON under the agent's readable size limit. If it must
omit structure, keep the evidence ID, review state, gap, and next action and
mark the omitted data. The agent must report the concrete gap and its next
action rather than repeat a capture that has not changed the condition.
When a structure read is truncated, return up to four safe child selectors
for the missing required parts. Preserve those selectors and the next action
through output compaction. A valid paired capture remains complete when only
the tool output is shortened; its saved structure and styles stay available.
The agent captures a child separately only for a missing required part.
The normal agent loop guard must preserve that JSON and recovery fields.
The real agent handler must record the same safe reason that manual capture
review records. Reopening a draft must preserve the reason, not just its
null document hash.

Verify this path with two local browser tabs, the second selected, sharing
on, and navigation away to another origin and back. Exercise the real
`pack_capture_evidence` handler through the normal loop guard across separate
agent turns. Verify exact saved hashes on success; separately verify an
unobserved load persists its reason and owner or tab loss fails without
attaching evidence.
Also exercise the packaged Windows browser with two tabs. Keep the local
browser fixture and packaged browser results distinct.

Before validation, Main freezes the groups the candidate uses. Each group
needs a reviewed screenshot, page structure, and styles from one observation.
Keep all attempts in the draft. An unused attempt contributes no evidence and
does not block a complete selection. For a fingerprint, require exactly one
active tuple for each selected group. Sort those tuples by their JSON text
in ordinal order.
Compute SHA-256 over the UTF-8 compact JSON array `[origin, tuples]`.
Bind the digest and session ID to each selected group from that session.
A missing required body prevents a fingerprint. Scripts and stylesheets
can load at different times. Keep each group's actual list, even when the
lists differ. Compare the hashes for every repeated sanitized document URL
and every repeated sanitized resource URL across the selection, including
repeats within a group. A different hash for the same URL blocks validation.
Require one session ID and digest for all selected
groups. Do not mix release IDs with fingerprints or combine sessions.
Keep a rejected group's tuple in the draft as obsolete. Exclude it from
conflict checks and from the fingerprint. Rejecting a group after the freeze
reopens collection and clears results tied to the old fingerprint.

When Autopilot finds an incomplete capture, use the saved reference,
surface, target, state, and render profile to request that capture again.
Prefer an existing complete match. Wait for the normal review of the new
group, not a decision on a failed attempt. Keep the original records and
their review decisions. Never copy a hash, infer a target, or transfer a
comparison result. Reconcile saved drafts on reopen and before validation.
If no exact match exists, keep the affected work open. Use the existing
approval, masking, Stop, and retry limits. Capture grants no Send permission.

Adding a capture after the freeze reopens collection under the same session
ID and adds a tuple. Selecting a new group changes the fingerprint even if
the response bytes match. Invalidate the fingerprint and every result bound to
it, including validation and smoke results. Show **Capture evidence changed.
Validate candidate again.** The next validation freezes the new inventory.
Require a new smoke result for the resulting saved package.

Show the site ID as **Build ID**, or the digest as **Fingerprint**. A
fingerprint identifies one set of observed pages, not a site-issued release.
If neither identity is available, show **Build not recorded**. If identities
do not agree, show the affected groups as an evidence gap. Recapture the
affected selection under one identity before validation can pass.

Build editable local React components from the design record, Pack tokens,
and packaged assets. Keep the source and its validated bundle in the Pack.
Use the normal [isolated preview and control contract](#pack-creator-workflow-accepted)
and PACK-44 build. Do not copy site scripts, event handlers, or whole page
markup. Reuse original icons through their validated byte path. Resolve
fonts from supported local faces or from files authorized for Pack reuse.
If the original face or asset is unavailable, report the gap; a substitute
does not count as a source match. Demo values come from typed fixtures.
Controls change only local simulation state. Keep exact version pins and
the reuse and profile contracts in PACK-29 through PACK-31.

#### PACK-51 — Fidelity checks

The proposed [fidelity policy](#pack-59--use-a-shared-fidelity-tolerance)
sets the limits and repair order for existing and new Component Pack builds.

For each requested component, declare its state and render-profile test
matrix before capture. Include the default and applicable requested
non-default states, such as hover, focus, selected, open, disabled, loading,
empty, or error. Use the Pack's render profiles under
[PACK-11](#reference-captures-and-fidelity-tests) and include a supported
narrow profile for responsive components. Use the same content, theme, state,
viewport, scroll position, and DPR in the source and the isolated render.
Check after fonts and layout settle. For motion, compare matching stable
states, then check the recorded motion settings separately.

**Component evidence scope ([#139](https://github.com/sabbour/demo-creator/issues/139), Proposed).**
A component comparison needs a linked, reviewed screenshot cropped to the
component's region. The engine checks the saved crop bounds against the
viewport and checks the capture target, state, and render profile against the
comparison case. A capture without an explicit state represents the default
state. A full-viewport capture can still document where the component appears
and serve as page-pattern evidence. It cannot score an individual component,
even when the component links to it.

The comparison engine applies the same evidence check to direct requests,
automatic selection, and saved results. When no eligible capture exists, it
reports the component, state, and profile as **Evidence missing** before
rendering or scoring. The agent checks for an existing matching region first.
If none exists, the agent requests the region once for that case in the current
run, through the existing capture and review controls. If the region is
unavailable, it reports the missing capture and continues other work. It does
not repair the preview based on an evidence gap. The engine applies the same
rules when it reuses a saved result.

- **Pixels:** The strict default passes when at most **5%** of counted
  pixels differ; the inclusive boundary passes. Apply PACK-59's per-Pack
  option and keep a result above the limit as a warning when disabled.
  A pixel differs when its perceptual YIQ color difference is
  above **0.1** and neither image shows it as edge anti-aliasing (the
  pixelmatch method). Use lossless captures on the same pixel grid; do not
  resize to force a match. Check the component's position and size
  separately within **4 CSS pixels**, inclusive. Use the same reviewed masks on both
  images. Exclude masked pixels, the **3-pixel** band around each mask,
  and the text run boxes from the source capture's text scan. Report the
  share of pixels counted after these exclusions and the unmasked share
  separately. Calculate the unmasked share from the mask rules alone, so
  text boxes leave that share unchanged. If masks hide the state or
  cover the whole capture, record an evidence gap instead of a pass.
  If no pixels remain to compare, report no pixel score rather than a
  0% difference. Text can establish a match only when a complete source and
  preview text check covers every unmasked pixel and finds no differences.
  Require at least one unmasked source text run and its computed styles.
  An empty preview scan is valid and reports source text as missing; an
  unavailable or truncated scan, an empty source scan, or missing styles
  cannot establish a match. Save the text coverage with the comparison and
  recheck it before reuse or library acceptance.
- **Text:** Render the captured text and icons through the component's
  capture fixture. For each visible, unmasked text run, require the same
  text and exact matches for computed font family, size, weight, color,
  and line height. Check each text box position within **4 CSS pixels** of
  the source using the existing structure comparison. Report missing or
  extra replay runs and mismatches separately from the pixel score.
  Apply the existing mask and redaction rules to text under a mask.
  See the accepted [exclude-and-check amendment of 2026-11-27](../architecture/decisions/0030-separate-component-pack-agent-with-shared-tools.md#amendment-like-for-like-fidelity-comparison).

  **Keep reference text local ([#202](https://github.com/sabbour/demo-creator/issues/202), Proposed).**
  Main uses captured values locally to fill the isolated comparison fixture
  and check exact text. For each unmasked source run, capture summaries give
  its `$capture.text.N` token and position, not its value. A comparison
  identifies a missing source run by that same token and position, even
  when identical text appears in more than one row. It identifies an extra
  replay run by position. Tool replies and Pack validation reports show the
  failed property without quoting source or replay text. Masked runs keep
  their existing neutral rendering and exclusion rules. Recompare a draft
  with an older report that contains text values before accepting it.
- **Token coverage:** Map **100%** of the measured, in-scope design-property
  values in each required case to evidence-linked tokens. Check the
  resolved values in the preview. Count missing or unmatched measurements
  as gaps. Do not claim coverage of values outside the capture scope.
- **Structure and behavior:** Compare component parts, state, font face,
  and icon identity. Check declared controls and keyboard focus. Flag
  replay-only clipping, overflow, or contrast loss. Report defects already
  present in the source without silently redesigning it.

Build and compare the full matrix in one batch. Apply one repair batch and,
if needed, run one final comparison. Main reports deterministic results:
**Matched** for a component when every required case passes, **Differences
found** when all cases have evidence and a measured value fails, and
**Evidence missing** for incomplete coverage. A visual warning is never
**Matched** and is never a passing pixel result. The overall fidelity
gate passes when no blocking finding remains, even when visual warnings
remain. Show individual mismatches even when coverage is incomplete.
A model cannot override the checks.
Changes to evidence, component inputs, or profile invalidate the affected
results. Keep each current comparison linked to its own saved files, even
when it repeats with identical results. Remove superseded comparison files
when a case changes, and keep files still used by other cases. Validation
reuses a passing fidelity result only when its inputs and linked files match.
**Ready** reports build and safety status. **Matched** reports fidelity.
The author does not approve the comparison as a separate step.

#### PACK-52 — Page and form patterns

**Product direction:** Accepted. **Acceptance criteria:** Planned.
The capture design was accepted on 2026-11-26 in the
[ADR 0030 amendment](../architecture/decisions/0030-separate-component-pack-agent-with-shared-tools.md#amendment-page-and-form-layout-capture).

The Component Pack agent identifies named patterns on the selected target
surfaces. Examples include a browse list with a command bar and grid, a
detail or overview page, a create or edit form or multi-step wizard, a
settings page, a dashboard, an empty state, and a dialog, side panel, or
Azure portal blade. A blade is a portal pane for a task or resource. Record
one or more captured examples per pattern. Each example links a sanitized
source URL and a captured evidence ID. Record observed patterns rather than
adding types that the target does not show.

- **Page layout:** Record which regions exist, how they nest, and their
  order: header, navigation, breadcrumb, title area, command bar, filters,
  content, side panel, and footer or action bar. Record the grid, columns,
  alignment, and measured spacing tokens between regions and between
  components. For each region, record which components appear and in what
  order. Record density, scroll containers, sticky regions, and how the
  layout changes at each observed breakpoint, including regions that move,
  wrap, collapse, or change order.
- **Form layout and states:** Record section and field groups, top/left/inline
  labels, required markers, field widths and column placement, and the
  placement of help and validation text. Record field-to-field spacing,
  primary and secondary action placement and order, and wizard step order
  and navigation. Capture empty, filled with synthetic values, invalid,
  and disabled states where applicable. Follow PACK-49 for value replacement
  in every state. Record an applicable state without evidence as a gap.

**Capture.** Reuse `browser_component_snapshot` for individual components,
`browser_component_styles` for measured design values, and
`browser_component_breakpoints` for responsive samples. Extend
`browser_component_snapshot` with a read-only layout mode for one
selected page or overlay. Main reports bounded region roles, order, nesting,
bounds, component locations, and scroll and sticky behavior from fixed
probes. It returns neither raw markup nor a full page tree. Sample the same
layout at declared viewport widths under PACK-49. Bind viewport images from
`pack_capture_evidence` to the pattern, state, and render profile and use the
same review, redaction, and Send rules. For pattern capture, observe states
already open or use controlled references. Do not click controls, enter
values, or submit forms on the live site. If no permitted reference shows
an applicable state, report the gap.

**Storage and reuse.** Generate a **Page and form patterns** section in
`DESIGN.md` from `design/patterns.json`, a versioned layout artifact in the
Pack manifest under PACK-50. Use these fields in the structured record:

| Fields | Content |
| --- | --- |
| `schemaVersion`, `patterns[]` | Record version and pattern list. Each pattern has a stable `patternId`, `name`, and `type`. |
| `evidence[]` | Sanitized `sourceUrl`, `evidenceId`, `profileId`, and `stateId` for each captured example. |
| `layouts[]` | A layout per captured `profileId` and `stateId`, with its measured breakpoint or range. Ordered `regions[]` record each region's ID, role, parent, grid or columns, alignment, density, scroll and sticky behavior, spacing token IDs, and ordered component placements. Each placement has a `placementId` and links a `componentId` and the observed variant or state. |
| `form` | For a form or wizard, ordered groups, steps, fields, and actions. Field entries link a `placementId` and record label and marker positions, width and column, help and validation positions, spacing token IDs, and observed states by profile. Action entries link a `placementId` and record the primary or secondary role and order. Step entries link the groups and navigation actions for that step. |

Main checks that pattern references resolve to the same Pack version's
evidence, component inventory, and design tokens. Demo authors select a
pattern from that exact Pack version to compose the regions and component
instances in order, apply the recorded responsive layout and spacing, and
supply typed local fixtures. Rebuilt pages use the same composition in
isolated preview. Existing exact version pins stay unchanged.

**Fidelity.** Declare the required states and profiles for each pattern
before capture, using PACK-51's profile rules. Compare each case in isolated
preview, using the matching page or overlay viewport as the comparison area.
Use the same theme, scale, scroll position, and pixel grid. When visible
values matter to the check, use the same synthetic values in the controlled
reference and replay. For a reviewed read-only reference, use a separate
capture fixture with local text tokens. Keep the default consumer fixture
synthetic so the Pack renders offline without the reference. Apply PACK-51's
pixel, mask, and text checks to
each case, not an average across patterns or profiles. If a mask hides
a state, record an evidence gap. Check region nesting and order,
component placement and order, and form groups, markers, actions, and
step navigation separately from the pixel score. Use PACK-51's result and
invalidation rules for patterns:
a pattern is **Matched** when every required case passes all checks.
The source and preview readers share the same extraction rules for groups,
field ownership, wizard steps, and primary versus secondary actions.
Compare the actual generated markup before changing either reader: a real
missing field, group, step, or action is a structure failure, not a reason
to weaken expected structure. Keep these rules site-independent.

#### PACK-53 — Coverage and completion

**Status:** Proposed. **Acceptance criteria:** Planned.
Uses the capture and preview boundary in
[ADR 0030](../architecture/decisions/0030-separate-component-pack-agent-with-shared-tools.md).

Save a coverage plan in the Canvas before screenshot capture. For a broad
request, start with one representative working screen, not an inventory of
the source site. When the author requests distinct screens, give each a
stable page pattern ID and record it as required, even when several screens
share a page type. Plan the key interactions the author requests.

Completion requires a supported page type, a reusable component, a reviewed
page example, a reviewed design value, the default component states, and
comparisons for the included cases. Each required page pattern needs its own
reviewed full-screen evidence for its target, profile, and state. Different
profiles of one example do not cover another screen. Saved plans without a
required pattern list keep their one-example-per-type rule. Reuse their
selected evidence. Adding scope keeps the saved plan and its commitments.
Changing the coverage plan cannot remove a required screen from unchanged
scope.
Record **Not present on this site** for a page type with a reason and linked
reviewed scope evidence. Blocked access or failed capture is not evidence of
absence.

The agent follows approved links and single-page app routes, including
hash routes, and inspects a requested panel or dialog itself. It adds a
surface or control when the requested experience needs it. The agent writes
measured styles and structure before images are ready. Agent captures that pass
[automatic masking](#agent-capture-masking) count as reviewed examples and
reviewed evidence; captures that stay pending count after the author
accepts them.
It continues without asking whether to proceed, gives one short progress
line per milestone, and asks for input when sign-in, a missing approval,
or a safety decision blocks the next action. The read-only and redaction
rules in PACK-49 still apply.

Record the default state for each reusable component. Add non-default states
that the author requests or that the requested flow needs, such as keyboard
focus (`focus-visible`), open, or invalid. Leave other states out of the
plan. Record a reason for each planned state marked **Not applicable**. If a requested
state cannot be observed safely, record the blocker with reviewed evidence
and show the state as a gap.

Record measured values that the planned screens use in `design/values.json`.
Link each value to reviewed evidence. Use `null` for an evidence link while
review is pending. Pending entries do not count toward completion.

| Checklist | Measurement categories |
| --- | --- |
| Color | Neutrals, brand, semantic roles, interaction states, border colors, and focus rings. |
| Typography | The observed scale, including family, rendered face, weight, size, line height, and letter spacing. |
| Space and depth | Spacing scale, corner radii, border widths and styles, elevation and shadows, and stacking layers. |
| Motion and assets | Motion duration, delay, easing and observed reduced-motion behavior, and iconography. |
| Responsive layout | Breakpoints or measured ranges, and density. |

`pack_build` compiles an agent preview with `previewOnly: true` as soon as the
coverage plan is saved and the draft has one component. Full coverage is not
needed for a preview, so the agent can compare each page as it captures it.
After each preview build, the host compares every declared component case and
pattern example that has matching accepted evidence and no result for the
current build, and returns the results to the agent. That preview does not
complete the Pack. For an element capture, the preview renders the component
in a frame of the element's CSS size at the source pixel ratio; for a page
capture, it renders at the page's CSS viewport. The PACK-59 pixel policy applies
to the pixels counted under PACK-51. Each failed result gives the unmasked
share, the largest differing areas, any text mismatches, and, for a page
pattern, each missing, misordered, or misplaced region and component with
its expected and actual box. The agent
makes up to two repair attempts per failed case in a turn: it fixes the code,
builds the preview again, and compares again. The host counts a case that
matches after a failed comparison as repaired. An agent capture can show a
hover, focus, or open state on one element during the capture. The same safety
rules as `browser_component_state` apply, and the host restores the page
afterward. The host adds each captured state to the linked component's states
and to its coverage plan entry. A page capture that no pattern uses yet
returns the evidence entry to add to `design/patterns.json`. Run the checks from PACK-51 and PACK-52
for every declared component state and profile and every pattern example.
Fix the findings in one repair batch, then confirm once. A source or
evidence change invalidates comparisons according to PACK-51.

Main checks the saved plan's included page types, distinct reviewed
examples or valid absence records, required state matrix entries, at least
one measured design category, and the required comparisons before
`pack_build` without `previewOnly` completes the Pack. It
also requires a host-recorded fidelity
result for each case on the current build. It reports missing items rather
than compiling again. Recorded differences and evidence gaps remain visible
and do not count as matches. Library acceptance keeps its separate checks.
The Canvas shows reviewed examples against targets, measured categories,
component and pattern comparison counts, and the remaining gaps.
In Autopilot, each new current component or page-pattern match counts as
coverage progress. Failed comparisons, repeated matches, and rebuilds do not
reset the three-turn limit.

#### PACK-54 — Pack consumer contract

**Status:** Accepted on 2026-11-27. **Acceptance criteria:** Planned.
See [ADR 0031](../architecture/decisions/0031-versioned-component-pack-consumer-contract.md).

The consumer is the **prototype-building agent**. It uses one exact
Component Pack version, its exact dependencies, and the Demo Creator Pack
runtime to build new demo screens and flows that look and behave like the
product. It supplies the scenario, copy, and synthetic data. The Pack
supplies the reusable parts and rules. The output is a React kit, not a
new framework or a copy of the captured pages. Icon-only Packs keep
their existing contract.

**What the kit contains**

| Output | Required content |
| --- | --- |
| Public components | Editable React TSX (TypeScript with JSX) and CSS. Give each component a stable `componentId` and a documented import path and export. Document prop names, types, descriptions, required fields, defaults, and allowed values. Name slots and accepted children. Expose supported variants and states through props. Document events with typed payloads and when they fire. |
| Layout and templates | Export layout primitives and templates for supported patterns, such as `ListPage`, `OverviewPage`, `CreateWizard`, `SettingsPage`, `SidePanel`, and `Dialog`. Templates compose Pack components for regions recorded in `design/patterns.json`. Accept headings, actions, rows, fields, and region content through typed props or named slots. Publish templates for observed patterns and record coverage gaps instead of inventing a product layout. |
| Form building blocks | Export reusable field groups, labels, inputs, help and error text, and action rows for the supported patterns. Accept values, required markers, validation messages, and applicable states such as empty, filled, invalid, and disabled through props. Report changes and submit intent as local events. |
| Design tokens | Expose Pack tokens as CSS custom properties (CSS variables) and typed JSON. Map stable token IDs to CSS property names and to JSON records with a value type, unit where applicable, and values by supported theme or profile. Generate both forms from the same structured design record. |
| Rules and examples | Supply a runnable TSX snippet for every public component and template. Document which components belong in each region, permitted and prohibited combinations, order, spacing tokens, and density for supported profiles. Document product tone, label casing, and synthetic data style. Explain accessible names, keyboard use, focus entry and return, and how fields announce errors where applicable. |

Use the [PACK-44 build](#pack-builder): one build for all entries, in
ECMAScript module (ESM) format, with shared runtime chunks and
the same output limit. `@demo-creator/pack-runtime` and
`@demo-creator/pack-primitives` remain type-only imports. The host supplies
the runtime. Use Pack assets and the pinned build dependencies. Keep source
site code, markup, and service calls out of the kit. Controls affect local
simulation state through the existing preview contract.

**Consumer manifest.** Start at `consumer/manifest.json`, a strict JSON
index registered in the existing [package manifest](./product-pack-format.md#package-and-manifest).
`manifest.yaml` still owns file integrity and runtime compatibility. The
consumer index points to package-relative paths in the same version; it
does not define another package format.

| Record | Required content |
| --- | --- |
| `schemaVersion`, `packId`, `packVersion` | Consumer schema version and exact package identity. The first consumer schema version is `1`. |
| `components[]` and `templates[]` | Stable `componentId`, public source import path and export name, usage note, supported profiles, structured API record, and TSX example path. Templates also link a `patternId` and map named slots to region IDs. Use the same component IDs as the package manifest. |
| `tokenFiles`, `tokens[]` | Paths to the token stylesheet and typed JSON. Each token entry gives the stable token ID, CSS property name, JSON record ID, and usage note. |
| `patterns`, `guide`, `readme` | Paths to the structured patterns, composition, content and accessibility guide, and `consumer/README.md`. |

Treat a removed or renamed public ID, import path, export, or slot, a
narrowed prop contract, or an incompatible event change as a breaking
change under PACKFMT-6. Main checks that the index matches the package
identity, that references resolve within that version, and that the
snippets type-check against the declared exports. Report the affected IDs
and paths when a check fails. Existing Pack versions without the index
still support their existing demos; they do not supply this handoff.
See [PACK-55](#pack-55--pack-to-pack-dependencies) for the dependency
pins, complete bundled icon inventory, and component and template icon
usage records in this index.

**Component Pack agent instructions.** Write the manifest, typed API
reference, snippets, guide, and templates as Pack artifacts. Add reusable
composition rules to `design/patterns.json`: link the observed regions and
profiles, specify required and optional regions, record permitted placements
and repeats, and name the spacing tokens between regions. Keep those rules
separate from any one example's content. Replace capture-specific labels,
resource names, rows, and field values with props, slots, or typed fixtures.
Write a short `consumer/README.md` that tells the next agent how to pin the
Pack version, open the manifest, choose a template, pass new content, and
build and preview the result offline. Explain how to report a missing
component or pattern rather than substitute one from outside the Pack.

**New screen check.** Give the prototype-building agent a new scenario
and the exact Pack version. Start with the consumer manifest and use only
its linked kit artifacts and the Pack runtime. Keep captured pages, replay
fixtures, and the original site out of the authoring input. Use the Pack's
supported patterns. [PACK-60](#pack-60--require-a-fresh-project-agent-smoke-test)
proposes that Main run this check before completion, not just at handoff.
For example, compose a list and create form for a
resource type absent from the capture set, with new columns, fields, and
actions. Build the new composition offline from the declared exports in
a fresh workspace without changing the pinned Pack. Render it in isolated
preview. Main checks required region nesting and order, allowed component
placement, and the spacing tokens in `design/patterns.json`. Compare
rendered gaps to the resolved token values for the tested profile. For a
form, exercise a local validation error and recovery.
Record the Pack version, pattern and profile IDs, and check results.
There is no pixel target for a screen that was never captured. A failed
check blocks the consumer handoff, not the existing Pack **Ready** status
or the fidelity results for captured screens.

The host materializes this kit after a Component Pack candidate has at least
one public component. `consumer/manifest.json` is generated from the
candidate and remains bound to the same Pack ID, exact version, source
inventory, dependency pins, and bundled icon inventory. It includes the
public API records, templates, token mappings, examples, guide, README, and
the selected pattern file. The Pack build compiles every linked consumer
example with the pinned offline compiler.

The host's consumer composition check accepts a pattern ID, profile ID,
ordered regions, permitted component placements, resolved gaps, and optional
form validation recovery. It returns consumer-handoff results. This result
does not change Pack readiness or captured-screen fidelity evidence. It fails
for changed region order, invalid placement, wrong token value, or missing
validation recovery.

#### Component Pack usability — Proposed

**Status:** Proposed. **Acceptance criteria:** Planned.
The rules below apply to new Component Pack builds and rebuilds. They
replace the fixed coverage targets in PACK-53, the fidelity limits and
repair instructions in PACK-48 and PACK-51 through PACK-53, and the
handoff-only completion rule in PACK-54 for these builds. Capture safety,
exact version pins, and the separate author approvals stay in place.
See [ADR 0046](../architecture/decisions/0046-verify-component-pack-usability-before-completion.md)
and the [architecture overview](../architecture/overview.md#9-architecture-decisions).

##### PACK-57 — Plan coverage for reusable parts and page types

Main provides the same checklist for every site. Use it to classify the
reusable parts needed for the planned screens. Keep the page patterns,
component state matrix, and measured design categories in the same coverage
view.

| Group | Entries |
| --- | --- |
| Frame | App shell, top bar, side navigation, breadcrumb |
| Page parts | Page header, toolbar or command bar, tabs |
| Data | Table or list, filters, search, detail panel, key-value summary |
| Input | Form field, form section, multi-step flow, confirmation dialog |
| Feedback | Status badge, toast or banner, empty state, loading state |
| Page types | List, detail or overview, create or edit flow, settings, dashboard |

Map at least one needed building block to a reusable component or page template
and link it to reviewed evidence. One reviewed page can support several
blocks and their design values. Capture smaller regions when a required
component comparison needs them, not for every control on the page.

The checklist entries outside the saved plan remain visible as optional
breadth. They do not require a decision or capture. For an absence recorded
in the plan, link reviewed evidence of the inspected scope and give the
reason. Sign-in, missing permission, or a failed capture leaves a gap in
planned coverage. Main blocks completion on unresolved planned entries.
PACK-53 defines the completion checks and comparison budget.

##### PACK-58 — Check the public kit before completion

Main validates the generated consumer manifest and the actual source and
rendered examples. Show each failure in Coverage with the component or
template ID and the field, import, or region to fix.

- Declare a role for each public field in the consumer schema: content,
  state, action, or slot. Declare its type and requiredness. For content
  arrays, declare one item role for interchangeable scalar values or named,
  typed fields for records such as rows. Compile against the actual public
  exports. Trace content arrays through aliases and helpers. Reject fixed
  index reads, fixed positional destructuring, or index-based branching
  that maps scalar items to different content roles. Normal iteration
  over interchangeable values is valid, including preserving their order.
  If the checker cannot resolve how an array supplies public content,
  fail with the input and source location. Render a default and a second
  set of synthetic values to check that the declared inputs change output.
- Resolve each template's component graph from the actual exports of the
  Pack and its pinned Component Packs, including through wrappers and
  local helpers. For each supported layout, match the instantiated
  components to the required placements in the rendered region tree.
  A reusable composite wrapper is valid when Main
  can resolve and verify its constituent Pack components and placements.
  A dependency import does not replace the Pack's reusable composition.
  Reject missing or empty required regions, unresolved component
  bindings, imports that never render, and a one-off whole-page component
  in place of reusable placements. The app shell contains its navigation
  and page content. Where present, the breadcrumb precedes the heading;
  the command bar and filters precede the data they control. Permit
  recorded responsive changes that preserve reading and focus order.
- Build on the Packs the author selected for this Pack. Reuse public
  components and tokens from referenced Component Packs where they fit
  the observed roles and layout. Use the existing explicit pin action
  for both Pack kinds before consuming their exports or assets. Resolve
  each used dependency by Pack ID, version, and content hash. Validate
  actual imports and token references against those pins. Reject missing
  or incompatible dependencies and dependency cycles. Where no selected
  component fits, build a local reusable component. Style the result with
  the site's measured, evidence-linked tokens. Reuse a dependency token
  when it matches the measured role and value. Keep coordinates used for
  comparison out of the public guidance; use layout rules and token names.
- When the Pack pins an Icon Pack, resolve each rendered icon by its
  stable name and Pack ID in an exact pinned version. Check the references
  against the bundled icon inventory and the component and template
  usage records. Reject raw SVG paths used as icon props, fixtures, or
  embedded icon markup. Report a missing match instead of substituting
  a different icon. Components without icons have no icon usage records.

##### PACK-59 — Use a shared fidelity tolerance

For each existing and new Component Pack, the strict visual option is on by
default. The author alone can disable it for that Pack in the editor; an
agent, a model grade, and a different Pack's setting cannot disable it.
Icon Packs and other Pack kinds keep their current rules. The option is
stored on the individual Pack as `strictVisualFidelity`, survives reopen,
and binds to the reviewed version and its validation result. Changing it
re-evaluates that version
and invalidates affected completion decisions. Reuse measurements for
identical inputs; rerun ambiguous or stale cases. A pixel-only failure must
come from structured comparison data, never from message text.

Apply **at most 5%** differing counted pixels and **at most 4 CSS pixels**
of position or size difference to each required component or pattern case.
The boundaries pass. Keep PACK-51's comparison inputs, perceptual color
threshold, mask rules, and separate text checks; use the same position limit
for text boxes. In strict mode an over-limit pixel or position/size result
blocks completion. With the option off, an otherwise valid over-limit visual
result is a warning, never a match; show the measured percentage and
difference. Missing evidence, invalid dimensions or placement, text or
structure errors, failed controls, broken dependencies, isolation failures,
and failed consumer checks still block acceptance. Keep text content,
measured token values, icon identity, region and component order, and
local control behavior as separate checks. No passing pixel result excuses
their failure.

Record the policy version, option, limits, and measured results in validation.
Use one shared policy in component coverage, candidate validation and repair,
the Pack workspace, package validation, Pack storage, agent instructions,
and the editor. The editor shows the same setting and distinct warning and
blocking results. Missing evidence for a required comparison blocks
completion. After the first comparison, repair blocking failures in one
batch and run one confirmation pass. Stop when the case passes. Keep
remaining blockers visible in Coverage. A warning alone starts no repair.

##### PACK-60 — Require a fresh Project agent smoke test

After candidate validation and a successful draft save, Main runs the smoke
test if the saved kit is buildable. Evidence and isolation findings do not
block the test. They still block library acceptance. Main selects a short
smoke-test recipe from PACK-57 coverage. A recipe names the template,
required reusable components, profile, inputs, and expected visible
results. Record the recipe and the seed used to generate synthetic values
that differ from the capture. Use the same recipe and seed for unchanged
inputs.

- If supported, exercise a local interaction or navigation. For example,
  open a list with new rows, create an item, and show success.
- If coverage shows no supported interaction or navigation, use a static
  recipe. Compose the supported template and reusable parts with two
  synthetic datasets. Render both. Verify the same required regions and
  part identities and the expected visible content changes. Do not invent
  interactions. An unresolved interaction is a coverage gap, not a reason
  to use the static recipe.

Main starts a fresh prototype-building agent session in an isolated
workspace. The agent starts at the manifest and reads only the current
kit and its pinned assets and runtime. It cannot change the Pack or use
the original site, capture evidence, authoring transcript, or other
Projects. Main compiles and renders the output offline. Verify in the
rendered tree that the selected template and required components are
instantiated from the resolved Pack exports in the expected regions.
For interactive recipes, drive the visible controls on those Pack
instances and verify the resulting render. Main binds identities to the
compiled component graph; unused
imports, hand-built substitutes, and agent-supplied labels do not count.
Check the synthetic content and PACK-54's composition, spacing, and form
recovery requirements where applicable.

Main enforces a proposed limit of **180 seconds** from session start
through verification, **four model requests** including retries, and
**24 tool calls** including rejected calls. Stop on timeout or before a
call would exceed its budget. If the runtime cannot enforce a limit,
record the check as unavailable. On stop, timeout, or draft change,
cancel pending work, close the agent and preview, and remove temporary
files and grants. Ignore late results. Release attempt resources on
success and failure too.

Save the recipe, seed, outcome, and failure reason if applicable. Bind a
pass to the saved package hash and to the digest of the tested kit bytes,
pins, runtime, recipe, seed, and checker version. Reuse a stored pass when
both hashes match and the result remains current, even if the draft revision
changed.
Do not start a new agent for an unchanged rebuild. A change to a tested
input or the checker version requires a fresh run. Never reuse a failure.
A failed, stopped, unavailable, or stale result blocks **Complete** and
library acceptance. Library acceptance requires all six checks and a
passing smoke result for the exact saved package. Keep preview, the draft,
and retry available. Keep the last accepted version and its Project pins
unchanged.

###### Component Pack acceptance workflow — Proposed

Keep all six library checks: schema, build, controls, evidence, fidelity, and
isolation. Use the same preparation for the Pack screen and Autopilot. This
workflow governs Component Pack acceptance in the simplified Pack flow.

1. Start after a successful build and complete capture and comparison
   coverage for the plan. Coverage does not require the evidence check to
   pass. Autopilot starts before the consumer smoke test. Do not use the
   full completion gap list as the start condition because it includes that
   test.
2. Validate the candidate. Keep fidelity reports, artifacts, and component and
   pattern cases whose validation hashes and case inputs still match. Require
   new comparisons for changed inputs. For an unchanged validation retry,
   keep the package bytes, hash, and draft revision.
3. Save the draft after validation records its results. If the saved kit is
   buildable, run the PACK-60 consumer smoke test or reuse an exact passing
   result. Show evidence and isolation findings as acceptance blockers.
4. Before acceptance, re-read the current workspace binding and saved package
   hash. Require both to match the tested candidate. Main guards the library
   write against edits and cancellation between this check and the commit.
   The library requires all six passing checks and a current smoke pass for
   the exact saved package before it writes an immutable version. Under
   PACK-59, fidelity passes when no blocking finding remains; visual
   warnings alone do not block the gate or change to **Matched**.

Put **Validate candidate** next to **Review Pack acceptance** on the Pack
screen. The action runs preparation through the smoke test and shows specific
blockers. The author makes the final **Accept** choice. When the author chose
Autopilot, Autopilot can make the final write and shows “Autopilot accepted and
saved version N to the Pack library.” Replace `N` with the accepted version.
An edit, cancellation, or failed save stops the workflow without a library
write. Ignore late results. Retry from the current draft.

For the isolation check, Main uses a native acceptance runner through
`PackCreatorWorkspaceService`. The runner observes the actual build worker
in the MXC process isolation boundary from
[ADR 0017](../architecture/decisions/0017-isolated-pack-preview-helper.md).
It records the worker result against the current build hash, opens that output
in the existing sandboxed preview host, waits for ready, and confirms cleanup.
It saves those observations as native evidence. The preview default is
`split-sandboxed` when MXC is supported. A selected mode is not evidence that
the worker or preview ran in that mode.

Unsupported MXC, a non-isolated result, failed start, or missing cleanup
confirmation blocks acceptance. Show the specific reason. Do not fall back to another
mode. Keep the saved draft available. See
[ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md)
and [ADR 0046](../architecture/decisions/0046-verify-component-pack-usability-before-completion.md).

##### PACK-61 — Keep draft storage bounded and capture images local

After a successful draft save, keep the current candidate snapshot and
at most two prior snapshots for that Component Pack workspace. Preserve
any snapshot an active operation still needs; prune it when that
operation ends. Update the recovery pointer before pruning. Never prune
accepted versions, Project pins, or local evidence still in use.

Use synthetic names, accounts, rows, and form values in published fixtures,
examples, and smoke-test output. Keep capture screenshots and pixel-based
comparison artifacts in local evidence, including masked screenshots.
Keep sanitized evidence IDs, hashes, review state, and check summaries
in the package without a file path to local pixels. For a new build, the
accepted version, ZIP export, and published package contain no capture
pixels, including copies in a fixture, asset, or encoded source. Main
checks the actual package before acceptance and before export or
publication. Keep asset files licensed for reuse, such as pinned icons,
under their existing rules. Do not rewrite an old immutable version.
If it contains a capture image, require a clean new version before
export or publication, regardless of the capture's source label.

Use the proposed [Component Pack format 3 evidence contract](./product-pack-format.md#component-pack-format-3-evidence--proposed).
Keep legacy versions readable. Rebuild legacy drafts into the new format
without changing accepted versions. Test the format, rebuild, import, and
export paths before enabling the PACK-60 completion gate.

#### PACK-55 — Pack-to-Pack dependencies

**Status:** Accepted on 2026-11-27. **Acceptance criteria:** Planned. See
[ADR 0032](../architecture/decisions/0032-pin-local-pack-dependencies.md).

**Amendment — 2026-12-03:** A finished Component Pack bundles only the
icons that its components or templates use.

Today a project can pin a Pack under PACK-30, but a Pack cannot pin
another Pack. PACK-43's proposed direct icon reuse is for demos.
PACK-55 lets a Component Pack reuse exact icons from accepted icon Packs.
For the Azure portal Component Pack, pin three Packs from
[IconCloud](https://iconcloud.design): **Azure Icons** for the full Azure
library, and **Fluent Regular** and **Fluent Filled** for the two variants
of Fluent UI System Icons. See the
[Fluent library split](#full-library-intake-from-a-shared-browser-page).
Start the Azure portal dependency build after all three Packs are accepted
in the local library. Bundle the used icons from all three pins. Reuse keeps
the original icon geometry and appearance instead of substituting a
look-alike.

**Add dependencies.** In Pack Chat, ask “Use my Azure Icons, Fluent
Regular, and Fluent Filled Packs.” In the Component Pack editor, open
**Dependencies** to add, remove, or upgrade a version and inspect the
current pins. The agent can suggest accepted icon Packs whose recorded
source site matches a source
for the current work. A site match is a suggestion, not a selection or
proof that two collections contain the same icons. Show the Pack and
version that the author's request selects. If the names match several
eligible versions or Packs, ask the author to choose. If a requested Pack
is missing, name it and keep the draft. A suggestion never changes a pin
without an author action.

**Display pinned dependencies.** Show the Pack display name and pinned
version. Resolve the name from the accepted local library by exact Pack ID,
version, and content hash. Put the ID and full hash in details. If the
library has no exact match, show **Pinned Pack version not found** and the
pinned version. Keep the saved pin and its details. Never show another
Pack or version as the match.

**Chat `@` references — Proposed.** In Component Pack Chat, type `@` and
select an accepted local Icon Pack under
[CHAT-101](#accepted-pack-references-in-chat--proposed). The author does not
enter a hash. The host keeps the exact accepted pin with the draft.

The host revalidates the binding at Send and before saving a pin. The
existing request review shows the Pack and version. The agent receives the
exact reference, not just the label. If the bound version is missing or its
content changed, stop the Send or pin save, name the affected Pack and
version, and keep the draft so the author can choose again. If the selection
is ambiguous or requests conflicting versions of the same Pack, ask the
author to choose. Do not substitute another Pack or version.

Send submits the request; it does not pin. An explicit request to add or
replace a pin follows the existing Pack Chat edit and review flow and
[CHAT-43 mode rules](./chat-and-agent-ui.md#unified-composer). **Interactive**
keeps the existing review where required. **Plan** never writes pins.
**Autopilot** uses the existing validated save and acceptance rules. Do not
add a confirmation or change tool permissions.

**Dependency approval after draft edits — Proposed.** In **Interactive**
mode, a proposal from the exact dependency-pin tool applies only its reviewed
Pack IDs, versions, and content hashes to the current draft. It keeps later
component, file, and unrelated dependency edits, including edits made in the
same request. The proposal stores the original pins so approval can compare
the current values after a reload. An edit to a targeted dependency that
differs from both its original value and the proposed exact pin rejects the
proposal and preserves the current draft. The same exact pin already present
is safe to accept again. Approval still checks the current workspace and
candidate target, the saved proposal hash, the original request and exact
Library version, and the existing owner and save guards. A missing baseline
does not authorize a stale proposal. Other proposal types keep their existing
binding and replacement rules; **Autopilot** keeps its current approval flow.

Search a newly requested version through the pinned-dependency tool after
the host saves its exact pin. While the request is pending, do not return
results from the old version in its place. If the author selects **Stop**,
the owner or draft binding changes, a permission required for the action is
revoked, or the author rejects the edit, do not save the pending pin, start a
search for it, or use a late result from that request.

**Resolve exact versions.** The package manifest declares each dependency
as a Pack ID, exact version, and package content hash. It has at most one
pin per Pack ID, so `{packId, iconId}` always identifies one asset in the
declared version. The host resolves pins only from the accepted local Pack
library and verifies the hashes. There are no version ranges, automatic
upgrades, substitutes, network requests, or access to draft dependencies.
The existing first release permits only icon Pack pins. The proposed
[PACK-58 extension](#pack-58--check-the-public-kit-before-completion)
adds Component Pack pins for new builds, with the same exact-version and
author approval rules.

**Find dependency icons.** Give the Component Pack agent one read-only tool,
scoped to the current draft and its resolved icon dependencies.

| Mode | Input and operation | Result |
| --- | --- | --- |
| Search | Search the saved icon names, categories, and keywords. | Return matching `{packId, iconId}` pairs with display names and categories. |
| Visual match | Use a current Pack-owned capture evidence ID and the icon region in that capture. The host checks the region against the existing evidence rules, then renders validated candidate SVGs at the captured icon's pixel size and compares them with the captured region. | Return ranked `{packId, iconId}` pairs with comparison scores and a clear match, ambiguous, or no-match result. |

Bound the number of results, renders, and pixels processed. Flag a
truncated search or incomplete comparison. A tie or an incomplete
comparison cannot establish a match. Report the result rather than
silently bind a look-alike. Render through the existing safe image path.
Return IDs and metadata, not asset bytes, paths, or capture pixels. Keep
capture and model Send permissions unchanged.

**Build and hand off.** Components reference icons by `{packId, iconId}`.
The host resolves the used icons in each pinned Pack and bundles each once by
that pair. Use the existing validated icon byte path for all bundled
icons: preserve original bytes and provenance, apply the same SVG
sanitizer and deterministic ID transform, and check byte identity under
PACK-4–6. Keep transformed SVG IDs distinct across Packs, even when two
icons share an `iconId`. Preview loads icons from the finished Component
Pack, not from its dependencies at runtime. If a used icon fails validation or the bundle exceeds a
[Component Pack limit](./product-pack-format.md#pack-exchange-accepted),
report the reason and refuse the build rather than omit icons.

Extend the PACK-54 consumer manifest under a new consumer schema version.
List the same exact dependencies as the package manifest and map every
bundled dependency icon's `{packId, iconId}` to its packaged asset. The
prototype-building agent can select any icon in that inventory through
the Pack runtime. Separately, list the dependency icons each public
component and template uses, including those used by nested components or
supported variants. The host checks that the pins match the package
manifest, the inventory covers every used icon in the pinned Packs, each
bundled file matches its record, and each usage reference resolves to the
inventory. Packs without dependencies keep their existing contracts.

**Protect saved versions.** Show which saved drafts and accepted Pack
versions depend on each exact version in the library. Recheck those
dependents when deleting. Block deletion while a dependent still pins the
version. A [draft authoring Reference](#accepted-pack-references-in-chat--proposed)
is not a dependency pin and does not block deletion.
An explicit upgrade changes the draft pin, reruns the build and
affected comparisons, and requires fresh validation before a new accepted
version. If an upgrade removes a referenced icon, name the icon and ask
the author to choose a replacement or remove the reference. Keep the
previous accepted versions and their pins. If dependency content is
missing or changed, refuse the affected build, readiness gate, consumer
handoff, or downstream compilation. Name the dependency, the expected
version, and the reason. Keep the draft and last accepted output. Restore
the exact local version or select a deliberate replacement and rebuild.

#### Component Pack editor

**Status:** Accepted. **Acceptance criteria:** Planned.

Today, the Editor lists fidelity results and shows one built Pack preview.
The Component Pack editor opens with an overview of the Pack. A demo author can
inspect a component in each state, compare a complete page or form, and go
from a gap to the evidence needed to resolve it.

**Workspace hierarchy — Accepted.** Keep **Editor** and **Browser** as
the workspace tabs. In the shared header, show **Packs › \<Pack name>** under the
[shared breadcrumb rules](./chat-and-agent-ui.md#shared-workspace-breadcrumbs).
The **Packs** link returns to the list through PACK-40. Keep workspace
notices and the leave decision below the header, outside both tab bodies and
above the browser viewport. The Editor navigator lists **Overview**,
**Design**, **Components**, **Pages and forms**, **Dependencies**,
**Coverage**, and **Sources and evidence**. Open **Overview** when the author
opens a Pack. Keep the searchable inventory at the left and show the selected
section in the editor. When the author returns from Browser, restore the
section, item, filters, and scroll position. In narrow windows, collapse the
navigator to **Browse Pack**. Use an **Original capture** / **Pack rebuild** switch
instead of stacking the previews. Keep the zoom and scroll position when
the author switches. Keep Pack Chat beside the workspace above 720 CSS
pixels and below it at 720 CSS pixels or less.

| View | What the author sees and does |
| --- | --- |
| **Overview** | See counts for components, reviewed page and form examples, measured design categories, and capture gaps. The review queue separates gaps that block completion from remaining differences and reviewed absences. Use **Recapture** to draft a request in Pack Chat, **View comparison** to open the affected case, or **View evidence** to see a documented absence. Open a rendered page or form from its thumbnail, or go from the design value swatches to Design. |
| **Design** | Inspect swatches by role: brand, neutral, semantic, interaction states, borders, and focus rings. Show each name and resolved value. Show the full type scale with sample text, family, weight, size, line height, and letter spacing. Use visual samples for spacing, corner radii, border widths and styles, elevation, shadows, stacking layers, icon size and stroke or fill, breakpoints, and density. Show motion durations and easing with a short, optional **Play sample** action. Show the start and end states without animation when reduced motion is on. Each measured value links to its reviewed evidence. |
| **Components** | Search by name or part. Filter by category or result, including **Differences found** and **Evidence missing**. Select a component to inspect its variants, named parts, and slots. Render the selected variant in isolated preview using the Pack's fixtures. Show a full state grid: default, hover, focus-visible (visible keyboard focus), pressed, open, selected, disabled, error, loading, and empty. Mark unavailable states as **Not applicable** when they do not apply, or give the reason and an evidence link when capture is blocked. Selecting a sample shows the original capture and rebuild below the grid for that exact state and profile. |
| **Pages and forms** | Browse captured lists, overviews, create wizard steps, settings, side panels or blades, dialogs, and empty or error examples. Select a pattern, step, state, and viewport width. Give the side-by-side comparison most of the editor space. Turn on **Regions** to outline and label comparable regions in both panes, or **Pixel overlay** to see changed pixels. Below the previews, list structural differences with links to highlight affected regions or fields. For forms, show section and field order, label placement, required markers, help and validation placement, field states, and step and action order. |
| **Coverage** | Read counts for reviewed examples by page type, measured design categories, and compared component and pattern cases. Separate **Blocks completion** from remaining differences or evidence gaps. Show counts as checked or measured, not passed, where the gate counts evidence rather than matches. Each gap opens the affected item and offers **Ask to recapture**, or shows the reviewed evidence for **Not present on this site**. Confirmed absence is not a captured example. Use the completeness gate's verdict; the editor does not define a second gate. |
| **Dependencies** | Inspect, add, upgrade, or remove exact icon Pack pins under PACK-55. |
| **Sources and evidence** | Inspect reference addresses, their capture status, and saved evidence. Continue source changes in Pack Chat, open a reference in Browser, or follow the review actions under PACK-41. |

**Compare and act.** Show **Original capture** and **Pack rebuild** side by
side at the same display scale. The original links to its reviewed capture
in **Sources and evidence**. The rebuild runs in the existing isolated Pack preview
under [ADR 0030](../architecture/decisions/0030-separate-component-pack-agent-with-shared-tools.md).
Use Pack-owned assets and local fixture state, not the live site. **Pixel
overlay** highlights changed pixels on the rebuild. Show the differing-pixel
percentage and the inclusive **5% limit** from PACK-51, PACK-52, and PACK-59.
Show the active per-Pack option and display an over-limit visual result as a
warning when disabled; never label it **Matched**. Keep
the full case result separate: a component measurement or a page structure
check can fail below 5%. Missing or stale evidence shows no current score.
Display a quiet, accessible **Sample value** marker beside replaced fields
and messages flagged by `valueReplaced`. The marker explains the replacement
without exposing the original value. Render inspector labels, markers, and
overlays outside the comparison inputs.

**Chat and recapture.** **Recapture** and **Ask to recapture** open the
current Pack Chat with an unsent request that names the gap, item, state,
and profile. The author sends the request when ready. Chat uses the capture
flow in Browser under PACK-49. Save recapture results to the active
draft. Keep published versions and demo pins unchanged. Preserve the
current selection and return the author to the same case so they can see
what changed. **Ready** reports build and safety status, not fidelity or
coverage.

**Loading, empty, and failure states.** Show the inventory and saved evidence
while a rebuild loads. Name the item being rendered and keep other views
usable. An empty Pack leads to Coverage or Pack Chat. A search with no
matches offers **Clear filters** and keeps the saved selection. A missing
capture shows **Evidence missing** and the recapture action in place of the
image. A failed render leaves the original visible and offers **Retry preview**.
Keep the last ready version accessible as a separate version; never show
its results as current results for a changed draft.

**Accessibility and scale.** Use standard keyboard navigation for tabs,
the navigator, state samples, and comparison controls. Keep a visible
focus indicator and return focus to the triggering control after a pane
closes. Provide a keyboard path into and out of interactive preview. Give
screenshots and overlays accessible labels and provide the same status and
difference details in text. Use at least 4.5:1 contrast for normal editor
text and 3:1 for focus indicators and control boundaries. Do not change
captured or rebuilt colors to meet editor contrast. Announce result changes
without shifting focus. Search and filter the full inventory by metadata;
render only visible rows plus a small buffer. Load comparison images and
start isolated previews on demand. Show saved thumbnails in the gallery
when available and keep interactive rendering scoped to the selected case.
Stop work for a previous selection and ignore results from an earlier
selection or Pack revision. Browsing hundreds of inventory entries does not
raise the completeness gate's comparison limit.

**Design decision (2026-11-26).** The author chose the left navigator and
large comparison from direction B, the first-view overview and review
queue from direction C, and the full component state grid from direction A.
The author chose the preview switch for narrow windows. See the final
[Overview](../../.impeccable/mocks/component-pack-editor-final-overview.png),
[Components](../../.impeccable/mocks/component-pack-editor-final-components.png),
[Pages and forms](../../.impeccable/mocks/component-pack-editor-final-patterns.png),
and [narrow comparison](../../.impeccable/mocks/component-pack-editor-final-narrow.png).

<a id="pack-creator-workflow-proposed"></a>

### Pack Creator workflow (Accepted)

This section records the earlier design. For the prototype, apply the
[superseded clauses](#superseded-requirements) and the simplified Pack flow.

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
  reflects scope into the Pack Canvas under PACK-37. Save the minimum
  scope before generation and use Pack-owned references for their permitted
  purpose. The author can also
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
  - **Validation and acceptance (earlier design):** Run schema, contract, asset,
    and PACK-12 through PACK-14 fidelity checks. Show side-by-side
    captures, differences, test failures, and DEC-7 findings. Author acceptance
    is bound to the candidate's content hash and current passing tests. A later
    change invalidates that acceptance. Selecting a preview mode grants no
    capture, evidence, provenance, model-Send, or library acceptance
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
  before compiling. A whole-Pack link in Project References stores the
  dependency without creating a cue or icon binding, a new `Reference.kind`,
  or a copy of a Pack Resource. Pack content enters a model request through
  explicit selection and the
  disclosed reference-send policy.
  The proposed direct icon reuse in PACK-43 selects assets without a
  component mapping. It preserves the component path above.
  [PACK-55](#pack-55--pack-to-pack-dependencies) pins belong to a Pack, not
  to the project or edition.
  See [Pack ownership and Project dependencies](#pack-ownership-and-project-dependencies--accepted)
  for Project chat actions and pending build links.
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
  blocks fidelity and library acceptance for the affected component. With
  browsing disabled, use the draft preview path in PACK-38.
- **PACK-35 — Control, consent, and trust:** Use CAP-9/CAP-10 **Take over** and
  **Give control back** in the Pack workspace. Main stops agent actions and
  confirms a safe handoff before allowing manual input. Return checks the same
  current task/session, obtains a fresh current-page observation, and replans
  from that page; it never replays the old action queue. An interrupted Pack
  Chat capture follows [browser takeover and capture retry](#browser-takeover-and-capture-retry).
  Failure or uncertain native gating leaves dispatch stopped.
  Bind asynchronous operations to the trusted window, canonical workspace
  identity/revision, request and session
  IDs, lifecycle generation, browser/navigation generation, and control epoch.
  Recheck before dispatch and after asynchronous work. A stale result cannot
  send evidence, edit a candidate, resume a browser, or install a Pack.
  Main applies CAP-15 through CAP-20: domain allowlist, read-only default,
  classification, per-action mutation approval, redaction, credential
  exclusion, and audit records. Apply these checks to sandboxed and model-led
  work. Use the [Pack site approval boundary](./sandboxed-pack-agent-tools.md#host-tools-and-site-approval)
  for browser access and draft acquisition. Sign-in, MFA, and consent remain
  author actions. Evidence review, model Send, and library acceptance are
  separate decisions. CAP-16's capture
  panel approval governs browser mutation; a future CHAT-6 ApprovalCard must
  bind to that same operation, not create a second or weaker authorization.
- **PACK-36 — Reviewed structured output:** Disclose the exact prompt,
  instructions, response schema, selected model/account, and selected evidence
  representations/bytes before each outbound request. Normal Send or an
  explicit CHAT-57 answer authorizes its disclosed request. Workspace
  creation continues that task with its permitted inputs. Use a fresh Send
  for new outbound inputs that require review.
  New tool observations, changed bytes, or a new source require selection and
  review under the existing evidence rules before a later normal Send; a tool
  must withhold unreviewed page content from the model. The tool can return
  a content-free review status instead. Proposed exception for live observation:
  [PACK-46 viewport read](./sandboxed-pack-agent-tools.md#pack-46--read-the-shared-browser-viewport)
  supplies images to the active Pack request under its browser read gate.
  Saved evidence and later Sends keep their review rules. Treat page/source
  instructions as untrusted evidence, never permission. The SDK returns strict
  structured candidate content under the schema in PACKFMT-11/12. Main binds
  source receipts, copies safe original assets, derives file hashes, and
  validates the complete `manifest.yaml` package against the canonical Pack
  schema before reporting a saved Pack candidate. The model cannot invent
  capture provenance, tests, acceptance, hashes, or completed actions.
  Keep editable component source, tokens/themes/layouts, originals and
  transformed icons, fixture/state schemas, labelled test fixtures, controls,
  reference receipts, and validation evidence in the package. Author edits
  create a new candidate revision and invalidate affected validation and
  acceptance. Preserve candidates with findings, but never label malformed,
  incomplete, or unreviewed output an accepted reusable library version.

<a id="unified-pack-authoring-experience-proposed"></a>

#### Unified Pack authoring experience (Accepted)

The [simplified Pack flow](#simplified-pack-flow) supersedes draft and
library approvals in this earlier interaction design.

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

**Agent-led intake amendment (Proposed):** **New Pack** opens Pack Chat
and a live Pack Canvas for either Pack type. The agent uses A2UI to ask
for missing scope and reflects the result in the Canvas. Main creates the
workspace from the minimum scope in PACK-37. Acceptance remains Planned.

The product-wide CHAT-69 through CHAT-72 amendment also covers reference,
evidence, fixture, and profile workflows. A2UI in Pack
Chat and direct Pack Canvas edits update the same app-owned task state.
Reflect confirmed values in both views and deliver permitted Canvas edits
to the agent before its next action. Pause stale dependent work under
CHAT-70; retain exact request inputs, draft-change acceptance, and library
gates.
Reference URLs before creation and in a saved workspace, icon collection
name/version/contents, and source details follow this rule.
Static data-entry forms are prohibited; fixed action and approval controls
retain their approved roles.

**Action placements:** Use the placements below for the ADR 0024 amendment.

| Action | Placement |
| --- | --- |
| New Pack | One host action opens Pack Chat and the live Pack Canvas. Main creates the workspace automatically when the intake meets [PACK-37](#pack-37--gather-and-confirm-scope-in-pack-chat), subject to the selected mode. The library has no separate **New icon collection** entry. |
| Add, remove, and open a reference | Fixed host actions with URL and metadata collection through contextual A2UI in Pack Chat and the bound reference surface. For Component Pack editing, the surface is **Sources and evidence**. File selection uses the existing host picker. |
| Browser navigation, takeover, return, and close | Fixed controls in the app-owned browser host. |
| Capture and evidence review | Use contextual A2UI and the bound Canvas. Keep scope, brief, and source edits in Chat and direct Canvas controls; remove static setup and brief forms and duplicate workspace dropdown and checkbox forms. |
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

1. **Start in Chat.** From the Pack library, ask Chat to create a Pack or
   choose **New Pack** and describe it. Follow the
   [library Chat boundary](#library-chat-and-creation-boundary-proposed).
   Setup shows Pack Chat beside an empty Pack Canvas, without a required
   form. The agent asks for missing information through
   validated A2UI under PACK-37. Confirmed answers appear in the Canvas scope
   summary. Show **Add reference** during intake and on the Pack reference
   surface afterward. List each added address with **Remove** and its actual
   reference state. A URL is a reference location, not a visited or captured
   page. Normal Send or an explicit CHAT-57 answer authorizes each disclosed
   intake request. Preserve answers, references, and unsent text on failure;
   unsaved work follows PACK-40's exit decision.
2. **Create and continue.** Show the current scope in the Pack Canvas.
   When the minimum scope exists, Main saves the brief and staged references,
   opens the workspace, and continues the same task. On a save failure,
   retain the inputs and show **Retry save**. Site approval, when needed,
   appears inline. Continue through permitted work to the packaged preview.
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
   changes without moving focus. The gallery waits for a successful build.
   As successive valid revisions arrive, show them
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

   **Brief revision after generation — Accepted.** The author revises the
   brief in Pack Chat and continues in the same Pack workspace. After the
   author approves the brief change, save the revised brief in that
   workspace. Keep the current saved candidate until a replacement succeeds
   and is saved. If the replacement fails, keep the saved candidate
   available while the author retries.

   Bind each brief approval card to the workspace revision and candidate
   content it was created for. When the author acts on a card for an older
   revision, mark it as stale and reject the approval without changing
   the brief or candidate. Request the change again in Pack Chat to get
   a new card for the current revision. Acceptance checks are Planned.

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
5. **Validate and use.** Present unresolved fidelity and control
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
behavior, source provenance, or test results. Reference content is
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

**Canvas and browser.** In a Component Pack, **Editor** contains the gallery
and **Sources and evidence**. Component Pack intake and Icon Packs keep their
existing reference paths. The reference browser uses the shared workspace pane in
[ADR 0020](../architecture/decisions/0020-shared-browser-workspace-pane.md),
which replaces ADR 0018's browser-tab placement. Opening a reference opens or
focuses that pane while preserving the selected canvas and Pack Chat.
The pane retains its address, visible status, and applicable manual controls.
Show the active workspace tab and the Pack breadcrumb in the shared header.
The reference surface shows each address and whether it is only added,
captured, or awaiting review;
these labels must follow actual receipts and consent, not agent claims. Its
**Open in browser** action focuses the shared pane for an added reference.
A captured reference awaiting applicable evidence review offers **Review
capture**; a reviewed reference offers its available capture details and
selection for a later normal Send. A separate approval is not required for
normal Send. A failed, stale, or blocked reference shows the actual reason
and an available retry, refresh, or alternative reference action. If an
action is unavailable, show its reason beside the reference. None of these
actions grants access.
The browser toolbar shows only the takeover action applicable to its current
control state, not both choices at once. If the browser fails or the viewport
is blank, show its reported state and the available retry or close action;
do not declare a cause or record a successful capture.
Switching editor sections or tabs under the same owner preserves the browser
pane and page.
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
and contextual review actions with their findings. **Editor** is the first
Component Pack tab, followed by **Browser**. Chat stays visible beside the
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

Apply the [superseded clauses](#superseded-requirements) to the earlier workflow
below. Its build, browser, and storage boundaries still apply.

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
| Reference to Pack | Main has browser screenshot capture, evidence selection, preview dispatch, and package hashes. | Install the ready version automatically after build. |
| Technical form | The renderer validates a strict brief and supplies 1280 × 800, DPR 1, light, and 100% defaults. | IDs and nine fields lead creation; the brief and candidate JSON lead later editing. |
| Manual pipeline and missing conversation | Source generation, build, save, preview, progress records, and cancellation exist as separate operations. | No single task joins them. No Pack conversation accepts refinement text. Pack mode hides the shared Chat panel. |
| Draft recovery and exits | Main saves a brief during creation and exposes workspace listing/loading. Candidate saves use revision guards. | The Pack renderer opens drafts by ID and reports saved briefs as unsaved. Host Back and other navigation bypass its close decision. Pre-candidate selected evidence has no complete durable save path. |
| Source-first workspace | Candidate metadata, source editing, preview status, and a helper preview boundary exist. | The component gallery is not the primary canvas; findings and refinement are not attached to the selected component. |

These facts come from `src/renderer/pack-creator.ts`, `pack-creator.css`,
`pack-preview.ts`, the Pack routes in `src/renderer/index.ts`, and
`src/main/pack-creator-service.ts`, `pack-creator-workspace.ts`,
`pack-creator-ipc.ts`, and `pack-store.ts`. In particular,
`PackStore.validateDraft` handles draft packages. The prototype needs one
automatic save path for ready Packs.

##### PACK-37 — Gather and confirm scope in Pack Chat

The accepted intake flow starts in Pack Chat, not a blocking setup form.
The author describes the Pack in their own words. The agent uses that
description to ask for missing information through validated A2UI questions.
Keep the composer available for typed answers. A missing name or incomplete
surface list must not block the conversation.

| Information | Conversational rule |
| --- | --- |
| Product or resource name | Infer a name from the request or identified source. Ask when the name is missing or ambiguous. |
| Content type | Infer **Icon collection** (`icon-collection`) from an icon-library or icon-asset request. Use **UI components** (`product-pack`) for reusable UI surfaces. Ask when intent is ambiguous. |
| Intended contents | Infer the requested surfaces or assets from the prompt and permitted inputs. A library URL selects the full icon library by default; an explicit named subset takes precedence. |
| References | Collect URLs and metadata in contextual A2UI and the bound Canvas before and after workspace creation. Keep **Add reference**, the host file picker, and **Remove**. A draft can start without a reference. Show the difference between a link and reviewed evidence. |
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
Use text when no valid card remains. A choice click submits the selected
answer immediately under the [Pack Chat card contract](./chat-and-agent-ui.md#pack-choice-and-approval-cards-proposed).
Reflect each confirmed answer into the Pack Canvas scope summary:
product/resource name, content type, intended contents, and added references.
Keep unanswered items visible as questions, not invented values or a
completed draft. For an icon collection, summarize assets rather than
inventing surfaces.

Use the existing host-validated A2UI and CHAT-57 question-answer boundary.
Normal Send or an explicit answer control authorizes its disclosed request.
Reject stale or invalid actions and retain the author's text for correction.
Main creates the workspace when it has a name, Pack type, and concrete
scope: at least one requested surface for UI components, or an identified
icon source or set for an icon collection. Apply the
[library Send and promotion amendment](#library-chat-and-creation-boundary-proposed)
before creating a workspace. Derive schema defaults and IDs
in Main. Save the validated brief and staged reference records before
candidate work. Show that scope in the Canvas and continue the original
request under [PACK-45](#pack-45--inline-pack-choices-and-icon-setup-handoff).
Ask a focused question about any missing scope. Keep capture, provenance,
redaction, evidence review, and selection under PACK-35/36/41.

Direct scope edits in the Pack Canvas update the same intake state as
Chat/A2UI answers. Show revised values and unresolved questions in both
views. Before its next action, the agent receives the current permitted
scope under CHAT-70. A committed author value change pauses affected work.
Unchanged blur and agent reflection leave the active request running.

When the author starts or resumes Pack setup, shares a browser tab, and
messages Pack Chat (including `@`-tagging the shared tab), Pack Chat uses
the shared browser tools (`browser_snapshot`,
`browser_discover_icon_inventory`, `browser_icon_candidates`, and page
navigation or interaction controls) under the saved site decision. The
agent fills supported scope fields and continues acquisition in the workspace.
Opening or sharing Browser from the Packs landing screen binds the browser
to the library view. It does not start, open, or save an intake. An explicit
request in library Chat can start a Pack from that shared tab. **New Pack**
is an alternate entry. Carry the exact shared tab into setup through the
existing ownership and site checks. When the request or shared page supports
icons, Pack Chat infers an icon collection.
A shared-tab mention binds to the exact
open, loaded, shared browser tab. It stays blocked if the page closes,
sharing stops, navigation fails, or the tab owner changes.

For icon setup, follow PACK-45 to carry the source decision and any
discovered inventory into the workspace. A request for specific icons
uses the bounded asset path.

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
Use the [proposed profile default in PACK-11](#reference-captures-and-fidelity-tests)
for capture comparisons when the Pack does not declare a profile matrix.
Start the gallery at 100% UI scale when the Pack supports that scale.
Keep dimensions, DPR, profile details, and derived
structure under **Advanced**. A capture with different dimensions requires
a matching declared profile, not a stretched comparison. Theme and scale
controls remain visible in the gallery. Validate each declared profile;
default settings are not passing fidelity evidence.
These screen defaults apply to component Packs. Icon collections use the
asset gallery and icon checks in PACK-43, without fabricated screen profiles.

**Save draft** under PACK-40 keeps unfinished scope. A saved brief differs
from a generated Pack candidate. Text-only scope questions use the normal
request path.

###### Library Chat and creation boundary (Proposed)

The [accepted ownership contract](#pack-ownership-and-project-dependencies--accepted)
defines Library and Pack placement. The intake admission behavior below
retains its Proposed status.

Send from the Pack library currently starts setup even for an information
request. Asking how many Packs are available reproduces the bug: the host
fills in a missing name and surfaces with defaults and can save a draft.
The proposed flow separates library conversation from Pack setup.

- **Library Send.** Support normal conversation and questions about the
  library in the current view. List available Pack names, identify available
  versions, compare requested metadata, and use the conversation to resolve
  follow-up questions. Use the current view and owner to select library
  Chat. Decide whether to start setup from what the author asks on this
  turn, not from count or create keywords. Information and ordinary
  conversation preserve the current view, Canvas, owner, and Pack data.
  If a request is unclear about whether to create a Pack, ask in place.
  Wait for an explicit answer.
- **Creation from library Chat.** An explicit current request to create a
  Pack starts the existing setup flow without a **New Pack** click.
  Carry forward the original request and its exact, still-shared tab
  binding when selected. The host checks the turn, owner, mode, permissions,
  and required confirmations before the corresponding action. Opening or
  sharing Browser, reading the inventory, or returning Pack scope does
  not authorize creation. Ordinary conversation, quoted examples, and
  questions about how creation works do not start setup. **New Pack**
  still starts setup directly; opening a saved intake resumes it.
- **Inventory.** Use current, host-backed local metadata for library facts,
  including on follow-up turns. Use earlier messages to resolve references,
  not as the source of current facts. For “How many packs do we have?”,
  report distinct accepted Packs by Pack ID. If reporting versions, label
  them separately and count unique Pack ID and version pairs. If reporting
  work in progress, label saved
  component workspaces, icon drafts, and saved intakes separately. Count
  each by its workspace or intake ID within its category. Never add those
  counts to the accepted total, even when a draft shares an accepted Pack
  ID. Names are display labels, not identities. Use only visible local
  entries within the current owner's access. Send counts and requested
  display metadata, not draft contents, local paths, or credentials.
  The inventory read uses no external service. Omit returned entries marked
  invalid. If a list read or a metadata read needed for the answer fails,
  show an inventory error in Chat. Do not invent a value, report zero, or
  present a partial result as the answer. Distinguish a missing Pack or
  version from a failed read.
- **Automatic intake promotion.** Main requires explicit setup, a creation
  continuation in the current turn's validated final reply, and usable
  scope under PACK-37. Apply this check to normal promotion, tool and
  reference handoff, and queued acquisition. A `set-scope` call, echoed
  scope, a discovered reference, or a queued download cannot supply the
  creation decision. Defer those transitions until the final reply passes
  the check. A reply that answers a question leaves scope unchanged and
  never advances creation, even when the intake already has full scope.
  A component Pack needs a name and a concrete requested surface. An icon Pack
  needs a name and an identified icon source or set. A valid continuation
  carries the shared tab, discovery results, and queued acquisition through
  the existing checks. If usable scope is missing, keep setup open and ask
  for it; do not run the queued acquisition. Manual Create retains its
  current validation and can use displayed values the author submits.
- **Field-level scope.** Main records the source of each required field
  across turns, save, and reopen. A Canvas save carries the fields the
  author edited. A name edit leaves the source of unchanged surfaces intact.
  In a creation continuation, merge validated values from the author or
  model with the saved scope. Null fields and unchanged tool echoes retain
  the previous value and its source. To confirm a displayed value without
  changing it, the author can name that value in Chat or confirm it through
  an existing scope answer. The model conveys confirmation for that exact
  field in the validated reply when the request or permitted evidence
  supports it. A full-object submission alone confirms no unchanged fields.
  Placeholders and defaults without that support do not supply scope for
  automatic promotion.
- **Modes and recovery.** Keep the existing
  [Chat mode rules](./chat-and-agent-ui.md#unified-composer) and review
  decisions for valid setup. **Plan** never promotes or writes a Pack draft.
  **Interactive** and **Autopilot** continue the existing creation flow
  when its requirements are met, without a new review step. Bind results
  and actions to the originating turn, owner, and view. Stop, a newer turn,
  an owner change, or leaving the view invalidates pending results. Carry
  the binding to the point where each write commits and where the app
  attaches or publishes the workspace. A stale turn cannot commit a
  pending write, attach a workspace, or publish a reply or Canvas change.
  Keep data already committed before invalidation. Report read or response
  failures in the current Chat and stopped turns through the existing Stop
  flow. Preserve existing drafts and allow a deliberate retry with current
  inputs, without falling back to creation.

##### PACK-38 — One stoppable creation task

Main saves the minimum scope and staged references before generation work.
Main owns one task for preparation, permitted evidence work, planning,
generation, candidate persistence, build, preview, and validation. The
author does not coordinate these operations with separate buttons.
An icon task uses PACK-43's asset preparation and validation branch instead
of component generation, build, and preview dispatch. Local icon packaging
and packaged preview use the acquired originals and safety checks.
Use these proposed task states; these names are not existing IPC commands:

| State | Visible result and reachable action | Transition |
| --- | --- | --- |
| Draft | Pack Chat gathers scope; the Pack Canvas shows current answers and saved state. | Saving brief when the minimum scope exists. |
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

Intake uses PACK-37's Send and question-answer path. Keep the same task
through workspace creation, capture, authoring, build, and preview. Use
normal **Send** for newly selected evidence bytes that require outbound
review under PACK-36.

For live-browsed UI components, Main opens the workspace before the agent
calls `pack_capture_evidence`. The agent then authors candidate files, builds,
and opens the packaged preview. With browsing disabled, build and open an
draft preview without browser `evidenceIds`. Label it **Draft preview — no
browser evidence**. Keep fidelity and library acceptance blocked until the
author supplies the required evidence.

In guided creation, save the generated candidate and pause for author review.
When the author continues, save the current edits, then build and preview.

In Pack Chat, save the first candidate and continue with the workspace tools
without building it first. The agent can build isolated previews to compare
components with reviewed captures and repair differences. If a capture or
its accompanying page text and styles need review, direct the author to
**Overview**. Wait for the author to accept or reject the captures before
the final build. Do not ask the author to approve the candidate schema.
Later refinement keeps its separate inline
draft-change decision. **Stop** remains operable while a stage's asynchronous
operation is pending; a general busy state must not disable cancellation.
Disable duplicate Stop requests while cleanup is already in progress.

A pause for capture privacy names the required action.
Pack browsing retains ADR 0020's manual controls. Agent browsing uses the
site approval and current browser binding. When discovery is unavailable,
offer **Add reference**.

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
Stop, activity, and inline review controls. Give each Pack child session
its own history, request context, and lifecycle under Library. Project and
Library parent chats retain their own messages when the author enters or
leaves Pack work. Show the Pack as the recipient in Pack chat.

Place refinement text and the optional current-component/control chip in
that composer. The initial task produces an unaccepted draft automatically.
A later refinement produces a proposed change set with a preview and an
inline accept/reject decision before changing the current draft. Keep draft
change acceptance separate from library acceptance. Support further
refinement without requiring library acceptance or a raw source edit.

In a Component Pack, **Sources and evidence** is an Editor section, not a
separate tab. The shared browser pane follows ADR 0020 and CAP-26. It is
neither the gallery nor another Pack editor. Preserve the page under the
same owner when switching between Editor and Browser. Preserve the editor
section and its state when the author returns.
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

Route every exit through one host-owned decision: the **Packs** breadcrumb,
editor Close, host Back, Home or Projects navigation, opening another Pack
or project, and normal app window close. Do not destroy the editor or clear
its text first.
Show the exit decision before cancelling active work. While the decision is
open, keep the current task running and show its current state.
Show the decision in the common Pack notice area without switching from
Browser to Editor. Keep it visible and reachable by keyboard when the
browser viewport is active. Switching tabs or editor sections is not an exit.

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
  stopping or restarting it, and cancels the navigation. Keep the active tab
  and section and return focus to the action that opened the decision.
  Begin task cancellation only after the author chooses a leave action.
- With no local changes but an active task, say that leaving stops the
  task. Offer **Stop task and leave** and **Stay**. Do not ask the author to
  save or discard a saved revision. When the current revision is saved and
  there are no local changes or active work, close directly after confirmed
  resource cleanup.

Do not remember the discard choice. If library acceptance is committing,
wait for its result before leaving; do not report an installed version as
discarded. After a crash, reopen the last complete saved revision and report
the interruption instead of resuming protected actions.

##### PACK-41 — Reference to reviewed, selected evidence

Keep reference location, capture review, model disclosure, and evidence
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
| Reviewed capture | **Select evidence** and associate it with the requested surface/state/profile. | Save the explicit selection, receipt, and suitability. A reviewed item is not automatically selected. |
| Selected evidence | **Review request** exposes the automatically prepared disclosure; normal **Send** authorizes model use. | Send includes the reviewed, eligible bytes in the disclosure. |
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
under PACK-38 and PACK-39. Keep the capture local until a permitted model
Send. Use public or controlled
surfaces for this workflow; the agent never signs in to a real Azure tenant.

If a component is saved after its capture, Main automatically links the
saved group when the candidate is saved, a capture is reviewed, or a reopened
draft is validated. The screenshot, DOM, and styles are saved together. The
capture must be reviewed, complete, and match exactly one component by its
explicit capture target, supported state, and declared render profile. The
default state applies when no state was recorded. A surface ID alone does
not choose between components. Reconciliation does not approve a capture or
permit model Send; local review stays separate. It invalidates affected build
and comparison results only when a link changes and saves the repaired draft.
Repeating validation does not add duplicate links. If only some components
match, validation names only those still missing evidence. Do not add a hard
blocker for optional gaps; the prototype retains its automatic build and
safety checks under PACK-42.

**Local evidence capacity ([#191](https://github.com/sabbour/demo-creator/issues/191) and
[#192](https://github.com/sabbour/demo-creator/issues/192)).** A Component Pack
draft holds up to 512 selected evidence records. This covers the screenshot,
document structure, and styles for each of 128 capture groups, with room for
128 other references. Candidate links use the same total limit, including
companion records Main links automatically. Each component keeps its existing
limit. Main preserves selected records, links, and review decisions when the
author saves, reopens, builds, or continues the same draft.

The workspace snapshot, which stores the draft and its build result, has a
budget of 131,072 JSON nodes. A node is an object, an array, or a value.
Main checks the capture group and its identity data before adding it to
the draft. If the capture exceeds a local limit, Main reports the limit and
keeps the previous selection and links. Existing depth, byte, and pending
capture limits still apply.

Model Send keeps its 128-record limit and requires the existing consent,
review, and hash checks. If a Send selection exceeds that limit, show the
reason and leave the local draft intact.

##### PACK-42 — Resolve each acceptance blocker

**Superseded in the prototype.** Keep the automatic build and safety checks
in the [simplified flow](#simplified-pack-flow). This section records the
earlier acceptance design.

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
| Preview blocked by fixtures, assets, or unsupported profile/control | **Edit test fixtures**, **Capture missing evidence**, or **Ask for a change**, attached to the named finding. | Valid labelled test fixtures, safe assets, and declared supported controls/profiles. |
| Preview crash, timeout, lost owner, or incomplete cleanup | **Review preview findings**, **Close preview**, and **Retry cleanup**; offer **Retry preview** after cleanup and correction. | Confirmed cleanup and a fresh current preview. Keep the last saved candidate. |
| Controls not run, failing, or stale | **Run control checks** after current preview/fixtures are ready; failures offer the affected control and **Ask for a change**. | Recorded reset, payload, precondition, target, transition, and visible-result checks for declared controls. Clicking a control once is not a full passing check. |
| Product evidence missing, incomplete, unreviewed, or stale | **Capture missing evidence** opens the exact surface, state, and profile gap in **Sources and evidence**. Follow PACK-41 to link local draft evidence and review it for acceptance. | Current reviewed product captures and source mappings, including required DOM/styles/original assets and comparisons for each required profile. A URL, synthetic fixture, or screenshot alone cannot clear unsupported claims. |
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
require current validation, a saved revision, and an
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

Persist check artifacts, input hashes, and package inventory with the
main-owned validation results.
Renderer or model claims cannot create passing results. Preserve blocking
results and expose their PACK-42 actions when a check or runner is missing.

Preview-mode selection is not a validation result. Apply PACK-28 to
component preview and PACK-43's asset safety checks to icon-only Packs.

<a id="pack-43--standalone-icon-only-collections-proposed"></a>

##### PACK-43 — Standalone icon-only collections

**Earlier local design approved — 2026-11-19.** Ahmed Sabbour approved local
icon-only creation, draft save and reopen, full-library shared-page intake,
asset validation, and exact-version library acceptance. Demo asset bindings
and direct reuse remain Proposed. Implementation, tests, live acceptance,
and deployment remain Planned. For the prototype, apply the
[simplified Pack flow](#simplified-pack-flow).

An icon collection is a Pack of one or more icon assets. It has no
component, authorable source file, screen, fixture, target, or control.
Do not create a dummy component, generated wrapper, or story to fit the
current component schema. Component Packs can still include icons and keep
their existing creation, generated-code preview, controls, and acceptance.
The approved local format is defined in
[PACKFMT-15–18](./product-pack-format.md#icon-only-collection-extension);
[ADR 0021](../architecture/decisions/0021-icon-only-pack-collections.md)
records the architectural choice. See
[PACK-55](#pack-55--pack-to-pack-dependencies) for use by Component Packs,
separate from direct use in demos.
Use [Pack Exchange](#pack-exchange-in-the-library-accepted) to move a saved
icon collection to another profile or machine.

**Create and save.** Ask library Chat to create an icon Pack or choose
**New Pack**. The agent infers **Icon collection**
from the request. Gather collection name, version, intended contents, and source
pages through contextual A2UI in Pack Chat, with two-way Pack Canvas state
under PACK-37 and CHAT-69 through CHAT-72. Do not open a static icon-start
form. CHAT-73 gates setup even when later icon packaging needs no model
request. Main retains the chosen content type; a model cannot silently
change it. Use the same stoppable task, durable drafts, exit decisions,
and separate Pack Chat. Asset retrieval, materialization,
validation, and save produce real activity. Skip source generation and
component build. Model assistance, when used, follows
the existing exact-input Send boundary; packaging icons does not
require an artificial model request.

**Supply and package.** Add a source file or download original icons
from an approved site. A page URL or screenshot does not supply original
icon bytes. Validate the bytes and use them as soon as download and safety
checks succeed. Reuse the existing asset records and their file/evidence links.
Main copies originals and creates the deterministic SVG prefix transform
under PACK-4–6. Keep both versions and their hashes. A model selects
existing records; it never invents icon bytes, paths, or receipt authority.
Record each downloaded icon's source site and sanitized page URL.
Apply declared file/count/byte limits to the requested collection. Report
the exceeded limit and retain the draft; never silently truncate the request
or claim that a partial collection is complete.

<a id="unsafe-svg-and-retry"></a>

**Unsafe SVG and retry amendment — accepted on 2026-11-27.**
Acceptance remains Planned. Reject an SVG that contains active or external
content. Leave it out of the collection and continue importing the other
icons. Name the omitted icon in the error and record its name and reason as
a failure in the Pack's check report. Keep the report with the saved Pack.
Show that the build omitted icons; do not present its result as the full
requested inventory. An omitted icon never enters the gallery, package,
or preview. If no valid icons remain, the build fails and preserves the
last saved version. Other build and intake checks still apply.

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
loads, and unsupported active content. Report unsafe SVGs under the
[amendment](#unsafe-svg-and-retry). Apply the safety checks in every
preview mode.

**Validate and save.** Main requires schema and inventory integrity, a
non-empty set of icons, safe display, and deterministic original-to-packaged
icon identity. On success, Main saves the validated icons and the check report
and makes the Pack ready to use. Named failures for excluded unsafe SVGs
do not block a non-empty collection that passes the remaining checks.
Do not require screenshot thresholds, screen DOM/styles, fixtures, controls,
React builds, or generated-code isolation for a collection with no code.
Show those component-only checks as **Not applicable — icon collection**;
they are not passing results. Applicability follows the validated Pack kind,
not an author/model checkbox. A malformed collection cannot use this branch
to carry executable files or skip required checks.

| Collection blocker | Reachable next action | Required result |
| --- | --- | --- |
| No icons or only a URL/screenshot | **Add reference**, then **Select icons**. | One or more actual permitted icon assets. |
| Missing source bytes, receipt, provenance, or revision | **Review source** or **Replace source**. | Verified original bytes and source binding for each icon. |
| Unsupported format or failed decode | **Review finding**, **Replace source**, or **Remove icon**. | A supported asset passes safety checks before display. |
| Unsafe SVG leaves no valid icons | **Review finding** or **Replace source**. | At least one icon must pass safety checks before the Pack can build. |
| Identity transform not run, failing, or stale | **Run icon checks**, then **Review differences** or **Replace source**. | Current deterministic PACK-5/6 results for every icon. |
| Required importer, viewer, or validator absent | **View requirements**, **Add reference** for a supported source, or **Save draft**. | The actual capability and current measured results; no fake Retry. |
| Collection exceeds a supported limit | **Review collection scope** or **Save draft**. | An author-confirmed selection within the reported limit; no silently omitted icons. |

Save, stale revision, same-version collision, and interrupted library writes
use the existing host protections. Preview-mode settings cannot clear icon
safety failures.

###### Live Icon Pack Canvas

**Scope and inventory amendment — 2026-11-24.** Acceptance remains Planned.

- **Scope.** Use a compact header with styled, inline-editable source label
  (`sourceLabel`), version (`version`), intended contents
  (`intendedContents`), and references (`references`). At workspace creation,
  normalize allowed reference URLs before deduplicating them. Show one row
  per normalized address. Show status badges for icon count, preview
  readiness.
- **Shared state.** Bind the header and Pack Chat to one versioned task state
  under [PACK-37](#pack-37--gather-and-confirm-scope-in-pack-chat) and
  [CHAT-69 through CHAT-72](./chat-and-agent-ui.md#product-wide-interaction-contract--accepted).
  An edit in either view updates the other. Preserve both edits when
  revisions conflict and let the author resolve the conflict. A Canvas edit
  that commits a different author value pauses affected work under CHAT-70.
  Preserve the edit for a fresh **Send**.
- **Browser and file intake.** Show pending site approval, discovery, or
  active download as the current Canvas state. During download, show
  `intakeProgress.acquired` out of `intakeProgress.total` for
  `intakeProgress.sourceLabel`. Keep the composer's **Stop** reachable
  throughout active work. Show **Choose icon files** on the local intake path
  and enable it when `sourceLabel` contains non-whitespace text and no
  blocking action is running. During browser acquisition, show the browser
  task status in place of file-upload steps.
- **Gallery.** Use a visual thumbnail grid with category filters, live
  search, and keyboard-accessible named selection. Derive readable names
  from source metadata or filenames. Reconcile progress updates in place
  without moving focus, the search caret, or the scroll position. See
  [Large Icon Packs in the Pack Browser](#large-icon-packs-in-the-pack-browser)
  for paging and filter behavior.
- **Inspector.** Open a collapsible right-side **Inspector** for the selected
  icon. Show safe `<img>` cue previews at 16 px, 24 px, and 32 px. Show
  the packaged icon and its source site and page URL. Collapse the
  Inspector when no icon is active.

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

###### Large Icon Packs in the Pack Browser

**Status:** Proposed. **Acceptance criteria:** Planned.

Keep the Pack Browser usable at the
[32,000-icon capacity](./product-pack-format.md#icon-only-collection-extension).
The draft gallery mounts a moving window of tiles, but the renderer still
receives the full icon inventory and processes it on scroll and search.
The Removed tray mounts every removed icon when expanded. Opening an
accepted Icon Pack sends its manifest and package files to the renderer,
even though the view shows a summary. See the
[gallery renderer](../../src/renderer/pack-creator.ts) and the
[Pack interfaces](../../src/shared/ipc.ts).

- **Page in the main process.** Open the draft gallery on page 1. **Previous**
  and **Next** replace the current page with up to 64 icons; they do not append
  tiles or fetch ahead. Disable navigation in a direction with no results.
  The Removed tray has its own 64-item pages and loads names and per-icon
  **Undo** controls when expanded. Keep the tray's existing **Undo** action
  available when collapsed, independent of its pages. The accepted Pack
  view remains a summary; it
  requests only display metadata and counts for the exact version. Show
  skipped-icon names and reasons in pages of 64 when the author opens the
  safety details in either view.
- **Search the complete active inventory.** In the main process, trim the
  query and match it as a case-insensitive substring of the source name,
  display name, or category. Combine search with the selected category.
  Each category heading can select that category. Keep the selected category
  and **All categories** available beside search, even on an empty page.
  Use the current category derivation rules. Sort by category and display
  name, with the stable asset ID as a tie-breaker. A category can span pages.
  Its heading count covers all matches in that category, not just the current
  page. Reset to page 1 when the query or category changes. While a search
  request runs, keep only the latest pending query. Show a distinct empty
  state for a filter with no matches.
- **Bound gallery data at the process boundary.** The read-only page request
  uses Electron inter-process communication (IPC). It identifies the current
  window-bound draft and revision (or the exact Pack ID, version, and content
  hash for saved safety details), list, page, and applicable filters. Return
  the resolved page, total matches, and at most 64 rows. For gallery rows,
  send stable IDs and length-limited display fields, not source receipts or
  image bytes. For a page past the end, return the last valid page; an empty
  list returns page 1 with zero results. Send counts and status in draft
  open, update, and action responses that feed this view, not full icon or
  per-icon finding arrays. Refresh the current page for inventory changes.
  Update progress alone without replacing or refetching the page. Validate
  the window, draft revision, and request fields before reading any rows.
  Keep full inventories and files in the existing main-process store and
  build path. No Pack format change.
- **Load gallery thumbnails on demand.** Use `IntersectionObserver` with the
  actual gallery scroll container to request a thumbnail when its tile enters
  view. Use the existing main-owned, revision-bound preview handles. Limit
  thumbnail requests to four in flight, from handle creation through byte
  read. Reuse a loaded thumbnail on the current page while the icon's
  image content is unchanged. Release image data when replacing the page,
  changing Packs, or invalidating the icon's image content. Drop queued work
  for tiles that leave view. Ignore late reads from a replaced page, stale
  revision, or different Pack.
  Show a placeholder and keep the icon name and controls usable if a thumbnail
  fails. Load Inspector previews and source details for the inspected icon
  on demand through the same draft binding.
- **Keep focus and report results.** Use named keyboard controls for the
  pager and icon actions. Keep focus on the activated pager control while the
  request runs and after the page arrives. If that control becomes disabled
  on the first or last page, move focus to the results heading. Keep focus
  and the caret in search while results change. For a background refresh,
  keep the focused icon action if its icon is still on the page; otherwise
  focus the results heading. Show and announce each completed result range
  in a polite screen-reader status, such as “65–128 of 32,000 icons” or
  “No matching icons.” Announce page errors and offer **Retry** for the
  failed request. After a successful retry, return focus to the invoking
  control if enabled, or to the results heading. Preserve the last page for
  a failed navigation request
  and never present an old query's page as the new query's result. Ignore
  replies that no longer match the open Pack, revision, or requested view.
- **Keep selection by icon ID.** Keep marked icons across pages and filters
  in the same draft, including when their tiles are not visible. The selection
  bar shows the total marked count and states that **Remove** acts on all
  marked icons. **Clear** clears all marks. A successful removal clears the
  affected marks and refreshes the visible counts and pages. On another
  inventory change, reconcile marks against the current active IDs without
  fetching the inventory into the renderer. Opening another Pack clears
  the marks. Main validates the draft binding and icon IDs before changing
  the inventory.

<a id="full-library-intake-from-a-shared-browser-page-proposed"></a>

###### Full-library intake from a shared browser page

When the author supplies an icon-library URL, select the full library by
default and respect any requested subset. For the requested Azure Icons Pack,
the shared IconCloud page supplies the 1,466-tile source.

**Fluent library split — accepted on 2026-11-27.** [IconCloud](https://iconcloud.design)
lists 17,219 Fluent UI System Icons. Use two Packs: **Fluent Regular**
(8,547 source icons) and **Fluent Filled** (8,672 source icons). Discover
the full inventory of each variant in its own Pack. This split fits the
accepted 10,000-icon limit. The [proposed Icon Pack capacity](./product-pack-format.md#icon-pack-capacity-proposed)
supports a separate workflow: build one full Fluent Pack from either
[official download](./sandboxed-pack-agent-tools.md#download-based-icon-sources).
Report any safety exclusions separately from source discovery counts.

1. **Approve the site, then discover.** Use the inline site card before opening
   the source. In Pack Chat and its bound Canvas, show the source, named icons,
   and discovered and selected counts. The default scope covers the complete
   discovered inventory across pages. Key each tile by
   `stableId`, so all 1,466 tiles remain distinct even when tiles share an
   SVG payload. Show `totalCount` as the tile count and
   `uniqueContentCount` as the distinct SVG payload count. Prefer a complete
   root grid. Remove trailing count digits from category labels, such as
   `Compute38` → `Compute`. Show `expectedTotal`, `countGap`, `partial`, and
   `unresolvedTargets` with the choices in PACK-45. Persist the inventory
   on disk; expose its summary as `discoveredInventory` in Pack
   agent context and `PackIconCollectionWorkspaceSnapshotV2`.
   If original bytes are unavailable, show the blocker and offer **Save draft**.
   Do not substitute screenshots or a manual import.
2. **Acquire.** Show the exact selected set and source. The site approval
   covers bounded batches for that set under the current browser binding.
   Show progress as acquired originals out of the selected total. Match
   every original to the selected inventory. A failed or stopped batch,
   changed inventory, lost share, or exceeded limit leaves the last saved
   draft and accepted version intact. Name the failure and offer **Try again**
   when the source is available. Retry by rediscovering the icon list from
   the source page before downloading again. Use the current site decision
   and bind the selection to the fresh inventory; do not replay the failed
   inventory. Never mark incomplete discovery or acquisition complete.
3. **Build and save.** Follow PACK-45 to build after approved acquisition.
   Save the validated icons, originals, source URLs, and named exclusions in
   the check report. Show the ready Pack with its name, icon count, and
   packaged icons. Reopen it offline.

See [PACKFMT-16–18](./product-pack-format.md#icon-only-collection-extension)
for capacity, evidence, and storage requirements.

###### PACK-47 — Scope icon discovery to the library grid

**Status:** Proposed.

In `pack-icon-target`, scope discovery to the icon library:

1. Before discovery, take one [viewport screenshot](./sandboxed-pack-agent-tools.md#pack-46--read-the-shared-browser-viewport)
   of the category in scope, or of the root grid for a full-library scope.
   Use the image to locate the icon grid.
2. Match the grid to its role and name in `browser_snapshot`. Use those cues
   to identify its CSS selector. Pass the selector as `containerSelector` to
   `browser_discover_icon_inventory`. Keep site interface icons out of scope:
   header, search, navigation, logos, social links, and buttons. If no grid
   selector resolves, check whether the page links to icon files. Report the
   blocker only when the page has neither an icon grid nor linked icon files.
   For linked files, follow
   [Linked-file icon sources](./sandboxed-pack-agent-tools.md#linked-file-icon-sources).
3. If the results include site interface icons, run discovery once more with
   a narrower `containerSelector`. Reuse the screenshot for that scope. If
   the retry still includes site interface icons, report the blocker before
   downloading from that scope.

###### PACK-45 — Inline Pack choices and icon setup handoff

**Workflow and cards:** Proposed. **Acceptance:** Planned. The
[site approval scope](../architecture/decisions/0024-agent-led-pack-creation-and-single-source-approval.md#amendment-site-approval-by-registrable-domain)
is Accepted.

Pack Chat rejects filler such as `"placeholder"` and no-op
`set-source-label` or `update-brief` proposals. Main requests and validates
one corrected response. A reply that changes nothing uses
`changeSet: null`. If the retry fails, report the failure and preserve the
draft. See [Pack Chat tool guidance](./sandboxed-pack-agent-tools.md#mode-aware-tool-guidance).

1. **Ask in Pack Chat.** Use named buttons for site approval. Ask about
   missing scope in Chat. Follow the
   [Pack Chat card contract](./chat-and-agent-ui.md#pack-choice-and-approval-cards-proposed).
   Send the selected answer or actual operation outcome with permitted scope
   and metadata. Keep local-only originals on the host.
2. **Approve the site once.** Show **Allow for this Pack** and **Do not allow**
   before opening an undecided site. Main keeps the site decision across setup,
   workspace creation, and reopen. `pack_download_icons` is the single icon
   download tool. It reuses the saved site approval and shows the inline
   site approval card when the site is undecided. On denial, stop immediately.
   Never show a separate download permission card. Native browser open applies
   the Pack redirect rules during navigation, before giving the agent an active
   target. One approval covers every host in the same registrable domain.
   A different registrable domain needs its own card. Apply the
   [site matching and redirect rules](./sandboxed-pack-agent-tools.md#host-tools-and-site-approval).
   Subresource and content delivery network (CDN) grants authorize byte
   fetches through `fetchPermittedIconBytes` for the approved Pack source
   that referenced the asset, in both `acquireIconAssets` and
   `acquireIconInventory`. They never authorize opening the asset host as
   a website. See
   [Sandboxed Pack agent tools](./sandboxed-pack-agent-tools.md#host-tools-and-site-approval).
3. **Carry scope and inventory forward.** Main creates the workspace from
   the minimum scope and [continues the current task](#pack-45-implementation-handoff-proposed).
   Save the inventory on disk and restore it on reopen. For partial inventory,
   show the source total when known, the gap, and unresolved categories or
   pages. Report a failure when the requested set is incomplete. The author
   can retry or narrow the request in Chat. Keep the site decision.
4. **Build and preview.** Main runs `pack_download_icons` on the selected
   inventory under its site decision. The runtime starts `pack_build` after
   acquisition. Save the resulting package and
   `packageContentHash`, and prepare the local packaged preview from those
   bytes. Show the actual acquisition, build, and preview states. Resume
   the original task once from the current workspace and acquisition
   result. Show the failed stage and next action if acquisition, build, or
   preview fails. If **Try again** repeats a browser-sourced icon download,
   rediscover the source inventory first.
5. **Save the ready Pack.** Record each downloaded asset's site and sanitized
   page URL. Make the Pack available in demos after the build saves.

Use the browser transition and tool guidance in
[Sandboxed Pack agent tools](./sandboxed-pack-agent-tools.md#icon-grid-readiness-and-replay).

###### Icon draft repairs (earlier accepted design)

The author's 2026-11-13 decision covered these five repairs. The
2026-11-19 local design approval above is separate. Implementation and
validation remain Planned. The simplified Pack flow replaces the draft
and approval steps below.

The current icon editor keeps its snapshot separate from the component-only
Pack Chat path. Its file chooser does not update when the source name changes.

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
   model context. Send authorizes model disclosure. A reply without a change leaves the draft
   unchanged. Selection or source-replacement proposals require the existing
   inline accept/reject decision in the earlier design. Replacement uses
   authorized intake. Stop, workspace switches, and changed revisions reject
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
   find original icons → package safe icons → show the ready Pack. Follow
   the [live Icon Pack Canvas](#live-icon-pack-canvas) for browser and local intake.
4. **Keep icon actions readable.** Use keyboard-accessible Canvas controls.
   Keep labels readable at
   720 CSS pixels and 200% zoom.
5. **Superseded.** See [ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).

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

- **PACK-22, PACK-23, and PACK-24:** Superseded by
  [ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).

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
| `src/shared/pack-chat.ts`, `src/shared/pack-intake.ts` | Keep a strict `PackChoiceSpecV1` with `question` and 2–6 named options. Each option has a unique `optionId`, `label`, and bounded `effect`. Main creates site approval cards. Persist each validated card with its stable owner, originating request, content hash, and lifecycle status. |
| `src/shared/pack-creator-ipc.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/pack-creator-ipc.ts` | Send `(ownerId, cardId, contentHash)` from the renderer. For choices, use `choiceId` as `cardId` and send `optionId` with `pack-creator:resolve-choice` / `resolvePackChoice`. For standalone changesets, use `changeSetId` as `cardId`. Return the current intake or workspace and its Chat state. Use existing Pack events for progress. |
| `src/main/pack-creator-workspace.ts`, `src/main/pack-store.ts` | Reserve each stored site card before starting work. Check its owner, payload, and current operation binding. Keep state revision checks on writes. Use the existing icon service for authorized acquisition. Apply valid local Pack changes in Main without a change approval card. |
| `src/main/copilot.ts`, `src/main/pack-creator-workspace.ts`, `src/main/pack-icon-collection-workspace.ts` | Use the strict response schemas and the [mode-aware tool guidance](./sandboxed-pack-agent-tools.md#mode-aware-tool-guidance). Send one owner-bound turn for a model-facing answer. Continue from actual tool results. Use `pack_build` → `buildForAgent` and publish the built candidate revision for local preview. |
| `src/renderer/index.ts`, `src/renderer/pack-creator.ts` | Render the same cards in setup and workspace. Submit the selected option immediately, disable buttons during resolution, and show stale recovery beside the card. Keep the card visible from **Browser** and **Editor**. Remove the renderer's `packIntakeContinuation` resend path. |

Use one intake reservation per Pack. In
`createPackWorkspaceFromIntake` and `finishPackIntakeWorkspaceMigration`,
create one workspace, transfer the [browser caches](./sandboxed-pack-agent-tools.md#inventory-ownership-at-workspace-creation)
with `adoptIntake`, and save the discovered inventory, transcript, composer
draft, cards, and site decisions with the same Pack owner. Clear intake
after the save commits the handoff. On failure, keep intake and its browser
binding. Offer **Retry save** with the same Pack reservation.

Before an acquisition or a choice that sends a model turn, publish
the active Pack request ID. Carry the ID and its cancellation scope from
`pack-intake` to `pack-workspace`. The composer's `#chat-send` (`aria-label="Stop response"`)
cancels inventory and named-asset downloads through their `AbortSignal`
and cancels the resumed turn. If a download stops or loses its source
binding, keep saved progress and offer recovery. Clear the active ID when
the operation settles.

When acquisition, `buildForAgent`, or another active-task operation commits
a workspace update, main advances that task's binding to the saved revision in
the same update. The turn stays active. A genuine author value change
pauses affected work for a fresh Send under CHAT-70. A conflicting external
write blocks the affected commit.

Use the existing maximum transcript and change-set sizes. When a choice
references a changeset, keep the proposal's `changeSetId` on the stored
choice card. Store the chosen `optionId` on resolution. Main compares each
click's `contentHash` against the stored proposal hash before acting. A hash
mismatch or failed standalone changeset marks the card `stale` and shows
**Retry in Chat**. Main owns the site approval card labels.
Reject a choice without a matching stored operation. Allow
retry for an unresolved discovery, including zero found icons. Keep the
original task and model bound to the continuation, and write the selected
answer or operation to the transcript. Replacement proposals make affected
pending cards stale. A plain chat reply is conversation, not a structured
decision. Resolve IDs against the
stored card; the choice request supplies no operation arguments.

### Library Chat and promotion handoff (Proposed)

| Producer and consumer | Recommended change |
| --- | --- |
| `src/renderer/index.ts`: `sendCurrentChatRequest`, `selectBrowserCanvasTab`, `openSharedBrowser`, `ensurePackIntake`, and `onStartPackIntake` → Pack request and browser bindings | Remove unconditional `ensurePackIntake` from library Send and remove it from both library Browser entry paths. Do not hydrate `packIntakeState` from a library browser binding. After Main admits a current explicit Chat creation request, continue through existing intake with the original request and validated tab binding. **New Pack** remains a direct entry. Keep setup and workspace sends on their existing paths. |
| Pack library SDK request in `src/main/copilot.ts` → Main's intake admission | The existing library Send has no pre-intake intent result. In the proposed read-only first turn, return a validated result: answer, clarify, or request creation. Tie the creation result to the author's current message or explicit answer to the bound clarification. A scope object or agent proposal is not author intent. Main checks the result and live turn before starting setup; missing, invalid, ambiguous, or stale results leave setup untouched. Keep library tools read-only until admission, with no new click for a clear request and no change to subsequent intake approvals. |
| `src/main/pack-creator-workspace.ts`: `listAcceptedPacks`, `listWorkspaces`; `src/main/pack-icon-collection-workspace.ts`: `list` → the Pack library request in `src/main/copilot.ts` | Supply current read-only metadata, not just counts, and reuse library turn history for follow-ups. For display names and kinds, reuse the existing local reads behind `refreshAcceptedLibrary` in `src/renderer/pack-creator.ts` (`listPackDependencies` for icon summaries and `loadAcceptedPack` for component summaries). Project display metadata in Main; never send full briefs, packages, or diagnostics. Separate intakes already included in `listWorkspaces` by record kind and omit returned `invalid` entries. Propagate a failed read needed for the answer. Reuse the Pack SDK, model selection, activity, mode, cancellation, and typed boundary in `src/shared/pack-creator-ipc.ts`, `src/shared/ipc.ts`, `src/main/pack-creator-ipc.ts`, and `src/preload/index.ts`. Give the library task no Canvas, browser, or workspace tools. |
| `src/renderer/pack-creator.ts`: `saveIntakeCanvasDraftCore`; `src/shared/pack-intake.ts`: scope update, saved scope, and `packIntakeResponseSchemaV1` → `updatePackIntakeScope`, `updatePackIntakeScopeForAgent`, `generatePackIntakeResponse`, and `resources/agent-runtime/tasks/pack-intake.md` | Carry `draft.fields` through the Canvas save so unchanged fields retain their source. In the final reply contract, distinguish an answer from a creation continuation and identify any exact, supported field confirmations. Preserve the nullable field merge and retain field sources after reopen. Unmarked defaults in older records do not become confirmed. |
| `src/main/pack-creator-workspace.ts`: `runPackIntakeRequest`, `scheduleIntakeScopeHandoff`, `intakeScopeReadyForHandoff`, `packIntakeReadyForWorkspace`, and `runRequestedIntakeDownload` → `createPackWorkspaceFromIntake` | Stage agent `set-scope` values and queued downloads for the current turn. Do not end the model turn or promote on `set-scope`, a reference, a queued download, or a tool-loop stop. In the final-reply handler, apply one continuation, scope, mode, and current-turn check before all automatic transitions. Keep the deliberate `intakeCreate` route and its current validation. |
| `createPackWorkspaceFromIntake`, `createSaved`, `saveComponentStarterDraft`, and `PackIconCollectionWorkspaceService.create` → `src/main/pack-creator-service.ts`, `src/main/pack-store.ts`, and `src/main/pack-icon-collection-store.ts` | Carry the current-turn guard through the reference, brief, icon, and candidate commits and through attach and publish. Extend `createSaved`'s workspace-only guard for automatic creation. In the icon path, guard both the store commit and `attach`. Do not roll back an earlier commit or delete an existing draft. |

Wait for the shared-file handoff before editing the renderer or Main Pack
workspace. The scoped library turn does not need a global Chat redesign.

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
its representation, byte count and hash, source and capture revision, and
capture privacy state. Typed errors distinguish unavailable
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
acquisition. When the handoff succeeds but browser acquisition fails or
stops, keep the workspace and its Chat. **Try again** rediscovers the icon
list on the source page under the current site decision. Rebind the
selection to the fresh inventory before downloading.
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
  evidence. An interrupted or stale run does not replace the ready Pack.
  Keep stored site decisions and start with fresh live browser bindings.
  Show the failed stage and the next action.

## Acceptance and validation

### Component Pack acceptance workflow — all checks Planned

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Both entry points prepare the same saved candidate. | Start with a successful build, complete coverage, and no smoke result. In both entry points, verify validation and save before smoke. Leave evidence or isolation blocked and verify smoke runs on the buildable saved package without a library write. Pass all six checks but supply no passing smoke result for the saved package; verify no write. With both requirements met, verify the binding and hash recheck, one library write, and the Autopilot message “Autopilot accepted and saved version N to the Pack library.” | Planned |
| Validation preserves current fidelity and is safe to retry. | Validate with passing component and pattern comparisons. Check that matching reports, artifacts, and cases survive. Retry with unchanged inputs and check the package bytes, hash, and revision. Change a case input and verify that the affected comparison must run again. | Planned |
| Capture groups require one complete, reviewed observation. | Capture an element and use full-page and manual capture for bounded regions. Check the three receipt IDs, hashes, and shared observation fields. Change the page during the read, truncate a read, and leave one text payload unreviewed. Verify that none of those attempts yields a passing group. Select a leaf with more than seven external ancestors; check its style, a root with filtered descendants, and empty or unusable evidence. Verify saved parent indexes and screenshot-only recovery. | Planned |
| Large local evidence selections stay usable. | Save 43 complete capture groups in one draft. Verify the candidate links each companion record, then reopen, build, and continue the same draft. Check 512 selected records, then attempt a capture that exceeds the limit and verify the previous draft is intact. Add a valid build result that takes the snapshot over 32,768 JSON nodes. Verify the 128-record Send limit and existing evidence eligibility checks. | Planned |
| Selected groups share one build identity. | Use a stable site build ID across two pages. Change the ID between captures and verify a gap. Remove the ID and verify the **Fingerprint** label. Keep the HTML and URLs unchanged but change the script bytes between captures in one session, then repeat with stylesheet bytes. Verify a gap in both cases. Mix sessions and verify a gap. With neither identity, verify **Build not recorded**. | Planned |
| Late files and failed attempts do not block a valid selection. | Capture the same document with different script lists. Verify the fingerprint includes each original list. Change a shared hash and verify validation stops. Reopen a draft with two incomplete attempts. Verify Autopilot targets the missing state and profile, waits for review of a matching replacement, and compares the new linked image. Check that both old attempts remain local. | Planned |
| Capture waits for required responses. | Load a child frame, a denied script, and a cancelled request. Verify none contributes bytes or a gap. Delay a permitted stylesheet past the deadline, then finish it. Verify the first capture reports pending work and the next contains the stylesheet hash. Make the response unreadable and verify it blocks the fingerprint. | Planned |
| Pack capture preserves redirect evidence and precise gaps. | In the packaged Windows app and its embedded WebView2 browser, share a local page, navigate from another page through a 302 redirect to a 200 document with a script and stylesheet, and capture through the app. Verify the saved group contains the final 200 document hash and each applicable resource hash, matching distinct fixture response bodies, without a site build ID. Repeat with an already-loaded page, a changed route, a different owner or tab, and missing response bodies. Verify each returns a concrete safe reason and that a large capture result keeps valid JSON with the gap and next action before structure. | Planned |
| A capture session persists and a new capture invalidates its frozen results. | Capture in a draft with no site build ID. Restart the app and verify the session and inventory persist. Freeze through validation and save a passing smoke result. Restart and verify the freeze persists. Add a capture with the same response bytes. Verify the app asks for validation again, the old fingerprint and its validation and smoke results cannot be reused, and a new validation and smoke run are required before acceptance. | Planned |
| Isolation needs a native result for the tested build. | Run with MXC support and verify the build hash, actual worker result, preview ready event, and cleanup record. Repeat with unsupported MXC, non-isolated mode, failed start, and missing cleanup confirmation. Check the specific blocker and no library write in each case. | Planned |
| An interrupted attempt cannot write to the library. | Cancel an attempt, edit the draft during smoke, and fail a draft save in separate runs. Verify no library write and no promotion of late results. | Planned |

### Component Pack usability — all checks Planned

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| PACK-50 links measured structure and pixels for the same state. | Capture an open menu with repeated rows and styles different from its closed state. Verify that the response links ordered rows and measured styles for the open state to the masked image's evidence ID. Verify that private field values stay out of the response. Change the document between the read and the image, then repeat with a truncated read. Neither attempt supplies complete paired evidence. | Planned |
| PACK-50 pairs a full-viewport image with the page layout. | Capture a page with hundreds of nested elements without selecting an element. Check that the same review group has a full-viewport image, visible regions, and their measured styles. Check that clipped and offscreen regions do not appear. Scroll between the read and the image and confirm that the capture reports a gap. Select an oversized region explicitly and confirm that the component limit still applies. | Planned |
| PACK-57 scopes the same checklist to the requested experience. | Plan a broad request and verify that one working screen starts the plan. Confirm that one reviewed page supports several mapped parts, omitted entries stay optional, and unresolved planned entries block completion. | Planned |
| PACK-58 accepts reusable APIs and rejects positional content and invalid composition. | Pass an interchangeable string list, an array of named row records, and a composite wrapper that renders reusable Pack parts. Render each with two synthetic datasets. Reject fixed-index and destructured positional labels, a one-off whole-page component, a missing required region, and bad region order. Verify each failure names the affected ID. | Planned |
| PACK-58 checks author-selected dependencies and measured tokens. | Tag an Icon Pack and a Component Pack. Verify that tags alone save no pins. Pin both exact versions and build a template that renders an exported component and a named icon and resolves a matching dependency token and a locally measured token. Build a local component where no pinned part fits. Reject an unpinned import, a changed hash, a missing token, a missing icon name, and an embedded SVG path. | Planned |
| PACK-59 checks tolerance separately from structure and behavior. | Compare controlled fixtures at and above 5% and 4 CSS pixels. Verify that the exact boundaries pass and an over-limit case blocks by default. Disable the option and verify an otherwise valid over-limit case is a warning, never a match, and triggers no repair. Break region order at the same pixel score and verify failure in both modes. Omit a required reference and verify a completion gap. | Planned |
| PACK-59 keeps strict mode and author choice scoped to one Pack. | Reopen an existing Pack and a new Pack; verify strict mode defaults on for both. Disable it only through the author editor, reopen and verify it persists for that Pack and not a second strict Pack. Switch back on and verify the warning becomes blocking. Try an agent change and verify rejection. | Planned |
| PACK-59 applies one policy to validation and acceptance. | Combine a pixel warning and a structure failure; test missing evidence, bad dimensions or placement, text failure, failed controls, broken dependencies, isolation failure, and consumer failure separately. Verify each blocks acceptance with the option off. Compare identical evidence twice and stale evidence once; verify reuse and rerun respectively. | Planned |
| PACK-59 lets an otherwise valid Pack be accepted with visual warnings. | Disable strict visual fidelity, keep every other check and the consumer smoke passing, and verify that the fidelity gate and library acceptance pass. Verify warnings stay visible, are not **Matched**, and the saved version retains the option and measured results. | Planned |
| PACK-60 verifies actual Pack instances in interactive and static recipes. | Complete a list-to-create flow through the selected template and its Pack controls. Import the kit without rendering it and substitute hand-built controls that produce the same result; verify failure. For static coverage, verify that two datasets change visible content in the same Pack template and parts without any action. Reject an unresolved interaction presented as static coverage. | Planned |
| PACK-60 bounds each run and reuses an exact pass. | Stop a hung run at the deadline and stop attempts that exceed either call budget. Verify no completion or acceptance, resource cleanup, ignored late results, and available preview. Change the draft revision while keeping the package and tested inputs unchanged. Verify the saved recipe, seed, and pass are reused with no agent call. Change the saved package hash, a tested input, or the checker version. Verify that a new pass is required. | Planned |
| PACK-60 keeps the attempt isolated and rejects stale results. | Request a forbidden input, stop a run, and edit the kit during a run. Verify that forbidden input is unavailable, late output never clears the gate, and retry starts with the current kit. A prose-only reply never passes. | Planned |
| PACK-61 protects recovery and excludes private pixels and values from distribution. | Save more than three candidates, interrupt a save before its pointer update, and protect one in-use snapshot. Verify restart finds the current candidate and pruning resumes when the operation ends. Build from a signed-in fixture with test-only account values and try to embed its image in both a screenshot record and encoded source. Inspect the accepted package, ZIP, and publish payload for capture pixels and private values. Verify that local comparison still works and that an older unsafe version cannot be shared. | Planned |
| PACK-61 preserves compatibility before PACK-60 is enabled. | Open a legacy version and verify its bytes and pins stay unchanged. Rebuild a legacy draft with local evidence. Import a format 3 package without the capture files and reject a format 3 package that supplies a capture path or omits a required evidence record. Reject export and publication of a legacy version containing a capture image. | Planned |

### Director Pack creation acceptance

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Director confirms the right type before creating a Pack (PACK-56). | In Director, request Azure and Fluent UI icon Packs in separate attempts, then request a Component Pack. Verify the proposed type and material input, retained setup in Director, and the matching new Library owner after confirmation and valid intake. Try an unknown type, conflicting types, an invalid value, a changed source, and Decline. Verify clarification or renewed review and no premature owner. | Planned |
| Source access still needs its own approval (PACK-56). | Use a controlled source page. Confirm the type, then deny the required site or share approval. Inspect browser operations, disclosed input and downloads for zero unauthorized access. Allow the exact source and compare the disclosed input with the approved scope. Repeat with another Pack and verify the first Pack's grant and transcript are not reused. | Planned |
| New Pack confirmation starts the reviewed first run without a sidebar row (PACK-56/CHAT-95). | Request an Azure or Fluent UI Icon Pack from `https://iconcloud.design` and a Component Pack for `https://portal.azure.com` with tagged references. Confirm the disclosed input in Autopilot and assert one tracked Pack Chat SDK session per new draft, the exact request and References with no intake transcript, and no run for a reused Pack. Deny source access and assert no access or download. | Planned |
| The first Pack run finishes without the Pack workspace on screen (PACK-56/CHAT-95). | Confirm a new Component Pack in Director and stay in Director. Verify that `pack_capture_evidence` saves masked or pending evidence from the hidden browser. Open the Pack from the sidebar and through the Packs library during the run. Verify the same browser stays open, sharing continues, and the run completes. With no active run, leave the workspace and verify the browser closes. | Planned |
| Demo Creator stays usable during background Pack capture. | In the app, start a Pack capture that can run in the background. Use app menus and dialogs, then confirm deletion of an unrelated item. Verify that the current Pack stays open and its capture continues. Repeat with fresh captures: cancel deletion of the Pack that owns the capture, then try deletion with a dependency that blocks it. Verify the capture continues in each case. With no blocking dependency, confirm deletion while a capture result is pending. Verify that work stops for the deleted Pack and continues for other Packs. Let the delayed result return. Verify that Demo Creator saves no new evidence from that result and the Pack stays deleted. | Planned |
| The first Pack run keeps its Autopilot mode end to end (PACK-56). | Confirm a new Component Pack in Director in **Autopilot**. Open the Pack during the run and verify that Pack Chat shows **Autopilot**. Make the agent propose a capture setup and verify that it is accepted and the run continues without an author prompt. Verify that a scope or brief proposal still waits for the author, and that a denied site stops the run. | Planned |
| The owner write records the exact Pack for recovery (PACK-56). | Interrupt immediately after the owner write, before in-memory migration or reply. Restart, open a different Pack, and recover the saved attempt. Verify that Director shows the original Pack and draft IDs and does not replay the import or create another Pack. Confirm the exact original draft and current input to start work again when no prior start exists. Race concurrent confirmations, Stop and a stale revision. Verify unrelated owners and pins are unchanged. | Planned |
| Pack creation preserves all confirmed References (PACK-56/CHAT-101). | Tag two accepted Icon Packs and an accepted Component Pack in one Director request. Confirm creation of a Component Pack. Compare all five fields for each tag in the review, first run, and saved draft. Verify that the draft retains all three References separately from exact dependency pins. Interrupt after the draft write and verify recovery opens the same draft with no duplicate Pack. Repeat creation and recovery for an Icon Pack with a Component Pack Reference. Remove a tag or invalidate its hash after review and verify that the earlier confirmation cannot commit. | Planned |

### Pack ownership and Project dependencies — all checks Planned

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Projects use exact Library versions. | In a Project chat, use an existing Pack version. Save a newer ready version in Library and verify the pin and resolved content stay unchanged. Update the pin deliberately and verify **Used by** shows the new version. Delete the Project and verify the Pack and both saved versions remain in Library. | Planned |
| Existing work keeps tagged References separate from dependency pins (CHAT-101). | In a Project, Prototype, or Component Pack, tag both Pack kinds and inspect the exact References in the disclosed request. Verify that tagging alone saves no pins. Test the explicit pin action for Component Pack builds under PACK-58. | Planned |
| Unavailable authoring References stay visible and cannot be used (CHAT-101). | Save an Icon Pack Reference on a draft without a dependency pin and delete its accepted Library version. Verify deletion succeeds. Reopen the draft and check the original name, version, and **Unavailable** state. In a second fixture, change the content hash while keeping the same ID and version. Test the Reference link, Send, Project **Use**, and a Component Pack pin write after the change. Verify no Library navigation to a substitute, no dispatch, and no dependency write. Restore the exact version and verify the original Reference resolves. Add a dependency pin and verify that deletion is blocked. | Planned |
| Project References opens the exact accepted Pack version. | Link a component Pack and an icon Pack with identical display names and multiple versions. Reopen each link and verify the selected Pack ID, version, and hash. Try a draft, a missing version, and a hash mismatch. Verify none opens or replaces a saved link. Restore the exact version and verify the original link works. | Planned |
| A missing dependency waits on Library work. | Request a missing Pack from a Project. Verify the build appears as a Pack child under Library, not under the Project, and the Project chat links to it. Check the Pack Canvas shows the Project and pending version. Fail the build and make a different version ready; verify dependent work remains blocked. Make the required version ready under the existing acceptance rules and verify it satisfies the dependency. | Planned |

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A single site approval leads to a ready Pack. | Ask library Chat to create a Pack, approve the site once, and use the saved result in a demo. Repeat for icons and components, including the alternate **New Pack** entry. The normal flow asks for no other Pack action. | Planned |
| A failed edit leaves the last ready Pack usable. | Edit in Chat, rename the Pack, or remove an icon. Save valid changes automatically. Interrupt or fail a later build and use the previous ready version from an existing Demo pin. | Planned |
| The Pack list shows Building, Ready, or Failed. | Follow an in-progress build, a completed build, and a failed build. Reopen the app and use the ready Pack. Use the delete command from the Pack list. | Planned |
| Component and icon setup require connected Copilot under CHAT-73 without making local checks or packaging model-dependent. | Disconnect before setup, during intake, and with a saved draft; assert blocked setup advancement, the connection-required message, preserved answers/references, and no host-authored offline fallback. Reconnect and require deliberate continuation with current readiness and approval bindings. Keep local draft editing/saving, deterministic validation, and icon packaging available under their existing guards, with no artificial model call or replayed creation/acceptance. | Planned |
| PACK-48 selects the Component Pack profile and keeps the current Pack conversation. | Start each Pack type in shared intake. Confirm that component generation gets its three specialist skills and icon generation retains its existing profile. Verify that handoff and reopen preserve the same Chat, Canvas scope, unsent text, and site approval. | Offline agent-runtime tests verify the `pack-component` profile, its three specialist skills, capture-only tool list, unchanged icon tools, and task-text/tool consistency. Live handoff, reopen, and approval preservation remain Planned. |
| PACK-48 applies the complete Component Pack workflow from a short request. | Send a short request that references an Icon Pack. Verify that the assembled profile and task prompt require all captures in the Pack's profile matrix, automatic masking, blocking repairs under PACK-59, percentage reports, automatic Icon Pack reuse, and no protected action without the author. | Planned |
| PACK-55 Interactive approval keeps later draft edits. | Select an exact Icon Pack with `@`, propose its pin, and write a component and file in the same request. Accept after completion, including after reload. Verify the component and file remain, the exact pin is saved, and the proposal is accepted. Change a targeted pin to a conflicting version or hash and verify rejection preserves the current draft. | Local focused tests: 38 passed. Live app: Planned. |
| PACK-49 restricts capture to its permitted scope. | On a controlled page, capture styles, the loaded font, component parts, hover/focus/open states, and layouts at declared widths. Verify viewport restoration. Test an unapproved site, stale document, revoked share, Stop, over-limit read, and simulated private values. Require no unauthorized content in model, workspace, or Pack, and no capture credit for truncated output. | Local Chromium fixture tests cover bounded values, fonts, filtered structure, hover/focus/open restoration, responsive widths, viewport restoration, and redaction of form values. Unapproved-site, stale-share, Stop, live privacy, and over-limit integration cases remain Planned. |
| PACK-49 masks agent captures before they count as reviewed. | On a controlled page with account, email, tenant, and form text in the top page and a readable frame, capture with `pack_capture_evidence`. Verify opaque masks over each region, mask metadata in the receipt, `pending` when detection fails, a visible frame is unreadable, or the page moves, and accept and reject from the editor review queue. Verify that Send still refuses auto-masked evidence. | Local Chromium fixture tests cover masks in the top page and a readable frame, the pending fallbacks, gate and fidelity acceptance, reject, and Send refusal. Live acceptance remains Planned. |
| Autopilot continues after the final required capture review. | Start an authorized workspace Autopilot run that produces a required local review. Accept an earlier capture and then the final capture; check that the final decision alone starts the next turn, without another author message, and that it uses current gaps and suggested actions. Repeat the event and verify no duplicate turn. Exercise Stop, rejection, stale workspace and owner, permission scope, Send privacy, outstanding choices and turn limits. Verify optional gaps do not block completion and Interactive and Plan stay unchanged. | Planned |
| Turn-limit approval renews the same Pack Chat run. | Reach the cap in Interactive and Autopilot. Approve twice and check that each batch starts no more than five requests and every request keeps the confirmed mode, model, and references without changing the unsent draft. Check that the third consecutive turn without new coverage stops Autopilot across a batch boundary. Exercise a pending proposal, required capture review, Stop during resume, and library acceptance under their existing rules. Restart or change the owner or Pack snapshot before selecting **Continue**; expect the expiration message and no model request. Select **Stop here** on a separate saved card; expect no model request. | Planned |
| Chat makes the Autopilot review pause explicit and actionable. | With synthetic captures and an empty model reply, render Chat during the pause, after a partial review, and after the final acceptance. Verify the visible state, editor queue action and focus, and available Stop control. Render rejection and Stop outcomes; restore a stale snapshot and delay an older refresh after Stop or workspace replacement. Verify no running state or continuation promise remains. Use the existing required-capture gate, including optional captures and pending grouped text or styles, and verify no duplicate or misleading count. | Planned |
| PACK-49 limits active and waiting captures per Pack. | Hold one capture open and submit three more requests for the same Pack across multiple tabs. Verify one active operation, two waiting requests, and a busy message for the rejected request. Release the active operation and verify the waiting requests run without overlap and the rejected request never runs. | Planned |
| PACK-49 cancels work on timeout and on Stop. | Queue a request longer than its capture budget and verify it gets the full budget when it starts. Force an active capture to time out with another waiting. Hold confirmation of work ending and cleanup in turn; verify the slot stays blocked until both arrive and the timed-out work never replays. Select **Stop** with one active capture and two waiting requests; verify the waiting requests never start and late results from canceled work are discarded. | Planned |
| Browser takeover stops agent control and preserves committed capture progress. | Hold one capture before commit, queue another, and keep an earlier committed capture whose acknowledgement has not arrived. Select **Take over**. Verify that new agent actions stop immediately, manual input waits for safe handoff, and neither the late result nor the queued request changes the draft. Reopen the draft and verify that the earlier capture and its review status remain. Repeat with failed handoff confirmation and verify that agent dispatch stays stopped. | Planned |
| Capture retry requires explicit re-sharing and a retry request, and runs only missing targets. | After takeover, try retrying without re-sharing, then re-share without requesting retry. Verify that neither starts capture. Request a retry with a current binding after cleanup. On one route, include a completed target, an otherwise complete target awaiting review, and a distinct missing capability or state. Check that the retry captures the missing target and skips the other two. | Planned |
| Capture retry keeps the existing capture and consent gates. | Retry after site permission or the source binding is no longer valid and verify that no capture runs. With a valid share, verify that masking and review still apply, no new evidence goes to the model without Send consent, and retry does not admit the Pack to the library. | Planned |
| Pack Chat brings forward scope review for explicitly named capture targets. | Start with accepted and auto-masked Home evidence. Twice request Kubernetes Center, Azure Kubernetes Service (AKS) create-cluster pages, and a cluster blade outside the saved scope. In Interactive and Autopilot, check that Chat shows the requested additions in the existing proposal, reuses it on repeat, and starts no out-of-scope capture before approval. Reject or invalidate the proposal and verify the scope and Home evidence remain unchanged. Approve a current proposal, then check that capture waits for required access and fills only the missing approved targets without submitting forms or changing Azure resources. | Planned |
| PACK-49 preserves completed captures without weakening acceptance. | Race **Stop** against the draft commit in both orders and withhold the save acknowledgement. Reopen the draft and explicitly resume. Verify committed captures and review states persist, only unfinished work runs, and missing required evidence still blocks acceptance. | Planned |
| PACK-50 saves a reusable component and its design record. | Build from a controlled reference, reopen offline, and render the same component with two different fixtures. Verify stable IDs, controls, asset and evidence hashes, and the generated summary. Reject an undeclared reference or changed artifact. | Pack store fixture tests round-trip `DESIGN.md`, `design/values.json`, `design/components.json`, and a fidelity result with the candidate. Offline render with separate fixtures and changed-artifact rejection remain Planned. |
| PACK-51 distinguishes matches, differences, and missing evidence. | Test cases at and above each threshold. Change a font, spacing value, or focus state; omit a profile or token; exceed the mask budget; change an input after comparison. Verify measurements, result invalidation, and the two-pass limit. A failed fidelity case must not show as **Matched** or add a manual approval step. | Local PNG fixtures previously verified the historical 1% boundary and an over-limit difference with an overlay; the 5% contract and strict/warning modes remain Planned. Storage and Canvas tests verify persisted result state and labels. Dimension, mask-budget, invalidation, full-matrix, and live preview cases remain Planned. |
| PACK-51 excludes text boxes from pixel scoring and checks the text separately. | Use a text-heavy menu fixture. Change letter-shape pixels within captured text boxes without changing text or style; verify the score and unmasked share stay the same. Change the text and each required style property in turn; verify that the case fails even when the pixel score passes. Shift a box by exactly 4 CSS pixels and by more than 4; verify that the position check accepts the boundary and reports the larger shift under the active policy. Change pixels outside the excluded regions and verify the 5% limit uses the remaining pixel count. Check that a mask hiding the state still causes an evidence gap. | Planned |
| PACK-51 keeps comparison text local. | Capture a synthetic table at full viewport. Verify that the layout payload omits cell text and the local replay still resolves the text tokens. Omit a row that repeats another row's label; verify that the missing-run report names the omitted run's token and position. Check direct and batch tool replies, saved results, and a new accepted Pack, including a position warning under relaxed visual checks. None contains the reference or replay strings from the comparison. The consumer renders its separate synthetic values offline. | Planned |
| PACK-51 requires matching component evidence. | Link a reviewed page screenshot to a heading. Run both comparison paths and check for a heading capture request without a score, text differences, or a saved result. Repeat with a crop for the wrong target, state, or profile. Check that a stale result from the page screenshot cannot satisfy fidelity. Link a reviewed heading crop with the matching profile and no explicit state; both checks run for the default state. A page-pattern comparison still uses the full viewport. | Planned |
| PACK-52 captures named page patterns. | On controlled local fixture pages, capture a resource list with its command bar and grid, an overview page, and a settings page. Check region order, component placement, spacing tokens, and responsive and scroll behavior. | Local Chromium fixtures in `component-capture-tools.test.ts` cover list, overview, settings, region order, grid columns, placement, spacing, scroll, and sticky behavior. Live Azure portal evidence remains Planned. |
| PACK-52 preserves form fields while replacing real or sensitive values. | Observe a controlled two-step create wizard fixture in empty, filled, invalid, and disabled states. Verify groups, labels, required markers, field widths and spacing, help and validation positions, step navigation, and action order. Confirm `valueReplaced` marks a same-shape replacement and no original value leaves capture, including values echoed in messages. Verify no live input, clicks, or submissions. | Local Chromium fixtures cover retained field structure and styles, same-shape replacement, echoed validation redaction, groups, labels, markers, actions, and steps. Live Azure portal form evidence remains Planned. |
| PACK-52 keeps layout reads within the approved capture scope. | Reject an unapproved origin, stale document, and out-of-scope page or overlay. Verify that a probe returns bounded layout facts without a page tree or raw markup. Report over-limit and incomplete reads as evidence gaps. | The host-owned layout probe uses existing browser bindings and bounded region, placement, and field limits. Live unapproved-origin and stale-document integration cases remain Planned. |
| PACK-52 reuses and checks patterns offline. | Reopen a saved Pack and rebuild its patterns from `design/patterns.json`, linked components, and tokens. Match the **Page and form patterns** summary to the same records. Reject broken references. Verify a case at 5% passes when structure matches and above 5% blocks in strict mode. Reorder a region or move a component and verify the structural check fails even below 5%. Mark uncaptured states as **Evidence missing**. | Pack store tests round-trip `design/patterns.json` and linked `DESIGN.md`, inventory, tokens, and fidelity results. Historical pixel-boundary and structural-order tests cover 1% pass, above-limit failure, and structure failure below 1%. The 5% contract and live isolated preview cases remain Planned. |
| PACK-53 blocks incomplete Packs without requiring exhaustive breadth. | Exercise a usable minimum, an omitted page type and building block, an included page type without evidence, an undeclared component state, and a missing fidelity result. Verify optional breadth stays visible, incomplete included evidence blocks completion, and an isolated preview remains distinct from completion. | Unit and workspace fixture evidence records the gate and checklist. Live acceptance remains Planned. |
| PACK-53 keeps explicitly requested screens and interactions in scope. | Plan two requested screens of the same type and a keyboard focus state. With one reviewed screen, confirm that the second screen remains a gap. With both screens reviewed, confirm that the missing focus state still blocks completion. Reopen an older plan and confirm that it keeps its existing threshold and evidence. | Planned |
| PACK-53 carries out a complete live capture. | Use the Azure portal on an approved controlled account. Follow the saved inventory without asking whether to continue, write measurements before image review, capture all applicable states, and run the two bounded verification passes. | Planned |
| PACK-54 exposes a complete public kit for one exact Pack version. | Resolve the manifest, examples, tokens, and pattern links from a saved Pack. Type-check each example. Reject a missing export or a reference to another version. Change a fixture and verify that the component shows the new content without changing the Pack source. | `test/pack-consumer.test.ts` proves the generated artifact graph and builds every linked example with the real pinned offline compiler. |
| PACK-54 supports a new flow from the consumer manifest. | In a fresh offline workspace, build a resource list and create form absent from the captures. Render them in isolated preview and check region order, permitted placement, spacing tokens, and local validation. Repeat with a reordered region or a wrong gap and verify the structural check fails. | `test/pack-consumer.test.ts` proves the new resource-list composition, renders new fixture content in offline Chromium, and rejects reordered regions, wrong gaps, and invalid form-field/error records. |
| PACK-55 pins dependencies from Chat and the editor. | Add accepted icon Packs through the editor and a controlled Pack Chat session. Deny network access during dependency resolution. Verify saved IDs, versions, and hashes. Exercise an ambiguous name, a suggestion, a missing Pack, a draft icon Pack, and an unsupported Pack kind. Verify no pin changes without the author's selection. | Planned |
| PACK-55 identifies each pinned dependency. | Verify that an exact match shows the display name and version and that details show the ID and full hash. Remove the exact match, then supply a record with the same ID and version and a different hash. In both cases verify the missing-match message, retained pin, and no substitution. | Planned |
| PACK-55 `@` references bind exact accepted icon Pack versions in Component Pack Chat. | Use local fixtures with duplicate names and multiple versions. Select by keyboard and pointer without entering a hash. Reopen the draft and verify the binding is unchanged. Check that selection does not send or pin, pasted labels stay plain text, and Send alone does not pin. Verify the review shows the Pack and version and the agent receives the exact reference. Test conflicting selections and a version removed or changed before Send or pin save. Verify the draft stays available, with no pin change or substitution. | Planned |
| PACK-55 `@` pin edits and searches follow existing mode and cancellation rules. | Request a replacement for a pinned version. Check Interactive review where required, no writes in Plan, and the existing validated save and acceptance path in Autopilot. While the replacement is pending, verify search does not return old-version results for it. After its exact pin is saved, find an icon unique to the new version. Delay pin save and search completion; exercise Stop, an owner or draft binding change, revocation of a permission the action requires, and rejection in the existing review. Verify no late pin write, search, or result from the invalidated request. | Planned |
| PACK-55 finds and bundles icons used by each Component Pack. | Search a local fixture by name, category, and keyword. Match a captured icon at its captured size. Include a tie, a no-match case, and the same icon ID in two Packs. Reject an out-of-scope capture and an unsafe SVG. Compare the bundle and consumer inventory with component and template usage. Verify original bytes, provenance, and unique transformed IDs. Reject missing or unused bundled icons, conflicting pins, and usage references outside the inventory. Build a prototype offline with a used bundled icon. | Planned |
| PACK-55 protects pinned versions and refuses invalid dependencies. | Verify that the library lists saved draft and accepted dependents and blocks deletion. Test a missing Pack and the right ID/version with changed content. Verify the error, gate refusal, and no fallback. Upgrade deliberately, rerun the build and comparisons, and verify that earlier accepted pins stay unchanged. Repeat with a version that removes a used icon; verify that no replacement is chosen silently. | Planned |
| PACK-55 bundles used icons from Azure Icons, Fluent Regular, and Fluent Filled in the finished Azure portal Pack. | Reconcile each accepted inventory and its named safety exclusions with the corresponding IconCloud source. Verify the finished Component Pack bundles exactly the icons used by components and templates from all three pinned versions. Record package size. Verify that exceeding a limit or missing any required used icon blocks the build rather than truncating or substituting an inventory. | Planned |
| PACK-55 improves icon fidelity across the Azure portal Pack's captured page patterns. | Compare the same icon regions before and after reuse for every captured page pattern, at the same profile and pixel size. Report differing and compared pixels per icon and per pattern, then report the aggregate. Record captured patterns with no icon regions. Require verified use of Azure and Fluent icons and a lower aggregate differing-pixel ratio. Keep PACK-51's full comparison gate unchanged. | Planned |
| The Component Pack editor opens in Overview and links to review work. | Open a saved fixture Pack. Verify the breadcrumb, Editor and Browser tabs, and all Browse Pack sections. Verify counts, review queue actions, linked page thumbnails, and design swatches. Use **View comparison** and verify it opens the affected case. | Planned |
| The Component Pack editor shows measured design values and rendered component states. | Inspect every design category and play a motion sample with and without reduced motion. Use the full state grid, change variants and profiles, and check that the selected state opens its comparison below the grid. Inspect named parts and sample-value markers. | Planned |
| Authors can compare pages and forms and distinguish pixel and structural differences. | Compare a list, an overlay, and a two-step form at desktop and narrow widths. Toggle regions and the pixel overlay. At narrow width, verify that the switch shows one preview at a time and preserves zoom and scroll. Use a case at exactly 5% and one below 5% with reordered fields. Verify that the text explains both outcomes. | Planned |
| Coverage counts and actions reflect the completeness gate. | Open a fixture with a blocking gap, a remaining mismatch, and reviewed absence evidence. Confirm that recapture drafts a request in the current Pack Chat without starting capture. Return from Browser and verify the selected case and updated counts. | Planned |
| The editor remains usable with hundreds of indexed items and an unavailable preview. | Search a 500-item fixture for an offscreen item. Use only the keyboard to select it, compare cases, and return from preview at desktop and narrow widths. Inspect focus, contrast, and screen-reader output. Simulate empty, delayed, failed, and stale results. Verify that visible-row rendering and on-demand previews keep work bounded. | Planned |
| Portal and Foundry computed styles match measurements from captured references at 100% UI scale (current examples: 14 px body text, 32 px standard controls, and 24 px blade titles at weight 600). | Computed-style test per surface. | Planned |
| A surface with a literal color or size value fails the lint check. | Lint test with a seeded violation. | Planned |
| Every rendered icon is byte-identical to its prefixed harvested original. | Icon byte-identity test across all surfaces. | Planned |
| No two icons rendered on one page share a gradient, clip path, mask, or filter ID. | DOM test that collects IDs on each surface. | Planned |
| PACK-11 requires `desktop-100` by default and includes `desktop-125` when declared. | Create a Pack without a profile matrix. Verify that `desktop-100` is its only desktop profile and that passing its image comparisons clears desktop fidelity without `desktop-125` evidence. Repeat with both profiles declared. Omit the `desktop-125` capture and verify that the fidelity gate reports missing evidence. Add the capture and require both profiles to meet the Pack's image comparison threshold. | Planned |
| The default isolated Pack preview SDK request explicitly denies egress, ingress, and host loopback. | Unit test inspects the request generated by the Pack policy adapter. | Planned |
| Default isolated preview requires native acceptance and never falls back to non-isolated mode. | ADR 0017's packaged local native acceptance passed 8 Windows tests with synthetic generated code. Focused preview checks passed 71. The author approved the isolated production runtime on 2026-11-18. Missing, failed, or unknown isolation still blocks preview without selecting non-isolated mode. | Accepted for isolated Pack preview runtime on 2026-11-18 |
| PACK-28: the build worker and its descendants stay inside MXC. | Run the [ADR 0017 synthetic packaged plan](../architecture/decisions/0017-isolated-pack-preview-helper.md#packaged-native-acceptance-plan). Verify fixed Node-mode worker startup, empty capabilities, exact filesystem lists, denied host-canary read/write, controlled egress/ingress, and IPv4/IPv6 loopback through worker and child probes. Use positive controls from the outside test controller. Supply no real Pack, project, or credential data. | Planned |
| PACK-28: browser JavaScript runs only in the embedded sandboxed renderer and cannot access network, host files, credentials, clipboard, other windows, or generic app IPC. | Inspect the packaged `WebContentsView` and minimal preload. Exercise request and non-request network probes, file/UNC/traversal/picker/drop attacks, synthetic credential/clipboard/window canaries, generic or forged IPC, navigation, popups, and embedding/input checks. Require no controlled endpoint connection or host action. Record that the renderer and its Chromium broker, GPU, and utility processes do not have MXC's filesystem, network, or UI boundary. | Planned |
| PACK-28: the embedded view displays and operates the selected generated component. | Render synthetic React components in each declared profile and supported theme. Test a default Pack at `desktop-100` and a Pack that declares `desktop-125`. Exercise click/type/select/reset, fixture changes, and expected local state. Require the DOM marker in the sandboxed renderer, not either main process, and matching build/revision/epoch bindings. | Planned |
| PACK-28: preview transport and lifetimes fail closed. | Inject invalid frames, inventory, hashes, MIME types, controls, bindings, floods, crashes, cancellation, and timeouts during build, transfer, and open. Require no late mutation or fallback, stopped worker and renderer processes, cleared session/buffers, removed scratch, and revoked URLs. Block replacement after failed cleanup until an owned retry succeeds. | Planned |
| PACK-28: isolated Pack preview production runtime uses an explicit reviewed gate. | Packaged Windows native acceptance passed 8 tests; focused preview checks passed 71. Production `runtimeAcceptance` changed to `accepted` on 2026-11-18 after author approval. Reject unsupported packaged Node mode, unknown confinement, or a network bypass. Forbid `--no-sandbox` and preserve the explicit non-isolated mode. | Accepted for isolated Pack preview runtime on 2026-11-18 |
| The Pack preview panel and Settings show and change one app-wide current-session preview-mode value, with no per-Pack override. Every app start begins in isolated mode. Non-isolated preview requires explicit author selection in the current session, shows a persistent warning without a confirmation step, and does not count toward MXC runtime acceptance. | Test that either control changes the same current-session value and both show that value. Verify the Settings checkbox keeps focus after its rerender. Verify app start selects isolated mode even with a saved `enabled:false` preference, and a non-isolated selection lasts only for the current app session. Select non-isolated mode from each control; verify that the warning stays visible while that mode is selected and no confirmation step appears. Verify embedded `WebContentsView` dispatch without the MXC runtime-acceptance gate, the worker still runs in MXC, the renderer remains sandboxed, and there is no automatic fallback. | Planned |
| A surface missing a required fixture value fails to render and names the field. | Unit test with one missing field. | Planned |
| Renaming a `data-demo-target` fails the pack contract test unless the major version changes. | Contract test against the previous pack version. | Planned |
| A changed icon on a live page produces a drift report and leaves the Pack unchanged. | Drift watch test with a modified reference page. | Planned |
| A CLI structure check never runs against a subscription outside the sandbox allowlist. | Unit test with a non-allowlisted subscription. | Planned |
| Pack Creator works without a story, project, or edition. | Build a Pack from a brief and suitable references, open the isolated preview, and reopen the saved ready Pack. Leave the optional scenario empty. | Planned |
| A control's payload, precondition, next state, and visible result agree in Pack preview and a compiled demo. | Drive the same typed control sequence in both; compare state snapshots and fidelity captures. Reject an unknown control and invalid payload without mutation. | Planned |
| Changing an input invalidates dependent validation results. | Change a selected capture and a component. Preserve the last ready package and do not reuse stale results for the new build. | Planned |
| Editions in two different projects reuse one ready Pack version with different fixture values and no cross-project mutation. | Compile both from exact pins, compare component/asset hashes, and inspect each edition's displayed values. | Planned |
| A ready version declares and satisfies runtime/profile compatibility; source-specific facts are not generic defaults. | Contract/fidelity tests for declared profiles plus a fixture inventory check for required edition-owned values. | Planned |
| PACK-44 builds Packs with 1, 8, 16, and 64 distinct components without duplicating shared runtime output, while enforcing the 32 MiB output limit and type-only internal imports. | Build synthetic Packs at each size and total their unique emitted files. Confirm the selected component loads its shared chunks in the preview renderer. Build with type-only imports from both internal modules; require value imports to fail with module-specific `use import type` diagnostics. | Planned |
| Pack Creator uses real schema-constrained Copilot orchestration and adapts to different briefs (PACK-32/33/36). | Offline injected SDK/tool tests verify selected-model configuration, the strict response schema, real tool bindings, differing plans for differing inputs, bounded repair, no canned fallback, and rejection of unsupported effects. Persist, reopen, edit, and revalidate the emitted candidate; inspect original asset and provenance hashes. Use the real-app scenarios below for live model behavior. | Planned |
| Pack Creator reuses the existing browser without a Demo project and preserves trust/identity fences (PACK-34/35). | Offline controller/tool/IPC tests cover standalone ownership, missing driver/frame, out-of-allowlist action, takeover/return, stale revision/epoch, cancellation, late results, and newly captured bytes that need review before Send. Verify unchanged accepted library bytes after every failure. Use the real-app scenarios below for native handoff and Azure access. | Planned |
| The Azure portal is the first live target for the Component Pack agent (PACK-48–51). | Use an approved, controlled Azure portal session in the native Browser. The author signs in if required. Capture the shell and one blade with a command menu and populated and empty table states. Declare `desktop-100` and a supported narrow profile. Require every case in the Pack's profile matrix to pass. Verify the design record and local controls in the Canvas. Reopen offline and reuse the same version with different fixtures. | Planned |
| Pack actions stay in Chat and its Canvas. | Use the site approval card, a revision-bound component target, and an icon removal action. Preserve separate Pack and Project conversations. Reject forged and stale actions. | Planned |
| Brief revisions after generation stay in the same Pack workspace. | With a saved candidate, approve a brief change in Pack Chat. Reopen the workspace and confirm that it has the same identity, the revised brief, and the original candidate. Fail a replacement and confirm the candidate remains available. Save a successful replacement and confirm it becomes the current candidate. | Planned |
| Older brief approval cards cannot change the current workspace revision. | Open a brief approval card, then save a newer workspace revision. Select the old approval and confirm that the card is marked stale and the current brief and candidate stay unchanged. Request the same change again and approve the new card for the current revision. | Planned |
| Sources and evidence and Browser have distinct roles. | Add a URL before and after creation. In the Component Pack editor, open **Sources and evidence** from **Browse Pack**. Verify there is no peer References tab. Verify the URL and saved evidence, open the URL in Browser, and return to Editor. Verify the selected section, item, filters, and scroll. Test native viewport visibility, keyboard focus, manual control, resize, close, stale ownership, and recovery. No URL alone counts as capture evidence. | Planned |
| The gallery and Pack Chat preserve privacy during iteration. | Exercise live controls, screenshot redaction, explicit Send, and a later Chat edit. Keep undisclosed captures local. | Planned |
| Failures and missing permissions preserve work. | Interrupt capture, model, build, preview and save; verify named recovery, no automatic consent replay, no automatic switch to non-isolated preview, and preserved drafts. | Planned |
| The workspace shows the reason for a failed build. | Stop a run, fail a save, and fail a new build after an earlier success. Show the stage and recovery action. | Planned |
| Pack authoring is usable with a keyboard and at narrow widths. | Test canvas tabs, browser takeover, focus return, Stop, unsent chat, and gallery controls at 720 CSS pixels and 200% zoom. Confirm status updates do not steal focus or create a trap. | Planned |
| Chat uses the current component and control targets. | Change a target while the list is open. Preserve unsent text, reject stale bindings, and allow keyboard selection of a current target. Keep the old preview interactive after a failed build. Normal Send needs no second approval. Metadata views execute no Pack code. | Planned |
| PACK-37 gathers missing scope and keeps Chat and the Canvas in sync. | Start with missing scope and answer through a choice click, typed reply, and direct Canvas edit. Open the workspace automatically when the minimum scope exists. Cover invalid choices, duplicate or non-ASCII names, version normalization, optional references, failed saves, and a valid shared-tab mention. | Planned |
| Information and unclear creation requests stay outside setup. | In `test/pack-reference-flow.test.ts`, send both reported count questions and “How do I create a Pack?” from the library. Open Browser through the Canvas tab and the direct open path. Share a tab and ask again. Verify Browser and all answers leave intake and Pack data unchanged. Send “Maybe a Pack for this tab?” and verify Chat asks what the author wants without changing the view or owner or starting setup. Verify a later explicit answer to that clarification can start setup. | Planned |
| Deliberate library Chat creation keeps the shared tab. | Open and share a library Browser tab. Send “Create an icon Pack from this shared tab.” Verify one setup starts without **New Pack**, with the original message and exact tab binding. With usable scope, verify the existing **Interactive** and **Autopilot** flow and site checks. In **Plan**, verify a plan with no draft write, promotion, or asset download. Stop the turn or change the owner or shared tab before admission; verify no late setup or write and no substitution of another tab. Exercise **New Pack** as the alternate entry. | Planned |
| Library Chat handles conversation beyond counts. | Send a greeting, ask which Packs are available, ask for a named Pack's versions, and compare the types or acceptance dates of two selected versions. After adding a newer version to the fixture, ask “And what's the latest one for that first Pack?” Verify the named Pack comes from the conversation and the version comes from current local metadata. Ask about a missing version, then repeat with a failed read of needed metadata. Verify distinct answers, no guessed facts, no Canvas or owner change, and no Pack writes. | Planned |
| Inventory separates accepted Packs, versions, and work in progress. | Use local fixtures with two accepted IDs with the same name, multiple versions of one ID, a draft with an accepted ID, and each work-in-progress category. Verify the labelled counts and no duplicate saved intake. A returned `invalid` row is omitted. When one list read rejects and the others succeed, verify a visible error and no zero or partial count. Verify hidden entries and draft contents never enter the request. | Planned |
| Tool actions do not authorize creation. | In `test/pack-creator-workspace.test.ts`, reopen a fully scoped intake and ask an explanatory question. Have the model echo the scope via `set-scope` before its final answer. Assert no early handoff, scope change, promotion, or save. Queue an icon download with missing scope and return a creation continuation; verify no workspace or acquisition. Repeat with valid icon scope and a shared tab: the final continuation carries discovery into the existing authorized download flow. | Planned |
| Automatic promotion uses confirmed fields, not defaults. | Choose **New Pack**, ask to create a Contoso Pack, and return no usable scope. Verify setup stays open with zero workspace or candidate saves. Reopen a defaults-only intake with a reference. Edit only the name in the Canvas, echo scope through `set-scope`, and return a continuation with null surfaces. Verify the name records an author edit, the surfaces retain their default origin, and neither handoff nor save occurs. Explicitly confirm that same surface in Chat and verify a valid continuation can promote. Restore the old default-based readiness condition and check that the defaults-only cases fail. | Planned |
| Explicit creation preserves scope across turns and modes. | Supply full scope through the model or Canvas scope edits. Verify a later creation continuation with null fields retains earlier confirmed values after save and reopen. Verify valid component and icon creation in **Interactive** and **Autopilot**, with existing review rules. Verify **Plan** does not promote or save. Exercise manual **Create** with valid displayed values. | Planned |
| Stopped or stale Pack turns have no late effects. | Hold a library read and a model reply; stop or replace the owning turn before releasing them. For component and icon promotion, hold the store operation immediately before the actual write commits. In separate cases, select **Stop** and replace the owner while held, then release the save. Verify zero new commits after invalidation and no late workspace attach, publish, navigation, or reply. Also hold attach or publish after a successful commit; invalidate, release, and verify the saved data remains but does not open or publish. Retry with current inputs. | Planned |
| PACK-38 keeps creation in one stoppable task and pauses for candidate review before the final build. | Follow automatic authoring and verify that Main saves the generated candidate, then pauses for review. Confirm that intermediate preview-only builds and comparisons remain available, and that no final build starts until the author continues. Continue and verify that Main saves current edits, builds, and previews. Stop during each stage and reject late results. With browsing disabled, build without browser evidence IDs. | Planned |
| PACK-39 puts a gallery beside Pack Chat. | Verify that a default Pack opens at `desktop-100` and offers no `desktop-125` profile. Open a Pack that declares both and switch components and profiles. Check fixture and reset behavior. Switch during preview and reject stale results after cleanup. Edit through Chat and show the result after build. Keep Pack messages separate and support keyboard use at 720 CSS pixels and 200% zoom. | Planned |
| PACK-40 reopens saved Packs from one list. | Open a ready Pack from the list. Leave during build and reject late writes after the owner changes. Preserve saved work, prior library bytes, and unsent text. | Planned |
| PACK-40 switches Packs without stale loads. | Select two Pack sidebar rows in quick succession. Verify a loading state appears and only the newest selection opens. | Planned |
| PACK-40 shows one leave decision across the Pack workspace. | Activate **Packs** from Editor, **Sources and evidence**, and Browser. With unsaved work, check Save, Discard, and Stay. With a saved active task, check that the decision names task stop, not unsaved changes. With a clean idle draft, check direct return after cleanup. Verify Stay keeps the current tab, section, and draft and restores focus. Check that failed save or cleanup keeps the workspace open and that the browser viewport does not cover the decision. | Planned |
| PACK-40 keeps repeated close requests available after a workspace update. | Start a close request, then open or refresh a Pack workspace before the author answers. Verify the pending request resolves as Stay, the prompt closes, and a later window close shows a new decision. | Planned |
| PACK-41 retains capture privacy and correct source binding. | Add a URL, capture its current surface, and reopen it. Reject failed frames and stale or foreign owners. Disclose reviewed and redacted bytes before Send. | Planned |
| PACK-42 opens the correct evidence gap. | Activate **Capture missing evidence** for a known surface, state, and profile. Verify **Sources and evidence** opens at that gap and offers the applicable action without granting capture or Send access. | Planned |
| PACK-41 capture redaction works without a pointer. | By keyboard, add/edit/remove/clear rectangles on a scaled capture; verify masks, source-pixel bounds, rejected invalid rectangles, focus, and status announcements. Compare the saved masked pixels with pointer redaction. Mask changes invalidate content review. Discard, failed redaction, and stale capture binding save/send no original bytes. | Planned |
| Website Pack inputs and Send-review images remain usable at narrow widths. | Measure enabled input border contrast against adjacent backgrounds at 3:1 or higher. At 720 CSS pixels and 200% zoom, show a wide evidence image in Send review and verify container fit, aspect ratio, no horizontal overflow, and visible keyboard focus. | Planned |
| PACK-43 automatically saves and reopens an icon-only collection. | Build from original icons and reopen the exact saved version. Require at least one asset and zero components or source files. Package local icons without a model request, component build, or generated-code preview. | Planned |
| PACK-43 keeps Pack Chat bound to the icon workspace. | Reopen its name, composer, history, and unsent text. Apply a valid icon or source change and build automatically. Reject forged or component-shaped responses, unauthorized model-context bytes, stale revisions, and late results after Stop or workspace switches. | Planned |
| PACK-43 file intake responds to the source name without a refresh. | Type empty, whitespace-only, non-empty, and cleared names in a new draft; assert the chooser state changes on input while focus stays in the field. Check busy-state blocking, chooser cancellation, successful original-file intake, and the URL-versus-original-bytes explanation. | Planned |
| PACK-43 builds one 1,466-icon Pack from a shared page. | Give the agent the library URL and approve the site once. Use a controlled page with 1,466 tile IDs, including repeated SVG payloads and icons outside the initial view. Reopen the ready Pack offline with the saved site decision and every selected icon's site and page URL. | Planned |
| PACK-43 splits the IconCloud Fluent UI System Icons into two collections. | Discover the IconCloud variants separately. Verify 8,547 Regular and 8,672 Filled source icons account for all 17,219 entries, with each collection under the accepted 10,000-icon limit. Reconcile imported counts with named safety exclusions. The [download-based Fluent check](./sandboxed-pack-agent-tools.md#acceptance-and-validation) covers the proposed single-Pack workflow. | Planned |
| PACK-43 omits unsafe SVGs and keeps the safe icons. | Build with a safe SVG, one with active content, and one with an external reference. Verify that the safe icon saves, neither unsafe icon enters the gallery or package, and the reopened check report names both failures and their reasons. Repeat without any safe icons and verify that the build fails and preserves the last saved version. | Planned |
| Large Icon Packs keep the displayed lists and page transfers bounded. | Open a 32,000-icon draft. Capture renderer messages on open and inventory update; neither carries the full inventory or per-icon findings. Check pages 1, 2, and 500. Verify at most 64 mounted icon tiles and 64 metadata rows per response, with no inline image bytes or prefetch. Send a progress-only update and verify there is no page request. Expand Removed and safety details with more than 64 entries each and apply the same row limit. Open the exact accepted version and verify the summary does not transfer package files. | Planned |
| Search and category filters apply before paging. | Search from a later page for a mixed-case name found outside that page. Verify page 1, full match counts, the combined category filter, and a distinct zero-match state. Page across a category with more than 64 results and duplicate display names; verify stable order, accurate category counts, and no duplicates or omissions. | Planned |
| Visible tiles load safe thumbnails on demand. | Use a viewport that clips most of a page. Verify that offscreen tiles make no requests until they enter view and at most four thumbnail requests are in flight. Fail a read and check the named tile and placeholder. Change pages while reads are pending; verify that late bytes never appear on the new page. | Planned |
| Paging works with a keyboard and screen reader. | Use search and the pager without a pointer. Verify search focus and caret, focus on the pager after a middle-page load, focus on the results heading at the last page, and announced ranges and empty results. Fail a page request, retry it by keyboard, and verify focus returns to the enabled pager or results heading. | Planned |
| Selection spans pages without stale writes or views. | Mark icons on two pages, hide one with a filter, and verify the total and bulk removal include both. Undo one in Removed. Remove the only icon from the final page of a 65-result filter and verify the view returns to page 1. Delay responses across a query change and a Pack switch; verify the renderer ignores them and Main rejects a stale mutation. | Planned |
| PACK-43 rediscovers a browser source on retry. | Fail a download, change the controlled source inventory, then choose **Try again**. Verify that discovery runs before another download and acquisition binds to the fresh inventory under the current site decision. | Planned |
| PACK-43 preserves saved work when intake loses its binding. | Exercise duplicate, missing, or changed entries, an unrelated site, share loss, revoked site access, and a stopped batch. Preserve the last saved draft and accepted version. | Planned |
| PACK-45 carries the task through build after one inline site approval. | Approve the site during setup. Continue into the workspace, acquire assets, build, save, and open the preview. Preserve history and unsent text through handoff. | Planned |
| PACK-45 validates card clicks and preserves work across failure. | Change an unrelated state revision, then resolve the same card. Reject a forged ID and duplicate click. Exercise a hash mismatch for both `choiceId` and `changeSetId` and a failed standalone changeset. Each marks the card `stale` and shows **Retry in Chat**. For partial discovery, exercise retry, selection of known items, and skip. | Planned |
| PACK-45 renders decisions throughout Pack Chat. | Resolve cards by keyboard and pointer in setup and both workspace types with **Browser** and **Editor** selected. Keep focus stable and dispatch the choice without a separate Send. | Planned |
| PACK-37, PACK-39, and PACK-43 keep the Icon Pack Canvas live. | Edit through Chat and remove an icon in the Canvas. Preserve focus, text selection, and scroll as discovery and download progress update. Exercise composer **Stop**, local file intake, and the three Inspector sizes. | Planned |
| PACK-38 through PACK-41 link surface evidence to the intended component. | Capture a declared profile on a controlled surface. Link it to the component, build, and preview locally. Reject stale bindings and stop at a tenant sign-in prompt. | Planned |
| PACK-45 rejects filler and no-op responses. | Return `"placeholder"`, an unchanged `set-source-label`, and an unchanged `update-brief` in separate turns. Each gets one validation retry. Accept a meaningful reply with `changeSet: null`; after a second invalid response, retain the draft and publish the failure. | Planned |
| Pack modes enforce Interactive draft saving, read-only Plan, and Autopilot library acceptance. | Run Pack creation in **Plan** mode and verify no draft writes, downloads, builds, or acceptance occur. Run in **Interactive** mode and verify validated builds stay unaccepted until explicit author acceptance. Run in **Autopilot** mode with valid and failing builds; confirm that a Pack passing all host validation gates is accepted and saved automatically, a Pack failing validation leaves prior library entries unchanged without acceptance, and publishing, rights declarations, and undecided-site prompts (when **Tool permissions → Allow all** is off) remain separate. | Planned |
| PACK-47 excludes the site search icon from Compute and Storage discovery. | Discover Compute and Storage on `https://iconcloud.design`. Expect icons from both categories and no site search icon in either result. | Planned |
| PACK-47 uses at most one screenshot per category scope. | Use a controlled grid whose first result includes site interface icons. Expect one discovery retry with a narrower `containerSelector` and no second screenshot for that scope. | Planned |
| Icon collection previews and validation use the asset boundary, while component behavior is preserved. | Reject active/external SVG, unknown kinds, invented receipts, stale checks, and executable files in a collection. Verify required asset checks and explicit component-check applicability. Run existing component schema/build/control/isolation cases unchanged. | Planned |
| An icon-only Pack is reused without a component dependency. | Pin one ready icon by asset in two projects or editions, render its exact packaged bytes, and reopen without a `componentRef`. Reject missing or changed assets and incompatible formats without replacing the old pin. | Planned |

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
| Icon collection Pack: Fluent UI icons | Build from original icons, reopen the ready version, and reuse selected icons without components. | Planned |
| Icon collection Pack: all 1,466 Azure Icons selected on the shared IconCloud page | Use approved original-byte acquisition. Reopen the ready version offline with every selected icon. | Planned |

## Rollout and compatibility

Deliver Component Pack acceptance in three steps. Test each step live before
starting the next:

1. Run validation before save and smoke. Add **Validate candidate**, preserve
   current fidelity, and keep unchanged validation retries stable. Test smoke
   on the saved buildable kit while evidence and isolation still block acceptance.
2. Connect the native isolation runner.
3. Save capture groups and record build identity. Give the local test site a
   stable build ID, or leave it out to exercise the session fingerprint.
   For the fingerprint, capture each page after Main starts observing it.
   Reload a page that was already open before Main attached. Validate again
   after adding a capture to a frozen session, then run smoke for the saved
   package.

Accept a Pack through this workflow after all three steps are in place. Require
all six checks and a passing smoke result for the exact saved package.
Preserve existing accepted versions and their pins.

Use the shared Chat and Canvas for Pack creation. Apply the simplified
flow to both Pack types and retain the host's safety and Send controls.

The team builds the Azure portal pack first, because the most demos need it,
then the remaining starter packs. Pack versions follow semantic versioning.
The first implementation is the standalone creator, not a prebuilt Azure pack.
The first user test selects a bounded portal surface set from the saved brief;
it does not require all PACK-19 starter surfaces or the downstream film/site
pipeline.

## Open questions and decisions

1. **Resolved — 2026-11-25:** The historical 1% differing-pixel limit was
   superseded by the proposed PACK-59 policy: 5% strict by default, with
   an author-only per-Pack visual option. The 1% evidence in the acceptance
   table describes the historical implementation, not this proposal.
2. Which Microsoft Foundry screens does the first Foundry pack include?
3. **Resolved — 2026-11-16, Ahmed Sabbour:** Approved
   "Option 1: full standalone local v1 scope (Recommended)" in
   [Product Pack format](./product-pack-format.md): PACKFMT-1–4, 6, 8, 13 and 14.
   PACKFMT-11/12 and ADR 0017 remain Accepted. This approval unblocks shared
   validators, candidate save and reopen, immutable library installation,
   and exact-version acceptance records. Demo pins, including asset
   bindings, the production recipe/lock, published runtime controls,
   and Demo Preview feedback remain Proposed.
   [Pack Exchange](#pack-exchange-in-the-library-accepted) has separate approval.
   Implementation acceptance remains Planned. Questions 7 and 8 remain open.
4. How often does drift watch run for each pack?
5. Which sandbox subscription runs CLI structure checks, and who owns it?
6. Do the Microsoft product UI terms allow a hosted demo site that people
   outside Microsoft can open? See
   [Render and delivery](./render-and-delivery.md#open-questions-and-decisions).
7. Which authorized source-discovery provider and query disclosure can
   support automatic reference discovery without widening capture or Send
   permissions?
8. **Superseded for Pack readiness.** PACK-28 still governs preview modes
   and their safety boundaries.
9. **Superseded.** See [ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).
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
12. **Superseded.** See [ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).
13. **Resolved — 2026-11-27 (PACK-55):** Measure the Azure portal Pack's
    icon fidelity across every captured page pattern. Start the dependency
    build after Azure Icons, Fluent Regular, and Fluent Filled are accepted
    as local icon Packs. Bundle the used icons from all three pins.

The [2026-11-19 local design decision](#pack-43--standalone-icon-only-collections)
settles the Pack representation and intake design. Questions 10 and 11 remain
open for live IconCloud use.

PACK-28 records the resolved preview-mode selection, session-only reset,
saved-preference handling, and warning decisions.
See [ADR 0017](../architecture/decisions/0017-isolated-pack-preview-helper.md).

Related decisions:
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md)
and [ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).
