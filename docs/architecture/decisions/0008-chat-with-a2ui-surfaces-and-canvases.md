# ADR 0008: Steer demos through chat with A2UI surfaces and canvases

**Status:** Accepted for the bounded M1b decision below, under the author's
instruction to proceed with implementation. The wider triage, job
monitoring, and future-canvas proposal remains Proposed. The bounded A2UI
profile, CHAT-57 question amendment, and Welcome setup form amendment are
Accepted, with implementation and validation Planned. The D1 detailed
contract below is accepted for its bounded C1 scope; the wider user-directed
chat revision remains Proposed. The chat specification retains the
implemented baseline's evidence separately from planned revision checks.

**Product-wide interaction amendment:** Accepted for the author's direction
in CHAT-69 through CHAT-73, including the shared, versioned state and
wait-for-Send choices recorded below. Detailed synchronization mechanisms
remain Proposed; implementation and acceptance remain Planned.

**Conversation ownership and Canvas routing:** Accepted on 2026-11-30.
Acceptance is Planned.

## Context

**Accepted Pack extension:** [ADR 0018](./0018-pack-authoring-in-shared-workspace.md)
extends the shared chat and canvas approach to standalone Pack authoring.
It does not change the accepted M1b foundation below.

Authors want to steer a demo in their own words, such as "zoom sucks in stage
mode", and have the agent act. The agent must also show more than text: a
choice between options with trade-offs, an approval for a billable action, a
before-and-after still, a gate table, or a render's progress. Some work needs
a persistent editor that both the agent and the author use, such as the
choreography timeline. Earlier hand-built work also showed that background
work that the author can't see goes idle unnoticed.

The approved roadmap now places M1b between M1 and M2. M1 already has local
structured editors and a description-only SDK draft flow. M1b needs a shared
chat/canvas host and consented story edits without weakening that existing
privacy boundary or requiring the full future agent platform.

Decision drivers:

- Safety: agent output must never run as code in the client.
- One source of truth: chat, editors, and canvases change the same story
  model ([ADR 0001](./0001-single-source-story-compiles-to-site-and-film.md)).
- Rich, interactive UI in the conversation, rendered in Demo Creator's own
  style.
- Persistent editors that the agent can drive and the author can edit.
- Visible background work.

## Options considered

1. **Text-only chat beside the structured editors.** The agent replies in
   Markdown and links to editors. This is simple and safe, but the agent can't
   show choices, approvals, previews, or progress inline, and every
   interaction becomes a typed reply.
2. **Agent-generated HTML or components in a sandboxed frame.** The agent
   writes markup and script for each response. This is the most expressive,
   but it runs agent-generated code, needs a strict sandbox, can't be validated
   against a schema, and looks inconsistent with the app.
3. **Adaptive Cards.** A mature, declarative card format with host-controlled
   rendering and broad Microsoft tooling. It fits approvals and forms, but is
   oriented to self-contained cards rather than incremental, streaming updates
   of a surface and its data model, and it doesn't define persistent editors.
4. **A2UI in the conversation, plus canvases for persistent editors.** A2UI is
   an open, declarative, streaming JSON protocol in which the client renders
   only components from a trusted catalog. Canvases, like the canvases in the
   GitHub Copilot app, are side-panel editors with declared input schemas and
   actions. This needs a custom component catalog, a function allowlist, and a
   canvas contract, and depends on a protocol that is still evolving.
5. **Bounded native cards and a canvas host for M1b.** Reuse the M1 editors,
   validators, project store and isolated SDK access. The app renders a closed
   set of typed cards and reviews a replacement story; no model-generated UI,
   general tools, plugins or A2UI protocol library is needed. This delivers the
   shared author/agent editing boundary without committing to option 4's wider
   protocol and orchestration choices.

## Decision

### Product-wide interaction amendment — Accepted

