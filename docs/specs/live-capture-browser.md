# Specification: Capture live product references with an app-owned browser

**Status:** Proposed for the full capture flow. The bounded M1d local fixture
control-handoff contract is **Accepted on 2026-11-05**. Acceptance does not
establish implementation or product acceptance.

This specification is for contributors who build the live capture browser:
the part of Demo Creator that opens real product pages, collects references
and evidence, and returns them to the pipeline and the pack builder. The full
flow below is not implemented. The choice of an app-owned browser profile is
recorded in
[ADR 0005](../architecture/decisions/0005-app-owned-capture-browser-profile.md).
M1d shares only the CAP-9/CAP-10 control-handoff behavior below. Its accepted
native fixture host and accepted local renderer fixture activation follow
[ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md),
not the M2 triggers, Edge/Playwright driver, persistent sign-in, or cross-origin
extraction proposed here.

## Problem and goals

Faithful surfaces and verified claims need evidence from the real product:
screenshots, computed styles, icons, menu order, and live data such as prices
and model catalog entries. Earlier attempts showed three problems:

- A copied user browser profile loses its sign-in when the copied session
  expires.
- An embedded in-app browser can't read cross-origin iframes, and the Azure
  portal renders much of its content in cross-origin, out-of-process iframes.
- A browser window in the background stops repainting, so captures come back
  blank or stale.

Goals:

1. The author signs in once, including multifactor authentication (MFA), and
   the session persists in a profile that the app owns.
2. The app reads every frame of a page, including cross-origin and
   out-of-process iframes.
3. Captures are complete, reproducible, and carry provenance.
4. The browser is read-only by default, and nothing sensitive is stored.

## Non-goals

- The capture browser doesn't play demos. Demos use recreated surfaces from
  [product packs](./product-packs.md).
- The capture browser doesn't bypass sign-in, MFA, consent, or conditional
  access. The author completes them.
- The capture browser doesn't make changes in a real tenant without explicit
  approval.

## Intended behavior and requirements

Requirement IDs use the prefix `CAP`.

### Triggers

**CAP-1:** The app starts a capture when:

