# Specification: Author a narrated product demo from one source

**Status:** Proposed.

This specification is for contributors who design and build Demo Creator. It
covers the first version of the authoring inputs, the core data model, the
nine-stage pipeline, and the authoring interface. Nothing in this document is
implemented. Related specifications own the details of each subsystem:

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

## Intended behavior and requirements

Requirement IDs use the prefix `PIPE`. Other specifications refer to them by
ID.

### Authoring inputs

**Brief.** The author must provide a brief before the app drafts a story.

| Field | Requirement |
| --- | --- |
| Audience | **PIPE-IN-1:** One of `executive`, `technical`, `partner`, or `developer`. |
| Length cap | **PIPE-IN-2:** A maximum runtime in minutes and seconds, for example 5:00. The cap applies to the whole edition. |
| Key message | **PIPE-IN-3:** One or two sentences that state what the audience must remember. |
| Customer persona and company | **PIPE-IN-4:** A fictional company name, industry, and the persona who represents the customer. |
| Products to feature | **PIPE-IN-5:** An ordered list of products. Each product must map to an installed [product pack](./product-packs.md) or be flagged as unsupported. |

**Cast.**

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
  and walkthrough videos as references.
- **PIPE-IN-10:** When a pasted reference contains a page title but no URL, the
  app must detect it and ask the author for the URL. A reference without a URL
  or file can't be used for capture or citations.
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

A **project** contains one or more **editions**. An edition, such as
`technical` or `executive`, owns its brief, cast, story, choreography,
fixtures, references, run settings, generated assets, and output names.
Editions share only versioned product packs. See
[Render and delivery](./render-and-delivery.md#editions).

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

**Choreography.** **PIPE-DM-2:** Each cue has an ordered list of actions.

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

**Surface library.** **PIPE-DM-4:** A surface is a reusable product screen from
a [product pack](./product-packs.md). An edition references surfaces by pack
name, pack version, and surface ID.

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

The pipeline runs per edition. Each stage records the content hash of its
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
| PIPE-UI-11 | Chat, canvases, and jobs panel | A chat panel on every screen is the primary way to steer the edition. The agent shows choices, approvals, previews, and progress as A2UI cards, and opens the screens in this table as canvases that the author can also edit. Middle-confidence decisions appear both in the decisions inbox and as choice cards in chat. A jobs panel lists every running job. See [Chat and agent UI](./chat-and-agent-ui.md). |

Chat, canvases, and the screens in this table all change the story model
through the same typed edit operations, so no screen holds a separate copy of
the source.

## Contracts and boundaries

All identifiers, file names, and layouts in this section are proposals.

- **Project source.** A project is a folder that can be stored in Git. Each
  edition is a separate subfolder that contains its brief, cast, story,
  choreography, fixtures, references, run settings, and preference rules as
  text files with a schema version. Generated outputs go to a separate build
  folder that isn't source.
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
  [AI decision layer](./ai-decision-layer.md).
- **Ownership.** The pipeline owns the timeline and stage hashes. Packs own
  surfaces and targets. The gate engine owns pass or fail results.

## Failure and recovery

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

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| A brief can't be submitted without audience, cap, key message, persona, company, and products. | UI test of the brief wizard with each field missing. | Planned |
| A reference that contains only a title triggers a request for its URL. | Unit test with title-only, URL-only, and title-plus-URL inputs. | Planned |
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

Demo Creator has no existing users or data. The first version defines schema
version 1 for project files. Any later schema change needs a migration that
keeps editions readable, and must not change a delivered film or a published
site edition without the author's explicit approval.

## Open questions and decisions

1. What are the default cursor glide speed and base hold? The Caldova values
   may be a starting point, but they aren't requirements.
2. Should a queued capture wait for the slot or fail immediately? Does a
   headless live capture session need the slot?
3. Which currency and which price region apply when a brief targets customers
   outside the United States?
4. How old can a cited price be before the app must refresh it?
5. Which file format do project files use: YAML, JSON, or both?
6. Should the speaker script and story support localization in a later
   version?

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md),
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0003](../architecture/decisions/0003-deterministic-gates-are-authoritative.md),
[ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md),
[ADR 0007](../architecture/decisions/0007-connections-wizard-and-least-privilege-identities.md),
and [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
