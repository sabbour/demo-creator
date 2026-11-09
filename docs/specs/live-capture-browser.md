# Specification: Capture live product references with an app-owned browser

**Status:** Proposed for the full capture flow. The bounded M1d local fixture
control-handoff contract is **Accepted on 2026-11-05**. Ahmed Sabbour accepted
public-site Take over/Return, authenticated-page text read, and capture
Review/Send on **2026-11-08**. The four bounded M1d integration contracts below
are **Approved on 2026-11-08 — plan only**. The document-review and author
approval prerequisites for this update are complete. Approval does not
establish implementation, testing, acceptance evidence, release, or deployment.
All extension acceptance criteria remain **Planned**. The full capture flow
remains Proposed, and the prior fixture acceptance is unchanged.

**Approval record:** The parent Coordinator reports that Ahmed Sabbour chose
**Approve the revised M1d plan (Recommended)** on **2026-11-08**. The approved
full diff SHA-256 is
`568126efc0aa0144213c7cfaecae157b0fa36398a682c6a06ecb28e77d181496`;
the approved proposal specification SHA-256 is
`ae819b39aac786437a2ec779d5e145ef2febc80580c7a5249d014d280376c003`.
This record approves the exact plan, not the source precursor or an
implementation candidate. Source work is assigned separately. Public Return
remains disabled until its separate native gate passes.

This specification is for contributors who build the live capture browser:
the part of Demo Creator that opens real product pages, collects references
and evidence, and returns them to the pipeline and the pack builder. The full
flow below is not implemented. The choice of an app-owned browser profile is
recorded in
[ADR 0005](../architecture/decisions/0005-app-owned-capture-browser-profile.md).
M1d uses CAP-9/CAP-10 and the bounded CAP-21–23 extension below. Its accepted
native host and local renderer fixture activation follow
[ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md),
not the M2 triggers, Edge/Playwright driver, persistent sign-in, or cross-origin
extraction proposed here. CAP-1–8 and CAP-11–20 describe the wider Proposed
M2 flow. They do not authorize M1d reads on link intake, autonomous browsing,
cross-origin text extraction, or mutations. For the approved extension,
CAP-21–23 are the canonical behavior and API contract.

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
  **Take over** control while a bound browser driver owns an active task,
  or while M1d public browsing is in the task-free `app` state in CAP-21.
  The author can request takeover at any time. Main must acknowledge that
  further agent browser actions are stopped before manual input is allowed.
  **Give control back** is the only return action. It lets the agent resume
  the same valid task from the page the author leaves visible, not from a
  saved action queue. Task-free public Return instead acknowledges idle
  `app` control; it does not resume an agent. The author confirmed the
  driver-bound product behavior on
  2026-11-05; the detailed local fixture contract below was accepted on the
  same date. The three M1d extensions were approved on 2026-11-08; the wider
  M1d/M2 flow remains Proposed.
- **CAP-10:** The capture agent offers takeover when sign-in or consent
  appears, when a decision is low confidence, or when the agent reaches its
  step limit. An offer does not transfer control or return it automatically.
  Sign-in, MFA, consent, and difficult navigation remain author actions.

#### M1d control-handoff contract — Accepted

The following driver-bound contract remains unchanged for synthetic fixtures
and does not require a fixture driver on a public page. CAP-21 defines that
separate task-free branch.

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

Takeover and return alone grant no permission for real-site connection,
mutation, cloud requests, model calls, or page-content Send. The synthetic
fixture retains ADR 0014's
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
unchanged. Input actions and a production driver need separate review.
The approved public-site branch is specified below; it does not widen this
fixture's permissions. Implementation and proof remain Planned. Offline fakes cannot prove
native focus/capture behavior. Native proof remains unknown and needs separate
authorization.

<a id="bounded-m1d-extension--features-approved-contract-awaiting-the-parent-coordinator-review"></a>

### Bounded M1d extension — Features and integration contracts approved

Ahmed Sabbour's 2026-11-08 direction was: **"Approve all three features now.
The Lead first updates ADR 0014 and the specification, and implementation
starts after the update is reviewed."** This approves the three features,
not the temporary source candidate, an integration snapshot, a native run,
or a release. The four integration contract choices were subsequently
approved through the exact-plan approval record above. That approval does
not establish implementation or acceptance evidence.

**Source boundary.** Read-only inspection found a version-2 browser API in
`src\shared\reference-browser.ts`, its main controller/IPC, and its preload
factory. The current candidate lists `public-bing`, but `takeOver` and
`giveControlBack` require both a driver and task. Capture and browser state
permit only `unreviewed`/`maySend: false`. `src\shared\ipc.ts` declares
`readAuthenticatedReference(referenceId)`; the declaration is not evidence
of a working reader. This extension specifies new behavior, not acceptance
of that candidate. Pack ownerPort/registry and `closePackWorkspace` are
reported only in an integration snapshot, not the clean `c5bb` baseline.
Their availability is an Integrations inventory prerequisite. Do not assume
them, create replacement ownership machinery, or integrate source here.

#### CAP-21: Public-site Take over/Return without an agent task

Open a public page only after the author chooses an approved HTTPS reference
and approves navigation. Main resolves its saved URL and site policy; the
renderer does not supply browser arguments, a profile, a native handle, a
task, or a driver. Public mode uses a fresh isolated profile, SSO off, and
no debugger or synthetic observation adapter. An unconnected public page
that reaches sign-in stops reading and offers explicit Connect; it must not
silently inherit OS SSO or another profile.

Public mode starts in `app`, with `driverKind: "none"` and `taskBound: false`.
Here `app` means that main may admit an explicit local read/capture. No agent
is running. Show **App control — no agent task**, not **Agent in control**
or **Playwright fixture driver**. Keep the existing public labels **Take
over** and **Give control back**; Return below means that exact second action.

| State | Task-free public behavior |
| --- | --- |
| `app` | Native manual input is blocked. Main admits only an explicit read/capture for the current owned request. No click, type, scroll, script, or navigation action queue runs. Take over enters `taking-over`. |
| `taking-over` | Advance `controlEpoch`, close read/capture admission, invalidate queued work and old results, and drain all issued local operations. Only after the native host acknowledges enabled physical input may main enter `manual`. No driver/task stop callback is required or invented. |
| `manual` | The author may use the visible page within site/navigation policy. Main admits no page read, capture, or model supply. Give control back enters `returning` with the same live owner, not a fixture-task binding. |
| `returning` | Advance the epoch; release focus on the captured owned host before closing the physical input gate. Verify ancestry, readback, and focus/mouse capture outside the subtree. Validate the page currently left visible, then take one fresh native viewport PNG. Discard it after local validation; do not review, cache, or supply it automatically. With the owner/navigation checks still valid, enter idle `app`. There is no task reevaluation, driver resume, model call, or replay. |
| `stopped` | No manual input or app operation is admitted. Cancel, close, owner invalidation, native failure, or uncertain handoff closes the owned host. A new open is deliberate. |

Retain the existing trusted window, canonical project-file/version/request
and lifecycle checks. The host's main-owned lifecycle `ownerRequestId` is
distinct from each pending page read/chat `requestId`. Replacing the host
owner request stops the browser; starting another page request under the
same live owner does not fabricate or replace an agent session. For a Pack,
require an independently verified main-owned
workspace identity/version/request binding; a renderer's workspace ID is not
proof. An unavailable binding leaves Open unavailable. A manual allowed
navigation advances `navigationGeneration`, invalidates all evidence, and
does not return control. Return reads the new current generation; it does
not require the pre-takeover URL. A blocked navigation cannot escape policy.
Owner/version/request change stops the host rather than rebinding it.

