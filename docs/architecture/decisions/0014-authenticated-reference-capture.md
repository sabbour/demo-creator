# ADR 0014: Capture authenticated references in an isolated app browser

**Status:** Accepted on 2026-11-05 for the Windows native host boundary and
fixture-only first implementation slice below. The full authenticated-reference
flow remains Proposed. Full product implementation and acceptance are not established.
The bounded local renderer fixture and control-handoff amendment below is also
**Accepted on 2026-11-05**, after parent review and explicit author approval
to build and verify the local handoff first. This does not commission a
production driver or change the full flow's Proposed status.
The author also approved `playwright-core` and fixture-only debugging on
2026-11-05. The bounded Playwright contract delta below is **Accepted on
2026-11-05** after parent review; the existing accepted handoff is unchanged.
This acceptance does not establish implementation.
The native input-gate correction below is **Accepted on 2026-11-06** for the
screenshot-only local fixture only, after explicit author approval. It
replaces the queued-input rejection clause for that fixture with a physical
input gate and a fresh local capture. At that decision it was not implemented
or verified, and it
does not approve input actions, a production driver, live sites, or
normal-app activation.

**2026-11-09 bounded user decisions.** For M1d, use a fixed timestamped
snapshot after ordinary live-page changes and navigation, and use the user's normal explicit
Send for selected page context without a separate page review, redaction
confirmation, or second Send. Use MXC for the M1d browser through M2's shared,
configurable integration. The user also selected the bounded internal CDP
collector, sampled acquisition and process-exit cleanup described below.
These decisions supersede conflicting M1d clauses below, not the fixture-only
acceptance or the wider flow's Proposed status.
Implementation of this amendment, native/UI/network/sign-in proof, and
acceptance remain pending.

**Captured-image scope change — user directed 2026-11-09.** Do not
automatically redact screenshots or captured PNGs. Show the captured PNG in
preview and send it as captured on normal Send unless the author explicitly
makes a manual redaction edit. Keep text exclusions, local text redaction,
and the manual **Redact** mark. The PNG can contain sensitive visible content;
text redaction does not remove that content from pixels. No additional
approval or confirmation is required.

**Public Return correction — user directed 2026-11-09.** Fix the failed
native Return behavior rather than retaining a staged Return blocker. Keep
the existing input-gate, focus, drain and ownership safety checks. Validate
the correction; document approval and offline tests do not establish native
acceptance. This direction does not change the fixture-only acceptance or
approve unrelated decisions.

**Historical source at `e70efd6`.** Main registers the browser controller and
IPC, and normal preload exposes its API. The commit includes version-2 fixture
and version-3 project browser types, a project owner resolver, profile and page
helpers, local read/review code, and a reviewed-page chat consumer. The
native host reports C3 revision and text visibility as unsupported; the
resource authenticated-read route also returns unsupported. The browser read
path requires a connected session. `playwright-core` 1.64.1 is declared in
the manifest. This is partial
implementation, not proof of C3, MXC, native operation, packaging, or the
snapshot and normal-Send amendment. That historical Connect prerequisite and review flow are not the behavior
selected for this amendment. The current main base removes the extra
page-preview/redaction confirmation; its evidence and scoped-grant rules are
in [Scoped permissions](../../specs/scoped-permissions.md). That evidence does
not prove this capture contract. Earlier baseline and assignment passages
below are historical, not descriptions of the current commit.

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
state. Redact selected text locally before any model request. The author can
inspect and remove or edit selected content; normal explicit Send authorizes its
supply. The result must keep evidence links and distinguish observed content
from inference.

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

### M1d amendment: MXC and fixed snapshot — user selected 2026-11-09

The existing native WebView2 host remains the historical accepted fixture
boundary. For the M1d author browser, the user selected MXC through a shared,
configurable integration owned by M2. Integrations owns the browser consumer;
it must not duplicate M2's implementation. This is a consequential isolation
choice, not evidence that MXC can host or control the native child. Keep the
fixture behavior and its acceptance status unchanged.

The alternatives are retaining only the existing host boundary, or creating a
separate M1d isolation implementation. The user selected reuse with explicit
workload policies instead. This reduces duplicate integration work, but adds a
shared dependency and requires proof of isolation and lifecycle behavior. Pack
preview retains deny-network; the author browser requires the C2 connected
website/sign-in policy. Apply and verify each policy independently. Never
inherit the browser policy for Pack preview, silently relax either policy, or
fall back to an uncontained browser. Unknown capability or failed policy
verification blocks the affected path.

