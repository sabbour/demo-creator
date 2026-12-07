# ADR 0034: Unify browser access and tool approvals under one host-owned Tool permissions Allow-all preference

**Status:** Proposed.
**Acceptance:** Planned.
**Date:** 2026-11-29.

## Context

[ADR 0016](./0016-local-portable-permission-policy.md) governs scoped tool
grants (`network.fetch`, `external.open`, `clipboard.write`, and
`project.apply`), while [ADR 0024](./0024-agent-led-pack-creation-and-single-source-approval.md)
and its accepted site-scope amendment require one explicit **Allow for this
Pack** decision per registrable domain for each Pack. In live icon-collection
tasks such as `iconcloud.design`, repeated browser approval prompts slowed
work or ended before the author clicked.

On 2026-11-29, the product owner initially chose persistent all-sites Pack
access and then corrected the scope: **"browser access is a tool so it should
go under the same allow all for tools."** The app needs one shared **Tool
permissions → Allow all** preference and in-chat control (paired with local
slash commands) covering browser access and other tool approvals together,
separate from chat **Mode** (**Interactive / Plan / Autopilot**), while
preserving existing defaults, technical checks, and separate rights and
publishing approvals.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep per-Pack site approvals (`ADR 0024`) and per-target `PermissionService` grants (`ADR 0016`) with no Allow-all control. | Preserves per-action prompts everywhere, but does not satisfy the author's request for persistent opt-in Allow all across tools and browser access. |
| Keep a separate browser-only all-sites switch alongside `PermissionService` grants. | Splits browser tools from other tool approvals into two disconnected permission controls. Superseded by the user's explicit instruction that browser access is a tool under the same **Allow all** for tools. |
| Add a wildcard grant directly into `permissions.json` or `pack-source-approvals.json`, or store an in-memory-only flag. | Overloading individual grant/site lists risks altering saved per-target grants and per-Pack approval/denial records that must remain intact when turned off; an in-memory flag resets on restart instead of persisting until turned off. |
| Store a dedicated, off-by-default boolean preference in existing host-owned `userData` storage for shared **Tool permissions → Allow all**, evaluated across browser access and tool approvals. | Persists across sessions and restarts until disabled, unifies browser access and tool approvals under one control without deleting saved per-target grants or per-Pack approvals/denials, stays separate from Mode/rights/publishing, and fails closed on storage errors. |

## Decision

Add one dedicated, off-by-default boolean preference in existing host-owned
`userData` preference storage (chosen during implementation) for shared **Tool
permissions → Allow all**. Electron main owns reading, validating, and saving
this preference, and checks it across both `PermissionService` tool approvals
and the Pack browser and download-source gates (`BrowserAgentControl`,
`PackBrowserOwnerAdapter`, and `pack-download-sources`).

- Keep the default **off** (**Default**) so new and existing installations
  continue using per-Pack site approvals (**Allow for this Pack** / **Do not
  allow**) and per-capability/per-target `PermissionService` grants unless the
  author explicitly turns **Allow all** on. A missing setting is normal
  default-off behavior, not a storage error.
