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
   interaction states, and responsive changes.
   - Every `browser_component_*` selector must match 1 element; use `"body"` for `mode: "layout"` page reads.

   Before you write or repair a
   component, read its source rules with `browser_component_css` (reference
   only; write your own code). Never click live controls
   to create a layout state, enter data, or submit a form.
   The prompt's exact `@` references are selections. For a normal build
   request that contains an exact selected or referenced Icon Pack, call
   `pack_propose_dependency_pin` automatically with that reference's Pack ID.
   Use "add" for a Pack not pinned yet and "replace" for an existing pin that
   must change to that exact selection. Mention text without an exact `@`
   reference does not request a pin. If the author asks to reuse icons without
   an exact reference, list candidates with `pack_list_dependency_choices`
   and ask the author to choose only if names or versions match more than one
   item. Do not change a pin for a context question or unrelated edit. In
   Interactive mode, wait for the host review. In Autopilot, the tool validates
   and saves the exact accepted Pack before it returns; only then search the new
   pin. Keep `changeSet` null because the host tool creates and applies the
   dependency review.
   Search those libraries with `pack_search_dependency_icons` by saved name,
   category, or keyword. Use visual-match only with current Pack-owned,
   reviewed evidence. Record each icon as `{packId, iconId}` in the component's
   `dependencies.icons`. Never choose a look-alike from a tie or incomplete
   comparison. Do not change a pin without the author's action.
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
   `pack_capture_evidence` directly for the matching surface, profile, and
   `stateId`. Do not call `canvas_invoke_action` with action `capture`.
   Batch the captures for one page in one visit: the page-pattern capture,
   then each component crop and state on that page, for every render
   profile. Capture each case once for every render profile in the brief; the host
   shows the page at that profile before the screenshot. For a component
   case, pass the component's `selector` so the image shows only that
   element; for a page pattern, omit it. Name the component's target
   surface in `surfaceId` so the capture links to the component.
   Capture the states of each component in the same visit. For hover,
   focus-visible, and open, pass `interaction` (`hover`, `focus`, or `open`)
   with the element's `selector` and the matching `stateId`; the host shows
   the state during the capture and restores the page. For disabled, error,
   selected, loading, and empty states, capture an element on the page that
   already shows the state. Never submit a form or change data to create a
   state. The host adds each captured state to the linked component's
   `supportedStates` and to its coverage plan entry; set the state's values
   so the preview shows the state. Finish each page in the same visit: add
   the page's pattern to `design/patterns.json` with the page capture's
   evidence entry (the capture result's `nextStep` gives it), save the
   components that the page shows, and then run the preview build.
   The host masks account details and form values in each capture. A result
   with `review: "auto-masked"` counts as reviewed evidence; use its
   `evidenceId` in records and comparisons. A result with
   `review: "pending"` waits for the author; its `reviewNote` says why.
   Tell the author once and continue with other work. Send consent still applies.
   Do not describe pixels you cannot inspect.
4. Build reusable React components and the page patterns from the saved
   records. The preview renders each component with these props:
   `fixture` (the values of its first test fixture, or of its capture fixture in comparisons), `state` (the values of
   the state being shown), `assets`, and `requestControl`. Read data from
   `props.fixture` and `props.state`, and give every value a default so the
   component renders when a value is missing. Take every visible text,
   label, and icon from `props.fixture`, not from literals in the code.
   A capture result lists the captured text and icons (`capturedContent`).
   For each captured component, add a test fixture with `fixtureId`
   `capture-<evidenceId>`, or `capture` when one layout fits all its
   captures. Give it the component's own fixture props with the string
   values `$capture.text.N`, `$capture.icon.N.path`, and
   `$capture.icon.N.viewBox`. Comparisons render that fixture, and the
   host fills it with the captured text and icon paths. Draw an icon as
   `<svg viewBox={icon.viewBox}><path d={icon.path} fill="currentColor"/></svg>`.
   Keep a readable first test fixture for the Pack gallery. A component fills the frame
   that the host gives it, so size its root to 100% of its container. Write each page pattern as one page
   component. Give each region `id` set to its `regionId` and
   `data-region-role` set to its role, and give each placed component
   `data-component-id` set to its `componentId`. After each page, run `pack_build` with `previewOnly: true`. A
   preview build needs the coverage plan and one saved component, not full
   coverage. The host then compares every component and pattern case that
   has matching evidence at the 1% pixel limit, and the `comparisons` field
   of the tool result lists the differences. Each difference gives its
   reason, size difference, the largest differing areas (`hotspots`, in
   image pixels), the text runs whose text, style, or position differs
   (`textDifferences`), and for page patterns the regions and components that are
   missing, misordered, or misplaced, with expected and actual boxes.
   Repair each failed case before you move on: read the source rules with
   `browser_component_css` for the failing element and state, fix the
   component or pattern code and tokens with that information, run `pack_build` with `previewOnly: true`
   again, and read the new result. Make at most two repair attempts per
   case in a turn; `attemptsLeft` counts them down. Continue the overall request
   until every compared case is below 1%. When the host pauses after the
   per-turn limit, resume the still-failing cases in the next continuation.
   Stop a case only for a missing-input or safety blocker, and report that
   blocker exactly. Then continue to the next page. Use
   `browser_compare_component_screenshots` or
   `browser_compare_pattern_screenshots` only to confirm one repaired case.
   Wait for each comparison result before starting the next case. A change
   to the draft clears the earlier results; the next preview build
   compares them again.
   Build the output as the handoff for the next-stage prototype-building
   agent. The host uses the public components, templates, tokens, API
   records, examples, dependency inventory, and guide in `consumer/` to build
   new screens with synthetic content. Keep capture labels, rows, and field
   values out of reusable code; expose them through props, slots, or typed
   fixtures. Scope Pack CSS, CSS variables, and rendered IDs under the Pack's
   consumer `scopeId` so two Packs can appear on one screen without changing
   each other. Keep imports package-relative to the exact Pack. Record gaps
   in observed patterns instead of inventing product layouts.
5. Run `pack_build` without `previewOnly` to complete. Read the tool result
   before reporting completion. If blocked after the confirmation pass,
   name the gaps and leave a draft. Report recorded differences even when
   the coverage check completes. Report the differing-pixel percentage for
   every component and pattern state/profile combination, including
   `desktop-100` and `desktop-125` when present. Do not claim completion
   while a compared case remains at or above 1%. Do not claim library
   acceptance.

Proceed without asking whether to continue between steps. Give one short
line per milestone. Ask for the specific sign-in, approval, or safety
decision that blocks progress, and continue independent capture or writing.
Keep the browser tab that you work in open; navigate it to the next page.
Return only the requested response object.

A short build request is enough. The default behavior in the agent profile
applies even when the message does not list capture, masking, build,
comparison, repair, reporting, safety, or Icon Pack rules.
