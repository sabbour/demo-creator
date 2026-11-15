---
target: "Resources / References: intake, list, previews, metadata"
total_score: 20
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 5
method: single-context
surface: resources
timestamp: 2026-11-13T22-53-06Z
slug: src-renderer-index-ts
---
⚠️ DEGRADED: single-context (nested delegation is not authorized for this sub-agent).

# Critique: Resources / References

**Score: 20/40 — Acceptable; significant fixes needed.**

## What this review covers

The References page is the Resources experience. It lets one demo author
import source material, inspect saved previews, edit titles and descriptions,
and select content for a later Chat request.

- **Target:** `src\renderer\index.ts`, chiefly `renderReferences`,
  `referenceRow`, `showResourceMetadataPreview`, and `editReference`.
- **Visual source:** `src\renderer\styles.css` and the real Fluent controls
  in `src\renderer\fluent.ts`.
- **Mode:** Operate. The main task is to add and use a reference.
- **Contract:** `docs\specs\demo-authoring-pipeline.md:L269–510`,
  especially PIPE-RESOURCE-1, 6, 7, and 8;
  `docs\specs\quality-gates.md:L119–127`, especially GATE-G-14.
  These requirements are Proposed. The recommendations below preserve the
  distinction between library operations and author-applied story changes.
- **Browser evidence:** An isolated headless Chromium fixture used the
  current Resources functions, real Fluent controls, and current CSS.
  The surrounding shell was a reduced fixture. File, model, and browser APIs
  were test doubles. The user's running app and terminal were left alone.
- **Skills:** Impeccable, Simple Technical English, ponytail-review, and
  `dehedge`. The exact name `sabbour/dehedge` did not run because it was
  unavailable; the listed `dehedge` skill ran instead.

## Design specificity verdict

The content belongs to Demo Creator: edition links, source metadata, image
markup, and explicit Chat selection form a useful authoring workflow.
The presentation still feels like a general file manager. Link rows expose
browser operations and editing controls at the same level as the author's
main decision: which reference to use.

The biggest opportunity is not a new visual style. Make the current task
clear, keep selection state truthful, and make recovery controls work.

## Design health score

Scores use 0–4. All ten heuristics apply.

| # | Heuristic | Score | Key issue |
| --- | --- | --- | --- |
| 1 | Visibility of system status | 2 | Image selection leaves the old action label; settings failure still says Loading. |
| 2 | Match with the real world | 3 | Reference, title, description, and edition are clear; enrichment and chat Send add jargon. |
| 3 | User control and freedom | 1 | Cancel enrichment sits inside an inert region. |
| 4 | Consistency and standards | 2 | Image rows use Add to Chat and a menu; link rows use a checkbox and five buttons. |
| 5 | Error prevention | 3 | Saved-version checks and linked-removal guards protect references. |
| 6 | Recognition rather than recall | 2 | Six link-row controls compete; the selected-image label is unreliable. |
| 7 | Flexibility and efficiency | 2 | Browse, Enter, paste, and drop exist; narrow layouts reduce usable canvas space. |
| 8 | Aesthetic and minimalist design | 2 | Familiar Fluent controls, but policy text and dense rows dominate the page. |
| 9 | Error recovery | 1 | A failed policy load has no local retry; Cancel cannot be reached during enrichment. |
| 10 | Help and documentation | 2 | Metadata boundaries are explained; paste behavior and retry wording do not match the controls. |
| **Total** | | **20/40** | **Acceptable** |

## What's working

1. **One intake surface.** Browse, URL entry, paste, and drop share one
   region. Authors do not need to choose a file category first
   (`index.ts:L10173–10230`).
2. **Saved metadata has a clear boundary.** The preview distinguishes saved
   metadata from page reading and rejects stale reference results. Long
   values wrap, and thumbnails have size bounds
   (`index.ts:L11756–11870`; `styles.css:L4767–4818`).
3. **Images have a good starting interaction.** A named thumbnail button
   opens the image. Add to Chat is separate from the overflow actions.
   Edition links and removal protection remain visible
   (`index.ts:L11603–11701`).

## Priority issues

### 1. [P1] The canvas disappears at the 200% zoom equivalent

- **What this is:** The 720px breakpoint stacks Projects, the canvas, and
  Chat. Chat keeps a minimum height of 360px.
