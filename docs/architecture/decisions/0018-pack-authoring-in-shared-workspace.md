# ADR 0018: Author Packs with shared chat controls and canvases

**Status:** Accepted on 2026-11-10.

The author approved this direction on 2026-11-10. Implementation and
validation remain Planned.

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

The author approved the Pack action placements. Keep New/Create, reference
add/remove/open, and app-owned browser navigation, takeover, return, and close
as fixed host controls. Use A2UI in Pack Chat for capture, rights, and evidence
where supported, with fixed host fallback. Questions and refinement use Pack
Chat/A2UI; Send, Stop, and attachments reuse fixed Chat controls.

Keep target select/remove as fixed gallery/list controls with a revision-bound
Chat chip. Put draft change acceptance or rejection on an inline Pack Chat
card. Keep fixture, theme, and scale controls fixed in the gallery. Use
contextual A2UI for validate/retry and a fixed **Review findings** control in
the candidate header; library acceptance stays fixed in the candidate header.
Save, discard, close, and delete remain fixed host controls. Required one-time
confirmations are inline, never modal; destructive consent is never remembered.
The host validates and authorizes A2UI actions. These placements do not merge
Pack and Project conversations or weaken their Canvas, permission, and
acceptance boundaries. Implementation and validation remain Planned; the
[Pack specification](../../specs/product-packs.md#unified-pack-authoring-experience-proposed)
defines the complete placement contract.

This accepts a Pack-scoped extension to ADR 0008's later canvas/session
design, not a change to its accepted M1b foundation. Preserve its one explicit
Send per SDK owner, disclosure, stale-binding, and cleanup rules. Creation
may perform bounded tool exchanges within its disclosed request; later chat
Sends use a new owner. Newly selected evidence follows existing review rules,
and protected actions keep their own approvals. Normal Send authorizes its
disclosed model request without a second approval. The
[Pack specification](../../specs/product-packs.md#pack-creator-workflow-proposed)
defines the interaction and failure states.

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
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
- [ADR 0017: Show an isolated interactive Pack gallery](./0017-isolated-pack-preview-helper.md)
- [Architecture overview](../overview.md)
