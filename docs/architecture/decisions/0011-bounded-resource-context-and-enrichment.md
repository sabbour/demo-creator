# ADR 0011: Supply bounded resource representations with purpose-specific send rules

**Status:** Accepted for the bounded resource architecture, including
PIPE-RESOURCE-12, on 2026-11-05.

The author-directed two-stage link flow, image annotations, and authenticated
reference capture are proposed amendments. They do not change the accepted
video decision. The authenticated browser choice remains gated by the
`spikes\webview2-host` spike in ADR 0014.

The author has chosen `.docx` as the only supported Word format, with native
selected-model interpretation of the original file and no local parsing,
text extraction/conversion, or parser dependencies. On 2026-11-05, the author
asked for a plan-first, high-fidelity video extractor and allowed Azure Speech
as a possible online service for audio extracted locally. On 2026-11-05 at
11:02 Pacific Time, the author approved the high-fidelity video architecture
in this ADR. Acceptance records the design decision; it does not approve an
Azure integration, service calls, or implementation with author media.

## Context

Resources must accept pasted/dropped images, videos, `.docx` files, and
HTTP(S) references. The author also wants editable LLM-generated titles and
descriptions when adding content. Link creation must not require a
type/category choice. The author later approved a two-stage URL flow:
anonymous metadata at add time, then browser-based page reading at request
time after author review.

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
   Use exact decoded text, validated image blobs, and validated public link
   metadata. Read page content only through a separate request-time capture
   after author review.
   Support only `.docx` among Word files and reject `.doc`. Supply original
   `.docx` bytes as a native file attachment for selected-model interpretation
   only through a verified SDK/model contract. Prepare selected videos locally
   as timestamped, source-linked evidence; send only selected frame images to
   the chosen image model and, with separate consent, extracted audio to Azure
   Speech. Do not send native video or unrelated project content. Do not parse
   or extract DOCX locally.
   Apply different send rules for metadata enrichment and story requests.
   This requires narrow adapters and capability checks but keeps the actual
   data supplied visible and limits model authority.
4. **Use fixed sparse frames and Windows offline speech recognition.**
   This is a smaller local-only path, but uniform samples can miss brief UI
   changes, and offline recognizer availability, languages, packaging, and
   accuracy need validation. The paused implementation uses six samples and
   an en-US-only recognizer seam; those values are not accepted product limits.
5. **Use adaptive, evidence-linked extraction with Azure Speech for audio.**
   Combine local scene/state-change selection and OCR with an explicit Azure
   fast-transcription request for locally extracted audio. This adds service
   configuration, consent, cost, and data-handling requirements, but returns
   timestamped speech evidence without sending the video. This is the
   recommended plan, not an approved or implemented capability.
6. **Send the whole video to a cloud video model or use a public media URL.**
   This expands the data sent, depends on a verified video-capable model, and
   does not fit the existing bounded attachment boundary. It is not
   recommended.
7. **Extract DOCX text locally with ZIP/XML parsers.** This would add parser
   dependencies, container-processing safeguards, and a converted-text
   representation instead of the original file. The author explicitly
   rejected local parsing; this is not the chosen approach.

## Decision

Keep option 3 for general resource handling and use option 5 for video
analysis. The video architecture is Accepted; its implementation and
acceptance evidence remain open. Keep the existing reference
library, main-process file ownership, validated save path, stored-user Copilot
sign-in, selected model, and fresh isolated sessions. Do not enable tools,
discovery, directory attachments, whole-project context, URL body downloads
at add time, or a general provider framework.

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

The [Resources specification](../../specs/demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed)
owns the accepted evidence stages, data shape, limits, and acceptance plan.
In brief, run author-configured FFprobe/FFmpeg locally, bind tool execution to
saved versions and SHA-256 hashes, and bind every result to the retained
source hash. After an explicit author action, detect PATH or WinGet candidates,
or let the author browse to their paths in Settings. Detection does not execute
or select tools. Require explicit **Use detected** or Browse, then verify the
selected pair before saving it in app-owned `userData`. Do not bundle the
reported decoder pair or download/install binaries automatically. Changed
binary bytes fail closed. Show official Windows links and `winget` instructions
for author-led setup. Extraction never executes a tool through implicit
`PATH` lookup.
Select frames adaptively around visible screen-state changes. Combine local
OCR with a selected image-capable model.
Keep regular coverage anchors, preserve source timestamps, and choose
before/change/after evidence for important visible transitions. Keep full
frames and source-linked crops; do not make a dense contact sheet the sole
record. The model may describe visible evidence, but every claim must be
labelled as observed or inferred and point to its source frame or OCR record.
Cursor movement is not proof of a click. Screenshots do not reveal hidden
application state or editable source assets.

