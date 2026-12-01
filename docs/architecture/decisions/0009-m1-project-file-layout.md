# ADR 0009: Store M1 projects in a local YAML file

**Status:** Accepted for the M1 YAML storage choice, following the author's
explicit YAML direction. This revises the original JSON proposal; that JSON
choice was not approved. The current worktree implements this choice, and
fixture tests cover storage and media-safety paths. Full UI acceptance remains
Planned.

## Context

The approved milestone roadmap requires an approved Demo schema before M1
implementation. The author has approved the logical M1 schema and directed
YAML storage. M1 needs to save project descriptions, project references,
editions, story plans, and review state. References belong to the project;
editions link to them by ID.

The original storage choice preceded the implementation. The current worktree
now has an M1 implementation and saved test projects; do not assume there is
no data to preserve. The wider pipeline proposal describes project folders
and edition-specific files, but the original M1 slice does not
need playback outputs, team sync, or a remote Pack registry. The storage choice
must remain separate from any application framework choice.

Decision drivers:

- Keep M1 storage small and inspectable.
- Keep project references separate from edition story and action data.
- Validate the whole project against a versioned schema.
- Avoid partial saves that lose the last valid project.
- Do not add a database or remote service that M1 does not need.

## Options considered

1. **One local YAML file per project.** Store the project and its editions in
   `demo.yaml`. Keep local reference media under a project-relative
   `references/` folder. This is easy to inspect, copy, back up, and validate.
   One file can create version-control conflicts when two people edit it at
   once, and media must stay outside the YAML document. YAML needs a safe
   parser and strict schema validation to preserve types and reject unsafe
   input.
2. **One local JSON file per project.** This was the original proposal, not
   an approved decision. JSON has a smaller syntax and the same single-file
   save boundary, but does not follow the author's explicit YAML direction.
3. **A local database, such as SQLite.** Transactions can cover related
   records, and many projects can be queried efficiently. The database is
   less readable in version control and needs export, backup, and migration
   behavior that M1 does not need.
4. **A remote project service.** It can support collaboration and shared
   storage. It adds identity, hosting, network failure, access-control, and
   synchronization work that the roadmap does not require for M1.
5. **Separate files for each edition.** These files can make larger projects
   easier to organize and reduce unrelated merge conflicts. They require
   cross-file validation and coordinated saves when project references or
   edition links change.

## Decision

Choose option 1 for M1 under the author's YAML direction. Store one logical
`Demo` document as `demo.yaml`, with the same logical schema as the original
JSON proposal. Store project-level references in the document, and store editions as nested
records. Each project and edition record has its own `schemaVersion`, set to
integer `1`. M1 rejects any other version without changing the source and does
not include migration or support for future schema versions. Store imported
screenshot (PNG, JPEG, WebP, or SVG) or video (MP4 or WebM) files under
`references/` and use project-relative paths in their reference records.
HTTP(S) references remain links; they do not cause automatic content fetches.

Parse one YAML document into plain mappings, lists, and scalar values only.
Do not allow executable/custom object tags or construct runtime objects from
YAML. Reject duplicate mapping keys. Validate the parsed data against the M1
schema without coercing types; for example, `"1"` is not integer `1`.
Invalid YAML or schema data must not rewrite the saved source.

