# Specification: Faster Component Pack builds

**Status:** Proposed.

For authors who use Autopilot to build Component Packs from websites, and for
the team that builds and tests that workflow. The benchmark is one Azure
Portal-class pack. Icon Pack agents share some of the same tools and rules.

## Problem and goals

The [Azure Portal run in issue #29](https://github.com/sabbour/demo-creator/issues/29)
took **58:24** on December 11, 2026, from 12:41:59 to 13:40:23 UTC. It
stopped without completing because of
[issue #28](https://github.com/sabbour/demo-creator/issues/28). Tools ran for
14:50, gaps between tool calls within requests took 19:04, and the analysis
assigned 24:30 to time outside requests. Those categories come from tool
timestamps, not recorded request boundaries. The Director ran for about
11 seconds. Pack Chat made 439 tool calls across 13 requests and recorded
1,708,595 result characters, about 428,000 tokens at four characters per
token. This estimate counts each result once; it is not model usage.

The run spent 8:26 on 16 successful builds. Nine more build calls returned
the same coverage error. Of 108 fidelity comparisons across 10 cases,
82 repeated the same metrics. The 13 capability reads each returned
7,004 characters. Browser style and CSS reads returned 401,557 characters.
Forty single-file writes spent a combined 78 seconds in the queue.

Complete and save a usable pack in **under 20:00 wall time** with **under
40% of the baseline result characters** (fewer than **683,438 characters**,
about **171,000 estimated result tokens**). Use **at least 20% fewer
run-wide provider tokens** than the instrumented Standard baseline. Keep the
same coverage and quality checks. A run that stops early or leaves the pack
incomplete fails the target.

These are stretch targets, not savings predictions. Subtracting both long
gaps (22:09) and the ranked tool-time estimates (4.5–9.5 minutes) still
leaves about 27–32 minutes, even if those savings do not overlap. The run
must also spend less time waiting for model turns and continuations.
The ranked payload estimates total 149,000–218,000 tokens before overlap,
against about 256,000 needed. Targeted reads and fewer duplicate and failed
calls must close the difference. Compare Decision-1 with the optimized
Standard driver to measure what Decision-1 itself saves. The provider-token
target is smaller than the result-character target because it also counts
instructions, conversation history, model output, and helper calls.

## Non-goals

- The [usable Component Pack proposal](product-packs.md#pack-57--plan-coverage-for-reusable-parts-and-page-types)
  owns coverage, reuse, fidelity, and the independent Project-agent check.
  The [format 3 proposal](product-pack-format.md#component-pack-format-3-evidence--proposed)
  owns package format, local evidence, and migration.
- The [custom models and Pack Browser driver proposal](chat-and-agent-ui.md#custom-models-and-the-pack-browser-driver--proposed)
  owns provider settings, the model picker, endpoint consent, Browser
  actions, and the Decision-1 evaluation gate. This proposal sets the
  efficiency contract for the Pack workflow that uses them.

## Intended behavior and requirements

### 1. Measure the run before changing it

Write lifecycle events to the existing `copilot.jsonl` when the run or a
request starts and ends, including failure, cancellation, and timeout.
Link the run, request, parent request, and tool call with opaque IDs. Use
UTC timestamps and monotonic durations. Record queue entry, dispatch,
first model event, last model event, tool start and end, and continuation
queued and started. Emit pause and resume with the same reason and a
correlation ID. Distinguish setup, send or permission review, author input,
browser reconnect, no progress, continuation limit, and continuation
scheduling from provider wait. Record the end reason when a pause ends by
Stop rather than resume.

Record input, output, cached input, and reasoning token counts per request
where the provider reports them. Record the selected role and resolved
model. Track retries and helper or Decision calls separately within the
same run. Count reported usage once per provider call and mark missing
fields as unavailable, not zero. Keep the existing result-character
counter so the new log and the baseline are comparable.

To detect repeats, attach a keyed hash of canonical, allowlisted tool
arguments. Use a random in-memory key per run. Normalize field order and
include safe operation and shape fields and opaque IDs or revision values
where applicable. Exclude credentials, arbitrary text, URLs, paths,
selectors, code, page content, and private values before hashing. The hash
identifies repeat calls with the same safe inputs, not exact equality of
excluded data. Log neither the input nor the key.

Bound chat model turns by inactivity, not total run time. Pack Chat and
autopilot chat tasks keep running while the model streams output or tools
report activity. Stop a turn after 120 seconds without either type of
activity. Record a pause with reason `model-turn-idle-timeout`, show the
failure, release the request idle state, and allow one retry under the
[retry rules](#failure-and-recovery).

| Gap (UTC) | What the log and code show | Check on the next run |
| --- | --- | --- |
| 12:43:10–12:53:37 (10:27) | The Director last reported status. Browser sharing and the connection closed at 12:51:48. The next Pack request used a new ID, read Canvas, listed tabs, and opened a reference tab. A setup, review, or reconnect wait fits these events better than one slow Browser read. The log does not show when the next request started or why the share closed. | Trace setup, review and permission pauses, loss of sharing, and time from continuation queue to SDK dispatch and first model event. |
| 13:27:44–13:39:26 (11:42) | `pack_capture_evidence` failed. The next calls belonged to a new Director request, which coordinated work before a new Pack request read Canvas at 13:39:40. A stalled or stopped continuation followed by a new dispatch fits that sequence. The log cannot separate a review wait from a long model response after the failure or a delay before the next dispatch. | Trace the capture failure, request end, continuation decision and dispatch, pending choices and change sets, and the start and first event of both requests. |

[Pack workspace code](../../src/main/pack-creator-workspace.ts) already pauses
creation for send review in `prepareCreationTask` and checks for
pending choices, proposed change sets, progress, and limits before automatic
continuation. It starts the next eligible turn through `preparePackChat`
and `sendPackChat`; the continuation loop has no fixed ten-minute wait.
[Director send](../../src/main/director-send.ts) keeps work queued if
the Director records no action. Instrument these paths to separate the
possible causes.

### 2. Build when the draft is ready

Use the existing Coverage checklist as the source of truth. Before a final
`pack_build`, Main checks the current draft revision for required coverage,
including examples, recorded absences with evidence, and required
comparisons. When coverage is incomplete, return a blocked result before
compilation or the consumer check. Include the current revision, count of
remaining gaps, and one `nextGap` in coverage order: item ID, missing
example or check, and a suggested next action. Keep the full list in
Coverage. After a successful write or capture, return the updated next gap.
When a current visual comparison needs repair, also return one
`currentRepair` with the same shape. Select it from a current comparison
case and format it with safe diagnostics. Do not select by display label.
Keep `nextGap` for independent coverage work. Follow the screen-first
priority in [PACK-53](product-packs.md#pack-53--coverage-and-completion).
A bounded agent guidance
list reserves one of its eight visible entries for `currentRepair` when that
repair falls after the first eight gaps. This keeps independent coverage
work and one concrete repair visible without moving every comparison
mismatch ahead of the checklist. The bounded next-action list gives that
repair one of its three action entries. Select a repairable visual
difference before a fully masked or evidence-missing comparison when both
exist. If that case has used the two repair attempts for the current turn,
select another eligible case. If no case has attempts left, show the repair
as deferred and direct the agent to independent Coverage work. The full
Coverage order, retry limit, and all completion gates remain unchanged.

Budget the delivered prompt text for at least one coverage gap and the
selected repair before trimming other details. A repair placed in the last
visible slot must survive the 2,048-character continuation-card limit.

A blocked coverage entry does not automatically become an author-only
decision. Autopilot uses the normal workspace, Canvas, capture, and preview
tools for an actionable entry, including a blocked building block, within
the existing permissions. Only an explicit required review, approval,
denial, or named safety decision waits for the author. Do not treat a
failed capture as evidence of absence.

Keep `previewOnly` for focused checks after a meaningful set of changes.
Compare new or changed cases, not every case in each preview. Reuse an
exact completed comparison for the same case across builds in the same
draft. Key reuse by reference evidence identity and digest, render inputs
and output identity, pinned dependency hashes, fixture and viewport,
masks, and comparison and policy versions. Include every input that can
change the result. A reused mismatch stays a mismatch and does not
consume another comparison pass. A missing input, changed key, interrupted
comparison, or expired cache requires a fresh check. Keep the existing
visual limits and separate checks for structure, text, icons, and behavior.

### 3. Send less Canvas and workspace state

For Component and Icon Pack agent calls, `canvas_invoke_action` returns
status, new revision, changed fields or record IDs, and the next gap or
`null`. Keep the full state in the app. A stale revision returns an error
with the current revision and a targeted read suggestion, with no change.
Let `canvas_get_state` read named sections or record IDs at a revision.
Keep an explicit full read for recovery. Cache the Pack Canvas capability
schema by Pack kind, tool schema version, and effective tool permissions.
Send the full schema on first use or after a change; return its version
and an unchanged marker for repeat reads when the caller has that version.
A new agent context or caller without the schema gets the full schema.

Allow a batch of related file changes through the workspace tool. Check
the expected revision, permissions, paths, limits, and all operations
before applying any. Apply the batch in one queue entry and make one
verified save. Return the committed revision and changed paths. On a
rejected entry, report the entry and leave the draft unchanged. On an
uncertain save result, require a read of the saved revision before retry.
Keep single-file calls compatible.

### 4. Capture Browser evidence once and reuse it

Extend the [shared Browser reuse contract](chat-and-agent-ui.md#custom-models-and-the-pack-browser-driver--proposed)
from #27 Lane C. Reuse its numbered snapshot cache and navigation and
document change invalidation in
[`browser-agent-control.ts`](../../src/main/browser-agent-control.ts).
Use the shared page revision and observation IDs for all capture reads.
Keep bounded, in-memory capture results under that same revision and
authorized run and tab. Add region or element ID, viewport including
scale, and read type and options to the result key. Do not add a separate
page revision, element numbering, or invalidation contract. Check
authorization and revision on lookup and before returning a result.
Discard stale output when the page changes during capture. Use a fresh
read when the shared contract cannot establish freshness.

Return the requested computed styles and relevant CSS rules as a compact
result. Deduplicate identical declarations. On a repeat read, return a
reference when the caller still has the prior result. Allow the caller to
request the data again by ID when it no longer has the result. Include
evidence IDs and indicate omissions or truncation. Offer a targeted
detail read for default-omitted properties or rules. Keep the evidence
needed for fidelity on the host. A repeated deterministic failure on
unchanged inputs returns the same short reason and a next step, not a
new capture. Follow the [retry rules](#failure-and-recovery) for transient
errors.

For [issue #135](https://github.com/sabbour/demo-creator/issues/135), apply
the existing profile before resolving an evidence target. The Pack tool must
not reinterpret a stale numbered ID as another control. Prefer a stable,
unambiguous selector observed on the approved page; a numbered ID remains
valid only for the current shared snapshot and target. The snapshot must
identify stable selectors it actually observed so the agent can reuse them
when the profile changes the page. Do not expose a positional selector as
stable. A selector must match one visible control or region; ambiguity across
readable frames, missing matches, and hidden targets stop the read. A target
that changes while an image or paired structure is captured must not receive
paired or state coverage. Keep successful evidence and continue independent
work; do not repeat the same failed target without a material change.

When a planned component or page pattern has no linked surface and the Pack
has several surfaces, the agent must first use a real surface ID from the
brief and then pass the planned ID as `targetId`. Validate a known but unlinked
planned target against the coverage plan and do not require that target to
resolve independently. The existing single-surface fallback stays compatible.
Keep the tool loop guard and its limits unchanged. The capture tool also
remembers deterministic target failures without repeating expensive work;
changed target or page observations allow a fresh attempt.

Run independent read-only captures in parallel within the existing host
limits. Captures that change viewport, scroll, or focus, or that navigate
or write, remain serialized on the affected tab. Honor queue limits,
deadlines, cancellation, and permission changes. Discard late results.

### 5. Use the right model for each role

`browser_explore` returns a short summary, stop reason, current page
revision, and evidence and element IDs instead of the full observation
history. Return up to five evidence references and 2,000 characters of
summary text by default. Keep the bounded observations on the host for
authorized targeted reads. Include a continuation marker when more
relevant evidence is available. Preserve the latest authorized evidence
and the reason for an error, uncertain action, or fallback. Standard and
Decision-1 use the same result contract. Keep the action limits, permission
checks, and evaluation gate in
[ADR 0048](../architecture/decisions/0048-use-decision-model-in-pack-browser-tool.md).

Use the per-task **Default models** settings from issue #27. **Chat**
uses the chosen model for component design and decisions about the pack.
Recommend a model with stronger reasoning for this role. **Browser
driver** selects Standard or Decision-1 separately from Chat. **Director
workers** use their configured defaults for routine coordination and
status work; recommend faster eligible models. Keep explicit choices,
capability checks, endpoint review, and visible fallback in the
[model routing contract](chat-and-agent-ui.md#custom-models-and-the-pack-browser-driver--proposed).
Do not switch providers mid-request or use a worker model for Pack design
just to meet a time target.

### 6. Update the agent instructions

Update `resources/agent-runtime/tasks/pack-component-chat.md`,
`resources/agent-runtime/tasks/pack-icons-chat.md`, and the Pack Canvas,
shared Browser, component extraction, and fidelity-audit skills they use.
Teach agents to follow the next gap, batch related changes, and read a named
section or evidence ID instead of the full state. Suppress repeat attempts
for deterministic failures on unchanged inputs. Apply the bounded
[retry rules](#failure-and-recovery) to transient failures and uncertain
actions. Build a preview for a meaningful check. Build a final pack after
the host reports readiness.
Preserve the Icon Pack download handoff: the agent stops tool calls while
the host downloads and builds.

Do not name a component library in agent rules. Build on the author's
explicitly pinned Packs. Resolve public components, design tokens, and
named icons from those exact versions. A tagged Reference is not a pin.
Where no pinned component fits, build a local reusable component from the
measured site evidence.

### 7. Programmatic tool calling

[Programmatic tool calling](https://blog.github.com/changelog/2026-12-10-programmatic-tool-calling-in-github-copilot/)
lets the model use `run_program` to read, filter, and summarize several tool
results locally before returning to the model. In a six-item spike with
custom host tools, one run per mode took 4 versus 3 model turns, sent
60,089 versus 152 result characters, and took 69.4 versus 13.4 seconds
(off versus on). Measure the full pack build before using these results
to set rollout expectations.

After the [SDK v2 migration](../architecture/decisions/0049-migrate-to-copilot-sdk-v2.md),
start a disabled-by-default experiment for Pack Chat. When enabled, set
`tools.programmaticToolCalling.enabled: true` on session creation and cold
resume. Allow program calls for evidence lists and reads and read-only
snapshot queries. Keep `pack_build`, mutating Canvas actions, file writes,
and Browser actions as direct calls. Enforce the program allowlist in
the host or SDK before tool dispatch; do not rely on the prompt to keep
writes direct. Keep the experiment off if the app cannot enforce that
distinction.

Tell the agent to use bounded loops over explicit inputs and return only
matches, evidence IDs, and errors. Limit each program to 20 child calls
and apply the existing host deadlines, tool limits, and Stop behavior.
Each child call goes through the same permission callback, hooks, owner
checks, and authorization as a direct call in the same mode. Autopilot
must neither gain access nor require extra approvals for an otherwise
identical call. A program cannot turn a denial into a different route to
the operation.

The spike reported `run_program` success even when a child call failed.
Main tracks each child outcome independently of the parent. Report
partial results with the failed or denied items and their reason. A
missing required read remains a coverage gap. On Stop, discard late
results and start no more child calls. Log each child's `toolCallId`,
parent `programToolCallId`, status, duration, result-character count, safe
argument fingerprint, and redacted error code or message. Record the
parent separately. Do not log program text or raw arguments or results.

## Contracts and boundaries

Main owns permissions, revisions, writes, gates, and evidence. Agents
receive compact views of this state, not authority to mark it valid.
The app's Canvas, package format, and approval rules remain unchanged.
Caches are disposable accelerators, not saved pack data. See the
[architecture overview](../architecture/overview.md),
[ADR 0046](../architecture/decisions/0046-verify-component-pack-usability-before-completion.md),
[ADR 0047](../architecture/decisions/0047-add-custom-models-to-copilot-sessions.md),
and [ADR 0048](../architecture/decisions/0048-use-decision-model-in-pack-browser-tool.md).

## Failure and recovery

Keep failures and missing evidence visible in Coverage, tool replies, and
diagnostics. A compact result must not turn a blocked, denied, failed,
cancelled, or uncertain action into a success. Preserve the last saved
draft. Retry a transient failure at most once after checking that the
current state and permissions still allow the operation and time remains.
When an Autopilot Pack run fails in Chief Director, allow one new
attempt for the same work item after re-inspecting saved state; do not
replay raw mutations, do not retry after user Stop or denied permission,
and show the second failure cause to the user.
Do not retry a timed-out Decision-1 request within the same step. If a
Browser action has an uncertain effect, reobserve the page before any
retry. Retry only when the new observation shows the action did not take
effect and the target is still valid. If the effect remains uncertain,
report it and stop that action. After loss of access, request access
through the existing review path. Never use cached evidence to bypass a
denial, a changed owner, or Stop.

## Acceptance and validation

Replay the baseline log analysis first. Group `copilot-tool-call` records
by Pack request ID and sum `resultChars` once per record, including failed
results as logged. For new runs, count model-visible results in this
total and report internal program child results separately. Reproduce
the baseline window from #29. Use tool end
time minus duration for tool intervals; merge overlaps for wall-time
attribution and report summed tool time separately. For new runs, use
actual request and run boundaries. The primary metric is elapsed time
from the start of the first pack-specific setup or request through a
successful local Library save, including pauses. Record time with review
waits separately to explain differences, not to subtract them from the
target. Prepare sign-in and the test environment before the clock starts.
Use the same start event and setup script for paired runs.

Before turning on optimizations, record three complete runs with
instrumentation and the Standard driver. Use the median run-wide provider
token count as the baseline. Use comparable clean drafts, the same source
scope and availability, pins, coverage, evidence requirements, host, and
configured model defaults. Complete three matched runs per optimized
driver mode, alternating modes. The median for each metric must pass in
the intended driver mode; all runs must complete and pass the same
quality checks. Report each run, including failures.

Report Pack Chat characters against the historical denominator. Also report
run-wide characters and provider tokens by role. For the token gate, sum
reported input and output across all provider calls for the run, including
Chat, the Browser driver, Director workers, helpers, and retries. The
median in the intended driver mode must be **at most 80% of the
instrumented Standard baseline**. Report cached and reasoning tokens
separately without adding counts that are already in the totals.

If any provider call lacks the input or output count in either set of
three runs, mark the token criterion **Inconclusive** and the benchmark
**Not passed**. Do not treat missing usage as zero, substitute character
estimates, or drop an affected run from the median. Fix usage reporting
and repeat the affected set. Missing optional cached or reasoning
breakdowns do not block the gate when the input and output totals are
complete. The historical log has no provider usage counts.
Use controlled sites for regression tests and an authorized Portal-class
run for the rollout benchmark.

Before turning Lane 7 on by default, alternate three matched pairs of
complete Portal-class builds on the same v2 SDK. Run one build with the
feature off and one with it on in each pair. Keep the driver, models,
scope, evidence, and quality checks fixed. Compare median wall time,
model turns, model-visible result characters, and run-wide provider
tokens. Require at least **10% lower** median wall time and at least
**10% fewer** median model-visible result characters. Require no increase
in median turns or provider tokens. These are Lane 7 rollout thresholds;
the pack-wide targets still apply separately. Count the result text
delivered to the model once, including `run_program` output. Report
internal child-call counts and result characters separately so local
work remains visible. Apply the same missing-usage verdict to this
comparison. Keep the feature off by default if the comparison does not
pass or any quality or permission check regresses.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| 1. Timeline and usage explain pauses and verify repeat work. | Drive setup review, a slow provider call, retry, continuation, and Stop with a controlled clock. Verify correlated boundaries, distinct reasons, no double count, unavailable usage fields, stable fingerprints for reordered inputs, changed fingerprints for changed safe inputs, and no private data in the log. Replay the two gap patterns and attribute them to separate states. | Planned |
| 2. Final builds wait for real coverage and keep current repairs visible. | Leave a required example missing and add eight earlier gaps, a fully masked or missing comparison, and a repairable visual mismatch. Verify no compilation or consumer check, the screen-first `nextGap`, and the separate `currentRepair`. Check the automatic guidance and build reply. Verify the repair and independent coverage work stay within the eight-gap and three-action limits, edits to blocked building blocks use normal tools, retry attempts stay within the existing cap, and author decisions still gate their actions. Then supply the missing coverage and complete the checks. Rebuild unchanged cases, then change source evidence, a dependency, and the policy in separate trials. Verify selective reruns, identical cached and fresh verdicts, and that mismatches still block completion. | Planned |
| 3. Compact Canvas and batch writes preserve the draft. | Perform a Canvas action and read one record. Verify no unrelated state is returned, a repeated capabilities read returns no schema, and a permission or schema change refreshes it. Submit a multi-file change and count one save. Submit a stale or invalid batch and verify no files or revision change. | Planned |
| 4. Browser reuse returns current evidence within host limits. | Read a region twice and verify it uses the numbered snapshot's IDs. Navigate or change the document and verify shared invalidation clears snapshot and capture reuse together. Change region, viewport, or sharing and verify no stale result is returned. Compare targeted styles and CSS with a fresh read. Run independent reads together and assert the host cap. Interleave a viewport change or Stop and verify stale results are discarded. | Planned |
| 4a. Capture recovery in #135 does not repeat a failed target. | With a local browser fixture, change the viewport after observing an element and verify an old ID fails closed while an observed stable selector in its original frame succeeds. Verify that missing, hidden, multiple, cross-frame ambiguous, changed, and unapproved targets do not produce a paired capture, state coverage, or a substitute control. Count expensive work: identical failures run it once, while a changed target can proceed. Verify an unlinked planned ID with multiple surfaces is accepted only with an explicit listed surface and that successful measurements can be reused. | Planned |
| 5. Explorer results and model defaults reduce work without moving the cost out of sight. | Exercise both driver modes with recording fixtures. Verify the summary bounds, targeted evidence lookup, and visible fallback. Set different eligible defaults and verify dispatch by role. Remove a model or revoke access and verify the existing fallback or denial, with no replay to a new endpoint. | Planned |
| 6. Both Pack agents follow the same efficiency rules. | Run a Component fixture with a missing example, a pinned Pack, and an unpinned reference. Verify targeted reads, reuse of the pinned export, and no early final build. Inject a deterministic failure, a transient timeout, and an uncertain Browser action. Verify no repeat for the deterministic failure, one retry after a state check for the transient timeout, and re-observation without a duplicate action when the first action took effect. Run an Icon download fixture and verify no tool calls follow the host handoff. | Planned |
| 7. Programs reduce work without hiding failures or changing permissions. | Run the off-versus-on benchmark and verify its thresholds. On create and cold resume, verify the setting and read allowlist. Force a child failure under a successful `run_program`; verify the partial result, remaining coverage gap, and separate correlated diagnostics. Compare direct and child approval, denial, and hook behavior in manual mode and Autopilot. Attempt a program write and build, exceed the child-call cap, and stop a pending program. Verify no forbidden operation, no extra call after the cap or Stop, and no raw data in logs. | Planned |
| A Portal-class pack passes the time and token targets at unchanged quality. | Run the matched benchmark. Verify the three medians: under 20:00, fewer than 683,438 Pack Chat result characters, and at most 80% of the Standard baseline's run-wide provider tokens. Check the saved packs for unchanged coverage, fidelity, usability, and safety. Remove a required provider count from a benchmark fixture and verify the benchmark does not pass. | Planned |

## Rollout and compatibility

Each lane has an independent regression check in the table above. Start
with lane 1. Lanes 2 and 3 can land separately after it; serialize their
edits in the shared workspace file. Start lane 4 after lane 1 and after
#27 Lane C's page-revision and observation contract is available in the
target branch. Lane 5 can land after the matching #27 interfaces. Land
lane 6 after the tools it teaches and after the #26 prompt changes.
Start Lane 7 after Lane 1 and after the SDK v2 migration passes its
development and packaged checks with programmatic calling off. Coordinate
the program instructions with Lane 6.

| Lane | File ownership and handoff |
| --- | --- |
| 1. Diagnostics and gap investigation | `src/main/copilot-diagnostics.ts`, SDK diagnostics callbacks in `src/main/copilot.ts`, and lifecycle hooks in `src/main/pack-creator-workspace.ts` and `src/main/director-send.ts`. Use `test/copilot-diagnostics.test.ts` and lifecycle tests. Leave model selection to #27. |
| 2. Build readiness and comparison reuse | Coverage checks and the comparison caller in `src/main/pack-creator-workspace.ts`; `test/pack-creator-workspace.test.ts`. Read #26 coverage and evidence identities through their existing checks. Coordinate after format 3 changes to the build and capture paths; leave storage, migration, and manifests to that lane. |
| 3. Canvas and batched writes | Canvas tool registration and workspace write handlers in `src/main/pack-creator-workspace.ts`; `test/pack-creator-workspace.test.ts`. Land after lane 2 edits to the same file. Use the existing draft save path; do not edit the format 3 writer. |
| 4. Browser capture reuse | `src/main/component-capture-tools.ts` and `test/component-capture-tools.test.ts`. Build on #27 Lane C's numbered snapshot cache. The #27 owners keep the shared revision, ID, and invalidation contract in `src/main/browser-agent-control.ts`. Coordinate any access hook with them instead of creating a second contract. Change no package evidence storage. |
| 5. Explorer summary and role routing | Hand the summary contract to the #27 owners of `src/main/pack-browser-explore.ts` and `test/pack-browser-explore.test.ts`; leave `src/main/foundry-decision-client.ts` with #27. The #27 routing owner integrates Pack Chat and Director dispatch and tests it in their existing routing tests. Do not fork settings or picker logic. |
| 6. Agent instructions | `resources/agent-runtime/tasks/pack-component-chat.md`, `resources/agent-runtime/tasks/pack-icons-chat.md`, and the named skills under `resources/agent-runtime/skills/`. Exercise both Pack flows against the integrated tools. |
| 7. Programmatic tool calling | After the SDK migration, extend session setup and tool dispatch in `src/main/copilot.ts`, Pack tool admission in `src/main/pack-creator-workspace.ts`, child diagnostics in `src/main/copilot-diagnostics.ts`, and Pack Chat instructions. Cover the SDK adapter, permission checks, and diagnostics with focused tests. Reuse Lane 4's snapshot rules. |

Roll back an optimization without undoing completed writes or migrating a
saved pack backwards. Use Standard if Decision-1 fails its evaluation.
Bypass a cache and run a fresh comparison or Browser read if reuse causes
drift. Roll back compact replies and the instructions that rely on them
together. Keep the logs and quality checks when rolling back. Stop rollout
if a required case loses fidelity or a failure disappears from the UI.
Disable programmatic calling on create and cold resume to return to
direct calls without rolling back SDK v2.

## Open questions and decisions

- **What caused each pause?** The diagnostics lane classifies both gaps
  before assigning savings to scheduling, setup, or model latency. If the
  gaps do not recur, keep the historical reasons unresolved and use the
  new timings to rank remaining work.
- **Do the remaining model turns fit the budget?** After capture and
  Canvas changes, compare matched Standard and Decision-1 runs. If the
  target still fails, use the measured time and token budget by role to
  select the next optimization. Keep coverage and fidelity fixed.
