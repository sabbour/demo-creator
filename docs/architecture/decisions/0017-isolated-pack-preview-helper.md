# ADR 0017: Show an isolated interactive Pack gallery

**Status:** Accepted on 2026-11-10.

The user approved this design. Implementation, packaged native acceptance,
release, and deployment remain Planned.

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

**Proposed scoped amendment — 2026-11-17:** Status Proposed. See
[Proposed amendment: Chromium sandbox desktop under MXC](#proposed-amendment-chromium-sandbox-desktop-under-mxc).
The original decision and the 2026-11-11 revision stay Accepted. The
amendment's acceptance criteria are Planned. The amendment now proposes an
MXC build worker and a separate Chromium-sandboxed display helper outside MXC.

## Context

This proposal places an interactive Pack gallery in the app, with no local
server. The gallery shows Pack components and their
declared controls; the author can use them live. A Pack preview is not a
recording or a Demo Preview.

[PACK-28](../../specs/product-packs.md) requires offline isolated preview by
default and retains non-isolated preview only by explicit author selection.
The existing [PACKFMT-12](../../specs/product-pack-format.md#structured-creation-and-minimum-v1-bundle-proposed)
previously proposed declarative components. This proposal instead uses
generated React/TSX and retains the production `runtimeAcceptance` block for
isolated mode until a local packaged native acceptance test passes.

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
behavior. Implementation is in progress and has not yet been verified.

This proposal does not change M1d browser behavior, Demo recording or Demo
Preview, or Pack evidence and rights checks.

## Options considered

| Option | Benefits | Costs and limits |
| --- | --- | --- |
| Keep preview blocked | Adds no executable surface or new isolation risk | Authors cannot use a Pack gallery |
| Render generated components in the trusted app renderer | Reuses the app UI | Gives untrusted Pack code the app's trust boundary; not acceptable |
| Display a sandboxed visible helper view inside the app | Supports live input and normal browser rendering beside the Pack workspace | Cross-process window parenting, focus, clipping, and MXC containment need native proof |
| Retain an explicitly selected non-isolated helper mode alongside the isolated default | Preserves the author's deliberate non-isolated path without automatic fallback | Runs as an ordinary Windows process with no containment and bypasses MXC runtime acceptance; requires explicit selection in each app session |
| Serve a gallery on localhost and open a browser window | Uses familiar browser navigation and could be easier to open separately | Conflicts with the current deny-network boundary unless a new safe isolation and network design is approved; adds local-server exposure and packaging work |
| Stream encoded frames from an offscreen sandbox | Avoids embedding a helper window in the app | Adds capture, encoding, transport, decoding, latency, and input mapping; its security and performance also need proof |

### Embedded view versus local server

| Question | Embedded isolated view | Local server and browser |
| --- | --- | --- |
| Author experience | The live gallery sits beside Pack controls in the app. Window focus, resizing, and keyboard access need native testing. | A separate browser window may feel familiar and can be resized independently, but the author must move between it and the Pack workspace. |
| Screenshot Send | An explicit capture can open the existing screenshot editor and Send to Pack chat. Confirm visible bounds, scale, and ownership before capture. | The author needs an explicit capture path for the correct gallery window, then the same editor and Pack Send. Window selection, occlusion, and ownership need testing; a server URL alone is not image evidence. |
| Generated code and Node | Run the selected code only in the sandboxed renderer inside the Pack MXC process tree; renderer Node integration stays off. | A normal external browser is outside that process tree and cannot be assumed isolated. A local server must not give generated code Node, filesystem, or generic host IPC access. Proving a contained browser and trusted server boundary requires a new design. |
| Network and localhost | Pack policy denies egress, ingress, and host loopback. The app supplies verified resources through the framed pipe, not an HTTP endpoint. | A server needs a reachable listener. Pack's current policy denies inbound and host loopback; whether a fully contained listener and browser can communicate under that policy is unverified. A host listener or policy change needs separate approval and proof. |
| Other processes and sites | No gallery listener is proposed. Native window handles, focus, clipping, and the renderer bridge still require isolation tests. | Other local processes or websites may try the listener. Origin checks, session authorization, DNS rebinding, port reuse, request limits, lifetime, and URL or token leakage need a threat model and native tests; a secret URL alone is not sufficient. |
| Effort and packaging | Package the fixed Electron helper and verify cross-process window parenting, full process-tree confinement, and cleanup. | Package and supervise the server and its browser/runtime as well as an authorized endpoint, cleanup, and confinement. Its actual effort is unknown until the network and browser boundary is designed. |

The accepted decision selects the embedded view and excludes the local server.
This table records the trade-offs.

Screenshot capture is an explicit author action. The author
may mark up the image and optionally use **Redact**; only explicit Send
supplies it to Pack chat. A chat attachment is not Pack evidence. Existing
checks for actual Pack evidence and rights stay unchanged. These are intended
behaviors, not evidence that the gallery capture path is implemented.

## Decision

### Default isolated mode

Use an app-owned gallery site running in a visible, sandboxed helper
view embedded in the Pack workspace. This avoids a
localhost listener and keeps the gallery beside its controls, but it is viable
only if the packaged native tests prove safe window embedding. Do not start a
local server.

By default, main starts a dedicated helper under the
shared MXC runner with the explicit Pack policy: network egress, ingress, and
host loopback are denied. Failed or unknown isolation blocks this mode.
Do not use the connected M1d browser policy or silently fall back to
non-isolated mode.

### Explicit non-isolated mode

Retain non-isolated preview only when the author explicitly selects it in
the current app session.
This mode runs the helper as an ordinary Windows process with no containment.
It bypasses the MXC runtime-acceptance gate; it does not satisfy that gate or
validate the isolated runtime. Do not claim containment, safety, network or
host-access denial, or validated runtime behavior for this mode. Never enable
it silently or as a fallback when isolated preview is blocked.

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

Main builds the selected generated React/TSX with the Pack build service and
its pinned static-import allowlist. It sends the verified, hash-bound output,
selected assets, and local fixture/state data over the owned framed process
pipe. The helper runs the selected build only in its renderer, not
in app main or the helper's Node process. Do not fetch or install dependencies
at preview time. A successful build or hash check is not proof that generated
code is safe. Bind transfers and control requests to the current workspace,
request, candidate, revision, build and content hashes, and preview epoch.
Reject stale, incomplete, malformed, oversized, or mismatched transfers.

In isolated mode, the visible view uses Electron sandboxing and context
isolation, with Node integration disabled. In both modes, expose only a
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
These checks and request denial do not establish host or network containment
for non-isolated mode.
Candidate code can read and display selected fixture data and author input;
do not supply secrets or unrelated project data.

The view must stay within its assigned Pack workspace bounds. Main owns the
host window and admission, layout, visibility, focus, input routing, and
cleanup. Bind the embedded child to the verified helper process and current
preview lifetime; reject stale or unowned windows. Keep trusted app labels and
actions outside the generated view. The helper must not create popups,
fullscreen or always-on-top windows, draw outside its bounds, or impersonate
trusted app controls. Loss of ownership, uncertain focus or clipping, stale
binding, failure, or unconfirmed cleanup closes preview and blocks replacement.

The current M1d host creates a visible WebView2 child in the app window. Its
layout and focus lifecycle are useful reference patterns, not proof that its
host or connected policy safely contains Pack code. Reuse an implementation
only if it meets the Pack-specific boundary and native tests; do not change
M1d contracts or weaken its isolation. Electron and Windows support for the
proposed cross-process view under MXC are not established. If the boundary
cannot be proven, keep isolated preview blocked. The explicit non-isolated
mode does not resolve this failure. Do not switch to a local server,
frame stream, or another isolation method without a separately approved
decision.

Build and package the fixed helper entry point, gallery bootstrap, preload,
and required Electron runtime with the app. Resolve paths from the app-owned
installation, not the Pack. In isolated mode, the packaged helper and its
entire child process tree must remain inside the verified MXC boundary.
In both modes, terminate the whole tree and remove owned scratch data on close,
cancellation, failure, and app exit.
If cleanup is uncertain, block a replacement preview.

### Packaged native acceptance gate for isolated mode

Keep the isolated production `runtimeAcceptance` block until the local packaged
native acceptance test passes. An explicitly invoked test-only harness uses
synthetic generated code and sentinel resources, not real Pack, project,
credential, or browser data. It launches the same packaged helper, runner,
and Pack policy as isolated production preview while that mode remains
blocked. Record the Windows version, app/helper and runtime hashes, MXC version and probe,
test inputs, observations, and cleanup outcome. Match tested hashes to the
runtime enabled for production.

The test must demonstrate:

- the gallery displays generated components and exercises declared controls
  inside the app at supported theme and scale;
- every helper descendant stays within the requested MXC boundary and cannot
  reach controlled external egress, inbound, or host-loopback endpoints or a
  host sentinel outside allowed runtime and scratch paths;
- hostile generated code cannot access credentials, host files, trusted app
  IPC, clipboard, unauthorized assets, popups, navigation, or network;
  forged bridge calls and unexpected imports fail closed;
- ownership, bounds, clipping, focus and input remain correct across resize,
  hide, app switching, child-window changes, and attempted UI spoofing;
- stale bindings, malicious input, excessive resource use, crash, timeout,
  cancellation, app close, and failed cleanup stop preview without an
  uncontained fallback or a late mutation.

All checks are **Planned**. If a capability fails or is unverified, keep
isolated production preview blocked. A passing fixture or SDK probe alone
does not establish packaged isolation; a passing test cannot prove that no
sandbox escape exists.
Passing the native test permits a later, separately reviewed gate change; it
does not automatically enable isolated production preview or replace the
platform and probe checks in
[Shared permissions](../../specs/scoped-permissions.md#probe-rules).
This gate is bypassed by explicit non-isolated dispatch. Its tests do not
validate that mode or establish that the ordinary process is safe.

## Consequences

Direct rendering avoids a PNG recording or frame stream for normal gallery
interaction. It adds cross-process window, focus, clipping, and UI-spoofing
risk. A process container does not by itself prove a safe visible window or
input boundary. Native acceptance must test both containment and the display
boundary before isolated-mode activation.

Explicit non-isolated mode preserves author choice but removes the MXC
containment boundary. Generated code runs in an ordinary Windows process;
app-level bridge checks, resource rules, and a separate process are not a
substitute for containment. Retaining this mode is not evidence that it is
safe or that its native runtime behavior has been validated.

The accepted generated-code approach replaces the declarative-only
portions of [ADR 0004](./0004-packs-built-from-live-product-captures.md) and
PACKFMT-12 if approved; the remaining scopes keep their existing statuses.
The temporary gate for isolated mode is an accepted Pack-preview-specific
exception to [ADR 0016](./0016-local-portable-permission-policy.md), which
otherwise replaces manual `runtimeAcceptance` with runtime checks, and to
[PERM-10](../../specs/scoped-permissions.md#intended-behavior-and-requirements).
Neither the gallery nor that exception is implemented by this record.

### Open questions

- Can the packaged Electron view be safely parented, clipped, focused, and
  kept inside MXC on the supported Windows runtime? Determine this with the
  packaged native test before activation. The
  [proposed amendment](#proposed-amendment-chromium-sandbox-desktop-under-mxc)
  records the startup blocker found on 2026-11-17.
- What resource-handler and content-security-policy settings allow the pinned
  bundle and declared assets while blocking other loads?
- What CPU, memory, process, and bridge limits support the selected profiles
  without allowing unbounded work? Set and test them before activation.

## Proposed amendment: Chromium sandbox desktop under MXC

**Status:** Proposed on 2026-11-17. The original decision and the
2026-11-11 revision stay Accepted. The user selected this direction for design
and testing: "Design and test: Pack code runs inside MXC, and a separate
sandboxed browser outside MXC renders the result". This is not approval to
enable preview. The split design below replaces the earlier proposed custom
Chromium patch. All new acceptance criteria are Planned.

The smallest split retains the browser bundle: build-time execution runs
inside MXC, but generated browser JavaScript executes outside MXC in a
Chromium-sandboxed renderer. The output is executable, not an inert artifact.
Approval must explicitly accept this distinction and the lost protections
listed below. Isolated production preview stays disabled with
`runtimeAcceptance: "pending"` until the synthetic packaged tests pass, the
user accepts this amendment, and a separate gate change is reviewed.

### Amendment context

Electron 42.11.18 pins Chromium 148.0.7778.280 in its
[official `DEPS` file](https://github.com/electron/electron/blob/v42.11.18/DEPS).
The source links below use that Chromium tag. Electron applies its own
patches on top of it.

- In
  [`sandbox/policy/sandbox.cc` lines 60–69](https://chromium.googlesource.com/chromium/src/+/refs/tags/148.0.7778.280/sandbox/policy/sandbox.cc#60),
  the browser process calls `CreateAlternateDesktop` for an alternate window
  station unless `--no-sandbox` is set. It then requires success with
  `CHECK(result == SBOX_ALL_OK)`.
- In
  [`sandbox/policy/win/sandbox_win.cc` line 227](https://chromium.googlesource.com/chromium/src/+/refs/tags/148.0.7778.280/sandbox/policy/win/sandbox_win.cc#227),
  the default config puts each sandboxed child process on that window station
  (`Desktop::kAlternateWinstation`).
- Electron's patch
  [`feat_configure_launch_options_for_service_process.patch`](https://github.com/electron/electron/blob/v42.11.18/patches/chromium/feat_configure_launch_options_for_service_process.patch)
  changes `sandbox_win.cc`. It changes how launch options and standard
  handles reach the sandbox policy. It does not change the desktop, token,
  job, or `win32k` settings.
- A verified synthetic Electron 42.11.18 control, run under the Pack MXC
  policy, stopped in this check. A matching private symbol file shows the
  stack `Sandbox::Initialize` → `CreateAlternateDesktop` →
  `CreateWindowStationW` returning null.
- The packaged helper, run separately under the same policy, exited before
  `ready` with the breakpoint code `0x80000003`. No stack was captured in
  that run.
- On 2026-11-17, a freshly built packaged helper ran in a synthetic
  diagnostic test under the original Pack MXC policy. The debugger (CDB)
  used matching symbols. It captured the packaged Electron process failing
  with `0xc000001d` (`STATUS_ILLEGAL_INSTRUCTION`) at
  `electron!sandbox::policy::Sandbox::Initialize+0x7f`. This happened before
  helper entry and before `ready`. Synthetic frame writes to the helper
  failed with `EPIPE`. CDB timed out after it captured the stack. The test
  harness then killed the container, and the helper and debugger exited. This
  was not a normal cleanup.
  - This stack establishes the failing routine in the packaged process. It
    does not by itself establish the `CreateWindowStationW` result in that
    process. The `ERROR_ACCESS_DENIED` result comes from the separate
    synthetic control and probes.
  - The diagnostic test passed as a failure-detection test. It is not
    preview acceptance. No render occurred.
  - Evidence hashes (SHA-256):
    - test: `7A6A42AE2B68F92A4C75BA3CB39D227CC4944BBD521566258F914DE559B49271`
    - packaged Electron executable:
      `ACD15A48C4D7E3E82F43E06E977AB56D2D6DC84579B07353363181F7072358C8`
    - `app.asar`:
      `A13AB878DA8D7CB8FA4C4BE28029C55EFD5C1907579BDD572B34B505E9ED1032`
- Synthetic MXC tests ran with empty capabilities and network denied by
  default. They covered all four raw BaseContainer `ui.isolation` values:
  `desktop`, `handles`, `atoms`, and `container`. Each test denied the host
  canary and loopback. Each test failed `CreateWindowStationW` with
  `ERROR_ACCESS_DENIED` (5) for both Chromium access masks.
- The MXC SDK v1 types have no window-station permission.

The accepted design needs both a Chromium-sandboxed renderer and the Pack MXC
policy. In the synthetic control, the two cannot run together.

### Amendment options

| Option | Retained | Lost or added | Status of evidence |
| --- | --- | --- | --- |
| Keep the accepted whole-helper MXC design blocked | Whole-process-tree MXC policy and Chromium sandbox | No working isolated gallery | The synthetic startup failures above block acceptance |
| MXC build worker plus a separate sandboxed display helper outside MXC | MXC confinement for build-time work; stock Chromium renderer sandbox; current React gallery and typed controls | Browser JavaScript and browser broker/GPU/utility processes lose MXC confinement | Proposed here; all split-model native tests are Planned |
| An inert HTML/CSS snapshot or encoded-frame protocol | Keeps generated JavaScript out of the outside renderer | Requires a new rendering/input contract; static snapshots do not preserve arbitrary React event handlers and browser lifecycle | Not selected for this minimal change |
| A supported MXC permission for window-station creation | Accepted boundaries | Requires MXC owner work and a wait | Not selected for this iteration; the SDK v1 types expose no such permission |
| A helper-only Chromium patch | Intended MXC confinement with changed Chromium desktop behavior | Custom Electron builds, signing, patch review, and delayed security updates | Earlier proposal replaced; not selected |
| Remote rendering, including Cloudflare Kitesurf | Remote browser execution | Pack data leaves the machine | Rejected for this local design |
| The `windows_sandbox` VM backend | A full VM boundary | The embedded view; the backend is experimental and raw-config only | Not viable for the accepted embedded view |

`--no-sandbox`, an implicit non-isolated fallback, and a host-local server
stay excluded.

### Proposed amended decision

Use two owned process leases, joined by trusted main, with no listener:

```text
trusted main -> anonymous pipe -> MXC Node build worker
trusted main <- bounded build result and resource bytes <- worker
trusted main -> anonymous pipe -> outside Electron display helper
                                  -> Chromium-sandboxed Pack renderer
trusted main <- typed preview events <- display helper
```

The amendment changes the accepted clauses that build in main and put the
whole visible helper tree inside MXC. It keeps the embedded gallery, local
simulation controls, explicit capture/Send, and explicit non-isolated mode.
The split path has its own admission gate; reusing the ordinary-process
launcher for its display helper must not select non-isolated mode or bypass
that gate.

#### Execution and display ownership

- **Inside MXC:** A fixed app-owned Node entry runs Pack source parsing,
  React/TSX transformation, bundling, static-import checks, and executable
  build-time validation. Reuse `PackBuildService` and pinned app dependencies.
  Any Pack-supplied Node/JavaScript that a validation step executes runs here,
  including its child processes. Do not support Pack install scripts,
  compiler plugins, dependency installation, or candidate-selected executables.
  The current build transforms source; it does not need to evaluate the
  browser bundle. Do not add a second evaluation just to demonstrate isolation.
- Launch this worker with the packaged Electron executable in Node mode:
  fixed script path and `ELECTRON_RUN_AS_NODE=1` in the runner's explicit
  environment before process creation. Do not start Electron's browser
  bootstrap and then try to turn it into a worker. Verify packaged Node-mode
  support and its fuse in acceptance; unsupported Node mode blocks this path.
  No `--no-sandbox` is used. Node mode has no Chromium renderer; MXC is its
  execution boundary.
- Keep the worker's empty capabilities, denied egress/ingress/host loopback,
  read-only packaged runtime, owned writable scratch, sanitized environment,
  disabled telemetry, process-tree ownership, cancellation, and cleanup.
  Pass selected source, assets, and fixtures as bytes, not host paths.
- **Outside MXC:** Reuse the fixed Electron display helper and
  `PackPreviewRendererHost`. Its browser broker executes app-owned code only.
  The renderer executes the generated browser JavaScript and pinned React
  runtime. Generated code never runs in either Electron main process or in
  the display helper's Node context. Node integration stays off.
- The display helper receives an app-owned HTML wrapper plus the validated
  browser ESM bundle, declared CSS/assets, and selected fixture/state data.
  The worker cannot provide HTML, preload code, CSP, startup switches, or
  protocol-handler logic. The resource bytes remain hostile after validation.
  Hashes bind identity and detect changed bytes; they do not establish safety.
- Generated browser handlers use the existing typed local-control bridge.
  Trusted main validates operations and advances local simulation state.
  Unsupported controls show a finding. Do not substitute static screenshots,
  claim that all generated JavaScript stays in MXC, or introduce a frame stream.

#### Renderer boundary and threat model

The attacker controls Pack source, bundle/CSS/asset bytes, fixture values,
and renderer messages. Treat worker output as hostile too, including output
from a compromised worker. The trusted computing base includes app main,
the fixed display broker/preload, the packaged runtime, MXC, and Windows.
Only selected fixture data and author input enter the renderer.

The outside view requires `sandbox: true`, `contextIsolation: true`,
`nodeIntegration: false`, `webSecurity: true`, `webviewTag: false`, and
`allowRunningInsecureContent: false`. Keep stock Chromium sandboxing and
desktop separation; do not patch Electron. Disable DevTools and remote
debugging for this helper.

Reuse a fresh non-`persist:` session partition with cache disabled and no
browser profile, cookies, credentials, or shared storage. Register denial
handlers before creating/loading the view. Deny every request except `GET`
for exact current-inventory URLs at the per-preview `pack-preview:` origin.
Serve bytes from memory; never translate a URL into a host filesystem read,
delegate to `net.fetch`, or follow redirects. Reject unknown origins, query
strings, traversal, encoded separators, and stale preview IDs.

The app-owned CSP permits scripts/styles/images/fonts only from that
inventory; use a per-load nonce for required fixed inline bootstrap code.
Keep `default-src 'none'`, `connect-src 'none'`, `object-src 'none'`,
`frame-src 'none'`, `worker-src 'none'`, `form-action 'none'`, and
`base-uri 'none'`; forbid `eval`, inline candidate scripts, `data:`/`blob:`
execution, external imports, workers, and service workers. Deny session
permissions, device access, downloads, file pickers, drag/drop, navigation,
redirects, window-open, webviews, fullscreen, and always-on-top changes.
Remove clipboard menu roles and block native cut/copy/paste input paths.

Keep only the existing minimal preload's `onCommand`/`emitEvent` surface.
Expose no `ipcRenderer`, channel selector, Electron object, filesystem,
clipboard, shell, or network operation. Validate exact top-frame sender,
origin, process ownership, binding, payload, and rate in the display broker;
validate again in app main. A renderer can forge any permitted bridge call
without an author gesture.

| Asset | Accepted whole-helper MXC design | Proposed split boundary and lost protection |
| --- | --- | --- |
| Host files | MXC path allowlists cover the helper and all descendants; Chromium also isolates the renderer. | The worker keeps MXC path rules. The outside renderer relies on Chromium's sandbox, no Node bridge, denied file access, and the in-memory resource inventory. The outside broker has the user's filesystem authority. MXC no longer contains a browser/broker escape. |
| Network, including loopback | MXC denies egress, ingress, and host loopback for the whole helper tree, in addition to browser request rules. | The worker keeps OS-enforced MXC denial. The outside browser relies on CSP, session request denial, and disabled speculative/network features. These are browser controls, not MXC network enforcement. Test WebRTC/STUN, DNS prefetch and preconnect as well as ordinary requests; any bypass blocks acceptance. A compromised outside broker loses the OS-deny boundary. |
| Credentials | MXC filesystem/network restrictions plus no supplied secrets, sanitized environment, and separate browser state. | Both children get sanitized environments and fresh scratch; the renderer gets a nonpersistent empty session and no credentials. Host credential stores remain outside the worker's allowed paths. A browser escape has no additional MXC barrier to the user's files, credential APIs, or network. |
| Other app windows | MXC UI policy plus Chromium sandbox/desktop restrictions and verified embedding. | The renderer keeps stock sandbox token/job/desktop restrictions and no native-window API. Trusted main still owns bounds, focus, clipping, and labels. The display broker/GPU/utility processes are outside MXC UI isolation; compromising them exposes a larger host-window surface. Test native properties and input isolation rather than assuming them. |
| Clipboard | MXC clipboard denial plus Chromium restrictions and no bridge API. | The worker keeps MXC denial. The display side relies on Chromium restrictions, permission denial, no clipboard bridge/menu roles, and blocked copy/paste paths. The outside broker no longer has MXC clipboard denial. |
| Main-process IPC | MXC limits host reach; separate helper has a narrow framed pipe and typed renderer bridge. | The worker and display helper each have a separate owned anonymous pipe. The display entry never loads `app.ts` or its IPC registrations. Main accepts only typed preview events from that lease; trusted-app IPC also checks exact app-window identity. The broker and preload are a larger trusted boundary without MXC defense in depth. |

This trades whole-browser MXC containment for stock Chromium isolation of
browser JavaScript. A renderer sandbox escape or browser/broker compromise
has a larger impact than in the Accepted design. Browser request denial does
not confer the worker's OS-level network policy on the display tree.

#### Pipe contract and main-process trust

Use the existing eight-byte length-prefixed UTF-8 JSON header and optional
binary payload framing. Extend the worker message schema with a distinct,
versioned build-request/build-result exchange; retain the display helper's
existing resource/open/command/event exchange. These worker messages are
proposed additions, not existing callable interfaces.

- Main chooses the request ID, workspace/candidate revision and content
  hashes, runtime-manifest hash, generation, and preview epoch. A worker
  request binds these inputs before a build hash exists. Main checks the
  returned input binding and recomputes output hashes and the build hash,
  then creates the existing full `PackPreviewBindingV1` for the display lease.
  A worker cannot choose a new workspace, candidate, or current epoch.
- Reuse limits: 1 MiB per frame including its prefix/header, 256 KiB binary
  chunks, 64 source files and 8 MiB total source, and at most 32 MiB for
  assembled browser output plus selected assets. Bound inventories to 512
  entries and diagnostics to 128. JSON values retain depth 12/node 4096
  limits; proposed control/event messages are capped at 64 KiB.
- Keep at most one build and one display lease per preview. Use a serialized
  write queue with backpressure, at most 64 queued control/events and 64
  control/events per second. Overflow closes both leases; do not accumulate
  an unbounded queue. Apply the existing 30-second build deadline separately
  from the 10-second display-start/heartbeat deadline.
- Validate lengths before allocation, strict schemas and UTF-8, MIME/role
  allowlists, component/asset ownership, normalized logical paths, chunk
  sequence/offsets, byte totals, SHA-256 per chunk/resource, and complete
  inventory before exposure. Reject duplicate resources, incomplete frames,
  unknown fields/versions/kinds, stale or mismatched bindings, and late results.
  Fail closed on stdout noise; diagnostics are bounded protocol data.
- Main parses and validates data but never imports, evaluates, or loads a
  Pack's module into Node. It treats build success, validation findings,
  `ready`, and renderer state as reports, not authorization or proof of
  confinement. Runtime acceptance comes from the owned launch/probe and
  independent native observations. Library/fidelity/rights gates stay separate.
- Main relays validated resource bytes to the display helper; there is no
  worker-to-renderer socket, shared host directory, arbitrary-path request,
  generic RPC, or renderer-selected process launch. Each control request
  still passes the declared control/payload/precondition/state-transition
  checks before a local state change.

#### Minimal implementation delta

Keep the current helper dispatch in `src/main/index.ts` ahead of `app.ts`;
do not register trusted-app handlers in a display process. In `app.ts`, wire
an MXC-backed build adapter in place of in-main candidate compilation for
this path. Leave trusted storage, source selection, pure data validation,
and local state ownership in main.

Add one fixed Node worker entry that calls the existing build service.
Adapt `mxc-pack-preview-isolation.ts` to launch it in Node mode with the
existing Pack policy and owned stdio. Reuse `pack-preview-launcher.ts`'s
ordinary Electron process mechanics for the outside display helper, with
the renderer restrictions above. Compose both leases under one split-mode
admission/cleanup owner; do not route through the non-isolated-mode bypass.
Reuse framing, bootstrap, renderer host, and minimal preload rather than
adding another UI framework, dependency resolver, server, or transport.
Package and hash the worker and its pinned compiler dependencies.

On close, Stop, mode/workspace/revision change, timeout, malformed output,
crash, or app exit: invalidate the epoch first, close both pipes/views, stop
both owned process trees, clear session storage/cache/connections and byte
buffers, and remove both scratch roots. A finished worker must also have
confirmed tree and scratch cleanup. Preserve failed cleanup ownership and
retry it before admitting a replacement. Helper exit or EOF alone is not
proof that its descendants stopped.

### Synthetic packaged acceptance plan

Use an explicitly invoked test-only harness with synthetic source, fixtures,
credential sentinels, and controlled endpoints. Do not open real Packs,
projects, user profiles, or credentials. The harness must use the packaged
worker/display entries, runtime, runner, policy, protocol, and preload selected
for production. It bypasses the production block for this test invocation
alone and cannot persist an accepted gate.

Record Windows, Electron/Chromium/Node and MXC versions, policy/probe output,
empty capabilities, executable/worker/compiler/preload/bootstrap hashes,
process IDs and tree ownership, observed sandbox properties, endpoint logs,
canary outcomes, rendering/control assertions, and cleanup results. Identify
which processes are inside MXC and which are outside.

| Acceptance criterion | How to verify with synthetic data | State |
| --- | --- | --- |
| The execution step runs in MXC without starting Chromium | Launch the fixed Node entry with the packaged executable and Node-mode fuse. Build a small React component using pinned imports. A test-only hostile Node probe through the same worker launch/policy attempts host-canary read/write, controlled external egress, inbound bind/reachability, IPv4/IPv6 loopback, and a child-process repeat. Require denied host access/traffic, empty capabilities, exact filesystem lists, and confinement of every worker descendant. Confirm controlled endpoints/canaries are reachable from the outside test controller first. | Planned |
| Generated JavaScript runs only in the outside sandboxed renderer | A synthetic bundle records a renderer-only DOM marker and exercises a click/type/select/reset sequence with expected state and theme/100%/125% captures. Confirm neither main process evaluates the bundle. Inspect actual renderer token, job, integrity and sandbox/desktop mitigations plus all child process identities. Require `sandbox:true` and no sandbox-disabling switch on any display child. | Planned |
| The renderer cannot use network or listeners | Attempt fetch/XHR, WebSocket, EventSource, beacon, image/font/CSS imports, navigation/form redirects, workers/service workers, WebRTC/STUN/data channels, DNS prefetch/preconnect, external schemes, IPv4/IPv6 loopback and inbound exposure. Require no controlled endpoint traffic/listener and recorded denial. Exercise non-request transports explicitly; a gap in session-handler coverage fails acceptance. | Planned |
| The renderer cannot reach host files, credentials, clipboard, other windows, or app IPC | Attempt `file:`, UNC and traversal URLs, invented resource IDs, file pickers/drop, Node/Electron imports, generic IPC, forged/preload events, clipboard API and native paste/copy paths. Seed synthetic credential/clipboard/window canaries; require unchanged/unread canaries, no other-window input or reads, no host action or trusted-app handler call. Exercise popup/fullscreen/UI spoof attempts and resize/hide/app-switch/focus/clipping checks. | Planned |
| Main rejects hostile worker and renderer output before mutation | Inject truncated/oversized frames, duplicate inventory, bad MIME/hash/offset/version, stale epoch/revision, forged bindings/controls, invalid transitions, stdout noise, and rate/queue floods. Require closure, no host side effect, no stale state or library mutation, and no fallback. | Planned |
| Both process trees and their resources are cleaned up | Cover success, cancellation during build/transfer/open, worker/display/renderer crash, hang, timeout, mode/workspace switch and app exit. Independently enumerate descendant exit, closed pipes/windows, cleared partition/buffers, removed scratch and revoked URLs. Inject a failed termination/removal; require replacement blocked and a successful owned cleanup retry before another preview. | Planned |
| The harness leaves the production gate pending | Verify normal isolated dispatch stays blocked before and after the harness, including a failed probe, unsupported Node mode and failed cleanup. Keep `runtimeAcceptance` pending until a separate reviewed change follows passing evidence and explicit user acceptance of browser JavaScript outside MXC and its lost protections. Preserve explicit non-isolated selection/reset/warning behavior without silent fallback. | Planned |

The original packaged gate's gallery, ownership, hostile-input, lifetime,
and cleanup requirements still apply. Replace its whole-helper MXC assertion
with separate worker-confinement and display-sandbox assertions for this
proposed path. Do not report the outside browser tree as MXC-contained.

## Related decisions

- [ADR 0004: Build product packs from live product captures](./0004-packs-built-from-live-product-captures.md)
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
- [ADR 0016: Evaluate portable permission policy locally](./0016-local-portable-permission-policy.md)
- [Architecture overview](../overview.md)
