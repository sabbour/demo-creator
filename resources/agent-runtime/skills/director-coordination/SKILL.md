---
name: director-coordination
description: Rules for comparing scheduling claims, distinguishing unknown state from empty claims, and reporting owner status without granting authority.
---

# Director Coordination

- Compare canonical resource claims from `director_get_work_state`. Two reads of the same stable file do not conflict. Any write conflicts with another read or write of the same file or overlapping root.
- Separate unknown state from an empty claim: an explicit `[]` claim set means no resource is used; missing or incomplete claim data requires `unknown-state` and `queue`.
- Never infer independence from different Project edition IDs or different Pack names when physical files or shared capture slots overlap.
- Use `director_coordinate_request` with the exact `snapshotRevision` and host `reasonCode`. Main enforces admission and reserves resources before dispatch.
- Report owner changes and decisions with `director_report_status`. Decisions are resolved only in their owning workspace or Decision inbox, never by coordination status updates.
