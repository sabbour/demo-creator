# Specification: Build interactive prototypes from Packs

**Status:** Accepted. **Acceptance:** Planned.

**Status of Project setup from Pack names:** Proposed. **Acceptance:** Planned.

**Status of making a demo from a Prototype version:** Proposed. **Acceptance:** Planned.

**Status of generating a demo from written cues:** Proposed. **Acceptance:** Planned.

**Status of goal-driven Prototype generation:** Proposed. **Acceptance:** Planned.

This specification defines the first Prototype agent workflow for demo authors
within a Project.

## Problem and goals

A Component Pack provides reusable parts and rules, not a new demo scenario.
A **Prototype** is a local, editable simulation of new screens or a flow. The
author supplies the scenario, copy, and synthetic data. The Prototype agent
builds the simulation from one or more exact Pack versions. The author can
inspect an offline preview, exercise the flow, and review the result before
applying it.

## Non-goals

This workflow does not capture the source product, change the input Packs,
connect to live product services, or publish or deploy the Prototype. The
Demo authoring pipeline remains responsible for Projects and their delivery.

## Intended behavior and requirements

### Set up a Project from Pack names in Chief Director — Proposed

1. When the author asks for a new page or flow and names one or more Packs,
   Chief Director proposes a Project for the requested scenario. Resolve Pack
   names against the local accepted Pack library. A selected Pack reference
   already identifies an exact version. Ask the author to select a version
   when a name has several eligible matches, or replace a missing Pack. Do
   not silently omit a Pack or substitute a different one.
2. Show the scenario, selected reference inputs, and exact Pack versions in
   the existing Project setup review. Use an attached screenshot or concept
   as a selected design reference for the Project and Prototype request, not
   as a Pack or as proof of live product behavior. Include the actual selected
   reference in the Project handoff under the existing disclosure rules;
   a filename or model summary does not replace it.
3. On confirmation, Main rechecks the Pack IDs, versions, and content hashes
   before it saves the Project and its dependencies. A stale or conflicting
   selection returns to review without creating a Project. Open the created
   Project with the reviewed scenario and references ready for Prototype
   setup. The Project owns draft creation and starts the Prototype task from
   a separate Project request, as described below. Director does not start
   a Prototype task or create an Edition.

### Prepare and start

1. In a Project, the author selects **New Prototype** to create a saved
   Prototype draft under that Project. A Project can contain multiple
   Prototypes and can exist before its first Prototype. Creating a draft,
   creating an Edition, and starting a task are separate actions.
2. The author asks the Project agent to build or revise an exact Prototype.
   Project Chat shows the target Prototype and saved revision, scenario,
   selected inputs, exact Pack pins, and expected output before the author
   sends the request. The author can select an actual Edition Story in the
   Project as the build goal instead of relying on the Project description.
   Main copies its immutable ID, revision, ordered cues, narration and action
   intent with the approved Pack kit snapshot. The displayed goal and source
   are distinct from the saved Prototype scenario. If the target is missing
   or ambiguous, ask the author to create or select it before starting.
3. Main, the app's main process, rechecks the target, inputs, and permissions.
   The Project agent starts the Prototype agent as a native Copilot SDK
   (software development kit) child task in the Project's parent session.
   Show the task's status and transcript in Project Chat. Use **Reply to
   task** to address that task and **Stop** to cancel it. See
   [ADR 0035](../architecture/decisions/0035-native-sdk-child-agent-tasks.md)
   and [ADR 0043](../architecture/decisions/0043-prototype-workspace-owner.md).
   The actual child receives the packaged Prototype profile, build skill and
   task instructions, not an inline duplicate. The profile and skill teach
   derivation from goals and public Pack APIs; task instructions contain the
   exact candidate contract and the input vocabulary.
4. Chief Director worker owner types remain Project and Pack. Route a request
   for Prototype work to its Project under the existing routing rules.
   Director cannot select a Prototype as a worker owner or start a Prototype
   child task. If a Pack is still in production, wait for an accepted local
   version and review its exact pin in Project Chat before starting.

### Follow Prototype work in Chief Director

The Director work list shows Project status and groups Prototype work
under its owning Project. Each Prototype row shows **Queued**, **Running**,
**Needs input**, **Done**, **Failed**, or **Interrupted** as reported by
the Project. Finishing a Prototype does not complete the Project.

