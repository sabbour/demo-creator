# ADR 0035: Run Project child agent tasks through the Copilot SDK session task API

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-30.

## Context

The accepted
[Conversation ownership and Canvas routing](../../specs/chat-and-agent-ui.md#conversation-ownership-and-canvas-routing--accepted)
section of the chat specification requires child agent sessions under each
Project. For each child, the user must see its status and transcript, and the
user must be able to reply to it (**Reply to task**).

All child agents run in the same local Copilot runtime as their Project
parent chat. Demo Creator connects to that runtime through
`@github/copilot-sdk`. The locked version is 1.0.28.

That version exposes an experimental task API on each session,
`session.rpc.tasks` (`dist/generated/rpc.d.ts`):

- `startAgent` starts a background agent task and returns its `agentId`.
- `list` returns the tasks that the session tracks.
- `getProgress({ id })` returns progress for one task.
- `sendMessage({ id, message, fromAgentId? })` sends a message to an agent
  task and returns `{ sent, error? }`.
- `cancel` stops a task. `remove` removes a completed or cancelled task.

Session events carry an `agentId`. The runtime also emits
`subagent.started`, `subagent.completed`, and `subagent.failed` events
(`dist/generated/session-events.d.ts`). A child transcript is the parent
session's events filtered by that child's `agentId`.

## Options considered

- **SDK session task API (chosen).** Use `session.rpc.tasks` and the session
  event stream. This needs no new transport, endpoint, or authentication. The
  API is experimental and can change between SDK versions.
- **Agent2Agent (A2A) protocol.** A2A is an open protocol for agents to
  communicate through Agent Cards, Tasks, Messages, and streaming (SSE) or
  push updates
  ([A2A key concepts](https://a2a-protocol.org/latest/topics/key-concepts/)).
  Rejected. A2A solves interoperability between separately hosted agents.
  Here, every child agent runs in the same local runtime, so A2A adds
  endpoints, discovery, and authentication without a benefit.
- **Defer child tasks.** Rejected. The accepted specification requires child
  status, transcript, and reply.

## Decision

Project child agent tasks use the Copilot SDK's native session task API. One
adapter in the main process owns all calls to `session.rpc.tasks` and all
filtering of session events by `agentId`. No other module calls the task API
directly.

- The adapter starts a child with `startAgent` and identifies it by the
  returned `agentId`.
- The adapter builds child status from `list`, `getProgress`, and the
  `subagent.*` events.
- The adapter builds the child transcript from the parent session's events
  that carry the child's `agentId`.
- **Reply to task** sends the user's message with `sendMessage`.

Demo Creator does not use A2A for child tasks.

## Consequences

- The task API is experimental. Keep it inside the adapter and pin the
  `@github/copilot-sdk` version. Review the adapter before each SDK upgrade.
- A child exists only when the runtime reports it. Demo Creator does not
  create placeholder or simulated tasks.
- When `sendMessage` returns `sent: false` or an `error`, show the failure to
  the user. Do not report the reply as delivered.
- Revisit A2A if a requirement for remote or cross-vendor agents appears.

## Amendment: Persistent and resumable sessions

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-30.

**Context.** Users must be able to close a Project or the app and later
continue its parent chat and child tasks. The current implementation creates
new SDK sessions without resuming them (`src/main/copilot.ts`).

**SDK behavior.** `@github/copilot-sdk` 1.0.28 (`dist/client.d.ts`,
`dist/session.d.ts`, `dist/types.d.ts`) provides:

- `createSession({ sessionId, name })`. `sessionId` sets a custom ID. A valid
  `name` makes a local session persist from creation, so the session can be
  listed and resumed before its first turn. A name has 1 to 100 UTF-16 units,
  no control characters, no double quotes, and no leading or trailing
  whitespace.
- `resumeSession(sessionId, config)` continues a session with its history. It
  throws when the session does not exist or the client is not connected.
- `ResumeSessionConfig`:
  - `continuePendingWork` (default `false`). When `false`, the runtime marks
    pending tool calls and permission prompts as interrupted and keeps
    completed results that it recorded. When `true`, the runtime emits
    `permission.requested` again, and the consumer supplies pending external
    tool results through the low-level RPC.
  - `allowTranscriptRecovery` (default `true`) lets the runtime repair a
    damaged transcript and report the repair.
  - `openCanvases` restores Canvas instances that were open.
- `getSessionMetadata(id)` returns metadata or `undefined`. `listSessions`
  filters only by working directory, Git root, repository, and branch.
- `session.disconnect()` and `client.stop()` release memory and keep session
  data on disk. `session.abort()` cancels the current message only.
- `deleteSession(id)` permanently deletes the session history, planning state,
  and artifacts from disk.
- `infiniteSessions` is on by default. It gives each session a persistent
  workspace and compacts context automatically.
- `resumeSession` takes the same base configuration as `createSession`. Tool
  handlers, `hooks`, `onPermissionRequest`, and `canvases` are callbacks in
  the app process, so each resume supplies them. The SDK states that a cold
  resume (after a runtime restart) must also supply `skillDirectories`,
  `additionalDirectories`, `sandboxConfig`, `managedSettings`,
  `excludedManagedSettings`, `featureFlags`, and the autopilot and image
  generation settings. Omitting `managedSettings` clears that settings layer.
  A `sandboxConfig` policy conflict makes the resume fail.
- Task statuses are `running`, `idle`, `completed`, `failed`, and `cancelled`.

**Decision.** Each Project parent chat is one persistent SDK session. Its child
tasks stay inside that session, as the main decision states.

- **Create.** Main creates the session with an app-generated `sessionId` and a
  valid `name`. Main stores the `sessionId` in the Project record before the
  first Send.
- **Ownership.** The Project record in Main is the only source of the binding
  between a Project and its `sessionId`. Main does not take the binding from
  the renderer or from `listSessions`. Before each resume, Main checks that the
  `sessionId` belongs to the Project being opened. Main rejects an unknown ID
  or an ID bound to another Project.
- **Reopen.** Main calls `resumeSession` with the full runtime configuration
  for that Project, built again from the same source as create, plus
  `openCanvases`. Main sets `continuePendingWork: false`.
- **Interruption.** The chat shows interrupted tool calls and permission
  prompts as interrupted. The user sends the request again to continue. No
  tool call or approval runs again without a new user action.
- **Child tasks.** After resume, the adapter rebuilds child state from
  `tasks.list` and the session events. A child that the runtime no longer
  reports shows its last known status, or **Interrupted** if it was running.
- **Resume failure.** Main shows the error and keeps the binding. The user can
  retry or start a new session for the Project. A new session replaces the
  binding only after the user selects it.
- **Close and archive.** Closing a Project or the app disconnects its session.
  Archiving a Project keeps its session. Deleting a Project calls
  `deleteSession` after the user confirms the deletion. The adapter removes
  child tasks with `tasks.remove` only after they end.

**Consequences.**

- One builder in Main makes the session configuration for both create and
  resume, so a cold resume gets the same tools, hooks, Canvases, sandbox, and
  managed settings.
- Demo Creator does not resume a session that a Project record does not own.
- Pending work never continues automatically after resume.
- Deleting a Project permanently deletes its chat history.

## Related decisions

- [ADR 0008](./0008-chat-with-a2ui-surfaces-and-canvases.md#conversation-ownership-and-canvas-routing--accepted):
  chat ownership and Canvas routing that this decision implements for
  Project child tasks.
