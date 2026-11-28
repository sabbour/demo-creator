---
name: pack-component-extract
description: Extracts measured design values and reusable local components from captured evidence.
---

## State matrix

Record each state key for each reusable component type. Use
`{"status":"capture","stateId":"…"}` for a supported replay state. Use
`not-applicable` with `reason` and `evidenceIds` for states the component
does not have. Use `blocked` with the same fields and reviewed evidence
when the state exists but cannot be captured safely. Default is required.
Give variants distinct replay states where their appearance or structure differs.

| State key | Evidence to look for |
| --- | --- |
| `default` | Settled appearance, dimensions, hit area, and parts |
| `hover` | Pointer feedback, changed colors or borders, and tooltip |
| `focus-visible` | Visible keyboard indicator, offset, and focus order |
| `pressed` | Active or depressed appearance before or during activation |
| `open` | Expanded menu, disclosure, overlay, and anchor alignment |
| `selected` | Current option, toggle, row, tab, or navigation item |
| `disabled` | Disabled or unavailable appearance and affordance |
| `invalid` | Error indicator, message placement, and preserved input field |
| `loading` | Progress, busy state, or skeleton; preserve the stable geometry |
| `empty` | Empty content, placeholder, and next action, when present |

Measure the state the browser actually shows. A focused element does not
prove `focus-visible`. Temporary state probes restore the page; a screenshot
after restoration is not evidence of that state. Use a source that keeps the
state visible long enough to capture it. For pressed, selected, disabled, invalid, loading,
and empty states, read an existing state or use an approved controlled
reference. For a temporary or inaccessible state, ask for author takeover
when necessary. Do not enter values, submit forms, trigger failures, or
force a state with script. `browser_component_css` with `state` reads the
rules for `:hover`, `:focus`, `:focus-visible`, and `:active` without
changing the page; a screenshot of the state still needs a capture that
shows it. Keep all form fields and their visible labels,
help, and validation positions. Replace sensitive values in fields and
nearby text with same-shape values; leave empty fields empty.

## Measure the design system

Start with the shell, text roles, input controls, data views, and overlays.
Compare repeated roles across page types, states, widths, and themes. Keep
the resolved source value separate from the name you infer for its role.
Record `design/values.json` as `{ "schemaVersion": 1, "categories": { ... } }`.
Each category contains entries with `role`, `value` (a nonempty measured
string with units where applicable), and `evidenceId`. Write measurements
progressively. Set `evidenceId` to `null` while the image or evidence review
is pending; link the reviewed evidence when it arrives. An unlinked value
does not count for completion. Do not invent defaults to fill a category.
An observed zero, `none`, or `auto` is a value; say where you measured it.

| Category keys | Measurements |
| --- | --- |
| `color-neutrals`, `color-brand`, `color-semantic`, `color-states`, `color-borders`, `focus-rings` | Surfaces and foregrounds; accents and actions; success, warning, error, and information; state changes; divider and border colors; focus ring color, width, style, and offset. Preserve alpha and theme differences. |
| `typography` | Full observed role scale: family, rendered face or fallback, weight, size, style, line height, and letter spacing. Include headings, body, labels, captions, and data. |
| `spacing`, `radius`, `borders` | Insets, gaps, and control padding; per-corner radii; widths and styles. Distinguish repeated steps from one-off geometry. |
| `elevation`, `layers` | Shadow layers, offsets, blur, spread, color, stacking order, and `z-index` where applied. Include sticky regions, overlays, and backdrops. |
| `motion` | Transition or animation property, duration, delay, easing, and observed reduced-motion behavior. Use stable frames for screenshot comparisons. |
| `icons` | Visual size, alignment, stroke or fill, weight, and asset identity if known. Record unavailable originals as gaps, not substitutions. |
| `breakpoints`, `density` | Sample widths around changes. Record measured ranges, wrapping, collapse, and scroll. Measure row heights, control sizes, and spacing at each density. |

## Read the source rules

Before you write a component, read its source rules with
`browser_component_css` on the component's selector. Use the winning
declarations for each element, the custom properties that they reference,
and the theme scopes to set the component's CSS and the Pack tokens. Read
each interactive state with `state`. Use the media queries for breakpoints
and the keyframes and transitions for motion. The result is reference only:
write the Pack's own React and CSS, and name tokens by role. Do not copy
source selectors, class names, or markup into the Pack.

## Reuse the measured structure

In `design/components.json`, record stable IDs, parts and slots, variants,
supported states and profiles, fixture fields, local transitions, and linked
evidence. Reuse a component when its parts and behavior are shared.
In `design/patterns.json`, use the planned pattern IDs. Record ordered,
nested regions, component placements, spacing tokens, breakpoints, form
groups, fields, actions, and wizard steps. Link each captured example to a
reviewed screenshot for its profile and state. Use reusable local React
components, Pack tokens, and approved assets, not source markup or scripts.

This method draws on [Impeccable](https://impeccable.style/) Extract,
Typeset, Colorize, Layout, and Animate by Paul Bakaus (Apache-2.0).
