# ADR 0022: Run Pack agent workspace tools in MXC

**Status:** Accepted.

## Context

Pack Creator needs to run tools that package icons and build templates. A web
page can include instructions that try to turn the agent's browser access into
command execution on the Windows host. The agent needs a writable workspace,
not permission to write arbitrary host files.

Pack authors also need Windows single sign-on (SSO) in WebView2, the app's
embedded browser. Pack sessions already ask the user to approve an exact web
origin before allowing agent access to it. Keep that browser boundary
separate from command execution. Microsoft eXecution Containers (MXC) provides
the Windows process boundary for workspace tools.

## Options considered

| Option | Trade-off |
| --- | --- |
| Keep Copilot and browser control on the host; isolate workspace tools in MXC | Preserves model authentication and browser SSO while confining command execution and file writes. Requires a managed workspace and host validation of its output. |
| Run the whole Copilot runtime in MXC | Model authentication and traffic would need the experimental Copilot software development kit (SDK) `requestHandler` interface. Browser tools would still need callbacks to the host. Reject this option because it adds an experimental dependency without removing the browser boundary. |
| Adopt Agentweaver as-is | Its host execution fallback, host file tools protected only by path checks, broad Windows read access for `PATH` and user-profile programs, and per-command network grants exceed the access Pack tools need. Reject this option. |
| Keep workspace tools unavailable | Removes this command surface but leaves the agent unable to package icons or build templates with local tools. Reject this option because it does not meet the authoring goal. |

For task-authored code, compare these options within the chosen architecture:

| Option | Trade-off |
| --- | --- |
| Keep only fixed operations | Limits what can run but cannot handle task-specific processing that the fixed tools do not provide. |
| Run task-authored code inside the per-call MXC worker | Supports task-specific processing while keeping the host execution boundary. Requires bounded output checks and confirmed process-tree termination. |
| Run task-authored code on the host | Avoids sandbox startup but exposes host resources to untrusted code. Reject this option, including as a fallback. |

## Decision

Run each Pack workspace or icon packaging call in a fresh offline MXC process.
The policy permits writes only in that call's scratch directory. Reject the
call when the required isolation is unavailable. Never run it on the host as
a fallback.

Keep the Copilot runtime and logged-in model authentication in Electron main,
the app's privileged process. Keep browser and canvas tools host-owned. Keep
built-in tools, Model Context Protocol (MCP) tools, and configuration discovery
disabled. The user approves browser access per exact origin and Pack session.
Approval does not grant network access to workspace tools.

Run task-authored code only in the per-call MXC worker, using a runner the
host selects. The host never executes that code. Keep the worker offline
and deny access to host credentials and host paths outside the existing
allowlist. Pack preview keeps its separate isolation boundary.

The host stages workspace inputs, including icon and license data for icon
Packs. It buffers the bounded worker response and waits for the whole
process tree to stop before validating and extracting outputs. It accepts
only bounded files from the designated output area. The agent cannot write
to the Pack store. The host presents validated candidates for user review
without accepting them. The [specification](../../specs/sandboxed-pack-agent-tools.md)
defines the policy, extraction and cleanup contracts, and planned acceptance
checks.

## Consequences

- Keeping WebView2 on the host preserves the Windows SSO path without giving
  the agent a host command runner. The browser and extractor remain trusted
  host components with separate jobs.
- Windows hosts without the required MXC tier cannot run workspace tools.
  Build and preview isolation do not substitute for this tier check.
- Fresh processes add startup cost. Measure it on real Pack tasks before
  revisiting a long-lived per-task sandbox worker. Confirm the required
  read-only tool binaries and set output limits before release.

## Related decisions

- [ADR 0045](./0045-sandbox-file-downloads-and-archive-extraction.md) defines a separate download and archive worker. Workspace tools stay offline, and Main validates worker output.
- [ADR 0010: Electron and Copilot SDK](0010-m1-electron-and-copilot-sdk.md) establishes the app runtime.
- [ADR 0014: Authenticated reference capture](0014-authenticated-reference-capture.md) establishes authenticated browser capture.
- [ADR 0016: Local portable permission policy](0016-local-portable-permission-policy.md) establishes scoped permissions and sandbox probes.
- [ADR 0017: Isolated Pack preview helper](0017-isolated-pack-preview-helper.md) establishes a separate MXC boundary for preview.
- [ADR 0019: Main-owned live browser control](0019-main-owned-live-browser-control.md) establishes the host browser tool boundary.
- [ADR 0021: Icon-only Pack collections](0021-icon-only-pack-collections.md) defines a Pack format that the workspace tools support.
- [Architecture overview](../overview.md) places this decision in the system context.
