# ADR 0014: Capture authenticated references in an isolated app browser

**Status:** Proposed.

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

The author chose option 3 as the proposed direction: host Microsoft Edge
WebView2 inside Electron through a native add-on. The recovered spike
recommends the documented `AllowSingleSignOnUsingOSPrimaryAccount` API
instead of the previously proposed undocumented Edge SSO flag. This is not
the same host architecture as Copilot's Tauri app. Keep this ADR
**Proposed**: the completed spike's conditional GO still requires reviewed
go/no-go and an architecture decision before product-host implementation.
The report does not approve the API as a product design. Option 1,
the app-owned Edge app window, remains the documented fallback. Option 5
remains a complement for provider data that an official API can return more
safely or completely. Keep the existing ADR 0005 Edge/Playwright proposal
for M2 capture until that separate decision changes.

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

If reviewed go/no-go is no-go, stop product WebView2 host work and retain
option 1 as the fallback proposal. Any further validation must use an
isolated test window and dedicated profile. The author performs any sign-in.
Do not store credentials in an app credential store, change a tenant or
permissions, export or inject cookies, or record token or cookie values.
Clear test profiles after use. No product implementation is authorized by
this evidence reconciliation.

For the selected WebView2 path, if the architecture is approved:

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

- The author selected WebView2 hosted in Electron as the proposed direction.
  The completed spike reports conditional GO; the architecture remains
  Proposed pending reviewed go/no-go and a product architecture decision.
- The reported Azure sign-in works through the Copilot app's Tauri/WebView2
  path on one corporate machine. It does not prove that Edge app mode, a
  native Electron integration, or WebView2 hosted in Electron will work on
  other tenants, sites, devices, or Conditional Access policies.
- The report recommends the documented SSO API rather than the
  undocumented, changeable Edge feature flag. Hosting
  WebView2 in Electron needs a native build toolchain and the Evergreen
  WebView2 Runtime. Verify runtime availability and update behavior before
  release.
- The PRT-backed session is sensitive. Keep it in an isolated user-data
  folder, do not export cookies, and clear it on disconnect or sign-out.
  Local protection and backup behavior remain open.
- Option 1, the Edge app window, remains the fallback if the native WebView2
  host fails reviewed go/no-go or the remaining gates.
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
