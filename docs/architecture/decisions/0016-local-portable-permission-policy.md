# ADR 0016: Evaluate portable permission policy locally

**Status:** Proposed.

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

Main supplies trusted capability, target, workspace, and grant facts. Main also
owns the prompt and executes only the operation that was evaluated. Mandatory
validation remains outside the overrideable grant mechanism.

The complete behavioral contract is in
[Shared permissions](../../specs/scoped-permissions.md).

### Policy artifact

The source is `policy/permissions.rego`. The committed artifact is
`src/main/permissions-policy.wasm`. Its SHA-256 is
`4F0E34F5A897104D8F9B520D75D4DA683658FF1939BEBAC8E263F537B9A5EA1E`.

To regenerate it, first obtain OPA 1.22.2 from the official release and verify
its published checksum. With that executable at `.policy-build\opa.exe`, run
these commands from the repository root:

```powershell
.\.policy-build\opa.exe build -t wasm -e permissions/allow --output .\.policy-build\permissions.tar.gz policy\permissions.rego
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
