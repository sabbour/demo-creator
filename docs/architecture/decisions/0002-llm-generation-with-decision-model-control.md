# ADR 0002: Generate content with language models and make closed-ended calls with a decision model

**Status:** Proposed.

## Context

Demo Creator needs two kinds of AI work:

- **Open-ended generation:** briefs, narration, choreography plans, surface
  components, explanations of failures, and fix proposals.
- **Closed-ended decisions:** a fixed set of options, such as accept, revise, or
  reject for narration; navigate, read, or mutate for a capture action; or the
  next element to click from a list of candidates.

A demo can need hundreds of closed-ended decisions, some in sequence, as in the
capture agent loop. The app needs a probability for each option so it can act,
ask, or block based on confidence.

Decision drivers:

- Latency and cost per decision, because decisions run in loops.
- A usable, calibrated probability for each option.
- Stable results when options are reordered or paraphrased.
- Clear authority: no model overrides a measured fact.

## Options considered

1. **One LLM for everything.** Use a general LLM for generation and as a judge
   for decisions. This needs one integration and handles any question. LLM
   judgments are slower and more expensive per call, return text that must be
   parsed, give no reliable per-option probability, and can change with
   option order.
2. **Rules and the author only.** Generate with an LLM, but make every
   closed-ended call with hand-written rules or by asking the author. Rules
   are predictable, but many decisions, such as a narration rubric, can't be
   written as rules, and asking the author for every call is too slow.
3. **Purpose-trained classifiers per decision.** Train a small model for each
   catalog entry. This can be fast and accurate, but needs labeled data and
   training for every entry, and every new decision needs a new model.
4. **LLMs for generation, Microsoft-Decision-1 for closed-ended calls.**
   Microsoft-Decision-1 is a Microsoft decision model in Microsoft Foundry
   that returns a probability per option for yes or no, multiple choice, and
   ordered-scale questions, and can grade AI responses and agent actions.
   Microsoft reports it as much faster and cheaper than a large LLM and stable
   under option reordering and paraphrase. It accepts only text or JSON state
   and returns no rationale, so image-based decisions need extracted features,
   and explanations need an LLM.

## Decision

Choose option 4. LLMs generate open-ended content. Microsoft-Decision-1 makes
every closed-ended call in the
[decision catalog](../../specs/ai-decision-layer.md#decision-catalog). Each
catalog entry has an option set, criteria, configurable thresholds, and a
fallback. Confidence decides the outcome: high confidence acts, middle
confidence asks the author with the top options, and low confidence blocks and
applies the fallback. Entries start with auto-act disabled until their
thresholds are validated on labeled examples.

Deterministic checks keep authority over measurable facts, as recorded in
[ADR 0003](./0003-deterministic-gates-are-authoritative.md).

### Generation model routing amendment — Accepted

**Status of this amendment:** Accepted on 2026-11-10. Implementation and
validation remain Planned. The wider ADR remains Proposed.

For open-ended generation, use an app-owned task default that chooses an
available OpenAI model by complexity and required capabilities. Resolve it
locally against the authenticated account's inventory and trusted metadata;
show the actual model before Send. Preserve an explicit author selection.
The [AI-22 specification](../../specs/ai-decision-layer.md#generation-model-default-proposed)
defines failure and request-binding behavior. A reported account-specific
inventory is not a trustworthy recency or tier source.

Keeping one fixed model would be simpler but would not adapt to task
complexity or model availability. Delegating selection to SDK `Auto` would
hide the intended policy and conflict with the current no-Auto boundary.
The proposed local policy makes the choice visible and testable, but needs
maintained, trustworthy capability and recency data. It does not change the
decision-model role or deterministic gate precedence above.

## Consequences

- Decisions are fast and cheap enough to run in loops, and every decision has a
  probability the app can threshold and record.
- The app depends on a Microsoft Foundry deployment for decisions. When the
  deployment is unavailable, every decision falls back to its safe default,
  usually the decisions inbox.
- Frame and screenshot decisions need a feature extraction step, because the
  decision model doesn't accept images.
- Thresholds are unknown until the team labels real examples. Until then, the
  author sees more inbox items.
- Vendor-reported speed, cost, and robustness aren't yet measured on Demo
  Creator decisions. The acceptance plan in the
  [AI decision layer specification](../../specs/ai-decision-layer.md#acceptance-and-validation)
  includes that measurement.

## Related decisions

- [ADR 0003: Treat deterministic gates as authoritative](./0003-deterministic-gates-are-authoritative.md)
- [ADR 0005: Capture live references with an app-owned browser profile](./0005-app-owned-capture-browser-profile.md)
- [ADR 0007: Connect services through a wizard with least-privilege identities](./0007-connections-wizard-and-least-privilege-identities.md)
