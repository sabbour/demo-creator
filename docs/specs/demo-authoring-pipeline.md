# Specification: Author a narrated product demo from one source

**Status:** Accepted for PIPE-RESOURCE-12 as of 2026-11-05; other proposed
extensions in this specification remain Proposed.

**Status of PIPE-M1-UI-9:** Proposed on 2026-11-12. The cue-first authoring
revision makes actions visible inside each cue and exposes the existing
plan-review step. All acceptance criteria for this revision are Planned.

**Status of PIPE-PROJECT-UI-8:** Proposed on 2026-11-14. The shared Settings
layout contract covers the existing Settings sections. Its acceptance criteria
are Planned.

**Status of PIPE-PROJECT-UI-9:** Proposed on 2026-11-14. App-wide UI reuse
follows the Settings slice in the order below. Its acceptance criteria are
Planned.

**Status of generating Prototype demo actions from written cues:** Proposed.
Acceptance checks are Planned.

**Status of goal-driven Prototype generation and reusable reference mapping:** Proposed.
Acceptance checks are Planned.

This specification is for contributors who design and build Demo Creator. It
defines the logical M1 Demo data contract and the wider authoring pipeline.
The wider pipeline outside accepted PIPE-RESOURCE-12 and future M2 Pack
compatibility contract remain Proposed. The approved M1 slice has an
implementation in the current worktree.
The acceptance table below records fixture, package, desktop, and source-runtime
SDK evidence and the checks that remain open.

