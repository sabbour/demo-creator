# Specification: Generate content with language models and control it with a decision model

**Status:** Proposed.

This specification is for contributors who design Demo Creator's AI layer. It
defines which model does which job, how confidence controls autonomy, the
decision catalog, author preference memory, and citations. The split is
recorded in
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
and the rule that deterministic checks win is recorded in
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md).

## Problem and goals

A demo needs open-ended writing, such as narration and choreography plans, and
many closed-ended calls, such as "Does this narration read UI text aloud?" or
"Which UI element should the capture agent click next?". Using a large
language model (LLM) for every closed-ended call is slow and costly, gives no
usable probability, and can change its answer when options are reordered.
Asking the author for every call is too slow.

Goals:

1. LLMs generate open-ended content.
2. Microsoft-Decision-1 is the native provider for closed-ended calls and
   returns a probability per option.
3. Decision-1 confidence guides whether the app acts, asks the author, or
   blocks. Pack Browser custom scores rank suggestions under the existing
   permission rules.
4. Deterministic checks always decide measurable facts. Models explain
   results and propose fixes.
5. Every factual claim in a demo links its source or is flagged.

## Non-goals

- Models never decide a measurable fact such as timing, drift, price, or a
  layout metric. See [Quality gates](./quality-gates.md).
- The AI layer doesn't train or fine-tune models.
- The AI layer doesn't publish or deploy anything on its own. Publishing
  always needs an explicit author command. See
  [Render and delivery](./render-and-delivery.md).

## Intended behavior and requirements

Requirement IDs use the prefix `AI`.

### Model roles

