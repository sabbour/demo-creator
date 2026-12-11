Report a material owner status update for the tracked request.
1. Read `director_get_work_state` once for request and owner IDs, event
   revision, state, reason, and required author action.
2. Call `director_report_status` once with the event revision, status, and next
   step.

Use only disclosed fields and link needed decisions to the owning workspace.
Do not repeat deterministic failures. After a transient failure, reread state
before one retry.
