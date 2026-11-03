# ADR 0008: Steer demos through chat with A2UI surfaces and canvases

**Status:** Proposed.

## Context

Authors want to steer a demo in their own words, such as "zoom sucks in stage
mode", and have the agent act. The agent must also show more than text: a
choice between options with trade-offs, an approval for a billable action, a
before-and-after still, a gate table, or a render's progress. Some work needs
a persistent editor that both the agent and the author use, such as the
choreography timeline. Earlier hand-built work also showed that background
work that the author can't see goes idle unnoticed.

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

## Decision

Choose option 4. Chat is the primary way to steer. Microsoft-Decision-1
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

- Agent UI is data, not code, so it can be validated, logged, and rendered in
  Demo Creator's own style.
- The agent can drive the same editors the author uses, and both see each
  other's changes.
- The team maintains a component catalog, a function allowlist, and canvas
  contracts, and versions them with the app.
- The A2UI specification is still evolving: v1.0 is a release candidate. The
  app must pin a version and plan for upgrades.
- Whether to use the A2UI renderer libraries or a custom renderer, and whether
  to expose the agent through MCP or A2A, are open questions.

## Related decisions

- [ADR 0001: Compile one story source to the interactive site and the film](./0001-single-source-story-compiles-to-site-and-film.md)
- [ADR 0002: Generate content with language models and make closed-ended calls with a decision model](./0002-llm-generation-with-decision-model-control.md)
- [ADR 0007: Connect services through a wizard with least-privilege identities](./0007-connections-wizard-and-least-privilege-identities.md)
