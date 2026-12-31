# Specification: Render films and deliver demo outputs safely

**Status:** Proposed.

This specification is for contributors who build Demo Creator's render,
publish, and delivery steps. It covers the hosted site, the safe deploy
sequence, local MP4 export, draft and final films, delivery to OneDrive or
SharePoint, edition separation, and presenter assets.

## Problem and goals

A demo's outputs reach people who rely on them: a presenter on stage, a
reviewer watching a draft, or a customer team opening a link. A deploy that
overwrites another edition, a film that replaces a delivered one, or an upload
that silently fails can break a presentation. Earlier hand-built work also
showed that a delivery sign-in can expire in the middle of an upload.

Goals:

1. Every output is traceable to the source that produced it.
2. A deploy keeps editions separate and reports unexpected live changes.
3. Delivered files are never overwritten, and every upload is verified.
4. Editions stay separate from source to delivery.

## Non-goals

- The first version doesn't support hosts other than Azure Static Web Apps,
  although the design keeps the host behind one interface.
- Delivery doesn't change sharing permissions beyond creating a sharing link
  when the author asks for one.
- The app doesn't delete delivered files.

## Intended behavior and requirements

Requirement IDs use the prefix `DEL`.

### Hosted site

- **DEL-1:** The app builds a static site for each edition and hosts the
  editions of a project on one Azure Static Web Apps resource, each at its own
  sub-path, for example `/` for the technical edition and `/executive/` for the
  executive edition. The [setup and connections wizard](./setup-and-connections-wizard.md)
  creates or selects the resource. The site uses Azure Static Web Apps'
  built-in authentication with Microsoft sign-in. By default, any signed-in
  Microsoft account user can view it. No separate allowlist is required unless
  the team later chooses to restrict access.
- **DEL-2:** Each site build contains a manifest at a fixed path that lists
  every file with its SHA256 hash, the edition, the source hash, and the build
  time, and the Git commit.

### Safe deploy

**DEL-3:** A deploy runs these steps in order and stops at the first blocking
failure:

1. Check that the Azure connection is ready. See
   [Setup and connections wizard](./setup-and-connections-wizard.md).
2. Build the requested edition and compose the site from committed Git
   source. The committed demo content is the source of truth. Carry every
   other edition's files over byte-identical from the build for the same Git
   commit.
3. Compare the live site with the expected manifest for the Git commit in the
   currently published version record. Report any missing or changed files
   to the author. This drift check is informational and doesn't block the
   deploy.
4. Deploy to the resource's default production environment only. The app
   never creates or deploys to a preview environment.