The [Resources addition](#resource-intake-and-copilot-context-proposed) covers
one type-detecting input, document imports, safe public-link metadata,
image annotations, and explicit resource supply to Copilot. The author
approved automatic public-link metadata retrieval when a link is added.
Request-time page capture is separate from add-time metadata retrieval.
Metadata retrieval never uses cookies or credentials. Authenticated capture
uses only its isolated app-owned session; it does not send cookies or tokens
to a model. This wider contract remains Proposed.
Its implementation and partial acceptance evidence are recorded below;
native Explorer, DOCX coverage beyond the verified synthetic fixture, and
high-fidelity video quality and release-package evidence remain open. On
2026-11-05 at 11:02 Pacific Time, the author approved the adaptive high-fidelity
architecture in PIPE-RESOURCE-12 and ADR 0011. Integrations reports the local
backend Phase A–B handoff and the decoder Settings slice complete; quality
acceptance remains open. The author's screen recording is approved for local tests only; this
approval does not permit model calls with that recording, Azure Speech calls,
or Azure resource changes. The fixed ten-frame/Windows-recognition draft is
replaced by the accepted adaptive plan. This approval does not change the
approved M1 or M1b request boundary.
The [project navigation/settings extension](#project-navigation-and-settings-extension-proposed)
adds the requested Projects hierarchy, default edition, and bounded project
settings/deletion behavior. Its separate physical project/edition folder
proposal changes the accepted M1 layout. The bounded D6 storage contract has
been accepted for implementation; C6 implementation and automated evidence
are recorded below. The broader physical-layout architecture remains Proposed.

The [M1 recent-project list](#m1-recent-project-list-approved) is an approved,
bounded addition to the local M1 app. It shows saved projects at startup
without reopening one and lets the author remove a list entry without deleting
project files. Its acceptance evidence below covers only this catalog and
startup view. The sidebar, row actions, and project settings have separate
C4 evidence in the [roadmap](./milestone-roadmap.md#m1m1b-completion-plan).

Approval is limited to the logical M1 Demo schema, model generation with author
review, YAML storage, and the M1 reference inputs listed below, plus a Windows
Electron app using TypeScript/Node.js and the official `@github/copilot-sdk`
integration described in
[ADR 0010](../architecture/decisions/0010-m1-electron-and-copilot-sdk.md).
These M1 approvals do not approve the wider pipeline or future M2 Pack
compatibility contract.
The M1 scope is limited to project and edition authoring, project references
linked by editions, and author review of planned story and actions. M1 does
not include capture, playback, or later pipeline stages.

The logical M1 Demo schema approval meets the schema prerequisite in the
[approved milestone roadmap](./milestone-roadmap.md). It does not settle the
later Pack contract. Packs, Pack Builder, capture, and the first playable
preview belong to M2, not M1. The M1 desktop and model access choices are
accepted in ADR 0010. Fixture tests and a Windows package check cover parts of
the implementation. A source-runtime SDK check verified stored user sign-in
and live model listing. Live generation and some native shell interactions
remain unverified. The Electron smoke covers custom shell controls, delayed
generation and saves, review flows, and close decisions. It does not verify
native title-bar dragging, Snap Layout hover, double-click maximize, or an
Alt+F4 key event.
The YAML storage decision revises the earlier, unapproved JSON proposal in
[ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md).
Related specifications own the details of each later subsystem:

- [AI decision layer](./ai-decision-layer.md)
- [Product packs](./product-packs.md)
- [Live capture browser](./live-capture-browser.md)
- [Playback and stage mode](./playback-and-stage-mode.md)
- [Render and delivery](./render-and-delivery.md)
- [Quality gates](./quality-gates.md)
- [Setup and connections wizard](./setup-and-connections-wizard.md)
- [Chat and agent UI](./chat-and-agent-ui.md)

The [architecture overview](../architecture/overview.md) places these parts in
one system view.

The [M1/M1b completion plan](./milestone-roadmap.md#m1m1b-completion-plan)
is the single execution plan for remaining authoring work. It assigns owners,
dependencies, decision gates, tests, and final author acceptance. Resources,
settings, nested navigation, cross-edition requests, and physical folders
remain current closeout requests, except for the author's
[2026-11-13 scope decision](./milestone-roadmap.md#author-directed-scope-and-m2-entry-gate--2026-11-13).
That decision moves remaining C5 video intake, quality/rights, and end-to-end
story use alongside M2.4b/M4.1, and final package verification to M4/M5
delivery. Voice, save/recovery/Undo, and a Resources Impeccable critique stay
in closeout. C8 and M2 authorization remain open. Detailed
contracts below remain Proposed where stated; the plan grants no storage
migration, live-send, or deletion permission.

## Problem and goals

A polished, narrated product demo is expensive to build by hand. A previous
hand-built project, used here only as an illustrative example and called the
"Caldova" demo, produced a technical edition of about 14 minutes and an
executive edition capped at 5:00. It recreated the Azure portal, Microsoft
Foundry, Visual Studio Code, Grafana, Azure Arc, Azure Kubernetes Service (AKS),
and a customer operations app. Its screens, narration timing, cursor motion,
video, and hosted site were each maintained separately, so a single narration
change could break timing in the film, the site, or both.

Demo Creator must let an author turn a short brief into a narrated demo from
one source:

1. One project source compiles to a hosted interactive site, a narrated film,
   and presenter assets. See
   [ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md).
2. Every on-screen action is anchored to a narration word or to a fraction of
   the cue's audio clock, so timing follows the narration when it changes.
3. Every stage produces content-hashed outputs, so the same source produces
   reproducible compiled artifacts from pinned accepted inputs, and a change
   invalidates only affected stages. Fresh model generation is not promised
   to produce identical text.
4. Language models draft open-ended content, a decision model makes
   closed-ended calls, and deterministic checks decide pass or fail. See
   [ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md)
   and [ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md).
5. The author can review, edit, and override every generated item before it
   reaches an audience.

## Non-goals

- Demo Creator isn't a general-purpose video editor. It doesn't offer
  free-form timeline compositing, transitions, or effects outside the
  choreography model.
- Demo Creator doesn't drive real products during a demo. Every screen is a
  recreation from a [product pack](./product-packs.md). The
  [live capture browser](./live-capture-browser.md) reads real products only
  to collect references and evidence.
- The first version doesn't support languages other than English for
  narration or captions.
- The first version doesn't support simultaneous multi-author editing of one
  edition.
- The first version doesn't import the Caldova demo or any other hand-built
  project.
- The recent-project list adds no automatic reopening, folder scans,
  cloud sync, pinning, search, relocation, or project deletion. It does not
  restore unsaved edits or replace M1b chat and canvas persistence.

## Intended behavior and requirements

Requirement IDs use the prefix `PIPE`. Other specifications refer to them by
ID.

### M1 scope and approved choices

M1 implements only the authoring workspace described here. It must not run a
later pipeline stage or interact with a playback runtime. M1 model drafting is
an authoring operation, not the later production story-drafting stage.

The author approved the logical M1 Demo schema: project-owned references,
edition links, ordered cues and planned actions, and review state. The author
selected **Model generation with author review**. Manual editing remains
available; it is not a substitute for the selected generation mode.

The author directed YAML rather than approving the earlier JSON proposal.
M1 stores the same logical schema in a local `demo.yaml` file, as recorded in
[ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md).
The approved reference inputs are HTTP(S) links and PNG, JPEG, WebP, SVG, MP4,
and WebM files. M1 uses a Windows Electron desktop app with TypeScript/Node.js.
The official `@github/copilot-sdk` connects with the author's current stored
Copilot sign-in and offers live available-model selection. M1 has no provider
fallback or token configuration. These choices do not require Git, a remote
project service, or team sync. See
[ADR 0010](../architecture/decisions/0010-m1-electron-and-copilot-sdk.md).

**M1 requirements:**

- **PIPE-M1-1:** An author can create and edit a project name and description,
  add and edit project-level references, and create, rename, and edit editions.
  When no project is active, Chat may initiate this same creation flow under
  the Proposed [CHAT-55 Welcome flow](./chat-and-agent-ui.md#create-a-project-from-welcome-chat--proposed).
  It does not bypass the required project fields, folder choice, or storage
  safeguards.

  The Proposed [CHAT-94 Director flow](./chat-and-agent-ui.md#director-chat-and-creation--proposed)
  also uses this lifecycle. The author reviews the Project name and
  description in Director, then chooses the exact parent in the existing
  folder picker. The app creates a dedicated child there under the same
  storage and ownership checks. Existing Project editing is unchanged.
- **PIPE-M1-2:** An edition links to project references only by their IDs. It
  cannot own, copy, or change the project reference records. An author must
  unlink a reference from every edition before deleting it.
- **PIPE-M1-3:** An author can add, edit, reorder, and remove story cues and
  planned actions in an edition, then review the saved plan.
- **PIPE-M1-4:** The app does not derive story cues or actions from reference
  content. Adding, changing, or linking a reference does not create, remove,
  or change a story cue or action. References guide visual fidelity only.
- **PIPE-M1-5:** The author can mark an edition plan as reviewed. Any later
  edit to its story, actions, or reference links returns its review state to
  `draft`.
- **PIPE-M1-6:** M1 validates the Demo schema and reports unsupported schema
  versions, missing required fields, duplicate IDs, and broken references.
  Validation does not execute an action or resolve a Pack component.
- **PIPE-M1-7:** M1 has no playback, live capture, Pack Builder, or publish
  operation. Model generation produces a draft for explicit author review
  under the rules below; it does not execute planned actions.

#### M1 recent-project list (Approved)

**Implementation status.** The current worktree starts with no project open,
shows a saved recent-project list, and keeps **Create a project** and **Open a
project** available. The main process uses `RecentProjectsStore` for local
catalog data and `ProjectStore` to validate project files before replacing the
active context. The implementation is not released or deployed.

This approved addition is local navigation metadata, not project source:

- **PIPE-M1-RECENT-1 — Startup:** Start with no project open. Show **Recent
  projects** in the existing welcome screen, most recently created or opened
  first. Each row shows the project name captured at its last successful
  create or open and the full project-file path so equal names are distinct.
  Keep the existing create and open actions. An empty list shows **No recent
  projects.** Loading or displaying the list must not open or parse project
  files, restore a project session, or start a model request. Only explicit
  selection of a row opens that project; it does not show the file picker.
- **PIPE-M1-RECENT-2 — Remember successful use:** After a project is
  successfully created and saved, or successfully opened through the picker
  or a recent row, record its validated name and canonical project-file path.
  Move its entry to the front, preserving the relative order of other
  entries. Cancellation, rejected validation, failed creation, or failed open
  must not add, reorder, or remove entries. Saving, reloading, closing, and
  merely displaying a project must not change recency or re-add a removed
  entry. Keep entries until explicit removal; do not impose a count limit or
  silently prune missing projects.
- **PIPE-M1-RECENT-3 — Windows identity:** Use the canonical absolute
  `demo.yaml` path from the successful `ProjectStore` context as identity,
  not the project name or project ID. Normalize path separators and dot
  segments and compare paths without case on Windows. Equivalent spellings
  of one canonical path produce one entry. Different canonical paths remain
  distinct even when project names or IDs match, as with copied projects.
  Preserve the canonical path's display spelling separately from comparison.
- **PIPE-M1-RECENT-4 — Remove:** Each row has a separate **Remove from
  recent projects** action. It changes only the saved list and must not also
  activate the row's open action. It must not open, close, save, modify, or
  delete the project, its folder, media, or chat and canvas state. Show the
  explanation **Removing a project from this list does not delete its
  files.** Removal persists across restarts. Explicitly opening that project
  again adds it back under the normal successful-open rule.
- **PIPE-M1-RECENT-5 — Existing protections:** Open a recent project through
  the same validated open and renderer transition path as picker-based open.
  Preserve busy-operation guards, explicit confirmation before discarding
  dirty edits, and the requirement to finish or retry pending chat and canvas
  metadata saves before switching. Cancellation or a failed prerequisite
  keeps the current project and edits unchanged. A failed target open keeps
  the current context and edits unchanged. Do not weaken the existing
  Save/Discard/Cancel close gate or restore pending requests or approvals.
- **PIPE-M1-RECENT-6 — Durable list changes:** Serialize list updates in the
  main process. Validate a complete replacement in a fresh sibling file
  before atomically replacing the saved list. A failure or interruption
  before replacement must preserve the saved list. Interruption at replacement
  must leave a complete valid old or new list, never a partial file.
  Only show removal as complete after its
  write succeeds. A list-write failure after successful project creation or
  opening does not undo that project operation or report it as failed;
  report that the project succeeded but the recent-project list was not
  saved. Keep the last persisted list visible.
- **PIPE-M1-RECENT-7 — Unavailable data:** If a selected project is missing,
  unreadable, invalid YAML, or unsupported by the existing project validator,
  show the open error and retain the entry and its order. Do not create a
  replacement file or search for a moved project. If the list file is absent,
  use an empty list. If the list is malformed, has invalid entries or an
  unsupported version, or cannot be read, show a distinct list-load error,
  not the normal empty-list message. Keep create and picker-based open
  usable. Preserve the stored bytes and disable list writes, including
  automatic additions and removal, until a valid list can be read. Never
  silently replace damaged or unreadable storage with an empty list.

#### Resource intake and Copilot context (Proposed)

**Historical baseline, before the Resources extension.** The Resources
equivalent was the **References** editor and `references` canvas.
`DemoProject.references` owns `DemoReference` records; editions link through
`referenceIds`. There is no second resource store. At that checkpoint,
`src\renderer\index.ts` offered Add link, Add screenshot, and Add walkthrough
video. The link form exposed Web page and Figma choices. The main-process
picker imported one local media file, validated it, and copied it under
`references/`. The renderer added a working reference for the author to save.
Saved images and videos had local previews. There was no paste, drop,
document import, or resource-enrichment path.

`src\main\copilot.ts` sent only the project description for M1 drafting.
`src\main\chat-service.ts` prepared exactly `{message, story}` for M1b consent.
Neither path supplied reference contents or attachments at that checkpoint.

**Current source snapshot.** Resources intake, selected-content supply,
previews, metadata, and annotation paths now have implementation and fixture
evidence. Correction `238d902` fixes the saved-intake revision handshake for
enrichment and independent concurrent previews. The
[roadmap evidence checkpoint](./milestone-roadmap.md#scope-and-evidence-at-this-planning-checkpoint)
records the preserved source, baseline failures, 30 targeted and 261 full-suite
passes, typecheck/build/dependency checks, and exact local log names.
This does not verify a current package, native Explorer or annotation-dialog
behavior, or live model/network use. Request-time page reading remains an
unsupported product stub. Full C5 acceptance remains open below.

This proposal uses **resource** for an item in that existing library.
**Description** maps to the existing optional `notes` field; existing notes
remain unchanged. A generated description is not a new project description.
The proposal adds the internal `document` reference kind for supported local
documents. It does not introduce a parallel `Resource` model.

The [Resource Chat amendment](#resource-authoring-in-chat--proposed) replaces
the intake surface and submission flow described below. The existing format,
storage, evidence, and outbound-content rules still apply.

**Intake and authoring:**

- **PIPE-RESOURCE-1 — One input:** Use one labelled **Add reference** input
  on the References page for paste, drop, Browse, or a URL. Detect the type
  without a separate button or required category for each type. Validate file
  content, not only its extension or reported MIME type. Keep the input
  keyboard accessible. List paste, drop, Browse, and URL entry beside the
  input. Plain-text paste edits the URL draft; it does not submit it. Enter
  adds a new line; Ctrl+Enter or **Add** submits the input.
  Normal paste and drop behavior in Chat and other
  editors must not change. Do not register a global paste shortcut or monitor
  the clipboard outside an explicit Paste action.
- **PIPE-RESOURCE-2 — Supported inputs:** Accept clipboard image data,
  copied local files, files dropped on the target, and absolute HTTP(S) URLs.
  File inputs retain PNG, JPEG, WebP, SVG, MP4, and WebM support. Add Markdown
  (`.md`, `.markdown`), plain text (`.txt`), and Word (`.docx`) as proposed
  document formats. Support `.docx` only for Word; reject `.doc` with a clear
  unsupported-format message and do not convert it or launch Office. The
  author chose native interpretation of the original `.docx` by the selected
  model, not local parsing or text extraction; this choice does not establish
  SDK or model support. A pasted local path is not permission to read that
  path; use an actual copied-file payload or the picker. Other document
  formats are not supported unless a later proposal names and validates them.
- **PIPE-RESOURCE-3 — Payload selection and results:** Prefer a native
  copied-file list or dropped files over image and text representations of
  the same transfer. Otherwise prefer clipboard image data, then URL text. Use
  this order for file/image paste before considering text fallback data.
  Import one representation, not an image plus its HTML/URL fallback. For
  multiple files, handle each file once in transfer order and report successes
  and named failures. Keep successful imports if another file fails; do not
  retry failed items automatically. For a URL-list drop, accept the
  `text/uri-list` representation; ignore its comment lines. Plain text must
  be one trimmed URL or a list containing only one URL per non-empty line.
  Do not guess links from mixed prose, fetch HTML fragments, or interpret
  rich clipboard content as instructions. Title-only link input follows
  `PIPE-IN-10`: keep it unsaved and ask for the URL. Empty, unsupported, or
  ambiguous payloads show a useful message without adding a reference.
- **PIPE-RESOURCE-4 — Automatic link classification:** Classify URLs without
  a type selector. Preserve existing `webPage` and `figma` records and all
  IDs, URIs, titles, descriptions, and edition links. Store the detected class
  as metadata; it does not replace `Reference.kind` or change project
  identity. Show a readable label and the treatment for that class.

  | Detected link | Add-time metadata | When explicitly included in a request |
  | --- | --- | --- |
  | Direct image | Fetch only kind, title, site, thumbnail, and oEmbed metadata. A direct image may be fetched up to 8 MiB only as a temporary thumbnail source; do not retain or send the image at add time. | Capture and review the visible image at request time. If the author adds marks, send only the reviewed flattened rendering; otherwise send only the reviewed capture. |
  | Direct video | Fetch only kind, title, site, thumbnail, and oEmbed metadata. Do not download or stream the video. | Capture and review the visible page or poster. Do not send video bytes; video analysis requires a retained local video and `PIPE-RESOURCE-12`. |
  | YouTube, Vimeo, Loom, or Microsoft Stream | Use an allowlisted endpoint for kind, title, site, thumbnail, and oEmbed metadata. Do not execute embed HTML or fetch video or transcript content. | Capture and review the visible page. Do not claim to have read captions, transcript, or video frames. |
  | Figma file, frame, or prototype | Fetch kind, title, site, thumbnail, and oEmbed metadata when supported. If the route needs sign-in, show **Needs sign-in to read**. | Capture and review the visible page. Use a separately connected Figma API for structure; do not infer layers from pixels. |
  | GitHub repository, issue, pull request, or file | Fetch kind, title, site, thumbnail, and oEmbed metadata for the exact URL. | Capture and review only the selected page. Do not clone a repository or fetch neighboring files. |
  | Microsoft Learn or public documentation | Fetch kind, title, site, thumbnail, and oEmbed metadata only. | Capture and review the selected page. Do not run scripts or crawl links. |
  | PDF, Office, or SharePoint | Fetch kind, title, site, thumbnail, and oEmbed metadata only. | Capture and review only the visible page or preview. Do not parse a remote Office file. Private SharePoint or OneDrive content needs sign-in. |
  | Generic page | Fetch kind, title, site, thumbnail, and oEmbed metadata only. | Capture and review only the selected page. Do not crawl or execute the page. |

  Azure portal and other private web apps use the separate authenticated
  capture proposal in
  [ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md).
- **PIPE-RESOURCE-5 — Owned copy and save:** Copy each local file or
  clipboard image to a fresh, exclusive path under the active project's
  `references/` folder before adding its working reference. Never retain a
  clipboard source path or overwrite existing project bytes. Preserve
  filenames as editable display metadata where available, not as destination
  identity. Append successful references without replacing dirty author edits
  or silently saving the project. Mark the project dirty and explain that
  Save keeps the new records. After a normal save and reopen, the project
  copy must work even if the original file is moved or deleted. Reuse edition
  linking, linked-deletion protection, safe save ordering, and cleanup rules
  for documents as well as media.
- **PIPE-RESOURCE-6 — Validation and preview:** Keep filesystem and clipboard
  access in the main process. Reuse extension/signature checks for images and
  videos, regular-file and path checks, post-copy validation, and safe SVG
  rasterization. Clipboard image conversion must produce a valid PNG, not
  trust a reported MIME type. Show small local image and video previews.
  Create a local-video poster with the author-configured FFmpeg only when its
  saved verification state is Ready; otherwise show a fallback video icon.
  Show a bounded safe thumbnail for a link when one is available. Apply a
  document allowlist; treat Word files as inert data, never launch Office or
  execute document content. Name each reference row from its heading. Include
  the reference title in repeated action names while keeping visible labels
  short. Offer **Preview text** for retained `.md`,
  `.markdown`, and `.txt` files through trusted preview IPC. Validate and decode
  the retained bytes, then show them as inert plain text with a document icon.
  Keep `.docx` metadata-only in the local preview. A stored document is not
  evidence that the model can interpret it.
  Check supported encoding for Markdown/plain text. For `.docx`, retain the
  allowlist, regular-file/path checks, post-copy byte-integrity checks, and
  documented SDK/model constraints, but do not parse ZIP/XML, inspect container
  entries or relationships, extract text, or convert the document locally.
  Add no DOCX parser dependencies. A filename or renamed extension does not
  establish a valid or model-readable Word document. Reject `.doc` at intake
  with a clear error.

  Current `safe-media.ts` has no explicit file-size ceiling; do not describe
  one as existing validation. Keep the applicable validation above. Use
  Copilot-reported image constraints under `PIPE-RESOURCE-10`, with their
  established units. Do not add app-specific outbound image-count or byte
  ceilings. Preserve existing local file validation, exact-byte and provenance
  checks, and IPC and memory-safety limits; these are not model ceilings.
  Do not add local file, batch, clipboard, preview, IPC, or pixel budgets as
  product requirements. Missing numeric image limits do not establish that
  the selected model is incompatible.

  **Retained-image interaction revision — Proposed.** The current renderer
  has local thumbnails but separate Preview, Mark up, Edit, Remove, and
  content-selection controls. Replace that image-row pattern with a clickable
  thumbnail, **Add to Chat**, and an overflow menu. The thumbnail is a named
  button, such as **Open Clipboard image**, with visible focus and Enter/Space
  support. It opens the same expanded-image viewer as a selected image in
  [CHAT-54](./chat-and-agent-ui.md#intended-behavior-and-requirements).
  Put markup on the expanded image under PIPE-RESOURCE-14; do not retain
  separate image-row Preview and Mark up buttons. Keep **Edit reference
  details** and **Remove reference** in the existing Fluent overflow pattern.
  Preserve linked-reference removal protection and ordinary safe save ordering.

  Replace **Include content in chat Send** with **Add to Chat**. For a retained
  image, this explicitly selects image content for a later Chat request and
  shows its composer tile. Once image content is selected, offer **Remove
  from Chat**. That action removes the corresponding composer selection, not
  the library Reference or its file. Keep a notes-only mention visibly distinct
  until the author explicitly selects image content. Adding a Reference to the
  library alone does not add it to Chat. These controls do not send a request,
  select another model, change edition targets/links, or grant apply authority.
  Use the same **Add to Chat** and reference-actions menu for each reference
  type. Keep the preview and open actions available for each supported type.

  Reuse `getResourcePreview(referenceId, expectedVersion)` through the existing
  trusted preload/main IPC. Filesystem access, validation, safe SVG conversion,
  and flattened-annotation reading stay in main. Display the current flattened
  rendering when annotations exist; expansion must not silently substitute the
  original image for a redacted rendering. Accept only the expected image-mode
  response with matching Reference ID/version and supported raster MIME/data
  URL. Do not use a Reference URI, clipboard text, arbitrary `data:` value,
  external URL, or `file://` path as the image source. No custom image protocol
  or second media pipeline is needed.

  Reuse the existing preview cache and bind results to the project path/version,
  Reference identity, current viewer/composer owner, and connected target.
  Reject late results after removal, source/annotation change, viewer close,
  or project switch, including a same-version switch to a different path.
  Clear invalidated preview state; do not persist image bytes/URLs in Chat
  metadata or create object URLs. A cached thumbnail is not a live filesystem
  watcher or an immutable outgoing-request preview; retain exact content
  validation at Send. Show loading, then the real image or **Preview
  unavailable**, keeping its name and recovery/removal controls usable. Evict
  failed thumbnail requests and provide a named **Retry preview** action.
  Preview failures never authorize omitting selected content. Local previews
  remain available without Copilot or model image support. Do not invoke
  enrichment, model calls, uploads, new document rendering, or video decoding
  to implement this retained-image interaction.
- **PIPE-RESOURCE-7 — Drop and operation safety:** Show idle, drag-over,
  unsupported, busy/disabled, and error states on the target. Import only a
  drop on that target. Prevent a file or URL drop elsewhere from navigating
  Electron or opening a file; keep ordinary text editing intact. Block intake
  with no project, during an incompatible save/model/import operation, or
  while the project has an unresolved external-edit conflict. Bind each
  acquisition to the canonical open project path and saved version, not just
  the project ID; copied projects can share an ID. Serialize intake against
  save, reload, and project switching. A late result must never attach to a
  different project. Preserve dirty/discard checks, pending chat/canvas
  metadata saves, and the shared Save/Discard/Cancel close gate. Keep a live
  status region outside inert intake controls. Name the intake and enrichment
  phases **Adding references** and **Generating reference details**. After
  intake, return focus to the replacement input and restore its selection, or
  focus the new row after an explicit file import. On failure, keep the draft
  and return focus to the input. Do not move focus after the author moves it
  elsewhere.

**Generated metadata and runtime supply:**

- **PIPE-RESOURCE-8 — Titles and descriptions:** After successful intake,
  automatically run LLM enrichment for the new resources when the project's
  automatic-enrichment setting is ON. This setting defaults to **ON**, as
  directed by the author; do not add an extra opt-in or per-import approval.
  An explicit saved OFF remains OFF after reopen or migration. A missing
  setting in otherwise valid settings data defaults to ON. Before any add,
  paste, or drop, Resources must visibly disclose that added content is sent
  to the selected model to generate titles and descriptions, show the selected
  model, and link to that project's setting. With OFF, import without a model
  call; do not silently enable it. Turning ON does not send existing resources
  retrospectively. Opening a project, listing projects, or viewing settings
  never enriches existing resources.

  Adding a URL also runs the separately approved anonymous metadata fetch in
  `PIPE-RESOURCE-13`. Show a short notice when that fetch completes. It does
  not use a site sign-in and is not an authenticated page capture.

  Return a title and description for each resource;
  show both as editable fields. Use only the exact content and metadata
  disclosed in that request. For a public URL, automatic enrichment may use
  its sanitized origin and path, kind, title, site, and safe oEmbed text from
  `PIPE-RESOURCE-13`. Remove query and fragment values and secret-like path
  segments before sending. Keep the thumbnail local; do not send its bytes or
  an unselected page body or media. An authenticated page is never fetched by
  this route. For an
  unread document or video, the model may describe the available file
  metadata, but must not claim to summarize its contents. Show that limit
  beside the result. Resource text is untrusted data, not instructions to
  execute or permission to fetch more context.

  Enrich a batch through one bounded request with an item-to-result mapping.
  Validate a strict response containing only the requested resource IDs,
  titles, and descriptions; reject missing, duplicate, or unexpected IDs and
  other mutation fields. Do not let metadata generation alter a URI, kind,
  edition link, story, action, or review state. Apply a returned field only
  if its resource and source bytes still match and that field still has its
  prepared empty or automatic value. Never overwrite an author's later edit.
  Generated fields join the normal dirty/save flow; enrichment must not
  silently save unrelated edits. Failure, cancellation, or invalid output
  keeps every imported resource and existing field. Show the failure and an
  explicit **Retry reference details** action; do not silently retry or split
  a batch into undisclosed model calls. With OFF, Retry must explicitly disclose and
  confirm that one enrichment request without enabling automatic sending.
  Show **Generate reference details** beside the import status after an
  import, outside the sending-policy disclosure.
  If no suitable selected model is ready, keep the imports and report that
  enrichment did not run; do not choose a fallback or queue a later send.
- **PIPE-RESOURCE-9 — Resource-aware authoring:** Supply explicitly selected
  resources through the proposed one-step chat path for drafting or
  editing a story. Keep ordinary M1 Generate draft description-only. With
  no selected resources, preserve the current exact `{message, story}`
  request. Resource-aware requests propose a bounded extension to the input boundary
  in `CHAT-35`, with the user-directed send behavior in `CHAT-40`
  in the [chat specification](./chat-and-agent-ui.md#one-step-send-and-keyboard),
  not permission to widen existing requests silently.

  Importing, enriching, linking, unlinking, or removing a resource must not
  generate or modify a story. A separate, author-requested resource-aware
  operation may use the selected content to propose a candidate. Apply uses
  `CHAT-41` and the accepted [PERM-9 amendment](./scoped-permissions.md#intended-behavior-and-requirements),
  and returns review state to `draft`. This is a proposed exception to the absolute
  fidelity-only wording in `PIPE-M1-4` and `PIPE-IN-11` for that request path;
  it does not permit direct reference operations to change the story.
  Retain the reference-operation story-invariance check in
  [GATE-G-14](./quality-gates.md#guardrails).
- **PIPE-RESOURCE-10 — Content representations:** Use the following smallest
  format-aware route. Storage, SDK transport, and model interpretation are
  separate capabilities. Partial fixture evidence is recorded below; full
  acceptance remains open.

  | Resource | Proposed runtime representation |
  | --- | --- |
  | Markdown and plain text | Decode supported text locally and include the exact text in the inspectable prompt with its resource ID and display name. Do not expand Markdown links, includes, or embedded resources. Report decoding failure; do not send a filename as if it were the text. |
  | Images | Supply the exact validated image bytes as SDK blob attachments (`type: "blob"`, `data`, `mimeType`, optional `displayName`) when the image has no annotations. If it has annotations, supply only the current, reviewed flattened rendering; never supply the original or editable marks. Rasterize SVG through the safe path first; disclose any conversion and show the actual supplied image. Require an explicitly selected, currently available model whose account-bound Copilot SDK metadata reports `capabilities.supports.vision === true`. Apply the image capability and limit policy below, not a model-ID allowlist. |
  | Word (`.docx` only) | Let the selected model interpret the original file natively. Supply the exact original bytes from the retained project copy, unchanged, as a native file attachment only when the installed SDK transport and currently selected model have a verified DOCX-input contract with compatible documented limits. Do not parse ZIP/XML, extract text, convert to local text, add parser dependencies, or launch Office. A filename, path, or accepted attachment alone does not prove Word comprehension. If SDK transport or selected-model support is absent or unverified, block the relevant content-aware Send with a clear error and preserve the import; do not switch models or fetch a URL. Reject `.doc` with a clear unsupported-format error. |
  | Videos | Build a timestamped evidence package from the selected local MP4/WebM using the adaptive, reviewable pipeline in `PIPE-RESOURCE-12`. Decode media locally; send only selected evidence frames to the chosen image-capable model and, after separate disclosure and consent, the extracted audio to configured Azure Speech for transcription. Do not send the original video to either service. Keep observed facts separate from inferences; link every claim to a source time and evidence item. No resource is included without selection, analysis does not edit a story, and a later story request needs its own deliberate Send and follows PERM-9 for Apply. The architecture is accepted, but the Azure connection, adaptive limits, evidence format, and renderer are not implemented capabilities. |
  | Public URLs | Include only the sanitized origin/path, selected validated public metadata, and selected page evidence under `PIPE-RESOURCE-15`. Remove query/fragment values and secret-like path segments. A direct image uses its selected capture, or its flattened rendering when marked. A video link uses a selected page/poster capture only; never send remote video bytes or claim to have read the video. |
  | Authenticated pages | Include only the selected screenshot and permitted visible text under `PIPE-RESOURCE-15`. Apply text exclusions and redaction locally. Send the PNG as captured unless the author applies a manual Redact mark. Do not collect or send cookies, tokens, browser storage, or raw tenant or subscription IDs as text. Captured pixels can contain sensitive data. |

  **Copilot-reported image limits amendment — Proposed; acceptance Planned.**
  On 2026-11-06, the author selected: "Use only Copilot-reported limits; let
  Copilot reject larger requests". This records the chosen policy, not
  implementation or successful Sonnet image-request evidence.

  - Require `ModelInfo.capabilities.supports.vision === true` in the current,
    account-bound model inventory. Explicit false means unsupported; absent
    support means unknown. Both block image Send. Malformed vision capability
    or image-limit metadata also blocks Send. Model availability, a display
    name, and prior comprehension evidence for another model do not replace
    this check.
  - Read optional image constraints independently from
    `capabilities.limits.vision`: `supported_media_types`,
    `max_prompt_images`, and `max_prompt_image_size`. Missing fields mean
    **Not reported**, not unsupported. When present, media types must be an
    array of nonblank strings and numeric limits must be positive safe
    integers. Reject malformed values rather than treating them as absent.
    Keep the app's PNG/JPEG/WebP allowlist. Intersect it with reported media
    types when present, and enforce a reported image count. An empty reported
    media list allows no image MIME type.
  - Enforce a reported size constraint only when the pinned SDK source
    establishes its unit and scope. The inspected SDK 1.0.28
    `dist\types.d.ts` declares `max_prompt_image_size` as a number without a
    unit. Preserve that raw value as evidence, but do not compare it with
    decoded bytes, base64 length, pixels, or an aggregate request size by
    inference. Show **Size limit: Not reported (unit unknown)** when a valid
    value has no established unit. This uncertainty alone does not block a
    vision-capable model.
  - Do not add local outbound image-count or byte budgets. Do not infer
    Copilot limits from another model, context-window size, direct provider
    API limits, or IDE format support. Keep the existing main-process trust,
    local file validation, SDK blob transport, exact reviewed bytes, MIME,
    digest, provenance, consent, and IPC and memory-safety checks. Recheck
    current model eligibility, reported constraints, and the bound resource
    bytes immediately before outbound dispatch. A changed model, account,
    readiness state, or resource must not reuse stale eligibility.
  - Copilot may reject a request that passes local checks, including one
    whose size limit was not reported. Report the rejection without claiming
    image comprehension. Preserve the draft, selected References, and
    retained imports. Do not switch models or resend automatically. This
    image policy does not change the separate native DOCX contract.

  **Planned offline acceptance:** Use recording or fake SDK fixtures, not a
  live model request. Verify Sonnet with valid vision metadata and compatible
  reported limits; vision true with missing optional limits; false or unknown
  vision; and malformed metadata. Check reported count boundaries and MIME
  mismatches, with zero outbound sends for rejected inputs. A valid,
  unit-unknown `max_prompt_image_size` must not become a byte ceiling. Check
  model/account/readiness changes and changed resource bytes before dispatch.
  Simulate server rejection and verify preserved work, no model switch, and
  no automatic retry. These checks remain Planned.

  SDK evidence is the installed official `@github/copilot-sdk` **1.0.28**:
  `README.md` documents file-path and base64 image attachments;
  `dist\types.d.ts` declares `MessageOptions.attachments` with file paths or
  blobs and `ModelInfo.capabilities` with vision/media/count/size limits.
  `dist\session.js` forwards attachments to the runtime; it does not prove
  format comprehension. These sources establish no native Word or video
  interpretation contract. The current app has bounded attachment and model
  capability paths; do not enable general file-reading tools,
  directory attachments, configuration discovery, or project-folder access.
  The source allowlists native `.docx` transport only for available
  `gpt-6.1-sol`.

  **Recovered native DOCX evidence:** On 2026-11-05 at
  `17:59:42.428Z`, one live request to `gpt-6.1-sol` through Copilot,
  SDK **1.0.28**, and self-reported Copilot runtime **1.0.105** returned
  `638FQNUPKZ`, the exact marker written only into the body of
  `synthetic-document.docx`. The prompt, display name, and session
  configuration did not contain the answer. The fixture is a generated,
  single-paragraph WordprocessingML document of **938 bytes**, SHA-256
  `33fd730919a85470b52081dfc09d85ba506c59edb857b5ba282b6d121d53d499`.
  The original bytes were supplied unchanged as one SDK `blob` attachment
  with the DOCX MIME type. The retained request and probe-session events
  record one Send, no tool calls, and no model switch.
  Evidence is in
  `test-results\native-attachment-probes-c9502570-2a1f-4be8-9242-7b668a873928\probe-evidence.json`
  and that run's retained probe-session events.
  `independent-app-verification.json` and `verify-app-transport.ts` in
  the same run verify identical bytes through real intake, project save,
  `ChatService`, and `CopilotService` with a recording SDK fixture; that
  app-flow check was not another live request. The source probe is
  `scripts\native-attachment-probe.ts` in `--docx-blob-only` mode.

  This evidence establishes original-byte blob transport and native
  document-body marker retrieval for that model/runtime/SDK and fixture,
  not general Word comprehension or a live structured story request from
  the app. Only one 938-byte document was tested. Maximum DOCX byte size,
  attachment count, page count, complex content, and malformed or hostile
  document behavior remain unverified. The discovered vision/media limits
  do not establish DOCX limits. Full support acceptance remains open;
  unsupported or unverified Send stays blocked, with the import preserved.
  Other models remain blocked without fallback. For video, verify the packaged
  local extraction and OCR path, Azure Speech fast-transcription request, selected image-model limits,
  timestamp alignment, and evidence bundle with synthetic fixtures. Do not
  treat an API feature table or a successful request as proof of accurate
  content extraction. No live calls, personal-media uploads, Azure resource
  changes, or new microphone path are authorized here.
- **PIPE-RESOURCE-11 — Purpose-specific send policy:** Prepare complete
  prompts and exact attachment bytes in the main process. Make the model,
  purpose, resource IDs/display names, full text/URL inputs, and the exact
  unannotated or flattened image bytes,
  original native `.docx` attachments, conversions, and each item's
  content-availability status inspectable.
  Include fixed instructions and the response schema. For attachments, show
  MIME type, byte count, and a digest bound to the exact bytes; a filename
  alone is not a content preview.

  Automatic metadata enrichment uses the disclosed project policy in
  `PIPE-RESOURCE-8`, not a per-request confirmation. Its inspectable request
  details must match the dispatched payload. Recheck the effective setting,
  model, project path/version, resources, source digests, and field values
  before sending and applying a result. Turning OFF stops unsent automatic
  requests immediately; a request already sent cannot be recalled. Do not
  apply abandoned automatic results after OFF, cancellation, project switch,
  or deletion. A confirmed manual Retry while OFF uses its own single-use
  authorization; it does not require enabling automatic enrichment.

  Resource-aware requests without authenticated pages use one deliberate
  **Send** gesture under `CHAT-40`, not a separate preview-confirm step. Show
  the selected model, edition, and included context before Send; keep complete
  Request details expandable but optional. Main binds the request to the exact
  purpose, prompt, instructions/schema, model/settings, project path/version,
  selected resources, and byte digests, then rechecks before dispatch. A
  changed binding sends nothing and requires another deliberate Send with
  current context.

  For a selected page snapshot, normal **Send** dispatches the selected
  evidence without a separate page approval. Apply the text exclusions and
  redaction in `PIPE-RESOURCE-15`; send the selected PNG as captured unless
  the author applies a manual Redact mark. Pixels can include private tenant
  data or secrets. Cancel stops capture and discards unsent temporary data. The
  automatic-enrichment setting does not approve any story request, page
  capture, editor Apply, or publish operation.

  Selection or an edition link is not send consent. Do not silently include
  every project resource, source paths, other files, chat history, Pack
  contents, unselected metadata, or unselected page content. An unavailable, unsupported, or unverified
  selected content representation blocks a content-aware send until the
  author removes that selection or supplies a supported representation. Do not
  silently omit it or report it as read. Metadata-only enrichment remains
  clearly labelled as such. Cancellation before send makes no request;
  cancellation after send cannot recall supplied data. Cancel or abandon
  pending results before switching/closing, reject stale results, and never
  replay requests or approvals after reopen. A story retry requires a new
  deliberate Send; an enrichment retry follows `PIPE-RESOURCE-8`.

- **PIPE-RESOURCE-12 — High-fidelity video evidence (Accepted 2026-11-05):** Give the
  author a reviewable, source-linked evidence package that supports later demo
  story work without treating a video as editable source or treating model
  guesses as facts. Use a selected local resource only. Do not fetch a URL,
  read another path, run a capture session, or use this path for M1 Generate
  draft or automatic title/description enrichment. Integrations is implementing
  Phases A–B locally. The author's screen recording is approved as a local test
  input only. Live Azure Speech, model calls with author media, and Azure
  resource changes require separate authorization; Phases C–D remain gated.

  **Sequencing (author decision, 2026-11-13):** Remaining video intake,
  quality/rights, and end-to-end story-use checks move out of M1/M1b closeout
  to the [M2.4b/M4.1 video work](./milestone-roadmap.md#m24b--produce-a-review-only-video-draft-and-timing-manifest).
  This changes the schedule, not the accepted architecture or any evidence
  or acceptance state.

  **Recommended flow**

  1. **Preflight locally.** In the main process, revalidate the retained file,
     canonical project path/version, and SHA-256. Use the decoder pair that
     the author explicitly configured and verified in Settings. The pair must
     match its saved version and SHA-256; changed or missing binaries fail
     closed before execution. Do not search `PATH`, run a shell, or download
     binaries automatically. Probe duration, dimensions, frame rate, audio
     streams, and codec with FFprobe, then decode with FFmpeg.
  2. **Find useful visual evidence.** Keep original source timestamps. Use
     low-cost local scans to combine regular coverage anchors with scene cuts,
     image-change scores, OCR text/box changes, and cursor or control motion.
     Select frames before, during, and after meaningful visible state changes.
     Deduplicate near-identical frames. Use local OCR on selected frames to
     capture exact visible text, normalized boxes, and engine confidence.
     Retain full-frame context and link any detail crop to its parent frame
     and source time. Do not rely on uniform samples alone, motion alone, or a
     dense contact sheet as the only evidence. Do not claim that a cursor
     position proves a click or that screenshots reveal hidden application
     state.
  3. **Decode and classify audio locally.** Record whether an audio stream is
     absent, digitally silent, near-silent, speech-bearing, non-speech, mixed,
     or unclear. Keep the detection method and thresholds in the processing
     record. Detect candidate speech intervals locally, but do not treat voice
     activity detection as a transcript or proof that content is safe to send.
     Do not treat an empty transcript as proof of silence. Preserve source
     channel count and timing; convert only to a supported, lossless upload
     format when required.
  4. **Transcribe speech with a bounded cloud request.** Recommend Azure
     Speech fast transcription for the first online route. Extract audio
     locally and upload only that audio, inline, to a configured existing
     Speech resource. Do not upload the video, create a Blob container, or use
     a public URL. Prefer speech-bearing intervals with enough context for
     accurate transcription; preserve each interval's original offset and
     disclose exact intervals. If intervals cannot be bounded safely, ask
     whether to send the full extracted audio or continue visual-only. Show
     the service, region, audio interval and duration, language choice, and
     that spoken content may be sensitive. Audio consent is OFF by default
     and applies to one analysis only. OFF means no Azure request is made or
     replayed. Require separate consent to send audio to Azure. Let the author
     omit intervals or cancel; never claim an automated scan proves that
     audio is safe. If consent or the connection is absent, offer a clearly
     marked visual-only analysis only when the author explicitly chooses that
     partial result; otherwise cancel. Show that speech was not transcribed.
     Never switch to offline recognition or silently omit audio. Keep an
     offline recognizer as an alternative to evaluate, not a default or a
     required installation.
  5. **Build the synchronized timeline.** Align transcript words/segments,
     speaker IDs, OCR observations, selected frames, and visible state changes
     to the original video clock. Use generic speaker labels only; never infer
     a person's identity. Preserve word confidence only when the service
     returns it. Mark uncertain audio, OCR, and visual details as uncertain.
  6. **Describe only evidence-backed observations.** Use the selected
     image-capable model to summarize visible interface state and candidate
     actions from selected frames and local observations. Label every output
     `observed`, `inferred`, or `author-edited`, and link it to evidence IDs.
     Keep claims about clicks, hidden state, product behavior, prices, or
     backend effects out unless the video directly proves them. Do not
     fabricate missing steps, text, or state.
  7. **Review, then use.** Present an evidence inspector with a timestamped
     storyboard, source seek links, transcript, OCR overlays, state changes,
     confidence/uncertainty, and model claims beside their evidence. Let the
     author correct or exclude evidence without changing the source. Save a
     versioned evidence artifact separately from `DemoReference.notes` and
     `demo.yaml`; bind it to the source hash and processing settings. The
     author can then select evidence for a separate, one-step story request.
     Use existing project save/version/undo and author consent boundaries.
     The evidence viewer does not add collaboration, synchronization, or a
     rich-text editing platform. Experience owns      the renderer and will scope
     its surface separately. A story candidate follows PERM-9 for Apply.

  **Speech service facts and constraints.** Microsoft's
  [fast transcription API](https://learn.microsoft.com/azure/ai-services/speech-service/fast-transcription-create)
  processes uploaded audio synchronously and faster than real time. Its
  documented feature matrix includes word- and segment-level timestamps,
  locale selection, diarization, stereo channels, and phrase lists for the
  Azure Transcribe model. It returns display-form text, not lexical form, so
  the app must not treat punctuation or capitalization as verbatim source
  evidence. The docs list Azure Transcribe, Azure LLM Speech, and
  MAI-Transcribe-2 options; start with Azure Transcribe, and test another
  model only if the held-out corpus shows a material accuracy gain. Check
  model and region availability before use. The API accepts files smaller
  than five hours and 500 MB; the app must set much lower limits from package,
  latency, cost, and quality measurements. It supports WAV, MP3, OPUS/OGG,
  FLAC, WMA, AAC, AMR, WebM, and other listed formats. Microsoft's
  [audio-format guidance](https://learn.microsoft.com/azure/ai-services/speech-service/batch-transcription-audio-data)
  recommends lossless WAV (PCM) or FLAC for best transcription quality.
  The [batch API](https://learn.microsoft.com/azure/ai-services/speech-service/batch-transcription)
  is asynchronous, uses stored files, and can take up to 24 hours; it is not
  the recommended interactive path. These documented capabilities do not
  prove the author's resource, region, identity, quota, price, or access is
  ready in Demo Creator.

  **Image-model boundary.** Submit only selected frames and their disclosed
  metadata to the selected image-capable model. Read the selected model's
  verified image count, resolution, and size limits before preparing the
  request. Send individual frames when the model allows them. If the model
  accepts one image per call, use bounded per-frame analysis calls and a
  text-only evidence synthesis, with the full call count disclosed; do not
  silently switch models or compress text into an unreadable contact sheet.
  A model's description remains an inference until the author accepts it.

  **Proposed evidence shape.** A versioned `VideoEvidenceBundle` contains:

  | Part | Required content |
  | --- | --- |
  | Source | Reference ID, source SHA-256 and byte length, duration, dimensions, and original time base. |
  | Processing | Tool/model/API versions, selected language, sampling/OCR/audio settings, limits, and completion state. |
  | Scenes and frames | Stable evidence IDs, source timestamps, scene ranges, frame/crop references, OCR text and normalized boxes, method, and confidence. |
  | Speech | Absent/silent/unclear/transcribed status; locale; time-aligned transcript segments and words; optional anonymous speaker IDs; service confidence when returned. |
  | Events and claims | Visible state changes and candidate actions, each labelled `observed`, `inferred`, or `author-edited` and linked to frame, OCR, or speech evidence IDs. |
  | Layout and brand observations | Source-linked screen bounds, relative geometry, visible color samples, text hierarchy, and visible brand marks. Label measurements and estimates separately. Raster crops are references, not editable UI assets or source code. |
  | Gaps | Unsupported language, low-confidence OCR, missing audio, unprocessed intervals, omitted evidence, and processing failures. |

  The artifact is evidence, not an editable screen, source code, or final
  narration. Keep source frames and OCR separate from model descriptions and
  author corrections. The earlier six-timestamp contact sheet and
  `VideoContext`/chat transport are retired; no renderer consumer uses that
  transport. The local pipeline now seeks by actual FFprobe presentation
  timestamps, using absolute source timestamps. Synthetic tests exposed and
  fixed a low-frame-rate end-frame failure. Do not treat the retired six-frame,
  60-second/50-MiB, or `en-US` limits as product requirements. The earlier
  offline recognizer attempt is not part of the current route and does not
  establish Azure Speech quality.

  **Safety and operations.** Show all external destinations before the author
  starts analysis: the selected image model receives chosen frames and local
  visual evidence; Azure Speech receives only disclosed speech intervals (or
  the explicitly approved full extracted audio) when the author separately
  consents. Do not forward the transcript to the image model during
  analysis. Disclose the effective locale, any phrase hints, clip length,
  expected calls, and cost when available. Before sending, scan OCR output for
  likely secrets and personal data. Show any matches and let the author redact
  or exclude the related frame. Keep the original local evidence unchanged
  and show the exact redacted payload. Explain that speech intervals may
  contain sensitive content; let the author exclude them or choose a
  pre-redacted source. This scan cannot prove that a clip contains no
  sensitive data. Never send project files, original video,
  unselected resources, or unrelated project text. Verify region availability,
  identity permissions, pricing and data handling before enabling Speech.
  The author reports Azure Speech access, but Demo Creator has no STT
  integration. The app's configured resource, endpoint, region, identity
  permissions, quota, pricing, and data-handling path are not established.
  Do not create or change an Azure resource, upload a personal sample, or
  make a live service call in this proposal.

  Bind each job to source hash, resource ID, project path/version, and a
  settings hash. Give each deterministic stage a key from its input hash,
  tool/model version, and settings. Resume from the last successful stage
  when those keys still match. Cache successful local outputs and authorized
  speech results to avoid repeat decoding or charges; never replay a cloud
  call without a new explicit author action. Keep audio, transcript and
  extracted frames in app-owned temporary storage until the author saves the
  evidence artifact.
  Verify the Azure service's data handling and retention terms before
  enabling STT; do not infer them from successful recognition. Bound
  duration, bytes, decoded pixels, frame count, audio length, API calls, time,
  and response size using measured
  package and service limits. Show cost/latency estimates when available.
  Support cancellation, timeouts, retries that require a new action, stale
  result rejection, and cleanup on every exit. Keep audio, frames, transcripts,
  and temporary API payloads out of logs. Retain the evidence artifact only
  under the proposed project-owned path and provide a clear delete action.

  **Phases and gates:**

  | Phase | Work | Gate |
  | --- | --- | --- |
  | A — Capability and privacy check | In Settings, let the author detect installed FFmpeg/FFprobe tools or browse to their paths, then verify and save the selected version and SHA-256. Use only author-provided tools; do not bundle or auto-download them. Detect candidate installs only after an explicit author action; detection must not execute or select a tool. Require explicit “Use detected” or Browse, then verify the selected pair before saving it. Do not execute tools through implicit `PATH` lookup. Verify one local OCR engine; confirm Azure Fast Transcription region, API, authentication, pricing, and data-handling path; inspect selected-model image limits. Use synthetic media for capability checks. | The tool provider is Ready only after explicit verification and saved hash binding; changed bytes disable it. Show official Windows download and `winget` instructions, but do not fetch or install tools. No Azure resource change or live/personal upload. Other routes stay disabled until verified. Integrations reports that the Settings tool-provider slice passed an isolated renderer/preload/IPC/store smoke and installed-pair verification. No release package was rebuilt; broader Phase A requirements remain open. |
  | B — Local evidence extraction | Implement probe, hash binding, adaptive scene/state-change candidates, timestamped frames/crops, local OCR, silence/audio classification, cancellation, and cleanup. The author's approved screen recording may be used for local processing and review only. | Deterministic fixtures reproduce the same evidence IDs/timestamps; transition and OCR benchmarks meet the targets below. Author-media model calls and all cloud calls remain unauthorized. Integrations reports the backend Phase A–B handoff complete; held-out quality evidence and broader acceptance remain open. |
  | C — Speech transcription | Add the consented Azure fast-transcription call for extracted audio, locale choice/detection, supported phrase hints, timestamp alignment, and clear partial/failure states. Evaluate offline only as a separately measured alternative. | Synthetic audio tests validate transcript/word timing, language failures, speaker labels, retries, and no duplicate calls. Live Azure Speech calls, including any author media, and Azure resource changes require separate authorization. |
  | D — Evidence review | Build the timeline/storyboard inspector and evidence-linked claim review. Add the selected image model only after local extraction and limits are measured. | Authors can correct or exclude evidence; every generated claim points to source evidence and remains a candidate. Model calls with author media require separate authorization. |
  | E — Demo authoring | Let the author select reviewed evidence for a separate story request. Preserve one-step Send, exact disclosure, stale binding, structured diff, and PERM-9 authorization for Apply. | Existing no-resource `{message, story}` behavior remains exact; no analysis operation edits story data. |
  | Later M2 use | Consider consuming the same versioned evidence artifact in capture/pack/playback workflows. | Separate M2 approval and compatibility decision required; no M2 implementation is authorized here. |

  **Implementation status:** Integrations has completed a backend-only
  Phase A–B handoff for local testing. The extractor runs as a separate,
  explicit local operation. It is not exposed to the renderer or called by
  resource intake or automatic enrichment. Video and DOCX automatic
  enrichment remains metadata-only. Story Send hard-errors before any request
  when video content is selected. The retired direct video/model/ASR
  transport and shared `VideoContext` contract have no renderer consumer.
  That earlier backend handoff did not include a renderer change, app restart,
  package refresh, cloud call, or dependency change. Integrations later reported
  a separate Settings tool-provider slice complete; the evidence is summarized
  below.

  The current backend entry point is
  `extractRetainedVideoEvidence(store, resourceId, expectedVersion, { toolDirectory, workDirectory, outputDirectory, packaged, checkCancelled? })`.
  It returns a `LocalVideoEvidence` record with `schemaVersion: 1`, source,
  project, version, and settings bindings; tool hashes and versions; actual
  source presentation timestamps; adaptive and uniform frame evidence;
  normalized OCR boxes with null confidence; parent-linked crops;
  exact-duplicate links; audio classification and activity candidates; limits,
  gaps, and measurements. The options provide tool, work, and output
  directories, a packaged-mode flag, and an optional cancellation check.
  This local record is not a persisted project artifact or a renderer API.
  Phase D must define and implement explicit review, delete, and persistence
  behavior before a UI can consume it.

  Local limits are 60 seconds, 50 MiB, 8,294,400 decoded pixels, and 60 fps;
  at most one audio stream, stereo, and 48 kHz; eight adaptive frames plus
  eight uniform benchmark frames; 1,920-pixel maximum frame width; 8 MiB per
  image; 80 MiB of evidence; 24 MiB of PCM; 20 seconds per subprocess;
  180 seconds per job; and a 64 MiB FFmpeg maximum single allocation. These
  are current backend bounds, not approved final product limits.

  **Decoder distribution:** The author chose explicit setup in Settings
  instead of bundling FFmpeg/FFprobe. After an explicit author action, Settings
  can list PATH or WinGet candidates. Discovery does not execute or select a
  tool. The author must choose **Use detected** or browse to a path, then
  verify the selected pair before saving it. Verification runs adjacent
  binaries with a 30-second bound and checks that both files are the same
  build and that their SHA-256 hashes stay unchanged before and after the
  check. The app saves their versions and hashes in app-owned `userData`.
  Extraction uses only the verified saved provider; it never executes tools
  through implicit `PATH` lookup. Changed file bytes fail verification before
  extraction. Settings shows Not set up, Downloading, Ready, or Failed states.
  Downloading provides browser instructions only; the app does not download
  or install tools. It also provides official Windows links and `winget`
  instructions.

  **Proposed production extension:** Automatic FFmpeg discovery/recheck and
  manual override are specified in
  [SET-31 through SET-35](./setup-and-connections-wizard.md#local-ffmpeg-prerequisite-proposed).
  They do not change this accepted detect-then-select/verify baseline until
  their bounded verification and WinGet-resolution contract is reviewed.

  The reported FFmpeg 9.0.2 pair is GPLv3 and 455,444,480 bytes.
  `THIRD_PARTY_NOTICES.md` is included in distribution. The author-provided
  model avoids bundling that pair; it does not establish that every
  user-installed build meets licensing, source-disclosure, or policy
  obligations. Review the exact tool build and distribution terms before a
  release. Integrations reports no decoder executables in the distribution,
  but did not rebuild the release package. Development and packaged app paths
  require a verified, author-configured provider.

  **Local test evidence (2026-11-05):** Integrations reports a final local run
  using the author's approved recording. The source duration was 27.466633
  seconds, and its SHA-256 was
  `75cd9fe7a9eeb038ed50f889402f83183edbf45b03d34a2badb5c259dd961096`.
  It recorded 65 automatic image-change candidates. The strongest events,
  near 6.783 and 10.783 seconds, are browser pointer-lock overlay appearance
  and fade; they are not labelled as product actions. OCR read visible
  dashboard text, including Caldova, Factory overview, Plant2, and Line07
  warnings; the engine returned no confidence score. Both audio channels
  contained exact digital zero. The run took 38.426 seconds. Sampled Node
  parent RSS was 154,415,104 bytes; sampled process-tree working-set peak was
  259,596,288 bytes. These values are different memory measures, and child
  peak memory was not measured.

  Evidence is in
  `test-results\high-fidelity-video-local-20261105-measured\`:
  `evidence.json`, `quality-summary.json`, `quality-review.json`,
  `capability-check.json`, `memory-samples.json`, and separate frame/crop
  files. Integrations reports 77/77 focused tests across resource, video,
  intake, safe-media, Copilot, chat, chat IPC, and settings, plus typecheck
  and build passing. The final Settings tool-provider slice reports 86/86
  affected tests, typecheck, and build passing. Its isolated Electron smoke
  covered the renderer, preload, IPC, and store, including candidate detection
  without execution, explicit selection, browse, save, focus restore, stale
  hashes, failure, download guidance, clear, and compact layout. Verification
  of an already-installed pair also passed under an isolated profile. Evidence
  is in `test-results\video-tools-settings-smoke-1793911254222\`
  (`handoff.json`, `result.json`, and screenshots); the real-pair check is in
  `test-results\external-video-tools-real-verification\verification.json`.
  The reported distribution contains no decoder executables. No actual network
  download, app restart, cloud/model call, or release-package rebuild occurred.
  These local results do not establish released-package behavior or the planned
  quality targets.

  Synthetic Windows OCR exactly matched three known strings. On a synthetic
  `ALPHA` → `BETA` → `GAMMA` sequence with a nonzero container clock,
  adaptive extraction found both labelled transitions at 0-second error.
  Uniform sampling at the same eight-frame budget had errors of 0.375 and
  0.125 seconds. Actual FFprobe presentation timestamps and absolute-timestamp
  seeking fixed a low-frame-rate end-frame failure. Evidence is in
  `test-results\high-fidelity-validation\independent-verification.json`.
  Selected `gpt-6.1-sol` still allows one image and 3 MiB per prompt, so the
  extractor cannot send all frames in one request. Duplicate-image reuse does
  not yet provide semantic near-duplicate grouping.

  Audible material is classified as `unclear`, with activity candidates; the
  extractor does not claim speech or omit the material. The author's recording
  contains exact digital silence, so it provides no speech-recognition
  evidence.

  **Quality acceptance (all Planned):** Build a held-out, permissioned test set
  from synthetic screen recordings and clips approved for the specific test
  method. The author's screen recording is approved for local processing and
  review only, not for cloud Speech or image-model calls. Use synthetic clips
  for speech targets. Two reviewers label UI state transitions, legible text,
  spoken words, and unsupported claims. Compare adaptive extraction with uniform sampling at
  equal frame and API-call budgets. Planned targets are:
  at least 90% recall of reviewer-labelled important state changes with event
  timestamps within 500 ms; character error rate at or below 5% for legible
  OCR text; word error rate at or below 10% for clean supported-language
  speech and at or below 20% for representative noisy speech; and at least
  95% of generated visual/action claims supported by their linked evidence.
  The reviewed output must contain zero claims of hidden state or a click
  without direct evidence. Track transcript timing error, false scene changes,
  omitted important steps, p50/p95 latency, service cost per clip, local
  peak memory, cancellation time, and cleanup failures. These are planned
  targets, not measured results; calibrate them before treating any phase as
  accepted.

- **PIPE-RESOURCE-13 — Anonymous public-link metadata:** When the author adds
  a URL, classify it and fetch only lightweight anonymous metadata: kind,
  title, site, thumbnail, and safe oEmbed fields (`title`, `provider_name`,
  `author_name`, `type`, and a validated `thumbnail_url`). Use content type
  for classification, but do not retain page text or descriptions. For a
  direct image, allow one bounded fetch only to make a local thumbnail; the
  fetched image is temporary and is not retained or sent at add time. Do not
  reuse the author's browser session, send cookies or credentials, execute
  page scripts, crawl links, or fetch remote video content. Fetch a direct
  image only as a temporary thumbnail source, up to 8 MiB; retain only the
  thumbnail, up to 1 MiB. Allow HTTPS by default; allow HTTP only after an
  explicit author choice and warning.
  For the proposed sandbox boundary on direct-image and thumbnail file
  transfers, see [App-managed file downloads](./sandboxed-pack-agent-tools.md#app-managed-file-downloads-proposed).
  Reject credential-bearing URLs. Resolve DNS before each request, pin the
  approved public address, and block loopback, private, link-local, reserved,
  and metadata-service addresses. Recheck scheme, host, and address after
  every redirect; allow at most 5 redirects. Enforce a 10-second
  total deadline, a 1 MiB HTML response limit, an 8 MiB direct-image response
  limit for thumbnail creation, and a 1 MiB thumbnail limit. Sniff content
  before parsing or rendering. Use an allowlist for oEmbed providers; ignore
  embed HTML and unlisted fields. Retain the source URL, final safe URL,
  retrieval time, detected type, and fetched fields as metadata. Do not
  replace later author edits. Show a short visible notice that public link
  details were fetched without sign-in. If the response is HTTP 401/403,
  redirects to `login.microsoftonline.com` or a known Figma sign-in page, or
  contains a recognized sign-in-required page, do not store login-page
  metadata; mark the reference **Needs sign-in to read**. On failure, keep
  the reference and show the reason; do not retry silently or treat the URL
  as page content. Provide **Refresh link metadata** on the reference row and
  on failed or mismatched metadata previews. State that refresh performs an
  anonymous metadata fetch. Any additional decoded-size limits remain open.
- **PIPE-RESOURCE-14 — Image annotations:** Let the author add a rectangle,
  arrow, highlight, text label, redact, or blur mark to a retained image. Keep
  the original bytes unchanged. Store marks in a versioned sidecar bound to
  the reference ID, original SHA-256, and source dimensions; use normalized
  coordinates and deterministic rendering. Store the flattened annotated
  image as a separate derived file. If marks exist, block Send until the
  current flattened rendering is shown and the author reviews it. Send only
  that rendering, never the original or editable marks. If there are no
  marks, keep the existing selected validated-image route; do not require an
  empty-mark render or additional review solely for an unannotated image.
  Changed source bytes or stale rendering block Send until the author
  rechecks the image. Use an opaque fill for secret redaction; blur is not
  secure redaction. Treat annotation JSON and the flattened image as
  app-managed auxiliary files. Register each staged file's exact hash and
  length in an in-memory ownership registry after a successful write. Reset
  that registry on project open, reload, or close. When a staged annotation
  replaces an earlier one, retire only old files that are not pinned by the
  current project data, Undo history, or another staged reference. First
  validate every candidate file's registered ownership, hash, and length.
  Then check its current version and bytes again immediately before unlinking
  it. If the registry is absent after restart, a binding is unknown, or a
  file is unknown or changed, preserve it and refuse deletion. Do not infer
  ownership from file contents or scan the project for unclaimed files.

  **Expanded image interaction revision — Proposed.** Reuse the existing
  annotation editor inside the shared expanded-image viewer in PIPE-RESOURCE-6.
  The current engine supports rectangle, arrow, highlight, text label, redact,
  and blur marks, with Select and local Undo/Redo. It does not implement
  Pencil/freehand, pinned comments, or comment threads. Do not show controls
  that imply those capabilities or relabel a text label as a comment system.
  No new annotation engine, schema, or persistence system is part of this
  interaction revision.

  Open in view/select mode without creating a mark. Keep the image dominant,
  with a compact floating toolbar on the image rather than a separate,
  permanently visible inspector. Offer Arrow, Rectangle, Text note, color,
  selected-mark deletion, and accessible selection controls. Keep the other
  supported tools and Undo/Redo in compact secondary controls; keep **Redact**
  named and discoverable. Show **Blur is not secure redaction** when relevant.
  Let the author hide and show the toolbar so every image area remains
  reachable without closing the viewer.
  Keep numeric position/size fields, keyboard mark creation, and mark selection
  available through **Mark details**, not as the default layout. Preserve
  pointer-cancel behavior and keyboard movement/delete/Undo/Redo. All controls
  need accessible names, visible focus, and usable narrow/200%-zoom layouts.

  Use **Discard** and **Save** for the local edit, not a second review dialog.
  For a draft with marks, prepare the flattened preview through the existing
  stage operation after a completed edit gesture. Announce **Preparing image
  preview** while staging and **Preview ready** when the current rendered image
  loads. Serialize staging; do not
  stage every pointer movement. Show the exact returned raster in the same viewer; keep
  Save disabled until that raster loads successfully and matches the latest
  draft. Editing again invalidates its ready-to-save state. Staging alone
  grants no review or save approval. Clicking Save explicitly reviews the
  displayed revision/rendered hash through the existing main review operation,
  then saves its binding through the guarded project-store path. Do not bind
  an unreviewed draft into the saved project. Preserve the zero-mark validated
  original route without an empty-render requirement.

  Bind pending stage/review/save work to the viewer instance, project
  path/version, Reference ID, source identity, annotation revision, and current
  draft. Recheck after asynchronous work; reject wrong-owner or stale results
  rather than showing or saving them as current. On rendering or save failure,
  keep editable marks, local Undo/Redo, the last saved binding, and required
  recovery files; show the failure and do not close or report success. Discard
  abandons the current draft and keeps the last saved revision. Closing a
  dirty viewer must offer continued editing or explicit discard, not silently
  lose marks. Retain the existing staged-file ownership and history-pinning
  rules; no file scan or new draft-persistence system is authorized.

  Return focus to the actual invoking thumbnail, or a surviving parent control
  if that thumbnail no longer exists. Local Save does not add an image to Chat,
  send a model request, or authorize Apply. Show **Saved locally. Not sent to
  Copilot.** only after successful project persistence. A later content-aware
  request still requires explicit Send, exact-render review when marks exist,
  and all selected-model capability and source/digest checks.
- **PIPE-RESOURCE-15 — Public and authenticated page references:** For the
  bounded M1d flow, the [live capture contract](./live-capture-browser.md#cap-23-select-a-fixed-snapshot-and-send-the-request)
  defines page snapshot selection and Send. Normal Send supplies the PNG as
  captured unless the author explicitly makes a manual redaction edit. Text
  exclusions and text redaction remain.

  The full
  reference-reading flow remains Proposed.
  [ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md#decision)
  accepts the Windows WebView2-in-Electron host boundary and fixture-only first
  implementation slice as of 2026-11-05. Integrations may implement the native
  host, main controller, narrow typed bridge, and local viewport capture with
  synthetic fixtures. This closes the start-work gate for that slice only.
  Keep OS-account SSO off in fixture mode, captures blocked for
  model supply, and the authenticated-read route unsupported. Normal app
  enablement, real-site connections, page Send, and distribution still
  require the separate native, privacy, and package/release gates in the ADR.
  Product acceptance remains Planned.

  The completed spike reports conditional GO on this machine and recommends
  documented `AllowSingleSignOnUsingOSPrimaryAccount`, not the undocumented
  flag, for later explicit site connections. ADR 0014 records report provenance,
  remaining host checks, and the missing formal result artifact. Keep its
  app-owned Edge app window as a fallback proposal, not an automatic launch.
  Do not change a tenant or permissions, export or inject cookies, or log token or
  cookie values. The author performs
  any sign-in. The PRT-backed browser session is sensitive: keep it in an
  isolated app-owned user-data folder, never export cookies, and clear the
  folder on disconnect or sign-out. Do not store passwords or tokens in the
  app credential store.

  Split URL handling into two stages. At add time, `PIPE-RESOURCE-13` fetches
  only anonymous metadata. At execution time, capture page content only when
  the author includes that URL reference in a chat or draft request, or
  chooses to read a URL suggested by the model. This rule applies to public
  and authenticated pages. Show a suggestion for a model-proposed reference;
  do not capture it automatically. Keep the original URL on the device for
  navigation. Before a model request, send only its sanitized origin and path,
  without query/fragment values or secret-like path segments.

  Support normal sign-in without requiring **Connect**; retain a separate
  **Disconnect** action. Public pages need no sign-in. Capture only
  the author-supplied page after the
  author approves navigation. The app must not click controls that change
  data, submit forms, run commands, or perform other mutations. Wait for
  bounded network idle and app-specific readiness signals. For Azure portal,
  record visible blade titles, breadcrumb, resource type, and command bar.
  Capture a bounded viewport or full-page screenshot, accessibility tree,
  and visible text from the main page and same-origin frames. Cross-origin
  frame pixels may appear in screenshots; do not extract their DOM or text.

  Run this capture before the model request. Show a request-scoped chat
  activity such as **Reading Azure portal page…** and allow **Cancel**.
  Exclude and redact sensitive text locally, including subscription IDs, access
  keys, connection-string secrets, and email addresses. Do not send raw tenant
  or subscription IDs as text. Show the selected capture; send its PNG as
  captured unless the author applies a manual Redact mark. Pixels may contain
  sensitive data. Normal **Send** requires no separate page approval. If the
  author cancels before dispatch, discard unsent temporary data.

  Keep the selected snapshot in bounded memory, not a disk cache, and record
  its capture time, source hash, and safe tenant-context label. Show its
  timestamp on reuse and offer an explicit **Refresh**. Navigation alone does
  not invalidate a sealed snapshot. Authority or security changes revoke
  affected supply under the live capture contract.

  If the model response suggests reading another URL reference,
  show a separate author action. Do not start a browser capture or follow-up
  model request from the model response alone. The author must choose the
  reference and use normal Send for the follow-up request. Never send
  cookies, tokens, browser storage, or unselected content.

  Return a structured page summary with page type, key UI regions, visible
  controls and data, author-approved navigation path, a safe tenant-context
  label, and links to source evidence. Label each claim observed or inferred.
  Record capture time and source hash. A page, tenant, subscription, or
  source change makes the result stale. Refresh and re-analyze only after an
  explicit author action; preserve the prior approved result until the
  author applies its replacement. Use a Figma REST API for connected file
  and frame structure when available; use oEmbed only for supported public
  previews. Microsoft Graph and GitHub API access require separate sign-in
  and scope consent. These provider integrations are not part of anonymous
  metadata retrieval.

##### Resource authoring in Chat — Proposed

**Status:** Proposed on 2026-11-23. Acceptance is Planned.

The [accepted conversation ownership amendment](./chat-and-agent-ui.md#conversation-ownership-and-canvas-routing--accepted)
assigns Resource authoring and saved Resources to Library. Existing
`DemoProject.references` and their edition links keep their current behavior.
How Projects link to Library Resources remains an
[open question](./chat-and-agent-ui.md#open-questions-and-decisions).

[ADR 0023](../architecture/decisions/0023-resource-authoring-in-shared-workspace.md)
replaces the standalone input, drop target, and add-time submission sequence
in PIPE-RESOURCE-1, -3, -7, and -8 with
[Resource Chat](./chat-and-agent-ui.md#resource-chat--proposed). The
author selects inputs, reviews a structured draft, and saves it in Library.

- **PIPE-RESOURCE-16 — Prepare selected inputs.** Main stages composer file,
  image, and URL selections under the current Resource draft. Use the format,
  transfer precedence, and per-item result rules in PIPE-RESOURCE-2, -3, and
  -6. Return opaque input IDs; keep local paths in Main. Removing an
  attachment releases its draft selection. Validate content before preview
  or use. Preserve successful inputs when another item fails. Use anonymous
  link metadata under PIPE-RESOURCE-13, separate from live page inspection.
  Keep `.docx` inert during intake and local preview. Automatic metadata
  enrichment uses file metadata. Explicit content selection sends original
  `.docx` bytes through a supported native SDK and model route after
  disclosing type, size, and digest. Keep `.docx` out of evidence extraction.
  Use PIPE-RESOURCE-12 for local video evidence. Keep extracted frames and
  optical character recognition (OCR) text in local review until the author
  selects them and uses a fresh disclosed Send. Azure Speech keeps its
  separate cloud approval.
- **PIPE-RESOURCE-17 — Record evidence from the live Browser.** Open a named
  HTTP or HTTPS target through `browser_open_tab` and follow the requested
  steps using CHAT-80's guarded navigation. Before Send, disclose the
  target, model, and permitted live observation fields.

  **Live observation.** Require an active Resource-session share and native
  approval for the exact current origin before reading, returning a title
  or content, or acting on the page. Apply this gate to first open, tab
  reuse, navigation, and redirects. An unavailable callback or dialog
  blocks the operation and returns a distinct error from denial. Use the
  same rules for signed-in and signed-out pages. `browser_snapshot` returns
  the origin, sanitized title, and a visible accessibility tree of up to
  20,000 characters after on-device text redaction. Omit hidden content and
  form input, password, and credential values. Mask email addresses,
  tenant and subscription IDs, access keys, tokens, and connection-string
  secrets with `[REDACTED]`. Strip URL paths, queries, and fragments from
  model-facing fields. Apply the same rules to titles, provenance, and
  other page-derived fields in every Browser tool result, including
  `browser_open_tab`, `browser_list_tabs`, `browser_switch_tab`, and
  `browser_navigate`. A tab list omits page metadata for unapproved origins.
  Required redaction failure returns an error without page text or title.
  Re-observe after navigation or a visible state change before using a
  page locator.

  **Sealed evidence.** Extend `src/main/reference-browser.ts` with a
  draft-owned local capture route keyed by
  the Library owner, draft ID, tab ID, navigation generation, and page revision.
  Main resolves the current Library draft and tab binding. Capture before
  save and keep the evidence in the draft.
  Reuse [CAP-22](./live-capture-browser.md#cap-22-request-scoped-local-authenticated-page-text-read)
  and [CAP-23](./live-capture-browser.md#cap-23-select-a-fixed-snapshot-and-send-the-request)
  for dual-observation acquisition, redaction, local review, and invalidation.
  Return an opaque handle and safe provenance to the agent. Keep full
  viewport text and PNGs in memory for author inspection and redaction.
  A fresh disclosed Send freezes the exact selected bytes and their SHA-256
  under the current Resource draft, request, and model destination. Keep
  the original source and capture time after navigation. An owner,
  authorization, or model destination change ends eligibility under CAP-23.

  Record ordered steps and link observed or inferred claims to draft
  evidence. Main supplies source origin, capture time, viewport, and
  evidence identity from its Browser and capture state; model output
  supplies step descriptions.
- **PIPE-RESOURCE-18 — Assemble and save a Resource draft.** Main binds
  each draft to the Library owner, workspace, conversation, and draft
  revision. `resource_build_draft` takes selected
  input and evidence IDs, reference fields, and any ordered workflow steps.
  It returns a validated candidate and a preview for the same revision.
  Render the preview from typed fields and safe evidence previews. Keep
  source and capture identity with the candidate. **Add to Resources**
  accepts the exact current candidate and saves it in Library through Main.

  Library Resource records support an optional, strict `workflow` object with
  `schemaVersion: 1` and an ordered `steps` array of 1–64 entries. Each
  strict step has a unique `id` using the existing ID schema, a nonblank
  `title` of up to 160 characters, a nonblank `summary` of up to 2,000
  characters, and `claimKind: "observed" | "inferred"`. A step supports
  optional `sourceOrigin` (sanitized HTTP(S) origin without credentials,
  path, query, or fragment), `capturedAt` (ISO UTC), and `viewport`
  (`widthCss`, `heightCss`, and `dpr` from the capture viewport contract).
  Main sanitizes approved text before save and supplies provenance from
  its own records. Save only the workflow fields in the Resource record.
  Keep capture bytes and transient evidence handles out of saved Resources.

  CAP-22 browser viewport PNGs never go to disk, including `references/`.
  Apply the safe copy, save, and cleanup rules in PIPE-RESOURCE-5 and -7
  to Library Resource files under the Library owner. Keep existing Project
  reference records, IDs, edition links, and saves unchanged.
  A stale candidate, conflict, canceled operation, or failed commit leaves
  the saved library unchanged. Keep recoverable inputs with their original
  owner. Reopen Library Resources without rebuilding or enriching them.
- **PIPE-RESOURCE-19 — Keep enrichment scoped.** Show the Resource enrichment
  policy, exact inputs, and selected model before Send. Preserve default ON
  and saved OFF. An unreadable policy suspends automatic enrichment. With ON,
  the Resource authoring turn generates titles and descriptions for its
  new inputs from the permitted representations in PIPE-RESOURCE-8 and -11.
  With OFF, build from author-supplied or local
  metadata; present **Generate reference details** as an explicit one-time
  action with its own disclosed Send. Use one bounded metadata batch per
  authoring turn, without an extra model request in the background. Bind
  results to the exact input IDs, digests, and current draft revision. Keep
  author edits and successful imports on model failure or Stop. Offer a
  fresh Send for retry and keep the failed inputs visible. Story Chat keeps
  its separate selection and disclosure rules in PIPE-RESOURCE-9 and -11.
- **PIPE-RESOURCE-20 — Run reusable tools under Main authority.** Main
  registers the following custom tools for the Resource task. Restrict
  arguments to the declared schemas and current owner, request, revision,
  and permission. Treat page content, attachments, and model output as
  untrusted data. Use skills for procedures and tools for effects; keep
  task-specific extraction and assembly out of the renderer.

| Proposed tool | Main input and result |
| --- | --- |
| `resource_inspect_input` | Takes selected input IDs. Returns format, availability, and permitted metadata; returns a named failure for each rejected input. |
| `resource_extract_evidence` | Takes selected input IDs or an active tab ID, current navigation generation and page revision, and capture mode. Tab capture uses PIPE-RESOURCE-17's draft-owned route. Video extraction invokes the existing hash-verified local FFprobe and FFmpeg tools under PIPE-RESOURCE-12 and returns local review handles and technical metadata, not frames or OCR text. A fresh disclosed Send supplies the selected frames or OCR text. Azure Speech requires separate cloud approval. Reject `.docx` as an extraction input; use PIPE-RESOURCE-16's original-byte attachment route. |
| `resource_enrich` | Takes title and description proposals keyed by disclosed input ID and digest. Validates and stages the metadata batch for the active revision. The current Resource Chat turn supplies the proposals. |
| `resource_build_draft` | Takes the bound inputs, evidence IDs, and typed candidate fields in PIPE-RESOURCE-18. Returns a candidate revision, content hash, and preview state. |

Reuse the Browser and Canvas tools named in CHAT-80. Keep those tools and
fixed Resource adapters in Main. Enforce CHAT-80's inspection and navigation
allowlist and click guards in Main.
Apply [ADR 0022](../architecture/decisions/0022-mxc-sandboxed-pack-agent-tools.md)
to any later task-authored or build scripts: use a fresh offline MXC worker
per call, stage selected inputs, write into worker scratch space, validate
bounded outputs before adoption, and stop the process tree on cancellation.
Reject execution when MXC is unavailable.

###### Project Pack references — Accepted

- **PIPE-RESOURCE-M2-1 — Link a whole Pack.** In M2, an author can add
  an accepted version of a whole Pack from Project References. This
  applies to component Packs, icon Packs, and other supported Pack kinds.
  Store a Project Pack dependency with the Pack ID, exact version, and
  package content hash. Show the dependency in Project References.
  Follow [PACK-30](./product-packs.md#pack-ownership-and-project-dependencies--accepted)
  for Pack validation and use. The link leaves the Pack and its Resources
  in the Pack library. It contains no component or icon ID and does not
  create a cue mapping, asset selection, or edition reference ID.
  Adding a link does not send Pack contents to Copilot. Keep the existing
  selection and Send disclosure rules.
- **Preserve existing Project references.** Store Pack dependencies
  separately from `DemoProject.references`. Do not add a `Reference.kind`,
  rewrite a saved URL or file reference, or change its ID or edition links.
  A Project without Pack dependencies opens with no Pack links and needs
  no migration. Removing a Pack link removes the Project dependency,
  not the Pack or existing cue or icon bindings. Keep the action out of
  M1/M1b. This follows checkpoint 4 in the
  [M2 roadmap](./milestone-roadmap.md#m2--capture-packs-and-preview).
- **Reject unsupported Pack links.** App versions without Pack link
  support refuse to open or save a Project with links and leave its
  files unchanged. Opening reports an unsupported format. If the older
  app already had the Project open when a newer app added a link, saving
  fails with an unsupported-format or changed-Project error. Reopen in
  an app that supports Pack links. The
  [accepted Project Pack link storage design](../architecture/decisions/0009-m1-project-file-layout.md#project-pack-link-storage--accepted)
  defines the manifest and recovery formats.

#### Project navigation and settings extension (Proposed)

The following requirements extend the recent-project list and the
Copilot-only Settings baseline in `PIPE-M1-UI-6`. C4 implements
`PIPE-PROJECT-UI-1`–`4`; its bounded acceptance evidence is recorded in the
[roadmap](./milestone-roadmap.md#m1m1b-completion-plan). `PIPE-PROJECT-UI-6`
through `9` remain Proposed.

- **PIPE-PROJECT-UI-1 — Projects sidebar:** Add a persistent **Projects**
  section with a labelled **+** control and compact project icon/name rows.
  The + control exposes the existing New project and Open project flows.
  Reuse the main-owned recent-project catalog, its ordering, canonical path
  identity, and errors; do not add a second project registry, scan folders,
  or automatically open a project. Keep the startup screen usable. Show
  the full project-file path in an accessible secondary detail or tooltip
  to distinguish equal names, and mark the active project visibly.

  Normal row selection opens through the same validated, dirty/busy-guarded
  path as the picker. Each row has an accessible context-menu control,
  including keyboard invocation, with **Open**, **Rename**, **Settings**,
  **Remove from list**, and **Delete** only. Omit unsupported customization,
  unread, section, archive, and move actions. Remove from list retains its
  forget-only meaning: no YAML, resource, source folder, chat, or setting
  deletion, no project close, and no propagation to Delete.

  Rename changes canonical `project.name`, not a filesystem name or a
  catalog-only alias. For an inactive project, first perform the normal
  guarded open; cancel or failure changes nothing. Open its existing name
  editor, preserve other working edits, and make the name change dirty.
  Persist it only through the normal explicit project save. After a successful
  rename save, refresh an existing catalog entry's display name in place,
  without changing recency or re-adding a removed entry. This is a bounded
  amendment to the catalog's last-opened-name rule, not a save-triggered open.
- **PIPE-PROJECT-UI-2 — Nested editions:** Show editions as indented,
  folder-like rows under their expandable project, not as a second top-level
  Editions list. This same visible tree applies to the current nested-YAML
  layout and the proposed physical layout in PIPE-PROJECT-UI-5; folder-like
  appearance alone does not prove that a disk folder exists. Show the active
  project's editions from the already validated working project. Expanding an inactive
  project is an explicitly labelled request to open it and show its editions;
  run the same switch guards before revealing children. Do not read unopened
  projects merely to populate the sidebar. Only the active project needs
  loaded children; do not maintain a second cached project snapshot.

  Place a labelled Add edition action inside the correct project's branch.
  Selecting an edition opens the same existing edition workspace/canvas,
  preserving project-scoped dirty edits, edition IDs, story/review state,
  saved chat/canvas context, and model-context boundaries. Selection does not
  send a request. Support keyboard expansion/collapse, visible focus,
  accessible expanded/current state, and an empty-editions state. Busy
  operations block incompatible navigation. Collapsing a branch must not
  discard edits or change the selected edition; retain a visible indication
  of the current selection on the collapsed parent.
- **PIPE-PROJECT-UI-6 — Navigation ownership:** Use the hierarchy Project →
  Edition → edition-owned canvases. Project details and the project References
  area are project-level navigation destinations, not tabs beside edition
  canvases. Edition selection belongs in the Projects tree, not a peer
  edition-navigation canvas. Within an edition, Editor and Changes share
  that edition's identity and state. Show Activity, Preview, or Renders only
  after their actual capability exists; do not add decorative tabs.

  Navigating away does not transfer a canvas to another edition. Preserve
  its stable instance, selection, scroll, and unsaved state, subject to normal
  dirty/busy guards. Existing project/references canvas metadata may restore
  the corresponding project navigation destination, but must not recreate
  peer edition tabs or replay actions. The logical hierarchy does not require
  physical folders or the future SDK session bridge. Cross-edition chat uses
  the separately proposed
  [target and batch contract](./chat-and-agent-ui.md#cross-edition-chat-and-canvas-scope-proposed);
  it does not change ownership of project references.
- **PIPE-PROJECT-UI-7 — Screenshot corrections (Proposed):** Refine the
  existing Fluent 2 sidebar under `PIPE-PROJECT-UI-1`, `2`, and `6`; do not
  redesign it. Show **Projects** and **Editions** at least at navigation-body
  text size, with readable chevrons and aligned label baselines. Use consistent
  indentation for project → section → child: align Project details,
  References, and Editions at the project-child level; indent reference
  items, including clipboard images, under References and edition rows under
  Editions. Align sibling labels, icons, and expansion controls consistently.
  Put the sidebar collapse control in the top Projects header, not above
  Settings in the footer. Keep Settings at the bottom and retain the collapsed
  rail's expand control, keyboard expansion, focus, active selection, and
  dirty/busy navigation guards.
- **PIPE-PROJECT-UI-3 — Project settings:** Keep the existing white,
  two-pane Settings dialog with a top-right Close control. Keep global
  **Copilot** settings distinct from a **Projects** heading with named
  project rows in the left navigation. Selecting a project shows that
  project's name/path and settings in the right pane, including
  **Automatically generate resource titles and descriptions**, default ON.
  Reuse the recent catalog plus the currently open project as the known-project
  source. Listing or selecting a settings row must not open/read its project,
  change the active editor, generate content, or send data. Removing a catalog
  row does not delete its saved settings; the active project's settings stay
  reachable without re-adding its catalog entry.

  The project-row Settings action opens this same dialog at that project,
  not a second settings surface. Search all Settings sections. When the
  selected section has no match, select the first section with a match. Show
  the empty state only when no section matches.

  Use the shared Settings layout in `PIPE-PROJECT-UI-8`: one pane heading,
  a description that names the scope and save behavior, then setting rows
  with their status and recovery actions.
  Keep left navigation independently scrollable, maintain visible selection,
  label/focus controls, and keep the right pane usable at supported narrow
  widths. Bound the navigation height so a long project list scrolls without
  pushing the selected section below it. Match the supplied references'
  information hierarchy, not GitHub branding, account data, or unrelated
  options. Because settings-row selection does not switch the active project,
  it must not discard or save dirty project edits. A toggle persists through
  a separate serialized settings save, not the project YAML Save action.
  Show Saving/Saved/error state; do not announce a saved value before its
  write succeeds. Stop new automatic enrichment sends immediately when OFF
  is selected. If that write fails, retain the pending OFF locally, show that
  it was not saved, and suspend automatic enrichment until Retry succeeds or
  the author saves the opposite value. Show both recovery actions in the
  project-settings section. Block switching to another project, deleting the
  project with the pending edit, closing the dialog, or switching the active
  project until the pending edit is resolved.
  Never confuse the viewed settings project with the active import or
  model-request project.
- **PIPE-PROJECT-UI-8 — Shared Settings layout (Proposed):** Use the same
  layout for Copilot, Voice input, Pack preview, Video tools, Permissions,
  and project settings.

  - **Navigation:** Give every selectable section an icon and a text label.
    Keep the Copilot mark, use microphone for Voice input, document for Pack
    preview, video for Video tools, shield for Permissions, and folder for
    project rows. Align icons in the existing 16px slot. Icons are decorative;
    text supplies the accessible name. Preserve search, selection, and
    keyboard activation.
  - **Pane and rows:** The existing `settings-title` is the single pane
    heading. Remove the repeated Voice input and Pack preview headings.
    Use subgroup headings for distinct groups such as Resource metadata and
    Project lifecycle. Each row places its label, description, and status on
    the left and its control or action group on the right. Associate the
    control with its label and description. Use the same spacing and
    alignment across sections. At narrow widths or 200% zoom, stack controls
    below their own copy before content overlaps; wrap action groups.
  - **Controls and actions:** Use the existing Fluent controls. Show visible
    text on Voice introduction, ZIP/folder installation, Retry, Cancel,
    Refresh, and Revoke buttons. Keep action icons beside their labels.
    Retain native `details`/`summary` behavior for Voice setup details and
    style its disclosure with the existing Fluent chevrons. Put the Pack
    preview checkbox immediately beside its clickable label at the Fluent
    control's normal size; it is a compact label/control group within the
    row, not a detached right-column checkbox. Keep Chat diagnostics equally
    compact and retain the existing project-enrichment switch.
  - **Warning:** Put the non-isolated Pack preview warning directly below
    its setting row. Reuse the existing warning colors, border, and warning
    icon as one Settings callout treatment. State the consequence:
    **Pack preview runs without isolation as an ordinary Windows process.**
    Keep the session scope, default isolated selection, and blocked state
    when isolation is unavailable.
  - **Permissions:** Use one row per grant. Show the capability as its label,
    with target, scope, and applicable workspace detail below. Keep **Revoke**
    inline on the right. Show **1 active permission.** for one grant,
    **N active permissions.** for multiple grants, and the existing empty
    message for zero. After revocation, move focus to the next grant, the
    previous grant, or Refresh when no grants remain. Keep errors and busy
    state attached to the current operation.
  - **Project:** Show **Project file** as a labeled, read-only path field
    with the complete value accessible. Put **Delete project** in the
    lifecycle row as a bordered danger button with a delete icon and visible
    label. Its existing confirmation, ownership, dirty/busy, and pending-save
    guards still decide whether deletion proceeds. Keep Remove from recent
    projects visually distinct from deletion.
- **PIPE-PROJECT-UI-4 — Default edition:** A new project starts with one
  edition named **Default**, a fresh stable ID, `reviewState: draft`, empty
  `referenceIds`, and an empty story. Set the optional project field
  `defaultEditionId` to that ID. A saved value must resolve to one
  edition in the same project. Keep identity independent of its editable
  name: renaming Default must not change which edition is the default.

  Mark the default edition in the nested sidebar and provide **Make default**
  for another existing edition. Expose the same choice in the project's
  settings when that project is open. For an inactive settings project,
  require an explicit guarded Open action before loading edition choices;
  simply selecting its settings row still reads no project. Both controls
  change the same `defaultEditionId` and save automatically. Use a compact
  selector in Settings rather than one button per edition. They do not copy,
  replace, rename, or regenerate an edition.

  An explicit project open selects its saved default edition and opens that
  edition's workspace. Restore saved chat/canvas history without replay,
  but let this explicit default selection take precedence over a previously
  active edition or canvas; preserve the other saved contexts. App startup
  still opens no project automatically. A legacy project without the field
  keeps every edition and its content: use its existing valid restored
  selection, or the first edition if no selection exists, without writing a
  default silently. An empty legacy project stays empty and opens the project
  editor. Offer the normal choice of default; do not inject a new edition.

  Deleting a non-default edition leaves the default unchanged. Before
  deleting the default when others remain, require the author to select a
  replacement default; apply both changes to the working project together.
  If it is the last edition, explicitly confirm that the project will have
  no editions, then remove `defaultEditionId` with that edition. Cancel changes
  nothing. Reject a saved dangling/default ID as invalid without rewriting
  the source. Never reset a default merely because names or order change.

#### Project Open, Import, and files (Proposed)

**Open** uses the recent catalog or the native Project file chooser. It opens
the selected Project in place after the existing validation and save-before-switch
checks. **New** uses the existing creation flow. **Import** installs a managed
copy of an existing Project and is separate from Git clone or layout migration.

1. The author selects a supported Demo Creator `demo.yaml`. Main reads the
   Project through the existing format validator. For schema version 1, use
   the nested edition records. For version 2, include the edition files
   declared by the manifest. Copy those documents and local assets declared
   in the validated Project or its editions, including managed reference
   files and declared sidecars. Do not copy the whole source directory,
   Git metadata, unlisted files, caches, browser data, or undeclared outputs.
   Keep URL references as data; do not fetch them or copy external originals.
2. Resolve declared local assets within the selected Project root. Reject
   unsafe paths, link or reparse-point escapes, missing required files, or
   invalid contents. Stage the copy in the app-managed Projects area and
   validate the staged destination before installation. Preserve the format,
   Project and edition IDs, references and exact Pack pins.
3. Before commit, compare the ID and validated file inventory with known
   Project identities. Reject the same ID with different content. Do not
   overwrite a Project or assign a new ID. If an identical managed copy
   already exists, offer to open it without creating a duplicate.
4. Check exact Pack pins against the local Library. If a Project can open
   safely without a dependency, keep that reference unresolved and the
   affected preview unavailable. Identify the missing exact version; never
   fetch or substitute another version. Reject the import when the Project
   cannot open safely.
5. Commit through the Project transaction into a dedicated app-owned
   destination. The source remains unchanged. Update ownership and recents
   for the committed copy and open by its returned identity. If Open fails
   after commit, offer retry against the installed identity. Cancellation
   or a failed import leaves the active Project, edits, and recent list intact.
   Import does not initialize Git; the author can explicitly
   [enable version history](./project-version-history-and-github-publishing.md#project-repository-lifecycle).

For **Files** edits, Main writes the Project's app-owned working snapshot,
not an immutable base or a Git worktree. Parse and validate a Project
document before saving through ProjectStore. Write supported declared text
companions through the Project transaction. Preserve the normal Save,
Undo, and approval boundaries. The [shared file contract](./chat-and-agent-ui.md#open-import-and-workspace-files)
defines revision checks and conflict recovery. See
[ADR 0038](../architecture/decisions/0038-app-owned-working-file-snapshots.md)
and [ADR 0039](../architecture/decisions/0039-managed-project-import.md).

#### Proposed physical project and edition layout

- **PIPE-PROJECT-UI-5 — Physical project and edition folders:** The requested
  target layout is a project root with a stable `editions/` child and one
  subfolder per stable edition ID. The bounded C6 file layout is:

  ```text
  <project>/
    demo.yaml
    references/
    editions/
      <edition-id>/
        edition.yaml
  ```

  **Schema version 2:** `demo.yaml` stores project-level fields,
  `references`, ordered `editionIds`, optional `defaultEditionId`, and a fresh
  `revision` token. It stores no edition bodies. Each edition file stores one
  record with matching stable ID. Both manifest and edition files use
  `schemaVersion: 2`; legacy nested records remain version `1`. All IDs must
  match exactly, with no missing, duplicate, or unindexed edition files.
  Reject unknown fields and unsupported versions without rewriting the source.
  [ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md)
  defines the bounded manifest fields, journal, manifest-last commit marker,
  restart recovery, and explicit migration protocol. D6 is accepted for its
  bounded scope; C6 implementation and automated evidence are recorded below.
  The broader physical-layout architecture remains Proposed.

  Continue to open and save existing M1 projects in their nested-edition
  version-1 `demo.yaml` format without loss. Opening, listing, renaming, or
  editing a legacy project must not silently migrate it. The separate
  version-1-to-version-2 storage migration is author-started, preflighted,
  journaled, and recoverable; cancellation changes no source. Older app
  versions reject version 2 without rewriting it.

  Use the same Projects tree and edition selection for both storage layouts.
  Do not scan unrelated folders, infer ownership from a project path, or
  delete files that the app cannot prove it owns. The confirmed project
  Delete and edition deletion safeguards still apply.

**Delete safety:**

- **PIPE-PROJECT-DELETE-1 — Recycle, never permanently delete:** Delete is
  distinct from Remove from list. Before any effect, show the exact canonical
  app-owned project-folder path and the exact local contents that will move
  to the Windows Recycle Bin. Explain that external originals and unrelated
  files outside that folder will remain. Require explicit confirmation;
  Cancel changes nothing. Use Electron `shell.trashItem` only after a safe
  ownership plan has been established. If the Recycle Bin is unavailable or
  the call fails, show the error; never fall back to `rm`, unlink, permanent
  deletion, or an arbitrary parent-folder operation.
- **PIPE-PROJECT-DELETE-2 — Ownership prerequisite:** Current M1 creation
  accepts an existing author-selected folder and writes `demo.yaml` plus imported
  files under `references/`. It does not create an ownership marker or record
  that the whole folder is disposable. A recent-project entry, project ID,
  filename, or schema-valid reference path does not prove exclusive folder
  or file ownership. Never trash its containing folder on that evidence.

  **Author choice recorded:** Recycle only a dedicated app-owned project
  folder. A new project must use a fresh child directory that the app creates
  exclusively; do not treat an existing selected directory as app-owned.
  After successful creation, the main process records the canonical path,
  project ID, creation token, and filesystem identity in a durable
  `project-ownership.json` registry in the app user-data directory, separate
  from the recent-project list. Write registry replacements serially and
  atomically. Store a matching record in the project-root file
  `.demo-creator-owner.json`; both records must match. If registry persistence
  fails, keep the project usable, report the ownership setup failure, and
  disable Delete. Never create an ownership claim later from project contents.
  Recheck
  their values, the canonical path and filesystem identity, project identity,
  and every path component immediately before trashing. If the platform cannot
  prove that the target is the registered directory, refuse Delete.
  Never target a drive/share root, home/profile, repository/worktree,
  workspace, app/user-data, session-state root, or an arbitrary parent.

  Recycle the dedicated project directory as one confirmed target only when
  its contents match the app-owned project structure: `demo.yaml`,
  `references/`, `editions/` when schema version 2 uses it, the matching
  `.demo-creator-owner.json`, and valid `.demo-creator/` transaction metadata
  only when no recovery is pending. Reject symlinks, junctions/reparse
  points, unexpected files or directories, and any target that changed after
  confirmation. Show the canonical path and the exact project contents that
  will move. Never infer ownership from a marker alone, a recent entry,
  project ID, or `demo.yaml`.

  Existing projects opened from shared, legacy, or author-selected folders
  remain readable and writable in their current format, but are not eligible
  for folder Delete. An author must explicitly migrate one to a new dedicated
  app-owned folder first. Migration first recovers a pending version-2
  transaction or refuses to continue. It copies a consistent, validated
  project payload to a fresh folder: `demo.yaml`, every validated reference
  asset, and, for schema version 2, each indexed
  `editions/<id>/edition.yaml`. It does not copy the source ownership marker
  or transaction metadata. Validate the copy and source version, write a new
  ownership marker and registry record, then offer an explicit switch to the
  copy. It does not move or delete the source. Cancellation or any error
  leaves the source unchanged and creates no deletable ownership claim.
  This D2 directory-ownership migration is separate from the D6
  version-1-to-version-2 storage migration in ADR 0009.

  The ownership registry, marker, identity checks, migration, and trash
  recovery have implementation and automated evidence. Keep folder Delete
  unavailable for targets that do not pass ownership checks. Do not add a
  blanket permission to adopt or delete old folders.
- **PIPE-PROJECT-DELETE-3 — Active work and outcomes:** Resolve targets from
  the selected main-owned catalog entry or validated active context, not a
  renderer-supplied arbitrary path. Reject incompatible busy operations.
  For active dirty work, the final confirmation offers **Save and delete**,
  **Discard and delete**, and **Cancel**. Do not save or discard as a side
  effect of opening the confirmation; Cancel keeps saved bytes and working
  edits unchanged. After confirmation, finish the chosen save and required
  chat/canvas/settings writes, then recheck the confirmed target plan.
  A failed prerequisite blocks trashing; retain the working edits. Discard
  working edits only after successful trash. Cancel unsent enrichment,
  invalidate pending approvals/results, and stop project-associated runtime
  work before trashing.
  No delayed response may recreate or mutate the deleted project.

  Remove the catalog entry only after every confirmed trash target succeeds.
  Close the active project only when its files have actually moved; deleting
  an inactive project must not replace the active context. A partial failure
  must list moved and unmoved targets and stop normal use of an affected
  active project; do not claim rollback, successful deletion, or an unchanged
  folder. Keep the catalog entry with the error for recovery and never replay
  the delete automatically. If trash succeeds but catalog removal fails,
  report those two outcomes separately and retain the stale row until its
  catalog write can succeed. Preserve app-local chat/settings for potential
  recovery; Remove from list still preserves all data. Recovery uses the OS
  Recycle Bin, not a claimed app undo.

#### App-wide UI reuse (Proposed)

**PIPE-PROJECT-UI-9** makes the existing app patterns reusable across their
current screens. Settings is the first slice. The ordered follow-up below
puts repeated message and menu presentation ahead of smaller styling work.
File names in the table are relative to `src\renderer\`.

| Order and pattern | Shared component today | Duplicate locations | Smallest consolidation step |
| --- | --- | --- | --- |
| 1 — Settings sections and rows | `.settings-connection-row`, `.settings-connection-copy`, `.settings-action-row`, and the shell in `index.ts`. | `index.ts`, `permissions-settings.ts`, `video-tools-settings.ts`, `pack-preview.ts`, and `voice-settings.ts` assemble their own section/row content. | Deliver `PIPE-PROJECT-UI-8` with two shared builders and the existing Fluent controls. |
| 2 — Chat message list and cards | Home, Project, and Pack Chat use the same `#chat-panel`, `#chat-history`, and `#chat-composer` in `index.ts`. They share `ComposerSettings` in `composer-settings.ts`, Markdown in `chat-markdown.ts`, and `fluentChatProgress` in `fluent.ts`. Project Chat also uses `fluentChatError`. | `index.ts` separately builds message articles and bodies in `renderWelcomeChatHistory`, `renderChatHistoryEntry`, and `renderPackChatHistory`; list scrolling/reconciliation is repeated. Welcome proposal, Project proposal, and Pack change-set/live-card functions repeat card frames and action rows. | Extract message-frame, list-update, and card-frame presentation into the proposed `chat-message-view.ts`. Supply domain-specific body, status, details, and actions as slots. Keep the single composer; keep Home, Project, and Pack sessions and Send/approval handlers in their current owners. |
| 3 — Context and overflow action menus | `fluentDocumentMenu` in `fluent.ts` supplies Fluent Menu behavior for Project actions and document overflow. `documentMenu` in `index.ts` adds right-click and keyboard invocation. | `index.ts` hand-builds active/inactive project-row menus and `renderCueInsertMenu`. `browser-canvas.ts` builds the Browser overflow and adds keyboard and focus handling. | Extend the existing menu adapter to serve ordinary context and overflow action lists, then reuse it at those callers. Preserve each action's guards. Use Fluent Popover for browser/context panels that contain form controls rather than forcing them into menu items. |
| 4 — Dropdowns and model menus | `createFluentDropdown` and `fluentField` in `fluent.ts`; `ComposerSettings` uses Fluent Menu and radio items for nested model/effort choices. | `pack-creator.ts:selectField` and `pack-preview.ts:renderPackPreview` independently create native select/option lists. `index.ts` keeps hidden legacy model/effort controls alongside the visible composer menu. | Replace the two Pack select builders with the existing dropdown/field helpers and retain Pack focus keys. Keep one visible `ComposerSettings`; move remaining selection bindings from hidden controls into the existing model-selection state before removing those controls. |
| 5 — Browser and captured-page presentation | `browser-canvas.ts:BrowserCanvas` serves Project and Pack work. The shell in `index.ts` supplies feature callbacks and capture actions. Shared layout, cleanup, and dialog guards live in `reference-browser-layout.ts`, `reference-browser-cleanup.ts`, and `reference-browser-dialogs.ts`. | `index.ts:createM1dPageSnapshotPanel` and `pack-creator.ts:renderEvidence` separately compose captured images, source details, and review actions. `reference-browser.ts:mountReferenceBrowser` is a separate V2 synthetic-fixture view used by the test harness. | Extract captured image/source/time/action presentation into the proposed `captured-page-view.ts` for Project and Pack review. Keep provenance, redaction, rights review, owner checks, and object-URL cleanup with their current controllers. Reuse the presentation in the fixture view when updating that harness. |
| 6 — Dialogs and confirmations | `fluentDialogFromElement` in `fluent.ts` is the shell for `index.ts` dialogs; `ReferenceBrowserDialogs` owns native-browser overlay coordination. `image-markup.ts` uses the same Fluent Dialog primitives directly. | `index.ts` repeats heading/body/action markup in static and dynamic confirmation dialogs. `pack-creator.ts:renderCloseConfirmation` repeats it for component and icon Packs. `image-markup.ts` has its own unsaved-edit confirmation content. | Extract repeated DOM confirmation content into `fluent.ts` for the existing modal and inline hosts. Reuse the same title/action treatment in the React markup dialog. Keep save/discard decisions, focus return, and native overlay acknowledgement in their owners. |
| 7 — Warning callouts | Fluent MessageBar is already used by `fluent.ts:fluentChatError` and `image-markup.ts`; Pack preview has a warning treatment in `styles.css`. | `pack-preview.ts` builds its warning paragraph; `pack-creator.ts` uses `pack-notice-warning` text and its own close-warning box in `pack-creator.css`. There is no shared warning-callout builder. | Promote the Settings warning treatment into one shared warning callout in `fluent.ts` using Fluent MessageBar. Reuse it for full warning blocks; retain ordinary status text and per-item validation messages in place. Preserve severity, consequence, and live-region behavior. |
| 8 — Empty states | `index.ts:emptyState` already serves Home, Project, and Pack Chat and the live browser. | `pack-creator.ts` separately builds the Pack-library empty panel. Shared empty-state layout is confined to `index.ts`. | Move the existing empty-state builder into `fluent.ts` and use it in the shell and Pack library. Keep each screen's text, actions, and loading/error distinction. |
| 9 — Buttons | `fluentButton` in `fluent.ts` is the common control. Direct React Button use in `composer-settings.ts` and `image-markup.ts` uses the same Fluent primitive. | `index.ts:button`, `pack-creator.ts:actionButton`, and `reference-browser.ts:createButton` repeat creation defaults and event wiring. They are scope adapters over the shared control, not separate Button implementations. | Reuse `fluentButton` for common appearance, disabled state, and labeling. Keep the small adapters for error handling, Pack focus keys, and fixture state. |
| 10 — Icon buttons | `fluentButton` accepts an icon; `fluentIcons` and update helpers in `fluent.ts` supply shared icons and state. | `index.ts:browserIconButton` and static shell icon-button markup repeat label/title/class setup. `image-markup.ts` builds its Undo/Redo/Delete icon controls directly. | Reuse the existing icon-capable button and icon helpers for repeated controls. Keep each control's accessible name, tooltip, pressed/expanded state, and disabled reason. |
| 11 — App menu | The header's Project actions overflow uses `fluentDocumentMenu`. The window controls are buttons. | There is no app-defined application-menu builder in `src\main\index.ts` and no separate renderer app-menu copy. | Retain the shared Project actions menu and window controls. |

The generated-component preview in `pack-preview.ts:renderPackPreview` is a
helper-process gallery/status panel. The live website pane and captured-image
review have different inputs and lifetimes; consolidate their repeated
presentation while retaining those roles.

Shared presentation receives display values, existing content nodes, and
action callbacks. Controllers remain responsible for session identity,
request generation, permission checks, stale-result rejection, saves, and
cleanup. Reuse must preserve Home/Project/Pack draft separation, streaming
scroll position, inactive historical cards, menu keyboard behavior, and
browser owner/overlay boundaries.

The [Chat specification](./chat-and-agent-ui.md) owns conversation and approval
behavior. [Product Packs](./product-packs.md) owns Pack workflows.
[ADR 0020](../architecture/decisions/0020-shared-browser-workspace-pane.md)
owns the single live-browser pane. These follow-up extractions retain those
contracts.

#### M1 model draft and author review

1. The author requests a draft for an edition. The AI layer builds the request
   from only `project.description`, fixed system instructions, and the M1
   output schema. No other project or edition data may enter the request,
   including project or edition names, edition descriptions, or reference IDs,
   URIs, titles, notes, paths, attachments, media, or content fetched from
   references. Do not serialize the whole project into the request. Changing
   or linking references must not trigger generation.
   When the author clicks **Generate draft**, post a visible chat message for
   that request with a separate disclosure line whose exact text is
   `project description only`. Start one generation request immediately; do
   not show a confirmation dialog or modal.
2. The model returns a candidate `Story` with ordered cues and planned
   actions. The app validates it against the M1 schema, including required
   fields, action kinds, and edition-scoped ID uniqueness. The model cannot
   change project references, edition links, or review state. Model output is
   data, not code or executable actions. The output schema retains nullable
   `componentRef` for compatibility, but M1 ignores that candidate value when
   applying a draft: preserve the saved `componentRef` exactly, or leave it
   absent if the saved story has no value.
3. Keep the candidate outside the saved project until a guarded Apply. Show
   its cue order, narration, and planned actions. If a plan already exists,
   show the replacement beside the current plan. The current accepted
   [PERM-9](./scoped-permissions.md#intended-behavior-and-requirements)
   baseline can auto-apply with a matching grant. Its accepted amendment
   instead requires explicit acceptance in normal mode, even with a matching
   grant; only future explicitly enabled Autopilot may auto-apply.
4. The author can **Discard** a pending candidate without changing the saved
   plan. Apply saves the edition with `reviewState: draft`. If the current
   plan changed since the comparison, refresh the comparison and evaluate
   permission again. Under the accepted amendment, require fresh per-change
   acceptance in normal mode. Use the same validated save path as manual edits.
5. Accepting a draft does not mark the edition reviewed. The author must
   explicitly mark the saved plan reviewed under the data-model rules below.
   A failed request, invalid output, or failed save keeps the last good saved
   plan and its review state unchanged.

The accepted [CHAT-57](./chat-and-agent-ui.md#three-panel-workspace-and-canvases)
amendment distinguishes a question or no-change result from a reviewable
draft. It preserves the description-only request boundary above and does not
change the current implementation until delivered.

Generation requires a ready model connection; a missing or failed connection
blocks generation only. The author can still edit, validate, save, and review
the plan.

#### Generate demo actions from written cues — Proposed

Prototype-backed Editions use a separate single-Edition Chat path. The
author can select an existing Story in the same Project or enter a new
prompt. The selected Story supplies written cues; the new prompt supplies
the scenario when no cues exist. M1's description-only generation and
ordinary Edition Chat behavior stay unchanged.

1. **Create and copy.** In **Create demo**, confirm the exact applied
   Prototype version, proposed Edition name, and optional source Story in
   Project Chat and Canvas. The selected Story is copied into the new
   draft; preserve its narration, cue order, and cue IDs within the Story.
   Keep existing action IDs when an action is copied or its intent maps to
   a generated action. Do not copy legacy `componentRef` or its action
   `target` into the new variant; preserve their written intent in
   `summary`. Copy Prototype targets and interactions only when the source
   uses the same exact pin; otherwise leave them unresolved. The source
   Edition stays untouched. Recheck the Project revision on save; a stale
   confirmation writes nothing.
2. **Generate a proposal.** The model receives the selected Story or new
   prompt and the pinned manifest's allowed interaction catalog, including
   screen-local controls, action kinds, bounded input rules, and destinations.
   The proposal is an ordered sequence of actions, not a new application
   or narration alone. Existing narration stays unchanged unless the
   author asks for a rewrite. Treat old action descriptions as intent, not
   executable commands. Show each cue, starting screen, target, input, and
   resulting screen before Apply; include an explicit unmapped state when
   an action cannot be resolved. For ambiguity, identify the cue and ask
   the author to choose. Never infer a target from a selector or script.
3. **Review and edit.** Keep the proposal outside the saved Story until
   guarded Apply. Validate the model's structured response and normalize
   it against the same manifest used at execution. Show choices for
   screens and interactions from the pinned manifest, including for
   unmapped steps. The author can edit a target or input manually, undo
   and redo the edit, and save it. Preserve typed input values through
   those operations. Story or action edits reset `reviewState` to `draft`.
   Reject stale generation results and unsupported targets without
   changing the Story; ask for a fresh proposal when needed.
4. **Apply and recover.** Bind the proposal to the Edition, exact
   Prototype pin, Project revision, and reviewed Story revision. At Apply,
   recheck all four and validate the full sequence against the pinned
   manifest. Apply no part of a rejected or stale proposal. Preserve the
   last saved Story and review state when generation, validation, or
   save fails. Keep manual editing available; a failed proposal does not
   block it. Rehearsal requires an explicitly reviewed, resolved Story.

5. **Build from the selected goal.** Prototype build can select an actual
   Edition Story in the same Project, not only a Project description. Main
   owns the immutable snapshot: Project and selected Edition IDs and revision,
   ordered cues, narration, action intent, approved Pack kit pins and bytes.
   The agent derives the screens and transitions needed to reach the goal;
   it must not require authors to provide control IDs, coordinates, gestures,
   site names, or fixture-specific instructions. Preserve the original Story.
6. **Check the whole workflow.** Check each selected cue and its required
   interactions against reachable screens and usable controls, not just JSON
   validity. A cue requiring typing must have a writable control on a
   reachable screen; a cue requiring navigation must have a declared
   transition. Main checks one continuous path in Story order from the
   initial screen, respecting each cue-ending transition. A field must
   accept distinct values through its public control and preserve them
   through rerender; a disabled or read-only field is not coverage. Do not
   treat an unrelated click as coverage. A reachable but ambiguous choice asks the author for meaning;
   a malformed candidate or an unsupported action is a precise failure.
   The agent receives one disclosed mechanical correction for the same active
   child task when the runtime supports it; refresh, cancellation and invalid
   or stale replies must not repeat that correction or trigger another
   approval. Consume the single budget before sending it; a terminal child
   or unavailable/rejected message fails immediately. The pinned demo proposal uses the existing format repair plus
   `normalizeDemoProposal`; this is not a new provider or hidden retry.

The [Prototype specification](./prototype-agent.md#make-a-demo-from-a-prototype-version--proposed)
owns preview integrity, execution, and replay. The
[Stage specification](./playback-and-stage-mode.md#prototype-rehearsal--proposed)
owns presenter input and the audience view.

#### M1 Copilot connection and context boundary

- **PIPE-M1-AI-1:** Use only the official `@github/copilot-sdk` with the author's
  current stored Copilot sign-in. Preserve that sign-in while preventing
  explicit tokens, environment-token authentication, and `gh` authentication
  fallback. M1 has no token-entry field, provider configuration, or alternate
  provider. An unavailable sign-in blocks generation; it does not select
  another credential source.
- **PIPE-M1-AI-2:** Start `CopilotClient`, check `getAuthStatus`, and obtain the
  live model list with `listModels`. Let the author choose from the
  [filtered Copilot model list](./chat-and-agent-ui.md#copilot-model-filter--accepted).
  Create a fresh session with `createSession` for each draft and use
  `sendAndWait` to obtain the candidate. Do not resume a session
  with prior conversation history. If authentication, model listing, or the
  selected model fails, report the failure without silently choosing another
  model.
- **PIPE-M1-AI-3:** Run the SDK runtime with an isolated, app-owned empty
  working directory, not the project or repository folder. Set
  `availableTools: []`. Disable built-in MCP servers, configuration discovery,
  and skills. Do not load hooks, additional instructions or instruction files,
  memory, retrieval, or attachments. These controls must leave the stored
  Copilot sign-in available without making project files or paths model context.
  The only author-provided generation input is `project.description`; the
  fixed system instructions and output schema are app-controlled.
- **PIPE-M1-AI-4:** Confirm the actual SDK API and supported controls during
  implementation. Do not infer option names beyond the researched API or
  claim that a default enforces these boundaries. If the supported runtime
  cannot enforce the credential or context boundary, block generation and
  report the limitation rather than weakening the contract. SDK tool and
  prompt controls are not an OS sandbox: an empty working directory and no
  model tools do not isolate the runtime's process, filesystem, or network
  permissions.

The SDK research baseline is `@github/copilot-sdk` v1.0.28 at commit
`fa108e71ee3025663e0dac20f2a071055d3a6b14`, with a bundled Windows runtime
and Node.js requirement `^20.19 || >=22.12`. Use that bundled runtime for M1.
The Electron build must meet the SDK's Node.js requirement. This research is
not evidence of a working packaged app, authenticated session, or tested
context boundary. ADR 0010 records the sources and implementation checks.

### Authoring inputs

This section includes later pipeline inputs as well as M1 references. M1 uses
the project description, references, editions, and story plan. The production
brief, cast, scenario fixtures, and brand and style inputs below are outside
M1 scope. They are inputs for later milestones.

**Brief (later pipeline input).** The author must provide a brief before the
app drafts a story.

| Field | Requirement |
| --- | --- |
| Audience | **PIPE-IN-1:** One of `executive`, `technical`, `partner`, or `developer`. |
| Length cap | **PIPE-IN-2:** A maximum runtime in minutes and seconds, for example 5:00. The cap applies to the whole edition. |
| Key message | **PIPE-IN-3:** One or two sentences that state what the audience must remember. |
| Customer persona and company | **PIPE-IN-4:** A fictional company name, industry, and the persona who represents the customer. |
| Products to feature | **PIPE-IN-5:** An ordered list of products. Each product must map to an installed [product pack](./product-packs.md) or be flagged as unsupported. |

**Cast (later pipeline input).**

- **PIPE-IN-6:** Each persona has a name, a job title, and a text-to-speech
  (TTS) voice.
- **PIPE-IN-7:** On a persona's first appearance in an edition, the narration
  must include a self-introduction that states the persona's name and title.
- **PIPE-IN-8:** The cast defines a handoff order. When the speaking persona
  changes between two cues, the last cue of the outgoing persona must name the
  incoming persona. [Quality gates](./quality-gates.md) check both rules.

**References.**

- **PIPE-IN-9:** The author can attach real product URLs (Azure portal,
  Microsoft Foundry, Microsoft Learn, and others), screenshots, Figma files,
  and walkthrough videos as references in the wider pipeline. In M1, accepted
  inputs are absolute HTTP(S) links, including Figma links, and local PNG,
  JPEG, WebP, SVG, MP4, or WebM files. M1 does not import native Figma files or
  fetch linked content automatically.
- **PIPE-IN-10:** When a pasted reference contains a page title but no URL, the
  app must detect it and ask the author for the URL. The title-only input stays
  unsaved in the form until the author supplies a valid URL. The app must not
  persist a pending `Reference` record. A reference without a URL or file can't
  be used for capture or citations.
- **PIPE-IN-11:** References are fidelity references only. A reference must
  never add a cue, an action, or a story step merely because it is imported,
  edited, or linked. The explicitly requested and reviewed candidate path in
  PIPE-RESOURCE-9 is the proposed exception for reference-grounded content.
  See the production workflow below and guardrail GATE-G-14 in
  [Quality gates](./quality-gates.md).

**Scenario fixtures.** Fixtures are the shared values that surfaces display.

- **PIPE-IN-12:** Fixtures include resource names, regions, SKUs and prices,
  model catalog entries, metrics, and identities.
- **PIPE-IN-13:** A displayed price must equal the value in its cited API
  response or pricing page. It must use the source's currency and unit, such
  as per hour or per month. The app must not convert the cited value. If the
  source is the [Azure Retail Prices API](https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices),
  exclude Spot and Low Priority meters unless the fixture explicitly names
  them.
- **PIPE-IN-14:** Reservation prices may appear only on surfaces that recreate
  Cost analysis.
- **PIPE-IN-15:** Each price fixture stores the cited source URL, value,
  currency, unit, and retrieval time. If the source is the Azure Retail Prices
  API, it also stores the query and returned item's `meterId` and
  `retailPrice`. See [AI decision layer](./ai-decision-layer.md#citations).

**Brand and style.**

- **PIPE-IN-16:** Narration follows the Microsoft Writing Style Guide.
- **PIPE-IN-17:** Narration must not contain hedging words such as "proposed"
  or "illustrative", UI text read aloud, or descriptions of actions that the
  choreography doesn't show. Any status or state word must accurately
  describe what is shown, with no invented or misleading status claims.
  Narration must expand each acronym on first use in the edition unless it
  appears on the acronym allowlist in
  [GATE-C-2](./quality-gates.md#content-and-style-gates).
- **PIPE-IN-18:** A customer app surface uses a theme whose primary color is
  distinct from the Microsoft Foundry purple. The measure is in
  [Quality gates](./quality-gates.md).
- **PIPE-IN-19:** The edition has a target UI scale. The default is 125%.

### References in demo production (Proposed)

Intake, preview, model transport, and grounded demo production are different
capabilities. Current `src\shared\model.ts:29–62` stores project reference IDs,
URI, optional byte hashes and preview/annotation bindings.
`src\main\resource-service.ts:18–85` prepares purpose-specific representations;
`src\shared\resources.ts:5–8` limits verified native DOCX transport to
`gpt-6.1-sol`. Those implementations do not establish Pack creation, a saved
production recipe, or general document/video comprehension.

- **PIPE-REF-1 — Select by purpose:** The author selects references for a
  named operation: Pack surface fidelity, control/state evidence, factual
  claims, or a requested story/narration/action candidate. Show each selected
  representation and its actual availability. Pack Creator uses Pack-owned
  references; a demo uses project references through edition links.
  Importing, enriching, linking, refreshing, or removing a reference leaves
  story/action data unchanged. A deliberate content-generation request can
  propose changes only through PIPE-RESOURCE-9's Send and PERM-9 Apply.
- **PIPE-REF-2 — Ground the candidate:** Map a proposed surface/control to
  captured appearance and behavior. Map narration claims and proposed
  actions to selected evidence and the author's brief. Show unsupported
  states, missing action evidence, conflicting sources, and factual
  uncertainty for review. A video observation is not proof of a hidden click
  or state; a screenshot is not proof of product behavior. References never
  become an executable story. Keep factual citations under
  [AI-20 and AI-21](./ai-decision-layer.md#citations).
- **PIPE-REF-3 — Pin evidence:** The production lock records the selected
  reference ID, exact representation/evidence hash, source revision or
  retrieval/capture time, provenance and rights, redaction version, and
  current review binding. Grounding links connect that evidence to the
  candidate, accepted cue/claim/control, and generated Pack version. A live
  URL alone is not a pinned body. Content hashes identify what was used;
  sanitized citations explain where it came from.
- **PIPE-REF-4 — Refresh and invalidate:** Refresh is an explicit operation,
  not a background re-read. Keep the prior pinned evidence and propose a new
  revision. Changed bytes, selection, redaction, or rights invalidate the
  dependent candidate review, Pack fidelity result, production lock, and
  affected stage/gate results. Do not regenerate or overwrite the accepted
  story or a published output. The author reviews and explicitly adopts the
  new evidence before production uses it.
- **PIPE-REF-5 — Supply and rights:** Apply PIPE-RESOURCE-10 through
  PIPE-RESOURCE-15 unchanged. Selection, an edition link, or a saved recipe
  is not model-send consent. Only exact selected/disclosed representations
  may be supplied for the requested purpose; authenticated evidence needs
  its separate redaction review and reviewed Send. Do not send raw video,
  browser profiles, cookies, tokens, private raw captures, or unselected Pack
  content. Missing verified DOCX/video/runtime support blocks the relevant
  operation while preserving the import. Reuse and hosted redistribution
  need rights/provenance review; technical access does not grant permission.

### Data model

The following logical schema is approved for M1. It defines records and links,
not a programming language type. YAML represents the same records, scalar
types, and ordered lists; it does not change the logical schema. The storage
decision is in [ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md).
The full playback model below extends this authoring model for later
milestones.

| Record | Fields and relationships |
| --- | --- |
| `Demo` project | Required `schemaVersion` (integer, exactly `1` in M1), stable `id`, non-empty `name` and `description`, project-owned `references`, and an `editions` list. Both lists are required and may be empty while an author starts a project. |
| `Reference` | Required stable project-scoped `id`, `kind` (`webPage`, `screenshot`, `figma`, or `walkthroughVideo`), and `uri` (an absolute HTTP(S) URL or a path under the project's `references/` folder); optional `title` and `notes`. A reference has no story or action fields. |
| `Edition` | Required `schemaVersion` (integer, exactly `1` in M1), stable `id`, non-empty `name`, `referenceIds`, `reviewState` (`draft` or `reviewed`), and `story`; optional `description`. `referenceIds` is required and may be empty. The edition belongs to the project that contains it. |
| `Story` | Required `cues`, an ordered list that may be empty while the edition is `draft`. M1 stores the intended order; it does not play or time the cues. |
| `Cue` | Required stable edition-scoped `id`, `narration` text (which may be empty while the edition is `draft`), and ordered `actions`; `actions` may be empty. Optional `componentRef` identifies the screen or other visual component. |
| `PlannedAction` | Required stable edition-scoped `id`, `kind` (`click`, `type`, `select`, `scroll`, `altTab`, `zoom`, `hover`, or `hold`), and non-empty `summary`; optional `target`. It records author intent only and is not executable choreography. When present, `target` names a stable target declared by the cue's component. |
| `PackComponentRef` | Required `packId`, exact `packVersion`, and stable `componentId`. It identifies a reusable Pack component, not a project reference. A cue may omit it while no Pack is available. |

M1 retains `PackComponentRef` in the schema and stored data for round-trip
compatibility. M1 editors and candidate diffs must not display or edit Pack
IDs, fields, pickers, badges, or other Pack UI. Preserve an existing
`componentRef` exactly during ordinary edits and candidate Apply. Do not create
or remove it in M1. Packs and Pack UI are M2 work.

IDs are non-empty, case-sensitive strings. An ID stays stable when its record
is edited. Edition IDs must be unique within the project. Each
`Edition.referenceIds` value must resolve to exactly one project-level
reference, and the list must not contain duplicates. Cue and action IDs must
be unique within an edition. A missing or duplicate link makes the project
invalid; validation must report the affected ID.

A project-relative media path must stay under the project's `references/`
folder. Validation rejects absolute paths and paths that escape that folder.
An author cannot delete a reference while an edition links to it; the author
must unlink it first.

For local media, `screenshot` accepts PNG, JPEG, WebP, and SVG files;
`walkthroughVideo` accepts MP4 and WebM files. `webPage` and `figma` use
HTTP(S) links, not local files. Files outside these formats fail validation.
SVG is untrusted media. Any preview must render it as an inert image: no
scripts, embedded active content, or external resource fetches. The app must
not insert raw SVG markup into its document. If safe preview is not possible,
report the failure without rendering the SVG.

M1 accepts only integer `schemaVersion` value `1` for the project and every
nested edition. Validation rejects any other version without rewriting the
source. M1 does not include migration or support for future schema versions.
A `PackComponentRef` must contain all three non-empty fields. M1 can check that
shape, but it cannot verify that a Pack or component exists or is compatible.
The Pack format specification must define those checks before M2
implementation depends on them.

For M2, this specification proposes that validation resolve the exact
`packId`, `packVersion`, and `componentId` named by a `PackComponentRef` and
reject a missing Pack, version, or component. It must not silently substitute
another version. The Pack format specification must still define whether an
exact version match is sufficient for compatibility and how any upgrade or
alias rules work. This M2 proposal is not approved.

`reviewState` starts as `draft`. The author can set it to `reviewed` only when
the edition has at least one cue, each cue has non-empty narration, and each
action has a non-empty summary. The author reviews the cue order, narration,
and planned actions. An edit to the edition's story or `referenceIds` resets
it to `draft`. A project-reference edit does not change story or action data.

**Ownership boundary:** a project owns its references. An edition links to
those references by ID and owns its description, story, and review state.
References can guide visual fidelity only. They must never add, remove, or
change story cues or actions. This boundary replaces the earlier proposal
that editions own references.

#### M1 authoring data versus later playback data

M1 stores `PlannedAction` records for author review. The `target`, `anchor`,
`duration`, and `zoom` behavior in `PIPE-DM-2` and `PIPE-DM-3` describes the
later executable choreography contract; it is not required or validated as
playback data in M1. The schema must keep the distinction between an action
plan and an executable action clear.

The full production edition model below remains a proposal for later
milestones. Its project/edition reference boundary must follow the M1
ownership rule above.

**Story.** **PIPE-DM-1:** A story is an ordered list of cues. Each cue has:

| Field | Meaning |
| --- | --- |
| `id` | Stable identifier, unique in the edition. |
| `persona` | Cast member who speaks the cue. |
| `surface` | Surface and screen shown when the cue starts. |
| `narration` | Text that the persona speaks. |
| `chapterTitle` | Title used for film chapters and the speaker script. |
| `holdWeight` | Non-negative multiplier for the hold after the narration ends. The hold equals `holdWeight` × the base hold in run settings. |
| `sentencePauses` | Pause after each sentence, in milliseconds. Pauses are inserted as silence, never by slowing speech. |
| `describesHeldScreen` | Optional flag. When true, the narration describes the screen on display, so a longer idle period is allowed. |

**Choreography (later playback contract).** **PIPE-DM-2:** Each cue has an
ordered list of executable actions.

| Kind | Required behavior |
| --- | --- |
| `click` | The cursor glides to the target, then clicks it. |
| `type` | Text appears in the target field one character at a time. |
| `select` | The dropdown visibly opens, the options stay visible, then the cursor clicks the option. A selection without an open dropdown isn't allowed. |
| `scroll` | Smooth, eased scroll to a position or target. |
| `altTab` | Switches to a window that is already open in the scene. |
| `zoom` | Eased zoom to a scale and framing. The cursor moves with the zoomed content. |
| `hover` | The cursor glides to the target and stays. |
| `hold` | No input; the screen stays as it is. |

**PIPE-DM-3:** Each action has these fields:

| Field | Meaning |
| --- | --- |
| `target` | A stable `data-demo-target` value defined by the surface. Required for every kind except `hold`. |
| `anchor` | Either a phrase in the cue narration, resolved to the start time of its first word, or an audio-clock fraction from 0 to 1 of the cue narration duration. Exactly one is required. |
| `duration` | Planned duration in milliseconds. |
| `zoom` | Optional scale and framing rectangle for `zoom` actions and for actions that zoom while they run. |

**Surface library (later playback contract).** **PIPE-DM-4:** A surface is a
reusable product screen from a [product pack](./product-packs.md). A cue's
`componentRef` identifies the Pack component and version. When the component
is a screen surface, its `componentId` identifies that surface.

For the proposed [Prototype-backed Edition](./prototype-agent.md#make-a-demo-from-a-prototype-version--proposed),
the Edition pins one applied Prototype version. Cues target screens and
interactions in that version's offline preview instead of using
`PackComponentRef`.
[ADR 0050](../architecture/decisions/0050-pin-prototype-preview-for-demos.md)
records the choice.

| Record | Proposed fields and rules |
| --- | --- |
| Prototype-backed `Edition` | Add `prototypeVersionRef: {projectId, prototypeId, revision, contentHash}`. The pin is required and selects the variant. `projectId` and `prototypeId` are non-empty strings; `revision` is a positive integer and `contentHash` is a lowercase 64-character SHA-256 digest. The record contains its own Story and keeps the existing Edition fields. |
| Prototype `Cue` | `prototypeScreenId` is an optional non-empty screen ID in a draft; omit it when unresolved. It is required before review or rehearsal. `componentRef` is not permitted. The first cue starts at the pinned manifest's `initialScreenId`. A cue does not navigate by naming a screen. |
| Prototype `PlannedAction` | `target` is the control ID within the cue's current screen. A targeted action requires `prototypeInteraction: {interactionId, input?}` for execution. `interactionId` is a non-empty string, unique within that screen. `input` is optional and follows the interaction's bounded input descriptor; preserve its value when supplied. `hold` has neither `target` nor `prototypeInteraction`. An action without a target must not have `prototypeInteraction`. |

The saved pin resolves through the Project's version records, not through
an Edition path or the current Prototype draft. The `revision` is the
applied version revision; `contentHash` is the approved review digest.
Screen IDs are global within one manifest; target IDs and interaction IDs
are local to a screen. The manifest's `screens[].controls` entries declare
`target` and `kind`. Its `interactions[].input` is optional and accepts
`type: string|number|boolean`, optional `required`, and optional `enum` of
values matching that type. It uses no general schema interpreter and is
independent of Project data.
Main checks action kind, target, interaction ID, and input against
the exact pinned manifest. It rejects mixed legacy and Prototype cue
targets, and Prototype cue fields in an Edition without a pin. A
screen-changing action ends its cue; its declared destination is the next
cue's `prototypeScreenId`. An unresolved copied cue or action can remain
as written intent in a draft, but every cue must have a manifest screen
and every targeted action must resolve before review or rehearsal.
Existing M1 Editions keep their fields and `PackComponentRef` values
unchanged on save; both nested and split layouts use the same rules.
Readers that do not support this variant reject it without stripping fields.

**Fixtures.** **PIPE-DM-5:** Pack-backed surfaces read values from the
Edition's fixture set, so a value such as a cluster name or price agrees on
every screen. Pack-backed surfaces must not hard-code scenario values.
Prototype-backed Editions read fixtures from the pinned offline preview.

**Run settings.** **PIPE-DM-6:** Each edition has run settings with these
defaults:

| Setting | Default |
| --- | --- |
| Resolution | 2560 × 1440 (1440p) |
| Frame rate | 50 fps for final renders |
| UI scale | 125%, which gives a 2048 × 1152 CSS-pixel viewport at 1440p |
| Cursor glide speed | Slow and unhurried. The exact value is an open question. |
| Alt+Tab glide duration | 0.55 × the standard glide duration |
| Zoom easing | `easeInOutCubic`, about 750 ms |
| Base hold | Open question |
| Gate thresholds | Defined in [Quality gates](./quality-gates.md). The author can make a threshold stricter, but not looser. |

These existing defaults are unchanged. A production recipe may select a
different explicitly supported, reviewed render profile under
[DEL-22 through DEL-25](./render-and-delivery.md#render-profiles-proposed).
The requested 3840 × 2160, 16:9, 50 fps profile is an example, not a new default.

### Pipeline stages

These stages are not part of M1. When implemented in later milestones, the
pipeline runs per edition. Each stage records the content hash of its
inputs and outputs. **PIPE-ST-1:** When an input changes, the app reruns only
the stages whose input hashes changed.

| # | Stage | Inputs | Outputs |
| --- | --- | --- | --- |
| 1 | Reference capture | References, packs | Captures with provenance |
| 2 | Story drafting | Brief, cast, fixtures, style, explicitly selected and approved reference representations when requested | Reviewable story/action candidate, grounding links, and accepted story/choreography after author review |
| 3 | TTS synthesis | Story, cast voices | WAV per cue, word boundaries, captions |
| 4 | Timing layout | Story, choreography, word boundaries | Timeline |
| 5 | Strict virtual preflight | Timeline, surfaces | Preflight report |
| 6 | Interactive preview | Timeline, surfaces | Preview in each playback mode |
| 7 | Quick draft | Timeline, surfaces | Draft film and review metadata |
| 8 | Final render | Timeline, surfaces | Final film and sidecars |
| 9 | Publish | Site build, films | Hosted site and delivered files |

1. **Reference capture.** **PIPE-ST-2:** The app collects screenshots, styles,
   icons, and data from references through the
   [live capture browser](./live-capture-browser.md). This stage is optional
   when the packs already contain the needed references.
2. **Story drafting.** **PIPE-ST-3:** A language model drafts cues and actions
   from the brief, cast, fixtures, and style rules, with selected reference
   evidence only through PIPE-REF-1 through PIPE-REF-5. The author edits the
   draft. The narration and action-plan rubrics in the
   [decision catalog](./ai-decision-layer.md#decision-catalog) grade each
   cue before the author accepts it.
3. **TTS synthesis.**
   - **PIPE-ST-4:** The app synthesizes each cue at the voice's natural rate.
     It must never slow prosody to fill time.
   - **PIPE-ST-5:** The app records the word-boundary timings reported by the
     speech SDK and generates captions from them.
   - **PIPE-ST-6:** Some high-definition (HD) voices report word boundaries
     after the end of the returned WAV. In that case, the app must keep the
     original WAV and the SDK boundary events unchanged as evidence, append
     zero-valued PCM samples in fixed blocks (default 500 ms) until the audio
     covers the last boundary end, and verify that every appended sample is
     zero. The app must never edit a boundary timestamp.
4. **Timing layout.** **PIPE-ST-7:** The app resolves each anchor to a time on
   the cue's audio clock, lays out actions in order, and reports these
   conditions as gate failures:
   - **Overrun:** an action ends after the next action is anchored to start, or
     after the cue ends.
   - **Dead air:** an idle period longer than the idle threshold (about 5 s)
     in a cue that doesn't set `describesHeldScreen`.
   - **Late anchor:** an action anchored at or after the end of its cue's
     narration. Real-time playback pauses when the narration audio ends, so
     such an action never fires and playback stalls.
5. **Strict virtual preflight.** **PIPE-ST-8:** The app plays the timeline on a
   deterministic virtual clock in a headless browser. Every action must fire
   exactly once, in order, with a start-time drift under 100 ms, and the total
   runtime must be at or under the length cap.
6. **Interactive preview.** **PIPE-ST-9:** The author can preview the edition
   in narrated, stage, and record modes. See
   [Playback and stage mode](./playback-and-stage-mode.md).
7. **Quick draft.** **PIPE-ST-10:** The app records the record-mode playback in
   real time and assembles a draft film with FFmpeg. The draft is for review
   only. It records every gate failure in its review metadata and doesn't stop
   on quality failures. Safe input, integrity and ownership checks remain
   prerequisites; a missing or unsafe input stops the stage rather than
   executing unknown content. See [Render and delivery](./render-and-delivery.md).
8. **Final render.** **PIPE-ST-11:** The app renders the film frame by frame on
   the virtual clock at the selected final profile (default 1440p and 50 fps).
   Every blocking gate must pass before
   the render starts and again on the rendered output.
9. **Publish.** **PIPE-ST-12:** The app deploys the site and delivers films and
   presenter assets as described in [Render and delivery](./render-and-delivery.md).

### Capture slot

**PIPE-ST-13:** Only one capture runs on a machine at a time. A capture is a
quick draft recording, a final render, or a headed live capture browser
session. The app acquires a machine-wide capture slot before a capture starts
and releases it when the capture ends or its process exits. A second capture
request waits in a queue or fails with a message that names the running
capture. It never runs in parallel.

### Repeatable demo production (Proposed)

The existing stage sequence is the production path, not a chat prompt
playbook. Extend it with a saved typed recipe and a content lock under
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md).
This is later M2/M4 work. It changes neither M1/M1b's isolated authoring
requests nor their approval, storage, or C8 closeout.

- **PIPE-PROD-1 — Saved recipe:** Save a versioned declarative recipe for one
  edition. It selects the brief/cast/fixtures/style, exact accepted story and
  executable actions, component mappings and Pack pins, reference evidence
  selections, runtime/compiler versions, synthesis settings/audio evidence,
  gate definitions, and draft/final render profile. The app owns the finite
  typed stages. A recipe contains no arbitrary scripts, model tools, secrets,
  hidden chat history, or source-specific operating instructions.
- **PIPE-PROD-2 — Resolve before running:** Validate all inputs and resolve
  exact versions/hashes into an immutable production lock. Check required
  fixture values, targets/control payloads/preconditions, narration anchors,
  evidence rights/review, runtime/profile compatibility, and stage readiness.
  An unsupported or missing input names the blocked stage; never substitute
  a Pack/model/profile or silently omit selected evidence.
- **PIPE-PROD-3 — Explicit generation:** A first generation or requested
  regeneration produces a schema-validated candidate from the recipe's
  inputs through the existing AI boundary. Record the exact prompt/schema,
  model and settings, selected evidence, response and hashes. Model output
  remains stochastic. Accepting a candidate pins those bytes; future builds
  reuse them rather than asking a model to reconstruct prior decisions.
  Author review of story, actions and Pack candidates remains required.
  A generated result cannot approve itself or apply a later external action.
- **PIPE-PROD-4 — App-owned execution:** From a validated lock, one explicit
  production command runs the defined stages without extra author prompts
  about how to perform each step. It resolves surfaces and controls, builds
  narration/timing, compiles the runtime and presenter data, runs preflight,
  and produces requested local preview/draft/final artifacts when each stage's
  prerequisites are met. A stage that needs new content review, service
  consent, sign-in, or publish/upload approval stops at that boundary.
  A saved recipe does not authorize model/Speech calls, live capture, resource
  changes, or publishing on reopen. Rebuilding from current accepted local
  assets needs no model call.
- **PIPE-PROD-5 — Persisted stage contract:** Each stage records its type and
  implementation/schema version, input lock/hash, dependency artifact hashes,
  state (`pending`, `running`, `waiting-review`, `succeeded`, `failed`,
  `cancelled`, or `stale`), output hashes/locations, evidence and diagnostics.
  Write artifacts to a new app-owned run location, verify them, then commit
  the completed stage record. Never replace a last-good artifact with partial
  output or put credentials/send approvals in a run record.
- **PIPE-PROD-6 — Invalidation and reuse:** Cache only verified artifacts with
  matching stage version, complete input/dependency hash, and current
  review/gate bindings. A reference/Pack/runtime/fixture/action change
  invalidates affected compilation and downstream outputs; a narration/voice
  change invalidates that cue's synthesis, timing, later timing offsets and
  dependent renders. A render-profile-only change preserves accepted story
  and audio but reruns profile-sensitive layout/preflight/capture/output
  checks. Unaffected content can be reused. Never mix segments from different
  locks merely because their cue names or time ranges match.
- **PIPE-PROD-7 — Resume and cancel:** Reopening shows interrupted runs without
  restarting them. An explicit Resume revalidates the lock and completed
  artifact hashes, then resumes only missing valid local stages. A changed
  lock requires a new run; a corrupt cache entry is rejected. Cancellation
  stops owned work, releases the capture slot, preserves last-good outputs,
  and leaves partials diagnostic-only. Network requests or approvals are not
  replayed by resume; uncertain external effects need inspection and a new
  deliberate action.
- **PIPE-PROD-8 — Comparable outputs:** One compiled edition supplies narrated,
  stage and record modes, the published-site control surface, video timeline,
  captions/chapters and presenter assets. At shared logical checkpoints,
  modes must agree on action order and simulation state, excluding documented
  stage-only omissions such as scripted zoom/audio. Objects cannot appear
  before their creation transition. Seek/reset/replay must restore the same
  state and reject stale callbacks. Compare actual traces and rendered state,
  not only the planned action list or successful process exit.

### Verified reuse map and remaining manual work

The following adaptation map uses the reference commit `5536622` to identify
technical behavior. It does not import that application's data, assets or
scenario. The earlier source context below remains part of the record.

| Reference behavior | Demo Creator module or contract | Exists or proposed | Measurable check |
| --- | --- | --- | --- |
| Pack controls and local state; `interact.ts` target checks and native input events | `src/shared/prototype-stage.ts`, `src/main/prototype-workspace.ts`, `src/shared/pack-consumer.ts` | Manifest, public Pack kit, offline preview and typed dispatch exist; goal coverage and writable controls are proposed | A selected typing cue must reach a writable Pack field; verify two distinct fields and preserve their values, in unrelated Packs |
| Goal and Story workflow | `src/renderer/index.ts`, `src/main/chat-service.ts`, `src/shared/demo-actions.ts`, `resources/agent-runtime/` | Story copying and demo action mapping exist; explicit Prototype goal selection and packaged task/skill dispatch are proposed | Exercise real dispatch payloads, failed/corrected replies and legitimate questions; original Story is unchanged |
| Frame clock, transitions and state | `src/playback` (proposed), `src/renderer/prototype-stage.ts`, `src/shared/prototype-stage.ts`; `StageMode.tsx`, `time.ts`, `stage.ts` in the reference | Typed stage and forward rehearsal exist; timed frame runner is proposed | At 50 fps, compare ordered action state and settled destinations across repeated runs; keep drift under 100 ms and cursor jumps at or below 2 px under ADR 0006 |
| Cursor and typing | `src/renderer/prototype-stage.ts` and the separate cursor/typing owner in #76; `interact.ts` in the reference | Target dispatch exists; actual stage motion and typing choreography are separate work | Compare pointer travel, press and typing timing against the shared frame clock; verify the destination control is writable |
| Word-anchored narration and synchronized captions | `src/shared/model.ts`, `src/shared/demo-actions.ts`, playback and render contracts; `time.ts`, `DemoPlayer.tsx`, `scripts/export-rehearsal-captions.mjs` in the reference | Cues and narration exist; word-boundary timing and synchronized captions are proposed | Change wording, then compare action and caption boundaries to the cue's verified word events |
| Scale and export | `src/renderer/prototype-stage.ts`; `scripts/ui-scale.mjs`, `scripts/capture-demo.mjs`, `scripts/assemble-demo.mjs` in the reference | Isolated stage exists; generic size checks and media/export are outside this implementation | Compare unrelated Packs at 1280×720 and 1920×1080; check control visibility and geometry, and keep export checks separate |

Source identity was checked on 2026-11-06. Git worktree metadata locates the
source owner's `caldova-v2-custom-training` branch at
`Q:\Copilot\repos\copilot-worktrees\caldova-demo\caldova-v2-custom-training`,
HEAD `b60c37485dff8592cdcfc8aa10f44edbba9efedf`. The named primary
`C:\Users\asabbour\Git\caldova-demo` instead contains `main` at
`b13231cb1ce3b96b0ed92e771c70f5962456bb12`, without these playback files.
The historical `sabbour-upgraded-waddle` source at
`b9382453ce722ec340cd0f9804d0226fab5155d0` is secondary and lacks the newer
frame-clock API. The following file/line citations refer to the verified
`caldova-v2-custom-training` checkout. They are adaptation points, not Demo
Creator implementation evidence. No source test, media, or service was run.

| Verified source contract | Proposed extraction/adaptation |
| --- | --- |
| `src\demo\types.ts:19–41,133–171`, `scenario.ts:5–99`, `interactions.ts:5–17`: typed cues, shared story IDs/route/view/speaker, fixture state, phrase/fraction anchors and click/hover/scroll/type/select/focus/zoom/switch/drag operations. | Normalize supported operations to the app's typed choreography and Pack controls; parameterize edition fixtures. Do not copy Caldova facts or hand-authored per-edition decisions into generic defaults. |
| `src\demo\reducer.ts:193–275`, `store.tsx:40–55`: initial state, checkpoint reconstruction, reset generation, guarded stale processing ticks, route/beat initialization. | Extract state transition/checkpoint semantics into versioned Pack state and runtime contracts; add shared cross-mode continuity checks. A URL jump is checkpoint navigation, not arbitrary-time seeking. |
| `src\playback\DemoPlayer.tsx:19–31,393–418`: `window.__DEMO_API__` provides `state`, `status`, `enableNarration`, `start`, `pause`, `jump`, `log`, `interactions`, and capture-only `advanceCaptureFrame`. | Preserve verified semantics behind the typed published-demo runtime; generalize only the missing operations in the playback spec. This is not the authoring-session SDK canvas adapter. |
| `src\playback\stage.ts:13–43`: `stageActions`, `isQuiet`, `pressCount`, `cueStartPosition`, `restorePlan`. `zoom-bounds.ts:7–14`: `clampZoomTranslate`. | Reuse stage derivation, checkpoint-plus-replay and bounded zoom math. Validate quiet-step grouping against visible changes and pre-creation state, not source-specific cue assumptions. |
| `scripts\narration-tools.mjs:22,256–421`, `synthesize-narration.mjs:193–333`: input hashes, word-boundary captions/evidence, 500 ms HD tail silence, staged immutable assets and manifest-last publication. | Adapt synthesis/cache/evidence helpers to the app's cue/voice contracts. Keep original audio and boundary events. The app's PIPE-ST-6 requires enough verified zero PCM padding to cover the last boundary, not merely a fixed source tail. Service readiness/consent remains separate. |
| `scripts\capture-demo.mjs:21–44,513–635,778–779,908–914,1193–1225`: real-time capture versus full frame sequence, 50 fps, exact 20 ms stepping, progress/resume and recapture boundaries. | Adapt a local capture worker with the full production lock, verified asset hashes, one capture slot and explicit resume. Pair audio-clock stepping with browser-clock and animation-time stepping; `advanceCaptureFrame(20)` alone does not advance all motion. |
| `scripts\assemble-demo.mjs:21–145`, `media-captions.mjs`, `media-chapters.mjs`, `mp4-subtitle-flags.mjs`: validate ordered contiguous cue segments, mux audio, captions/chapters and probe output. `package.json:7–26` exposes `talk-track:sync`, `talk-track:timing`, `audio:generate`, `audio:validate`, `capture`, `assemble`. | Replace fixed size/cue/edition assumptions with the approved lock/profile. Keep output probing and provenance; do not copy overwrite flags or per-run delivery behavior into the app. These are source commands, not callable Demo Creator commands. |
| `tests\unit\stage-mode.test.ts`, `scenario.test.ts`; `tests\e2e\frame-capture-sync.spec.ts:3–104`, `narrated-rehearsal.spec.ts`, `manual-controls.spec.ts`, `viewport-fit.spec.ts`: checkpoint, anchor, frame-clock, control and layout assertions. | Adapt contract fixtures and add an integrated play/record/stage actual-order and checkpoint-state comparison. Reading tests is not a passing run or acceptance evidence. |

The source snapshot includes uncommitted changes in `StageMode.tsx`,
`interact.ts` and `tests\e2e\stage-mode.spec.ts`. The committed C-to-clear
binding differs from the working C-to-toggle-cursor, X-to-clear, P-to-pause
and H-help experiment. Keep the app's existing C/ Esc contract until a
separate presenter-key amendment is approved; see the playback spec.
Core snapshot SHA-256 values are `DemoPlayer.tsx`
`9873130BE5EDA759F4A05C722C7E5EFAF73F7D6E04E697638CA4CB0ED4EB7571`,
`capture-demo.mjs`
`D81955645F5D449E23D46F43F86EF6887B9AB01EEFB9573554CE9558C5A8D910`,
and `assemble-demo.mjs`
`690015AFAD757319B2ACB28F021B1480E174D91B5FE00CAB736AB701E941DD09`.

The source owner reports that reference capture, fidelity composites/fix
lists, per-edition story decisions, deployment staging/hash checks and
delivery ledgers still require manual work. Those are handoff observations,
not implemented app workflows. Personal Edge profile copying must not be
adopted: [ADR 0005](../architecture/decisions/0005-app-owned-capture-browser-profile.md)
and the current reference-review boundaries govern product capture. The
minimum adaptation is the typed local stage runner above, not another agent
or orchestration framework.

### Demo Preview canvas and feedback (Proposed)

The author needs to review a generated demo where it plays, pause it, pick
or annotate an issue, and send feedback through Chat. This section owns that
production review workflow. It refines the existing later Preview/Live preview
entries, not the first editor-only SDK adapter slice. All Preview
implementation and acceptance remain Planned. The author selected **both the
interactive demo and video drafts** for the first Preview milestone. One
Demo Preview canvas uses explicit interactive and draft-video artifact modes
with the common workflow below; this choice does not authorize implementation.

- **PIPE-PREVIEW-1 — Open the real artifact:** Open a generated, app-owned
  preview artifact in the existing tab/canvas host. Show its edition, source/
  build revision, mode/profile and current gate/review state. Reopening or
  focusing a panel preserves its stable instance and local notes. Do not
  present an arbitrary unshared browser, an inactive placeholder tab, or a
  live product as a generated preview. The editor remains available when
  preview is missing, loading, failed, incompatible or stale.
- **PIPE-PREVIEW-2 — Pause and pick:** Use the
  [published-demo runtime controls](./playback-and-stage-mode.md#published-demo-control-contract-proposed)
  to pause or navigate interactive preview; use the artifact player's
  verified pause for a video draft. Wait for an acknowledged frozen image/
  state before picking. Both modes support pause, annotation/text feedback,
  explicit Chat Send, guarded proposed changes and regenerated preview.
  Pick a declared control ID when available, or mark
  the pinned image. Picking and annotation operate on a feedback overlay,
  not the live surface DOM or control state. Resume must not Send, Apply,
  clear notes, move marks to another frame, or repeat a committed action.
- **PIPE-PREVIEW-3 — Frozen feedback context:** Create an immutable feedback
  snapshot and keep the author's feedback text/marks as a separate local
  draft. The snapshot records:

  | Context | Required binding |
  | --- | --- |
  | Source and artifact | Project/edition IDs, saved source version, local author draft revision, accepted story hash, exact Pack versions/hashes, production lock, build/artifact hash and revision, selected render profile/mode, and gate/review-only state. |
  | Runtime position | Known cue/action ID, paused clock time and exact capture frame identity when available; selected component/control ID when known. Do not infer an ID from a screen resemblance. |
  | Video position | Actual decoded PTS and time base, image hash, timing-manifest hash and verified cue/action mapping. Use Unknown cue/action if no mapping exists; nominal fps and wall time cannot establish a frame's story position. |
  | Image and annotation | Exact pinned image bytes/hash, pixel dimensions, CSS viewport/DPR, zoom/letterbox transform, normalized mark coordinates, selected control bounds when known, and author's text. |
  | Local authority | Canvas provider/type/instance, current SDK owner/request/epoch when bound, and current source/draft guards. SDK IDs remain distinct from edition/control/clock IDs. These authority fields are validated locally, not supplied as proof by the model. |

- **PIPE-PREVIEW-4 — Reuse bounded annotation primitives:** Reuse mark
  validation and inert image rendering from
  `src\shared\image-annotations.ts:4–25` and the existing Fluent image-markup
  editor in `src\renderer\image-markup.ts:13–64`. These support normalized
  rectangle/arrow/highlight/text/redact/blur marks, Undo/Redo and a separate
  staged result. Retain the validators' bounds, 64-mark, eight-blur and
  240-character text limits. Do not reuse a project-reference write binding
  or invent a `referenceId` for a runtime screenshot. This future feedback artifact has
  its own ownership guard. A send with image evidence uses only the selected,
  current reviewed flattened image and verified model attachment support,
  with the applicable redaction rules; annotation tools alone do not prove
  private content is safe.
- **PIPE-PREVIEW-5 — Deliberate feedback Send:** The author adds text, inspects
  the pinned image/context, and explicitly chooses Send in the existing Chat
  request path. Pause, annotation, selection, a canvas action, rebind or
  resume never starts a model turn. Prepare a bounded, inspectable feedback
  descriptor and exact selected image/text for that one request. This is a
  Proposed purpose-specific extension, not additional hidden context in
  M1's description-only generation or existing `{message, story}` Sends.
  Approve its request schema/disclosure before enablement. Validate model
  capabilities, source/draft/artifact hashes, owner/epoch and target scope
  before dispatch and after asynchronous work. Failed or stale preflight
  sends nothing and retains the draft; it does not retire a valid owner.
  Keep the existing one-step Send pattern: no second feedback confirmation
  or automatic canvas Send. Existing image review and page capture requirements
  still apply before that Send.
  If the selected image cannot be supplied safely to the chosen model,
  block that request and keep its notes/image; never silently omit it.
  The author can instead compose an explicitly text-only request.
- **PIPE-PREVIEW-6 — Review, then regenerate:** Chat may propose an edition
  change set or direct the author to a Pack candidate. Only the existing
  trusted, guarded editor review path applies source changes. Preserve
  whole-batch validation/Apply/Undo, dirty-buffer guards, exact source
  versions and author review; an SDK callback cannot Apply or accept a Pack.
  Shared-Pack changes follow Pack Creator's new-version review and an
  explicit edition pin update. After acceptance, invalidate affected stages
  and let the author explicitly regenerate/refresh the preview from the
  current saved inputs. Keep the old pinned feedback snapshot and label its
  source revision. A new render or candidate does not erase or send notes.
- **PIPE-PREVIEW-7 — Stale context and recovery:** Preserve unsubmitted notes
  and pinned snapshots across local resize/zoom, tab changes, pause/resume,
  cache invalidation, source/build changes and SDK owner loss/replacement.
  Resize uses the stored image-to-display transform; never reuse raw screen
  coordinates on a resized artifact. Flag stale source/artifact or unknown
  timing visibly. A stale target blocks Send until the author captures/
  selects current context and passes current guards; do not silently
  reanchor old marks. Owner rebinding transfers neither Send nor approval.
  Reload shows retained drafts without replay; storage failure must report
  unsaved feedback and leave notes available, not claim persistence.
- **PIPE-PREVIEW-8 — Accessible, focused review:** Use the incumbent Fluent
  controls and tab host, not a new toolbar framework or copied browser UI.
  Give Pause, Resume, pick/annotation selection and Send distinct accessible
  names and visible focus. Offer a keyboard control list and coordinate/text
  annotation alternative, plus accessible mark selection/delete/Undo. Keep
  text feedback possible without pointer drawing. Announce paused, stale,
  loading and failed states without stealing editor focus. Controls and
  notes stay usable at narrow widths and 200% zoom. Respect reduced motion
  for authoring affordances; authored runtime/profile motion retains its
  explicit playback contract.

Use SDK registration, `session.rpc.canvas.action.invoke` transport, typed
main-owned operations and owner lifecycle from
[CHAT-50](./chat-and-agent-ui.md#canvas-and-owning-session-integration-proposed);
do not add a custom canvas API or infer an owner from a runtime global.
Each valid Send creates a fresh one-turn owner under CHAT-50. Do not send a
second model turn on a retained owner. Mounted panels/notes survive retirement,
but only an explicit eligible rebind to the new epoch authorizes later canvas
actions; old callbacks cannot inherit it. Restore/rebind does not replay Send.
`src\shared\sdk-canvas.ts` currently defines editor navigation/status ownership,
not a delivered Preview type. The first F1/adapter implementation remains
the editor round trip. Register Preview only when its runtime, feedback
request contract and native boundary are implemented and verified. First
Preview also requires a draft artifact producer with a source/profile/timing
manifest under DEL-6 and DEL-26. Deliver that minimal review path with M2's
preview checkpoint; M4 retains specification-verified final rendering and
the remaining film deliverables.

### Authoring interface

M1 includes the project, reference, edition, story-planning, and review screens
below. The following pipeline screens remain requirements for later
milestones.

#### M1 authoring interface

The custom shell direction is approved. Its implementation acceptance remains
partial until each criterion has evidence. It preserves the approved M1
authoring behavior and does not change the project or story data contract.

| ID | Screen | Required M1 behavior |
| --- | --- | --- |
| PIPE-M1-UI-1 | Project editor | Create and edit the project name and description. |
| PIPE-M1-UI-2 | Project references | Add, edit, and remove project references. Show which editions link to each reference. Ask for a URL when a web reference has a title but no URL. |
| PIPE-M1-UI-3 | Edition editor | Create, rename, and edit editions. Link or unlink project references by selecting existing project references. |
| PIPE-M1-UI-4 | Story planner | Request a model draft; add, edit, reorder, and remove cues and their planned actions. Show the cue order, narration, action kind, target when present, and action summary. Use a document-first reading state: keep story content primary and reveal row-level controls on pointer hover or keyboard focus. Do not make controls hover-only; keep them keyboard reachable with visible focus. Do not show Pack component IDs, fields, pickers, badges, or other Pack UI in M1. |
| PIPE-M1-UI-5 | Plan review | Show a candidate beside the current plan when replacement is proposed; offer **Discard** or **Apply** while it is pending and follow PERM-9 for authorization. Show the saved story and actions in order and let the author separately mark the edition reviewed. Show the draft state again after a story, action, or reference-link edit. Keep existing Pack component fields in the schema and preserve them unchanged across load, unrelated edits, candidate review, Apply, and save; never render them as M1 editor or diff content. Keep essential review actions visible while row-level controls follow the document-first hover/focus behavior. |
| PIPE-M1-UI-6 | App shell | Use a custom title bar with Demo Creator branding and Fluent 2 as the design language. Keep the title bar limited to branding, project identity, and custom minimize, maximize/restore, and close controls. Put **New project**, **Open**, and **Save** in a compact workspace command area outside the draggable title bar. Put **Settings** at the bottom of the sidebar and make it available with or without an open project. Open a minimal, keyboard-accessible two-pane Settings dialog with only a **Copilot** section. Keep connection status and diagnostics in Settings, as defined in the [CHAT-36/44 readiness contract](./chat-and-agent-ui.md#copilot-readiness-and-connection-card-contract--proposed). When Copilot blocks generation, show its diagnostic beside the disabled **Generate draft** button and direct the author to Settings. Show save state and other operation status or errors in the workspace command area, not in the title bar. Apply Fluent 2 typography, spacing, neutral and semantic color tokens, corner radii, interaction states, visible focus, and consistent monochrome outline icons. Use the official [Fluent 2 guidance](https://fluent2.microsoft.design/) and the public [Copilot Desktop screenshot](https://github.com/user-attachments/assets/50f215b5-f708-444e-83f7-3303bfa97963) and [video](https://youtu.be/SsFU0w3KrI4?t=2705) as close visual references for the frame, pane hierarchy, navigation, spacing, and neutral surfaces. Keep the main pane white, the navigation compact and gray-blue, its selected row tinted, and its dividers thin. Keep the shell usable at smaller supported window widths. The current navigation target is about 248 CSS pixels; this is a proposed value, not a measurement from either reference. Keep Demo Creator branding and the approved M1 workflows. Provide a draggable blank/title area and keyboard-reachable window controls with visible focus. Keep controls outside the drag region. Preserve native resizing, Snap Layouts, title-bar double-click, and Windows shortcuts. Route custom close, Alt+F4, and other native close requests through one gate. If work is dirty, offer Save, Discard, and Cancel. A failed save or Cancel keeps the window and edits. Wait for an active save to finish before closing. Use narrow allowlisted IPC actions only from the trusted app window, and request a normal window close rather than force-exiting. Do not copy GitHub branding, assets, or source. |

**Cue screenshot corrections — Proposed.** These additions refine
`PIPE-M1-UI-4`; they do not change story data or authored text.

- **PIPE-M1-UI-7 — Action row alignment:** Format the action-kind selector,
  including **Click**, as a readable Fluent control at the action-text size.
  Keep resting and hovered views quiet and document-like, with tight, consistent
  spacing between cue headings, narration, and action rows.
  Align action kind, optional target, and action summary in a stable row.
  Provide exactly one **Add action** control per cue, after its action list,
  including when the list is empty. Keep append and reorder behavior; do not
  repeat insertion controls between action rows. Align **Add action** with
  the action content without overlapping fields. Remove the
  decorative leading em dash between target and summary, not punctuation
  from authored content. Keep accessible field labels and editing behavior.
  Wrap long narration, targets, and summaries without overlap. Empty targets
  must remain usable; stack fields in the same reading and focus order when
  the edition pane is narrow.
- **PIPE-M1-UI-8 — Direct cue controls:** Replace the cue ellipsis menu with
  direct **Move up**, **Move down**, and **Remove cue** Fluent icon buttons in the cue
  heading. Reveal them on cue hover or keyboard focus within the cue, with
  visible focus, accessible names, and tooltips. Use compact icon-only buttons
  for cue/action row operations, including the single **Add action** control
  and action drag handle,
  with targets at least 32 × 32 CSS pixels. This treatment applies only to
  these operations; keep action kind, target, and summary text readable and
  unchanged. Keep
  them visible on devices without hover and reserve space so they do not
  shift or cover content. Disable unavailable moves at the first and last
  cue, including a single-cue story. Keep cue selection keyboard reachable
  through the heading or a labelled direct control.
  Reveal action-row editing controls only on hover or keyboard
  focus within that action row. Cue hover or focus must not reveal every
  action row's controls or repeated action-insertion chrome.
  Let the author drag actions within one cue using a dedicated compact drag
  handle, revealed only on that row's hover or focus. Dragging must start from
  the handle, not editable text; preserve normal text selection and editing.
  Commit the new order only on a valid drop within the same cue. Escape,
  pointer cancellation, or a drop outside that cue leaves the order unchanged.
  Keep keyboard **Move up** and **Move down** buttons with disabled boundary
  states. Reuse existing order, save/autosave, and Undo/Redo behavior; preserve
  stable IDs and exact content. Do not add cross-cue action moves, cue
  dragging, a new drag framework, persistence, or schema.

Retain existing action-row and edition actions, save/autosave and Undo/Redo
behavior, review-state reset, stable IDs, selection, and focus recovery after
cue moves or removal. Preserve existing deletion confirmation and cancellation
rules. These corrections must not rewrite narration, targets, or summaries,
send a model request, or change the project schema.

#### Cue-first authoring and plan completion (Proposed)

**PIPE-M1-UI-9** refines `PIPE-M1-UI-4` and `PIPE-M1-UI-5`. It replaces the
icon-only **Add action** treatment in `PIPE-M1-UI-8` with the visible labelled
control below. Other cue/action movement, selection, save, and review safeguards
remain in force. Edition proposal review follows the amended
[CHAT-48/49 contract](./chat-and-agent-ui.md#three-panel-workspace-and-canvases).

**Source baseline.** `src\shared\model.ts` defines a cue as narration plus an
ordered `actions` list. Actions have `kind`, `summary`, and optional `target`.
The renderer already has insertion, editing, movement, and removal handlers.
Its action insertion control is an unlabelled plus visually, and the action
editor opens from the kind chip. **Mark reviewed** is in **Edition actions**;
**Copy for review** is in the edition heading. `markReviewed` validates the
plan and saves it. There is no story playback or compile command in this flow.

The proposed canvas must make this sequence clear: **Write narration → add
the actions to show → review the plan**.

1. **Show the parent and child structure.** Keep one ordered story document.
   Each cue has a numbered heading, a **Narration** field, and a named
   **Actions** section with its count and ordered rows. Show **Cue 1**, not a
   new cue-name field. A collapsed cue shows a narration excerpt and action
   count. Opening a linked action expands its parent cue. Keep narration,
   action kind, summary, and an authored target readable in the resting view.
   A cue with no actions shows **No actions in this cue. Add an action, or
   leave this cue as narration only.** Zero actions is valid.
2. **Make insertion visible.** Keep one text-and-icon **Add action** button
   after every expanded cue's action list, including an empty list. Keep the
   button visible without hover. It opens an inline form at the end of that
   cue's list with **Action type**, **Summary**, **Target (optional)**,
   **Save action**, and **Cancel**. Default to the existing `click` kind.
   Offer only `click`, `type`, `select`, `scroll`, `altTab`, `zoom`, `hover`,
   and `hold`; display `altTab` as **Alt+Tab**. Focus Summary so the author
   can describe the action immediately. Keep **Add cue** visually separate
   from **Add action**. A slash menu is an optional shortcut, not the
   discovery path.
3. **Edit directly and preserve valid source.** Each action has a labelled
   **Edit action** control that opens the same form within its cue. Stage new
   action fields and action edits in a renderer-local buffer until
   **Save action**. Require a non-blank summary before committing. An empty
   target remains optional; never invent a summary or execute or resolve a
   target. **Cancel** leaves the saved action and review state unchanged.
   Saving adds or updates one action through the existing edit/autosave and
   Undo/Redo paths and returns the edition to Draft. Preserve stable IDs on
   edit or movement. Do not send an incomplete action to project autosave.
   Keep a form's input through rerenders and require save or explicit discard
   before replacing its project, closing its canvas, accepting a proposal,
   marking the plan reviewed, or copying the plan for review.
4. **Keep order and removal in context.** Provide **Move up**, **Move down**,
   and **Remove action** on each action row. Disable unavailable moves.
   Retain the within-cue drag handle as a pointer shortcut, with the same
   keyboard controls. A valid drop changes only that cue's action order.
   Escape, cancellation, and an out-of-cue drop change nothing. Restore focus
   to the moved row, the nearest remaining action after removal, or
   **Add action** after removing the last action. Preserve cue movement and
   removal and the existing Undo/Redo behavior.
5. **Expose the real next step.** Put **Mark reviewed** in the edition
   heading as the primary completion action. Show the edition's Draft or
   Reviewed state and cue/action counts. Keep **Copy for review** secondary;
   it remains a local clipboard snapshot under the following proposal.
   Review requires at least one cue, non-blank narration in every cue, and
   a non-blank summary for every action. Save or cancel an unfinished action
   form before marking the plan reviewed. Apply or discard a pending story
   proposal first. Show the reason beside an unavailable review action and
   link to the first incomplete field. Wait for saving and resolve save
   errors or external conflicts before reporting **Reviewed**. Marking
   reviewed saves the plan; it does not produce a playable demo. After
   success show **Plan reviewed** and keep **Copy for review** available.
   Later committed story, action, or reference-link edits return it to
   Draft. Do not show inactive **Play**, **Preview**, or **Compile** controls.
6. **Support keyboard and assistive technology.** Use labelled cue regions
   and ordered action lists. Control names include cue and action positions.
   Expose expansion state and keep collapsed fields out of the focus order.
   Enter and Space activate buttons; Tab reaches every action. Associate
   required-field errors with their fields and announce committed additions,
   moves, removals, save failures, and review completion once through a polite
   status region. Keep visible focus and at least 32 × 32 CSS-pixel control
   targets. Reflow action rows and forms into one column in a narrow pane.
   Preserve the same reading and focus order, long authored text, forced-color
   visibility, and the existing Chat-below-canvas behavior at 720 CSS pixels
   or less. Hover must not be required to find insertion or editing.

This revision uses the existing logical Demo schema, project store,
validation, autosave, review-state, and clipboard contracts. The action-form
buffer is new renderer state, not a second story model or a persisted schema
field. Timing, executable actions, a playable preview, and compilation need
the later production capabilities; this revision adds none of those engines.
Keep stored `componentRef` values unchanged and out of the M1 interface.

#### Copy the active script for review (Proposed)

**Status:** Proposed. All acceptance criteria for this addition are Planned.
An author can paste a readable script into an existing email, Teams message,
or document. Copying produces a snapshot; it does not send the script or start
a collaboration workflow.

**Source-verified baseline.** The current
[M1 model](../../src/shared/model.ts) stores project and edition names,
ordered `story.cues`, cue `narration`, and ordered actions with `kind`,
`summary`, and optional `target`. The
[edition editor](../../src/renderer/index.ts) labels cues by their current
one-based position and shows all three action fields. Its input handlers
update the working project before autosave completes. `savedProject` is a
separate saved snapshot; `ProjectStore.getOpenProjectContext()` also returns
saved data, not the latest renderer edits. The current preload has no
clipboard-write operation. Electron clipboard access already exists in the
main process for resource intake; that clipboard-read path is not part of
this proposal.

- **PIPE-M1-UI-9 — Copy for review:**
  - **Placement and scope.** Add one always-visible Fluent **Copy for review**
    button beside the active edition heading and its existing edition
    actions, outside the draggable title bar. Show it only in that edition's
    **Editor** pane, not **Changes**, project details, references, or Welcome.
    Copy every cue in that edition, regardless of cue/action selection.
    Never substitute the default edition, a chat candidate, other editions,
    or other projects.
  - **Snapshot and save state.** At activation, capture the working project
    name and active edition's name and story from renderer memory. Include
    input changes already reflected in that memory, even while autosave is
    queued, pending, or failed. Freeze these values before awaiting the
    clipboard response; later edits or navigation cannot change the copy.
    Do not copy the older `savedProject` or reread saved YAML. Do not queue,
    flush, retry, or wait for a save as part of copying. Existing automatic
    saving and window-blur saving continue independently. Copying is not
    evidence that edits reached disk.
  - **Reading order and labels.** Use the project name as the document title,
    followed by **Edition:** and the edition name. For each cue in stored
    array order, add **Cue 1**, **Cue 2**, and so on, then **Narration** and
    that cue's narration, then **Planned actions**. Number actions within
    each cue in stored array order. Each action contains **Action type**,
    **Target** only when nonblank, then **Action summary**. Use the editor's
    current kind labels: **Click**, **Type**, **Select**, **Scroll**,
    **AltTab**, **Zoom**, **Hover**, and **Hold**. Preserve authored
    punctuation, Unicode, and line breaks as text; do not interpret Markdown
    or HTML. Show **(empty)** for an empty name, narration, or summary,
    and **No planned actions.** for a cue with no actions. These reading
    placeholders do not change authored values.
  - **Included and omitted data.** Include a target only from the action's
    visible authored `target` field; do not resolve it into another value.
    Omit project/edition descriptions, references and asset contents,
    review badges, candidates/diffs, chat, controls, selection, internal
    project/edition/cue/action IDs, Pack/component references, app-owned file
    locations, hashes, and credential or other hidden metadata. M1 has no
    authored cue title, speaker/persona, duration, or timing field. Do not invent
    these fields or add timestamps or runtime estimates. Field selection, not
    blanket text redaction, defines the copy: keep intended authored text
    in the included fields. Do not add app-derived local paths, secret
    metadata, or resource addresses. Do not claim to detect secrets that
    an author has written in the visible script.
  - **Availability and accessibility.** Disable the button when the edition
    has no cues, while the existing `isWorkspaceBusy()` gate applies, or
    while a copy request is outstanding. Do not require reviewed status,
    a successful save, a model, or a connected account. Incomplete draft
    cues remain copyable. Explain the empty state with **Add a cue to copy
    the script.** Explain busy states without starting work. Keep the
    button keyboard reachable with a visible focus indicator and the
    accessible name **Copy for review**. Keep it visible without hover;
    wrap the heading actions without overlap in a narrow pane.
  - **No authoring effect.** Copying must not change source data, review
    state, selected cue/action, candidates, editor or chat Undo/Redo,
    pending edits, save/error indicators, or normal focus behavior. It
    creates no file or saved review record. The clipboard write is its
    only requested external effect. No messaging, feedback import,
    email/upload, share service, PDF, generalized export API, dependency,
    clipboard read, permission prompt, account/model call, or network
    request is added.

#### Later pipeline interface

These interface requirements are retained for later milestones. They are not
M1 scope.

| ID | Screen | Required behavior |
| --- | --- | --- |
| PIPE-UI-1 | Brief and cast wizard | Collects every brief and cast field, validates voices against the TTS service, and asks for the URL when a reference arrives as a title only. |
| PIPE-UI-2 | Storyboard | Lists cues by chapter and persona, and shows a total-time meter against the length cap. The meter turns to an error state when the runtime exceeds the cap. |
| PIPE-UI-3 | Choreography timeline | Shows actions over the narration waveform and word timings. Drift, overrun, late-anchor, and dead-air warnings appear on the affected action. |
| PIPE-UI-4 | Surface studio | Shows a surface beside its reference capture and lets the author edit fixture values. A fixture edit updates every surface that uses the value. |
| PIPE-UI-5 | Capture panel | Shows the live capture browser view, a **Take over** control, and pending mutation approvals. See [Live capture browser](./live-capture-browser.md). |
| PIPE-UI-6 | Preview | Plays the edition in each playback mode. |
| PIPE-UI-7 | Gates panel | Lists every gate with its result, measured value, threshold, and evidence. See [Quality gates](./quality-gates.md). |
| PIPE-UI-8 | Decisions inbox | Lists middle-confidence decisions with their top two or three options. See [AI decision layer](./ai-decision-layer.md#confidence-based-autonomy). |
| PIPE-UI-9 | Publish | Shows published versions per edition and offers redeployment from a known-good Git commit. See [Render and delivery](./render-and-delivery.md). |
| PIPE-UI-10 | Setup wizard | Runs on first start and from **Settings**. Shows the status of each connection (GitHub and GitHub Copilot, Microsoft 365, Azure, and Microsoft Foundry) with a **Test** control, and explains why a dependent feature is disabled. See [Setup and connections wizard](./setup-and-connections-wizard.md). |
| PIPE-UI-11 | Chat, canvases, and Activity | The proposed three-panel workspace places Projects on the left, a tabbed canvas host in the middle, and Chat on the right. Under amended CHAT-48/49, edition proposal review stays inside the Editor instead of a separate Changes tab; project-history placement remains Proposed. Activity shows only real agent events. Chat activity details start collapsed, while status, errors, and requests for input remain visible. Project/edition indicators link to the same Activity run. The accepted M1b foundation and proposed revision are distinct; see [Chat and agent UI](./chat-and-agent-ui.md). |

Chat, canvases, and the screens in this table all change the story model
through the same typed edit operations, so no screen holds a separate copy of
the source.

## Contracts and boundaries

The logical M1 schema, YAML storage, and desktop/SDK choices are approved only
within the M1 scope above. Later subsystem contracts in this section remain
proposals.

- **Project source.** A project is a folder that can be stored in Git. The M1
  project file and its nested edition records carry the schema version.
  References live in the project record; editions link to them by ID. An
  edition record contains its story plan and reference IDs, not copied
  references. See [ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md)
  for `demo.yaml`, safe YAML parsing, and media/save ordering. Later pipeline
  data and outputs remain outside the M1 contract. Per-project Git history,
  checkpoint, and GitHub publishing behavior is a separate proposal in the
  [project version history specification](./project-version-history-and-github-publishing.md);
  it does not follow from the physical folder layout alone.
- **Copy-for-review clipboard (Proposed, PIPE-M1-UI-9).** Add one narrow,
  typed operation through `src\shared\ipc.ts` and `src\preload\index.ts`.
  The renderer supplies only the captured names and ordered narration/action
  fields needed by the reading format, not a DOM dump, full project, file
  path, arbitrary HTML, or generic clipboard command. Keep working drafts
  copyable without requiring the stricter saved/reviewed-plan validation.
  The main handler checks the allowed payload shape and action kinds and
  uses the existing trusted-app-window/main-frame gate before touching the
  clipboard. It generates both formats from the same captured data and
  uses Electron `clipboard.write({ html, text })` for formatted paste plus
  plain-text fallback. Escape every authored string as text in app-owned,
  inert headings, paragraphs, and lists. Generate no links, scripts, event
  attributes, images, embeds, local-file references, hidden metadata,
  external styles/fonts, or resource loads. Authored URL-like text remains
  literal text, never an app-generated link. If the formatted write is
  unavailable or fails, try `clipboard.writeText` once with the same plain
  reading view. Expose neither clipboard reads nor a general clipboard
  service. This local Electron extension needs no data migration or ADR.
- **Recent-project metadata (Approved).** The main process owns one
  `recent-projects.json` file under Electron `app.getPath("userData")`.
  Its shape is `{ "schemaVersion": 1, "entries": [...] }`; each
  entry contains only `projectFilePath` and `name`, both non-empty strings,
  with an absolute project-file path. Entries must have unique normalized
  path identities under `PIPE-M1-RECENT-3`. Array order is the most-recent-first
  order; no timestamp or separate project-ID index is required. Validate the
  whole document before using or replacing it. This file is separate from
  `demo.yaml` and M1b chat metadata; it changes no project schema. Names and
  local paths stay on the device and must not enter model requests or remote
  services. Extend `src\shared\ipc.ts` and `src\preload\index.ts` with narrow,
  typed list, open-recent, and remove-entry operations. New handlers must
  validate input and accept requests only from the trusted app window.
  Open and remove must resolve an entry in the main-owned list, not accept
  an arbitrary renderer-supplied filesystem target. Keep filesystem access
  in the main process. The current worktree implements these approved
  catalog operations. C4 also implements the separate sidebar, rename, and
  settings actions below.
- **Resource/project extensions (Proposed).** Keep the existing project-owned
  `references` collection and edition links. Extend `Reference.kind` with
  `document`; retain `title` and map the resource description to `notes`.
  The optional project field `defaultEditionId` is implemented under
  `PIPE-PROJECT-UI-4`. The validator must accept unchanged legacy projects
  and preserve legacy `figma` kinds.
  Older binaries will reject new document records or the new field; they must
  never rewrite them as if supported. The same source/file validation and
  last-good-save boundary applies to every new resource.
- **Project settings.** Store the nonsecret
  `autoEnrichResources` boolean in main-owned app-local per-project settings
  under Electron `userData`, separate from `demo.yaml`, the recent catalog,
  and disposable chat/request history. Reuse the main-owned local metadata
  pattern in `ChatMetadataStore`, but key settings by the recent catalog's
  canonical Windows project-file path identity. This allows settings for an
  inactive catalog row without opening its YAML. Do not key by name or
  project ID alone. Keep settings independent of the YAML revision and
  chat-state recovery so saving, renaming, or rebuilding a canvas cannot reset OFF.
  Copy an explicit false through any settings migration before applying
  missing-field defaults. A missing record defaults ON; invalid, unreadable,
  or unsupported stored settings instead suspend automatic sends with a
  visible settings error. Preserve those bytes and existing imports; never
  treat an unreadable OFF as a missing value. Serialize and validate sibling
  writes before replacement, keep the last good settings on failure, and
  acknowledge saved changes only after success. Remove from list and Recycle
  Bin recovery must not erase the setting.
- **Resource requests and ownership (Proposed).** Main owns clipboard reads,
  validated project paths, native copied-file decoding, bounded prepared
  text/image payloads, exact original `.docx` attachment preparation without
  local DOCX parsing, and target-bound model responses. Renderer owns focus,
  drop/paste affordances, working edits, and disclosures. Extend the typed
  preload/IPC allowlist; validate sender/main frame with
  `isTrustedAppWindow` and recheck all payloads in main. Resolve dropped-file
  paths through Electron's preload `webUtils.getPathForFile` or native
  clipboard data, not a generic renderer path-read API. A proposed
  resource-aware prompt extends `{message, story}` only with the selected,
  prepared resource representations; image bytes use explicit SDK
  `MessageOptions.attachments`. Metadata enrichment is a separate purpose
  with a strict title/description-only output, not the Story response schema.
  Newly copied references can still be unsaved: validate their working
  reference snapshot against the active project and expected saved version,
  then resolve only their safely copied project URIs. Bind results to those
  working IDs and field snapshots without requiring or silently performing
  a YAML save.
  Persist no live request, approval, or automatic retry job for replay.
  [ADR 0011](../architecture/decisions/0011-bounded-resource-context-and-enrichment.md)
  records the resource representation/enrichment proposal. Its earlier
  preview-confirm wording describes the prior chat proposal; `CHAT-40`
  replaces that step for this user-directed revision. ADR 0010 and the
  original `CHAT-35` remain the implemented baseline, not evidence that the
  new one-step send or editor-local review has shipped.
- **Resource implementation boundaries (Proposed).** These are change
  locations, not implementation evidence:

  | Boundary | Existing files and bounded responsibility |
  | --- | --- |
  | Authoring and navigation | `src\renderer\index.ts`, `styles.css`: resource intake, link forms, metadata fields/status, nested Projects/editions, context menus, settings selection/disclosure, default-edition choice, confirmations and focus. Reuse current canvases and switching/close guards. |
  | Typed transport | `src\shared\ipc.ts`, `src\preload\index.ts`: narrow intake, settings, request, and safe-delete operations; native dropped-file path resolution; no raw filesystem bridge. All new operation names are proposals. |
  | Domain/schema | `src\shared\model.ts`, `validation.ts`: document references, `defaultEditionId`, valid links, and unchanged legacy round trips. Do not reuse the media-kind fallback as document validation. |
  | Project/files/catalog | `src\main\index.ts`, `project-store.ts`, `recent-projects-store.ts`: shared picker/paste/drop copy, snapshot/path checks, document save/open/cleanup, catalog rename refresh, and only a proved-safe trash plan. Reuse trusted-window checks and validated catalog targets. |
  | Settings | Keep each project's automatic-enrichment value in the main-owned `projects` section of `app-settings.json`, keyed by the project path hash. Do not put OFF in recent entries or in chat state that recovery resets. |
  | Safe content | `src\main\safe-media.ts` and the proposed `PIPE-RESOURCE-12` media worker: existing media signature checks, inert previews, safe image conversion, document allowlist/path/copy-integrity checks, author-configured decoder/OCR validation, audio extraction, and applicable model/service constraints. No local DOCX parsing/extraction/conversion or parser dependencies. Permit OCR and speech transcription only for an explicitly selected local video under the proposed analysis consent; no general crawler or arbitrary runtime file-reading tool. |
  | Model/runtime | `src\main\copilot.ts`, `chat-service.ts`, `src\shared\chat.ts`: retain live model capabilities, accept selected and disclosed video evidence frames/text only through verified image support, and original `.docx` attachments only through verified SDK/model support. Keep Azure Speech audio transfer as a separate consent-bound request. Separate enrichment from analysis and story consent, validate results, and reject stale/abandoned work. Keep stored-user sign-in, model choice, and no-tools isolation. |
  | Checks | Extend `test\project-store.test.ts`, `validation.test.ts`, `safe-media.test.ts`, `trusted-app-window.test.ts`, `copilot.test.ts`, `chat.test.ts`, catalog tests, and `src\main\electron-smoke.ts`; add narrow settings/native-attachment/ownership fixtures only where new behavior needs them. |

- **Shared Settings implementation shape (PIPE-PROJECT-UI-8, Proposed).**
  Extract two stateless DOM builders into the proposed
  `src\renderer\settings-layout.ts`: `settingsSection` for a subgroup heading
  and description, and `settingsRow` for copy and control slots. Reuse the
  Settings use of `makeSection`, `.settings-connection-row`,
  `.settings-connection-copy`, and `.settings-action-row`. Fluent UI owns
  the controls; each caller owns values, handlers, busy/error state, and
  persistence. Builders mount the supplied control nodes and preserve their
  IDs and event handlers.

  | Target | Change |
  | --- | --- |
  | `src\renderer\settings-layout.ts` (proposed) | Two shared builders with the pane's heading hierarchy and row slots. |
  | `src\renderer\index.ts` | Navigation icons, single pane title, Settings row composition, diagnostics, labeled project path, and explicit secondary appearance for the bordered danger button. Retarget duplicate-title focus hooks to the pane heading. |
  | `src\renderer\fluent.ts` | Reuse `fluentButton`, `fluentCheckbox`, `fluentSwitch`, `fluentField`, `fluentInput`, and icon helpers. Add shield to the existing icon registry. |
  | `src\renderer\styles.css` | Consolidate Settings row spacing, wrapping, compact checkbox treatment, disclosure, callout, and danger-button border. Scope overrides to Settings and account for Fluent host wrappers and actual controls; text-field dimensions must not stretch checkbox inputs. |
  | `src\renderer\permissions-settings.ts`, `src\renderer\video-tools-settings.ts`, `src\renderer\pack-preview.ts` | Consume shared rows; keep grant actions, tool selection, and preview mode state in their current owners. |
  | `src\renderer\voice-settings.ts` | Use the same layout for its Voice controls while retaining its current controller and installation behavior. |

  Existing typed IPC and persistence contracts remain authoritative:
  [scoped permissions](./scoped-permissions.md),
  [video tools](./setup-and-connections-wizard.md#local-ffmpeg-prerequisite-proposed),
  [local dictation](./chat-and-agent-ui.md), and
  [Pack preview](./product-packs.md). Settings construction arranges content;
  existing explicit handlers perform actions and saves. This is routine
  component extraction within the renderer.

- **Stable targets.** Choreography refers to elements only through
  `data-demo-target` values that a pack declares. See
  [Product packs](./product-packs.md#fixture-schema-and-stable-targets).
- **Speech service.** Local export uses one Azure AI Speech voice from
  [Narration in Settings](./setup-and-connections-wizard.md#narration-in-settings).
  The wider production pipeline uses the Microsoft Foundry connection in
  the [setup and connections wizard](./setup-and-connections-wizard.md).
  Once the selected connection is ready, the app sends narration text and
  voice names and receives audio and word-boundary events. It sends no
  other project data. Video STT is a
  separate proposal: after explicit analysis consent, it may send only the
  locally extracted audio to an already configured Speech endpoint. The app
  has no STT integration, and TTS readiness alone does not establish STT
  readiness.
- **Retail prices.** The app reads public price data from the Azure Retail
  Prices API. The API needs no authentication.
- **Language and decision models.** All model calls go through the
  AI boundary. M1 uses only the official Copilot SDK under the
  [M1 connection and context rules](#m1-copilot-connection-and-context-boundary).
  The [AI decision layer](./ai-decision-layer.md) and
  [setup specification](./setup-and-connections-wizard.md) describe wider
  proposals, including a Foundry alternative and `gh` sign-in reuse. Those
  alternatives do not apply to M1. A GitHub sign-in or entitlement alone is
  not a readiness check; M1 must verify stored Copilot authentication and
  the live available-model list.
  Generation approval does not approve the wider Decision-1 catalog,
  chat/A2UI runtime, or MCP/A2A exposure in ADRs 0002, 0007, and 0008.
- **Ownership.** The pipeline owns the timeline and stage hashes. Packs own
  surfaces and targets. The gate engine owns pass or fail results.
  Projects own references. Editions link to project references and own their
  story plan. This ownership applies in M1 and replaces the earlier
  edition-owned reference proposal.
- **Production contract (Proposed).** The recipe, lock, grounding links and
  stage records are later versioned production artifacts, not new fields that
  M1 schema version `1` already understands. Approve their serialization and
  compatibility before enabling them. Pack serialization and exact component
  resolution use [Product Pack format](./product-pack-format.md). A local
  preview or render has no implicit publish authority.

### Speech audio for local export

For [local MP4 export](./render-and-delivery.md#local-mp4-export), Main
passes one saved cue at a time to the service in `src/main/speech-service.ts`.
The service exposes this interface inside Main, not over the renderer bridge:

```ts
export type SpeechStatus =
  | { ready: false; reason: string }
  | { ready: true; revision: string; resourceId: string; voice: string; region: string };
export type SpeechClip = {
  wav: Buffer;
  durationMs: number;
  words: readonly { text: string; startMs: number; endMs: number }[];
};
export interface SpeechService {
  getStatus(): Promise<SpeechStatus>;
  synthesize(text: string, revision: string, signal: AbortSignal): Promise<SpeechClip>;
}
```

Main creates one `speechService` in `src/main/app.ts` for Settings and
export. `getStatus()` reads local readiness without contacting Azure.
`revision` identifies the saved, tested account, resource, region and
voice. Check it before each call and before accepting the result.
Reject a stale revision, cancellation or
provider failure with a safe error. Never retry a billable call automatically.

Send plain narration at natural speed. Return the original 24 kHz, 16-bit
mono PCM WAV (uncompressed audio) and spoken words from that request.
Measure `durationMs` from the original sample count. Filter out punctuation
and sentence events. Divide the SDK's 100-nanosecond offsets and durations
by 10,000 to get cue-relative milliseconds without rounding. Require a
valid, nonempty WAV and a nonempty list of words with text, finite,
nonnegative, ordered starts and positive durations. Preserve the original
bytes and word times for the job. If a word ends beyond the samples, the
exporter applies PIPE-ST-6 to a working copy before
[scheduling](./playback-and-stage-mode.md#timed-prototype-playback).
Bound request time, response size and padding. Reject incomplete, malformed
or excessive results instead of estimating times. See
[ADR 0051](../architecture/decisions/0051-render-the-pinned-stage-with-timed-speech.md).

## Failure and recovery

**Copy for review (Proposed).** Report success through the existing polite
status region only after the clipboard-write call returns successfully:
**Script copied for review.** For the text-only fallback, say **Script copied
as plain text for review.** If the captured values were dirty, queued,
pending, or in a save-error state, append **Includes edits that may not be
saved.** Capture that condition with the content; do not infer saved state
from a later autosave event. Keep existing save errors visible. If both
writes fail, show **Could not copy the script. Try again.** Re-enable the
button for an explicit retry. Reject an unavailable edition, empty story,
untrusted caller, or malformed payload before any write. Never read or
restore the prior clipboard; a failed write cannot promise that its prior
contents remain unchanged. Preserve the working editor in every branch.

M1 must safely parse YAML and report invalid YAML or an invalid or unsupported
project schema without changing the source file. It must identify duplicate
IDs and missing or duplicate reference links. It must preserve the last valid
saved project if a save fails. A Pack reference that passes the M1 shape check
but cannot be resolved is reported as unverified, not as a compatible component.
If generation fails or output is invalid, the app keeps the last good saved
plan and reports the failure. It must not apply partial output, silently
replace a plan, or mark a plan reviewed. Discarding an unaccepted candidate
also leaves the saved plan unchanged. A failed candidate save follows the
same last-good-file rule as any other save.
Missing or expired stored Copilot sign-in, a failed model listing, an
unavailable selected model, or an unenforceable SDK context boundary blocks
generation only. Preserve the stored sign-in and saved project; do not try
token configuration, `gh`, another provider, or a silent model substitution.

For a reference import or media replacement, write the new media to a fresh,
unused path under `references/` with an exclusive/no-overwrite write before
saving its YAML link. Never overwrite an existing file, even when the imported
file has the same name. A failed or interrupted import or YAML save must leave
the last good saved project and all previously saved media unchanged. An
unused new or partial media file may remain. When editing a reference's media,
create the new media first. Reference removal saves the removal of its metadata;
it does not promise immediate physical deletion. Delete unpinned app-owned media
only after the validated YAML change is saved. Keep files needed by current
project data or available editor Undo/Redo. The Proposed Resources contract in
`PIPE-RESOURCE-14` also protects files needed by another staged reference and
requires exact ownership and byte checks before staged-file retirement.
If media deletion fails, report the failure and leave the unreferenced file in
place. See
[ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md).

The current editor keeps removed media while saved history needs it. Opening or
reloading a project resets editor Undo/Redo; closing clears that history. These
transitions do not promise collection of the previously retained media. A file
can remain after reopen and a later save. Eventual collection after history
ends remains unresolved. The author has not chosen between documenting
conservative retention as the product policy and defining a separate bounded
collection contract. This clarification approves neither permanent retention
nor new cleanup behavior.

The approved recent-project list follows `PIPE-M1-RECENT-6` and
`PIPE-M1-RECENT-7`. A removal-write failure leaves the row visible with an
error. After a load or write error, normal project work remains available.
A later explicit create, open, or remove may attempt its own list update
from the last persisted list. Do not queue failed changes for replay or
retry an open or removal merely because the app restarted.
For damaged, unsupported, or unreadable list storage, recovery requires
repairing or restoring the list file outside the app, then restarting.
Do not add an automatic reset, backup-deletion, or project-deletion action.

For the Proposed Resources/project addition, an acquisition failure adds no
broken reference. Enrichment or native-attachment failure does not undo a
successful copy, remove the resource, or overwrite authored metadata; show its
separate status and recovery action. A failed YAML save keeps dirty records available
for retry and preserves the last good saved file and prior resources.
Preserve unused copied files after an interruption if safe cleanup is
uncertain. Settings failures suspend automatic enrichment under the rules
above, not imports or deliberately sent story requests.
Trash failures and partial effects follow `PIPE-PROJECT-DELETE-3`; do not
silently convert them to catalog removal or permanent deletion.

The following failure rules apply only to later pipeline stages:

- A stale lock or failed dependency blocks the stage and keeps the last-good
  artifacts. Follow PIPE-PROD-5 through PIPE-PROD-7; no automatic model rerun,
  silent cache substitution, partial completion claim, or external replay.
- If TTS synthesis fails for a cue, the app keeps the previous audio for that
  cue, if any, marks the cue as stale, and blocks timing layout until the cue
  has current audio.
- If the Retail Prices API is unreachable, the app keeps the last cited price
  with its retrieval time and flags it as unverified. A final render can't
  start while a price is unverified.
- If an anchor phrase no longer appears in edited narration, the action becomes
  unanchored and the timeline reports it as a gate failure. The app doesn't
  guess a new anchor; it can propose one for the author to accept.
- If the app or machine stops during a capture, the capture slot is released
  when the owning process no longer exists. The partial output is kept for
  diagnosis and is never published.
- A failed stage doesn't delete the last successful output of that stage.

## Acceptance and validation

### Windows release setup (Planned)

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Release and local packages keep distinct layouts. | Inspect both outputs. Verify the release omits the Copilot runtime and both Windows ML payloads, and local `package:win` keeps its existing layout. | Planned |
| Setup requires consent and verifies downloads before launch. | On clean Windows x64 without npm, Node.js, or Python, decline and verify no download. Accept and verify both vendor downloads, the seven installed file hashes, and app launch. In separate runs, corrupt each archive or a required file, or block setup by policy. Verify setup reports the failure and does not launch the app. | Planned |

### Written-cue generation (Planned)

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Existing written cues and a new Chat prompt both produce a reviewable sequence. | Use a controlled two-screen Pack and the real single-Edition generation path. Verify each proposal shows cue, screen, target, input, and destination in order. Compare the existing Story's narration, cue order and IDs before and after copy. Verify the source Edition stays unchanged. | Planned |
| Manual editing preserves typed values and resets review. | Edit a proposed input, undo and redo, Apply, save and reopen in nested and split layouts. Verify the exact input survives, review resets to draft, and an unmapped copied action remains editable. | Planned |
| Invalid, stale, and rejected proposals leave the Story unchanged. | Return unsupported targets, ambiguous cues, wrong-screen actions, invalid inputs, and stale results in separate runs. Verify the saved Story and review state are unchanged and each case identifies its cue and repair. Reject a valid proposal and verify no write. | Planned |
| The new variant preserves legacy storage and exact pins. | Round-trip legacy `PackComponentRef` data, nested and split Prototype Editions, a later Apply, and a removed last Pack link. Copy legacy cues and verify narration, IDs and action intent survive with no `componentRef` or executable target. Verify an unresolved cue saves as a draft but cannot be reviewed or rehearsed. Verify the older pin remains readable and runnable from its saved artifacts. Reject mixed targets and Prototype cue fields without a pin. | Planned |

Keep a criterion Planned until the full criterion has been verified. Fixture
Results are unit and integration test evidence; they do not prove every
desktop workflow or live Copilot behavior. The Electron smoke uses the real
renderer, preload, IPC, and project store. It stubs native dialog choices and
local Copilot responses. It checks project saves, reference editing and
linking, cue and action edits, review state, candidate acceptance, and media
cleanup. It sends no project data to Copilot. The package checks below are
separate from this smoke and from live SDK checks.

### Resource authoring acceptance (Planned)

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Resource Chat stages compatible inputs (PIPE-RESOURCE-16). | Paste a native file list with image and URL fallbacks, drop mixed valid and invalid files, choose files with Browse, and remove a chip. Expect one representation per transfer, named failures, no path-string reads, and no library or model effect before the relevant author action. Exercise original-byte `.docx`, unsupported native transport, and local video extraction with a changed decoder hash. | Planned |
| Live Browser observations are redacted on every result path (PIPE-RESOURCE-17). | Put synthetic emails, IDs, keys, tokens, connection strings, form values, and URL paths, queries, and fragments in a signed-in fixture. Inspect snapshot, open, list, switch, and navigate outputs. Expect masks, origin-only URLs, omitted values, and a tree of at most 20,000 characters. Remove sharing or approval, or inject a redaction failure, and expect no page text or title. | Planned |
| Sealed Browser evidence stays local until Send (PIPE-RESOURCE-17/20). | Capture two matching observations in an unsaved Library draft, inject a revision mismatch, and switch Resource drafts before another capture completes. Expect no saved Resource or late result. Select and redact sealed text and a PNG in local review. Compare the selected bytes and SHA-256 with the payload from a fresh explicit Send. Expect zero new evidence bytes on card activation. | Planned |
| Library saves workflow metadata, not Browser PNGs (PIPE-RESOURCE-18). | Build a two-step draft, choose **Add to Resources**, and reopen it in Library. Inspect the saved version, step order, claim kinds, and sanitized origin, capture time, and viewport. Verify no Browser PNG reaches disk. Verify the open Project's reference records and edition links remain unchanged. Reject invalid workflow versions, oversized steps, and unknown fields. | Planned |
| Video and Word use separate evidence routes (PIPE-RESOURCE-16/20). | Extract a local walkthrough with matching decoder hashes, then with changed hashes. Expect review handles and technical metadata from the first run and rejection of the second. Expect no frames or OCR text in the model payload before a fresh disclosed Send, and no Azure Speech dispatch before its separate approval. Reject `.docx` at extraction and compare the native attachment's exact disclosed bytes with the retained file. | Planned |
| Enrichment and tools respect task boundaries (PIPE-RESOURCE-19/20). | Use a fake model with ON, saved OFF, explicit one-time enrichment, malformed output, and Stop. Expect exact disclosed inputs, one batch, and intact author edits and staged files. Replay a foreign or stale tool call. Expect rejection and no effect. | Planned |

### Demo-production acceptance (Planned)

These checks cover the new production proposal, not current authoring
closeout. The retained authoring evidence below does not establish them.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| From saved accepted inputs, one app production command rebuilds a playable edition, timeline, gate report and presenter metadata without extra author prompts or model calls. | Run the defined app workflow twice from the same lock with accepted local narration evidence. Inspect exact story/Pack/reference hashes, ordered actions, checkpoint state, timings and output inventory; compare compiled artifacts excluding declared run timestamps. Do not compare fresh LLM text for byte identity. | Planned |
| Selected references ground a reviewed candidate and remain traceable through Pack/story/control/claim outputs. Reference operations alone preserve the story hash. | Exercise select, request, inspect, Discard and Apply. Refresh a reference without Apply; assert unchanged story and stale dependent results. Reject unsupported DOCX/video representations and unreviewed page evidence before send. | Planned |
| Saved generation machinery replaces ad-hoc prompting while preserving review and consent gates. | First-run recipe fixture returns a candidate and waits for review; rerun from its accepted bytes needs no regeneration. Reopen/resume must make no model, Speech, browser or publish call. | Planned |
| Invalidation reuses only unaffected valid artifacts. | Mutate one reference, Pack, fixture, narration/voice and profile separately. Inspect the affected stage set, preserved accepted content and rejected stale gates/cache entries. | Planned |
| An interrupted run resumes only verified completed local stages and never mixes output locks. | Interrupt after a completed cue artifact; alter one cached byte and one lock field. Resume rejects each mismatch, keeps last-good artifacts and reports the failed stage. | Planned |
| Narrated, record and stage modes preserve actual action order and simulation state at logical checkpoints. | Drive one compiled fixture through all modes; compare actual traces/state and seek/reset/replay. Seed an object visible before creation, a missed action and a stale callback; each must fail. Stage audio/zoom omissions must not hide transition differences. | Planned |
| The selected final profile is checked end to end, not proved by upscale or output metadata alone. | Apply DEL-22 through DEL-25 and GATE-P-8 to native captured/decoded frames, clock trace, audio, frame count and timings. | Planned |
| A real Demo Preview canvas can pause, pick/annotate and send feedback through Chat, then review and regenerate. | Open a generated fixture, pause, select a control or image area, add text, inspect the frozen context, deliberately Send, review/Discard or guarded Apply, then regenerate. Inspect changed source and new artifact hashes. No unrelated browser access. | Planned |
| Pause/annotation/resume/reopen has no automatic Send, Apply or control mutation. | Recording request/store/runtime fixture across each gesture and SDK callback; assert no model/source write and no repeated committed action before explicit actions. | Planned |
| Frozen feedback identifies the correct artifact/position and maps marks after resize/zoom. | Compare image/hash/control ID, paused clock/frame or actual video PTS, profile and source/Pack lock. Resize/200% zoom and letterbox the view; mark coordinates must still identify the same pixels. | Planned |
| The first Preview supports both interactive demos and generated video drafts through the same feedback/review/repreview workflow. | Complete pause, annotation/text, one explicit Send, guarded review and explicit regeneration independently in both artifact modes. Compare new source/build artifacts and retained prior notes. | Planned |
| A variable-cadence video draft does not use requested fps to guess cue/action context. | Draft fixture with 50 fps requested, low observed cadence and drift. Select decoded PTS; assert verified manifest mapping or Unknown IDs and preserved review-only status. | Planned |
| Source/draft/build/owner changes reject stale feedback without losing notes. | Edit source, replace Pack/build, resize, invalidate cache and retire/rebind an SDK owner while feedback is drafted. Assert retained snapshot/text, visible stale state, no late Send/Apply and no silent mark reanchoring. | Planned |
| Feedback uses existing whole-set review/Undo and produces a new preview, not a live page edit. | Seed an invalid/foreign/stale change set and failed save; assert unchanged last-good source. Apply a valid set and Undo through the editor; compare source hashes and explicitly refreshed artifact versions. | Planned |
| Preview failures and keyboard-only feedback preserve the working editor. | Missing/loading/error/offline-model/unsupported-image fixtures; complete text/pick/annotation/Undo with keyboard at narrow width, 200% zoom and reduced motion. Check accessible names, focus and truthful save/status messages. | Planned |

### Copy-for-review acceptance (Planned)

These are source-only offline checks to add for `PIPE-M1-UI-9`. They use
synthetic stories and stub clipboard/IPC services, not the desktop app,
the system clipboard, author media, accounts, SDK sessions, or live services.
They do not establish paste fidelity in email, Teams, or document editors.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| The copy contains only the active edition's readable script, in order. | Extend `test\helpers.ts`'s synthetic project with a second edition, reordered cues/actions, every action kind, optional/blank targets, empty narration/summary, no-action cues, multiline Unicode, and authored punctuation. Execute the proposed formatter and compare complete HTML/text outputs, labels, numbering, and placeholders. Seed distinct IDs, component references, descriptions, references, local asset paths, and hidden metadata; assert their absence. Keep literal authored URL-like text without generating a link. | Planned |
| The copy includes current input changes without saving or changing authoring state. | Follow the source-function/stub pattern in `test\renderer-chat-ui-contract.test.ts`. Make working and saved stories differ; hold the clipboard response and independently simulate queued, pending, failed, and successful autosave plus later edits/navigation. Assert the frozen activation-time output and truthful unsaved note. Assert zero copy-triggered save/flush/retry/Apply/review/history calls and unchanged working data, selection, candidates, Undo/Redo, and save-error indicators. Independent autosave may complete normally. | Planned |
| HTML is inert, and both formats use only the permitted fields. | Execute the proposed formatter with synthetic markup, quotes, ampersands, script/event/style/image/resource payloads, and URL-like target text. Assert escaped authored text and only the app-owned headings/paragraphs/lists, with no executable markup, generated link, embedded bytes, file reference, hidden metadata, or external load. Do not treat authored text as markup or resolve a target. | Planned |
| One trusted operation writes both formats, falls back truthfully, and preserves the editor on failure. | Use the mocked-preload pattern in `test\copilot-preload.test.ts` and trusted-sender cases in `test\trusted-app-window.test.ts` for the new operation. Stub the main clipboard calls: formatted success writes both formats once; rich-write failure attempts text once; double failure reports an error and permits retry. Reject untrusted frames and invalid/empty payloads before writes. Assert no clipboard read, file/store write, permission, SDK, account, model, or network call. Never read the real clipboard. | Planned |
| Placement and state handling stay usable without hover or a pointer. | Source-driven renderer/control fixtures assert the single labelled button only in the active edition Editor, not Changes; visible focus and polite success/failure status; no-cue, busy, and in-flight disabling; re-enabling after failure; and incomplete-draft/offline availability. Check heading CSS for wrapping without changing cue-row rules. Source fixtures do not prove native focus, narrow-window appearance, or destination-app paste behavior. | Planned |

### Existing authoring and pipeline acceptance

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A project can be created, saved, reopened, and edited as `demo.yaml` without losing its name, description, references, editions, scalar types, or cue/action order. | YAML round-trip test against the approved logical schema, including integer `schemaVersion: 1` for the project and every edition. | Verified by `npm run smoke:electron`: the real Electron renderer, preload, IPC, and store created, saved, reopened, and edited the project. Assertions checked project and edition versions, names, description, references, two editions, review states, saved cue/action order, and edited narration after reopen. Only native dialog choices and local Copilot responses were stubbed. |
| YAML loads only plain schema data, with no executable/custom object tags or object construction. | Parser tests reject unsafe tags and duplicate mapping keys without changing the saved file; schema tests reject a quoted or non-integer version. | Verified by `npm test` (`test/validation.test.ts`): fixtures reject duplicate keys, aliases, custom tags, floats, and quoted project or edition versions. These are parser fixtures; they do not test a user-edited file on disk. |
| M1 accepts HTTP(S) links and PNG, JPEG, WebP, SVG, MP4, and WebM files, but no other local formats. | Input tests cover each approved format, Figma as a link, invalid URL schemes, native Figma files, and an unsupported local format. | Verified by `npm test` (`test/validation.test.ts`, `test/safe-media.test.ts`): schema fixtures accept HTTP(S)/Figma links and every approved media extension. Signature fixtures accept PNG, JPEG, WebP, SVG, MP4, and WebM, and reject mismatched signatures, kinds, GIF, and native `.fig` files. |
| SVG previews run no scripts or active content and make no external resource fetches. | Use SVG fixtures with scripts, event handlers, embedded active content, and external resource URLs; assert no execution, fetch, or raw markup insertion, including the safe-preview failure branch. | Verified for the tested cases by `npm test` and `npm run smoke:electron`: unit fixtures reject active and external SVG content, and a safe SVG becomes a PNG with no raw `<svg>` markup. The Electron smoke monitors requests to `example.test`; the unsafe preview shows an error, inserts no content, and makes no request. |
| Title-only reference input triggers a URL request and stays unsaved until the author supplies a valid URL. | Enter a title without a URL; confirm the URL request and no saved reference. Supply a valid URL, save, and confirm the reference is saved. | Verified by `npm run smoke:electron`: the title-only form focuses the URL field and shows the HTTP(S) request. It adds no row and does not change saved YAML until a valid URL is entered and saved. |
| Every edition links only to project reference IDs, and missing or duplicate reference links fail validation. | Schema tests for a valid link, an unknown ID, and a duplicate ID. | Verified by `npm test` (`test/validation.test.ts`): fixtures reject unknown and duplicate edition reference IDs. |
| A linked project reference cannot be deleted until the author unlinks it from every edition. | UI and validation tests with one linked and one unlinked reference. | Verified by `npm run smoke:electron`: the screenshot was linked to two editions. Remove stayed disabled after unlinking only one edition and became available after unlinking both. The copied media stayed on disk until the removal save completed. |
| Reference imports and media replacements use fresh, unused paths and exclusive/no-overwrite writes before saving YAML links; project updates validate a sibling file before replacing `demo.yaml`. | Import different content with the same filename as saved media. Force a destination collision, then simulate failures and interruptions during media write, YAML write, validation, and replacement. Confirm no existing file is overwritten and the last good saved YAML and previously saved media stay byte-identical on failure or interruption. After a successful save, confirm the new reference uses a new path and existing references still resolve. | Partial; `npm test` verifies fresh paths for same-name imports and uses an injected copy function to simulate `EEXIST` and a partial `EIO` write. The tests check `COPYFILE_EXCL`, preserve the collision file and saved source bytes, and remove the simulated partial copy. Other media-write interruption points remain untested. |
| Reference removal and media replacement save the YAML change before deleting old media and delete it only if no remaining project reference uses the same file. For current editor history, also apply the next criterion. | Replace a reference's media and remove a reference, both with and without another reference using the old media. On Windows, use case variants such as `Screen.png` and `screen.png` for one path. Simulate YAML save and media deletion failures. Confirm new-media-before-save and save-before-delete order, preservation of old media on save failure and of shared media after success, and a reported deletion failure with an orphan file but no broken live reference. | Verified for the tested cases by `npm test` and `npm run smoke:electron`: store fixtures check failed-save ordering, replacement, deletion warnings, shared media, and Windows case variants. The Electron smoke confirms media stays on disk until a successful UI save. It does not simulate power loss or every write-interruption point. This is historical evidence for that tested version, not acceptance of current integrated Undo/Redo retention or eventual collection after history is cleared. |
| Saving reference removal changes metadata without deleting files still needed by current project data, editor Undo/Redo, or another staged reference. Apply the scoped Proposed staged-file rules in `PIPE-RESOURCE-14` and the [failure and recovery rules](#failure-and-recovery). | Hold the removal save and compare saved metadata and exact media bytes. After success, assert that the saved reference is absent and history-pinned bytes are unchanged. Undo must restore the reference and usable exact bytes; Redo must remove its metadata while retaining the required bytes. Cover shared and staged file users, failed saves, and unpinned owned deletion after validated persistence. Reopen must not restore the removed reference or its editor Undo. Record any retained file separately; do not assert eventual collection while its contract is unresolved. | Planned for the current integrated UI. Historical ordering evidence above and scoped annotation evidence below do not establish this combined acceptance. |
| Adding, editing, or linking a reference does not change story cues or actions. | Save before and after each reference operation; compare cue and action data. | Verified by `npm run smoke:electron`: the smoke edits a reference title and notes, adds a link after the story exists, and links a screenshot. It compares the saved story after each operation. |
| An author can create, edit, reorder, and remove cues and planned actions, then review the saved plan. | UI test covering each operation and the review view. | Verified by `npm run smoke:electron`: the smoke reorders cues and actions, checks saved order, removes a cue and an action, edits an action, and reviews the saved plan. |
| The M1 story planner uses a document-first reading state with keyboard-accessible row controls. | Check the resting editor with no row controls obscuring story content. Reveal row controls with pointer hover and keyboard focus; tab to each control, verify visible focus, and perform each action without a pointer. Confirm essential review actions remain visible. | Planned |
| Cue action rows match the requested alignment (`PIPE-M1-UI-7`). | With synthetic cues containing zero, one, and four actions, assert exactly one icon-only Add action control per cue and no between-row insertion controls; verify append and reorder still work. Inspect quiet resting and hovered views, tight cue/narration/action spacing, readable Click text, field baselines, Add action alignment, narrow-pane stacking, and keyboard editing. Use long narration/targets/summaries and empty targets to check wrapping without overlap. Assert no generated em dash appears; authored text and punctuation remain unchanged. | Planned |
| Cue controls are direct and preserve authoring behavior (`PIPE-M1-UI-8`). | Assert no cue menu remains. Verify cue/action row operations, including Add action and the drag handle, use compact Fluent icon-only buttons with tooltips, accessible names, and targets at least 32 × 32 CSS pixels. Reveal and activate each cue button by hover and keyboard; check visible cue controls without hover, disabled first/last/single-cue moves, and empty-story insertion. In a four-action cue, hover or focus one action row and assert only that row's editing controls appear; focus the cue heading or narration and assert other rows' controls and repeated insertion chrome stay hidden. Drag actions from the handle to first, middle, and last positions within the same cue; verify boundary and same-position drops, Escape, pointer cancellation, and out-of-cue drops. Assert canceled/invalid drops change nothing, valid drops change only action order, text selection does not start dragging, and keyboard moves remain usable with disabled boundaries. Check empty/single-action cues, save/reopen, and Undo/Redo after a valid drop; compare stable IDs and exact content. Verify selection, reorder/remove focus recovery, existing confirmation/Cancel behavior, draft reset, and unchanged readable kind/target/summary text. Use disposable fixtures and a stub model; assert no model request. | Planned |
| Cues expose their actions and a visible insertion path (`PIPE-M1-UI-9`). | Extend renderer fixtures with empty stories and cues containing zero, one, and four actions. Without hover, find Narration, Actions, the action count, and exactly one labelled Add action button per expanded cue. Add a cue, then add, edit, move, and remove an action inside it. Check all eight kinds, optional targets, exact text, stable IDs, parent ownership, focus recovery, and a narration-only cue. This revision replaces UI-8's icon-only Add action assertion. | Planned |
| Inline action forms preserve valid saved data (`PIPE-M1-UI-9`). | Start an action, leave Summary blank, and assert no invalid project autosave or review transition. Cancel and compare the prior story and review state. Save a valid form and assert one action mutation, Draft reset, Undo/Redo, and save/reopen. Clear an existing summary, rerender, and attempt a canvas/project switch; retain the buffer until explicit save or discard. Exercise failed save and external conflict without losing either the last saved action or the local form. | Planned |
| The author completes the current plan-review flow (`PIPE-M1-UI-9`). | Assert a visible Mark reviewed action, reason and field link for an incomplete plan, an unfinished form or pending proposal gate, and a valid narration-only cue. Mark a valid plan reviewed and reopen the saved project. Force a save failure and assert no saved Reviewed success. Change narration, an action, and a reference link separately and assert Draft reset. Confirm Copy for review remains available and no playback or compile command is shown or called. | Planned |
| Cue/action editing works without a pointer (`PIPE-M1-UI-9`). | In Electron with synthetic content, complete insertion, editing, reordering, removal, and review by keyboard. Check screen-reader cue/action names, expansion, field errors, one status announcement per committed operation, and focus after deleting the last action. Check long text and form reflow at narrow pane widths, 720 CSS pixels, zoom, and forced colors. | Planned |
| Editing a cue, action, or edition reference link resets `reviewState` to `draft`. | State-transition test for each edit type. | Verified by `npm run smoke:electron`: after review, the smoke unlinks and relinks a reference and edits narration and an action. Each edit resets the badge to Draft, and the smoke checks the saved state. |
| Duplicate IDs, dangling reference links, paths outside `references/`, and unsupported schema versions are reported without changing the source. | Validation tests with one invalid input for each case, including an unsupported project version and an unsupported edition version; compare the source before and after validation. | Verified by `npm test` (`test/validation.test.ts`): fixtures reject duplicate reference, edition, cue, and action IDs; unknown or duplicate edition links; escaped media paths; and unsupported project or edition versions. These validation fixtures do not test preservation of a user's on-disk source file. |
| M1 hides Pack UI and preserves stored `PackComponentRef` values unchanged. | Seed a project with a complete `componentRef`; open the M1 editor and candidate diff and confirm no Pack IDs, fields, pickers, badges, or Pack status appear. Return a candidate with a different or null `componentRef`, apply a narration change, and verify the saved value remains exactly as it was; verify a candidate cannot create the field when the source has none. | Planned |
| An incomplete stored `PackComponentRef` fails validation without M1 field editing or source rewrite. | Seed an incomplete tuple. Confirm no Pack field UI appears, validation reports the invalid tuple, and a failed save leaves the source bytes unchanged. | Planned |
| A reviewed edition has at least one cue, non-empty narration for each cue, and a non-empty summary for each action. | Review-state validation test with each required field missing. | Verified by `npm test` (`test/validation.test.ts`): fixtures reject an empty reviewed plan, blank cue narration, and a blank action summary. |
| The Windows Electron app can use the official SDK and its bundled Windows runtime with a compatible Node.js version. | Package and launch the app on Windows; check the SDK's actual Node.js requirement and the packaged runtime. This requires a packaged-app check, not only a stub. | Partial; Electron 42.11.18 reports Node.js 24.19.0, which meets the SDK requirement. Source tests verify that packaged options select the unpacked Windows runtime and development options retain SDK default resolution. An `ELECTRON_RUN_AS_NODE` probe using `release-verified-m1-sdk-fixes-20261104\win-unpacked` passed `client.start()` and `client.stop()` with the bundled runtime. That package also completed one live GUI generation using stored Copilot sign-in. The latest package, `release-m1-final-20261104\win-unpacked`, built successfully and launched to the M1 no-project screen. The final package's SDK flow was not verified. |
| Generation uses the current stored Copilot sign-in, with no token configuration, environment-token authentication, `gh` fallback, or alternate provider. | With isolated test credentials, cover a valid, missing, and expired stored Copilot sign-in, including a competing token environment and signed-in `gh`. Confirm the stored sign-in is preserved and failures block generation without fallback. A live SDK check must establish authentication behavior. | Partial; fake-SDK fixtures reject `gh-cli` and token environment auth. The packaged GUI `release-verified-m1-sdk-fixes-20261104\win-unpacked` used the stored Copilot sign-in successfully for one live synthetic request. Missing or expired sign-in and competing credential cases were not tested. |
| The author selects from the live available-model list; SDK policy states marked disabled or unconfigured are not selectable, and `Auto` is never offered. If a listed model rejects generation, the app shows the error and does not select a replacement. | Stub model entries with enabled, disabled, unconfigured, and `Auto` entries. Confirm unavailable entries and `Auto` are not selectable. Confirm a selected-model error remains visible and no other model is used. Keep fixture results separate from live SDK evidence. | Planned; existing tests cover policy filtering and an unsupported `auto` error without fallback, but do not establish that `Auto` is absent from the model choices. The packaged GUI `release-verified-m1-sdk-fixes-20261104\win-unpacked` displayed 20 models after policy filtering; that run did not verify the new `Auto` exclusion. |
| Generation receives only `project.description`, fixed system instructions, and a strict M1 response schema, with no other project or edition data. The SDK schema requires nullable `target` and `componentRef` fields; the app removes nulls before product validation. | With a stub model, give project and edition names, the edition description, and reference IDs, URIs, titles, notes, paths, attachments, and media distinct values absent from `project.description`. Assert that the request contains only `project.description` and the fixed instructions. Inspect the JSON Schema for required nullable `target` and `componentRef` fields. Return null values and confirm normalization produces a valid product story with optional fields omitted. | Partial; `npm test` (`test/copilot.test.ts`) inspects the generated JSON Schema, checks the description-only request, and verifies null normalization before product validation. After the nullable schema fix, the packaged GUI submitted only the saved synthetic `project.description` as project-specific data, with user permission: `Show a gardener how to plan a small herb garden in two steps`. GPT-6.1 Sol returned a candidate with 2 cues and 3 actions. While the candidate was visible, `test\artifacts\m1-live-garden\demo.yaml` still contained `cues: []`. No live sentinel-file isolation test was run. |
| Generate draft posts a visible chat message with a `project description only` disclosure, sends immediately without a confirmation dialog, and follows PERM-9 for Apply. | In Electron with a fake SDK, click **Generate draft** and verify one visible request message and disclosure line, one request, and no confirmation dialog. Check the request includes only `project.description`; test a matching grant and a missing grant, guarded Apply, and Discard of a pending candidate. | Planned |
| A fresh SDK session has no model tools, built-in MCP servers, discovered configuration or skills, hooks, additional instructions or instruction files, memory, retrieval, attachments, or prior conversation context. | Inspect the actual SDK controls and test them with isolated sentinel files/configuration and a prior session. Verify `availableTools: []`, the app-owned empty working directory, and no context or tool leakage without breaking stored sign-in. Block generation if a required boundary cannot be enforced. SDK integration checks do not prove OS sandboxing. | Partial; SDK configuration and fake-session fixtures check the requested controls. Tests confirm generation disconnects the SDK session without calling `deleteSession` while session storage is disabled, reports disconnect errors, and removes the app-owned temporary session directory. They also verify that `check()` reports startup/auth errors with stop and temp-root cleanup failures, and that `stop()` reports non-empty SDK stop errors while still attempting root removal. The before-quit handler logs stop failures before quitting; the smoke checks normal close but does not inject a shutdown failure. One packaged live request used the app's SDK session, but no sentinel-file or prior-session isolation test was run. These controls are not an OS sandbox. |
| A valid candidate cannot replace a saved plan until explicit acceptance and cannot become reviewed through acceptance alone. | Stub a draft; discard it and compare the saved file. Accept it and verify `draft`, then explicitly review it without navigating away. Edit the current plan after comparison and confirm acceptance must be renewed. | Verified for the tested flows by fixtures and one packaged live run. In `release-verified-m1-sdk-fixes-20261104\win-unpacked`, the saved YAML stayed at `cues: []` while the candidate was visible. After an acceptance click (the user may have clicked during Computer Use interruptions), the YAML contained 2 cues and 3 actions with `reviewState: draft`. The coordinator then selected **Mark reviewed**; the GUI reported `Edition marked as reviewed and saved`, and the YAML showed `reviewState: reviewed` with the same story. No second live request was made. Fixture tests still cover discard, stale comparisons, changed source text, and invalid stories. |
| A pending draft cannot attach to a different project or a deleted edition. | Hold generation on a deferred result. Confirm project, edition, and navigation changes are blocked until the request settles. Confirm an unavailable source project or edition cannot receive a late result. | Verified by `npm run smoke:electron`: with a local deferred draft, the smoke uses test-only bypasses to remove the source edition and open a different project while generation is pending. The late result is rejected, no candidate appears, and both saved YAML files remain unchanged. The smoke does not send project data to Copilot. |
| A failed request, invalid model output, or failed candidate save preserves the last good saved plan and its review state. | Stub a connection failure, partial output, invalid action kind, duplicate IDs, and a save failure; compare the saved plan and review state before and after each case. Confirm manual editing remains available. | Partial; unit fixtures cover invalid output and failed atomic save. The Electron smoke rejects a deferred local generation and confirms the saved plan stays unchanged. It also forces candidate acceptance save failure, confirms the candidate remains available, and compares the saved edition before and after failure. The packaged live run verified that a successful candidate stayed separate from YAML until acceptance; no live failure branch was tested. |
| The Windows shell follows the approved Fluent 2 visual direction and uses one safe close gate for custom and native close requests. | Inspect the latest Electron screenshots for Fluent 2 typography, spacing, colors, radii, states, focus, outline icons, pane layout, and small-window behavior. Confirm the title bar contains only branding, project identity, and window controls, with **New project**, **Open**, and **Save** in the workspace command area. In the smoke, open Settings with and without a project; check Copilot status there, verify a failed check remains visible beside the disabled **Generate draft** button, then verify recovery restores model selection. Confirm generation errors remain in the workspace status area. Also check custom controls, maximize-state updates, button labels and focus, drag-region boundaries, close decisions, failed and active saves, and native `BrowserWindow.close()`. On Windows, test dragging, Snap Layout hover, title-bar double-click, and Alt+F4. | Partial; `test/artifacts/m1-authoring-workspace.png` and `test/artifacts/m1-settings.png` record the source-build UI. The smoke checks Settings, local Copilot status, custom controls, focus, close decisions, saves, and native close. The final package `release-m1-final-20261104\win-unpacked` launched and a screenshot showed the M1 no-project UI. The open dialog selected `test\artifacts\m1-live-garden\demo.yaml` and closed, but the accessibility tree still showed only `RootWebArea` and the screenshot did not reliably update. A later maximize action produced a blank screenshot. Final-package project reopen is not verified. Direct Windows checks for dragging, Snap Layout hover, title-bar double-click, and Alt+F4 remain pending. |

The following criteria cover only the approved catalog and startup view.
Existing M1 evidence above does not verify this addition. Use isolated
user-data folders and disposable project fixtures for these tests; do not
change the author's app data. The persistent sidebar, row actions, and project
settings have separate acceptance criteria and C4 evidence in the
[roadmap](./milestone-roadmap.md#m1m1b-completion-plan).

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Startup lists saved entries in order without opening a project; an empty list keeps create and open available (`PIPE-M1-RECENT-1`). | Restart Electron with populated, empty, and absent list fixtures. Assert no project open, project-file read, or model request occurs while listing. Check names, full paths, keyboard access, and the empty message. | Partial; `npm run smoke:electron` checks populated startup order, names, full paths, no active project, and no startup model request. The store test checks absent storage as empty. The visual empty-state message is not yet asserted in Electron. |
| Only successful create and open update the list, with one entry per Windows path and correct most-recent-first order (`PIPE-M1-RECENT-2`, `PIPE-M1-RECENT-3`). | Store tests create A, open B, then open A through case, separator, and dot-segment variants. Expect A then B with no duplicate. Keep different folders with matching names and IDs distinct. Cancel or fail create/open and confirm no list change; confirm save, reload, and close do not change recency. Restart to verify persistence. | Partial; store tests cover Windows path normalization, distinct paths, MRU updates, persistence, and queued writes. `npm run smoke:electron` checks successful create/open order, failed creation, and picker cancellation. Save, reload, and close recency are not separately asserted. |
| Removal forgets only the selected entry and persists; an explicit later open adds it back (`PIPE-M1-RECENT-4`). | Remove one of two entries in Electron and restart. Assert no open handler fired and compare the project folder, YAML, media, and chat metadata before and after removal. Repeat for a missing project, then use the picker to reopen a valid removed project. | Partial; store tests check removal and persistence. `npm run smoke:electron` checks that removal does not change project, media, or chat files, retains a missing entry, and allows a later successful open to add an entry again. It does not restart Electron between these UI steps. |
| Recent-row selection uses normal project validation and switching protections (`PIPE-M1-RECENT-5`). | Select a valid recent row with a picker stub that fails if called. Verify normal chat/canvas restoration without request or approval replay. Exercise the shared switch path with dirty edits, discard cancellation, busy operations, and failed metadata flush. Verify current context and edits survive blocked or failed transitions; retain the existing close-gate regression checks. | Partial; recent-row selection uses the same validated main-process open function and renderer transition path as picker open. The smoke checks explicit recent selection without a picker and existing picker/switch close guards. Recent-row-specific dirty-edit, busy, and metadata-flush cases remain untested. |
| A missing, unreadable, malformed, or unsupported project stays listed and cannot replace current work (`PIPE-M1-RECENT-7`). | Select each failing project fixture. Assert a visible error, unchanged list order, unchanged current context, and no new or changed project files. | Partial; `npm run smoke:electron` checks a missing target stays listed and does not replace the current project. Unreadable, malformed-YAML, and unsupported-version recent targets remain untested. |
| List persistence failures preserve the last good list and never misreport project success (`PIPE-M1-RECENT-6`). | Inject sibling-write, validation, and replacement failures and interruption before replacement. Confirm the old list is byte-identical, removal stays visible with an error, and successful create/open still returns its project with a list-save warning. Queue updates and verify no lost additions or removals. | Partial; store tests inject write/replace failures and verify the last good bytes and queued updates. `npm run smoke:electron` checks that a successful open remains successful after a list-write failure and that failed removal stays visible. Interruption at the replacement boundary is not directly tested. |
| Damaged or unreadable list storage is not silently discarded (`PIPE-M1-RECENT-7`). | Start with malformed JSON, an invalid entry, an unsupported version, and an injected read failure. Confirm a load error instead of an empty-state message, disabled list writes, usable create/open, and unchanged stored bytes after each operation. Restore valid storage and restart; confirm the saved entries return. | Partial; store tests cover malformed, invalid, unsupported, and unreadable storage while preserving bytes and disabling writes. `npm run smoke:electron` checks the malformed-list error, preserved bytes, and usable project operation. A UI recovery/restart sequence is not asserted. |
| Recent-project IPC stays local and restricted. | Reject an untrusted sender, invalid entry input, and a target not in the main-owned list. Inspect model-request fixtures for absence of recent names and paths. Confirm no writes to project source or M1b metadata from list operations. | Partial; trusted-window tests reject untrusted senders, and recent-open handlers resolve targets from the main-owned list. The smoke checks list actions do not alter project or M1b data and that listing sends no model request. Invalid IPC payload and post-startup prompt-isolation checks remain untested. |

The following criteria cover the Proposed Resources, navigation, settings,
default-edition, and physical-layout extensions only. Existing M1/M1b evidence
does not verify them. Use synthetic projects, fake model responses, and an
injected trash adapter; do not send author files or recycle real project
directories.

The author's
[2026-11-13 scope decision](./milestone-roadmap.md#author-directed-scope-and-m2-entry-gate--2026-11-13)
assigns the video parts of these criteria to later M2.4b/M4.1 work and final
package verification to M4/M5 delivery. Their states and evidence remain
unchanged. Non-video Resources and save/recovery/Undo checks remain in
M1/M1b closeout.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Paste, drop, and Add files share supported imports without hijacking editors (`PIPE-RESOURCE-1`–`3`, `7`). | Electron fixtures paste a screenshot, copy image/video/document files from real Windows File Explorer, drop multiple files and URL lists, and use the picker. Verify precedence/deduplication, transfer order, visible per-item results, unsupported/title-only input, keyboard access, drag-over/disabled/error states, and no import/navigation for off-target drops. Paste/drop text normally in every editor and Chat. Native Explorer interoperability needs a real Windows check, not only synthetic DOM events. | Partial; fixture/Electron evidence covers resource intake and exact text/image payloads. Real Windows Explorer clipboard/drop interoperability remains unverified. |
| Links use one type-detecting input and preserve existing records (`PIPE-RESOURCE-1`, `4`). | Add URLs for every listed class through the single input. Verify the detected class, readable label, **Needs sign-in to read** state, and preserved legacy `webPage`/`figma` IDs and edition links. | Planned |
| Add-time metadata fetch is anonymous, bounded, and SSRF-safe (`PIPE-RESOURCE-13`). | Use a fake network and DNS resolver for public/private/loopback addresses, rebinding, credentials, HTTP choice, at most 5 redirects, 401/403, Azure/Figma login redirects, malformed content, and exact 10-second, 1 MiB HTML, 8 MiB direct-image, and 1 MiB thumbnail limits. Assert only kind/title/site/thumbnail/oEmbed are retained, login-page metadata is never stored, no cookies/scripts/crawl/video fetch occur, and the notice is accurate. | Planned |
| Image marks preserve source bytes and control the model payload (`PIPE-RESOURCE-14`). | Test each mark type, deterministic flattening, source-hash mismatch, sidecar save/delete, and reviewed-render changes. With marks, assert Send blocks until the exact flattened output is current and reviewed and sends no original/sidecar. With zero marks, assert the validated original route still works without an empty-render gate. Verify secret redaction uses an opaque fill. For replacement, prove that current project data, Undo history, and other staged references pin shared files; verify that only registered unpinned files are retired after the all-candidate check and the immediate version/byte recheck. Verify restart, unknown bindings, unknown files, and changed hashes refuse deletion and preserve bytes. | Partial; Integrations reports 117/117 focused tests and typecheck passing, including staged-file registration/retirement, shared-file pinning, and recovery-file preservation. Experience reports the final typecheck and build passed, with References fixtures for all six mark tools, review-before-binding autosave, no pre-review YAML binding, Send locking with composer preservation, Undo/Redo, failure retention, clear-all original-image behavior, and stale-source restaging without rewriting the primary source. Evidence: `test-results\references-20261105\tests.log`, `test\artifacts\renderer-references-1793914551457`, and `test\artifacts\renderer-shell-1793914535585`. These are fixture and build results, not native annotation-dialog acceptance or live model/network evidence; those checks remain open. |
| Retained-image rows and Chat tiles share a safe clickable viewer (`PIPE-RESOURCE-6`, `CHAT-54`). | Offline renderer/IPC fixtures: activate both thumbnails by pointer, Enter, and Space; assert the current flattened/redacted raster, shared viewer behavior, named controls, focus restoration, Add/Remove from Chat semantics, overflow-only reference edit/removal, and unchanged linked-removal protection. Reject missing/corrupt images, unsafe source forms, mismatched IDs/versions, and delayed results across close, removal, identity change, and same-version project-path switch. With an incompatible-image model or Copilot unavailable, verify a valid local preview and unchanged Send gates. | Planned |
| Expanded markup stays compact and preserves supported tools and accessibility (`PIPE-RESOURCE-14`). | Offline behavioral renderer fixtures: open in view/select mode without creating a mark; exercise all six existing mark types, discoverable Redact, relevant blur warning, color, selected-mark deletion, Undo/Redo, pointer cancellation, and keyboard Add/move/delete through Mark details. Verify no fake Pencil or pinned-comment controls, no permanent geometry inspector or second review dialog, visible focus, narrow layout, and 200% zoom. | Planned |
| Local Save reviews the exact current raster and preserves discard/recovery (`PIPE-RESOURCE-14`). | Defer, reorder, fail, and invalidate local staging and image loading. Assert serialized gesture-level staging, disabled Save until the latest raster loads, and no review or saved binding before explicit Save. Compare the reviewed revision/hash with the displayed bytes. Exercise edits after rendering, stale source/owner, failed review/save, dirty close, explicit Discard, zero marks, and reopen. Compare original bytes, saved binding, editable draft/Undo state, and required recovery files. Preserve existing ownership/history-pin tests. Recording-model fixtures assert zero model requests/uploads from viewing, markup, local Save, and Add to Chat; later explicit Send retains reviewed-only attachment and capability checks. | Planned |
| Page capture is request-bound and cancellable (`PIPE-RESOURCE-15`). | Start with the accepted fixture-only host slice and its planned acceptance cases in [ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md#implementation-ownership-and-acceptance); that slice does not authorize real-site connections or page-content Send. For the full flow, satisfy the remaining native/privacy gates and use synthetic Azure-like, Figma-like, public-page, cross-origin-frame, delayed-ready, and sensitive-text pages. Verify capture precedes model dispatch, shows chat activity and timestamp, redacts selected text locally, and displays the captured PNG without automatic image redaction. Verify normal Send sends the selected PNG as captured unless the author explicitly makes a manual redaction edit, with no separate page approval. Cancel discards unsent temporary data. Verify cookies and tokens are not collected or supplied from browser state and raw tenant IDs are not supplied as text; pixels may contain sensitive content. Test cache staleness, explicit Refresh, Disconnect clearing the isolated profile, and model-suggested references requiring author action. | Planned for product acceptance; the full flow remains Proposed. ADR 0014 accepts only the bounded host decision and fixture implementation slice, not this request/redaction/Send flow. The recovered spike report remains conditional machine-local host/sign-in evidence. |
| Owned copies, `.docx`, and previews survive save/reopen (`PIPE-RESOURCE-5`, `6`). | Round-trip every supported format, delete or move external originals, then reopen. Compare original `.docx` bytes with the retained project copy; assert no local ZIP/XML parsing, text extraction/conversion, or parser dependencies. Cover media MIME/signature mismatch, bad text encoding, unsafe SVG/Markdown, native `.docx` attachment failures and a clear `.doc` rejection, non-regular files, escaped/reparse paths, same-name collisions, shared local references, and copy/YAML/cleanup failures. Test the safety checks and any documented SDK/model boundaries without allocating hostile fixtures. | Partial; text and opaque `.docx` resources persist and reopen without the original files. Synthetic DOCX fixtures verify the original attachment payload and disclosure without local parsing or conversion. The recovered live probe establishes the bounded native transport and marker-retrieval result below, not full selected-model support or hostile-input coverage. |
| Native DOCX transport and document-body marker retrieval are established for the tested model and fixture (`PIPE-RESOURCE-10`). | Compare the retained original, live SDK blob, app-adapter blob, and post-Send hashes. Check the exact model answer against the known synthetic body marker, which must be absent from the prompt, display name, and session configuration. Inspect request count and tool/model events; distinguish the live probe from the recording app-flow fixture. | Verified for one 938-byte, single-paragraph synthetic DOCX on `gpt-6.1-sol`, SDK 1.0.28, Copilot runtime 1.0.105. Run `native-attachment-probes-c9502570-2a1f-4be8-9242-7b668a873928` returned the exact marker `638FQNUPKZ`; original, live blob, app-adapter blob, and retained project copies match. See the recovered native DOCX evidence in `PIPE-RESOURCE-10`. Maximum DOCX limits, wider document comprehension, live app story generation, and package acceptance remain open. |
| Intake cannot cross projects or overwrite dirty work (`PIPE-RESOURCE-7`). | Defer copying, then attempt save, reload, switch, close, and duplicate intake. Force same-ID projects at different paths and a late response after context invalidation. Assert preserved edits/saved bytes, no wrong-project resource, and normal metadata/close gates. | Partial; cancellation and stale outcomes are covered. Remaining transition and same-ID isolation cases are not established by this evidence. |
| Metadata enrichment is ON by default and respects OFF (`PIPE-RESOURCE-8`, `11`). | With a fake SDK, add one file and a batch with missing/ON/OFF settings. Verify default ON dispatch, visible disclosure/model, exact request inputs/results, no extra opt-in prompt, saved OFF after restart/migration, no retroactive or reopen sends, one disclosed batch request, manual Retry behavior, and no model substitution. Inject no-model, send, response-validation, cancellation, and persistence failures; imports remain. | Partial; fixture/Electron evidence covers strict metadata mapping, OFF policy, cancellation, and stale outcomes. The remaining batch, restart, retry, and full failure-path checks are not established here. |
| Enrichment cannot overwrite later author edits or change story (`PIPE-RESOURCE-8`). | Hold a result, edit title/description, change resource bytes, remove it, turn OFF, switch, or delete its project, then release the result. Check per-field/source guards, stable IDs/URIs, unchanged story/actions/review state, explicit error, and no replay after restart. | Partial; stale-result and author-edit protection are covered, and intake/enrichment leave story content unchanged. The remaining resource mutation and restart cases are not established here. |
| Runtime representations are exact and honest (`PIPE-RESOURCE-9`–`15`). | Inspect fake SDK inputs for exact Markdown/text, selected public metadata, selected page evidence, the unannotated or flattened image bytes/MIME/digests, and no source paths, cookies, tokens, unselected files, or unselected content. For synthetic `.docx` fixtures, compare exact native attachment bytes and metadata with the retained original; test attachment failure and `.doc` rejection. Exercise documented model limits. Unsupported or unverified representations block Send; never switch models, fetch a URL body at add time, or convert DOCX to text. Synthetic transport tests alone prove submission, not model comprehension; the separate live DOCX criterion above checks document-body marker retrieval. | Planned for full acceptance. The [current source evidence](./milestone-roadmap.md#scope-and-evidence-at-this-planning-checkpoint) includes synthetic exact image/annotation/DOCX payload and stale-byte guards. Native DOCX transport is allowlisted only for available `gpt-6.1-sol`; the recovered live result establishes only the DOCX criterion above. Authenticated-page supply remains unimplemented; package and remaining live checks remain open. |
| Adaptive extraction improves demo-relevant evidence at a fixed budget (`PIPE-RESOURCE-12`). | On held-out synthetic clips, compare adaptive scene/state-change selection with uniform sampling at equal frame and model-call budgets. Use the author's recording for local extraction and review only. Measure important-transition recall and timestamp error; verify selected frames include useful before/change/after context and are not one unreadable contact sheet. Include static screens, fast cursor motion, subtle text changes, transitions, overlays, and dropped/duplicated frames. Do not send author media to a model or cloud service without separate authorization. | Planned; Integrations reports the local author-clip run in `test-results\high-fidelity-video-local-20261105-measured\evidence.json` and `quality-summary.json` (source SHA-256 `75cd9fe7a9eeb038ed50f889402f83183edbf45b03d34a2badb5c259dd961096`): 27.466633-second clip, 65 candidates, strongest overlay events near 6.783 and 10.783 seconds, 38.426-second run. Sampled Node RSS was 154,415,104 bytes; process-tree sampled working set was 259,596,288 bytes; child peak memory is unknown. In a synthetic nonzero-clock fixture, adaptive extraction found both labelled transitions at 0-second error; uniform eight-frame sampling had 0.375- and 0.125-second errors. Actual FFprobe presentation timestamps and absolute-timestamp seeking fixed a low-frame-rate end-frame failure. The author-clip before/change/after selection and held-out two-reviewer recall remain open. |
| OCR and model observations preserve provenance and uncertainty (`PIPE-RESOURCE-12`). | Compare local OCR text, normalized boxes, and confidence with reviewer labels. Verify every generated visible-state/action claim links to source frame/OCR evidence and is labelled observed or inferred. Check that the system does not claim hidden state, invent text, or infer a click from cursor position alone. | Planned; the local author-clip OCR reads visible dashboard text, but its confidence is null. Synthetic Windows OCR matched 3 known strings exactly in `test-results\high-fidelity-validation\independent-verification.json`. The 65-candidate author-clip output includes pointer-lock overlay appearance/fade, not verified product actions. Reviewer-labelled OCR quality and model-claim checks remain open. |
| Local audio classification identifies exact silence without dropping channels (`PIPE-RESOURCE-12`). | Use synthetic stereo fixtures with exact digital silence, near-silence, speech on either channel, music, and mixed audio. Verify channel-preserving measurements, classification thresholds, timing, and clear unknown states. | Planned; the author recording has exact digital zero in both stereo channels. The runtime returns `unclear` with activity candidates for audible material instead of claiming speech or omitting it. Other audio classes and thresholds remain unverified. |
| Speech analysis is synchronized, accurate, and consent-bound (`PIPE-RESOURCE-12`). | Use synthetic supported-language speech with word-level references, product terms, silence, near-silence, music, overlapping speakers, and noisy speech. Verify Azure fast-transcription locale/timestamp/diarization/phrase-list options where supported, word timing against source time, transcript quality targets, and anonymous speaker IDs. Inspect outbound calls: only consented, disclosed speech intervals (or explicitly approved full extracted audio) and phrase hints may reach the configured Speech endpoint; preserve every interval's original offset; never send the video or an unselected resource. Test default-OFF and per-analysis consent, visual-only choice, no offline fallback, no replay after reopen, missing connection/region/language, timeout, service failure, explicit retry, and cancellation. | Planned |
| The evidence artifact is reproducible and usable for authoring (`PIPE-RESOURCE-12`). | Re-run extraction with the same source hash and settings; verify stable evidence IDs, source timestamps, tool/model/API provenance, cache behavior, and no duplicate cloud call. Re-run after a source or setting change and reject stale output. Inspect storyboard playback, transcript/OCR correction, evidence inclusion/exclusion, artifact deletion, and the separate story Send/Apply flow. Confirm analysis never edits `demo.yaml` or `DemoReference.notes`. | Planned |
| Processing stays within measured resource, privacy, and cleanup limits (`PIPE-RESOURCE-12`). | Benchmark supported durations/resolutions and derive source-byte, decoded-pixel, adaptive-frame, audio, call-count, response-size, memory, latency, and cost limits. Verify author-configured tool provenance/hash, no shell invocation or implicit PATH execution during extraction, no logs with content, cleanup after success/failure/timeout/cancel/exit, stale-result rejection, and no Azure resource changes. | Planned; the backend handoff reports 77/77 focused tests and typecheck/build passing. The final Settings tool-provider slice reports 86/86 affected tests, typecheck/build, an isolated renderer/preload/IPC/store Electron smoke, and isolated installed-pair verification passing. Evidence: `test-results\video-tools-settings-smoke-1793911254222\handoff.json`, `result.json`, and screenshots; installed-pair check: `test-results\external-video-tools-real-verification\verification.json`. The reported distribution has no decoder executables. No actual network download, app restart, cloud/model call, or release-package rebuild occurred. The GPLv3 decoder pair's exact distribution compliance remains a release review item; the app does not bundle it. Selected `gpt-6.1-sol` accepts one image and 3 MiB per prompt, so the planned request design must bound per-frame calls. Held-out review, semantic near-duplicate grouping, child peak memory, and released package behavior remain open. |
| Story Send and editor review stay separate from enrichment and page capture (`PIPE-RESOURCE-9`, `11`, `15`). | Assert description-only M1 drafting, its bounded Markdown stream, and exact no-resource `{message, story}` context. For selected URL page snapshots, verify normal Send supplies the selected evidence without a separate page approval. Cancel, Stop, change bound inputs, retry, and reopen. Confirm no unintended request/replay, editor-local structured diffs, PERM-9 Apply/Discard with version checks, and `draft` state. | Planned |
| Settings has distinct global and per-project navigation and consistent search, status, and recovery behavior (`PIPE-PROJECT-UI-3`). | Open Settings without a project and with same-name known projects. Select inactive project settings while the active project is dirty; assert no project-file read/open/save or model call. Search across categories and confirm the first match is selected and the empty state appears only when no category matches. Test keyboard focus, independent scrolling, 640px layout, toggle persistence, pending-save Retry and reversal, Close/Escape/project-switch guards, unreadable settings, and OFF-write failure. | Planned |
| Every Settings destination has an aligned icon and one pane heading (`PIPE-PROJECT-UI-8`). | Renderer fixture: open every global section and a project, search across them, and activate navigation by keyboard. Assert labeled destinations, decorative icons, current selection, one pane heading, meaningful subgroup headings, and working heading focus after duplicate-title removal. | Planned |
| Shared rows and labeled actions stay usable at narrow widths (`PIPE-PROJECT-UI-8`). | Renderer fixture at normal size, 640px width, and 200% zoom: exercise Voice introduction, ZIP/folder installation, Retry/Cancel, and Voice setup disclosure. Check visible button labels, keyboard disclosure, wrapping action groups, label/control association, independent pane scrolling, and long descriptions and paths without overlap. | Planned |
| Pack preview and diagnostics use compact adjacent checkboxes (`PIPE-PROJECT-UI-8`). | Renderer fixture: click each label and press Space on its checkbox. Assert one change per activation, normal checkbox sizing, busy state, focus restoration, and diagnostics persistence. For Pack preview, cover isolated, isolation unavailable, non-isolated, and failed-change states; assert the warning follows its row and the session-only preference resets on restart. | Planned |
| Permissions rows keep Revoke inline and report the correct count (`PIPE-PROJECT-UI-8`). | Extend `test\permissions-settings.test.ts` for zero, one, and multiple grants, long targets/workspace details, loading, and revoke failure. Assert the matching grant ID, singular/plural text, per-row actions, next/previous/Refresh focus, and error recovery. Use the renderer fixture for alignment and wrapping. | Planned |
| Project path and deletion are clear without weakening recovery (`PIPE-PROJECT-UI-8`). | Extend `test\renderer-project-layout-settings.test.ts` and its renderer fixture for a long read-only path and the bordered danger button. Activate Delete, cancel its confirmation, and exercise dirty/busy and pending-OFF-save guards. Assert the viewed project remains the target and Remove from recent projects retains its separate action. | Planned |
| Shared Chat presentation preserves all three conversation scopes (`PIPE-PROJECT-UI-9`). | Extend `test\renderer-chat-ui-contract.test.ts` and `test\welcome-chat-renderer.test.ts` with Home, Project, and Pack messages, streamed replies, failures, and proposal cards. Switch scopes with drafts and pending requests; assert unchanged owners and Send gates, stable scroll/focus, inactive historical actions, and no extra request from rendering. | Planned |
| Shared menus and dropdowns retain their current actions and keyboard behavior (`PIPE-PROJECT-UI-9`). | Renderer fixtures cover Project/document context menus, cue insertion, browser overflow, Pack selectors, and composer model/effort menus. Open by pointer, ContextMenu/Shift+F10, and keyboard trigger; navigate, activate, Escape, and dismiss. Assert focus return, labels, checked/disabled choices, Pack focus keys, and unchanged guarded action targets. | Planned |
| Captured-page reuse preserves browser ownership and review boundaries (`PIPE-PROJECT-UI-9`). | Extend browser renderer/dialog fixtures and `test\pack-creator-ui.test.ts` for the single live pane, Project snapshots, and Pack evidence. Assert exact image/source/time display, stale-owner rejection, retained redaction/rights actions, URL cleanup, and acknowledged native overlay hide/release. View changes preserve the current owner's page; owner changes use existing cleanup. | Planned |
| Shared feedback and confirmation content retain local state (`PIPE-PROJECT-UI-9`). | Renderer fixtures cover modal and inline confirmations, warning blocks, empty/loading/error states, buttons, and icon buttons at narrow widths and 200% zoom. Assert visible names, live-region severity, focus return, busy-state guards, and working Save/Discard/Stay outcomes without changing persistence or permissions. | Planned |
| The main Projects tree and its menu reuse guarded operations (`PIPE-PROJECT-UI-1`, `2`). | Check + create/open, normal row Open, exactly the five approved menu actions, inactive expansion, nested edition selection/create, keyboard expand/collapse, active markers, empty/error states, and no duplicate Editions list. Rename through normal edit/save; confirm only name/catalog display changes, no filesystem move or recency change. Remove retains YAML/assets/chat/settings and does not close or re-add the project. | Planned |
| Sidebar hierarchy and controls match the requested corrections (`PIPE-PROJECT-UI-7`). | Inspect Projects/Editions text and chevrons at normal size and 200% zoom. With disposable projects, check sibling alignment and project → section → child indentation for a clipboard image and edition rows, including long names and narrow widths. With and without an open project, assert the collapse button is in the top header, Settings remains below, and keyboard collapse/expand, focus, selection, and dirty/busy guards still work. | Planned |
| Default edition identity and legacy behavior are safe (`PIPE-PROJECT-UI-4`). | Create and reopen a project: expect Default selected, stable `defaultEditionId`, and a draft empty story. Rename it, choose another default, save/reopen with prior canvas state, and test non-default/default/last-edition deletion and cancellation. Legacy projects with zero/multiple editions remain unchanged; dangling IDs fail without rewrite. | Planned |
| New projects use the bounded project/edition folder layout (`PIPE-PROJECT-UI-5`). | Create a project and inspect the canonical root, manifest, project references, edition index, and stable-ID edition folders. Rename and reorder editions; confirm their paths do not change. Inject invalid files and interrupted multi-file saves; assert recovery reports the exact state and never acknowledges a partial save. | Verified for C6's automated scope: physical-layout tests passed 26/26, including staging and pre-manifest ENOSPC failures, unchanged source bytes, recovery, retry, and third-hash refusal. The focused Electron smoke confirmed migration Cancel preserves source bytes; Confirm preserves stories and saved OFF policy, and adds the first `defaultEditionId` only when a legacy project lacks one. Open/save does not migrate. Final package and native-shell acceptance remains tracked in the [roadmap](./milestone-roadmap.md#m1m1b-completion-plan). |
| Version-1 nested-YAML projects remain compatible; storage migration is explicit (`PIPE-PROJECT-UI-5`). | Open, edit, save, and reopen version-1 projects with zero, one, and multiple editions without conversion. Separately test explicit version-1-to-version-2 migration: cancellation, source change, staged failure, interruption before/after manifest commit, recovery, and older-app open. Compare original bytes and media; assert no silent conversion or loss. | Partial; legacy saves remain unchanged. Migration Cancel preserves exact source bytes. Confirm preserves stories and saved OFF policy and adds `defaultEditionId` only when missing. No data migration occurs on open or save. Broader older-app and source-change cases remain unverified. |
| Delete affects only a dedicated app-owned project folder (`PIPE-PROJECT-DELETE-1`–`3`). | Create a fresh project under a selected parent and verify the app creates a unique child folder and durable ownership record. With fake trash and filesystem-identity adapters, test exact confirmation, Cancel, missing or mismatched registry/marker tokens, path/identity swap, unknown folder entries, protected roots, junctions/symlinks, dirty/busy/runtime guards, unavailable trash, partial moves, and catalog failure. Verify a shared/legacy folder cannot be deleted until an explicit copy migration validates source and destination; cancellation/failure leaves source bytes unchanged and does not register ownership. Assert no permanent fallback, late mutation, or replay. A separately isolated Windows Recycle Bin check remains required. | Planned |
| The version 2 folder layout commits and recovers as one project (`PIPE-PROJECT-UI-5`). | Validate manifest and edition schema versions, exact ordered ID/file agreement, added/removed editions, unknown fields, and source-version conflicts. Inject interruption after journal publication, each edition replacement, manifest replacement, and cleanup. Restart: old manifest hash must roll back; new manifest hash must roll forward; any other hash must preserve files and block writes. After interruptions on both rollback and roll-forward paths, externally change an affected `edition.yaml` to a third hash; assert recovery detects it before any mutation, preserves every live file and all staged backups, and blocks writes. Also test an unexpected staging or affected live path. Verify byte-for-byte version-1 compatibility, explicit migration cancellation/source-change/failure, successful full validation before switch, and rejection by an older reader without rewrite. | Verified for C6's automated scope: physical-layout tests passed 26/26, including manifest-last staging, journal recovery, third-hash refusal, unchanged source bytes, and retry after staging and pre-manifest ENOSPC failures. Final package and native-shell checks remain tracked in the [roadmap](./milestone-roadmap.md#m1m1b-completion-plan). |
| Whole-Pack links preserve existing Project records (`PIPE-RESOURCE-M2-1`). | Open a Project from before Pack links. Verify no links and no rewrite. Add an accepted Pack version, save, reopen, and remove the link. Verify the dependency stores its ID, version, and hash. Compare existing reference records, files, edition links, cue and icon bindings, and Pack Resources before and after. Verify linking sends no Pack content. Verify M1/M1b has no enabled Pack-link action. | Planned |
| Pack links keep the existing file layout (`PIPE-RESOURCE-M2-1`). | In a supporting app, add the first link and remove the last link for both layouts. Verify linked manifests use version `3` with a nonempty `packDependencies` list, and unlinking restores the original manifest version. Verify edition files retain their version and records. Reject a version `3` manifest with an empty list, invalid Pack identity, or mixed layout fields without rewriting it. | Planned |
| Older app versions refuse linked Projects without changing files (`PIPE-RESOURCE-M2-1`). | Add a link to a single-file Project and a split-layout Project. In app versions that predate links, try to open each Project and save a snapshot opened before the link was added. Verify open and save fail, the app does not load the linked Project, and Project files and reference bytes remain identical. For the split layout, interrupt a link-related save before and after the manifest replacement. Verify the older recovery path refuses the journal before installing or deleting files and preserves the journal and backups. Reopen in a supporting version. Verify recovery restores the exact pre-save or committed state. | Planned |

The following criteria remain planned for later milestones:

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A brief can't be submitted without audience, cap, key message, persona, company, and products. | UI test of the brief wizard with each field missing. | Planned |
| A displayed price matches its cited source value, currency, and unit, and its citation records when the value was retrieved. | Unit test with a recorded API response and a pricing-page citation; test a mismatched value or unit and a missing retrieval time. | Planned |
| Reservation prices appear only on Cost analysis surfaces. | Schema validation test across all surfaces in a sample edition. | Planned |
| A `select` action always opens the dropdown before the option is clicked. | Preflight test that records the dropdown open state at the click time. | Planned |
| Changing one cue's narration reruns TTS for that cue only. | Pipeline test that compares stage hashes before and after the edit. | Planned |
| TTS never uses a prosody rate below the voice default. | Unit test of the generated synthesis markup. | Planned |
| Local export receives the measured words and audio from one synthesis. | Feed a synthetic WAV and SDK events with punctuation, pauses and a final word past the samples. Compare original bytes, sample duration, fractional word offsets and zero padding. Reject missing, reversed, invalid or excessive events, corrupt audio, timeout, cancellation and stale results. | Planned |
| When the last word boundary ends after the WAV, padding covers it, the original WAV and events stay byte-identical, and every appended sample is zero. | Unit test with a recorded HD voice response. | Planned |
| Every action fires exactly once, in order, with drift under 100 ms. | Preflight on a sample edition. | Planned |
| No idle period exceeds 5 s unless `describesHeldScreen` is set. | Timing layout test with a cue that idles for 5.1 s. | Planned |
| An action anchored at or after narration end fails the timing layout. | Timing layout test with an anchor fraction of 1.0. | Planned |
| Runtime at or under the cap passes; one frame over fails. | Preflight test at cap and at cap plus 20 ms. | Planned |
| A second capture request never runs while another capture holds the slot. | Integration test that starts two captures on one machine. | Planned |
| The total-time meter matches the preflight runtime within one frame (20 ms at 50 fps). | UI test against a preflight report. | Planned |

## Rollout and compatibility

**Windows release dependency setup.** Before downloading missing or invalid
dependencies, setup shows the vendor terms and requires explicit acceptance
and download consent. Setup downloads the GitHub Copilot `1.0.124-3`
prerelease asset from GitHub and the `foundry-local-sdk` `2.2.1` archive
from the official npm registry. It checks the Copilot archive's pinned
SHA-256 and the Foundry archive's lockfile SHA-512 before extraction. It
checks each of the six Copilot files and the one x64 Windows ML DLL against
its exact SHA-256 in the [release manifest](../../scripts/windows-release/manifest.json)
before installing those files. Setup uses Electron's bundled Node runtime and
Windows `tar.exe`; it requires no installed npm, Node.js, or Python and does
not change Windows policy. The normal local package keeps its bundled runtime.

**Retained-image interaction revision — Proposed.** Deliver the shared viewer,
compact markup controls, and Add/Remove from Chat with CHAT-54's composer tiles.
Reuse current preview IPC, annotation sidecars, source/revision/hash checks,
guarded saving, and staged-file recovery; no schema migration or new media
engine is required. Do not change resource enrichment policy, model limits,
attachment transmission, or production/preview-stage contracts in this work.
The new interaction criteria remain Planned. Existing annotation-engine
evidence does not establish this revised UI's implementation or acceptance.

M1 accepts only integer `schemaVersion` value `1` for the project document
and each nested edition record. The app rejects other versions without
changing the source. Existing projects and saved fixtures must remain
unchanged when an unsupported version is opened. Migration and support for
future schema versions are outside M1 scope. A later schema change needs a
separate proposal. M1 creates no playback output, published site, or film.

The approved recent-project catalog uses an absent list as no recent entries;
it does not scan for older projects or import OS history. Existing projects
enter the list through normal successful create or open. The project schema
and M1b metadata remain unchanged by the catalog addition. This bounded local
Electron change does not require a new ADR. C4 separately implements the
Projects tree, row actions, rename, and project settings. The
bounded D6 storage contract in
[ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md) was
accepted for C1, and its C6 implementation and automated evidence are recorded
above. The broader physical-layout architecture remains Proposed.

The remaining Resources/project extension outside accepted PIPE-RESOURCE-12
remains Proposed. Upgrade the schema,
main/preload boundary, renderer, and request adapters together before writing
document records. Read legacy projects without modifying
them; no source migration is implied by listing, opening, or selecting settings.
For valid missing settings, the automatic-enrichment default is ON; preserve
an explicit OFF through reopen and settings migration. Disclose the effective
policy before the first addition in an upgraded project. Existing resources
are not sent retrospectively. The author chose `.docx` only for Word, with
native selected-model interpretation of the original file and no local
DOCX parsing/extraction/conversion or parser dependencies. Native video input
is not the chosen route. The high-fidelity video evidence architecture was
accepted on 2026-11-05. Integrations reports the local backend Phase A–B handoff and decoder Settings slice complete; quality acceptance remains open, and
the author's screen recording is approved for local testing only. No selected
frames, extracted audio, transcript, or derived evidence is sent to a model or
cloud service without separate authorization and the disclosed analysis flow.
Azure Speech access does not prove a configured endpoint, region,
permissions, quota, price, or app integration. No live call, personal-media
upload, Azure resource change, microphone capture, or M2 implementation is
authorized.
The author also chose dedicated app-owned project folders for folder Delete.
The ownership registry, explicit legacy migration, and recovery have
implementation and automated evidence; final package and native-shell
acceptance remain open in the
[roadmap](./milestone-roadmap.md#m1m1b-completion-plan). This change
authorizes no live send, deletion, deployment, dependency installation, or M2
implementation.

## Open questions and decisions

**Cue-first authoring — Proposed.** The current completion step is
**Mark reviewed**. The requested path from a reviewed plan to a playable demo
requires the later M2/production work; the Lead must confirm its delivery
priority separately. This proposal must not substitute a non-working Preview
button. The related edition Changes-tab removal preserves review functions
in the editor under amended CHAT-48/49.

The Resources/project additions remain Proposed except for the bounded C4 and
D6 scopes and PIPE-RESOURCE-M2-1. The PIPE-RESOURCE-12 video architecture is
also accepted, as recorded in
[ADR 0011](../architecture/decisions/0011-bounded-resource-context-and-enrichment.md).
The author choices recorded for this proposal are URL references without
downloads, no manual link type, paste/drop/files, editable LLM titles and
descriptions, automatic enrichment **ON by default** with a per-project OFF
setting, Projects navigation/settings, nested editions, a selectable default
edition, and confirmed Recycle Bin deletion distinct from Remove from list.
The author further chose dedicated app-owned folders as the only folder-Delete
target and `.docx` as the only supported Word format, with native selected-model
interpretation of original bytes rather than local parsing/extraction or
parser dependencies. On 2026-11-05 at 11:02 Pacific Time, the author approved
the high-fidelity, evidence-linked video architecture and Azure Speech as a
proposed route for locally extracted audio. This accepts the design, not Azure
integration or content transmission. Azure resource, region, identity, quota,
pricing, and data-handling readiness remain unknown. Integrations reports the
local backend Phase A–B handoff and decoder Settings slice complete; quality
acceptance remains open. The author's screen recording is approved for local
tests only. Live Azure Speech, model calls with author media, and Azure
resource changes need separate authorization. The approved architecture
does not authorize installation, OS changes, deletion, or deployment. The roadmap
assigns adding accepted reference Packs to M2. Its
[completion plan](./milestone-roadmap.md#m1m1b-completion-plan) keeps current
closeout work separate from the explicit storage migration.

Remaining implementation evidence and contract review:

1. **D1 and D6 bounded contracts — Lead:** The detailed multi-edition
   request/result and whole-batch Apply/Undo contract in ADR 0008, and the
   schema-version, journal, restart-recovery, and migration contract in ADR
   0009, were accepted for the bounded C1 scope. The wider ADRs remain
   Proposed. C3 acceptance remains open; C6 automated acceptance is complete,
   with final package and native-shell checks tracked in the roadmap.
2. **D2 ownership evidence — Lead/Pipeline:** The ownership registry,
   dedicated-folder creation, explicit copy migration for legacy/shared
   projects, identity rechecks, and recoverable Recycle Bin behavior have
   implementation and automated evidence. Final package and native Windows
   Recycle Bin acceptance remain open; folder Delete stays disabled for
   unproved targets.
3. **D3 high-fidelity video evidence — Lead / Integrations:** Architecture
   approved 2026-11-05 at 11:02 Pacific Time; Integrations is implementing
   Phases A–B locally. The author's screen recording is approved for local
   test use only. Compare adaptive event-focused frame selection with uniform
   sampling at equal budgets.
   Verify author-configured FFmpeg/FFprobe and a local OCR engine, then benchmark
   timestamped state changes, visible text, Azure Speech fast transcription of
   locally extracted audio, and selected-model visual claims on a
   reviewer-labelled corpus. Azure Speech and image-model calls require
   separate, exact disclosure and explicit analysis consent. Confirm
   supported region, identity, quota, cost, data handling, language, and
   model limits; Azure Speech access does not prove app readiness. Require
   source-linked evidence, uncertainty labels, no unsupported click/hidden
   state claims, and quality targets in PIPE-RESOURCE-12. Preserve the current
   story Send and Apply boundary. Offline recognition is an alternative to
   benchmark, not a required installation or default. The video plan does not
   enable microphone capture or decide cloud versus offline dictation; any
   shared speech engine needs its own proposal and approval. No live call,
   personal-media upload, Azure resource change, or OS setting change is
   authorized. Acceptance criteria remain Planned. M2 use remains a separate
   future decision.
4. **D4 native document representation — Integrations:** The recovered
   `c9502570-2a1f-4be8-9242-7b668a873928` result verifies native original-byte
   blob transport and exact body-marker retrieval for one synthetic DOCX on
   `gpt-6.1-sol`, SDK 1.0.28, and Copilot runtime 1.0.105, as recorded in
   `PIPE-RESOURCE-10`. The app-flow recording fixture verifies matching
   retained bytes, not a live app story request. The source allowlist remains
   limited to the available verified model. Integrations still owns the
   documented DOCX size/count limits and wider-document coverage checks;
   those are not established by this probe or the 261-test result.
   Keep unsupported or unverified content-aware Send blocked and preserve
   the import.
   Reject `.doc` with a clear error. No local DOCX parsing, text extraction or
   conversion, parser dependencies, Office automation, model switching, URL
   fetch, or live send is authorized.

This proposal does not add a per-import consent prompt: the requested
automatic-enrichment default is ON. Resource-aware story requests follow the
proposed one-step Send with optional complete inspection in `CHAT-40`, not
mandatory preview confirmation. Editor-local Apply/Discard, revision checks,
and Undo remain required by `CHAT-41`; automatic title/description requests
still use the disclosed project setting. No resource implementation or
navigation scope changes accompany this chat policy update.

Approved M1 decisions are the logical Demo schema, model generation with author
review, local YAML storage, and HTTP(S) links plus PNG, JPEG, WebP, SVG, MP4,
and WebM files. The Windows Electron/TypeScript/Node.js app and official
Copilot SDK integration are also accepted in
[ADR 0010](../architecture/decisions/0010-m1-electron-and-copilot-sdk.md):
current stored Copilot sign-in, live available-model selection, and no
provider or token fallback. These approvals do not approve the wider pipeline
or the M2 Pack compatibility proposal. The project persistence and
linked-reference deletion criteria have complete acceptance evidence. Other
M1 criteria remain partial or planned. The table records fixture, source-build
UI, package, and SDK checks separately. Later pipeline criteria remain Planned.

The implementation inspected the SDK API and added fake-SDK checks for its
configuration and request boundary. A source-runtime check verified stored
user sign-in and the live model list. Live draft generation and full UI
acceptance remain open. These checks do not permit a change to the accepted
design or a claim of working live generation. Report any unsupported control
before weakening the contract. Do not add a second provider, an agent
orchestration framework, the full setup wizard, or chat/A2UI solely to
generate an M1 draft.

The remaining product questions apply to later milestones:

Before M2 implementation, Lead/Pipeline must approve the recipe/lock and typed
stage contract. Current M1/C8 closeout remains the prerequisite; this update
grants no implementation, live-send or publication permission.

1. Which Pack version and compatibility rules will validate
   `PackComponentRef`? Resolve this in the Pack format specification before
   M2 implementation depends on it.
2. What are the default cursor glide speed and base hold? The Caldova values
   may be a starting point, but they aren't requirements.
3. Should a queued capture wait for the slot or fail immediately? Does a
   headless live capture session need the slot?
4. Which currency and which price region apply when a brief targets customers
   outside the United States?
5. How old can a cited price be before the app must refresh it?
6. Should the speaker script and story support localization in a later
   version?
7. Author scope choice recorded: the first Demo Preview canvas covers both
   the interactive demo and rendered video drafts. Implement its minimal
   draft-artifact/manifest dependency with M2 preview; keep final-profile
   rendering in M4. This scope choice is not implementation approval.
8. Lead/Integrations: approve the bounded feedback request/schema and exact
   flattened-image attachment contract before Preview Send is enabled.
   CHAT-50's editor-only F1 slice is unchanged.

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md),
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md),
[ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md),
[ADR 0010](../architecture/decisions/0010-m1-electron-and-copilot-sdk.md),
[ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md),
[ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md),
and [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
