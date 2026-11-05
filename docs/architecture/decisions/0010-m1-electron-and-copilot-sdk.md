# ADR 0010: Use Electron and the official Copilot SDK for M1 authoring

**Status:** Accepted for the author's explicit M1 desktop and generation
choices below. The current worktree has an Electron implementation. The
Windows directory package built and launched; fake-SDK tests cover request
and configuration behavior. A source-runtime SDK check verified stored
user sign-in and returned 20 live models. Live generation and full UI
acceptance remain unverified. The Electron smoke covers custom window
controls and dirty-close decisions. Native title-bar dragging, Snap Layout
hover, double-click maximize, and Alt+F4 still need a manual Windows check.
This decision does not approve the wider pipeline or the M2 Pack compatibility
contract.

## Context

M1 needs a Windows desktop workspace for projects, editions, references, and
review of planned story and actions. Its logical Demo schema, local YAML
storage, and reference formats are already approved. The author also chose
model generation with author review rather than manual-only planning.

The author has now approved Electron with TypeScript/Node.js and the official
`@github/copilot-sdk`. Generation must use the current stored Copilot sign-in
and let the author select from the live available-model list. There is no
provider fallback or token configuration.

The central boundary is description-only drafting: the model receives only
`project.description`, fixed system instructions, and the M1 output schema.
Project names, edition descriptions, references, paths, attachments, and the
serialized project are not drafting inputs. A generated candidate cannot
replace a saved plan without explicit author acceptance.

Decision drivers:

- Keep M1 limited to project and edition authoring and story/action planning.
- Reuse stored Copilot sign-in without accepting other credential sources.
- Keep project files and runtime-discovered context out of generation.
- Preserve the saved plan and review state when generation or saving fails.
- Avoid a second provider, full agent runtime, or setup wizard solely for M1.