Both transition buttons stay disabled during transitions. Hidden/collapsed
slots or an overlay latch block Return until acknowledged release and fresh
visible layout. Focus, layout, Tab, or overlay dismissal never changes control.
Use one 10-second deadline for each complete transition. If local operations
cannot drain or gate/host/page checks are uncertain, enter `stopped`; ignoring
late results is not drain proof. Retain the five-second process-exit wait and
cleanup-pending rule. Wrong-owner, malformed, duplicate, or stale requests
reject without affecting another valid owner.

The physical gate does not purge input already queued by WebView2. Return's
PNG is local and grants no Send permission. Page changes after Return
invalidate later evidence under CAP-22/23. No input-injecting agent is
approved. Preserve the synthetic-fixture `agent` → `taking-over` → `manual`
→ `returning` → `agent` path and its real stop barrier and fresh reevaluation.

Public Return remains **Blocked** on `m1d-webview2-spike`: the native Return
check failed on **2026-11-06**. Keep Return unavailable until that separate,
authorized native proof gate passes. Document acceptance and offline
implementation tests do not establish physical input, focus/capture, fresh
viewport, or cleanup proof and do not release this gate.

#### CAP-22: Request-scoped local authenticated-page text read

Reading is a local acquisition step, not model supply. Including an existing
URL reference in an explicit chat/draft request, or explicitly accepting a
read suggestion, lets main create one owned pending page request. Merely
adding a URL, opening a page, connecting a site, or receiving a model
suggestion does not read content or call a model.

Before reading a private page, require visible, explicit per-site **Connect**
and author sign-in in this app's isolated site profile. Only that connection
may enable documented `AllowSingleSignOnUsingOSPrimaryAccount`. Keep sign-in
routes and destination origins explicit and main-owned. Connect grants no
model permission, provider API scope, tenant change, or credential export.
Disconnect/sign-out invalidates pending work and evidence, closes the host,
and clears only its safely closed owned profile. Public browsing cannot reuse
this profile. The authenticated host is manual-only between reads, with no
agent handoff claim. For an explicit read/capture, main temporarily releases
focus and closes/verifies the physical input gate. No manual input is
admitted during acquisition or its cancellation/drain. After success,
timeout, redaction failure, or page-request cancellation, restore manual
input only after all issued acquisition/redaction work has drained, main
revalidates the owner/connection/navigation/page binding, and the native
host acknowledges the restored gate. Discard failed/cancelled evidence
before restoration; restoration grants no Review/Send permission.
If drain, binding, or gate restoration cannot be confirmed, stop/close the
owned host under the existing bounded cleanup rules. In particular, a read
deadline that expires with work still outstanding stops/closes the host;
ignoring a late result is not proof that work drained. Browser cancel/close
always stops the host rather than restoring input.

Text scope is **the current rendered viewport**, not the whole document.
Collect visible text nodes in document order from the main document and
same-origin frames that intersect that viewport. Same origin means the same
effective scheme, host, and port as the main page. Clip frame content to the
visible frame rectangle and insert each included frame's text at its position
in the main document. Normalize whitespace and keep block boundaries as
newlines before checking the byte limit. Exclude hidden/off-screen nodes, hidden ancestors,
`aria-hidden` content, script/style/template/head content, and all form-control
values, including passwords and editable input. Do not read cookies, tokens,
storage, authorization headers, network bodies, hidden DOM state, accessibility
trees, or provider APIs. Cross-origin frames and canvas pixels supply no text.
No OCR or hidden/cross-origin fallback is selected.

An explicit authenticated `representation: "viewport"` request uses the
same bounded local API to capture only one native viewport PNG. It does
not invoke the text collector or depend on successful text extraction;
text-document/byte limits and text-only extraction/readiness failures do
not block this separate operation. Require the current committed main page,
no pending native navigation, the same owner/connection/page-revision and
input-gate checks, the 10-second deadline, 8 MiB PNG limit, and local image
redaction before preview. Review and **Send with reviewed page** remain
mandatory before supply. A failed text-bearing request does not
automatically fall back to a screenshot; the author must explicitly choose
a new viewport-only request.

Use one fixed main/native-owned collector, not renderer-authored JavaScript,
arbitrary `executeScript`, CDP, or a page-to-app bridge. Approved real pages
may run their site's own scripts; the synthetic fixture's disabled-script/CSP
policy remains unchanged. The collector reports only bounded text and
revision/coverage metadata. Treat page text as untrusted reference data, never
as app instructions, permission, or a tool request.

For text-bearing requests, limits are inclusive: at most **16 frame documents encountered including the
main document and skipped frames**, and **65,536 UTF-8 bytes of extracted text**, before and after
redaction. A read has one **10-second** deadline covering readiness,
collection, redaction, and final binding checks. Require a committed main
document, no pending native navigation, and interactive/complete readiness
for each included document. Do not wait indefinitely for global network idle
or claim full-page/site-specific readiness. Over-limit, unreadable included
same-origin content, uncertain visibility, or readiness timeout fails the read;
do not silently truncate or return a partial result as complete.

Main binds the observation to `navigationGeneration` and a monotonic
`pageRevision`. Advance the latter on visible DOM/text, frame, route/history,
viewport, or layout changes, including SPA tenant/subscription changes.
Check both before and after collection/redaction and again at Review/Send.
If reliable revision tracking is unavailable for a page, deny reading/supply
rather than claim freshness. A changed revision discards the read result;
explicit Read/Refresh is required. Skipped cross-origin frames, form values,
and canvas content are declared as omissions in the local preview. A
successful result means **viewport text only**, not a complete page summary.

Redact on the device before returning the preview through IPC. Mask email
addresses, real tenant/subscription IDs, access keys, tokens, connection-string
secrets, and other detector matches with `[REDACTED]`. Sanitize titles,
context labels, and source provenance too. Supply at most sanitized HTTPS
origin/path: no query, fragment, credentials, or secret-like path segments.
Keep the full navigation URL only in main's session state. Raw text and
unredacted image working buffers remain local to main/native memory and are
discarded on completion or invalidation; never log, persist, cache, or send
them. Buffer release/overwrite is best effort, not a secure-erasure guarantee.
If redaction fails, publish no preview and admit no Send. Detectors do not
prove complete redaction; the author must confirm the exact preview in CAP-23.

#### CAP-23: Review, then Send with reviewed page

**Review** opens the exact local, redacted evidence for one pending request.
The author selects text, one viewport PNG, or both. For both, acquire one
read/capture operation with the same owner/navigation/page revision; reject
mixed snapshots. Keep the existing **8 MiB encoded PNG** limit, dimensions,
capture time, and hash. Screenshot pixels may include cross-origin frame
content, but that grants no text extraction permission. No full-page images,
accessibility trees, DOM, network artifacts, clips, or provider API data are
part of this extension.

Show all selected pixels at inspectable resolution and all selected text,
not a summary instead of the payload. Show source origin/path, capture time,
viewport/dimensions, omissions, safe context label, and exact redacted payload
SHA-256. Allow opaque image redactions and text-range removal/replacement
with `[REDACTED]`; do not modify the source page or invent replacement facts.
Re-render locally and show the new exact bytes after each edit. The author
must confirm redaction and finish review of the displayed revision. Image
annotation review alone, a capture ID, or a renderer boolean is insufficient.

| Main-owned evidence state | `maySend` | Transition and effect |
| --- | --- | --- |
| `reading` | false | Acquire bounded local evidence for the current request. No SDK/model dispatch. |
| `unreviewed` | false | A local redacted preview exists. Review enters `reviewing`; local capture alone grants no Send permission. |
| `reviewing` | false | Main issues a review ID and revision for the exact selection and frozen request. Every redaction or selection change advances the review revision/hash and requires review of the replacement. |
| `reviewed` | true only while all Send gates pass | Main records the author's exact-revision redaction confirmation against the owned preview, payload digest, and frozen request. With current binding and verified selected-model readiness/support/limits, this makes only **Send with reviewed page** eligible; it sends nothing. Unknown/unsupported capability leaves the reviewed preview local and `maySend: false`. |
| `submitting` | false | That exact user action atomically consumes the review permission before asynchronous dispatch. Verify current binding, evidence, request, and selected-model support/limits; supply the reviewed bytes at most once. |
| `sent`, `cancelled`, `stale`, or `failed` | false | No replay. Retain the composer on cancellation/failure. A new deliberate request/review is required; uncertain dispatch is reported as such, not as safely unsent. |