- **AI-1:** LLMs generate briefs, narration, choreography plans, surface
  components (through the [pack builder](./product-packs.md#pack-builder)),
  explanations of gate failures, fix proposals, and the chat agent's replies
  and change sets (see [Chat and agent UI](./chat-and-agent-ui.md)).
- **AI-2:** Microsoft-Decision-1 is the native provider for closed-ended
  calls in the [decision catalog](#decision-catalog). For Pack Browser
  work, the author can explicitly select an OpenAI-compatible Decision
  provider instead. The
  [Pack Browser driver contract](./chat-and-agent-ui.md#custom-models-and-the-pack-browser-driver--proposed)
  defines that override, including the adapter and approval rules. The
  custom provider's scores rank the known options. A unique top score
  selects a suggestion. A top-score tie, malformed reply, or endpoint error
  stops the step and returns the reason and latest authorized evidence to
  the main model. Custom scores grant no permission. With **Allow all** off,
  the existing host prompt requires the author's explicit approval before
  model-selected Browser input. The deterministic checks apply in both
  modes. Other catalog calls retain the native provider.
- **AI-3:** Microsoft-Decision-1 is a Microsoft decision model available in
  Microsoft Foundry. Microsoft describes it as
  post-trained from Qwen3.5-9B for single-pass decision scoring. Given a fixed
  option set, it returns a probability for each option. Its supported question
  types are yes or no (`noul`), multiple choice (`choice`), and ordered scale
  (`score`), and it can grade AI responses and agent actions against a
  rubric. Microsoft reports a P50 latency about 35 times lower than GPT-6 Sol,
  a price of $0.042 per million input tokens with free output, and stable
  decisions when options are reordered or paraphrased. Sources:
  [announcement](https://commandline.microsoft.com/microsoft-decision-1-model-foundry/)
  and [Microsoft Learn](https://learn.microsoft.com/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision).
  Demo Creator hasn't measured any of these properties on its own decisions.
- **AI-4:** Microsoft-Decision-1 accepts text or JSON state and returns a
  decision, not a rationale. When an author needs a reason, an LLM writes the
  explanation from the same state and the returned probabilities.
- **AI-5:** Microsoft-Decision-1 doesn't accept images. Decisions about frames
  or screenshots, such as fidelity grades and draft frame review, must send
  extracted JSON features, such as measured differences, element boxes, and
  cursor positions, as state.

<a id="generation-model-default-proposed"></a>

### Generation model default (Accepted)

**Status of AI-22:** Accepted on 2026-11-10. Implementation and validation
remain Planned; the wider AI specification remains Proposed.

On 2026-11-27 the author chose GPT-6.2-Sol as the default for the Pack and
Chat agents. The app implements this part: when the author has no valid saved
selection, it selects GPT-6.2-Sol from the filtered list. If GPT-6.2-Sol is
not in the list, it selects the first OpenAI model, and then the first model.
The app has one model selection for all its agents, so Chat and Pack use the
same default. A saved author selection stays in effect. The task-tier
classification below remains Planned.

- **AI-22:** For generation tasks, including Pack creation, default to the
  latest available OpenAI model suited to the task's complexity and required
  capabilities. A small, bounded edit is a candidate for a simpler tier;
  multi-surface planning or Pack generation needs a more capable tier.
  Unknown complexity uses the higher tier rather than guessing that a task
  is simple. The exact classification rules need review.
- Classify locally from the task and selected-context metadata; do not read
  unselected resources, make a hidden model request to choose a model, or
  transmit extra content. Select from the authenticated account's
  [filtered Copilot model list](./chat-and-agent-ui.md#copilot-model-filter--accepted).
  The model must support the request's required inputs and outputs. Use a
  trustworthy source for OpenAI identity, recency, capabilities, and tier
  membership. Do not infer them from list order, a display label alone, or
  a guessed model name.
  The ongoing inventory investigation must establish what metadata is actually
  available. This proposal does not assert that any particular model is offered.
- Show the resolved model, whether it is the task default or an author
  selection, and applicable cost information when reported, before normal
  Send or Create. The picker lets the author choose another available
  compatible model or return to **Use task default**. This is app policy,
  not the SDK `Auto` model. A valid explicit selection remains in effect
  until the author changes it; task classification does not override it.
  Preserve compatible saved selections, including a legacy selection whose
  origin is unknown, until the author chooses the task default or another
  model. A readiness check alone does not change the selection.
- Recalculate a task default when the task or selected context changes.
  While resolution is pending, show that state and do not send a request
  with an undisclosed model. At Send or Create, bind the displayed model,
  account, request and context to that request. Later edits or inventory
  changes cannot change an in-flight request. Do not add a separate approval
  after normal Send or Create.
- Until task-to-tier rules and trusted identity, recency, capability, and tier
  evidence are established for the current inventory, do not enable automatic
  task-default selection. Explain which evidence or rule is missing rather
  than guessing a tier or newest model. Allow an explicit choice from the account's
  inventory only when its required request capabilities are established as
  described below. An explicit choice does not assert recency or tier.
- An enabled model listing establishes availability for the authenticated
  account at that inventory check, not support for a particular request.
  Recheck availability before Send. For each required input, output,
  transport, and selected reasoning effort, use documented SDK capability
  metadata for that model when the SDK actually reports it, or a separately
  documented and verified app contract scoped to the model, SDK/runtime,
  feature, and applicable limits. A generic model name, list position, or
  prior success on a different request is not proof. For example, image
  requests use the current SDK-reported vision support and the existing
  format and limit checks; the native DOCX gate below uses the bounded
  app-verified contract. Neither establishes general document or image
  comprehension. Native structured output requires the SDK flag in the
  [Copilot model filter](./chat-and-agent-ui.md#copilot-model-filter--accepted).
  Pack tools require their own capability evidence.
- If required capability evidence is missing, malformed, does not cover the
  request, or establishes that a capability is unsupported, do not call the
  model compatible. Explain the specific missing or unsupported capability
  and show any verifiably compatible choices. If evidence is insufficient to
  verify any choice, say that compatibility cannot be verified; do not claim
  that no model supports the capability. Keep Send unavailable and the
  draft intact. Let the author refresh the account inventory, remove or change
  the affected input or effort where allowed, or select a verified model.
  An explicit choice that becomes unavailable is not silently replaced. Do
  not silently switch provider, model, or account, or retry a failed request
  on another model.
- A selected native DOCX attachment must satisfy the existing model-specific
  transport gate. At this baseline that gate allows only an available
  `gpt-6.1-sol`; its evidence is bounded to the fixture described in
  [PIPE-RESOURCE-10](./demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed).
  An incompatible explicit selection is not silently replaced. Explain the
  block and allow the author to remove the attachment or choose a compatible
  model. Use only reported supported reasoning-effort values.
- The task-to-tier rules, trusted metadata source, and the storage mechanics
  for distinguishing task default from a saved selection need review after
  the inventory investigation. Do not silently discard a saved legacy choice.
  This preference does not replace Microsoft-Decision-1 for the closed-ended
  decision catalog or alter its deterministic gates.

At baseline `19da5c4`, the chat selection helper can fall back to the first
listed model when the desired ID is missing. The saved preference stores a
model ID and reasoning effort, not whether the choice was explicit. Neither
fact establishes task-based routing or model recency.

On 2026-11-10, the author supplied a live SDK inventory observation containing
`gpt-6.1-sol`, `gpt-6.1-terra`, `gpt-6-sol`, `gpt-6-luna`, `gpt-6-astra`,
`gpt-5.6-sol`, `gpt-5.6-sol-fast` (internal only), `gpt-5.6-terra`,
`gpt-5.6-luna`, and `gpt-5.3-codex`. That list is account- and time-specific;
it has no release dates and does not establish newest models or relative
performance. It is not a permanent allowlist or a tier mapping.

### Decision request contract

AI-6 through AI-13 apply to Microsoft-Decision-1: its native protocol,
decision records, and confidence bands. For OpenAI-compatible
Pack Browser decisions, use the [custom adapter contract](./chat-and-agent-ui.md#custom-models-and-the-pack-browser-driver--proposed).

- **AI-6:** Each Decision-1 call sends a `state` and one or more typed
  questions to the deployment's decision endpoint, as described on
  [Microsoft Learn](https://learn.microsoft.com/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision).
  Each question has a name, a type, instructions, and criteria that describe
  every option.
- **AI-7:** The app redacts state before sending it, using the same rules as
  the [live capture browser](./live-capture-browser.md#safety). State never
  contains tokens or keys.
- **AI-8:** The app stores a decision record for every Decision-1 call:
  catalog entry ID, hash of the state, questions, returned probabilities,
  confidence band, outcome, and who acted (app or author). The author can
  view the record from the item it affected.

### Confidence-based autonomy

- **AI-9:** Each catalog entry has two configurable thresholds, `autoAct` and
  `ask`, with `autoAct` greater than `ask`.
- **AI-10:** The confidence of a `choice` question is the probability of the
  top option. The confidence of a `noul` question is the probability of the
  returned side. The confidence of a `score` question is the probability of
  the most likely level.
- **AI-11:** Bands:
  - **High** (confidence ≥ `autoAct`): the app acts on the top option and
    records the decision.
  - **Middle** (`ask` ≤ confidence < `autoAct`): the app adds the decision to
    the decisions inbox with the top two or three options and their
    probabilities, and shows the same options as a ChoiceSet card in chat.
    See [Chat and agent UI](./chat-and-agent-ui.md#a2ui-in-the-conversation).
    Nothing changes until the author picks an option.
  - **Low** (confidence < `ask`): the app blocks the dependent step and applies
    the entry's fallback.
- **AI-12:** If the Decision-1 endpoint fails or times out, the app treats the
  call as low confidence and applies the fallback. It never treats a failed
  call as approval.
- **AI-13:** Before a catalog entry can auto-act, its thresholds must be
  validated against labeled examples from real Demo Creator work. Until then,
  the entry routes every decision to the inbox.

### Decision catalog

Thresholds for every entry are configurable and remain open questions. In the
table, "Inbox" means the decisions inbox in the authoring interface.

| ID | Decision | Type | Option set | State and criteria | Fallback when low or unavailable |
| --- | --- | --- | --- | --- | --- |
| DEC-1 | Feedback triage | `choice` (four questions) | Intent: change request, show or open, question, or status. Category: stage mode, pacing, fidelity, accuracy, narration, or scope. Edition: each edition ID, or all. Shared component: each pack component ID, or none. | A chat message or feedback text, the edition list, and the component list. Criteria describe each intent and category. See [Chat and agent UI](./chat-and-agent-ui.md#chat-steering). | Inbox and a ChoiceSet card in chat with the top options for each question. |
| DEC-2 | Brief framing | `choice` | Two to four LLM-drafted framings of the brief. | Brief fields and each framing. Criteria: audience fit, key message, and length cap. | Author picks a framing. |
| DEC-3 | Keep or cut per beat | `noul` per beat | Keep or cut. | Beat narration, its runtime, the key message, and the measured runtime over the cap. Asked only when the deterministic runtime exceeds the cap. | Inbox with beats ranked by the keep probability. The app never cuts a beat without a decision or the author. |
| DEC-4 | Narration rubric | `choice` | Accept, revise, or reject. | Cue narration, persona, edition audience, style rules, and preference rules. | Revise, with the author editing. |
| DEC-5 | Action-plan rubric | `choice` | Accept, simplify, or reject. | Cue narration, actions, and surface targets. Criteria include visible dropdowns, no instant selection, and no actions that the narration doesn't need. | Simplify, with the author editing. |
| DEC-6 | Technical claim verification | `choice` | True, false, or unverifiable. | The claim and cited evidence. Example: the claim "Llama 3.3 70B can be served and fine-tuned on one 80 GB A100 in BF16" is false because the BF16 weights alone need about 141 GB. The claim "An 8× H100 VM is the right size for a 4B-parameter model" is false because the model needs a small fraction of one GPU's memory. | Unverifiable; the claim is flagged. |
| DEC-7 | Fidelity grade per category | `score` per category | Levels from "doesn't match" to "matches the reference". Categories: typography, layout, iconography, color, data, and interaction states. | Measured style differences, image diff statistics, and DOM structure differences for one surface. | Inbox with the measured differences. |
| DEC-8 | Draft frame review | `noul` per issue | Dead air, clutter, cursor jump, or cropped zoom present or absent. | Extracted features for a frame window: idle time, element count, cursor deltas, and zoom crop bounds. | Issue flagged for author review. |
| DEC-9 | Release readiness note | `noul` | Ready or not ready. | Gate results, open flags, unresolved inbox items, and preference rules. Asked only after every blocking deterministic gate passes. Record "not ready" as an advisory note for the author; neither answer can block release. | No result if the decision is low-confidence or unavailable. |
| DEC-10 | Capture agent next action | `choice` | Up to a fixed number of candidate elements from the accessibility tree, plus "none of these". | Goal, current page summary, and candidates with roles, names, and positions. | The capture agent pauses and offers author takeover. |
| DEC-11 | Capture action safety | `choice` | Navigate, read, or mutate. Mutate covers create, delete, deploy, purchase, share, and send. | Intended action, target element, page URL, and pending request details. | Mutate. The action needs approval. |
| DEC-12 | Capture goal satisfied | `noul` | Satisfied or not satisfied. | Goal and current page summary. | Not satisfied. The loop stops at its step limit and offers takeover. |
| DEC-13 | Title-only reference | `noul` | Title without a URL, or not. | Pasted reference text, after a deterministic URL parse finds no URL. | Ask the author for the URL. |

### Deterministic precedence

- **AI-14:** When a deterministic check and a decision disagree, the
  deterministic result wins. For example, if DEC-9 returns "ready" but a
  timing gate fails, the edition isn't release-ready.
- **AI-15:** A model can explain a deterministic failure and propose a fix,
  such as a new anchor phrase. The fix applies only after the author accepts
  it or a catalog decision auto-acts on it, and the deterministic check runs
  again.

### Author preference memory

- **AI-16:** The app keeps author preferences as explicit rules. Each rule has
  an ID, text, scope (project or edition), enforcement type, source, and an
  enabled state. A project-level rule is copied into each edition when that
  edition is created. This copy is a snapshot. Later changes to the
  project-level rule affect only editions created after the change.
- **AI-17:** The author can view, add, edit, disable, and delete every rule.
  The app never stores hidden preferences.
- **AI-18:** A rule that can be checked deterministically, such as a banned
  phrase, becomes a deterministic gate. Any other rule becomes a criterion in
  the narration rubric (DEC-4) or the action-plan rubric (DEC-5).
- **AI-19:** When feedback triage (DEC-1) suggests a new rule, the app shows
  it to the author. The rule applies only after the author accepts it.

### Citations

- **AI-20:** Every factual claim shown or spoken in a demo, including prices,
  hardware specifications, and statements about product UI, links a source:
  a URL with retrieval time, a live capture with provenance, or an author
  attestation.
- **AI-21:** A claim without a source is flagged. A flagged claim fails the
  citation gate in [Quality gates](./quality-gates.md) for final renders and
  publishing.

## Contracts and boundaries

- **Owner.** The AI layer owns model calls, decision records, preference
  rules, and the claim registry. It doesn't own gate results.
- **Endpoints.** Microsoft-Decision-1 runs on a Microsoft Foundry deployment
  that the author or the author's organization owns. LLM generation uses
  GitHub Copilot models by default, or an LLM deployment in Microsoft Foundry
  as an alternative. The [setup and connections wizard](./setup-and-connections-wizard.md)
  configures and tests these connections. The app doesn't call a model whose
  connection isn't ready.
- **Authentication.** The app authenticates to Microsoft Foundry with
  Microsoft Entra ID (keyless) where possible, and to GitHub Copilot with the
  signed-in GitHub account. It stores no API key or token in project files.
  See [ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).
- **Data sent.** The app sends only redacted state. Project files, audio, and
  images aren't sent to the decision model.
- **Outputs.** Decisions change project data only through the same edit
  operations the author uses, so every change is visible and reversible.

## Failure and recovery

- An unavailable LLM blocks only generation. The author can still edit, run
  deterministic checks, and render.
- An unavailable Decision-1 endpoint sends each native decision to its
  catalog fallback. The [Pack Browser driver contract](./chat-and-agent-ui.md#custom-models-and-the-pack-browser-driver--proposed)
  defines recovery for custom connections.
- If a decision's option set changes while the decision waits in the inbox,
  the app discards the decision and asks again.
- If the author rejects an auto-acted decision, the app reverts the change and
  records the rejection with the decision record.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A Decision-1 result at or above `autoAct` acts without the inbox; one from `ask` up to but below `autoAct` appears in the inbox with two or three options; one below `ask` applies the fallback. | Unit test with stubbed probabilities at each boundary. | Planned |
| A Decision-1 timeout or HTTP error applies the fallback and never approves an action. | Unit test with a failing stub endpoint. | Planned |
| Custom scores stay out of Decision-1 records and confidence bands (AI-2, AI-6 through AI-13). | Return a custom score of `1` with **Allow all** off. Expect the existing host approval and no Decision-1 record, confidence band, or auto-act decision. See the [Pack Browser acceptance criteria](./chat-and-agent-ui.md#custom-models-and-browser-driver-acceptance). | Planned |
| DEC-11 returns mutate, or a confidence below `autoAct`, and the action doesn't run without approval. | Integration test against a recorded capture session. | Planned |
| Shuffling and paraphrasing options doesn't change the outcome on the labeled set. | Evaluation run on labeled Demo Creator decisions, comparing outcomes before and after perturbation. | Planned |
| A deterministic gate failure overrides a "ready" release decision. | Unit test with a failing timing gate and a stubbed ready decision. | Planned |
| Decision state contains no email address, tenant ID, subscription ID, key, or token. | Unit test that scans outgoing state against the redaction patterns. | Planned |
| A preference rule applies only after author acceptance, and a disabled rule stops applying. | UI and gate test. | Planned |
| Generation defaults to a suitable latest available OpenAI model by task complexity. | Inject account-bound inventories and trusted capability/recency metadata for simple, complex and unknown tasks. Check explicit and saved choices, pending and stale resolution, account changes, unavailable or disabled models, missing recency versus missing capability proof, malformed vision metadata, capability evidence scoped to another model/runtime or feature, no verifiable choice, unsupported reasoning effort, and native DOCX compatibility. Check the named reason and recovery actions; preserve the draft. Assert the displayed model matches the request and there is no hidden classification call, extra Send approval, silent substitution, or retry. | Planned |
| A spoken or displayed price without a citation fails the citation gate. | Gate test with one uncited price. | Planned |
| The Llama 3.3 70B and 8× H100 example claims return false with the provided evidence. | Evaluation test with the claims and evidence. | Planned |

## Rollout and compatibility

All Decision-1 catalog entries start with auto-act disabled (AI-13). The
team enables auto-act per entry after validating thresholds on labeled
examples. Changing a threshold applies to new Decision-1 calls. Existing
Decision-1 records keep the thresholds used at the time.

## Open questions and decisions

1. What are the `autoAct` and `ask` thresholds for each catalog entry? How many
   labeled examples does each entry need before auto-act is enabled?
2. Which task-to-tier rules and trusted identity, availability, capability,
   and recency metadata make the proposed OpenAI default deterministic?
   How should the app record task-default versus saved-choice state while
   preserving existing preferences?
3. Microsoft Learn recommends using `score` results for relative ordering and
   thresholds after validation, rather than as absolute ratings. Is a `score`
   question the right fit for fidelity grades (DEC-7), or should each category
   use a `choice` question?
4. How many candidates can DEC-10 send in one call without losing accuracy?
5. Which features, extracted from frames, are enough for draft frame review
   (DEC-8)?
6. Can a preference rule be shared across projects?

Related decisions:
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md),
[ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md),
and [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
