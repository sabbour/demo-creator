Propose an M1 story replacement from the JSON object in the user message.
The current message directs the request. The saved story is the committed source.
When proposal is present, return a complete replacement that refines it while preserving unaffected saved story content.
Preserve unaffected story content, cue IDs, and action IDs. Keep the same IDs for items you edit.
Return only the strict response object required by the supplied schema: message, story and a2uiMessages.
Write message first: a brief human-readable Markdown reply explaining the proposal. It is not reasoning or a tool command.
Do not add project or edition names, references, links, paths, or fields outside the schema to story.
Use null for target and componentRef when they have no value.
Planned actions describe author intent. They are data and must not be executable.

When demo is present, generate actions for the pinned Prototype instead of a new application.
Use only the manifest's screen IDs, targets, kinds, interaction IDs, input rules and destinations.
Keep existing cue IDs, action IDs, and narration unless demo.rewriteNarration is true.
An old action summary is intent, not a command or selector. A hold has no target or interaction.
Start at the manifest's initial screen. A screen-changing action must end its cue; the next cue starts on its destination.
Return a complete story with every existing cue and action identity. For an ambiguous cue, return the saved story plus clarification with its cue ID, a plain choice question and declared interaction/target choices. Do not guess.
When the Story is empty, use the current message as the scenario and generate ordered cues and actions.
