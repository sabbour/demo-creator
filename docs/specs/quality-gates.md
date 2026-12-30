# Specification: Enforce quality gates and guardrails

**Status:** Proposed.

This specification is for contributors who build Demo Creator's gate engine.
It defines the deterministic checks that every edition must pass, the
guardrails learned from earlier hand-built demos, how each is measured, and
where each is enforced. Nothing in this document is implemented. The rule that
deterministic gates are authoritative is recorded in
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md).

## Problem and goals

Earlier hand-built demos failed in ways that a viewer notices at once: an
action that never fired because it was anchored after the narration ended,
seconds of dead air, a cursor that jumped to the center of the screen, a
dropdown value that changed without the dropdown opening, a price that didn't
match the real price, or an empty dashboard. Each failure was found by a
person watching the film. Some were fixed by loosening a check instead of
fixing the demo.

Goals:

1. Every lesson becomes a measurable gate with a stated threshold.
2. Gates run automatically at fixed points in the pipeline.
3. A measurable gate is decided by computation, never by a model's opinion.
4. Gates can't be loosened to get a demo through.

## Non-goals

- Gates don't judge whether a demo is persuasive. Narration and action-plan
  quality use the rubrics in the [AI decision layer](./ai-decision-layer.md),
  which can add findings but can't clear a failed gate.
- Gates don't fix problems on their own. Models and authors propose and apply
  fixes; gates check the result.

## Intended behavior and requirements

Requirement IDs use the prefix `GATE`.

### Gate rules

- **GATE-1:** Each gate has an ID, a rule, a measure, a threshold, a type, and
  the pipeline points where it's enforced.
- **GATE-2:** Each gate result records the gate ID, the threshold used, the
  measured value, pass or fail, the evidence location, and the hash of the
  inputs it checked. A result becomes stale when its input hash changes.
