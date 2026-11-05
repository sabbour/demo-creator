# Specification: Author a narrated product demo from one source

**Status:** Proposed.

This specification is for contributors who design and build Demo Creator. It
defines the logical M1 Demo data contract and the proposed wider authoring
pipeline. The wider pipeline and future M2 Pack compatibility contract remain
Proposed. The approved M1 slice has an implementation in the current worktree.
The acceptance table below records fixture, package, desktop, and source-runtime
SDK evidence and the checks that remain open.

The [Resources addition](#resource-intake-and-copilot-context-proposed) covers
paste, drop, document imports, generated titles and descriptions, and explicit
resource supply to Copilot. The author requested these capabilities and
selected URL references without downloads. The detailed contract remains
Proposed; implementation and acceptance remain Planned. It does not change
the approved M1 or M1b request boundary until approved and implemented.
The [project navigation/settings extension](#project-navigation-and-settings-extension-proposed)
adds the requested Projects hierarchy, default edition, and bounded project
settings/deletion behavior. Its separate physical project/edition folder
proposal does not change the accepted M1 layout until its storage decision
and compatibility plan are approved.

The [M1 recent-project list](#m1-recent-project-list-approved) is an approved,
bounded addition to the local M1 app. It shows saved projects at startup
without reopening one and lets the author remove a list entry without deleting
project files. Its acceptance evidence below covers only this catalog and
startup view; the proposed sidebar, row actions, and project settings remain
separate and unapproved.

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
remain current closeout requests, not implicit M2 deferrals. Detailed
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
   the same outputs and a change invalidates only the affected stages.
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

**Source-verified baseline.** The current Resources equivalent is the
**References** editor and `references` canvas. `DemoProject.references` owns
`DemoReference` records; editions link through `referenceIds`. There is no
second resource store. `src\renderer\index.ts` offers Add link, Add screenshot,
and Add walkthrough video. The link form exposes Web page and Figma choices.
The main-process picker imports one local media file, validates it, and copies
it under `references/`. The renderer adds a working reference; the author
must save it. Saved images and videos have local previews. There is no paste,
drop, document import, or resource-enrichment path.

`src\main\copilot.ts` sends only the project description for M1 drafting.
`src\main\chat-service.ts` prepares exactly `{message, story}` for M1b consent.
Neither path supplies reference contents or attachments. Importing a file
today does not make its contents available to Copilot.

This proposal uses **resource** for an item in that existing library.
**Description** maps to the existing optional `notes` field; existing notes
remain unchanged. A generated description is not a new project description.
The proposal adds the internal `document` reference kind for supported local
documents. It does not introduce a parallel `Resource` model.

**Intake and authoring:**

- **PIPE-RESOURCE-1 — Target and focus:** Add a visible, labelled, focusable
  paste/drop target to the existing References page, which is the Resources
  page for this requirement. With a project open and that target focused,
  Ctrl+V imports supported clipboard content. Provide a keyboard-accessible
  **Paste** action and **Add files** picker equivalent. Reuse the current
  picker and import path rather than creating a second library. Normal paste
  and text drop in inputs, textareas, contenteditable elements, Chat, and
  other editors must keep their normal behavior. Do not register a global
  paste shortcut or monitor the clipboard outside an explicit paste action.
- **PIPE-RESOURCE-2 — Supported inputs:** Accept clipboard image data as a
  PNG resource; copied local files from Windows File Explorer; files dropped
  on the target; and absolute HTTP(S) URLs from plain text. File inputs retain
  PNG, JPEG, WebP, SVG, MP4, and WebM support. Add Markdown (`.md`,
  `.markdown`), plain text (`.txt`), and Word (`.docx`) as the proposed
  document formats. Support `.docx` only for Word; reject `.doc` with a clear
  unsupported-format message and do not convert it or launch Office. The
  author chose native interpretation of the original `.docx` by the selected
  model, not local parsing or text extraction; this choice does not establish
  SDK or model support. An
  HTTP(S) URL to any file, including an image, video,
  document, or Figma page, is still a URL reference, not a local-file import.
  Do not download, capture, or read the linked page. A pasted local path is
  not permission to read that path; use an actual copied-file payload or the
  picker. Other document formats are not supported unless a later proposal
  names and validates them.
- **PIPE-RESOURCE-3 — Payload selection and results:** Prefer a native
  copied-file list or dropped files over image and text representations of
  the same transfer. Otherwise prefer clipboard image data, then URL text.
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
- **PIPE-RESOURCE-4 — No link classification:** Add, paste, drop, and edit
  links without a link-type selector or a required category. Show a common
  **Link** label, not raw `webPage`/`figma` categories. New URL references use
  the existing internal `webPage` kind. Preserve existing `figma` records,
  IDs, URIs, titles, descriptions, and edition links when opening, editing,
  and saving a project. Both existing kinds already use HTTP(S) validation
  and the same open-link path; neither has native Figma-file semantics.
  Do not infer a new category from the hostname or flatten saved kinds.
- **PIPE-RESOURCE-5 — Owned copy and save:** Copy each file or clipboard
  image to a fresh, exclusive path under the active project's `references/`
  folder before adding its working reference. Never retain a link to a
  clipboard source file or overwrite existing project bytes. Preserve
  filenames as editable display metadata where available, not as destination
  identity. Append successful references without replacing dirty author edits
  or silently saving the project. Mark the project dirty and explain that
  Save keeps the new records. After a normal save and reopen, the project
  copy must work even if the original file is moved or deleted. Reuse
  edition linking, linked-deletion protection, safe save ordering, and cleanup
  rules for documents as well as media.
- **PIPE-RESOURCE-6 — Validation and preview:** Keep filesystem and clipboard
  access in the main process. Reuse extension/signature checks for images and
  videos, regular-file and path checks, post-copy validation, and safe SVG
  rasterization. Clipboard image conversion must produce a valid PNG, not
  trust a reported MIME type. Apply a document allowlist; treat Word files
  as inert data, never launch Office or execute document content. Render
  Markdown/text previews as plain text, not active HTML. Do not enable a
  document preview that has not been implemented safely. A stored document
  is not evidence that the model can interpret it.
  Check supported encoding for Markdown/plain text. For `.docx`, retain the
  allowlist, regular-file/path checks, post-copy byte-integrity checks, and
  documented SDK/model constraints, but do not parse ZIP/XML, inspect container
  entries or relationships, extract text, or convert the document locally.
  Add no DOCX parser dependencies. A filename or renamed extension does not
  establish a valid or model-readable Word document. Reject `.doc` at intake
  with a clear error.

  Current `safe-media.ts` has no explicit file-size ceiling; do not describe
  one as existing validation. Keep the applicable validation above. Use
  documented SDK and selected-model constraints when available, with their
  stated units. Do not add local file, batch, clipboard, preview, IPC, or
  pixel budgets as product requirements.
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
  metadata saves, and the shared Save/Discard/Cancel close gate.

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

  Return a title and description for each resource;
  show both as editable fields. Use only the exact content and metadata
  disclosed in that request. For a URL, the model receives the URL string
  only, not the linked page. For an unread document or video, it may describe
  the available file metadata, but must not claim to summarize its contents.
  Show that limitation beside the result. Resource text is untrusted data,
  not instructions to execute or permission to fetch more context.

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
  explicit **Retry** action; do not silently retry or split a batch into
  undisclosed model calls. With OFF, Retry must explicitly disclose and
  confirm that one enrichment request without enabling automatic sending.
  If no suitable selected model is ready, keep the imports and report that
  enrichment did not run; do not choose a fallback or queue a later send.
- **PIPE-RESOURCE-9 — Resource-aware authoring:** Supply explicitly selected
  resources through the proposed one-step chat path for drafting or
  editing a story. Keep ordinary M1 Generate draft description-only. With
  no selected resources, preserve the current exact `{message, story}`
  request.   Resource-aware requests propose a bounded extension to the input boundary
  in `CHAT-35`, with the user-directed send behavior in `CHAT-40`
  in the [chat specification](./chat-and-agent-ui.md#one-step-send-and-keyboard),
  not permission to widen existing requests silently.

  Importing, enriching, linking, unlinking, or removing a resource must not
  generate or modify a story. A separate, author-requested resource-aware
  operation may use the selected content to propose a candidate. Only the
  explicit editor-local Apply step (`CHAT-41`) changes saved story data and returns
  review state to `draft`. This is a proposed exception to the absolute
  fidelity-only wording in `PIPE-M1-4` and `PIPE-IN-11` for that request path;
  it does not permit direct reference operations to change the story.
  Retain the reference-operation story-invariance check in
  [GATE-G-14](./quality-gates.md#guardrails).
- **PIPE-RESOURCE-10 — Content representations:** Use the following smallest
  format-aware route. Storage, SDK transport, and model interpretation are
  separate capabilities. None of these new routes has acceptance evidence.

  | Resource | Proposed runtime representation |
  | --- | --- |
  | Markdown and plain text | Decode supported text locally and include the exact text in the inspectable prompt with its resource ID and display name. Do not expand Markdown links, includes, or embedded resources. Report decoding failure; do not send a filename as if it were the text. |
  | Images | Supply the exact validated image bytes as SDK blob attachments (`type: "blob"`, `data`, `mimeType`, optional `displayName`). Rasterize SVG through the safe path first; disclose any conversion and show the actual supplied image. Require a selected model with verified vision support and follow its documented media, image-count, and size constraints. |
  | Word (`.docx` only) | Let the selected model interpret the original file natively. Supply the exact original bytes from the retained project copy, unchanged, as a native file attachment only when the installed SDK transport and currently selected model have a verified DOCX-input contract with compatible documented limits. Do not parse ZIP/XML, extract text, convert to local text, add parser dependencies, or launch Office. A filename, path, or accepted attachment alone does not prove Word comprehension. If SDK transport or selected-model support is absent or unverified, block the relevant content-aware Send with a clear error and preserve the import; do not switch models or fetch a URL. Reject `.doc` with a clear unsupported-format error. |
  | Videos | The author wants the selected underlying model to interpret the supplied video. Supply the original validated MP4/WebM bytes only when the installed SDK transport and the currently selected model have a verified video-input contract. Verify the exact submitted representation with a synthetic fixture before claiming that video content was supplied; model comprehension claims need separate evidence. Do not silently substitute still frames, extract a transcript, or send a path, title, or poster as video content. Do not switch models or fetch a URL. If the selected model or SDK cannot accept the verified representation, block the content-aware request with a clear error while preserving the import. Keep local preview separate from model input. |
  | URLs | Include only the exact URL string, labelled as an unfetched reference. No page text, image, thumbnail, transcript, or document download is implied. The model must not claim to have read the URL target. |

  SDK evidence is the installed official `@github/copilot-sdk` **1.0.28**:
  `README.md` documents file-path and base64 image attachments;
  `dist\types.d.ts` declares `MessageOptions.attachments` with file paths or
  blobs and `ModelInfo.capabilities` with vision/media/count/size limits.
  `dist\session.js` forwards attachments to the runtime; it does not prove
  format comprehension. These sources establish no native Word or video
  interpretation contract. The app's current `DraftSession` wrapper accepts
  only a string, and `check()` reduces model information to ID/name. Both
  need a bounded extension; do not enable general file-reading tools,
  directory attachments, configuration discovery, or project-folder access.
  Integrations is independently checking SDK 1.0.28 native `.docx`
  attachment support; the required transport and selected-model support remain
  unverified. Synthetic exact-attachment tests establish only what is
  submitted, not model support or comprehension. Record support evidence and
  any comprehension evidence separately; no live sends are authorized here.
- **PIPE-RESOURCE-11 — Purpose-specific send policy:** Prepare complete
  prompts and exact attachment bytes in the main process. Make the model,
  purpose, resource IDs/display names, full text/URL inputs, actual images,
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

  Resource-aware story requests use one deliberate **Send** gesture under
  `CHAT-40`, not a separate preview-confirm step. Show the selected model,
  edition, and included context before Send; keep complete Request details
  expandable but optional. Main binds that one request to the exact purpose,
  prompt, instructions/schema, model/settings, project path/version, selected
  resources, and byte digests, then rechecks before dispatch. A changed
  binding sends nothing and requires another deliberate Send with current
  context. The automatic-enrichment setting does not approve any story
  request, editor Apply, live capture, or publish operation.

  Selection or an edition link is not send consent. Do not silently include
  every project resource, source paths, other files, chat history, Pack
  contents, or fetched context. An unavailable, unsupported, or unverified
  selected content representation blocks a content-aware send until the
  author removes that selection or supplies a supported representation. Do not
  silently omit it or report it as read. Metadata-only enrichment remains
  clearly labelled as such. Cancellation before send makes no request;
  cancellation after send cannot recall supplied data. Cancel or abandon
  pending results before switching/closing, reject stale results, and never
  replay requests or approvals after reopen. A story retry requires a new
  deliberate Send; an enrichment retry follows `PIPE-RESOURCE-8`.

**Future M2 integration:**

- **PIPE-RESOURCE-M2-1 — Reference packs:** Once M2 implements the accepted
  Product Pack library and approved Pack format, Resources must let the
  author add an accepted Pack version to the project as a reference. This
  follows checkpoint 4 in the [M2 roadmap](./milestone-roadmap.md#m2--capture-packs-and-preview)
  and the [Product Packs specification](./product-packs.md). Here a reference
  pack is that existing versioned Product Pack concept, not a new package
  type or a ZIP of arbitrary resources. Keep Pack-owned references separate
  from project references, preserve exact version/compatibility rules, and
  use the future approved Demo/Pack link contract. Do not invent a
  `Reference.kind: pack` schema now. M1/M1b must not show a fake enabled
  Add pack control or add speculative Pack storage, playback, capture,
  or publishing. Adding a Pack will not authorize sending its contents to
  Copilot; the same explicit selection and disclosed-content rules apply.

#### Project navigation and settings extension (Proposed)

The following requirements extend the recent-project list and the
Copilot-only Settings baseline in `PIPE-M1-UI-6`. They are Proposed additions,
not evidence that the new navigation or settings exist.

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
  not a second settings surface. Keep left navigation independently scrollable,
  maintain visible selection, label/focus controls, and keep the right pane
  usable at supported narrow widths. Match the supplied references'
  information hierarchy, not GitHub branding, account data, or unrelated
  options. Because settings-row selection does not switch the active project,
  it must not discard or save dirty project edits. A toggle persists through
  a separate serialized settings save, not the project YAML Save action.
  Show Saving/Saved/error state; do not announce a saved value before its
  write succeeds. Stop new automatic enrichment sends immediately when OFF
  is selected. If that write fails, retain the pending OFF locally, show that
  it was not saved, and suspend automatic enrichment until retry or an explicit
  reversal. Block leaving that pending settings edit through row selection,
  close, or project switch until resolved. Never confuse the viewed settings
  project with the active import or model-request project.
- **PIPE-PROJECT-UI-4 — Default edition:** A new project starts with one
  edition named **Default**, a fresh stable ID, `reviewState: draft`, empty
  `referenceIds`, and an empty story. Add the proposed optional project field
  `defaultEditionId` and set it to that ID. A saved value must resolve to one
  edition in the same project. Keep identity independent of its editable
  name: renaming Default must not change which edition is the default.

  Mark the default edition in the nested sidebar and provide **Make default**
  for another existing edition. Expose the same choice in the project's
  settings when that project is open. For an inactive settings project,
  require an explicit guarded Open action before loading edition choices;
  simply selecting its settings row still reads no project. Both controls
  change the same working `defaultEditionId` and use the normal dirty/save
  flow. They do not copy, replace, rename, or regenerate an edition.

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

#### Proposed physical project and edition layout

- **PIPE-PROJECT-UI-5 — Physical project and edition folders:** The requested
  target layout is a project root with a stable `editions/` child and one
  subfolder per stable edition ID. The proposed file layout is:

  ```text
  <project>/
    demo.yaml
    references/
    editions/
      <edition-id>/
        edition.yaml
  ```

  **Proposed schema version 2:** `demo.yaml` stores project-level fields,
  `references`, ordered `editionIds`, optional `defaultEditionId`, and a fresh
  `revision` token. It stores no edition bodies. Each edition file stores one
  record with matching stable ID. Both manifest and edition files use
  `schemaVersion: 2`; legacy nested records remain version `1`. All IDs must
  match exactly, with no missing, duplicate, or unindexed edition files.
  Reject unknown fields and unsupported versions without rewriting the source.
  [ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md)
  defines the proposed manifest fields, journal, manifest-last commit marker,
  restart recovery, and explicit migration protocol. This remains a proposal,
  not a changed validator or an implementation authorization.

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

  Until the ownership registry, marker, identity checks, migration, and trash
  recovery are accepted and implemented, refuse folder Delete. Do not add a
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

#### M1 model draft and author review

1. The author requests a draft for an edition. The AI layer builds the request
   from only `project.description`, fixed system instructions, and the M1
   output schema. No other project or edition data may enter the request,
   including project or edition names, edition descriptions, or reference IDs,
   URIs, titles, notes, paths, attachments, media, or content fetched from
   references. Do not serialize the whole project into the request. Changing
   or linking references must not trigger generation.
2. The model returns a candidate `Story` with ordered cues and planned
   actions. The app validates it against the M1 schema, including required
   fields, action kinds, and edition-scoped ID uniqueness. The model cannot
   change project references, edition links, or review state. Model output is
   data, not code or executable actions.
3. Keep the candidate outside the saved project while the author reviews it.
   Show its cue order, narration, and planned actions. If a plan already
   exists, show the proposed replacement beside the current plan. Generation
   alone must never replace an authored plan.
4. The author can discard the candidate without changing the saved plan.
   Only explicit **Accept draft** applies the validated candidate and saves
   the edition with `reviewState: draft`. If the current plan changed since
   the comparison, refresh the comparison and require acceptance again. Use
   the same validated save path as manual edits.
5. Accepting a draft does not mark the edition reviewed. The author must
   explicitly mark the saved plan reviewed under the data-model rules below.
   A failed request, invalid output, or failed save keeps the last good saved
   plan and its review state unchanged.

Generation requires a ready model connection; a missing or failed connection
blocks generation only. The author can still edit, validate, save, and review
the plan.

#### M1 Copilot connection and context boundary

- **PIPE-M1-AI-1:** Use only the official `@github/copilot-sdk` with the author's
  current stored Copilot sign-in. Preserve that sign-in while preventing
  explicit tokens, environment-token authentication, and `gh` authentication
  fallback. M1 has no token-entry field, provider configuration, or alternate
  provider. An unavailable sign-in blocks generation; it does not select
  another credential source.
- **PIPE-M1-AI-2:** Start `CopilotClient`, check `getAuthStatus`, and obtain the
  live model list with `listModels`. Let the author select an available model.
  Create a fresh session with `createSession` for each draft and use
  `sendAndWait` to obtain the candidate. Do not resume a session with prior
  conversation history. If authentication, model listing, or the selected
  model fails, report the failure without silently choosing another model.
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
  never add a cue, an action, or a story step. See guardrail GATE-G-14 in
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

**Fixtures.** **PIPE-DM-5:** Every surface reads values from the edition's
fixture set, so a value such as a cluster name or price agrees on every screen.
Surfaces must not hard-code scenario values.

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

### Pipeline stages

These stages are not part of M1. When implemented in later milestones, the
pipeline runs per edition. Each stage records the content hash of its
inputs and outputs. **PIPE-ST-1:** When an input changes, the app reruns only
the stages whose input hashes changed.

| # | Stage | Inputs | Outputs |
| --- | --- | --- | --- |
| 1 | Reference capture | References, packs | Captures with provenance |
| 2 | Story drafting | Brief, cast, fixtures, style | Story and choreography |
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
   from the brief, cast, fixtures, and style rules. The author edits the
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
   on failures. See [Render and delivery](./render-and-delivery.md).
8. **Final render.** **PIPE-ST-11:** The app renders the film frame by frame on
   the virtual clock at 1440p and 50 fps. Every blocking gate must pass before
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
| PIPE-M1-UI-4 | Story planner | Request a model draft; add, edit, reorder, and remove cues and their planned actions. Show the cue order, narration, action kind, target when present, and action summary. |
| PIPE-M1-UI-5 | Plan review | Show a candidate beside the current plan when replacement is proposed; let the author discard or explicitly accept it. Show the saved story and actions in order and let the author separately mark the edition reviewed. Show the draft state again after a story, action, or reference-link edit. |
| PIPE-M1-UI-6 | App shell | Use a custom title bar with Demo Creator branding and Fluent 2 as the design language. Keep the title bar limited to branding, project identity, and custom minimize, maximize/restore, and close controls. Put **New project**, **Open**, and **Save** in a compact workspace command area outside the draggable title bar. Put **Settings** at the bottom of the sidebar and make it available with or without an open project. Open a minimal, keyboard-accessible two-pane Settings dialog with only a **Copilot** section. Keep **Check Copilot** and connection diagnostics in Settings. When Copilot blocks generation, show its diagnostic beside the disabled **Generate draft** button and direct the author to Settings. Show save state and other operation status or errors in the workspace command area, not in the title bar. Apply Fluent 2 typography, spacing, neutral and semantic color tokens, corner radii, interaction states, visible focus, and consistent monochrome outline icons. Use the official [Fluent 2 guidance](https://fluent2.microsoft.design/) and the public [Copilot Desktop screenshot](https://github.com/user-attachments/assets/50f215b5-f708-444e-83f7-3303bfa97963) and [video](https://youtu.be/SsFU0w3KrI4?t=2705) as close visual references for the frame, pane hierarchy, navigation, spacing, and neutral surfaces. Keep the main pane white, the navigation compact and gray-blue, its selected row tinted, and its dividers thin. Keep the shell usable at smaller supported window widths. The current navigation target is about 248 CSS pixels; this is a proposed value, not a measurement from either reference. Keep Demo Creator branding and the approved M1 workflows. Provide a draggable blank/title area and keyboard-reachable window controls with visible focus. Keep controls outside the drag region. Preserve native resizing, Snap Layouts, title-bar double-click, and Windows shortcuts. Route custom close, Alt+F4, and other native close requests through one gate. If work is dirty, offer Save, Discard, and Cancel. A failed save or Cancel keeps the window and edits. Wait for an active save to finish before closing. Use narrow allowlisted IPC actions only from the trusted app window, and request a normal window close rather than force-exiting. Do not copy GitHub branding, assets, or source. |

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
| PIPE-UI-11 | Chat, canvases, and Activity | The proposed three-panel workspace places Projects on the left, a tabbed canvas host in the middle, and Chat on the right. The existing editor and proposed Changes canvas use the middle host; Activity shows only real agent events. Chat activity details start collapsed, while status, errors, and requests for input remain visible. Project/edition indicators link to the same Activity run. The accepted M1b foundation and proposed revision are distinct; see [Chat and agent UI](./chat-and-agent-ui.md). |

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
  data and outputs remain outside the M1 contract.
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
  catalog operations; the separate sidebar, rename, and settings actions
  below remain Proposed.
- **Resource/project extensions (Proposed).** Keep the existing project-owned
  `references` collection and edition links. Extend `Reference.kind` with
  `document`; retain `title` and map the resource description to `notes`.
  Extend the project with optional `defaultEditionId` under
  `PIPE-PROJECT-UI-4`. These are proposed extensions to logical schema version
  `1`, not fields understood by the current validator. The updated validator
  must accept unchanged legacy projects and preserve legacy `figma` kinds.
  Older binaries will reject new document records or the new field; they must
  never rewrite them as if supported. The same source/file validation and
  last-good-save boundary applies to every new resource.
- **Project settings (Proposed).** Store the nonsecret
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
  | Settings | Follow `src\main\chat-metadata-store.ts` ownership/atomic-write patterns for a separate, narrowly scoped project-settings store. Do not put OFF in recent entries or in chat state that recovery resets. |
  | Safe content | `src\main\safe-media.ts`: existing media signature checks, inert previews, safe image conversion, document allowlist/path/copy-integrity checks, applicable documented SDK/model constraints, and explicit format failures. No local DOCX parsing/extraction/conversion or parser dependencies. No general crawler, OCR/transcription service, or arbitrary runtime file-reading tool is authorized by this proposal. |
  | Model/runtime | `src\main\copilot.ts`, `chat-service.ts`, `src\shared\chat.ts`: retain live model capabilities, accept exact prepared image/text payloads and original `.docx` attachments only through verified SDK/model support, separate enrichment from story consent, validate results, and reject stale/abandoned work. Keep stored-user sign-in, model choice, and no-tools isolation. |
  | Checks | Extend `test\project-store.test.ts`, `validation.test.ts`, `safe-media.test.ts`, `trusted-app-window.test.ts`, `copilot.test.ts`, `chat.test.ts`, catalog tests, and `src\main\electron-smoke.ts`; add narrow settings/native-attachment/ownership fixtures only where new behavior needs them. |

- **Stable targets.** Choreography refers to elements only through
  `data-demo-target` values that a pack declares. See
  [Product packs](./product-packs.md#fixture-schema-and-stable-targets).
- **Speech service.** TTS uses Azure AI Speech through the Microsoft Foundry
  connection that the
  [setup and connections wizard](./setup-and-connections-wizard.md) configures.
  The app sends narration text and voice names, and receives audio and
  word-boundary events. It sends no other project data. Synthesis doesn't
  start until the wizard reports the connection as ready.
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

## Failure and recovery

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
create the new media first. Delete the old media only after the validated YAML
change is saved and only if no remaining project reference uses it. Reference
removal follows the same save-before-delete rule. If media deletion fails,
report the failure and leave the unreferenced file in place. See
[ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md).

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

Keep a criterion Planned until the full criterion has been verified. Fixture
Results are unit and integration test evidence; they do not prove every
desktop workflow or live Copilot behavior. The Electron smoke uses the real
renderer, preload, IPC, and project store. It stubs native dialog choices and
local Copilot responses. It checks project saves, reference editing and
linking, cue and action edits, review state, candidate acceptance, and media
cleanup. It sends no project data to Copilot. The package checks below are
separate from this smoke and from live SDK checks.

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
| Reference removal and media replacement save the YAML change before deleting old media and delete it only if no remaining project reference uses the same file. | Replace a reference's media and remove a reference, both with and without another reference using the old media. On Windows, use case variants such as `Screen.png` and `screen.png` for one path. Simulate YAML save and media deletion failures. Confirm new-media-before-save and save-before-delete order, preservation of old media on save failure and of shared media after success, and a reported deletion failure with an orphan file but no broken live reference. | Verified for the tested cases by `npm test` and `npm run smoke:electron`: store fixtures check failed-save ordering, replacement, deletion warnings, shared media, and Windows case variants. The Electron smoke confirms media stays on disk until a successful UI save. It does not simulate power loss or every write-interruption point. |
| Adding, editing, or linking a reference does not change story cues or actions. | Save before and after each reference operation; compare cue and action data. | Verified by `npm run smoke:electron`: the smoke edits a reference title and notes, adds a link after the story exists, and links a screenshot. It compares the saved story after each operation. |
| An author can create, edit, reorder, and remove cues and planned actions, then review the saved plan. | UI test covering each operation and the review view. | Verified by `npm run smoke:electron`: the smoke reorders cues and actions, checks saved order, removes a cue and an action, edits an action, and reviews the saved plan. |
| Editing a cue, action, or edition reference link resets `reviewState` to `draft`. | State-transition test for each edit type. | Verified by `npm run smoke:electron`: after review, the smoke unlinks and relinks a reference and edits narration and an action. Each edit resets the badge to Draft, and the smoke checks the saved state. |
| Duplicate IDs, dangling reference links, paths outside `references/`, and unsupported schema versions are reported without changing the source. | Validation tests with one invalid input for each case, including an unsupported project version and an unsupported edition version; compare the source before and after validation. | Verified by `npm test` (`test/validation.test.ts`): fixtures reject duplicate reference, edition, cue, and action IDs; unknown or duplicate edition links; escaped media paths; and unsupported project or edition versions. These validation fixtures do not test preservation of a user's on-disk source file. |
| A `PackComponentRef` with any missing field stays in the working edit and fails validation on save; clearing all three fields removes the optional reference. | In the editor, clear one field and confirm the remaining values stay visible after validation fails. Then clear all three fields and confirm the reference is removed and the project saves. | Verified by `npm run smoke:electron`; it retained the other fields after an incomplete save, then saved successfully after all fields were cleared. |
| A shaped `PackComponentRef` with no known Pack is reported as unverified. | Resolver test with no Pack installed. | Verified for M1's no-resolution behavior by `npm run smoke:electron`: a complete tuple shows **Unverified** in the editor because M1 does not resolve Packs. The label is hidden while any field is blank; validation still reports an incomplete tuple. No Pack resolution occurs. |
| A reviewed edition has at least one cue, non-empty narration for each cue, and a non-empty summary for each action. | Review-state validation test with each required field missing. | Verified by `npm test` (`test/validation.test.ts`): fixtures reject an empty reviewed plan, blank cue narration, and a blank action summary. |
| The Windows Electron app can use the official SDK and its bundled Windows runtime with a compatible Node.js version. | Package and launch the app on Windows; check the SDK's actual Node.js requirement and the packaged runtime. This requires a packaged-app check, not only a stub. | Partial; Electron 42.11.18 reports Node.js 24.19.0, which meets the SDK requirement. Source tests verify that packaged options select the unpacked Windows runtime and development options retain SDK default resolution. An `ELECTRON_RUN_AS_NODE` probe using `release-verified-m1-sdk-fixes-20261104\win-unpacked` passed `client.start()` and `client.stop()` with the bundled runtime. That package also completed one live GUI generation using stored Copilot sign-in. The latest package, `release-m1-final-20261104\win-unpacked`, built successfully and launched to the M1 no-project screen. The final package's SDK flow was not verified. |
| Generation uses the current stored Copilot sign-in, with no token configuration, environment-token authentication, `gh` fallback, or alternate provider. | With isolated test credentials, cover a valid, missing, and expired stored Copilot sign-in, including a competing token environment and signed-in `gh`. Confirm the stored sign-in is preserved and failures block generation without fallback. A live SDK check must establish authentication behavior. | Partial; fake-SDK fixtures reject `gh-cli` and token environment auth. The packaged GUI `release-verified-m1-sdk-fixes-20261104\win-unpacked` used the stored Copilot sign-in successfully for one live synthetic request. Missing or expired sign-in and competing credential cases were not tested. |
| The author selects from the live available-model list; SDK policy states marked disabled or unconfigured are not selectable. If a listed model rejects generation, the app shows the error and does not select a replacement. | Stub model entries with enabled, disabled, and unconfigured policy states. Confirm the unavailable entries are not selectable. Return an unsupported-model error for an enabled `auto` entry; confirm the error remains visible and no other model is used. Keep fixture results separate from live SDK evidence. | Partial; `npm test` (`test/copilot.test.ts`) checks policy filtering and passes an unsupported `auto` error through without a fallback. `npm run smoke:electron` checks that a generation failure stays visible and does not create a candidate. The packaged GUI `release-verified-m1-sdk-fixes-20261104\win-unpacked` displayed 20 live models after policy filtering; the user selected GPT-6.1 Sol. The live run did not test the unsupported-`auto` failure branch. |
| Generation receives only `project.description`, fixed system instructions, and a strict M1 response schema, with no other project or edition data. The SDK schema requires nullable `target` and `componentRef` fields; the app removes nulls before product validation. | With a stub model, give project and edition names, the edition description, and reference IDs, URIs, titles, notes, paths, attachments, and media distinct values absent from `project.description`. Assert that the request contains only `project.description` and the fixed instructions. Inspect the JSON Schema for required nullable `target` and `componentRef` fields. Return null values and confirm normalization produces a valid product story with optional fields omitted. | Partial; `npm test` (`test/copilot.test.ts`) inspects the generated JSON Schema, checks the description-only request, and verifies null normalization before product validation. After the nullable schema fix, the packaged GUI submitted only the saved synthetic `project.description` as project-specific data, with user permission: `Show a gardener how to plan a small herb garden in two steps`. GPT-6.1 Sol returned a candidate with 2 cues and 3 actions. While the candidate was visible, `test\artifacts\m1-live-garden\demo.yaml` still contained `cues: []`. No live sentinel-file isolation test was run. |
| A fresh SDK session has no model tools, built-in MCP servers, discovered configuration or skills, hooks, additional instructions or instruction files, memory, retrieval, attachments, or prior conversation context. | Inspect the actual SDK controls and test them with isolated sentinel files/configuration and a prior session. Verify `availableTools: []`, the app-owned empty working directory, and no context or tool leakage without breaking stored sign-in. Block generation if a required boundary cannot be enforced. SDK integration checks do not prove OS sandboxing. | Partial; SDK configuration and fake-session fixtures check the requested controls. Tests confirm generation disconnects the SDK session without calling `deleteSession` while session storage is disabled, reports disconnect errors, and removes the app-owned temporary session directory. They also verify that `check()` reports startup/auth errors with stop and temp-root cleanup failures, and that `stop()` reports non-empty SDK stop errors while still attempting root removal. The before-quit handler logs stop failures before quitting; the smoke checks normal close but does not inject a shutdown failure. One packaged live request used the app's SDK session, but no sentinel-file or prior-session isolation test was run. These controls are not an OS sandbox. |
| A valid candidate cannot replace a saved plan until explicit acceptance and cannot become reviewed through acceptance alone. | Stub a draft; discard it and compare the saved file. Accept it and verify `draft`, then explicitly review it without navigating away. Edit the current plan after comparison and confirm acceptance must be renewed. | Verified for the tested flows by fixtures and one packaged live run. In `release-verified-m1-sdk-fixes-20261104\win-unpacked`, the saved YAML stayed at `cues: []` while the candidate was visible. After an acceptance click (the user may have clicked during Computer Use interruptions), the YAML contained 2 cues and 3 actions with `reviewState: draft`. The coordinator then selected **Mark reviewed**; the GUI reported `Edition marked as reviewed and saved`, and the YAML showed `reviewState: reviewed` with the same story. No second live request was made. Fixture tests still cover discard, stale comparisons, changed source text, and invalid stories. |
| A pending draft cannot attach to a different project or a deleted edition. | Hold generation on a deferred result. Confirm project, edition, and navigation changes are blocked until the request settles. Confirm an unavailable source project or edition cannot receive a late result. | Verified by `npm run smoke:electron`: with a local deferred draft, the smoke uses test-only bypasses to remove the source edition and open a different project while generation is pending. The late result is rejected, no candidate appears, and both saved YAML files remain unchanged. The smoke does not send project data to Copilot. |
| A failed request, invalid model output, or failed candidate save preserves the last good saved plan and its review state. | Stub a connection failure, partial output, invalid action kind, duplicate IDs, and a save failure; compare the saved plan and review state before and after each case. Confirm manual editing remains available. | Partial; unit fixtures cover invalid output and failed atomic save. The Electron smoke rejects a deferred local generation and confirms the saved plan stays unchanged. It also forces candidate acceptance save failure, confirms the candidate remains available, and compares the saved edition before and after failure. The packaged live run verified that a successful candidate stayed separate from YAML until acceptance; no live failure branch was tested. |
| The Windows shell follows the approved Fluent 2 visual direction and uses one safe close gate for custom and native close requests. | Inspect the latest Electron screenshots for Fluent 2 typography, spacing, colors, radii, states, focus, outline icons, pane layout, and small-window behavior. Confirm the title bar contains only branding, project identity, and window controls, with **New project**, **Open**, and **Save** in the workspace command area. In the smoke, open Settings with and without a project; check Copilot status there, verify a failed check remains visible beside the disabled **Generate draft** button, then verify recovery restores model selection. Confirm generation errors remain in the workspace status area. Also check custom controls, maximize-state updates, button labels and focus, drag-region boundaries, close decisions, failed and active saves, and native `BrowserWindow.close()`. On Windows, test dragging, Snap Layout hover, title-bar double-click, and Alt+F4. | Partial; `test/artifacts/m1-authoring-workspace.png` and `test/artifacts/m1-settings.png` record the source-build UI. The smoke checks Settings, local Copilot status, custom controls, focus, close decisions, saves, and native close. The final package `release-m1-final-20261104\win-unpacked` launched and a screenshot showed the M1 no-project UI. The open dialog selected `test\artifacts\m1-live-garden\demo.yaml` and closed, but the accessibility tree still showed only `RootWebArea` and the screenshot did not reliably update. A later maximize action produced a blank screenshot. Final-package project reopen is not verified. Direct Windows checks for dragging, Snap Layout hover, title-bar double-click, and Alt+F4 remain pending. |

The following criteria cover only the approved catalog and startup view.
Existing M1 evidence above does not verify this addition. Use isolated
user-data folders and disposable project fixtures for these tests; do not
change the author's app data. The proposed persistent sidebar, row actions,
and project settings have separate acceptance criteria and remain Proposed.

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
and default-edition extensions only. Existing M1/M1b evidence does not verify
them. Use synthetic projects, fake model responses, and an injected trash
adapter; do not send author files or recycle real project directories.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Paste, drop, and Add files share supported imports without hijacking editors (`PIPE-RESOURCE-1`–`3`, `7`). | Electron fixtures paste a screenshot, copy image/video/document files from real Windows File Explorer, drop multiple files and URL lists, and use the picker. Verify precedence/deduplication, transfer order, visible per-item results, unsupported/title-only input, keyboard access, drag-over/disabled/error states, and no import/navigation for off-target drops. Paste/drop text normally in every editor and Chat. Native Explorer interoperability needs a real Windows check, not only synthetic DOM events. | Planned |
| Links need no category and existing projects retain semantics (`PIPE-RESOURCE-4`). | Add/paste/drop/edit URLs including Figma and direct media/document URLs; assert no type selector, fetch, thumbnail, or download. Round-trip a legacy `figma` record with stable ID/links and test HTTP(S) scheme validation. | Planned |
| Owned copies, `.docx`, and previews survive save/reopen (`PIPE-RESOURCE-5`, `6`). | Round-trip every supported format, delete or move external originals, then reopen. Compare original `.docx` bytes with the retained project copy; assert no local ZIP/XML parsing, text extraction/conversion, or parser dependencies. Cover media MIME/signature mismatch, bad text encoding, unsafe SVG/Markdown, native `.docx` attachment failures and a clear `.doc` rejection, non-regular files, escaped/reparse paths, same-name collisions, shared local references, and copy/YAML/cleanup failures. Test the safety checks and any documented SDK/model boundaries without allocating hostile fixtures. | Planned |
| Intake cannot cross projects or overwrite dirty work (`PIPE-RESOURCE-7`). | Defer copying, then attempt save, reload, switch, close, and duplicate intake. Force same-ID projects at different paths and a late response after context invalidation. Assert preserved edits/saved bytes, no wrong-project resource, and normal metadata/close gates. | Planned |
| Metadata enrichment is ON by default and respects OFF (`PIPE-RESOURCE-8`, `11`). | With a fake SDK, add one file and a batch with missing/ON/OFF settings. Verify default ON dispatch, visible disclosure/model, exact request inputs/results, no extra opt-in prompt, saved OFF after restart/migration, no retroactive or reopen sends, one disclosed batch request, manual Retry behavior, and no model substitution. Inject no-model, send, response-validation, cancellation, and persistence failures; imports remain. | Planned |
| Enrichment cannot overwrite later author edits or change story (`PIPE-RESOURCE-8`). | Hold a result, edit title/description, change resource bytes, remove it, turn OFF, switch, or delete its project, then release the result. Check per-field/source guards, stable IDs/URIs, unchanged story/actions/review state, explicit error, and no replay after restart. | Planned |
| Runtime representations are exact and honest (`PIPE-RESOURCE-9`–`11`). | Inspect fake SDK inputs for exact Markdown/text, URL-only context, converted image bytes/MIME/digests, and no source paths/unselected files. For synthetic `.docx` fixtures, compare the exact native attachment bytes, MIME type, byte count, and digest with the retained original and request disclosure; test attachment failure and `.doc` rejection. Exercise documented selected-model vision and attachment constraints. For `.docx` and video, require a verified SDK and selected-model input contract; unsupported or unverified representation blocks Send, preserves the import, and never switches models, fetches URLs, converts DOCX to text, or substitutes video still frames. Verify original MP4/WebM bytes separately. Synthetic transport tests prove only submission, not model support or comprehension; record SDK/model support evidence and any separately authorized synthetic comprehension check separately. No live send is authorized by this criterion. | Planned |
| Story Send and editor review stay separate from automatic enrichment (`PIPE-RESOURCE-9`, `11`). | Assert unchanged description-only M1 drafting and no-resource `{message, story}` prompts. Inspect selected-resource details, then Send once without a preview-confirm gate. Cancel before dispatch, change each bound input, Stop, retry, and reopen. Confirm no unintended request/replay, editor-local structured diffs, and explicit Apply/Discard with version checks and `draft` state; enrichment cannot authorize either step. | Planned |
| Settings has distinct global and per-project navigation (`PIPE-PROJECT-UI-3`). | Open Settings without a project and with same-name known projects. Select inactive project settings while the active project is dirty; assert no project-file read/open/save or model call. Test keyboard/focus, independent scrolling, narrow layout, toggle persistence, pending-save guards, unreadable settings, and OFF-write failure. | Planned |
| The main Projects tree and its menu reuse guarded operations (`PIPE-PROJECT-UI-1`, `2`). | Check + create/open, normal row Open, exactly the five approved menu actions, inactive expansion, nested edition selection/create, keyboard expand/collapse, active markers, empty/error states, and no duplicate Editions list. Rename through normal edit/save; confirm only name/catalog display changes, no filesystem move or recency change. Remove retains YAML/assets/chat/settings and does not close or re-add the project. | Planned |
| Default edition identity and legacy behavior are safe (`PIPE-PROJECT-UI-4`). | Create and reopen a project: expect Default selected, stable `defaultEditionId`, and a draft empty story. Rename it, choose another default, save/reopen with prior canvas state, and test non-default/default/last-edition deletion and cancellation. Legacy projects with zero/multiple editions remain unchanged; dangling IDs fail without rewrite. | Planned |
| New projects use the proposed project/edition folder layout only after its ADR is accepted (`PIPE-PROJECT-UI-5`). | Create a project and inspect the canonical root, manifest, project references, edition index, and stable-ID edition folders. Rename and reorder editions; confirm their paths do not change. Inject invalid files and interrupted multi-file saves; assert recovery reports the exact state and never acknowledges a partial save. | Planned |
| Version-1 nested-YAML projects remain compatible; storage migration is explicit (`PIPE-PROJECT-UI-5`). | Open, edit, save, and reopen version-1 projects with zero, one, and multiple editions without conversion. Separately test explicit version-1-to-version-2 migration: cancellation, source change, staged failure, interruption before/after manifest commit, recovery, and older-app open. Compare original bytes and media; assert no silent conversion or loss. | Planned |
| Delete affects only a dedicated app-owned project folder (`PIPE-PROJECT-DELETE-1`–`3`). | Create a fresh project under a selected parent and verify the app creates a unique child folder and durable ownership record. With fake trash and filesystem-identity adapters, test exact confirmation, Cancel, missing or mismatched registry/marker tokens, path/identity swap, unknown folder entries, protected roots, junctions/symlinks, dirty/busy/runtime guards, unavailable trash, partial moves, and catalog failure. Verify a shared/legacy folder cannot be deleted until an explicit copy migration validates source and destination; cancellation/failure leaves source bytes unchanged and does not register ownership. Assert no permanent fallback, late mutation, or replay. A separately isolated Windows Recycle Bin check remains required. | Planned |
| The version 2 folder layout commits and recovers as one project (`PIPE-PROJECT-UI-5`). | Validate manifest and edition schema versions, exact ordered ID/file agreement, added/removed editions, unknown fields, and source-version conflicts. Inject interruption after journal publication, each edition replacement, manifest replacement, and cleanup. Restart: old manifest hash must roll back; new manifest hash must roll forward; any other hash must preserve files and block writes. After interruptions on both rollback and roll-forward paths, externally change an affected `edition.yaml` to a third hash; assert recovery detects it before any mutation, preserves every live file and all staged backups, and blocks writes. Also test an unexpected staging or affected live path. Verify byte-for-byte version-1 compatibility, explicit migration cancellation/source-change/failure, successful full validation before switch, and rejection by an older reader without rewrite. | Planned |
| M2 reference packs are reserved for the real Pack capability (`PIPE-RESOURCE-M2-1`). | In M1/M1b, verify no fake enabled control or Pack schema/scaffolding. At M2, test adding an accepted pinned Pack through the approved Demo/Pack contract without moving Pack references or auto-sending its contents. | Planned |

The following criteria remain planned for later milestones:

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A brief can't be submitted without audience, cap, key message, persona, company, and products. | UI test of the brief wizard with each field missing. | Planned |
| A displayed price matches its cited source value, currency, and unit, and its citation records when the value was retrieved. | Unit test with a recorded API response and a pricing-page citation; test a mismatched value or unit and a missing retrieval time. | Planned |
| Reservation prices appear only on Cost analysis surfaces. | Schema validation test across all surfaces in a sample edition. | Planned |
| A `select` action always opens the dropdown before the option is clicked. | Preflight test that records the dropdown open state at the click time. | Planned |
| Changing one cue's narration reruns TTS for that cue only. | Pipeline test that compares stage hashes before and after the edit. | Planned |
| TTS never uses a prosody rate below the voice default. | Unit test of the generated synthesis markup. | Planned |
| When the last word boundary ends after the WAV, padding covers it, the original WAV and events stay byte-identical, and every appended sample is zero. | Unit test with a recorded HD voice response. | Planned |
| Every action fires exactly once, in order, with drift under 100 ms. | Preflight on a sample edition. | Planned |
| No idle period exceeds 5 s unless `describesHeldScreen` is set. | Timing layout test with a cue that idles for 5.1 s. | Planned |
| An action anchored at or after narration end fails the timing layout. | Timing layout test with an anchor fraction of 1.0. | Planned |
| Runtime at or under the cap passes; one frame over fails. | Preflight test at cap and at cap plus 20 ms. | Planned |
| A second capture request never runs while another capture holds the slot. | Integration test that starts two captures on one machine. | Planned |
| The total-time meter matches the preflight runtime within one frame (20 ms at 50 fps). | UI test against a preflight report. | Planned |

## Rollout and compatibility

M1 accepts only integer `schemaVersion` value `1` for the project document
and each nested edition record. The app rejects other versions without
changing the source. Existing projects and saved fixtures must remain
unchanged when an unsupported version is opened. Migration and support for
future schema versions are outside M1 scope. A later schema change needs a
separate proposal. M1 creates no playback output, published site, or film.

The approved recent-project catalog uses an absent list as no recent entries;
it does not scan for older projects or import OS history. Existing projects
enter the list through normal successful create or open. The project schema
and M1b metadata remain unchanged. This bounded local Electron change does
not require a new ADR. The separately proposed Projects tree, row actions,
rename, and project settings are not approved by that addition. The proposed
physical project/edition layout changes the accepted M1 storage contract and
requires a reviewed amendment to
[ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md) before
implementation or migration.

The Resources/project extension also remains Proposed. Upgrade the schema,
main/preload boundary, renderer, and request adapters together before writing
document records or `defaultEditionId`. Read legacy projects without modifying
them; no source migration is implied by listing, opening, or selecting settings.
For valid missing settings, the automatic-enrichment default is ON; preserve
an explicit OFF through reopen and settings migration. Disclose the effective
policy before the first addition in an upgraded project. Existing resources
are not sent retrospectively. The author chose `.docx` only for Word, with
native selected-model interpretation of the original file and no local
DOCX parsing/extraction/conversion or parser dependencies, and selected-model
video interpretation through a verified representation. These choices do not
prove SDK transport, model support, or comprehension. Unsupported or unverified
representations block the relevant content-aware Send while retaining imports.
The author also chose dedicated app-owned project folders for folder Delete;
the ownership registry, explicit legacy migration, and recovery still require
review and implementation. This change authorizes no live send, deletion,
deployment, dependency installation, or M2 implementation.

## Open questions and decisions

The Resources/project additions remain Proposed, as recorded in
[ADR 0011](../architecture/decisions/0011-bounded-resource-context-and-enrichment.md).
The author choices recorded for this proposal are URL references without
downloads, no manual link type, paste/drop/files, editable LLM titles and
descriptions, automatic enrichment **ON by default** with a per-project OFF
setting, Projects navigation/settings, nested editions, a selectable default
edition, and confirmed Recycle Bin deletion distinct from Remove from list.
The author further chose dedicated app-owned folders as the only folder-Delete
target, `.docx` as the only supported Word format with native selected-model
interpretation of original bytes rather than local parsing/extraction or
parser dependencies, and video interpretation by the selected underlying
model when its SDK/model representation is verified. These product choices
do not approve the proposed architecture or prove capability. They are not
permission to send content or delete real files during design work. The
roadmap assigns adding accepted reference Packs
to M2. Its [completion plan](./milestone-roadmap.md#m1m1b-completion-plan)
keeps current closeout work separate from the proposed storage migration.

Remaining implementation evidence and contract review:

1. **D1 and D6 technical proposals — Lead:** Review the exact multi-edition
   request/result and whole-batch Apply/Undo contract in ADR 0008, and the
   schema-version, journal, restart-recovery, and migration contract in ADR
   0009. Both are Proposed and block C3/C6 until accepted.
2. **D2 ownership implementation — Lead/Pipeline:** Review and implement the
   ownership registry, dedicated-folder creation, explicit copy migration
   for legacy/shared projects, identity rechecks, and recoverable Recycle Bin
   behavior. Until then, folder Delete remains disabled for unproved targets.
3. **D3 video evidence — Integrations:** Verify an exact original MP4/WebM
   representation supported by the installed SDK and the selected model.
   Do not substitute still frames, switch models, fetch a URL, or claim model
   comprehension from transport evidence alone. If support is absent, show an
   error and keep the import.
4. **D4 native document representation — Integrations:** Independently verify
   SDK 1.0.28 native `.docx` transport and selected-model support with documented
   limits. Use synthetic exact-attachment tests for original bytes/disclosure;
   track support and comprehension evidence separately. Until support is
   verified, block the relevant content-aware Send and keep the import.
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

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md),
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md),
[ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md),
[ADR 0010](../architecture/decisions/0010-m1-electron-and-copilot-sdk.md),
[ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md),
[ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md),
and [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
