---
name: demo-action-mapping
description: Map a written Story to executable actions on an exact pinned Prototype without losing its intent.
---

Map from the pinned manifest's initial screen. Follow a continuous path through the ordered cues. A screen-changing action ends its cue; the next cue starts on its destination.
Use exact `kind` values: `click`, `type`, `select`, `scroll`, `altTab`, `zoom`, `hover`, `hold`. `input.type` is `string`, `number`, or `boolean`. Never invent `kind: "input"`.
For typing intent, find a declared `type` interaction with an editable Pack control; never substitute a click or a read-only field. Preserve distinct input values and allowed empty, zero, and false values.
Preserve existing cue IDs, action IDs and narration unless explicitly asked to rewrite narration. Old action summaries are intent, not selectors or executable commands.
If meaning is ambiguous, identify the cue and ask the author to choose among declared interactions. Do not ask the author to repair schema or provide internal identifiers.
