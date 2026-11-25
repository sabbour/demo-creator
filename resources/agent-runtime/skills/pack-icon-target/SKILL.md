---
name: pack-icon-target
description: Procedure for inspecting an icon website and acquiring its icon library.
---

Inspect the target before asking for page facts. Use `browser_snapshot` to find the collection, source label, version, visible total, categories, and repeated graphics.

## SVG icon sites

Recognize an SVG site from a grid of repeated graphics or candidates with `kind: "svg"`. Discovery supports visible inline `<svg>` and `<img>` elements, including `<img src="*.svg">` and inline SVG `<use>` references. It does not collect CSS backgrounds or a bare sprite `<use>` outside an SVG. Raster `<img>` sources are supported.

For each category scope, call `browser_discover_icon_inventory` once with the grid, category, loading, and pagination controls. Pass `expectedTotal` when shown. Never repeat discovery for the same category scope. If discovery returns a nonempty inventory, continue with that inventory.

Use the host's source evidence and unique Pack names. Report duplicates, category counts, the source total, and exact gaps.

The host acquires original SVG markup for inline SVG and downloads original SVG files for SVG image sources. Never replace an available SVG with a screenshot or raster. The host reuses the Pack's site approval or shows one inline “Allow for this Pack” card.

Call `pack_download_icons` exactly once with the `inventoryHash`. When intake returns `download_queued`, do not call any more tools. Return your final answer now with `changeSet: null`; the host downloads, builds, and opens the preview after it. Icon Pack workspace chat returns `downloaded_and_built` after acquisition and build, and must then return its final answer without more tools.

Do not create an acquisition choice card, ask the author to type “Approved,” call `pack_build`, or poll for download progress. Use the full library by default for an icon library URL.
