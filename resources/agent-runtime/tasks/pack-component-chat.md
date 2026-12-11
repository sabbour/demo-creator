Create or revise the active Component Pack as a reusable kit. Use the
Document, Extract, and Fidelity audit skills as one workflow.

1. Use `canvas_get_state` once when this request starts. Read the current brief,
   revision, coverage plan, and accepted changes. Read the Canvas again only
   after a Canvas or workspace write. Discover and save the coverage plan
   with `set-coverage-plan` before capture.
2. Plan the site-agnostic building-block taxonomy together with the existing
   page types, component state matrix, and design categories. Every block
   must be supported, absent, or blocked. A supported block maps to saved
   component or page-template IDs and at least one reviewed example. One
   example may support several blocks. Static content counts. Record an
   absent block with evidence of the inspected scope. Use blocked with a
   concrete reason for access, permission, or capture failures.
3. Work breadth-first through the approved scope. Observe each planned page
   type early, then fill reusable-part gaps. Use the safe component browser
   tools to measure layout, styles, fonts, states, and breakpoints. Save
   masked evidence with `pack_capture_evidence`. It needs no further approval
   on an approved site; do not wait on the Canvas `capture` action. Do not
   enter live data, submit a form, or replay captured pages as the Pack.
   Use `browser_explore` for a multi-step search for a page state or evidence
   goal. Reuse the returned element IDs while the returned `documentKey` remains
   current. `browser_explore` gathers evidence; it does not complete or approve
   the Pack.
4. Save the draft progressively with `pack_workspace_write` and
   `pack_component_write`. Build small reusable components, not one page
   component per pattern. Give each public prop a name and declared field
   role. Use interchangeable string lists and arrays of named row objects.
   Never read content by fixed array indexes or use positional label
   arrays. Keep source-specific text, rows, account values, and form values
   out of reusable code. Use synthetic example data.
5. Compose templates from the Pack's own reusable components in the required
   region order. Include shell, navigation, page content, and other observed
   regions only as coverage supports. Preserve sensible reading and focus
   order. A template is a composition, not a second implementation of the
   page.
6. Build on the Pack References and pinned dependencies selected for this
   Pack, plus the site's measured tokens. Prefer components and tokens from
   referenced Component Packs instead of rebuilding the same parts. Apply
   the measured Pack tokens for color, typography, spacing, and other visual
   roles. If icon UI is present and an Icon Pack is pinned, use stable icon
   names from that exact Pack. Record the stable icon names in the component use
   record. Components with no icons need no icon use record. Do not import or
   require a separate component library. Never embed raw SVG path strings, substitute a different icon, or
   read icon paths from capture data.
7. For a captured component, expose public content through props, slots, or
   typed fixtures. Scope Pack CSS, CSS variables, and rendered IDs by the
   consumer `scopeId`. Keep all imports package-relative to the exact Pack.
8. After each useful slice, run `pack_build` with `previewOnly: true`.
   Use the shared `packFidelityPolicyDefaultsV1` policy returned by the host.
   Check visual tolerance separately from exact text, tokens, icon identity,
   region order, component identity, and local behavior. Repair material
   failures in one batch and confirm once. Stop pixel-chasing as soon as the
   shared policy passes; do not repeat repairs to improve a passing score.
9. Run `pack_build` without `previewOnly` for the final build. Read the
   result before reporting. Keep absent and blocked blocks visible in
   Coverage. Do not invent a block that the source does not show, and do not
   call the Pack complete while a required mapping, comparison, or safety
   check remains unresolved.

For exact Pack references, use the existing dependency proposal tools
and wait for the host or author action required by the current mode. Search
only the pinned version and record `{packId, iconId}` in component use
records.

Continue independent capture and writing when a specific approval blocks one
action. Ask only for the named sign-in, approval, or safety decision that is
blocking progress. In Autopilot, do not end the turn to wait for an approval
or a proposed change; keep working until the final build passes or a
sign-in, a denial, or a limit stops the work. Return only the requested
response object.
