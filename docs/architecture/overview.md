# Demo Creator architecture

This overview is for contributors who design, review, or build Demo Creator.
It describes the proposed structure of the whole system: its goals,
boundaries, building blocks, main runtime flows, target deployment, shared
concepts, and decisions. The wider system remains proposed. The current
worktree includes the approved M1 authoring app; the M1 specification records
its fixture, package, and source-runtime SDK evidence and the checks that
remain open. Limited M1 decisions are approved: the logical Demo schema,
model generation with author review, YAML storage, HTTP(S) links plus PNG,
JPEG, WebP, SVG, MP4, and WebM reference files, and a Windows Electron app
using TypeScript/Node.js with the official `@github/copilot-sdk`. M1 uses
current stored Copilot sign-in and live available-model selection, without
provider fallback or token configuration. These decisions do not approve the
wider pipeline or future M2 Pack compatibility contract.

**Tailoring note.** This overview keeps all 12 arc42 sections. Because the
wider system remains proposed, it tailors them for a target system:

- Detailed requirements live in the [specifications](#specifications); this
  overview links them instead of copying them.
- Section 5 shows only the first level of building blocks. Each
  specification owns its block's internals.
- Section 6 covers representative normal, failure, and recovery scenarios,
  not every flow.
- Section 7 describes a target topology. There is no observed deployment.
- Section 10 lists quality targets with the state **Planned**. No target has
  been measured.

### Specifications

| Specification | Scope |
| --- | --- |
| [Demo authoring pipeline](../specs/demo-authoring-pipeline.md) | M1 Demo schema and authoring; later pipeline stages, capture slot, and authoring interface |
| [AI decision layer](../specs/ai-decision-layer.md) | Model roles, confidence-based autonomy, decision catalog, preference memory, and citations |
| [Product packs](../specs/product-packs.md) | Pack contents, agent-led authoring, build, drift watch, starter packs, and licensing |
| [Prototype agent](../specs/prototype-agent.md) | Project-owned Prototype authoring from exact Pack versions |
| [Sandboxed Pack agent tools](../specs/sandboxed-pack-agent-tools.md) | Host site approval, browser intake, and offline workspace tools |
| [Live capture browser](../specs/live-capture-browser.md) | App-owned profile, captures, agent loop, and safety |
| [Playback and stage mode](../specs/playback-and-stage-mode.md) | Narrated, record, and stage modes, and motion rules |
| [Render and delivery](../specs/render-and-delivery.md) | Hosted site, safe deploy, films, OneDrive and SharePoint delivery, editions, and presenter assets |
| [Quality gates](../specs/quality-gates.md) | Deterministic gates and guardrails |
| [Setup and connections wizard](../specs/setup-and-connections-wizard.md) | Copilot-required Chat/A2UI setup, connections, least privilege, and connection health |
| [Chat and agent UI](../specs/chat-and-agent-ui.md) | Product-wide no-static-form interaction contract: A2UI-driven Chat, two-way-bound Canvas, and agent awareness of edits; background job visibility |

## 1. Introduction and Goals

The approved M1 target is a Windows Electron desktop app using
TypeScript/Node.js. M1 covers project and edition authoring, references, and
review of planned story and actions only; it has no playback, Pack Builder,
capture, or publish operation. Packs, capture, and the first playable preview
belong to M2 in the [approved roadmap](../specs/milestone-roadmap.md).
The later pipeline proposes Microsoft Edge for live capture and a local FFmpeg
binary for rendering. Demo Creator has no web version in the first release.

The app turns a short brief into a polished, narrated product demo. One source
per edition compiles to a hosted interactive site with narrated, stage, and
record modes; a narrated film, as a real-time draft and a deterministic
frame-by-frame final; and presenter assets. Every screen is a faithful,
full-screen recreation of a real Microsoft product. Demo Creator generalizes a
hand-built project, the Caldova demo, which is used in these documents only as
an example.

**Stakeholders**

| Stakeholder | Needs |
| --- | --- |
| Demo author | Turn a brief into a demo quickly, steer it in plain language through chat, review and override every generated item, see all background work, and trust that gates catch timing, fidelity, and accuracy problems. |
| Presenter | A stage mode with predictable step control, zoom, and annotation, and a speaker script. |
| Viewer | A film or site that looks like the real product, with accurate claims and no dead air. |
| Pack maintainer | Faithful, testable product recreations that show when the real product changes. |
| Tenant and data owners | No unapproved changes in real tenants and no leaked identifiers or secrets. |

**Prioritized quality goals**

1. **Correctness of timing and claims:** actions fire on time, prices are
   real, and every claim is cited. See [Quality gates](../specs/quality-gates.md).
2. **Fidelity:** surfaces match the real products, measured by tests. See
   [Product packs](../specs/product-packs.md).
3. **Safety:** no unapproved mutation in real tenants, no stored secrets, no
   overwritten deliveries. See [Live capture browser](../specs/live-capture-browser.md),
   [Render and delivery](../specs/render-and-delivery.md), and
   [Setup and connections wizard](../specs/setup-and-connections-wizard.md).
4. **Reproducibility:** the same source produces the same outputs.
5. **Author efficiency:** models draft and decide where confidence allows; the
   author handles the rest.

## 2. Constraints

| Constraint | Origin |
| --- | --- |
| Screens recreate Microsoft product UI only for internal and field demos; third-party UI follows its owners' terms. | Product UI terms; see [Product packs](../specs/product-packs.md#licensing). |
| Prices match their cited API response or pricing-page value, currency, and unit; each citation records when the value was retrieved. | Accuracy requirement for customer-facing demos. |
| Final films are 2560 × 1440 at 50 fps. | Output requirement for delivered films. |
| Only one capture runs per machine at a time. | Real-time capture and headed browsers need the foreground; background windows stop repainting. |
| Microsoft-Decision-1 accepts text or JSON state and returns no rationale. | [Microsoft Learn](https://learn.microsoft.com/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision). |
| The site is hosted on Azure Static Web Apps in the first version, deployed only to the default production environment. | Delivery requirement; see [Render and delivery](../specs/render-and-delivery.md). |
| Identities are the author's delegated identities; secrets live only in the operating system credential store. | Security requirement; see [ADR 0007](./decisions/0007-connections-wizard-and-least-privilege-identities.md). |

Chosen approaches that could change, such as TypeScript on Node.js and
Playwright, aren't constraints. Section 4 lists them.

## 3. Context and Scope

```mermaid
flowchart LR
  accTitle: Demo Creator system context (proposed)
  accDescr: The author uses Demo Creator. Demo Creator calls GitHub Copilot, Microsoft Foundry, Azure AI Speech, the Azure Retail Prices API, Microsoft Graph, Azure Static Web Apps, and live product sites. Viewers and presenters use the hosted site and films.
  Author([Demo author]) --> DC[Demo Creator]
  DC --> GH[GitHub and GitHub Copilot]
  DC --> FDY[Microsoft Foundry: Decision-1, optional LLM]
  DC --> SPX[Azure AI Speech]
  DC --> PRICES[Azure Retail Prices API]
  DC --> GRAPH[Microsoft Graph: OneDrive and SharePoint]
  DC --> SWA[Azure Static Web Apps]
  DC --> LIVE[Live product sites]
  Viewer([Viewer or presenter]) --> SWA
  Viewer --> GRAPH
```

*Figure 1. Proposed system context. Arrows show who starts each exchange.*

| Neighbor | Exchange | Channel and trust boundary |
| --- | --- | --- |
| Demo author | Briefs, edits, approvals, sign-ins | Windows desktop app |
| GitHub and GitHub Copilot | M1 generation; later project repositories and packs | M1 uses the official SDK and stored Copilot sign-in under [ADR 0010](./decisions/0010-m1-electron-and-copilot-sdk.md). Later repository connections remain a [setup wizard](../specs/setup-and-connections-wizard.md#github-and-github-copilot) proposal; M1 does not use `gh` authentication fallback. |
| Microsoft Foundry | Later decisions from Microsoft-Decision-1; optional later LLM generation | HTTPS with keyless Entra ID authentication; redacted state only. Not an M1 provider or fallback. |
| Azure AI Speech | Narration text out; audio and word boundaries in | HTTPS with keyless Entra ID authentication where possible |
| Azure Retail Prices API | Price queries | Public HTTPS; no authentication |
| Microsoft Graph | Film and asset uploads, hashes, sharing links | HTTPS with the author's Entra ID sign-in |
| Azure Static Web Apps | Site deployments and live verification | Azure Resource Manager with the author's Entra ID sign-in; deployment credential held in memory |
| Live product sites | Read-only reference capture | App-owned browser profile with the author's sign-in; domain allowlist; see the [live capture browser](../specs/live-capture-browser.md) |
| Viewer or presenter | Hosted site and delivered films | Azure Static Web Apps built-in authentication; any signed-in Microsoft account user by default, with no separate allowlist unless the team later restricts access; OneDrive or SharePoint sharing |

Outside the scope: real product APIs during a demo, video editing outside the
choreography model, and permission management in any tenant.

## 4. Solution Strategy

| Goal | Approach | Trade-off | Decision |
| --- | --- | --- | --- |
| Outputs agree | One source per edition compiles to the site, the film, and presenter assets. | A stricter data model; no hand edits to films. | [ADR 0001](./decisions/0001-single-source-story-compiles-to-site-and-film.md) |
| M1 project authoring | A local `demo.yaml` holds the approved logical schema, with project references and edition plans. | One save boundary; needs safe YAML parsing and is not suited to concurrent edits. | [ADR 0009](./decisions/0009-m1-project-file-layout.md) |
| Project version history (Proposed M1c) | One local Git repository per physical project folder; autosave writes validated files, and explicit named checkpoints record versions. GitHub publishing is a separate, author-approved remote action. | Requires a bounded file allowlist, host-scoped credentials, public-repository confirmation, and conflict-safe restore/pull; retained media stays local in the first version. | [ADR 0013](./decisions/0013-project-version-history-and-github-publishing.md) |
| M1 desktop and model access | Windows Electron with TypeScript/Node.js and the official Copilot SDK; stored Copilot sign-in and live available-model selection only. | Requires compatible Windows packaging and verified SDK controls; no provider fallback or token configuration. | [ADR 0010](./decisions/0010-m1-electron-and-copilot-sdk.md) |
| M1 story planning | A model drafts only from `project.description`, fixed system instructions, and the M1 output schema; the author reviews and explicitly accepts a separate candidate before it replaces a saved plan. | No other project or edition data enters generation. Marking the saved plan reviewed remains a separate author action. | [M1 draft flow](../specs/demo-authoring-pipeline.md#m1-model-draft-and-author-review) |
| Fast, controlled AI | LLMs generate; Microsoft-Decision-1 makes closed-ended calls with confidence bands. | Depends on a Foundry deployment; thresholds need labeled data. | [ADR 0002](./decisions/0002-llm-generation-with-decision-model-control.md) |
| Trustworthy quality | Deterministic gates are final; models explain and propose. | Some properties need careful measures. | [ADR 0003](./decisions/0003-deterministic-gates-are-authoritative.md) |
| Fidelity | Packs built from live captures and graded by tests. | Capture and test infrastructure. | [ADR 0004](./decisions/0004-packs-built-from-live-product-captures.md) |
| Reliable capture | An app-owned Microsoft Edge profile controlled by Playwright or CDP. | Profile management and safety controls. | [ADR 0005](./decisions/0005-app-owned-capture-browser-profile.md) |
| Same motion everywhere | Frame-driven motion on a clock interface with a virtual cursor. | Custom animation loop. | [ADR 0006](./decisions/0006-frame-driven-zoom-and-virtual-cursor.md) |
| Safe access | A connections wizard with least-privilege delegated identities. | More consent steps. | [ADR 0007](./decisions/0007-connections-wizard-and-least-privilege-identities.md) |
| Steer in plain language | Chat with A2UI cards from a trusted catalog, plus canvases that the agent and author share. | Catalog and canvas contracts to maintain; A2UI is still evolving. | [ADR 0008](./decisions/0008-chat-with-a2ui-surfaces-and-canvases.md) |

The M1 desktop and model integration choices are accepted in ADR 0010.
Generation runs with an app-owned empty working directory and
`availableTools: []`, without built-in MCP servers, discovered configuration
or skills, hooks, additional instructions or instruction files, memory,
retrieval, attachments, or prior conversation context. The implementation must preserve
stored Copilot sign-in while preventing token/environment/`gh` fallback.
Inspect the actual SDK API during implementation rather than inventing control
options. If the required credential or context boundary cannot be enforced,
block generation rather than relax it.

SDK tool and prompt controls are not an OS sandbox. They do not isolate the
runtime's process, filesystem, or network permissions. See the
[M1 context boundary](../specs/demo-authoring-pipeline.md#m1-copilot-connection-and-context-boundary).
The wider TypeScript code-sharing approach, FFmpeg rendering, and AI/setup
alternatives remain later proposals; they do not add a provider or full agent
runtime to M1.

## 5. Building Block View

```mermaid
flowchart TB
  accTitle: Demo Creator building blocks (proposed)
  accDescr: The authoring UI uses the project store, pipeline orchestrator, AI decision layer, gate engine, and connection service. The chat agent uses the A2UI renderer, canvas host, job monitor, AI decision layer, and project store. The pipeline orchestrator uses the TTS adapter, timing engine, player runtime, render worker, and publisher. Packs feed the player runtime. The capture browser feeds the pack builder and claim registry.
  UI[Authoring UI] --> STORE[Project store]
  UI --> ORCH[Pipeline orchestrator]
  UI --> CONN[Connection service]
  UI --> CHAT[Chat agent]
  CHAT --> A2UI[A2UI renderer and catalog]
  CHAT --> CANVAS[Canvas host]
  CHAT --> JOBS[Job monitor]
  CHAT --> AI
  CHAT --> STORE
  CANVAS --> STORE
  JOBS --> ORCH
  ORCH --> TTS[TTS adapter]
  ORCH --> TIME[Timing engine]
  ORCH --> GATE[Gate engine]
  ORCH --> AI[AI decision layer]
  ORCH --> RENDER[Render worker]
  ORCH --> PUB[Publisher]
  RENDER --> PLAYER[Player runtime]
  PLAYER --> PACKS[Pack registry]
  BUILDER[Pack builder and drift watch] --> PACKS
  BUILDER --> CAP[Capture browser]
  AI --> CAP
  RENDER --> SLOT[Capture slot]
  CAP --> SLOT
```

*Figure 2. Proposed first-level building blocks. Arrows show dependencies, not
message order.*

| Block | Responsibility | Owns | Specification |
| --- | --- | --- | --- |
| Authoring UI | Wizard, storyboard, timeline, surface studio, capture panel, preview, gates panel, decisions inbox, publish screen, and setup wizard | UI state only | [Pipeline](../specs/demo-authoring-pipeline.md#authoring-interface) |
| Project store | Reads and writes project source with schema versions | Briefs, casts, stories, choreography, fixtures, references, run settings, preference rules | [Pipeline](../specs/demo-authoring-pipeline.md#contracts-and-boundaries) |
| Pipeline orchestrator | Runs stages, tracks input and output hashes, invalidates stale outputs | Stage records | [Pipeline](../specs/demo-authoring-pipeline.md#pipeline-stages) |
| TTS adapter | Synthesizes narration, records word boundaries, pads verified silence | Audio, boundary evidence, captions | [Pipeline](../specs/demo-authoring-pipeline.md#pipeline-stages) |
| Timing engine | Resolves anchors and lays out the timeline | Timeline | [Pipeline](../specs/demo-authoring-pipeline.md#pipeline-stages) |
| Gate engine | Computes every gate and records results | Gate definitions, thresholds, results | [Quality gates](../specs/quality-gates.md) |
| AI decision layer | LLM generation, decision calls, confidence policy | Decision records, preference rules, claim registry | [AI decision layer](../specs/ai-decision-layer.md) |
| Player runtime | Plays editions in narrated, record, and stage modes on a real or virtual clock | Cursor, zoom, stage steps, annotations | [Playback](../specs/playback-and-stage-mode.md) |
| Pack registry | Supplies versioned packs to editions | Installed packs and locks | [Product packs](../specs/product-packs.md) |
| Pack builder and drift watch | Builds and grades components; detects product changes | Build and drift reports | [Product packs](../specs/product-packs.md#pack-builder) |
| Capture browser | Read-only live capture with takeover, redaction, and audit | Browser profile, allowlist, audit log | [Live capture browser](../specs/live-capture-browser.md) |
| Render worker | Quick drafts and final renders; sidecars and contact sheets | Films and sidecars | [Render and delivery](../specs/render-and-delivery.md#films) |
| Capture slot | Machine-wide lock for captures | Slot state | [Pipeline](../specs/demo-authoring-pipeline.md#capture-slot) |
| Publisher | Git-based deploy, live verification, OneDrive and SharePoint delivery, redeploy from a known-good commit | Published versions | [Render and delivery](../specs/render-and-delivery.md) |
| Connection service | Sign-in, token refresh, connection status, workspace settings | Workspace settings file; credential store entries | [Setup wizard](../specs/setup-and-connections-wizard.md) |
| Chat agent | Receives author messages, triages them, and acts through typed edit operations as diffable change sets | Conversations, change sets, chat audit log | [Chat and agent UI](../specs/chat-and-agent-ui.md#chat-steering) |
| A2UI renderer and catalog | Validates and renders agent UI from the trusted Demo Creator catalog; binds actions only to allowlisted functions | Component catalog, schemas, function allowlist | [Chat and agent UI](../specs/chat-and-agent-ui.md#a2ui-in-the-conversation) |
| Canvas host | Opens canvas instances, runs declared canvas actions, and shows agent changes | Canvas instances and their state | [Chat and agent UI](../specs/chat-and-agent-ui.md#canvases) |
| Job monitor | Tracks every long-running job, shows progress, and detects stalls | Job status and progress events | [Chat and agent UI](../specs/chat-and-agent-ui.md#agent-and-session-visibility) |

## 6. Runtime View

**M1: Model draft to author-reviewed plan.**

1. The app starts the official SDK runtime, checks stored Copilot sign-in with
   `getAuthStatus`, and obtains the live model choices with `listModels`.
   The author selects an available model. A failed connection or model listing
   blocks generation only; there is no provider, token, or `gh` fallback.
2. The author requests generation through a fresh SDK session using only
   `project.description`, fixed system instructions, and the M1 output
   schema. No other project or edition data enters the request, including
   names, edition descriptions, references, paths, attachments, or the
   serialized project.
3. The app validates the candidate and shows it for review without changing
   the saved plan. The author can discard it.
4. Explicit **Accept draft** saves the candidate through the project store as
   `draft`. Replacing an existing plan requires reviewing that replacement;
   a changed current plan needs renewed acceptance.
5. The author separately marks the saved plan reviewed. A request, output
   validation, or save failure preserves the last good saved plan and review
   state. Manual editing remains available when generation is unavailable.

This M1 flow does not run later stages or establish a chat/agent runtime.
The following scenarios describe later pipeline proposals.

**Scenario 1: Brief to quick draft (normal).**

1. The author completes the brief and cast wizard. The connection service
   confirms that generation, decisions, and TTS connections are ready.
2. The AI decision layer drafts cues and actions with an LLM. Microsoft-Decision-1
   grades each cue with the narration and action-plan rubrics. Middle-confidence
   results go to the decisions inbox.
3. The TTS adapter synthesizes changed cues and records word boundaries.
4. The timing engine lays out the timeline. The gate engine runs preflight on
   the virtual clock.
5. The render worker acquires the capture slot, records record-mode playback in
   real time, and assembles the draft with FFmpeg. Gate failures go into the
   review metadata.

**Scenario 2: Final render and publish (normal).**

1. The gate engine confirms that every blocking gate passes.
2. The render worker acquires the capture slot and renders frame by frame on
   the virtual clock, then encodes and runs output gates.
3. The publisher re-validates the Azure and Microsoft 365 connections, backs up
   the live site, composes the deployment with other editions carried over,
   checks that the live manifest hasn't changed, deploys to production, and
   verifies the live site.
4. The publisher uploads films and sidecars as new files and compares hashes.

**Scenario 3: Late anchor found in preflight (failure and recovery).**

1. An edited narration ends before an action's anchor. The gate engine fails
   GATE-G-2 and the edition can't be rendered as a final.
2. An LLM explains the failure and proposes a new anchor phrase.
3. The author accepts the proposal; the timing engine and gate engine run
   again; the gate passes.

**Scenario 4: Capture needs a mutation (failure and recovery).**

1. The capture agent's next action is a **Create** button.
   Microsoft-Decision-1 classifies it as mutate.
2. The capture browser pauses and asks for approval in the capture panel. The
   audit log records the request.
3. The author denies it. The loop stops, records the denial, and offers
   takeover.

**Scenario 5: Live-site drift, failed verification, or sign-in expires during
delivery (failure and recovery).**

1. The publisher compares the live site with the expected manifest for the
   Git commit in the currently published version record and reports any
   drift. The report does not block deployment. If verification fails, the
   author can rebuild and redeploy from a known-good Git commit.
2. In a separate case, the Microsoft 365 sign-in expires mid-upload. The
   publisher completes local delivery, marks the cloud copy as not verified,
   and resumes missing uploads after the author signs in again.

**Scenario 6: Chat-driven change with a stalled job (normal, failure, and
recovery).**

1. The author writes "zoom sucks in stage mode" in chat. Microsoft-Decision-1
   triages it as a change request in the stage mode category for the
   technical edition. Confidence is middle, so a ChoiceSet card asks the
   author to confirm; the author confirms.
2. An LLM agent proposes a change set to the stage zoom settings through the
   typed edit operations. The chat shows the diff, and the author keeps it.
3. The agent opens a live preview canvas in stage mode with `setMode(stage)`
   so the author can try the zoom. The author adjusts a value directly in the
   canvas; the agent sees the edit in its next turn.
4. The author asks for a new quick draft. A ProgressCard appears in chat and
   in the jobs panel. The render worker stops sending progress, and the agent
   posts a stall report within 60 s without being asked, with options to
   cancel or retry.
5. The author asks to publish. The agent shows an ApprovalCard with the
   resource name, region, and cost. The publish runs only after approval, and
   the audit log records the message, decision, change set, and approval.

## 7. Deployment View

This is a target topology. Nothing is deployed.

For M1, the Windows workstation runs only the Electron authoring workspace,
YAML project store, reference previews, and official SDK generation integration.
The SDK uses its bundled Windows runtime and current stored Copilot sign-in.
The research baseline is v1.0.28 at commit
`fa108e71ee3025663e0dac20f2a071055d3a6b14`, with Node.js requirement
`^20.19 || >=22.12`; the selected Electron build and packaged runtime must be
checked during implementation. See ADR 0010 for sources. The other services
and workers below belong to later pipeline proposals.

| Node | Runs | Notes |
| --- | --- | --- |
| Author's Windows workstation | Windows desktop app with the project store, pipeline orchestrator, timing and gate engines, render worker, capture slot, Microsoft Edge capture browser, connection service, and local FFmpeg binary | Holds project source, the app-owned browser profile, and the operating system credential store. |
| Microsoft Foundry resource (author's subscription) | Microsoft-Decision-1 deployment, Azure AI Speech, optional LLM deployment | Created or attached by the [setup wizard](../specs/setup-and-connections-wizard.md#microsoft-foundry). |
| Azure Static Web Apps resource (author's subscription) | Hosted site with editions at sub-paths | Default production environment only. |
| OneDrive or SharePoint | Delivered films, sidecars, and presenter assets | Destination chosen in the setup wizard. |
| GitHub | Project repositories, packs, and Copilot models | Account and host chosen in the setup wizard. |

**Identity and secrets.** M1 delegates stored Copilot sign-in handling to the
official SDK; the app neither copies that credential into its settings nor
accepts token configuration. The runtime environment must prevent token and
`gh` fallback without removing the stored sign-in. Later service calls use the
author's delegated identity. Tokens live in the operating system credential
store; the per-workspace settings file holds identifiers only. See
[ADR 0007](./decisions/0007-connections-wizard-and-least-privilege-identities.md).

## 8. Crosscutting Concepts

- **Content hashing and provenance.** Every stage output records its input
  hashes. Films, site builds, and review metadata carry the source hash.
  Captures carry URL, time, viewport, DPR, and product build.
- **Clock interface.** All motion reads a real-time or virtual clock. See
  [ADR 0006](./decisions/0006-frame-driven-zoom-and-virtual-cursor.md).
- **Stable targets.** Choreography addresses elements only through
  `data-demo-target` values that packs declare.
- **Deterministic authority.** Gates decide measurable facts; decisions add
  findings and propose fixes. See
  [ADR 0003](./decisions/0003-deterministic-gates-are-authoritative.md).
- **Confidence policy.** Every closed-ended decision acts, asks, or blocks by
  its confidence band. See
  [AI decision layer](../specs/ai-decision-layer.md#confidence-based-autonomy).
- **Identity, secrets, and connections.** Delegated, least-privilege,
  keyless where possible; tokens only in the operating system credential
  store; status checked before each dependent feature. See the
  [setup wizard](../specs/setup-and-connections-wizard.md#least-privilege-and-safety).
- **Redaction and audit.** Captures and decision state are redacted, and the
  capture browser audits every step. See
  [Live capture browser](../specs/live-capture-browser.md#safety).
- **Citations.** Every claim links a source or is flagged. See
  [AI decision layer](../specs/ai-decision-layer.md#citations).
- **Edition isolation.** Each edition has its own source, assets, names, and
  links. See [Render and delivery](../specs/render-and-delivery.md#editions).
- **No overwrite.** Deliveries create new files.
- **Git-based recovery.** The committed demo content is the source of truth.
  The publisher reports live-site drift and can rebuild and redeploy from a
  known-good Git commit. See
  [Render and delivery](../specs/render-and-delivery.md#safe-deploy).
- **Agent UI as data.** Agents show UI only as A2UI data from a trusted
  catalog, bound to allowlisted typed functions; the client never runs agent
  code. Chat, canvases, and editors share one write path, the typed edit
  operations, and every mutating action needs an approval card. See
  [ADR 0008](./decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
- **Visible background work.** Every long-running job has a progress card and
  a jobs panel entry, and stalls are reported proactively. See
  [Chat and agent UI](../specs/chat-and-agent-ui.md#agent-and-session-visibility).

## 9. Architecture Decisions

| ADR | Decision | Status |
| --- | --- | --- |
| [ADR 0001](./decisions/0001-single-source-story-compiles-to-site-and-film.md) | Compile one story source to the interactive site and the film | Proposed |
| [ADR 0002](./decisions/0002-llm-generation-with-decision-model-control.md) | Generate content with language models and make closed-ended calls with a decision model | Proposed; generation model routing amendment accepted |
| [ADR 0003](./decisions/0003-deterministic-gates-are-authoritative.md) | Treat deterministic gates as authoritative | Proposed |
| [ADR 0004](./decisions/0004-packs-built-from-live-product-captures.md) | Build product packs from live product captures | Proposed; ADR 0017 gallery preview amendment accepted |
| [ADR 0005](./decisions/0005-app-owned-capture-browser-profile.md) | Capture live references with an app-owned browser profile | Proposed |
| [ADR 0006](./decisions/0006-frame-driven-zoom-and-virtual-cursor.md) | Drive zoom and cursor motion from frames on a virtual clock | Proposed |
| [ADR 0007](./decisions/0007-connections-wizard-and-least-privilege-identities.md) | Connect services through a wizard with least-privilege identities | Wider connection architecture Proposed; Copilot setup prerequisite Accepted; implementation and acceptance Planned |
| [ADR 0008](./decisions/0008-chat-with-a2ui-surfaces-and-canvases.md) | Steer demos through chat with A2UI surfaces and canvases | Accepted for bounded M1b, bounded A2UI amendments, the product-wide no-static-form interaction model, the Copilot setup prerequisite, [shared state and wait-for-Send](./decisions/0008-chat-with-a2ui-surfaces-and-canvases.md#shared-task-state-and-send-policy--accepted), and [conversation ownership and Canvas routing](./decisions/0008-chat-with-a2ui-surfaces-and-canvases.md#conversation-ownership-and-canvas-routing--accepted); [synchronization mechanisms](./decisions/0008-chat-with-a2ui-surfaces-and-canvases.md#task-state-synchronization--proposed) and other wider capabilities remain Proposed |
| [ADR 0009](./decisions/0009-m1-project-file-layout.md) | Store M1 projects in a local YAML file; replaces the unapproved JSON proposal | Accepted for M1 YAML storage; implementation and fixture tests are present; full UI acceptance remains open |
| [ADR 0010](./decisions/0010-m1-electron-and-copilot-sdk.md) | Use Windows Electron/TypeScript/Node.js and the official Copilot SDK for description-only M1 drafting | Accepted for the explicit M1 desktop and generation choices; package and fake-SDK checks pass; live SDK and full UI acceptance remain open |
| [ADR 0011](./decisions/0011-bounded-resource-context-and-enrichment.md) | Supply bounded resource representations with purpose-specific story consent and default-ON metadata enrichment | Accepted 2026-11-05 for the prior resource architecture and PIPE-RESOURCE-12; the two-stage reference, image-annotation, and authenticated-capture amendments remain Proposed |
| [ADR 0012](./decisions/0012-local-composer-dictation.md) | Transcribe composer dictation through a main-owned local process | Accepted; Foundry Local implementation and initial speech evidence are in the worktree |
| [ADR 0013](./decisions/0013-project-version-history-and-github-publishing.md) | Give each project explicit local Git history | Proposed; local checkpoints and GitHub publishing remain unimplemented and require separate approval |
| [ADR 0014](./decisions/0014-authenticated-reference-capture.md) | Capture authenticated references through a WebView2 host in Electron | Accepted 2026-11-05 for the Windows native host boundary and fixture-only first implementation slice, using the documented SSO API for later connections; full authenticated capture remains Proposed; native acceptance, real-site/Send, and package/release gates remain open; Edge app mode remains a fallback proposal |
| [ADR 0015](./decisions/0015-windows-video-tool-path-boundary.md) | Validate local video-tool paths and the fixed WinGet alias with an independent Windows-only Node-API helper | Proposed; native implementation, package checks and acceptance remain Planned |
| [ADR 0016](./decisions/0016-local-portable-permission-policy.md) | Evaluate scoped permissions locally with portable OPA/Rego policy | Accepted, including inline approval and the Pack-preview-specific gate; implementation evidence is tracked in the shared-permissions specification |
| [ADR 0017](./decisions/0017-isolated-pack-preview-helper.md) | Show an isolated interactive Pack gallery | Accepted; isolated Pack preview production runtime accepted on 2026-11-18 after packaged Windows native acceptance. Full M2, release, and deployment remain Planned |
| [ADR 0018](./decisions/0018-pack-authoring-in-shared-workspace.md) | Author Packs with shared chat controls and canvases | Accepted; aligned with ADR 0008's product-wide A2UI/two-way Canvas contract; browser-canvas placement superseded by ADR 0020; implementation and validation remain Planned |
| [ADR 0019](./decisions/0019-main-owned-live-browser-control.md) | Control an explicitly shared WebView2 page with Playwright over loopback CDP | Accepted; implementation validation and packaged-app acceptance remain Planned |
| [ADR 0020](./decisions/0020-shared-browser-workspace-pane.md) | Keep the live browser in a shared workspace pane | Accepted on 2026-11-11; implementation and acceptance remain Planned |
| [ADR 0021](./decisions/0021-icon-only-pack-collections.md) | Represent icon-only Packs as asset collections, including [full-library intake from a shared page](../specs/product-packs.md#full-library-intake-from-a-shared-browser-page) | Accepted on 2026-11-19 for the local design (PACKFMT-15–18 and local PACK-43). PACKFMT-19 and Demo asset bindings remain Proposed. Implementation, tests, live acceptance, and deployment remain Planned. |
| [ADR 0022](./decisions/0022-mxc-sandboxed-pack-agent-tools.md) | Run [Pack agent workspace and icon packaging tools](../specs/sandboxed-pack-agent-tools.md) in offline MXC processes | Accepted |
| [ADR 0023](./decisions/0023-resource-authoring-in-shared-workspace.md) | Author project Resources with shared Chat, Canvas, and Browser tools | Proposed |
| [ADR 0024](./decisions/0024-agent-led-pack-creation-and-single-source-approval.md) | Lead [Pack creation](../specs/product-packs.md#pack-37--gather-and-confirm-scope-in-pack-chat) from Chat, with [one approval per site per Pack](../specs/sandboxed-pack-agent-tools.md#host-tools-and-site-approval) and [stable cards](../specs/chat-and-agent-ui.md#pack-choice-and-approval-cards-proposed). The [site approval amendment](./decisions/0024-agent-led-pack-creation-and-single-source-approval.md#amendment-site-approval-by-registrable-domain) defines a site by its registrable domain and limits embedded frame reads. | Proposed; site approval amendment Accepted on 2026-11-26; acceptance Planned |
| [ADR 0025](./decisions/0025-pack-browser-viewport-images.md) | Send [shared Pack browser viewport images](../specs/sandboxed-pack-agent-tools.md#pack-46--read-the-shared-browser-viewport) to the active model request | Proposed; acceptance Planned |
| [ADR 0026](./decisions/0026-pack-assets-record-source-only.md) | Make [prototype Packs](../specs/product-packs.md#simplified-pack-flow) ready after build | Proposed; acceptance Planned; publishing clause superseded by [ADR 0033](./decisions/0033-exchange-immutable-pack-versions.md) |
| [ADR 0027](./decisions/0027-reusable-browser-session-and-canvas.md) | Use [one Browser session and canvas](../specs/live-capture-browser.md#cap-27-reusable-browser-session-and-canvas--proposed) across Packs, Projects, and future features | Accepted; implementation covered offline; packaged acceptance Planned |
| [ADR 0028](./decisions/0028-linked-file-icon-sources-and-byte-host-recording.md) | Download [linked-file icon sources](../specs/sandboxed-pack-agent-tools.md#linked-file-icon-sources) by learning the byte address from one file page; permit only byte hosts that an approved page loaded | Accepted; acceptance Planned |
| [ADR 0029](./decisions/0029-bounded-tools-for-download-based-icon-sources.md) | Use bounded tools to fetch, inspect, and import [download-based icon sources](../specs/sandboxed-pack-agent-tools.md#download-based-icon-sources) | Proposed; acceptance Planned |
| [ADR 0030](./decisions/0030-separate-component-pack-agent-with-shared-tools.md) | Give the [Component Pack agent](../specs/product-packs.md#component-pack-agent) dedicated instructions and skills while sharing host tools. Use the snapshot tool's read-only mode for [page and form layout capture](./decisions/0030-separate-component-pack-agent-with-shared-tools.md#amendment-page-and-form-layout-capture). Count [automatically masked agent captures](./decisions/0030-separate-component-pack-agent-with-shared-tools.md#amendment-automatic-masking-of-agent-captures) as reviewed for coverage and fidelity. | Accepted; amendments accepted on 2026-11-26 and 2026-11-27; acceptance Planned |
| [ADR 0031](./decisions/0031-versioned-component-pack-consumer-contract.md) | Give the prototype-building agent a [versioned consumer manifest and reusable React templates](../specs/product-packs.md#pack-54--pack-consumer-contract) in the same Component Pack. | Accepted on 2026-11-27; acceptance Planned |
| [ADR 0032](./decisions/0032-pin-local-pack-dependencies.md) | Let Component Packs [pin accepted local icon Packs](../specs/product-packs.md#pack-55--pack-to-pack-dependencies) and bundle every icon from each pin. | Accepted and amended on 2026-11-27; acceptance Planned |
| [ADR 0033](./decisions/0033-exchange-immutable-pack-versions.md) | Exchange exact accepted Pack versions as ZIP files and GitHub commits. | Accepted on 2026-11-27; acceptance Planned |
| [ADR 0034](./decisions/0034-persistent-all-sites-pack-browser-access.md) | Store one shared [Tool permissions → Allow all](../specs/scoped-permissions.md#perm-11--shared-tool-permissions-allow-all-proposed) host preference covering browser access and tool approvals, separate from **Interactive / Plan / Autopilot** modes and controlled by in-chat menu and slash commands. | Proposed on 2026-11-29; acceptance Planned |
| [ADR 0035](./decisions/0035-native-sdk-child-agent-tasks.md) | Run [Project child agent tasks](../specs/chat-and-agent-ui.md#conversation-ownership-and-canvas-routing--accepted) through the Copilot SDK session task API behind one main-process adapter, not A2A. Use [one persistent, resumable SDK session per Project](./decisions/0035-native-sdk-child-agent-tasks.md#amendment-persistent-and-resumable-sessions). | Decision and session resume amendment accepted on 2026-11-30; acceptance Planned |
| [ADR 0036](./decisions/0036-chief-director-owner-routing.md) | Route fresh Chief Director requests through existing Project and Pack owners. Keep the display timeline out of model input. | Accepted; acceptance Planned |
| [ADR 0037](./decisions/0037-project-board-queues.md) | Keep one [Task board queue](../specs/chat-and-agent-ui.md#board-managed-project-queue) per Project. Run eligible tickets in separate Project-owned sessions, including in parallel within one Project. Share admission with Director Send and keep Stop with the owning Project. | Accepted; acceptance Planned |
| [ADR 0038](./decisions/0038-app-owned-working-file-snapshots.md) | Edit app-owned Project and Pack working snapshots, not immutable bases or Git worktrees. | Proposed; acceptance Planned |
| [ADR 0039](./decisions/0039-managed-project-import.md) | Import supported Projects and declared local assets into a managed destination without changing identity. | Proposed; acceptance Planned |
| [ADR 0040](./decisions/0040-chief-director-admission.md) | Let the Chief Director coordinate requests and report owner progress. Main enforces start, queue, and permission rules. | Accepted; acceptance Planned |
| [ADR 0041](./decisions/0041-director-creation-before-owner-routing.md) | Confirm creation and disclosed work in Director. Commit through the owner service and track each confirmed start through Director admission. | Proposed; acceptance Planned |
| [ADR 0042](./decisions/0042-director-worker-sessions.md) | Run Project and Pack workers in isolated Director sessions. Director handles Library functions directly. | Accepted; acceptance Planned |
| [ADR 0043](./decisions/0043-prototype-workspace-owner.md) | Keep Prototypes in their Project and run the Prototype agent as a native Project child task. | Accepted; acceptance Planned |
| [ADR 0044](./decisions/0044-background-pack-agent-browser.md) | Keep eligible Pack agent browsing active when the Browser pane is hidden. Show the live session in **Active work**. | Proposed; acceptance Planned |
| [ADR 0045](./decisions/0045-sandbox-file-downloads-and-archive-extraction.md) | Run app-managed file downloads and archive extraction in a sandbox. Main owns approval and imports validated output. | Accepted; acceptance Planned |
| [ADR 0046](./decisions/0046-verify-component-pack-usability-before-completion.md) | Require a fresh Project agent to build a flow from the Component Pack. Main checks the result before completion. | Proposed; acceptance Planned |
| [ADR 0047](./decisions/0047-add-custom-models-to-copilot-sessions.md) | Register the selected custom model as an additive provider without replacing Copilot sign-in. | Proposed; acceptance Planned |
| [ADR 0048](./decisions/0048-use-decision-model-in-pack-browser-tool.md) | Use Foundry Decision-1 inside a bounded Pack Browser tool. Keep the main agent and deterministic checks in charge. | Proposed; acceptance Planned |
| [ADR 0050](./decisions/0050-pin-prototype-preview-for-demos.md) | Pin each Prototype-backed Edition to one applied version and use its offline preview as the demo stage. | Proposed; acceptance Planned |
| [ADR 0051](./decisions/0051-render-the-pinned-stage-with-timed-speech.md) | Export the reviewed Stage as a local MP4, with optional actions timed to Azure Speech audio. | Proposed; acceptance Planned |

## 10. Quality Requirements

| Scenario | Context and stimulus | Affected block and response | Measure | Verification state |
| --- | --- | --- | --- | --- |
| M1 generation isolation | An author requests a draft | SDK integration excludes tools, discovered context, and all project data except `project.description`; uses fixed system instructions, the output schema, stored Copilot sign-in, and the selected live-listed model | No token/environment/`gh` or provider fallback; candidate stays separate until acceptance; failures preserve saved state. SDK controls are not an OS sandbox. | Partial: fake-SDK tests cover request and configuration controls; source-runtime auth and live model listing pass; generation remains unverified |
| Timing accuracy | Preflight on the virtual clock after any edit | Gate engine checks every action | Each action fires once, in order, with drift under 100 ms | Planned |
| No dead air | Timeline layout of any cue | Timing and gate engines | No idle period over 5 s unless the cue describes the held screen | Planned |
| Cap compliance | Final render request | Gate engine | Runtime at or under the edition's cap | Planned |
| Stage control | Presenter presses the Right arrow key | Player runtime | Every press changes the screen; one press buffered during animation | Planned |
| Smooth zoom | Presenter presses Z | Player runtime | Zoom scale strictly increases over 0–600 ms; settles in about 750 ms; cursor doesn't move | Planned |
| Cursor continuity | Any glide, zoom, or ease-back | Player runtime | No cursor jump over 2 px between frames outside a planned glide | Planned |
| Fidelity | Pack surface compared with its reference | Pack builder and fidelity tests | Computed styles match captured reference measurements (current examples: 14 px body, 32 px controls, 24 px semibold blade titles); icons byte-identical | Planned |
| Price accuracy | Price fixture displayed | Gate engine | Matches the cited API or pricing-page value, currency, and unit; citation records retrieval time | Planned |
| Page-reference privacy | A request includes a public or signed-in page | WebView2 host, redaction review, chat dispatch | Capture stays local until redaction review and explicit **Send with reviewed page**; cookies, tokens, browser storage, and raw tenant/subscription IDs never leave the device | Planned; completed spike evidence does not close ADR 0014's product-host decision or privacy acceptance |
| Safe capture | Capture agent proposes a mutation | Capture browser | No mutation without approval | Planned |
| Git-based recovery | Live site differs from the expected manifest for the currently published Git commit | Publisher | Drift is reported but does not block deployment; recovery rebuilds from a known-good commit | Planned |
| Project history safety | Author saves a version, restores an earlier version, or pulls remote changes | Project store and Git service | Only validated allowlisted files are committed; restore and pull preserve autosaved work and require review for conflicts; public creation requires explicit confirmation | Planned |
| Secret hygiene | Full setup and publish | Connection service and all blocks | No token or key in any workspace file, project file, log, or chat message | Planned |
| Job visibility | A render, capture, or publish starts, then stops reporting progress | Job monitor and chat agent | Progress visible within 2 s of start; stall reported within 60 s of the last progress event | Planned |
| Safe agent UI | The agent sends an unknown component or an unlisted function binding | A2UI renderer | Renders as escaped text; nothing runs | Planned |
| Decision latency | Capture agent loop step | AI decision layer | Target unknown; to be set after measuring Demo Creator decisions | Planned (target is a known gap) |

## 11. Risks and Technical Debt

| Priority | Risk | Impact | Next action |
| --- | --- | --- | --- |
| 1 | Microsoft product UI terms may require a smaller viewer group. | The default sign-in rule may need more limits. | Confirm terms; restrict access only if required. See [Render and delivery](../specs/render-and-delivery.md#hosted-site). |
| 2 | Decision thresholds are unknown, and vendor-reported speed and calibration aren't measured on Demo Creator decisions. | More inbox items; possible wrong auto-acts if thresholds are set too low. | Label examples per catalog entry before enabling auto-act. |
| 3 | Live products change often. | Packs drift and fidelity drops. | Define drift watch frequency per pack. |
| 4 | Action classification in the capture browser can be wrong. | An unapproved change in a real tenant. | Treat uncertain actions as mutations; investigate a network-level write guard. |
| 5 | Frame-identical final renders across machines aren't established. | Reproducibility limited to one machine. | Test renders on two machines with the same build. |
| 6 | HD voices can report word boundaries past the WAV end. | Timing errors at cue ends. | Verified zero padding rule in the [pipeline](../specs/demo-authoring-pipeline.md#pipeline-stages). |
| 7 | A future web version's capture and render location is undefined. | Feature gaps if a web version is added. | Decide in a future ADR. |
| 8 | Sign-ins expire during long operations. | Interrupted delivery. | Re-validate before operations; degrade to local delivery. |
| 9 | A2UI 1.0 is a Release Candidate, and the full bounded renderer acceptance is not complete. | Users could mistake a candidate protocol or a partial implementation for stable, complete support. | Keep the upstream status visible; pin schemas and fixtures, validate the app catalog, and finish renderer/action tests before claiming full support. See [Chat and agent UI](../specs/chat-and-agent-ui.md#a2ui-in-the-conversation). |
| M1 prerequisite | The actual SDK controls and packaged Windows runtime are not yet validated. | Authentication fallback or discovered context could violate the accepted M1 boundary; packaging could block generation. | The implementation owner must inspect the SDK API, verify stored-sign-in preservation and context exclusion, and test the packaged runtime. Block generation if a required boundary cannot be enforced; see [ADR 0010](./decisions/0010-m1-electron-and-copilot-sdk.md). |

## 12. Glossary

| Term | Definition |
| --- | --- |
| A2UI | Agent-to-User Interface, an open protocol in which an agent describes UI as declarative, streaming JSON and the client renders it from a trusted component catalog. |
| Action | One step of choreography, such as a click, type, select, scroll, Alt+Tab, zoom, hover, or hold. |
| Anchor | The point on a cue's audio clock where an action starts: a narration phrase or a fraction from 0 to 1. |
| Canvas | A persistent side-panel editor next to the chat, with a declared input schema and actions, that the agent and the author both use. |
| Capture slot | A machine-wide lock that allows one capture at a time. |
| Change set | One reviewable, undoable group of edits to the story model. |
| Choreography | The ordered actions of a cue. |
| Cue | One narration unit spoken by one persona on one surface. |
| Dead air | A period with no visible screen change. |
| Decision | A closed-ended call made by Microsoft-Decision-1, with a probability per option. |
| Drift | The difference between an action's planned and actual start time. |
| Edition | A separate version of a demo for one audience and length cap, such as technical or executive. |
| Fixture | A shared scenario value, such as a resource name or price, that surfaces display. |
| Gate | A check with a measure and threshold that decides pass or fail. |
| Pack | A versioned library of product surfaces, tokens, icons, fixtures, references, and fidelity tests. |
| Stage step | A unit of stage-mode navigation that always changes the screen. |
| Surface | A recreated product screen from a pack. |
| Virtual clock | A clock that advances in fixed steps for preflight and frame-by-frame renders. |
