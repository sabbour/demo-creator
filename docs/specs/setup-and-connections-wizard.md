# Specification: Set up and verify connections with a wizard

**Status:** Proposed.

This specification is for contributors who build Demo Creator's setup and
connections wizard. The wizard makes sure the app can reach GitHub and GitHub
Copilot, Microsoft 365, Azure, and Microsoft Foundry, with the least privilege
each feature needs, before any feature depends on them. Nothing in this
document is implemented. The identity approach is recorded in
[ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).

## Problem and goals

Demo Creator depends on four services that each need a separate sign-in and
separate permissions:

| Connection | Used for |
| --- | --- |
| GitHub and GitHub Copilot | Copilot models for LLM generation; GitHub for storing project repositories and packs. |
| Microsoft 365 | Microsoft Graph access to OneDrive and SharePoint for films, sidecars, and reference libraries. |
| Azure | Creating or using the Azure Static Web Apps resource that hosts the site, and deploying to it. |
| Microsoft Foundry | Azure AI Speech for TTS and proposed video speech-to-text, Microsoft-Decision-1 for decisions, and an optional LLM deployment. |

Earlier hand-built work found these problems late: a delivery sign-in expired
in the middle of an upload, and an app registration could read a library but
was denied permission to create a sharing link. Each was discovered only when
the step that needed it ran.

Goals:

1. The author can see, in one place, whether each connection is ready and why
   not.
2. A feature that needs a connection that isn't ready is disabled with a
   reason, instead of failing halfway.
3. Each connection requests only the permissions its features need, and uses
   keyless Microsoft Entra ID authentication where possible.
4. The wizard never creates a resource or spends money without the author's
   explicit approval.
5. No secret is ever written to a workspace file, a project file, or a log.

## Non-goals

- The wizard doesn't manage the [live capture browser](./live-capture-browser.md)
  profile. That profile has its own sign-in and never shares tokens with the
  wizard's connections.
- The wizard doesn't grant roles or change permissions. When a permission is
  missing, it names the role or scope that's needed and who can grant it.
- The wizard doesn't delete Azure or Foundry resources.

## Intended behavior and requirements

Requirement IDs use the prefix `SET`.

### Wizard behavior

- **SET-1:** The wizard runs on first start. The author can run it again at any
  time from **Settings**.
- **SET-2:** The wizard shows each connection with one of these statuses:

  | Status | Meaning |
  | --- | --- |
  | Connected | Signed in, required permissions confirmed, and required resources found. |
  | Needs sign-in | No sign-in, or the sign-in expired. |
  | Missing permission | Signed in, but the identity lacks a permission that a feature needs. |
  | Missing resource | Signed in with permissions, but a required resource, such as a Static Web Apps resource or a model deployment, doesn't exist or isn't selected. |
  | Error | The check couldn't complete, for example because of a network failure. |

- **SET-3:** Each connection has a **Test** control that runs the connection's
  checks again and updates its status, with the failed check and the reason.
- **SET-4:** The app disables each feature whose required connection isn't
  Connected and shows the reason and a link to the connection in the wizard:

  | Feature | Required connection |
  | --- | --- |
  | Story drafting, component generation, and explanations | GitHub Copilot models, or a Microsoft Foundry LLM deployment |
  | Closed-ended decisions | Microsoft Foundry with Microsoft-Decision-1 |
  | TTS synthesis | Microsoft Foundry with Azure AI Speech |
  | Video speech transcription (Proposed) | An existing, verified Azure AI Speech resource and the author's per-analysis audio consent |
  | Site publish | Azure with a Static Web Apps resource |
  | Delivery to OneDrive or SharePoint | Microsoft 365 with a destination folder |
  | Storing projects and packs on GitHub | GitHub |
  | Cost analysis data | Azure with Cost Management read access (optional) |
  | Price fixtures | Azure Retail Prices API reachable (public; no sign-in) |

### GitHub and GitHub Copilot

- **SET-5:** The author signs in with the GitHub device flow or OAuth flow, or
  the wizard detects an existing GitHub CLI (`gh`) sign-in and offers to use
  it. The app reads a `gh` token only when it needs it and doesn't copy it to
  its own store.
- **SET-6:** The wizard confirms that the account has a GitHub Copilot
  entitlement and lists the Copilot models the account can use for
  generation.
