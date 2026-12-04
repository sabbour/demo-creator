# ADR 0031: Store a versioned consumer contract in the Component Pack

**Status:** Accepted.
**Acceptance:** Planned.
**Date:** 2026-11-27.

## Context

A Component Pack stores editable React components, design records, and
capture evidence. A prototype-building agent needs to find the public
components, learn how to compose them, and supply new content without
reading captured pages or reconstructing the product's layout rules. The
existing package manifest validates and loads an exact Pack version. It
does not describe that authoring contract.

## Options considered

| Option | Trade-off |
| --- | --- |
| Use the existing design records and preview entries. | Adds no format. Each consumer must infer public props, imports, and layouts from capture records and internal code. |
| Add a consumer index and React templates to the same Pack version. | Gives agents a clear entry point and reusable layouts. Requires the Pack builder to validate the index and keep examples and exports in sync. |
| Publish a separate framework or package. | Gives consumers a separate release and distribution path. Adds dependency resolution and version coordination for a kit that must already work in the offline Pack runtime. |

## Decision

Add a versioned JSON consumer manifest as an indexed file in the existing
Pack. It links stable component IDs to public React imports, usage notes,
and examples. It also links templates, design tokens, and authoring rules.
The host resolves these links from the pinned Pack. The package manifest
remains the authority for integrity, runtime compatibility, and the file
inventory. The structured design record remains the source of token values
and pattern rules.

Build templates as Pack-owned React components with typed content inputs.
They compose Pack primitives and implement observed pattern rules. Keep
the existing shared build, type-only runtime imports, and isolated preview.
[PACK-54](../../specs/product-packs.md#pack-54--pack-consumer-contract)
defines the public contract and its new screen check.

Materialize consumer schema 2 only after the candidate has a public
component. Preserve dependency schema 2 fields in the same manifest and add
public component APIs, pattern templates, token maps, examples, and guide
paths. Compile all linked examples in the normal offline Pack build. Keep the
consumer composition result outside Pack readiness and captured-screen
fidelity: a consumer failure blocks handoff for that composition, not the
existing Pack **Ready** state.

## Consequences

- The prototype-building agent can compose new screens from one pinned
  Pack without site access or a second framework.
- Public identifiers, props, slots, and events become compatibility
  obligations. The builder checks links and examples before the handoff.
- The new screen check measures composition against recorded rules.
  Keep the existing pixel comparisons for captured screens. Use the
  new result for the consumer handoff, separate from Pack readiness.

## Related decisions

- [ADR 0017](./0017-isolated-pack-preview-helper.md): isolated Pack preview.
- [ADR 0030](./0030-separate-component-pack-agent-with-shared-tools.md#amendment-page-and-form-layout-capture):
  Component Pack agent and pattern capture.
- [Architecture decision index](../overview.md#9-architecture-decisions).
