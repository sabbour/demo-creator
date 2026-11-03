# ADR 0006: Drive zoom and cursor motion from frames on a virtual clock

**Status:** Proposed.

## Context

The site and the film must show the same smooth motion: eased cursor glides
that start where the cursor is, eased zooms that carry the cursor with the
content, and crisp text after a zoom settles. The final film is rendered frame
by frame at 50 fps, and preflight must check drift under 100 ms and cursor
jumps of 2 px or less. In stage mode, a presenter's zoom must run even when the
operating system asks for reduced motion.

Decision drivers:

- Identical motion in real-time playback and frame-by-frame renders.
- Measurable motion: every frame's cursor position and zoom scale is known.
- Crisp text and icons after zoom.
- Independence from the operating system cursor and motion settings.

## Options considered

1. **CSS transitions and the operating system cursor.** Simple to build, and
   the browser handles easing. Transition timing follows wall-clock time, so
   frame-by-frame renders can't step it exactly; `prefers-reduced-motion` can
   disable it; the operating system cursor can't be recorded or moved
   reliably; and a scaled layer can stay blurry.
2. **Zoom in video post-processing.** Render at full size and crop or scale in
   FFmpeg. This keeps the player simple, but zoom appears only in the film, not
   on the site or in stage mode, and scaled frames lose sharpness.
3. **Frame-driven animation on a clock interface, with a virtual cursor.** The
   player computes cursor position and zoom scale for each frame from a clock
   that is either real time or virtual time. The cursor is an element the
   player draws. After a zoom settles, the player re-rasterizes at the new
   scale. This needs a custom animation loop and cursor, and every animated
   property must read the clock.

## Decision

Choose option 3. All choreography motion, including cursor glides, scrolls,
zooms, and Alt+Tab, is computed per frame from a clock interface. The
real-time clock drives narrated mode, stage mode, and quick drafts; the
virtual clock drives preflight and final renders. The player draws a virtual
cursor and transforms its position with zoomed content. Zoom uses
`easeInOutCubic` for about 750 ms, ignores `prefers-reduced-motion`, and
re-rasterizes after settling. In stage mode, the virtual cursor follows the
physical mouse and eases back to it after a scripted glide. Details are in
[playback and stage mode](../../specs/playback-and-stage-mode.md).

## Consequences

- The site and the film share motion code, so gates that check one apply to
  the other.
- Every frame's cursor position and zoom scale can be traced, which makes the
  drift and cursor-jump gates measurable.
- The player can't rely on CSS transitions or animations for choreographed
  motion; any surface animation that doesn't read the clock is a defect.
- Re-rasterizing after zoom costs a short layout and paint, which must not
  show as a visible jump.

## Related decisions

- [ADR 0001: Compile one story source to the interactive site and the film](./0001-single-source-story-compiles-to-site-and-film.md)
- [ADR 0003: Treat deterministic gates as authoritative](./0003-deterministic-gates-are-authoritative.md)