- **SET-7:** The wizard shows which account and host are in use. It supports
  several accounts, including GitHub Enterprise hosts, and the author chooses
  one per workspace. Per-project repository creation, publishing, and transfer
  permissions are specified in the
  [project version history specification](./project-version-history-and-github-publishing.md).

### Microsoft 365

- **SET-8:** The author signs in with Microsoft Entra ID for Microsoft Graph
  access to OneDrive and SharePoint. The app uses this connection for films,
  sidecars, and reference libraries. Earlier hand-built work reached
  SharePoint through WorkIQ; whether Demo Creator calls Microsoft Graph
  directly or through WorkIQ is an open question.
- **SET-9:** The author picks a default destination folder or document
  library. The wizard confirms read access by listing the folder.
- **SET-10:** To confirm write access and sharing-link creation, the wizard
  asks for approval, uploads a small probe file with a unique name, requests a
  sharing link for it, and then deletes the probe file. If the author declines,
  write and sharing stay "not tested", and delivery stays disabled until they
  pass.
- **SET-11:** If the service denies sharing-link creation (for example with
  `logicalPermissionAccessDenied`) while read and write work, the connection
  is Connected with a warning. Delivery stays available, and the app shows
  manual sharing guidance instead of creating links. See
  [Render and delivery](./render-and-delivery.md#delivery-to-onedrive-or-sharepoint).

### Azure

- **SET-12:** The author signs in with Microsoft Entra ID and chooses a tenant
  and a subscription.
- **SET-13:** The wizard checks, at the resource group scope, that the
  identity can create or use the resource group, create or use a Static Web
  Apps resource, and deploy to it. A Contributor role at that scope is
  enough; a narrower custom role that allows the same actions is also
  accepted. The wizard names any missing action.
- **SET-14:** The wizard offers **Create Static Web App**, with a name, region,
  resource group, and plan, or **Use existing**, with a list of Static Web Apps
  resources the identity can deploy to.
- **SET-15:** The wizard optionally checks Cost Management read access, which
  the app uses only for cost data in Cost analysis surfaces. Missing access
  disables only that feature.
- **SET-16:** The wizard checks that the public Azure Retail Prices API is
  reachable. This check needs no sign-in.

### Microsoft Foundry

- **SET-17:** The author chooses an existing Microsoft Foundry resource and
  project, or creates them.
- **SET-18:** The wizard provisions or attaches Azure AI Speech for TTS with
  word-boundary events. It checks that every voice in the workspace's casts,
  including HD voices, is available in the resource's region. A future video
  transcription path must test the actual speech-to-text API, region, and
  identity permissions; a working TTS check does not prove speech-to-text is
  ready. Video analysis may use only an existing configured Speech resource.
  It does not create, deploy, or change Azure resources.
- **SET-19:** The wizard deploys or attaches Microsoft-Decision-1.
- **SET-20:** The wizard optionally deploys or attaches an LLM deployment as an
  alternative to GitHub Copilot models.
- **SET-21:** Before it deploys a model, the wizard checks the region's model
  availability and the subscription's quota, and shows the result.
- **SET-22:** The wizard prefers Microsoft Entra ID (keyless) authentication
  for Speech and model calls. It uses a key only when keyless authentication
  isn't available for that resource, and then stores the key only in the
  operating system credential store. The proposed speech-to-text check must
  verify the authentication path used by the actual transcription endpoint;
  it must not treat TTS readiness as sufficient.

### Least privilege and safety

- **SET-23:** Each connection requests only the scopes and roles that its
  enabled features need. Optional features request their permissions only
  when the author enables them.
- **SET-24:** Tokens and keys are stored only in the operating system
  credential store. They never appear in project files, workspace files, logs,
  review metadata, or error messages.
- **SET-25:** Before the wizard creates any resource, it shows a confirmation
  with the resource names, region, plan or tier, and expected cost: the Static
  Web Apps plan price, Azure AI Speech pricing for the selected voices, and
  Microsoft-Decision-1 pricing as described in the
  [AI decision layer](./ai-decision-layer.md#model-roles). Prices come from
  cited sources, as required for price fixtures.
- **SET-26:** The wizard creates nothing without the author's explicit
  approval of that confirmation.
- **SET-27:** The wizard records chosen accounts, tenant, subscription,
  resource IDs, endpoints, deployment names, and destination folders in a
  per-workspace settings file. The file contains no secrets and isn't part of
  the project source, so it isn't committed or published with a project.

### Health and drift

- **SET-28:** The app re-validates every connection when it starts, and
  re-validates the connections an operation needs before synthesis, render,
  and publish.
- **SET-29:** When a sign-in expires, the connection shows Needs sign-in with
  a single **Sign in again** action that re-authenticates in one step.
- **SET-30:** If a Microsoft 365 sign-in expires during delivery, the app
  completes the local delivery, marks the cloud copy as not verified, and
  resumes the upload after the author signs in again, as described in
  [Render and delivery](./render-and-delivery.md#delivery-to-onedrive-or-sharepoint).

## Contracts and boundaries

- **Identities.** Every connection uses the author's delegated identity. The
  first version supports no service principal or managed identity.
- **Token storage.** The operating system credential store holds tokens and
  any keys. The workspace settings file holds only identifiers.
- **Static Web Apps deployment credential.** The app fetches the deployment
  credential for a Static Web Apps resource when a deploy starts, keeps it in
  memory, and discards it when the deploy ends.
- **Feature gating.** Other components ask the wizard's connection service for
  a connection's status before they call a service. They never sign in on
  their own.
- **Ownership.** The connection service owns sign-in, token refresh, status,
  and the workspace settings file. It doesn't own the resources it creates
  after creation; the author's Azure subscription does.

## Failure and recovery

- A failed check sets the connection to Error with the failing request and
  reason. The wizard doesn't retry a resource creation automatically. If a
  creation request's outcome is uncertain, the wizard looks for the resource
  by name before it offers to create it again.
- If a probe file can't be deleted, the wizard reports its name and location
  so the author can remove it.
- If a required voice isn't available in the Speech region, the wizard names
  the voice and the regions where it's available, and keeps TTS disabled.
- If the quota is too low for a model deployment, the wizard names the quota
  and doesn't deploy.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Each connection's **Test** reports Needs sign-in when signed out, Missing permission when a required action is denied, Missing resource when a required resource is absent, and Connected when all checks pass. | Integration test per connection with test accounts set up for each state. | Planned |
| A denied sharing link (`logicalPermissionAccessDenied`) with working read and write shows Connected with a warning and manual sharing guidance. | Test with a stubbed Graph response. | Planned |
| No token, key, or secret appears in workspace files, project files, logs, or review metadata. | Scan after a full setup and a sample publish, with seeded known secrets. | Planned |
| No resource is created without an approved confirmation that shows names, region, tier, and expected cost. | Test that declines each confirmation and checks that no create request was sent. | Planned |
| Each feature whose connection isn't Connected is disabled and shows the reason. | UI test for every row of the feature table. | Planned |
| Video transcription is Ready only after its actual speech-to-text endpoint, region, identity, and supported locale pass a separate check against an existing Azure Speech resource; the check creates or changes no Azure resource. | Use a fake endpoint for readiness failures. Any separately authorized live check must use synthetic audio, not an author's media. Confirm a TTS-only resource test does not enable video transcription. | Planned |
| An existing `gh` sign-in is detected and offered, and its token isn't copied to the app's store. | Test with a signed-in GitHub CLI. | Planned |
| A cast voice unavailable in the Speech region is named and TTS stays disabled. | Test with an HD voice and a region that lacks it. | Planned |
| An expired Microsoft 365 sign-in during delivery leads to local delivery and a cloud copy marked not verified. | Test that expires the token mid-upload. | Planned |
| Connections are re-validated at start and before synthesis, render, and publish. | Test that revokes a sign-in between operations. | Planned |

## Rollout and compatibility

The wizard is part of the first version, and every other feature depends on
its connection service. Workspace settings files start at schema version 1.
A later version that needs a new permission asks for it through the wizard;
it never acquires it silently.

## Open questions and decisions

1. Should the app use a single Microsoft Entra app registration for Microsoft
   365, Azure, and Microsoft Foundry, or separate registrations with consent
   per service?
2. Should the app support service principals for continuous integration, such
   as pack fidelity tests or scheduled drift watch?
3. What is the minimum GitHub Copilot plan that gives access to the models the
   app needs, and how does the app confirm entitlement?
4. Which Static Web Apps plan does the wizard suggest by default?
5. Does the Microsoft 365 connection call Microsoft Graph directly, or go
   through WorkIQ?
6. Can an existing Azure AI Speech connection use fast speech-to-text in the
   selected region with the app's approved identity, and what per-request
   pricing and data-handling disclosure must the video analysis show?

Related decisions:
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0005](../architecture/decisions/0005-app-owned-capture-browser-profile.md),
and [ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).
