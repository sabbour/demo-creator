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

## Governance

- All meaningful changes require team consensus
- Document architectural decisions here
- Keep history focused on work, decisions focused on direction