The selected source snapshot is sealed at the end of a sampled acquisition,
with its original UTC observation interval and binding. `capturedAt` is the
completion time of the second observation; safe provenance separately records
the first observation time as the interval start. Matching
samples do not prove no transient change or atomic page/screenshot coherence.
Text redaction and manual edits use those fixed bytes. Ordinary subsequent page animation, video, layout or compositor changes
or navigation and route changes do not by themselves invalidate it or make
it current. Keep the original source and time. A real owner, account,
connection, authorized model destination or security-authority change can
revoke it; cancellation and request changes invalidate affected pending work.
Do not infer such a change from the live URL or navigation alone. The author
may use normal Send for an eligible sealed snapshot while in manual control,
without Give control back. The normal explicit Send supplies only the selected
snapshot and frozen request. No separate page-specific approval is required.
The canonical details and Planned validation are in
[CAP-22/23 and C3/C4](../../specs/live-capture-browser.md#cap-23-select-a-fixed-snapshot-and-send-the-request).

The author can also request a local read while the normal browsing lease is
in acknowledged manual control after site sign-in. Connect and Give control
back are not prerequisites. The
explicit read temporarily releases focus and closes and verifies the owned
native input gate, captures and redacts selected text locally, drains issued work, then
revalidates the binding and restores manual input before publishing a preview.
It is not a handoff or a model Send. Popup, overlay, cancellation, timeout,
stale ownership, and uncertain gate or drain follow CAP-22's bounded
fail-closed rules. The gate does not purge already queued input; C3 detects sampled mismatches
but cannot prove continuous or atomic coherence. A normal browsing lease uses
revision 0; a
separate main-owned security-authority generation fences sign-out and other
real authority changes. Ordinary navigation alone does not revoke a sealed
snapshot.

For M1d author pages, main/native may use fixed internal
`CallDevToolsProtocolMethod` calls: `Page.createIsolatedWorld` per included
same-origin frame and `Runtime.evaluate` with `executionContextId`. C3 uses
two native viewport PNG samples and, for text-bearing requests, two bounded
visible-text samples. Compare their respective hashes with bounded retry on
mismatch. The API is not exposed to the renderer and does not permit arbitrary
scripts or protocol commands. The collector bounds traversal and its success
result; native `CapturePreview` writes each PNG to a size-limited stream.
Raw text, unselected image samples and comparison hashes stay transient in
main/native memory; never expose, retain, log, or send them. The selected PNG
may cross IPC for preview and be sent under CAP-23; do not log or persist it.

The local DOMSnapshot fixture contained hidden text and form values. A size
check after receiving its complete CDP JSON cannot bound the initial
allocation, so C3 does not require that full snapshot. The fixed collector
bounds its own result, but WebView2's CDP call does not provide a
host-enforced pre-materialization response limit. The app-owned bounds do not
bound browser-internal DOM, rendering, encoding, or transport allocations.
Keep all existing visible-text exclusions, local text redaction,
owner, security and profile boundaries. A local fixture observed the isolated
world working despite a page override, and a canvas change missed between equal
samples. Neither observation establishes product acceptance or atomicity.

For M1d profile cleanup, subscribe to the owned environment's
`BrowserProcessExited` when the environment is created, before creating
controllers that can start its browser process. Retain the matching owned
exit event through teardown, even if it arrives earlier. Close the popup and
browser controllers and, if exit has not already been observed, wait up to
five seconds for the matching exit. Then verify no browser process
using that profile is alive and use a short bounded retry for profile deletion.
Never delete while a browser process is alive or exit is uncertain. Uncertain
subscription, missing or mismatched exit, or failed deletion returns
`cleanup-pending`. A local MXC fixture observed matching exit followed by
cleanup; missing exit returned cleanup-pending. This is not product proof.
The canonical details and Planned validation are in
[C2 and C3](../../specs/live-capture-browser.md#m1d-c3-fixed-collector-and-sampled-acquisition).

Validate the manual-read gate and restoration independently from the Return
correction. The selected path is a proposal, not proof that the native host
or MXC supports it.

M2 and Integrations must establish the actual integration interface, native
window and input handling, enforced per-workload network policies, profile
lifetime, teardown, and real sign-in behavior. None is claimed to work here.
Native/UI/network/sign-in proof and release gates remain pending; no browser
redesign or UI authority is selected.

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

**Historical first-slice baseline and assignment.** The following contract
records the original fixture-only scope. Its source and activation claims
describe that earlier slice, not the committed `e70efd6` source described above.
The fixture's security boundaries still apply to fixture operations.

Implement one embedded fixture browser with local viewport capture. Keep it
outside the normal app startup and canvas registry until the sequential
renderer hookup and native acceptance below. This is the first browser
component, not completion of `PIPE-RESOURCE-15`.

The following version-1 contract was chosen for the first implementation.
The shared API, main controller/IPC, and unexposed preload factory then existed in
`src\shared\reference-browser.ts`, `src\main\reference-browser.ts`,
`src\main\reference-browser-ipc.ts`, and `src\preload\reference-browser.ts`.
At that time main startup did not register the component, and normal preload
did not expose it. This historical source baseline did not establish full
product acceptance.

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

**Existing host ownership remains with Integrations.** The local fixture
amendment below is Accepted on 2026-11-05. The additional Playwright contract
delta is also Accepted on 2026-11-05; its parent review prerequisite is
satisfied. Do not import the private spike harness or change its artifacts.
A missing native build input is
a concrete build gate, not
permission to install one.

| Owner | File reservation for the next assignment |
| --- | --- |
| Integrations, existing component | `native\webview2-host\src\addon.cc`, `native\webview2-host\binding.gyp`, `src\main\reference-browser.ts`, `src\main\reference-browser-ipc.ts`, `src\shared\reference-browser.ts`, and `src\preload\reference-browser.ts`; existing controller/IPC tests and `test\native\reference-browser-harness.cjs`. The normal preload factory stays unexposed. |
| Integrations, under the accepted Playwright contract | Retain the bounded control/input gate and typed hide/release work. Own `test\native\reference-browser-renderer-harness.cjs`, new `test\native\reference-browser-playwright-driver.cjs`, and `test\fixtures\reference-browser\preload.ts`. Add only the reviewed fixture-native debugging option and observation adapter below; prove the bridge, actual Playwright connection, and failure cases before handing it to Experience. Preserve partial work; a stub does not establish Playwright acceptance. |
| Integrations, approved dependency reservation | Own the `package.json`/`package-lock.json` change for one exact pinned `playwright-core` devDependency, chosen later from the trusted registry. No version is selected here. Do not add `playwright`, `@playwright/test`, a browser download, or unrelated dependency/build changes. |
| Experience, sequential follow-up | Own new `src\renderer\reference-browser.ts` and `test\fixtures\reference-browser\renderer.html`/`renderer.ts`. Mount the real native slot, Fluent toolbar, and local capture display through the isolated entrypoint below. Coordinate harmless static scrolling content in the existing synthetic page with Integrations. Reuse existing Fluent UI 2 components/styles; do not clone the app shell or register a browser in the normal canvas catalog. |
| Deferred normal-app hookup | No assignment here changes `src\main\index.ts`, `src\preload\index.ts`, `src\shared\ipc.ts`, `src\shared\chat.ts`, or `src\renderer\index.ts`. Normal activation needs a separate reviewed assignment and the native/privacy gates below. Except for the single approved dependency reservation above, package manifests/locks, root build scripts, CI, C3 tests, and existing resource-preview routes remain outside this handoff. |

The minimum proof is the dedicated Electron window hosting a synthetic page
as a native child and returning its local viewport PNG, with denied egress,
safe lifecycle, and zero SDK/model content dispatch. The harness is not a second browser
framework or a new dynamic SDK bridge.

| Acceptance case | Required evidence | State |
| --- | --- | --- |
| Embedded page and viewport capture | Load the registered synthetic page in the native child; match PNG dimensions to the physical slot, verify hash/time, and reject a capture over 8 MiB. No page content reaches a model, network log, or project file. | Planned |
| Trust and navigation | Reject untrusted sender/subframe, unknown fixture/browser ID, wrong project/path/version, URL/HTML/script/CDP/path inputs, stale layout, and remote navigation/subresource/popup/download/permission attempts. Assert no external handler or page-triggered network request runs. | Planned |
| Native layout and keyboard | Verify resize and 150% scaling; move across monitors with different DPI; use real Tab and Shift+Tab in both directions. Verify toolbar click releases native focus, hidden tabs/collapse hide the native child, and acknowledged hide prevents overlays/dialogs from being covered. The spike does not close these cases. | Planned |
| Cancellation and recovery | Hold initialization/capture, then cancel, switch project, close twice, time out, or force a native failure. Verify one terminal result, no late capture, safe partial-init teardown, bounded process exit, and owned-profile cleanup or an explicit cleanup-pending result. Reload must be deliberate. | Planned |
| Honest unavailable and Send states | Missing/unsupported runtime or add-on leaves the app usable without a browser, installer, or automatic fallback launch. The authenticated-read route stays unsupported; local capture remains unreviewed and cannot authorize Send. Spy transports observe zero browser-triggered SDK/model calls. | Planned |

Integrations can implement and run fixture/controller tests now using available
tools. The native harness proves the embedded component; it does not prove
the app's renderer hookup. Experience's sequential hookup and real native
keyboard/layering/DPI checks are required before enabling a browser canvas in
normal app use. No new visual system or UI concept is selected by this ADR.

### Renderer fixture and control-handoff amendment — Accepted

**Local fixture mechanism Accepted on 2026-11-05.** The author requires **Take over**
to pause agent browser actions and allow manual control, followed by explicit
**Give control back** from the page left open. The canonical states, actors,
ordering, and failure rules are
[CAP-9/CAP-10](../../specs/live-capture-browser.md#m1d-control-handoff-contract--accepted).
This amendment accepts only the smallest local fixture route to prove that contract.
It does not amend the accepted native-host decision or ADR 0005.

**Historical source-verified baseline for the initial amendment.** The shared API then had fixture `open`, `layout`,
`focus`, `captureLocal`, `cancel`, `close`, `state`, and `onTabOut`. It has no
agent driver, task/session control state, input gate, or handoff operations.
The main controller's `hideForOverlay(window, browserId)` returns true only
when both native hide and focus release succeed, but IPC/preload omit it.
At that time `layout` could show the child again; hide alone was not an overlay latch.
The app's declared canvas types are only `project`, `references`, and
`edition`. Do not label the existing fixture host as agent-controlled.

**Options and accepted choice.** Enabling normal main/preload startup now would
expose an unaccepted native path to ordinary projects. A renderer mock would
not prove native acknowledgement or control. A feature-flag system, dynamic
registry, or generic bridge adds authority this step does not need. The initial
choice excluded a CDP driver; the later user-approved Playwright selection has
only the bounded exception specified in the Accepted delta below.
Instead, use one separately launched renderer fixture harness, the existing
main controller/IPC and typed preload factory, and one reusable renderer
component. No normal startup switch or user setting is added.

The harness owns exactly one trusted sandboxed Electron window. It bundles
only its dedicated preload and renderer entrypoints with the installed
esbuild tooling into a unique project-local `test\artifacts\` run directory;
it does not run the root build or overwrite `dist`. Load only the bundled
trusted renderer HTML with a restrictive CSP. Keep the synthetic WebView2
document separate, without preload or app API. The fixture preload exposes
only the typed browser API, not `DesktopApi`, chat, SDK, arbitrary IPC, or
filesystem access. Main registers handlers for that exact window/main frame
using `trusted-app-window.ts` and rejects renderer navigation away from the
fixture entrypoint. Close unregisters handlers/listeners and invalidates all
pending operations. Normal app/package entrypoints never load this harness.

The harness supplies the synthetic project/version/request and synthetic
task/session through main test dependencies. It reads no author project or
session. The fixture driver runs only a bounded local viewport-capture task
and fresh-image reevaluation; it cannot navigate, inject input/script, connect
an SDK, or call a model. Native manual scrolling of static fixture content
provides a changed viewport without relaxing navigation or script policy.
Keep the existing host-only harness independent. This renderer fixture is
not a second app shell or a new autonomous browser framework.

#### Accepted fixture typed extension and authority

The following describes the **accepted version-2 local fixture contract**,
not evidence that its APIs are implemented.
Keep the existing narrow API; do not add a generic dispatch operation.

| Producer → consumer | Allowed data, binding, and result |
| --- | --- |
| Main → fixture preload/renderer | Preserve `open`'s ready/unavailable result. `ready.state` and `state` carry `protocolVersion: 2` with the existing browser/owner/navigation fields, plus `controlState`, monotonic `controlEpoch`, `driverKind` (`none`, `synthetic-fixture`, or later `runtime`), `taskBound`, `overlayHidden`, and monotonic `overlayEpoch`. A typed `onStateChanged` subscription carries the same snapshot. Live snapshots have `kind: "ready"`; a terminal snapshot has `kind: "stopped"`, `visible: false`, and reason `cancelled`, `context-changed`, `task-ended`, or `operation-failed`. No task/session credentials, URLs, profile paths, native handles, or page data are in state. |
| Trusted renderer → main | `takeOver(browserId, expectedControlEpoch)` and `giveControlBack(browserId, expectedControlEpoch)` request CAP-9 transitions. Return the resulting version-2 snapshot only after its safe acknowledgement. Epochs detect stale requests; they grant no authority. The renderer cannot choose a task, session, driver, control state, or approval. |
| Main → driver/native host | Main binds any driver to the browser's trusted window, canonical project-file identity, project version, request ID, owner generation, and main-held task/session identity and generation. Driver dispatch also checks control epoch and navigation generation. Main alone is authorized to call `setManualInput(enabled: boolean): boolean`; true acknowledges that the native keyboard/pointer input gate is applied. For the screenshot-only fixture, the [2026-11-06 amendment](#native-input-gate-correction--accepted) replaces the original clause "including rejection of input queued before disabling": input that is already queued or dispatched can still act, and no purge is claimed. Renderer masking or loss of focus is not an input gate. No general script, CDP, or input-injection bridge is permitted. |
| Trusted renderer → main → native host | `hideForOverlay(browserId, expectedOverlayEpoch)` latches the child hidden, advances `overlayEpoch`, then uses the existing main hide/release method. A successful typed acknowledgement includes the new epoch and confirms both hide and focus release. Until then, do not show the Electron overlay. Layout cannot clear the latch. |
| Trusted renderer → main | `releaseOverlay(browserId, expectedOverlayEpoch)` clears only the matching acknowledged latch and advances `overlayEpoch`; it does not focus/show the child or return ownership. A subsequent fresh `layout` must include the current `overlayEpoch` as well as its monotonic layout sequence before main can show the slot. Reject old-epoch layouts and late releases. Use one aggregate overlay latch per window, not a dialog registry. |

Version 2 is fixture-only. A missing or mismatched protocol version leaves
controls unavailable; do not silently use a version-1 client for handoff.
Validate exact argument shapes and the trusted sender before dispatch. Check
the current binding on entry and after asynchronous work. The renderer ignores
snapshots from a different browser/owner generation or an older epoch, and
unsubscribes on disposal. A stale/duplicate request returns a rejection without
changing current ownership. State refresh is not permission to retry a handoff
automatically.
Driver stop/drain and current-viewport reevaluation are main-internal fixture
dependencies, not new renderer RPCs. Reevaluation may return `ready` or
`no-longer-valid`; only `ready` permits dispatch. Do not copy raw driver errors
into state.

Manual native input starts blocked until main can acknowledge `manual`; it
stays blocked in `agent` and both transition states. Starting the synthetic
task is a deliberate harness action, never a renderer claim that an agent is
running. During takeover main invalidates all queued/late work and waits for
in-flight effects to stop before enabling manual input. During return main
disables manual input before observing the current visible viewport. A hidden
or collapsed slot or active overlay blocks return until a fresh visible layout
is acknowledged. Layout, focus, and hide/release never change control ownership.
`focus` succeeds only for a visible, unlatched slot in acknowledged `manual`.
No browser action is dispatched while the overlay latch is held.

Handoff and overlay operations have a 10-second deadline. An uncertain native
input, hide/release, driver-stop, or reevaluation result closes the action gate,
invalidates the transition, and tears down the host; never acknowledge success
or draw over an uncertain native child. Cancel, context/session change, and
native failure invalidate every pending result. Retain the accepted five-second
owned-process exit wait and cleanup-pending behavior; uncertain profiles are
not deleted. Wrong-owner/malformed/stale requests do not tear down another
valid owner's browser.

#### Amendment proof and remaining dependency

| Criterion | Required evidence | State |
| --- | --- | --- |
| Isolated renderer activation | Launch only the dedicated fixture entrypoint; prove normal startup/catalog/preload stay unchanged, only the registered synthetic document opens, no author project/session is read, and SDK/model/external-network counters stay zero. The Accepted Playwright delta separately accounts for allowed loopback debugging traffic; do not report all network traffic as zero. Verify missing/mismatched version and unavailable native host leave usable error/close controls. | Planned |
| Honest control and safe handoff | Exercise both buttons against the labelled synthetic driver, no-driver manual mode, in-flight capture, queued/late action, duplicate/stale epoch, manual scrolling, and fresh current-viewport reevaluation. Verify manual input stays blocked before takeover acknowledgement and during return. Cover all CAP-9 failure/context/session cases. | Planned |
| Overlay and native input | Prove acknowledged hide plus focus release before an Electron overlay; reject delayed layouts/releases from an old overlay epoch. Show the child only after explicit release and fresh layout. Verify Tab/Shift+Tab, toolbar focus, hidden/collapsed slots, resize, 150% and mixed-monitor DPI without an ownership change or automatic return. | Planned |
| Cancellation and privacy | Cancel each pending transition; force stop/input/hide/reevaluation failure and timeout. Verify no late success/action, one terminal outcome, safe teardown/cleanup-pending, 8 MiB local-only unreviewed capture, `maySend: false`, no egress/SSO/SDK/model calls, and no authenticated-read or Send enablement. | Planned |

A synthetic capture driver proves arbitration, acknowledgement, stale-work
rejection, and local current-view reevaluation only. At the time of this
amendment, the source had no agent browser driver. ADR 0019 later accepted a
separate Playwright tool path for the normal WebView2 browser. That path does
not use this fixture's handoff states and does not prove a stop barrier for
in-flight effects. Its own implementation and validation remain in
[CAP-25](../../specs/live-capture-browser.md#cap-25-live-agent-control-of-a-shared-page--accepted-on-2026-11-11).
This amendment still does not authorize the fixture driver to control live
pages or approve broader capture behavior.

Parent direct review passed. On 2026-11-05, the author selected **Build and
verify the local handoff first (Recommended)**. This accepts only the bounded
local fixture mechanism and control contract. Implementation, fixture proof,
native/author acceptance, normal-app activation, and release are separate.
No full M1d, C7, or C8 completion follows from this amendment.

### Playwright local fixture driver delta — Accepted

**Contract Accepted on 2026-11-05 after parent review and explicit author
approval.** The author selected
**Approve playwright-core and fixture-only debugging (Recommended)**.
This delta replaces the fixture driver implementation choice, not the accepted
handoff states, native host, normal-app boundary, or full capture proposal.

Microsoft's [WebView2 Playwright guide](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/playwright)
links to [Playwright's WebView2 documentation](https://playwright.dev/docs/webview2).
The documented route uses a per-environment `--remote-debugging-port`, an
isolated user-data folder, and `chromium.connectOverCDP`. Playwright Electron
automation does not control this native WebView2 child. At the dependency
check for this delta, neither manifest nor lock declared Playwright, and
workspace resolution failed for `playwright`, `playwright-core`, and
`@playwright/test`. That check and the unselected dependency reservation were
historical. The committed `e70efd6` manifest declares `playwright-core`
1.64.1; this alone proves neither fixture operation nor packaging and approves
no managed-browser download.

This is a narrow exception to the original no-CDP fixture policy, **only for
the dedicated harness/main observation driver**. It is not a generic native
CDP/script method, arbitrary browser-argument option, renderer capability,
or permission for a production driver. Ordinary host creation requests no
debugging, and normal app entrypoints never import or activate the adapter.

| Producer → consumer | Bounded data, authority, and failure contract |
| --- | --- |
| Harness main → native environment creation | Supply only a typed `fixtureDebugging: { port: number }` creation option, with an integer from 1 through 65535 allocated for this owned run; reject unknown keys. Ordinary creation omits this option. Native code constructs the fixed `--remote-debugging-port` argument for that environment before creation. Never accept this option, generic arguments, endpoint URLs, scripts, profile paths, or targets through renderer IPC. Do not set environment-wide debugging options. Preserve the fresh owned profile, SSO off, and existing native policies. |
| Owned native environment → harness main → Playwright | Native supplies only its owned browser-process ID and host target ID as main-only identity metadata, not a generic CDP query API. Before `chromium.connectOverCDP`, verify the unique loopback listener belongs to that process and fresh profile. Validate discovery and WebSocket addresses remain on that owned loopback endpoint; reject redirects or foreign listeners. Before observing, select only the expected existing context and native-attested synthetic-document target, bound to the browser/window/project/version/request/session generations. URL or port equality alone is not ownership proof. Unexpected context/target, collision, lost binding, or unprovable ownership blocks driver use and tears down only the owned host. Never reuse, reconfigure, or terminate another process. |
| Main-owned Playwright adapter → existing control gate | Run a finite, serialized task that observes only the current synthetic-page viewport. Permit connection/lifecycle bookkeeping needed for that observation, not new pages/contexts, navigation, clicks, scrolling, keyboard input, DOM extraction, authored evaluation, init scripts, or script injection. Manual author scrolling is allowed only after acknowledged takeover. Retain the existing local capture envelope, 8 MiB PNG limit, dimensions/hash/time and generation checks, `unreviewed`, and `maySend: false`; no new renderer payload or Send path is added. |
| Harness main → renderer | Keep `driverKind: synthetic-fixture` for this local synthetic task; it is not `runtime`. Show **Playwright fixture driver** only after the actual connection and target binding succeed. Keep endpoints, ports, profile paths, protocol clients, and raw CDP commands/results out of state, preload, and renderer APIs. If Playwright cannot attach safely, report unavailable/manual-only use; do not silently substitute a stub and claim driver proof. |

The debugger has broad browser authority. Loopback is **not authentication**
and does not make the endpoint private from other local processes. A main-only
observation adapter restricts this app's use, not the authority of the debugger.
The renderer's version-2 API and handoff actions do not change.
Use only a fresh synthetic profile with no author project, private page, sign-in,
or credentials. Do not read/export cookies or storage, enable tracing/HAR/video,
or log endpoint addresses, page pixels, or protocol payloads. Keep native
navigation, subresource, popup, download, permission, and external-protocol
guards as defense in depth; CDP is not made read-only by those guards.

During fixture execution, record permitted loopback debugging traffic
separately. External egress, DNS/live-site requests, SDK/model calls, cloud
traffic, and browser downloads remain zero. The exception does not let the
WebView2 page fetch loopback resources. Observe and prove the current
disabled-page-script policy without silently enabling scripts, injecting
helpers, or weakening CSP/native guards.
If Playwright connection or observation requires that relaxation, stop and
report a compatibility blocker.

The accepted control epochs, native input gate, 10-second deadlines, and return
from the current visible page remain mandatory. Takeover first closes dispatch and
invalidates queued work, then drains issued Playwright operations and prevents
their callbacks from scheduling more work. Only then acknowledge manual input.
Ignoring a late result or disconnecting is not a stop barrier. During manual
control, admit no driver observation or action; passive closure/failure events
may invalidate the session. Return closes the native input gate, rechecks the same
owned task/context/target, and takes a fresh viewport observation before local
reevaluation; never reuse an old image, action, or observation queue.

The endpoint lasts no longer than its owned fixture environment. Cancel,
terminal failure, window close, or context/session change invalidates pending
work and closes the connection and owned host. Verify the owned listener and
process exit before profile cleanup. Preserve the five-second exit deadline
and cleanup-pending result when exit or ownership is uncertain. Do not delete
a live/unknown profile or acknowledge successful handoff after uncertainty.

| Delta proof | Required evidence | State |
| --- | --- | --- |
| Actual connection and isolation | Verify an actual `playwright-core` connection to the owned native WebView2 target, exact pinned dependency, no browser download, no normal-app activation, no renderer CDP access, and rejection of foreign listener/context/target or stale binding. | Planned |
| Observation compatibility and handoff | With page scripts still disabled and native policy unchanged, observe a viewport, hold an issued operation during takeover, prove drain/no later command after acknowledgement, manually scroll, then return using a fresh observation. Cover epochs, timeout, cancellation, native input gating, disconnect, process failure, and no stub substitution. | Planned |
| Authority, traffic, and lifetime | Verify the adapter admits no injected input/script/navigation or mutation; PNG limits and Send blocks remain. Separately record allowed loopback traffic and zero external egress/SDK/model calls. Verify owned endpoint/process teardown, safe cleanup-pending, and no protocol/profile/content leakage. | Planned |

These are local fixture checks, not real-site automation, author acceptance,
normal-app enablement, full M1d/M2 completion, or release evidence. No
production agent runtime is commissioned.

### Native input-gate correction — Accepted

**Accepted on 2026-11-06 for the screenshot-only local fixture only.** The
author selected **Approve the simpler screenshot-only handoff
(Recommended)**. Acceptance does not establish implementation or verification.

The official sources checked below do not establish a supported fence for
browser input that is already queued or dispatched. This does not establish
that such a fence is impossible. For this fixture, the author accepts the
residual risk instead of a fence: input that the browser received before the
gate closed can still act for a short time. The worst result is a local
capture that is slightly out of date. That capture stays `unreviewed` with
`maySend: false`, and the screenshot-only driver takes no action from it.
This amendment replaces only the queued-input rejection clause. All other
accepted handoff states, epochs, deadlines, and boundaries are unchanged.

Static inspection of the installed GitHub Copilot app (version 1.1.35) found
that its agent browser actions run as JavaScript in the page, and that its
screenshots are captured natively. The inspection did not recover its native
input calls. It does not establish whether that app gates user input. Demo
Creator does not copy that design.

At the correction's source inspection, the add-on's `InputGateTreeUsesCurrentThread` required every descendant
to share the app thread/process. `WH_GETMESSAGE` is installed on that one
thread. `VerifyQueuedInputGate` posts to the app-owned host, not a WebView2
child. Those checks cannot establish coverage of the browser's queues.
The reported default fixture failure at `input-gate/foreign-tree`, with
`foreignChildMatchesBrowserProcess: true`, is consistent with that source
restriction; it is not PNG, handoff, or independent cleanup evidence.

#### Supported basis and limits

- Windows [EnableWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-enablewindow)
  documents implicit disabling of children and exclusion of disabled children
  from mouse targeting. [Disabled windows](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-features#disabled-windows)
  documents loss of focus for a focused descendant when its parent is disabled.
  These HWND ancestry rules do not require every descendant to use the app
  thread. The WebView2 [controller](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2controller)
  supports an app-created child HWND as its parent; its
  [process model](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model)
  is explicitly multi-process. A foreign thread is not by itself a reason to
  replace that host architecture.
- This supports an ancestor gate for normal physical keyboard/mouse input and
  focus, **not a cross-process queue-purge guarantee**. Disabled windows can
  still receive programmatic messages.
  [GetMessage](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getmessage)
  retrieves the calling thread's messages; an app-thread hook or sentinel
  cannot certify a browser thread's backlog. Do not treat parent readback,
  a sleep, loss of focus, or Playwright drain as proof of native input drain.
- [SetWindowsHookEx](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowshookexw)
  requires a DLL hook for another process's thread. Do not inject a hook,
  subclass a foreign window, or add a global input hook to extend this gate.
  [Composition hosting](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2compositioncontroller)
  adds visual-tree and mouse/pointer forwarding work and still uses controller
  focus. It is not selected here and is not documented as a pending-input
  purge. The present failure does not establish that composition is necessary.

#### Accepted correction boundary

1. Keep the existing app-owned parent/thread and generation checks. Create the
   dedicated child host disabled before creating its WebView2 controller.
   Validate that the live controller's `ParentWindow` is that owned host under
   the trusted Electron window. Use public HWND ancestry and owned-environment
   provenance, not Chromium window-class names or a browser-PID allowlist.
   Do not change the enabled state of foreign children individually.
2. Main alone toggles the owned host with `EnableWindow` and reads its state
   back. The function's return value reports the previous state, not success.
   Keep the host disabled outside acknowledged `manual`; keep the Electron
   toolbar usable. Do not use the same-thread descendant check
   (`InputGateTreeUsesCurrentThread`), the app-thread `WH_GETMESSAGE` hook, or
   the posted-message self-test (`VerifyQueuedInputGate`) as gate readiness.
   They cannot cover the browser's queues, and the descendant check rejects
   every real WebView2 tree. Removing them is not permission to change
   `foreign-tree` into a successful PID-match check.
3. Explicit **Give control back** authorizes main to call `releaseFocus()` on
   the same captured, owned host instance before `setManualInput(false)`.
   The author does not have to move physical focus away first. After successful
   release, close the manual input gate. Before acknowledging that closed gate,
   verify focus and mouse capture are outside the gated subtree.
   [GetGUIThreadInfo](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getguithreadinfo)
   can inspect another GUI thread; unknown or unstable state must fail closed.
   [ReleaseCapture](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-releasecapture)
   affects the calling thread, not every WebView2 child. Do not infer that it
   cancelled foreign capture. Retain the separate acknowledged native hide
   and focus release before an Electron overlay; disabling alone does not hide.
4. `setManualInput(false)` succeeds only after steps 1 to 3 pass. It does not
   claim to purge input that is already queued or dispatched. On return, verify
   the closed manual gate, owned-host readback, ancestry, and outside-subtree
   focus/capture after the authorized release, before a fresh local capture of
   the current viewport. Reevaluate the same valid task with that capture;
   only `ready` permits agent dispatch. Never reuse an earlier capture.
   A false result or exception from `releaseFocus()`, a failed or uncertain
   readback, ancestry, focus, or capture check, or persistent focus or mouse
   capture in a foreign child of the gated subtree enters `stopped` with the
   existing close behavior. Retain the 10-second deadline and all owner, epoch,
   binding, overlay, and cancellation checks, including their existing
   request-rejection, transition-invalidation, and cleanup rules. Stale work
   must not acknowledge success or resume dispatch.

This release-before-gate ordering clarifies the accepted routine return
operation. It does not establish implementation or native verification.

No renderer API, control state, protocol version, Playwright permission, page
guard, disabled-script policy, capture limit, or cleanup deadline changes.
The driver remains screenshot-only; only the author may supply manual input
after takeover. Experience's consumer contract is unchanged.
A driver that can click, type, scroll, or navigate is outside this amendment.
It needs a separate review, including how it validates its target at the time
of each action. This amendment does not select that design.
At the time, source implementation waited for parent review and a separate
Integrations assignment. A native proof run still needs separate authorization.

| Correction proof | Required evidence | State |
| --- | --- | --- |
| Physical denial with positive controls | On the actual cross-process WebView2 child, use a real keyboard and mouse with a static scrollable synthetic page and harmless local input control. Show that manual input changes the intended page only after takeover; the same clicks, wheel, typing, Tab/Shift+Tab, and focus attempts do not affect it in agent/transition states. Include held keys, drag/capture, child creation/recreation, and supported pointer/IME routes. Posted messages, DOM events, Playwright input, and native booleans alone are not physical-input proof. | Planned |
| Gate checks and fresh capture on return | On the actual browser child, race held physical input with return, cancellation, and context change. Verify that the owned-host readback, `ParentWindow` ancestry, and focus/capture checks pass before acknowledgement; that no driver dispatch follows takeover; and that return closes the gate before it takes a fresh current-viewport capture and reevaluates the same task. Record any pre-gate input that acts after acknowledgement as the accepted residual limit, not as a purge failure or pass. | Planned |
| Overlay, focus, and visible capture | Verify hide plus focus/capture release before overlays, stale-layout/release rejection, explicit restore, and no ownership change on overlay dismissal. Verify real Tab in both directions, toolbar access, resize and mixed DPI, and a nonblank correctly bounded local PNG while gated. Keep all existing screenshot-only, 8 MiB, unreviewed/Send-block, and traffic checks. | Planned |
| Failure and independent cleanup | Force gate/ancestry/focus/capture uncertainty, timeout, cancel, and native failure. Verify one stopped result, no late acknowledgement, owned process exit and debugger-listener closure where enabled, and separately observed owned-profile removal or cleanup-pending. A `closed` result alone is not process/profile proof; never delete a live or unknown profile. | Planned |

A queued-input fence is no longer a prerequisite for this screenshot-only
fixture. It remains unestablished, and no document may claim it. No host
replacement, such as composition hosting, and no input action, production
driver, live or private site, normal-app activation, Playwright removal, or
permission expansion is approved.

### Gates outside this decision

- **Before real-site use:** apply the approved C2 browsing and sign-in policy,
  isolated-profile protection and cleanup review, and the native
  focus/layering/DPI cases above. C2 permits normal site sign-in and reading
  without Connect; CAP-22 permits the local read in manual control without
  Return. Validate its native gate, focus, drain and restoration checks
  separately from the Return correction above. Connect is only for app-owned
  sign-in support when needed.
  Do not persist a signed-in profile or enable a private-site path merely
  because the fixture slice passed. The author performs sign-in. Cross-tenant
  Conditional Access support is not established by the recovered report.
- **Before page-content Send:** implement and verify the existing
  `PIPE-RESOURCE-15` request-bound capture, bounded readiness, same-origin
  extraction, local text redaction, snapshot integrity, cancellation, binding
  invalidation, and normal explicit Send. The host alone supplies none
  of these guarantees. Keep unimplemented page supply blocked.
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
The accepted local renderer/handoff amendment is separate from the original
accepted host slice.
`PIPE-RESOURCE-15` remains Proposed for the full flow. Its older start-work
gate is resolved only for this slice by this ADR; the coordinator must
synchronize that wording and the roadmap without changing acceptance states.

### Full reference capture flow — Proposed

The following end-to-end requirements remain Proposed beyond the accepted
host slice. For bounded M1d, C2 supersedes the older approved-site and
per-site permission wording here; CAP-22/23 supersede conflicting capture and
Send wording. The wider flow is not thereby approved.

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
- Redact selected text locally before any model request. Detect and mask values such as
  subscription IDs, keys, secrets in connection strings, and email
  addresses. Show the selected content and allow the author to remove it or
  add opaque image marks. A detector cannot prove that all secrets were found
  in text or remove sensitive content from pixels; text-redaction failure
  blocks model supply.
- Send only selected screenshots and locally redacted visible text or
  accessibility data with the author's normal explicit request Send. Send
  screenshots as captured unless the author explicitly makes a manual
  redaction edit. Do not collect or send cookies, tokens, or browser storage.
  Do not send raw tenant and subscription IDs in text. Captured pixels can contain
  sensitive content. Keep the signed-in page, unselected working capture, and
  browser profile on the device. Project retention and summary approval remain
  separate from model submission.
- Produce a structured page summary with the page type, key UI regions,
  visible controls and data, author-approved navigation path, tenant context
  label, and links to the screenshot or text evidence. Mark each claim as
  observed or inferred, as in video evidence. Do not claim hidden state or
  actions that the capture does not show.
- Show the capture time and a content hash. A tenant, subscription, page, or
  source change can make a saved summary stale. This does not invalidate a
  sealed M1d snapshot for ordinary subsequent visual changes. Refresh and
  re-analyze only after an explicit author action; preserve the prior approved
  result until the author applies its replacement.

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
**Reading Azure portal page…** and allow **Cancel**. After local text redaction,
show the selected evidence and use the author's normal explicit Send.
Do not call the model on capture or if the author cancels before dispatch.
Cache only evidence with redacted text, a timestamp and source hash. Show the timestamp when it is reused and offer explicit **Refresh**.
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
redaction controls, and acceptance criteria. The roadmap proposes a separate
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
- [Shared CAP-9/CAP-10 control handoff](../../specs/live-capture-browser.md#m1d-control-handoff-contract--accepted)
- [Architecture overview](../overview.md#9-architecture-decisions)
