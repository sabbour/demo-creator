---
name: pack-component-document
description: Records the observed visual character and design roles of a source interface.
---

## Plan before capture

Read the Canvas and stay inside the approved brief. Use the `set-coverage-plan`
Canvas action with the current revision. Discover its input schema with
`canvas_list_capabilities`. Save `schemaVersion: 1`, a `pages` inventory, and
a `components` state matrix. An initial plan can contain pending research and
change as new surfaces are found.

| Page type key | Look for |
| --- | --- |
| `list-browse` | Item lists, grids, search, filters, and bulk controls |
| `detail-overview` | Item detail and summary views reached from a list |
| `create-edit-form` | Standalone create and edit surfaces |
| `wizard` | Multi-step paths and review screens, without submitting |
| `settings` | Preferences, configuration groups, and navigation |
| `side-panel` | Blades, drawers, and contextual detail panes |
| `dialog` | Modal and nonmodal dialogs, including their triggers and dismissal |
| `empty-state` | First-use, no results, and intentionally empty views |
| `error-state` | Existing validation, service error, or recovery views |
| `dashboard` | Status summaries, dashboards, and their drill-downs |

- For each type, start with `status: "planned"` and a `patternIds` list.
  Give distinct examples stable IDs. Target at least two examples per type.
  Repeated widths, themes, or screenshots of the same example are not two
  examples. Expand beyond the first screen and its neighbors.
- Use `status: "not-present"` with `reason` and reviewed `evidenceIds` when
  the type is absent. Say where you looked and what the evidence shows.
  Access denied, an unopened panel, a timeout, and a single known example
  are gaps, not absence.
- Record each discovered reusable type by `componentId`, with its `states`
  object. Use the matrix in the Extract skill. Add discoveries to the plan
  instead of replacing the initial scope with the first few captures.

## Explore deliberately

Follow visible navigation, list-to-detail links, and approved single-page
app routes, including hash routes. Wait for each view to settle. Confirm
the destination from the rendered heading or region, not the browser tab
or the page title.
Use the overlay's own region to distinguish drawers, blades, and dialogs
from the background. Record the trigger, entry condition, and overlay order.
Capture existing safe states or ask the author to expose a required state
by hand; never create, save, or submit live data. Strip query and fragment
data from saved source URLs. Keep the distinct sanitized pattern IDs even
when a site exposes several views at the same saved URL.

Describe the source's hierarchy, grouping, density, alignment, scroll, and
responsive behavior. Identify repeated roles from measured examples, not
brand assumptions. Put the source values in `design/values.json`. Write
`DESIGN.md` from that record and `design/components.json`. Derive its
**Page and form patterns** section from `design/patterns.json`: explain
the structure, link the evidence and profiles, and name gaps. Do not let
the summary become a second source of truth.

This evidence-first method draws on [Impeccable](https://impeccable.style/)
by Paul Bakaus (Apache-2.0). Demo Creator uses its own schema and probes.
