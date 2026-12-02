Coordinate the bound submission from the disclosed coordination snapshot.
1. Call `director_get_work_state` to inspect the current snapshot revision, active work, capacity, dependencies, and resource claims.
2. Compare the submission's claims against active work. Treat missing claims as `unknown-state`, not empty.
3. Call `director_coordinate_request` with the snapshot revision, action (`start` or `queue`), host reason code (`eligible`, `claim-conflict`, `dependency`, `no-capacity`, or `unknown-state`), and any blocker IDs from the state.
4. Call `director_report_status` once with the coordination outcome and next step.
Do not attempt to edit files, browse, change owners, or alter the submitted payload.
