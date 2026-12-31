# Demo Creator

Demo Creator is a Windows desktop app for creating product demos on Windows.
Capture website screens, add them to a storyboard, play the demo, and export a
video. A Pack is a reusable set of product screens and interactions. Start with
one screen and build the Pack from there.

## Start

- Download the latest Windows x64 ZIP from
  [GitHub Releases](https://github.com/sabbour/demo-creator/releases/latest).
- Follow [Set up the Windows release](docs/how-to/setup-windows-release.md)
  to extract the ZIP, install the pinned vendor dependencies, and start the app.
- Use [Create and edit an M1 project with chat and canvases](docs/how-to/author-m1-projects.md)
  to build and run the source or author a local project.

## Status

You can capture a screen, build and reuse a Pack, arrange a storyboard, play
it, and export it as a video. Add Azure Speech narration in
**Settings > Narration**. Hosted deployment is planned.

## Pack examples

The accepted Azure Icons Pack keeps the icon filter and grid in view.

![Azure Icons Pack showing the icon filter and grid](docs/images/icon-pack.png)

The Equipment Inventory Component Pack shows reviewed captures and the next
acceptance step.

![Equipment Inventory Component Pack showing reviewed captures and the next acceptance step](docs/images/component-pack.png)

## Documentation map

**Architecture**

- [Architecture overview](docs/architecture/overview.md)

**Specifications**

- [Demo authoring pipeline](docs/specs/demo-authoring-pipeline.md): inputs,
  data model, pipeline stages, and authoring interface
- [AI decision layer](docs/specs/ai-decision-layer.md): model roles,
  confidence-based autonomy, and the decision catalog
- [Product packs](docs/specs/product-packs.md): high-fidelity product
  recreations, the pack builder, and drift watch
- [Live capture browser](docs/specs/live-capture-browser.md): app-owned
  browser profile, captures, and safety
- [Playback and stage mode](docs/specs/playback-and-stage-mode.md): narrated,
  record, and stage modes
- [Render and delivery](docs/specs/render-and-delivery.md): hosted site, safe
  deploy, films, and delivery
- [Quality gates](docs/specs/quality-gates.md): deterministic gates and
  guardrails
- [Setup and connections wizard](docs/specs/setup-and-connections-wizard.md):
  GitHub, Microsoft 365, Azure, and Microsoft Foundry connections
- [Chat and agent UI](docs/specs/chat-and-agent-ui.md): chat steering, A2UI
  cards, canvases, and background job visibility

**Architecture decision records**

| ADR | Status |
| --- | --- |
| [ADR 0001: Compile one story source to the interactive site and the film](docs/architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md) | Proposed |
| [ADR 0002: Generate content with language models and make closed-ended calls with a decision model](docs/architecture/decisions/0002-llm-generation-with-decision-model-control.md) | Proposed |
| [ADR 0003: Treat deterministic gates as authoritative](docs/architecture/decisions/0003-deterministic-gates-are-authoritative.md) | Proposed |
| [ADR 0004: Build product packs from live product captures](docs/architecture/decisions/0004-packs-built-from-live-product-captures.md) | Proposed |
| [ADR 0005: Capture live references with an app-owned browser profile](docs/architecture/decisions/0005-app-owned-capture-browser-profile.md) | Proposed |
| [ADR 0006: Drive zoom and cursor motion from frames on a virtual clock](docs/architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md) | Proposed |
| [ADR 0007: Connect services through a wizard with least-privilege identities](docs/architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md) | Proposed |
| [ADR 0008: Steer demos through chat with A2UI surfaces and canvases](docs/architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md) | Proposed |
| [ADR 0009: Store M1 projects in a local YAML file](docs/architecture/decisions/0009-m1-project-file-layout.md) | Accepted |
| [ADR 0010: Use Electron and the official Copilot SDK for M1 authoring](docs/architecture/decisions/0010-m1-electron-and-copilot-sdk.md) | Accepted |

**Authoring**

- [Write Demo Creator documentation](docs/authoring/README.md): templates and
  where each document type lives
- [Create and edit an M1 project with chat and canvases](docs/how-to/author-m1-projects.md):
  install, launch, add references, plan an edition, and use M1b chat
- [Set up the Windows release](docs/how-to/setup-windows-release.md):
  extract the ZIP, install pinned vendor dependencies, and launch the app
