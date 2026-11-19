# ADR 0017: Show an isolated interactive Pack gallery

**Status:** Accepted on 2026-11-10, with the host architecture amended on
2026-11-18.

The app-owned `WebContentsView` host is the accepted design. The source
implementation is in the working tree. On 2026-11-18, a fresh packaged Windows
build passed 8 Windows native acceptance tests. Focused preview checks passed
71. The tests covered MXC worker policy and cleanup, worker message rejection,
and app-owned embedded-preview display, control, sandbox, network denial, and
cleanup. The author approved isolated Pack preview for production runtime on
2026-11-18. Production `runtimeAcceptance` is accepted for this Pack preview
path only. Full M2 acceptance, M2.3, release, and deployment remain Planned.

**Scoped revision — 2026-11-11:** The user decided: "Retain an explicit
non-isolated mode and revise the spec". This replaces the original ban on
a preview opt-out with an explicitly selected non-isolated mode. The default
isolated mode and its native acceptance gate remain unchanged. The user also
chose "Both" selection locations: the Pack preview panel and app Settings.
The user then confirmed: "Both controls change one app-wide setting".
Both controls show and change the same app-wide current-session preview-mode
value; neither creates a per-Pack override. The user decided: "Reset to
isolated mode on each app start (Recommended)". The user also decided: "Show
a persistent warning without a confirmation step".

**Accepted scoped amendment — 2026-11-18:** Use an app-owned
`WebContentsView` in the existing app main process. Keep the Pack build worker
inside MXC and run Pack output only in the sandboxed renderer. This replaces
the proposed separate display helper and the paused native HWND bridge. The
architecture and isolated Pack preview production runtime are accepted on
2026-11-18. Other native, release, and deployment criteria remain Planned.

## Context

This decision places an interactive Pack gallery in the app, with no local
server. The gallery shows Pack components and their
declared controls; the author can use them live. A Pack preview is not a
recording or a Demo Preview.

