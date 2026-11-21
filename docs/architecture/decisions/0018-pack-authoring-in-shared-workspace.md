# ADR 0018: Author Packs with shared chat controls and canvases

**Status:** Accepted on 2026-11-10.

The author approved this direction on 2026-11-10. Implementation and
validation remain Planned.

**Product-wide interaction amendment:** The accepted
[CHAT-69 through CHAT-72](../../specs/chat-and-agent-ui.md#product-wide-interaction-contract--accepted)
contract replaces static workflow forms and the earlier fixed-form fallback.
Detailed synchronization architecture remains open.

**Copilot setup prerequisite — Accepted on 2026-11-16:** CHAT-73 also gates
new or continued component/icon Pack setup. Implementation and acceptance
remain Planned.

**Pack and Demo agent assembly — Proposed on 2026-11-20:** The
[CHAT-77 separation contract](../../specs/chat-and-agent-ui.md#pack-and-demo-agent-separation--proposed)
adds a runtime design to the accepted workspace separation.
Implementation is in the current worktree; proposal approval and full validation
remain Planned.

**Target-browser amendment — Proposed on 2026-11-20:** Pack and Demo receive
the same browser tool interface, including requests that contain no URL. The
agent opens independent browser canvases under its current Pack or Project
owner. Each canvas gets its own native WebView2 host, controller, profile,
debugging endpoint, lifecycle, and page state. Switching hides the previous
host and shows the selected host; it never reloads a URL. The host and agent
control bindings keep the same owner generation across all canvases.
Pack and Demo share desktop viewport presets. Playwright sets the real page
viewport for the active native host, and the renderer letterboxes that host in
the panel without changing page coordinates. Every authorized browser action
shows a short non-interactive indicator in the page and clears it on all exits.
Icon inventory discovery can select and replay category controls, so a full
library is one bounded inventory rather than the current visible category.
When no source or author version exists, the Pack agent selects `1.0.0` as Pack
metadata and must not describe that value as an observed source release.
This amendment remains Proposed, with implementation and acceptance Planned.

**Canvas tool amendment — Proposed on 2026-11-20:** Demo and Pack use the
same model-callable Canvas interface. The host exposes capability discovery,
state reads, and named actions with schema validation and revision checks.
Each invocation resolves only the current Demo editor or Pack owner. Tool
calls update unprotected visible state immediately. Protected capture,
acquisition, rights, validation, build, and acceptance actions return
`approval-required` with validated input and continue through existing host
controls without claiming an approval request exists. This
amendment remains Proposed with acceptance Planned.

## Context

At the time of this decision, Pack creation had its own form and browser
placement. The normal chat panel is hidden on the Pack screen. The author
wants one guided flow:
automatic Pack generation, visible agent work, a live interactive gallery,
and familiar chat for later changes. A reusable Pack must serve more than one
scenario. The reference browser now uses the shared workspace pane in
[ADR 0020](./0020-shared-browser-workspace-pane.md), not its own canvas tab.

[ADR 0008](./0008-chat-with-a2ui-surfaces-and-canvases.md) accepts a bounded
M1b foundation and proposes further SDK canvas and A2UI integration. It does
not yet define a standalone Pack owner with these capabilities. Existing
capture permissions, evidence review, rights checks, and Pack preview
isolation remain separate boundaries.

## Options considered

| Option | Benefits | Costs and limits |
| --- | --- | --- |
| Keep the separate Pack form and buttons | No new workspace integration | The author must coordinate steps and cannot follow agent work in Pack Chat |
| Add Pack ownership to the shared chat controls and canvas shell | One familiar workflow; activity, browser and gallery have clear places | Requires scoped SDK sessions, validated canvas actions, lifecycle tests, and an isolated gallery |
| Let generated Pack code control app chat or browser | Fewer boundaries to implement | Untrusted code could gain host authority; reject this option |

For the proposed assembly amendment, keep the current inline workflow
instructions, enable repository and user configuration discovery, or load
app-owned standard-format assets explicitly. Inline instructions avoid a
loader but keep role and task changes coupled. General discovery can load
unreviewed profiles or skills. Explicit loading is the proposed option:
it adds a small loader and packaging checks and keeps the host in control.

## Decision

Use a Pack-owned workspace with its own chat surface and conversation. Pack
and Project reuse chat components and controls, including the composer,
messages, inline approvals, A2UI rendering, and Canvas actions, along with the
canvas shell and Fluent interaction vocabulary. Each has separate session
ownership, history, prompt, and tools; neither implicitly supplies its
conversation or context to the other. Both can drive their authorized
Canvases and render A2UI. Main owns the Pack
identity, candidate revisions, task lifecycle, permissions, and persistence.
A Pack creation run starts from the author's explicit Create action and uses
a Pack-specific system prompt and bounded tools. Pack Chat shows
actual events from that run, not invented progress.

Register Pack gallery and references through the existing proposed SDK canvas
integration where supported. The shared app browser pane is a host-owned
native surface, not an SDK canvas or the isolated gallery. The app owns its
renderer, pane lifecycle, and action authorization. The gallery uses
ADR 0017's accepted isolated helper by default.
ADR 0017's scoped revision of 2026-11-11 also retains
explicitly selected non-isolated preview as an ordinary Windows process with
no containment. Canvas registration does not transfer SDK or app authority
to that code.

Use the bounded A2UI profile for validated, app-rendered interactive chat
surfaces. Any Pack-specific component or action needs an explicit catalog
extension and the same host validation and approval gates. A2UI is not an
SDK canvas protocol and cannot grant capture, edit, or acceptance authority.
The accepted CHAT-57 question surface may start a disclosed model request
only when the author explicitly activates a host-bound answer control.
Do not relabel existing native cards as A2UI.

Apply the accepted product-wide interaction contract to Pack action
placements. New Pack opens Pack Chat. Fixed host Create confirms the
current Pack Canvas scope. Reference, icon collection, capture, and rights
data collection use contextual A2UI and two-way-bound Canvas state.
Fixed add/remove/open and approval actions keep their approved roles.
Unavailable A2UI data collection pauses the affected workflow and preserves
work instead of opening a static fallback form.
CHAT-73 requires connected Copilot for setup advancement and a visible
connection-required reason while disconnected. Preserve existing local
draft editing, saving/recovery, deterministic validation, and icon packaging
under their existing gates; no artificial model request is required for
those local operations. Reconnection needs deliberate continuation with
current state and approvals, not replayed creation or acceptance.
App-owned browser navigation, takeover, return, and close remain host
controls. Questions and refinement use Pack Chat/A2UI; Send, Stop, and
attachments reuse fixed Chat controls.

Keep target select/remove as fixed gallery/list controls with a revision-bound
Chat chip. Put draft change acceptance or rejection on an inline Pack Chat
card. Bind fixture, theme, and scale edits from A2UI and gallery Canvas
controls to the same task state. Use
contextual A2UI for validate/retry and a fixed **Review findings** control in
the candidate header. Library acceptance stays fixed in the candidate
header, with exact-version review reflected in Canvas and the existing
hash-bound validation gates.
Save, discard, close, and delete remain fixed host controls. Required one-time
confirmations are inline, never modal; destructive consent is never remembered.
The host validates and authorizes A2UI actions. These placements do not merge
Pack and Project conversations or weaken their Canvas, permission, and
acceptance boundaries. Implementation and validation remain Planned; the
[Pack specification](../../specs/product-packs.md#unified-pack-authoring-experience-accepted)
defines the complete placement contract.

Pack Canvas edits and Chat/A2UI answers update the same app-owned task
state. The agent receives permitted edits before its next action under
CHAT-70. Preserve separate Pack/Project ownership and immutable request
disclosure; pause stale dependent work rather than silently changing an
active request or discarding newer author edits.

This accepts a Pack-scoped extension to ADR 0008's later canvas/session
design, not a change to its accepted M1b foundation. Preserve its one explicit
Send per SDK owner, disclosure, stale-binding, and cleanup rules. Creation
may perform bounded tool exchanges within its disclosed request; later chat
Sends use a new owner. Newly selected evidence follows existing review rules,
and protected actions keep their own approvals. Normal Send authorizes its
disclosed model request without a second approval. The
[Pack specification](../../specs/product-packs.md#pack-creator-workflow-accepted)
defines the interaction and failure states.

### Pack and Demo agent assembly — Proposed

The host assembles one Copilot SDK owner for each disclosed request. Keep
the existing workspace owners and activity contract in
[ADR 0008](./0008-chat-with-a2ui-surfaces-and-canvases.md#shared-chat-control-and-activity--proposed).
Use these separate assets and runtime inputs:

1. **Profiles and system instructions.** Use the
   [GitHub Copilot custom-agent profile convention](https://docs.github.com/en/copilot/reference/custom-agents-configuration):
   a `*.agent.md` file with YAML front matter and a Markdown role prompt.
   Ship `pack.agent.md` and `demo.agent.md` under the app's `agents/` resource
   directory, not in the author's project or in this repository's development
   agent directory. In the Electron main process, parse and validate the
   selected file. Map the display name and description to `CustomAgentConfig`
   and the Markdown body to `prompt`. Use stable SDK names `pack` and `demo`.
   Call `createSession` with `customAgents: [profile]` and `agent: profile.name`;
   passing the file path is not a substitute for the config object. Keep
   shared app instructions in a separate `system.md` asset for
   `systemMessage` in the existing `customize` mode. Keep environment context
   removed and repository/user instruction discovery off. Do not apply
   profile front matter as SDK configuration. The host owns the model,
   reasoning effort, tool allowlist, and skill choices.
2. **Task prompts and structured outputs.** Store task prompt templates in
   `tasks/`, separate from role prompts and reusable skills. The host maps the
   authorized workflow to a template and its existing request and response
   schemas. Bind current task IDs and revisions before disclosure. Pass only
   the disclosed data in the Send prompt and permitted attachments. Send once
   per owner. For structured tasks, retain the typed SDK
   `sendAndWait(options, schema, timeout)` path and host validation against
   the owning task and revision. The schema shapes the response; approval
   and persistence remain host actions. Keep the live text path for
   conversational replies.
3. **Skills.** Package reusable procedures as
   [Agent Skills](https://agentskills.io/specification) under
   `skills/<name>/SKILL.md`. For a task with approved skills, set
   `enableSkills: true` and pass only its explicit, absolute
   `skillDirectories` containing the eligible set. Use
   `includedBuiltinSkills: []` in the empty runtime. Remove the current blanket
   `disabledSkills` setting only on the skill-enabled route. Preserve named
   and managed disables. Keep skills
   off for other requests. The installed SDK supports eager startup loading
   by name through `CustomAgentConfig.skills`. Use that for explicitly chosen
   required skills. Discovery alone does not activate a skill. Keep
   on-demand activation off until the pinned runtime proves which exact
   built-in tool, if any, it needs and that the tool works within the same
   permissions. Do not weaken the built-in deny rule to make discovery work.
4. **Packaged paths.** Keep app-owned assets in `resources/agent-runtime/`
   for development. Copy that directory as an Electron build resource outside
   `app.asar`; resolve it from `process.resourcesPath` in the Windows package.
   Give the SDK real filesystem paths for skill roots. Resolve development
   assets from the application root, not the current working directory. Load
   no assets from user-writable workspace paths or names supplied by a
   model or renderer. A missing or invalid required asset blocks the affected
   request before Send.
5. **Tools and authorization.** Register local handlers directly with the
   SDK session's `tools`; local operations do not require Model Context
   Protocol (MCP) servers. Derive a source-qualified `availableTools`
   allowlist (`custom:<name>`) from the request's authorized capabilities.
   Keep `builtin:*` and `mcp:*` excluded and use `availableTools: []` when
   no tools are authorized. Do not rely on profile metadata or tool
   visibility as permission. Each handler uses the host-owned request
   binding to validate arguments, owner, task, target, revision, cancellation,
   and required approval at the point of effect. Limit tool results to the
   approved disclosure; if the next action needs newly selected evidence or
   changed inputs, pause for a fresh disclosed request or applicable approval.
   Pack target opening starts from the agent tool call. Main validates the
   HTTP or HTTPS URL, opens or reuses the current Pack-owned reference browser,
   navigates it, and transfers agent control. Every CDP
   tab stays under the same Pack owner and appears in the existing Browser
   canvas. Shared browser tools open, list, switch, and close agent-created
   tabs within the caller's Pack or Project owner.
   A fixed four-tab limit rejects further opens. The agent never receives
   browser authority for Demo or another Pack owner. Sign-in and other
   credential input stay with the author. Source and acquisition proposals
   retain the inspected page URL, and protected effects still wait for host
   confirmation.
6. **Activity and cleanup.** Map SDK reply deltas and tool lifecycle events
   to ordered events on the host's agent, request, conversation, and revision
   binding. Use safe labels, not raw tool arguments or skill contents.
   Use `skill.invoked` when emitted for that request; do not infer activation
   from the skill inventory. Drop stale results or events and release
   handlers and the session on completion, failure, or cancellation. Keep
   the original conversation's Stop and partial-reply behavior.

The installed `@github/copilot-sdk` 1.0.28 declarations and client code
support these config and send options. Before enabling the new routes, verify
profile selection, exact tool visibility, and required-skill loading in the
bundled Windows runtime with the deny rules in place. Check whether eager
loading produces usable per-request activation evidence. If it does not,
show no activation claim; if a task cannot establish required skill loading
under those restrictions, do not enable that task on the new route.

This amendment leaves
[ADR 0010's description-only M1 drafting](./0010-m1-electron-and-copilot-sdk.md)
on its separate fixed-instruction, no-tools, no-skills path. It leaves public
source discovery, provider choice, and query disclosure in the
[Pack specification](../../specs/product-packs.md).

## Consequences

The author can follow one task without coordinating separate generation
buttons. The app must distinguish authentic progress, local candidate
changes, reviewed evidence, and accepted library versions. SDK canvas and
A2UI support are dependencies, not proof of implementation.
Native browser pane ownership, layout, and gallery embedding need platform
tests.
When the SDK, browser, model, or isolation is unavailable, the workspace
must preserve work and explain the next permitted action; it must not use a
less isolated fallback. Non-isolated preview requires the author's explicit
selection under ADR 0017 and PACK-28; an isolation failure never selects it.
Those documents record the shared selection controls, warning, and
session-only reset rule. Every app start begins in isolated mode, even with
an existing saved `enabled:false` preference.

## Related decisions

- [ADR 0004: Build product packs from live product captures](./0004-packs-built-from-live-product-captures.md)
- [ADR 0008: Steer demos through chat with A2UI surfaces and canvases](./0008-chat-with-a2ui-surfaces-and-canvases.md)
- [ADR 0010: Use Electron and the official Copilot SDK for M1 authoring](./0010-m1-electron-and-copilot-sdk.md)
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
- [ADR 0017: Show an isolated interactive Pack gallery](./0017-isolated-pack-preview-helper.md)
- [Architecture overview](../overview.md)
