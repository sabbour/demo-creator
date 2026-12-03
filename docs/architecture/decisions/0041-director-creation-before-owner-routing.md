# ADR 0041: Confirm creation in Director before routing to an owner

**Status:** Proposed.
**Acceptance:** Planned.

## Context

Director routes work through verified Project or Pack owners. A request to
create a workspace has no such owner. The author wants to describe and
confirm new workspaces in Director Chat. Model output must not authorize
creation, and the new workspace must keep its existing lifecycle and
permission boundaries.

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

## Decision

Propose the third option. Main resolves setup intent before preparing
any selected owner's context. Setup uses its own disclosed input. A
setup result supplies proposal data, not a creation action. Main binds
the author's explicit action to the exact proposal and one recoverable
attempt. The Project lifecycle orders Stop and entry to the first
creation write under one guard. Pack intake records the exact attempt
and resulting owner identity at the owner write. Director reports the
result; the existing owner and admission paths still handle work.

The [Director chat and creation specification](../../specs/chat-and-agent-ui.md#director-chat-and-creation--proposed)
defines the interaction and common checks. The
[Pack creation specification](../../specs/product-packs.md#pack-56--create-a-pack-from-director-proposed)
defines Pack intake, promotion, and approval.

## Consequences

The author stays in Director for setup and confirmation. Main must
distinguish a setup request, a saved creation attempt, and an owner-bound
Send. Recovery matches the exact saved attempt before another write.
The Project and Pack services keep their existing storage and approval
checks. Pack promotion passes approved request fields to a prefilled
next action, not chat history or authority. Owner work starts with a
separate Send after exact disclosure.

## Related decisions

- [ADR 0018: Pack authoring in the shared workspace](./0018-pack-authoring-in-shared-workspace.md)
- [ADR 0036: Route fresh Chief Director requests through workspace owners](./0036-chief-director-owner-routing.md)
- [ADR 0040: Use the Chief Director to coordinate and supervise work](./0040-chief-director-admission.md)
- [Architecture overview](../overview.md#9-architecture-decisions)
