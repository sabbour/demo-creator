# Lead — History

## Core Context

- **Owner:** Ahmed Sabbour
- **Project:** Demo Creator, a proposed standalone desktop and web app that turns a short brief into a narrated interactive site, film, and presenter assets.
- **Stack:** Proposed TypeScript on Node.js, Playwright, and FFmpeg; proposed integrations include Azure Static Web Apps, Microsoft Foundry, Azure AI Speech, and Microsoft Graph.
- **Status:** Proposal only; nothing is implemented, tested, or deployed.
- **Role:** Lead / Architect — scope, shared contracts, proposed ADRs, architecture review, and issue triage.
- **Joined:** 2026-11-03T11:56:22.934-08:00

## Learnings

<!-- Append new learnings below -->

### 2026-11-24T03:48:48.428-08:00 — ADR 0024

- Store site decisions under the stable Pack owner. Rebind live browser control on reopen without asking for the same site again.
- Identify Pack cards by owner, choice ID, and payload hash. Use revisions for writes and give stale cards a recovery action.
- Use one New Pack flow for icons and components. Keep source rights and exact-version library acceptance separate from draft preview.
