---
name: pack-component-extract
description: Extracts measured tokens and small reusable components from captured evidence.
---

## State matrix

Use the existing state keys for each reusable component that the current screen
needs:

| State | Coverage entry |
| --- | --- |
| `default` | Required supported replay state |
| `hover`, `focus-visible`, `pressed`, `open`, `selected`, `disabled`, `invalid`, `loading`, `empty` | Supported, not applicable, or blocked with reason and reviewed evidence |

Measure an existing visible state. Do not enter values, submit forms, trigger
failures, or force a live state with script. Use `pack_capture_evidence` as the
default extraction path: it returns the masked image and same-state filtered
structure and measured styles together when the read is complete. Pass one
region's `selector` or its current `elementId` from `browser_snapshot` so the
host can read that region with the image. Without either value, the host pairs
the full-surface image with a bounded read of page structure and styles and
reports a gap when the structure is unavailable or limited. A required page uses the full viewport. Capture a smaller region only for a
required standalone component case or for one concrete part missing from the
paired page structure. A separate snapshot is a fallback for that region.
Do not treat a restored state or CSS rule as screenshot evidence.
Prefer a stable selector shown by `browser_snapshot`; pass its `frame` when
present. A numbered element ID is valid only for the current snapshot; a
render profile can change it. For a stale ID, take a fresh snapshot at the
requested profile or use an observed stable selector. A missing, hidden or
ambiguous selector needs one visible target; never retry it unchanged.

## Measure the design system

Compare repeated roles across building blocks, page types, states, widths,
and themes. Keep observed values separate from inferred role names. Record
the existing `design/values.json` schema and link every completed value to
reviewed evidence. Never invent a value to fill a category.

Measure color, typography, spacing, radii, borders, elevation, layers,
motion, icons, breakpoints, and density. Use these values as Pack tokens in
the reusable implementation.

## Build reusable parts

Extract the smallest stable components needed by the working screen and its
requested flow. Do not extract unrelated controls.
Build on the Pack References and pinned dependencies selected for this Pack,
plus the site's measured tokens. Prefer reusable components and tokens from
referenced Component Packs. Name every public prop and declare its field
role, type, and requiredness. Search and reuse the exact pinned versions only.
If no pinned part fits, create a local reusable part from measured evidence.
Do not name or import a component library in agent instructions.

Interchangeable `string[]` values are valid. Arrays of rows must contain
named records with named fields. Never use fixed indexes, positional label
arrays, fixed destructuring, or index-based content roles. Normal iteration
over interchangeable values is valid.

Use synthetic content in fixtures and examples. Keep captured text, account
values, rows, labels, icons, and form values out of reusable source.
Components without dynamic content can render static content.

When an exact Icon Pack is pinned, resolve rendered icons by stable name in
that Pack. Never use raw SVG path strings, capture-provided paths, or a
look-alike icon.

Read the next Coverage gap and collect the minimum evidence needed for the
current screen. Reuse valid page evidence for layout, reusable parts, and
design values. Reuse the `evidenceId` and paired structure from
`pack_capture_evidence`.
If its structure status is `gap`, keep the image as image-only review evidence
and do not claim a complete paired measurement. Batch related source, token,
and fixture writes instead of one-file passes.

## Compose templates

Record regions, placements, token roles, responsive behavior, form groups,
actions, and flow steps in `design/patterns.json`. A template composes the
Pack's own reusable components in sensible region order:

- shell before navigation and page content;
- breadcrumb before the page heading;
- command bar and filters before the data they control.

Use paired structure for measured source order, roles, geometry, and styles.
Use agent inference for token roles and reusable part boundaries. Use the
existing validated Icon Pack or asset import path for original icons; never
copy icon artwork from structural data.

Apply these reading-order rules to siblings. Preserve nested parent regions;
their children have an independent local order.

Do not create one whole-page component for each pattern. A reusable wrapper
is valid when it renders the saved Pack components in the recorded
placements. Link each example to reviewed evidence and its supported
building blocks.