5. Verify the live site:
   - every route returns HTTP 200;
   - every audio file and asset hash matches the manifest;
   - a headless browser plays each edition end to end in narrated mode, and
     every action fires; and
   - stage mode checks pass, as defined in
     [Playback and stage mode](./playback-and-stage-mode.md#acceptance-and-validation).
6. Record the published version with its manifest and Git commit.

- **DEL-4:** If live verification fails, the app shows the failures and
  offers to rebuild and redeploy from a known-good Git commit. The author must
  approve the redeploy.
- **DEL-5:** The publish screen lists every published version per edition and
  can rebuild and redeploy a recorded version from a Git commit the author
  identifies as known-good, through the same deploy sequence.

### Local MP4 export

An author can save a review copy of a Prototype-backed Edition without
hosting a site. This export produces one local MP4. The production film,
sidecar and delivery requirements below apply to separate jobs. See
[ADR 0051](../architecture/decisions/0051-render-the-pinned-stage-with-timed-speech.md).

**DEL-27 — Start from the reviewed demo.** Put **Export video** beside
the rehearsal controls. Require a saved, reviewed Story and its applied
Prototype. Explain what to save, review or repair if export is unavailable.
Offer **Silent** by default and **Story narration** with the tested voice,
region and a link to [Settings > Narration](./setup-and-connections-wizard.md#narration-in-settings).
Keep silent export available without Speech. Use a native save dialog for
a new `.mp4` outside the project. Cancelling it starts no service request.

The Electron main process (Main) accepts the Edition ID, expected project
version, mode and optional caption choice from the trusted author window.
It checks the active project and version, reloads
the reviewed Story and verifies `prototypeVersionRef`, the applied preview
and manifest hashes. Block export during edits, review saves or another
capture. Reject stale inputs. Run local tool checks and disposable Stage
preflight before any narration request. Capture a fresh Stage at 1280 × 720
and 30 frames per second. Capture just its content, including pointer motion
and typing. Keep the editor, playback controls, status and other windows
out of every frame.

**DEL-28 — Add narration deliberately.** Before **Generate narration**,
show which Story text goes to Azure Speech, the resource and voice, and
that Azure can charge for synthesis. Bind approval to the job, project
version and Speech revision. Send only the cue narration and voice
selection, never action inputs, screenshots or project files. Reject blank
narration with the cue number. Use [timed Prototype playback](./playback-and-stage-mode.md#timed-prototype-playback)
to review the word choices before encoding. Keep the clips with this job
for timing corrections. A failed request stops narrated export. Silent
export is a separate choice.

**DEL-29 — Encode and save.** Use `VideoToolsStore.requireReady()` in Main.
Check the selected pair's guard before each launch and close it on every
exit. Check H.264 encoding and, for narration, AAC audio support. Link
missing, changed or incompatible tools to **Settings > Video tools**.
Launch the verified executables directly with fixed argument lists. Stream
frames to FFmpeg with bounded buffering. For each cue, start its audio
at the same frame as its Stage timeline. Count 800 samples per frame
at 24 kHz and pad to whole frames. Use the cumulative frame count for
the next cue. Write a temporary MP4 beside the destination. Use FFprobe
and decoding to verify dimensions, frame count, cadence, duration and
the requested tracks before committing the file. Silent means no audio
track. Keep the encoded narration aligned within one frame.

Show progress by phase and cue with an accessible status message and
**Cancel**. Recheck ownership, source version and selected inputs before
each external request and final save. On cancellation, a stale job,
window close or failure, stop outstanding work, close the Stage, release
the tools and remove temporary files. Report the failed step, cue and
action when known, with a recovery action. Publish the checked file
locally without overwriting an existing file, even if one appeared during
export. Show the saved path after success. Leave project files untouched.

**DEL-30 — Include reviewed captions.** Offer **Include captions** for both
**Silent** and **Story narration**. Start each export with the box
unchecked. The choice belongs to that job. When the author leaves it
unchecked or an older request omits it, keep the existing export behavior
and write no caption track.

When the author selects **Include captions**, Main reads each cue's
narration from the saved, reviewed Story. Before capture or any Speech
request, check that FFmpeg supports MP4 timed text (`mov_text`) and
frame timing (`setts`). Reject blank text, null characters, invalid Unicode or text over
65,520 UTF-8 bytes per cue. Show the cue number, starting at 1, and
explain how to correct the text. **Silent** works offline without Azure Speech
and produces no audio track.

Embed one selectable plain-text track in the MP4. Give each cue one
caption in Story order. Preserve the narration exactly, including line
breaks and literal markup characters. Viewers can turn captions on or off.
Keep the Stage images and saved Story unchanged.

In both modes, leave the opening 30 frames uncaptioned. Start each
caption on the frame recorded for that cue in this export. The exclusive
end is the next cue's recorded start frame, or one frame past the last
captured frame for the final cue. Preserve the audio alignment in DEL-29.

Before saving, decode the caption track from the temporary MP4. Compare
the track count, cue count, order, exact text and both frame boundaries
with the reviewed Story and capture record. If caption encoding or
decoding fails, timing data is missing or invalid, or any comparison
fails, stop the export without saving. Apply DEL-29's cancellation,
cleanup and no-overwrite rules to every caption step and temporary file.

### Films

- **DEL-6:** A quick draft records record-mode playback in real time and
  assembles the film with FFmpeg. The draft is for review only. Its review
  metadata records every gate result, including failures.
- **DEL-7:** A final render captures one frame per virtual-clock step at
  the selected supported final profile, then encodes with FFmpeg. The
  existing default remains 2560 × 1440 at 50 fps. Every blocking gate in
  [Quality gates](./quality-gates.md) must pass before the render and on the
  encoded output.
- **DEL-8:** Film names use this pattern:
  `demo-<edition>-<draft|final>-<YYYYMMDD-HHmm>-<source-hash>.mp4`, where the
  timestamp is the local time of the render, so names sort by time. Example:
  `demo-executive-draft-20261030-1443-<source-hash>.mp4`.
- **DEL-9:** Each film embeds one chapter per cue, titled with the cue's chapter
  title.
- **DEL-10:** Each film can embed an English caption track. Captions come from
  the TTS word-boundary timings.
- **DEL-11:** Each film has sidecar files with the same base name:
  - `.en.vtt` captions;
  - `.chapters.txt` chapter list with start times; and
  - `.review-metadata.json` with the source hash, pack versions, run settings,
    gate results, open decisions, and citations.
- **DEL-12:** Each film has a contact sheet built from key frames decoded from
  the encoded film, not from the source frames.

### Render profiles (Proposed)

Draft rehearsal and a specification-verified final are separate outputs.
The author selects a saved profile before rendering; changing its values
creates a new revision and invalidates profile-sensitive results.

- **DEL-22 — Explicit profiles:** A versioned profile records output purpose
  (`draft` or `final`), pixel width/height, aspect ratio, rational frame rate,
  constant-frame-rate (CFR) requirement, logical CSS viewport, UI scale, DPR,
  runtime/clock step, codec/pixel format and encoder settings, audio/caption
  policy, and applicable quality limits. Record the resolved profile/hash in
  the production lock and review metadata. Reject conflicting dimensions/
  aspect, unsupported rates/clock steps, unavailable assets/encoders, and
  undeclared Pack layout support. Never silently substitute a profile.

  | Profile | Resolution and aspect | Rate and clock | Role |
  | --- | --- | --- | --- |
  | Existing final default | 2560 × 1440, 16:9 | 50 fps CFR, 20 ms virtual steps | Retain DEL-7 and PIPE-DM-6 defaults. |
  | Requested 4K example | 3840 × 2160, 16:9 | 50 fps CFR, 20 ms virtual steps | Explicit selectable final-profile proposal; not an approved global default or implemented app capability. |
  | Draft/rehearsal | Explicit lower-cost resolution/rate/layout chosen in its profile | Real-time capture or declared draft frame sequence | Review only; record requested and observed cadence/timing, including failures. |

- **DEL-23 — Native fidelity:** Render at the profile's native dimensions
  from the shared compiled runtime and exact Pack/fixture/assets, not by
  resizing an older recording. Validate typography, icons, layout, clipping,
  zoom and cursor at that logical viewport and UI scale. UI scale, CSS
  viewport, DPR and encoded resolution are separate recorded values; a
  resolution label alone cannot prove UI fidelity. The existing app default
  remains 2048 × 1152 CSS pixels at 125% for 2560 × 1440 output.
- **DEL-24 — Frame and audio timing:** For a final profile at rate F, render
  N = ceiling(T × F) frames for preflight duration T, at timestamps i/F for
  integer i from 0 through N−1. The video duration is N/F, with less than one
  frame of explicit end padding when T is not frame-aligned. At 50 fps, one
  frame is 20 ms; a 30.000 s sample has exactly 1500 frames. Capture waits for
  each frame's runtime/layout/animation state before encoding. Final output
  must be CFR, with monotonic presentation timestamps and no missing,
  reordered or duplicated capture index. A static scene may legitimately
  produce identical images. Record cue/action/frame and audio mapping;
  preserve original WAV/word boundaries, align muxed audio/captions/chapters,
  and inspect decoded output timing rather than trusting requested fps.
- **DEL-25 — Draft versus final:** A draft may explicitly trade cost or time
  for resolution/cadence, but retains traceability and every gate result.
  Draft status never bypasses safe input, integrity or ownership checks.
  It cannot be labelled final, specification-verified or publish-ready
  because FFmpeg emits the requested size/rate. A final requires current
  passing preflight, native-frame fidelity and encoded-output checks under
  [GATE-P-8](./quality-gates.md#pipeline-gates), plus every other blocking
  gate. Failed or missing measures block final output. Keep failed output
  diagnostic-only; do not replace a delivered film.
- **DEL-26 — Draft feedback mapping:** The author selected both interactive
  demos and video drafts for the first Preview. A rendered draft exposes its
  artifact hash, profile, source lock, review-only state and timing manifest to
  [Demo Preview feedback](./demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed).
  Bind a selected video image to its actual decoded presentation timestamp
  (PTS) and image hash, not an assumed `time × requested fps` frame. Use
  cue/action mappings only when the manifest establishes them; otherwise
  report the cue/action as Unknown. Requested 50 fps does not imply observed
  50 fps or accurate action timing. Pausing/annotating a draft makes no
  source change or Send.

#### Source rendering evidence and limits

The verified
[source checkout](./demo-authoring-pipeline.md#verified-reuse-map-and-remaining-manual-work)
has two capture paths. `scripts\capture-demo.mjs:21–44` requests 50 fps,
accepts `--capture-size 1920x1080|2560x1440`, but limits 1920x1080 to a
125% diagnostic preflight; it is not a supported full-film profile.
`--best-effort` is real-time native-tab capture only, not a deterministic
sequence. `--frame-sample`, `--frame-cue`, `--frame-seconds`,
`--frame-sequence-full`, `--resume` and `--recapture-from` are script
entrypoints (`:221–226,513–635,1193–1225`), not Demo Creator operations.
The full sequence and assembler require 2560 × 1440 at 50 fps
(`capture-demo.mjs:513–516`, `assemble-demo.mjs:21–80`). The secondary older
source assembled 1440p60 instead; neither value becomes a new app default.

The source owner reports a separate bounded 4K example using a 1536 × 864
CSS viewport at DPR 2.5, described there as UI scale 125%, with 1500 frames
for 30.000 s. That reported example omitted audio, cursor, captions and chrome;
it does not establish narrated-film synchronization. Its local modifications
and private video were not inspected or run here. The currently verified
script rejects 3840x2160; its committed
profile contract does not establish supported 4K output. The source's
viewport/scale convention also differs from PIPE-DM-6's default. Resolve
that layout choice explicitly for the new profile instead of equating UI
scale with DPR. The source owner reports real-time samples with low observed
cadence and seconds of action drift; those are review-only observations, not
final acceptance evidence.

### Delivery to OneDrive or SharePoint

- **DEL-13:** The app uploads films, sidecars, contact sheets, and presenter
  assets to the destination folder chosen in the
  [setup and connections wizard](./setup-and-connections-wizard.md).
- **DEL-14:** Uploads create new files only. If a file with the same name
  exists, the upload fails for that file. The app never overwrites a file.
- **DEL-15:** Before upload, the app computes a SHA256 hash for each file.
  After upload, it compares the hash that the service reports for the file
  with the same hash type computed locally. OneDrive for work or school and
  SharePoint report a QuickXorHash, so the app computes both.
- **DEL-16:** When the author asks for a sharing link and the service denies
  link creation (for example with `logicalPermissionAccessDenied`), the app
  keeps the uploaded files and shows how to share them manually.
- **DEL-17:** If the sign-in expires during delivery, the app finishes the
  local delivery, marks the cloud copy as not verified, and offers to sign in
  again. After sign-in, it uploads only the files that are missing and
  verifies them. It never overwrites a file that already exists.

### Editions

- **DEL-18:** Each edition has its own source, assets, film names, site
  sub-path, delivery folder, and links. A build reads and writes only its
  edition's files. A deployment composes the site from each edition's build
  for the same Git commit and places each at its own sub-path.
- **DEL-19:** The app never replaces a delivered film, or the link that people
  use to find it, without the author's explicit approval for that film.

### Presenter assets

- **DEL-20:** For each edition, the app generates a speaker script with each
  chapter, persona, narration, and stage step, including what each press of
  the Right arrow key shows.
- **DEL-21:** Presenter assets also include the stage-mode link, the cast list
  with titles, and the contact sheet.

## Contracts and boundaries

- **Azure Static Web Apps.** The app deploys with the identity that the setup
  wizard configured, with the narrowest role that allows deployment. See
  [ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).
- **Microsoft Graph.** The app uses Microsoft Graph for OneDrive and SharePoint
  uploads, hash reads, and sharing links, with the Microsoft 365 connection
  from the setup wizard.
- **FFmpeg.** The app runs a local FFmpeg binary. The FFmpeg version is
  recorded in the review metadata. Reuse the existing main-owned verified
  FFmpeg/FFprobe provider and the Proposed
  [automatic discovery/recheck/manual-override flow](./setup-and-connections-wizard.md#local-ffmpeg-prerequisite-proposed).
  Missing, checking, failed or changed tools block draft/final jobs with a
  Settings recovery link, not an automatic download/install or implicit PATH
  execution. Revalidate exact executable hashes before work. Tool Ready
  does not prove a profile's encoder support; validate that capability
  separately and record both versions/hashes with results. Keep full local
  installation paths in local settings, not the hosted demo.
- **Ownership.** The render worker owns films and sidecars. The publisher owns
  deployments and the version history. Neither changes project source.
- **Profile and run contract.** The render worker consumes the validated
  [production recipe/lock](./demo-authoring-pipeline.md#repeatable-demo-production-proposed)
  and uses the
  [capture-only runtime contract](./playback-and-stage-mode.md#published-demo-control-contract-proposed).
  Review metadata records profile/source/Pack/reference hashes, clock/frame
  traces, audio and encoder versions, observed measurements and gate inputs.
  A renderer result never approves a publish or upload.

## Failure and recovery

- The live-site drift check reports differences from the expected manifest
  for the Git commit in the currently published version record. It doesn't
  block a deploy.
- A failed live verification shows the failures. The author can fix the source
  or select a known-good Git commit, then rebuild and redeploy the site. The
  app doesn't restore a backup or retry a deploy automatically.
- A hash mismatch after upload marks the file as not verified. The app doesn't
  overwrite it; it can upload a copy under a new name after the author
  approves.
- A failed final render keeps its frames and logs for diagnosis and produces
  no film.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Silent export shows the reviewed Stage and works offline (DEL-27). | Apply a newer version after pinning. Export the older reviewed Story with Speech absent. Decode the MP4 and compare initial, intermediate pointer, partial typing and destination frames to the pinned Stage. Check for no controls, no audio track, no network requests and no project changes. | Planned |
| Narrated export follows each measured clip (DEL-28–29). | Use synthetic speech with known pulses at selected words in two cues of fractional duration. Compare decoded audio and motion onset to the selected times within one frame. Check the last word, track lengths and frame count. Cancel the picker and decline generation separately; expect zero Speech calls. | Planned |
| A failed job preserves existing files (DEL-27–29). | Inject a stale pin, changed tools, an unsupported encoder, a failed action, cancellation, a corrupt MP4 and a destination race. Verify safe errors, no further dispatch, closed handles, no partial output, unchanged project and destination, and a successful fresh retry. | Planned |
| Captions are optional for each export (DEL-30). | Open **Export video** after a captioned job. Expect an unchecked box. Export both modes with the box unchecked and with the choice omitted from the request. Expect no caption track and the same video and audio as before. | Planned |
| Silent captions match the reviewed Story offline (DEL-30). | Without Speech, export cues with Unicode, line breaks and literal `<b>` text. Toggle the single track in a player. Compare decoded text with each cue, video frames with the uncaptioned export and saved Story with the original. Expect no audio or network requests. | Planned |
| Caption timing follows capture in both modes (DEL-29–30). | Vary action lengths and use synthetic narration with known audio pulses. For a capture with cue starts at frames 30 and 77 and 123 frames total, expect no caption on frames 0–29 and decoded caption intervals `[30, 77)` and `[77, 123)`. Compare decoded audio onset with each narrated cue start to within one frame. | Planned |
| Caption preflight prevents wasted synthesis (DEL-30). | In the export service fixture, supply blank, invalid or oversized text in cue 2. Expect an error naming cue 2 before capture or Speech, and no output file. Repeat with valid text and missing caption tools. Expect a link to **Settings > Video tools**. | Planned |
| Caption failures leave no partial export (DEL-29–30). | Remove or duplicate the track, corrupt its text, or shift a start or end by one frame in the temporary MP4. Cancel during caption encoding and decoding in separate runs. Create a competing destination before save. Expect no new export, no change to existing files, no temporary files or active tools, and a successful fresh retry. | Planned |
| A deploy of one edition leaves every other edition's files byte-identical. | Integration test that compares hashes of other editions before and after deploy. | Planned |
| A live-site drift report identifies a mismatch with the expected manifest for the currently published Git commit and does not block the deploy. | Integration test with a mismatched live manifest. | Planned |
| The app never deploys to a preview environment. | Unit test of the deploy command arguments. | Planned |
| Live verification checks every route, every asset and audio hash, a full narrated playback, and stage checks. | Integration test against a test resource. | Planned |
| Film names match the pattern and sort in render order. | Unit test of name generation. | Planned |
| A default-profile final film has 50 fps, 2560 × 1440 frames, one chapter per cue, and a duration at or under the cap. | FFmpeg probe test on a sample render. | Planned |
| `.en.vtt`, `.chapters.txt`, and `.review-metadata.json` exist for every film. | Unit test of render outputs. | Planned |
| Contact sheet frames are decoded from the encoded film. | Test that compares contact sheet frames with decoded frames. | Planned |
| Uploading to a name that exists fails and leaves the existing file unchanged. | Integration test against a test library. | Planned |
| A cloud hash that doesn't match the local hash marks the file as not verified. | Integration test with a corrupted upload. | Planned |
| A denied sharing link shows manual-sharing guidance and keeps the files. | Test with a stubbed `logicalPermissionAccessDenied` response. | Planned |
| An expired sign-in during delivery completes local delivery and marks the cloud copy as not verified. | Test that expires the token mid-upload. | Planned |
| A draft records every gate failure in its review metadata. | Draft render of an edition with a seeded gate failure. | Planned |
| The existing 1440p50 default and selected 4K 16:9 50 fps example remain distinct, with no silent profile fallback. | Profile validation and output probe fixtures; verify exact dimensions/aspect/rate and rejected unsupported size/clock. | Planned |
| A native 3840 × 2160, 50 fps, 30.000 s test output has exactly 1500 CFR frames, validated viewport/DPR/UI scale and current Pack fidelity. | Render from the shared runtime at native size, inspect capture trace and decoded pixels/PTS, and seed an upscale-only capture to prove rejection. Metadata-only probing is insufficient. | Planned |
| Non-frame-aligned runtime gets only the declared end padding, and muxed audio/captions/chapters stay within one output frame of the timeline. | Sample fractional runtime, compare encoded video frames/PTS, decoded audio onset/end and caption/chapter boundaries. | Planned |
| Poor observed cadence/drift or a missing output measure cannot be relabelled final. | Seed a review-only native recording, encode it as 50 fps CFR, and assert final rejection despite nominal output rate. | Planned |
| Video feedback uses actual PTS and a verified timing mapping or Unknown cue/action. | Select a frame in a variable-cadence draft with action drift; inspect pinned image/PTS and reject a guessed nominal-fps mapping. | Planned |
| Draft/final rendering uses only a current verified FFmpeg/FFprobe pair and selected profile capabilities. | Seed missing, checking, changed and incompatible providers; assert no job starts, a truthful setup recovery action, and no install/download or implicit PATH execution. Recheck a valid installed fixture in the same process, then inspect output tool hashes. | Planned |

## Rollout and compatibility

The first version supports Azure Static Web Apps and OneDrive or SharePoint
through Microsoft Graph. Each published version records its Git commit and
manifest. Recovery rebuilds and redeploys from a known-good Git commit; no
backup is required.

M2's first Demo Preview requires a minimal draft producer and review manifest
as well as the interactive compiled artifact and registered SDK adapter.
Both modes support pause, annotation, explicit Chat Send, guarded proposed
changes and regenerated preview. M4 completes the final profiles, measured
encoded-output acceptance and remaining film/presenter deliverables. No draft
is relabelled final to satisfy the earlier Preview milestone.

## Open questions and decisions

1. Which Static Web Apps plan does a typical project need, given the size of
   audio and asset files?
2. How many characters of the source hash appear in film names?
3. Should production films also offer captions burned into the image?
4. Which video encoding settings do final films use?
5. Is a final render frame-identical across machines, or only on the same
   machine and build?
6. Which format does the speaker script use: Markdown, Word, or both?
7. Lead/author: approve the requested 4K example profile's logical viewport,
   UI scale and encoding settings. Preserve the 1440p50 default. The source
   reports H.264 High/yuv420p/CRF 16/faststart for its bounded example; these
   are not chosen app defaults or verified app output.
8. Lead/Quality: choose decoded audio synchronization/fidelity measurements
   and profile-specific thresholds before final-profile acceptance. Do not
   weaken existing timing/gate limits.
9. Author scope choice recorded: the first
   [Demo Preview canvas](./demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed)
   includes both interactive demos and rendered video drafts. The minimal
   draft-artifact/manifest dependency precedes its M2 acceptance; M4 keeps
   final rendering. Implementation and acceptance remain Planned.

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md),
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md),
[ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md),
and [ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).