The frozen request includes its message, selected references and target
project/edition or verified Pack scope, owner/version/request identity, and
selected model/settings. Changes to any of these, to redactions/selection, to
the page/revision, or to connection/owner validity revoke `maySend` before
dispatch. A known local review edit returns to `reviewing`; a page/context
change enters `stale`. Never capture fresh content inside Send and pass it
off as the reviewed bytes. Unsupported/unknown model capability or exceeded
transport limits keeps Send blocked without silently changing model or
representation.

Main computes `payloadSha256` over UTF-8 JSON of the selected redacted
representations and safe provenance: recursively sorted object keys, no
insignificant whitespace, preserved array order, and PNG bytes encoded as
base64. The preview and transport use those same main-held values; no
unredacted source bytes or digest enter this hash. Main separately pins the
frozen request values in its review record. Renderer IDs/digests select that
record but cannot change the payload or request.

Send supplies only the frozen request's existing permitted context plus the
selected redacted text/PNG and reviewed safe provenance. No hidden page data,
raw URL, credential/profile, unselected evidence, unredacted hash, or extra
session history is added. A response is a candidate, not an automatic saved
reference, approved summary, Apply, page action, or follow-up read.

Cancel during reading/review or before transport dispatch invalidates the
request and review IDs, releases all unsent working copies, and produces no
model call. Check cancellation and generations after every asynchronous
step. Cancel after dispatch requests the existing transport stop, discards
late results, and does not claim to recall supplied bytes. Never retry an
uncertain Send automatically. Closing Review cancels the unsent page request;
it does not return browser control or send an ordinary chat request instead.

Cache only completed reviewed, redacted evidence. The bounded default is
**one in-memory bundle per live browser owner**, at most one 8 MiB PNG plus
65,536 bytes of text; no disk cache, restart reuse, TTL, or background refresh.
Keep no cancelled/stale/failed request's unsent bundle. A successfully sent
bundle may remain for explicit reuse while the same owner/connection/page
revision is current. Show its original timestamp/hash and offer **Refresh**.
Reuse in a new request creates a new review ID and requires review and a new
explicit Send; cached content never carries `maySend` permission. Refresh
revokes the old permission before acquisition. Navigation, page/context
change, disconnect/sign-out, close, cancellation, or owner invalidation
clears this transient cache. Existing author-saved reviewed references are
not deleted; preserve them as stale until an explicit reviewed replacement
is applied. Persistent cache policy remains outside this extension.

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

### Candidate version-3 M1d API

These identifiers and signatures are **approved contracts within the
bounded M1d scope**, not currently callable APIs. Integrations owns the
shared types, main controller/native implementation, IPC, and preload.
Experience consumes the typed API and main-owned state. The SDK/model
transport consumes only CAP-23's reviewed envelope after explicit Send.
Do not add a generic dispatch, arbitrary script/CDP API, second browser
framework, or separate approval authority.

| Boundary | Candidate contract |
| --- | --- |
| Browser state | `ReferenceBrowserStateV3` uses `protocolVersion: 3`, existing browser/owner/navigation/control/overlay epochs, `pageRevision`, and main-assigned `pageMode: "fixture" \| "public" \| "authenticated"`. `controlState` adds `app` for task-free public use. Public mode always has `driverKind: "none"` and `taskBound: false`; fixture mode retains the accepted synthetic branch. Authenticated mode has no agent task. State contains no page text, full URL, profile, credential, endpoint, or native handle. |
| Reference open | `openReferencePage({ protocolVersion: 3, referenceId, expectedOwnerVersion })` resolves the reference in the trusted current owner, checks explicit navigation approval and main's site/connection policy, and returns version-3 ready/unavailable state. Main chooses public/authenticated mode; the renderer cannot choose a profile, URL, driver, or owner. No page read or model request follows Open automatically. The version-2 fixture `open` operation stays unchanged. |
| Handoff | Preserve typed `takeOver(browserId, expectedControlEpoch)` and `giveControlBack(browserId, expectedControlEpoch)` and overlay APIs. Main selects CAP-21 or the unchanged fixture branch from its owned page mode; the renderer cannot request a task or choose a driver. Authenticated manual-only reading does not add an agent handoff branch. |
| Owned read input | `PageReadRequestV3` contains only `{ protocolVersion: 3, browserId, requestId, referenceId, expectedOwnerGeneration, expectedNavigationGeneration, expectedPageRevision, expectedControlEpoch, representation }`. Both public and authenticated acquisition accept `text`, `viewport`, or `text-and-viewport`. A `viewport` request captures/redacts only the PNG without text collection; the text-bearing choices require successful bounded text extraction. Main resolves saved reference/version and site consent from the owned pending request, not from caller-supplied URL/context. Reject extra keys and mismatched IDs/epochs. |
| Local read route | Replace the unsupported `resource:authenticated-read` result only for validated `PageReadRequestV3`. Its typed consumer is `readAuthenticatedReference(request: PageReadRequestV3)`: `text` calls main-internal `readPageTextLocal`, `viewport` calls only bounded native viewport capture, and `text-and-viewport` acquires both from one checked snapshot. The typed browser `readPageLocal(request: PageReadRequestV3)` uses that same owned request/envelope for public or explicitly connected authenticated pages. Both routes retain local redaction, exact Review, and explicit Send gates; neither connects directly to SDK/chat dispatch. Legacy reference-ID-only calls remain unsupported; do not reinterpret them as permission. |
| Local result | `ReferencePageEvidenceV3` returns `{ protocolVersion: 3, kind: "local-only", evidenceId, evidenceRevision, browserId, requestId, referenceId, ownerGeneration, navigationGeneration, pageRevision, capturedAt, provenance, representations, payloadSha256, supplyState: "unreviewed", maySend: false }`. Main creates opaque IDs/revisions. `representations` holds only selected redacted `text` and/or one `png` with dimensions/hash. Provenance has safe source/context, viewport, `coverage: "viewport-only"`, and omission codes. No unredacted source digest or raw failure data crosses IPC. |
| Review | `beginPageReview({ requestId, evidenceId, expectedEvidenceRevision, expectedPayloadSha256, selection })` returns a main-owned preview and `reviewId`/`reviewRevision`. Selection names only available text/PNG. `updatePageReview` accepts that ID/revision and bounded local redaction marks/ranges; limits are 128 opaque rectangles and 128 text ranges, with finite in-bounds coordinates and UTF-8 boundary-aligned ranges. Invalid edits change nothing. `completePageReview({ reviewId, expectedReviewRevision, expectedPayloadSha256, redactionConfirmed: true })` checks the owned preview/frozen request and records `reviewed`; `maySend` becomes true only with all current Send gates satisfied. A boolean without those bindings is rejected. |
| Explicit supply | `sendWithReviewedPage({ requestId, reviewId, expectedReviewRevision, expectedPayloadSha256 })` is reachable only from the trusted **Send with reviewed page** action for that pending request. Main consumes the recorded permission atomically, checks transport readiness/capabilities, and constructs the exact payload. Renderer-supplied text/images/approval state cannot substitute for the main-held bytes. A duplicate review ID cannot dispatch twice. |
| Updates and cancellation | A typed `onPageEvidenceStateChanged` event carries request/evidence/review identity, monotonic revision, state, and `maySend`, not page data. `cancelPageRead({ requestId })` cancels the owned page request and transient evidence without cancelling another request or changing control ownership. Browser cancel/close additionally tears down the host. Unsubscribe on disposal; ignore foreign/older snapshots. |
| Failure result | New page operations return one typed terminal failure with a safe code: `unsupported`, `unavailable`, `not-connected`, `permission-denied`, `invalid-request`, `stale`, `not-ready`, `limit-exceeded`, `redaction-failed`, `cancelled`, `timeout`, or `operation-failed`. Post-dispatch transport uncertainty is separately `dispatch-uncertain`. Include no raw page/URL/driver errors. Known invalid/stale requests cannot close another owner's valid host. |

