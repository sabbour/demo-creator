# ADR 0026: Make prototype Packs ready after build

**Status:** Proposed.
**Acceptance:** Planned.
**Date:** 2026-11-24.

## Context

Authors build Packs to make mock demos. The earlier flow asks them to
review downloaded assets, accept a saved version, and manage separate
draft and library states.

## Options considered

- Keep review and acceptance. Authors must advance each Pack by hand.
- Save the Pack after build. Main runs safety and integrity checks and
  makes the result available in demos.

## Decision

Use the [simplified Pack flow](../../specs/product-packs.md#simplified-pack-flow).
The author describes the Pack in Chat and approves each site once. The
agent finds and downloads assets and builds the Pack. Main saves a ready
version after the build succeeds.

Downloaded assets are usable as soon as download and safety checks succeed.
Their source record contains the site and sanitized page URL. The prototype
has no rights declaration, rights findings, Pack review, acceptance, or
publishing gate.

**Publishing clause superseded on 2026-11-27:** [ADR 0033](./0033-exchange-immutable-pack-versions.md)
accepts publishing as a separate Pack Exchange action. The local build and
save flow stays unchanged.

## Consequences

Keep browser and download boundaries, SVG safety, capture privacy, and
model Send consent. Keep the [versioned Pack format](../../specs/product-pack-format.md)
and exact Demo pins. A failed build leaves the last ready version usable.

## Related decisions

- Supersedes the Pack review, rights, and author acceptance clauses in
  [ADR 0004](./0004-packs-built-from-live-product-captures.md),
  [ADR 0017](./0017-isolated-pack-preview-helper.md),
  [ADR 0018](./0018-pack-authoring-in-shared-workspace.md),
  [ADR 0021](./0021-icon-only-pack-collections.md), and
  [ADR 0024](./0024-agent-led-pack-creation-and-single-source-approval.md).
  Keep the isolation, workspace, collection, and site approval decisions.
- [Architecture decision index](../overview.md#9-architecture-decisions)
