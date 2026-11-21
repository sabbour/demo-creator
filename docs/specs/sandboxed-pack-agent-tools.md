# Specification: Sandboxed Pack agent tools

**Status:** Approved.

For engineers and reviewers working on Pack Creator for Windows. See
[ADR 0022](../architecture/decisions/0022-mxc-sandboxed-pack-agent-tools.md) for
the decision and the [architecture overview](../architecture/overview.md) for
system context. This specification builds on [Product Packs](product-packs.md),
[Scoped permissions](scoped-permissions.md), and the
[Live capture browser](live-capture-browser.md).

## Problem and goals

Pack authors need the agent to package collected icons and create templates.
Those tasks need tools that can run programs and write files. A web page can
contain text that tells the agent to run a command. Treat that text as input,
not as permission to run on the Windows host, the system outside the sandbox.

Give the agent real workspace tools in a Microsoft eXecution Containers (MXC)
sandbox. Restrict its writes to a temporary task workspace. A trusted host
process outside the sandbox validates and imports the results. Keep Windows
single sign-on (SSO) available in the shared browser.

## Non-goals

- Move the Copilot runtime, model authentication, browser, or canvas into MXC.
- Give workspace tools network access or replace the browser's origin approval.
- Change Pack formats, Pack acceptance rules, or the build and preview
  isolation settings.

## Intended behavior and requirements

### Host tools and browser approval

[Electron main](../../src/main/app.ts), the app's privileged process, owns the
[Copilot runtime configuration](../../src/main/copilot.ts). Keep
`useLoggedInUser: true` for model authentication. Keep built-in and Model Context
Protocol (MCP) tools excluded through `excludedTools` and configuration
discovery disabled through `enableConfigDiscovery: false`. Register workspace
tools only for Pack sessions alongside the existing approved custom tools.

Keep the [browser tool controller](../../src/main/browser-agent-control.ts) and
[Pack canvas tools](../../src/main/pack-creator-workspace.ts) on the host. The
browser uses the host's WebView2 control for Windows SSO. Preserve the existing
per-Pack-session approval as the browser boundary:

- Before a tool reads or acts on a page, check the current origin against the
  current Pack session's approvals. An origin is the URL's scheme, host, and
  port. Recheck when navigation or a redirect changes the origin. Do not expose
  the new page or act on it under the old approval.
- For an unapproved origin, the [approval manager](../../src/main/browser-agent-ipc.ts)
  shows the exact origin in an approval dialog. The dialog has no timeout.
  It stays open until the user approves or denies access, the owning request
  is canceled, or the owning window closes. Denial, cancellation, or window
  closure stops the requested operation. A new Pack session starts without
  the previous session's approvals.
- Approval authorizes existing browser operations for that origin. It grants no
  workspace network access, host command execution, or new canvas authority.

### Pack Chat tool flow

Electron main binds each call to the active Pack workspace and chooses the
inputs. Each call runs in a fresh MXC worker with its own scratch directory.
The worker service rejects a new call while another call is active.

| Pack Chat | MXC tools | Inputs and results |
| --- | --- | --- |
| Component | `pack_workspace_list`, `pack_workspace_read`, `pack_workspace_write`, `pack_build` | List returns file paths, roles, and sizes. Read and write each take one Pack-relative path. Write accepts bounded text and requires a role for a new file. Build takes no arguments and runs the fixed component compiler. |
| Icon | `pack_build` | Build takes no arguments. The worker packages the selected icons from host-staged icon and license data. The host presents the resulting candidate for review. Icon Pack Chat has no workspace list, read, or write tools. |

The host keeps the component candidate between calls. Each list, read, or
write call stages that candidate's bounded file inventory in fresh scratch
space through the anonymous worker pipe. After validation, a write updates
the host-owned candidate for the next call. The worker accepts no shell
commands or arbitrary programs.

## Contracts and boundaries

### Process launch and policy

Define the Pack tool handlers in Electron main's Pack workspace registration
code. Electron main owns task binding and workspace state. The agent supplies a
bounded operation, not a launch policy, environment, host destination, or a
request for expanded access.

Use the existing per-call
[`MxcSdkPackPreviewBackend`](../../src/main/mxc-pack-preview-isolation.ts) and
[`MxcPackBuildWorkerService`](../../src/main/pack-build-worker.ts) path. Check
the worker artifacts and probe the fixed policy before launch. If either check
fails, reject the call before starting the worker.

| Resource | Workspace policy |
| --- | --- |
| Network | Deny outbound and inbound connections, including host loopback, which addresses services on the same machine. |
| Host user interface | Deny clipboard access and simulated keyboard or pointer input. |
| Environment | Use an explicit minimal environment without inheriting the host environment or credentials. Point writable temporary and profile locations into the call's scratch directory. |
| Files | Allow read-only access to the runtime and tool binaries needed for the task and their required dependencies. Allow writes only in the call's scratch directory. Do not grant general access to host `PATH` entries, user profiles, credentials, or the Pack store. |

### Output extraction

The host receives a bounded response through the anonymous worker pipe. It
buffers the response, closes the pipe, and waits for the MXC lease to confirm
process-tree termination and scratch directory removal. Then it decodes and
validates the response. For component workspace writes, it rejects unexpected
paths, roles, files, or sizes before applying file changes to the candidate.

