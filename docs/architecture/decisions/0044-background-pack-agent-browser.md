# ADR 0044: Run Pack agent browsing in the background

**Status:** Proposed.

## Context

A Pack run that Chief Director started failed with “the workspace Browser tab
isn't visible” while the author was in **Decision inbox**. Today,
`browser_open_tab` asks the renderer to show the Browser, and the browser
controller waits for an on-screen viewport during the handoff. A change of
view can block an authorized run even though the app still owns its browser.

The author chose to let the agent browse in the background and show the
browsing activity live in **Active work**.

## Options considered

| Option | Trade-off |
| --- | --- |
| Switch to Browser automatically. | Keeps the native viewport on screen, but interrupts the author and can still fail if the author switches back. The author rejected this. |
| Pause and ask the author to open Browser. | Preserves the current visibility gate, but makes the author attend an otherwise authorized run. The author rejected this. |
| Keep the Pack browser running independently of the visible pane. | Keeps the author in the current view and makes browsing observable without taking focus. Requires a native host that can act and render without showing the pane. |

## Decision

Electron main owns the same Pack browser session, tabs, and control state
whether the Browser pane is shown or hidden. An eligible Pack run opens and
drives tabs without selecting Browser. The pane presents the existing session;
it does not own the session or grant access. Main keeps the run, owner, tab,
and share checks in force and blocks manual native input while the agent
drives.

**Active work** shows the current site and page from the bound run and the
latest eligible snapshot thumbnail when available. **Open browser** shows
the same live session without taking control or restarting the run. The
[Pack tools specification](../../specs/sandboxed-pack-agent-tools.md#background-pack-agent-browsing--proposed)
defines the display and action gates.

Keep the Browser on screen for manual control, **Take over**, and handoff
back from manual control. Keep author sign-in, signed-in author sessions, and
authenticated reference capture on the visible path under
[ADR 0014](./0014-authenticated-reference-capture.md). Never use a personal
account or browser profile for Pack agent browsing. Hiding Browser grants no
access. Keep origin approval, **Share** where required, credential-field
blocks, URL, redirect, frame and download checks, and **Stop**.

## Consequences

- The author can stay in **Decision inbox** or another view while the Pack
  run continues. Project browser sharing keeps its existing visibility rule.
- Use the existing app-owned WebView2 host on Windows. Retain the logical
  viewport and test navigation, input gating, and capture while the native
  view is hidden. Native visibility, focus, and rendering are separate:
  WebView2 or an Electron `WebContentsView` can throttle or lose frames when
  hidden. Keep the host out of the author's input and app overlays. Do not
  create a second browser to produce thumbnails. When no safe image is
  available, show activity without a thumbnail. If the host cannot safely
  perform a required action, report the host failure without forcing Browser
  on screen or weakening a gate.

## Related decisions

- [ADR 0045](./0045-sandbox-file-downloads-and-archive-extraction.md) defines sandboxed downloads. Background browsing does not grant download authority.
- [ADR 0020: Place the shared browser in the workspace](./0020-shared-browser-workspace-pane.md)
  governs the visible pane.
- [ADR 0027: Reuse the browser session and canvas](./0027-reusable-browser-session-and-canvas.md)
  governs the shared session and control contract.
- [ADR 0034: Shared tool permissions](./0034-persistent-all-sites-pack-browser-access.md)
  defines the proposed permission setting. That setting does not waive the
  visible path for signed-in author sessions.
- The [architecture overview](../overview.md#9-architecture-decisions)
  indexes this proposal.
