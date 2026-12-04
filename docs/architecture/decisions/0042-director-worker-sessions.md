# ADR 0042: Run Director workers in isolated owner sessions

**Status:** Accepted.
**Acceptance:** Planned.

## Context

[Director multi-worker coordination](../../specs/chat-and-agent-ui.md#chief-director-multi-worker-coordination--accepted)
needs parallel work, per-worker Stop, and exact recovery. The
[Project board runtime](../../../src/main/director-board-runtime.ts) already
isolates Project drafts and records their results. Director currently routes
ordinary Project work through the foreground chat, whose Stop targets the
current request. Managed workers need controls for each attempt across
Project and Pack owners. The Chief Director chat uses the Director
agent. A child session chat uses its selected agent. The owner type sets
the workspace boundary, not the chat control. Director and the board need
one atomic check and reservation.

## Options considered

- **Use native child tasks.** Copilot SDK 1.0.28
  (`dist/generated/rpc.d.ts`) exposes `session.rpc.tasks.startAgent` with
  `agentType`, `prompt`, `name`, optional `description` and `model`. It
  returns a generated `agentId`. `list`, `getProgress({ id })` and
  events report tasks under the parent; `cancel({ id })` returns a
  `cancelled` acknowledgement. Child identity is the parent session ID plus
  `agentId`. There is no caller-assigned child ID or independent
  `resumeSession` handle in that result. A lost start reply leaves no
  preassigned child identity to recover. Keep this path for native children.
- **Reuse or widen foreground chat.** Reuse preserves owner interaction
  but serializes execution. Widening requires separate request, approval,
  canvas, and cleanup ownership across the foreground service.
- **Use independent, named child sessions.** The app sets the session ID
  before dispatch and the SDK persists session history. Isolation costs a
  runtime slot and owner staging per attempt. It keeps foreground state
  and existing native children intact.

## Decision

Use independent, named SDK sessions for managed worker attempts. The Chief
Director chat shows plan review and start. The Chief Director chat and the
child session chats show worker status, dependencies, approvals, Stop and
Resume from the same records. Use the same chat controls for all managed
workers. Pack Chat activity cards and ordinary Project Chat do not control
Director workers. The Project board retains its own tickets and wait policy.

Project and Pack owners host managed workers for supported operations.
The Chief Director performs Library functions directly through scoped
Library services. Library remains a data and permission boundary, without
a Library agent or worker session.

Main owns the plan, attempt bindings, shared admission, and status. The
SDK runs sessions and reports events. Main uses
[`DirectorAgentAdapterRegistry`](../../../src/main/director-agent-adapters.ts)
to find the adapter by the selected agent ID. The adapter loads the agent
runtime and prepares its model, instructions, tools, input, and resource
claims. If no adapter matches, Main rejects the start. Reuse owner
disclosures, permission checks, and result handling at the workspace
boundary.

The pinned [SDK version](../../../package-lock.json) is `1.0.28`. Its
installed declarations define the following contract:

| Declaration | Use |
| --- | --- |
| `dist/client.d.ts` and `dist/types.d.ts` | `createSession({ sessionId, name, ... })` accepts a caller-assigned ID. A local `name` persists the session from creation. Pass the adapter's `availableTools` and the permission handler. Enforce the operation's tool and file boundaries for the exact owner. |
| `dist/session.d.ts`, `dist/session.js` and `dist/generated/session-events.d.ts` | Reuse the board's `sendAndWait(options, responseSchema, timeout)` for structured worker results. The SDK correlates completion to the request, validates the response, and rejects an aborted structured run. Subscribe with `on` before dispatch to bind the accepted `user.message` and record its SDK message ID, distinct from the event ID. Use `getEvents()` for recovery identity. `abort()` targets the exact session's current message; `disconnect()` releases its connection. Journal completion and cleanup in the owner. |
| `dist/client.d.ts`, `dist/types.d.ts` and `dist/client.js` | Use `resumeSession(id, { continuePendingWork: false, ... })` to read cold history with restricted tools and denied effects. With `false`, the runtime treats pending tools or approvals as interrupted and keeps recorded results. The client forwards the option to the runtime. Never pass `true` for recovery. |

Use a private working area and owner-approved input. The board runner
removes its per-run runtime directory during cleanup. Place managed worker
history outside that disposable directory, in the same local owner scope
as the attempt. Keep the SDK configuration needed to reopen an unsettled
attempt. Apply the owner's session retention and deletion rules after
settlement. Separate session disconnect and staging cleanup from deletion
of retained history.
Use `deleteSession` for disposal under that policy, not for Stop. A shared
client's `stop()` is never a per-worker control.

This design adds persistent worker records and SDK history for recovery;
it keeps the fresh-turn behavior in [ADR 0036](./0036-chief-director-owner-routing.md).
**Resume** after interruption starts a new session with the reviewed
checkpoint and current input. The prior transcript and approvals stay with
the old attempt. The persistent Project parent and its children keep the
behavior in ADR 0035.

## Consequences

Reuse the board runner's per-attempt isolation and journal for Project
drafts. Extend its recovery contract: the current path expects a saved
message ID and looks for `session.idle` in history, but that event is
transient. Recover message identity from exact history and use journaled
settlement. When no terminal record survives, confirmed runtime exit plus
reconciled resources and effects supports **Interrupted**, not success.
Ambiguous effects keep their claims. Add operations through the selected
agent's adapter and its owner services. Require exact session and cleanup
reporting before offering an operation in a multi-worker plan. Before
enabling plans, exercise overlapping sessions and targeted Stop on the
pinned runtime. Keep foreground requests and board controls on their
existing paths.

## Related decisions

- [ADR 0035: Native SDK child tasks](./0035-native-sdk-child-agent-tasks.md)
- [ADR 0037: Per-Project board queues](./0037-project-board-queues.md)
- [ADR 0040: Shared admission and supervision](./0040-chief-director-admission.md)
- [ADR 0041: Confirm creation before routing](./0041-director-creation-before-owner-routing.md)
- [Demo Creator architecture overview](../overview.md#9-architecture-decisions)
