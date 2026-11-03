# Specification: Render films and deliver demo outputs safely

**Status:** Proposed.

This specification is for contributors who build Demo Creator's render,
publish, and delivery steps. It covers the hosted site, the safe deploy
sequence, draft and final films, delivery to OneDrive or SharePoint, edition
separation, and presenter assets. Nothing in this document is implemented.

## Problem and goals

A demo's outputs reach people who rely on them: a presenter on stage, a
reviewer watching a draft, or a customer team opening a link. A deploy that
overwrites another edition, a film that replaces a delivered one, or an upload
that silently fails can break a presentation. Earlier hand-built work also
showed that a delivery sign-in can expire in the middle of an upload.

Goals:

1. Every output is traceable to the source that produced it.
2. A deploy never damages another edition or an unexpected live change.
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
  creates or selects the resource.
- **DEL-2:** Each site build contains a manifest at a fixed path that lists
  every file with its SHA256 hash, the edition, the source hash, and the build
  time.

### Safe deploy

**DEL-3:** A deploy runs these steps in order and stops at the first failure:

1. Check that the Azure connection is ready. See
   [Setup and connections wizard](./setup-and-connections-wizard.md).
2. Back up the live site: download the live manifest and every file it lists,
   and verify each file's hash. If the live site has no manifest, back up
   every reachable file the previous build listed and record the gaps.
3. Compose the deployment: the new edition's build, plus every other
   edition's files carried over byte-identical from the backup.
4. Download the live manifest again. If it differs from the backed-up
   manifest, abort: someone changed the live site during the deploy.
5. Deploy to the resource's default production environment only. The app
   never creates or deploys to a preview environment.
6. Verify the live site:
   - every route returns HTTP 200;
   - every audio file and asset hash matches the manifest;
   - a headless browser plays each edition end to end in narrated mode, and
     every action fires; and
   - stage mode checks pass, as defined in
     [Playback and stage mode](./playback-and-stage-mode.md#acceptance-and-validation).
7. Record the published version with its manifest and backup.

- **DEL-4:** If live verification fails, the app shows the failures and offers
  to redeploy the backup. The redeploy runs only after the author confirms it.
- **DEL-5:** The publish screen lists every published version per edition and
  can roll back to any recorded version through the same safe deploy sequence.

### Films

- **DEL-6:** A quick draft records record-mode playback in real time and
  assembles the film with FFmpeg. The draft is for review only. Its review
  metadata records every gate result, including failures.
- **DEL-7:** A final render captures one frame per virtual-clock step at
  2560 × 1440 and 50 fps, then encodes with FFmpeg. Every blocking gate in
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
  sub-path, delivery folder, and links. A build of one edition never reads or
  writes another edition's files, other than carrying them over byte-identical
  during a deploy.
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
  recorded in the review metadata.
- **Ownership.** The render worker owns films and sidecars. The publisher owns
  deployments, backups, and the version history. Neither changes project
  source.

## Failure and recovery

- An aborted deploy (DEL-3 step 4) leaves the live site unchanged. The app
  shows which files changed and asks the author to rebuild from a fresh
  backup.
- A failed live verification keeps the backup and offers a confirmed rollback
  (DEL-4). The app doesn't retry a deploy automatically.
- A hash mismatch after upload marks the file as not verified. The app doesn't
  overwrite it; it can upload a copy under a new name after the author
  approves.
- A failed final render keeps its frames and logs for diagnosis and produces
  no film.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A deploy of one edition leaves every other edition's files byte-identical. | Integration test that compares hashes of other editions before and after deploy. | Planned |
| A live change between backup and deploy aborts the deploy with no upload. | Integration test that changes the live manifest during a deploy. | Planned |
| The app never deploys to a preview environment. | Unit test of the deploy command arguments. | Planned |
| Live verification checks every route, every asset and audio hash, a full narrated playback, and stage checks. | Integration test against a test resource. | Planned |
| Film names match the pattern and sort in render order. | Unit test of name generation. | Planned |
| A final film has 50 fps, 2560 × 1440 frames, one chapter per cue, and a duration at or under the cap. | FFmpeg probe test on a sample render. | Planned |
| `.en.vtt`, `.chapters.txt`, and `.review-metadata.json` exist for every film. | Unit test of render outputs. | Planned |
| Contact sheet frames are decoded from the encoded film. | Test that compares contact sheet frames with decoded frames. | Planned |
| Uploading to a name that exists fails and leaves the existing file unchanged. | Integration test against a test library. | Planned |
| A cloud hash that doesn't match the local hash marks the file as not verified. | Integration test with a corrupted upload. | Planned |
| A denied sharing link shows manual-sharing guidance and keeps the files. | Test with a stubbed `logicalPermissionAccessDenied` response. | Planned |
| An expired sign-in during delivery completes local delivery and marks the cloud copy as not verified. | Test that expires the token mid-upload. | Planned |
| A draft records every gate failure in its review metadata. | Draft render of an edition with a seeded gate failure. | Planned |

## Rollout and compatibility

The first version supports Azure Static Web Apps and OneDrive or SharePoint
through Microsoft Graph. Every published version keeps its backup, so the
author can roll back to any recorded version.

## Open questions and decisions

1. Should the hosted site require sign-in, for example with Static Web Apps
   authentication and Microsoft Entra ID? The answer depends on the Microsoft
   product UI terms in [Product packs](./product-packs.md#licensing).
2. Which Static Web Apps plan does a typical project need, given the size of
   audio and asset files?
3. How many characters of the source hash appear in film names?
4. Should captions be a soft track only, or also available burned in?
5. Which video encoding settings do final films use?
6. Is a final render frame-identical across machines, or only on the same
   machine and build?
7. Which format does the speaker script use: Markdown, Word, or both?

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md),
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md),
[ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md),
and [ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).
