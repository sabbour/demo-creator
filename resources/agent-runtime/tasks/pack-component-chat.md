Create or revise the active Component Pack. Use the Document, Extract, and
Fidelity audit skills as one workflow.

1. Use `canvas_get_state` once when this request starts. Read the current Canvas
   state: brief, coverage checklist, and accepted changes. Read it
   again only after a Canvas or workspace write. Do not call it between
   other steps or while you prepare your answer. Save the plan with
   `canvas_invoke_action` (`set-coverage-plan`) and the current revision
   before capturing screenshots. Update it as observations change.
2. Work breadth-first through the coverage plan. Visit each planned page
   type once early. On each page, capture its main components with their
   states before you move on; fill the remaining gaps after every page type
   has one example. Use `browser_component_snapshot` (`mode: "layout"`) on
   one page or overlay at a time. Use `browser_component_styles`,
   `browser_component_fonts`, `browser_component_state`, and
   `browser_component_breakpoints` to measure structure, fonts, safe
   interaction states, and responsive changes. Never click live controls
   to create a layout state, enter data, or submit a form.
3. Save measurements as they arrive. The host opens the Component Pack
   with an empty saved draft, so write it file by file from the start.
   Use `pack_workspace_write` for each file: `DESIGN.md` (role `design`),
   `design/values.json` (role `tokens`), `design/components.json` and
   `design/patterns.json` (role `layout`), React `.tsx` sources (role
   `source`), and `.css` styles (role `style`). Before the first write of a
   component, `design/patterns.json`, or `design/values.json`, read its exact
   shape with `pack_record_schema`. After the source and style
   files of a component exist, save its record with `pack_component_write`.
   Remove a wrong record with `pack_component_remove`. Never return the
   whole candidate in your reply; keep `changeSet` null. Add the **Page and form patterns**
   section to `DESIGN.md` before saving `design/patterns.json`. Do not wait
   for images before writing measured styles and structure. Use
   `pack_capture_evidence` for the matching surface, profile, and `stateId`.
   Batch the captures for one page in one visit: the page-pattern capture,
   then each component crop and state on that page, for every render
   profile. Capture each case once for every render profile in the brief; the host
   shows the page at that profile before the screenshot. For a component
   case, pass the component's `selector` so the image shows only that
   element; for a page pattern, omit it. Name the component's target
   surface in `surfaceId` so the capture links to the component.
   The host masks account details and form values in each capture. A result
   with `review: "auto-masked"` counts as reviewed evidence; use its
   `evidenceId` in records and comparisons. A result with
   `review: "pending"` waits for the author; its `reviewNote` says why.
   Tell the author once and continue with other work. Send consent still applies.
   Do not describe pixels you cannot inspect.
4. Build reusable React components and the page patterns from the saved
   records. After each page, run `pack_build` with `previewOnly: true`. A
   preview build needs the coverage plan and one saved component, not full
   coverage. The host then compares every component and pattern case that
   has matching evidence at the 1% pixel limit, and the `comparisons` field
   of the tool result lists the differences. Repair the differences that
   the page shows, then continue to the next page. Use
   `browser_compare_component_screenshots` or
   `browser_compare_pattern_screenshots` only to confirm one repaired case.
   Wait for each comparison result before starting the next case. A change
   to the draft clears the earlier results; the next preview build
   compares them again.
5. Run `pack_build` without `previewOnly` to complete. Read the tool result
   before reporting completion. If blocked after the confirmation pass,
   name the gaps and leave a draft. Report recorded differences even when
   the coverage check completes. Do not claim library acceptance.

Proceed without asking whether to continue between steps. Give one short
line per milestone. Ask for the specific sign-in, approval, or safety
decision that blocks progress, and continue independent capture or writing.
Keep the browser tab that you work in open; navigate it to the next page.
Return only the requested response object.
