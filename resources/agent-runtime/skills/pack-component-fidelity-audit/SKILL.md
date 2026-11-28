---
name: pack-component-fidelity-audit
description: Compares source captures with isolated previews and records bounded fidelity results.
---

## One inspection, one repair, one confirmation

Declare the cases up front. For each component, compare every supported
state at every declared profile. For each pattern, compare every reviewed
example by pattern, state, profile, and evidence ID. Include the requested
100% and 125% scales and a narrow profile when the brief provides them.
Check distinct component states against separate reviewed screenshots.

1. **Inspect the full draft.** Build the isolated preview as directed by
   the chat task. Match content shape, theme, viewport, scroll position,
   state, and device pixel ratio. Wait for fonts and layout to settle.
   Use the screenshot comparison tools. A case passes the pixel check
   when at most 1% of pixels differ by more than 8 out of 255 in any red,
   green, or blue channel. Apply the limit per case. Do not resize an
   image or average cases. Check position and size within 1 CSS pixel.
   Masked pixels are left out; the 1% limit applies to the unmasked pixels.
2. **Check what pixels miss.** Compare region nesting and order,
   component placement, form groups and actions, and wizard steps.
   Check the used font face, token values, keyboard focus, icon identity,
   and responsive overflow. Check motion timing and reduced-motion behavior
   separately from stable screenshot states. Record replay defects apart
   from source defects. A source defect does not authorize a redesign.
3. **Repair together.** Group differences by root cause. For each failing
   component or pattern, read the source rules with `browser_component_css`
   (with `state` for a state case) before you change code. Compare the
   winning declarations and resolved custom properties with the Pack's CSS
   and tokens at the `hotspots` areas, then fix the tokens and props and
   rebuild. Fix shared tokens or components before local overrides. Recapture the exact missing state
   or profile rather than substituting another screenshot. Preserve the
   original contrast and hierarchy. Rebuild when source or evidence changes.
4. **Confirm once and finish.** Rerun affected cases and any cases cleared
   by the host. Use the host result for every case: `Matched`,
   `Differences found`, or `Evidence missing`. Stop after this pass. List
   residual gaps by case and explain what evidence would resolve them.
   If the host refuses completion, report the blockers and leave a draft.
   A recorded difference is not a match or library approval.

This bounded verification draws on [Impeccable](https://impeccable.style/)
Audit, Critique, Craft floor, and Polish by Paul Bakaus (Apache-2.0).
