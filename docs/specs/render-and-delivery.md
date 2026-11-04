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
  recorded in the review metadata.
- **Ownership.** The render worker owns films and sidecars. The publisher owns
  deployments and the version history. Neither changes project source.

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
| A deploy of one edition leaves every other edition's files byte-identical. | Integration test that compares hashes of other editions before and after deploy. | Planned |
| A live-site drift report identifies a mismatch with the expected manifest for the currently published Git commit and does not block the deploy. | Integration test with a mismatched live manifest. | Planned |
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
through Microsoft Graph. Each published version records its Git commit and
manifest. Recovery rebuilds and redeploys from a known-good Git commit; no
backup is required.

## Open questions and decisions

1. Which Static Web Apps plan does a typical project need, given the size of
   audio and asset files?
2. How many characters of the source hash appear in film names?
3. Should captions be a soft track only, or also available burned in?
4. Which video encoding settings do final films use?
5. Is a final render frame-identical across machines, or only on the same
   machine and build?
6. Which format does the speaker script use: Markdown, Word, or both?

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md),
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md),
[ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md),
and [ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md).
