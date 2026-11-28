# ADR 0021: Represent icon-only Packs as asset collections

**Status:** Accepted on 2026-11-19 for the local icon-only design in
PACKFMT-15–18 and PACK-43. PACKFMT-19 and Demo asset bindings remain
Proposed. Implementation, tests, live acceptance, and deployment remain
Planned.

## Context

A Pack must support a reusable collection of original icons without a story,
project, edition, or runnable component. The v1 candidate and manifest
require a component; the v1 candidate requires source files.
Component preview and validation assume generated code. Cue reuse exposes
only `PackComponentRef`.

The existing manifest already has asset records linked to files and evidence,
including original and transformed icon roles. Reusing these records avoids
a second catalog. The choice changes the serialized format, acceptance gate
applicability, preview trust boundary, and downstream asset references. It is
a consequential architectural extension rather than a form-only change.

The shared IconCloud request is for one Pack of 1,466 icons. Current browser
discovery checks only the first 32 image and SVG matches and replaces
earlier results. Acquisition also caps each request at 32. The icon
workspace and package limits reject the full inventory. Raising shared
limits would increase the work allowed for v1 components without fixing
discovery, approval, or persistence.

## Options considered

| Option | Benefits | Costs and limits |
| --- | --- | --- |
| Keep the component-only contract | No format change | Cannot represent an icon-only resource; reject a dummy component or generated wrapper as a workaround |
| Permit empty components in the existing v1 schema | Small schema edit | Leaves build/runtime requirements ambiguous and risks weakening validation for component Packs |
| Create a separate icon catalog/store | Special-purpose asset workflow | Duplicates Pack identity, rights, library, integrity, and version handling |
| Add a versioned icon-collection branch using existing asset records | Clear content and validation boundary; one Pack library; preserves v1 behavior | Needs strict branch dispatch, asset safety checks, inert gallery, and direct asset consumers |

## Decision

Ahmed Sabbour approved the local icon-collection branch on 2026-11-19.
[PACKFMT-15–18](../../specs/product-pack-format.md#icon-only-collection-extension)
cover local creation, draft save and reopen, full-library intake, asset
validation, and exact-version library acceptance.
Use format version `2` with an explicit icon-collection kind. Preserve
existing component artifacts and their source, build, control, isolation,
and hashing rules in v1.

Main materializes selected, reviewed original assets and deterministic
derivatives using the existing asset/file/evidence links. The icon branch
contains no runnable component or authorable source. An app-owned gallery
displays validated inert images through bounded handles rather than running
Pack code or injecting SVG into the trusted DOM.

For a full shared-page selection, Main assembles a stable inventory in
bounded pages and acquires original bytes in bounded batches under one
author-approved draft change. Every acquisition entry point checks that
approval against the exact inventory and current Pack revision, browser
share, and navigation before fetching and again before publishing the draft.
Main resolves approved item identities to sources, checks permitted origins
before fetches and redirects, and caps time, concurrency, and bytes while
reading. Renderer or model input cannot grant fetch authority. Publish one
draft revision after intake completes under the
[unsafe SVG amendment](#amendment-omit-unsafe-svgs-and-rediscover-on-retry).
Stop, revocation, or stale scope cancel pending work and discard staged
results. Do not persist live authority for retry.

Derive validation applicability from the strict branch. Icon safety,
integrity, provenance, rights, and original-to-packaged identity are required.
Component build/control/runtime checks are not applicable, not fabricated
passing records. Keep exact-hash author acceptance and the immutable library.
Use bounded file staging with small metadata reads, not a workspace snapshot
that duplicates all package bytes. Keep per-icon receipts and their rights
links when several receipts share a verified license. Reuse the library's
existing staged install and publish acceptance after full verification.

**Downstream proposal (PACKFMT-19).** Use an exact Pack/version/asset
reference for downstream authored icon positions, distinct from component
references. A versioned consuming-document extension must preserve
existing stories and references. No asset use silently adds a component,
changes a pin, or upgrades old documents.

The author journey and recovery actions are defined in
[PACK-43](../../specs/product-packs.md#pack-43--standalone-icon-only-collections).
Source-term consent, rights approval, and permission to send assets to a
model remain separate from this decision. The
[architecture overview](../overview.md#9-architecture-decisions) indexes it.

## Consequences

Authors create and review icon resources without generating dummy code.
Component Packs continue to use their existing gallery and runtime policy.
One library retains exact versions, rights, provenance, and acceptance.

Version-aware candidate, storage, validation, and consumer paths are required.
Old readers must reject the new format rather than losing icon bindings.
Untrusted icon parsing needs bounded safety and decode checks before display.
Receipt provenance must describe the actual icon source rather than a
fabricated page capture. Native generated-code isolation remains a separate
component requirement.

Pipeline is the proposed implementation owner. Resolve the supported inventory
and access path, measured limits, and terms scope in the
[Product Packs open questions](../../specs/product-packs.md#open-questions-and-decisions)
before live acceptance.

## Amendment: Omit unsafe SVGs and rediscover on retry

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-27.

An icon collection build omits an SVG that contains active or external
content. Main names the icon in the error and records its name and reason
as a failure in the Pack's check report. Main imports the rest and saves
the report with the Pack when at least one valid icon remains and the
other required checks pass. The unsafe bytes do not enter the Pack or
preview. A build with no valid icons fails and preserves the prior version.
This changes collection handling, not the SVG safety checks or the
validation of icons in accepted dependency Packs.

When **Try again** repeats a browser-sourced download after a failure,
Main rediscovers the icon list from the source page. Main binds the
selection to that fresh inventory before downloading under the current
site decision. Stop, revoked approval, stale bindings, and other intake
failures retain their existing protections.
See [PACK-43](../../specs/product-packs.md#unsafe-svg-and-retry).

## Related decisions

- [ADR 0003: Treat deterministic gates as authoritative](./0003-deterministic-gates-are-authoritative.md)
- [ADR 0004: Build product packs from live product captures](./0004-packs-built-from-live-product-captures.md)
- [ADR 0017: Show an isolated interactive Pack gallery](./0017-isolated-pack-preview-helper.md) remains unchanged for generated component code.
- [ADR 0018: Author Packs with shared chat controls and canvases](./0018-pack-authoring-in-shared-workspace.md) supplies the shared workspace and separate Pack conversation.
- [ADR 0019: Control a shared WebView2 page with Playwright](./0019-main-owned-live-browser-control.md) supplies browser sharing, not Pack acquisition approval.
