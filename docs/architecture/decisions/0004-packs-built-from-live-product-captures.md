# ADR 0004: Build product packs from live product captures

**Status:** Proposed.

## Context

Every Demo Creator surface must be a faithful, full-screen recreation of a real
Microsoft product, down to typography, spacing, and real icons. The products
change often. Surfaces must also be interactive: the cursor clicks real
targets, dropdowns open, and fixtures supply values.

Decision drivers:

- Fidelity that tests can measure against the real product.
- Interactive, fixture-driven surfaces, not static pictures.
- Reuse across demos and editions.
- A way to detect when the real product changes.

## Options considered

1. **Hand-build screens from screenshots.** A developer recreates each screen
   by eye. This needs no tooling, but fidelity depends on the developer, small
   differences in size and weight are common, icons are often substitutes, and
   each demo repeats the work.
2. **Screenshots or video with hotspots.** Use captured images as the screen
   and overlay clickable areas. This looks exact for the captured state, but
   can't show new fixture values, dropdowns, or states that weren't captured,
   and blurs when zoomed.
3. **Design kits.** Build screens from published design kits, such as Fluent UI
   kits in Figma. Kits give correct primitives, but often differ from the
   shipped product, lack product-specific icons and layouts, and still need a
   person to compose each screen.
4. **Packs built from live captures.** Capture live pages (DOM, computed
   styles, icons, and screenshots), harvest tokens and icons, have an LLM
   generate components from the captures using only pack primitives, and grade
   the result with deterministic fidelity tests. A drift watch re-captures pages
   on a schedule. This needs a capture browser, a builder, and test
   infrastructure, and a person still reviews each component.

## Decision

Choose option 4. Each product pack contains shell components and primitives,
harvested design tokens, real harvested icons, a fixture schema with stable
targets, reference captures at 100% and 125%, fidelity tests, and a license
file. A component enters a pack only after it passes fidelity tests and the
author accepts it. Details are in the
[product packs specification](../../specs/product-packs.md), and captures come
from the [live capture browser](../../specs/live-capture-browser.md).

## Consequences

- Fidelity is measured, not judged, and a pack shows when the real product
  changes.
- Packs are reusable, so later demos cost less.
- The approach depends on the
  [app-owned capture browser](./0005-app-owned-capture-browser-profile.md) and
  on access to the live products.
- Generated components can still be wrong in ways tests don't measure, so
  author review stays necessary.
- Recreating Microsoft product UI is limited to internal and field demos, and
  third-party UI follows its owners' terms. Each pack states its terms in a
  license file.

## Related decisions

- [ADR 0003: Treat deterministic gates as authoritative](./0003-deterministic-gates-are-authoritative.md)
- [ADR 0005: Capture live references with an app-owned browser profile](./0005-app-owned-capture-browser-profile.md)
