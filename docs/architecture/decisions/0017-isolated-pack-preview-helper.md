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

The recovered source keeps preview mode and its revision in memory for the
current app session. The Pack preview panel and app Settings use the same
trusted IPC and preload API to change that value. Existing saved
`enabled:false` preferences do not select non-isolated mode. The
[Pack specification](../../specs/product-packs.md#preview-mode-source-facts-2026-11-11-wip)
records these source facts separately from native runtime proof. Controlled
fixture tests cover the session reset and shared controls; they do not prove
a working native gallery or containment. Native acceptance remains Planned.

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
  packaged native test before activation.
- What resource-handler and content-security-policy settings allow the pinned
  bundle and declared assets while blocking other loads?
- What CPU, memory, process, and bridge limits support the selected profiles
  without allowing unbounded work? Set and test them before activation.

## Related decisions

- [ADR 0004: Build product packs from live product captures](./0004-packs-built-from-live-product-captures.md)
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md)
- [ADR 0016: Evaluate portable permission policy locally](./0016-local-portable-permission-policy.md)
- [Architecture overview](../overview.md)
