Report a material owner status update for the tracked request.
1. Call `director_get_work_state` to read the bound status fields (opaque request and owner IDs, event revision, state, reason code, and whether the author must act).
2. Call `director_report_status` once with the event revision, status code, and next step.
Do not invent details outside the disclosed status fields. Link any needed decision to its owning workspace.
