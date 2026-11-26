# ADR 0027: Share one Browser session and canvas across Demo Creator

**Status:** Accepted.

## Context

Pack intake, Icon and Component Pack workspaces, and Projects already use the
same Windows WebView2 host. They also share a Browser panel. The code still
decides which feature owns a page at several points in the open, capture, and
tool paths. A new feature would have to change those paths to reuse the Browser.

### Current responsibility map

| Responsibility | Where it lives today |
| --- | --- |
| Tabs and native page lifetime | `src/main/reference-browser.ts` opens, lists, switches, and closes native tabs. `src/main/browser-agent-control.ts` also tracks active and agent-opened tabs. |
| Navigation and settle | `reference-browser.ts` and `native/webview2-host/src/addon.cc` navigate and report native history and load state. `src/main/browser-agent-target.ts` waits for handoff and restores reused tabs on failure. `browser-agent-control.ts` settles tool navigation and checks the destination. `app.ts` wires target open and reuse. |
| Viewport and scale | `src/shared/browser-agent.ts` defines viewport presets. `browser-agent-control.ts` tracks the selection and updates the Playwright viewport. `src/renderer/reference-browser-layout.ts` fits the viewport to the visible area. `reference-browser.ts` and the native host apply bounds and zoom. |
| Capture | `reference-browser.ts` reads the native viewport and prepares Project reference evidence. `browser-agent-control.ts` produces a Playwright viewport screenshot and text snapshot for the active agent request. The two paths have different consumers and disclosure rules. |
| Takeover and control | `reference-browser.ts` and the native host manage input, focus, handoff, and overlay state. `browser-agent-control.ts` owns the agent share and stops tool work on revocation. |
| Site approval and denial | `browser-agent-control.ts` checks and caches decisions, requests approval, and tracks redirects and asset origins. `src/main/permissions.ts` stores Pack site decisions. `src/main/browser-agent-ipc.ts`, `src/shared/browser-agent.ts`, and `src/renderer/index.ts` carry and present requests and outcomes. |
| Downloads | The native host cancels ordinary WebView2 downloads. `browser-agent-control.ts` handles Pack asset acquisition and inventory using approved sources. Pack workspace code stages and imports the files. |
| Agent tools | `browser-agent-control.ts` registers and implements open, navigate, click, snapshot, screenshot, discovery, and the other browser actions. `app.ts` supplies the per-window controller. `src/main/copilot.ts` and `src/main/agent-runtime.ts` choose tools for each request type and task. |
| Toolbar, page host, status bar, tabs, viewport menu | `src/renderer/index.ts` builds the panel, toolbar and page slot in `createM1dReferenceBrowserPanel`, builds sharing controls and the viewport menu in `appendBrowserAgentControls`, and updates state and native layout separately. The tab strip reads the agent controller's tab list. `src/renderer/reference-browser.ts` has a separate synthetic fixture panel. |

### Where feature rules enter shared code

| Location | Mixed logic and duplication |
| --- | --- |
| `src/main/reference-browser.ts` | Separate Pack and Project owner listeners, bindings, pending opens, and current-owner checks. `openOwned` branches on owner kind. `openProjectReference` and `openPackReference` repeat validation, startup, and cleanup around different reference lookups. Tab listing, profile setup, reference metadata, connection and evidence checks, and capture availability also branch on binding or `sourceKind`. |
| `src/main/app.ts` | Pack-first owner selection is repeated in the owner-token wiring. `openTarget` checks the expected owner and repeats the checks in its tab-open callback. Each owner branch picks first or additional tab. Reuse and new-tab paths repeat the handoff setup; switch and close repeat token comparisons. Pack approval, inventory, and scope promotion callbacks call back into the browser controller. |
| `src/main/browser-agent-control.ts` | `packScopeKeyForOwner`, `sessionKey`, `sameBrowserOwner`, and `isSameLogicalOwner` use different rules for live identity and approval identity. The same controller holds Pack approval and denial caches, persistence and fallback store wiring, scope promotion, intake-to-workspace handoff, redirect checks, subresource grants, and Pack inventory and asset acquisition. Project requests use a separate live identity and share path rather than the Pack approval store. |
| Browser IPC and shared types | `src/main/reference-browser-ipc.ts`, `src/shared/reference-browser.ts`, and the preload bridge expose separate owner queries and Pack, Pack intake, and Project open arguments. `browser-agent-ipc.ts` and `src/shared/browser-agent.ts` carry `ownerKind` and `packScopeKey` for approval presentation. |
| `src/renderer/index.ts` | `openSharedBrowser` resolves and checks Pack intake/workspace or Project owners before and after open. Pack and Project saved-reference open handlers repeat opening and stale-result cleanup. The panel and update path both compute Pack share eligibility. The panel chooses feature-specific empty text and Project snapshot actions. Approval requests branch to a Pack Chat card or a reference dialog. |
| Feature-owned modules | `pack-creator-owner.ts` and `project-reference-owner.ts` already resolve ownership. `permissions.ts` already owns Pack persistence. `pack-creator-workspace.ts` and `pack-icon-collection-workspace.ts` already own Pack workflow and import. Keep these rules there rather than copying them into another Browser module. |

