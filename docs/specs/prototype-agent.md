# Specification: Build interactive prototypes from Packs

**Status:** Accepted. **Acceptance:** Planned.

**Status of Project setup from Pack names:** Proposed. **Acceptance:** Planned.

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
   sends the request. If the target is missing or ambiguous, ask the author
   to create or select it before starting.
3. Main, the app's main process, rechecks the target, inputs, and permissions.
   The Project agent starts the Prototype agent as a native Copilot SDK
   (software development kit) child task in the Project's parent session.
   Show the task's status and transcript in Project Chat. Use **Reply to
   task** to address that task and **Stop** to cancel it. See
   [ADR 0035](../architecture/decisions/0035-native-sdk-child-agent-tasks.md)
   and [ADR 0043](../architecture/decisions/0043-prototype-workspace-owner.md).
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
| Inputs | Freeze the scenario, selected fixtures, profiles, draft revision, and Pack references at admission. A Pack pin identifies a Pack ID, exact accepted version, and package content hash. Require at least one Component Pack with a supported consumer manifest. Validate the package and its manifest before exposing the linked kit files read-only. |
| Pack dependencies | Validate each Component Pack's declared dependency pins through the local Library under [PACK-55](./product-packs.md#pack-55--pack-to-pack-dependencies) and [ADR 0032](../architecture/decisions/0032-pin-local-pack-dependencies.md). Use its verified bundled icons. Keep each kit's imports and assets scoped to its pin. Do not resolve new dependencies, use a version range, or fall back to another version. |
| Authority | The Project grants tools for the exact Prototype and reviewed inputs. The child cannot access sibling Prototypes, other Projects, captured pages, credentials, or live sites. The child can read the selected public Pack kits, but cannot edit Pack files or Project records. |
| Outputs | Stage editable React source, local fixtures and flow state, the offline preview build, input pins, and validation results. Keep the candidate separate from the saved draft. After Apply, the Project records an immutable Prototype version. Share reviewed output by version reference, not by transcript or staging path. |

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

## Rollout and compatibility

Enable Prototype authoring after the Project child task path passes the
checks above. Keep existing Project and Pack data readable. Keep the M1
Edition format unchanged. A Pack without a compatible consumer manifest
keeps its existing uses but cannot supply the kit for this workflow.

## Open questions and decisions

**Edition integration:** The current [Edition and Story models](./demo-authoring-pipeline.md#data-model)
have no Prototype version field. The later surface contract (PIPE-DM-4)
also defines a cue's surface as a Pack component, not a Prototype screen.
Before Edition integration, define how the Edition pins a Prototype version
and how its cues target that version's screens. Keep `PackComponentRef`
and the M1 file format unchanged for this workflow.

See the [architecture overview](../architecture/overview.md#specifications)
for related capabilities.
