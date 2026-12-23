---
name: pack-component-document
description: Plans reusable building-block coverage and records the observed visual system.
---

## Plan reusable coverage

Read the Canvas and stay inside the approved brief. Save a
`set-coverage-plan` record before capture. Keep one plan with:

- the site-agnostic `packComponentBuildingBlockTaxonomy`;
- only the page types and states shown by the brief's requested surfaces;
- the existing measured design categories.

Do not add page types or states that the brief does not request. If a requested
surface is omitted because no reviewed example exists, record that gap on the
selected surface. Do not turn unrequested surfaces into planned entries or
blockers.

For every building block, store one shared coverage entry. A supported entry
maps a reviewed example to one or more saved component or pattern IDs. An
absent entry records the inspected scope, a reason, and reviewed evidence.
A blocked entry records the missing permission, capture failure, or other
concrete reason. A hidden, denied, or failed case is blocked, not absent.
One reviewed page can map to several blocks, and static content can support a
block.

Keep the page-type keys and their current roles:

| Page type key | Look for |
| --- | --- |
| `list-browse` | Item lists, grids, and browse surfaces |
| `detail-overview` | Detail and summary surfaces |
| `create-edit-form` | Standalone create and edit surfaces |
| `wizard` | Multi-step paths and review screens |
| `settings` | Preferences and configuration groups |
| `side-panel` | Drawers and contextual detail regions |
| `dialog` | Dialogs, triggers, and dismissal |
| `empty-state` | First-use or no-result content |
| `error-state` | Existing validation or recovery content |
| `dashboard` | Status summaries and drill-downs |

Give each saved page pattern a stable ID and use `not-present` only with
reviewed scope evidence. Do not invent a page type or building block that
the source does not show.

## Record the kit design

Measure hierarchy, grouping, density, alignment, scroll, and responsive
behavior. Record values in `design/values.json`, then derive `DESIGN.md` and
`design/components.json` from those records. Describe reusable roles rather
than a single captured page. Derive the **Page and form patterns** section
from `design/patterns.json`, including linked evidence, profiles, mappings,
and gaps.

Follow approved navigation and preserve only synthetic names, rows, account
values, and form content in reusable examples. Strip query and fragment data
from saved source addresses.
