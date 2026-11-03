# Demo Creator

Demo Creator is a proposed standalone desktop and web app that turns a short
brief into a polished, narrated product demo. One source per edition compiles
to a hosted interactive site with narrated, stage, and record modes; a narrated
film; and presenter assets. Every screen is a faithful, full-screen recreation
of a real Microsoft product.

## Status

This repository contains a proposal only. Nothing is implemented, tested, or
deployed. Every specification and architecture decision record (ADR) has the
status **Proposed**, and every acceptance criterion is **Planned**.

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

**Authoring**

- [Write Demo Creator documentation](docs/authoring/README.md): templates and
  where each document type lives
