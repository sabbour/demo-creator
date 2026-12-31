# Specification: Set up and verify connections with a wizard

**Status:** Proposed.

**Status of the Copilot setup prerequisite:** Accepted on 2026-11-16 under
[CHAT-73](./chat-and-agent-ui.md#product-wide-interaction-contract--accepted).
SET-36 records the scoped decision. The wider connection architecture
remains Proposed; implementation and acceptance remain Planned.

This specification is for contributors who build Demo Creator's setup and
connections wizard. The wizard makes sure the app can reach GitHub and GitHub
Copilot, Microsoft 365, Azure, and Microsoft Foundry, with the least privilege
each feature needs, before any feature depends on them. Nothing in this
document establishes a completed wizard. Existing local video-tool settings
are described separately below; the automatic prerequisite flow remains
Proposed. The identity approach is recorded in
[ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).

## Problem and goals

Demo Creator depends on four services that each need a separate sign-in and
separate permissions:

| Connection | Used for |
| --- | --- |
| GitHub and GitHub Copilot | Copilot models for LLM generation; GitHub for storing project repositories and packs. |
| Microsoft 365 | Microsoft Graph access to OneDrive and SharePoint for films, sidecars, and reference libraries. |
| Azure | Creating or using the Azure Static Web Apps resource that hosts the site, and deploying to it. |
| Microsoft Foundry | Azure AI Speech for TTS and proposed video speech-to-text, Microsoft-Decision-1 for decisions, and an optional LLM deployment. |

Earlier hand-built work found these problems late: a delivery sign-in expired
in the middle of an upload, and an app registration could read a library but
was denied permission to create a sharing link. Each was discovered only when
the step that needed it ran.

Goals:

1. The author can see, in one place, whether each connection is ready and why
   not.
2. A feature that needs a connection that isn't ready is disabled with a
   reason, instead of failing halfway.
3. Each connection requests only the permissions its features need, and uses
   keyless Microsoft Entra ID authentication where possible.
4. The wizard never creates a resource or spends money without the author's
   explicit approval.
5. No secret is ever written to a workspace file, a project file, or a log.

## Non-goals

- The wizard doesn't manage the [live capture browser](./live-capture-browser.md)
  profile. That profile has its own sign-in and never shares tokens with the
  wizard's connections.
- The wizard doesn't grant roles or change permissions. When a permission is
  missing, it names the role or scope that's needed and who can grant it.
- The wizard doesn't delete Azure or Foundry resources.
- FFmpeg setup does not install, update, download or bundle executable tools.

## Intended behavior and requirements

Requirement IDs use the prefix `SET`.

### Copilot setup prerequisite — Accepted

- **SET-36:** Apply CHAT-69 through CHAT-73 to setup. The wizard is a
  progressive Chat/A2UI workflow with a two-way-bound setup Canvas, not a
  static form. Starting or advancing it requires current host-confirmed
  Copilot readiness. While disconnected, preserve setup drafts and show
  **Connect Copilot to continue setup.** Host-authored A2UI or an available
  Foundry deployment does not satisfy this prerequisite.

  Keep Copilot connection guidance and existing host readiness/retry actions
  reachable before setup. Provider sign-in and OS permission prompts retain
  their current boundaries; credentials stay outside Chat/Canvas and model
  context. The broader provider choices in SET-5 remain Proposed.

  Existing local editing, saving, recovery, and deterministic local checks
  remain available under their current contracts, including authorized local
  tool discovery and verification. A successful local check neither advances
  blocked setup nor authorizes a model request or resource change. Preserve
  SET-31 through SET-35's explicit-action and executable-identity guards.

  Reconnection requires deliberate setup continuation after readiness and
  task/approval revalidation. It never retries a model request, billable
  operation, or uncertain creation automatically.

### Wizard behavior

- **SET-1:** The wizard runs on first start. The author can run it again at any
  time from **Settings**. SET-36 gates its progress; Copilot connection and
  readiness actions remain reachable while setup is blocked.
- **SET-2:** The wizard shows each connection with one of these statuses:

  | Status | Meaning |
  | --- | --- |
  | Connected | Signed in, required permissions confirmed, and required resources found. |
  | Needs sign-in | No sign-in, or the sign-in expired. |
  | Missing permission | Signed in, but the identity lacks a permission that a feature needs. |
  | Missing resource | Signed in with permissions, but a required resource, such as a Static Web Apps resource or a model deployment, doesn't exist or isn't selected. |
  | Error | The check couldn't complete, for example because of a network failure. |

- **SET-3:** Each connection has a **Test** control that runs the connection's
  checks again and updates its status, with the failed check and the reason.
- **SET-4:** The app disables each feature whose required connection isn't
  Connected and shows the reason and a link to the connection in the wizard:

  | Feature | Required connection |
  | --- | --- |
  | Story drafting, component generation, and explanations | GitHub Copilot models, or a Microsoft Foundry LLM deployment |
  | Closed-ended decisions | Microsoft Foundry with Microsoft-Decision-1 |
  | TTS synthesis | [Narration in Settings](#narration-in-settings) for local export; Microsoft Foundry with Azure AI Speech for production casts |
  | Video speech transcription (Proposed) | An existing, verified Azure AI Speech resource and the author's per-analysis audio consent |
  | Site publish | Azure with a Static Web Apps resource |
  | Delivery to OneDrive or SharePoint | Microsoft 365 with a destination folder |
  | Storing projects and packs on GitHub | GitHub |
  | Cost analysis data | Azure with Cost Management read access (optional) |
  | Price fixtures | Azure Retail Prices API reachable (public; no sign-in) |

### GitHub and GitHub Copilot

- **SET-5:** The author signs in with the GitHub device flow or OAuth flow, or
  the wizard detects an existing GitHub CLI (`gh`) sign-in and offers to use
  it. The app reads a `gh` token only when it needs it and doesn't copy it to
  its own store.
- **SET-6:** The wizard confirms that the account has a GitHub Copilot
  entitlement and shows the account's
  [filtered Copilot model list](./chat-and-agent-ui.md#copilot-model-filter--accepted)
  for generation.
- **SET-7:** The wizard shows which account and host are in use. It supports
  several accounts, including GitHub Enterprise hosts, and the author chooses
  one per workspace. Per-project repository creation, publishing, and transfer
  permissions are specified in the
  [project version history specification](./project-version-history-and-github-publishing.md).

### Microsoft 365

- **SET-8:** The author signs in with Microsoft Entra ID for Microsoft Graph
  access to OneDrive and SharePoint. The app uses this connection for films,
  sidecars, and reference libraries. Earlier hand-built work reached
  SharePoint through WorkIQ; whether Demo Creator calls Microsoft Graph
  directly or through WorkIQ is an open question.
- **SET-9:** The author picks a default destination folder or document
  library. The wizard confirms read access by listing the folder.
- **SET-10:** To confirm write access and sharing-link creation, the wizard
  asks for approval, uploads a small probe file with a unique name, requests a
  sharing link for it, and then deletes the probe file. If the author declines,
  write and sharing stay "not tested", and delivery stays disabled until they
  pass.
- **SET-11:** If the service denies sharing-link creation (for example with
  `logicalPermissionAccessDenied`) while read and write work, the connection
  is Connected with a warning. Delivery stays available, and the app shows
  manual sharing guidance instead of creating links. See
  [Render and delivery](./render-and-delivery.md#delivery-to-onedrive-or-sharepoint).

### Azure

- **SET-12:** The author signs in with Microsoft Entra ID and chooses a tenant
  and a subscription.
- **SET-13:** The wizard checks, at the resource group scope, that the
  identity can create or use the resource group, create or use a Static Web
  Apps resource, and deploy to it. A Contributor role at that scope is
  enough; a narrower custom role that allows the same actions is also
  accepted. The wizard names any missing action.
- **SET-14:** The wizard offers **Create Static Web App**, with a name, region,
  resource group, and plan, or **Use existing**, with a list of Static Web Apps
  resources the identity can deploy to.
- **SET-15:** The wizard optionally checks Cost Management read access, which
  the app uses only for cost data in Cost analysis surfaces. Missing access
  disables only that feature.
- **SET-16:** The wizard checks that the public Azure Retail Prices API is
  reachable. This check needs no sign-in.

### Microsoft Foundry

- **SET-17:** The author chooses an existing Microsoft Foundry resource and
  project, or creates them.
- **SET-18:** The wizard provisions or attaches Azure AI Speech for TTS with
  word-boundary events. It checks that every voice in the workspace's casts,
  including HD voices, is available in the resource's region. A future video
  transcription path must test the actual speech-to-text API, region, and
  identity permissions; a working TTS check does not prove speech-to-text is
  ready. Video analysis may use only an existing configured Speech resource.
  It does not create, deploy, or change Azure resources.
- **SET-19:** The wizard deploys or attaches Microsoft-Decision-1.
- **SET-20:** The wizard optionally deploys or attaches an LLM deployment as an
  alternative to GitHub Copilot models.
- **SET-21:** Before it deploys a model, the wizard checks the region's model
  availability and the subscription's quota, and shows the result.
- **SET-22:** The wizard prefers Microsoft Entra ID (keyless) authentication
  for Speech and model calls. It uses a key only when keyless authentication
  isn't available for that resource, and then stores the key only in the
  operating system credential store. The proposed speech-to-text check must
  verify the authentication path used by the actual transcription endpoint;
  it must not treat TTS readiness as sufficient.

### Narration in Settings

**SET-37 — Choose a voice.** For [local MP4 export](./render-and-delivery.md#local-mp4-export),
add **Narration** to Settings, separate from **Voice input** (local
dictation). Use the existing Settings rows, search and keyboard navigation.
Show the Azure command-line interface (CLI) account, tenant, principal ID and subscription
selected for the next test. **Check account** reads the CLI identity on an
explicit action and displays it before **Test voice** is enabled. Require
this check after restart and after an identity mismatch. Let the author
specify an existing Speech or Foundry resource
by its full Azure resource ID, its Azure region and a voice short name.
Explain how to sign in or switch accounts with the Azure CLI.
Apply SET-36 to setup. Opening Settings
reads local state without contacting Azure.

**SET-38 — Test and save.** Show the fixed sample sentence and explain
that **Test voice** sends it to Azure Speech and can incur charges. Test
the draft selection at the natural speaking rate. Require playable audio
and valid word times from the [same synthesis](./demo-authoring-pipeline.md#speech-audio-for-local-export).
Play the sample and announce the result beside the controls. **Save**
commits the tested selection to `app-settings.json` through `AppSettingsStore`.
Store identifiers only. A changed selection, account switch or late result
cannot authorize Save. A failed test or write keeps the last saved selection.
After restart, show the saved values and require a fresh test before use.
A successful test of unchanged saved values restores readiness immediately.
For a new selection, readiness starts when Save succeeds.
An identity mismatch revokes the current test authorization and readiness.
Switching back to the earlier account still requires a new account check and
voice test. Refresh preserves unsaved fields and cannot enable Save for a
different displayed selection. Leaving Narration stops sample playback and
cancels its test. Keep another synthesis request blocked until the previous
request finishes closing; report a stalled shutdown and its recovery action.
Distinguish sign-in, access, resource or region, voice, timing, timeout and
save failures. Give a specific retry action and keep keyboard focus in context.

**SET-39 — Authorize Speech.** Main validates the tenant, subscription and
`Microsoft.CognitiveServices/accounts` resource ID, region and voice. Bind
the CLI account and tenant to that subscription. Acquire a short-lived
Entra token for `https://cognitiveservices.azure.com` in Main. Bind the
test to the selected tenant and principal IDs. Before sending the sample
or any cue, match both IDs from the acquired credential to that selection.
If either is missing or differs, stop and ask the
author to test again. A subscription match alone is insufficient. Pass
`aad#<resource-id>#<token>` to the Microsoft Speech SDK for the selected
region. Use a validated region and the SDK's Azure service address, never
a caller-supplied URL or shell command. Require synthesis access, not
resource management. Do not fall back to a key or a different account.
Keep CLI output, tokens, service errors and narration out of logs, settings
and diagnostics. Disable SDK tracing and telemetry. The trusted Settings
interface receives status, safe errors and the test sample, never a token
or a general synthesis command. This test grants no transcription access.
See [ADR 0051](../architecture/decisions/0051-render-the-pinned-stage-with-timed-speech.md).

### Least privilege and safety

- **SET-23:** Each connection requests only the scopes and roles that its
  enabled features need. Optional features request their permissions only
  when the author enables them.
- **SET-24:** Tokens and keys are stored only in the operating system
  credential store. They never appear in project files, workspace files, logs,
  review metadata, or error messages.
- **SET-25:** Before the wizard creates any resource, it shows a confirmation
  with the resource names, region, plan or tier, and expected cost: the Static
  Web Apps plan price, Azure AI Speech pricing for the selected voices, and
  Microsoft-Decision-1 pricing as described in the
  [AI decision layer](./ai-decision-layer.md#model-roles). Prices come from
  cited sources, as required for price fixtures.
- **SET-26:** The wizard creates nothing without the author's explicit
  approval of that confirmation.
- **SET-27:** The wizard records chosen accounts, tenant, subscription,
  resource IDs, endpoints, deployment names, and destination folders in a
  per-workspace settings file. The file contains no secrets and isn't part of
  the project source, so it isn't committed or published with a project.

### Health and drift

- **SET-28:** The app re-validates every connection when it starts, and
  re-validates the connections an operation needs before synthesis, render,
  and publish.
- **SET-29:** When a sign-in expires, the connection shows Needs sign-in with
  a single **Sign in again** action that re-authenticates in one step.
- **SET-30:** If a Microsoft 365 sign-in expires during delivery, the app
  completes the local delivery, marks the cloud copy as not verified, and
  resumes the upload after the author signs in again, as described in
  [Render and delivery](./render-and-delivery.md#delivery-to-onedrive-or-sharepoint).

### Local FFmpeg prerequisite (Proposed)

The author requested automatic detection, Checking/Ready feedback, manual
Browse/Save, **Use automatic detection**, and **Check again** after a separate
installation without restarting or typing a path. Mizan's screenshots are UX
input, not inspected source or a code-reuse commitment.

The Settings screen shows the install command
`winget install --id Gyan.FFmpeg -e --source winget` beside the setup actions.
The author runs it separately in PowerShell, then chooses **Find automatically**.
When automatic detection is already on, the author can choose **Check again**.
The screen also offers automatic discovery and a labelled manual path with
**Save**. It does not start an installation or download itself.

Current Demo Creator already has a bounded local-tool service:
`src\main\video-tools-store.ts` owns `detect`, `select`, `status` and
`requireReady`. It detects process PATH and Gyan WinGet package candidates,
verifies an explicitly selected FFmpeg/adjacent FFprobe pair, and persists
versions/hashes. `src\renderer\video-tools-settings.ts` provides Browse,
Verify and save, Detect existing, Check again and Use detected. Detection
lists paths without running them. However, both reopening Settings and
Check again call `status()`, which runs version checks on the saved pair.
Current verification checks and runs each member in sequence; it does not
precheck both members before the first process. Its environment-derived
Local AppData root, `lstat` and `realpath` checks do not establish the Windows
boundary below or support for the WinGet Links alias. The source tests in
`test\video-tools.test.ts` cover explicit selection, no implicit discovery
execution, replacement protection and failure races, not the proposed
pair-wide or native boundary. No new test pass is claimed here.

- **SET-31 — Explicit automatic mode:** Extend this service, not a second
  setup framework. **Use automatic detection** is an explicit choice that
  permits bounded discovery and version verification of installed local
  tools without Browse or a typed path. Show Checking while work is pending,
  then Ready, Not found, Incomplete discovery, a candidate choice, or a
  specific failed check. Opening Settings is not this choice.

  Video-tool schema version 2 in the `videoTools` section of
  `app-settings.json` has an explicit `mode`
  (`manual` or `automatic`) and `discoveredPath` to the existing
  `configuredPath` and `files` fields. A pin consists of the canonical actual
  `configuredPath` to FFmpeg, its regular adjacent FFprobe, and both files'
  saved names, versions, byte lengths and SHA-256 hashes. `discoveredPath`
  records the discovery entry, including an alias when used; it is never
  execution authority. In manual mode it equals `configuredPath`.

  - Import a valid legacy `video-tools.json` once when app settings upgrade.
    Keep the legacy file unchanged. Read video-tool schema version 1 as manual
    mode with its path and pair identities unchanged. Write video-tool schema
    version 2 only on an explicit successful save or mode change; do not
    reapprove changed bytes during migration.
  - No settings, or **Clear selection**, means unconfigured, not automatic.
    Invalid or unsupported settings fail closed without discovery execution
    or silent reset. The app records an invalid marker for malformed legacy
    settings and leaves the legacy file unchanged. A newer legacy format or
    read error blocks the upgrade so that the app can retry later. Version 2
    requires a valid explicit mode.
    Recover invalid settings with explicit Clear or manual Save; automatic
    actions and recheck must not treat invalid settings as absent.
  - With no prior selection, **Use automatic detection** saves automatic
    mode and the verified pin together on success. If discovery finds no
    pair, is incomplete or needs a choice, save automatic mode without a pin
    (`configuredPath` and `discoveredPath` null, `files` empty). This records
    the explicit consent, not Ready. Report a settings-write failure instead
    if that consent cannot be saved. **Check again** can later verify the
    first pair. Manual mode requires a complete pin; reject any partial pin
    in either mode. When automatic consent already exists, a search that
    does not produce a pin leaves settings unchanged.
  - With a prior selection, preserve its expected identities during a mode
    change. A manual pin is eligible for automatic mode only if a complete
    current discovery includes that same safe pair. Other candidates do not
    replace it. Reuse an existing automatic pin first, without a new choice.
    If that pin fails or a manual pin is ineligible, perform structural
    discovery and return replacement choices without running another pair.
    A different pair or changed bytes requires explicit candidate approval
    or manual Save before version execution. Commit the mode and pin
    together only after verification and persistence succeed. A failed
    switch retains the previous persisted mode and pin; the UI names the
    failed attempt, not a successful switch.
  - Reopening Settings reads status only. **Check again** with an automatic
    pin validates only that pair. A missing, changed or retargeted pin blocks
    use. **Use automatic detection** refreshes candidate choices after a pin
    fails, but does not approve replacement bytes or a different pair. Show
    **Replace selection and verify** for an explicit candidate approval when
    a pin exists. Manual Save is the other replacement path.
  - After app restart, a saved pin starts as Needs check, not Ready.
    Only a successful explicit verification in the current process enables
    use. An automatic selection without a pin remains not set up until an
    explicit automatic action or **Check again** succeeds.

  This is the Proposed additive extension to PIPE-RESOURCE-12's accepted
  detect-then-Use-detected/verify behavior. It does not change the execution
  authority of the existing standalone **Detect existing** action.
- **SET-32 — Bounded Windows discovery:** Search bounded PATH candidates and
  the following fixed per-user WinGet locations. Let `L` be the current
  user's absolute local-drive Local AppData Known Folder path, obtained with
  `SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_DONT_VERIFY, NULL, ...)`.
  This query creates no directory. Validate the returned path before any
  enumeration. The `%LOCALAPPDATA%` notation below means this Known Folder;
  neither `process.env.LOCALAPPDATA`, renderer input, `app.getPath("appData")`
  nor `path.resolve` supplies that authority. The concrete native contract
  is defined under [Windows path helper](#windows-path-helper-proposed) and
  [ADR 0015](../architecture/decisions/0015-windows-video-tool-path-boundary.md).

  - The only link exception is
    `L\Microsoft\WinGet\Links\ffmpeg.exe`, compared case-insensitively, so
    `ffmpeg.EXE` is included. Accept only a single file symbolic link with
    the Windows symbolic-link reparse tag. Read its target without executing
    it; resolve an ordinary absolute drive path or a relative target against
    the Links directory once. Do not follow a second link. Apply this rule
    even when PATH supplies that entry; do not retry a rejected alias or
    regular shim there as an ordinary PATH candidate.
  - The normalized target must be exactly
    `L\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\<build>\bin\ffmpeg.exe`.
    `<build>` is one immediate directory whose entire name matches
    `^ffmpeg-[A-Za-z0-9._-]+$`. Require the regular file
    `ffprobe.exe` in that same `bin` directory. Direct discovery may inspect
    only these same immediate package build directories, not recurse.
    This package/source directory name is an allowlist, not proof of
    installation by WinGet or of publisher authenticity.
  - Validate every directory component from the drive root through `L`,
    Links and the target's parents. None may be a reparse point or a
    redirected directory. Require the canonical full target paths to equal
    the expected normalized paths, with component-aware, case-insensitive
    Windows comparisons; a string-prefix containment test is insufficient.
    Both target files must be regular, non-reparse files. The recognized
    alias itself is the sole reparse exception. Reject escapes, UNC,
    device/extended namespace paths, junctions, execution-alias tags, shim
    executables, unknown tags, link chains and missing targets. If these
    checks cannot establish the boundary, do not accept or execute the
    candidate. Distinguish an unsafe candidate from an incomplete check.
    Recheck the alias binding and both target identities before and after
    pair verification; save and execute only the actual pair paths.
  - Machine-scope WinGet links, custom package roots, other package/source
    identities and other layouts are unsupported by this exception. Offer
    Browse to a regular local pair that passes normal manual validation.
    Do not expand the allowlist based on an unverified machine layout.

  Preserve ordinary-link and redirected-folder rejection for PATH and manual
  paths; a manual alias entry does not opt into this exception. Reuse a
  current verified automatic pin first. With no pin, deduplicate structurally
  valid pairs by their canonical paths before any version execution. An alias
  and direct entry for the same pair count once; prefer the alias as
  `discoveredPath` when both exist, so its binding remains checked. Verify
  only one pair from a complete, unambiguous search. Several pairs or
  incomplete discovery require a choice without typing a path. That choice
  must explicitly approve replacement when a pin exists. Standalone
  **Detect existing**/**Use detected** remains manual and accepts only regular
  entries, not the automatic-only alias exception.

  Reserve the 200 candidate-directory slots before reading PATH: one for
  Links, 100 for package builds and 99 for PATH. Unused slots are not borrowed.
  Inspect Links first, package builds second and PATH last. Thus 200 PATH
  entries cannot hide either fixed WinGet source.

  - Enumerate at most 101 immediate package entry names, excluding `.` and
    `..`: 100 plus an overflow sentinel. If there are at most 100, sort with
    case-insensitive ordinal comparison and a case-sensitive ordinal
    tie-break, then inspect matching build directories. If there are more,
    mark that source incomplete and
    discard its unsorted partial enumeration. Still inspect the fixed alias
    and PATH. Never recurse or materialize an unbounded `readdir` result.
  - Read at most 32,767 UTF-16 code units of inherited PATH. If PATH exceeds
    this limit, mark its source incomplete and skip it, not the fixed roots.
    Otherwise, use inherited entry order, strip one pair of outer quotes,
    require ordinary absolute local-drive paths, and deduplicate
    case-insensitively. Inspect the first 99 distinct valid directories.
    Additional valid directories mark PATH capacity incomplete. Exclude
    unsupported paths and unsafe entries with recorded reasons.
  - Deduplicate results in that source order. Return at most 10 displayed
    candidates. More candidates mark display capacity incomplete and cannot
    justify automatic selection. A main-issued candidate ID binds each
    displayed pair to its paths, structural identities and search generation;
    a fresh choice revalidates it before verification.
  - Return `complete`, candidates and bounded source/operation issue codes,
    not just a path array. Missing optional installation components or files
    mean absent only on file/path-not-found under already validated parents.
    A missing/invalid Known Folder, access denial, sharing violation,
    unsupported metadata API, other I/O error or capacity limit means
    **Incomplete discovery**, even with zero candidates. Known unsafe
    candidates are rejected, not reported as usable. Only a complete empty
    result means **Not found**. Never select the sole visible result from an
    incomplete search; explicit selection or Browse remains available.

  Never scan disks, registry, personal browser profiles or network locations.
  Display discovered and actual paths when different, selected mode and version.
- **SET-33 — Check again without restart:** **Check again** is a distinct,
  trusted main-process action, not the passive status call. In automatic
  mode without a pin, rerun discovery and verify only a complete,
  unambiguous result. Query the Known Folder, reread the fixed alias and
  enumerate current package entries on every search, even if absent at
  startup. The inherited PATH is additional input, not a prerequisite.
  This finds a supported separate installation in the same app process;
  no restart, registry/PATH refresh, shell lookup or typed path is needed.
  With either a manual or automatic pin, recheck only that saved pair and
  its alias binding, if present. To discover a replacement, use the explicit
  automatic action and candidate approval from SET-31. In unconfigured state,
  recheck asks for automatic or manual selection without searching or
  running anything.

  Serialize discovery, verification, mode changes, Clear and pre-use
  validation in the store. Reject a second active request as busy rather
  than queue it against stale state. Passive status can read Checking during
  work. Bind candidate IDs and results to the current selection generation;
  invalidate them on a new search, selection change, Clear or shutdown.
  If a search also saves initial automatic consent, publish its candidate
  IDs only under the resulting post-save generation.
  Gate tool use while Checking and reject stale results. Checking represents
  actual work, not simulated installation or download progress.
- **SET-34 — Manual override and verification:** Keep Browse and a labelled
  path field with explicit **Save** (the existing **Verify and save** action).
  Save switches to manual mode only after successful verification/persistence;
  editing the field or cancelling Browse changes no active tool. A failed
  Save retains the previous persisted mode and pin, keeps the attempted path
  as a draft, and marks the failed attempt separately. **Check again** then
  checks the retained saved pair, not that draft. A successful recheck clears
  the failure and restores Ready without changing the saved pin or mode.
  Alternatively, correct the draft and Save, or explicitly approve a new
  automatic candidate. When neither a pin nor automatic consent is saved,
  recheck cannot recover a manual failure; choose and Save a pair or opt into
  automatic mode. If the retained state was automatic without a pin,
  recheck repeats that authorized discovery, never the manual draft.
  Never silently fall back to automatic discovery.

  Both modes use the same ordered pair-verification contract:

  1. Acquire the native pair guard described below. Before **any** version
     process, validate both actual file paths/types, alias binding if used,
     sizes (greater than zero and at most 256 MiB each) and SHA-256 hashes.
     For recheck or a switch retaining a pin, compare **both** members
     against the saved identities. A missing or changed FFprobe must prevent
     FFmpeg from running too. Only explicit manual Save or approved candidate
     replacement can establish a new preflight snapshot instead of requiring
     the previous pin's hashes.
  2. Run only the actual FFmpeg path with `["-version"]`, `shell: false`,
     a 30-second deadline and 16 KiB stdout limit. Keep the existing bounded
     diagnostic handling. Before starting FFprobe, recheck **both** members
     and the alias against the preflight snapshot; abort if either changed.
     Run only the actual FFprobe path with the same version limits.
  3. Require the expected version prefix for each tool, a version line of at
     most 1,024 characters, and the same build token. After both processes
     finish, recheck **both** paths, types, file IDs, lengths, hashes and the
     alias binding against the preflight snapshot. Per-file immediate
     postchecks alone are insufficient: FFprobe changing FFmpeg must fail.
  4. Only after the complete pair passes, atomically persist a new selection
     or mode change and expose Ready. Recheck never rewrites an unchanged
     pin or schema 1 settings. Release every native handle in `finally`,
     including on version failure, timeout, cancellation or failed save.

  Listing candidates grants no version-execution authority. Changed bytes
  require explicit replacement verification, not a new trust decision on
  **Check again**. A SHA-256 hash is not publisher-signature verification.
- **SET-35 — Honest readiness:** Ready records the resolved FFmpeg/FFprobe
  paths, versions and hashes. Passive status reports only the cached result;
  it does not discover, hash tools, follow aliases, or run version processes.
  Before local extraction/render, revalidate both pinned paths/types/hashes
  without discovery, version probes or permission to replace the pin.
  Missing FFprobe, wrong/mismatched version, unsafe path, changed bytes,
  retargeted alias, incomplete/ambiguous initial discovery, timeout or failed
  save cannot yield Ready for that attempt. Report an actionable reason,
  retain the last persisted selection, and offer **Check again**, explicit
  candidate selection or manual verification without starting a render.
  In Settings, show the failure reason beside the path, offer **Retry** for
  the current file, and keep **Browse** available. A failed attempt blocks
  tool use until the retained selection passes a recheck or the author saves
  a new selection.
  This enables only the local-tool
  prerequisite. Required render-profile codecs and
  [output conformance](./render-and-delivery.md#render-profiles-proposed)
  are checked separately; it grants no model/Speech/cloud permission and
  no automatic installation/download. Installation guidance can tell the
  author to install separately, then choose Check again.

## Contracts and boundaries

- **Setup interaction and readiness.** SET-36 applies the shared CHAT-73
  prerequisite to setup, while service-specific checks and explicit
  permissions remain authoritative for their effects. Foundry's proposed
  alternative generation routing does not replace the required Copilot
  setup connection.
- **Identities.** Every connection uses the author's delegated identity. The
  first version supports no service principal or managed identity.
- **Token storage.** The operating system credential store holds tokens and
  any keys. The workspace settings file holds only identifiers.
- **Static Web Apps deployment credential.** The app fetches the deployment
  credential for a Static Web Apps resource when a deploy starts, keeps it in
  memory, and discards it when the deploy ends.
- **Feature gating.** Other components ask the wizard's connection service for
  a connection's status before they call a service. They never sign in on
  their own.
- **Ownership.** The connection service owns sign-in, token refresh, status,
  and the workspace settings file. It doesn't own the resources it creates
  after creation; the author's Azure subscription does.
- **Local tools.** The existing main-owned video-tool service owns discovery,
  mode/selection and exact executable identities outside project source.
  Setup and render reuse it. Renderer text/paths are not execution authority.
  A future settings change must preserve current manual selections and
  fail closed for unsupported stored formats.

### Windows path helper (Proposed)

Use the dedicated Windows-only Node-API boundary proposed in
[ADR 0015](../architecture/decisions/0015-windows-video-tool-path-boundary.md).
The following are proposed files and APIs, not existing callable helpers.

| Owner | Contract |
| --- | --- |
| `native\video-tools-paths\src\addon.cc` and `binding.gyp` | One small add-on using Windows SDK and raw Node-API headers. Export `localAppDataPath()`, bounded `listWinGetBuilds()` and `openPair(request)`. The request is either `{ kind: "regular", ffmpegPath }` or `{ kind: "winget-alias" }`. The alias variant resolves only the fixed alias from the current user's Known Folder; no root or alias path is accepted from a caller. Manual selection always uses the regular variant, which rejects all reparse entries. No browser host, shell, registry, install or process-launch API. |
| Native pair guard | `openPair` returns actual paths, per-member volume/file IDs, types and lengths, plus `hashPair()` and `close()`. `hashPair()` streams SHA-256 with Windows CNG (`BCrypt`) from held handles, not reopened paths. Run blocking enumeration/hash work off the Electron main thread. All handles are process-local, non-inheritable and absent from IPC. |
| `src\main\video-tools-paths.ts` (new) | Load only `dist\native\video-tools-paths.node`, resolved relative to the bundled main module, on Windows; wrap it with types and a test dependency. No renderer or environment override for module/root location. Module-load, Windows API and unsupported-platform failures are explicit failures, not permission to fall back to `lstat` or follow arbitrary links. |
| `src\main\video-tools-store.ts` (existing) | Own SET-31–SET-35 policy, candidate IDs, serialization, generation, pair checks and schema 2 persistence. Inject the helper only in tests. No `src\main\video-tools.ts` file is assumed. |
| `scripts\build.mjs` and `package.json` (existing) | Build the helper for the supported Electron Windows architecture, stage it at `dist\native\video-tools-paths.node`, and add that exact file to `build.asarUnpack`. Current packaging does not do this. Native load/package fixtures are required; do not borrow the WebView2 spike's build artifacts or enable its browser. Decoder executables remain external. |

The native implementation must establish these checks, not just return a
resolved string:

1. Use `SHGetKnownFolderPath` as specified in SET-32 and free its result with
   `CoTaskMemFree`. Accept only ordinary absolute drive paths on a local
   fixed/removable drive (`GetDriveTypeW`); reject mapped/network drives,
   device namespaces, alternate data streams, reserved DOS device names,
   trailing dots/spaces and malformed components before opening them.
   Apply the same path rules to manual/PATH pairs.
   If helper calls return different Known Folder roots within one search,
   report incomplete discovery rather than combine roots.
2. Walk components from the drive root with `CreateFileW`,
   `FILE_FLAG_OPEN_REPARSE_POINT` and `FILE_FLAG_BACKUP_SEMANTICS` for
   directories. Query `GetFileInformationByHandleEx` with
   `FileAttributeTagInfo`, `FileStandardInfo` and `FileIdInfo`. Require a
   directory at each parent and regular, non-directory disk files
   (`GetFileType == FILE_TYPE_DISK`) at the two members. Reject
   `FILE_ATTRIBUTE_REPARSE_POINT` on every component except the exact alias.
   Hold ancestor handles while opening descendants: no-follow on the leaf
   alone does not prevent traversal through a redirected parent.
3. Keep those ancestor, alias and file handles open for the guard's lifetime
   without `FILE_SHARE_WRITE` or `FILE_SHARE_DELETE`; allow shared reads.
   Request attribute access for ancestors and read access for the files.
   A sharing conflict fails closed. Check final handle paths with
   `GetFinalPathNameByHandleW` (`FILE_NAME_NORMALIZED | VOLUME_NAME_DOS`).
   Strip only that API's local DOS namespace prefix, then require component
   equality with the expected path. Do not broadly strip namespaces from
   user input. Requery identities during the pair checks in SET-34.
4. Open the allowed alias itself without following it. Require a non-directory
   reparse entry with tag `IO_REPARSE_TAG_SYMLINK`; read its bounded buffer
   with `DeviceIoControl(FSCTL_GET_REPARSE_POINT)`. Validate lengths, offsets
   and relative-target flag. Use the substitute name, not the display name.
   A relative substitute resolves once against Links. For an absolute
   substitute, translate only the documented local `\??\C:\...` encoding
   to an ordinary drive path; reject all other namespaces. Enforce the
   exact package/source/build layout before opening the target. No target
   ancestor or pair member may be another reparse point. Requery the held
   alias's file ID and target buffer before and after verification.
5. Enumerate package names only while its validated ancestor/directory
   handles are held, using the limit in SET-32. Separate end-of-enumeration
   from an error. Query/open failures return a bounded operation/error code;
   never convert an unknown tag or unavailable Windows primitive to safe.

These are identity and no-redirection checks, not publisher authentication
or an OS sandbox for arbitrary executable code. Known Windows API references
are linked in ADR 0015; no live Windows installation was inspected to write
this proposal.

### Video-tool actions and ownership (Proposed)

Extend `src\shared\video-tools.ts`, `src\shared\ipc.ts` and
`src\preload\index.ts` together. `src\main\video-tools-ipc.ts` must apply its
existing trusted-window/main-frame check to every old and new action.
The channel names below are proposed additions where marked.

| Renderer API / IPC channel | Main behavior and execution authority |
| --- | --- |
| `getVideoToolsStatus()` / existing `video-tools:status` | Read the bounded settings file at initialization, then cached status/attempt state only. Loading a valid pin yields Needs check; refresh, polling and reopening Settings do not run discovery, hash or version probes, migrate settings, or clear a failed-attempt latch. |
| `detectVideoTools()` / existing `video-tools:detect` | Explicit bounded structural discovery only; return the structured result from SET-32 instead of `string[]`. No versions, selection, mode change or saved-byte approval. The manual list excludes aliases. |
| `selectVideoTools(path)` / existing `video-tools:select` | Explicit manual Save and full pair verification, or Clear on the existing empty-string request. Keep the existing 4,096-character IPC path bound. Browse only edits the draft. |
| `recheckVideoTools()` / new `video-tools:recheck` | No path/mode payload. Recheck the retained pin, or search and verify in already selected automatic-without-pin mode. Unconfigured/invalid state does not confer automatic consent. Clear the attempt failure only on success. |
| `useAutomaticVideoTools({ candidateId?, generation?, replace? })` / new `video-tools:automatic` | With an empty object, perform the explicit automatic action in SET-31. A candidate request must include both a main-issued ID and current generation from an automatic search; `replace: true` is required with a prior pin and maps only to **Replace selection and verify**. Reject `replace` without a candidate or without a prior pin. Revalidate the candidate's structural snapshot before the pair preflight. Unknown/stale IDs, extra fields or malformed combinations fail without execution. A renderer path or boolean alone cannot authorize an automatic candidate. |

`src\renderer\video-tools-settings.ts` owns the path draft, action labels,
live status/focus and separate display of the retained selection and failed
attempt. Its `refresh()` must use only passive status and must not show
Checking merely because the panel opens. The Check again button must use the
new recheck API, not `getVideoToolsStatus()`. Shared status adds selected mode,
discovered/actual paths, selection generation, attempt outcome and Checking/
Needs check states; discovery carries explicit completeness/issues.

`requireReady()` is a main-only pre-use gate, not a passive status alias.
It requires a current-process successful verification and no busy/failure
latch, then checks both saved identities without searching or version probes.
It cannot clear a failed Save or select another pair.
Preserve `inspectVideoTools` checks in `src\main\video-context.ts` and their
callers in `src\main\resource-preview.ts` and local extraction. Apply the
same native path/type and whole-pair preflight there before decoder execution,
using the store's saved manifest, not PATH lookup.

## Failure and recovery

- A lost Copilot connection pauses further setup and preserves answers,
  selections, and draft state. Show the SET-36 connection-required message.
  Keep existing local editing and deterministic checks available. Reconcile
  already-started effects through their existing recovery rules; reconnecting
  never substitutes for an approval or a deliberate continuation.
- A failed check sets the connection to Error with the failing request and
  reason. The wizard doesn't retry a resource creation automatically. If a
  creation request's outcome is uncertain, the wizard looks for the resource
  by name before it offers to create it again.
- If a probe file can't be deleted, the wizard reports its name and location
  so the author can remove it.
- If a required voice isn't available in the Speech region, the wizard names
  the voice and the regions where it's available, and keeps TTS disabled.
- If the quota is too low for a model deployment, the wizard names the quota
  and doesn't deploy.
- A failed local-tool Save or automatic switch preserves the prior persisted
  mode and pin but blocks decoder use. Show the attempted path separately.
  **Check again** rechecks that retained selection; it never retries an
  unsaved manual draft. Correcting and saving the draft or explicitly
  approving an automatic replacement are the other recovery paths
  (`SET-31`, `SET-34`). Passive status cannot clear this failure.
- Incomplete discovery names the failed source/check or capacity limit.
  The author can retry **Check again** for unpinned automatic mode, explicitly
  choose a displayed candidate, or Browse and Save. Not found is reserved
  for a complete search. No recovery action installs or downloads a tool.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Narration saves the tested voice separately from dictation (SET-37–39). | With fake CLI and Speech providers, test a draft, change the voice during the request, then test and save again. Restart and check the saved identifiers, fresh-test prompt, unchanged dictation and zero background requests. Fail sign-in, access, region, voice and save separately. Verify recovery text, keyboard access and preservation of the prior selection. | Planned |
| Speech requests stay bound to the chosen account and resource. | Reject untrusted frames, malformed IDs and a stale test. Switch principals in the same tenant and subscription after **Check account** or during token acquisition and expect zero synthesis calls. Switch back and verify that Save and synthesis still require a fresh check and test. Inspect the fake provider request and scan renderer replies, logs, settings and project files for seeded credentials and raw failures. | Planned |
| Narration preserves the draft and stops work when the author leaves. | Refresh while testing another voice. Verify that the fields and Save match the tested voice. Leave during playback and during a request. Delay shutdown, verify that a second request cannot start, then acknowledge shutdown and retry. | Planned |
| SET-36 requires connected Copilot for setup while preserving local work and checks. | Cover first start, Settings entry, saved setup, failed/checking readiness, disconnect before an effect, and reconnect. Assert the connection-required message, reachable Copilot connection/check actions, no host-authored offline setup fallback, no Foundry substitution for the setup prerequisite, preserved drafts, and deliberate continuation with current approvals. Run existing guarded local editing, saving, recovery, and deterministic tool checks while disconnected; assert no automatic model call or resource effect. | Planned |
| Each connection's **Test** reports Needs sign-in when signed out, Missing permission when a required action is denied, Missing resource when a required resource is absent, and Connected when all checks pass. | Integration test per connection with test accounts set up for each state. | Planned |
| A denied sharing link (`logicalPermissionAccessDenied`) with working read and write shows Connected with a warning and manual sharing guidance. | Test with a stubbed Graph response. | Planned |
| No token, key, or secret appears in workspace files, project files, logs, or review metadata. | Scan after a full setup and a sample publish, with seeded known secrets. | Planned |
| No resource is created without an approved confirmation that shows names, region, tier, and expected cost. | Test that declines each confirmation and checks that no create request was sent. | Planned |
| Each feature whose connection isn't Connected is disabled and shows the reason. | UI test for every row of the feature table. | Planned |
| Video transcription is Ready only after its actual speech-to-text endpoint, region, identity, and supported locale pass a separate check against an existing Azure Speech resource; the check creates or changes no Azure resource. | Use a fake endpoint for readiness failures. Any separately authorized live check must use synthetic audio, not an author's media. Confirm a TTS-only resource test does not enable video transcription. | Planned |
| An existing `gh` sign-in is detected and offered, and its token isn't copied to the app's store. | Test with a signed-in GitHub CLI. | Planned |
| A cast voice unavailable in the Speech region is named and TTS stays disabled. | Test with an HD voice and a region that lacks it. | Planned |
| An expired Microsoft 365 sign-in during delivery leads to local delivery and a cloud copy marked not verified. | Test that expires the token mid-upload. | Planned |
| Connections are re-validated at start and before synthesis, render, and publish. | Test that revokes a sign-in between operations. | Planned |
| Automatic mode discovers and verifies one unambiguous pair without a typed path; unconfigured and manual state do not silently become automatic (`SET-31`, `SET-32`). | Extend `test\video-tools.test.ts` with schema 1 manual read/recheck without rewriting, schema 2 round trips, empty automatic opt-in, absent/cleared/invalid/unsupported settings, failed mode-switch persistence and explicit replacement approval, including manual-to-automatic switches with changed bytes. Deduplicate alias/direct paths; multiple pairs or truncated discovery require a choice before any runner call. No binary installation or network request. | Planned |
| Check again finds a supported installation added after app startup without restart or path entry (`SET-33`). | Keep one unpinned automatic service instance alive after not found; create the fixture Local AppData root, alias and allowed package build without changing inherited PATH. Check again reaches Ready using the fresh fixture roots. Also add a direct package pair without an alias. An existing automatic pin never changes; manual/unconfigured checks never search-and-execute another pair. | Planned |
| Only the exact per-user WinGet alias resolves to a regular adjacent pair in the allowed Gyan package layout (`SET-32`). | Fixture absolute and relative single-link targets, `ffmpeg.EXE` case, exact package/source/build boundaries and same-build verification. Reject sibling-prefix escapes, forged root input, redirected ancestors, other roots/sources, UNC/device paths, junctions, unknown reparse tags, shims, chains, retargets, missing FFprobe and mismatched builds. Assert no unsafe candidate runs; alias paths are never executed. No access to actual user installation folders. | Planned |
| Both members pass preflight before any version process, and both pass the final check after complete pair verification (`SET-34`). | In `test\video-tools.test.ts`, use fake native snapshots/runners. Missing, unsafe or changed FFprobe before preflight means zero runner calls, just like changed FFmpeg. Make the first runner change the other member and assert FFprobe never starts. Make the FFprobe runner change FFmpeg and assert no save/Ready after both runners return. Assert the native guard closes on each failure and only actual paths run. Native sharing fixtures separately prove that write/delete attempts fail while handles are held. | Planned |
| Changed binaries, alias retargets, timeout, failed save and stale results cannot show Ready or start extraction/render (`SET-31`–`SET-35`). | Retarget an alias, race mode/path changes, inject atomic-save and time-limit failures, and assert unchanged persisted mode/identity, blocked tool use and no silent fallback. Test failed manual Save from a valid manual pin, an automatic pin and unpinned automatic consent. Assert recheck uses the retained state, not the draft, clears failure only on success and never rewrites schema 1. Use fake runners/helpers in `test\video-tools.test.ts`; preserve render-side identity checks in `src\main\video-context.ts`. | Planned |
| Fixed WinGet roots cannot be hidden by PATH or a partial I/O result (`SET-32`). | Fixture 200 distinct PATH entries plus the fixed alias/package pair; assert those fixed sources are visited first, PATH stops at 99, the result is incomplete and no candidate runs without a choice. Cover 100/101 package names, shuffled enumeration order, 10/11 results, overlong PATH, denied/missing directories and enumeration/metadata failures. Only true optional absence with complete sources produces Not found. No actual installation-folder access. | Planned |
| The native helper establishes the Known Folder and no-follow Windows boundary without browser or environment fallback. | Planned native fixture harness under `test\native` uses repository-owned synthetic paths and a test-only Windows API seam. Assert the Known Folder ID/flags/current-user call, environment/renderer root rejection, every ancestor's reparse attribute/tag, one-link buffer parsing, local final-path equality, held-handle sharing, pair IDs/hashes and error propagation. Separately test missing `.node` module, fixed loader location and staged/unpacked package contents without launching a decoder or WebView2. Fakes alone do not prove live Win32 behavior. | Planned |
| Passive status never discovers or probes; explicit recheck and automatic actions require the trusted IPC sender (`SET-33`, `SET-35`). | In store/IPC tests, spy on discovery, hash and runner calls during startup status, repeated polling and Settings reopen, for no settings, schema 1/2 pins, unpinned automatic and failed Save. Expect zero tool calls and no settings rewrite. Recheck/automatic actions execute only their documented branch. Reject untrusted frames, bad payloads, stale/unknown candidate IDs and replacement booleans alone before any native/tool call. Pre-use validation cannot clear the failure latch. | Planned |
| Checking/Ready/error, manual Browse/Save and automatic controls show actual work and remain keyboard accessible (`SET-31`–`SET-35`). | Extend `test\video-tools-settings-ui.test.ts` for no tools, first automatic success, failed switch, explicit candidate/replacement choice, failed Save, cancelled Browse and recheck recovery. Check the failure reason beside the path, Retry on the current file, Browse availability, live status/focus, mode and discovered/resolved path display, trusted IPC actions, and no render or install/download side effect. | Planned |

## Rollout and compatibility

Deliver SET-36 as the accepted setup interaction amendment. Preserve existing
local work, deterministic checks, saved tool selections, and credential
boundaries during the transition. Its approval is separate from the wider
Proposed wizard architecture and from implementation, release, and deployment.

The wizard is part of the first version, and every other feature depends on
its connection service. Workspace settings files start at schema version 1.
A later version that needs a new permission asks for it through the wizard;
it never acquires it silently.

The FFmpeg flow extends current settings separately from the broader wizard.
It preserves external-tool licensing, hashes and fail-closed checks.
`SET-31`–`SET-35` and
[ADR 0015](../architecture/decisions/0015-windows-video-tool-path-boundary.md)
define the bounded implementation candidate. Schema 1 reads remain manual
and byte-preserving; explicit successful Save or mode change writes schema 2.
This document records no implementation, test pass or runtime enablement.

## Open questions and decisions

**Resolved — Copilot for setup:** The product owner selected the connected
Copilot prerequisite, not host-authored offline A2UI setup. SET-36 applies
the decision recorded in CHAT-73. Local editing and deterministic checks
retain their existing contracts.

1. Should the app use a single Microsoft Entra app registration for Microsoft
   365, Azure, and Microsoft Foundry, or separate registrations with consent
   per service?
2. Should the app support service principals for continuous integration, such
   as pack fidelity tests or scheduled drift watch?
3. What is the minimum GitHub Copilot plan that gives access to the models the
   app needs, and how does the app confirm entitlement?
4. Which Static Web Apps plan does the wizard suggest by default?
5. Does the Microsoft 365 connection call Microsoft Graph directly, or go
   through WorkIQ?
6. Can an existing Azure AI Speech connection use fast speech-to-text in the
   selected region with the app's approved identity, and what per-request
   pricing and data-handling disclosure must the video analysis show?
7. The FFmpeg design delta is defined, not deferred: `SET-31`–`SET-35`,
   the Windows helper contract and
   [ADR 0015](../architecture/decisions/0015-windows-video-tool-path-boundary.md)
   choose the Known Folder/no-follow native boundary, exact one-link WinGet
   layout, reserved discovery capacity, pair-wide pre/post checks and
   passive-status/explicit-action split. Schema 1 remains manual with its
   exact pin; schema 2 records explicit mode. There is no remaining
   FFmpeg product-choice question in this bounded proposal. Implementation,
   native/package fixtures and acceptance remain Planned, not proved by
   this source-backed design revision. Other machine layouts are unsupported,
   not a reason to expand discovery or install tools.

Related decisions:
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0005](../architecture/decisions/0005-app-owned-capture-browser-profile.md),
[ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md),
[ADR 0011](../architecture/decisions/0011-bounded-resource-context-and-enrichment.md),
and [ADR 0015](../architecture/decisions/0015-windows-video-tool-path-boundary.md).