- Expose one shared, accessible **Tool permissions** choice inside the in-chat
  menu (separate from the **Interactive / Plan / Autopilot** Mode group,
  matching GitHub Copilot's separated mode and permission menu) and a
  discoverable local chat slash command, rather than placing an Allow-all
  toggle on the application Settings page or overloading per-Pack approval
  cards. Enabling requires explicit confirmation disclosing that tool approvals
  and signed-in browser sessions (Windows SSO and WebView2 cookies) run
  without per-action prompts; chat displays the active mode visibly while
  enabled, and turning **Allow all** off from either the in-chat menu or the
  slash command stays accessible during active requests and applies
  immediately.
- Apply **Tool permissions → Allow all** to browser tool approvals and
  existing shared tool capabilities wherever the shared tool permission policy
  applies, while keeping explicit user browser sharing (**Share** / **Take
  over** / **Stop**), **Interactive**-mode inline Story review (`PERM-9`),
  and separate **rights** and **publishing** approvals intact. How Electron
  main coordinates the shared flag with `policy/permissions.rego` is an
  implementation choice as long as Main remains the sole enforcement
  authority and enforces technical checks before any allow.
- Pair this with discoverable local slash commands and in-chat mode selection
  for **Interactive**, **Plan**, and **Autopilot** under
  [CHAT-43 / CHAT-63](../../specs/chat-and-agent-ui.md#unified-composer),
  keeping the two controls independent: **Autopilot** accepts and saves
  validated Packs automatically
  ([Product Packs](../../specs/product-packs.md#simplified-pack-flow)) without
  turning on **Tool permissions → Allow all**, and **Tool permissions → Allow
  all** never enables **Autopilot**, publishing, or rights declarations.
- Preserve stored intentional per-Pack **Do not allow** denials (recording new
  denials only on explicit author **Do not allow** / **Deny** actions, never
  on cancellation, owner change, unavailable UI, or load errors), override
  prior per-Pack denials while **Allow all** is on without deleting them so
  they regain effect when **Allow all** is turned off, and report previously
  saved denials accurately with an actionable re-allow path when **Allow all**
  is off.
- Preserve `PERM-2` technical checks and MXC probe rules (`PERM-10`), existing
  URL, redirect, frame, and download security checks without adding blocks
  that reject currently supported targets, WebView2/Playwright
  credential-field protections (`ADR 0019`), offline MXC execution
  (`ADR 0022`), manual browser takeover and **Stop**, explicit user **Send**,
  one-time destructive confirmations (`PERM-9`), and separate **rights**,
  **Interactive**/**Plan** Pack acceptance, and **publishing** approvals
  (`ADR 0033`).
- Fail closed: a missing preference defaults to **off** without error;
  unreadable or invalid existing storage keeps **Allow all** **off** and
  reports the error in chat; a failed enable write leaves it **off** in
  memory; and a failed disable write turns it **off** immediately in memory
  while reporting the save error in chat.

The behavioral contract, exclusions, disable rules, failure modes, and planned
acceptance criteria live in
[Scoped permissions (`PERM-11`)](../../specs/scoped-permissions.md#perm-11--shared-tool-permissions-allow-all-proposed),
[Sandboxed Pack agent tools](../../specs/sandboxed-pack-agent-tools.md#all-sites-pack-browser-access-proposed),
[Chat and agent UI](../../specs/chat-and-agent-ui.md#unified-composer),
and [Product Packs](../../specs/product-packs.md#simplified-pack-flow).

## Consequences

- Authors have one consistent **Tool permissions → Allow all** control in chat
  (and slash command) covering browser access and other tool approvals across
  sessions and restarts, instead of a fragmented browser-only switch.
- Separating the in-chat **Mode** choice from **Tool permissions** lets
  **Autopilot** accept and save validated Packs automatically without
  widening tool permissions or bypassing separate publishing and rights
  approvals.
- Because the shared WebView2 profile carries Windows single sign-on (SSO) and
  saved website sessions, turning **Allow all** on exposes signed-in eligible
  websites and covered tool actions without per-action prompts while enabled.
  Clear opt-in disclosure, visible active state in chat, and immediate
  disable behavior mitigate unintended exposure.
- In-chat UI and slash-command wiring, host policy integration, and
  acceptance tests remain **Planned**.

## Related decisions

- [ADR 0045](./0045-sandbox-file-downloads-and-archive-extraction.md) keeps **Tool permissions → Allow all** decisions in Main for sandboxed downloads.
- [ADR 0016: Local portable permission policy](./0016-local-portable-permission-policy.md)
  continues to govern `PermissionService` capabilities separately.
- [ADR 0019: Main-owned live browser control](./0019-main-owned-live-browser-control.md)
  preserves WebView2 Playwright control and credential-field protections.
- [ADR 0022: MXC sandboxed Pack agent tools](./0022-mxc-sandboxed-pack-agent-tools.md)
  keeps workspace tools offline in MXC.
- [ADR 0024: Lead Pack creation from Chat with one approval per site](./0024-agent-led-pack-creation-and-single-source-approval.md)
  remains the default per-Pack site approval behavior.
- [ADR 0027: Share one Browser session and canvas](./0027-reusable-browser-session-and-canvas.md)
  keeps Pack, Project, and Resource browser ownership separate.
- [ADR 0028](./0028-linked-file-icon-sources-and-byte-host-recording.md) and
  [ADR 0029](./0029-bounded-tools-for-download-based-icon-sources.md) keep
  network safety and archive limits active when **Tool permissions → Allow
  all** is on.
- [Architecture overview](../overview.md#9-architecture-decisions).
