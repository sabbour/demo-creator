# Specification: Shared permissions with scoped grants

**Status:** Accepted.

This specification covers permission decisions for network and non-network
operations in Demo Creator. The author approved the behavior below and
requested implementation on 2026-11-09. Approval does not establish
release or deployment. Implementation and validation evidence is recorded below.
The evaluation approach is recorded in
[ADR 0016](../architecture/decisions/0016-local-portable-permission-policy.md).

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
- **PERM-5 — Settings:** Add a Permissions section to existing Settings.
  Display capability, target, scope, and saved grants, with revoke controls and
  explicit loading, empty, and error states. Show the named technical checks
  and which operation boundaries use shared permission evaluation.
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
- **PERM-10 — Runtime facts:** Remove the manual `runtimeAcceptance` gate.
  Keep actual platform, Node.js stdio compatibility, SDK availability, request
  policy, probe, containment, process identity, and cleanup checks. Apply the
  probe rules below; a genuine failed runtime check blocks without a prompt.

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
| Settings lists and revokes actual grants. | IPC and renderer tests cover load, empty, error, and revoke states. | Passing fixture tests in `test/permissions-settings.test.ts`; live UI acceptance remains pending. |
| Audit records contain no sensitive content. | Inspect records from representative URLs and operations, including failure paths. | Sanitized-origin and workspace-hash assertions pass in `test/permissions.test.ts`. |
| Existing behavior stays valid behind the added permission gate. | Targeted caller tests, type checking, and app build. | Reported passing: the focused tests listed above, `npm run typecheck`, and `npm run build`, including Windows native builds and JavaScript bundles. The previous native build blocker no longer applies to this result. |
| Technical denial, approval required, and allow are distinct outcomes. | Exercise missing, invalid, stale, and valid facts with and without matching grants; denial must not prompt or dispatch. | Passing in `test/permissions.test.ts` against the compiled OPA policy, including invalid network facts and stale project revisions denied without another prompt despite matching grants. |
| Scoped grants replace per-proposal Apply approval, not validation. | Test matching and missing grants, invalid format, changed targets/revisions, cancellation, replay, and atomic-save failures for single and batch proposals. | Passing: permission and chat tests cover grants and main-process validation. Renderer tests verify automatic dispatch for single, batch, reviewed-page batch, and description-draft candidates. Existing Apply tests retain owner, dirty-state, revision, cancellation, and save checks. |
| Send needs no extra page-preview/redaction confirmation. | Test user-initiated Send of the exact current payload, with authentication, transport, revision, cancellation, and replay checks intact; a grant alone must not send. | Passing reference-browser and IPC fixture tests cover Send without the removed confirmation, exact payload transport, stale-dispatch and owner fences, and replay rejection. Live UI acceptance remains unverified. |
| Actual runtime facts and named probe rules replace manual acceptance and blanket warning denial. | Test supported and unsupported hosts/runtimes, real probe failures, informational/optional/unclassified warnings, required capability failures, and unchanged sandbox lifecycle reporting. | Passing fixture tests cover optional identity-less proxy warnings, unknown warnings with required facts intact, denial when a requested proxy capability is not established, and termination for the known permissive-learning security warning. Probe errors, missing tiers, DACL augmentation, and sandbox status are also covered. Live native runtime behavior remains unverified. |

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
