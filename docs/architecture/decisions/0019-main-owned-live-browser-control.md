# ADR 0019: Control a shared WebView2 page with Playwright

**Status:** Accepted on 2026-11-11.

## Context

The author approved the normal Browser tab, its navigation controls, and the
one-off **Add page to Chat** snapshot flow. The author also requested live
agent control and chose Playwright, following VS Code's automation approach.
Demo Creator must keep its existing WebView2 page. It must not open a second
agent browser.

VS Code uses `playwright-core` with `chromium.connectOverCDP`. Its Electron
implementation routes CDP through the owned view's `webContents.debugger`.
Demo Creator's native WebView2 host does not provide that Electron transport.
This implementation gives WebView2 a loopback remote-debugging port and lets
the main process connect Playwright to the existing page. It does not launch a
replacement browser.

The port is active for the lifetime of the browser, including when agent
sharing is off. A local process that can reach the port can use the browser's
CDP endpoint. **Stop sharing disconnects Demo Creator's Playwright client; it
does not close the endpoint.** Sharing controls Demo Creator's agent tools,
not access by other local processes. This is a known security limit of the
chosen WebView2 transport.

## Options considered

1. **Keep snapshot-only capture.** This avoids a debugging endpoint but does
   not provide the requested live browser control.
2. **Add typed browser actions through WebView2's native CDP API.** This avoids
   a general Playwright connection, but requires Demo Creator to implement
   element discovery, action waits, and protocol handling. It would duplicate
   behavior already provided by Playwright.
3. **Attach Playwright to the existing WebView2 page.** This reuses the real
   browser and Playwright's locator and action APIs. The remote-debugging port
   gives other local processes access while the browser is open.
4. **Open a separate agent browser.** This would split the author's page and
   sign-in state from the agent's page, against the request to keep the current
   browser.

## Decision

Use `playwright-core` and `chromium.connectOverCDP` to control the existing
WebView2 page. The main process owns the Playwright connection and exposes only
the declared browser tools to chat requests while the author shares a page.
The renderer does not receive a CDP endpoint or protocol access.

Sharing is off by default. The author can share one browser page, stop sharing,
or take control from the Browser tab. The browser tools are limited to
`browser_snapshot`, `browser_click`, `browser_type`, `browser_press`,
`browser_scroll`, and `browser_navigate`. A share accepts one open HTTP or
HTTPS page. Sharing stays on through HTTP or HTTPS origin changes, including
sign-in redirects.

While sharing is on, the agent can use all six tools without asking. The tools
reject password fields and fields marked for common credentials, one-time codes,
or payment details. These checks cannot identify every possible secret field.
Actions can change page data or send it to an external service.

Only chat and chat-batch requests receive these tools, and only while a page is
shared. Tool handlers capture the sharing generation so old tools cannot use a
later share. Stop sharing, take-over, browser close, and window close end tool
access and cancel chat work. A disconnected Playwright client leaves the
author's WebView2 page open. An action that has already run cannot be recalled
or undone by revocation.

The loopback endpoint remains active while the browser is open, even when
sharing is off. Users must see this limitation before sharing. Credential
fields remain blocked.

## Consequences

- The author and agent use the same WebView2 page.
- `playwright-core` is a runtime dependency and remains an external import in
  the main-process bundle.
- The native host opens a loopback debugging endpoint for each project or Pack
  browser. Any local process that can reach this endpoint may use CDP while the
  browser is open. Stopping agent sharing does not remove this access.
- Sharing does not send page content by itself. A later chat request can read
  the page through `browser_snapshot`.
- Sharing gives the agent permission to act on the current page without asking.
  A click, text entry, key press, or navigation can change an external service.
  Demo Creator cannot undo an action that has already run.
- This choice does not establish release readiness. The acceptance criteria
  and deployment checks remain in
  [CAP-25](../../specs/live-capture-browser.md#cap-25-live-agent-control-of-a-shared-page--accepted-on-2026-11-11).

## Related decisions

- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
  remains the WebView2 and profile boundary. This decision does not change its
  accepted fixture-only debugger permission.
- [ADR 0010: Electron and Copilot SDK](./0010-m1-electron-and-copilot-sdk.md)
  remains the application/runtime choice. Description-only requests stay
  tool-free.
- [ADR 0016: Local permission policy](./0016-local-portable-permission-policy.md)
  remains the authorization pattern for capabilities outside this browser
  tool set.
- [Live capture browser specification](../../specs/live-capture-browser.md)
  defines the CAP-25 behavior and validation criteria.
- [Architecture overview](../overview.md#9-architecture-decisions) indexes
  this decision.
