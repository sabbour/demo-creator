# ADR 0039: Import supported Projects into a managed destination

**Status:** Proposed.
**Acceptance:** Planned.

## Context

Open uses an existing Project location. Import needs an independent managed
copy so the author can work without changing the source. It must preserve
Project identity and dependency pins.

## Options considered

- **Copy a supported Project and its declared local assets.** Reuse the
  existing format and validator. Check paths, required files and identity
  before committing the new location.
- **Define a portable Project ZIP.** Offer a single exchange file, but add
  a Project envelope, schema versions and a separate compatibility validator.
- **Open in place.** Avoid a copy, but leave the selected source as the
  working location. That does not meet the Import contract.

## Decision

Main stages and validates the author-selected Project documents and
declared local assets, then commits them into a dedicated app-managed
destination. Preserve Project and edition IDs and exact Pack pins.
Reject a duplicate Project ID with different content. Do not overwrite
or silently assign a new ID. Keep a missing Pack reference unresolved
when the Project can open safely; withhold its affected preview.
See the [Project lifecycle contract](../../specs/demo-authoring-pipeline.md#project-open-import-and-files-proposed).
Pack import continues to use the accepted
[PACKFMT-9 ZIP contract](../../specs/product-pack-format.md#pack-exchange-accepted).

## Consequences

Import needs no new Project format. The app must validate the declared
inventory and resolve identity before installation. It preserves the
source and separates a committed import from a later Open failure.

## Related decisions

- [ADR 0009: Project file layout](./0009-m1-project-file-layout.md)
- [ADR 0033: Immutable Pack exchange](./0033-exchange-immutable-pack-versions.md)
