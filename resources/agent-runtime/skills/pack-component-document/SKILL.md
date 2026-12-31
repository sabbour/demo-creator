---
name: pack-component-document
description: Plans reusable building-block coverage and records the observed visual system.
---

## Plan reusable coverage

Read the Canvas and stay inside the approved brief. Save a
`set-coverage-plan` record before capture. Keep one screen-first plan with:

- one representative working screen for a broad request;
- every explicitly requested screen ID in `requiredPatternIds`, constrained
  to the page entry's `patternIds`;
- the reusable parts needed to compose those screens;
- default state and only the additional states the request needs;
- the existing measured design categories needed for the screen.

Capture, compose, and preview the first screen before expanding coverage.
Plan the page types, states, and parts the requested screens need. Keep other
entries out of the plan. Preserve named commitments and saved evidence when
resuming a draft. Record a blocker as a gap. Keep the selected evidence.

Map one reusable part from the first screen with a supported building-block
entry. Add other entries only as the composed screen or an explicit request
needs them. A supported entry maps reviewed page evidence to saved component
or pattern IDs. A hidden, denied, or failed case is blocked, not absent.
One reviewed page can map to several needed blocks.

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

Give each saved page pattern a stable ID. Use a full-viewport capture for each
required screen and keep its exact target, profile, state, and layout linked.
Use `not-present` only with reviewed scope evidence. Do not invent a page type
or building block that the source does not show.

## Record the kit design

Measure hierarchy, grouping, density, alignment, scroll, and responsive
behavior needed by the screen. Record its design values in
`design/values.json`, then derive `DESIGN.md` and
`design/components.json` from those records. Describe reusable roles rather
than a single captured page. Derive the **Page and form patterns** section
from `design/patterns.json`, including linked evidence, profiles, mappings,
and gaps.

Follow approved navigation and preserve only synthetic names, rows, account
values, and form content in reusable examples. Strip query and fragment data
from saved source addresses.