The desktop app has one active Browser surface per trusted window. The
important failure case is a switch or takeover during an open, approval, or
capture. A saved approval belongs to a feature's approval scope; it is not
proof that a pending operation still owns the tab. A tab switch also updates
two lists today: Main selects a native tab and the tool controller selects
an agent tab. Use one list so the status bar and tools refer to the same page.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep the shared panel and current owner branches | Smallest change today. Every new owner adds branches to open, authorization, and rendering paths. |
| Build a browser for each feature | Each feature owns its flow. Tabs, takeover, native layout, and tool guards would diverge. |
| Share the existing engine and panel through owner adapters | Reuses the native host and browser tools. Moves owner lookup, approval storage, and feature actions to the feature that owns them. |

## Decision

Use one main-process `BrowserSession` API and one renderer `BrowserCanvas`.
Pack intake, both Pack workspaces, and Projects mount the same canvas with
their current owner. Future features provide an owner adapter and select tools
for their tasks. Main resolves the adapter from the trusted window and
feature context. The engine works with an opaque owner identity and generation,
not Pack or Project branches.

```mermaid
flowchart LR
  F["Pack and Project screens"] --> C["BrowserCanvas"]
  C -->|"Typed actions / versioned state"| S["BrowserSession in Main"]
  T["Task allowlist"] --> B["Shared browser tools"]
  B -->|"Request-bound calls"| S
  S --> N["Existing WebView2 host"]
  S --> A["Owner adapter"]
  A --> P["Pack owners and site store"]
  A --> R["Project owner and reference policy"]
```

### Proposed TypeScript interfaces

Use the existing shared viewport, origin-approval, capture, layout, and tool
types. `BrowserOwnerStamp` is the live binding. Its opaque revision carries
the current feature version. `approvalScope` is a separate policy key.

```ts
type BrowserOwnerStamp = Readonly<{
  id: string;
  generation: number;
  revision: string;
}>;

type SiteUse = Readonly<{
  origin: string;
  sourceOrigin: string | null;
  purpose: "page" | "asset";
}>;

interface BrowserOwnerAdapter {
  readonly owner: BrowserOwnerStamp;
  readonly approvalScope: string;
  readonly allowedTools: ReadonlySet<BrowserToolName>;
  assertCurrent(expected: BrowserOwnerStamp): Promise<void>;
  checkSite(use: SiteUse): Promise<"allowed" | "denied" | "ask">;
  requestSiteApproval(origin: string, signal: AbortSignal): Promise<BrowserOriginApprovalResult>;
  saveSiteDecision(
    origin: string, decision: "approve" | "deny", signal: AbortSignal
  ): Promise<void>;
}

type BrowserTabState = Readonly<{
  id: string;
  address: string;
  navigation: "idle" | "loading" | "loaded" | "failed";
  canGoBack: boolean;
  canGoForward: boolean;
  control: "manual" | "connecting" | "agent" | "stopping" | "unavailable";
  activity: { label: string; progress?: { completed: number; total: number } } | null;
  availableActions: readonly BrowserAction["type"][];
  captureRepresentations: readonly PageReadRepresentationV3[];
  signInPopupGeneration: string | null;
}>;

type BrowserCanvasState = Readonly<{
  owner: BrowserOwnerStamp;
  revision: number;
  tabs: readonly BrowserTabState[];
  activeTabId: string | null;
  viewport: BrowserViewportPreset;
  notice: string | null;
}>;

type BrowserAction =
  | { type: "open" }
  | { type: "navigate"; address: string }
  | { type: "back" | "forward" | "reload" | "take-over" | "share" }
  | { type: "select-tab" | "close-tab"; tabId: string }
  | { type: "select-viewport"; presetId: BrowserViewportPreset["id"] }
  | { type: "layout"; layout: ReferenceBrowserLayout }
  | { type: "close-sign-in"; popupGeneration: string }
  | { type: "add-page-to-chat"; representation: PageReadRepresentationV3 };

type BrowserCanvasEvent = Readonly<{
  owner: BrowserOwnerStamp;
  activeTabId: string | null;
  action: BrowserAction;
}>;

interface BrowserSession {
  state(): BrowserCanvasState;
  subscribe(listener: (state: BrowserCanvasState) => void): () => void;
  open(owner: BrowserOwnerStamp, target?: BrowserOpenTarget): Promise<BrowserCanvasState>;
  dispatch(event: BrowserCanvasEvent): Promise<BrowserCanvasState>;
  captureViewport(owner: BrowserOwnerStamp, tabId: string): Promise<ReferenceBrowserCapture>;
}

declare function BrowserCanvas(props: {
  state: BrowserCanvasState;
  onAction(event: BrowserCanvasEvent): void;
}): HTMLElement;

declare function bindBrowserTools(session: BrowserSession, request: {
  tools: ReadonlySet<BrowserToolName>;
  signal: AbortSignal;
}): readonly Tool[];
```