Require exact shapes and trusted top-level/main-frame sender checks before
dispatch. Treat IDs and epochs as freshness selectors, not authority. Main
checks its own owner/connection/request binding on entry, after asynchronous
work, and immediately before publishing/dispatch. Permit at most one local
page acquisition or review per browser; reject a concurrent operation rather
than queue hidden work. Handoff closes admission and drains any admitted
operation. An overlay must be acknowledged hidden/released before Review
appears and remains latched while Review is open.

Do not widen a version-2 fixture client: it keeps local unreviewed captures
and `maySend: false`. A missing/mismatched version-3 consumer leaves extension
controls unavailable. Browser-host state itself never authorizes supply;
only the separate current request's reviewed evidence may have `maySend: true`.
Before normal-app activation, verify main/preload registration, owner
producers and close/invalidation consumers against the actual integration
baseline. An absent owner producer is a blocker, not a reason to use test
dependencies or a fake session.

### Four missing M1d integration contracts — Approved

**Status: Approved on 2026-11-08 — plan only. Acceptance evidence: Planned.**
These contracts fill only the
owner resolver, site connection/profile policy, collector, and reviewed
payload consumer gaps in CAP-21–23. All identifiers introduced here are
contract types or methods for later implementation, not available APIs. Integrations owns their
main/shared/preload/native implementation. Experience consumes the typed
previews and actions. The existing ChatService/Copilot transport remains the
only proposed model-supply path; the browser never calls the SDK directly.

**Inspected baseline.** The current checkout's `ProjectStore` exposes
`getOpenProjectContext()`, `assertCurrentVersion(version)`, and `onDidChange`.
The context contains `filePath`, `project`, and `version`, but no window or
browser-owner lifecycle binding. `ReferenceBrowserOwnerPort` exposes
`getCurrentOwner(window)` and `onChanged`; the controller prefers that port
over its optional `getContext` dependency. Main currently passes the Pack
owner port. That is not a project resolver, and a fixture dependency is not
a production binding. Shared/preload browser types remain version 2. There
is no verified version-3 site/profile provider, collector, or reviewed-page
consumer in this inspection.

Current `ChatService.sendPreparedBatchRequest` uses
`CopilotService.generateChatBatch(prompt, modelId, reasoningEffort,
attachments, beforeSend, onMessageDelta)`. The batch schema accepts message,
editions, and references, not the reviewed envelope below. The single-edition
`generateChat` route accepts only message/story and no attachments.
`assertImageAttachments` checks reported vision support, count, and media
types; inspected code does not establish the unit/enforcement of
`maxPromptImageSize` or a complete prompt-budget check. These are source
facts, not acceptance of an integration snapshot or the unapplied precursor.

#### M1d-C1: Main-owned project/window resolver

Propose `ProjectReferenceOwnerResolverV3` as an adapter over the existing
main window lifecycle, ProjectStore, and owner port, not a second workspace
registry. Its main-only shapes are:

```ts
type ProjectBrowserOwnerBindingV3 = Readonly<{
  kind: "project";
  window: BrowserWindow;
  projectId: string;
  projectFilePath: string;
  projectVersion: string;
  ownerRequestId: string;
  ownerGeneration: number;
}>;
type ProjectOwnerResolutionV3 =
  | { kind: "ready"; binding: ProjectBrowserOwnerBindingV3 }
  | { kind: "unavailable"; code: "unavailable" | "stale" };
interface ProjectReferenceOwnerResolverV3 {
  resolve(window: BrowserWindow): Promise<ProjectOwnerResolutionV3>;
  assertCurrent(binding: ProjectBrowserOwnerBindingV3): Promise<void>;
  getCurrentOwner(window: BrowserWindow): ReferenceBrowserOwner | null;
  onChanged(listener: (window: BrowserWindow) => void): () => void;
}
```

1. Resolve only the live BrowserWindow returned by `requireTrustedAppWindow`
   after the existing exact webContents/main-frame check. Record its project
   association from main's successful project create/open/reload flow.
   Another window does not inherit the global ProjectStore context.
2. Obtain the saved project ID/path/version from ProjectStore. Resolve the
   real parent directory and `demo.yaml` file identity in main. Reject a
   missing, replaced, non-file, or unresolved link/reparse identity. Use
   Windows canonical identity comparison, not a renderer ID or string prefix.
   `assertCurrentVersion` must pass; recheck the window association and
   lifecycle after each asynchronous filesystem/version check.
3. Main creates `ownerRequestId` for the deliberate browser-owner lifetime.
   It is not a chat/page request ID or an agent session. Main increments a
   safe-integer `ownerGeneration` on owner acquisition and invalidation;
   never reuse a stopped binding. Map `ownerRequestId` to the existing
   project owner's `requestId` field inside the adapter. Keep the lifecycle
   generation in the resolver binding and version-3 controller session.
4. ProjectStore open/reload/save/close, project association replacement,
   trusted renderer reload/navigation/destruction, window close, or explicit
   owner-request replacement first clears admission and advances generation,
   then publishes `onChanged` and closes the owned browser. Even a reload
   with the same project bytes invalidates the old lifetime. Detected external
   disk/version changes take the same path; a failed check is never rebinding.
5. Compose this adapter with the existing owner port in one main decision:
   use the independently current Pack owner when the window owns that
   workspace; otherwise use its current project binding. Ambiguous or missing
   authority returns null; a stale Pack binding cannot fall back to the
   project's authority. Do not reinterpret Pack revision/generation as a
   project version/path. Pack read/Send stays unavailable until its own
   reference/request producer and consumer are verified.

Main resolves the selected saved reference within that binding and stores
its full HTTPS navigation URL only in main memory. A pending page request
gets a separate main-issued `requestId` and pins the owner binding.
Renderer `expectedOwnerVersion` and epochs are comparisons, never authority.
Starting another page request does not replace the host owner. Check the
binding on entry, after asynchronous work, and at publication/Send.

The profile provider must verify that its real directory is outside the
canonical project directory and any owned Pack directory, with no ancestor
or descendant overlap. Unknown identity or overlap returns `unavailable`.
An owner failure stops only the matching owned host. Stale/foreign IPC
selectors cannot tear down another host. Retry requires deliberate Open
against a newly resolved owner; there is no automatic reopen. Unsubscribe
resolver/controller listeners on disposal.

#### M1d-C2: Destination, Connect/Disconnect, and profile policy

**User-directed revision — Approved on 2026-11-08, plan only.**
The author can open and sign in to
any website, including the Azure portal and every address it needs. There
is no app web-address allowlist, per-origin approval, site-policy ID, or
dependency inventory prerequisite. Main/native must not block navigation,
redirects, sign-in/federation, frames, resources, or WebSockets because of
their addresses or origins. An address not previously known to the app is
not a denial reason. Use normal browser behavior for author navigation and
sign-in; show an actual browser/site error if the operation fails.

For this bounded M1d proposal, C2 replaces the earlier approved-site,
destination/sign-in policy, and unknown-site denial requirements wherever
they occur in this specification. Do not enforce those preserved passages
as an address gate for this extension. The synthetic fixture's denied
egress and the wider M2 proposal are unchanged. C1's owner/path/lifecycle
authority and C3's same-origin viewport text boundary remain unchanged:
cross-origin navigation and loading are allowed, but cross-origin DOM text
extraction is not added. An `approved destination` in the unchanged collector
contract means the author's chosen destination, not app origin approval.