- **Problem:** In the 720 × 450 CSS-pixel fixture, the canvas grid track
  measured **0px high** and Chat covered the Resources controls. This is the
  reflow size of a 1440 × 900 viewport at 200% zoom. At 720 × 900, only
  **218px** remained for scrolling Resources. Rows had no horizontal
  overflow, but the page lost its working space.
- **Evidence:** `styles.css:L4997–5015,L5070–5090`;
  `.workspace-body` also uses `overflow: hidden` at `L601–607`.
- **Fix:** At narrow or short sizes, allow a vertical page flow or use a
  height-aware Chat row that leaves usable canvas space. Do not require the
  author to discover panel collapse before they can add a reference.
- **If skipped:** Authors who zoom in cannot reach the main task.
- **Suggested command:** `/impeccable adapt`.

### 2. [P1] Cancel enrichment is visible but cannot be used

- **What this is:** Resources shows Cancel enrichment during the model
  request.
- **Problem:** `enrichResourceBatch` sets `resourceBusy = true`.
  `lockWorkspace` then sets `content.inert = true`. Cancel is a child of
  that content region, so both keyboard and pointer access are blocked.
  The fixture found an enabled Cancel button under `#content[inert]`.
- **Evidence:** `index.ts:L1640–1652,L10238,L12224–12234`.
- **Fix:** Keep Cancel outside the inert region. Lock the import and edit
  controls while leaving cancellation available.
- **If skipped:** A slow enrichment request traps the author until it ends.
- **Suggested command:** `/impeccable harden`.

### 3. [P1] Add to Chat does not reflect the image selection

- **What this is:** The image action toggles content selection.
- **Problem:** Clicking Add to Chat updates the selection and renders Chat,
  but does not update the library button. The fixture selected the image
  while the button still said **Add to Chat**. Clicking that same label again
  removes the selection. Removing the composer tile also leaves the library
  label stale.
- **Evidence:** `index.ts:L11635–11645,L4281–4283,L4298–4309`.
  PIPE-RESOURCE-6 requires Remove from Chat once content is selected.
- **Fix:** Update the existing row action after either selection path.
  Keep focus on the same button. Expose the selected state, for example
  with `aria-pressed`.
- **If skipped:** Authors cannot trust whether an image is included in the
  next request.
- **Suggested command:** `/impeccable harden`.

### 4. [P1] A failed policy load leaves intake disabled without a retry

- **What this is:** Intake waits for project settings before it permits an
  import.
- **Problem:** `resourcePolicyPath` is set before settings load. The catch
  handler sets a notice but does not clear that path or provide Retry.
  Further renders skip the request. The fixture still showed
  **Loading resource sending policy…** and a disabled input after failure;
  a second render kept the settings-request count at one.
- **Evidence:** `index.ts:L10149–10170,L10180–10186,L10203–10208`.
- **Fix:** Show a distinct loading-error state with Retry beside intake.
  Retry the settings read without enabling intake under an unknown policy.
- **If skipped:** A recoverable settings error blocks all imports on that
  page.
- **Suggested command:** `/impeccable harden`.

### 5. [P1] The input border fails the requested 3:1 contrast

- **What this is:** The outer intake border is the text area's visible
  boundary. The inner Fluent border is removed.
- **Problem:** The enabled control renders `#d1d1d1` against `#ffffff`,
  which is **1.53:1**, below **3:1**. The target's `:focus-visible` rule
  does not replace a clear resting boundary; the target is not a tab stop.
- **Evidence:** `styles.css:L16,L25,L5121–5129,L5157–5160`.
  Computed browser colors matched those tokens.
- **Fix:** Use the existing accessible stroke token, `#616161`, for the
  intake boundary. Its contrast against white is **6.19:1**. Keep the focus
  indication on the actual text area or use `:focus-within`.
- **If skipped:** Low-vision authors have difficulty locating the input.
- **Suggested command:** `/impeccable audit`.

## Accessibility and mechanical evidence