The author also approved a custom Demo Creator title bar, a safe close flow,
and a close visual direction based on the public references in
[PIPE-M1-UI-6](../../specs/demo-authoring-pipeline.md#m1-authoring-interface).

## Options considered

1. **Electron, TypeScript/Node.js, and the official Copilot SDK.** This is the
   author's selected approach. It supports the Windows authoring workspace
   and the chosen Copilot connection without adding another provider. It
   requires Windows packaging checks and validation of the SDK's credential
   and context controls.
2. **Another Windows desktop shell or a separate model API.** This would need
   a different desktop integration or authentication contract. It is not the
   selected approach and does not justify replacing the approved stack.
3. **Manual-only authoring or provider/token fallback.** Manual editing remains
   available, but manual-only operation would omit the selected generation
   capability. Alternate providers and token configuration would expand M1
   and violate the chosen authentication boundary.

## Decision

Use option 1 for M1: a Windows Electron desktop app written in
TypeScript/Node.js, with the official `@github/copilot-sdk` for generation.
Keep the approved `demo.yaml` storage and HTTP(S) links plus PNG, JPEG, WebP,
SVG, MP4, and WebM references under ADR 0009. Do not change their schema,
ownership, safe-preview, or save/media ordering rules.

Use the author's current stored Copilot sign-in. Preserve that sign-in while
preventing explicit tokens, environment-token authentication, and `gh`
authentication fallback. Do not add a token-entry field or provider
configuration. Missing or expired stored sign-in blocks generation only;
manual editing, validation, saving, and review remain available.

Use `CopilotClient.start`, `getAuthStatus`, and `listModels` to establish
readiness and show the live available-model choices. Use the author's selected
model with a fresh `createSession` for each draft and `sendAndWait` for the
candidate. Do not resume prior conversation state or silently substitute a
model when listing or generation fails.

Run the SDK runtime with an isolated, app-owned empty working directory, not
the project or repository folder. Set `availableTools: []`. Disable built-in
MCP servers, configuration discovery, and skills. Do not load hooks,
additional instructions or instruction files, memory, retrieval, or
attachments. Keep stored Copilot sign-in available while excluding these
context sources.

Only `project.description`, fixed system instructions, and the output schema
may form the generation request. Do not include any other project or edition
data, including names, edition descriptions, reference metadata or content,
paths, attachments, or the whole serialized project. Model output is
untrusted data, not code or permission to act.

These are required outcomes, not a complete SDK configuration example. During
implementation, inspect the actual API and verify the supported controls;
do not invent option names or assume defaults enforce the contract. If a
required credential or context control cannot be enforced, block generation
and report the limitation instead of weakening the boundary.

SDK tool and prompt controls are not an OS sandbox. An empty working directory
and an empty model-tool list do not restrict the runtime process's operating
system permissions or isolate its filesystem and network access. This
decision makes no claim of OS-level containment.

Validate and display a candidate separately from the saved plan. Only explicit
**Accept draft** saves it through the validated project save path, with
`reviewState: draft`. Marking the saved plan reviewed remains a separate
author action. If the saved plan changes after comparison, refresh the
comparison and require renewed acceptance. Discard, request failure, invalid
output, or save failure preserves the last good saved plan and its review
state. The [M1 draft flow](../../specs/demo-authoring-pipeline.md#m1-model-draft-and-author-review)
owns the detailed behavior.

M1 does not include playback, Pack Builder, live capture, or publishing.
Packs, capture, and the first playable preview belong to M2 in the
[approved roadmap](../../specs/milestone-roadmap.md#m2--capture-packs-and-preview).
This decision does not approve M2's unresolved Pack format or compatibility
rules, or the later Decision-1, chat/A2UI, and connection-wizard proposals.

### Custom title bar and close flow

Render the Demo Creator title bar in the app rather than showing the default
title bar. Keep Electron's native window frame so Windows still handles
resizing, Snap Layouts, title-bar double-click, and keyboard shortcuts. Only
the blank title-bar area is draggable; window controls are not.

Expose only separate minimize, maximize/restore, close-request, and
close-response methods through the preload. Check the sender, main frame, and
current app URL in the main process before running a window action. Send
maximize-state changes to the renderer when Electron reports native state
changes.

Route the title-bar close button and native close events through
`BrowserWindow.close()`. If the project is dirty, let the renderer offer
**Save**, **Discard**, and **Cancel**. Keep the window and edits on Cancel or
save failure, and wait for an active save to finish before accepting close.
Do not force-exit the app from a renderer action.

### SDK research baseline

The supplied SDK research identifies:

- [`@github/copilot-sdk` v1.0.28](https://www.npmjs.com/package/@github/copilot-sdk/v/1.0.28).
- Source commit
  [`fa108e71ee3025663e0dac20f2a071055d3a6b14`](https://github.com/github/copilot-sdk/tree/fa108e71ee3025663e0dac20f2a071055d3a6b14).
- A bundled Windows runtime and Node.js requirement `^20.19 || >=22.12`.
- `CopilotClient` methods `start`, `getAuthStatus`, `listModels`, and
  `createSession`, plus session method `sendAndWait`.

Use the SDK's bundled Windows runtime for M1. Check that the selected Electron
build meets the SDK's Node.js requirement and that packaging preserves runtime
startup and stored sign-in access. The repository installs this SDK version.
The research baseline documents its API and runtime; it does not prove live
generation or context isolation. Fake-SDK fixtures check the configured
controls. A source-runtime SDK check confirmed stored user authentication and
the live model list; it sent no project data and did not create a generation
session.

## Consequences

- The desktop and model-access choices are settled for M1; they no longer
  require design exploration before implementation.
- Live model selection follows the models available to the stored Copilot
  account rather than a hard-coded model choice.
- A failed Copilot connection has no automatic credential, model, or provider
  fallback. It must not block local authoring or overwrite a saved plan.
- Excluding tools and discovered context limits model input and actions, but
  it does not provide an OS sandbox.
- The Windows package build and welcome-screen launch pass. Fixture tests
  cover authentication-source selection, request shaping, context controls,
  candidate validation, and acceptance/save transitions. The Electron smoke
  covers custom window controls, keyboard activation, state updates, close
  decisions, save failure, and the native close event. A source-runtime check
  verified stored sign-in and returned 20 live models. Live generation and
  native title-bar interactions remain unverified. The specification lists
  the evidence and gaps separately.

## Related decisions

- [ADR 0009: Store M1 projects in a local YAML file](./0009-m1-project-file-layout.md).
  This decision complements ADR 0009; it does not supersede it.
- [Demo authoring pipeline specification](../../specs/demo-authoring-pipeline.md).
- [Demo Creator architecture overview](../overview.md).
- [ADR 0002: LLM generation with decision-model control](./0002-llm-generation-with-decision-model-control.md),
  [ADR 0007: Connections wizard and least-privilege identities](./0007-connections-wizard-and-least-privilege-identities.md),
  and [ADR 0008: Chat with A2UI surfaces and canvases](./0008-chat-with-a2ui-surfaces-and-canvases.md)
  remain wider proposals; their alternatives do not expand the M1 contract.
