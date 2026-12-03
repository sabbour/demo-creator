# ADR 0040: Use the Chief Director to coordinate and supervise work

**Status:** Accepted.
**Acceptance:** Planned.

## Context

The Chief Director needs to accept new requests while existing work
continues. Independence depends on the resources each request uses:
two editions can write the same file, and two owners can need the same
capture slot. Work still belongs to the Project or Pack that runs it.

## Options considered

- **Queue every request while work is active.** This avoids overlap but
  delays work that uses separate owners and resources.
- **Use Main alone to route by fixed rules.** This avoids a model call and
  handles declared claims and limits. The Chief Director would show
  progress without assessing dependencies or recommending when work starts.
- **Give the Chief Director scoped coordination and monitoring tools.**
  This lets one agent assess work, request a start or queue entry, and
  report owner progress. It adds a model turn for each eligible Send
  and for material owner events.

## Decision

The Chief Director inspects scheduling state and requests a start or
queue entry for each eligible Send. Main, the app's main process, checks
the bound owner, permissions, and current resources. It reserves those
resources before sending a fresh turn to the owner. The owner enforces
approvals for its effects. A new request leaves active work in place.

Main starts a queued Director request automatically when it verifies that the
blockers have cleared, no new blocker exists, and the submitted target
and input are unchanged. Main applies the same checks and reservations
as for an immediate start. Changes to the target or input require fresh
disclosure and a new Send.

The [Task board](./0037-project-board-queues.md#decision) shares Main's
admission checks and reservation guard. Send authorizes release for the
submitted Director request. A queued board ticket needs the author's
explicit **Start when available** authorization under the
[board wait rules](../../specs/chat-and-agent-ui.md#board-managed-project-queue).

Main tracks each coordinated request and supplies bounded owner status
to fresh Chief Director monitor turns. The Chief Director reports
progress and decisions to the app-owned timeline. **Stop** stays separate
from queue priority and start. See the
[Chief Director scheduling contract](../../specs/chat-and-agent-ui.md#chief-director-scheduling-and-supervision-accepted)
for the agent definition, release policy, and recovery checks.

## Consequences

Independent work can proceed while the author keeps one view of its
progress. Each owner must expose the scheduling claims needed to prove
independence. Main must check those claims at dispatch, not rely on the
model's snapshot or renderer state. Main also keeps owner status visible
when the monitor model is unavailable. Keep the queue separate from board
tickets and owner transcripts. The queue does not dispatch
requests after restart.

## Related decisions

- [ADR 0036: Route fresh Chief Director requests through workspace owners](./0036-chief-director-owner-routing.md)
- [ADR 0037: Schedule board-managed work in per-Project queues](./0037-project-board-queues.md)
- [ADR 0041: Confirm creation in Director before routing to an owner](./0041-director-creation-before-owner-routing.md) proposes a separate setup route before owner admission.
- [Demo Creator architecture overview](../overview.md#9-architecture-decisions)
