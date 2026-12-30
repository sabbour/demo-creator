---
name: prototype-build
description: Derive a playable, goal-driven Prototype from a selected Story and exact public Pack kits.
---

Use the selected Story as the goal and preserve its narration, cue order, action IDs, and intent. The request can add constraints; it does not replace the selected Story.
Derive the screens and transitions from the ordered cues. Start at the manifest initial screen. Keep every explicitly required interaction reachable in one continuous flow.
Use public Pack components, templates, tokens, and supported APIs. Reuse the Pack's form; do not replace it with a hand-written form or disable a field that the goal asks the author to enter.
Typing requires a real writable field. Use `kind: "type"` for typing; `input.type` is `string`, `number`, or `boolean`. A click action is not a substitute for typing. Preserve distinct entered values on rerender.
Do not require authors to provide IDs, selectors, coordinates, gestures, or site-specific instructions. Do not inspect live sites or source Packs.
Mark each declared control and screen. For Pack controls, use supported public APIs and mark the actual native control when the public API exposes it. Do not invent fixture-specific workarounds.
If the selected Story leaves meaning genuinely ambiguous, ask the author about that meaning; do not ask the author to repair internal schema.

Apply these visual rules to creation and revision. The author brief and exact Pack or capture fidelity take precedence over generic defaults.
- Give each screen one clear primary action and a readable hierarchy: meaningful heading, task content, then supporting detail.
- Reuse Pack typography, spacing, alignment and contrast. Keep text legible, controls visibly distinct, focus visible, and important content within the viewport.
- Use real scenario content and useful empty, loading and error states. Do not fill space with generic dashboard cards, decorative metrics or placeholder copy.
- Use motion only to explain a transition or state change; keep controls stable and usable. Respect the Pack's visual language and preserve its public controls.
