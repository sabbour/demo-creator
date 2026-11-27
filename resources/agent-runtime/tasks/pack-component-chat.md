Create or revise the active Component Pack. Use the Document, Extract, and
Fidelity audit skills as one workflow.

1. Use `canvas_get_state` once when this request starts. Read the current Canvas
   state: brief, coverage checklist, and accepted changes. Read it
   again only after a Canvas or workspace write. Do not call it between
   other steps or while you prepare your answer. Save the plan with
   `canvas_invoke_action` (`set-coverage-plan`) and the current revision
   before capturing screenshots. Update it as observations change.
2. Navigate the approved source. Sample working views, not just the shell.
   Use `browser_component_snapshot` (`mode: "layout"`) on one page or
   overlay at a time. Use `browser_component_styles`,
   `browser_component_fonts`, `browser_component_state`, and
   `browser_component_breakpoints` to measure structure, fonts, safe
   interaction states, and responsive changes. Never click live controls
   to create a layout state, enter data, or submit a form.
3. Save measurements as they arrive. Use `pack_workspace_write` if a
   candidate exists. Otherwise return the records in a complete candidate
   change set. During initial creation, the host saves that first
   candidate and continues this task with the workspace tools. Add the **Page and form patterns**
   section to `DESIGN.md` before saving `design/patterns.json`. Do not wait
   for images before writing measured styles and structure. Use
   `pack_capture_evidence` for the matching surface, profile, and `stateId`.
   Attach the evidence after review. Redaction and Send consent still apply.
   Do not describe pixels you cannot inspect.
4. Build reusable React components and the page patterns from the saved
   records. Run `pack_build` with `previewOnly: true` to compile the
   isolated draft without completing the Pack. Resolve the blockers in
   the tool result. Use `browser_compare_component_screenshots` for each
   component case and `browser_compare_pattern_screenshots` for each
   pattern example. Wait for each comparison result before starting the
   next case. The host opens the declared replay state and records
   the comparison. Repair and confirm in the bounded passes.
5. Run `pack_build` without `previewOnly` to complete. Read the tool result
   before reporting completion. If blocked after the confirmation pass,
   name the gaps and leave a draft. Report recorded differences even when
   the coverage check completes. Do not claim library acceptance.

Proceed without asking whether to continue between steps. Give one short
line per milestone. Ask for the specific sign-in, approval, or safety
decision that blocks progress, and continue independent capture or writing.
Return only the requested response object with a complete change set when
one is needed.