For component Packs, use
[`validatePackPackageBytes`](../../src/shared/pack-validation.ts). For icon
collections, validate the icon manifest and exact file inventory, then match
each selected original icon to its source hash. Treat output as data: the
extractor does not execute generated code. Recheck task ownership before
publishing and copy only the validated bytes into the Pack store through the
host's Pack workflow. Invalid, oversized, failed, or stale results leave the
Pack store unchanged. Import does not accept a draft or grant permission to
preview it outside isolation.

### Pack Chat indicator

The [chat shield](../../src/renderer/index.ts) reports Pack sandbox activity,
not isolation of Pack Chat itself. Add a separate indicator in the
[Pack Creator view](../../src/renderer/pack-creator.ts) for the current Pack
task's workspace tools. Use status from Electron main to distinguish:

- **Workspace tool running in MXC:** the workspace process has launched with the
  required policy and is still active.
- **No workspace tool running:** there is no active workspace process. Build and
  preview report their activity separately.
- **Workspace tool unavailable:** the last attempt could not establish or start
  the required isolation. No workspace command ran on the host.

Use accessible text that names workspace tools and says that chat, browser, and
canvas stay on the host. Clear the previous task's status when the task changes.

## Failure and recovery

- If MXC is unavailable, the isolation tier is unsupported, the probe fails,
  or launch fails, report that the workspace tool could not start in MXC.
  Do not retry on the host or with weaker restrictions.
- If execution fails, times out, or is canceled before import, reject the
  result without publishing it. Use `MxcProcessLeaseV1.terminateAndWait()` to
  stop the process tree and remove the call's scratch directory.
- If termination or deletion fails, report cleanup as pending, retain the
  cleanup handle, and retry cleanup. Do not extract from or reuse that
  workspace. A stopped process does not turn a failed or canceled call into
  a successful one.

## Acceptance and validation

Use synthetic files, controlled endpoints, and a disposable Pack store for
boundary checks. Fixture tests cover dispatch and failure handling. Packaged
Windows tests cover OS enforcement.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Component Pack Chat can create and build a template offline. | List, read, and write files, then build the component candidate. Verify each call uses a fresh sandbox process and the build uses the validated file changes. | Planned |
| Icon Pack Chat can package staged icons offline. | Stage test icons and license data on the host. Run `pack_build` and verify that a fresh sandbox process produces a candidate for review. Confirm that icon chat exposes no workspace file tools. | Planned |
| The installed Windows app includes the worker artifacts for both paths. | Install the production package and run the component and icon workflows through their worker artifact and policy gates. | Planned |
| Workspace commands and child processes cannot write outside the workspace or access host credentials. | In the packaged app, check that workspace writes succeed and writes to synthetic files outside it fail and leave the files unchanged. Verify host environment and profile canaries are absent, tool binaries are read-only, and clipboard and input injection are denied. | Planned |
| The sandbox has no network access. | In the packaged app, check outbound connections, inbound reachability, and host loopback against controlled endpoints. Verify that no connection succeeds. | Planned |
| Workspace execution fails closed. | Simulate missing MXC, an unsupported tier, a failed probe, and a launch error. Verify a clear tool error, no host execution, and no store write. Confirm the unsupported-tier behavior on a representative Windows configuration. | Planned |
| Only validated output reaches the Pack store. | Accept a valid package after process-tree exit. Reject invalid, oversized, out-of-area, linked, failed, canceled, and stale output. Verify the store is unchanged on rejection and the host does not execute output. | Planned |
| Per-call cleanup stops the whole process tree and removes the scratch directory. | Complete and cancel calls with test child processes. Verify all processes stop before deletion. Simulate termination and deletion failures; check that cleanup can retry without import or reuse. | Planned |
| Browser approval preserves SSO and gates the exact origin for each Pack session. | On an approved test site, verify Windows SSO and allow a read or action after approval. Wait more than 60 seconds without answering and verify that the dialog stays open. Verify that approval, denial, cancellation of the owning request, and closure of the owning window each dismiss the dialog. Verify that the tool neither returns page data nor acts before approval, after denial, cancellation, or closure, or on a new origin until the user approves it. Verify that a new session prompts again. | Planned |
| The Pack Chat indicator reports workspace isolation, not build or preview. | Exercise idle, active, unavailable, and task-switch states. Run build and preview alone and verify they do not activate the Pack workspace indicator. Check its accessible text. | Planned |

## Rollout and compatibility

Keep existing Pack formats and browser and canvas behavior. On Windows hosts
without a supported MXC tier, leave approved browser and canvas operations
available and report the workspace tool as unavailable.

## Open questions and decisions

| Question | Owner and next check |
| --- | --- |
| Which Windows versions and configurations provide the required MXC tier? | Windows integration: run the packaged app's policy probe and boundary tests on target Windows versions. Unsupported configurations fail closed. |
| Does per-call startup meet Pack authoring latency needs? | Pack engineering: measure startup and total time for icon and template tasks in the packaged Windows app. Use a fresh process per call. Revisit a long-lived per-task sandbox worker if measurements justify the added lifetime and cleanup complexity. |
| Which tools need read-only access? | Pack engineering: run the workflows with the packaged Node.js runtime and required image tools. Record the smallest binary and dependency set that passes both workflows. |
| What output limits fit valid icon collections and templates? | Pack engineering: measure representative packages and set byte, file-count, and expansion limits before release. Apply them at extraction and validation. |