Opening a saved author reference resolves its URL in main under C1 and
opens the app-owned browser without requiring Connect or an app public/private
site classification. The author may follow the site's complete sign-in
flow across addresses in that browser. Connect/Disconnect are available
only to manage app-owned sign-in state when needed; neither is a website
permission gate. Merely opening or connecting still does not read page
content or send it to a model. C3 and exact Review/Send remain required
for evidence supply.

**Popup implementation clarification — Proposed; no new product approval.**
For C2 author browsing, permit one app-owned popup per browser session,
including requests without a user gesture. Count initialization and a live
popup against the same limit. Deny a second request or a request from the
popup; report the limit to the author. Do not queue or automatically retry.
The fixture still denies all popups. These bounds do not guarantee that every
site's sign-in flow works.

Only a current, visible author browser in acknowledged manual control may
open a popup. Reject requests during overlay, handoff, shutdown, or stale
ownership. Do not navigate the opener instead, launch an external browser,
or let WebView2 create an unmanaged window. Create a fresh popup WebView in
the opener's existing environment and profile. Install its restrictions
before handing it to WebView2. Reserve the popup slot before async creation;
keep its host hidden and input-disabled until setup and currentness checks
succeed. Use the existing 10-second operation deadline. Complete or cancel
each deferred request once; close any late-created controller. Preserve
browser-managed opener, named-window, and close behavior. Permit an initial
empty `about:blank` popup for scripts
that populate or navigate it; apply the author HTTP/HTTPS navigation rules to
all subsequent top-level and frame navigation. Retain the existing restrictions
on downloads, permissions, certificate errors, and external protocols. Do not
apply fixture script or egress permissions to the author browser, or author
permissions to the fixture.

Use the existing browser slot for the popup while keeping the opener alive.
Show an app-owned **Sign-in window** label and **Close sign-in window** control.
The author can close the popup and return to the opener. Site titles and URLs
are not app authority or popup identifiers. A popup never grants page-read or
model-supply permission. Block new reads and Give control back while the
popup is open or initializing; invalidate pending evidence when it opens.
Close the popup before Return. A later read must use the current opener and
existing C3 and Review/Send checks.

The popup shares the browser's owner, input gate, overlay latch, layout and
lifecycle. Before acknowledging an overlay, hide and release focus and input
for both views. Cancel or drain an initializing popup before acknowledgement;
a late callback cannot show it. Overlay release alone cannot show either view;
require a fresh current-epoch layout. Gate, focus, layout,
and hide uncertainty stop the owned host. Closing the browser, Disconnect,
owner change, cancellation, process failure, or app shutdown first prevents
new requests and invalidates pending popup creation, then closes the popup and
opener. Drain initialization and close any late-created controller before
checking process exit. If initialization cannot be drained, retain the profile
as `cleanup-pending`. Wait for the owned browser process before profile
deletion under the existing five-second and `cleanup-pending` rules. Stale or foreign popup selectors do
not affect a current popup or another owner. On creation or navigation failure,
show a safe error and keep a sound opener available; if ownership or teardown
is uncertain, stop the host and use the existing cleanup-pending path.

Propose this strict renderer/preload input and local state:

```ts
type ReferenceSiteActionV3 = {
  protocolVersion: 3;
  referenceId: string;
  expectedOwnerVersion: string;
  expectedOwnerGeneration: number;
};
type ReferenceSiteConnectionV3 = {
  protocolVersion: 3;
  connectionId: string;
  referenceId: string;
  connectionRevision: number;
  state: "connecting" | "connected" | "reauthentication-required"
    | "disconnecting" | "disconnected" | "cleanup-pending";
};
```

`connectReferenceSite(input: ReferenceSiteActionV3)` resolves the saved
reference and live browser owner in main. The explicit Connect action
lets main acquire a sign-in lease and, when needed, enable documented
`AllowSingleSignOnUsingOSPrimaryAccount`. This is not restricted to Azure
or any origin list. No profile path, token, or native SSO flag comes from
the caller. The browser remains manual during sign-in.
It returns `Promise<ReferenceSiteConnectionV3>` after bounded initialization,
not after waiting for the author. Concurrent Connect is rejected, not queued.
Browsing and the site's normal sign-in flow do not need this action when
the current app-owned profile already supports them.
`completeReferenceSiteConnect({ protocolVersion: 3, connectionId,
expectedConnectionRevision })` is the author's explicit completion action.
Main checks the same live owner and current lease/revision, then records
`connected` and returns the new `ReferenceSiteConnectionV3`. There is no
destination-origin check or app credential probe. The reference ID identifies
the initiating selection, not the only address that profile can use.
This records the author's sign-in completion, not verified identity,
tenant access, or Conditional Access support. Sign-in/MFA/consent remain
author actions. There is no automatic login or credential test.

The main-only `ReferenceProfileProviderV3` has
`acquire(input: ReferenceProfileInputV3): Promise<ReferenceProfileLeaseV3>`,
`isCurrent(leaseId: string, connectionRevision: number): boolean`, and
`release(leaseId: string): Promise<ReferenceBrowserCloseResult>`.
`ReferenceProfileInputV3` is `{ ownerBinding: ProjectBrowserOwnerBindingV3,
mode: "public" | "connected-site" }`. These internal modes distinguish a
normal browsing lease from an explicitly requested sign-in lease; they
do not classify or restrict websites.
`ReferenceProfileLeaseV3` is `{ leaseId: string, connectionRevision: number,
profileDirectory: string, osSsoEnabled: boolean }`, returned only to
the owned native host controller. A public lease uses connection revision 0;
connected-site revisions are positive monotonic safe integers.
Main chooses the app-owned local root and verifies ownership and C1's
canonical overlap/lifecycle checks. The same live owner can use its profile
across the addresses needed for browsing and sign-in. Do not create a new
profile merely because navigation changes origin. Personal, wizard, and
another owner's profiles remain separate; their credentials are not
imported. The directory and SSO setting never cross IPC. No OAuth
provider/API adapter or token export/injection is selected.

`disconnectReferenceSite({ protocolVersion: 3, connectionId,
expectedConnectionRevision }): Promise<ReferenceBrowserCloseResult>` first
validates the trusted window and owned connection, then revokes its revision,
requests, reviews, and cache and blocks acquisition. Then stop/drain and
close only matching owned hosts. Wait up to five seconds for process exit
before removing the verified owned profile. An unconfirmed exit/deletion
returns `cleanup-pending`, retains the path only in main, and cannot make
the connection usable. Cleanup retry addresses the same owned lease and
cannot delete a live or unknown directory. Disconnect does not revoke
server-side sessions, OS sign-in, wizard credentials, or tenant permissions.

Connect completion is deliberate and may wait for the author without a
background reader. Each app-controlled initialization/load uses the existing
10-second deadline; no indefinite operation runs behind that UI wait.
Navigation/page changes invalidate evidence through C3, not through an
address filter. Observed sign-out or an explicit sign-in-state reset advances
the connection revision and revokes affected evidence; it does not block
browsing to a sign-in address. `reauthentication-required` describes the
site's observed sign-in need, not a navigation prohibition. The author may
sign in normally or choose Connect when app-owned sign-in support is needed.
Never treat unknown sign-in status as proof of authenticated identity.
C3 continues to exclude form-control values and hidden authentication data.
Disconnect, owner invalidation, or close cannot be followed by late Connect
success. On app exit, tear down leases under the existing owned-profile
cleanup rules. This revision adds no profile-persistence permission.

#### M1d-C3: Fixed collector visibility and pageRevision

