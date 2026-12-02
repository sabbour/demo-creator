# Specification: Shared permissions with scoped grants

**Status:** Accepted.

This specification covers permission decisions for network and non-network
operations in Demo Creator. The author approved the behavior below and
requested implementation on 2026-11-09. Approval does not establish
release or deployment. Implementation and validation evidence is recorded below.
The evaluation approach is recorded in
[ADR 0016](../architecture/decisions/0016-local-portable-permission-policy.md).

**Status of the PERM-9 approval amendment:** Accepted on 2026-11-10.
Per-change acceptance by default, inline approval, and remembered permission
are not implemented. Their acceptance checks remain Planned. The current
implementation still follows the earlier grant-based baseline below until the
amendment is delivered.

**Tool permissions Allow all amendment:** Proposed on 2026-11-29.
**Acceptance:** Planned. Replaces a browser-only switch with one shared
**Tool permissions → Allow all** opt-in control and policy covering browser
access and other tool approvals. See
[ADR 0034](../architecture/decisions/0034-persistent-all-sites-pack-browser-access.md)
and [PERM-11](#perm-11--shared-tool-permissions-allow-all-proposed).

## Problem and goals

Existing restrictions are spread across use-case code. Pack preview denies
all network access, while the shared MXC runner accepts an explicit policy.
The app needs one understandable way to request, remember, inspect, and revoke
permissions while keeping technical validation separate from authorization.

Goals are portable policy evaluation, explicit permission scope, a Settings
view, and local audit records. Network access is not the only permission type.

## Non-goals

- Do not enable a connected Pack preview, real product calls, or an unfinished
  runtime merely because a permission exists.
- Do not replace authentication, backend access control, containment,
  cancellation, trusted IPC, or owner/revision checks.
- Do not let a grant override format, target, or current-revision checks.
- Do not replace the user's exact-content Send action with a remembered grant.
- Do not add a hosted policy service or organization administration.

## Intended behavior and requirements

- **PERM-1 — Shared evaluation:** Main evaluates app-declared capabilities and
  exact targets through one local portable policy. Unsupported capabilities,
  invalid input, and evaluation failures never grant access.
- **PERM-2 — Decision order:** Evaluate named technical facts separately from
  authorization, using the decision table below. A grant cannot make a failed
  technical check pass. A model, Pack, project document, or web page cannot
  create a grant or choose the trusted workspace identity. Do not add a generic
  `safetyPassed` flag, bypass, or unnamed "mandatory safety" gate.
- **PERM-3 — Author choice:** Valid required facts without a matching grant
  offer **Deny**, **Allow once**, **Allow for this session**,
  **Allow for this workspace**, and **Always allow**
  where applicable. Always allow means a persistent app-level grant for the
  displayed capability and target, not unrestricted access. Workspace scope is
  unavailable without a current trusted workspace. Dismissal means denial.
- **PERM-4 — Scope and lifetime:** Allow once covers only the pending operation.
  Session grants expire when the app session ends. Workspace grants match the
  canonical main-owned workspace identity.
  Persistent app grants apply across workspaces. Revocation affects the next
  dispatch; it cannot undo an operation that already started. Grants do not
  authorize a changed capability or target.
- **PERM-5 — Settings:** Add a **Permissions** category to existing Settings.
  State that the section shows this app's grants and that revocation saves
  automatically. Display capability, target, scope, and saved grants, with
  revoke controls and explicit loading, empty, and error states. Keep focus on
  **Refresh** after refresh. After revocation, focus the next grant or
  **Refresh** when no grants remain. Show the named technical checks and which
  operation boundaries use shared permission evaluation.
- **PERM-6 — Integration:** Apply the shared boundary to concrete network and
  non-network operations, not just a disconnected example. Preserve each
  operation's input validation, author intent, current-owner checks, and
  exact-content Send consent. Keep a source-backed coverage inventory in this
  specification as implementation evidence becomes available.
- **PERM-7 — Logging:** Record permission requests, decisions, grant creation,
  revocation, and operation outcomes in local app-owned storage. Use stable
  capability identifiers and sanitized target identifiers. Do not log prompts,
  file contents, credentials, URL query strings, or captured page content.
  A grant must not become effective before its required record is saved.
- **PERM-8 — Isolation:** Permission evaluation does not change a running
  sandbox. Pack preview remains offline under PACK-28. A future connected use
  case must build and verify its own explicit MXC policy before launch.
- **PERM-9 — Proposal mutation and Send:** A matching scoped grant authorizes
  an AI-generated proposal's mutation without a separate Apply click. Ask for
  approval only when valid required facts have no matching grant. Validate the
  proposal's format, exact target, and current revision before mutation; keep
  cancellation, replay protection, and atomic-save checks. Send remains a user
  action for the exact current payload. Remove the extra page-preview/redaction
  confirmation; keep preview and redaction tools available without requiring
  another confirmation before Send.

  **Accepted amendment — per-change acceptance and inline approval:** In
  normal mode the author explicitly accepts each complete proposed change set
  before Apply, even when a matching permission is remembered. The app shows
  the target and actual diff, then presents the approval inline in chat or an
  app-owned card, not in a modal alert or dialog. The inline surface offers
  **Remember** with the applicable PERM-3 scope choices. It can reuse a
  matching grant without asking for permission again, but the author must
  still accept each new change set. Acceptance and permission are separate:
  the Send gesture grants neither.

  Bind acceptance to the current owner, target, source revision, candidate
  content, and displayed diff. Recheck those bindings, technical facts, and
  permission before one atomic Apply. Discard, denial, dismissal, cancellation,
  a stale binding, or a failed required grant record must not apply the change.
  Remembering a permission does not approve later change sets or enable
  Autopilot. A batch is one complete change set, not one approval per field.

  Automatic Apply is only a future Proposed Autopilot behavior, after the
  author explicitly enables that mode and a separately specified runner
  exists. A matching grant and all technical checks remain required. Do not
  ship an automatic fallback or infer Autopilot from a remembered permission.
  Normal model Send still authorizes only its disclosed request, without an
  extra model-Send approval.

  **Accepted inline-surface migration:** Replace the app-owned approval
  prompts in the inventory below with inline controls in the relevant chat,
  card, or local workspace context. This is not a description of current UI.
  Use the same accessible approval pattern and show **Remember**
  with its scope when a matching remembered capability exists. For a one-time
  destructive or data-loss decision, show **Remember** as unavailable and
  explain why; do not invent a reusable permission or allow a remembered
  grant to replace the explicit decision for that operation.

  The inline host is app-owned. Bind each pending action to its owner, exact
  operation and target, and current relevant state. Main retains the existing
  validation and authorization boundary. Cancel, dismiss, close, owner change,
  stale state, and replay cannot run the operation. Do not force navigation
  into chat when the action belongs to a different workspace surface. Keep
  focus, keyboard, screen-reader status, and a clear way to cancel.

  | Current app-owned surface | Current behavior | Proposed inline behavior |
  | --- | --- | --- |
  | Shared permission prompt in `src/main/index.ts` for `network.fetch`, `external.open`, `clipboard.write`, and `project.apply` | Native modal with deny, once, session, workspace, and always choices | Present the exact capability, target, applicable scope choices, and **Remember** inline in the owning context. Keep project change acceptance separate from remembered permission. |
  | Project proposal Apply/Discard in `src/renderer/index.ts` | Already inline; Apply may open the shared native permission modal | Keep the inline diff and actions; replace any required permission modal with the inline permission pattern and require per-change acceptance in normal mode. |
  | Resource enrichment Send once in `src/main/index.ts` | Separate native Send once dialog | Show exact disclosed content and the existing explicit Send action inline. Do not add a second model-Send approval or let a remembered grant send. |
  | Project deletion in `src/renderer/index.ts` and `src/main/project-lifecycle-ipc.ts` | App confirmation of a destructive operation | Confirm this specific deletion inline; retain all current main-owned checks. A remembered grant cannot authorize a later deletion. |
  | Project migration and layout migration in `src/main/project-lifecycle-ipc.ts` and `src/renderer/index.ts` | App confirmation of a migration | Show the affected project and migration inline; require a fresh decision for the current operation and preserve the migration checks. |
  | Edition removal in `src/renderer/index.ts` | App confirmation of a destructive operation | Confirm the named edition removal inline for that operation; do not reuse the decision. |
  | Unsaved reload in `src/renderer/index.ts` | App confirmation before losing unsaved work | Show the pending loss inline and require a fresh reload decision. |
  | Failed-save close in `src/main/index.ts` | Native warning offers **Retry**, **Quit without saving**, or **Cancel** after a failed save | Offer those same choices inline. Retry attempts the save; quitting explicitly discards unsaved work for this close; Cancel keeps the app and work open. A remembered grant cannot authorize quitting without saving. |
  | Image markup discard in `src/renderer/image-markup.ts` | App confirmation before losing markup | Show the pending loss inline and require a fresh discard decision. |

  The operating system's microphone permission prompt is not app-owned and
  cannot be converted by the app. The exact current chat Send presentation
  was not confirmed by the inventory; do not claim that it already uses an
  inline surface. Preserve normal explicit Send and its disclosure without a
  second approval.
- **PERM-10 — Runtime facts:** Remove the manual `runtimeAcceptance` gate.
  Keep actual platform, Node.js stdio compatibility, SDK availability, request
  policy, probe, containment, process identity, and cleanup checks. Apply the
  probe rules below; a genuine failed runtime check blocks without a prompt.

  **Accepted Pack-preview exception:** [ADR 0017](../architecture/decisions/0017-isolated-pack-preview-helper.md#packaged-native-acceptance-gate)
  retains a production `runtimeAcceptance` block for the new
  generated-code Pack gallery. Packaged Windows acceptance passed 8 tests,
  focused preview checks passed 71, and the author approved the isolated Pack
  preview runtime on 2026-11-18. The exception is implemented for this Pack
  preview path only. It does not change PERM-10 for other uses or replace the
  required runtime checks.

<a id="perm-11--shared-tool-permissions-allow-all-proposed"></a>

- **PERM-11 — Shared Tool permissions → Allow all (Proposed):** Because browser
  access is a tool, one shared **Tool permissions** preference and in-chat
  control (**Default** vs **Allow all**) governs browser access and other tool
  approvals together instead of a separate browser-only switch.
  - **Default:** **Off** (**Default** / per-rule approvals). Existing scoped
    grants (`PERM-3`, `PERM-4`) and per-Pack site approvals (**Allow for this
    Pack** / **Do not allow**) remain the default. A missing preference on a
    new or existing profile is normal default-off behavior, not a storage error.
  - **Scope when Allow all is on:** Skips tool-approval prompts for valid
    requests wherever the shared tool permission policy applies—covering
    browser tool approvals and existing shared tool capabilities—and
    overrides prior per-Pack **Do not allow** site denials while enabled
    without deleting saved grants or per-Pack records. Explicit user browser
    sharing (**Share** / **Take over** / **Stop**) remains required where the
    workflow requires an author-shared browser, and **Interactive** mode still
    requires explicit inline acceptance of proposed Story changes (`PERM-9`)
    and separate Pack library acceptance.
  - **Opt-in, toggle, and persistence:** Control **Allow all** exclusively
    from the shared **Tool permissions** choice in the in-chat menu (separate
    from **Mode**: **Interactive / Plan / Autopilot**) and the discoverable
    local slash command in chat (`CHAT-43`, `CHAT-63`), not on the
    application Settings page. Keep **Settings → Permissions** (`PERM-5`) for
    reviewing and revoking saved individual grants. Both in-chat affordances
    read and update the same host-owned boolean preference in `userData`
    outside project, Pack, and MXC files, persist across sessions and app
    restarts until turned off, and show the active **Allow all** state
    visibly in chat. Enabling requires explicit author confirmation
    disclosing that **Allow all** runs tool approvals without prompting and
    lets browser tools access websites using the browser's signed-in sessions
    (Windows SSO and WebView2 cookies).
  - **Hard exclusions (never bypassed by Allow all):** **Allow all** never
    bypasses `PERM-2` technical checks, URL/redirect/frame/download security
    checks, credential-field blocks, offline MXC sandbox containment
    (`PERM-8`, `PERM-10`), manual browser sharing and takeover (**Share** /
    **Take over** / **Stop**), explicit user **Send** consent, one-time
    destructive confirmations (`PERM-9`), **rights declarations**,
    **publishing** (`ADR 0033`), **Interactive**-mode Story change acceptance
    (`PERM-9`), or **Mode**-governed Pack library acceptance (`Interactive`
    keeps acceptance manual; only `Autopilot` accepts and saves validated
    Packs automatically). Turning on **Allow all** never switches mode to
    **Autopilot**, and choosing **Autopilot** never turns on **Allow all**.
  - **Disable and fail-closed errors:** Keep turning **Allow all** off from
    the in-chat menu or slash command accessible at all times, including
    during an active request. Turning **Allow all** off applies immediately to
    subsequent tool dispatches, restores saved grants and per-Pack
    approval/denial records, and stops in-flight operations authorized only by
    **Allow all** before committing unapproved effects. If existing preference
    storage is corrupt, wrong-type, a symbolic link, or unsafe, fail closed to
    **off** and show the error in chat; if enabling fails to save, keep
    **off** in memory; if disabling fails to save, turn **off** immediately
    in memory and report the save error in chat. How Electron main evaluates
    the preference alongside `policy/permissions.rego` is an implementation
    choice as long as Main stays the sole authority and enforces technical
    checks before any allow.

## Contracts and boundaries

Main owns policy loading, trusted operation context, permission prompts,
grant persistence, and audit writes. Renderer IPC exposes only the Settings
snapshot and revocation of a main-issued grant ID. It does not accept a generic
renderer-provided allow decision, workspace identity, or policy document.

Use the existing app-owned Settings and trusted-window mechanisms. Store
permissions outside project and Pack files so imported content cannot carry
authority. Scope is independent from target: a persistent grant still matches
only the capability and exact target displayed at approval.

### Decision contract

The existing local Rego policy must distinguish these outcomes. Main supplies
named facts from the operation's validators and runtime checks, not from model
claims or user approval.

| Required technical facts | Matching scoped grant | Outcome |
| --- | --- | --- |
| Missing, invalid, stale, or failed | Either | Deny with the failed rule; do not prompt or dispatch. |
| Valid and current | No | Request approval with the existing scope choices. |
| Valid and current | Yes | Allow the evaluated operation without another approval prompt. |

Recheck facts that can change before dispatch or save. An allow decision does
not replace authentication, trusted IPC, URL and public-address validation,
pinned transport, payload limits, current-owner/revision checks, cancellation,
replay protection, or atomic saves. Exact-content Send consent is a separate
user action, not a grant or a technical fact that permission approval can supply.
Under the accepted PERM-9 amendment, policy allow also does not replace the
normal-mode per-change acceptance; the table remains the current baseline.

### Chief Director decision access (Proposed)

The [decision inbox](./chat-and-agent-ui.md#shared-decision-inbox) shows
the originating decision. It supplies no permission and cannot resolve a
generic allow action. For a browser request, Main checks the exact owner,
live request, window binding, origin, and revision. The source exposes and
applies its own actions, including any existing once or Pack-scoped choice.
A deny affects the originating request. An allow applies to the disclosed
scope and does not authorize another Pack, origin, or file edit.

An answered item is display history, not a grant. Do not restore or replay
live browser prompts or approved actions on restart. A separate Send still
requires exact-content consent. See [ADR 0036](../architecture/decisions/0036-chief-director-owner-routing.md)
and [ADR 0034](../architecture/decisions/0034-persistent-all-sites-pack-browser-access.md)
for the separate proposed unified Tool permissions policy.

### Probe rules

The MXC runner uses named, source-backed rules to classify warnings by the
affected capability and requested operation. It keeps these runtime checks
separate from grant decisions. A nonempty warning list is not itself a failed
check.

- A probe error, absent or unsupported containment tier, unsupported required
  capability, or required DACL augmentation blocks launch without a prompt.
- The MXC warning `failed to query identity-less loopback proxy support` means
  the probe did not establish that capability. Do not block a request that does
  not use it. Block a request that sets `runtimeConfig.networkProxy`,
  `egress.default: "deny"`, `ingress.default: "allow"`,
  `ingress.hostLoopback: "allow"`, and no
  `processContainer.network.allowedProxyPeer` unless the probe establishes
  identity-less proxy support.
- A process warning that starts with
  `*** SECURITY WARNING *** permissiveLearningMode` means deny-by-default is
  not enforced. Terminate that process and block the operation. The
  `learningModeLogging is ENABLED` warning states that failed access attempts
  remain denied; it does not block the operation by itself.
- An informational warning that leaves required capabilities intact does not
  require approval. The operation still needs its matching grant.
- A warning about an optional capability follows the named rule for that
  capability. If the rule permits the operation with that limitation, use the
  normal grant decision; do not add a separate warning confirmation.
- An unclassified warning does not cause a blanket denial. Evaluate the
  affected facts; if a required capability cannot be established, deny for
  that missing fact, not merely because a warning exists.

No grant can authorize a failed required runtime check or a change to a running
sandbox.

### Current operation coverage

| Boundary | Shared permission | Checks that remain mandatory |
| --- | --- | --- |
| Public link metadata and thumbnail requests, including each redirect origin | `network.fetch` for the HTTP origin | Enrichment preference, URL checks, public-address validation, pinned transport, byte and time limits, cancellation |
| Browser links from the app, project references, and video-tool help | `external.open` for the HTTP origin | URL validation, trusted app window, current project where applicable |
| Copying the captured review script | `clipboard.write` for `review-script` | Payload validation and trusted app window; the formatted-to-plain fallback uses the same captured text |
| Applying single and batch AI-generated proposals | `project.apply` for the project ID | Story format, target IDs, proposal digest, current revision, current-owner checks, and atomic save |

`src/shared/permissions.ts` declares these four capabilities.
`policy/permissions.rego` returns `deny`, `request-approval`, or `allow`, with
a reason. `src/main/chat-service.ts` uses scoped `project.apply` authorization
instead of per-proposal approval tokens. When a single or batch candidate
returns, the renderer dispatches Apply after the request finishes. It does the
same for reviewed-page batches and description drafts. The main process still
checks permission, ownership, revision, cancellation, and atomic save before
it changes the project. Chat retains an Apply action for recovery when an
automatic Apply does not complete.
`src/main/reference-browser.ts` permits exact-content Send without a separate
page-preview/redaction confirmation. `src/main/mxc-process-isolation.ts` uses
actual platform/runtime checks, has no `runtimeAcceptance` gate, and applies
the named warning rules above. Informational and unclassified warnings do not
cause a blanket denial.

Pack preview stays offline. The shared MXC runner does not gain network access
from an app permission.

The title bar reports the shared MXC runner's actual lifecycle: starting,
active, stopping, or cleanup not confirmed. With no tracked runner it shows
**No sandbox active**. Host-side metadata requests, browser launches, and
clipboard writes do not activate that indicator. Lifecycle tests use an MXC
fixture; they do not establish live native Windows runtime behavior.

## Failure and recovery

Malformed grant storage, policy failure, or required audit failure blocks the
affected operation with an explicit error. Do not silently restore permissive
defaults. Declining a prompt performs no side effect. A changed or closed
workspace while approval is pending invalidates the pending operation.

Operations remain cancellable under their existing contracts. No remembered
permission resumes a cancelled action automatically. Ordinary local editing
remains available when an unrelated permission is denied.

## Acceptance and validation

The author reported the following passing results on 2026-11-09:

- `npm run typecheck`.
- Focused tests in `test/permissions.test.ts`, `test/chat.test.ts`,
  `test/chat-stream.test.ts`, `test/copilot.test.ts`,
  `test/project-layout.test.ts`, `test/project-no-implicit-git.test.ts`,
  `test/reference-browser.test.ts`, `test/reference-browser-ipc.test.ts`,
  `test/renderer-chat-ui-contract.test.ts`, `test/renderer-error-contract.test.ts`,
  `test/mxc-process-isolation.test.ts`, `test/sandbox-status.test.ts`, and
  `test/resource-service.test.ts`.
- `npm run build`, including Windows native builds and JavaScript bundles.

The table retains earlier evidence for other test files. Passing fixture tests
and native builds do not establish a packaged app launch, live UI acceptance,
release, or deployment.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Exact capability and target matching works across all supported scopes. | Unit tests for once, session expiry, workspace isolation, persistent reload, and revocation. | Passing in `test/permissions.test.ts`. |
| Policy is portable and evaluated locally. | Evaluate the actual policy with the selected standard engine; reject invalid or missing artifacts. | Actual OPA WebAssembly policy passes unit and build checks. Packaged Windows acceptance remains pending. |
| Denial and failures perform no protected side effect. | Inject prompts, policy failures, persistence failures, and stale workspace context. | Passing service and caller tests in `test/permissions.test.ts` and `test/permission-boundaries.test.ts`. |
| Network and non-network callers use the shared boundary. | Caller tests observe the gate before dispatch and preserve mandatory validation. | Passing in `test/permission-boundaries.test.ts` and `test/external-links.test.ts`. |
| Settings lists and revokes actual grants and preserves keyboard focus. | IPC and renderer tests cover load, empty, error, refresh focus, revoke focus, and grant states. | Passing fixture tests in `test/permissions-settings.test.ts`; live UI acceptance remains pending. |
| Audit records contain no sensitive content. | Inspect records from representative URLs and operations, including failure paths. | Sanitized-origin and workspace-hash assertions pass in `test/permissions.test.ts`. |
| Existing behavior stays valid behind the added permission gate. | Targeted caller tests, type checking, and app build. | Reported passing: the focused tests listed above, `npm run typecheck`, and `npm run build`, including Windows native builds and JavaScript bundles. The previous native build blocker no longer applies to this result. |
| Technical denial, approval required, and allow are distinct outcomes. | Exercise missing, invalid, stale, and valid facts with and without matching grants; denial must not prompt or dispatch. | Passing in `test/permissions.test.ts` against the compiled OPA policy, including invalid network facts and stale project revisions denied without another prompt despite matching grants. |
| Scoped grants replace per-proposal Apply approval, not validation. | Test matching and missing grants, invalid format, changed targets/revisions, cancellation, replay, and atomic-save failures for single and batch proposals. | Passing: permission and chat tests cover grants and main-process validation. Renderer tests verify automatic dispatch for single, batch, reviewed-page batch, and description-draft candidates. Existing Apply tests retain owner, dirty-state, revision, cancellation, and save checks. |
| The accepted PERM-9 amendment requires inline, per-change acceptance by default. | With and without a matching grant, verify each single or batch change set remains pending until explicit inline acceptance. Exercise Remember scope, reuse and revocation without bypassing a later acceptance; deny, dismiss, cancel, stale owner/revision/diff, replay, failed grant recording, and atomic-save failure. Verify no modal approval, no extra Send approval, and no automatic Apply in normal mode. Autopilot stays disabled until separately delivered; a future explicitly enabled mode still enforces permissions and technical checks. | Planned |
| App-owned approval surfaces use the appropriate inline context. | Exercise every inventory row, all four shared permission capabilities and each available Remember scope. Verify unavailable Remember for one-time destructive or data-loss actions, a fresh explicit decision each time, exact targets, retained main checks, dismissal and stale-owner safety, keyboard/focus access, and no app-owned approval modal. Confirm enrichment uses only its explicit disclosed Send, and the OS microphone prompt remains OS-owned. Inspect the current chat Send presentation before changing it; do not claim it was verified. | Planned |
| Failed-save close remains safe in the inline approval surface. | Force a close save failure. Verify Retry saves before close, Quit without saving requires a fresh explicit choice and leaves the last saved project unchanged, and Cancel keeps the app and edits open. Verify no remembered permission chooses discard. | Planned |
| Send needs no extra page-preview/redaction confirmation. | Test user-initiated Send of the exact current payload, with authentication, transport, revision, cancellation, and replay checks intact; a grant alone must not send. | Passing reference-browser and IPC fixture tests cover Send without the removed confirmation, exact payload transport, stale-dispatch and owner fences, and replay rejection. Live UI acceptance remains unverified. |
| Actual runtime facts and named probe rules replace manual acceptance and blanket warning denial. | Test supported and unsupported hosts/runtimes, real probe failures, informational/optional/unclassified warnings, required capability failures, and unchanged sandbox lifecycle reporting. | Passing fixture tests cover optional identity-less proxy warnings, unknown warnings with required facts intact, denial when a requested proxy capability is not established, and termination for the known permissive-learning security warning. Probe errors, missing tiers, DACL augmentation, and sandbox status are also covered. Live native runtime behavior remains unverified. |
| Shared Tool permissions → Allow all defaults to off and requires explicit in-chat opt-in (PERM-11). | Start with a clean profile and with existing preferences lacking the flag. Verify no storage error appears, both the in-chat **Tool permissions** menu and local slash command show default/off, no Allow-all toggle sits on the application Settings page, and browser/tool operations still prompt per existing rules. | Planned |
| Shared Tool permissions → Allow all persists across sessions, includes browser and tool approvals, and preserves hard exclusions (PERM-11). | Opt in via the in-chat menu and separately via the slash command after verifying the signed-in-session and tool-approval warning. Verify zero model turns on the slash command, synchronized state, visible active indicator, and persistence across restart for browser tool approvals and shared tool capabilities wherever the shared tool policy applies. Verify `PERM-2` technical checks, URL/redirect/frame/download checks, credential-field blocks, offline MXC containment, explicit browser **Share**/**Take over**/**Stop**, explicit **Send**, **Interactive** Story change acceptance, destructive confirmations, rights declarations, publishing, and Mode independence stay enforced. | Planned |
| Disabling Tool permissions → Allow all stays available during active requests, takes effect immediately, and fails closed on storage errors (PERM-11). | Turn **Allow all** off from the menu and slash command both at rest and during an active request; verify immediate return to saved scoped grants and per-Pack approval/denial records, and verify in-flight unapproved work stops before committing. Inject corrupt, symlinked, and unwritable preference storage; verify corrupt reads stay **off**, failed enable writes stay **off** in memory, failed disable writes turn **off** immediately in memory with an in-chat error, and untrusted update requests are rejected. | Planned |

## Rollout and compatibility

Existing project enrichment preferences retain their meaning. A shared
permission is an additional capability gate, not a way to turn an OFF
preference on. New permission storage begins without remembered grants.
Existing projects and Packs need no migration.

The app retains the most recent 1,000 audit records. It permits at most 1,000
saved and session grants combined. At that limit, a new remembered grant fails
with an error; the author must revoke an existing grant before adding another.
This local audit is not tamper-proof storage or a regulatory retention system.

## Open questions and decisions

- The selected local evaluator and artifact are recorded in ADR 0016.
  Windows native builds pass; packaged app launch and live runtime behavior
  remain unverified by the reported results.
- Organization-admin policy, signed policy distribution, and connected Pack
  preview remain outside this change.
