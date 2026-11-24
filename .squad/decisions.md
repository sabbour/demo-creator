# Squad Decisions

## Active Decisions

### 2026-11-03: Require template-based specifications, ADRs, and documentation

**By:** sabbour (user directive)
**What:** The Lead creates or updates a template-based specification or ADR for each proposal or decision. All team members use `docs/authoring/templates` for documentation. Tracked repository instructions and charters enforce this; runtime memory alone is not sufficient.
**References:** `docs/authoring/README.md`, `.squad/agents/lead/charter.md`

### 2026-11-09: Permissions apply AI changes without extra steps

**By:** sabbour (user directive)
**What:** When a permission matches, the app applies AI changes without an Apply click. The extra page-preview confirmation and the manual sandbox (`runtimeAcceptance`) setting are removed. The policy decides what to do for each sandbox warning.
**References:** `docs/specs/scoped-permissions.md`, commits `e57f778`, `6583302`, `8f59eaf`

### 2026-11-09: No automatic image redaction in browser capture

**By:** sabbour (user directive)
**What:** Browser capture does not redact screenshots automatically. Captured images go to preview and Send without changes. Text exclusions stay. Authors can use the manual Redact mark tool.
**References:** `docs/specs/live-capture-browser.md`, ADR 0014

### 2026-11-09: Discard the M2.1 five-contract approval gate

**By:** sabbour (user directive)
**What:** The old M2 decision that the M2.1 gate needs five contract approvals is discarded. It is not an active rule.

### 2026-11-17T03-11-07: Accepted Pack versions must increase

**By:** Ahmed Sabbour (via Copilot)
**What:** Accepted Pack versions must increase
**References:** `docs/specs/product-packs.md`
**Why:**

#### 2026-11-16: Accepted Pack versions must increase
**By:** Ahmed Sabbour (user decision)
**What:** Do not accept a Pack version lower than the latest accepted version, including a lower maintenance version such as 1.0.1 after 2.0.0. The accepted version must be newer than the latest.
**Why:** The user answered "no" to whether a lower maintenance version can be accepted. The existing implementation already rejects lower versions; keep that rule and document it in the existing Pack specification.

### 2026-11-17T07-55-17: Make Pack creation agent-led with A2UI and Canvas reflection

**By:** Ahmed Sabbour (via Copilot)
**What:** Make Pack creation agent-led with A2UI and Canvas reflection
**References:** `docs/specs/product-packs.md`, M2.x Pack creation UI
**Why:** Approved product direction: Pack creation starts in Pack Chat, not a blocking setup form. The agent gathers the product name, intended surfaces, and reference URLs conversationally with A2UI interactions. It reflects confirmed answers into the Pack Canvas before creating the draft. The agent asks for missing or ambiguous information instead of requiring a rigid surface list. Source: user response, “Yes, agent led, A2UI on Chat and reflect into the Canvas. This current form is ugly terible.”

### 2026-11-17T08-35-43: Make all Demo Creator input agent-led with two-way A2UI and Canvas binding

**By:** Ahmed Sabbour (via Copilot)
**What:** Make all Demo Creator input agent-led with two-way A2UI and Canvas binding
**References:** `docs/specs/chat-and-agent-ui.md`, `docs/specs/product-packs.md`
**Why:** Product-wide requirement: Demo Creator has no static forms. All user input and workflow setup use A2UI in Chat and appear in the relevant Canvas. Canvases are two-way bound: Canvas edits update shared task state, and the agent receives those edits before its next action. Apply this across the app, not only Pack Creator. Preserve host-enforced permissions and approvals; a Canvas edit does not grant permission unless the existing contract says it does. Source: user instruction, “There should be no forms in this app. Everything should be driven via A2UI that reflect into Canvas, and a Canvas is a two way binding that could be updated and the agent is aware of it. Everything. No static forms.”

### 2026-11-17T08-55-13: Require Copilot for setup workflows

