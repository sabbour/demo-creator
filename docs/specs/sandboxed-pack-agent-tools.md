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
  shows the exact origin in the app's native approval dialog. The dialog has
  no timeout. It stays open until the user approves or denies access, the
  owning request is canceled, or the owning window closes. Denial,
  cancellation, or window closure stops the requested operation. A new Pack
  session starts without the previous session's approvals.
- Only the native dialog grants browser-origin approval. The Pack agent
  waits for the dialog's result and never asks for or accepts approval in Chat.
  A Pack Chat choice approves a Pack operation, not browser-origin access.
  After denial, the agent reports the blocker without retrying or asking to
  retry. It waits for a fresh user request, which still goes through the
  browser-origin approval check.
- Approval authorizes existing browser operations for that origin. It grants no
  workspace network access, host command execution, or new canvas authority.

### Browser sharing indicator

Show a subtle glow on the Browser surface only while it is shared with the
Pack agent and the agent can control it. An open, unshared Browser does not
glow. Remove the glow when sharing ends or the Browser closes.

### Pack Chat tool flow

Electron main binds each call to the active Pack workspace and chooses the
inputs. Each call runs in a fresh MXC worker with its own scratch directory.
The worker service rejects a new call while another call is active.

| Pack Chat | MXC tools | Inputs and results |
| --- | --- | --- |
| Component | `pack_workspace_list`, `pack_workspace_read`, `pack_workspace_write`, `pack_build` | List returns file paths, roles, and sizes. Read and write each take one Pack-relative path. Write accepts bounded text and requires a role for a new file. Build takes no arguments and runs the fixed component compiler. |
| Icon | `pack_workspace_list`, `pack_workspace_read`, `pack_workspace_write`, `pack_workspace_run`, `pack_build` | Use the same bounded file operations as Component Pack Chat for task-specific files. Run takes one `entrypoint`: a workspace-relative path to a `.js`, `.mjs`, or `.cjs` file outside `out/`. Each run uses a fresh MXC worker and returns bounded outputs from `out/`. Build takes no arguments. The worker packages the selected icons using host-staged icon and license data and validated task files. The host presents the resulting candidate for review. |

The host keeps the component candidate between calls. Each list, read, or
write call stages that candidate's bounded file inventory in fresh scratch
space through the anonymous worker pipe. After validation, a write updates
the host-owned candidate for the next call.

Icon Pack Chat creates or updates task-specific files at runtime. For each
call, the host stages the task's validated file inventory in a fresh MXC
scratch directory. The worker writes only inside that directory. The host
keeps validated file changes for later calls in the same task, not the
scratch directory. Production source does not contain IconCloud-specific
logic. Use the same file tools and validation for every icon source.

### Pack Chat request lifetime

Pack Chat requests have no automatic request or inactivity timer. A request
stays active until it completes, fails, or is canceled. Cancel the request
when the user clicks **Stop**, the task or session is replaced, or the window
closes.

When a request is canceled, stop its browser work, dismiss any open browser
approval dialog it owns, and clear the status that shows its browser work as
active.

### Mode-aware tool guidance

**Product direction:** Accepted. **Implementation and acceptance:** Planned.

Main tells the agent which Pack Chat mode owns the request. Tool descriptions,
discovery results, and the `pack-icon-target` skill use the same rules:

