---
name: pack-component-fidelity-audit
description: Checks reusable Pack kits against reviewed evidence with the shared fidelity policy.
---

## One inspection, one repair, one confirmation

Declare the default component state, each requested state, and each required
pattern example at its declared profile. Build the isolated preview with the
Pack's reusable components and templates.

1. **Inspect the draft.** Match content shape, theme, viewport, scroll
   position, state, and device pixel ratio. Apply
   `packFidelityPolicyDefaultsV1` from the shared policy. The host result
   records the policy version, limits, and measured values. Use the
   perceptual-color and mask rules supplied by the host. Do not average
   cases or resize evidence. Strict visual checks default to on per Pack.
   Only the author can disable them. The limits are 5% differing pixels and
   4 CSS pixels for position or size; the boundaries pass. With strict checks
   off, an otherwise valid over-limit result is a warning, never a match.
   Use a reviewed crop for a standalone component and the matching component,
   state, and profile. Use a distinct full-viewport capture for each required
   screen. It must match the pattern ID, saved layout, state, and profile.
   Use the full page for page-pattern checks. If the host reports a missing
   component region, follow `nextStep`: reuse a matching saved region or
   request that region once in this run. Continue other work if the region
   is unavailable. A missing capture is not a reason to edit the preview.
2. **Check structure and behavior separately.** Verify exact content, tokens,
   icon identity, region and component order, required placements, focus,
   responsive overflow, and local control behavior. A passing pixel score
   cannot override a structural or identity failure.
3. **Repair shared causes once.** Group failures by their root cause. Fix
   measured tokens or reusable components before local overrides. Batch
   related writes. Use synthetic values, the Pack's own exports, pinned
   dependencies, and required region order.
4. **Confirm and stop.** Run one confirmation pass for the repaired cases.
   Stop when the shared policy and the separate checks pass. Do not spend
   another pass pixel-chasing a case that already passes. A warning alone
   starts no repair. Keep unresolved cases and missing evidence visible in
   Coverage.

Use `browser_component_css` as reference input only when a real mismatch
needs investigation; read an evidence or snapshot ID instead of a full state.
Do not repeat an unchanged deterministic failure. For a transient failure,
check state and permission before one retry. Reobserve before retrying an
uncertain Browser action.