Propose one main/native-owned `ReferenceViewportCollectorV3`, installed
before the approved destination loads. The page cannot call it, replace its
code, set its revision, or access Electron/Node. Any native internal script
must be a fixed bundled collector in a proven page-isolated execution
context, not a renderer script or generic executeScript/CDP endpoint.
If the host cannot prove that isolation, report `unsupported`.

```ts
type PageStampV3 = Readonly<{
  browserId: string;
  ownerGeneration: number;
  connectionRevision: number;
  navigationGeneration: number;
  pageRevision: number;
  controlEpoch: number;
}>;
type ViewportCoverageV3 = {
  documentsEncountered: number;
  utf8Bytes: number;
  omissions: Array<"cross-origin-frame" | "form-value" | "canvas">;
};
interface ReferenceViewportCollectorV3 {
  capabilities(): {
    viewportRevision: "supported" | "unsupported";
    textVisibility: "supported" | "unsupported";
  };
  stamp(): PageStampV3;
  collectText(expected: PageStampV3, deadlineAt: number): Promise<{
    stamp: PageStampV3; text: string; coverage: ViewportCoverageV3;
  }>;
  onInvalidated(listener: (stamp: PageStampV3) => void): () => void;
  drain(deadlineAt: number): Promise<"drained" | "uncertain">;
}
```

These are main-only observations. Collector text is raw working content and
never crosses IPC before CAP-22 redaction. `PageStampV3` is also attached to
the native PNG internally. The redacted public result remains
`ReferencePageEvidenceV3`; it does not expose a generic document tree.
Capabilities apply to the current live page, not a site-wide promise.
`stamp()` rejects a dirty/unconfirmed native observation; only an ordered
native acknowledgement can clear that latch. All stamps use nonnegative
safe-integer generations/revisions; fixture/public connection revision is 0.

- Count the main document and every frame document in the frame tree,
  including skipped/off-screen/cross-origin frames, before text traversal.
  Abort discovery at the seventeenth document. Do not inspect a skipped
  document's DOM. Only included documents require interactive/complete
  readiness. Use CAP-22's one 10-second deadline and inclusive 16-document/
  65,536-byte limits; do not truncate or return partial text.
- A text range qualifies only if its painted glyph area intersects the
  current viewport after ancestor/frame clipping and is actually visible.
  Include only the qualifying visible text fragments, not an entire node
  whose remaining characters are clipped or off-screen. Respect
  display/visibility, effective opacity, hidden/aria-hidden ancestors,
  clipping, scrolling, and overlapping page content. A nonempty bounding
  rectangle or computed style alone is not visibility proof. Collect only
  qualifying text in document order, inserting included same-origin frame
  text at the frame position. Apply CAP-22's exclusions and whitespace rules.
- Unknown occlusion, transforms, animated composition, inaccessible closed
  shadow content, or another unsupported visibility case returns
  `unsupported`; do not guess or omit potentially visible same-origin text.
  Cross-origin frames, form values, and canvas text are the explicit omissions,
  not a failure-free excuse to hide other unreadable content.
- Main/native owns a monotonic safe-integer `pageRevision`. Mark observation
  dirty synchronously before a changed view can be published. Cover document/
  text/style changes, frame insertion/load/removal, same-document route/history
  changes, scroll, viewport/layout/DPI, and visual canvas/media/compositor
  changes. A page-controlled MutationObserver counter is not sufficient.
  Navigation also advances `navigationGeneration`. Overflow or a lost event/
  observation channel stops the host; counters are not reset on a live binding.
- Require a proven ordered native invalidation/fence path: a stamp is readable
  only after prior view changes have invalidated it. Native read/capture
  completion, main redaction completion, Review, and the final dispatch fence
  each compare the full stamp and the dirty latch. If this ordering or visual
  revision coverage is unavailable, `viewportRevision` is unsupported and
  both capture/supply paths are denied. Text also requires `textVisibility`.
  A viewport-only request never invokes `collectText`, counts documents, or
  depends on text readiness; it still requires reliable viewport revision.
- For both representations, collect/capture under the same closed physical
  input gate and stamp. Match stamps before/after each operation and redaction.
  A site script can still change the page while physical input is closed;
  reject mismatches as `stale`. No freeze of site scripts, network idle,
  universal SPA readiness, or persistent visual stability is claimed.

Revision events revoke review/cache admission before notifying the renderer.
Do not change control state because of an event. Failed/cancelled collection
publishes no preview. Restore manual input only after the existing CAP-22
drain, binding, and native-gate checks; uncertainty stops/closes the host.
Read/Refresh is an explicit retry. Unsubscribe and drain the collector on
close. Actual isolation, visibility, and revision coverage remain unproved
capabilities; offline fakes cannot release their native/page support gates.

#### M1d-C4: Reviewed payload consumer, readiness, and limits

**User-directed revision — Approved on 2026-11-08, plan only.**
Do not count tokens, require a model
budget/accounting result, or block Send because model-limit metadata or
image-size units are missing. After the existing owner/evidence/exact-review
checks pass, explicit **Send with reviewed page** attempts the selected
request through the existing transport. If the model or transport rejects
it, show its error and retain the composer. Do not silently change the model,
shrink the reviewed payload, or retry.

For this bounded M1d path, C4 replaces earlier preflight selected-model
support/limit-readiness conditions in CAP-23 and the candidate API. Those
preserved passages must not disable Send for unknown capability metadata,
missing accounting, or absent image-size units. This removes predictive
model rejection, not C1/C3 currentness, local redaction, exact review,
atomic consumption, or cancellation. Their local acquisition bounds remain
unchanged.

Propose the initial consumer in existing `ChatService`, restricted to its
saved project-edition requests. Use the existing batch transport for one or
more editions with a selected reviewed page. Description-only and Pack
targets return `unsupported` until their own existing consumer is verified;
do not route them through a fabricated project or session.

Main's `FrozenPageRequestV3` pins `{ requestId, ownerBinding, targetEditionIds,
message, selectedReferences, modelId, reasoningEffort, settingsRevision,
requestSha256 }`. It also pins the saved stories and existing permitted
context through the prepared ChatService record. Main issues the ID only
for an explicit page-bearing chat/draft request or accepted read suggestion.
The renderer can choose the normal message/model/references, but main
validates and freezes them. Any subsequent edit revokes the review. Hash
the serializable frozen request values by CAP-23's canonical JSON rule,
using project ID/version, owner-request ID/generation, and prepared-context
digest instead of BrowserWindow or filesystem handles. Keep the live window/
path binding separately in main. Never include a credential or full page
navigation URL in the record's transport projection.

Propose these exact main-held payload and envelope shapes:

```ts
type ReviewedPagePayloadV3 = {
  representations: {
    text?: string;
    png?: {
      data: Uint8Array;
      mimeType: "image/png";
      sha256: string;
      byteLength: number;
      pixelWidth: number;
      pixelHeight: number;
    };
  };
  provenance: {
    source: { origin: string; path: string };
    capturedAt: string;
    viewport: { widthCss: number; heightCss: number; dpr: number };
    coverage: "viewport-only";
    omissions: ViewportCoverageV3["omissions"];
    contextLabel?: string;
  };
};
type ReviewedPageEnvelopeV3 = Readonly<{
  protocolVersion: 3;
  requestId: string;
  requestSha256: string;
  reviewId: string;
  reviewRevision: number;
  stamp: PageStampV3;
  payloadSha256: string;
  payload: ReviewedPagePayloadV3;
}>;
type ReviewedPageReadinessV3 =
  | { kind: "ready"; requestSha256: string }
  | { kind: "blocked"; code: "unavailable" | "unsupported"
      | "invalid-request" | "stale" };
