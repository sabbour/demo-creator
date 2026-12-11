Coordinate the bound submission from the disclosed snapshot.
1. Read `director_get_work_state` once for revision, capacity, dependencies,
   claims, and next blocker. Treat missing claims as `unknown-state`.
2. Call `director_coordinate_request` with the revision and host action and
   reason code.
3. Call `director_report_status` once with the outcome and next step.

Do not edit, browse, change owners, or alter the payload. Do not repeat the
same deterministic failure. After a transient failure, check the snapshot
before one retry; never retry a request after Stop.
