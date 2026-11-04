# Specification: Recreate Microsoft products with high-fidelity product packs

**Status:** Proposed.

This specification is for contributors who build or maintain product packs.
A product pack is a versioned library of product screens, design tokens,
icons, fixtures, references, and fidelity tests that Demo Creator uses to
recreate a real product. Nothing in this document is implemented. The choice
to build packs from live product captures is recorded in
[ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).

## Problem and goals

An audience notices when a recreated screen differs from the real product:
the wrong font weight, a 36 px control where the product uses 32 px, or a
substitute icon. Hand-built screens drift from the real product, and each
demo rebuilds the same screens.

Goals:

1. Every surface is a faithful, full-screen recreation of a real product,
   including typography, spacing, colors, and real icons.
2. Surfaces are reusable across demos and editions.
3. Fidelity is measured by tests against reference captures, not by opinion.
4. Packs show when the real product changes.

## Non-goals

- Packs don't run real product code or call real product APIs during a demo.
- Packs don't recreate a whole product. A pack contains the screens that demos
  need.
- Packs don't grant any right to use a product's UI or marks. See
  [Licensing](#licensing).

## Intended behavior and requirements

Requirement IDs use the prefix `PACK`.

### Pack contents

**PACK-1:** A pack contains:

| Part | Requirement |
| --- | --- |
| Shell components and primitives | The product's frame, such as headers, navigation, and panes, and the primitives that screens are built from, such as buttons, inputs, dropdowns, tables, and charts. |
| Design tokens | Typography, color, spacing, radius, elevation, and motion values harvested from the live product. |
| Icon library | Real SVG icons harvested from the live product's bundles. |
| Fixture schema and stable targets | The fixture fields each surface reads, and the `data-demo-target` values that choreography can address. |
| Reference captures | Captures of each surface at 100% and 125% UI scale, with provenance. |
| Fidelity tests | Computed-style assertions, image diffs, and icon byte-identity tests. |
| License file | The terms that apply to the pack's content. |
| Manifest | Pack name, semantic version, product build captured, and the list of surfaces. |

### Design tokens

- **PACK-2:** The Azure portal and Microsoft Foundry packs use Fluent UI v9
  tokens. At 100% UI scale, the pack builder measures each reference screen's
  captured styles and uses those measurements as fidelity targets. Current
  examples are body text 14 px, standard control height 32 px, and blade
  titles 24 px with semibold (600) weight.
- **PACK-3:** Surfaces use only pack tokens and primitives. A literal color,
  font size, or spacing value in a surface fails the pack lint check.

### Icon library

- **PACK-4:** Icons are SVGs harvested from the live product's bundles, with
  provenance. A pack must not substitute a look-alike icon.
- **PACK-5:** The pack builder makes every gradient, clip path, mask, and
  filter ID in an icon unique by applying a deterministic per-icon prefix, so
  two icons on one page can't share an ID. The pack stores the harvested
  original and the prefixed result.
- **PACK-6:** The icon byte-identity test applies the same prefix transform to
  the harvested original and compares the result byte for byte with the icon
  the surface renders.

### Fixture schema and stable targets

- **PACK-7:** Each surface declares its fixture fields with types. A surface
  without a required fixture value fails to render and reports the missing
  field. It never shows a placeholder.
- **PACK-8:** Each interactive element that choreography can address has a
  `data-demo-target` value that stays the same across pack versions. Removing
  or renaming a target is a breaking change.
- **PACK-9:** Targets can carry semantic tags, such as `setup` or
  `nodepool.existing`, that [Quality gates](./quality-gates.md) use. For
  example, executive editions avoid `setup` surfaces, and managed flows avoid
  picking existing node pools.
- **PACK-10:** Charts, tables, and dashboards bind to fixture series. An empty
  series fails the "no empty dashboards" gate.

### Reference captures and fidelity tests

- **PACK-11:** Each surface has reference captures at 100% and 125% UI scale.
  Each capture records URL, time, viewport, device pixel ratio (DPR), and
  product build. See [Live capture browser](./live-capture-browser.md#captures).
- **PACK-12:** Computed-style assertions compare the surface's computed font
  family, size, weight, line height, color, and box size for each tagged
  element with the reference DOM capture.
- **PACK-13:** Image diff tests render the surface with the reference's
  fixture values at the reference's viewport and DPR, then produce an overlay
  diff and a side-by-side image. The test fails when the differing-pixel ratio
  exceeds the pack's threshold.
- **PACK-14:** Fidelity tests run in the pack's continuous integration and in
  the pack builder's grading step.

### Pack builder

- **PACK-15:** The pack builder runs these steps:
  1. Capture live pages through the [live capture browser](./live-capture-browser.md).
  2. Harvest tokens from computed styles and icons from bundles.
  3. Ask an LLM to generate components from the captured DOM and styles, using
     only pack primitives and tokens.
  4. Grade the result against the references with the fidelity tests and the
     fidelity grade decision (DEC-7 in the
     [decision catalog](./ai-decision-layer.md#decision-catalog)).
  5. Show the author the side-by-side result, the measured differences, and
     the grade. The component joins the pack only after it passes the
     fidelity tests and the author accepts it.
- **PACK-16:** A failed fidelity test can't be accepted by a model grade. The
  deterministic test result wins. See
  [ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md).

### Drift watch

- **PACK-17:** A scheduled drift watch re-captures each surface's reference
  pages and compares DOM structure, tokens, and icon hashes with the stored
  references.
- **PACK-18:** A structural change, a token change, or an icon hash change
  creates a drift report with the old and new captures. The drift watch never
  changes a pack on its own. A pack builder run can propose an update.

### Starter packs

**PACK-19:** The first version plans these starter packs:

| Pack | Surfaces |
| --- | --- |
| Azure portal | Shell, blades, inline "label : value" Essentials panel, create wizard, Azure Resource Manager (ARM) deployment progress, Cost analysis, access control (IAM), Kubernetes center, AI workload manager for AKS, Agent gateway, and Azure Arc. |
| Microsoft Foundry | Shell and the screens that demos need, such as the model catalog, deployments, and agents. The surface list is an open question. |
| Visual Studio Code | Light Modern and Dark themes over one shared shell: title bar, activity bar, Explorer, editor and diff, Chat panel, and status bar. Includes the Foundry Toolkit view. |
| Azure CLI and terminal | Windows Terminal with Cascadia Mono. Output recorded from real `az` runs in table, JSON, and YAML formats, templated with fixtures, with typing and progress animation. |
| Kubernetes tools | kubectl, Helm, Argo CD, and Grafana. |
| Collaboration | Microsoft Teams, Microsoft Outlook, and GitHub. |

- **PACK-20:** For the Azure CLI pack, each recorded output keeps the command,
  the CLI version, and the raw output. Fixture values replace only the
  recorded values that the fixture schema marks as variable.
- **PACK-21:** A structure check re-runs each recorded command against a
  sandbox subscription and compares the output's structure (columns, keys,
  and nesting), not its values. This check runs only against an allowlisted
  sandbox subscription. See [Live capture browser](./live-capture-browser.md#safety).

### Licensing

- **PACK-22:** Microsoft product UI recreations are for internal and field
  demos.
- **PACK-23:** Third-party marks and UI, such as Grafana, Argo CD, and Helm,
  follow their owners' licenses and trademark policies.
- **PACK-24:** Each pack contains a license file that states which terms apply
  to its content.

## Contracts and boundaries

- **Pack format.** A pack is a versioned package with a manifest. The package
  format is an open question.
- **Pack lock.** Each edition pins pack versions. A new pack version doesn't
  change an edition until the author updates the pin.
- **Stable targets.** The `data-demo-target` values and fixture schema are the
  pack's public contract with choreography. Breaking either needs a major
  version.
- **Ownership.** Packs own surfaces, tokens, icons, and fidelity tests.
  Editions own fixture values.

## Failure and recovery

- If a reference page can't be captured because of sign-in or permissions, the
  pack builder stops and asks for author takeover in the
  [capture panel](./demo-authoring-pipeline.md#authoring-interface).
- If a generated component fails fidelity tests, the builder keeps the failed
  result and the diffs for review and doesn't add it to the pack.
- If drift watch can't reach a page, it records the failure and keeps the
  existing references.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Portal and Foundry computed styles match measurements from captured references at 100% UI scale (current examples: 14 px body text, 32 px standard controls, and 24 px blade titles at weight 600). | Computed-style test per surface. | Planned |
| A surface with a literal color or size value fails the lint check. | Lint test with a seeded violation. | Planned |
| Every rendered icon is byte-identical to its prefixed harvested original. | Icon byte-identity test across all surfaces. | Planned |
| No two icons rendered on one page share a gradient, clip path, mask, or filter ID. | DOM test that collects IDs on each surface. | Planned |
| The differing-pixel ratio between a surface and its reference is at or under the pack threshold at 100% and 125%. | Image diff test per surface and scale. | Planned |
| A surface missing a required fixture value fails to render and names the field. | Unit test with one missing field. | Planned |
| Renaming a `data-demo-target` fails the pack contract test unless the major version changes. | Contract test against the previous pack version. | Planned |
| A changed icon on a live page produces a drift report and doesn't change the pack. | Drift watch test with a modified reference page. | Planned |
| A CLI structure check never runs against a subscription outside the sandbox allowlist. | Unit test with a non-allowlisted subscription. | Planned |
| Each pack contains a license file. | Pack contract test. | Planned |

## Rollout and compatibility

The team builds the Azure portal pack first, because the most demos need it,
then the remaining starter packs. Pack versions follow semantic versioning.

## Open questions and decisions

1. What differing-pixel threshold applies to image diffs, and does it differ by
   surface type?
2. Which Microsoft Foundry screens does the first Foundry pack include?
3. Which package format do packs use, and where are they published?
4. How often does drift watch run for each pack?
5. Which sandbox subscription runs CLI structure checks, and who owns it?
6. Do the Microsoft product UI terms allow a hosted demo site that people
   outside Microsoft can open? See
   [Render and delivery](./render-and-delivery.md#open-questions-and-decisions).

Related decisions:
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md)
and [ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).
