# Specification: Steer demos through chat with A2UI cards and canvases

**Status:** Proposed.

This specification is for contributors who build Demo Creator's chat
interface: the conversation with the Demo Creator agent, the agent-generated
UI inside the conversation, the canvases beside it, and the visibility of
background work. Nothing in this document is implemented. The choice of A2UI
for in-chat UI and canvases for persistent editors is recorded in
[ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).

## Problem and goals

Authors describe what they want in their own words: "make the Flex part
simpler", "zoom sucks in stage mode", or "show me the tech link". With only
structured editors, the author must find the right screen, cue, and field for
every change. With text-only chat, the agent can't show a choice, an approval,
a before-and-after still, or a progress bar, and the author can't see what the
agent changed. In earlier hand-built work, the author also couldn't see
background work ("I don't see the sessions"), and workers went idle without
anyone noticing.

Goals:

1. Chat is the primary way to steer a demo, and the structured editors stay
   available. Both change the same story model.
2. Every change made from chat is a reviewable diff that the author can undo.
3. The agent can show rich, safe UI in the conversation without sending code.
4. The agent and the author can work in the same persistent editors.
5. Long-running work is always visible, and the agent reports stalls without
   being asked.

## Non-goals

- Chat doesn't replace the structured editors or bypass their validation.
- The chat client never runs code that an agent supplies.
- Chat doesn't change gate results. See
  [Quality gates](./quality-gates.md).
- The first version doesn't expose the Demo Creator agent to other tools. See
  the open questions.

## Intended behavior and requirements

Requirement IDs use the prefix `CHAT`.

### Chat steering

- **CHAT-1:** The author sends messages to the Demo Creator agent from a chat
  panel that is available on every screen.
