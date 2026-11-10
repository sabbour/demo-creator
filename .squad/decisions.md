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

## Governance

- All meaningful changes require team consensus
- Document architectural decisions here
- Keep history focused on work, decisions focused on direction