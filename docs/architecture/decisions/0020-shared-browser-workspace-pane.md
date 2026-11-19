# ADR 0020: Keep the live browser in a shared workspace pane

**Status:** Accepted on 2026-11-11.

## Context

The author needs the live browser during Pack creation, Pack editing, Pack
preview, Resources, and recording preview. The current Browser-only view
cannot serve as a persistent companion to all five tasks.

[CAP-24](../../specs/live-capture-browser.md#cap-24-browser-tab-and-chat-snapshot--accepted-on-2026-11-11)
and ADR 0018 place the browser in its own canvas. ADR 0019 keeps agent control
in main and attaches Playwright to the existing WebView2 page.
The change concerns view lifetime and placement, not a new browser
transport or wider agent permission.

Pack Chat is available in Pack mode. Pack candidate generation does not receive
browser tools. Pack intake and Pack Chat receive the existing browser tools only
while the author shares an eligible Pack-owned page.
The existing browser-open routes require a saved reference.
Pack creation needs a reference-free open bound to its draft workspace,
before a generated candidate exists.

## Options considered

| Option | Benefits | Costs and limits |
| --- | --- | --- |
| Keep the Browser-only canvas | Preserves the accepted placement and adds no shared layout | The author must leave the active task to use the browser. |
| Create a browser in each task view | Makes each view self-contained | Duplicates pages, profiles, history, native hosts, and sharing state. |
| Keep one browser pane in the app workspace shell | Preserves the page beside each task and gives controls one home | Requires shared layout, native focus and clipping checks, and explicit owner transitions. |
| Open a detached browser window | Gives the page more space | Splits the author's work across windows and adds another focus and lifetime boundary. |

## Decision

Keep one shared browser pane in each trusted app window's workspace shell.
Keep its presentation independent of the selected canvas.
Bind the browser to the current Project or Pack owner through main.
Do not share one page or profile across owners or windows.

Keep the existing owned WebView2 host and app-owned profile.
Reuse main-owned Playwright control under ADR 0019.
Switching views under the same owner preserves the browser.
It preserves an eligible share for Project and Pack owners.
Pack Chat can inspect and act on a shared Pack-owned page under the existing
share and revocation controls.
An owner change revokes sharing and closes the old host before replacement.

Use a reference-free open request that starts an owned blank page.
Reuse the existing Project binding or draft Pack workspace owner.
Before Pack workspace creation, show only the pane's local empty state.
Do not start a browser without a verified owner.
Keep workspace creation explicit. Do not save a synthetic reference or
start generation from the browser action.

The pane sits beside the work area, with a stacked layout at narrow widths.
Its fixed app controls use Fluent icons and accessible state text.
Preserve the conditional **Close sign-in window** action as an icon.
Keep the sharing badge visible while agent access continues.
The detailed layout, safety, recovery, and validation requirements belong to
[CAP-26](../../specs/live-capture-browser.md#cap-26-shared-browser-pane-and-icon-controls--approved-on-2026-11-11).

This decision replaces only CAP-24's Browser-only placement and
ADR 0018's browser-canvas placement. The other CAP-24 and CAP-25 contracts
remain unchanged.
It does not supersede either accepted record now.
The capture, normal Send, conversation ownership, and Pack gallery boundaries
remain unchanged.

## Consequences

- The author can keep a live page beside Pack work or recording playback.
- One pane preserves page state without creating a browser per view.
- The renderer must separate pane lifetime from canvas lifetime.
- Native layout must keep the browser within its assigned bounds.
  Keyboard focus, overlays, splitters, and scale changes need native checks.
- No stored split layout, browser expansion, navigation-stop action, new
  keyboard shortcut, or automatic information popover is proposed.
- The browser remains distinct from the generated Pack gallery and recording
  player. Generated code receives no browser or debugging authority.
- ADR 0019's local debugging risk remains unchanged. Stop sharing does not
  close the endpoint. CAP-26 keeps a concise safety line and accessible
  information popover.
- The known Chat cause is a story-only instruction contract despite registered
  browser tools. The specification records it. The bug remains open until
  real Project Chat validation passes.
- All validation remains **Planned**. This record adds no implementation,
  release, deployment, or runtime acceptance evidence.
- CAP-26 and ADR 0020 are accepted. Update the canonical placement references
  and architecture index. Preserve unrelated decision statuses.

## Related decisions

- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
- [ADR 0017: Show an isolated interactive Pack gallery](./0017-isolated-pack-preview-helper.md)
- [ADR 0018: Author Packs with shared chat controls and canvases](./0018-pack-authoring-in-shared-workspace.md)
- [ADR 0019: Control a shared WebView2 page with Playwright](./0019-main-owned-live-browser-control.md)
- [Live capture browser specification](../../specs/live-capture-browser.md)
- [Architecture overview](../overview.md#9-architecture-decisions)