**By:** Ahmed Sabbour (via Copilot)
**What:** Require Copilot for setup workflows
**References:** `docs/specs/chat-and-agent-ui.md`, `docs/specs/product-packs.md`, `docs/specs/architecture/overview.md`
**Why:** When Copilot is disconnected, setup workflows require Copilot and cannot proceed through host-authored A2UI alone. The interface must show that Copilot must be connected. Keep the broader two-way A2UI/Canvas contract and preserve existing local editing and deterministic checks unless another approved decision changes them. Source: user selected “Require Copilot for setup.”

### 2026-11-17T09-32-39: Require a fresh Send after an edit during agent work

**By:** Ahmed Sabbour (via Copilot)
**What:** Require a fresh Send after an edit during agent work
**References:** `docs/specs/chat-and-agent-ui.md`, `docs/architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md`
**Why:** For a Canvas edit while an agent request is running, the user chose “Wait for my Send (Recommended).” Update shared task state immediately, stop the affected request, preserve the edit, and wait for an explicit Send of the current permitted state before the agent continues. Do not send the update automatically. This product behavior does not by itself approve a synchronization implementation.

### 2026-11-17T09-37-30: Use one shared versioned state for Chat and Canvas

**By:** Ahmed Sabbour (via Copilot)
**What:** Use one shared versioned state for Chat and Canvas
**References:** `docs/specs/chat-and-agent-ui.md`, `docs/architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md`
**Why:** The user chose “Use shared state (Recommended)” for Chat and Canvas. Both use one shared, versioned task state; preserve conflicting edits for the author to resolve, and provide current permitted state to the agent when the author Sends. Together with decision 730e0249-b600-4d46-8961-0c8f1e3d58c0, an edit during a running request stops the affected request and waits for a new Send. This approves those product and architecture choices, not unrelated implementation details or acceptance claims.

### 2026-11-23T01:24:52.244-08:00: User directive

**By:** Ahmed Sabbour (via Copilot)
**What:** Chat requests do not use an automatic inactivity or request timer; the user stops a chat explicitly with the Stop button.
**Why:** User request — captured for team memory

#### 2026-11-23T02:04:47.867-08:00: User directive

**By:** sabbour (via Copilot)
**What:** Always approve running the Pack Chat test.
**Why:** User request — captured for team memory

### 2026-11-23T02:48:47.289-08:00: Single Stop button in Chat composer

**By:** Ahmed Sabbour (via Copilot)
**What:** Do not show a separate "Stop response" button in the chat status banner or progress card. Use only the Stop button inside the chat input bar (`#chat-send`) to stop an active Chat or Pack Chat request.
**Why:** User request — "btw I don't need a stop response button, there is a stop button in the chat"

### 2026-11-23T20:00:37.352-08:00: Resource creation experience matches Pack creation

**By:** Ahmed Sabbour (via Copilot)
**What:** Resource creation must use the same chat-driven experience as Pack creation instead of a form-based flow.
**Why:** User request — captured for team memory

### 2026-11-23T20:02:00.000-08:00: Resource creation browser inspection and tool/skill architecture

**By:** Ahmed Sabbour (via Copilot)
**What:** Resource creation must match the chat-driven Pack creation experience instead of using a form, open a browser to inspect and build Resources, and implement any new Resource logic as reusable agent tools and skills rather than hardcoded flow logic.
**Why:** User directive — keeps Resource creation aligned with Pack creation and tool/skill extensibility.

### 2026-11-24T00-45-25: Hide Copilot models without native structured-output support

**By:** Ahmed Sabbour (user decision)
**What:** Demo Creator hides Copilot models that do not advertise native structured-output support (`capabilities.supports.structured_outputs === true`) and exposes only models where Copilot enforces `response_format` JSON Schemas.
**References:** `src/main/copilot.ts`, `docs/specs/chat-and-agent-ui.md`
**Why:** Every Demo Creator Copilot turn relies on `responseFormat` (`json_schema`). Copilot's native runtime (`runtime.node`) silently drops `response_format` when `capabilities.supports.structured_outputs` is not `true`. The user selected "Hide models without native structured output"; Gemini models remain hidden until Copilot enables native structured output for them.

