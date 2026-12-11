# ADR 0047: Add custom models to Copilot sessions without replacing sign-in

**Status:** Proposed.

## Context

Authors want to register several model endpoints, including Microsoft Foundry
generative deployments, and select their models alongside Copilot models.
The [chat specification](../../specs/chat-and-agent-ui.md#custom-models-and-the-pack-browser-driver--proposed)
defines the selection, credential, and capability rules. Copilot sign-in and
account quota must still work. Each session needs only the selected destination.

[Interview Coach](https://github.com/sabbour/interview-coach) separates
endpoint and deployment settings from saved keys. It shows key status and
tests the connection with synthetic data. Reuse that interaction. Store
metadata in Demo Creator's main-process settings store instead of the renderer,
and use Electron `safeStorage` instead of Interview Coach's Windows Credential
Manager helper.

## Options considered

| Option | Trade-off |
| --- | --- |
| Use Copilot models only. | Preserves current authentication and tool behavior. Authors cannot use a deployment they control. |
| Use the SDK's singular `provider` option. | Selects one custom backend for the whole session and bypasses Copilot authentication. |
| Use additive named providers. | Preserves Copilot authentication and session tools. Requires a separate model catalog and credential lookup. The SDK options are experimental. |
| Build a separate generative agent runtime. | Controls provider transport directly. Duplicates session, tool, and structured response behavior. |

## Decision

Use the Copilot software development kit (SDK) `providers` and `models`
options when creating an eligible custom-model session. Never set the
singular `provider` option. Main builds the picker from the filtered Copilot
inventory and the separate local model catalog. Keep Copilot readiness and
quota tied to the Copilot account.

Map stable endpoint and model IDs to `providerName/id`. Pass the selected
endpoint and model entry, not the rest of the catalog. Set `wireModel` to the
service model or deployment ID. The SDK provider types are `openai`, `azure`,
and `anthropic`. Set `wireApi` to `responses` or `completions` where supported.
Main supplies the saved API key or an Entra token through `bearerTokenProvider`
for a supported endpoint. Child tasks that share the session do not add
unselected endpoints. A resumed session checks its original destination and
model before it sends work.

### SDK model mapping

| Saved field | `ProviderModelConfig` or session field |
| --- | --- |
| Stable model ID, stable endpoint ID, display label | `id`, `provider`, `name` |
| Service model or deployment ID | `wireModel`, the ID sent to the endpoint |
| Supported base model ID | `modelId`, the bundled runtime's behavior and capability lookup key |
| Image input enabled or disabled | `capabilities.supports.vision`; for enabled input, set `capabilities.limits.vision` from the saved media types, image count, and image size limits |
| Allowed reasoning efforts | Set `capabilities.supports.reasoningEffort` to whether the list is nonempty. Keep the list in app metadata. Pass the selected `reasoningEffort` in the session only when both the list and the validated base model support it. |
| Maximum prompt, context, and output tokens | `maxPromptTokens`, `maxContextWindowTokens`, and `maxOutputTokens`, respectively. Require positive integers and reject prompt or output limits above the context limit. |
| Tool calling and structured output | Keep both flags in app metadata and enforce them before dispatch. The installed SDK's typed `ModelCapabilitiesOverride` has no tool-calling or structured-output fields. Use verified runtime support for the base model and provider format. Do not pass invented override fields. |

Require a known `modelId` for a deployment that uses tools, structured output,
or configurable reasoning, and whenever the runtime needs base-model
metadata to dispatch a declared capability. A base ID is supported when the
bundled runtime recognizes it and the chosen deployment and API format pass
dispatch tests for those capabilities. Use the same ID as `wireModel` when
that is the real base model ID. Never substitute an unrelated base model to
unlock a feature. Omit `modelId` only for paths that pass dispatch tests with
explicit limits and without base-model metadata; the SDK then uses `id` for
lookup. Missing or disabled capabilities cannot become eligible by inheriting
the base model's defaults.

### Connection-time address validation

Use direct SDK dispatch only when the bundled transport can dial a validated
address on every new connection and reconnect. Validate the address selected
for the socket, not just a DNS answer from an earlier lookup. Keep the
original approved hostname for TLS and reject redirects.

If direct SDK dispatch cannot enforce this, keep that path unavailable.
A supported alternative is a main-process relay bound to loopback, with
per-session authorization and a fixed upstream destination. Give the SDK
only the relay address and a short-lived local credential; keep the API key
or Entra token in Main. Main's upstream client dials the pinned public
address without a second DNS lookup, verifies the original hostname and
certificate, and sends credentials only over that connection. Revoke the
local credential at session end. Never expose a general-purpose proxy or
permit the SDK to fall back to a direct connection.

## Consequences

- One picker and one agent runtime serve both sources. Main owns destination
  approval, capability checks, and credential resolution.
- Before enabling a provider, test its base URL and authentication with the
  bundled runtime. Include provider-qualified `allowedModels`, disabled
  configuration discovery, image dispatch, tool calls and results, strict
  structured output, reasoning dispatch, and token limits. Test that the
  outbound request uses `wireModel`. Test a changing DNS answer at initial
  connection and reconnect; the private destination receives no secrets or
  request data. Keep the existing Copilot path if compatibility fails.
- Decision-1 uses a different protocol and stays out of the generative model
  catalog.

## Related decisions

- [ADR 0010: Electron and Copilot SDK](./0010-m1-electron-and-copilot-sdk.md)
- [ADR 0048: Decision model in the Pack Browser tool](./0048-use-decision-model-in-pack-browser-tool.md)
- [Architecture overview](../overview.md#9-architecture-decisions)