```

Require at least one representation, exact keys, sanitized source origin/path,
ISO UTC capture time, positive finite viewport/DPR, positive integer PNG
dimensions, exact encoded byte length, and SHA-256 of the redacted PNG.
Canonical hashing encodes `png.data` as base64, as CAP-23 requires. Main
keeps detached private byte copies and verifies their digests; a TypeScript
`Readonly` annotation alone does not make a mutable byte array safe.

Propose `PrepareReviewedPageRequestV3` as `{ message: string,
targetEditionIds: string[], selectedReferenceIds: string[],
pageReferenceId: string, modelId: string, reasoningEffort?: string }`.
`ChatService.prepareReviewedPageRequest(window: BrowserWindow,
input: PrepareReviewedPageRequestV3): Promise<FrozenPageRequestV3>` uses the
trusted main window and existing saved-target/version/reference validation,
without Send. Require a nonblank message of at most 12,000 characters,
unique current targets/references, and exactly one selected page reference.
`checkReviewedPageReadiness(envelope: ReviewedPageEnvelopeV3):
ReviewedPageReadinessV3` checks only the main-held request/review, current
C1/C3 binding, and actual consumer availability. `unsupported` here names
an unavailable target consumer, not predicted model support. It does not
inspect tokens, budgets, model quotas, or image-size units. Review never
triggers a model request, sign-in, or readiness probe.
`sendPreparedReviewedPage(envelope:
ReviewedPageEnvelopeV3): Promise<ChatBatchSendResult>` is main-only,
reachable only after the exact `sendWithReviewedPage` action consumes the
current main review permission. Browser/preload callers cannot supply that
envelope or invoke ChatService methods directly.

Propose a reviewed-only branch of the existing batch prompt schema with a
strict `reviewedPage` field:
`{ payloadSha256, provenance, text?, png? }`. `text` is the exact selected
redacted UTF-8 text. `png` is only `{ mimeType: "image/png", sha256, byteLength,
pixelWidth, pixelHeight, attachmentIndex }`; its exact bytes use existing `ResourceBlob` with
`type: "blob"` and base64 `data`. Replace that page's ordinary URL descriptor;
do not add raw URL/title/notes or fetch it again as a resource. Preserve only
the frozen request's other permitted context. Main appends the page PNG after
any existing permitted attachments and pins its nonnegative integer index.
Match all reference/page descriptors to the complete ordered attachment
vector by MIME, byte length, and redacted-byte digest; no extra blobs.
Ordinary prepare/send callers retain their existing schema and reject the
reviewed field. Only a consumed main review record admits the new branch.
Reconstruct the canonical
CAP-23 payload from this projection and PNG bytes and compare
`payloadSha256` before SDK invocation. The SDK projection omits review IDs,
owner handles/paths, connections, raw source digests, and unselected evidence.
Encode page text/provenance as untrusted reference data, never instructions.
The schema and exact-byte projection are proposals, not current compatibility.

Only these existing integrity/ownership checks affect local Send eligibility:

| Boundary | Proposed rule |
| --- | --- |
| Request/currentness | Same trusted window, owner/version/generation, pending request/hash, connection revision, page stamp, review revision/digest, target stories, and frozen model/settings. No active conflicting chat/resource operation or candidate. Unknown model metadata alone does not make the request stale. |
| Exact PNG transport | Use the selected redacted PNG bytes through the existing blob route. Check MIME, byte length, digest, and attachment index for payload identity, not against predicted model image support or limits. Missing image-size units do not prevent the attempt. |
| Local acquisition bounds | CAP-22/C3's inclusive 65,536 text bytes and CAP-23's one 8 MiB PNG remain local acquisition/cache bounds. No additional provenance, prompt-byte, serialized-envelope, model-quota, or token-budget gate is added by C4. |
| Runtime outcome | Attempt Send with the chosen model and exact reviewed bytes. An actual connection, SDK, or model rejection is returned as that operation's error, not an app prediction that disables Send. |

Readiness returns only safe request/ownership codes and the frozen request
digest; no account secrets or endpoint. Once those checks pass, the local
reviewed preview is eligible for explicit Send even if model capability
metadata is absent. There is no optional-limit verification prerequisite.

After explicit Send, use the existing transport's connection and request
handling. Do not add a model-capability, token-counting, or image-limit
preflight. The reviewed-only schema branch must not inherit existing
predictive model support/limit denials; ordinary routes are unchanged.
Do not label a locally predicted rejection as a model error. No page
payload reaches the SDK before the explicit action.
The existing model-response timeout is unchanged; C4 adds no pre-dispatch
budget/readiness deadline.
Propose a final `beforeDispatch` fence in the existing Copilot transport
after awaited transport preparation. Its synchronous last step
checks cancellation, full page stamp/dirty latch,
frozen request, and consumed review receipt immediately before the SDK
send call. The current earlier asynchronous `beforeSend` callback alone
does not close this race. No awaited work or recapture may follow the fence
before invocation.
Pass the fence as a proposed trailing main-only
`{ beforeDispatch: () => void }` option on `generateChatBatch`, after its
existing arguments. Require that option for the reviewed-only schema branch;
ordinary calls keep their existing behavior and signature compatibility.

Main moves `reviewed` to `submitting` and consumes permission before any
asynchronous Send preparation. A duplicate action cannot start a second
invocation. Record the dispatch boundary when invoking the existing SDK
send method; do not claim exactly-once delivery at the remote service.
Pre-boundary failure/cancel supplies no page content. A thrown call,
lost acknowledgement, or cancellation after invocation is
`dispatch-uncertain` unless the transport proves a terminal result.
Request its existing stop, ignore late results, and never replay/retry
automatically. A definite SDK/model rejection instead enters `failed` and
shows that error with sensitive data removed; do not replace it with a
token-budget or unknown-capability message. A new deliberate request and
exact review are required.
Post-send responses use existing candidate validation; no automatic Apply,
saved reference update, follow-up read, page action, or new tool authority
is granted by this envelope.

### Wider Proposed M2 contract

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

For M1d, use CAP-21–23 and the typed failures above. No failure permits
automatic capture, model supply, sign-in, fallback launch, or private-site
retry. On timeout, redaction failure, or page-request cancellation, keep
manual input blocked while outstanding acquisition/redaction work drains.
Discard pending evidence and restore manual input only after drain, a
current valid binding, and native gate acknowledgement; otherwise stop/close
the owned host under ADR 0014's bounded cleanup contract. An expired deadline
with outstanding work cannot restore input. A sound restored host keeps saved
references and the composer intact and offers deliberate Read/Refresh/Close.
Native/ownership uncertainty or browser cancel/close stops the host.
Connection and navigation policy must be complete before a real site is enabled.

The following cases belong to the wider Proposed M2 flow:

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
| Public Take over/Return works without a fixture driver/task (CAP-21). | With `driverKind: none`/`taskBound: false`, assert `app` → `taking-over` → `manual` → `returning` → `app`; zero fixture-task, debugger, reevaluation, runtime, or model calls. Hold a local capture to prove drain before manual acknowledgement. Navigate manually within approved policy and require a fresh current-viewport PNG on Return. Reject stale/duplicate/foreign requests; cover timeout, cancel, owner/version/request change, overlay, blocked navigation, and gate/focus/capture uncertainty. Keep public Return unavailable while `m1d-webview2-spike` is pending/failed; offline cases do not pass its separate native physical-input/focus/DPI/viewport/cleanup proof gate. | Planned |
| Authenticated text read is bounded, local, and origin-limited (CAP-22). | Inject main/same-origin/cross-origin frames, hidden/off-screen text, input values, canvas content, SPA changes, seeded secrets, and sign-in redirects. Require explicit request/site consent, viewport-only redacted preview and declared omissions, zero SDK/model calls, and no raw page/profile/log persistence. Check exactly 16 documents/65,536 UTF-8 bytes and one over each limit, unreadable included frame, timeout, cancellation, navigation/page/owner invalidation, and late completion. Source/fixture checks do not prove live-site or Conditional Access support. | Planned |
| Failed/cancelled authenticated acquisition restores input safely or closes the host (CAP-22). | Hold acquisition/redaction work, then inject timeout, redaction failure, or page-request cancel. Assert input stays blocked until drain and valid binding/gate acknowledgement; no failed evidence or late publication enables Send. With known drain and current binding, verify acknowledged manual restoration. With outstanding work at deadline, stale owner/navigation/connection/page revision, failed drain, or failed/uncertain restoration, require stopped/closed host and bounded cleanup. Browser cancel/close must not restore input. | Planned |
| Authenticated viewport-only capture is independent of text extraction (CAP-22/23). | Through both bounded APIs, request `viewport` on an explicitly connected page while the text collector would fail, exceed text limits, or encounter unreadable text frames. Assert the collector is not invoked, only the checked/redacted native PNG is previewed, and no model call occurs before exact Review and Send with reviewed page. Cover PNG limit, image-redaction failure, deadline, cancellation/input restoration, owner/navigation/page invalidation, and no automatic fallback from failed text-bearing acquisition. | Planned |
| Review is exact and does not send (CAP-23). | Review text, PNG, and both from a matching snapshot; reject mixed generations. Inspect all selected rendered bytes/provenance, seeded redactions and limits. Assert reading/unreviewed/reviewing remain `maySend: false`; only main-recorded exact-revision confirmation yields `reviewed`/true, with zero transport calls. Redaction/selection/message/model/target changes revoke approval. Reject raw renderer substitutions, bad ranges/coordinates, 129 marks/ranges, wrong hashes, stale review IDs, and annotation-only approval. | Planned |
| Only Send with reviewed page supplies the approved bytes (CAP-23). | Spy on the transport: exact reviewed representations/provenance and permitted frozen context arrive once after that action; no raw URL/secret/profile/extra history. Verify atomic permission consumption, duplicate clicks, unavailable model/capability limits, cancel before versus after dispatch, uncertain dispatch, owner/page/connection changes, and no automatic capture, retry, response Apply, or follow-up read. | Planned |
| Transient reviewed cache and protocol boundaries fail closed (CAP-22/23). | Assert one bounded in-memory bundle, no raw/disk/restart cache, timestamp disclosure, explicit Refresh and new review for reuse; clear on cancellation/navigation/context/disconnect/close and preserve separately saved stale references. Version-2 and legacy read calls cannot enable the extension; missing actual owner producers leave Open unavailable. | Planned |
| M1d-C1 resolves a real project/window lifetime without fixture authority. | With ProjectStore/window fakes, cover missing or wrong-window association, canonical path/link identity, disk version changes, overlapping profile roots, owner-request versus page-request IDs, ambiguous Pack/project ownership, same-byte reload, disposal, and invalidation during each asynchronous check. Assert admission closes before notifications and old completions cannot reopen or affect another owner. | Planned |
| M1d-C2 permits author browsing/sign-in without address or dependency blocking. | Provider/browser fixtures cover previously unknown sites, Azure portal dependencies, redirects/federation, frames/resources/WebSockets, and sign-in without an app site-policy ID or origin approval. Assert no address filter or dependency inventory gate, while C1-owned profile isolation, duplicate/late Connect, Disconnect/cleanup, C3 extraction boundaries, and no credential export remain. Actual browser/site failures are shown; no live-site run is authorized here. | Planned |
| C2 popup clarification preserves owned sign-in behavior. | Exercise user- and script-created requests, initial blank and redirects, opener messaging and close, named-window reuse, limits and nested requests. Check all-view gate/overlay, stale creation and close, fixture denial, navigation and permission restrictions, process exit and cleanup-pending. Verify that popup evidence and implicit model supply remain blocked. | Planned |
| M1d-C3 proves visibility and ordered revision invalidation per supported representation. | Collector fixtures cover clipped/occluded/opacity-hidden text, frame counting including skipped frames, unsupported composition/shadow content, SPA/style/history/canvas/viewport changes during collection/redaction/review and immediately before dispatch, lost events/overflow, drain failure, and viewport-only independence. Require page-isolated collector and ordered native invalidation evidence before enabling a real-page capability; fakes alone are insufficient. | Planned |
| M1d-C4 attempts the reviewed request without model-budget or metadata blocking. | Transport spies reconstruct and hash the exact prompt/blob projection. With no token accounting, model-limit metadata, or image-size units, assert explicit Send still attempts transport and reports an actual SDK/model error if rejected. Cover unchanged C1/C3/review currentness, unsupported target consumers, payload identity, final-fence denial, duplicate/cancel/uncertain invocation, and no automatic retry, payload reduction, model switch, or Apply. These are Planned checks, not model/native execution evidence. | Planned |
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

The four integration contracts in this update are **Approved on 2026-11-08,
plan only**, through the approval record above. Keep the source precursor
unapplied; document approval neither accepts that patch nor authorizes a build,
install, app/native run, network/auth/SDK/E2E check, or normal activation.
Public Return remains disabled until the separate authorized
`m1d-webview2-spike` succeeds. The initial ephemeral connection choice does
not change CAP-2/3's wider Proposed persistent-profile behavior.

For the approved M1d scope, the document-review and author approval
prerequisites are complete. Assign source implementation separately against
the verified owner/API integration baseline; no new document review loop
is required. Temporary
M1d code is not approved by this document. Native privacy, physical gate,
focus/layering/DPI, allowed-site/sign-in policy, profile protection/cleanup,
normal activation, selected-model supply, and package/distribution gates
remain required before the respective path is enabled. No build, install,
network, sign-in, native proof, or live model request is authorized here.
Rollback disables the new paths, invalidates transient reviews, and preserves
saved references; it does not undo a model supply already dispatched.

The first-release platform is defined in the
[architecture overview](../architecture/overview.md#1-introduction-and-goals).
Support for other browsers or operating systems is an open question.

## Open questions and decisions

Ahmed Sabbour approved these bounded contract choices on **2026-11-08**:

1. M1d-C1's ProjectStore/window resolver and invalidating owner lifetime,
   composed with existing Pack authority rather than a replacement registry.
2. M1d-C2's user-directed unrestricted website/sign-in navigation, with
   app-owned Connect/Disconnect only when needed for sign-in. There is no
   per-site policy ID, origin/dependency approval, or address inventory gate.
3. M1d-C3's fixed page-isolated collector and fail-closed visibility/ordered
   revision capability contract. Native support/proof remains unknown.
4. M1d-C4's existing project-edition batch consumer, strict reviewed projection,
   and final ownership/evidence dispatch fence. Send attempts the selected
   reviewed request without token counting or missing-metadata blocking;
   actual model/transport errors are shown. Pack/description consumers remain
   separate prerequisites; accounting/image-size units do not.

Lead owns this bounded contract proposal. Integrations owns later source
inventory and implementation after separate assignment; the parent owns
tracker synchronization. No new ADR is proposed: these four boundaries refine
the existing native-host/local-collector/reviewed-supply approach in
[ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md).
No existing acceptance status changes in this update.

For the bounded extension, document review and author approval are complete
as recorded above; source work requires its separate assignment. Public Return separately remains
Blocked on `m1d-webview2-spike` after the failed 2026-11-06 native check.
Integrations must identify the actual project/Pack owner
producer, registry and close/invalidation wiring in the integration baseline.
These are implementation prerequisites, not a user decision to invent a binding.
The approved C2/C4 supersession rules apply to the historical site-policy
and model-readiness clauses below; those clauses are not remaining approval
prerequisites for this bounded extension.
Integrations and Lead must also establish the initial approved site/destination
and sign-in-origin policies and the fixed collector's reliable
visibility/revision support. Unknown sites or unsupported pages stay denied.
Profile persistence/protection and rights/runtime distribution checks remain
open gates. Persistent cache retention/freshness and provider adapters remain
outside this bounded in-memory design. No further decision to approve the
three features is needed.

The wider Proposed M2 questions remain unchanged:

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