Treat SVG as untrusted media, not app markup. Any preview must be inert, with
no scripts, embedded active content, or external resource fetches. Do not
insert raw SVG into the app's document. Report a preview failure rather than
rendering an SVG that cannot be handled safely. The
[reference rules](../../specs/demo-authoring-pipeline.md#data-model) own
accepted media formats and these safety requirements.

Write each YAML update to a sibling file, safely parse and validate it, and
replace `demo.yaml` only after validation succeeds. Preserve the previous file
if writing, parsing, validation, or replacement fails. Save imported or
replacement reference media to a fresh, unused path under `references/`
before updating the YAML that links to it. Use an exclusive/no-overwrite write;
never overwrite an existing file, even when the imported file has the same
name. A failed or interrupted import or YAML save must leave the last good
saved YAML and all previously saved media unchanged. An unused new or partial
media file may remain, but no saved reference may point to a missing file.

When editing a reference's media, create the new media first, then persist the
validated YAML change before deleting the old media. For reference removal,
persist the validated YAML metadata removal before deleting any local media.
Metadata removal does not promise immediate physical deletion. Delete only
unpinned app-owned media after validated persistence; preserve shared media
needed by current project data or available editor Undo/Redo.
If the YAML save fails, keep the old media.
If media deletion fails, report the failure and leave the unreferenced file
in place. A deletion failure must never leave a live reference pointing to
missing media.

The current editor retains files used by saved Undo/Redo history. The
Proposed Resources contract also protects files used by another staged
reference and defines exact ownership and byte checks for staged-file
retirement; see `PIPE-RESOURCE-14` in the
[pipeline specification](../../specs/demo-authoring-pipeline.md#failure-and-recovery).
These interactions do not expand this ADR's accepted M1 YAML scope or approve
the wider Resources proposal. Open/reload resets editor history and close
clears it, but a retained file can remain after reopen and a later save.
Eventual collection after history ends is unresolved. The author has not
chosen conservative retention as the product policy or a separate bounded
collection contract. Neither permanent retention nor new cleanup behavior
is approved by this clarification.

This storage choice does not require Git, a database, remote storage,
multi-author editing, or a particular application framework. ADR 0010 records
the separate M1 desktop and SDK choice. Keep later pipeline outputs and
unaccepted model candidates outside `demo.yaml`. An accepted draft becomes the
edition's story plan through the validated save path; it adds no new schema
fields.

The project and edition fields, relationships, and validation rules are
defined in the [Demo authoring pipeline specification](../../specs/demo-authoring-pipeline.md#data-model).
This storage decision does not approve the wider pipeline, select a model
runtime or application framework, or define the M2 Pack archive format or
Demo-to-Pack compatibility rules. Model candidates remain outside the saved
project until explicit author acceptance, as specified in the M1 draft flow.

### User-directed project and edition folders — Proposed

The author requests a Projects tree with physical edition subfolders. The M1
single-file choice above remains accepted for existing M1 projects. The
following is a proposed storage revision, not an implemented migration or a
change to the current validator:

```text
<project>/
  demo.yaml
  references/
  editions/
    <edition-id>/
      edition.yaml
```

**D6 detailed contract: accepted for the bounded C1 implementation scope.**
This acceptance covers the version-2 schemas, save and recovery guard,
restart recovery, and explicit migration below. The wider physical-layout
architecture remains Proposed; C6 implementation and acceptance checks
remain Planned. Keep legacy nested-YAML projects at schema version `1`.
The new folder layout uses version `2` for both the project manifest and
every edition file. Version 2 `demo.yaml` contains `schemaVersion: 2`,
project `id`, `name`, `description`, `references`, ordered `editionIds`,
`defaultEditionId` when at least one edition exists, and a fresh string
`revision` token. Omit the default only when `editionIds` is empty; otherwise
it must resolve to one listed edition. It contains no edition records. Each
`editions/<id>/edition.yaml` contains
`schemaVersion: 2`, the matching stable `id`, `name`, `referenceIds`,
`reviewState`, `story`, and optional `description`. The stable ID names the
folder; the editable name and order do not. Each ID appears once in the
manifest and resolves to one file with the same ID. Every edition file must
be indexed; duplicate, missing, unindexed, mismatched, or unsupported
records make the project invalid. The project and all edition schemas
reject unknown fields. Version `1` read/write behavior remains unchanged.
Unknown versions are refused without rewrite.

**Save and restart recovery:** Keep one main-owned `ProjectStore` as the
only validator, revision authority, and writer. Serialize saves and compare
the expected snapshot before staging and immediately before commit. Validate
the complete next project and every changed file before replacing live
files. Stage new bytes and exact old-byte backups under an app-reserved
`.demo-creator/transaction/` directory. Each transaction has a strict
journal with a transaction ID, project ID, old/new manifest hashes, and an
allowlisted set of relative paths with old/new SHA-256 hashes. Reject
traversal, links, duplicate paths, and paths outside `demo.yaml`,
`editions/<id>/edition.yaml`, and approved `references/` assets.

Acquire the existing exclusive project-save lock before recovery or save.
If its recorded process is still running, do not recover or write. Remove a
stale lock only when its recorded process is absent; if the lock is malformed
or process state is unknown, block writes and ask for safe recovery. Serialize
all saves through this lock.

Write and verify all staged files and backups, then publish the journal
atomically. Replace changed edition files first and `demo.yaml` last. Every
save changes the manifest's `revision` token, so its hash is the commit
marker even when only an edition changed. After replacement, reopen and
validate the complete project and hashes before reporting success. Keep old
media until the new manifest commits; delete unreferenced media only after
commit.

On startup, recover a journal before opening or writing the project. If the
current manifest hash equals the old hash, restore all old files and remove
transaction-created files. If it equals the new hash, finish installing
all new files and verify the full project. Before any recovery mutation,
inspect every journaled live path as one preflight. Each path must match its
recorded old hash, new hash, or recorded absent state. A path with a third
hash, an unexpected path in the transaction staging area, or an affected
live path that is not covered by the journal blocks recovery: preserve all
live files, staged bytes, and backups, and report a recovery error. Do not
overwrite or delete the changed or unexpected path. Repeat the path-state
check immediately before each replacement or deletion. For a
transaction-created path, delete it during rollback only when it still
matches the recorded new hash; if it is already absent, leave it absent.
Recovery is idempotent. If the manifest matches neither hash, the journal is
invalid, or any required staged bytes fail their hash, preserve all remaining
files, block project writes, and report a recovery error; do not guess,
discard a backup, or acknowledge a partial save. Remove the journal and
staged backups only after a verified commit or rollback. A failed cleanup
remains recoverable and is reported separately from the project save result.

**Explicit schema migration:** Opening and saving version `1` never migrates
it. A separate author-started migration first validates and snapshots the
complete source, all referenced media, and the expected source version. It
builds and validates the full version `2` manifest and edition files in the
transaction staging area, then asks for explicit confirmation before
commit. Cancellation changes no source. Commit uses the same journal and
manifest-last protocol; a pre-commit interruption rolls back to the exact
version `1` bytes, and a post-commit interruption completes version `2`.
Source changes, missing media, unsupported data, insufficient storage, or a
failed staged validation aborts before commit and leaves the version `1`
source unchanged. Keep a recoverable byte-for-byte source snapshot through
successful verification. Do not report migration success or switch the
open project until every version `2` file validates.

This storage-format migration is separate from D2's migration of an
unowned/shared project into a dedicated app-owned directory. Either
migration is explicit, and neither implies the other.

The D2 ownership rules in the Demo authoring pipeline specification govern
folder deletion; this schema proposal does not establish ownership. See the
[physical-layout requirement](../../specs/demo-authoring-pipeline.md#proposed-physical-project-and-edition-layout)
for the matching navigation, compatibility, and acceptance criteria.

The [M1/M1b completion plan](../../specs/milestone-roadmap.md#m1m1b-completion-plan)
keeps this requested layout in current authoring closeout package C6. The D6
schema, journal, recovery, and migration contract above is accepted for its
bounded implementation scope. It does not change the accepted single-file
format or mark implementation acceptance complete; C6 remains Planned. The visual
hierarchy and cross-edition chat can use the accepted single-file store first;
neither authorizes a multi-file migration. The separate D2 rules determine
whether a project folder is app-owned and safe to recycle.

## Project Pack link storage — Accepted

The [accepted Project Pack link behavior](../../specs/demo-authoring-pipeline.md#project-pack-references--accepted)
requires older apps to refuse linked Projects without changing their files.
Store the links in `demo.yaml`, where the Project already saves and validates
its own data. A separate file could be missed by an older app and would add
another save boundary. An extra field under version `1` or `2` would rely on
an unknown-field error instead of the existing unsupported-version check.

Use manifest `schemaVersion: 3` when a Project has Pack links. Add a required,
nonempty `packDependencies` list. Each entry contains `packId`, `version`,
and `contentHash` using the accepted Pack identity and hash formats. Validate
the whole manifest. Version `3` retains the Project's existing layout: use
the strict version `1` shape for nested `editions`, or the strict version `2`
shape for `editionIds` and a manifest `revision`. Keep edition file versions,
reference records, and media paths unchanged. Do not mix the two shapes.
Projects without links keep their current format. Adding the first link
changes the manifest format on save; removing the last link restores the
same layout's version `1` or `2` on save.

Use the existing project lock, expected-version checks, and save boundary
for each layout. For split-layout saves that read or write a version `3`
manifest, use journal `schemaVersion: 2` with the same entries and recovery
rules. Older recovery code rejects that journal before it installs or
removes any files. Keep staged files and backups for an app that supports
the journal. Normal saves that neither read nor write version `3` keep the
existing journal format. An unsupported manifest or stale snapshot must
block the save before any Project data changes.

## Consequences

- M1 can load, validate, save, copy, and back up a project without a service.
- A single YAML file gives M1 one atomic save boundary for project metadata,
  references, editions, and story plans.
- Local media files are separate from the YAML save. Fresh paths and
  exclusive/no-overwrite writes preserve existing media. A failed or
  interrupted import, YAML save, or media deletion can leave an unused file,
  which can be removed later; none may break a live reference.
- Two people or processes must not edit one project at the same time. This
  choice does not add merge or sync behavior.
- If project size or independent edition work makes one file hard to manage,
  a later ADR can move to separate edition files with an explicit migration.
- The requested physical project/edition layout remains Proposed. The D6
  detailed contract is accepted for its bounded scope, but it does not change
  the accepted M1 layout or mark implementation acceptance complete.
- The current worktree includes the storage implementation and fixture tests
  for YAML validation, create/save behavior, external-edit detection,
  concurrent saves, atomic replacement failure, media paths, and shared-media
  removal. The packaged UI smoke wrote a test `demo.yaml`, but did not verify
  reopening or editing it. See the M1 acceptance table for the exact evidence
  and open checks. This ADR records the storage choice; it does not select
  model integration or approve the wider pipeline.

## Related decisions

- [Demo authoring pipeline specification](../../specs/demo-authoring-pipeline.md)
- [Demo Creator architecture overview](../overview.md)
- [ADR 0010: Use Electron and the official Copilot SDK for M1 authoring](./0010-m1-electron-and-copilot-sdk.md)
  complements this storage choice without changing its schema or save rules.
