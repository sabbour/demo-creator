# Specification: Sandboxed Pack agent tools

**Status:** Approved.

For engineers and reviewers working on Pack Creator for Windows. See
[ADR 0022](../architecture/decisions/0022-mxc-sandboxed-pack-agent-tools.md) for
the decision and the [architecture overview](../architecture/overview.md) for
system context. This specification builds on [Product Packs](product-packs.md),
[Scoped permissions](scoped-permissions.md), and the
[Live capture browser](live-capture-browser.md).

**Site approval scope:** Accepted on 2026-11-26. **Acceptance:** Planned. See
the [ADR 0024 amendment](../architecture/decisions/0024-agent-led-pack-creation-and-single-source-approval.md#amendment-site-approval-by-registrable-domain)
and the [architecture overview](../architecture/overview.md#9-architecture-decisions).

**Prototype Pack flow amendment:** Proposed. **Acceptance:** Planned.
See [ADR 0026](../architecture/decisions/0026-pack-assets-record-source-only.md).

**Linked-file icon sources amendment:** Accepted. **Acceptance:** Planned.
See [ADR 0028](../architecture/decisions/0028-linked-file-icon-sources-and-byte-host-recording.md)
and [Linked-file icon sources](#linked-file-icon-sources).

**Download-based icon sources amendment:** Accepted. **Acceptance:** Planned.
See [ADR 0029](../architecture/decisions/0029-bounded-tools-for-download-based-icon-sources.md)
and [Download-based icon sources](#download-based-icon-sources).

**App-managed file downloads and archive extraction amendment:** Accepted.
**Acceptance:** Planned. See [ADR 0045](../architecture/decisions/0045-sandbox-file-downloads-and-archive-extraction.md)
and [App-managed file downloads](#app-managed-file-downloads-proposed).

**Large icon libraries and npm archives amendment:** Proposed.
**Acceptance:** Planned. See [Download-based icon sources](#download-based-icon-sources)
and [Icon Pack capacity](./product-pack-format.md#icon-pack-capacity-proposed).

**Shared Tool permissions → Allow all, separated chat mode/permission controls,
and previously-denied site messaging amendment:** Proposed on 2026-11-29.
**Acceptance:** Planned. See
[ADR 0034](../architecture/decisions/0034-persistent-all-sites-pack-browser-access.md),
[PERM-11](./scoped-permissions.md#perm-11--shared-tool-permissions-allow-all-proposed),
[Pack browser access under Tool permissions → Allow all](#all-sites-pack-browser-access-proposed),
and [CHAT-43 / CHAT-63](./chat-and-agent-ui.md#unified-composer).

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
- Give MXC workspace tools network access, or remove per-site Pack browser
  approval as the default.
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

Keep the [browser tool controller](../../src/main/browser-agent-control.ts),
the [shared tool binding](../../src/main/browser-tools.ts), and
[Pack canvas tools](../../src/main/pack-creator-workspace.ts) on the host.
The shared [Browser session](../../src/main/browser-session.ts) uses owner
adapters and the host's WebView2 control for Windows SSO.

- **One approval per site per Pack.** Before opening an undecided external
  site for the agent, Main shows the normalized source address in a Pack Chat
  card with **Allow for this Pack** and **Do not allow**. Use the
  registrable domain (eTLD+1, the public suffix plus one label) as the
  site key. Approval of `portal.azure.com` covers `ms.portal.azure.com`.
  Use the private entries in the Public Suffix List to keep tenants on
  shared hosting suffixes such as `github.io` and `azurewebsites.net`
  separate. Main resolves the stored card
  under the [Pack Chat card contract](./chat-and-agent-ui.md#pack-choice-and-approval-cards-proposed).
  Plain chat text and page content are not approval. Only an explicit author
  **Do not allow** or **Deny** response on an active site prompt saves a
  denial for that Pack; cancelled requests, owner changes, unavailable UI,
  timeouts, and navigation or network errors never save a denial. Preserve
  stored intentional denials across turns and restarts. When a Pack request
  is blocked by a previously saved denial while **Tool permissions → Allow
  all** is off (with no new prompt shown), report clearly that the site was
  previously denied for this Pack rather than claiming a current refusal, and
  provide an actionable re-allow path (explicit inline re-approval when
  requested, or enabling **Tool permissions → Allow all** in chat) without
  automatically approving the site. Denial stops work on that site and leaves
  the draft intact.
- **Restart after a stop.** After the host finishes stopping the browser, a
  new request can use `browser_open_tab` to start another session. The host
  checks the current Pack's saved decisions and asks for approval before it
  opens an undecided site. Calls from the stopped request stay blocked. A
  pending card from that request cannot authorize the new session.
- **Navigation.** The saved approval covers opening the site and discovering
  icons or components. Native browser open applies the Pack redirect rules
  at each step of navigation, before handing over an active agent target.
  A redirect within the same registrable domain uses the saved decision.
  A different registrable domain needs its own card. Block protocol
  downgrades and redirects from public hosts to loopback or private IP
  addresses. Apply the browser allowlist, sharing, control, redaction, and
  protected-action checks in PACK-35.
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
  separately. When the author opts into the shared
  [Tool permissions → Allow all](#all-sites-pack-browser-access-proposed)
  setting (`PERM-11`), Main skips per-Pack site prompting and prior per-Pack
  **Do not allow** denials for eligible targets and enforces every other
  check above.

<a id="all-sites-pack-browser-access-proposed"></a>
<a id="tool-permissions-allow-all-proposed"></a>

#### Pack browser access under shared Tool permissions → Allow all (Proposed)

**Status:** Proposed. **Acceptance:** Planned. Browser access is a tool, so it
is governed by the shared
[Tool permissions → Allow all policy](./scoped-permissions.md#perm-11--shared-tool-permissions-allow-all-proposed)
(`PERM-11`) rather than a separate browser-only switch. On 2026-11-29, the
product owner selected persistent **Allow all** across sessions until turned
off.

- **Default:** Off by default. New and existing installations without this
  saved setting require per-site Pack approval (**Allow for this Pack** or
  **Do not allow**, keyed by registrable domain per Pack). A missing setting
  on a new or existing profile is normal default-off behavior, not a storage
  error.
- **Scope for Pack browser tools:** When **Tool permissions → Allow all** is
  turned on, the Pack agent can open, navigate, read, capture, and fetch HTTP
  and HTTPS websites, readable embedded frames, and linked icon or archive
  files across Pack setup (`pack-intake`), Icon Pack workspaces
  (`pack-icons-chat`), and Component Pack workspaces (`pack-components-chat`)
  without per-site **Allow for this Pack** cards. While enabled, this mode
  overrides prior per-Pack **Do not allow** denials across all Pack sessions
  without deleting those saved records. Existing URL, redirect, frame, and
  download security checks remain active unchanged.
- **Signed-in sessions:** Turning **Tool permissions → Allow all** on lets
  browser tools access websites using the browser's signed-in sessions,
  including Windows single sign-on (SSO) and cookies held in the app-owned
  WebView2 profile, in addition to bypassing other tool approval prompts under
  `PERM-11`. Display this warning plainly in the in-chat **Tool permissions**
  menu and slash-command opt-in confirmation before the author enables it.
- **Exclusions:** **Tool permissions → Allow all** preserves existing URL,
  credential, and security restrictions without adding blocks that reject
  currently supported targets, and never grants:
  - non-HTTP or non-HTTPS schemes, URLs with embedded credentials, protocol
    downgrades, public-to-loopback or public-to-private-IP redirects, or
    private/loopback targets where existing frame, byte-fetch, or download
    rules already block them;
  - bypass of `PERM-2` technical checks or MXC probe rules (`PERM-10`);
  - passwords, one-time codes, payment fields, or stored credentials
    (existing WebView2/Playwright field blocks and redaction stay active);
  - unrelated operating-system permissions (such as microphone or host
    filesystem access outside existing boundaries);
  - network access for offline MXC workspace tools (`PERM-8`);
  - one-time destructive confirmations (`PERM-9`) or explicit user **Send**;
  - rights declarations, **publishing** (`ADR 0033`), or **Mode**-governed
    Pack library acceptance (`Interactive` keeps acceptance manual; only
    `Autopilot` accepts and saves validated Packs automatically); or
  - bypass of manual browser takeover (**Take over**), **Stop**, request
    cancellation, or the four-tab limit.
- **Persistence:** Electron main stores the single opt-in boolean in existing
  host-owned preference storage (`userData`) outside Pack files, project
  files, and MXC workspaces. The setting persists across Pack setup, workspace
  handoff, Pack reopen, new Packs, and app restarts until the author turns it
  off. Web pages, agents, and imported Packs cannot enable or carry this
  authority. Saved per-Pack approvals and denials and saved `PermissionService`
  grants remain stored separately while this setting is on or off.
- **Toggle:** Provide one shared, accessible **Tool permissions** control
  inside the in-chat menu (separate from the **Interactive / Plan /
  Autopilot** Mode group, matching GitHub Copilot's separated mode and
  permission controls) and a discoverable local chat slash command with `/`
  autocomplete, rather than placing an Allow-all toggle on the application
  Settings page. See [CHAT-43](./chat-and-agent-ui.md#unified-composer) and
  [CHAT-63](./chat-and-agent-ui.md#clear-chat-with-slash-command-autocomplete--proposed)
  for the mode menu, execution semantics, and slash-command behavior. Both
  affordances read and update the same host-owned **Tool permissions → Allow
  all** preference, stay independent from **Interactive / Plan / Autopilot**
  mode selection, and keep their visible state synchronized across sessions.
  - Turning **Allow all** on requires explicit author confirmation that names
    the persistent scope (**until turned off**), discloses that tool
    approvals and signed-in browser sessions (Windows SSO and WebView2
    cookies) are used without per-action prompts, and names the exclusions
    above.
  - Turning **Allow all** off from either the in-chat menu or the slash
    command stays accessible during an active request and applies immediately.
  - Invoking the slash command runs locally in the host and never starts a
    model turn or saves a model conversation turn.
  - Show the active **Allow all** mode visibly in chat while enabled so the
    author can see it is active and turn it off directly from the in-chat menu
    or the slash command.
  - Choosing **Autopilot** never turns on **Tool permissions → Allow all**;
    turning on **Tool permissions → Allow all** never enables **Autopilot**,
    Pack library acceptance, publishing, or rights declarations.
- **Disable behavior:** Turning **Allow all** off takes effect immediately for
  all subsequent browser, frame, download, and tool authorization checks and
  persists across restarts. Disabling cannot undo browser actions, captures,
  downloads, or tool calls that already finished. Existing saved per-Pack
  approvals and denials and saved `PermissionService` grants stay intact and
  regain effect. In an active Pack session after disable, Main checks the next
  tool dispatch, navigation, capture, or before-commit import against the
  default per-Pack rules: previously approved sites for that Pack continue,
  undecided sites require **Allow for this Pack**, previously denied sites for
  that Pack stop again, and in-flight operations authorized only by **Allow
  all** stop before committing unapproved data.
- **Error behavior:** Fail closed on storage, validation, or security errors.
  - If Main cannot read or validate an existing stored setting (corrupt data,
    wrong type, symbolic link, or unsafe file), keep **Allow all** **off**,
    fall back to default per-Pack and scoped-grant approvals, and report the
    storage error in chat. Never infer or default to enabled on read failure.
  - If saving an **on** change fails, keep **Allow all** **off** in memory
    and show the save error in chat; never activate **Allow all** before
    durable storage succeeds.
  - If saving an **off** change fails, disable **Allow all** immediately in
    memory for the running app session and show the save error in chat so the
    author knows the off state could not be saved to disk.
  - Reject non-boolean payloads, untrusted windows, and agent or page claims
    with no state change.
  - While **Allow all** is on, targets blocked by existing URL, redirect,
    frame, download, or technical checks still fail immediately with their
    existing error codes and no prompt.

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
the host-owned candidate for the next call and saves the draft.

When a component scope is saved, the host opens the Component Pack with an
empty saved draft: a starter `DESIGN.md` and no components. The agent then
writes the draft file by file from its first request. It saves each
component record with `pack_component_write`, removes one with
`pack_component_remove`, and reads the exact record shapes with
`pack_record_schema`. These host tools validate each record against the
candidate and save the draft. The completeness gate refuses a build while the
draft has no component. Workspace tool calls in one window run in call order,
because the worker accepts one call at a time.

When a Component Pack request ends while the Pack is incomplete, the host
continues it up to five times. Each continue shows "Continuing (n of 5)…" in
Chat and lists the remaining gaps for the agent. The host continues only
after a turn that changed the files, component records, captured states,
measured design categories, or fidelity results. A turn without such a change
ends with a message that lists the remaining gaps. When the fifth continue
ends after a turn with progress, Chat shows a card: "The Pack is not complete
yet. Continue for 5 more turns?" The card summarizes the remaining gaps and
has two actions. **Continue** allows five more continues under the same
progress rule, and the card returns after them. **Stop here** ends
continuation. The host does not continue past a limit until the author
selects **Continue**. A turn that the tool loop guard stopped still continues
when it changed the Pack; the continue prompt names the blocked step so the
agent changes its approach. Another failed or stopped turn, a question for the
author, a new author message, and the author's Stop end continuation at once.

Pack tool results stay under 18,000 bytes, because the agent runtime moves a
larger result to a file that the agent cannot open. The host shortens a longer
result and tells the agent to narrow the scope.

Icon Pack Chat creates or updates task-specific files at runtime. For each
call, the host stages the task's validated file inventory in a fresh MXC
scratch directory. The worker writes only inside that directory. The host
keeps validated file changes for later calls in the same task, not the
scratch directory. Production source does not contain IconCloud-specific
logic. Use the same file tools and validation for every icon source.

### Pack Chat request lifetime
Pack Chat requests have no fixed total lifetime. Main stops a model turn
after 120 seconds without model output or tool activity. Stream deltas,
tool start, progress, and completion reset that inactivity timer. Main
records the timeout in diagnostics, reports the failure, and allows at most
one transient retry. A request stays active until it completes, fails, or is
canceled. Cancel the request
when the user clicks **Stop**, the task or session is replaced, or the window
closes.

When a request is canceled, stop its browser work, mark its pending site
approval card stale, and clear the active browser status. Keep saved site
decisions and the last saved draft. When the author commits a changed
Canvas value, follow CHAT-70 and pause affected work for a fresh Send.

When the host ends a request, the failure card shows one plain reason and one
**Retry** action. The reasons are: the author stopped the request, the Pack
setup changed, the shared browser closed, the author took control of the
browser, browser sharing ended, the app window closed, the request timed out,
or the loop guard stopped a repeating step. A retried request receives the
previous reason as `previousAttempt` so the agent changes its approach. The
activity list counts at most 50 tools; that number is a display limit, not a
step budget.

### Tool loop guard

The host wraps every Pack task tool and compares the last 10 outcomes of each
tool, so calls in between, including alternating calls, do not reset a count.
Successful page actions, such as click, type, press, and scroll, do not count
because the page can change without a different result text.

1. A repeated call is the same tool with the same arguments and the same
   outcome. On the third repeated result, or the second identical failure,
   the tool result tells the agent that the call brought no new information
   and that it must change approach or stop and explain.
2. On the fifth repeated result, or the third identical failure, the host
   blocks that call for the rest of the turn. A blocked call returns a failure
   and does not reach the tool. The same tool with other arguments, and all
   other tools, still run.
3. A wall is one error code and message that fails calls with any tools,
   arguments, or targets, such as the same import error for different files.
   On the third such failure the tool result warns the agent. On the fifth,
   the host ends the turn and shows the author a plain message that names the
   step.
4. When the agent calls blocked steps three times, the host also ends the
   turn. Later calls in that request return a failure and do not reach the
   tool.

When a request fails for a reason that Copilot does not explain, the chat
names the last failed step and its reason instead of a generic failure.

A failed host tool shows its short, sanitized reason under its activity row
and on hover.

### Background Pack agent browsing — Proposed

[ADR 0044](../architecture/decisions/0044-background-pack-agent-browser.md)
proposes changing the current visibility gate. Today, `browser_open_tab`
requests the Browser pane and waits for it to be on screen during handoff.

- **Run without switching views.** For an eligible Pack agent run, including
  one started by Chief Director, Main opens and drives the app-owned Browser
  session without selecting the Browser tab. Showing, hiding, or reopening
  the pane leaves the same run, session, and tabs in place. A view change
  does not revoke the eligible share. A real owner change, **Stop sharing**,
  **Stop**, or browser close still follows the existing revocation and cleanup
  rules.
- **Keep the same access checks.** Main checks the active request, owner,
  tab and share bindings before each action. Preserve **Share** where
  required, site approval, credential-field blocks, and URL, redirect,
  frame and download checks. Background browsing does not use personal
  accounts or personal browser profiles. **Tool permissions → Allow all**
  does not extend background eligibility to signed-in author sessions.
- **Keep author control visible.** **Take over**, manual input, and handoff
  back from manual control require the Browser pane on screen and the
  existing input checks. Author sign-in and signed-in author sessions,
  including authenticated reference capture, stay on the visible path under
  [ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md).
  If a site needs author sign-in, block the affected action and show the
  author what to do. Do not switch views automatically. If Main cannot
  establish that a target is eligible for background use, do not act on it
  in the background.
- **Show live work.** During browsing, the owning **Active work** row
  updates from Main's current, approved page state. Show the site and a
  page label with sensitive data removed. Omit an unsafe label.
  Show the latest safe snapshot thumbnail for that page when available.
  Keep the thumbnail local to the live row and clear it on page change or
  revocation. Do not reuse the model-only `browser_screenshot` result.
  Do not expose content from another request, an unapproved page, or a
  signed-in author session in the thumbnail. **Open browser**
  reveals the same live tab without reloading it, restarting the run,
  granting access, or transferring control. Reject the action if the bound
  run or tab is no longer current. The author can stop the run from
  **Active work** without opening Browser.

### Mode-aware tool guidance

**Workflow guidance:** Proposed under
[ADR 0024](../architecture/decisions/0024-agent-led-pack-creation-and-single-source-approval.md).
**Acceptance:** Planned.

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
Each `browser_discover_icon_inventory` call replaces the cached inventory for
the Pack. When the replaced inventory came from another page, the result
includes `replacedInventory` (its page URL and icon count) and a note that
only the latest discovery is downloaded. To combine several categories, the
agent runs one discovery with a `categorySelector` that matches each one.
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
captures its page viewport. Under the background browsing proposal, an
eligible Pack run can capture the viewport with the Browser pane hidden.
Return one JPEG image. Scale it down proportionally when its width exceeds
1280 pixels.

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
bindings. The tool captures the shared Pack page; no other path captures it.
The capture matches the saved reference when the path matches and the
origin is the same or is on another host in the same registrable domain
approved for the Pack. Apply the same navigation checks. Fragment and
query changes are routes of the same reference. The capture provenance
records the full page address. Live-browsed component tasks enter the
workspace before capture and continue to component authoring and build.
When browsing is disabled, keep browser evidence empty.

The host returns `evidenceId` and `captureId`. It records the screenshot,
byte hash, and capture provenance, selects that evidence, and
links it to the matching candidate component. A current link clears the
matching `required-evidence` blocker for build and local preview. Follow
[PACK-41](./product-packs.md#pack-41--reference-to-reviewed-selected-evidence)
for capture privacy and model disclosure.
Use public or controlled surfaces. When a real Azure tenant prompts for
sign-in, the agent stops and offers a public or controlled reference.

### Frames in capture reads

`browser_component_snapshot`, `browser_component_styles`,
`browser_component_fonts`, `browser_component_state`, and
`browser_component_breakpoints` read inside frames. The top page must have
Pack site approval. Read an embedded frame when every ancestor frame is
readable and the frame meets one of these rules:

- The frame's registrable domain is approved for the Pack.
- The frame's exact host is a byte host that the approved top page loaded a
  file from under [ADR 0028 Option A](../architecture/decisions/0028-linked-file-icon-sources-and-byte-host-recording.md#options-considered).

Do not read private or loopback hosts, denied sites, or other frames.
Reading a frame grants neither site approval nor trust in hosts used by that
frame.
Layout mode adds a bounded summary of each visible readable frame inside the
selected region, with its frame id, and counts the skipped frames. The other
tools take an optional `frame` id. Without one, a selector that does not
match the top page must match in exactly one readable frame. All `bounds`
use top-page coordinates.

Each capture result stays under 18,000 bytes of valid JSON, because the agent
runtime moves larger tool results to a file that the agent cannot read. When a
result is larger, the host drops style values that equal the CSS initial value,
points items that share a style set to the first one (`stylesSameAsIndex`),
drops style values of later items (`propertiesOmitted`), and then drops later
items. The result reports `truncated` and the counts. Read a narrower selector
or one frame to get the omitted detail.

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
no grid resolves, report the failure without offering a download.
`Execution context was destroyed` read interruptions from page navigation
restart the same category at most twice. Each restart repeats cancellation,
deadline, share-owner, permitted-origin, and category validation. During
navigation restarts, acquisition retains icons already acquired, including
those from the interrupted category. Other readiness or identity failures,
and errors after the restart limit, stop the import and keep the last saved
draft. **Try again** rediscovers the source list under the current site
decision before another download.

### Linked-file icon sources

For the proposed replacement of host transfer and acquisition probe steps,
see [App-managed file downloads](#app-managed-file-downloads-proposed).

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
   approval for the byte host. A download or validation failure stops the
   operation with the file name and reason, except for an SVG with active
   or external content. Omit that SVG and report the named failure under
   [PACK-43](./product-packs.md#unsafe-svg-and-retry).
6. **Files shown in an embedded frame.** An image that loads inside a frame
   from another host does not record that host, even when the frame requests
   an address on the approved site. When a same-origin address on the file
   page fails only because it redirects to a host that is not permitted, main
   loads that address as an image in the approved page and tries it once
   more. The subresource observer records the final host only when the
   approved page's main frame loaded the address and the final response is a
   2xx image. This lets a file page that shows the file in a frame and gives a
   direct file link on the approved site, such as a raw link, resolve with one
   site approval.

A cached inventory is not a download request. When the agent ends an intake
turn without calling `pack_download_icons`, main creates the workspace and
downloads nothing. The agent's reply explains why.

Pack setup does not have the download-file tools. When the setup agent's
`set-scope` call saves a complete icon scope (name, version, intended contents,
and source URL) and the setup turn has not discovered an icon inventory or
called `pack_download_icons`, main ends the setup turn itself and returns
`next: "Scope saved. The Pack stage continues with download tools."` in the
tool result. A setup turn that already discovered an inventory has the tools
to finish, so main lets it finish. Main then creates the icon workspace and
starts icon Pack Chat, which has `pack_fetch_source_file`,
`pack_list_archive_entries`, and `pack_import_source_icons`. The handoff does
not wait for the agent to return. When the loop guard stops a setup turn after
the scope is complete, main also continues to the Pack stage; if the setup
turn queued a download, main runs that download instead. In the Pack stage,
`pack_download_icons` downloads and builds directly. The host appends a
tool-availability line to each task's instructions that names the tools the
task text mentions but the task does not have.

### App-managed file downloads (Accepted)

This amendment applies across Demo Creator, not just to Packs. It changes
where the app retrieves file bytes and opens archives. It takes precedence
over host transfer, archive reader, and browser acquisition probe steps in
the earlier icon source contracts below. The Pack tools, source evidence,
and import rules stay in place.

1. **Authorize the job.** Electron main applies the feature's existing
   approval rules. The sandbox asks Main before contacting each new
   origin, including redirect destinations. Main checks the current owner,
   source, and permission before each new origin and rechecks permission
   before import. The worker applies the feature's address safety checks
   before sending a request. For Packs, verify a public address, pin the
   connection to it, and block protocol downgrades. Main applies the existing
   [redirect guidance](#tool-contracts) and per-site approval rules. A
   permitted origin can proceed without another prompt. A saved denial,
   rejected approval, unsafe destination, or stale binding stops the
   request before contact. **Allow all** changes the approval decision,
   not the sandbox or safety checks. Pause the transfer timer while
   waiting for author approval.
2. **Retrieve and extract in the sandbox.** Run file transfers in the
   dedicated MXC worker, not the browser, Main, or the offline workspace
   tools. Treat a probe that loads a linked file to learn its byte host as
   a file transfer. Keep normal page rendering and passive evidence from
   approved page loads separate. Open, index, and extract archives in
   the sandbox, including local ZIP imports. Keep the
   [Pack limits](#limits-and-scratch-lifecycle) and each other feature's
   existing size, time, integrity, and format checks. Enforce limits as
   data arrives or expands, before an output exceeds its budget.
3. **Validate and import.** Main assigns each job a private scratch
   directory outside the feature's store. The worker exposes bounded
   results from its designated output area. Main checks that the worker
   and its child processes can no longer modify that output before reading
   it. Reject paths outside the job output area, links, junctions,
   unexpected files, and size or type mismatches.
   Apply existing integrity and content checks before import, including
   SVG safety checks and raster validation for icons. Main never downloads
   the file or parses the source archive. Keep accepted content in the
   feature's existing store, not in sandbox scratch.
4. **Stop and clean up.** If isolation is unavailable, block the operation
   without a host fallback. If the job is denied, cancelled, fails, or
   becomes stale, stop the worker and leave committed content unchanged.
   Do not expose or reuse partial output. Invalidate affected handles.
   Remove output after import or when its bound request ends. Clean stale
   output on startup. If the process tree does not stop or cleanup fails,
   report cleanup pending. Do not import from or reuse output marked
   for cleanup. A cleanup failure after a valid import does not undo
   the committed result.

The shared boundary covers [Project reference images](./demo-authoring-pipeline.md)
and [Pack Exchange](./product-packs.md#pack-exchange-in-the-library-accepted).
It does not change voice download or voice archive extraction code in this
implementation. Ordinary page loading, metadata-only requests, browser
capture, and downloads in an external browser keep their current paths.

### Download-based icon sources

For the proposed replacement of Main's file transfer, archive reader, and
scratch ownership, see [App-managed file downloads](#app-managed-file-downloads-proposed).

An icon site can publish original icons in a downloadable file instead of
showing a grid or listing individual icons. Grid and linked-file discovery
do not fetch bundles. A prompt can tell the agent to recognize a bundle, but
it cannot give the agent a tool to open it.

Keep the rendered and linked-file paths unchanged. This proposal adds a
third path to [PACK-43](./product-packs.md#pack-43--standalone-icon-only-collections):
before reporting the [PACK-47](./product-packs.md#pack-47--scope-icon-discovery-to-the-library-grid)
blocker, check for downloads. When intake finds a download, continue the
same request in the icon workspace once the minimum scope is known. Carry
the shared tab and saved site decisions across the handoff. Register the
three tools below in active Icon Pack workspace Chat, not in Component Pack
Chat. Do not queue a `pack_download_icons` call for this path.

**Large-library goal (Proposed).** Build one Icon Pack from either official
distribution of Fluent UI System Icons. The measured repository ZIP was
158,691,335 bytes (151.3 MiB) with no declared download size. It contained
about 150,400 entries and 43,440 SVG files, including 21,903 in `assets/`
and 21,532 platform copies in `ios/`. The `@fluentui/svg-icons` npm archive
was 2.7 MiB with 21,850 entries, including
21,847 SVG files. The ZIP exceeds the previous download and entry limits,
and both sources exceed the previous 10,000-icon limit. A slow ZIP transfer
also hit the previous 120-second total download limit.

Update both the [icon source skill](../../resources/agent-runtime/skills/pack-icon-target/SKILL.md)
and the [Icon Pack Chat task](../../resources/agent-runtime/tasks/pack-icons-chat.md):
use the author's chosen supported source. When the author leaves the choice
open, the agent can use a linked npm package if the publisher distributes
the requested icons through that package. An official repository ZIP stays
valid; npm is not required. Fetch the archive through the approved source.
When a source ships the same icon set in several folders, select its one
canonical SVG folder. For Fluent, use `assets/**/SVG/*.svg` in the
repository ZIP or `icons/*.svg` in the `@fluentui/svg-icons` archive.
This excludes platform copies in folders such as `ios/` and `android/`.
For the full library, select every distinct SVG file in that folder.
Keep each size and style as a separate icon, for example,
`ic_fluent_home_24_regular.svg` and `ic_fluent_home_20_filled.svg`.
Tell the author what you chose and why. After importing the complete
requested selection, call `pack_build` once to save and preview the Pack.
If a source fails,
report the missing scope. Do not build a partial selection as the complete
request.

#### Tool contracts

The examples show JSON inputs and successful results. Reject unknown fields.
Main supplies the Pack, window, active request, browser share, source, and
workspace revision. The agent supplies only the values below.

**`pack_fetch_source_file`** downloads one file linked from the approved
page on `tabId`. Main matches `url` to a link in the page's main document.
`tabId`, `url`, and `format` are required strings. `format` is `zip`, `tgz`,
`svg`, `png`, `webp`, or `jpeg` (`.jpg` and `.jpeg`). Main checks the response
type and bytes against the chosen format. For ZIP, it
accepts `application/zip`, `application/x-zip-compressed`, or
`application/octet-stream`. It requires a ZIP signature for each of these
types. For `tgz`, accept a gzip-compressed tar archive (`.tgz`) served as
`application/gzip`, `application/x-gzip`, or `application/octet-stream`.
Check the gzip signature at download and validate the tar structure through
the archive reader. The package is an icon source, not executable input.
Do not run npm, install dependencies, or run package scripts. For icons,
use the existing image types and check that the bytes match. Run full image
validation at import.

```json
{"tabId":"tab-1","url":"https://example.com/icons.zip","format":"zip"}
```

```json
{"ok":true,"fileId":"file-1","name":"icons.zip","format":"zip","sizeBytes":8800}
```

Main reuses the permitted-origin and redirect checks behind
`fetchPermittedIconBytes`: check each hop before making the request, connect
only to a verified public address, block protocol downgrades, and send no
browser cookies or credentials. Existing byte-host grants count only for
the approved source that earned them. A link, archive request, or redirect
does not record a byte host under [option A](../architecture/decisions/0028-linked-file-icon-sources-and-byte-host-recording.md#decision).

When the approved page links directly to a separate publishing site, the
agent can set the optional Boolean `requestLinkedSiteApproval` to `true`.
It defaults to `false`. If the site has no saved decision and no byte-host
grant for this source, Main shows the existing **Allow for this Pack** card.
After approval, Main uses the linked site as the byte source for that
exact link without opening the file in the Browser. Keep the referring
page binding and both site decisions current. A saved denial stops the
fetch. A direct link to `registry.npmjs.org` uses the same origin approval
rules as any other publishing site.

**Redirect guidance (Proposed).** The `pack-icon-target` skill and the
`pack_fetch_source_file` tool description tell the agent to pass the
original download URL linked on the approved page, not an unlinked
redirect destination. For a ZIP link on the same site as the page, leave
`requestLinkedSiteApproval` unset. Report the denied site on `SITE_DENIED`
instead of retrying the download.

Main handles redirect approval independently of that flag. With
**Allow all** off, Main pauses at an undecided public origin before
contacting it. Main shows the Pack-scoped approval card for that exact
origin and resumes the same download when the author grants access.
**Tool permissions → Allow all** uses the existing automatic site-access
rules. Autopilot alone does not grant access to a new site. The no-data timer
does not run while Main waits for approval. With
**Allow all** off, a saved denial returns `SITE_DENIED` without a new card.
Unsafe schemes, private or loopback hosts, protocol downgrades, and chains
over five redirects return `REDIRECT_BLOCKED`.
Do not show a second permission card for an already approved site or a
permitted byte host. Discovery, Browser actions, and Pack handoff do not
start a Pack scratch download. Only this explicit tool call starts one.

**`pack_list_archive_entries`** opens a ZIP or `.tgz` and lists entries. Main checks
the entire archive index before returning any entries. Later calls use
the cached index. The required string `fileId` identifies the downloaded
file. To open an embedded ZIP explicitly, set `fileId` to its parent
`archiveId` and pass the embedded member's `entryId`.
Check the embedded file's streamed size and checksum before indexing it.
For ZIP, do not expand other members during listing. For `.tgz`, stream
through the tar in bounded chunks and keep the validated index, not a copy
of the expanded archive. Discard file payloads during indexing. Validate
all paths, including paths supplied by tar metadata, before returning the
first page. Directory entries are metadata; only regular files supply icon
bytes. Skip symbolic links and hard links during indexing, and never list, read,
follow, or extract them. Reject devices, sparse files, and other
special entries. Do not open nested archives inside a `.tgz`. Use the
optional string `pathPrefix` to match whole directory segments. Omit the optional
string `cursor` for the first page. Pass `nextCursor` for the next page
with the same inputs; `null` marks the last page. Main orders entries
by validated path. `entryCount` counts the whole archive; `matches`
counts entries that match the prefix. Both readers use the same entry
contract.

```json
{"fileId":"file-1"}
```

```json
{
  "ok":true,
  "archiveId":"archive-1",
  "entryCount":3,
  "matches":3,
  "entries":[
    {"entryId":"entry-1","path":"compute/","sizeBytes":0,"type":"directory"},
    {"entryId":"entry-2","path":"compute/virtual_machine.svg","sizeBytes":1940,"type":"svg"},
    {"entryId":"entry-3","path":"compute/virtual_machine.png","sizeBytes":4108,"type":"png"}
  ],
  "nextCursor":null
}
```

Entry `type` is `directory`, `zip`, `svg`, `png`, `webp`, `jpeg`, or `other`.
The listing type comes from the file name; it is not a safety result.
Main rejects the archive for unsafe paths, duplicate paths, links, special
files, encrypted entries, unsupported compression, or exceeded limits.
Regular non-icon files can appear as `other`; they cannot be imported.

**`pack_import_source_icons`** uses a `plan` call to resolve the selection
without changing the draft. Set `sourceId` to the returned `archiveId` for
an archive or `fileId` for a standalone icon. For an archive,
provide one `selection` object. In exact mode, pass `entryIds` (up to 256
unique IDs) or `entryPaths` (up to 256 unique archive paths) and optional
`preferVariantFolders`. In rule mode, pass optional `includePrefixes`,
`excludePrefixes`, `includeGlobs`, `excludeGlobs`, `preferFormats`, and
`preferVariantFolders` arrays. When provided, `preferFormats` must contain
at least one supported icon format (defaulting to `["svg","png","webp","jpeg"]`
when omitted). Prefixes match whole path segments; globs match relative
archive paths (`**`, `*`, `?`). An empty include list means the whole
archive; an empty exclude list excludes nothing. Exclusion takes
precedence. `preferVariantFolders` matches whole folder names; an empty
list keeps all folders in category paths. For a standalone icon, omit
`selection`. Tool responses include `downloadedFiles` or `openArchives`
handle lists so multi-archive sessions can reference each source handle.

```json
{
  "action":"plan",
  "sourceId":"archive-1",
  "selection":{
    "includePrefixes":[],
    "excludePrefixes":[],
    "preferFormats":["svg","png"],
    "preferVariantFolders":[]
  }
}
```

```json
{"ok":true,"planId":"plan-1","selectedCount":1,"omittedVariants":1,"categories":[{"name":"Compute","count":1}]}
```

Apply the folder include filter before grouping files. For Fluent, pass
the canonical SVG pattern above in `selection.includeGlobs` on the `plan`
call. If the archive listing shows a wrapper directory, prepend it to the
pattern so it matches the archive paths.

For each category, group identical file stems across formats and named
variant folders. Compare stems and paths after case folding and Unicode
normalization. Use the format order first, then the variant folder order;
unlisted formats are out of scope and unlisted folders rank after named
variants. If the choices still tie, return `SELECTION_AMBIGUOUS`; the
agent must refine the rules or select exact entries. Exact selection must
also contain one file per icon key. Do not infer that two different stems
are variants. Keep size and style suffixes in the stems used for grouping.
Derive names and categories from file names and folder paths
using the linked-file naming rules. Omit named variant folders. For example,
`compute/virtual_machine.svg` becomes **Virtual machine** in **Compute**.

```json
{"action":"commit","planId":"plan-1"}
```

```json
{"ok":true,"addedCount":1,"inventoryCount":1}
```

Main binds the plan to the exact selected entries, source bytes, live share,
and draft revision. On commit, read only selected ZIP members. For `.tgz`,
stream one pass through the bound archive and discard unselected payloads.
Stage only selected icon bytes. Reject a size or checksum mismatch. Run the
existing XML allowlist and safe render for SVG, and the existing format,
dimensions, and decode checks for rasters.
The XML allowlist accepts a `<style>` element only when it holds plain class
rules, such as `.st1 { fill: #4285f4; }`, whose values pass the same checks as
a `style` attribute. It moves each rule to the `style` attribute of the
elements with that class, before their own inline declarations, and drops the
`<style>` element. The rendered icon is the same. An at-rule, such as
`@import` or `@font-face`, any other selector, a CSS escape, `!important`, or a
`url()` that is not a same-document fragment rejects the SVG.
Use the existing workspace import, original-byte hashes, and source
receipts. Use the actual download link's selector in the browser receipt,
not an archive path. Record the sanitized referring page URL and final
download URL. Keep the plan's archive paths and hashes in scratch.
Apply the same limits to the resulting collection. Omit SVGs with active
or external content and retain the named failures for the
[Pack check report](./product-packs.md#unsafe-svg-and-retry). Publish the
remaining selection as one draft update when at least one selected icon
passes, all other checks pass, and the binding is still current. Refresh
the active request's draft binding after a successful commit so the agent
can import from another source and then build. An all-rejected selection
or another validation failure leaves the previous draft and ready Pack
unchanged. A successful import does not build or accept the Pack.

#### Limits and scratch lifecycle

| Resource | Limit and enforcement |
| --- | --- |
| Network | 5 redirects. Stop with `TIMEOUT` after 10 seconds without a response or additional body data while the request is active. Reset the timer when body data arrives. Downloads have no total elapsed-time limit. **Stop** still cancels the transfer. Require an identity-encoded HTTP response. Check the declared length before writing and count actual bytes as they arrive, even without `Content-Length`. |
| Download and scratch storage | 512 MiB per ZIP or `.tgz` and 32 MiB per standalone icon. MiB means 1,048,576 bytes. Wait up to 120 seconds for the first response, then require data every 10 seconds while the transfer is active. Cap scratch at 1 GiB per Pack and 2 GiB across all Packs, including incomplete writes and staged icons, with up to 4 top-level downloads and 1 active fetch, archive operation, or import per Pack (concurrent calls serialize in a 60-second queue before returning `BUSY`). Charge staged bytes before writing. Reject over-budget operations rather than evicting a file during use. |
| Archive entry count | At most 200,000 entries across the top-level archive and its opened descendants. Count every entry before filtering, including directories, non-icon files, and tar metadata records. An entry limit failure returns `ARCHIVE_LIMIT`, not a partial index. |
| Archive expansion | Keep 1 GiB expanded bytes across a top-level archive and its opened descendants, and 32 MiB expanded bytes per entry. Check declared sizes and actual output. For ZIP, keep the 200:1 expanded-to-compressed limit per entry and per archive; a nonempty entry with zero compressed bytes fails. For `.tgz`, enforce 200:1 for the whole gzip stream, because tar members have no separate compressed sizes. Count all output, including tar headers, padding, and skipped files. Enforce these bounds during each streaming pass. Do not reset the tree budget for each embedded ZIP. |
| Nesting and paths | 2 archive levels for ZIP: a downloaded ZIP and its embedded ZIP files. Refuse to open any deeper ZIP. Allow at most 16 directory levels and 240 characters per relative path. Reject absolute, drive, or network paths; `.` or `..` segments; backslashes; Windows device names and invalid characters; trailing dots or spaces; and paths that collide after case folding and Unicode normalization. Skip symbolic links and hard links during indexing, and reject them if targeted for extraction. Reject file-directory conflicts, devices, and other special entries. |
| Tool input and output | Return at most 64 entries per list page and 16 categories per plan summary, with the highest counts first. Allow at most 256 exact entry IDs or paths, or 32 entries per prefix, glob, or variant-folder list. A rule-based plan can select up to the collection limit without sending one ID per icon. |
| Inventory | Use the proposed [Icon Pack capacity](./product-pack-format.md#icon-pack-capacity-proposed). Count icons and bytes already in the draft. |

The 256 MiB download and 200,000-entry limits leave room above the measured
ZIP size and entry count. At 233.4 MiB expanded, the full repository ZIP
fits the existing 256 MiB expansion limit. Stream expanded data without
keeping it all in memory or writing it all to disk. The expansion limits
stop decompression bombs; the scratch limits bound local disk use.

Main keeps scratch under the app's private local data directory
(`userData\pack-download-scratch`), with one randomly named directory per
open Pack. Only Main uses the scratch paths. Archive paths remain data: no
entry name becomes a disk destination. Scratch is outside the Pack store,
Browser downloads, and the Microsoft eXecution Containers (MXC) workspace.
The agent and workspace programs get no scratch paths, raw bytes, arbitrary
file reads, or network access. Main returns bounded names, paths, counts,
and opaque IDs as data, not as instructions. Keep URL credentials, query
strings, and fragments out of saved provenance and progress messages.

Main scopes scratch IDs to the open Pack, request, and source binding.
Cancel affected operations on **Stop**, source navigation, share loss, site
revocation, or Pack close or deletion. Discard partial output and invalidate
affected IDs. Remove the request's scratch files when the request ends.
Closing or deleting the Pack removes its scratch directory.
At app start, clear leftover scratch before enabling these tools. If deletion
fails, disable reuse of the affected scratch, report cleanup pending, and
retry. Clean only the app-owned directory. Do not follow links or junctions.
Reopening a Pack restores its committed icons and site decisions, not its
downloads or plans.

#### Progress and recovery

Show one live progress line in the Pack Canvas and Chat tool status. Keep
**Stop** available. Do not emit one Chat message per file or entry.

| Stage | Plain text |
| --- | --- |
| Fetch, size known | Downloading icons.zip: 6 of 12 MiB. |
| Fetch, size unknown | Downloading icons.zip: 6 MiB received. |
| List | Checking the archive: 640 entries checked. |
| Import | Checking icon 32 of 120. |
| Import result | Added 120 icons. |
| Cleanup retry | Download cleanup is pending. The files will not be reused. |

In Chat, explain the selected variants once (for example, “I chose SVG
where it was available and used PNG for the rest. SVG stays sharp at any
size.”). After build, report the saved Pack and its icon count. If the
request stops or fails, report the reason and a reachable next action
instead of promising a complete Pack.

Return failures as `{"ok":false,"error":{"code":"DOWNLOAD_TOO_LARGE",
"message":"The download exceeds the 256 MiB limit.","limitBytes":268435456}}`.
Include the safe host or entry path when it helps identify the failure.
Use optional strings `host` and `entryPath` for those details. Include
the number `limitBytes` for byte limits and `limit` for count, ratio,
or depth limits. For ambiguous selections, return up to 16 paths in
`conflictingPaths`. Do not return raw URLs, response bodies, system
paths, or stack traces.

| Code | Message or meaning | Agent next step |
| --- | --- | --- |
| `SOURCE_NOT_APPROVED`, `SITE_DENIED` | This site is not allowed for this Pack. | For a direct publishing link, use the Pack site decision. After denial, use another approved source or save the draft. |
| `REDIRECT_BLOCKED`, `LINK_NOT_FOUND` | The redirect violates a network, scheme, downgrade, or depth rule, or the link is no longer on the shared page. | Find another published link. |
| `DOWNLOAD_FAILED`, `TIMEOUT` | The file could not be downloaded, or the download received no data for 10 seconds. | Retry the same link once if it is still current. |
| `DOWNLOAD_TOO_LARGE`, `SCRATCH_LIMIT`, `FILE_TYPE_UNSUPPORTED` | The file exceeds a limit or is not a supported download. | Try a smaller supported download. If scratch is full, report it and resume in a new request. |
| `ARCHIVE_INVALID`, `ARCHIVE_UNSAFE_PATH`, `ARCHIVE_DUPLICATE_PATH`, `ARCHIVE_ENCRYPTED`, `ARCHIVE_LIMIT`, `ARCHIVE_DEPTH_LIMIT` | The archive is invalid, contains an unsafe or encrypted entry, or exceeds an archive limit. | Use another published archive or a direct icon source. Do not bypass the archive check. |
| `SELECTION_EMPTY`, `SELECTION_AMBIGUOUS`, `ICON_INVALID`, `COLLECTION_LIMIT` | No files match, variant choices tie, an icon failed its checks, or the collection would exceed its limits. | Refine the selection or find a valid variant. Ask to narrow the requested scope if it cannot be completed. |
| `INVALID_INPUT`, `STALE_HANDLE`, `BUSY`, `CANCELLED`, `CLEANUP_PENDING` | The arguments are invalid, the binding changed, another operation is active, the request stopped, or scratch cleanup is pending. | Correct the request, get fresh handles, or wait for the active operation to finish. After Stop, wait for the author. Do not reuse scratch marked for cleanup. |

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

### Shared Tool permissions → Allow all boundary (Proposed)

Electron main owns reading, validating, and persisting the single **Tool
permissions → Allow all** boolean preference in existing host-owned preference
storage (`userData`) and checking it across both `PermissionService` and the
Pack browser and download-source gates (`BrowserAgentControl`,
`PackBrowserOwnerAdapter`, and `pack-download-sources`). Keep this preference
separate from stored individual grants and per-Pack site records so turning
**Allow all** off restores prior records unchanged. Renderer IPC accepts only
trusted-window requests from the in-chat **Tool permissions** control or local
slash command to read or set the boolean preference (never from an Allow-all
toggle on the application Settings page) and never decides tool authorization
in the renderer or agent. See
[PERM-11](./scoped-permissions.md#perm-11--shared-tool-permissions-allow-all-proposed)
for the cross-capability rules.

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
- If an existing **Tool permissions → Allow all** preference cannot be read or
  fails validation, fall back to **off** (default per-Pack and scoped-grant
  approvals) and display the storage error in chat. A missing preference
  defaults to **off** without error. If enabling fails to save, keep the
  setting **off**; if disabling fails to save, turn it **off** in memory for
  the current session and display the save error in chat.

## Acceptance and validation

Use synthetic files, controlled endpoints, and a disposable Pack store for
boundary checks. Fixture tests cover dispatch and failure handling. Packaged
Windows tests cover OS enforcement.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Pack source transfer and archive handling run only in the sandbox. | Fixture coverage in `test/pack-download-sources.test.ts` exercises the sandbox download boundary and sandbox output rejection for wrong type, size, and integrity. MXC policy and packaged Windows evidence remain outside this fixture check. | Partially verified; Pack fixture tests pass 18/18. Reference images, Pack Exchange, browser-linked icons, and local Pack archives remain Planned. |
| Main approves each new Pack download origin before the worker connects. | `test/pack-download-sources.test.ts` keeps the existing exact-origin redirect prompts, denial behavior, and no-contact-before-approval assertions. | Partially verified; fixture tests pass 18/18. The packaged Windows MXC channel remains Planned. |
| Main rejects invalid Pack sandbox output. | `test/pack-download-sources.test.ts` supplies wrong file content, size, and hash and verifies rejection before the Pack store changes. Archive path traversal and unsafe SVG fixtures remain covered by the same suite. | Partially verified; fixture tests pass 18/18. Cross-feature and cleanup-restart checks remain Planned. |
| An authorized Pack run browses while Browser is hidden. | In the packaged Windows app, start a Pack run from Chief Director and stay in **Decision inbox**. Verify that `browser_open_tab` and a subsequent page action succeed without a view change. Use **Open browser** from **Active work**, hide the pane during another action, and reopen it. Verify the same run, session, page, and history, with no reload, repeated action, or lost share. | Planned |
| Active work shows current, safe browser activity. | Navigate between approved fixture pages. Verify the owning row updates and the old thumbnail clears. Supply an eligible snapshot, then repeat with capture unavailable; verify the row still reports browsing without an image. Reject stale, foreign-owner, unapproved and signed-in image updates and a stale **Open browser** action. | Planned |
| Background browsing preserves access and author controls. | While Browser is hidden, deny a new site and test blocked URLs, redirects, frames, downloads, and credential fields. Verify no protected action or data is returned. Test a signed-in author target with **Allow all** both off and on; verify no background action and no automatic view switch. Verify **Take over** requires a visible pane and drains agent input before manual input starts. Use **Stop** from **Active work** while hidden and verify that no further browser action is admitted. | Planned |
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
| Native browser open applies redirect rules before exposing the agent target. | Use controlled origins for same-registrable-domain redirects to another host, shared hosting suffixes, protocol downgrades, and public-to-loopback or private redirects. Expect approved same-site navigation to continue and unsafe redirects to stop. Require an explicit decision before saving a cross-site destination as approved. | Planned |
| Capture reads only approved frames and exact byte hosts. | Read a frame on an approved domain and a frame on a host the approved top page loaded a file from. Reject an unapproved sibling of the byte host, a host used only by an embedded frame, and an otherwise readable frame beneath a blocked ancestor. Verify that a byte-host grant cannot open a new site. | Planned |
| PACK-46 rejects screenshots of unapproved settled pages. | In a controlled browser, start from an approved page and settle on an unapproved destination. Call `browser_screenshot`. Expect a tool error and no image in the model request. | Planned |
| Asset grants authorize byte fetches for the referring source. | Fetch a page-referenced CDN asset through named and inventory acquisition. Reject the grant for a different source, for opening the CDN host as a website, and for redirects to blocked network destinations. | Planned |
| Discovery and acquisition wait for the intended grid. | In `test/browser-agent-control.test.ts`, switch a controlled page across delayed categories and same-URL pages with equal tile counts, immediate control activation, and a grid that updates in stages after 100 ms. Include an already active category and a new grid with identical icons. Compare exact discovered and acquired identities. Assert bounded retry without skipping a page, partial coverage on a stuck grid, and cancellation or origin change before extraction. | Planned |
| Discovery persists tile identity and coverage across handoff and restart. | Use a complete root grid and a fallback paged grid. Include 1,466 stable tile IDs with shared SVG payloads and a count suffix on a category. Compare tile counts, payload counts, normalized labels, and coverage gaps before and after reopening. Resume with fresh live bindings and the saved site decision. | Planned |
| `pack_download_icons` uses the site decision and builds automatically. | Download from an approved site and from an undecided site after inline approval. Both paths build, save, and preview the Pack. Deny an undecided site and repeat with a saved denial; both stop immediately. Reject a replay or changed inventory. | Planned |
| Linked-file discovery keeps one variant per icon and names icons from paths. | Use a controlled listing with nested folders, two variant folders that repeat file names, SVG and PNG copies, and folder glyphs. Compare names, categories, kept files, repeated names, and unopened excluded folders. | Planned; fixture test in `test/browser-agent-control.test.ts` |
| Linked-file download learns the byte pattern and falls back per file. | Use a controlled listing whose file pages load the bytes from a second host through a redirect. Verify that only the first file and a file with a different location open their file pages, that other files go straight to the derived address, and that a byte host no approved page loaded is rejected. Verify that a file page that shows the file only in a cross-origin frame resolves through its same-origin file link, and that a byte host that only the frame loaded is rejected. | Planned; fixture tests in `test/browser-agent-control.test.ts` |
| The agent builds a Pack from official downloads without a site recipe. | In the Windows app, enter “Create an icon pack for the official Google Cloud Platform icons”. Start at the [official Google Cloud icon library](https://cloud.google.com/icons). Inspect the current core product and category bundles, choose one variant per icon in the requested scope, and explain the choice. Count no more than one approval per site, including the separate direct publishing site if needed. Build and reopen the saved Pack offline. A blocked download does not pass this live test. | Planned |
| A nested ZIP preserves categories and one variant per icon. | Use an outer ZIP with one embedded ZIP. In nested category folders, include the same icon as SVG and PNG, plus a PNG-only icon. List in pages, open the embedded ZIP explicitly, plan with SVG first, and verify the exact imported names, categories, counts, and hashes. Check a standalone PNG through the same tools. Reject a third archive level. | Planned; fixture test in `test/pack-download-sources.test.ts` |
| The skill and tool description guide the agent through ZIP redirects. | Check both for the original page link, an unset `requestLinkedSiteApproval` for a same-site ZIP link, Main's approval card and resume behavior, and reporting the denied site on `SITE_DENIED`. Neither directs the agent to fetch an unlinked redirect destination. | Planned |
| The two-icon Fluent fixture resumes after redirect approval and saves a Pack. | With **Allow all** off, use the two-SVG fixture in `test/pack-download-sources.test.ts`. Call `pack_fetch_source_file` with `https://github.com/microsoft/fluentui-system-icons/archive/refs/heads/main.zip` and omit `requestLinkedSiteApproval`. The fixture returns HTTP `302` to `https://codeload.github.com/microsoft/fluentui-system-icons/zip/refs/heads/main`. Expect one Pack-scoped card for `https://codeload.github.com` and no request to that origin before approval. Grant access and verify that the same call returns a ZIP handle. Follow the [download flow](#download-based-icon-sources): list the archive and verify exactly two entries, `SVG/home.svg` and `SVG/settings.svg`. Select both. Expect a plan for two icons and a commit that adds two icons to the empty draft. Run `pack_build` once. Verify that the saved Pack contains exactly `Home` and `Settings`. With a saved denial, expect `SITE_DENIED`, no new card, no request to the redirect destination, and no completed file. | Planned |
| A live run saves the complete requested Fluent icon selection. | In the Windows app, request the full [Fluent System Icons collection](https://github.com/microsoft/fluentui-system-icons) in a new Pack with **Allow all** off. Follow the [download flow](#download-based-icon-sources) and its redirect guidance against the live source. List the archive through the last page and record the expected entries and count for the canonical SVG selection, with all sizes and styles. Verify that the plan's selected count and the commit's added count both match the expected count. Run `pack_build` once after the complete import. Reopen the saved Pack and verify that its icon names, categories, and count match the complete selection. Use the proposed [download and archive limits](#limits-and-scratch-lifecycle) and [Icon Pack capacity](./product-pack-format.md#icon-pack-capacity-proposed). Record any limit error or partial import as a test failure. | Planned |
| Archive limits reject excess expansion and unsafe entries. | Use small controlled fixtures for excessive declared count, total size, compression ratio, and output that exceeds a declared size. Test a traversal entry, absolute path, case-folded duplicate path, and encrypted entry for rejection, and verify that symbolic links are skipped during indexing and rejected if targeted for extraction. Expect the matching error and no listing from a rejected archive index or draft update from a failed import. | Planned; fixture tests in `test/pack-download-sources.test.ts` |
| Either Fluent distribution produces one complete Icon Pack. | Use fixed snapshots of the official repository ZIP and `@fluentui/svg-icons` archive. Serve the ZIP without `Content-Length`. Verify each whole-entry count. Call `pack_import_source_icons` with `action: "plan"` and the canonical `includeGlobs` pattern for that archive. Verify that `selectedCount` matches the expected canonical file count, about 21,800 and below 32,000. Commit the plan, then build and reopen one Pack. Compare the saved icon identities with the expected selection. Verify that different sizes and both Regular and Filled stay separate, platform copies are absent, and the report names any safety exclusions. | Planned |
| The entry cap counts all entries before filtering. | For each format, index a safe fixture at the cap, then add one non-icon member and repeat with a filter that selects few icons. Expect `ARCHIVE_LIMIT` and no partial index. Repeat with a nested ZIP that crosses the shared cap. | Planned |
| Tar indexing and import enforce archive safety bounds. | Verify paged indexing and exact selected SVG bytes from a valid `.tgz`. Use fixtures for traversal in a tar header and a metadata path override, links, a device, bad gzip or tar integrity, oversized members, excessive expanded output from skipped members, excessive gzip expansion ratio, and scratch exhaustion. On failure, verify no draft change or reusable partial result. | Planned |
| A steady download has no total timeout, while a stalled download stops. | Use a controlled clock. Transfer data at intervals under 10 seconds for more than 120 seconds; verify the completed file. Stall before response or between chunks for 10 seconds; expect `TIMEOUT` and no completed file. Wait longer than 10 seconds on an approval card; approve and verify the same request continues. Select **Stop** during another active download and verify cleanup. | Planned |
| npm is an optional source under the existing approval rules. | Check that the skill and task preserve the author's choice of ZIP or official npm archive. With **Allow all** off, use a direct registry link from an approved page. Verify no request reaches `registry.npmjs.org` before approval, approval resumes the fetch, and denial prevents it. | Planned |
| Oversized, unsupported, and unapproved downloads stop before import. | Use controlled endpoints for a declared oversized file, a stream that crosses the cap without a declared length, and HTML served as a ZIP. Test a direct link to an unapproved host without the approval flag, its saved denial, a permitted source-bound byte host, and redirects to an undecided public origin, a private host, and a downgraded protocol. Approve and deny the public origin, and repeat with Allow all enabled. Assert one Pack-scoped prompt per undecided public origin when Allow all is off, no prompt for unsafe schemes, private host names or addresses, and downgrades, no request to a blocked address, no new byte-host grant, and no complete scratch file on failure. Verify that owner changes or cancellation prevent the redirected request. | Planned; fixture tests in `test/pack-download-sources.test.ts` |
| Scratch and draft changes respect the Pack boundary. | Pass IDs to another Pack, stop a fetch and an import, revoke the site after planning, and change the draft before commit. Keep the previous draft and ready Pack. Verify that close, delete, and restart clear scratch, and failed cleanup prevents reuse. End discovery without a fetch call and verify that the app makes no Pack download. | Planned; fixture tests in `test/pack-download-sources.test.ts` |
| Archive members pass the normal icon checks. | Select a valid icon with an SVG that contains a script. Expect one imported icon, the valid one. Check the Pack report for the rejected icon's name and reason. Repeat with a raster with mismatched bytes instead of the unsafe SVG; expect `ICON_INVALID` and no partial batch update. | Planned |
| Differently named icons with the same bytes stay separate. | Discover a grid with two names that share a source ID and SVG bytes, plus one repeated tile. Expect two icons after discovery and download. | Planned; fixture test in `test/browser-agent-control.test.ts` |
| A cached inventory alone does not start a download. | End an intake turn with a cached inventory and no `pack_download_icons` call. Expect a workspace with no downloaded icons and the agent's reply in chat. | Planned; fixture test in `test/pack-creator-workspace.test.ts` |
| Component capture links local evidence to the intended component. | Call `pack_capture_evidence` against a controlled shared page. Compare the IDs and receipt with the surface and profile. Build and preview locally. At a tenant sign-in prompt, stop without signing in. | Planned |
| Tool guidance matches the current mode. | Exercise setup, icon acquisition, live component capture and build, and component preview with browsing disabled. Compare tool availability, scope decisions, and capture IDs with the current mode. | Planned |
| Pack Chat stays active without progress and stops browser work on cancellation. | Advance a controlled clock past 120 seconds with a pending site card and with active browser work. Both requests stay active. Exercise **Stop**, task or session replacement, and window close. Browser work stops, the request's pending card becomes stale, and the active browser status clears. | Planned |
| The Browser glow shows that the Browser is shared with and controllable by the Pack agent. | Open the Browser without sharing and verify there is no glow. Share it and verify a subtle glow appears when the agent can control it. Verify there is no glow if the Browser is shared but the agent cannot control it. Verify the glow disappears when sharing ends and when the Browser closes while shared. | Planned |
| The Pack Chat indicator reports workspace isolation, not build or preview. | Exercise idle, active, unavailable, and task-switch states. Run build and preview alone and verify they do not activate the Pack workspace indicator. Check its accessible text. | Planned |
| Pack browser access follows shared Tool permissions → Allow all while keeping default off and preserving exclusions. | Verify Pack browser and download behavior against [PERM-11](./scoped-permissions.md#perm-11--shared-tool-permissions-allow-all-proposed): default off prompts per Pack with **Allow for this Pack** and **Do not allow**; opt-in via the in-chat **Tool permissions** menu or slash command persists across Pack sessions and restart, overrides prior per-Pack denials while on without deleting them, preserves URL/redirect/frame/download/credential-field checks, offline MXC containment, **Take over**/**Stop**, rights, publishing, and Mode boundaries; disabling takes effect immediately and restores saved per-Pack records; corrupt or unwritable storage fails closed in chat. | Planned |
| Previously saved site denials report accurately and offer an actionable re-allow path. | Persist a per-Pack **Do not allow** decision, then run a later request while **Tool permissions → Allow all** is off. Verify no new prompt opens automatically, the error states that the site was previously denied for this Pack (not a fresh refusal), and an explicit re-allow path (inline re-approval when requested or enabling **Tool permissions → Allow all** in chat) restores access. Cancel, abort, close, and fail an undecided prompt and verify no denial is saved. | Planned |

## Rollout and compatibility

Keep existing Pack formats. Open older drafts with their saved inventory
and work. Treat request-scoped origin grants as historical; use the inline
site card when an older draft has no saved site decision. Existing
preference profiles without the **Tool permissions → Allow all** flag default
to **off**. Existing per-Pack site records remain intact when the author
turns **Tool permissions → Allow all** on or off. On Windows hosts without a
supported MXC tier, leave approved browser and canvas operations available
and report the workspace tool as unavailable.

## Open questions and decisions

| Question | Owner and next check |
| --- | --- |
| Which Windows versions and configurations provide the required MXC tier? | Windows integration: run the packaged app's policy probe and boundary tests on target Windows versions. Unsupported configurations fail closed. |
| Does per-call startup meet Pack authoring latency needs? | Pack engineering: measure startup and total time for icon and template tasks in the packaged Windows app. Use a fresh process per call. Revisit a long-lived per-task sandbox worker if measurements justify the added lifetime and cleanup complexity. |
| Which tools need read-only access? | Pack engineering: run the workflows with the packaged Node.js runtime and required image tools. Record the smallest binary and dependency set that passes both workflows. |
| What output limits fit valid icon collections and templates? | Pack engineering: measure representative packages and set byte, file-count, and expansion limits before release. Apply them at extraction and validation. |