`BrowserToolName` names entries in the shared tool catalog.
`BrowserOpenTarget` carries the resolved address and existing reference and
profile inputs inside Main. An open without a target starts a blank tab.
Renderer actions carry the owner and active tab the canvas displayed. The
shell routes **Add page to Chat** to the existing reference workflow; Main
still validates the owner, tab, and capture request. Main checks its own
control, navigation, and overlay generations around async work. The
renderer drops out-of-order state using the owner stamp and state revision.
Inter-process communication (IPC) continues to validate the sender and
payload. Use the existing channels during migration.

Keep the native lifecycle in `reference-browser.ts` and consolidate the
current open and handoff paths there with `browser-agent-target.ts`. Keep the
tool catalog in `browser-agent-control.ts`. Bind it to the session and filter
it by both the owner and task allowlists. Move Pack inventory, asset grants,
and file import orchestration to Pack code. A Pack tool that needs the page
uses the session's guarded target path. Project and Pack features resolve
their saved references and profile inputs in Main before calling the shared
open path. The engine owns native profile lifetime.

Put `BrowserCanvas` in `src/renderer/browser-canvas.ts` by extracting the
approved panel after the current UI work lands. Reuse the fit math, styles,
and existing preload bridge. The workspace shell keeps placement, empty
states before an owner exists, and feature-specific Chat actions. The canvas
uses typed availability rather than a feature name.

## Implementation evidence

The main process now exposes `src/main/browser-session.ts` for guarded owner
resolution, open and reuse, tab switching, close, and viewport capture.
`src/main/browser-owner-adapters.ts` defines the Pack and Project owner
adapters. `src/main/browser-tools.ts` binds the unchanged browser tool names
through owner and task allowlists.

The renderer now mounts `src/renderer/browser-canvas.ts` for the toolbar,
address field, tabs, page slot, status bar, closed state, and agent controls.
`src/renderer/index.ts` keeps feature placement, navigation callbacks, and
Project capture actions.

Offline Browser and Pack tests cover the 1440 by 900 layout, equal gutters,
page-load notices, closed state, active-turn status, tab follow, cursor bounds,
capture exclusion, hidden screenshot failure, open-tab handoff, Pack approval
persistence, byte-host grants, and native navigation and download abort hooks.
The packaged Windows and live-site acceptance criteria remain **Planned**.

## Consequences

- One tab list and one control state drive both the canvas and browser tools.
- Pack site decisions follow the saved Pack. Live share authority ends with
  the owner or request that granted it. Project sharing and snapshot rules
  keep their existing scope.
- During migration, existing callers use the same validated routes. Remove
  redundant branches as their replacement takes over. The
  [migration steps](../../specs/live-capture-browser.md#reusable-browser-migration)
  give each change one owner.

## Related decisions

- [Live capture browser: shared engine and canvas](../../specs/live-capture-browser.md#cap-27-reusable-browser-session-and-canvas--proposed)
- [ADR 0019: Main-owned WebView2 control](./0019-main-owned-live-browser-control.md)
- [ADR 0020: Shared browser placement](./0020-shared-browser-workspace-pane.md)
- [ADR 0024: One site approval per Pack](./0024-agent-led-pack-creation-and-single-source-approval.md)
- [ADR 0025: Shared Pack browser viewport images](./0025-pack-browser-viewport-images.md)
- [Architecture decision index](../overview.md#9-architecture-decisions)
