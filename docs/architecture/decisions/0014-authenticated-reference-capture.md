# ADR 0014: Capture authenticated references in an isolated app browser

**Status:** Accepted on 2026-11-05 for the Windows native host boundary and
fixture-only first implementation slice below. The full authenticated-reference
flow remains Proposed. Product implementation and acceptance are not established.

## Context

Authors want to add authenticated pages as project references. The primary
examples are Azure portal pages, which use a single-page application with
blades, frames, and changing tenant or subscription context, and Figma files,
whose canvas-rendered interface does not expose all design structure as text.
Other examples include SharePoint, OneDrive, private GitHub, and internal
portals.

Integrations reports a read-only investigation of the GitHub Copilot desktop
app (version 1.1.35): it uses Tauri 2 and Microsoft Edge WebView2, not
Electron. Its Azure portal preview reportedly passes Entra Conditional Access
with the Edge-only, undocumented browser feature flag
`--enable-features=msSingleSignOnOSForPrimaryAccountIsShared`. The reported
Edge login path sends the device PRT SSO cookie
`x-ms-RefreshTokenCredential`. The app's own code reportedly does not inject
that header or call MSAL/WAM. Treat this as investigation evidence, not a
supported API contract. The flag may change. It proves neither that standard
Electron/Chromium can use the flag nor that Demo Creator will work in the same
way.

An authenticated reference must capture only what the author can see and
select. It must not capture cookies, tokens, browser storage, or hidden page
state. The author must review and redact the capture before any model request.
The result must keep evidence links and distinguish observed content from
inference.

Decision drivers:

- Give the author a clear, in-app way to connect a site and capture a selected
  page.
- Support Conditional Access and corporate sign-in where the platform allows
  it, without promising success on every device or tenant.
- Keep each site's browser state isolated from the app's normal session and
  from other connected sites.
- Capture useful visible text and images without exposing authentication data.
- Use official provider APIs where they return better structured content.
- Reuse safe, read-only capture and redaction rules with later M2 capture
  only where the data and security boundaries match.

## Options considered

1. **Launch an app-owned Microsoft Edge app window.** Start Edge with
   `msedge --app=<url> --user-data-dir=<app profile>`. This keeps the browser
   visible and separate from the author's personal profile. Edge can use its
   supported SSO and compliance path. Pair it with Playwright or CDP for
   capture. It is not embedded in the Electron window, and its profile still
   needs local protection and an explicit disconnect path.
2. **Use a native Windows API and narrowly scoped request-header handling.**
   Call the public `IProofOfPossessionCookieInfoManager::GetCookieInfoForUri`
   API, then use Electron `webRequest.onBeforeSendHeaders` to add
   `x-ms-RefreshTokenCredential` only for `https://login.microsoftonline.com/*`.
   Integrations rates this approach medium confidence and compares it with
   Chromium's `CloudAPAuthEnabled` path. It exposes PRT-equivalent sensitive
   material to app code. It needs a security review and tenant-admin review,
   strict host/path checks, no logging or persistence, and tests that the
   value cannot reach other origins.
3. **Host Microsoft Edge WebView2 inside Electron.** Use a native add-on to
   host WebView2 in a child HWND. The completed spike reports conditional
   machine-local success with both the undocumented
   `msSingleSignOnOSForPrimaryAccountIsShared` flag and documented
   `AllowSingleSignOnUsingOSPrimaryAccount` setting. It recommends the
   documented API, but native window, build, and packaging work remains.
4. **Use a standard Electron/Chromium `WebContentsView`.** This offers a
   simple in-app flow and isolated session partition. The reported
   Edge-only feature flag is not available to Electron/Chromium, so the view
   cannot rely on that SSO path. Some sites reject embedded user agents;
   Google blocks OAuth authorization from embedded browsers. Other
   Conditional Access, passkey, and compliance behavior needs direct tests.
5. **Use official APIs with separate OAuth connections.** Figma REST API,
   Microsoft Graph, and GitHub APIs can provide structured content when the
   author connects the provider and grants the required scopes. APIs are
   more reliable than reading canvas pixels or page layout, but require
   provider registration, permissions, token storage, consent, and
   provider-specific code. An API does not replace a visual capture when the
   author needs to show the page as seen.