[PACK-28](../../specs/product-packs.md) requires offline isolated preview by
default and retains non-isolated preview only by explicit author selection.
The existing [PACKFMT-12](../../specs/product-pack-format.md#structured-creation-and-minimum-v1-bundle-proposed)
previously proposed declarative components. This proposal instead uses
generated React/TSX. The production `runtimeAcceptance` gate for isolated Pack
preview was accepted on 2026-11-18 after local packaged native acceptance and
author approval.

At baseline `19da5c4ec100f4dcfcd0746706c88d4732d9b102`, the Pack build
service emits React/TSX JavaScript. The normal app does not supply a Pack
preview host or build a helper entry point. Host and framed process-protocol
source exists, but does not establish a working gallery or native isolation.

The recovered WIP has a persisted `enabled:false` preference, trusted IPC,
and a preload API for non-isolated dispatch, but no renderer Settings control
for selecting it was found. The
[Pack specification](../../specs/product-packs.md#preview-mode-source-facts-2026-11-11-wip)
records those source facts separately from the intended UX and runtime proof.
The decided session-only reset rule replaces that persisted preference
behavior. The current implementation uses the accepted session-only policy.

This proposal does not change M1d browser behavior, Demo recording or Demo
Preview, or Pack evidence and rights checks.

## Options considered

| Option | Benefits | Costs and limits |
| --- | --- | --- |
| Keep preview blocked | Adds no executable surface or new isolation risk | Authors cannot use a Pack gallery |
| Render generated components in the trusted app renderer | Reuses the app UI | Gives untrusted Pack code the app's trust boundary; not acceptable |
| Display a sandboxed `WebContentsView` inside the app | Supports live input beside Pack controls and uses Electron's app-owned view hierarchy | Pack build execution remains in MXC; Chromium rendering runs outside MXC |
| Retain an explicitly selected non-isolated mode alongside the isolated default | Preserves the author's deliberate alternate path without automatic fallback | Bypasses MXC runtime acceptance and requires explicit selection in each app session |
| Serve a gallery on localhost and open a browser window | Uses familiar browser navigation and could be easier to open separately | Conflicts with the current deny-network boundary unless a new safe isolation and network design is approved; adds local-server exposure and packaging work |
| Stream encoded frames from an offscreen sandbox | Avoids embedding a helper window in the app | Adds capture, encoding, transport, decoding, latency, and input mapping; its security and performance also need proof |

### Embedded view versus local server

| Question | Embedded isolated view | Local server and browser |
| --- | --- | --- |
| Author experience | The live gallery sits beside Pack controls in the app. Window focus, resizing, and keyboard access need native testing. | A separate browser window may feel familiar and can be resized independently, but the author must move between it and the Pack workspace. |
| Screenshot Send | An explicit capture can open the existing screenshot editor and Send to Pack chat. Confirm visible bounds, scale, and ownership before capture. | The author needs an explicit capture path for the correct gallery window, then the same editor and Pack Send. Window selection, occlusion, and ownership need testing; a server URL alone is not image evidence. |
| Generated code and Node | Run the selected code only in the sandboxed renderer. The build worker runs in MXC; the renderer does not. Renderer Node integration stays off. | A normal external browser is outside the app's embedded renderer boundary and cannot be assumed isolated. A local server must not give generated code Node, filesystem, or generic host IPC access. |
| Network and localhost | Pack policy denies egress, ingress, and host loopback. The app supplies verified resources through the framed pipe, not an HTTP endpoint. | A server needs a reachable listener. Pack's current policy denies inbound and host loopback; whether a fully contained listener and browser can communicate under that policy is unverified. A host listener or policy change needs separate approval and proof. |
| Other processes and sites | No gallery listener is proposed. Native window handles, focus, clipping, and the renderer bridge still require isolation tests. | Other local processes or websites may try the listener. Origin checks, session authorization, DNS rebinding, port reuse, request limits, lifetime, and URL or token leakage need a threat model and native tests; a secret URL alone is not sufficient. |
| Effort and packaging | Reuse the app's Electron runtime and verify view ownership, bounds, focus, sandbox, and cleanup. | Package and supervise the server and its browser/runtime as well as an authorized endpoint, cleanup, and confinement. |

The accepted decision selects the embedded view and excludes the local server.
This table records the trade-offs.

Screenshot capture is an explicit author action. The author
may mark up the image and optionally use **Redact**; only explicit Send
supplies it to Pack chat. A chat attachment is not Pack evidence. Existing
checks for actual Pack evidence and rights stay unchanged. These are intended
behaviors, not evidence that the gallery capture path is implemented.

## Decision

### Default isolated mode

Use an app-owned `WebContentsView` embedded in the Pack workspace. The
existing app main process creates the view, attaches it to the main window's
`contentView`, and owns its bounds, visibility, focus, and cleanup. Do not
start a separate display process or a local server.

Run the fixed Pack build worker inside MXC with the explicit Pack policy:
network egress, ingress, and host loopback are denied. Run generated Pack
JavaScript only in the `WebContentsView` renderer, outside MXC. Failed or
unknown isolation blocks the selected preview mode. Do not use the connected
M1d browser policy or silently fall back to non-isolated mode.

### Explicit non-isolated mode

Retain non-isolated preview only when the author explicitly selects it in
the current app session.
This mode bypasses the MXC runtime-acceptance gate; it does not satisfy that
gate or validate the isolated runtime. The Pack build worker still runs inside
MXC, and the app-owned `WebContentsView` still uses Chromium's renderer
sandbox. Do not count this mode toward MXC acceptance or the isolated
production gate. Never enable it silently or as a fallback when isolated
preview is blocked.

Provide preview-mode selection in the Pack preview panel and app Settings.
Both controls show and change the same app-wide current-session value, not
per-Pack overrides. Neither control takes precedence over the other.
Every app start begins in isolated mode. An existing saved `enabled:false`
preference must not select non-isolated mode at app start.
While non-isolated mode is selected, show a persistent warning. Do not add a
confirmation step. The product warning does not authorize an agent to run
generated code or bypass tool-level consent. This mode does not authorize
a local server or change capture, evidence, provenance, rights, model-Send,
or library acceptance requirements.

### Shared preview contracts

The following app-level checks remain requirements in both modes.
They do not establish containment or validated behavior for non-isolated mode.

The gallery wrapper is app-owned. It presents the selected Pack's components,
declared controls, supported themes and scales, and labelled local fixtures.
Authors can use controls directly and see changes in local simulation state.
Gallery interaction does not send data to a model, install or accept a Pack,
or grant evidence or rights permission. Missing or unsupported components,
controls, fixtures, and profiles show a finding; they are not silently replaced.

The fixed Pack build worker runs inside MXC with the pinned static-import
allowlist. Main sends selected source, assets, and fixtures as bounded bytes.
It validates the worker's result and sends the verified, hash-bound browser
output to the app-owned preview host through the framed in-process pipe. The
host loads the output only in the sandboxed `WebContentsView` renderer, not
in app main. Do not fetch or install dependencies at preview time. A
successful build or hash check is not proof that generated code is safe. Bind
transfers and control requests to the current workspace, request, candidate,
revision, build and content hashes, and preview epoch. Reject stale,
incomplete, malformed, oversized, or mismatched transfers.

The visible view uses Electron sandboxing and context isolation, with Node
integration disabled. In both modes, expose only a
narrow app-owned bridge for typed preview data and local control requests;
expose no generic IPC, credentials, host
filesystem, navigation, downloads, or network API. Generated code may call
any exposed method without a user gesture. Treat all calls and renderer output
as hostile; bound and rate-limit them. Main validates each control ID, payload,
binding, precondition, and state transition. A request changes only local
simulation state and cannot invoke host operations.

Use an app-owned resource handler scoped to the current preview to serve only
the verified build entry, declared CSS and assets, and fixed gallery bootstrap.
Do not grant arbitrary file access or trust candidate paths. Require a restrictive
content security policy and session-level request denial to block external and
loopback requests, navigation, popups, downloads, permissions, workers,
service workers, dynamic code generation, and unapproved schemes or imports.
Static import checks and content security policy do not alone prove isolation.
These checks do not replace MXC process confinement for the build worker.
Candidate code can read and display selected fixture data and author input;
do not supply secrets or unrelated project data.

The view must stay within its assigned Pack workspace bounds. Main owns the
host window and admission, layout, visibility, focus, input routing, and
cleanup. Bind the embedded view to the main window and current preview
lifetime; reject stale or unowned views. Keep trusted app labels and actions
outside the generated view. The renderer must not create popups, fullscreen
or always-on-top windows, draw outside its bounds, or impersonate trusted app
controls. Loss of ownership, uncertain focus or clipping, stale binding,
failure, or unconfirmed cleanup closes preview and blocks replacement.

The current M1d host creates a visible WebView2 child in the app window. Its
layout and focus lifecycle are useful reference patterns, not proof that its
host or connected policy safely contains Pack code. Reuse an implementation
only if it meets the Pack-specific boundary and native tests; do not change
M1d contracts or weaken its isolation. Packaged native tests must verify the
Electron `WebContentsView` ownership, bounds, focus, sandbox, and cleanup.
Keep isolated preview blocked until those tests pass. Do not switch to a
local server, frame stream, or another isolation method without a separately
approved decision.

Package the gallery bootstrap and minimal preload with the app. Resolve paths
from the app-owned installation, not the Pack. Keep the fixed build-worker
entry inside MXC. Close the embedded view and clear its nonpersistent session
on close, cancellation, failure, and app exit. If cleanup is uncertain, block
a replacement preview.

### Packaged native acceptance gate for isolated mode

The isolated production `runtimeAcceptance` gate was approved on 2026-11-18
after the local packaged native acceptance tests passed. An explicitly invoked
test-only harness uses
synthetic generated code and sentinel resources, not real Pack, project,
credential, or browser data. It launches the same packaged app, build worker,
and Pack policy as isolated production preview while that mode remains
blocked. Record the Windows version, app and runtime hashes, MXC version and probe,
test inputs, observations, and cleanup outcome. Match tested hashes to the
runtime enabled for production.

The test must demonstrate:

- the gallery displays generated components and exercises declared controls
  inside the app at supported theme and scale;
- every build-worker descendant stays within the requested MXC boundary and
  cannot reach controlled external egress, inbound, or host-loopback endpoints
  or a host sentinel outside allowed runtime and scratch paths;
- hostile generated code cannot access credentials, host files, trusted app
  IPC, clipboard, unauthorized assets, popups, navigation, or network;
  forged bridge calls and unexpected imports fail closed;
- ownership, bounds, clipping, focus and input remain correct across resize,
  hide, app switching, child-window changes, and attempted UI spoofing;
- stale bindings, malicious input, excessive resource use, crash, timeout,
  cancellation, app close, and failed cleanup stop preview without an
  uncontained fallback or a late mutation.

The packaged Windows native checks above passed 8 tests on 2026-11-18, and 71
focused preview checks passed. If a capability fails or is unknown, block
isolated production preview. The accepted gate does not replace the platform,
probe, or cleanup checks in
[Shared permissions](../../specs/scoped-permissions.md#probe-rules).
This gate is bypassed by explicit non-isolated selection. Its tests do not
validate that mode or establish MXC confinement for it.

## Consequences

Direct rendering avoids a PNG recording or frame stream for normal gallery
interaction. It adds view ownership, focus, clipping, and UI-spoofing risk.
MXC process confinement does not by itself prove a safe visible view or input
boundary. Native acceptance must test worker confinement and the embedded
display boundary before isolated-mode activation.

Explicit non-isolated mode preserves author choice but bypasses MXC runtime
acceptance. The embedded renderer keeps Chromium's sandbox, but this mode
does not establish MXC process confinement or validated runtime behavior.

The accepted generated-code approach replaces the declarative-only
portions of [ADR 0004](./0004-packs-built-from-live-product-captures.md) and
PACKFMT-12 if approved; the remaining scopes keep their existing statuses.
The temporary gate for isolated mode is an accepted Pack-preview-specific
exception to [ADR 0016](./0016-local-portable-permission-policy.md), which
otherwise replaces manual `runtimeAcceptance` with runtime checks, and to
[PERM-10](../../specs/scoped-permissions.md#intended-behavior-and-requirements).
The accepted exception and gallery are implemented in the Pack preview path.

### Open questions

- Do packaged native tests confirm view ownership, bounds, clipping, focus,
  renderer sandbox, network denial, and cleanup on the supported Windows
  runtime?
- What resource-handler and content-security-policy settings allow the pinned
  bundle and declared assets while blocking other loads?
- What CPU, memory, process, and bridge limits support the selected profiles
  without allowing unbounded work? Set and test them before activation.

## Accepted amendment: app-owned WebContentsView

On 2026-11-18, the user selected an app-owned Electron `WebContentsView` for
Pack preview. This amendment replaces the proposed separate display helper and
the paused Windows HWND bridge. No display-helper process or local server is
part of this design.

### Why this host

The accepted whole-helper MXC design could not start Chromium under the tested
Pack policy. The proposed separate helper would run the browser outside MXC,
but would add a second Electron app and a private process channel. The selected
`WebContentsView` uses the existing Electron app and embeds the renderer in the
Pack workspace. Pack build work remains in MXC; browser rendering does not.

| Option | Decision | Reason |
| --- | --- | --- |
| Keep Chromium and the whole preview tree in MXC | Not selected | The tested policy blocks Chromium startup. |
| Separate Electron display helper, with or without a native HWND bridge | Not selected | This adds a second display process and cross-process window ownership. |
| App-owned `WebContentsView`, with the build worker in MXC | Accepted | Electron provides an app-owned embedded view; the renderer keeps Chromium's sandbox. |
| Local server or frame stream | Not selected | Neither is needed for the embedded view. |

### Execution and ownership

- The app main process creates a dedicated `WebContentsView`, attaches it to
the main window's `contentView`, and owns its bounds, visibility, focus,
input routing, and cleanup. The view stays inside the Pack workspace. Resize,
hide, focus, close, and app shutdown must update or close the view.
- The fixed Pack build worker runs as Node inside MXC. MXC keeps empty
capabilities and denies network egress, ingress, and host loopback. The worker
receives selected source, assets, and fixtures as bounded bytes. It does not
select executables, install dependencies, or return executable main-process
code.
- Trusted main validates worker results and supplies an app-owned wrapper,
the validated browser bundle, declared resources, and selected fixture data
to the preview renderer. Main never imports or evaluates Pack modules.
- Generated Pack JavaScript runs only in the `WebContentsView` renderer,
outside MXC. Electron's renderer sandbox is not MXC process confinement.
Do not claim that the display renderer or its Chromium broker, GPU, and utility
processes have the worker's MXC filesystem, network, clipboard, or UI policy.

### Renderer boundary

Keep `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`,
`webSecurity: true`, `webviewTag: false`, and
`allowRunningInsecureContent: false`. Use a fresh non-`persist:` session for
each preview. Disable its cache and do not share cookies, credentials, or
browser storage.

Register denial handlers before loading the view. Serve only the current
preview's app-owned resource inventory through the custom `pack-preview:`
protocol. Serve bytes from memory; do not map resource URLs to host paths,
use `net.fetch`, or follow redirects. Reject unknown origins, query strings,
traversal, encoded separators, and stale preview IDs.

Keep the strict app-owned CSP: `default-src 'none'`, `connect-src 'none'`,
`object-src 'none'`, `frame-src 'none'`, `worker-src 'none'`,
`form-action 'none'`, and `base-uri 'none'`. Allow scripts, styles, images,
and fonts only from the current inventory. Use a per-load nonce for fixed
bootstrap code. Deny network requests, permissions, downloads, navigation,
redirects, window-open, webviews, fullscreen, always-on-top changes, workers,
and service workers. Keep the minimal typed preload. Expose no generic IPC,
filesystem, clipboard, shell, or network API.

Main validates the exact top-frame sender, origin, view ownership, preview
binding, payload, and rate. Validate renderer events again before changing
local simulation state. A renderer can forge any allowed bridge call without
an author gesture. Keep trusted app labels and actions outside the generated
view.

### Preview modes and release gates

Keep both explicit preview-mode gates and their existing selection behavior.
Do not add an automatic fallback. The renderer remains sandboxed in either
mode, but the non-isolated build path does not satisfy MXC runtime acceptance.
Keep the production `runtimeAcceptance` gate at `accepted` for this isolated
Pack preview path. This acceptance does not mark full M2 acceptance, native
coverage outside the tested Pack preview runtime, release, or deployment
complete.

### Packaged native acceptance plan

Run a packaged test with synthetic source, fixtures, and sentinel endpoints.
Do not use real Pack, project, credential, or browser data. Verify the same
packaged app, worker, protocol, preload, and runtime used by the preview.
Keep these acceptance criteria **Planned**:

| Criterion | Required evidence | State |
| --- | --- | --- |
| MXC confines the build worker | Fixed Node-mode entry; empty capabilities; exact filesystem list; denied host-canary read/write, controlled egress/ingress, and IPv4/IPv6 loopback; worker child cleanup | Planned |
| The embedded preview displays and responds | App-owned `WebContentsView` attached to the Pack workspace; valid bounds after resize; visibility and focus behavior; synthetic component and controls render in the view | Planned |
| The renderer keeps its sandbox | Observe `sandbox: true`, context isolation, no Node integration, and no sandbox-disabling switch; confirm Pack output is absent from both main processes | Planned |
| Browser and host access stay blocked | Probe request and non-request network paths, file and UNC paths, credentials, clipboard, other windows, popups, navigation, and generic or forged IPC; observe zero controlled endpoint connections and no host action | Planned |
| Stale or hostile messages fail closed | Inject invalid frames, inventory, hashes, MIME types, controls, bindings, rate floods, crashes, cancellation, and timeouts; require no late state change or fallback | Planned |
| The view and scratch data are cleaned up | Verify close, renderer crash, timeout, cancellation, and app exit; observe renderer process exit, closed view, cleared session data, and removed owned scratch | Planned |
| Isolated Pack preview production gate | Packaged Windows native acceptance passed 8 tests; focused preview checks passed 71. Author approval changed production `runtimeAcceptance` to `accepted` on 2026-11-18. Unsupported isolation still blocks preview. | Accepted for isolated Pack preview runtime on 2026-11-18 |

The approved change enables isolated Pack preview through the normal production
path. It does not approve M2.3, an Azure Pack, full M2 acceptance, release, or
deployment.

## Related decisions

- [ADR 0004: Build product packs from live product captures](./0004-packs-built-from-live-product-captures.md)
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
- [ADR 0016: Evaluate portable permission policy locally](./0016-local-portable-permission-policy.md)
- [Architecture overview](../overview.md)