- **GATE-3:** Gate types:
  - **Deterministic:** computed from data. The result is authoritative.
  - **Deterministic with decision support:** computed from data, plus a
    decision from the [decision catalog](./ai-decision-layer.md#decision-catalog)
    that can add a finding. A decision can never change a deterministic
    failure to a pass.
- **GATE-4:** Enforcement points:
  - **Preflight:** every deterministic gate runs during
    [strict virtual preflight](./demo-authoring-pipeline.md#pipeline-stages).
  - **Draft:** a quick draft runs every gate and records each failure in its
    review metadata, but doesn't stop.
  - **Final:** a final render can't start until every blocking gate passes,
    and the gates that check output run again on the encoded film.
  - **Publish:** a publish can't start until every blocking gate passes for
    the edition being published.
  Passing every deterministic blocking gate is sufficient for the
  quality-gate layer of release; required author, connection and per-action
  approvals still apply.
  DEC-9's readiness note is advisory and can't block release.
- **GATE-5:** The author can make a threshold stricter. The app rejects a
  threshold that is looser than the default for final renders and publishing.
  No gate has a skip or override for final renders or publishing. Every
  threshold change is recorded with time and author.

### Pipeline gates

These gates check the timing and render steps of the
[demo authoring pipeline](./demo-authoring-pipeline.md#pipeline-stages).

| ID | Gate | Measure and threshold | Type | Enforced at |
| --- | --- | --- | --- | --- |
| GATE-P-1 | Natural speech rate | No synthesis request sets a prosody rate below the voice default. | Deterministic | Preflight, final |
| GATE-P-2 | Word-boundary coverage | The last word boundary ends at or before the end of the cue audio. Any padding is zero-valued PCM, and the original WAV and SDK events are unchanged. | Deterministic | Preflight, final |
| GATE-P-3 | Anchors resolved | Every action's anchor phrase appears in its cue narration, or its audio-clock fraction is from 0 to 1. | Deterministic | Preflight, final, publish |
| GATE-P-4 | No overrun | No action ends after the next action's start or after its cue ends. | Deterministic | Preflight, final, publish |
| GATE-P-5 | Every action once, in order | On the virtual clock, each action fires exactly once, in choreography order. | Deterministic | Preflight, final, publish |
| GATE-P-6 | Drift | The difference between each action's planned and actual start is under 100 ms. | Deterministic | Preflight, final, publish |
| GATE-P-7 | Runtime cap | The edition's runtime is at or under the length cap. | Deterministic | Preflight, final, publish |
| GATE-P-8 | Output conformance | The final film matches its selected supported final profile's native resolution/aspect, CFR and clock trace. Default: 2560 × 1440 at 50 fps. Requested example: 3840 × 2160, 16:9, 50 fps; not a new default. For preflight duration T and rate F, capture exactly N = ceiling(T × F) frames, with video duration N/F and less than one frame of declared end padding. At 50 fps that frame is 20 ms. Inspect native capture indices, decoded pixels/PTS, audio/caption/chapter alignment and current Pack fidelity; nominal output size/fps or upscaling alone cannot pass. See DEL-22 through DEL-25. | Deterministic | Final |
| GATE-P-9 | Cross-mode state and action continuity | Narrated, record and stage runs have the same actual transition order and state at shared logical checkpoints, excluding declared stage audio/zoom omissions. No object is visible before its creation transition; seek/reset/replay rejects stale callbacks and does not duplicate committed actions. | Deterministic | Preflight, final, publish |
| GATE-P-10 | Production lock integrity | Every compiled input/dependency hash, exact accepted Pack/component, control payload/precondition, reference review, runtime/profile version and stage/gate binding matches the current production lock. Missing, altered, incompatible or stale inputs/results fail. | Deterministic | Preflight, final, publish |

### Content and style gates

| ID | Gate | Measure and threshold | Type | Enforced at |
| --- | --- | --- | --- | --- |
| GATE-C-1 | Narration accuracy and banned words | Narration contains no hedging term (such as "proposed" or "illustrative") or enabled banned phrase from the author's preference rules. Any status or state word accurately describes what is shown; narration makes no invented or misleading status claims. | Deterministic | Preflight, final, publish |
| GATE-C-2 | Acronyms expanded | Every acronym in an edition's narration is expanded on its first use in that edition, or appears on the acronym allowlist. | Deterministic | Preflight, final, publish |
| GATE-C-3 | Actions narrated are shown | Narration doesn't describe an action that the cue's choreography doesn't show. | Deterministic with decision support (DEC-4, DEC-5) | Preflight, final, publish |
| GATE-C-4 | Customer theme distinct from Foundry | The color difference (CIEDE2000) between the customer app's primary color and the Microsoft Foundry primary purple is at or above the threshold. | Deterministic | Preflight, final, publish |
| GATE-C-5 | Citations | Every price, hardware specification, and product UI claim has a citation. No claim is flagged. | Deterministic | Final, publish |

### Guardrails

Each guardrail turns a lesson from earlier hand-built demos into a gate.

| ID | Guardrail | Measure and threshold | Type | Enforced at |
| --- | --- | --- | --- | --- |
| GATE-G-1 | Never relax gates | The thresholds used for a final render or publish are equal to or stricter than the defaults, and no gate result is marked skipped. | Deterministic | Final, publish |
| GATE-G-2 | No action anchored after its narration ends | Each action's anchor time is earlier than the end of its cue's narration audio. Real-time playback pauses at audio end, so a later action never fires and playback stalls. | Deterministic | Preflight, final, publish |
| GATE-G-3 | No dead air | No period without a visible screen change lasts longer than 5 s, unless the cue sets `describesHeldScreen`. | Deterministic with decision support (DEC-8) | Preflight, final, publish |
| GATE-G-4 | No cursor recentering | Between consecutive frames, the cursor never moves more than 2 px except along a planned glide, and every glide starts at the cursor's current position. | Deterministic | Preflight, final |
| GATE-G-5 | No instant selection | Every `select` action has the dropdown open in at least one rendered frame before the option is clicked, and the selected value changes only after that click. | Deterministic | Preflight, final, publish |
| GATE-G-6 | Visible dropdowns with realistic choices | Every opened dropdown shows at least three options, or the number that the reference capture shows, and every option comes from fixtures or a reference capture. | Deterministic | Preflight, final, publish |
| GATE-G-7 | Real prices | Every displayed price matches its cited API or pricing-page value, currency, and unit. Each price citation includes the retrieval time, and reservation prices appear only on Cost analysis surfaces. | Deterministic | Preflight, final, publish |
| GATE-G-8 | Right-sized SKUs | For each SKU that hosts a model, the GPU memory that the model's weights need at the stated precision fits in the SKU's GPU memory, and the SKU's GPU memory isn't larger than the oversize factor × the need, unless the fixture records a reason. | Deterministic with decision support (DEC-6) | Preflight, final, publish |
| GATE-G-9 | No existing node pool picks in managed flows | No choreography action selects a target tagged `nodepool.existing` in a managed flow, unless the cue records that the story needs it. Managed flows recommend and provision node pools instead. | Deterministic | Preflight, final, publish |
| GATE-G-10 | Persona titles and handoffs | Each persona's first cue in an edition contains the persona's name and title, and the last cue before a speaker change contains the incoming persona's name. | Deterministic | Preflight, final, publish |
| GATE-G-11 | Executive editions avoid setup detail | An `executive` edition shows no surface or target tagged `setup`, and narration has no infrastructure setup detail. | Deterministic with decision support (DEC-4) | Preflight, final, publish |
| GATE-G-12 | Narration in the presenter's own words | The longest run of consecutive words that a cue's narration shares with visible UI text on its surface is at or under the threshold, and narration explains value rather than describing the UI. | Deterministic with decision support (DEC-4) | Preflight, final, publish |
| GATE-G-13 | No empty dashboards | Every visible chart, table, and dashboard component binds a non-empty fixture series. | Deterministic with decision support (DEC-8) | Preflight, final, publish |
| GATE-G-14 | Reference operations do not write the story | Importing, enriching, linking, refreshing, or removing a reference does not change the story/action hash. Only the explicitly requested, disclosed and author-applied candidate path in PIPE-RESOURCE-9 and PIPE-REF-1 through PIPE-REF-5 may add reference-grounded content, with evidence links. A reference is never an executable cue or action. | Deterministic | Preflight, final, publish |
| GATE-G-15 | One capture at a time | A capture starts only after it acquires the machine-wide capture slot. | Deterministic | Draft, final |
| GATE-G-17 | Separate editions | A build reads and writes only its own edition's files, its film names contain its edition ID, and a deploy carries other editions over byte-identical. | Deterministic | Final, publish |
| GATE-G-18 | Isolated rehearsal motion | Audience dispatch has a real, stable, unobstructed target; one click follows a visible press and release; progressive typing settles to the reviewed value. Pointer motion alone cannot advance a step. Preflight and audience use the same target checks, and deadline cancellation prevents further activation. | Deterministic | Preflight, final, publish |

### Production evidence and output profiles (Proposed)

GATE-G-14 retains the reference-operation story-invariance guarantee. Its
wording follows the already Proposed resource-aware candidate exception;
it does not permit automatic story changes on intake or a wider model Send.
GATE-P-8 keeps the existing final default and timing limits while checking a
selected supported profile. A profile is not a gate override. Drafts still
record all failures; final/publish have no skip or looser-threshold path.

Use the exact
[production lock and stage records](./demo-authoring-pipeline.md#repeatable-demo-production-proposed),
[Pack contract](./product-pack-format.md), and
[render profile measurements](./render-and-delivery.md#render-profiles-proposed).
Cross-mode evidence must inspect actual runtime transitions and snapshots,
not only compare planned actions. Record source/build, Pack/reference hashes,
profile and capture-clock/actual-PTS mappings with each result. A changed
input makes that result stale under GATE-2.

Quality results do not authorize model/Speech calls, live capture, Apply,
publish, upload or permission changes. The relevant review, connection and
per-action approval boundaries still apply.

## Contracts and boundaries

- **Owner.** The gate engine owns gate definitions, thresholds, and results.
  The pipeline, the player, the render worker, and the publisher call it; none
  of them decide pass or fail.
- **Inputs.** Gates read project source, the timeline, preflight traces,
  rendered frames, the claim registry, and pack tags.
- **Outputs.** Gate results appear in the gates panel and in each film's
  review metadata. See
  [Render and delivery](./render-and-delivery.md#films).
- **Decisions.** Decision-supported gates send redacted state to the
  [AI decision layer](./ai-decision-layer.md) and store the decision record ID
  with the gate result.

## Failure and recovery

- If a gate can't compute its measure, for example because a preflight trace
  is missing, the gate fails. A gate never passes for lack of data.
- If a decision for a decision-supported gate is middle or low confidence, the
  finding goes to the decisions inbox, and the deterministic result stands.
- After the author or an accepted fix changes the input, the gate runs again.
  The previous result stays in the history.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Every action's start drift is under 100 ms; an action at 100 ms fails. | Gate test with drift of 99 ms and 100 ms. | Planned |
| An idle period of 5.0 s passes and 5.1 s fails, unless `describesHeldScreen` is set. | Gate test. | Planned |
| An action anchored at the narration end fails GATE-G-2. | Gate test with an anchor fraction of 1.0. | Planned |
| A frame-to-frame cursor move of more than 2 px outside a planned glide fails. | Gate test with a seeded cursor jump to the viewport center. | Planned |
| A `select` action whose dropdown never renders open fails. | Gate test with a seeded instant selection. | Planned |
| A displayed price that differs from its citation's value, currency, or unit fails; a citation without a retrieval time fails. | Gate test with a recorded API response and a pricing-page citation. | Planned |
| Llama 3.3 70B in BF16 on one 80 GB A100 fails as undersized; a 4B-parameter model on an 8× H100 VM fails as oversized without a recorded reason. | Gate test with both fixtures. | Planned |
| A dashboard bound to an empty series fails. | Gate test. | Planned |
| A first appearance without the persona's title fails; a handoff that doesn't name the next persona fails. | Gate test. | Planned |
| An executive edition that shows a `setup` surface fails. | Gate test. | Planned |
| A looser threshold is rejected for final renders and publishing. | Unit test of threshold validation. | Planned |
| A decision of "ready" doesn't clear a failed deterministic gate. | Unit test with a stubbed decision. | Planned |
| A DEC-9 "not ready" note doesn't block release when every deterministic gate passes. | Publish test with a stubbed DEC-9 result. | Planned |
| A gate with missing input data fails. | Unit test with a missing trace. | Planned |
| A live-site drift report doesn't block a publish. | Integration test with a mismatched live manifest. | Planned |
| Reference intake/link/refresh preserves story hashes; only a separately requested and accepted candidate changes story content. | Run reference operations after a story exists, then Discard/Apply a grounded candidate. Verify invariance, current evidence links and review-state changes. | Planned |
| A nominal 50 fps encode of low-cadence or upscaled source does not pass final conformance. | Mutate the native capture trace/size while keeping encoded width/rate correct; GATE-P-8 must fail. | Planned |
| The 4K 16:9 50 fps example has 1500 native frames for 30.000 s and current layout/audio/timing evidence. | Probe and decode a profile fixture, inspect capture indices/PTS/asset hashes and seed a missing frame, shifted audio, unsupported viewport and stale fidelity result. Each fails. | Planned |
| An object visible before its creation step or a reordered actual transition fails cross-mode continuity. | Mutate the real compiled fixture/reducer, drive play/record/stage and compare checkpoint state/actual traces. Comparing planned arrays alone is insufficient. | Planned |
| An altered Pack/reference/cache artifact or stale approval/gate binding fails production lock validation. | Mutate each input/output hash after acceptance, then preflight/final/publish; assert named failures and preserved last-good outputs. | Planned |
| An obstructed or late target cannot activate, and typing cannot exceed the action deadline. | Exercise isolated Electron playback with target movement, obstruction, long Unicode input and cancellation; inspect rendered frames and activation counts. | Planned |

## Rollout and compatibility

The first version enables every gate in this specification. A new gate starts
as recorded-only for drafts and becomes blocking for final renders and
publishing when it's added to this specification. Removing or loosening a gate
needs a new ADR that supersedes
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md)
for that gate.

## Open questions and decisions

1. What CIEDE2000 threshold makes a customer theme distinct from the Foundry
   purple (GATE-C-4)?
2. What run of shared words with visible UI text counts as reading UI aloud
   (GATE-G-12)?
3. What overhead factor and oversize factor apply to right-sizing
   (GATE-G-8), and do they differ for serving and fine-tuning?
4. Which acronyms are on the default allowlist (GATE-C-2)?
5. What minimum time must a dropdown stay open before the option is clicked
   (GATE-G-5)?
6. Which surfaces count as part of a "managed flow" for GATE-G-9?

Related decisions:
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md),
and [ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md).