6. **Accept public metadata only.** This keeps authentication out of scope,
   but does not meet the Azure portal and private-source use cases.

Microsoft documents Windows Primary Refresh Token (PRT) sign-in and WAM as
separate platform capabilities. The reported Copilot mechanism is
Edge-specific; the earlier hypothesis that its app uses BrowserCore or WAM
is not supported by the investigation. Do not copy or infer its internal
implementation. See Microsoft's
[PRT overview](https://learn.microsoft.com/en-us/entra/identity/devices/concept-primary-refresh-token)
and [WAM overview](https://learn.microsoft.com/en-us/entra/msal/dotnet/acquiring-tokens/desktop-mobile/wam).

Electron documents `WebContentsView` and session partitions in its
[WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view)
and [session](https://www.electronjs.org/docs/latest/api/session) APIs.
Google's
[embedded browser policy](https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2-0-authorization-endpoint.html)
blocks OAuth authorization in embedded user agents. Playwright documents
[persistent browser contexts](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context)
and [Microsoft Edge support](https://playwright.dev/docs/browsers#google-chrome--microsoft-edge).
Figma documents its
[REST API](https://developers.figma.com/docs/rest-api/).

## Decision

**Bounded verdict: GO for implementation, not release or private-site use.**
The Lead accepts option 3 for the first slice: a Windows WebView2 child HWND
hosted in Electron, with a main-owned controller and a narrow typed bridge.
Use only the documented `AllowSingleSignOnUsingOSPrimaryAccount` API for
future connected-site SSO. Do not copy the undocumented feature flag or the
Copilot app's browser arguments. This is not Copilot's Tauri host architecture.

This decision follows Ahmed Sabbour's 2026-11-05 direction to work on resource
metadata preview and browser canvas in parallel, and the bounded review of the
completed spike described below. It closes the architecture/start-work gate
for this slice; it does not infer approval from the existence of spike code.
Anonymous metadata preview can proceed independently under its existing
contracts. Browser canvas means an actual embedded browser, not metadata
cards or Demo Creator's playback Preview canvas.

Option 1, the app-owned Edge app window, remains a fallback proposal if the
native host cannot meet its gates. Do not launch it automatically. Option 5
remains a possible complement for structured provider data. Neither fallback
is part of this assignment. Keep the existing ADR 0005 Edge/Playwright proposal
for M2 capture unchanged.

### Evidence and limits

**Recovered spike evidence (2026-11-05).** The Integrations final response
from original app session `005ec22b-101b-434e-b6db-e30fedc4c8c0`, report
turn 1, reports **conditional GO on this machine**. Each mode used a fresh
isolated profile. No-setting mode stopped at login; both the undocumented
flag and the documented API reached signed-in Azure portal. This is
reported machine-local sign-in evidence, not independent verification in
this documentation update or proof across Conditional Access policies.
The standalone source is preserved in commit `4a4ccf0`:
[harness](../../../spikes/webview2-host/main.js) and
[native add-on](../../../spikes/webview2-host/src/addon.cc).
The add-on calls `put_AllowSingleSignOnUsingOSPrimaryAccount(TRUE)`.
The recovered response is local evidence; a reviewed, redacted formal result
artifact is not committed with the spike source.

The report covers 150% DPI/resize, composite capture, PNG/CDP accessibility
capture, a `releaseFocus()` fix, crash/reload, and process cleanup.
Electron overlays cannot draw above the native child view. Mixed-monitor
DPI and real keyboard tab-out were untested; one forced-crash timing case
was uncertain. Product packaging was not proved. The reported SDK
`1.0.4314.35`, node-addon-api `8.9.2`, Node-API `8`, and WebView2 Runtime
`156.0.4314.58` are observations from that spike, not current app guarantees.
Remaining gates include native focus/layering and mixed-DPI acceptance,
Windows CI/build and package checks, runtime availability/update behavior,
distribution terms, and session protection/cleanup review.

The report supports a hardened host implementation, not direct activation of
the spike harness. The harness defaults to a private portal and an undocumented
flag. Its add-on exposes arbitrary `executeScript` and `callCdp` methods and
does not establish product navigation, permission, or download policy. Keep the
spike, reports, captures, profiles, and other recovered evidence unchanged.
Use synthetic local fixtures for new implementation validation; do not replay
the private-site probe.

### First implementation slice and boundary

Implement one embedded fixture browser with local viewport capture. Keep it
outside the normal app startup and canvas registry until the sequential
renderer hookup and native acceptance below. This is the first browser
component, not completion of `PIPE-RESOURCE-15`.

The following version-1 contract is chosen for implementation. These names
describe new interfaces, not existing callable APIs:

| Boundary | Producer, consumer, and allowed data |
| --- | --- |
| Fixture open | The dedicated Electron fixture harness asks main to open a registered `fixtureId`. Main resolves bundled synthetic HTML and creates the owner binding. No bridge caller supplies a URL, HTML, native handle, profile path, or browser arguments. This slice exposes no real-reference navigation operation. |
| Owner binding | Main binds one opaque `browserId` to its trusted top-level window, canonical project-file identity, project version, request ID, and lifecycle generation. The harness supplies synthetic project/request context through a test dependency, not renderer authority. At most one native browser is active per window. |
| Typed bridge | `layout`, `focus`, `captureLocal`, `cancel`, `close`, and `state` accept the owned `browserId` and strictly validated operation data. Reuse the trusted-sender/main-frame rule in `src\main\trusted-app-window.ts`. Check current context on entry and again after asynchronous work. Reject wrong-owner, stale, malformed, and late operations. No generic IPC dispatch, filesystem access, script execution, CDP, or page-to-app message bridge is exposed. |
| Native controller | Main alone loads the add-on, owns its child HWND and isolated profile, installs policy before loading content, and receives lifecycle/focus events. Check Windows support before lazy loading; catch load/runtime failures without crashing app startup. The WebView2 document has no Electron preload, Node integration, app API, or app host object. The add-on does not expose the spike's general-purpose script/CDP methods. |
| Layout and focus | The trusted renderer reports only the slot rectangle in device-independent pixels and a monotonic layout sequence. Main validates and clips it to the current content area, converts it once to physical pixels using the current display scale, and updates the native child. Hidden tabs, collapsed slots, stale layouts, and pending dialogs hide the child. Hide and release native focus before showing an Electron overlay or dialog; await that acknowledgement. Forward native tab-out direction to the trusted renderer and return focus to the invoking or next/previous control. |
| Local capture | `captureLocal` returns a local-only capture ID, viewport PNG, pixel dimensions, capture time, SHA-256, and owner/navigation-generation binding. Cap encoded PNG at 8 MiB before copying it across the bridge; reject excess rather than truncate. No full-page, DOM, accessibility-tree, provider API, cache, or model payload is implemented in this slice. |
| Supply state | Every fixture capture is `unreviewed` and blocked for model supply. Neither a capture ID, a renderer boolean, nor image-annotation review authorizes page Send. Leave `resource:authenticated-read` unsupported. Do not connect this bridge to chat dispatch, metadata enrichment, or SDK canvas RPCs. |

Use main-owned embedded HTML with all external resource requests denied.
Apply a restrictive content security policy to the bundled fixtures.
Allow only the internally loaded fixture document; deny remote navigation,
redirects, frames that leave that document, popups, downloads, external
protocol handlers, browser permissions, and certificate-error bypasses.
Enforce these rules in native WebView2 events as well as main validation, not
only in renderer controls. Fixtures must not cause DNS or live-site requests.
No install, download, update, author-media read, model request, or cloud request
is part of this slice.

Create a fresh app-owned profile per fixture run, outside project files and
personal browser profiles. Keep OS-account SSO **off** in fixture mode; only
the later explicit per-site Connect path may enable the documented setting.
Do not inspect, export, inject, log, or dispatch cookies, tokens, browser
storage, or credentials. Sign-in remains the author's action. This assignment
does not change tenants, permissions, credential stores, or personal browser
settings.

Use a 10-second deadline for initialization, fixture load, and capture.
Cancellation, close, project/version change, or native process failure
invalidates the generation and any pending capture. Discard late completions
and release local capture buffers. Close is idempotent and removes native
handlers even after partial initialization. Wait up to five seconds for the
owned browser process to exit before profile cleanup. If exit or cleanup
cannot be confirmed, retain the owned profile as cleanup-pending and report
the failure without exposing its contents; never delete a live or unknown
profile. Retry or reload requires an explicit harness/user action, not an
automatic private-site navigation.

### Implementation ownership and acceptance

**Next assignment: Integrations owns the host component and fixture proof.**
Port the minimum native lifecycle/capture behavior into the files below.
Do not import the private spike harness or change its artifacts. A missing
native build input is a concrete build gate, not permission to install one.

| Owner | File reservation for the next assignment |
| --- | --- |
| Integrations, now | New `native\webview2-host\src\addon.cc` and `native\webview2-host\binding.gyp`; new `src\main\reference-browser.ts`, `src\main\reference-browser-ipc.ts`, `src\shared\reference-browser.ts`, and `src\preload\reference-browser.ts`. Keep the preload module an unexposed typed factory until hookup. |
| Integrations, now | New `test\reference-browser.test.ts`, `test\reference-browser-ipc.test.ts`, `test\fixtures\reference-browser\`, and `test\native\reference-browser-harness.cjs`. Use existing test tooling and a separate fixture entry point, not `src\main\electron-smoke.ts` or C3 tests. |
| Experience, sequential follow-up | After the host contract handoff, wire the slot, focus, and local capture display through the existing Fluent UI 2 canvas host in `src\renderer\index.ts` and `src\renderer\styles.css`; extend `src\preload\index.ts` and `src\shared\ipc.ts` once, using the typed factory. Experience retains the current metadata-preview work and its unit fixtures without concurrent renderer edits by Integrations. |
| Integrations, sequential follow-up | After coordinating entry-point ownership, register lifecycle/IPC in `src\main\index.ts`. The first assignment does not edit this file, package manifests/locks, build scripts, CI, existing resource-preview routes, or renderer files. Native build/package changes need a separately assigned owner and the gates below. |

The minimum proof is the dedicated Electron window hosting a synthetic page
as a native child and returning its local viewport PNG, with denied egress,
safe lifecycle, and zero content dispatch. The harness is not a second browser
framework or a new dynamic SDK bridge.

| Acceptance case | Required evidence | State |
| --- | --- | --- |
| Embedded page and viewport capture | Load the registered synthetic page in the native child; match PNG dimensions to the physical slot, verify hash/time, and reject a capture over 8 MiB. No page content reaches a model, network log, or project file. | Planned |
| Trust and navigation | Reject untrusted sender/subframe, unknown fixture/browser ID, wrong project/path/version, URL/HTML/script/CDP/path inputs, stale layout, and remote navigation/subresource/popup/download/permission attempts. Assert no external handler or network request runs. | Planned |
| Native layout and keyboard | Verify resize and 150% scaling; move across monitors with different DPI; use real Tab and Shift+Tab in both directions. Verify toolbar click releases native focus, hidden tabs/collapse hide the native child, and acknowledged hide prevents overlays/dialogs from being covered. The spike does not close these cases. | Planned |
| Cancellation and recovery | Hold initialization/capture, then cancel, switch project, close twice, time out, or force a native failure. Verify one terminal result, no late capture, safe partial-init teardown, bounded process exit, and owned-profile cleanup or an explicit cleanup-pending result. Reload must be deliberate. | Planned |
| Honest unavailable and Send states | Missing/unsupported runtime or add-on leaves the app usable without a browser, installer, or automatic fallback launch. The authenticated-read route stays unsupported; local capture remains unreviewed and cannot authorize Send. Spy transports observe zero browser-triggered SDK/model calls. | Planned |

Integrations can implement and run fixture/controller tests now using available
tools. The native harness proves the embedded component; it does not prove
the app's renderer hookup. Experience's sequential hookup and real native
keyboard/layering/DPI checks are required before enabling a browser canvas in
normal app use. No new visual system or UI concept is selected by this ADR.

### Gates outside this decision

- **Before real-site connection:** complete navigation and redirect policy for
  approved HTTPS sites and their explicit sign-in routes, per-site
  Connect/Disconnect, isolated-profile protection and cleanup review, and the
  native focus/layering/DPI cases above. Do not enable a login host, persist a
  signed-in profile, or navigate to a private site merely because this slice
  passed. The author performs any later sign-in. Cross-tenant Conditional
  Access support is not established by the recovered report.
- **Before page-content Send:** implement and verify the existing
  `PIPE-RESOURCE-15` request-bound capture, bounded readiness, same-origin
  extraction, local redaction, exact-evidence review, cancellation, staleness,
  and explicit **Send with reviewed page** gate. The host alone supplies none
  of these approvals. Keep unimplemented page supply blocked.
- **Before distribution:** prove Windows native build and CI, supported
  architecture binaries and loader/`asarUnpack` layout, packaged app startup
  with and without the runtime, runtime availability/update behavior, and
  SDK/runtime redistribution terms. The spike's Node-API compatibility and
  static-loader report are not packaged-product evidence.
- **Evidence follow-up:** preserve the recovered report's provenance and
  produce a redacted formal result artifact before product sign-in/release
  acceptance. Its absence does not block this fixture-only implementation.
  Do not publish private spike captures or profile data.

No user-only decision blocks this slice. Wider reference capture, provider
APIs, M2 capture, and other milestones are not approved by this decision.
`PIPE-RESOURCE-15` remains Proposed for the full flow. Its older start-work
gate is resolved only for this slice by this ADR; the coordinator must
synchronize that wording and the roadmap without changing acceptance states.

### Full reference capture flow — Proposed

The following end-to-end requirements remain Proposed beyond the accepted
host slice:

- Open only an author-supplied HTTPS URL on an approved site. Use an isolated
  app-owned user-data folder for each connected provider or site. Do not use
  the app's default session or a personal browser profile. Keep remote
  content sandboxed: disable Node integration, deny unneeded permissions and
  downloads, block unapproved navigation and popups, and expose no general
  preload API.
- Let the author sign in in a visible window. The app does not collect
  passwords. The PRT-backed browser session is sensitive state. Keep it in
  the isolated user-data folder, never export or log cookies, and clear the
  folder on disconnect or sign-out. Browser session state stays on the device
  and is never included in a capture or model request. Disconnect does not
  delete references the author has already saved.
- Treat the capture as read-only. The app may navigate to the supplied URL.
  The author may use the visible browser to choose a page or context. The app
  must not click controls that change data, submit forms, run commands, or
  perform other mutations.
- Wait for bounded network idle and the site's readiness signals. For Azure
  portal, detect visible blade titles, breadcrumbs, resource type, and
  command bar. If readiness times out, show that the capture may be partial;
  do not claim completion.
- Capture the visible page, a bounded full-page or viewport screenshot, the
  accessibility tree, and visible text. Read text from the main page and
  same-origin frames only. Cross-origin frame content may appear in a
  screenshot, but do not bypass the browser's origin boundary to extract its
  DOM or text.
- Redact locally before any model request. Detect and mask values such as
  subscription IDs, keys, secrets in connection strings, and email
  addresses. The author must review the capture and may add image marks,
  including opaque redaction. A detector cannot prove that all secrets were
  found. If the author cannot confirm the redaction, block the model request.
- Send only the selected, reviewed screenshots and visible text or
  accessibility data, with sensitive values removed, to the selected model
  after the author confirms **Send with reviewed page**. Never send cookies,
  tokens, browser storage, unreviewed capture, or raw tenant and subscription
  IDs. Keep the signed-in page, unredacted working capture, and browser
  profile on the device. Retain only the reviewed evidence and the
  author-approved summary in the project.
- Produce a structured page summary with the page type, key UI regions,
  visible controls and data, author-approved navigation path, tenant context
  label, and links to the screenshot or text evidence. Mark each claim as
  observed or inferred, as in video evidence. Do not claim hidden state or
  actions that the capture does not show.
- Show the capture time and a content hash. A tenant, subscription, page, or
  source change makes the summary stale. Refresh and re-analyze only after an
  explicit author action; preserve the prior approved result until the author
  applies its replacement.

Use two stages for links. When the author adds a URL, fetch only anonymous
metadata: kind, title, site, thumbnail, and allowlisted oEmbed fields such as
title, provider name, author name, type, and a validated thumbnail URL. Do
not fetch page content. If the response is unauthorized or redirects to a
known sign-in page, mark the reference **Needs sign-in to read** and do not
save the sign-in page's metadata.

At request time, read a public or authenticated page only when the author
includes its URL reference in a chat or draft request, or explicitly accepts
a model suggestion to read it. Capture before the model call. Show a
request-scoped chat activity such as
**Reading Azure portal page…** and allow **Cancel**. After local redaction,
show the exact evidence and require the author's **Send with reviewed page**
confirmation. Do not call the model if the author cancels or does not
confirm. Cache only reviewed, redacted evidence with a timestamp and source
hash. Show the timestamp when it is reused and offer explicit **Refresh**.
The cache freshness period remains open. A model suggestion cannot start a
capture or follow-up request on its own.

Use site adapters for the generic page, Azure portal, and Figma. The Azure
adapter may organize visible blade title, breadcrumb, resource type, and
command bar. The Figma adapter must use the connected REST API for file and
frame structure when available; a screenshot of a canvas is not structured
design data. Use oEmbed only for supported public previews. Use Microsoft
Graph or GitHub APIs for structured content only after separate provider
sign-in and scope consent. No authenticated API integration is approved by
this proposal.

Keep anonymous metadata retrieval at add time separate from request-time
capture. Public pages need no sign-in. A private page needs a visible,
author-approved sign-in for that site. The capture must use only this
app-owned session; it must not follow another browser's session or send
cookies or tokens to a model.

The [Resources specification](../../specs/demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed)
owns the exact capture UI, data schema, per-site consent, failure behavior,
redaction review, and acceptance criteria. The roadmap proposes a separate
M1d authenticated-reference milestone after the C5 public-reference work and
before M2. It shares safe page-readiness and redaction requirements with
future M2 capture but does not replace ADR 0005.

## Consequences

- The Windows native host boundary and fixture-only implementation slice are
  accepted. The recovered conditional GO supports starting that work, not
  declaring the full authenticated-reference flow implemented or accepted.
- The recovered report describes signed-in Azure portal inside the spike's
  Electron/WebView2 host on one corporate machine. It does not establish
  support on other tenants, sites, devices, or Conditional Access policies.
  The separate Copilot Tauri investigation is not a product API contract.
- The report recommends the documented SSO API rather than the
  undocumented, changeable Edge feature flag. Hosting
  WebView2 in Electron needs a native build toolchain and the Evergreen
  WebView2 Runtime. Verify runtime availability and update behavior before
  release.
- The PRT-backed session is sensitive. Keep it in an isolated user-data
  folder, do not export cookies, and clear it on disconnect or sign-out.
  Local protection and backup behavior remain open.
- Option 1, the Edge app window, remains a fallback proposal if the native
  WebView2 host fails the remaining gates. No automatic fallback is enabled.
- Browser text capture is limited to the main page and same-origin frames.
  Screenshots can show cross-origin frames, but their hidden structure is not
  available to this proposal.
- Public metadata fetch, authenticated page capture, API access, and model
  analysis have separate data boundaries and author actions. None is
  authorized by a URL alone.
- The M2 capture browser may need Edge/Playwright for its broader DOM and
  fidelity requirements. It must not reuse authentication state unless a
  separate security review approves that boundary.

## Related decisions

- [ADR 0005: Capture live references with an app-owned browser profile](./0005-app-owned-capture-browser-profile.md)
- [ADR 0007: Connect services through a wizard with least-privilege identities](./0007-connections-wizard-and-least-privilege-identities.md)
- [ADR 0011: Supply bounded resource representations with purpose-specific send rules](./0011-bounded-resource-context-and-enrichment.md)
- [Resources specification](../../specs/demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed)
- [Canvas ownership and host boundaries](../../specs/chat-and-agent-ui.md#canvases)
- [Architecture overview](../overview.md#9-architecture-decisions)