The recommended audio route is to decode the selected audio locally, classify
absent/silent/unclear/audio-bearing cases, then send only the extracted audio
to a configured Azure Speech fast-transcription endpoint after explicit
consent. Do not send the video, use a public URL, create Blob storage, or add
a general provider framework. The Microsoft fast-transcription API documents
word and segment timestamps, language selection, diarization, stereo
channels, and phrase lists for Azure Transcribe. Its service-level file limit
is less than five hours and 500 MB; the app needs a lower measured cap.
Fast transcription is synchronous and faster than real time. Batch
transcription is asynchronous and can take up to 24 hours, so it is not the
recommended interactive path. See
[Azure fast transcription](https://learn.microsoft.com/azure/ai-services/speech-service/fast-transcription-create)
and [batch transcription](https://learn.microsoft.com/azure/ai-services/speech-service/batch-transcription).
These documents describe service features, not the user's resource readiness.

The author reports Azure Speech access, but Demo Creator has no STT
integration. Integrations reports the local backend Phase A–B handoff and
decoder Settings slice complete; quality acceptance remains open. The author's
screen recording is approved for local tests only; it must not be sent to a
model or cloud service without separate authorization. Live Azure Speech
calls, model calls with author media, and Azure resource changes need separate
authorization. The app's configured resource, region, endpoint, identity
permissions, quota, price, and data-handling path must be verified before
enabling the route. No service call, Azure resource change, or personal-media
upload is authorized by this plan. The author's permission to consider Azure
Speech does not mean that audio may be sent without a clear, per-analysis
disclosure and consent.

Integrations chose author-provided decoder tools instead of an application
bundle. The reported FFmpeg 9.0.2 pair is GPLv3 and 455,444,480 bytes. Settings
verifies that selected adjacent binaries have the same build and that their
SHA-256 hashes stay unchanged before and after the bounded check, then records
their versions and hashes in `userData`. Runtime extraction uses only this
verified pair and rejects changed bytes. The app does not execute tools through
implicit `PATH` lookup or download/install them. `THIRD_PARTY_NOTICES.md` is
included in distribution. This choice avoids bundling the reported pair; it
does not replace review of the exact build's license and source-compliance
duties.

Integrations reports a fixed decoder manifest with hash verification, adaptive
and uniform frame evidence, Windows local OCR, and conservative full-channel
audio classification. It also reports the separate Settings tool-provider
slice complete: a main-owned `userData` store, trusted IPC/preload, Settings UI,
explicit candidate detection and author selection, bounded verification, and
Ready/Failed/Not set up/Downloading states. The reported 86/86 affected tests,
typecheck/build, isolated Electron smoke, and installed-pair verification
passed. Evidence is in
`test-results\video-tools-settings-smoke-1793911254222\` and
`test-results\external-video-tools-real-verification\verification.json`.
The reported distribution has no decoder executables. No real download, app
restart, release-package rebuild, or cloud/model call occurred. The unfinished
direct video model transport was removed. Local extraction is separate from
automatic enrichment, and story Send stays hard-blocked for video evidence.

Keep local offline recognition as a measured alternative, not the default and
not a setup prerequisite. The current paused implementation seam is en-US
only, and its synthetic accuracy and packaged runtime are not validated.
Microphone dictation remains a separate proposal: cloud versus offline
recognition is not decided, and no mic path is enabled. Reuse of a verified
recognizer is a future option, not a provider abstraction or current
requirement. See [ADR 0012](./0012-local-composer-dictation.md).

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
format, and recovery work. These current requests are not deferred to M2.
The high-fidelity video architecture was approved on 2026-11-05 at 11:02
Pacific Time. This ADR does not authorize live model calls, downloads, runtime
installation, or Windows setting changes.

### Proposed two-stage reference amendment

The author proposes a lightweight anonymous metadata fetch when a URL is
added. It returns only kind, title, site, thumbnail, and oEmbed fields. It
does not use browser cookies, fetch the page body, or save metadata from a
sign-in page. At request time, a selected reference can be read through the
authenticated browser path in ADR 0014. That capture occurs before the model
call; the author reviews the redacted evidence and confirms **Send with
reviewed page**. A model suggestion to read a reference does not start a
capture by itself.

For annotated images, keep original bytes unchanged and store marks in a
source-bound sidecar. When marks exist, send only the current, reviewed,
flattened image. When no marks exist, retain the existing selected-image
route. The
[Resources specification](../../specs/demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed)
defines the exact metadata-fetch bounds, sign-in detection, mark schema,
cache, review, cancellation, and model payload. These changes remain
**Proposed**. The prior unfetched-URL rule is replaced only if this amendment
is approved; no implementation or acceptance claim follows from this ADR.

### Proposed Copilot-reported image capability amendment

On 2026-11-06, the author selected: "Use only Copilot-reported limits; let
Copilot reject larger requests". The implementation amendment is
**Proposed** and its acceptance is **Planned**. It does not change the accepted
video decision or the separate native DOCX contract.

Replace the image model-ID allowlist with the explicitly selected, currently
available model's account-bound SDK metadata. Require
`ModelInfo.capabilities.supports.vision === true`. False or unknown vision
support blocks image Send. Missing optional image limits mean **Not
reported**, not unsupported; malformed vision or image-limit metadata fails
closed. Apply validated reported constraints without app-specific outbound
image-count or byte ceilings. A prior comprehension check for one model does
not establish another model's eligibility or limits.

SDK 1.0.28 `dist\types.d.ts` gives `max_prompt_image_size` no unit. Retain the
valid raw value as evidence, not an invented byte ceiling. Only pinned SDK
source can establish an enforceable unit and scope; direct provider API
limits do not establish Copilot transport limits.

Keep existing trust, local validation, reviewed bytes, MIME, provenance,
consent, and IPC and memory-safety checks. Recheck eligibility and bound bytes
before dispatch. Copilot enforces unreported request limits; a rejection
preserves author work without an automatic model switch or retry.

The image row and amendment in
[PIPE-RESOURCE-10](../../specs/demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed)
own the exact metadata validation, unknown-unit presentation, failure
behavior, and Planned offline acceptance cases. `PIPE-RESOURCE-6` preserves
local validation without artificial model ceilings. This amendment records no
successful Sonnet image request or new permission for live verification.

## Consequences

- Paste/drop/picker inputs can share one library and file-validation boundary.
  Link-type UI can disappear while saved `figma` records remain compatible.
- The author can inspect what the runtime receives, turn automatic metadata
  sending OFF, and keep imported resources after enrichment failure.
- Default ON sends new content without a per-import approval; the disclosure,
  model selection, durable OFF state, and strict metadata-only scope are
  therefore required, not optional polish.
- Native original-file `.docx` supply remains Planned. The accepted video
  architecture is not integrated or verified in a Windows package. Azure Speech
  access does not prove a configured service or app integration. DOCX parser
  dependencies and local extraction are not implementation work for this
  contract.
- Azure fast transcription is the recommended video-audio option, not a
  configured connection. A local offline recognizer is an alternative to
  benchmark. Microphone dictation remains a separate proposal; cloud versus
  offline use, any shared recognizer, and installed-language support remain
  open.
- SDK types and fake transport tests cannot prove model comprehension.
  Synthetic live verification needs separate authorization. Integrations
  paused an unfinished backend attempt; its asynchronous speech path and
  packaged behavior are not validated and must be reconciled to this proposal
  before work resumes. No live send or Azure resource change is authorized.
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
- [ADR 0014: Authenticated reference capture](./0014-authenticated-reference-capture.md).
  The selected WebView2 host remains Proposed until its spike passes.
- [Architecture overview](../overview.md#9-architecture-decisions).
