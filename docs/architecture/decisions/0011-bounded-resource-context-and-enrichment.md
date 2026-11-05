# ADR 0011: Supply bounded resource representations with purpose-specific send rules

**Status:** Proposed. The author requested resource runtime supply and
automatic title/description enrichment ON by default, with a per-project OFF
setting. This record proposes the detailed context and trust boundary; it
does not claim implementation, tested format comprehension, or permission to
send real content during design work.

The author has since made bounded product choices: support `.docx` only for
Word and show a clear error for `.doc`; let the selected model interpret the
original `.docx` natively, with no local parsing, text extraction/conversion,
or parser dependencies; let the selected underlying model interpret video
only through a verified SDK/model representation; and
do not use still-frame substitution, model fallback, or URL fetching for that
video path. These choices do not approve this Proposed architecture or prove
that a model or SDK supports the required representation.

## Context

Resources must accept pasted/dropped images, videos, `.docx` files, and
HTTP(S) references. The author also wants editable LLM-generated titles and
descriptions when adding content. URLs remain references without downloads,
and link creation must not require a type/category choice.

The current library is `DemoProject.references`, with edition ID links.
Existing local media is copied into the project. M1 generation sends only
the project description; M1b consented chat sends exactly `{message, story}`.
Neither current request path supplies resource content.

The installed official `@github/copilot-sdk` 1.0.28 documents image attachments
as file paths or base64 blobs. Its `MessageOptions` supports attachments, and
`ModelInfo.capabilities` reports vision support and image limits. The SDK
forwards attachments to its runtime; the types and examples do not establish
native Word/video interpretation. The app currently accepts a string prompt
only and exposes model IDs/names without retaining those capability limits.
Sending a file path is not evidence that the model read its contents.

The accepted no-discovery/no-tools context boundary must remain intact.
Automatic enrichment also needs a narrower authority than story generation:
it can fill resource metadata, not request arbitrary reads or change a story.

## Options considered

1. **Keep storage-only references.** This preserves current isolation but
   does not meet the requested runtime supply or content-aware metadata.
2. **Attach arbitrary source paths and enable model file-reading tools.**
   This is superficially small, but may expose unselected files and paths.
   It neither proves binary format comprehension nor preserves the current
   no-tools context boundary. It is not the proposed approach.
3. **Prepare bounded, format-aware resource payloads in the main process.**
   Use exact decoded text, validated image blobs, and unfetched URL strings.
   Support only `.docx` among Word files and reject `.doc`. Supply original
   `.docx` bytes as a native file attachment for selected-model interpretation
   only through a verified SDK/model contract. Verify both the native `.docx`
   and selected-model video representations before enabling their content
   routes; do not parse or extract DOCX locally.
   Apply different send rules for metadata enrichment and story requests.
   This requires narrow adapters and capability checks but keeps the actual
   data supplied visible and limits model authority.
4. **Extract DOCX text locally with ZIP/XML parsers.** This would add parser
   dependencies, container-processing safeguards, and a converted-text
   representation instead of the original file. The author explicitly
   rejected local parsing; this is not the chosen approach.

## Decision

Propose option 3. Keep the existing reference library, main-process file
ownership, validated save path, stored-user Copilot sign-in, selected model,
and fresh isolated sessions. Do not enable tools, discovery, directory
attachments, whole-project context, URL downloads, or another provider.

The [Resources specification](../../specs/demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed)
owns the exact format routes, supported inputs, prompt/attachment inspection,
batch behavior, errors, and stale-result checks. Text content enters the
reviewable prompt; images use explicit blob attachments. `.docx` content
uses the original file for native interpretation by the selected model;
`.doc` receives a clear unsupported-format error. Preserve the exact original
bytes in the retained project copy and prepared attachment. Keep the document
inert: no local ZIP/XML parsing, container inspection, text extraction,
local text conversion, Office automation, or parser dependencies. Disclose the
original attachment with its MIME type, byte count, digest, and availability
status. A filename, path, or accepted attachment alone must not be presented
as document comprehension.

Enable the content route only when the installed SDK transport and currently
selected model have a verified native DOCX-input contract and compatible
documented limits. Integrations is independently checking SDK 1.0.28 native
attachment support; transport and selected-model support remain unverified.
Synthetic exact-attachment tests establish submission only. Record SDK/model
support evidence and any comprehension evidence separately. Unsupported or
unverified representation blocks the relevant content-aware Send with a clear
error and preserves the imported copy. Do not switch models, fetch a URL, or
substitute locally converted text.