#### 2026-11-23T20:13:38.371-08:00: Proposed ADR 0023: Author Resources in Chat with the shared Browser
**By:** Lead
**What:** Replace the Resource intake form with Pack-style Chat, a dedicated `resource` agent, and a live Resource Canvas. Reuse the project WebView2 pane, Windows single sign-on, and viewport presets. Require an active Resource-session share and native approval for each exact origin, including first open, reused tabs, navigation, and redirects. Missing approval infrastructure blocks access and reports an unavailable dialog, not a denial. Apply on-device redaction to every model-facing browser result and enforce inspection and navigation click guards in Main.
**Why:** Authors need live inspection of signed-in and signed-out pages to build Resources. Keep that shared-browser experience while separating live observations, evidence disclosure, and library acceptance.
**References:** [ADR 0023](../../../docs/architecture/decisions/0023-resource-authoring-in-shared-workspace.md), [Resource pipeline](../../../docs/specs/demo-authoring-pipeline.md#resource-authoring-in-chat--proposed), [Resource Chat](../../../docs/specs/chat-and-agent-ui.md#resource-chat--proposed), [Architecture overview](../../../docs/architecture/overview.md#9-architecture-decisions).

Capture sealed Browser evidence under the unsaved draft with CAP-22 and CAP-23. Keep viewport PNGs off disk and send selected sealed bytes and their SHA-256 through a fresh disclosed Send. Save approved step summaries and sanitized provenance in optional versioned `Reference.workflow` metadata. Keep hash-verified video extraction local until a fresh disclosed Send selects frames or OCR text; Azure Speech retains separate approval. Keep `.docx` inert and use its separate original-byte attachment route. A scope or refinement card starts one disclosed follow-up with already-disclosed inputs. Review, preview, and library acceptance run locally. Fixed tools build the first version; any task-authored or build scripts run in offline Microsoft eXecution Containers (MXC).

**Implementation owners:**
- **Pipeline:** Own versioned draft and `Reference.workflow` schemas, Resource profile, task and authoring skill, fixed Resource and Canvas tools, enrichment, card dispatch, and the library save handoff.
- **Integrations:** Own the browser skill and Main's origin gate, navigation guards, live redaction, and draft capture route. Supply safe evidence handles and enforce offline MXC for future scripts.
- **Experience:** Own Resource Chat, attachments, Stop, inline choices, and Canvas review and preview. Reuse the native approval dialog and show active sharing state.
- **Quality:** Own planned fixture and packaged Windows acceptance for consent, redaction, click guards, exact evidence dispatch, card replay, local video and Word routes, and YAML compatibility without Browser PNGs on disk.

**Decision:** ADR 0023 remains Proposed. Acceptance is Planned.

#### 2026-11-24T03:48:48.428-08:00: One website approval per site per Pack

**By:** Ahmed Sabbour (user decision)
**What:** Use one approval per external website per Pack ("One approval per site per Pack"). Approving a site once in Chat covers opening the site, loading its redirects and asset/CDN hosts, discovering icons or components, downloading Pack files, and reopening the Pack later. Do not show repeated browser-origin modals across setup, workspace transition, or draft reopen, and do not show a second download approval card for an already-approved Pack source.
**References:** `docs/specs/product-packs.md`, `docs/specs/sandboxed-pack-agent-tools.md`, `src/main/browser-agent-control.ts`, `src/main/pack-creator-workspace.ts`
**Why:** User selected "One approval per site per Pack (Recommended)" to eliminate repeated browser and download prompts while keeping one host-enforced permission check per site per Pack.

#### 2026-11-24T11:07:23.692-08:00: User directive — Finish iconcloud.design Icon Pack end-to-end before Azure Portal
**By:** Ahmed Sabbour (via Copilot)
**What:** Do not run synthetic throwaway component pack scenarios (such as Contoso dashboard). First make sure generating an icon set Pack from `https://iconcloud.design` works completely end-to-end; move to the next scenario (`Azure Portal`) after `iconcloud.design` succeeds.
**Why:** User request — captured for team memory

## Governance

- All meaningful changes require team consensus
- Document architectural decisions here
- Keep history focused on work, decisions focused on direction
