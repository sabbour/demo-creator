# ADR 0007: Connect services through a wizard with least-privilege identities

**Status:** Proposed.

**Copilot setup prerequisite:** Accepted on 2026-11-16 under CHAT-73 and
[ADR 0008](./0008-chat-with-a2ui-surfaces-and-canvases.md#copilot-setup-prerequisite--accepted-on-2026-11-16).
The wider per-provider connection architecture remains Proposed.
Implementation and acceptance remain Planned.

## Context

Demo Creator calls four groups of services: GitHub and GitHub Copilot,
Microsoft 365 through Microsoft Graph, Azure for Static Web Apps, and
Microsoft Foundry for Azure AI Speech, Microsoft-Decision-1, and an optional
LLM deployment. Each needs a separate sign-in and different permissions, and
some features create billable resources. Earlier hand-built work found a
delivery sign-in that expired mid-upload, and an app registration that could
read a library but was denied sharing-link creation. Both were found only when
the step that needed them ran.

Decision drivers:

- The author knows before starting work whether each feature can run.
- Each identity has only the permissions its features need.
- No secret is stored in a file or printed.
- No resource is created or billed without explicit approval.

## Options considered

1. **Configuration files and API keys.** The author pastes keys and endpoints
   into a settings file or environment variables. This is simple to build and
   works offline, but keys are long-lived secrets that end up in files, and
   problems appear only when a feature runs.
2. **One broad identity.** Request every scope at first start, and ask the
   author for an Owner or Contributor role at subscription scope. Setup is one
   step, but most features don't need these permissions, consent prompts are
   harder to approve, and a leaked token has a large blast radius.
3. **Hosted backend with service credentials.** A Demo Creator service holds
   credentials and calls the services for the author. The desktop app holds no
   tokens, but the design needs a hosted service, its own security review, and
   shared credentials that don't match each author's own access.
4. **A wizard with per-connection delegated sign-in.** Each connection uses
   the author's own identity with scopes and roles limited to its enabled
   features, prefers keyless Microsoft Entra ID authentication, stores tokens
   in the operating system credential store, and checks status before each
   dependent feature runs. Resource creation needs an approved confirmation
   with names, region, tier, and expected cost. Setup has more steps, and the
   app must handle several sign-ins and their expiry.

## Decision

**Accepted interaction amendment:** Setup uses contextual A2UI in Chat and
a two-way-bound Canvas under CHAT-69 through CHAT-73. Current host-confirmed
Copilot readiness is required before setup starts or advances. Show
**Connect Copilot to continue setup.** while disconnected; host-authored
A2UI alone cannot advance setup. Keep Copilot connection/sign-in and
readiness checks reachable, with credentials in their existing provider/OS
boundaries. Preserve existing local editing, saving, recovery, and
deterministic local checks; successful checks cannot advance blocked setup.
Reconnection requires deliberate continuation and current approvals.

**Wider connection architecture — Proposed:**
Choose option 4. A setup and connections wizard runs on first start and from
**Settings**. It shows each connection's status, tests it, and disables
dependent features with a reason. Every connection uses the author's delegated
identity with least privilege and keyless authentication where possible.
Tokens and any unavoidable keys live only in the operating system credential
store; the per-workspace settings file holds identifiers only. The wizard
creates nothing without approval. Details are in the
[setup and connections wizard specification](../../specs/setup-and-connections-wizard.md).

## Consequences

- Missing sign-ins, permissions, and resources appear before work starts, not
  in the middle of a delivery.
- A leaked workspace file exposes identifiers but no credentials.
- Authors see more consent prompts, one per connection and per optional
  feature.
- Expired sign-ins still happen. The app re-validates before synthesis,
  render, and publish, and degrades to local delivery when a Microsoft 365
  sign-in expires mid-delivery.
- Continuous integration for packs and drift watch can't use the author's
  delegated identity. Support for service principals is an open question.
- Whether to use one Microsoft Entra app registration or one per service is an
  open question.

## Related decisions

- [ADR 0002: Generate content with language models and make closed-ended calls with a decision model](./0002-llm-generation-with-decision-model-control.md)
- [ADR 0005: Capture live references with an app-owned browser profile](./0005-app-owned-capture-browser-profile.md)
