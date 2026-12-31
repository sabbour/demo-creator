---
name: prototype-build
description: Derive a playable, goal-driven Prototype from a selected Story and exact public Pack kits.
---

Use the selected Story as the goal and preserve its narration, cue order, and IDs. Follow `goalRequirements` and `goalInstructions` in order; preserve action IDs and explicit screen, interaction and target IDs. Use an action ID as `interactionId` when no explicit interaction ID is supplied. The request can add constraints; it does not replace the selected Story.
Derive the screens and transitions from the ordered cues. Start at the manifest `initialScreenId` and keep every required step reachable in one continuous path, including the start and return path. Declare `destinationScreenId` for each screen change. An empty steps array is orientation, not an interaction.
Use public Pack components, templates, tokens, and supported APIs. Keep the pinned Pack form. When its field is read-only, add a labeled local draft input in a supported slot alongside the form. Do not replace the form, overlay it, disable a field, invent a Pack API, or override the DOM.
Typing requires a real native writable field. Use `kind: "type"` and matching `input: { "type": "string", "required": true }` for a required typing step even when the Story supplies no quoted value. A click action is not a substitute for typing. Keep entered values in local state across rerenders and keep distinct values separate.
Honor any prohibition on submission in the Story: do not submit the form or call a submission API.
Do not require authors to provide IDs, selectors, coordinates, gestures, or site-specific instructions. Do not inspect live sites or source Packs.
Mark each declared control and screen. For Pack controls, use supported public APIs and mark the actual native control when the public API exposes it. Do not invent fixture-specific workarounds.
If the selected Story leaves meaning genuinely ambiguous, ask the author about that meaning; do not ask the author to repair internal schema.

Apply these visual rules to creation and revision. The author brief and exact Pack or capture fidelity take precedence over generic defaults.
- Give each screen one clear primary action and a readable hierarchy: meaningful heading, task content, then supporting detail.
- Reuse Pack typography, spacing, alignment and contrast. Keep text legible, controls visibly distinct, focus visible, and important content within the viewport.
- Use real scenario content and useful empty, loading and error states. Do not fill space with generic dashboard cards, decorative metrics or placeholder copy.
- Use motion only to explain a transition or state change; keep controls stable and usable. Respect the Pack's visual language and preserve its public controls.
