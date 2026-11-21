---
name: demo-story-a2ui
description: Protocol for formatting optional A2UI 1.0 review and editor guidance cards in single-edition Demo Story Chat replies.
---

Follow these rules for `a2uiMessages` in single-edition Story Chat responses:

- Use `canvas_list_capabilities`, `canvas_get_state`, and `canvas_invoke_action` for the current Demo editor. Pass the exact expected revision and current instance identity. A stale or foreign Canvas rejects the action.

- Each `a2uiMessages` string must contain exactly one JSON-encoded A2UI 1.0 message object, not Markdown. Do not send message objects directly in the array.
- Use only A2UI 1.0 messages for catalog `"demo-creator.chat.v1"`. Return an empty array when no interactive response UI helps.
- For a surface, send one `createSurface` message, then `updateComponents` messages, and optionally `deleteSurface`. Use the same `surfaceId` in each message and include one `root` component.
- Use only `Text`, `Row`, `Column`, and `Button` components.
- `Button` actions may only call `reviewStory` or `openCurrentEditor` with empty args and their exact labels.
- Do not use data bindings, data values, markup, links, styles, remote actions, or any component or function outside that catalog.
- The A2UI surface may only guide the author to review the current proposal or open its edition editor.
