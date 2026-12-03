# ADR 0041: Confirm creation in Director before routing to an owner

**Status:** Proposed.
**Acceptance:** Planned.

## Context

Director routes work through verified Project or Pack owners. A request to
create a workspace has no such owner. The author wants to describe and
confirm new workspaces in Director Chat. Model output must not authorize
creation, and the new workspace must keep its existing lifecycle and
permission boundaries.

For an Icon Pack, the author also wants the import to start from the same
confirmation. The current renderer starts the import only if a sidebar
refresh finds the new draft. If the row is missing, the renderer reports
creation without reporting the skipped import. Its direct Pack Chat send
also bypasses Director's work tracking.

## Options considered

- **Open the existing setup chat.** Reuse the full setup surface and
  avoid a new Director state. The author leaves Director to confirm
  creation.
- **Create a Director-owned workspace.** Keep the author in Director, but
  duplicate creation and recovery and give Director authority that belongs
  to the workspace services.
- **Present existing setup in Director and hand off after confirmation.**
  Keep the interaction in Director. Add a setup binding before an owner
  exists and reuse the existing services to create and recover the owner.
  A separate owner Send provides a second review but makes the author
  repeat approval when the exact first turn is already disclosed.
- **Confirm setup and the disclosed start together.** Keep creation and
  owner execution separate in Main, but authorize both with one review.
  This requires the owner input to be prepared before confirmation and
  checked again against the saved owner before dispatch.

## Decision

Propose one confirmation for setup and the disclosed start. Main resolves
setup intent before preparing any selected owner's context. Setup uses its
own disclosed input and returns proposal data, not authority to create.
Main binds the author's explicit action to the exact proposal and one recoverable
attempt. The Project lifecycle orders Stop and entry to the first
creation write under one guard. Pack intake records the exact attempt
and resulting owner identity at the owner write. Director reports the
result. For a listed start, Main uses the committed owner binding and hands
the confirmed request to the admission path in [ADR 0040](./0040-chief-director-admission.md).
The confirmation supplies the authorization a Send would supply for that
request. Before admission, the owner service checks that the actual first
turn matches the disclosed one. For new Pack preparation, use the reviewed
creation fields; keep runtime IDs out of model input or bind and disclose
them before confirmation. Do not fetch new source evidence to prepare the
first turn. The owner can request it during execution under its existing
approval rules.

Use the owner runtime to start a separate Copilot SDK session through
`createSession`. Main selects the declared owner task and loads its bundled
profile through [the agent runtime](../../../src/main/agent-runtime.ts).
For icon import, use `pack-icons-chat` with [the `pack` agent](../../../resources/agent-runtime/agents/pack.agent.md).
[Session configuration](../../../src/main/copilot.ts) supplies that profile
through `customAgents` and selects it with `agent`. The owner retains its
tools, approvals, and transcript. This is a sub-agent session coordinated
by Director in Main, not a native child task nested in a Chief Director
model session. Nested tasks would put execution under a transient
coordination turn instead of the owner runtime; [ADR 0035](./0035-native-sdk-child-agent-tasks.md)
continues to govern native Project child tasks.

Main saves the request and its exact owner binding before dispatch.
Before sending the first turn, it records the SDK session ID and that the
turn is about to be sent. Recovery treats a missing outcome after that
point as uncertain, not as permission to resend. For creation, key the
start to the saved attempt, confirmed revision, and listed action. Use
owner events to update the existing Director work view and timeline.
Route **Open** and **Stop** by the saved binding, not by the current
sidebar row or workspace selection.

The [Director chat and creation specification](../../specs/chat-and-agent-ui.md#director-chat-and-creation--proposed)
defines the interaction and common checks. The
[Pack creation specification](../../specs/product-packs.md#pack-56--create-a-pack-from-director-proposed)
defines Pack intake, promotion, and approval.

## Consequences

The author stays in Director for setup and confirmation. Main must
distinguish a setup request, a saved creation attempt, and a tracked owner
start. Recovery matches the exact saved attempt before another write.
The Project and Pack services keep their existing storage and approval
checks. Creation and import can have different outcomes; Director reports
both. Reuse the existing admission queue and monitor instead of adding a
second scheduler. A saved start record supports recovery and navigation;
it does not authorize dispatch after restart.

## Related decisions

- [ADR 0018: Pack authoring in the shared workspace](./0018-pack-authoring-in-shared-workspace.md)
- [ADR 0036: Route fresh Chief Director requests through workspace owners](./0036-chief-director-owner-routing.md)
- [ADR 0040: Use the Chief Director to coordinate and supervise work](./0040-chief-director-admission.md)
- [Architecture overview](../overview.md#9-architecture-decisions)
