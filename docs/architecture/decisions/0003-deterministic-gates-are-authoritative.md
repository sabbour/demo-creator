# ADR 0003: Treat deterministic gates as authoritative

**Status:** Proposed.

## Context

Many demo quality properties are measurable: action drift, idle time, runtime
against the cap, prices, cursor jumps, and computed styles. Others need
judgment: whether narration explains value, or whether a frame looks
cluttered. In earlier hand-built work, some failures were passed by loosening
a check or by accepting a reviewer's impression instead of fixing the cause.

Decision drivers:

- A measured fact must never be overridden by an opinion, human or model.
- Gates must be reproducible: the same input gives the same result.
- Judgment-based checks still need a place in the workflow.
- Gates must not become weaker over time to let a demo through.

## Options considered

1. **Model-judged quality, deterministic checks advisory.** A model reviews
   each output and decides pass or fail, using measurements as context. This
   covers judgment-based properties in one step, but results can vary between
   runs, can't be audited against a threshold, and a confident model could
   pass a measurable failure.
2. **Human sign-off only.** The author watches each output and decides. This
   catches what matters to the author, but doesn't scale, misses frame-level
   problems such as a 2 px cursor jump, and repeats the hand-built process.
3. **Deterministic gates authoritative; models explain and propose.** Every
   measurable property is a gate computed from data with a fixed threshold.
   Models can add findings, explain failures, and propose fixes, but can't
   change a deterministic result. Judgment-only properties become
   decision-supported findings that route to the author.

## Decision

Choose option 3. The gate engine computes every measurable property in the
[quality gates specification](../../specs/quality-gates.md) and its result is
final. Decisions from the [AI decision layer](../../specs/ai-decision-layer.md)
can add findings and propose fixes, never clear a failure. A gate that can't
compute its measure fails. Thresholds can be made stricter but not looser for
final renders and publishing, and no gate can be skipped for them. Quick drafts
record failures without stopping, so authors can review work in progress.

## Consequences

- Gate results are reproducible and auditable, and every failure has a
  measured value and evidence.
- Some useful checks need careful definition, such as a measure for reading UI
  text aloud. Until a measure exists, a property can only be a
  decision-supported finding.
- Authors can't ship around a failing gate. A failure must be fixed in the
  source, or the gate must be changed through a new ADR that supersedes this
  one for that gate.
- The gate engine must be fast enough to run in preflight on every change.

## Related decisions

- [ADR 0001: Compile one story source to the interactive site and the film](./0001-single-source-story-compiles-to-site-and-film.md)
- [ADR 0002: Generate content with language models and make closed-ended calls with a decision model](./0002-llm-generation-with-decision-model-control.md)
