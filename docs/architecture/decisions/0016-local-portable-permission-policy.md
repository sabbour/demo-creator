# ADR 0016: Evaluate portable permission policy locally

**Status:** Accepted.

The author approved this approach and its revised behavior on 2026-11-09.
Approval does not establish implementation, testing, release, or deployment.

## Context

The author wants scoped overrides for policy-like restrictions, including
network and non-network capabilities. The author prefers a portable policy
format and the persistent-grant label **Always allow**. The app already owns
trusted IPC, Settings, per-operation validation, and local user-data storage.

AGT provides policy APIs, but its source, release, and native-package surfaces
need separate compatibility checks. A policy decision does not enforce an OS
sandbox or establish human authority.

## Options considered

| Option | Benefits | Costs and limits |
| --- | --- | --- |
| Keep separate hard-coded permission rules | No dependency or new infrastructure | No shared scope, grant management, or portable rule contract |
| AGT TypeScript custom rules | Local JavaScript integration and rule APIs | A custom rule language does not satisfy the portability goal as directly as Rego |
| Local OPA/Rego, directly or through AGT ACS | Portable policy and no hosted service dependency | Requires a verified evaluator artifact and explicit app-owned enforcement |
| Hosted policy evaluation | Central organization control | Adds authentication, network disclosure, availability, and deployment work not requested here |

## Decision

Use local OPA/Rego evaluation for the shared permission decision. The
implementation uses `@open-policy-agent/opa-wasm` 1.10.0 and a policy compiled
with OPA 1.22.2. It does not use AGT ACS or a second rule engine.

The build evaluates both a denied request and an allowed request against the
actual WebAssembly artifact before bundling the app. It copies that artifact
beside the main bundle and includes the evaluator's Apache 2.0 license.
This check does not establish packaged Windows runtime acceptance.

Main must supply trusted capability, target, workspace, grant, and named technical
facts. Use the existing Rego engine to distinguish technical denial without a
prompt, approval required when valid facts lack a matching grant, and allow
when valid facts have a matching grant. Do not add another policy layer or
engine, a generic `safetyPassed` flag, or a bypass.

Main owns the prompt and executes only the operation that was evaluated.
Scoped grants replace per-proposal Apply approval, not the specification's
named technical checks. Exact-content Send remains a user action, without an extra
page-preview/redaction confirmation.

**Accepted approval amendment:** Keep main as the authority for permission,
owner, revision, and operation checks, but move app-owned approval prompts to
inline workspace controls. In normal mode, a remembered grant does not
replace explicit acceptance of each proposed change set. Only future
explicitly enabled Autopilot may apply automatically. One-time destructive
decisions remain separate and cannot be remembered as blanket authorization.
The [surface inventory and validation plan](../../specs/scoped-permissions.md#intended-behavior-and-requirements)
are accepted but not implemented. The current implementation remains the
earlier baseline until delivery.

Replace manual `runtimeAcceptance` with actual platform/runtime checks. The MXC
runner applies the specification's named probe rules separately from the Rego
grant decision: a warning alone is not a failure, while a genuine failed
required runtime check blocks without a prompt. Keep the existing sandbox
lifecycle indicator and offline Pack preview; this decision does not add a Pack
preview runtime.

The complete behavioral contract is in
[Shared permissions](../../specs/scoped-permissions.md), including the current
source baseline and planned validation for these revisions.

### Policy artifact

The source is `policy/permissions.rego`. The committed artifact is
`src/main/permissions-policy.wasm`. Its SHA-256 is
`A89AE69FD6E7644551FC19C153CA2510E79B631582C95855F708B15E70FEC963`.

To regenerate it, first obtain OPA 1.22.2 from the official release and verify
its published checksum. With that executable at `.policy-build\opa.exe`, run
these commands from the repository root:

```powershell
.\.policy-build\opa.exe build -t wasm -e permissions/decision --output .\.policy-build\permissions.tar.gz policy\permissions.rego
tar -xzf .\.policy-build\permissions.tar.gz -C .\.policy-build
Copy-Item .\.policy-build\policy.wasm src\main\permissions-policy.wasm
```

After a policy change, update the artifact hash here and run the permission
tests and app build. The app does not download the compiler at runtime.

## Consequences

Policies can be reviewed and tested independently of UI code. The app can
support once, session, workspace, and persistent grants through one boundary
without running a policy service.

The app still owns durable storage, audit privacy, approval authority,
revocation, runtime checks, and correct enforcement at every integrated call
site. A standard evaluator cannot protect a path that does not invoke it.

## Related decisions

- [ADR 0003: Deterministic gates are authoritative](0003-deterministic-gates-are-authoritative.md).
- [ADR 0004: Packs built from live product captures](0004-packs-built-from-live-product-captures.md).
- [ADR 0010: M1 Electron and Copilot SDK](0010-m1-electron-and-copilot-sdk.md).
