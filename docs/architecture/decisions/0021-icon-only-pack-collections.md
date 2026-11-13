# ADR 0021: Represent icon-only Packs as asset collections

**Status:** Proposed.

## Context

A Pack must support a reusable collection of original icons without a story,
project, edition, or runnable component. Current strict candidate and
manifest schemas require a component; the candidate requires source files.
Preview and validation assume generated component code. Cue reuse exposes
only `PackComponentRef`.

The existing manifest already has asset records linked to files and evidence,
including original and transformed icon roles. Reusing these records avoids
a second catalog. The choice changes the serialized format, acceptance gate
applicability, preview trust boundary, and downstream asset references. It is
a consequential architectural extension rather than a form-only change.

## Options considered

| Option | Benefits | Costs and limits |
| --- | --- | --- |
| Keep the component-only contract | No format change | Cannot represent an icon-only resource; reject a dummy component or generated wrapper as a workaround |
| Permit empty components in the existing v1 schema | Small schema edit | Leaves build/runtime requirements ambiguous and risks weakening validation for component Packs |
| Create a separate icon catalog/store | Special-purpose asset workflow | Duplicates Pack identity, rights, library, integrity, and version handling |
| Add a versioned icon-collection branch using existing asset records | Clear content and validation boundary; one Pack library; preserves v1 behavior | Needs strict branch dispatch, asset safety checks, inert gallery, and direct asset consumers |

## Decision

Propose the versioned icon-collection branch in
[PACKFMT-15–19](../../specs/product-pack-format.md#icon-only-collection-extension-proposed).
Use format version `2` with an explicit icon-collection kind. Preserve
existing component artifacts and their source, build, control, isolation,
and hashing rules in v1.

Main materializes selected, reviewed original assets and deterministic
derivatives using the existing asset/file/evidence links. The icon branch
contains no runnable component or authorable source. An app-owned gallery
displays validated inert images through bounded handles rather than running
Pack code or injecting SVG into the trusted DOM.

Derive validation applicability from the strict branch. Icon safety,
integrity, provenance, rights, and original-to-packaged identity are required.
Component build/control/runtime checks are not applicable, not fabricated
passing records. Keep exact-hash author acceptance and the immutable library.

Use an exact Pack/version/asset reference for downstream authored icon
positions, distinct from component references. A versioned consuming-document
extension must preserve existing stories and references. No asset use
silently adds a component, changes a pin, or upgrades old documents.

The author journey and recovery actions are defined in
[PACK-43](../../specs/product-packs.md#pack-43--standalone-icon-only-collections-proposed).
The [architecture overview](../overview.md#9-architecture-decisions) indexes
this proposal. Implementation and acceptance remain Planned.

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

## Related decisions

- [ADR 0003: Treat deterministic gates as authoritative](./0003-deterministic-gates-are-authoritative.md)
- [ADR 0004: Build product packs from live product captures](./0004-packs-built-from-live-product-captures.md)
- [ADR 0017: Show an isolated interactive Pack gallery](./0017-isolated-pack-preview-helper.md) remains unchanged for generated component code.
- [ADR 0018: Author Packs with shared chat controls and canvases](./0018-pack-authoring-in-shared-workspace.md) supplies the shared workspace and separate Pack conversation.
