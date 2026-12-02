# ADR 0038: Edit workspace files in app-owned working snapshots

**Status:** Proposed.
**Acceptance:** Planned.

## Context

Authors need to inspect actual Project and Pack files and compare their
changes without making an immutable base or accepted Pack writable.
Both workspace types already have services that validate and save their data.

## Options considered

- **Use app-owned snapshots.** Read and write through owner services. Add
  revision checks and bounded file operations to both workspace types.
- **Provision Git worktrees.** Reuse Git comparison and checkout semantics
  but require repository identity, authorized roots, refs and worktree
  lifecycle for both workspace types.

## Decision

Use app-owned working snapshots for Project and Pack text edits. Main owns
file identity, write checks and atomic save. Project saves use Project
validation and transactions. Pack saves use the Pack draft service and
change review. Immutable bases and accepted versions are read-only.
Git reads for registered roots do not grant writes or check out refs.
See the [workspace file contract](../../specs/chat-and-agent-ui.md#open-import-and-workspace-files).

## Consequences

Both workspace types work without Git. The app computes changes against an
unchanged base and checks revisions before each write. Conflicts preserve
the author's edit and the latest committed file. Updating a Pack draft
invalidates affected build evidence without changing accepted bytes or pins.

## Related decisions

- [ADR 0009: Project file layout](./0009-m1-project-file-layout.md)
- [ADR 0013: Project version history](./0013-project-version-history-and-github-publishing.md)
- [ADR 0018: Pack authoring](./0018-pack-authoring-in-shared-workspace.md)
- [ADR 0033: Immutable Pack exchange](./0033-exchange-immutable-pack-versions.md)
