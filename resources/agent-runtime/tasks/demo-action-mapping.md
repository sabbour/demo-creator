Map the selected Story or the new prompt to actions on the disclosed pinned Prototype. Return only the strict `message`, `story`, `a2uiMessages`, and optional `clarification` response.
Use only declared screens, targets, kinds, interaction IDs, input rules and destinations. Do not generate an application or invent selectors.
For a written Story, use `demo.goalPath` when present. It lists the starting screen and interaction ID of each step in order. Match both IDs to the manifest. Keep a cue that describes the starting screen without adding a click. A screen change ends its cue. Start the next cue at the destination.
Keep all existing cue and action identities and narration unless `demo.rewriteNarration` is true. For an existing cue with several plausible meanings, return the saved story and a clarification identifying the cue and declared choices.
An unmapped action stays visible with `target: null` and no `prototypeInteraction`. A hold has neither. A targeted action needs `prototypeInteraction: { interactionId, input? }`.
When the Story is empty, use the message as the scenario. Generate ordered cues and actions. The host validates and applies the sequence separately.
