# ADR 0048: Use a decision model inside the Pack Browser tool

**Status:** Proposed.

## Context

Icon and web Component Pack work repeats Browser reads, action choices, and
checks. Microsoft Foundry's `Microsoft-Decision-1.1` classifies a supplied
state with `choice`, `score`, and `noul` questions. It returns probabilities,
not generated text. Microsoft reports about 123 milliseconds median task time;
measure end-to-end performance on Demo Creator Pack tasks.

[Jev Ultrafast](https://github.com/browser-use/jev-ultrafast) uses a SystemOne
decision model to select both an operation and a target from a numbered table.
It asks about each candidate operation's target in one request and uses the
answer for the selected operation. [Interview Coach](https://github.com/sabbour/interview-coach)
shows the Foundry connection in `desktop/decision-shadow.ts` and the synthetic
test in `desktop/provider-connections.ts`. Its Decision-1 connection is separate
from its Foundry Responses connection.

## Options considered

| Option | Trade-off |
| --- | --- |
| Batch Browser reads and leave all choices with the main model. | Cuts repeated reads and keeps the current decision loop. Still needs a main-model turn for each choice or check. |
| Use Decision-1 only for checks. | Reduces verification turns. The main model still chooses every operation and target. |
| Put a bounded controller in one Pack Browser tool. | Batches reads, action choices, and checks while keeping the main agent in charge. Requires a bounded action loop and evaluation. |
| Replace the Pack agent with a decision model. | Removes the main agent from the loop but loses text generation, Pack writing, and tool orchestration. |

## Decision

Keep the Pack agent and expose the controller as a high-level tool. Main
owns the Browser, the numbered observations, action validation, and the
connection. Keep batched capture and snapshot reuse in the shared Browser
path, independent of the driver.

The Decision-1 adapter posts `{model,state,questions}` to
`<resource>/providers/microsoft/v1/systemone` with the `api-key` header.
`model` is the configured Foundry deployment of `Microsoft-Decision-1.1`.
Main validates the bounded `{model,answers,usage}` reply and refuses redirects.
Use a direct client: the Decision API is neither Responses nor Chat
Completions. This proposal starts with text state and key authentication.
For Test and runtime calls, Main connects to a validated public address on
each new connection or reconnect, without a second DNS lookup. TLS verifies
the approved Foundry hostname.

An explicitly selected OpenAI-compatible Decision model uses a second
adapter behind the same bounded question interface. The adapter sends
redacted text, the exact questions, and their option IDs through the
[selected generation protocol](./0047-add-custom-models-to-copilot-sessions.md#openai-compatible-transport).
Main requires a completed JSON response with the exact question keys and
option IDs, no duplicates, and finite numeric scores from 0 to 1. Select
the unique highest-scoring answer needed for each question. On a top-score
tie, malformed reply, or provider error, stop and return the reason and
latest authorized evidence to the main model. [Decision-1 records and
confidence bands](../../specs/ai-decision-layer.md#decision-request-contract)
apply to the native adapter. Custom scores rank suggestions and grant no
permission. With **Allow all** off, require the author's explicit
**Approve once** through the existing host prompt before a custom
model-selected action sends Browser input. Direct Pack action tools use
that prompt without a separate custom Decision request.

The tool combines operation and target questions against one snapshot.
Its fixed operations are `CLICK`, `TYPE_TEXT`, `SELECT`, `SCROLL_UP`,
`SCROLL_DOWN`, `WAIT`, `DONE`, and `BLOCKED`. Target answers are current
observation IDs, including observed option IDs for `SELECT`. The existing
executor resolves those IDs and rechecks access, freshness, and the target
before acting. For `TYPE_TEXT`, the selected main model supplies text only
when the goal cannot provide it, and the executor still checks the text and
target under existing rules. The classifier never supplies executable input.
End the tool on permission loss or Stop. An ambiguous step returns control
to the main model without granting new authority.

With Decision-1 selected and **Allow all** off, `browser_explore` and direct
Pack action tools (`browser_click`, `browser_type`, `browser_select`,
`browser_press`) use Main's
risk gate on an approved site. For `browser_explore`, the same Decision request
asks for the operation, target, and risk verdict. Direct tools send a separate
risk request with redacted facts about the resolved live element because the
main model chose the action. Both paths use a structured `choice` verdict
(`low_risk` or `needs_approval`). A validated `low_risk` verdict at or above
the confidence threshold lets the action proceed without a prompt. If the
verdict is missing, invalid, below the threshold, or `needs_approval`, Main
shows the planned input in **Approve once** and explains the risk or
uncertainty.

When **Allow all** is on, Main skips the risk verdict and prompt. In both
modes, Main applies the independent gates before sending input: `plan` mode,
site approval and denials, credential blocking, owner and sharing checks, the
pinned target recheck, cancellation, and **Stop**. These gates override the
verdict. Main rechecks the pinned live target after approval and after cursor
positioning. A changed target fails as stale.

### Tool limits

Start each tool call with a 15-second monotonic deadline for automated work
and eight decision steps. Each provider round uses one step, including a round
that selects `WAIT` or ends in fallback. Use the smaller of two seconds and the
remaining tool time for each Decision request. Use the smaller of 500 milliseconds
and the remaining tool time for `WAIT`. Count all Browser observations and
actions, validation, waits, and helper generation for `TYPE_TEXT` against
the same deadline. Never reset the deadline for a new step. Time spent
awaiting an explicit one-action author approval prompt pauses the 15-second
deadline and does not auto-expire the prompt; the prompt stays pending until
the author responds or stops/cancels the run.

Each direct Pack action tool has a five-second limit that pauses during the
risk request and while the **Approve once** prompt is open. The timer
stops when Main sends the input. The wait for navigation after input has a
separate limit. If the page navigates after the input, the action succeeds.
Main sends no input after a tool reports failure or timeout.

Check the deadline and cancellation before starting each request and before
each Browser action. On expiry, step exhaustion, or Stop, end the loop and
cancel pending work. Discard late replies without changing the observation
cache or starting an action. If an action already started and its effect is
uncertain, report that state and reobserve before another action.

## Consequences

- The main model still plans, interprets results, and writes Packs. A
  Decision-1 `DONE` result ends exploration, not Pack acceptance.
- Do not retry a timed-out decision in the same step. Use Standard when a
  selected connection is unavailable at run start. Return the latest
  authorized evidence to the main model when an active connection fails.
- When the author selects **Foundry Decision-1** and the connection is ready,
  `browser_explore` runs Decision-1 actions in the opt-in trial. **Standard**
  remains the default.
- General release (unattended Decision-1 actions without per-action author
  prompts for flagged or uncertain actions, or replacing main-model checks)
  still requires passing the
  [evaluation gate](../../specs/chat-and-agent-ui.md#decision-1-evaluation-gate)
  against Standard batching (**Planned**). A failure in safety,
  evidence quality, task success, or latency keeps general release in
  comparison mode. No classifier result overrides a permission or quality gate.

## Related decisions

- [Chat and agent UI specification](../../specs/chat-and-agent-ui.md#custom-models-and-the-pack-browser-driver--proposed)
- [ADR 0002: Generation and closed-ended decisions](./0002-llm-generation-with-decision-model-control.md)
- [ADR 0003: Authoritative deterministic gates](./0003-deterministic-gates-are-authoritative.md)
- [ADR 0019: Main-owned Browser control](./0019-main-owned-live-browser-control.md)
- [ADR 0046: Component Pack usability before completion](./0046-verify-component-pack-usability-before-completion.md)
- [Architecture overview](../overview.md#9-architecture-decisions)
