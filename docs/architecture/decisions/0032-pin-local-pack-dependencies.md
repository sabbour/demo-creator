# ADR 0032: Pin Pack dependencies to accepted local versions

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-27.

**Amendment — 2026-11-27:** The finished Component Pack bundles the full
icon inventory of each pinned dependency.

**Fluent library split amendment — 2026-11-27:** Split the 17,219 Fluent
UI System Icons from [IconCloud](https://iconcloud.design) into **Fluent
Regular** (8,547 source icons) and **Fluent Filled** (8,672 source icons).
Both fit under the existing 10,000-icon limit. The limit is unchanged.

## Context

Projects can pin Packs, but a Pack cannot declare another Pack as an input.
An Azure portal Component Pack needs exact Azure and Fluent UI icons to
match the captured interface. An author should be able to select assets
from the accepted icon Packs and reproduce the build offline. The
prototype-building agent also needs to know which icons the public
components and templates use.

## Options considered

| Option | Trade-off |
| --- | --- |
| Copy icons into each Component Pack without dependency records. | Keeps the library simple. Loses the link between the copied icons and the accepted version, so authors cannot see who depends on that version or upgrade it as a unit. |
| Pin accepted local versions and bundle every icon from each pinned Pack. | Preserves exact inputs and makes the full libraries available offline. Increases package size and requires pin checks, a list of dependents, and rebuilds on upgrade. |
| Resolve a range or the latest version at build or preview time. | Picks up changes without author action. The same saved Pack can then render differently or fail to build offline. |

## Decision

Use the local Pack library as the sole authority for dependency resolution.
A dependency pin contains the Pack ID, exact version, and package content
hash. The host validates the pins and permits Component Packs to depend on
accepted icon Packs. The pin does not encode a kind-specific ID, so a later
decision can allow Component Packs as dependencies without changing what
an exact pin means. This decision does not add recursive resolution or
permission to load another Pack's code.

The host gives the Component Pack agent a bounded, read-only view of its
pinned icons. Bundle every icon from each pinned icon Pack through the
existing validated asset path and the same SVG sanitizer. The package
manifest owns dependency integrity. The versioned consumer manifest lists
the pins, the full bundled icon inventory, and separate icon usage records
for public components and templates. This extends
[ADR 0031](./0031-versioned-component-pack-consumer-contract.md).
See [PACK-55](../../specs/product-packs.md#pack-55--pack-to-pack-dependencies)
for the author workflow, tool contract, and acceptance criteria.

## Consequences

- Builds depend on the exact local inputs. Preview uses the verified
  bundled icons without a runtime library lookup or network access.
- Bundling full icon libraries increases Component Pack size. A build
  that exceeds a package limit fails instead of dropping icons.
- The library protects pinned versions from deletion. An upgrade requires
  an author action, a new build, and fresh comparison results. It does not
  rewrite frozen versions.
- The host must refuse a build or gate when a pin fails validation, even
  when the dependent Pack already contains a copy of the icon.
- The Azure portal dependency build waits until **Azure Icons**,
  **Fluent Regular**, and **Fluent Filled** are accepted as local icon
  Packs. The finished Pack bundles every icon from all three pins.
  Measure the fidelity change across every captured page pattern.

## Related decisions

- [ADR 0021](./0021-icon-only-pack-collections.md): icon-only Pack format
  and asset safety checks.
- [ADR 0030](./0030-separate-component-pack-agent-with-shared-tools.md):
  Component Pack agent and shared host tools.
- [Architecture decision index](../overview.md#9-architecture-decisions).
