# ADR 0036: Route fresh Chief Director requests through workspace owners

**Status:** Proposed.
**Acceptance:** Planned.

## Context

Chief Director gives authors a shared view of Project and Pack work.
Authors need to follow up from a continuous timeline without carrying
another workspace's input, transcript, or permissions into a request.
An accepted Pack version must remain immutable while an author requests changes.

## Options considered

- **Display history and route fresh requests.** Reuse the workspace agent
  and its request preparation, disclosure, and approval paths. Build a
  verified routing view for each workspace type.
- **Run a dedicated multi-turn Director agent.** Give that agent a
  transcript and delegate from it. This adds a model runtime, a separate
  consent boundary, and rules for recall, recovery and retirement across owners.

## Decision

Use an app-owned timeline for display. Send each request as a fresh turn
with no prior transcript. Main verifies the agent's declaration, operation
and readiness and binds the disclosed input to the exact Project and
edition scope or to the exact Pack and draft/version. The existing
workspace owner prepares and handles the request. A change to an accepted
Pack starts with an author-selected or newly created writable draft and
fresh disclosure. Show decisions in both their origin and the inbox.
The origin alone resolves its decision and owns any permission effect.

See the [Chief Director contract](../../specs/chat-and-agent-ui.md#chief-director-across-projects-and-packs-accepted)
and [scoped permissions](../../specs/scoped-permissions.md#chief-director-decision-access-proposed).

## Consequences

The author sees prior exchanges without disclosing them again. Director
does not grant authority or take ownership of Project and Pack sessions.
Main must distinguish readiness from metadata and report contention without
retargeting a request. Separate Packs retain separate operation and
cancellation state.

## Related decisions

- [ADR 0008: Chat and canvases](./0008-chat-with-a2ui-surfaces-and-canvases.md)
- [ADR 0018: Pack authoring](./0018-pack-authoring-in-shared-workspace.md)
- [ADR 0034: Proposed unified Tool permissions](./0034-persistent-all-sites-pack-browser-access.md)
- [ADR 0035: Native child tasks](./0035-native-sdk-child-agent-tasks.md)
- [ADR 0040: Chief Director coordination](./0040-chief-director-admission.md) adds scoped coordination and monitor turns while keeping execution with the owner.
- [ADR 0041: Confirm creation in Director before routing to an owner](./0041-director-creation-before-owner-routing.md) proposes setup before a workspace owner exists.
