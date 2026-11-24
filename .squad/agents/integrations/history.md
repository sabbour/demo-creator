# Integrations — History

## Core Context

- **Owner:** Ahmed Sabbour
- **Project:** Demo Creator, a proposed standalone desktop and web app that turns a short brief into a narrated interactive site, film, and presenter assets.
- **Stack:** Proposed TypeScript on Node.js, Playwright, and FFmpeg; proposed integrations include Azure Static Web Apps, Microsoft Foundry, Azure AI Speech, and Microsoft Graph.
- **Status:** Proposal only; nothing is implemented, tested, or deployed.
- **Role:** DevOps Engineer — delegated sign-in, safe browser capture, Azure publishing, and Microsoft Graph delivery.
- **Joined:** 2026-11-03T11:56:22.934-08:00

## Learnings

<!-- Append new learnings below -->

### 2026-11-24T03:48:48.428-08:00 — Pack Origin Approvals, Icon Inventory Persistence, and Junction-Safe Library Validation

- **Logical Pack approval scopes (`packScopeKey`):** Pack origin approvals, asset/CDN host allowances, and discovered icon inventories in `BrowserAgentControl` now key off logical Pack scope (`intake:<intakeId>` or `pack:<workspaceId>`) instead of transient `ownerGeneration`. `PackCreatorBrowserOwnerRegistry` emits `packScopeKey` on workspace and intake bindings.
- **Persistent Pack site approvals:** `PackSiteApprovalStore` in `src/main/permissions.ts` stores Pack origin and asset-origin approvals atomically in `<userData>/permissions/pack-source-approvals.json`, isolated from `permissions.json` and OPA WASM checks. `BrowserAgentControl` hydrates persisted approvals synchronously on startup and transfers them on `promotePackScope(fromScopeKey, toScopeKey)`.
- **Persistent discovered icon inventories:** `BrowserAgentControl` persists discovered icon inventories atomically under `<userData>/pack-discovered-icons/<sanitized-scope-key>.json` (validated on read via SHA-256 of `items`), preserves them across `promotePackScope`, and exposes `getDiscoveredIcons` and `storedInventorySummary`.
- **Waiting approvals and subresources:** Waiting origin approvals tolerate `ownerGeneration` bumps and promoted `intake -> workspace` transitions for the same logical Pack. Opening or navigating to an approved URL permits same-site/Playwright redirects and records discovered subresource and `<img>` CDN origins against the Pack scope.
- **Windows junction-safe library root:** `PackLibraryStore` resolves `<userData>/pack-library` via `realpath` + `stat` after `mkdir(..., { recursive: true })` so parent junctions succeed while symlinks/junctions inside the library root remain blocked via `lstat` and canonical containment checks.
