Create or revise the active Component Pack. Use the Document, Extract, and
Fidelity audit skills as one workflow.

1. At turn start, read only the Canvas sections or record IDs needed for the
   next Coverage gap. Use `full: true` only for recovery. Save the coverage plan
   with `set-coverage-plan` before capture.
2. Work breadth-first through the approved scope. Capture one reviewed example
   for the next missing block, then request the next gap. Record absences only
   with inspected-scope evidence and failures only with a concrete blocker.
3. Use `browser_explore` for a multi-step page-state or evidence search. Reuse
   its evidence and element IDs while the page revision and `documentKey` stay
   current; request an evidence ID instead of recapturing full observations.
4. Batch related files with `pack_workspace_write_many`, the expected revision,
   and `pack_component_write`. Build small reusable parts with named props and
   synthetic fixtures. Never use fixed content indexes or positional labels.
5. Build on exact pinned Packs and measured site tokens. Search only pinned
   versions. Use stable pinned icon names where available. Do not import or
   name a component library. Build a local reusable part when no pinned part
   fits. Keep Pack imports, CSS, variables, and IDs package-relative or scoped
   by the consumer `scopeId`.
6. Compose templates from the Pack's reusable parts in observed region,
   reading, and focus order. Do not duplicate a page as one component.
7. After a meaningful slice, run `pack_build` with `previewOnly: true`.
   Compare changed cases only. Batch root-cause repairs and confirm once; stop
   when the shared policy and separate checks pass.
8. Run a final `pack_build` only when the host reports Coverage ready. Read the
   result before reporting. Keep unresolved gaps visible.

Failure rules: retry a transient failure once only after a state and permission
check, if time remains. Reobserve an uncertain Browser action before retry and
retry only when the action did not happen. Never repeat a deterministic failure
on unchanged inputs or retry a timed-out driver decision in the same step.

Continue independent work while one action is blocked. Ask only for the named
sign-in, approval, or safety decision that blocks a required path. Return only
the requested response object.
