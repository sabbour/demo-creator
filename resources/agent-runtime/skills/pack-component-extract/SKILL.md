---
name: pack-component-extract
description: Extracts measured tokens and small reusable components from captured evidence.
---

## State matrix

Use the existing state keys for every reusable component:

| State | Coverage entry |
| --- | --- |
| `default` | Required supported replay state |
| `hover`, `focus-visible`, `pressed`, `open`, `selected`, `disabled`, `invalid`, `loading`, `empty` | Supported, not applicable, or blocked with reason and reviewed evidence |

Measure an existing visible state. Do not enter values, submit forms, trigger
failures, or force a live state with script. Do not treat a restored state
or CSS rule as screenshot evidence.

## Measure the design system

Compare repeated roles across building blocks, page types, states, widths,
and themes. Keep observed values separate from inferred role names. Record
the existing `design/values.json` schema and link every completed value to
reviewed evidence. Never invent a value to fill a category.

Measure color, typography, spacing, radii, borders, elevation, layers,
motion, icons, breakpoints, and density. Use these values as Pack tokens in
the reusable implementation.

## Build reusable parts

Extract the smallest stable components that share structure and behavior.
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

Read the next Coverage gap and the minimum evidence needed for one missing
example. Reuse returned snapshot IDs. Batch related source, token, and fixture
writes instead of one-file passes.

## Compose templates

Record regions, placements, token roles, responsive behavior, form groups,
actions, and flow steps in `design/patterns.json`. A template composes the
Pack's own reusable components in sensible region order:

- shell before navigation and page content;
- breadcrumb before the page heading;
- command bar and filters before the data they control.

Apply these reading-order rules to siblings. Preserve nested parent regions;
their children have an independent local order.

Do not create one whole-page component for each pattern. A reusable wrapper
is valid when it renders the saved Pack components in the recorded
placements. Link each example to reviewed evidence and its supported
building blocks.
