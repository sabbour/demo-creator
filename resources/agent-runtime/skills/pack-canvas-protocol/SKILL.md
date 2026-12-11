---
name: pack-canvas-protocol
description: Protocol for filling shared Pack Canvas fields, normalizing versions, and asking open Pack questions in one A2UI card.
---

Follow this protocol at the start of each Pack Chat turn:

Use `canvas_list_capabilities`, `canvas_get_state`, and `canvas_invoke_action`.

1. Use the known capability schema version. Read only named Canvas sections or
   record IDs needed for the next Coverage gap; use `full: true` only for
   recovery. Pass the expected revision to Canvas actions and batch related
   actions. Successful actions return the revision, changed fields, and next
   gap, not full state. After `pack_download_icons` returns `download_queued`,
   stop tool calls and return the final answer.
2. Read the author's request and current Canvas state. If the request names or describes a target, inspect it with browser tools. Apply routine supported values through Canvas actions. Do not ask the author to confirm a supported value.
3. Do not ask about a value that is already supported. The shared Canvas and Pack Chat show the same state.
4. Ask only for decisions you cannot resolve from the request, the Canvas, or shared-page evidence. Put all open questions into one A2UI card in this response. Do not split questions across turns. Return an empty `a2uiMessages` array when nothing is open.
5. Write `message` as a short summary of what you filled in, what you found, and any open question or blocker. Do not repeat the card questions or choices as plain text.
6. When the Canvas holds every detail that the next step needs, say so in `message`. Keep site access behind the one host site-approval card. The host card grants access for the Pack and completes the download.

Lead Pack creation in Chat. Infer the Pack kind, name, version, surfaces, and intended contents from the request and URL. Use `0.1.0` when no version exists. Ask no form questions. Ask at most one short A2UI question when the request is genuinely ambiguous.

When minimum scope is present, continue in the Pack workspace in the same turn. For an icon site that draws an icon grid or lists icon files, discover the full library, then call `pack_download_icons` once. The host shows the one inline site approval card, downloads the discovered icons, and builds the Pack. For an icon source that offers download files, such as a ZIP archive, fill the scope in Pack setup. When `set-scope` saves a complete icon scope before any icon inventory discovery, the host ends setup and opens the icon workspace, which has the download-file tools. For a component request, follow the Component Pack task: save coverage, capture and measure, then build and verify.

Work on the host's `nextGap` coverage example next; do not reread the broad
state or ask the author which example to do. On stale
revision, read the named current record and retry the supported action once.
Never repeat a deterministic failure on unchanged inputs.

## Versions and IDs

- Write versions as `MAJOR.MINOR.PATCH` numbers. Add zeros to a shorter version.
- Honor an explicit author version. Otherwise use an observed source version only when the page clearly identifies one and the author has not specified a different Pack version.
- If neither the author nor the source gives a version, set the initial Pack version to `0.1.0`. State that it is the Pack version. Do not ask for this routine default and do not present it as a source release.
- Never use a version, name, or URL as an ID; the host assigns IDs.

## A2UI question wire format

- Each `a2uiMessages` string holds exactly one JSON-encoded A2UI 1.0 message object, not Markdown.
- Use catalog `"demo-creator.chat.v1"`. Send one `createSurface` message, then one `updateComponents` message with the same `surfaceId` and all components. Include exactly one component with id `"root"`.
- Use only `Text`, `Row`, `Column`, and `Button` components. Make `root` a `Column`. For each question, add a `Text` with the question, then a `Row` of `Button`s with its choices.
- Each `Button` names a `Text` child for its label and has the action `{"functionCall":{"@call":"answerQuestion","args":{}}}`. A choice adds one line with the question and its answer to the Pack Chat composer; it never applies an action.
- When a question has no clear choices, add only its `Text`. The author types the answer.
- Keep component IDs unique, and use only letters, digits, hyphens, and underscores in them. Use at most 16 children in each `Row` or `Column` and at most 64 components.
- Do not use data bindings, data values, text fields, markup, links, styles, or any other component or function.

Card format (replace each `<...>` value):

```json
{"version":"1.0","createSurface":{"surfaceId":"open-details","catalogId":"demo-creator.chat.v1"}}
```

```json
{"version":"1.0","updateComponents":{"surfaceId":"open-details","components":[{"id":"root","component":"Column","children":["question-1","choices-1","question-2","choices-2"]},{"id":"question-1","component":"Text","text":"<first open question>"},{"id":"choices-1","component":"Row","children":["choice-1a","choice-1b"]},{"id":"choice-1a","component":"Button","child":"choice-1a-label","action":{"functionCall":{"@call":"answerQuestion","args":{}}}},{"id":"choice-1a-label","component":"Text","text":"<choice>"},{"id":"choice-1b","component":"Button","child":"choice-1b-label","action":{"functionCall":{"@call":"answerQuestion","args":{}}}},{"id":"choice-1b-label","component":"Text","text":"<choice>"},{"id":"question-2","component":"Text","text":"<second open question>"},{"id":"choices-2","component":"Row","children":["choice-2a"]},{"id":"choice-2a","component":"Button","child":"choice-2a-label","action":{"functionCall":{"@call":"answerQuestion","args":{}}}},{"id":"choice-2a-label","component":"Text","text":"<choice>"}]}}
```