For video, use the original validated MP4/WebM bytes only if both the
installed SDK transport and the currently selected model have a verified
video-input contract and compatible limits. Verify the exact submitted
representation with a synthetic fixture. This establishes transport, not
model comprehension. Do not select or substitute still frames or a
transcript, switch models, fetch a URL, or send only a path, title, or poster
as video content. If no verified route exists, block the selected
video-context request with a clear error and preserve the imported reference.
Local video preview remains separate from model input.

Automatic enrichment is **ON by default**, as directed by the author. Show
the selected model and outbound-content disclosure on Resources before adding
content. Do not insert an extra opt-in/per-import confirmation. A project
setting can disable future automatic enrichment; a missing valid setting
defaults ON, while an explicit saved OFF survives reopen and migration.
Unreadable or invalid settings suspend automatic sends rather than reverting
to ON. Use separate main-owned, app-local per-project settings, following the
existing main-owned metadata pattern and the catalog's canonical project-file
path identity. This permits inactive-project settings without reading its
YAML. Do not bind OFF to YAML revision, recent-list membership, or recoverable
chat history.

This automatic policy permits only the disclosed title/description request
for newly added resources. Keep exact request inputs inspectable. Restrict
model output to the bound resources' editable metadata and reject results
after relevant edits, cancellation, project switch, deletion, or policy OFF.
Import success survives model failure. Never auto-send existing resources on
open, startup, or policy activation.

Resource-aware story drafting/editing uses the proposed CHAT-40 one-step Send,
optional complete Request details, and explicit editor-local candidate Apply.
This replaces the baseline's mandatory preview-confirm send step for that
path; it does not remove exact-payload binding or single-use authorization.
Automatic enrichment does not approve that story request or its resulting
change. M1 Generate draft stays
description-only; no-resource M1b prompts stay exactly `{message, story}`.
This proposes a limited extension to `CHAT-35` for selected representations,
not a blanket replacement of its consent rules or ADR 0010.

The [M1/M1b completion plan](../../specs/milestone-roadmap.md#m1m1b-completion-plan)
assigns current Resources work to C5, policy/settings to C4, and physical
storage to C6. D2–D4 and D6 name the affected ownership, representation,
format, and recovery work. These current requests are not deferred to M2;
their detailed architecture remains Proposed until resolved. This ADR does
not authorize live model calls or downloads during planning.

## Consequences

- Paste/drop/picker inputs can share one library and file-validation boundary.
  Link-type UI can disappear while saved `figma` records remain compatible.
- The author can inspect what the runtime receives, turn automatic metadata
  sending OFF, and keep imported resources after enrichment failure.
- Default ON sends new content without a per-import approval; the disclosure,
  model selection, durable OFF state, and strict metadata-only scope are
  therefore required, not optional polish.
- Native original-file `.docx` supply and the verified selected-model video
  route remain Planned. The author choices settle scope, not implementation
  or capability; storing those files alone does not complete them. DOCX
  parser dependencies and local extraction are not implementation work for
  this contract.
- SDK types and fake transport tests cannot prove model comprehension.
  Synthetic live verification needs separate authorization. No live send,
  dependency change, or source implementation accompanies this proposal.
- Folder deletion remains limited to dedicated app-owned project folders.
  The D2 ownership registry and explicit copy migration for shared/legacy
  projects are specified in the pipeline but are not implemented. This ADR
  does not establish ownership or authorize deleting a project.

## Related decisions

- [ADR 0009: Local YAML project storage](./0009-m1-project-file-layout.md).
  Retain fresh resource copies, safe paths, and validated save ordering.
- [ADR 0010: Electron and the official Copilot SDK](./0010-m1-electron-and-copilot-sdk.md).
  Retain the accepted ordinary M1 request and runtime-isolation controls.
- [ADR 0008: Chat with A2UI surfaces and canvases](./0008-chat-with-a2ui-surfaces-and-canvases.md)
  and the [consented M1b request](../../specs/chat-and-agent-ui.md#consented-outbound-request).
  Extend only the explicitly selected resource-bearing story path.
- [Architecture overview](../overview.md#9-architecture-decisions).