- the author pastes a reference link;
- a surface or cue needs a reference that doesn't exist;
- a fidelity test fails;
- drift watch runs (see [Product packs](./product-packs.md#drift-watch)); or
- a claim needs evidence, such as a live price or a model catalog entry (see
  [Citations](./ai-decision-layer.md#citations)).

### Browser and profile

- **CAP-2:** The app creates and owns a persistent Microsoft Edge
  profile in the app's data folder. The app never copies or opens the author's
  personal browser profile.
- **CAP-3:** The author signs in with Microsoft Entra ID, including MFA, in an
  app window that uses this profile. Later sessions reuse the profile's
  sign-in until it expires.
- **CAP-4:** The app controls the browser through Playwright or the Chrome
  DevTools Protocol (CDP), in headed or headless mode.
- **CAP-5:** Each capture uses a fixed viewport and DPR. The default is a
  1536 × 864 CSS-pixel viewport at DPR 1.25. Reference captures for packs use
  100% and 125% UI scale.
- **CAP-6:** The controller attaches to every frame, including cross-origin
  and out-of-process iframes, and reports a frame it couldn't attach to as a
  capture failure.
- **CAP-7:** A headed capture keeps its window visible and in the foreground
  for the capture, and holds the capture slot described in
  [Demo authoring pipeline](./demo-authoring-pipeline.md#capture-slot).
- **CAP-8:** The capture browser's profile is separate from the connections
  that the [setup and connections wizard](./setup-and-connections-wizard.md)
  manages. The wizard's tokens are never loaded into the capture profile, and
  the capture profile's cookies are never used for API calls.

### Author takeover

- **CAP-9:** The capture panel shows a live view of the browser with a
  **Take over** control while a bound browser driver owns an active task.
  The author can request takeover at any time. Main must acknowledge that
  further agent browser actions are stopped before manual input is allowed.
  **Give control back** is the only return action. It lets the agent resume
  the same valid task from the page the author leaves visible, not from a
  saved action queue. The author confirmed this product behavior on
  2026-11-05; the detailed local fixture contract below was accepted on the
  same date. Full M1d and M2 remain Proposed.
- **CAP-10:** The capture agent offers takeover when sign-in or consent
  appears, when a decision is low confidence, or when the agent reaches its
  step limit. An offer does not transfer control or return it automatically.
  Sign-in, MFA, consent, and difficult navigation remain author actions.

#### M1d control-handoff contract — Accepted

This contract defines ownership of browser actions, not keyboard focus or
visibility. Main owns the state and action gate. The trusted renderer requests
transitions and displays only main-acknowledged results. A driver executes
only actions admitted by main; native input is enabled only in `manual`.
Focus changes, Tab, canvas selection, overlay dismissal, and elapsed time
never give control back.

| Main-owned state | Allowed behavior and transition |
| --- | --- |
| `agent` | A bound, executable driver owns the existing task. Manual native input is blocked. **Take over** enters `taking-over`. |
| `taking-over` | Main immediately closes agent dispatch, advances the control epoch, and invalidates queued actions and old observations. It waits for the driver to acknowledge that in-flight actions can no longer affect the browser. Only then may main enable manual native input, acknowledge `manual`, and let the renderer focus the page. |
| `manual` | The author controls the visible page. No agent browser action is admitted. **Give control back** enters `returning` only while the same task, session, and owner binding remain valid. |
| `returning` | Main advances the control epoch and keeps agent dispatch blocked. Explicit **Give control back** authorizes main to call `releaseFocus()` on the same captured, owned host before `setManualInput(false)`; the author need not move physical focus away first. Main then verifies the closed manual gate and focus/mouse capture outside the gated subtree before obtaining a fresh observation of the current visible page. It checks the binding again and asks the same driver to reevaluate the remaining task. Only `ready` permits `agent` dispatch with that fresh observation and epoch; no pre-takeover action or observation is replayed. |
| `stopped` | No browser action or manual input is admitted. Cancel, task end, owner/session change, failure, or an uncertain handoff closes the host. A deliberate new open/task is required; the old task cannot be resumed. |

Main checks the browser's trusted window, canonical project-file identity,
project version, request ID, lifecycle generation, and, for a driver, its
main-held task/session binding. Each driver action carries the current control
epoch and navigation generation. Check these values before dispatch and after
asynchronous work. A late completion cannot publish evidence, schedule another
step, or restore control. Stopping dispatch alone is not a safe takeover
acknowledgement: an already dispatched action must be stopped or finish before
manual input is enabled. Do not claim to undo an action that already happened.

Keep both buttons disabled during a transition. A stale, duplicate, or
wrong-owner request is rejected without changing the current owner. If
quiescence, native input gating, or current-page reevaluation fails or exceeds
10 seconds, keep dispatch blocked and enter `stopped`; do not silently resume.
A cancel, close, project/version/request change, or owning-session replacement
invalidates pending transitions and observations. It cannot be followed by a
late success acknowledgement.

No agent browser driver exists in the current M1d host. A ready host without
one may acknowledge manual-only use and show **Manual browser — no agent
task**, with no enabled handoff buttons. It must not show **Agent in control**.
A main-owned local fixture driver may prove the state machine with a bounded
viewport-observation task. The author approved `playwright-core` and debugging
only in the local fixture on 2026-11-05. The
[Playwright contract delta](../architecture/decisions/0014-authenticated-reference-capture.md#playwright-local-fixture-driver-delta--accepted)
is **Accepted on 2026-11-05** after parent review. Acceptance does not establish
implementation or verification. Label an actually connected, verified adapter
**Playwright fixture driver**, not an agent.
Its initial task observes synthetic viewports only; it has no permission to
click, scroll, navigate, mutate, or inject input/scripts. Manual author
scrolling remains allowed after acknowledged takeover.
Manual scrolling followed by a new viewport capture can prove current-view
reevaluation; it does not prove navigation planning, sign-in handling, or an
autonomous browser runtime. Those remain real-driver dependencies, not a
reason to build a new browsing framework.

Takeover and return grant no permission for real-site connection, mutation,
cloud requests, model calls, or page-content Send. M1d retains ADR 0014's
synthetic-document-only navigation, denied egress, SSO off, 8 MiB local PNG
limit, `unreviewed`/`maySend: false`, no SDK connection, and owned-profile
cleanup rules. The local fixture's isolated renderer entrypoint, typed handoff,
and separate hide/release acknowledgement are Accepted on 2026-11-05 in
[ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md#renderer-fixture-and-control-handoff-amendment--accepted).
They do not enable the normal app or widen M2.
The Playwright delta permits only the harness/main loopback debugger connection,
not renderer CDP or normal-app debugging. Account for that local traffic
separately from zero external egress. Loopback debugging is not authenticated
or private from other local processes. Stop/drain before takeover and a fresh
current-view observation on return remain required; disconnecting is not a
stop barrier. Disabled-page-script compatibility still needs proof without
policy relaxation. All related acceptance criteria remain Planned.
The [native input-gate correction](../architecture/decisions/0014-authenticated-reference-capture.md#native-input-gate-correction--accepted)
is **Accepted on 2026-11-06** for this screenshot-only fixture only, after
explicit author approval. Main closes a physical input gate on the owned host
window and checks it before acknowledgement. Return follows the authorized
release-before-gate ordering above and the checks in ADR 0014. A false result
or exception from `releaseFocus()`, uncertain checks, or persistent focus/mouse
capture in a foreign child of the gated subtree follows the existing
`stopped`/cleanup path without fresh observation or dispatch. Input that is
already queued or dispatched can still act, and no purge is claimed; the
residual result is a slightly out-of-date local `unreviewed` capture with
`maySend: false`. Failed
or uncertain gate checks enter `stopped`. The other handoff guarantees are
unchanged. Input actions, a production driver, and live sites need separate
review. Implementation and proof remain Planned. Offline fakes cannot prove
native focus/capture behavior. Native proof remains unknown and needs separate
authorization.

### Captures

**CAP-11:** A capture can collect:

| Item | Requirement |
| --- | --- |
| Screenshots | Full-page, scrolled screenshots, including open dropdown and hover states. |
| DOM and styles | DOM, computed styles, and element boxes for every frame. |
| Accessibility tree | The accessibility tree, including menu and option order. |
| Icons | SVG symbols and `defs` used on the page. |
| Assets and fonts | Assets and fonts harvested from network responses. |
| Live data | Values such as prices or catalog entries, each with a retrieval timestamp. |
| Reference clips | Short video clips of click paths. |
| Provenance | URL, capture time, viewport, DPR, and product build where the page exposes it. |

### Agent loop

- **CAP-12:** For an automated capture, an LLM turns the capture request into
  a goal and a plan.
- **CAP-13:** At each step, the controller collects candidate elements from
  the accessibility tree. Microsoft-Decision-1 picks the next action from the
  candidates (DEC-10 in the
  [decision catalog](./ai-decision-layer.md#decision-catalog)).
- **CAP-14:** Before the action runs, Microsoft-Decision-1 classifies it
  (DEC-11). After the action, it decides whether the goal is satisfied
  (DEC-12). The loop stops when the goal is satisfied, when the step limit is
  reached, or when the author takes over.

### Safety

- **CAP-15:** The capture browser is read-only by default.
- **CAP-16:** Every intended action is classified as navigate, read, or
  mutate. Mutate covers create, delete, deploy, purchase, share, and send.
  Any action that can make a change needs the author's approval in the capture
  panel, regardless of its classification or whether the page belongs to an
  allowlisted sandbox subscription. Any action classified below the auto-act
  threshold also needs approval.
- **CAP-17:** The browser opens only domains on an allowlist. A navigation to
  another domain is blocked and reported.
- **CAP-18:** Before the app stores a capture, it redacts email addresses,
  avatars, real subscription and tenant IDs, and keys. Redaction applies to
  screenshots, DOM, accessibility trees, network captures, and clips.
- **CAP-19:** The app never persists access tokens, refresh tokens, cookies,
  or authorization headers in a capture. The browser profile keeps its own
  session state; nothing else does.
- **CAP-20:** The app writes an audit log entry for each navigation, action,
  classification, approval, denial, takeover, and stored capture, with time
  and actor.

## Contracts and boundaries

- **Inputs.** A capture request has a URL or goal, a viewport and DPR, the
  items to collect, and the requesting component (pipeline, pack builder,
  drift watch, or claim registry).
- **Outputs.** A capture is a folder of redacted artifacts with a provenance
  record and an audit log reference.
- **Ownership.** The capture browser owns the browser profile, the allowlist,
  redaction, and the audit log. It doesn't own pack content or claims.
- **Identity.** The author's Entra identity in the profile is the only
  identity the browser uses. The capture browser has no service credentials.

## Failure and recovery

- If the sign-in has expired, the capture pauses and asks the author to sign
  in again in the capture window.
- If a frame can't be attached, the capture fails and names the frame URL. A
  partial capture is never stored as complete.
- If redaction fails for any artifact, the app discards the whole capture.
- If the app stops during a capture, unsaved artifacts are discarded and the
  audit log records an incomplete capture.
- A denied mutation stops the loop and records the denial.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| M1d takeover admits manual input only after safe acknowledgement (CAP-9/CAP-10). | With the labelled synthetic driver, hold an in-flight local capture and queue another. Request takeover. Assert no new dispatch, no manual input before quiescence, and no late result, follow-up, or old-epoch action after acknowledgement. Inject timeout, cancellation, and native input-gate failure. | Planned |
| M1d return uses the current visible page and the same valid task (CAP-9). | Manually scroll a synthetic page, then choose **Give control back**. Verify host focus release precedes gate closure, with closed-gate and outside-subtree focus/capture checks before a fresh viewport capture and local reevaluation. Require `ready` before dispatch; reject the old observation/queue. Cover project/version/request/session changes, task completion, duplicate transitions, no-driver mode, and no automatic return on focus or overlay changes. | Planned |
| M1d return ordering and failures remain closed (CAP-9, offline fixture). | With host/driver/task fakes, assert `releaseFocus()` → `setManualInput(false)` and closed-gate/outside-subtree checks → fresh current-viewport observation → reevaluation `ready` → resume. Inject false/throw release, uncertain focus/capture or persistent foreign-child focus/capture in the gated subtree, gate failure, timeout, and stale owner/epoch/binding/overlay changes. Assert no later observation or dispatch after failure and preserve existing rejection/invalidation/cleanup rules, including no late resume. These checks do not prove native input behavior. | Planned |
| After one sign-in with MFA, a new app session opens the Azure portal without signing in again until the session expires. | Manual check with a test account. | Planned |
| The controller reads DOM and computed styles inside a cross-origin, out-of-process portal iframe. | Integration test against a recorded portal page with an out-of-process iframe. | Planned |
| A headed capture never produces a blank or stale screenshot because the window was in the background. | Test that moves another window over the capture window during capture. | Planned |
| Screenshots use a 1536 × 864 viewport at DPR 1.25 by default (1920 × 1080 device pixels). | Unit test of capture metadata and image size. | Planned |
| An action classified as mutate doesn't run until the author approves it. | Integration test with a "Create" button on a test page. | Planned |
| A navigation to a domain outside the allowlist is blocked and logged. | Unit test with a non-allowlisted URL. | Planned |
| Stored captures contain no email address, tenant ID, subscription ID, key, token, cookie, or authorization header. | Scan of stored artifacts against redaction patterns and a seeded secret. | Planned |
| Every navigation, action, classification, and approval appears in the audit log. | Integration test that compares actions with log entries. | Planned |
| The capture profile never contains a token issued to the setup wizard. | Test that inspects the profile after a wizard sign-in. | Planned |

## Rollout and compatibility

The first-release platform is defined in the
[architecture overview](../architecture/overview.md#1-introduction-and-goals).
Support for other browsers or operating systems is an open question.

## Open questions and decisions

1. Should the profile's session data be encrypted beyond the operating system
   user's file permissions?
2. Can a network-level guard, such as blocking write requests to Azure
   Resource Manager, back up the mutate classification without blocking the
   portal's read requests that use `POST`?
3. What step limit applies to the agent loop?
4. Which domains are on the default allowlist, and who can change it?
5. Does a headless capture need the capture slot?
6. How does the app redact avatars reliably across products?

Related decisions:
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0005](../architecture/decisions/0005-app-owned-capture-browser-profile.md),
and [ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).
