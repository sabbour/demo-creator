# ADR 0037: Schedule board-managed work in per-Project queues

**Status:** Proposed.
**Acceptance:** Planned.

## Context

The Task board must prioritize and replace supported work without treating
every child task or author question as a ticket. Starting work in one
Project must not interrupt another owner.

## Options considered

- **One lane per Project for explicit tickets.** Use the Project runtime's
  stop and start operations. Store ticket order and run correlation separately
  from conversation state.
- **One lane across Projects and Packs.** Use a shared arbiter and cancellation
  rules for every runtime. This makes independent owners wait on each other.
- **Use the child task list as the queue.** Reuse task rows but lose clear
  authority to start and stop SDK-created work.

## Decision

Main owns one durable board lane per Project. The lane accepts explicit
tickets for work that the owner runtime can start and stop. **Move next**
changes priority without stopping the current run. The author uses a
separate **Stop** action in the owning workspace to stop the active run.
Wait for cleanup before starting conflicting work. Park the old ticket
as **Interrupted** until an explicit restart. Pack work stays independent.
See the [queue and recovery contract](../../specs/chat-and-agent-ui.md#board-managed-project-queue).

## Consequences

The board needs a ticket store separate from child task and conversation
stores. Main must serialize transitions by Project and reconcile known
runtime IDs after an uncertain stop or start before offering retry.

## Related decisions

- [ADR 0035: Native child task ownership](./0035-native-sdk-child-agent-tasks.md)
- [ADR 0040: Chief Director coordination](./0040-chief-director-admission.md)
