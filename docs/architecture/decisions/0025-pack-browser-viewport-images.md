# ADR 0025: Send shared Pack browser viewport images to the model

**Status:** Proposed.

## Context

The Pack agent reads the page's accessibility tree as text. On IconCloud,
discovery scanned the full page and included the site's search icon in
Compute. The agent needs to see where the library grid starts and ends.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep text snapshots alone | Sends no page pixels. The agent still has to infer the grid from text. |
| Send the visible viewport | Shows the grid and surrounding controls with one bounded image. Sends visible page pixels to the model. |
| Send the full page | Shows content beyond the current view. Sends more pixels and page content than grid selection needs. |

## Decision

Add a host-owned viewport read for Pack authoring. Reuse the Pack browser read
gate and return one image from the approved shared tab to the active model
request. The agent uses that image with the text snapshot to scope discovery.
See the [tool contract](../../specs/sandboxed-pack-agent-tools.md#pack-46--read-the-shared-browser-viewport)
and [icon discovery rule](../../specs/product-packs.md#pack-47--scope-icon-discovery-to-the-library-grid).

## Consequences

- The agent uses the page layout to distinguish library icons from site controls.
- Viewport images include visible content that the text snapshot omits. Disclose
  image use before Send and keep the image in the active model request.

## Related decisions

- [ADR 0019](./0019-main-owned-live-browser-control.md) puts browser control in Main.
- [ADR 0024](./0024-agent-led-pack-creation-and-single-source-approval.md) defines site approval per Pack.
- [Architecture decision index](../overview.md#9-architecture-decisions)
