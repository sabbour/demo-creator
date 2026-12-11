# ADR 0046: Verify Component Pack usability before completion

**Status:** Proposed.

## Context

A Component Pack can compile even when a Project agent cannot build a
new flow with it. An example can pass by replaying the source page with
its original data. The build needs to test the Project agent's actual
starting point: the consumer manifest and an exact version of the kit.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep the current handoff check separate from completion. | Preserves a short build. A Pack can complete before a Project agent finds an unusable interface. |
| Let the Pack agent write and check a new example in its current session. | Reuses the current session. The agent can use capture data, draft files, and knowledge that a Project agent does not have. |
| Run a fresh Project-style consumer session and let Main verify its output. | Tests the kit with the same inputs available to a consumer. Adds a bounded agent run and an isolated render. |

## Decision

Require the fresh session before completion. Main derives the task and
expected result from the saved coverage and runs it against an immutable,
read-only view of the current consumer kit and the author's exact Pack
pins. Resolve the named icons, public components, and design tokens
under [PACK-58](../../specs/product-packs.md#pack-58--check-the-public-kit-before-completion).
The check requires no specific component library. Reuse
the prototype-building agent instructions and isolated build and preview
paths. Give the run its own workspace and session; do not create or modify
a user's Project or inherit a user session's tools, grants, or transcript.

The agent produces a local composition. Main owns the compiled identity
map, drives the rendered kit instances, and checks their output. This
prevents a hand-built replacement from passing by importing a component
without using it. Main chooses a static two-dataset recipe when coverage
records no supported interaction or navigation.

Main enforces the time and call budgets and owns cleanup. It records the
recipe and seed to repeat the same test. Reuse an exact passing result
instead of starting another session for unchanged inputs. Reject late
results after cancellation or an input change. This changes ADR 0031's
handoff-only rule for new Component Pack builds. Keep its consumer
manifest and exact-version contract.
[PACK-60](../../specs/product-packs.md#pack-60--require-a-fresh-project-agent-smoke-test)
defines the limits, result identity, and retry behavior.

## Consequences

- The Pack agent cannot pass the test by reusing its own capture replay.
- An uncached check needs a connected agent and an isolated compiler and
  preview. Report a failed or unavailable check without hiding draft
  preview. The host stops and cleans up attempts that exhaust a budget.
- Bind the run to the same resolved kit that the Project will receive.
  If acceptance changes tested files or pins, require a new pass before
  promoting the version. Keep capture fidelity results separate.
- Verify the [format 3 evidence transition](../../specs/product-pack-format.md#component-pack-format-3-evidence--proposed)
  before enabling the gate. The fresh session reads the distributable
  kit, not the local capture store.

## Related decisions

- [ADR 0003](./0003-deterministic-gates-are-authoritative.md): deterministic checks are authoritative.
- [ADR 0017](./0017-isolated-pack-preview-helper.md): isolated Pack preview.
- [ADR 0031](./0031-versioned-component-pack-consumer-contract.md): consumer manifest and reusable React templates.
- [ADR 0043](./0043-prototype-workspace-owner.md): prototype agent and Project ownership.
- [Architecture decision index](../overview.md#9-architecture-decisions).
