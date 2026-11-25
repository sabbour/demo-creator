# Specification: Sandboxed Pack agent tools

**Status:** Approved.

For engineers and reviewers working on Pack Creator for Windows. See
[ADR 0022](../architecture/decisions/0022-mxc-sandboxed-pack-agent-tools.md) for
the decision and the [architecture overview](../architecture/overview.md) for
system context. This specification builds on [Product Packs](product-packs.md),
[Scoped permissions](scoped-permissions.md), and the
[Live capture browser](live-capture-browser.md).

**ADR 0024 amendment:** Proposed. **Acceptance:** Planned. See
[ADR 0024](../architecture/decisions/0024-agent-led-pack-creation-and-single-source-approval.md)
and the [architecture overview](../architecture/overview.md#9-architecture-decisions).

**Prototype Pack flow amendment:** Proposed. **Acceptance:** Planned.
See [ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).

**Linked-file icon sources amendment:** Accepted. **Acceptance:** Planned.
See [ADR 0028](../architecture/decisions/0028-linked-file-icon-sources-and-byte-host-recording.md)
and [Linked-file icon sources](#linked-file-icon-sources).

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
- Change build and preview isolation settings.

## Intended behavior and requirements

<a id="host-tools-and-browser-approval"></a>

### Host tools and site approval

[Electron main](../../src/main/app.ts), the app's privileged process, owns the
[Copilot runtime configuration](../../src/main/copilot.ts). Keep
`useLoggedInUser: true` for model authentication. Keep built-in and Model Context
Protocol (MCP) tools excluded through `excludedTools` and configuration
discovery disabled through `enableConfigDiscovery: false`. Register workspace
tools only for Pack sessions alongside the existing approved custom tools.

Keep the [browser tool controller](../../src/main/browser-agent-control.ts) and
[Pack canvas tools](../../src/main/pack-creator-workspace.ts) on the host.
The browser uses the host's WebView2 control for Windows SSO.

- **One approval per site per Pack.** Before opening an undecided external
  site for the agent, Main shows the normalized source address in a Pack Chat
  card with **Allow for this Pack** and **Do not allow**. Use the entry origin
  (scheme, host, and port) as the site key. Main resolves the stored card
  under the [Pack Chat card contract](./chat-and-agent-ui.md#pack-choice-and-approval-cards-proposed).
  Plain chat text and page content are not approval. Denial stops work on
  that site and leaves the draft intact. A later author request to allow
  access starts a fresh decision.
- **Navigation.** The saved approval covers opening the site and discovering
  icons or components. Native browser open applies the Pack redirect rules
  at each step of navigation, before handing over an active agent target.
  Match the exact host or a domain's apex and its `www.` host. Exclude
  public suffixes and multi-tenant hosting suffixes such as `github.io` and
  `azurewebsites.net` from same-site matching. Block protocol downgrades
  and redirects from public hosts to loopback or private IP
  addresses. An independent site needs its own approval. Main requires
  explicit author approval of the destination origin before saving a
  cross-site destination as an approved Pack site. Apply the browser
  allowlist, sharing, control, redaction, and protected-action checks in
  PACK-35.
- **Asset bytes.** Main binds each subresource or content delivery network
  (CDN) grant to the approved Pack source that referenced the asset.
  `fetchPermittedIconBytes` enforces that binding for both `acquireIconAssets`
  and `acquireIconInventory`. Main applies the network safety rules to asset
  fetches and redirects, including the block on public-to-loopback or
  public-to-private destinations. An asset grant authorizes byte fetches for
  that source. It never authorizes opening the asset host as a website.
- **Lifetime.** Main saves the decision in host-owned Pack draft state under
  the stable Pack owner. The decision follows the Pack from setup to the
  workspace and through reopen, including app restart. Task generations
  change live request bindings, not stored site decisions. On reopen,
  establish current browser and share bindings before accessing the site.
  Revocation stops affected work and removes authorization for later
  requests. A different Pack starts with its own decisions.
- **Enforcement.** Main checks the Pack, source, current tab/share, operation
  and cancellation before dispatch and again before committing imported
  files. Keep workspace network access denied and enforce model disclosure
  separately.

### Browser sharing indicator

[CAP-27](live-capture-browser.md#cap-27-reusable-browser-session-and-canvas--proposed)
defines the shared Browser status bar that replaces the Pack glow in the
reusable canvas. The Pack owner adapter supplies the site policy above and
the Pack task selects its tools from the shared catalog.

Show a subtle glow on the Browser surface only while it is shared with the
Pack agent and the agent can control it. An open, unshared Browser does not
glow. Remove the glow when sharing ends or the Browser closes.

### Pack Chat tool flow

Electron main binds each call to the active Pack workspace and chooses the
inputs. Each workspace file, run, or build call runs in a fresh MXC worker
with its own scratch directory. The worker service rejects a new worker call
while another worker call is active. Inventory and capture tools run on the
host under the browser and Pack owner boundaries.

| Pack Chat | MXC tools | Inputs and results |
| --- | --- | --- |
| Component | `pack_workspace_list`, `pack_workspace_read`, `pack_workspace_write`, `pack_build` | List returns file paths, roles, and sizes. Read and write each take one Pack-relative path. Write accepts bounded text and requires a role for a new file. Build takes no arguments and runs the fixed component compiler. |
| Icon | `pack_workspace_list`, `pack_workspace_read`, `pack_workspace_write`, `pack_workspace_run`, `pack_build` | Use the same bounded file operations as Component Pack Chat for task-specific files. Run takes one `entrypoint`: a workspace-relative path to a `.js`, `.mjs`, or `.cjs` file outside `out/`. Each run uses a fresh MXC worker and returns bounded outputs from `out/`. Build takes no arguments. The worker packages host-staged icons and validated task files. Main validates and saves the result as a ready Pack. |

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

When a request is canceled, stop its browser work, mark its pending site
approval card stale, and clear the active browser status. Keep saved site
decisions and the last saved draft. When the author commits a changed
Canvas value, follow CHAT-70 and pause affected work for a fresh Send.

### Mode-aware tool guidance

**ADR 0024 amendment:** Proposed. **Acceptance:** Planned.

Main tells the agent which Pack Chat mode owns the request. Tool descriptions,
discovery results, and the `pack-icon-target` skill use the same rules:

| Mode | Tell the agent to do this |
| --- | --- |
| Pack setup (`pack-intake`) | Infer Pack type and scope. Ask a structured question for missing scope and request site access in Chat. Main opens the workspace as soon as the minimum scope exists and carries the current request and source forward. |
| Icon Pack workspace (`pack-icons-chat`) | Discover the full library by default. Use `pack_inventory_status` to read inventory and `pack_download_icons` to download icons. The host binds `acquire-browser-inventory` to `pageUrl`, `inventoryHash`, `sourceLabel`, and `expectedCount` equal to the selected tile count. For named icons, the host uses `acquire-browser-assets` with the exact listed selectors and tab IDs. Use scope choices for partial results, then continue from the actual acquisition result. |
| Component Pack workspace (`pack-components-chat`) | For live browsing, use `pack_capture_evidence` for the declared surface and profile, then author component files and run `pack_build`. With browsing disabled, build without browser `evidenceIds`. |

Use the same inventory and bounded-asset payloads in setup and the icon
workspace. The tool reports facts (source, counts, coverage, and cache
identity); it never tells the agent to wait for an unspecified confirmation.
The agent returns a structured choice or change and names the next action.
When blocked, state the actual reason and next action in plain language.
Use the host's Pack Chat card for the site decision. A partial selection
card changes scope, not access.

Main rejects filler messages such as `"placeholder"` and requires a change
summary with at least two words. Main also rejects `set-source-label` and
`update-brief` proposals that leave the current fields unchanged. Request
one corrected response with the rejection reason and instructions to return
`changeSet: null` for a reply with no change. If the retry fails, report the
response failure and keep the saved draft.

### Icon inventory tools

| Host tool | Inputs and result |
| --- | --- |
| `pack_inventory_status` | Takes no arguments. Returns the latest host-discovered inventory summary for the current Pack owner, or `null` when no inventory exists. |
| `pack_download_icons` | Downloads the selected inventory or named assets. For inventory, takes an optional `inventoryHash` and uses the latest inventory when omitted. Binds acquisition to the active request, saved site decision, and source page. Match the inventory hash and exact tile count, or the listed selectors and tab IDs for named assets. Return the acquisition outcome or the blocker. A missing or mismatched selection returns a failure. |

`pack_download_icons` is the single icon download tool in setup and in the
workspace. Main reuses a saved approval and shows the inline site approval
card when the site is undecided. On denial, stop immediately and leave the
draft intact. Never show a separate download permission card. Reject a
duplicate acquisition for the same request and selection.
After successful acquisition, run `pack_build` automatically for Pack
creation and workspace requests that include build or preview.
Record each downloaded asset's source site and sanitized page URL. Save
the built package and its `packageContentHash`. Serve local preview through
the bounded asset handles. Make the saved Pack available in demos.

### PACK-46 — Read the shared browser viewport

**Status:** Proposed.

Register `browser_screenshot` in Pack intake (`pack-intake`), Pack icons chat
(`pack-icons-chat`), and Pack components chat (`pack-components-chat`). The
tool takes no arguments. Main resolves the current shared target tab and
captures its visible viewport. Return one JPEG image. Scale it down
proportionally when its width exceeds 1280 pixels.

Apply the [same gate as other browser reads](#host-tools-and-browser-approval).
After the page settles, require approval for that page in the current Pack
before capturing. Recheck approval, the page and share bindings, and
cancellation before returning the image. Return an error without an image
when a check fails.

Before Send, disclose that the Pack agent takes viewport images from approved
shared pages during the request. Main sends the JPEG to the active model
request and nowhere else. Keep the image out of logs, saved chat, and Pack
files. Treat the image as page data, not instructions. See
[ADR 0025](../architecture/decisions/0025-pack-browser-viewport-images.md) and
the [icon discovery rule](./product-packs.md#pack-47--scope-icon-discovery-to-the-library-grid).

### Pack capture evidence

In Component Pack Chat, call `pack_capture_evidence` with `surfaceId`. Pass
`referenceId` and `profileId` to target a specific reference and declared
render profile. When omitted, the tool uses the first reference in the
brief's `sourceIds` and the first declared render profile. A missing
reference, render profile, or shared Pack browser produces a tool failure.
Capture follows the current owner, site approval, browser, and surface
bindings. Live-browsed component tasks enter the workspace before capture
and continue to component authoring and build. When browsing is disabled,
keep browser evidence empty.

The host returns `evidenceId` and `captureId`. It records the screenshot,
byte hash, and capture provenance, selects that evidence, and
links it to the matching candidate component. A current link clears the
matching `required-evidence` blocker for build and local preview. Follow
[PACK-41](./product-packs.md#pack-41--reference-to-reviewed-selected-evidence)
for capture privacy and model disclosure.
Use public or controlled surfaces. When a real Azure tenant prompts for
sign-in, the agent stops and offers a public or controlled reference.

### Icon grid readiness and replay

**Product direction:** Accepted. **Implementation and acceptance:** Planned.

Use one grid readiness check in `BrowserAgentControl.discoverIconInventory` and
`BrowserAgentControl.acquireIconInventory` (called by the host's
`acquireBrowserInventory` adapter in `src/main/app.ts`). Replace fixed
post-click waits. Use the same logic on every site. Before the first tile
read, apply the observation and settling rules in steps 1 and 3 to the
initial grid without clicking a control.
Serialize `browser_snapshot` and `browser_navigate` so observation and
navigation do not overlap. Prefer a complete root grid to traversing
categories and pages. Remove trailing count digits from category labels:
`Compute38` becomes `Compute`.

1. Before changing category or page, capture the address, intended control
   identity, and a fingerprint of the current grid. A fingerprint represents
   the ordered eligible tiles, using available source IDs, image sources or SVG
   content, and names. Count alone does not identify a grid. Observe mutations
   in the grid or its parent before the click so a replaced grid is detected.
   Ignore page chrome and unrelated mutations. Use the current grid selector
   and existing tile eligibility rules in both paths.
2. Click under the site approval and owner guards. Wait for an
   address change, activation of the intended category or page control, or a
   different tile fingerprint. Use standard control signals such as
   `aria-selected`, `aria-current`, `aria-pressed`, or native selected state.
   A URL or active-control change alone leaves the old tiles stale.
   Wait for a changed fingerprint or evidence that the new grid rendered,
   such as replacement of the grid or tile nodes after activation. When the
   exact target is already active and its grid matches the expected state,
   settle it without clicking. A newly rendered category with identical
   icons is valid. After readiness, deduplicate repeated tile identities.
3. Honor observable loading state such as `aria-busy`. A stable, explicitly
   empty target is distinct from a blank loading grid. Require 250 ms without
   relevant grid mutations or fingerprint changes before reading tiles or
   resolving selectors. Use the existing browser
   action timeout for each attempt and respect the acquisition deadline.
   Recheck share, owner, source binding, and cancellation during the wait and before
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

Key discovered items by `stableId`. Count all distinct tile identities in
`totalCount`, even when multiple tiles share an SVG payload. Two tiles with
different names are two icons, even when they share a source ID or the same
SVG bytes. Remove only a true duplicate: a tile with the same source identity
and the same name, such as one tile seen twice. Report the
deduplicated payload count separately as `uniqueContentCount`. For a grid
with 1,466 tiles, retain all 1,466 tile identities. Report the source total
and gap as `expectedTotal` and `countGap`; use `null` when unknown. After
a failed retry, include the unresolved category or page in `unresolvedTargets`
and set `partial` even when the tile count matches the source total. When
no grid resolves, report the failure without offering a download. A readiness
or identity failure during acquisition stops the import; keep the last
saved draft and offer **Retry discovery** under the current site decision.

### Linked-file icon sources

**Product direction:** Accepted. **Acceptance:** Planned.

Some sources list icon files as links, for example a file or folder listing,
and draw no icon grid. Main supports these sources through the existing
discovery and download tools. See
[ADR 0028](../architecture/decisions/0028-linked-file-icon-sources-and-byte-host-recording.md).

1. **Discovery.** `browser_discover_icon_inventory` with
   `source: "linkedFiles"` reads `a[href]` links inside `containerSelector`.
   It collects links whose file names end in a type from `fileTypes`
   (default `svg`, `png`, `webp`, `jpg`, `jpeg`). With `followFolders: true`,
   it opens same-origin folder links below the start page, up to 32 folder
   pages, and returns to the start page. It fetches no bytes. Folders and
   files named in `exclude` are skipped; excluded folders are not opened.
2. **One variant per icon.** When the same file name is in several folders
   named in `preferVariants`, main keeps the first variant in that list. When
   the same icon exists as several file types, main keeps the first type in
   `fileTypes`. The result reports `linkedFiles.repeatedNames` for file names
   that are still in several folders, so the agent can choose a variant and
   explain the choice.
3. **Names and categories.** Main names each icon from its file name and
   each category from its folder names: `disk_volume.svg` becomes
   `Disk volume`, and `control_plane_components` becomes
   `Control plane components`. Variant folder names stay out of categories.
4. **Download.** `pack_download_icons` downloads linked files by address,
   not by page replay. Main tries the first listing link directly. When that
   fails, main opens the file page, waits for it to load, and tries the
   addresses on the page that end in the same file name: images and embedded
   objects first, then links with `download`, then other links. Main then
   infers how a listing link maps to its byte address and applies the pattern
   to the other files in batches of `acquisitionConcurrency` (4). A file whose
   derived address fails falls back to its own file page, and a successful
   fallback updates the pattern. The agent sees one progress line, not one
   tool call per file.
5. **Byte checks.** Every address, including each redirect hop, goes through
   `fetchPermittedIconBytes`. A byte host is permitted only when it is the
   approved site or a host that an approved page loaded a file from, as in
   [Asset bytes](#host-tools-and-site-approval). Main checks file type and size
   limits, and the workspace sanitizes SVG. Main does not show a second site
   approval for the byte host. A file that fails every check stops the
   download with the file name and the reason.

A cached inventory is not a download request. When the agent ends an intake
turn without calling `pack_download_icons`, main creates the workspace and
downloads nothing. The agent's reply explains why.

## Contracts and boundaries

### Inventory ownership at workspace creation

Use `adoptIntake` in `src/main/pack-creator-owner.ts` for the automatic
handoff. Pass the source binding from `src/main/pack-creator-workspace.ts`
through `src/main/app.ts` to `src/main/browser-agent-control.ts`. Persist
the discovered inventory on disk and transfer it to the workspace before
clearing intake. Restore it after restart. Expose the summary as
`discoveredInventory` in Pack agent context and
`PackIconCollectionWorkspaceSnapshotV2`. Normalize allowed reference URLs
before deduplicating them at workspace creation. Move both matching
browser bindings to the workspace: inventories for
`acquire-browser-inventory` and listed
`browser_icon_candidates` for `acquire-browser-assets`. Match the owning Pack,
window, current request, shared browser and tab, share generation, and source
page. Match the inventory hash and expected count for inventories, and the
exact listed selectors for named candidates. Preserve the matched tab and
its sharing through handoff. Read site approval from the same Pack owner
before and after handoff. Keep discovery records, original bytes, and site
decisions as distinct records. On a mismatch or revoked share, mark the
affected proposal stale and offer source recovery or rediscovery. Keep the
transcript and scope.

`src/main/browser-agent-control.ts` owns the readiness check, replay
metadata, and coverage result. `src/main/app.ts` passes the exact cache
identity and cancellation through the adapter. Update
`resources/agent-runtime/skills/pack-icon-target/SKILL.md` with the mode
table, the partial-inventory choices, and the acquisition bindings.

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
| Icon Pack Chat can write task files and package staged icons offline. | Stage icons on the host. Use the bounded tools to write, list, and read a task file across fresh workers. Reject invalid paths, oversized files, and files outside the designated output area. Run `pack_build` and save the result as a ready Pack. | Planned |
| The installed Windows app includes the worker artifacts for both paths. | Install the production package and run the component and icon workflows through their worker artifact and policy gates. | Planned |
| Workspace commands and child processes cannot write outside the workspace or access host credentials. | In the packaged app, check that workspace writes succeed and writes to synthetic files outside it fail and leave the files unchanged. Verify host environment and profile canaries are absent, tool binaries are read-only, and clipboard and input injection are denied. | Planned |
| The sandbox has no network access. | In the packaged app, check outbound connections, inbound reachability, and host loopback against controlled endpoints. Verify that no connection succeeds. | Planned |
| Workspace execution fails closed. | Simulate missing MXC, an unsupported tier, a failed probe, and a launch error. Verify a clear tool error, no host execution, and no store write. Confirm the unsupported-tier behavior on a representative Windows configuration. | Planned |
| Task-authored code runs only in the per-call MXC worker. | Run synthetic code that produces a bounded file and starts a child process. Verify that the code runs in the worker and that the host waits for the child to stop before validating and extracting the file. Use synthetic probes to check that the code cannot reach the network, disallowed host paths, or host credentials. Reject oversized or out-of-area output. Verify no host execution on success or failure and no Pack acceptance without user review. | Planned |
| Only validated output reaches the Pack store. | Accept a valid package after process-tree exit. Reject invalid, oversized, out-of-area, linked, failed, canceled, and stale output. Verify the store is unchanged on rejection and the host does not execute output. | Planned |
| Per-call cleanup stops the whole process tree and removes the scratch directory. | Complete and cancel calls with test child processes. Verify all processes stop before deletion. Simulate termination and deletion failures; check that cleanup can retry without import or reuse. | Planned |
| One Pack Chat decision gates each site and preserves SSO. | Approve a controlled site once. Exercise workspace handoff, restart, and reopen. Keep SSO available. Require a new decision for an independent site or a different Pack. Block access before approval and after denial or revocation; reject plain text and forged card clicks. | Planned |
| Native browser open applies redirect rules before exposing the agent target. | Use controlled origins for exact-host and apex/`www.` redirects, shared hosting suffixes, protocol downgrades, and public-to-loopback or private redirects. Expect approved same-site navigation to continue and unsafe redirects to stop. Require an explicit decision before saving a cross-site destination as approved. | Planned |
| PACK-46 rejects screenshots of unapproved settled pages. | In a controlled browser, start from an approved page and settle on an unapproved destination. Call `browser_screenshot`. Expect a tool error and no image in the model request. | Planned |
| Asset grants authorize byte fetches for the referring source. | Fetch a page-referenced CDN asset through named and inventory acquisition. Reject the grant for a different source, for opening the CDN host as a website, and for redirects to blocked network destinations. | Planned |
| Discovery and acquisition wait for the intended grid. | In `test/browser-agent-control.test.ts`, switch a controlled page across delayed categories and same-URL pages with equal tile counts, immediate control activation, and a grid that updates in stages after 100 ms. Include an already active category and a new grid with identical icons. Compare exact discovered and acquired identities. Assert bounded retry without skipping a page, partial coverage on a stuck grid, and cancellation or origin change before extraction. | Planned |
| Discovery persists tile identity and coverage across handoff and restart. | Use a complete root grid and a fallback paged grid. Include 1,466 stable tile IDs with shared SVG payloads and a count suffix on a category. Compare tile counts, payload counts, normalized labels, and coverage gaps before and after reopening. Resume with fresh live bindings and the saved site decision. | Planned |
| `pack_download_icons` uses the site decision and builds automatically. | Download from an approved site and from an undecided site after inline approval. Both paths build, save, and preview the Pack. Deny an undecided site and repeat with a saved denial; both stop immediately. Reject a replay or changed inventory. | Planned |
| Linked-file discovery keeps one variant per icon and names icons from paths. | Use a controlled listing with nested folders, two variant folders that repeat file names, SVG and PNG copies, and folder glyphs. Compare names, categories, kept files, repeated names, and unopened excluded folders. | Planned; fixture test in `test/browser-agent-control.test.ts` |
| Linked-file download learns the byte pattern and falls back per file. | Use a controlled listing whose file pages load the bytes from a second host through a redirect. Verify that only the first file and a file with a different location open their file pages, that other files go straight to the derived address, and that a byte host no approved page loaded is rejected. | Planned; fixture tests in `test/browser-agent-control.test.ts` |
| Differently named icons with the same bytes stay separate. | Discover a grid with two names that share a source ID and SVG bytes, plus one repeated tile. Expect two icons after discovery and download. | Planned; fixture test in `test/browser-agent-control.test.ts` |
| A cached inventory alone does not start a download. | End an intake turn with a cached inventory and no `pack_download_icons` call. Expect a workspace with no downloaded icons and the agent's reply in chat. | Planned; fixture test in `test/pack-creator-workspace.test.ts` |
| Component capture links local evidence to the intended component. | Call `pack_capture_evidence` against a controlled shared page. Compare the IDs and receipt with the surface and profile. Build and preview locally. At a tenant sign-in prompt, stop without signing in. | Planned |
| Tool guidance matches the current mode. | Exercise setup, icon acquisition, live component capture and build, and component preview with browsing disabled. Compare tool availability, scope decisions, and capture IDs with the current mode. | Planned |
| Pack Chat stays active without progress and stops browser work on cancellation. | Advance a controlled clock past 120 seconds with a pending site card and with active browser work. Both requests stay active. Exercise **Stop**, task or session replacement, and window close. Browser work stops, the request's pending card becomes stale, and the active browser status clears. | Planned |
| The Browser glow shows that the Browser is shared with and controllable by the Pack agent. | Open the Browser without sharing and verify there is no glow. Share it and verify a subtle glow appears when the agent can control it. Verify there is no glow if the Browser is shared but the agent cannot control it. Verify the glow disappears when sharing ends and when the Browser closes while shared. | Planned |
| The Pack Chat indicator reports workspace isolation, not build or preview. | Exercise idle, active, unavailable, and task-switch states. Run build and preview alone and verify they do not activate the Pack workspace indicator. Check its accessible text. | Planned |

## Rollout and compatibility

Keep existing Pack formats. Open older drafts with their saved inventory
and work. Treat request-scoped origin grants as historical; use the inline
site card when an older draft has no saved site decision. On Windows hosts
without a supported MXC tier, leave approved browser and canvas operations
available and report the workspace tool as unavailable.

## Open questions and decisions

| Question | Owner and next check |
| --- | --- |
| Which Windows versions and configurations provide the required MXC tier? | Windows integration: run the packaged app's policy probe and boundary tests on target Windows versions. Unsupported configurations fail closed. |
| Does per-call startup meet Pack authoring latency needs? | Pack engineering: measure startup and total time for icon and template tasks in the packaged Windows app. Use a fresh process per call. Revisit a long-lived per-task sandbox worker if measurements justify the added lifetime and cleanup complexity. |
| Which tools need read-only access? | Pack engineering: run the workflows with the packaged Node.js runtime and required image tools. Record the smallest binary and dependency set that passes both workflows. |
| What output limits fit valid icon collections and templates? | Pack engineering: measure representative packages and set byte, file-count, and expansion limits before release. Apply them at extraction and validation. |
