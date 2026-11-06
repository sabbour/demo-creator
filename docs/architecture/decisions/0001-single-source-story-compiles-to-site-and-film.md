# ADR 0001: Compile one story source to the interactive site and the film

**Status:** Proposed.

## Context

Demo Creator must produce three outputs for each edition: a hosted interactive
site with narrated, stage, and record modes; a narrated film; and presenter
assets. Hand-built production requires repeated generation, capture, review,
and delivery steps. The currently inspected Caldova source already uses
shared story/player code and capture scripts, but that machinery is not an
app-owned saved workflow. Its source owner reports manual edition changes and
cross-mode order/state gaps. The
[verified reuse map](../../specs/demo-authoring-pipeline.md#verified-reuse-map-and-remaining-manual-work)
records source identity and adaptation points; it is not Demo Creator
implementation evidence.

Decision drivers:

- A narration or choreography change must update every output.
- The site and the film must show the same motion and timing.
- Outputs must be reproducible from the source and traceable by hash.
- Authors must be able to review every output before it's delivered.
- Accepted inputs must run again without repeated author prompts, while new
  model generation remains a separate reviewed activity.

## Options considered

1. **Separate tools per output.** Build the site in a web framework, edit the
   film in a video editor, and write the speaker script by hand. Each tool is
   mature and familiar, and editors can fine-tune each output. Every change
   must be made several times, nothing enforces agreement between outputs, and
   gates can't check the film against the source.
2. **Record the site by hand.** Build only the site, and screen-record it for
   the film. This removes duplicate screen work, but the recording depends on
   the machine, the timing varies between takes, and chapters, captions, and
   the speaker script still need manual work.
3. **One source compiled to every output.** Store the story, choreography,
   fixtures, and run settings as one versioned source per edition. Compile the
   site from it, render the film from the same player runtime in record mode,
   and generate presenter assets from the same story. This needs a stricter
   data model and a player that runs on both a real-time clock and a virtual
   clock.

## Decision

Choose option 3. Each edition has one source. The pipeline compiles it to the
site, the film, and presenter assets, and every output records the source
hash. The film is rendered from the same player runtime that the site uses.

A saved declarative production recipe describes selected References/Packs,
edition/story/fixtures, runtime/render profiles and typed local stages. An
immutable lock pins accepted input bytes, exact versions, hashes and approval
bindings. Stages persist outputs and diagnostics, invalidate downstream
results when inputs change, and resume only from current verified artifacts.
Reuse the verified story/interaction/checkpoint, audio validation and capture/
assembly routines where their contracts fit; do not introduce another agent
or orchestration framework.

Fresh model drafts or new external-service results are not byte-reproducible.
They require the applicable consent and author review before entering a new
lock. Determinism applies to downstream processing of the same accepted
inputs within the declared runtime/encoder environment. A saved approval is
not permission for a new model/Speech/capture/publish/upload effect.

The data model and pipeline are in the
[demo authoring pipeline specification](../../specs/demo-authoring-pipeline.md).
The player modes are in
[playback and stage mode](../../specs/playback-and-stage-mode.md), and the
render and delivery steps are in
[render and delivery](../../specs/render-and-delivery.md).

## Consequences

- A change to narration or choreography reaches every output on the next build,
  and gates can check every output against one source.
- The data model must express everything that any output needs, such as
  chapter titles for films and stage steps for presenters. Effects that the
  model can't express aren't available.
- The player runtime must support a virtual clock for frame-by-frame renders.
  [ADR 0006](./0006-frame-driven-zoom-and-virtual-cursor.md) records how.
- Authors can't hand-edit a film after rendering. A fix must go through the
  source.
- Stateful controls use the same transition path in play, record and stage.
  Check actual checkpoint/order continuity, not just equal planned arrays.
- Pack/reference/runtime/profile changes invalidate affected cached outputs
  and gate results. Reuse/resume preserves the last valid artifacts rather
  than silently mixing versions.
- Preview feedback is pinned to a source/build/clock or actual video PTS.
  Annotation does not edit a site; an explicit Chat Send and guarded source
  review precede regeneration.

## Related decisions

- [ADR 0003: Treat deterministic gates as authoritative](./0003-deterministic-gates-are-authoritative.md)
- [ADR 0004: Build product packs from live product captures](./0004-packs-built-from-live-product-captures.md)
- [ADR 0006: Drive zoom and cursor motion from frames on a virtual clock](./0006-frame-driven-zoom-and-virtual-cursor.md)