| Check | Result |
| --- | --- |
| Keyboard intake | The text area has an accessible name. Tab moved from it to Browse. Enter has an explicit handler. |
| Keyboard cancellation | Fails: Cancel enrichment is inside an inert ancestor. |
| Image selection | The selection changes, but the action label does not. No pressed state is supplied. |
| Input boundary | Fails: 1.53:1 against white; requirement is at least 3:1. |
| Caption text | `#616161` on white is 6.19:1. |
| Focus token | `#115ea3` on white is 6.66:1. |
| 720 × 900 fixture | No horizontal overflow in the three reference rows. Resources has a 218px scrolling area; Chat has 360px. |
| 200% zoom equivalent | At 720 × 450, the canvas grid track collapses to 0px. This is an isolated reflow fixture, not a zoom test in the running app. |
| Deterministic detector | `detect.mjs --json src\renderer\index.ts` returned `[]`: zero findings, exit 0. |

The detector did not catch the state, inert-region, contrast, or reflow
failures above. There were no detector findings to dismiss as false positives.
Browser evidence came from the isolated fixture; no user-visible overlay was
created.

## Cognitive load

**High: four of eight checklist items fail.**

| Item | Result |
| --- | --- |
| Single focus | Fail: importing, browser operations, Chat selection, and editing compete. |
| Chunking | Fail: a link row has five buttons plus a content checkbox. |
| Grouping | Pass: rows keep source identity and actions together. |
| Visual hierarchy | Fail: repeated primary image actions compete with the page's Add action. |
| One thing at a time | Pass: importing does not require the author to edit a story. |
| Minimal choices | Fail: six visible link-row controls exceed the four-choice guide. |
| Working memory | Pass: the row retains title, source, notes, and linked-edition state. |
| Progressive disclosure | Pass: policy, request details, metadata preview, and image menus use disclosure. |

Keep one clear use action and a preview affordance on a row. Group secondary
browser and editing actions in the existing menu pattern. Preserve explicit
selection and the metadata-versus-page distinction.

## Emotional journey

- **Start:** One input and Browse make importing approachable.
- **Valley:** Policy text explains sending, but paste acts immediately rather
  than filling the input. During enrichment, a visible but unusable Cancel
  breaks the sense of control.
- **End:** A reference is available, but a stale Add to Chat label leaves the
  author unsure whether the next request includes it.

## Persona red flags

- **Jordan, first-time demo author:** A pasted URL starts acquisition before
  Add is pressed. A link then presents six choices with no clear next action.
- **Sam, low-vision author:** The faint input boundary fails 3:1. At the
  200% zoom equivalent, Chat takes the available height and hides Resources.
- **Alex, keyboard-first author:** Tab reaches Browse, but cannot reach
  Cancel during enrichment. Image selection does not announce a pressed state.

## Minor observations

- **[P2] Paste and Add have different meanings.** The target prevents normal
  text paste and starts acquisition immediately
  (`index.ts:L10210–10215`). Either paste URLs into the draft and use Add,
  or state clearly that paste adds immediately. Preserve direct image/file
  intake.
- **[P2] The hint promises arbitrary text.** It says “Paste an image, URL,
  or text,” while PIPE-RESOURCE-3 permits URL-only text transfers
  (`index.ts:L10202`; `demo-authoring-pipeline.md:L321–334`).
  Name the supported payloads.
- **[P2] Retry text names no visible Retry control.** The error says
  “Use Retry to send again,” while the action is called Generate reference
  details and sits in Sending policy
  (`index.ts:L10239–10240,L12240`). Match the recovery text and action.
- **[P2] Document and link types leak into metadata copy.** Preview Type
  prints the internal value, such as `documentation` or a `github-*` value,
  instead of reusing the readable row label
  (`index.ts:L11574–11579,L11803`).

## Priority choices

Choose a first fix group:

1. **Accessible working space:** Fix 1 and 5 — keep Resources usable at 720px
   and 200% zoom, and strengthen the input boundary.
2. **Usable recovery:** Fix 2 and 4 — make Cancel work and add settings Retry.
3. **Trustworthy Chat selection:** Fix 3 — keep library and composer state
   in sync.

Two design questions for the next pass:

- Should URL paste fill the draft before Add, or remain an immediate import
  with explicit wording?
- Should link rows adopt the image row's compact action pattern, while
  preserving their distinct page-reading controls?

**Trend:** First Resources review. Earlier snapshots for this source file
reviewed other surfaces, so their scores are not comparable.

**Verdict:** Fix 1–5 first. Choose the first group above.
