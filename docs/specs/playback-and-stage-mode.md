# Specification: Play a demo in narrated, record, and stage modes

**Status:** Proposed.

This specification is for contributors who build the Demo Creator player: the
web runtime that the hosted site, the preview, and the film capture all use.
It defines the three playback modes and the motion rules that apply to all of
them. Demo Creator implementation and acceptance remain Planned; the separate
source prototype below provides reuse evidence only. The frame-driven motion model
is recorded in
[ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md).

## Problem and goals

The same demo is watched as a film, opened as a self-running site, and
presented live by a person who talks over it. A presenter needs the screen to
change only when they press a key, needs to point at things, and must never
see demo controls or error messages appear in front of an audience. Viewers
of every mode notice a cursor that jumps to the center of the screen, a zoom
that snaps, or a dropdown that changes value without opening.

Goals:

1. One player runtime serves all modes, so the site and the film show the same
   motion.
2. Stage mode gives a presenter predictable, one-press-one-change control.
3. Cursor, zoom, and scroll motion are smooth, eased, and continuous in every
   mode.

## Non-goals

- The player doesn't support editing. Authors edit in the
  [authoring interface](./demo-authoring-pipeline.md#authoring-interface).
- Stage mode doesn't play narration, captions, or scripted zooms.
- The player doesn't support touch gestures in the first version.

The forward-only Prototype rehearsal below is Proposed. It is separate
from the existing full Stage contract; the later key, zoom, annotation, and
rewind behavior remains unchanged for that contract.

## Intended behavior and requirements

Requirement IDs use the prefix `PLAY`.

### Narrated mode

- **PLAY-1:** Narrated mode plays the edition like the film: narration, captions
  when enabled, choreography, and scripted zooms, on the audio clock.
- **PLAY-2:** When a cue's narration audio ends, playback waits for the cue's
  hold, then moves to the next cue. An action anchored after the narration end
  never fires, which is why [Quality gates](./quality-gates.md) reject it.

### Record mode

- **PLAY-3:** Record mode is the mode that the
  [render pipeline](./render-and-delivery.md) captures. It hides demo chrome
  and runs on the real-time clock for quick drafts, or on the virtual clock
  for final renders.

### Stage mode

Stage mode opens with the `?mode=stage` query parameter.

**Screen content**

- **PLAY-4:** Stage mode shows no narration, captions, player bar, controls,
  heads-up display (HUD), or Alt+Tab button.
- **PLAY-5:** Stage mode runs no scripted zooms.
- **PLAY-6:** No error overlay, dialog, or message from the runtime reaches the
  screen. Errors go to a log that the audience can't see.
- **PLAY-7:** The hosted frame fills the browser window at the film's UI scale.

**Step navigation**

- **PLAY-8:** The Right arrow key runs the next stage step. The player builds
  stage steps from the choreography. An action that produces no visible change
  merges into the next action that does, so every press of the Right arrow
  key changes the screen.
- **PLAY-9:** If the presenter presses the Right arrow key while a step is
  animating, the player buffers one press and runs it when the animation
  settles. Further presses during the same animation are ignored. Repeated
  key events from the operating system's key repeat are ignored.
- **PLAY-10:** The Left arrow key returns to the previous settled step: the
  screen state that existed when that step finished.

**Zoom**

- **PLAY-11:** The Z key zooms in at the cursor position. A second press zooms
  out.
- **PLAY-12:** Zoom is frame-driven with `easeInOutCubic` easing, about 750 ms
  in each direction. It ignores the `prefers-reduced-motion` setting, because
  the presenter chose it.
- **PLAY-13:** After the zoom settles, the player re-rasterizes the content at
  the zoomed scale, so text and icons stay crisp.
- **PLAY-14:** The Z key never moves the cursor.
- **PLAY-15:** While zoomed in, moving the cursor to an edge of the window pans
  the view in that direction.

**Annotations**

- **PLAY-16:** Dragging with the mouse draws a red rectangle in an overlay
  above the page. Drawing causes no layout shift, and no click or hover
  reaches the page.
- **PLAY-17:** The C key clears all rectangles. Zooming out and changing steps
  also clear them.
- **PLAY-18:** The Esc key does nothing in stage mode.

**Cursor**

- **PLAY-19:** From page load, the stage cursor follows the physical mouse.
- **PLAY-20:** When a step runs a scripted glide, the stage cursor follows the
  glide. On the next physical mouse move, the stage cursor eases back to the
  physical pointer over about 220 ms.
- **PLAY-21:** A shield above the page blocks real hover and click events, so
  only choreography changes the page.

### Prototype rehearsal — Proposed

This is the first forward-only rehearsal of a Prototype-backed Edition.
Use the exact reviewed Story and applied Prototype pin from
[ADR 0050](../architecture/decisions/0050-pin-prototype-preview-for-demos.md).
It does not require timed choreography, narration, recording, or rewind.

- **PLAY-35 — Verify and start fresh:** Check the saved preview and manifest
  hashes and compatibility before showing a rehearsal. Preflight runs the
  reviewed Story in a disposable, isolated instance at `initialScreenId`.
  It requires at least one visible interaction, checks each screen and
  target before dispatch, and waits for each action to settle. A
  screen-changing interaction ends its cue; the next cue must start at
  its destination. Do not navigate just because a cue names a screen.
  A missing, disabled, ambiguous, or unusable target, invalid input, or
  action that never settles fails preflight and identifies the cue and
  action. The host enforces a 10-second settlement deadline per action
  in preflight and rehearsal. On expiry, stop dispatch; preserve the last
  settled audience frame and identify the failed cue and action. After a
  pass, dispose of preflight and start a fresh audience
  instance at the initial screen with initial fixture state.
- **PLAY-36 — Advance one visible change:** Right Arrow runs actions in
  Story order through the next visible change; navigation is a visible
  change and ends its cue. Wait for an action to settle before the next
  dispatch. Holds complete without a timer. Ignore key repeats, presses
  during a transition, and presses after the final step. This replaces
  PLAY-9's queued press and PLAY-8's choreography-derived steps for this
  rehearsal only. The physical pointer moves without sending clicks or
  hover to the preview. Left Arrow, Z, C, and Esc do nothing in this mode;
  the later full Stage key contract remains unchanged.
- **PLAY-37 — Replay and failures:** Replay discards the current instance,
  run trace, and simulation state. It starts a fresh instance with the same
  pinned preview and Story at the initial screen, with the initial fixture
  values restored. It does not rewind or restore prior run state. A failed
  action keeps the last settled screen visible; report the cue and action
  only in the authoring view. No error overlay or author controls appear
  in the audience view. Replay remains available after a failure.
- **PLAY-38 — Visible generic interactions:** Audience playback resolves a
  marked control on the active screen, reveals it when needed, and checks
  that it is enabled, stable and unobstructed before activation. The virtual
  pointer glides from its last position: 560–1150 ms by distance, 160 ms to
  settle and 120 ms to press. Release is visible before one real click.
  Typing focuses the field and writes reviewed text progressively through
  native input events; the final value must match. Unicode graphemes stay
  whole and long values are batched within the action deadline. A select
  shows its options and activates one choice. The host owns presenter keys
  even while a sandbox field has focus. The pointer, focus styling and
  automatic target reveal do not count as content changes; an authored scroll
  does. No coordinates or timing come from the Story.
- **PLAY-39 — Motion compatibility and cancellation:** The audience enables
  motion on dispatch; preflight runs the same target checks and interactions
  without animation. The existing dispatch remains valid without motion.
  The 10-second action deadline covers approach, typing and settlement;
  cancellation stops further motion and activation. Replay resets the pointer
  and field state. The host upgrades old stage bridges without changing the
  applied preview bytes or hash. The author view receives only motion phase,
  target, pointer position and typing progress; it receives no typed text.
- **PLAY-40 — Direct full-screen launch:** A reviewed Edition exposes a
  separate Play action. It checks the exact saved Story and applied
  Prototype pin with the same disposable preflight as Rehearse, then opens
  a fresh audience at native display bounds without window chrome or author
  controls. Preflight failure leaves the authoring view available and shows
  the failure there. Rehearse still opens in the editing canvas. The canvas
  fits the Browser canvas's viewport and gutter, keeps its logical size, and
  scales to the available pane width when the window or split changes.
  F11 opens or closes the audience; closing restores the prior native
  full-screen and maximized state, including when the author was already
  full screen. F11 exits an open audience even during Replay or failure.
  F11 also toggles authoring full screen when no audience is eligible; the
  window control and Escape provide an exit from authoring full screen.
  The preview frame cannot request fullscreen privileges.

The rehearsal host upgrades the embedded stage bridge when it serves an
existing applied preview. The saved preview and its hash remain unchanged.
The upgrade lets older previews report same-screen changes, including field
values, SVG updates, and scroll positions.

### Timed Prototype playback

[Local MP4 export](./render-and-delivery.md#local-mp4-export) runs the same
reviewed actions as rehearsal. Only the export host supplies a clock.
Right Arrow, Replay, Play and full-screen audience view keep their existing
behavior. See [ADR 0051](../architecture/decisions/0051-render-the-pinned-stage-with-timed-speech.md).

**PLAY-EXPORT-1 — Reuse the Stage.** Run PLAY-35 preflight, then start a
fresh, isolated capture instance at the same size. Use the saved screens,
targets, interactions, inputs and destinations in Story order. Dispatch
each non-hold action exactly once, including actions after the last visible
change. Preserve PLAY-38 motion and settlement checks. Drive motion waits,
pointer positions, typing increments, preview timers and settlement checks
from the same output frame clock. Wait for each frame to paint before
capture. Pause the clock while the encoder catches up. Keep a separate
10-second wall-clock deadline for an unresponsive Stage, excluding time
waiting for the encoder. A hold leaves the screen intact and dispatches
nothing.

**PLAY-EXPORT-2 — Match words to actions.** For narration, show the
[measured words](./demo-authoring-pipeline.md#speech-audio-for-local-export)
beside each cue's action summaries. Let the author choose the word that
starts each non-hold action. Identify repeated words by position and time.
Preselect a phrase when the complete action summary matches one unique
sequence of spoken words, ignoring case and punctuation. Otherwise require
a choice. Bind each choice to the job, cue ID, action ID and word index.
Main validates the indices and increasing times against its own clip.
Never guess from text length, divide the cue into equal slots or start all
actions when the cue opens.

Start the pointer approach (or the first interaction phase) on the first
frame at or after the chosen word starts. For example, if the author
chooses **search** at 0.8 s and **open** at 3.2 s, those actions start
at frames 24 and 96 of a 30-frame-per-second cue. A longer pause before
**open** moves the second action with the word. Complete each action before
the next starts. If they overlap, name both actions and let the author
choose another word without another Speech call. Discard the partial
capture and restart at frame zero with a fresh Stage and the same clips.
If no word fits, offer silent export or a return to Story editing and
review. A hold occupies the gap
to the next action or the end of the cue. A cue with no interactions keeps
its screen for the clip. Finish the last motion and play the whole padded
clip before advancing. Extend the shorter track with the settled screen
or silence, never by changing voice speed.

**PLAY-EXPORT-3 — Silent pacing.** Show the initial screen for one second.
Run each interaction through settlement, then show its result for one
second. Give each explicit hold and each empty cue one second. Keep the
last settled frame visible through the end. Use no Speech service.

### Rules for all modes

- **PLAY-22:** A cursor glide always starts from the cursor's current position.
  The player never recenters the cursor.
- **PLAY-23:** Zooms are eased, and the cursor moves with the zoomed content:
  the cursor stays over the same content point during the zoom.
- **PLAY-24:** An Alt+Tab glide is faster than a standard glide. Its duration is
  0.55 × the standard glide duration.
- **PLAY-25:** When a target is outside the visible area, the player scrolls to
  it with an eased scroll before the cursor glides to it.
- **PLAY-26:** A `select` action visibly opens the dropdown and shows the
  options before the cursor clicks one. See
  [Demo authoring pipeline](./demo-authoring-pipeline.md#data-model).

### Published-demo control contract (Proposed)

This is the control surface of the compiled demo site and shared player,
including the
[Demo Preview canvas](./demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed).
It is not the Copilot authoring-session SDK canvas adapter in CHAT-50/F1.
The canvas adapter owns panel registration, owner bindings and transport.
The runtime owns only local demo playback and simulation state.

#### Verified source API and limits

The source and exact snapshot identity are in the
[pipeline reuse map](./demo-authoring-pipeline.md#verified-reuse-map-and-remaining-manual-work).
At `caldova-v2-custom-training` HEAD
`b60c37485dff8592cdcfc8aa10f44edbba9efedf`,
`src\playback\DemoPlayer.tsx:19–31,393–418` declares and installs:

| Existing method | Source semantics |
| --- | --- |
| `window.__DEMO_API__.state()` | Returns current typed `DemoState`; this source returns a live state object, not a guaranteed immutable public snapshot. |
| `status()` | Returns `ready`, `playing`, `finished`, `error`, and `manifest`. Silent readiness can be true without narration; require the narration mode and a current manifest for narrated capture. |
| `enableNarration()` | Enables narration; callers must wait for validated audio readiness before starting. |
| `start()`, `pause()` | Start/resume or stop playback. Pause aborts a running interaction and stops audio. Completed interactions are tracked so committed clicks are not replayed on resume. |
| `jump(beat)` | Restores the first checkpoint for that beat within the selected area; an out-of-area beat is an error. It is not arbitrary-time seek. |
| `log()`, `interactions()` | Inspect cue capture entries and fired interaction records, including kind, target, anchor/audio offsets and drift. Interaction records are copied; cue logs are not guaranteed immutable. |
| `advanceCaptureFrame(20)` | Exists only for `record` + `capture` + `frameClock=1`. Requires exactly 20 ms and playing state; returns capture audio time. The capture script also steps the browser clock and animation times before taking a frame. |

The source recognizes `?record`, `?capture=all` or beat capture, and
`?captions=0|1` (`DemoPlayer.tsx:129–142,179–180`), beat/route/view checkpoint
links (`src\demo\store.tsx:40–55`), and `?mode=stage`
(`src\playback\stage.ts:3–4`). These source parameters are not proof that
Demo Creator already exports them. The typed interaction union in
`src\demo\types.ts:157–164` supports click/hover/scroll/type/select/focus/zoom,
window `switch`, and range `drag`. Stable `data-demo-target` mappings and
`window:<destination>` actions appear in `src\demo\interactions.ts:12–17`;
the source is not limited to a DOM-selector-only control scheme.

#### Generalized runtime surface

The proposed `DemoRuntime` contract retains the verified method names where
their semantics fit. The additions below are proposed typed runtime
operations, not existing SDK methods, endpoints, or an installed npm package.

- **PLAY-27 — Versioned controls:** Compile typed control definitions from
  the exact accepted Pack and edition actions. Expose their IDs, supported
  operations/payload schemas, preconditions, state transitions and visible
  results. The author edits these definitions in Pack Creator and the action
  plan, not by injecting selectors or script into a published page.
  A typed `dispatchControl` operation drives only a declared simulation
  control; reject unknown IDs, invalid payloads and unsatisfied preconditions
  without mutation. DOM targets are an internal rendering mapping, not the
  public payload.
- **PLAY-28 — Readiness and inspection:** Retain `state`, `status`, `log`,
  `interactions`, `enableNarration`, `start`, `pause`, and beat `jump`, with
  documented modes/capabilities and immutable bounded result snapshots.
  `status` additionally identifies the edition/build/lock, runtime API
  version, selected profile/mode, current cue/action, clock and readiness
  reason. Distinguish component/assets ready, silent rehearsal ready, and
  narration ready. Missing fonts/assets, stale narration, unresolved targets
  or an incompatible Pack block the required capability, not all authoring.
- **PLAY-29 — Checkpoint driving:** Add typed `reset`, checkpoint `seek`
  by cue/action ID, `replay`, and stage `step` by direction. Pause and cancel
  owned motion before restoring. Reconstruct prior accepted transitions and
  replay only those needed to reach the requested settled checkpoint; never
  pre-apply that checkpoint's future creation or submit actions. Advance a
  generation/epoch so delayed work from the previous state cannot mutate
  the restored state. Reject unknown/out-of-edition checkpoints. Seeking
  arbitrary audio time is not part of this first checkpoint contract.
- **PLAY-30 — One transition path:** Manual component controls, choreography,
  typed programmatic control calls and stage steps use the same validated
  transition functions. Serialize mutating runtime operations; no interleaved
  pause/seek/control call can duplicate a committed action. Starting while
  already playing is a no-op; reset/replay clears the relevant run trace.
  Readiness failures and invalid operations return a typed failure and leave
  the last settled state. Stage errors still obey PLAY-6.
- **PLAY-31 — Deterministic capture:** Keep `advanceCaptureFrame` capture-only.
  For a 50 fps profile it accepts 20 ms steps; ordinary published/narrated
  mode has no externally stepped clock. The capture worker advances every
  required clock/animation in one frame transaction, waits for layout/assets
  and the rendered state to settle, then records the frame and action/state
  trace. A profile with an unsupported clock step is rejected. Stepping audio
  alone or encoding repeated real-time frames is not deterministic capture.
- **PLAY-32 — Pause for feedback:** A local preview pause stops audio and
  owned motion, records whether an action committed, and acknowledges a
  coherent frozen state/image with build, profile, cue/action and actual
  clock/frame identity. It must not label a request-time screenshot as a
  settled checkpoint while motion is still running. Resume retains committed
  state without repeating actions. Picking or annotating the pinned image
  does not click the component, dispatch a control, Send chat, or edit source.
  The feedback artifact and send/review flow belong to
  [Demo Preview](./demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed).
- **PLAY-33 — Runtime safety:** The public runtime controls only the packaged
  local simulation. It cannot edit project source, accept a Pack, call a
  model/Speech service, drive a real product, read arbitrary DOM/files,
  publish/upload, or consume author approvals. Export declarations and a
  small typed driving example with the published build; do not require a
  remote SDK registry or an authoring SDK session to play a site.
- **PLAY-34 — Presenter help contract:** Runtime capability inspection and
  presenter assets declare the supported stage commands, key bindings and
  help availability for that exact build. Test the declaration against the
  actual handlers. Help in authoring Preview or presenter documentation
  must not dispatch controls or Send. An on-screen H-help mode, its dismissal
  behavior and the source's C/X/P changes require the separate presenter-key
  decision below; this requirement does not override PLAY-4, PLAY-17 or
  PLAY-18.

#### Presenter-key compatibility

Committed source `StageMode.tsx:235–260` uses Right/Left, Z, C-to-clear, and
Esc with no effect, consistent with this specification. The inspected working
source has uncommitted C-to-toggle-cursor, X-to-clear, P-to-pause/take over,
and H-help changes (`StageMode.tsx:60–70,290–339`), with any key consuming and
closing help. Those experiments are not a delivered stable contract.

Retain PLAY-17 and PLAY-18. The Lead and author must separately decide whether
to adopt that key/help proposal, including the tension between no stage
chrome, help overlays and real-input shielding while paused. Do not silently
rename C or let a preview-annotation shortcut change presenter controls.

## Contracts and boundaries

- **Mode selection.** The `mode` query parameter selects stage mode. Narrated
  mode is the default for the hosted site. The render pipeline selects record
  mode. These parameter names are proposals.
- **Clock.** The player reads time from a clock interface. The real-time clock
  serves narrated mode, stage mode, and quick drafts. The virtual clock serves
  preflight and final renders. See
  [ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md).
- **Input.** In stage mode, the player handles the Right arrow, Left arrow, Z,
  and C keys and mouse movement and dragging. It ignores all other input.
- **Ownership.** The player owns cursor state, zoom state, stage steps, and
  annotations. It reads surfaces from packs and the timeline from the
  pipeline.
- **Pack/runtime compatibility.** The published build pins the runtime API,
  accepted Pack hashes and typed state/control schemas under
  [Product Pack format](./product-pack-format.md). A canvas instance ID or SDK
  session/owner epoch is not a runtime edition, action or capture-clock ID.
  App canvas gestures use CHAT-50's validated transport before entering these
  local runtime operations; no second canvas RPC protocol is introduced.

## Failure and recovery

- If a surface throws an error during playback, the player logs it, keeps the
  last good frame on screen, and, in stage mode, lets the presenter move to the
  next or previous step.
- If the audio for a cue fails to load in narrated mode, the player shows the
  captions for that cue and runs its actions on the cue's planned timing. The
  failure is logged.
- If the presenter presses the Left arrow key on the first step, nothing
  happens.

## Acceptance and validation

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| In stage mode, every press of the Right arrow key changes the rendered screen. | Automated test that compares screenshots before and after each press across a sample edition. | Planned |
| One press during an animation runs once after the animation settles; a second press during the same animation is ignored. | Automated key-event test. | Planned |
| Repeated key events (`KeyboardEvent.repeat` is true) are ignored. | Automated key-event test. | Planned |
| The Left arrow key restores the previous settled step's screen exactly. | Screenshot comparison with the step's settled frame. | Planned |
| Stage mode shows no narration, captions, player bar, controls, HUD, or Alt+Tab button, and runs no scripted zoom. | DOM and screenshot test in stage mode. | Planned |
| Zoom scale strictly increases over the first 600 ms after Z is pressed and settles at about 750 ms. | Frame-by-frame test on the virtual clock, sampling every 20 ms. | Planned |
| Zoom runs the same with `prefers-reduced-motion: reduce`. | Test with the media feature emulated. | Planned |
| After a zoom settles, text is re-rasterized at the zoomed scale. | Test that compares edge sharpness of a text sample with an unscaled render at the same size. | Planned |
| Pressing Z doesn't move the cursor. | Cursor position test before and after zoom. | Planned |
| Drawing a rectangle shifts no element's box by any amount and delivers no click to the page. | DOM box comparison and event listener test. | Planned |
| C, zoom-out, and step changes each clear all rectangles; Esc changes nothing. | Automated key-event test. | Planned |
| No cursor position jumps more than 2 px between consecutive frames at the start of a glide, at a zoom boundary, or when easing back to the physical pointer. | Frame-by-frame cursor trace on the virtual clock. | Planned |
| The cursor eases back to the physical pointer in about 220 ms after a scripted glide. | Cursor trace test. | Planned |
| An Alt+Tab glide takes 0.55 × the standard glide duration for the same distance. | Timeline unit test. | Planned |
| An off-screen target is scrolled into view with an eased scroll before the glide starts. | Frame trace test. | Planned |
| A runtime error in stage mode never shows an overlay. | Test that throws from a surface during stage playback. | Planned |
| Prototype rehearsal advances only to visible settled changes and ignores extra input. | Use a two-screen Pack with a field edit and navigation. Verify Right Arrow advances in order, key repeats and presses during transitions do nothing, holds need no timer, and pointer clicks/hover do not reach the preview. Verify Left Arrow, Z, C, and Esc do nothing. | Planned. Focused controller tests cover ordered visible steps, holds and skipped no-ops. Electron covers field edits, four screens, ignored repeat/rapid presses and the pointer shield. |
| Prototype preflight and replay use fresh instances. | Run preflight then rehearsal; verify separate instances and initial state. Enter a value, navigate, and replay twice; verify the initial screen and empty field return, then the reviewed value returns when advanced. Repeat after a later Apply and verify the saved pin remains unchanged. | Planned. Focused tests and Electron cover disposable preflight, a fresh audience and repeated Replay; a later Apply remains open. |
| Prototype failures preserve the last settled screen and expose no audience error. | Reject missing, disabled and ambiguous targets, invalid input, wrong screen, and an action that never settles. Verify expiry at 10 seconds, the cue/action is identified outside the audience view, and no further action dispatches. Force failure mid-run and verify the last settled screen remains; replay starts fresh. | Planned. Focused tests and Electron cover missing targets, a wrong-screen failure, an audience failure and Replay. The remaining failure cases stay open. |
| Generic motion is visible and bounded in an isolated audience stage. | In Electron, observe intermediate pointer frames, release before one click, partial and final Unicode typing, offscreen and obstructed targets, replay/reset, two sizes, key repeats and late actions. Verify preflight has identical steps and no authored coordinates or timing. | Planned |
| Direct Play and F11 fill native display bounds, restore prior author state, and keep canvas sizing aligned. | In packaged Windows Electron, check actual display and content bounds, replay and F11 from windowed and already-fullscreen starts; resize the pane, check scaled targets and pointer alignment, and verify iframe fullscreen requests are denied. | Planned |
| Timed actions follow their words, not the cue start. | Use two actions in one cue and select the second occurrence of a word. Move that word by 600 ms in the fake audio and events. At 30 frames per second, check that only the second start moves by 18 frames. Reject stale, reversed, missing and overlapping choices. Check a hold-only cue and a long final action. | Planned |
| Capture keeps manual playback intact. | Compare a manual run with a silent export of the same pin: ordered dispatches, typed values, destinations and visible state. Slow the encoder and compare intermediate motion and settlement frames. Correct an overlap after typing and verify a fresh initial field and no new Speech call. Run Play, Right Arrow, F11 and Replay after cancellation. | Planned |
| A typed control call validates ID/payload/preconditions and changes only simulation state. | Drive a fixture through the exported contract; reject invalid/unknown controls and assert no source/network mutation. | Planned |
| Pause/resume, reset/replay, beat jump and checkpoint seek never duplicate committed actions or pre-create future state. | Race pause with a committed click, inject a stale callback after reset, and compare checkpoint state/actual action logs across modes. | Planned |
| Published runtime inspection returns immutable snapshots and truthful mode-specific readiness. | Mutate returned state/log values; assert unchanged runtime. Test silent-ready with missing audio and narrated-not-ready with a stale manifest. | Planned |
| A 50 fps frame transaction steps clocks/animations and emits one settled native frame each 20 ms; ordinary playback exposes no capture stepping. | Frame-clock fixture compares audio, animation, cursor, action and screenshot state; reject 19 ms, 21 ms and non-capture calls. | Planned |
| A preview pause returns one coherent frozen image/context, and annotation/resume neither sends feedback nor edits source. | Pause during glide/type/committed click, inspect snapshot timing/state, annotate and resume; assert no Send, repeat action or source write. | Planned |
| The same actual transition sequence reaches the same logical state in narrated, record and stage modes. | Integrated mode comparison with deliberate skipped/reordered action and pre-creation-state mutations; each must fail. | Planned |
| Exported presenter keys/help capabilities match the approved actual handlers without leaking authoring controls into stage mode. | Compare the built declaration/script with real key events. Assert current C-clear/Esc-none and no stage overlay unless a separately approved key/help amendment replaces that contract. | Planned |

## Rollout and compatibility

The player ships inside every site build, so a published edition keeps the
player version it was built with. A new player version reaches an edition only
when the author publishes again.

## Open questions and decisions

1. What zoom scale does Z use in stage mode, and can the presenter change it?
2. How wide is the edge region that starts panning, and how fast does it pan?
3. Should stage mode support a presentation clicker that sends Page Down and
   Page Up instead of arrow keys?
4. Should narrated mode on the hosted site start with captions on or off?
5. Lead: approve the typed runtime/control and checkpoint API before M2/M3.
   Keep source methods distinct from proposed `dispatchControl`, `reset`,
   `seek`, `replay` and `step` additions.
6. Author/Lead: should the committed C-to-clear/Esc contract change to the
   source's working C/X/P/H help proposal? Resolve before changing presenter
   bindings; no such change is approved here.

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md)
and [ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md).