The Project worker reports child task status and results through the
[shared Director status contract](./chat-and-agent-ui.md#chief-director-multi-worker-coordination--accepted)
and [ADR 0042](../architecture/decisions/0042-director-worker-sessions.md).
The Project reports work started in Project Chat through the same status
path. It binds each report to the exact Project, Prototype, and task.
The Project reports **Needs input** while a required decision is pending,
including candidate review. **Done** means the Project has recorded the
applied version and settled the work.

Director summarizes material progress and results from bounded metadata,
such as the current stage, a blocker, or the applied version reference.
Main updates status and links even when the Director model is offline.
Provide links to Project Chat and to the exact Prototype. Opening a link
sends no request. The Project keeps the full child task transcript,
candidate review, and task controls in Project Chat. Director receives
neither the transcript nor raw child task output.

### Prototype versions and Editions

For Prototype-backed authoring, an **Edition** pairs one exact version of a
Prototype with the specific Demo for that version. The Prototype provides
the interactive screens and flows. Both records belong to the same Project.
The Edition keeps its own Story, an ordered list of cues. The Project still
owns its references. A Prototype version identifies an immutable applied
result by Project ID, Prototype ID, saved revision, and content hash.
Editing the draft leaves earlier versions unchanged. See the
[Edition and Story models](./demo-authoring-pipeline.md#data-model).

### Make a demo from a Prototype version — Proposed

The applied Prototype supplies the demo stage. The Edition supplies the
Story and controls the order of its actions. See
[ADR 0050](../architecture/decisions/0050-pin-prototype-preview-for-demos.md).

**Save and pin the preview.** The offline preview includes a versioned
manifest of its initial screen, stable screen and control IDs, and declared
interactions. Use `schemaVersion: 1`, `initialScreenId`, ordered `screens`,
and `interactions`. Each screen has a unique `screenId` and `controls`;
each control has `target` (unique within that screen) and `kind`.
Each interaction has `interactionId` (unique within its `screenId`),
`screenId`, `target`, `kind` (an existing `PlannedAction` kind), optional
`input`, and optional `destinationScreenId`. The optional `input` declares
`type` (`string`, `number`, or `boolean`), optional `required`, and optional
`enum` of values of that type. Omit `input` when the interaction accepts no
input. Use this bounded descriptor; do not add a general schema interpreter.
The target and destination must exist on their declared screens. A screen-changing
interaction declares its destination; an interaction that keeps the current
screen omits it. The manifest is independent of Project data. Main checks
the manifest and the preview's
control interface before review. Main computes the candidate review digest
after the build. Include the existing candidate inputs and SHA-256 hashes
of the exact preview and manifest bytes in that digest; include the exact
Pack IDs, versions, and content hashes used to build it. Bind approval to
the digest for the displayed candidate. At Apply, Main recomputes the digest
from the staged bytes and compares it with the approved digest before any
write. A mismatch requires fresh review. Commit the preview, manifest, and
immutable version together: a failed commit leaves none of them visible.
Keep the artifact hashes with the version and verify both before loading
the preview. The version's `contentHash` is the approved review digest.
Apply creates no Edition.

**Check controls when the Story uses them.** A screen can reveal a control
after a click or when the author returns to it. During review and again at
Apply, Main checks the selected Story in order. The first action uses the
initial preview snapshot. Each later action uses the settled result of the
previous action. On each visit, the expected screen must have exactly one
usable control with the required target and kind. A match on another visit
does not count.

For a new click target, mark the visible control itself. If a Pack renders
the link or button internally, put `data-prototype-click-label` beside the
target and interaction markers on the wrapper. Its text must match exactly
one visible link or button after trimming and collapsing whitespace. Review,
rehearsal and export use that control for the click, never the panel center.
An invalid binding stops the step and uses the same one-correction limit
as other malformed replies. Older saved previews keep their original targets.

Each result must identify the interaction, source screen, target and kind,
and settle on the declared destination or stay on the source screen. For
typing and selection, the control must remain usable and retain the required
value from that action. If the Story edits the same field twice, the first
value cannot stand in for the second. Missing, stale or out-of-order evidence
blocks Apply.

Check all other initial-screen controls at startup. Without a Story path, check every
initial-screen control at startup. Rehearsal and video preflight check each
control in their own live preview before running its action. They reject a
result that identifies a different action, even on the expected screen.

The renderer retrieves an exact saved stage with
`loadAppliedPrototype(prototypeId, revision, contentHash)`. It returns
`{ prototypeId, revision, contentHash, stageId, previewHtml, manifest }`.
Use `prototypeStageUrl(stageId)` to open the stage in an isolated frame;
do not insert `previewHtml` into the author page. The stage ID is opaque
and includes the Project, Prototype, revision, and content hash. The
applied version remains available after a later Apply. Older versions
without a saved stage stay readable and return an explicit error when
their stage is requested.

**Isolate each preview.** Main hosts review, preflight, and rehearsal previews
in a script-only sandbox with an opaque origin and no preload or app bridge.
The host denies network requests, navigation away from the loaded artifact,
and new windows. These restrictions apply even while the machine is online.
Use a private typed channel bound to the exact preview instance. Validate
message type and payload on both ends. Reject messages from other or closed
instances. Close the channel with the instance.

**Create the Edition.**

1. In the Project's Prototype view, select an applied version and choose
   **Create demo**. Show the exact version and proposed Edition name in a
   Project Chat review card. Collect any name change in Chat and reflect
   the review in the Project Canvas. Use the existing
   [Chat and Canvas contract](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
2. Bind confirmation to the reviewed Project revision. Within the existing
   serialized, version-checked `ProjectStore` save path, Main checks that
   the Project still has a Pack link, that the applied version belongs to
   that Project and matches the review, and that the saved preview passes
   integrity and compatibility checks. A stale confirmation writes nothing.
   Ask the author to review again. Main saves `prototypeVersionRef` with
   `projectId`, `prototypeId`, the applied `revision`, and `contentHash`.
   The applied revision is the positive integer on the version record, not
   the current draft revision; `contentHash` is a lowercase 64-character
   SHA-256 digest. Main resolves this pin from the Project's version
   records, not from a path in the Edition.
3. Open the new draft Edition in the Project Canvas with an empty Story and
   the pinned preview ready for cue authoring. Keep the Project's references
   and all other Editions unchanged. The author can select an existing
   Edition's Story as written cues or supply a new prompt in Chat. The
   selected Story is copied into the new draft as a separate choice; it
   never changes the source Edition. The author adds, edits, and reviews
   the Story before rehearsal.

**Author and resolve cues.** A Prototype cue uses `prototypeScreenId` to name
the screen that must be visible when the cue starts. A copied or new draft
cue can omit it while unresolved; every cue needs a valid screen before
review or rehearsal. A targeted planned action uses `target` for the
control ID within that screen and
`prototypeInteraction` for the declared interaction ID and any
schema-checked input. A `hold` needs neither an element nor an interaction.
The action stores `prototypeInteraction: {interactionId, input?}`; an
action without a target must not store it, and a targeted action requires
it for execution. `input` is preserved as supplied when allowed by the
descriptor, including `0`, `false`, and an allowed empty string. A missing
required input or an invalid value is rejected. Use IDs from the pinned
manifest for authoring choices. Main checks the cue's
screen, the action kind, the control, and the interaction and its input
against that manifest. The same control ID or interaction ID on two
screens refers to two different controls or interactions. A screen-changing interaction ends its cue; the next cue
starts on the resulting screen. Start the first cue at the preview's initial
screen. A cue does not navigate by naming a screen.

**Generate from written cues.** The single-Edition Chat path accepts either
the selected Story's cues or a new prompt. The author reviews a proposed
ordered action sequence: each row shows cue, starting screen, target,
input, and resulting screen. The model receives the exact pinned manifest's
allowed catalog and bounded input rules, not the live page or arbitrary
selectors. For an existing Story, preserve narration, cue order, and cue
IDs within that Story; preserve existing action IDs when an intent maps
to an action. When the pinned manifest supports a complete Story path,
give action generation the ordered screen and interaction IDs from that path.
Old action descriptions are intent, not executable commands.
Copy legacy cue and action IDs and narration, but omit the legacy
`componentRef` and action `target` from the new variant; keep their written
intent in `summary`. Preserve Prototype targets and interactions only when
the source uses the same exact pin; otherwise leave them unresolved.
An unmapped step stays visible for author correction. If a cue has several
plausible targets or interactions, identify the cue and ask for a choice.
Do not guess or dispatch an unsupported action. Apply is a separate author
decision; a rejected or stale proposal leaves the saved Story unchanged.
Manual editing remains available when generation fails. See the
[authoring contract](./demo-authoring-pipeline.md#generate-demo-actions-from-written-cues--proposed).

**Build the goal into reachable screens.** The agent derives the screens and
transitions that each selected cue needs. It reuses public Pack components
and keeps their supported controls usable. A cue that calls for typing needs
a writable field; the agent must not disable it, replace the Pack form, or
substitute a click. If the Pack field is read-only, keep the form and add
a labeled, writable draft field in a supported slot. Declare the field and
its input in the manifest, even when the cue gives no sample value.
Use `kind: "type"` for a typing action; `input.type` is `string`, `number`,
or `boolean`. Start mapping from `initialScreenId`, then check all reachable
screens, interactions and destinations as one continuous path in Story order.
The initial request and the single correction list the same steps for
each cue. A cue that introduces the initial screen needs no extra click.
For an explicit action mapping, use that exact reachable interaction. For
an unmapped navigation cue, use both narration and action summaries. Match
whole words in screen IDs and control targets, ignoring articles and
punctuation; prefer the most specific named destination, then a matching
control or an interaction with the Story action ID when no destination is
named. Follow compatible branches through the remaining cues before
choosing a path. If none finishes, report the next missing interaction
and screen on the longest matching path. If several controls share the selected
destination, prefer the control that matches the cue most closely and retain
manifest order for ties. A named destination must be reachable from the
current screen; a weaker match or a later typing cue cannot replace it.
Ordinary clicks retain their existing fallback, and the existing search for
an implicit writable control remains limited to cases where no navigation
has already selected a path.
Before review, enter distinct values in writable controls through the public
Pack interface and check that each survives rerender. Authors supply meaning, not IDs,
selectors, coordinates, gestures, or site-specific directions.
The packaged build skill applies reusable visual guidance to creation and
revision: clear hierarchy and primary action, readable typography and
contrast, consistent spacing and alignment, real scenario content, purposeful
motion, viewport fit and working controls. The author brief and exact Pack
or capture fidelity take precedence; generic dashboard cards and filler do
not substitute for scenario content.

**Correct a malformed candidate once.** A genuine question about meaning
returns to the author without a correction. When a completed child reply is
malformed or misses an explicitly required interaction, send one concise
mechanical correction through `tasks.sendMessage` to that same active child
when available. The initial request and correction both include the complete
candidate contract, with the nested file, manifest and composition types and
an example. Generated files use `content`; disclosed Pack kit files use
`text` as input only. Each composition wraps its pattern, profile, regions,
gaps and validation in `composition`. Use IDs from the exact disclosed Pack.
Record the correction in the task and disclose it in the Project. No
duplicate correction is sent on refresh, invalid result, stale input or
cancellation. Consume the shared budget before sending; if the child is
terminal or messaging is unavailable or rejected, fail immediately. After the budget, fail safely and keep manual editing and the
original Story available. The Stage Apply gate remains separate.

**Run a forward-only rehearsal.** Preflight checks the exact reviewed Story
against the verified preview. Start a disposable isolated instance at the
initial screen. Dispatch the reviewed actions in Story order and wait for
each to settle. The typed interface checks the active screen and target
state before dispatch and reports the settled result. It accepts no
arbitrary selectors or scripts. Reject a missing, ambiguous, or unusable
target. Dispose of the preflight instance after the check. Report failures
by cue and action in the authoring view. Start rehearsal only after a pass,
in a fresh instance at the initial screen with the same preview and Story.

Use the [Stage view](./playback-and-stage-mode.md#stage-mode) without
narration, captions, player controls, or error overlays. Right Arrow runs
actions in Story order through the next visible change. Wait for each
action to settle. Holds complete without a timer. Ignore repeated key
events and presses during a step or after the last step. The physical pointer
moves without sending clicks or hover to the preview. Left Arrow, Z, C,
and Esc do nothing. The first release needs no timed compile, recording,
or rewind. Replay is separate from rewind: it discards the current
instance and all state and starts a fresh instance at the initial screen,
then replays the reviewed sequence from the beginning when advanced.
After an error, keep the last settled screen visible; replay starts fresh.

**Later playback and capture.** Compile the same actions to timed
choreography for narrated playback and recording. Add rewind by resetting
to the initial screen and replaying through the previous settled step.
Use the same preview and state transitions with the capture clock for filming.
Record the pin, preview hash, and cue and action IDs with each capture. The
[live capture browser](./live-capture-browser.md#captures) remains the
source for reference evidence.

**Handle changes and missing inputs.** Draft edits, a later Apply, and a
change to the Project's current Pack pins leave the Edition and its stage
unchanged. To use a newer Prototype version, create another Edition and
review its Story against that version. Main keeps versions and their previews
while an Edition pins them. If the exact version is missing, the hashes
do not match, or the preview is missing or incompatible, keep the Edition
and Story readable. Block demo creation, playback, and capture as applicable.
Show the affected revision and reason in the authoring view. Restore the
exact version and preview, or apply a new demo-ready version and create a
new Edition. Older applied versions without a saved demo-ready preview
remain in history. Do not silently rebuild, substitute a draft, or select a
different version. Report a playback failure outside the audience view and
keep the last settled stage visible.

**Keep M1 data readable.** Add a Prototype-only Edition variant using the
existing YAML layouts. Require a Pack link at **Create demo**, not to read,
save, or rehearse an existing Prototype Edition. Preserve the variant when
removing the last Pack link changes the Project schema version. The required
`prototypeVersionRef` selects that variant. Its cues use
`prototypeScreenId` instead of `componentRef`; it can be absent in an
unresolved draft. Reject mixed cue targets or
Prototype cue fields in an Edition without a pin. Keep the M1 Edition file
format unchanged in both nested and split layouts. Existing Editions need no
migration; preserve their fields and `PackComponentRef` values on save.
Readers that do not support the new variant reject it rather than strip its
fields. See the [Edition and Story models](./demo-authoring-pipeline.md#data-model).

### Compose a screen from several Packs

- Each screen records one pinned Component Pack as its **base Pack**. If the
  screen uses one Component Pack, that Pack is the base. If the screen uses
  several, the Prototype agent proposes the base and shows it in review.
  The base Pack's pattern, layout, and resolved theme tokens govern the
  screen root and shared regions. A secondary kit can fill a region when the
  base pattern permits that placement. Check each secondary kit's own rules
  inside its component region.
- Scope each kit's CSS and token values to that kit's mounted components,
  including overlays. Keep global selectors, resets, and animation names
  inside the kit's scope. A secondary kit uses its own token values. Its
  styles cannot change the base theme or another kit. If the host cannot
  isolate a kit or support the selected profile, report the Pack and the
  affected rule and block Apply.
- Resolve each public component and icon by its Pack pin and declared ID,
  not by its display name. Resolve bundled icons through the kit's verified
  dependency records. Two Packs can use the same local ID without replacing
  each other. When a screen mounts an item more than once, scope rendered
  IDs and their references to the item instance. Report a duplicate ID within
  one Pack's declared inventory as invalid input.
- Use one exact pin per Pack ID within a Prototype version or draft, including
  declared dependencies. If inputs require conflicting versions or hashes for the same
  Pack ID, Main reports all conflicting pins and which inputs require them.
  Block dispatch or Apply, whichever would use the conflict. Keep the saved
  draft and pins. Ask the author to select compatible inputs and review again.

### Build and review

- Start with the [Pack consumer contract](./product-packs.md#pack-54--pack-consumer-contract).
  Use the public components, templates, tokens, and rules indexed by the exact
  Component Pack. Use synthetic fixtures for the new scenario and local state
  for interactions. Report a missing export or unsupported pattern by Pack
  version and identifier. Do not copy captured pages or substitute private
  components.
- The Prototype agent returns a staged candidate to the Project agent.
  Identify the task by the Project's parent session and the task ID
  returned by the runtime. Main accepts results for that task and its bound
  Prototype revision. The candidate goes to Project review.
- Main builds and previews the candidate offline in isolation. Run the
  applicable consumer composition checks, including region order, permitted
  placement, spacing tokens, and validation recovery for forms. Present the
  preview, changed files, Pack pins, and check results for review. A failed
  check blocks Apply for that candidate and leaves Pack readiness unchanged.
- The Project request authorizes the disclosed task and staging
  work subject to owner policy. It does not authorize **Apply**. The author
  reviews and applies the exact candidate to the saved Prototype draft.
  Project Chat shows the candidate awaiting review separately from the child
  task's status. Bind approval to the Project lifetime, Prototype ID, task,
  request, candidate hash, and input revision. Recheck the binding and policy
  at the write. A denial, Stop, or edit that invalidates approval before
  the write leaves the saved draft unchanged. Stop does not undo a committed
  write. A declined candidate creates no applied version.

## Contracts and boundaries

| Area | Contract |
| --- | --- |
| Owner | The Project owns its Prototypes. Main resolves the Project, its lifetime, the Project-local Prototype ID, and the saved draft revision. Each task writes to private staging. Main applies reviewed results to the bound draft. |
| Inputs | Freeze the scenario, selected fixtures, profiles, draft revision, and Pack references at admission. When selected, freeze the Edition ID, revision and Story snapshot and include them in the candidate review digest. A Pack pin identifies a Pack ID, exact accepted version, and package content hash. Require at least one Component Pack with a supported consumer manifest. Validate the package and its manifest before exposing the linked kit files read-only. |
| Pack dependencies | Validate each Component Pack's declared dependency pins through the local Library under [PACK-55](./product-packs.md#pack-55--pack-to-pack-dependencies) and [ADR 0032](../architecture/decisions/0032-pin-local-pack-dependencies.md). Use its verified bundled icons. Keep each kit's imports and assets scoped to its pin. Do not resolve new dependencies, use a version range, or fall back to another version. |
| Authority | The Project grants tools for the exact Prototype and reviewed inputs. The child cannot access sibling Prototypes, other Projects, captured pages, credentials, or live sites. The child can read the selected public Pack kits, but cannot edit Pack files or Project records. |
| Outputs | Stage editable React source, local fixtures and flow state, the offline preview build, input pins, interaction manifest, and validation results. Keep the candidate separate from the saved draft. After Apply, the Project records an immutable Prototype version with the exact preview and manifest hashes. Share reviewed output by version reference, not by transcript or staging path. |

## Failure and recovery

- **Invalid input:** A missing, unaccepted, altered, or incompatible Pack,
  missing dependency, or stale draft blocks dispatch. Show the affected input
  and reason. Keep the pin and draft unchanged. Ask the author to restore the
  exact input or review a new selection.
- **Build or task failure:** Show the failed task or check and what to fix.
  Keep the last applied draft available. A failed task creates no applied
  version.
- **Stop:** Cancel the exact task and block further effects from it. Leave
  other tasks running. Settle the stopped task's tools and staging before
  releasing claims. Discard unapplied changes apart from a safe checkpoint
  the Project records. Keep any result that committed before Stop.
- **Reopen and continue:** Restore the Project session under ADR 0035
  without replaying tasks or approvals. Show the last known task status
  and mark a missing running task **Interrupted**. Resolve uncertain
  effects or cleanup before starting conflicting work. After settlement,
  show current inputs and the safe checkpoint, if one exists. A new
  explicit Project request starts a new native child task in the Project
  session, with fresh checks for the target and pins.

## Acceptance and validation

### Current implementation evidence

The Project owns saved Prototype drafts, native child task records, staged
candidates, offline previews, and reviewed source edits. The main process
rechecks the Project version, Prototype revision, exact Pack identities, and
consumer-kit hashes before task admission and Apply. A failed offline build or
consumer composition check blocks Apply. An applied candidate creates an
immutable Project-local Prototype version; it does not create or change an
Edition.

Current focused evidence:

- `test/prototype-workspace.test.ts` creates a Project-local draft, starts and
  refreshes a native child task, builds an offline preview, reviews source and
  checks, applies an immutable version, and rejects stale input and a missing
  exact Pack pin.
- `test/agent-tasks.test.ts` verifies native task transcript ownership, task
  refresh, replies, Stop controls, and Pack/Project owner isolation.

This evidence covers the first usable creation, preview, review, edit, and
Apply slice. The full acceptance matrix remains **Planned**.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A Project can own multiple Prototypes. | Create two with **New Prototype** in one Project. Verify distinct records and that creation neither starts a task nor creates an Edition. Send a request for one draft and verify that the Project starts a native child for the exact draft revision. | Planned |
| An applied Prototype version stays stable. | Apply a candidate, record its version reference, then edit and apply the draft again. Verify that the first reference still identifies the original result and Pack pins. | Planned |
| A Prototype uses exact kits to make a new flow. | Disconnect network access. Build a list and a form absent from the source captures, with new synthetic content. Test a validation error and recovery. Verify that the source Packs remain unchanged. | Planned |
| Mixed kits retain their own styles and identities. | On one screen use two Packs with the same token, CSS selectors, and local icon or component IDs. Check that the selected base controls the screen root and that each kit resolves its own tokens and assets, including an overlay. Mount two instances and verify that their IDs and references do not collide. | Planned |
| Conflicting Pack pins block work. | Select two kits whose dependencies require different versions of the same Pack. Verify that Main reports both pins and the kits that require them, starts no task, and keeps the saved draft and pins. | Planned |
| Chief Director sets up a Project from named Packs. | Send “Use Foo and Bar Packs to create a Goo page to do Zoo” with a screenshot. Verify the review and created Project retain both exact Pack pins, the scenario, and the selected screenshot. Verify that no Prototype task or Edition starts. Repeat with no screenshot, with an ambiguous name, and with a Pack removed before confirmation. The first request needs no attachment; the last two create no Project until the Pack selection is valid. | Planned |
| Invalid pins block dispatch without substitution. | Supply a missing dependency, an incompatible consumer manifest, and an exact version with a different hash in separate runs. Verify that Main reports the failing input, starts no task, and keeps the saved selection. | Planned |
| Chief Director routes Prototype work to the Project. | Request Prototype work through Chief Director. Verify that the route identifies the Project. Submit a plan with a Prototype owner and verify that Main rejects it without creating a Director worker session. | Planned |
| Chief Director follows each Prototype. | Run work for two Prototypes in one Project, including work started in Project Chat. Exercise queued, running, review, success, failure, and interruption. Check the separate rows, progress summaries, and applied version reference. Finish one task and check that the Project stays active. With the Director model offline, check that status and exact links still update. Open both links and verify no request starts. | Planned |
| Project Chat keeps the child transcript and controls. | Put distinct markers in the child transcript and raw output. Verify that neither marker reaches the Director monitor and that Project Chat still shows the transcript and task controls. | Planned |
| Native tasks stay bound to the exact Prototype. | Run tasks for two Prototypes in a Project session. Reply to and cancel one and check that the other receives neither action. Ask a task to read a sibling Prototype and write to its own saved draft. Verify that both operations fail and disclose no sibling data. | Planned |
| Apply changes only the reviewed draft. | Build a valid candidate and compare the saved draft before and after Apply. Repeat with a denial, changed draft, and Stop before commit. Verify that the prior draft remains and no downstream result is released. | Planned |
| Failed checks protect the saved draft. | Build a candidate with a region out of order. Verify that Main reports the failing check, blocks Apply and output release, and leaves the saved draft and Pack readiness unchanged. | Planned |
| Stop and reopen preserve isolation. | Stop a task with a pending decision. Verify a late approval cannot write. Restart during unsettled cleanup and verify conflicting work stays blocked. After settlement, send a new request and verify a fresh child task under the same Project session receives the reviewed checkpoint without replaying actions. | Planned |
| Apply commits the exact reviewed preview. | Change the staged preview bytes and manifest bytes separately after review. Verify that Apply writes neither the version nor its artifact, and asks for fresh review. Interrupt a valid commit and reopen. Verify that the version and artifact are both present or both absent. On success, compare the saved bytes with the reviewed bytes. | Planned |
| Preview isolation holds with the network connected. | With a reachable test server, attempt a request, navigation, and new window from review, preflight, and rehearsal previews. Verify that no request reaches the server, no preview navigates, and no new window opens. Verify the app bridge is absent and the host rejects a message from a different or closed preview instance. Verify that a valid interaction still works. | Planned |
| Create a demo from an exact applied version. | Apply two versions. Choose the first and confirm. Reopen the Project and verify all four pin fields and an empty draft Story. Repeat after changing the Project revision without changing the selected Prototype. Verify that the stale confirmation writes nothing and asks for fresh review. Repeat with a cancelled review and a removed version; verify neither creates an Edition. | Planned |
| Written cues generate ordered, typed actions from the pinned catalog. | Use an existing Story and a new Chat prompt in separate runs. Verify review shows cue, screen, target, input and resulting screen; preserve narration and IDs for existing cues. Edit an input and verify it survives Apply, save and reopen. Try an ambiguous cue, stale result and unsupported target; verify a choice or error and no saved change. | Planned |
| A Prototype goal follows the intended navigation and typing path. | Use a Story whose narration and action summary describe the same destination differently. Reverse competing interactions, add two controls sharing a destination, and remove the intended route while keeping a weaker alternative. Verify the ordered controls, explicit mapping precedence, and rejection of unreachable destinations or typing. | Planned |
| A Story can reveal controls in stages on one screen. | Reveal a list, open an item, return to the list, open a form and type. Apply the unchanged candidate, reopen it, replay the Story and export video. Disable or duplicate a target at its turn, change the observed action or reorder the results. Verify that each error blocks Apply. Repeat with an unavailable initial control outside the path and with no Story. | Planned |
| Replay starts fresh without changing the pin. | Enter a value, navigate, then replay twice; verify the initial screen and empty form return and the reviewed value returns when advanced. Apply a later Prototype revision and verify the Edition still uses the original pin and replay state. | Planned |
| Rehearsal starts fresh and advances in Story order. | Play a two-screen Story with a shared element ID and an action that changes local state. Verify preflight finishes in a separate instance. Check that rehearsal starts on the initial screen with untouched state. Press Right Arrow through the Story and verify ordered dispatch and correct targets. Press Left Arrow and verify the current step and settled state remain the same. | Planned |
| An invalid target or input blocks rehearsal. | Try a missing screen, a missing or duplicate target, and a disallowed interaction input. Verify preflight reports the cue and action, does not dispatch the invalid action, and never starts rehearsal. Force a target failure during a rehearsal step and verify the last settled stage remains visible with no audience error. | Planned |
| The applied version stays pinned after Prototype edits. | Edit the draft, apply a new version, and change the Project's Pack pins. Verify the original Edition still runs the original preview and Story. | Planned |
| Unlinking the last Pack preserves a pinned demo. | Remove the last Pack link, save, and reopen. Verify the Project has no Pack links and retains the exact Edition pin and Story. Rehearse the same preview. Verify **Create demo** still requires a Pack link. | Planned |
| A missing or altered version does not fall back. | Remove the pinned version, change its recorded version hash, and alter the preview bytes in separate runs. Verify the Story still opens, rehearsal is blocked, and no newer version loads. Restore the exact files and retry. Also verify that an older version without a saved demo-ready preview cannot create an Edition. | Planned |
| Creating and editing a Prototype Edition preserves M1 data. | In a Pack-linked Project with an M1 cue that has `componentRef`, choose **Create demo** and edit a Prototype cue. Reopen and compare the original Edition and Project references with their saved values before creation. Require exact field and value matches, including `PackComponentRef`. Check that the new cue persists. Try to save a mixed cue and verify rejection. Repeat for nested and split layouts. | Planned |

### Later playback and capture acceptance

| Criterion | How to verify | State |
| --- | --- | --- |
| Compile timed choreography from the reviewed Story. | Verify that narration anchors schedule the same validated actions in the same order as rehearsal. | Planned |
| Record the pinned stage. | Capture the timed sequence. Compare the settled states, version pin, preview hash, and action IDs with rehearsal. | Planned |
| Rewind to the previous settled step. | Step forward through a screen change and a state change. Step back and verify that replay restores the prior screen and state without applying future actions. | Planned |

## Rollout and compatibility

Enable Prototype authoring after the Project child task path passes the
checks above. Keep existing Project and Pack data readable. Keep the M1
Edition format unchanged. A Pack without a compatible consumer manifest
keeps its existing uses but cannot supply the kit for this workflow.

## Open questions and decisions

See [Make a demo from a Prototype version](#make-a-demo-from-a-prototype-version--proposed)
and [ADR 0050](../architecture/decisions/0050-pin-prototype-preview-for-demos.md)
for the proposed Edition integration.

See the [architecture overview](../architecture/overview.md#specifications)
for related capabilities.