Extend the Chat/A2UI and Canvas interaction model to every Demo Creator
workflow. Use contextual A2UI in Chat and two-way-bound Canvas views of
app-owned task state instead of static workflow forms. The agent receives
permitted Canvas edits before its next action. Missing or ambiguous input
produces focused questions while confirmed answers and drafts remain
available. The canonical product contract is
[CHAT-69 through CHAT-73](../../specs/chat-and-agent-ui.md#product-wide-interaction-contract--accepted).

This amendment replaces the earlier standalone Welcome form placement and
Pack static-form fallback. It preserves typed operations, source/draft
revision guards, exact outbound disclosure, explicit Send, and host-held
permissions and approvals. A Canvas edit updates task state; protected
effects still require their existing explicit author decision and gates.
Reference bytes, credentials, other tasks, and conversation history follow
their existing privacy boundaries.

The [accepted shared-state and Send choices](#shared-task-state-and-send-policy--accepted)
below preserve CHAT-50's single-turn SDK owner and no-unsent-context
boundary. When that boundary prevents an active turn from
receiving a Canvas edit, pause dependent work and offer a fresh disclosed
request under CHAT-70. Do not select a longer-lived SDK session, new
schema, event transport, or persistence model through this amendment.
The [synchronization proposal](#task-state-synchronization--proposed) below
records the implementation choice for approval.

The app must replace static workflow forms across capabilities, propagate
edits in both directions, and stop stale agent actions without losing user
work. Detailed synchronization mechanisms remain open in the
[specification's decision list](../../specs/chat-and-agent-ui.md#open-questions-and-decisions).

### Copilot setup prerequisite — Accepted on 2026-11-16

The product owner selected **Require Copilot for setup**, recorded with the
decision ID in CHAT-73. Require current host-confirmed Copilot readiness
before setup starts or advances, including restored setup. Reject
host-authored A2UI as a disconnected setup path and show **Connect Copilot
to continue setup.**

Keep connection guidance and existing host readiness/retry actions reachable
before setup. Preserve local editing, saving, recovery, author browsing,
and deterministic checks under their existing contracts. The connection
prerequisite does not add model calls to local checks or packaging.
Reconnecting requires deliberate continuation with current state and
approval bindings, never automatic replay of requests or effects.

This supersedes the earlier offline manual-creation rule in CHAT-55.
The [setup specification](../../specs/setup-and-connections-wizard.md#copilot-setup-prerequisite--accepted)
applies the requirement to Settings/connections; the wider provider
architecture in ADR 0007 remains Proposed. Detailed synchronization design,
implementation, and acceptance remain separate work; acceptance is Planned.

### Shared task state and Send policy — Accepted

The product owner accepted these two choices:

- **One shared, versioned state**, decision
  `02f8f15a-8f64-4ef1-b781-89bb15098d1e`: Chat/A2UI and Canvas use the same
  versioned task state. Preserve conflicting values for author resolution.
  Send the current permitted state to the agent before its next action,
  through the capability's disclosed request boundary.
- **Wait for my Send (Recommended)**, decision
  `730e0249-b600-4d46-8961-0c8f1e3d58c0`: after a Canvas edit during a
  running request, preserve the edit, pause affected dependent work, and
  wait for the author's explicit Send. Do not automatically replan, resend,
  or restart generation because of the edit or conflict resolution.

[CHAT-70](../../specs/chat-and-agent-ui.md#product-wide-interaction-contract--accepted)
is the canonical product contract. Existing privacy, host approvals,
Copilot setup readiness, and local editing/checks retain their contracts.
Implementation and all related acceptance checks remain Planned.

These decisions accept shared state, conflict preservation, current permitted
agent input, and manual Send after a Canvas edit during a running request.
The command/snapshot combination, whole-task conflict rejection,
command-sequence/watermark algorithm, serialization, abort/cleanup,
transport, and persistence mechanisms in the following subsection remain
Proposed.

### Conversation ownership and Canvas routing — Accepted

Use one conversation owner per Project and one for Library, with subordinate
sessions for Project tasks and Library Packs. Project dependencies link to
Library builds and pinned versions without transferring ownership. Home
shows work from these owners and opens their chats; it has no chat owner.

Track conversation selection, Canvas selection, and message recipient
separately. Binding all three to a sidebar selection would replace the
Project Canvas during task inspection and could direct an author message to
the inspected task. Keeping them separate preserves the editing context
and requires an explicit recipient change for a task reply. The host still
checks the owner and task state revision for each request and edit.

This decision preserves the [shared-state and explicit Send policy](#shared-task-state-and-send-policy--accepted).
The [chat specification](../../specs/chat-and-agent-ui.md#conversation-ownership-and-canvas-routing--accepted)
defines navigation and routing. The [Pack specification](../../specs/product-packs.md#pack-ownership-and-project-dependencies--accepted)
defines the dependency and build handoff.

### Shared Chat control and activity — Proposed

[CHAT-74 through CHAT-76](../../specs/chat-and-agent-ui.md#shared-chat-and-workspace-agents--proposed)
extend [ADR 0018's shared Pack and project controls](./0018-pack-authoring-in-shared-workspace.md)
with workspace-owned agents and a common live activity stream. This proposal
keeps the accepted task-state, disclosure, and single-turn ownership rules above.

| Option | Benefit | Cost |
| --- | --- | --- |
| Share the renderer control and event contract; keep the existing request owners (proposed) | One activity and text experience without merging conversations or authority | Each request owner maps its events into the shared contract |
| Keep separate stream contracts and controls | Each path changes independently | Each path must implement and maintain the same progress, accessibility, and stale-event rules |
| Use one service and session for both agents | One dispatch path | Replaces existing lifecycle and approval boundaries and risks mixing task data |

#### Implementation plan

1. **Share the control.** In `src/renderer/index.ts`, use `renderChatPanel`,
   `renderChatHistory`, and `sendCurrentChatRequest` as the shared entry points.
   Derive the agent label and route from the same workspace branch already
   used for Send: Pack for Pack intake and workspaces, Demo for Home and
   projects. Render the name as plain text in the composer without storing
   a separate agent preference. Reuse `fluentPackChatActivity` in
   `src/renderer/fluent.ts` for both agents. Keep each path's draft and
   history store, card renderer, and Send/Stop handlers.
2. **Share the event contract.** Extend `ChatStreamEvent` and
   `ChatStreamPayload` in `src/shared/chat-stream.ts` on `chat:stream`.
   Include the agent, request ID, sequence, and typed task binding: Pack
   intake ID and revision or component/icon workspace binding; Demo Welcome
   context ID or project ID, project version, and edition set. Reuse the
   bounded intent, tool lifecycle, and progress payloads and reducer from
   `src/shared/pack-chat-activity.ts`. Use one sequence per request for
   start, reply text, activity, and a single terminal outcome. Map Pack
   `stopped` to the common `cancelled` event; keep **Stopped** in the UI.
   Migrate `onChatStream` and retire `onPackChatActivity` in
   `src/shared/ipc.ts` and `src/preload/index.ts` together with their callers.
   Validate the event shape before passing it to the renderer. Route events
   to the owning window through the existing main-process paths, including
   `src/main/app.ts`.
3. **Keep the producers and their authority.** Extend `ChatService.startStream`
   in `src/main/chat-service.ts` for Demo project turns, including reviewed
   page requests. Reuse `createPackChatActivityEmitter` in
   `src/main/pack-creator-workspace.ts` for Pack intake and workspace turns.
   Connect `registerWelcomeChatIpcHandlers` in `src/main/welcome-chat-ipc.ts`
   to the shared stream using its existing context and request IDs.
   In `src/main/copilot.ts`, generalize `onPackActivity` and reuse
   `onMessageDelta` and `StructuredMessageStream` in
   `src/main/structured-message-stream.ts` to project reply text rather than
   stream raw structured output. Keep raw tool arguments, results, hidden reasoning, and
   credentials out of activity events. Use trusted tool labels and bounded
   progress counts. Each producer retains its own validation, permissions,
   cancellation, persisted result, and author-action bindings. Stream events
   report work; they do not apply changes or authorize an effect.
4. **Fence the active turn.** Main derives the agent from the existing
   request path and owns the frozen task binding, request lifecycle, and
   event sequence. The renderer keeps transient text and
   activity for that turn. Bind the stream to the request ID for the current
   dispatch before consuming updates, using the existing request or
   request-start path. Reject mismatched bindings, including a task revision
   the owner has invalidated. Reject older or duplicate sequences and updates
   after the terminal event. Keep watching the active
   turn until completion or Stop and cleanup; retain partial text under the
   owning path's rules. Attach activity to the matching reply without
   duplicating streamed text in history. Existing owner invalidation and
   navigation guards still govern workspace exits and stale results.
   Navigation does not reassign the active turn to the destination.

Extend `test/chat-stream.test.ts`, `test/pack-chat-activity.test.ts`, and
`test/copilot-preload.test.ts` for the shared event contract. Extend
`test/renderer-chat-ui-contract.test.ts`, `test/welcome-chat-renderer.test.ts`,
and `test/pack-reference-flow.test.ts` for workspace routing, the agent
label, text, activity, and focus.
Use `test/chat-ipc.test.ts`, `test/welcome-chat-ipc.test.ts`, and
`test/pack-creator-workspace.test.ts` for request ownership, cancellation,
and protected action regressions. The [acceptance criteria](../../specs/chat-and-agent-ui.md#shared-chat-and-workspace-agents--all-checks-planned)
remain Planned.

### Task-state synchronization — Proposed

**Implementation recommendation:** Use typed local edit commands and
revisioned snapshots, with one main-owned ordering boundary per task. Send a bounded
snapshot of permitted current inputs in each fresh, disclosed model request.
Reject conflicting edits at the whole-task input revision. Invalidate and
stop an affected in-flight request after an edit; resume model work through
a fresh explicit Send. The two choices above are Accepted; these
implementation mechanisms still await approval.
CHAT-69 through CHAT-73 and the accepted single-turn ownership boundary
remain in force.

#### Context and existing boundaries

CHAT-70 needs shared current state, not a second conversation or editor
store. Chat/A2UI and Canvas must use the same domain operations. The
[Pack contract](../../specs/product-packs.md#unified-pack-authoring-experience-accepted)
applies this rule to scope, references, icons, generation, and review.
Reference collection and icon setup remain contextual A2UI data collection;
Create, Send, Save, and approval controls keep their host-owned roles.

The existing code supplies bounded patterns, not a product-wide sync layer:

| Source | Relevant boundary |
| --- | --- |
| [Copilot adapter](../../../src/main/copilot.ts), `DraftSession` and `generateWithSchema` | A request passes a prepared prompt and attachments to one structured send. The adapter exposes abort, not a revision-aware pause before each internal model planning step. `beforeSend` and `beforeDispatch` provide host dispatch checks. |
| [SDK Canvas adapter](../../../src/main/sdk-canvas-adapter.ts), `handleSelect`, `assertBinding`, and `invalidateOwner` | Current callbacks validate owner and source bindings, return bounded navigation results, and invalidate an epoch before pending navigation cleanup. A selection RPC does not deliver edited task content to the model. |
| [Pack types](../../../src/shared/pack-creator.ts), `packWorkspaceBindingSchemaV1` and `packCreatorCommandSchemaV1` | Typed commands already carry workspace, request, candidate revision/hash, and browser bindings. Snapshot, progress sequence, and task sequence are distinct values. |
| [Pack service](../../../src/main/pack-creator-service.ts), `updateBrief`, `generate`, and `isCurrent` | Snapshots are cloned for readers and late generation is revision-guarded. Brief edits currently reject an active request; accepting concurrent Canvas edits requires follow-up work. |
| [Pack workspace](../../../src/main/pack-creator-workspace.ts), `preparePackIntake`, `sendPackIntake`, and `runPackIntakeRequest` | Intake prepares request bytes, checks review/revision bindings, and rejects a response after a scope revision changes. This is capability-local state, not a shared synchronization contract. |
| [A2UI validator](../../../src/main/a2ui.ts), `validateA2UIBatch` | The host validates a bounded ordered surface lifecycle. Its message count/sequence is not a task-input revision or a model-awareness receipt. |

#### Alternatives and trade-offs

| Approach | Benefits | Costs and constraints |
| --- | --- | --- |
| Revisioned snapshots in both directions | Simple resynchronization and no edit replay. A base-revision comparison prevents a stale whole-state replacement. | Each edit submits a full replacement. Validation must distinguish editable data from host-owned state. Concurrent writers conflict even when they change different fields; large drafts increase local traffic. |
| Typed edit updates for views and agent context | Narrow validation and smaller payloads. Updates identify the changed field or operation. | The agent needs a known base plus every ordered update. Gaps, duplicates, restart, and retained history require replay or a checkpoint protocol. Live updates into an active request conflict with CHAT-50; a fresh turn still needs a complete disclosed base. |
| **Typed local commands plus revisioned read/request snapshots — recommended** | Reuses existing typed IPC and domain services. Local views recover from one current snapshot; each model request is self-contained and auditable. | Requires small capability adapters and stale-binding checks at each host dispatch/commit. Whole-task conflicts require correction or resubmission. An edit during generation costs cancellation and another deliberate Send; repeated snapshots consume request space. |

Use the third approach without an event store, CRDT, or general patch bus.
Those mechanisms add history, merge, and recovery work that the current
single-author task contract does not need. Keep typed edit updates as a
future optimization when a capability's measured request size warrants an
approved base/update disclosure contract.

#### Task ownership and local ordering

Main owns each task's current input state and orders its mutations. Reuse
the capability's store, owner, and typed operations; do not copy project
source or Pack candidates into a second generic authority. Bind Chat/A2UI
and Canvas projections to that task. Keep task drafts, saved source,
pending proposals, and accepted output separate.

Use the following proposed app binding concepts; these are not new SDK
fields or callable APIs:

| Binding | Purpose |
| --- | --- |
| Task ID and domain scope | Identify the task and its project/edition, Pack workspace, or setup target. Preserve existing domain identities. |
| Host owner and owner epoch | Identify the current task lifecycle. New task ownership or restart invalidates old callbacks, even when a restored revision has the same number. SDK owner epochs, session IDs, and panel IDs remain separate. |
| Task-input revision | A monotonic revision for accepted input changes. Progress, transcript display, focus, and selection do not advance it. Map existing source/draft revisions explicitly rather than treating every workspace snapshot update as an input edit. |
| View-snapshot sequence | Order every published task projection, including progress and surface changes at the same input revision. This sequence advances independently of the input revision. |
| Host-issued command sequence and expected input revision | The owner epoch and sequence identify a local edit. A rejection watermark and bounded live slots govern retries; the expected revision guards new execution. Main assigns trusted provenance from IPC or the SDK callback, not a claimed origin in model data. |
| Source/candidate versions and hashes | Retain each capability's existing save, review, evidence, and acceptance bindings alongside the task revision. |
| Request ID and disclosed-input digest | Bind one SDK owner and its immutable outbound bytes to the task, epoch, input revision, selected model, and permitted evidence. |

Before executing a new input mutation, validate the trusted sender, schema,
target, owner, and expected revision. Serialize validation/commit with other
mutations for that task; recheck bindings after asynchronous work. Commit one accepted
change and advance the input revision once. Publish the resulting validated
snapshot to both views. Model results enter as proposals or the capability's
already-authorized result transition, never as user-approved edits.

Accept edits while model work is running. On edit admission, block dependent
dispatch before asynchronous validation and invalidate the affected request
binding. Keep invalid text and unresolved values visible for correction;
an invalid edit must not leave the agent eligible against an older value.
Before a new action, flush pending editor changes and require a host
acknowledgement of the current valid revision. Local buffers awaiting that
acknowledgement are visibly pending, not another authoritative state.

For two writers at revision R, accept the first valid command as R+1.
Reject the second with the current snapshot and retain its attempted value
beside the conflict. Do not silently overwrite or merge it, including a
change to a different field. The author resolves or resubmits the edit
against R+1. This coarse rule trades extra conflict prompts for a small,
deterministic first implementation.

Main issues a monotonic command sequence within each host-owner epoch.
Before execution, atomically reserve the sequence and bind it to the trusted
sender and a digest of the task, target, expected revision, and payload.
Never reuse or wrap sequence values within an epoch. Keep the highest issued
sequence, a **rejection watermark** covering retired sequences, and a
host-bounded window of issued but unretired slots.

Validate sender and owner first. Reject sequences at or below the watermark
and sequences that the host has not issued, before revision checks or mutation.
For a live slot, reject a different bound input. An identical retry joins
the running operation or returns its retained outcome without execution.
After a newer revision, also return the current snapshot. Check the expected
input revision when executing a reserved command for the first time.

Advance the watermark atomically before evicting a contiguous prefix of
terminal slots. A reservation abandoned before execution becomes terminal;
a running operation retains its slot until its outcome is resolved.
Never evict a slot above an unresolved gap. When the window is full, pause
issuance and preserve pending edits until slots retire. Thus every retired
sequence stays rejected for every payload after its outcome is evicted,
without keeping an unbounded set of old IDs. Reconcile an expired retry
against the current snapshot rather than replaying the edit. A restart
uses a fresh owner epoch and rejects all commands from the previous epoch.
This deduplication applies to local edits, not replay of Sends, approvals,
creation, or external effects.

#### A2UI ordering and view recovery

Bind a live A2UI surface and each action to the task, host epoch, request,
input revision, surface ID, and validated surface version. Process the
bounded A2UI batch in wire order, validate its lifecycle, and publish its
projection together with the corresponding accepted task state. Assign
surface versions in the host; keep them separate from task revisions.
Agent suggestions stay proposals or questions until the author confirms them.
After a local edit, refresh editable field bindings from the current host
state so typing and Canvas editing continue. This local projection update
starts no model turn and does not reactivate an old agent action or approval.

An action names its displayed surface version and expected task revision.
Reject a duplicate, superseded, deleted, foreign-owner, or stale action
before a domain mutation or effect. A valid action still needs its existing
host permission and approval. A2UI data-model updates affect permitted
bindings through typed operations; they cannot set arbitrary state paths,
approval flags, or credentials.

Views validate the owner epoch and apply increasing view-snapshot sequences,
including updates at the same input revision. Keep input revision and
progress/surface sequence separate. On a missed update, inconsistent surface
sequence, or reconnect, disable affected actions and fetch the current host
snapshot. Rebuild the validated local projection rather than replaying model
output or asking the model to repair the view. Preserve unsent text, pending
edits, focus, and selection.

#### Model awareness, dispatch, and in-flight work

Model eligibility belongs to one disclosed request binding, not to the
Canvas connection. Main records the exact permitted projection handed to
that owner's sole structured send. Correlate subsequent model results and
host tool calls with that request and revision. A repaint, transcript save,
surface acknowledgement, or Canvas RPC result cannot mark a newer revision
as received by the agent.

1. Flush editor updates and resolve invalid or conflicting inputs. Build
   the capability's bounded request projection from the current revision.
   Show its exact outbound inputs through the existing disclosure. Local
   preparation starts no model request.
2. At explicit Send, or the capability's existing disclosed Create/answer
   action, check readiness, current revision, source versions, model,
   selected evidence bytes, and approval bindings again. If preparation
   became stale, retain the input and prepare fresh disclosure instead of
   sending the old request.
3. Create a fresh single-turn owner under CHAT-50. Bind dispatch to the
   immutable bytes and current input revision. Pending or failed dispatch
   leaves model awareness pending; an SDK Canvas acknowledgement cannot
   substitute for request submission.
4. Before each host-dispatched model stage, tool operation, change commit,
   or external effect, check the binding and absence of pending edits.
   Repeat the check after asynchronous work and immediately before commit.
   During a turn, tool results use that request's permitted inputs and
   bounded acknowledgements, never fresh unsent Canvas state.
5. An admitted input edit makes the old request ineligible. Invalidate its
   app binding before requesting abort, stop further dependent dispatch,
   and reject late deltas, A2UI actions, proposals, and results from that
   binding. Local editing and unrelated local operations remain available.
6. Preserve the edit and show the paused task with a fresh disclosed Send.
   Retire the old owner and resolve outstanding effects before replacement.
   The new owner receives the current permitted snapshot and replans from
   it. Never send another model turn to the retired or retained old owner.

The adapter cannot suspend private model planning between internal steps.
An edit therefore invalidates the whole affected turn and requests
asynchronous SDK abort. Host dispatch and commit guards prevent remaining
remote computation from taking further app actions or overwriting newer
work. Do not describe a running edited turn as synchronized. This proposal
preserves CHAT-70 through invalidation and a fresh request, not hidden context
injection or a longer-lived session.

#### Disclosure, approvals, and recovery

The local task snapshot and the outbound model projection are different.
Each capability selects its approved fields and size limits. Retain the
exact request boundary for project/edition Chat, Pack intake/refinement,
and M1's separate description-only generation. Do not serialize the whole
task record, all conversations, other tasks, raw references, Activity, or
credentials as a global context payload. Oversized permitted input pauses
the request for a focused scope choice; do not silently truncate it.

Some current envelopes, including the saved-story project request, cannot
represent every unsaved Canvas edit. Hold model work that depends on an
unrepresentable edit. Its capability specification and versioned request
schema need an explicit context amendment before that edit can be sent.
Do not silently save, expose a live-state tool, or broaden an envelope to
bypass that decision. This is a capability integration prerequisite, not a
reason to restore static forms or discard the product-wide contract.

Host approvals stay separate from task inputs. Recheck the existing target,
source/evidence hash, scope, and authority before a protected effect; changed
bound inputs invalidate the affected approval. A local edit retry, snapshot
refresh, reconnection, or model suggestion grants no approval. Credentials
and platform sign-in/file-picker results retain CHAT-72's host boundaries.
CHAT-73 still blocks setup without connected Copilot and keeps connection
guidance reachable. Existing local editing, saving, recovery, deterministic
checks, and icon packaging keep their current gates and need no added Send.

Track local application, durable save, model submission, and result
validation separately. An edit acknowledgement does not claim a save or a
model update. On an uncertain local edit result, read the current snapshot
and resolve the same command ID; preserve the author's value during
recovery. Persist recoverable drafts through the capability's save/recovery
contract, with source-first ordering where source and metadata are separate.
Restore saved state with a fresh owner epoch and inactive historical
controls. Do not resume an interrupted model request or replay an approval.

On failed model submission or an uncertain response, preserve the current
draft and require deliberate retry with current disclosure. On failed abort
or cleanup, keep the old binding invalid and dependent work blocked; expose
the existing cleanup/recovery action. A previously dispatched external
effect follows its receipt/reconciliation contract before dependent work
resumes. Preserve a completed receipt as historical evidence, not as success
for a newer revision. Reconnection alone starts neither a Send nor an effect.

#### Consequences and approval work

The recommendation needs narrow capability adapters, a main-owned mutation
order, request/result revision guards, and view resynchronization. It avoids
an edit replay protocol and leaves existing domain stores authoritative.
Its visible costs are coarse conflict resolution and a fresh Send when an
edit invalidates generation. The Pack-specific implementation can continue
using existing bounded patterns; it must not introduce shared infrastructure
or treat these proposed mechanisms as accepted.

The following architecture checks remain **Planned**. Implementation,
release, and deployment are separate from approval of this proposal.

| Criterion | How to verify | State |
| --- | --- | --- |
| Chat/A2UI and Canvas share one versioned task state and preserve conflicts for resolution. | Exercise both edit paths, retained pending/invalid edits, duplicate commands, and concurrent writes at the same revision. | Planned |
| A Canvas edit during a running request waits for the author's Send. | Edit and resolve conflicts while a request is running; assert dependent work stays paused without automatic replanning, resending, or generation restart. Explicit Send uses current permitted state after preflight and disclosure. | Planned |
| Retired command IDs remain rejected after outcome eviction. | Complete a command, retire its slot, and evict its outcome. Retry its ID with the original payload, then a different payload and the current expected revision; reject both before mutation. A fresh host-issued ID at that revision succeeds. Also exercise live-slot payload conflicts, unresolved gaps, and a full window. | Planned |
| Surface order and actions remain bound to current state. | Deliver stale/deleted surfaces, duplicate actions, missed updates, progress at an unchanged input revision, and wrong-owner snapshots. | Planned |
| An edit blocks stale model/tool/change actions and late results. | Race edits against preparation, SDK dispatch, each host tool boundary, cancellation, and result commit. | Planned |
| A fresh request carries current permitted state without active-turn injection. | Inspect exact submitted bytes and owner bindings across edit, abort, fresh Send, and an unsupported capability envelope. | Planned |
| Recovery preserves work and never replays authority. | Interrupt IPC, save, model submission, cleanup, and reconnect; reconcile an already-dispatched effect. | Planned |
| Setup, local operations, privacy, and approvals retain their contracts. | Exercise disconnection, local checks/packaging, changed approval inputs, and excluded outbound data. | Planned |

### Accepted M1b foundation

Choose option 5 for M1b. The bounded implementation contract is
[CHAT-32 through CHAT-39](../../specs/chat-and-agent-ui.md#m1b-foundation-and-later-capabilities).
Use persistent instances of the existing M1 editors alongside chat and a
closed set of app-owned consent, suggestion, choice and deep-link cards.
Treat model output as untrusted story data, never code, UI or tool calls.

Preserve ADR 0010's description-only M1 **Generate draft** flow. Add a separate
chat request containing only the author's exact consented message and the
selected saved edition story, with fixed app instructions and response schema.
Review the exact outbound content before each SDK send. Conversation history,
canvas state, references, other project data and discovered runtime context
are not implicit model inputs. Reuse stored user sign-in, the live selected
model and fresh isolated tool-free SDK sessions; add no alternative provider.
This is a scoped extension for chat, not a relaxation of M1 generation.

The app constructs one reviewed edition-story replacement at a validated
project revision, saves it through the existing atomic project store, and
offers one guarded in-memory undo. Author approval to send model input is
separate from approval to apply a candidate. There are no external action
bindings or automatic service operations.

Keep the M1 `demo.yaml` schema unchanged. Save local conversation/canvas
metadata separately under app-owned user data, outside SDK context. Commit
source before metadata; a metadata failure must not roll back or replay a
successful project commit. Restored controls are inactive and YAML remains
the authority. Detailed ordering and recovery are defined in the specification.

### User-directed chat revision — Proposed

**Accepted CHAT-57 amendment:** For Project and Pack question-only results,
use a bounded A2UI question
surface in chat or Canvas, without a Story or Pack candidate. An explicit
host-bound answer control starts a fresh, disclosed model request. It cannot
apply or accept changes and does not add another Send approval. The
[CHAT-57 contract](../../specs/chat-and-agent-ui.md#three-panel-workspace-and-canvases)
defines stale bindings, response validation, and safe diagnostics.

**Accepted Welcome setup amendment:** When the author asks Welcome Chat to
create a project, the model returns an A2UI project setup form. The app
validates the form before display and renders it in the existing Fluent-based
A2UI surface. Extend the app-owned catalog and renderer with bounded
`TextField` components for the project name and description, their local data
bindings, and an app-bound submit action for this form only. The fields remain
editable; missing values stay empty. The author explicitly submits the form
and chooses a parent folder before the app creates project files. Main
validates the values and current Welcome context and preserves the existing
creation, ownership, and recovery guards. Model output, A2UI messages, and
data bindings grant no project, filesystem, or SDK tool authority. Submitting
the form sends no model request. The
[CHAT-55 contract](../../specs/chat-and-agent-ui.md#welcome-setup-contract--proposed)
defines the details. This accepts the form approach only; implementation and
validation remain Planned.

The author now requests one-step Send, Enter to send, Ctrl+Enter for a
newline, editor-local structured diffs, a Copilot-style composer, local voice
input, and Fluent UI 2 throughout the app. This amendment proposes replacing
the accepted baseline's preview-confirm send step and native-card-only limit,
not rewriting its historical decision or claiming the revision is delivered.
Keep the exact no-resource `{message, story}` prompt, optional full request
inspection, the baseline's isolated SDK sessions, explicit editor
Apply/Discard, version checks, guarded Undo, and source-first persistence. Any
longer-lived canvas-owning session must preserve the disclosed request
boundary described below.

Use the app-owned renderer for a bounded, pinned A2UI 1.0 profile and
`demo-creator.chat.v1` catalog. The upstream labels 1.0 a **Release
Candidate** at commit
[`d42d7bc19a54ac704480266a935b5e8738c1be7c`](https://github.com/google/A2UI/tree/d42d7bc19a54ac704480266a935b5e8738c1be7c/specification/v1_0).
The vendored schemas, catalog, and fixtures have a
[source manifest](../../../src/shared/a2ui/upstream/v1_0/manifest.json) with
SHA-256 digests. Tests validate the app catalog against the upstream
catalog-definition schema and the official contact-form fixture against the
upstream message schema. Do not fetch schemas or catalogs at runtime.

The app accepts `createSurface`, `updateComponents`, `updateDataModel`, and
`deleteSurface` messages for one bounded surface. It rejects other A2UI
message types, executable code, and remote actions. The initial Story-candidate
profile rejects data bindings and maps only Text, Row, Column, and Button
components to Fluent UI 2. Main binds each candidate surface to the current
request, candidate, project, and saved revision. It authorizes only the
user-activated `reviewStory` and `openCurrentEditor` navigation actions from
their live Button bindings. The CHAT-57 answer and Welcome setup actions above
are separate, scoped author actions. A2UI messages alone cannot authorize
Apply, Undo, sending, recording, filesystem writes, or external effects.
Model-generated declarative messages are data, never code. Native cards alone
do not satisfy this amendment. The concrete message lifecycle, catalog,
actions, and failure rules are in
[CHAT-40 through CHAT-46 and Contracts and boundaries](../../specs/chat-and-agent-ui.md#proposed-chat-revision).

For app-wide Fluent UI 2, propose migrating the existing vanilla TypeScript
renderer to the official Fluent UI React v9 component family and Fluent
System Icons. Retain the typed main/preload APIs and source/save semantics.
CSS imitation alone is not sufficient. Exact package pins are in
`package.json`; Electron packaging and accessibility still require
implementation validation. This updates the presentation approach without
expanding resource/navigation functionality.

The author also requests a three-panel workspace: Projects, a tabbed middle
canvas workspace, and Chat. Each panel must collapse, reopen, and resize
without losing work. The middle host uses the editor and Changes canvas now;
Activity is proposed for real run events. Preview and Renders can use the same
host when their capabilities exist. This does not authorize preview/render
engines or inactive placeholder tabs. Changes must show real Demo Creator
diffs and reuse the existing guarded Apply, Discard, and Undo boundaries. It
does not add Git staging, commit, or revert.

The author supplied a further Copilot-app reference and clarified that Chat
must not display an agent name or agent-name chip. Use the Copilot product
icon instead of a generic Fluent bot only on Copilot-specific surfaces; keep
GitHub icons unchanged on GitHub-specific surfaces. Propose flat assistant
prose, pale right-aligned user bubbles, compact collapsed summaries backed by
real events, context chips above one broad rounded composer, and a compact
bottom toolbar. Keep accessible role/status names without inventing agent
identity or activity. The green readiness or yellow issue badge slightly
overlaps the lower-right of the Copilot logo. The detailed visual behavior
and Planned checks are in
[CHAT-36/43](../../specs/chat-and-agent-ui.md#unified-composer).

### Edition ownership and cross-edition changes — Proposed

The author requires Project → Edition → edition-owned canvases. Project
details and References remain project navigation; they are not peer tabs of
an edition's canvases. A chat update may target multiple editions, including
an edition whose canvas is inactive. The local host can route those targets
without implementing the future SDK-owned session bridge.

**D1 detailed contract: accepted for the bounded C1 implementation scope.**
This acceptance covers the request, result, batch Apply/Undo, mention
binding, and dirty/stale rules below. The wider chat revision and this ADR's
other Proposed designs remain Proposed; implementation acceptance checks
remain Planned. Preserve the existing exact single-edition
`{message, story}` model input when no References are selected. A one-target
request with selected, supported References uses the batch shape below with
one edition entry; it does not require an unrelated target. A resource-free
batch requires at least two targets. For two or more explicit edition targets,
or one target with selected References, the model input is:

```json
{
  "message": "the author's message with readable mention labels",
  "editions": [
    { "editionId": "stable-edition-id", "story": {} }
  ],
  "references": [
    { "referenceId": "stable-reference-id", "representation": {} }
  ]
}
```

Each story value stands for a complete validated saved Story, not an empty
object. A Reference uses the strict `text`, `url`, or `attachment`
representation union defined in CHAT-54; binary bytes travel only as the
matching validated SDK attachment. Omit `references` unless the author
selected them and each has a bounded, verified representation. Do not send
project paths. Stable IDs, source version, model, instruction/schema version,
target/reference IDs, content digests, and request ID bind the prepared
request in main-process state; they are not ambient model context. Resolve
ambiguous targets before preparation. Require a clean, saved project and one
deliberate Send for each immutable prepared request. A changed bound value
requires fresh disclosure and Send.

For the author's requested visible batch reply and streaming, amend only the
strict response envelope below. The bounded presentation rules are in
[CHAT-40/54](../../specs/chat-and-agent-ui.md#one-step-send-and-keyboard);
implementation and acceptance checks remain Planned.

```json
{
  "message": "the assistant's reply",
  "editions": [
    { "editionId": "stable-edition-id", "story": {} }
  ]
}
```

`message` is Markdown limited to 16,000 characters and follows CHAT-40's
bounded streaming rules. The top level contains only `message` and `editions`.
Each edition entry contains only its stable ID and one valid generated Story.
The result must contain each requested edition ID exactly once. Reject unknown,
duplicate, missing, or deleted IDs and the entire result if any Story fails
validation. The app builds
one candidate batch and per-edition diffs; Apply under the accepted
[PERM-9](../../specs/scoped-permissions.md#intended-behavior-and-requirements)
grant rule constructs the
complete next project from the saved source, changes only the target stories,
sets their review state to `draft`, and calls `ProjectStore.save` once with
the expected saved version. This uses the current single-file atomic save,
not a loop of edition writes. A failed save changes no saved project data.
Discard removes only the candidate.

The accepted PERM-9 amendment requires explicit acceptance of the complete
batch in normal mode, even with a remembered grant. Only future, explicitly
enabled Autopilot may apply automatically. The current implementation remains
the earlier baseline until the amendment is delivered.

Keep one in-memory, single-use Undo containing the prior Story and review
state for every target, project identity, and the exact committed version.
Undo requires that version and clean buffers, then restores all targets in
one validated `ProjectStore.save`. A later write, external edit, reload,
close, project switch, or successful Undo invalidates it. A failed Undo leaves
the source unchanged. The full request disclosure, target resolution,
dirty/stale rules, reference representation, and acceptance cases are in the
[CHAT-54 contract](../../specs/chat-and-agent-ui.md#cross-edition-chat-and-canvas-scope-proposed).
The schema and API are approved contracts, not callable interfaces. C3
implementation and acceptance remain Planned. This scoped acceptance does
not approve the wider chat revision or the other Proposed designs in this ADR.

Use the [authoritative completion plan](../../specs/milestone-roadmap.md#m1m1b-completion-plan)
for C2/C3 dependencies and acceptance. Its F1–F4 track keeps dynamic
session-owned canvases, real agent activity, bundled default-enabled skills,
marketplace, and the [Chief Director across active projects](../../specs/chat-and-agent-ui.md#chief-director-across-active-projects-proposed-next-authoring-milestone) as
specification-only follow-on proposals. Their earlier
M1b placement is retained, not silently moved into M2. No current
tool-free/disconnected adapter is represented as an owning-session bridge.

### Dynamic canvas and session integration — Proposed

**F1 design gate — bounded GO (technical decision, 2026-11-05).** Select one
fresh, single-turn SDK owner for each explicit chat Send. Keep that owner
after its response for canvas RPC actions and recovery only; never send it
another model turn. This resolves the isolated-request versus canvas-owner
boundary without changing the no-history disclosure. F1's capability remains
Proposed, and implementation/acceptance remain Planned. This decision does
not accept the wider ADR, M1/M1b, skills, marketplace, or another follow-on.
It is not the separate WebView2 reference browser or resource metadata
preview work.

The current isolated adapter disconnects after each response, registers no
canvases, and disables canvas tools. Existing A2UI navigation opens a local
editor. Neither is an SDK owning-session bridge. The installed SDK 1.0.28
(package metadata: CLI 1.0.105) does provide `createCanvas` declarations and
handlers, `SessionConfigBase.canvases`, `requestCanvasRenderer`, and a stable
`canvasProvider`. Its RPC member is singular `session.rpc.canvas`, with
`list`, `listOpen`, `open`, `close`, and `action.invoke`; there is no public
`session.rpc.canvases` member.

The bounded alternatives are:

1. **Keep the disconnected adapter.** Preserves request isolation, but cannot
   satisfy a real owning-session action round trip.
2. **Use one conversational session across Sends.** Simplifies ownership,
   but `resumeSession` retains history and `MessageOptions` has no history-free
   switch. Disabling the cross-session store does not clear session history.
   `history.clearContext` requires an active tool handler, not a Send reset.
   Reject this option for F1; it would need a new product/disclosure decision.
3. **Retain a single-turn owner, then replace it on the next explicit Send.**
   Choose this bounded approach. It costs explicit panel rebinding and owner
   cleanup, but preserves the disclosed request without a new history policy.

Main registers `onEvent` before creating the session and makes one structured
send for the immutable disclosed request. Native canvas exchanges stay within
that turn; no tool result may add unsent project/canvas/Activity content.
After the candidate is resolved and a later Send passes preflight, main
retires the old owner before creating the replacement. Stop, timeout,
failure, project switch, and close also retire an owner. Invalidate the app
epoch before abort/disconnect/cleanup; reject late work even if cleanup fails.
Mounted panel identity, buffers, selection, and scroll survive retirement.
Rebind eligible panels explicitly to the new owner/epoch; do not transfer
requests, actions, approvals, candidates, or history. M1 Generate draft
retains its separate description-only isolated path.

Main keeps SDK session, app request, provider, canvas type, panel instance,
and project/edition/item IDs distinct. The binding also carries saved source
version, local draft revision, owner epoch, and lifecycle state. Trusted IPC
and SDK callbacks use the same validated typed operations. Main assigns
provenance; model input cannot claim user authority. Reverse callbacks carry
no caller/tool-call identity or `AbortSignal`, so a callback alone cannot be
labelled as a user gesture or approve a write. Validate input, authority,
owner/scope, versions, and epoch before and after asynchronous work. Bind
handlers to their registration epoch. The SDK routes handlers but does not
enforce these app rules.

Register only delivered native types/actions, starting with existing editor
open/focus/select and real-event Activity navigation. No generic registry,
new review panel, arbitrary edits, or new orchestration runtime is needed.
Apply, Discard, and Undo keep their existing guarded trusted paths. A local
user canvas action calls the owner's `action.invoke`, never a model Send.
Validate its raw JSON result, not a `{result}` wrapper. Local editing remains
usable without an SDK connection.

Activity is a safe projection of real SDK `onEvent` facts plus separately
labelled app facts. SDK event identity/type/time, bound owner, and optional
agent/message/tool correlation are distinct from preparation, candidate,
awaiting-review, and successful-save facts. App stream start/completion is
not an SDK run event. SDK `parentId` is chronological, not an agent-parent
edge. Missing facts stay Unknown/incomplete; a retained owner does not mean
generation is running. Show no raw reasoning, tool payloads, or sensitive
diagnostics. Chat, Activity, and project indicators use the same bound run.

Resume is canvas-only for a completed, still-eligible owner, with
`continuePendingWork: false`, re-registered declarations/provider, and
validated reconciliation of `openCanvases` with live instances. Retire
interrupted/uncertain requests. Deny resumed permission/external tool
requests; do not replay a request, action, mutation, approval, or model turn.
Preserve local work on failure; never persist a
transient URL. Unsupported `CanvasOpenedData.reopen`,
`OpenCanvasInstance.availability`, and a `rehydrate` reason remain excluded.
Private host renderer/iframe behavior is not established.

The first implementation slice is real `onEvent` for existing Sends, the
one-turn owner lifecycle, and one editor action round trip. Before enabling
model-visible canvas tools, prove the exact canvas-only allowlist against a
native-runtime fixture. Exclusions override allowlists, so the current
blanket tool exclusions cannot be reused unchanged. Before enabling cold
resume, prove same-instance recovery and no replay against the native
runtime. The retained synthetic evidence linked from CHAT-50 establishes
handler dispatch, malformed-input reachability, raw results, handler removal
on disconnect, and no SDK Send on local actions only. It does not establish
native filtering or cold resume. No additional author choice is needed for
this bounded design; these remaining checks are technical prerequisites.

Detailed bindings, lifecycle rules, source evidence, and Planned tests are
canonical in
[CHAT-50](../../specs/chat-and-agent-ui.md#canvas-and-owning-session-integration-proposed)
and [CHAT-24–26](../../specs/chat-and-agent-ui.md#agent-and-session-visibility).
The local installed declarations and routing source were reviewed; no live
SDK session or model call was made for this decision. Public
[`canvas.ts`](https://github.com/github/copilot-sdk/blob/c072001600018fe166910cfcb6eb42e769b9209d/nodejs/src/canvas.ts#L19-L138)
and
[`session-events.ts`](https://github.com/github/copilot-sdk/blob/c072001600018fe166910cfcb6eb42e769b9209d/nodejs/src/generated/session-events.ts#L17414-L17471)
at commit `c072001600018fe166910cfcb6eb42e769b9209d` are separate
references, not proof they match the installed package.
These SDK capabilities are not implemented as a Demo Creator session bridge.

### Skills and marketplace — Proposed

The author requires four first-party skills to be bundled and enabled by
default: `impeccable`, `simple-technical-english`, a new skill based on the
official [Microsoft Writing Style Guide](https://learn.microsoft.com/en-us/style-guide/welcome/),
and `humanize`. Default-enabled means available to the owning session when
relevant; it does not force each skill to rewrite every output. Report
activation and failure in Activity. Verify source, version, and license
before distribution. The Microsoft skill does not yet exist. On 2026-11-05,
the author accepted `blader/humanizer` 3.1.0 at commit
[`0ef9fe5bc3572734fd3ae6c448fe00a30cd5dcf0`](https://github.com/blader/humanizer/commit/0ef9fe5bc3572734fd3ae6c448fe00a30cd5dcf0)
as the exact source for the proposed `humanize` capability. **Accepted applies
only to this source choice**, not distribution permission or implementation.
F2 remains Proposed, and its acceptance criteria remain Planned.

Lead owns the canonical
[F2 source/license contract](../../specs/chat-and-agent-ui.md#f2-source-and-distribution-record);
Integrations owns eventual runtime implementation after F1 and the applicable
distribution checks. Retain Impeccable's Apache-2.0 and applicable MIT notices.
STE's MIT grant excludes ASD-derived rules; the minimum planned variant omits
them and repairs references, but that variant is not built. The Microsoft
skill must use small original instructions and authoritative links; adapted
text from the verified CC BY 4.0 archive needs attribution and change notices,
and its license does not establish terms for every current live page.
Humanizer's MIT declaration covers original contributions, not all underlying
content rights. The source record establishes a conditional MIT-original plus
CC BY-SA 4.0 route for covered Wikipedia material, with concrete overlap
locations and observed Wikipedia revisions; it does not establish
passage-level clearance. Retain applicable copyright, permission, attribution,
source/history, license, and change notices; covered adaptations require
applicable share-alike terms without conflicting downstream restrictions.
Immutable pins help provenance but are not automatic legal conditions, and
GFDL is not a universal fallback. Lead still owns the
retained-passage/source-history/notice schedule, including quoted examples and additional terms,
for coordinator review before any later rights update. The author must approve
the bounded distribution plan before packaging; the accepted source choice
does not supply that approval. These are packaging blockers, separate from
F1 runtime readiness, not a reason to reopen the accepted source choice.
No private installed-copy equivalence or complete bundle clearance is claimed.

Preserve facts, warnings, safety qualifiers, identifiers, code, paths, and
numbers. Skill instructions cannot override truth, safety, user instructions,
or applicable Simple Technical English or Microsoft writing guidance. Do not
claim ASD-STE certification.

The author also requests a skills marketplace with browse/search/details,
source and license disclosure, explicit approval to install, and enable,
disable, update, and remove controls. Installing a skill does not execute it
or grant permissions. Treat its contents as untrusted data. No provider,
catalog protocol, account, purchase model, or remote-content trust is chosen.
GitHub's documented
[Copilot app customization guidance](https://docs.github.com/en/copilot/how-tos/github-copilot-app/customize-github-copilot-app)
is a reference pattern, not a compatibility claim. These skills and
marketplace depend on real session and Activity contracts; they are
specification and milestone scope only, not an implementation authorization
in this revision.

Lead's canonical
[F3 source options and fixture proposal](../../specs/chat-and-agent-ui.md#f3-source-options-and-fixture-catalog--proposed)
records two public choices reviewed on 2026-11-05:

- **A — recommendation only:** `anthropics/skills`, catalog version 1.0.0 at
  commit `ca45fc496a3436251f191354091d557da31c15b5`, limited to a reviewed
  skill-path allowlist, not whole plugins. The pinned `skill-creator` license
  contains Apache-2.0 terms; per-file rights and blanket catalog redistribution
  rights remain unresolved. Document skills are source-available, not open source.
- **B:** skills.sh directory discovery; the documented Vercel `skills` library
  is version 1.7.6 at commit `d3701c11b1101251af14c9d148f026e1a47ebe17`,
  under MIT. That license does not cover listed skills. A stable directory-search
  interface and directory redistribution terms are not established by the
  reviewed documentation. Library installation/removal telemetry defaults on;
  no telemetry or library use is approved.

**Neither source is selected or Accepted.** The author must choose the initial
real source and resolve its rights/trust/account boundary before integration
approval. The Agent Skills file format does not establish marketplace or
Copilot interoperability. Recommend A's smaller review boundary without
approving its content or granting account, purchase, download, or runtime access.

The proposed first check uses a small original Demo Creator-owned local fixture
manifest, not an external catalog adapter. The linked specification defines its
required fields and Planned acceptance checks. Content digests identify bytes,
not publisher authenticity, copyright, or distribution rights. Require informed
item/revision/digest/scope-bound installation approval; installation starts
disabled and never executes content or grants tools. Enable is separate from
invocation and remains subject to F2's owning-session contract. Updates require
renewed approval and verification before replacement, preserve the prior
installation on verification failure, and start disabled after replacement.
Disable the named item before explicit scoped removal; report failed removal
as a retained disabled installation. Untrusted catalog/skill content cannot
authorize tools or bypass validation. F3 remains Proposed, acceptance Planned,
and implementation blocked on F2 and separate approval. Lead owns the canonical
follow-up; Integrations owns eventual implementation.

Local dictation has a separate process-boundary decision in
[ADR 0012](./0012-local-composer-dictation.md). It inserts editable text only;
it never sends a transcript automatically.

### Wider proposal — Proposed

The wider direction is option 4. The bounded A2UI profile is now accepted,
but the wider direction was not accepted by the M1b
decision. Chat is the primary way to steer. Microsoft-Decision-1
triages each message, LLM agents act through the story model's typed edit
operations, and each change is a diff with undo. In the conversation, the
agent uses A2UI with a Demo Creator catalog of standard and custom components,
validated against schemas and bound only to an allowlist of typed functions;
unknown components fall back to text. Rich, persistent work happens in
canvases that declare input schemas and actions and that the author can edit
directly. A2UI cards can open canvases. Every mutating action needs an
approved ApprovalCard, and every long-running job is visible with stall
reports. Details are in the
[chat and agent UI specification](../../specs/chat-and-agent-ui.md).

## Consequences

- M1b can be implemented without settling an A2UI wire version, adding an
  agent/tool platform, or changing the M1 generation contract.
- The implemented baseline uses separate outbound confirmation and candidate
  review. The proposed revision makes the Send gesture the single-request
  authorization while keeping optional inspection and mandatory editor Apply.
- A separate local metadata file keeps M1 projects compatible but cannot
  commit atomically with YAML; source-first ordering and version-based
  recovery handle that gap. History need not follow a copied/moved project.
- M1b provides only one guarded in-memory undo, not a persistent edit history.
- The following consequences concern the wider proposal, not M1b requirements.
- Agent UI is data, not code, so it can be validated, logged, and rendered in
  Demo Creator's own style.
- The agent can drive the same editors the author uses, and both see each
  other's changes.
- The team maintains a component catalog, a function allowlist, and canvas
  contracts, and versions them with the app.
- The proposed bounded profile is pinned to A2UI 1.0 Release Candidate
  schemas. The app owns the catalog and renderer; conformance checks do not
  change the upstream release status.
- The Welcome form extends the bounded catalog, renderer, and validation while
  reusing the trusted project creation path. It gives the model no filesystem
  access.
- The app owns the bounded renderer and Fluent migration. Exposing the agent
  through MCP or A2A remains a later open question.
- The three-panel shell, Changes canvas, activity visibility, dynamic
  session-owned canvas bridge, physical edition folders, skills, and skills
  marketplace remain Proposed. Their acceptance criteria are Planned in the
  linked specifications; this ADR does not claim implementation.

## Related decisions

- [ADR 0010: Use Electron and the official Copilot SDK for M1 authoring](./0010-m1-electron-and-copilot-sdk.md).
  This decision extends only the consented chat path; M1 description-only
  generation and its isolation controls remain unchanged.
- [ADR 0009: Store M1 projects in a local YAML file](./0009-m1-project-file-layout.md).
  M1b retains the project schema and atomic source/media save rules.
- [Approved milestone roadmap](../../specs/milestone-roadmap.md#m1b--chat-and-canvas-authoring).
- [ADR 0001: Compile one story source to the interactive site and the film](./0001-single-source-story-compiles-to-site-and-film.md)
- [ADR 0002: Generate content with language models and make closed-ended calls with a decision model](./0002-llm-generation-with-decision-model-control.md)
- [ADR 0007: Connect services through a wizard with least-privilege identities](./0007-connections-wizard-and-least-privilege-identities.md)
