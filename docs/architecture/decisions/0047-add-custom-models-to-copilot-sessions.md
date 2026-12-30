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
tests the connection with synthetic data. Maintain the existing host-owned
Settings controls for those operations. Chat and Canvas guide the workflow
under [CHAT-69](../../specs/chat-and-agent-ui.md#product-wide-interaction-contract--accepted).
Keep secret input outside model context. Store metadata in Demo Creator's
main-process settings store and keep Electron `safeStorage` for secrets.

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
Main supplies the upstream API key or Entra token for supported hosted
providers. An OpenAI-compatible endpoint receives a bearer API key when
configured. Child tasks that share the session do not add
unselected endpoints. A resumed session checks its original destination and
model before it sends work.

### OpenAI-compatible transport

Remove the trailing slash from the normalized base URL. Append
`/chat/completions` for Chat Completions or `/responses` for Responses.
Preserve saved Azure endpoints' effective routes and authentication,
including routes from non-root base URLs. For a new Azure Responses
configuration, resolve a resource-root URL to `/openai/v1/responses`.
Resolve saved `openai` and `azure` entries with no `wireApi` as
`completions`, the bundled runtime default. Test and live dispatch use the
same route resolver and selected service model or deployment ID.

For a bounded, non-streaming Test or custom Decision call, send
`model`, `messages`, `max_tokens`, and `stream: false` for Chat Completions.
For Responses, send `model`, `instructions`, `input`,
`max_output_tokens`, and `store: false`. For a custom Decision call, ask
for JSON. For Chat Completions, set the JSON response format.
Require a text answer with a normal stop for Chat Completions or a
completed response with output text for Responses. Reject truncated
output, provider error envelopes, and replies larger than 1 MiB for
these bounded calls. Chat and generation retain SDK session behaviors
such as streaming and tool calls.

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

Use the existing authenticated Main relay for SDK calls to OpenAI-compatible
endpoints, including connections without upstream authentication. Main adds
the upstream key and custom header values when the credential binding
matches the role, stable endpoint ID, normalized base destination, provider
type, authentication method, API format, and effective request route. Main
never forwards the relay credential upstream. The direct Decision client
uses the same destination validation and secret lookup.

The legacy save committed metadata before resetting the key. After an
interruption, an endpoint ID and its current metadata can match while the
key still belongs to the old destination. Require key re-entry when a
legacy key lacks a durable destination binding. Preserve endpoint metadata
and selections under the
[migration rules](../../specs/chat-and-agent-ui.md#custom-models-and-browser-driver-rollout).

Validate custom headers in Main before Save, Test, or dispatch. Accept up
to 16 headers, with names up to 64 bytes, values up to 4 KiB, and a total
of 16 KiB for names and values. Use HTTP token syntax for names and reject
control characters in values. Compare names case-insensitively. Reject
duplicates and headers owned by the transport or provider adapter,
including host and forwarding headers, authorization and provider key
headers, content type and length, transfer encoding, connection and
upgrade headers, and cookies. The transport supplies these fields.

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
- The native Decision-1 protocol stays out of the generative model catalog.
  Custom Decision connections reuse the compatible transport with separate
  credentials and the [bounded Decision adapter](./0048-use-decision-model-in-pack-browser-tool.md).

## Related decisions

- [ADR 0010: Electron and Copilot SDK](./0010-m1-electron-and-copilot-sdk.md)
- [ADR 0048: Decision model in the Pack Browser tool](./0048-use-decision-model-in-pack-browser-tool.md)
- [Architecture overview](../overview.md#9-architecture-decisions)
