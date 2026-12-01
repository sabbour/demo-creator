# ADR 0023: Author Resources in the shared Chat and Browser workspace

**Status:** Proposed.

**Date:** 2026-11-23

The [accepted conversation ownership amendment](./0008-chat-with-a2ui-surfaces-and-canvases.md#conversation-ownership-and-canvas-routing--accepted)
assigns new Resource authoring and saved Resources to Library. The workflow
below remains Proposed.

## Context

The Resources page uses a separate input for URLs, file Browse, paste, and
drop. Intake adds project references, then runs metadata enrichment. A URL
and its public metadata do not describe the steps or visible state of a live
workflow. Pack creation already uses Chat to gather intent, open a visible
browser target, present choices, and build a draft beside the conversation.
Library Resource creation needs that experience with the same evidence rules.

## Options considered

| Choice | Option | Trade-off |
| --- | --- | --- |
| Authoring surface | Keep the Resources form and add a browser button | Preserves the import path, but still splits intent, evidence, and review across controls. |
| Authoring surface | Move Browse, paste, and drop to the shared composer | Lets the author give instructions and select inputs together. Main must stage selected inputs and keep drafts separate from saved Library Resources. |
| Agent identity | Add a task mode to Demo or Pack | Saves one profile file, but puts Resource authority on a profile used for story edits or Pack builds. Each dispatch must still distinguish the tasks and their permissions. |
| Agent identity | Add a dedicated `resource` profile | Makes the role and tool allowlist explicit. Adds one packaged profile and a separate conversation, while reusing the runtime and UI. |
| Build boundary | Use typed host tools for reference assembly | Reuses file validation, evidence preparation, and save validation. Each tool has a narrow input and a predictable output. |
| Build boundary | Use Microsoft eXecution Containers (MXC) for all Resource processing | Isolates flexible script execution, but adds staging and startup overhead to fixed operations. The host still owns browser access, model disclosure, and Library saves. |

## Decision

Use a dedicated `resource` agent in the Library Resources workspace.
Reuse Pack's shared composer, streaming activity, single `#chat-send` Stop
button, structured choice and approval cards, and draft preview pattern. Use
the same structured-output model filter and versioned two-way Chat and Canvas
state. Move file selection, paste, and drop to Resource Chat attachments.

For a web target, the agent opens or reuses a visible tab in the existing
host-owned WebView2 Browser pane. Reuse the Windows single sign-on profile,
viewport presets, and the sharing glow. Main owns access to each exact origin
and asks through the native browser-origin dialog for the active Resource
session. Require origin approval when opening or reusing a tab. Main stops the
operation when approval is missing, denied, or unavailable. While sharing and
approval are active, the agent inspects both signed-in and signed-out pages
through the same on-device text redaction and navigation guards. The author
takes over for sign-in, text entry, and site changes.

Separate live observation from sealed evidence and library acceptance.
Capture full viewport text and images locally under the Resource draft,
without creating a placeholder reference. A fresh, disclosed Send supplies
the exact selected evidence. Main saves the accepted Resource in Library
with its approved summaries and sanitized provenance in versioned workflow
metadata. Browser viewport PNGs stay in memory. Apply the existing local
file validation and safe copy rules when adopting author-selected files.

Put new inspection, extraction, enrichment, and building behavior in
reusable, typed agent tools and packaged Agent Skills. Main assembles the
profile, task, skills, and exact tool allowlist. The UI displays state and
dispatches author actions. Use fixed host tools for the initial structured
build. Any task-authored or build script runs in an offline, per-call MXC
worker under ADR 0022's isolation rules. Main stages inputs, validates
outputs, and rejects the script call when isolation is unavailable.

This proposal amends ADR 0011 for Resource creation. It replaces static
intake with Resource Chat and adds a scoped tool-enabled Resource authoring
turn; ADR 0011's existing no-tools rule still governs the request paths it
defined. Existing `DemoProject.references`, edition links by reference ID,
and Project Save keep their current behavior. How Projects link to Library
Resources remains an
[open question](../../specs/chat-and-agent-ui.md#open-questions-and-decisions).
Main validates Library saves. Keep `.docx` inert and supply
original bytes for native interpretation under a supported SDK and model
contract, separate from evidence extraction. Keep hash-verified FFprobe and
FFmpeg extraction local until the author Sends selected frames or OCR text.
Azure Speech retains its separate cloud approval. Keep bounded
representations, purpose-specific outbound disclosure, and the default-ON
title and description enrichment policy. Live inspection is separate from
anonymous link metadata and story context supply.

## Consequences

- Web, file, and clipboard inputs share one authoring path. Successful
  drafts survive a blocked browser step or a failed enrichment request.
- A separate agent and versioned draft bind each tool result, approval,
  attachment, and preview to the correct Library draft and request. Main must
  reject stale results when the author changes the draft or leaves the task.
- The first version needs no Resource script runner. Fixed tools assemble
  structured data; the Resource Canvas renders it without executing it.

## Related decisions

- [ADR 0008](./0008-chat-with-a2ui-surfaces-and-canvases.md): Use agent-generated
  UI (A2UI) and shared, versioned task state. An author edit during a turn
  stops the turn and waits for a fresh Send.
- [ADR 0011](./0011-bounded-resource-context-and-enrichment.md): Retain the
  bounded data rules and existing Project reference behavior.
- [ADR 0014](./0014-authenticated-reference-capture.md): Retain the native
  browser, author sign-in, and reviewed snapshot boundary.
- [ADR 0016](./0016-local-portable-permission-policy.md): Keep scoped operation
  decisions in Main.
- [ADR 0018](./0018-pack-authoring-in-shared-workspace.md): Reuse Pack's
  workspace interaction and packaged agent assembly.
- [ADR 0019](./0019-main-owned-live-browser-control.md): Reuse Main's Playwright
  connection to the existing WebView2 browser.
- [ADR 0020](./0020-shared-browser-workspace-pane.md): Keep the Browser beside
  the active Canvas.
- [ADR 0022](./0022-mxc-sandboxed-pack-agent-tools.md): Keep script execution
  in an offline worker with a write boundary.
- [Resource authoring requirements](../../specs/demo-authoring-pipeline.md#resource-authoring-in-chat--proposed)
  and [Resource Chat requirements](../../specs/chat-and-agent-ui.md#resource-chat--proposed)
  define the tools, user flow, and acceptance criteria.
- [Architecture overview](../overview.md#9-architecture-decisions) indexes
  this decision.
