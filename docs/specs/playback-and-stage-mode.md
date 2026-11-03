# Specification: Play a demo in narrated, record, and stage modes

**Status:** Proposed.

This specification is for contributors who build the Demo Creator player: the
web runtime that the hosted site, the preview, and the film capture all use.
It defines the three playback modes and the motion rules that apply to all of
them. Nothing in this document is implemented. The frame-driven motion model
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

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md)
and [ADR 0006](../architecture/decisions/0006-frame-driven-zoom-and-virtual-cursor.md).