| Mode | Tell the agent to do this |
| --- | --- |
| Pack setup (`pack-intake`) | Inspect the source and fill the intake scope. When the scope supports workspace creation, return an acquisition proposal in the intake response. The host renders the combined create-and-download choice in [PACK-45](./product-packs.md#pack-45--inline-pack-choices-and-icon-setup-handoff). Ask a structured scope question when required fields are missing. Workspace build, preview, and rights actions start after the handoff. |
| Icon Pack workspace (`pack-icons-chat`) | Use a workspace acquisition change set. For a full inventory use `acquire-browser-inventory` with `pageUrl`, `inventoryHash`, `sourceLabel`, and `expectedCount` equal to the unique count found. For named icons use `acquire-browser-assets` with the exact selectors and tab IDs. Return retry, download, and skip choices for partial results. Once the host reports what it acquired, continue the requested draft work. |
| Component Pack workspace (`pack-components-chat`) | Use the component response and workspace tools. Use the same structured choice for scope and the separate `capture-rights` review. |

Use the same inventory and bounded-asset payloads in setup and the icon
workspace. The tool reports facts (source, counts, coverage, and cache
identity); it never tells the agent to wait for an unspecified confirmation.
The agent returns a structured choice or change and names the next action.
When blocked, state the actual reason and next action in plain language.
Reserve the native approval dialog for browser origins. A download card
is not a second browser-origin prompt.

### Icon grid readiness and replay

**Product direction:** Accepted. **Implementation and acceptance:** Planned.

Use one grid readiness check in `BrowserAgentControl.discoverIconInventory` and
`BrowserAgentControl.acquireIconInventory` (called by the host's
`acquireBrowserInventory` adapter in `src/main/app.ts`). Replace fixed
post-click waits. Use the same logic on every site. Before the first tile
read, apply the observation and settling rules in steps 1 and 3 to the
initial grid without clicking a control.

1. Before changing category or page, capture the address, intended control
   identity, and a fingerprint of the current grid. A fingerprint represents
   the ordered eligible tiles, using available source IDs, image sources or SVG
   content, and names. Count alone does not identify a grid. Observe mutations
   in the grid or its parent before the click so a replaced grid is detected.
   Ignore page chrome and unrelated mutations. Use the current grid selector
   and existing tile eligibility rules in both paths.
2. Click under the existing browser-origin and owner guards. Wait for an
   address change, activation of the intended category or page control, or a
   different tile fingerprint. Use standard control signals such as
   `aria-selected`, `aria-current`, `aria-pressed`, or native selected state.
   A URL or active-control change alone leaves the old tiles stale.
   Wait for a changed fingerprint or evidence that the new grid rendered,
   such as replacement of the grid or tile nodes after activation. When the
   exact target is already active and its grid matches the expected state,
   settle it without clicking. A newly rendered category with identical
   icons is valid. Deduplicate it after readiness.
3. Honor observable loading state such as `aria-busy`. A stable, explicitly
   empty target is distinct from a blank loading grid. Require 250 ms without
   relevant grid mutations or fingerprint changes before reading tiles or
   resolving selectors. Use the existing browser
   action timeout for each attempt and respect the acquisition deadline.
   Recheck share, owner, origin, and cancellation during the wait and before
   reading. On a stale result, retry the exact target once. For a relative
   **Next** control, restore the known predecessor before another click, or
   keep waiting for the activated page; never advance past the target to
   retry it. Release observers when the operation settles or stops.
4. Cache the approved source tab, start address, grid selector, category
   control identity, page steps, and settled grid fingerprints with the
   inventory. Use category and page identity plus the settled fingerprint for
   cycle detection and acquisition grouping. For same-URL pagination, replay
   the known category start and recorded next steps in order. Check each
   step's readiness and match the cached target before resolving its
   selectors. A reused URL is not a cycle. When acquisition needs icons
   revealed by scrolling, replay loading under the existing scroll bounds.
   After scrolling, settle the grid again before resolving selectors.
   Discovery records the settled tile fingerprint at that checkpoint;
   acquisition captures it again and requires a match. Match selectors,
   supported source identity, and content evidence before the host imports
   originals. A path that cannot be reproduced is a blocked
   acquisition, not permission to substitute a nearby grid.

After a failed retry, identify the unresolved category or page in discovery
results. Report the unique count, the source total and gap when known, and
coverage separately. Mark the result partial even when its count matches the
source total. When no grid resolves, report the failure without offering a
download. A readiness or identity failure during acquisition stops the import;
keep the last saved draft and offer a fresh decision after rediscovery.

## Contracts and boundaries

### Inventory ownership at workspace creation

Use `adoptIntake` in `src/main/pack-creator-owner.ts` for the explicit
handoff. Pass the source binding from `src/main/pack-creator-workspace.ts`
through `src/main/app.ts` to `src/main/browser-agent-control.ts`. Before
clearing intake, move both matching caches to the workspace owner:
inventories for `acquire-browser-inventory` and listed
`browser_icon_candidates` for `acquire-browser-assets`. Match the same
window, intake and revision, shared browser and tab, share generation,
source origin and page. Match the inventory hash and expected count for
inventories, and the exact listed selectors for named candidates. Preserve
the matched tab and its sharing for this handoff. Recheck the existing
origin approval for that tab under the adopted owner generation. A new
origin or unrelated session needs its own approval. The cache holds
discovery evidence, not downloaded originals.
On a mismatch or revoked share, mark the migrated proposal stale with the
reason. Keep the transcript and scope.

`src/main/browser-agent-control.ts` owns the readiness check, replay
metadata, and coverage result. `src/main/app.ts` passes the exact cache
identity and cancellation through the adapter. Update
`resources/agent-runtime/skills/pack-icon-target/SKILL.md` with the mode
table, the partial-inventory choices, and the exact approval payload.

### Process launch and policy

Define the Pack tool handlers in Electron main's Pack workspace registration
code. Electron main owns task binding and workspace state. The agent supplies a
bounded operation, not a launch policy, environment, host destination, or a
request for expanded access.

Run task-authored code only inside the fresh MXC worker for that call. The host
selects the runner under the policy below and never accepts shell commands or
an executable selected by the agent. The host stages code as data and never
executes it, even if the worker cannot start or the run fails.
Pack preview keeps its separate isolation boundary.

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
process-tree termination and scratch directory removal. Then it decodes the
response, validates the outputs, and extracts only valid files. For component
workspace writes, it rejects unexpected paths, roles, files, or sizes before
applying file changes to the candidate.
For icon workspace writes, the host uses the same bounded validation and
extraction path. It rejects results with invalid paths or roles, unexpected
files, files outside the designated output area, or files that exceed the
size limits. It applies only validated changes to the task's file inventory.
Apply the same checks to outputs from `pack_workspace_run`. Extract only
files reported in the bounded response from `out/`, within the file count and
size limits. Reject linked files and paths that leave `out/`. The host
does not execute submitted code or extracted files.

For component Packs, use
[`validatePackPackageBytes`](../../src/shared/pack-validation.ts). For icon
collections, validate the icon manifest and exact file inventory, then match
each selected original icon to its source hash. Treat output as data: the
extractor does not execute generated code. Recheck task ownership before
publishing and copy only the validated bytes into the Pack store through the
host's Pack workflow. Invalid, oversized, failed, or stale results leave the
Pack store unchanged. Present a validated candidate for user review. Import does
not accept a draft or grant permission to preview it outside isolation.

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
| Icon Pack Chat can write task files and package staged icons offline. | Stage test icons and license data on the host. Use the bounded tools to write, list, and read a task file across fresh workers. Verify that the host rejects invalid paths, oversized files, and files outside the designated output area without applying changes. Run `pack_build` and verify that a fresh worker uses the validated files to produce a candidate for user review without accepting the Pack. | Planned |
| The installed Windows app includes the worker artifacts for both paths. | Install the production package and run the component and icon workflows through their worker artifact and policy gates. | Planned |
| Workspace commands and child processes cannot write outside the workspace or access host credentials. | In the packaged app, check that workspace writes succeed and writes to synthetic files outside it fail and leave the files unchanged. Verify host environment and profile canaries are absent, tool binaries are read-only, and clipboard and input injection are denied. | Planned |
| The sandbox has no network access. | In the packaged app, check outbound connections, inbound reachability, and host loopback against controlled endpoints. Verify that no connection succeeds. | Planned |
| Workspace execution fails closed. | Simulate missing MXC, an unsupported tier, a failed probe, and a launch error. Verify a clear tool error, no host execution, and no store write. Confirm the unsupported-tier behavior on a representative Windows configuration. | Planned |
| Task-authored code runs only in the per-call MXC worker. | Run synthetic code that produces a bounded file and starts a child process. Verify that the code runs in the worker and that the host waits for the child to stop before validating and extracting the file. Use synthetic probes to check that the code cannot reach the network, disallowed host paths, or host credentials. Reject oversized or out-of-area output. Verify no host execution on success or failure and no Pack acceptance without user review. | Planned |
| Only validated output reaches the Pack store. | Accept a valid package after process-tree exit. Reject invalid, oversized, out-of-area, linked, failed, canceled, and stale output. Verify the store is unchanged on rejection and the host does not execute output. | Planned |
| Per-call cleanup stops the whole process tree and removes the scratch directory. | Complete and cancel calls with test child processes. Verify all processes stop before deletion. Simulate termination and deletion failures; check that cleanup can retry without import or reuse. | Planned |
| Browser approval preserves SSO and gates the exact origin for each Pack session. | On an approved test site, verify Windows SSO and allow a read or action after approval. Wait more than 60 seconds without answering and verify that the dialog stays open. Verify that approval, denial, cancellation of the owning request, and closure of the owning window each dismiss the dialog. Verify that the tool neither returns page data nor acts before approval, after denial, cancellation, or closure, or on a new origin until the user approves it. Verify that a new session prompts again. | Planned |
| Only the native dialog grants browser-origin approval. | Deny access and verify that Chat reports the blocker without an approval or retry question, a retry button, or another browser attempt. Verify that a Chat reply cannot grant access and that a fresh request for the denied origin still requires native approval. | Planned |
| Discovery and acquisition wait for the intended grid. | In `test/browser-agent-control.test.ts`, switch a controlled page across delayed categories and same-URL pages with equal tile counts, immediate control activation, and a grid that updates in stages after 100 ms. Include an already active category and a new grid with identical icons. Compare exact discovered and acquired identities. Assert bounded retry without skipping a page, partial coverage on a stuck grid, and cancellation or origin change before extraction. | Planned |
| Tool guidance matches the current mode. | In `test/agent-runtime.test.ts` and `test/pack-creator-workspace.test.ts`, exercise each Pack mode with controlled tool results. Assert that the response contract supports the named choice and change in the current mode, partial coverage stays explicit, and browser-origin approval remains separate. | Planned |
| Pack Chat stays active without progress and stops its browser work on cancellation. | Run separate cases with active browser work and with a pending browser-origin approval. With a controlled clock, advance past 120 seconds without model output or tool progress. The request stays active in both cases, and the pending dialog stays open. Repeat each case for **Stop**, task replacement, session replacement, and window close. Browser work stops, any open approval dialog owned by the request closes, and the request's active browser status clears. | Planned |
| The Browser glow shows that the Browser is shared with and controllable by the Pack agent. | Open the Browser without sharing and verify there is no glow. Share it and verify a subtle glow appears when the agent can control it. Verify there is no glow if the Browser is shared but the agent cannot control it. Verify the glow disappears when sharing ends and when the Browser closes while shared. | Planned |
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
