# Specification: Build interactive prototypes from Packs

**Status:** Accepted. **Acceptance:** Planned.

This specification defines the first Prototype agent workflow for demo authors
and the workspace it needs.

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

### Prepare and start

1. The author selects **New Prototype** to create a saved draft in a separate
   workspace. Main registers the Prototype owner before any worker plan.
   Creating the workspace, creating an Edition, and starting a worker are
   separate actions.
2. The author asks the Chief Director to build or revise a Prototype. Director
   proposes a Prototype worker in a plan for a registered Prototype workspace.
   The plan shows the workspace and saved revision, scenario and selected
   inputs, exact Pack versions, first request, expected output, and any worker
   dependencies. If the workspace does not exist, Director offers
   **New Prototype** instead of starting a worker.
3. The Chief Director handles Library functions directly. It answers
   inventory and version questions through the host's scoped Library services.
   Library remains a data and permission boundary, not a separate agent or a
   managed worker. A request to author a Pack goes to its Pack owner after the
   applicable confirmation.
4. The author confirms the plan in Chief Director chat. Main, the app's main
   process, rechecks the owner, inputs, and permissions before it reserves
   resources and starts the worker. Use
   the [Director worker model](./chat-and-agent-ui.md#chief-director-multi-worker-coordination--accepted)
   as extended for Prototype in
   [ADR 0043](../architecture/decisions/0043-prototype-workspace-owner.md):
   a named Copilot SDK (software development kit) session per attempt, with
   status, approvals, Stop, and Resume in both Chief Director chat and the
   worker's session chat.
5. If a reviewed plan lists a Pack worker as an input producer, keep the
   Prototype worker queued until the named attempt settles successfully and
   exposes the reviewed output slot. Main verifies that the output identifies
   an accepted Pack version with a compatible consumer contract. Show the
   exact resolved version in the Prototype worker's request details before
   dispatch. A different producer attempt or result requires a new review.

### Prototype versions and Editions

For Prototype-backed authoring, an **Edition** pairs one exact version of a
Prototype with the specific Demo for that version. The Prototype provides
the interactive screens and flows. The Edition stays in its Project and
keeps its own Story, an ordered list of cues. The Project still owns its
references. A Prototype version identifies an immutable applied result by
Prototype ID, saved revision, and content hash. Editing the draft leaves
earlier versions unchanged. See the
[Edition and Story models](./demo-authoring-pipeline.md#data-model).

### Compose a screen from several Packs

- Each screen records one pinned Component Pack as its **base Pack**. If the
  screen uses one Component Pack, that Pack is the base. If the screen uses
  several, the worker proposes the base and shows it in candidate review.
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
- Use one exact pin per Pack ID across the Prototype, including declared
  dependencies. If inputs require conflicting versions or hashes for the same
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
- The Prototype worker can delegate bounded work, such as drafting a
  synthetic fixture or checking a layout, to native SDK child tasks. Reuse
  the task model in [ADR 0035](../architecture/decisions/0035-native-sdk-child-agent-tasks.md):
  the task belongs to the exact Prototype worker session and is identified by
  that session and its returned task ID. Show each task's status and transcript
  in the parent session. Route **Reply to task** and child cancellation to
  that task. The parent reviews child results and is the only worker that
  submits the combined candidate.
- Main builds and previews the candidate offline in isolation. Run the
  applicable consumer composition checks, including region order, permitted
  placement, spacing tokens, and validation recovery for forms. Present the
  preview, changed files, Pack pins, and check results for review. A failed
  check blocks Apply for that candidate and leaves Pack readiness unchanged.
- Plan confirmation authorizes the listed start and its disclosed staging
  work subject to owner policy. It does not authorize **Apply**. The author
  reviews and applies the exact candidate to the saved Prototype draft.
  Show the worker as **Needs input** while Apply is pending.
  Bind approval to the owner lifetime, attempt, request, candidate hash, and
  input revision. Recheck the binding and policy at the write. A denial, Stop,
  or edit that invalidates approval before the write leaves the saved draft
  unchanged. Stop does not undo a write that already committed. A declined
  candidate cannot complete the worker successfully or release an output.

## Contracts and boundaries

| Area | Contract |
| --- | --- |
| Owner | Register **Prototype** as an owner type. Bind work to an app-owned local workspace by Prototype ID, owner lifetime, and saved draft revision. Main resolves the workspace; a model or chat cannot supply its write root. Each attempt writes to private staging. Main applies reviewed results to the bound draft. |
| Inputs | Freeze the scenario, selected fixtures, profiles, draft revision, and Pack references at admission. A Pack pin identifies a Pack ID, exact accepted version, and package content hash. Require at least one Component Pack with a supported consumer manifest. Validate the package and its manifest before exposing the linked kit files read-only. |
| Pack dependencies | Validate each Component Pack's declared dependency pins through the local Library under [PACK-55](./product-packs.md#pack-55--pack-to-pack-dependencies) and [ADR 0032](../architecture/decisions/0032-pin-local-pack-dependencies.md). Use its verified bundled icons. Keep each kit's imports and assets scoped to its pin. Do not resolve new dependencies, use a version range, or fall back to another version. |
| Authority | The Prototype adapter prepares the allowed tools and claims for the exact workspace and inputs. Children inherit the parent attempt's limits. The worker and its children get no access to other owners' drafts, captured pages, credentials, or live sites. Cross-owner input or output uses a verified artifact reference and permission from both owners. |
| Outputs | Stage editable React source, local fixtures and flow state, the offline preview build, input pins, and validation results. Keep the candidate separate from the saved draft. For an approved downstream worker, the Prototype owner exposes a named, immutable artifact reference with a schema version and content hash after Apply and successful settlement. Pass the artifact, not the transcript or staging path. |

## Failure and recovery

- **Invalid input:** A missing, unaccepted, altered, or incompatible Pack,
  missing dependency, or stale draft blocks dispatch. Show the affected input
  and reason. Keep the pin and draft unchanged. Ask the author to restore the
  exact input or review a new selection.
- **Build or task failure:** Show the failed task or check and what to fix.
  Keep the last applied draft available. A failed child does not publish an
  output. The parent can complete the work within its scope or report failure
  if a required result is missing.
- **Stop:** Stop targets one worker attempt. Block new effects and settle its
  native children, tools, and staging before releasing its resource claims.
  Other workers keep running. Discard unapplied changes except for a safe
  checkpoint recorded by the owner. If success committed before Stop, keep
  the recorded result and release it after cleanup. Otherwise, an interrupted
  worker does not release a dependency.
- **Resume:** After an attempt settles, show its safe checkpoint and current
  inputs for review. Start a fresh named session after confirmation, or offer
  **Start again** if there is no checkpoint. Revalidate Pack pins and the
  owner binding. Restore history on restart without replaying work, child
  tasks, or approvals. If an effect or cleanup is uncertain, show
  **Recovery required** and keep claims until reconciliation settles it.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Workspace creation precedes worker start. | Select **New Prototype**. Verify that Main registers a saved draft without creating an Edition or starting an agent. Confirm a Director plan for that draft and verify that the worker binds to its saved revision. | Planned |
| An applied Prototype version stays stable. | Apply a candidate, record its version reference, then edit and apply the draft again. Verify that the first reference still identifies the original result and Pack pins. | Planned |
| A Prototype uses exact kits to make a new flow. | Disconnect network access. Build a list and a form absent from the source captures, with new synthetic content. Test a validation error and recovery. Verify that the source Packs remain unchanged. | Planned |
| Mixed kits retain their own styles and identities. | On one screen use two Packs with the same token, CSS selectors, and local icon or component IDs. Check that the selected base controls the screen root and that each kit resolves its own tokens and assets, including an overlay. Mount two instances and verify that their IDs and references do not collide. | Planned |
| Conflicting Pack pins block work. | Select two kits whose dependencies require different versions of the same Pack. Verify that Main reports both pins and the kits that require them, starts no worker, and keeps the saved draft and pins. | Planned |
| Invalid pins block dispatch without substitution. | Supply a missing dependency, an incompatible consumer manifest, and an exact version with a different hash in separate runs. Verify that Main reports the failing input, starts no session, and keeps the saved selection. | Planned |
| A dependency releases the reviewed result. | Pair a Pack producer with a Prototype consumer. Verify that the consumer receives the resolved output slot after validated producer settlement. Repeat with a failed producer and a replacement attempt; verify the consumer stays blocked until the author confirms changed input. | Planned |
| Native tasks stay in the Prototype attempt. | Run children in two Prototype sessions. Reply to and cancel one child and check that the target receives both actions while the other child remains active and receives neither. Ask a child to read a foreign workspace and write to the saved draft. Verify that both operations fail and disclose no foreign data. | Planned |
| Apply changes only the reviewed draft. | Build a valid candidate and compare the saved draft before and after Apply. Repeat with a denial, changed draft, and Stop before commit. Verify that the prior draft remains and no downstream result is released. | Planned |
| Failed checks protect the saved draft. | Build a candidate with a region out of order. Verify that Main reports the failing check, blocks Apply and output release, and leaves the saved draft and Pack readiness unchanged. | Planned |
| Stop and Resume preserve isolation. | Stop one of two workers with an active child and pending decision. Verify the child stops, the sibling worker proceeds, and a late approval cannot write. Restart during unsettled cleanup; verify claims remain until reconciliation. Resume after settlement and verify a new session starts with the reviewed checkpoint and no replayed actions. | Planned |

## Rollout and compatibility

Enable the Prototype operation after its owner and adapter pass the
[Director lifecycle checks](./chat-and-agent-ui.md#director-multi-worker-acceptance)
and the checks above. Existing Projects and Packs keep their owners and file
formats. A Pack without a compatible consumer manifest keeps its existing
uses but cannot supply the kit for this workflow.

## Open questions and decisions

**Edition integration:** The current [Edition and Story models](./demo-authoring-pipeline.md#data-model)
have no Prototype version field. The later surface contract (PIPE-DM-4)
also defines a cue's surface as a Pack component, not a Prototype screen.
Before Edition integration, define how the Edition pins a Prototype version
and how its cues target that version's screens. Keep `PackComponentRef`
and the M1 file format unchanged for this workflow.

See the [architecture overview](../architecture/overview.md#specifications)
for related capabilities.
