# ADR 0037: Schedule board-managed work in per-Project queues

**Status:** Accepted.
**Acceptance:** Planned.

## Context

The Task board must start independent work alongside active runs, including
in the same Project. The
[shared Copilot service](../../../src/main/copilot.ts) handles one model
request at a time and shares its active session and cancellation state.
The board needs its own run identity and cleanup path.

## Options considered

- **Run one ticket at a time per Project or across all owners.** This
  simplifies cleanup but delays independent work.
- **Reuse foreground chat for each run.** Overlap would require distinct
  request, Canvas, and cancellation state. Removing the busy guard leaves
  those controls shared.
- **Use native child tasks.** The Copilot SDK (software development kit)
  assigns the child ID at start, leaving no caller-set ID for recovery when
  the result is lost. Cancellation returns an acknowledgement, not cleanup
  evidence.
- **Use an isolated Project session for each attempt.** This gives each
  attempt an identity before dispatch and a separate Stop and cleanup path.
  It requires capacity for overlapping sessions on the pinned runtime.

## Decision

Main, the app's main process, owns one durable queue per Project and a
separate run record for each attempt. Queue order and kind edits never
start or stop work. Main admits independent runs to execute in parallel,
even within one Project. The Project owns execution and run-specific **Stop**.
Follow the [Task board contract](../../specs/chat-and-agent-ui.md#board-managed-project-queue)
for author actions, wait expiry, and recovery outcomes.

- **Isolate execution.** Give each attempt its own Copilot SDK session and
  staging area, separate from the foreground client. The first operation
  drafts from a frozen snapshot of approved, saved Project input. Bind the
  snapshot to its exact Pack pins. Limit tools to that operation. Give the
  runner the snapshot and staging area, not access to the live Project root.
  Store the result under the attempt in the owning Project. Existing approval
  and version checks govern Apply.
  Parent chat, native child tasks, Canvas, and Pack work retain their owners.
- **Share admission, not release policy.** Use
  [ADR 0040's admission checks](./0040-chief-director-admission.md#decision)
  for current permissions, dependencies, resources, and capacity across
  owners. Main serializes **Start now**, wait admission, and **Cancel wait**
  through the same guard. Keep wait authorizations in Main for the current
  app run. Recheck the exact owner and frozen input under the guard, then
  reserve claims and save **Starting** with the action and
  attempt IDs and assigned SDK session ID before dispatch. A failed
  **Starting** write releases its unused reservation and sends nothing.
  When the write succeeds, consume any wait and hand off the attempt once.
  Serialize the handoff with owner and input changes. Let runs execute
  outside the guard. Repeated delivery of an action returns its recorded
  outcome. The runner checks permissions at execution.
- **Recover the exact attempt.** Track events by owner and its lifetime,
  attempt, and runtime IDs. Match the SDK message ID when replies supply
  it. Ignore duplicate, older, and retired-owner events. On restart,
  restore reservations from saved attempts before admitting affected work.
  Use the saved session binding and owner records to attach or settle.
  Never replay a send, pending tool action, or approval. A cold resume uses
  `continuePendingWork: false`. An unknown outcome keeps its claims.
  **Stop** targets one run. Hold claims until the owner confirms terminal
  state and cleanup; an acknowledgement alone releases nothing.

## Consequences

Independent drafts can progress without changing another run or its
workspace. Main needs durable ticket and run records separate from child
tasks and conversations. Before enabling Start, demonstrate two overlapping
runs in one Project on the pinned runtime and stop one without interrupting
the other. Keep Start unavailable if separate sessions cannot overlap or
clean up independently. The foreground busy guard stays in place.

## Related decisions

- [ADR 0008: Conversation ownership and Canvas routing](./0008-chat-with-a2ui-surfaces-and-canvases.md#conversation-ownership-and-canvas-routing--accepted)
- [ADR 0035: Persistent Project parent sessions and native child tasks](./0035-native-sdk-child-agent-tasks.md#amendment-persistent-and-resumable-sessions)
- [ADR 0040: Chief Director coordination](./0040-chief-director-admission.md)
- [Demo Creator architecture overview](../overview.md#9-architecture-decisions)
