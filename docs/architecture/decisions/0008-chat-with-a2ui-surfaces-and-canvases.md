# ADR 0008: Steer demos through chat with A2UI surfaces and canvases

**Status:** Accepted for the bounded M1b decision below, under the author's
instruction to proceed with implementation. The wider A2UI, triage, job
monitoring, and future-canvas proposal remains Proposed. The D1 detailed
contract below is accepted for its bounded C1 scope; the wider user-directed
chat revision remains Proposed. The chat specification retains the
implemented baseline's evidence separately from planned revision checks.

## Context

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
message types, data bindings, executable code, and remote actions. The app maps
only Text, Row, Column, and Button components to Fluent UI 2. Main binds each
surface to the current request, candidate, project, and saved revision. It
authorizes only the user-activated `reviewStory` and `openCurrentEditor`
navigation actions from their live Button bindings. A2UI cannot authorize
Apply, Undo, sending, recording, or external effects. Model-generated
declarative messages are data, never code. Native cards alone do not satisfy
this amendment. The concrete message lifecycle, catalog, actions, and failure
rules are in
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

The strict result is:

```json
{
  "editions": [
    { "editionId": "stable-edition-id", "story": {} }
  ]
}
```

It must contain each requested edition ID exactly once, with one valid
generated Story and no other fields. Reject unknown, duplicate, missing, or
deleted IDs and the entire result if any Story fails validation. The app builds
one candidate batch and per-edition diffs; one explicit Apply constructs the
complete next project from the saved source, changes only the target stories,
sets their review state to `draft`, and calls `ProjectStore.save` once with
the expected saved version. This uses the current single-file atomic save,
not a loop of edition writes. A failed save changes no saved project data.
Discard removes only the candidate.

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
marketplace, and the Chief Director across active projects as
specification-only follow-on proposals. Their earlier
M1b placement is retained, not silently moved into M2. No current
tool-free/disconnected adapter is represented as an owning-session bridge.

### Dynamic canvas and session integration — Proposed

The author requires canvas instances to be created at runtime and interactive
in both directions with their owning agent session. Only app-registered types
are available; the model cannot register a type. A type declares whether it
supports multiple instances. This proposal reuses the
installed Copilot SDK 1.0.28 public canvas surface:
`session.rpc.canvas.list`, `listOpen`, `open`, `close`, and `action.invoke`.
The SDK's `createCanvas` declaration defines a provider type, input schema,
actions, `open`, and `onClose`. Demo Creator's registered canvas catalog and
native renderers remain app-owned. Agent actions do not automatically become
UI buttons. A local user edit updates app state without starting an LLM turn;
an explicit message path such as `session.send` starts a turn.

Keep `canvasId` (type), `extensionId` (provider), `instanceId` (panel),
`sessionId` (owner), and project/edition/document IDs separate. Return user
actions as validated typed data to the owning session. Validate the raw JSON
returned by `action.invoke`; do not assume a `{result}` wrapper. Support only
registered, trusted canvas types and declared actions. Preserve unsaved work
when the session or user changes state; reject stale conflicts rather than
overwriting either side.

The installed public types support unavailable/reconnecting, reopening the
same instance, durable recorded/removed canvas state, and resume through
`openCanvases`. They do not declare `CanvasOpenedData.reopen`,
`OpenCanvasInstance.availability`, or a `rehydrate` reason. Do not rely on
those fields. Do not persist transient iframe URLs or replay actions,
mutations, or approvals on restore. The private Copilot host renderer,
iframe, and reconnect behavior remain unknown. The exact relationship between
the current per-request isolated adapter and a longer-lived canvas-owning
session must be resolved without adding conversation history to the
disclosed request implicitly.

The SDK declarations are in
`node_modules\@github\copilot-sdk\dist\generated\rpc.d.ts` lines
9058–9297 and 35421–35462,
`dist\session.d.ts` lines 97–99,
`dist\generated\session-events.d.ts` lines 13974–14345, and
`dist\types.d.ts` lines 2832–2837. Public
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
before distribution. The Microsoft skill does not yet exist, and the exact
`humanize` source and license remain open.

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

Local dictation has a separate proposed process-boundary decision in
[ADR 0012](./0012-local-composer-dictation.md). It inserts editable text only;
it never sends a transcript automatically.

### Wider proposal — Proposed

The proposed wider direction is option 4. It is not accepted by the M1b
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
