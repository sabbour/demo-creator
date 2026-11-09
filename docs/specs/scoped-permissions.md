# Specification: Shared permissions with scoped grants

**Status:** Proposed.

This specification covers permission decisions for network and non-network
operations in Demo Creator. The author requested implementation on
2026-11-09. That request does not establish runtime verification or release.
The evaluation approach is recorded in
[ADR 0016](../architecture/decisions/0016-local-portable-permission-policy.md).

## Problem and goals

Existing restrictions are spread across use-case code. Pack preview denies
all network access, while the shared MXC runner accepts an explicit policy.
The app needs one understandable way to request, remember, inspect, and revoke
permissions without making mandatory validation optional.

Goals are portable policy evaluation, explicit permission scope, a Settings
view, and local audit records. Network access is not the only permission type.

## Non-goals

- Do not enable a connected Pack preview, real product calls, or an unfinished
  runtime merely because a permission exists.
- Do not replace authentication, backend access control, containment,
  cancellation, trusted IPC, or owner/revision checks.
- Do not turn model-output validation, redaction, fidelity, licensing, or
  library acceptance into optional checks.
- Do not replace per-action mutation approval or exact-content Send consent
  with a remembered grant.
- Do not add a hosted policy service or organization administration.

## Intended behavior and requirements

- **PERM-1 — Shared evaluation:** Main evaluates app-declared capabilities and
  exact targets through one local portable policy. Unsupported capabilities,
  invalid input, and evaluation failures never grant access.
- **PERM-2 — Decision order:** Mandatory checks remain authoritative. A
  permission can satisfy an overrideable permission requirement only. A model,
  Pack, project document, or web page cannot create a grant or choose the
  trusted workspace identity.
- **PERM-3 — Author choice:** A missing grant offers **Deny**, **Allow once**,
  **Allow for this session**, **Allow for this workspace**, and **Always allow**
  where applicable. Always allow means a persistent app-level grant for the
  displayed capability and target, not unrestricted access. Workspace scope is
  unavailable without a current trusted workspace. Dismissal means denial.
- **PERM-4 — Scope and lifetime:** Session grants expire when the app session
  ends. Workspace grants match the canonical main-owned workspace identity.
  Persistent app grants apply across workspaces. Revocation affects the next
  dispatch; it cannot undo an operation that already started. Grants do not
  authorize a changed capability or target.
- **PERM-5 — Settings:** Add a Permissions section to existing Settings.
  Display capability, target, scope, and saved grants, with revoke controls and
  explicit loading, empty, and error states. Show which existing controls are
  mandatory and which operation boundaries use shared permission evaluation.
- **PERM-6 — Integration:** Apply the shared boundary to concrete network and
  non-network operations, not just a disconnected example. Preserve each
  operation's input validation, author intent, current-owner checks, and
  existing purpose-specific consent. Keep a source-backed coverage inventory
  in this specification as implementation evidence becomes available.
- **PERM-7 — Logging:** Record permission requests, decisions, grant creation,
  revocation, and operation outcomes in local app-owned storage. Use stable
  capability identifiers and sanitized target identifiers. Do not log prompts,
  file contents, credentials, URL query strings, or captured page content.
  A grant must not become effective before its required record is saved.
- **PERM-8 — Isolation:** Permission evaluation does not change a running
  sandbox. Pack preview remains offline under PACK-28. A future connected use
  case must build and verify its own explicit MXC policy before launch.

## Contracts and boundaries

Main owns policy loading, trusted operation context, permission prompts,
grant persistence, and audit writes. Renderer IPC exposes only the Settings
snapshot and revocation of a main-issued grant ID. It does not accept a generic
renderer-provided allow decision, workspace identity, or policy document.

Use the existing app-owned Settings and trusted-window mechanisms. Store
permissions outside project and Pack files so imported content cannot carry
authority. Scope is independent from target: a persistent grant still matches
only the capability and exact target displayed at approval.

### Current operation coverage

| Boundary | Shared permission | Checks that remain mandatory |
| --- | --- | --- |
| Public link metadata and thumbnail requests, including each redirect origin | `network.fetch` for the HTTP origin | Enrichment preference, URL checks, public-address validation, pinned transport, byte and time limits, cancellation |
| Browser links from the app, project references, and video-tool help | `external.open` for the HTTP origin | URL validation, trusted app window, current project where applicable |
| Copying the captured review script | `clipboard.write` for `review-script` | Payload validation and trusted app window; the formatted-to-plain fallback uses the same captured text |

These are concrete operation boundaries, not a blanket override for every
restriction in the app. Model Send consent, authentication, mutation approval,
output validation, and runtime acceptance are not remembered permissions.
Pack preview stays offline. The shared MXC runner does not gain network access
from an app permission.

The title bar reports the shared MXC runner's actual lifecycle: starting,
active, stopping, or cleanup not confirmed. With no tracked runner it shows
**No sandbox active**. Host-side metadata requests, browser launches, and
clipboard writes do not activate that indicator. Lifecycle tests use an MXC
fixture; they do not establish native Windows runtime acceptance.

## Failure and recovery

Malformed grant storage, policy failure, or required audit failure blocks the
affected operation with an explicit error. Do not silently restore permissive
defaults. Declining a prompt performs no side effect. A changed or closed
workspace while approval is pending invalidates the pending operation.

Operations remain cancellable under their existing contracts. No remembered
permission resumes a cancelled action automatically. Ordinary local editing
remains available when an unrelated permission is denied.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Exact capability and target matching works across all supported scopes. | Unit tests for once, session expiry, workspace isolation, persistent reload, and revocation. | Passing in `test/permissions.test.ts`. |
| Policy is portable and evaluated locally. | Evaluate the actual policy with the selected standard engine; reject invalid or missing artifacts. | Actual OPA WebAssembly policy passes unit and build checks. Packaged Windows acceptance remains pending. |
| Denial and failures perform no protected side effect. | Inject prompts, policy failures, persistence failures, and stale workspace context. | Passing service and caller tests in `test/permissions.test.ts` and `test/permission-boundaries.test.ts`. |
| Network and non-network callers use the shared boundary. | Caller tests observe the gate before dispatch and preserve mandatory validation. | Passing in `test/permission-boundaries.test.ts` and `test/external-links.test.ts`. |
| Settings lists and revokes actual grants. | IPC and renderer tests cover load, empty, error, and revoke states. | Passing fixture tests in `test/permissions-settings.test.ts`; live UI acceptance remains pending. |
| Audit records contain no sensitive content. | Inspect records from representative URLs and operations, including failure paths. | Sanitized-origin and workspace-hash assertions pass in `test/permissions.test.ts`. |
| Existing behavior stays valid behind the added permission gate. | Targeted caller tests, type checking, and app build. | Targeted tests and type checking pass. JavaScript bundles build independently. The full Windows build is blocked by the existing `SYMLINK_FLAG_RELATIVE` compile error in `native/video-tools-paths/src/addon.cc`. |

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
  Packaged Windows runtime acceptance remains pending.
- Organization-admin policy, signed policy distribution, and connected Pack
  preview remain outside this change.