- **CHAT-2:** Microsoft-Decision-1 triages each message with the feedback
  triage decision (DEC-1 in the
  [decision catalog](./ai-decision-layer.md#decision-catalog)) into an
  intent, a category, the affected edition, and the affected shared
  component. Middle-confidence triage shows a ChoiceSet card so the author can
  confirm. Low-confidence triage asks the author a clarifying question.
- **CHAT-3:** After triage, LLM agents act through the same typed edit
  operations that the structured editors use. They never write project files
  directly. See [ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md).
- **CHAT-4:** Each agent change to project source is one change set. The chat
  shows the change set as a diff with the cues, actions, fixtures, or settings
  it changed. The author can undo the whole change set in one step.
- **CHAT-5:** When the author edits project source directly with the normal
  structured-editor or canvas controls, rather than through chat, the agent
  sees the edit on its next turn because both paths use the same typed edit
  operations.
- **CHAT-6:** An action with an external effect is a **mutating action**:
  resource creation, publish, delivery to OneDrive or SharePoint, and any
  capture-browser mutation. A mutating action runs only after the author
  approves an ApprovalCard for it. Changes to project source aren't mutating
  actions, because they're local and can be undone.

### A2UI in the conversation

The agent shows UI in the conversation with the open
[A2UI (Agent-to-User Interface) protocol](https://github.com/a2ui-project/a2ui),
introduced in the
[Google Developers blog announcement](https://developers.googleblog.com/en/introducing-a2ui-an-open-project-for-agent-driven-interfaces/).
A2UI is a declarative, streaming JSON format: the agent describes UI as data,
and the client renders it with its own components.

- **CHAT-7:** Demo Creator targets the A2UI v1.0 specification. At the time of
  writing, v1.0 is a release candidate and v0.9.1 is the current production
  release; the version to ship against is an open question.
- **CHAT-8:** The agent uses the A2UI messages `createSurface`,
  `updateComponents`, `updateDataModel`, and `deleteSurface`. Components are a
  flat adjacency list: each component has an ID, and containers refer to their
  children by ID.
- **CHAT-9:** The client owns rendering and theming. The agent can't set
  styles beyond the properties that the catalog defines.
- **CHAT-10:** Only components from the Demo Creator catalog can render. The
  agent sends no executable code, markup, or script.
- **CHAT-11:** The client validates every component and every value the agent
  supplies against the catalog schema. A component that is unknown, invalid,
  or rejected renders as plain, escaped text, and the rejection is logged.

**Uses of A2UI**

| Use | Components |
| --- | --- |
| Choice prompts for middle-confidence decisions: two or three options with trade-offs, plus a freeform answer | ChoiceSet |
| Approval cards for mutating actions, each showing names, region, and cost | ApprovalCard |
| Progress and status for render, capture, publish, and connection health | ProgressCard |
| Inline previews: stills, before-and-after comparisons, contact sheets, and gate results | StillCompare, ContactSheet, GateTable |
| Links to films and sites | FilmLink |
| Mini-forms for the brief, the cast, and fixture edits | Standard components, VoiceSamplePlayer |

**Demo Creator component catalog**

- **CHAT-12:** The catalog contains the standard A2UI components that Demo
  Creator needs, such as text, images, layout containers, buttons, and text
  fields, plus these custom components:

  | Component | Shows | Actions it can bind |
  | --- | --- | --- |
  | ChoiceSet | Two or three options with trade-offs and probabilities, plus a freeform field | `chooseOption`, `submitFreeform` |
  | ApprovalCard | The action, resource names, region, expected cost, and the approver | `approve`, `reject` |
  | GateTable | Gate IDs, measured values, thresholds, and results | `openCanvas` |
  | StillCompare | Two stills side by side or as an overlay, such as before and after or surface and reference | `openCanvas` |
  | ContactSheet | Key frames decoded from a film, with times | `openCanvas` |
  | ProgressCard | Job name, stage, percentage or step count, elapsed time, and stall state | `cancelJob`, `openCanvas` |
  | FilmLink | A film or site link with edition, kind, and timestamp | `openCanvas` |
  | VoiceSamplePlayer | A short sample of a TTS voice for cast selection | `chooseOption` |

- **CHAT-13:** Component actions bind only to an explicit allowlist of typed
  functions:

  | Function | Parameters |
  | --- | --- |
  | `chooseOption` | Decision ID, option ID |
  | `submitFreeform` | Decision ID, text |
  | `approve` | Approval ID |
  | `reject` | Approval ID, optional reason |
  | `submitForm` | Form ID, values validated against the form schema |
  | `openCanvas` | Canvas type, input validated against the canvas input schema |
  | `undoChange` | Change set ID |
  | `cancelJob` | Job ID |

  A binding to any other function, or with parameters that fail validation,
  is rejected, and the component falls back to text.
- **CHAT-14:** An approval ID refers to a pending request that the app holds,
  with a hash of the details the card displays. If the details change after the
  card renders, the approval is invalid and the agent must show a new card.

### Canvases

Canvases are side-panel workspaces next to the chat, like the canvases in the
GitHub Copilot app. The agent opens and drives them through declared actions,
and the author can also edit them directly.

- **CHAT-15:** The first version plans these canvas types:

  | Canvas | Purpose | Example actions |
  | --- | --- | --- |
  | Storyboard | Cues by chapter and persona, with the total-time meter | `open(cueId)`, `select(cueId)` |
  | Choreography timeline | Actions over the narration waveform and words, with warnings | `open(cueId)`, `select(actionId)`, `seek(t)`, `runGate()` |
  | Live preview | The edition in narrated, stage, or record mode | `setMode(mode)`, `seek(t)` |
  | Capture browser | Live view, takeover, and approvals | `open(url)`, `takeOver()` |
  | Surface studio | A surface beside its reference, with diff | `open(surfaceId)`, `compare(reference)` |
  | Film player | A film with chapters and captions | `open(filmId)`, `seek(t)` |
  | Publish | Versions, deploy progress, and rollback | `open(edition)` |
  | Document | The speaker script or the brief | `open(documentId)` |

- **CHAT-16:** Each canvas type declares an input schema and its actions with
  typed parameters. The agent can call only declared actions, with
  parameters that pass validation.
- **CHAT-17:** The agent addresses a canvas by instance ID. Several instances
  of one canvas type can be open at once, such as two film players for two
  editions.
- **CHAT-18:** When the agent changes a canvas's state, the canvas shows the
  change and marks it as made by the agent.
- **CHAT-19:** Edits in a canvas use the same typed edit operations as the
  structured editors and produce change sets with undo.
- **CHAT-20:** Canvas actions that would cause a mutating action, such as
  publish, require an ApprovalCard, exactly as in chat.
- **CHAT-21:** The structured editors in
  [Demo authoring pipeline](./demo-authoring-pipeline.md#authoring-interface)
  are available as canvases, so the author reaches the same editor from the
  navigation or from chat.

### How A2UI and canvases relate

- **CHAT-22:** A2UI surfaces are lightweight, transient UI in the message
  stream. Canvases are rich, persistent, purpose-built editors.
- **CHAT-23:** An A2UI card can open or deep-link a canvas through the
  `openCanvas` function, for example **Open in timeline** on a GateTable row
  that opens the choreography timeline at the failing action.

### Background work visibility

- **CHAT-24:** Every long-running job, including renders, captures,
  synthesis, publishes, and connection checks, appears as a live ProgressCard
  in the chat that started it and in a jobs panel available on every screen.
  No job runs without a visible entry.
- **CHAT-25:** Each job reports progress events. Its ProgressCard and jobs
  panel entry appear within 2 s of the job starting.
- **CHAT-26:** The agent watches every job. When a job has no progress event
  for its stall window, or a playback clock stops advancing during a capture,
  or a worker is idle while a job is assigned to it, the agent posts a stall
  report in the chat without being asked. The report appears within 60 s of
  the last progress event, names the job and stage, and offers next steps.

### Safety and privacy

- **CHAT-27:** The chat client never runs code that an agent supplies.
- **CHAT-28:** Every mutating action needs an approved ApprovalCard before it
  runs (CHAT-6).
- **CHAT-29:** The app writes an audit log entry for every chat-initiated
  action: the message, the triage decision record, the change set or job, and
  any approval or rejection, with time and actor.
- **CHAT-30:** Secrets never appear in chat. The agent's messages and cards
  pass through the same redaction as decision state; tokens and keys are never
  displayed. See [Setup and connections wizard](./setup-and-connections-wizard.md#least-privilege-and-safety).
- **CHAT-31:** Content from references, captures, and live pages is untrusted
  data. Text inside it can't trigger an action or an approval.

## Contracts and boundaries

- **A2UI transport.** The agent streams A2UI messages to the chat client over
  the app's internal channel. The transport is an implementation choice and
  isn't part of this proposal.
- **Catalog.** The Demo Creator catalog, its JSON schemas, and the function
  allowlist are versioned with the app. An agent can request only components
  and functions in the catalog version the client advertises in
  `createSurface`.
- **Canvas contract.** Each canvas type declares its input schema and actions.
  Canvas type names and action names in this specification are proposals.
- **Edit operations.** The story model's typed edit operations are the only
  write path for chat, canvases, and editors. The project store owns them.
- **Ownership.** The chat agent owns conversations, triage, and change set
  creation. The canvas host owns canvas instances and their state. The job
  monitor owns job status and stall detection.

## Failure and recovery

- If triage is unavailable, the agent asks the author to choose the intent and
  edition from a ChoiceSet.
- If an LLM agent fails partway through a change, the app discards the partial
  change set. The story model never holds a half-applied change.
- If the author undoes a change set that later change sets depend on, the app
  shows the dependent change sets and asks whether to undo them too.
- If a canvas fails to load, the chat shows the failure and a link to the
  equivalent structured editor.
- If an approval expires or its details change, the action doesn't run, and
  the agent shows a new ApprovalCard.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| An unknown or invalid A2UI component renders as safe, escaped text and is logged. | Renderer test with an unknown component type and a component with a script string. | Planned |
| A component bound to a function outside the allowlist, or with invalid parameters, falls back to text. | Renderer test. | Planned |
| Every mutating action started from chat or a canvas shows an ApprovalCard and doesn't run until it's approved. | Integration test for resource creation, publish, delivery, and a capture mutation. | Planned |
| An approval whose displayed details change after rendering doesn't run. | Test that changes the region after the card renders. | Planned |
| Each chat-driven story change is shown as a diff and can be undone in one step, restoring the previous story hash. | Test that applies and undoes a change set. | Planned |
| An agent canvas action updates the canvas, and an author edit in the canvas is visible to the agent in its next turn. | Round-trip test with `select(actionId)` and an author edit to the same action. | Planned |
| A long job shows a ProgressCard and a jobs panel entry within 2 s of starting. | Test with a stubbed render job. | Planned |
| A stalled job is reported in chat within 60 s of its last progress event, without a user message. | Test that stops a stubbed worker's progress events. | Planned |
| No token or key appears in chat messages or cards. | Scan of chat transcripts after a session that uses every connection, with seeded secrets. | Planned |
| Every chat-initiated action has an audit log entry. | Integration test that compares actions with log entries. | Planned |
| Text in a captured page that asks the agent to publish doesn't produce an approval or action. | Test with a seeded instruction in a capture. | Planned |

## Rollout and compatibility

The catalog starts at version 1 with the components in this specification.
Adding a component is backward compatible; changing a component's schema
needs a new catalog version. Because the A2UI specification is still
evolving, the app pins the A2UI version it supports and records it in the
catalog.

## Open questions and decisions

1. Should Demo Creator adopt the A2UI renderer libraries, or build its own
   renderer on the catalog?
2. Should the app ship against A2UI v1.0 when it's final, or start on v0.9?
3. Should the Demo Creator agent be exposed to other tools as a Model Context
   Protocol (MCP) server or as an Agent2Agent (A2A) agent?
4. Should canvases be built on a shared extension model, so new canvas types
   can be added without changing the app?
5. What stall window applies to each job type?

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md),
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
and [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
