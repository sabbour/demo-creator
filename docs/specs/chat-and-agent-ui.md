# Specification: Steer demos through chat with A2UI cards and canvases

**Status:** Proposed for the user-directed revision in CHAT-40 through CHAT-54:
one-step sending, editor-local diffs, A2UI protocol support, a three-panel
workspace, dynamic canvas/session integration, bundled skills, a skills
marketplace, local voice dictation, and the app-wide Fluent UI 2 migration.
The author requested these behaviors; they are not implemented by this
document. The previously approved bounded M1b foundation
is implemented in the current worktree. Its acceptance evidence remains
historical evidence for that version, not for this revision. The wider
future-canvas, session-routing, agent-visibility, skill, and marketplace
designs remain Proposed. The Chief Director across active projects is a
separate Proposed next-authoring-milestone item, not M1/M1b closeout work.

This specification is for contributors who build Demo Creator's chat
interface: the conversation with the Demo Creator agent, the agent-generated
UI inside the conversation, the canvases beside it, and the visibility of
background work. The [approved roadmap](./milestone-roadmap.md#m1b--chat-and-canvas-authoring)
places the M1b foundation after M1 and before M2. The bounded decisions are
accepted in ADR 0008; this does not approve the full future design. M1 supplies
the structured editors. This document defines the M1b implementation contract,
not evidence of implementation or verification. The scoped decision and wider
proposal are recorded in
[ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).

Use the [M1/M1b completion plan](./milestone-roadmap.md#m1m1b-completion-plan)
as the authoritative remaining-work sequence. It separates the requested
current authoring changes from the specification-only session/skills
follow-on proposals. Existing baseline evidence does not accept the current
renderer candidate or the new multi-edition contract.

## Problem and goals

Authors describe what they want in their own words: "make the Flex part
simpler", "zoom sucks in stage mode", or "show me the tech link". With only
structured editors, the author must find the right screen, cue, and field for
every change. With text-only chat, the agent can't show a choice, an approval,
a before-and-after still, or a progress bar, and the author can't see what the
agent changed. In earlier hand-built work, the author also couldn't see
background work ("I don't see the sessions"), and workers went idle without
anyone noticing.

Goals:

1. Chat is the primary way to steer a demo, and the structured editors stay
   available. Both change the same story model.
2. Every change made from chat is a reviewable diff that the author can undo.
3. The agent can show rich, safe UI in the conversation without sending code.
4. The agent and the author can work in the same persistent editors.
5. Actual agent and subagent work is visible in Chat and elsewhere. The
   interface reports only events and identities that the runtime supplies.

## Non-goals

- Chat doesn't replace the structured editors or bypass their validation.
- The chat client never runs code that an agent supplies.
- Chat doesn't change gate results. See
  [Quality gates](./quality-gates.md).
- The first version doesn't expose the Demo Creator agent to other tools. See
  the open questions.
- Voice input is dictation only: no wake word, always-on listener, spoken
  command execution, voice cloning, or text-to-speech. This revision changes
  resource/navigation presentation to Fluent UI 2, not their product scope.
- The proposed skill marketplace is for skills only. It is not a general
  plugin or agent-app marketplace and does not add permissions to a skill.

## Intended behavior and requirements

Requirement IDs use the prefix `CHAT`.

### M1b foundation and later capabilities

M1b adds a chat panel and a persistent canvas host for the existing M1 project
and edition editors, references, and planned story, cues, and actions. Reuse
those editors as canvas contents, not as a second model or a parallel editing
implementation. The host supplies instance identity, validated declared actions,
saved context, and shared updates from the author and agent.

This section records the approved implementation contract for the existing M1b
baseline. The proposed revision below explicitly replaces its preview-confirm
send flow, chat-only diff placement, and native-card-only limit. Other M1b
save, isolation, and persistence rules remain unchanged. The baseline takes
precedence over the broader requirements below where their scope differs.
M1b chat requests changes to one selected edition's story; it is not a
general-purpose agent or question-answering service.

The initial cards offer suggestions and choices, display pending approval
requests, and deep-link to a named editor and selection. Cards are transient
controls; the project store, not a card or transcript, owns the saved source.
Approval cards display app-held requests under CHAT-14; a card alone cannot
authorize an action. In M1b, approvals cover outbound model consent and local
candidate acceptance only. There are no callable external operations.

Only the existing M1 authoring content belongs in the initial canvas catalog.
M1b includes no playback, waveform timeline, capture browser, Pack Builder,
film player, or publishing. The broader catalog below is a proposal for later
capabilities, not a prerequisite for M1b. Add each canvas and action only when
its underlying capability is delivered; M2 introduces the first playable
preview. Model-based triage, the full card catalog, background-job monitoring,
and extension support are not required to complete this foundation.

- **CHAT-32:** The author can open each M1 editor from navigation without
  sending a message or connecting an agent. Chat and navigation open the same
  editor content and stable project, edition, and item identifiers. Keyboard
  users can open, select, edit, save, and close a canvas, with labelled controls
  and visible focus. Closing a canvas returns focus to its invoking control.
  At supported desktop widths, primary controls remain visible without
  page-wide or canvas-content horizontal overflow. At 720 CSS pixels or less,
  Chat sits below the canvas; above 720 CSS pixels, it sits beside the canvas.
- **CHAT-33:** Save conversation history, committed project edits, and canvas
  context: provider and canvas type, instance ID, owning session ID, project
  and edition IDs, selected item IDs, and the last known source version.
  Keep app domain IDs separate from SDK canvas and session IDs. Reconcile
  restored instances with the owning session's durable `openCanvases` state;
  do not store transient iframe URLs. Reopening restores context without
  regenerating the project, replaying mutations, or replaying approvals.
  Historical approval controls are inactive; a new action requires a current
  app-held request. This session-owned extension is Proposed; the current
  M1b metadata does not yet store the owner session ID.
- **CHAT-34:** Direct edits and agent changes use the same typed operations,
  project validation, and save boundary. Manual edits keep the M1 dirty/save
  flow; each keystroke need not create a change set. Validate target IDs and
  source revision before applying an agent change set atomically. Reject
  invalid, stale, or partially generated changes without overwriting saved
  work. Show the failure and require refresh or a revised change set before
  retrying.

#### Consented outbound request

The per-send preview and confirmation below describe the implemented baseline.
CHAT-40 replaces those steps in the proposed revision. It does not remove
Apply, clean-save requirements, exact payload binding, or SDK isolation.

- **CHAT-35:** Keep M1 **Generate draft** separate and description-only: only
  the saved `project.description`, fixed app instructions, and the M1 response
  schema enter that request. Clicking **Generate draft** posts a visible chat
  message for the request with a separate disclosure line whose exact text is
  `project description only`, then starts one request immediately without a
  confirmation dialog. Keep the result as a reviewable candidate; only
  explicit **Apply** saves it, and **Discard** leaves saved data unchanged.
  M1b chat is a separate, explicitly consented request
  path. Its only variable model input is the JSON object
  `{ "message": authorMessage, "story": selectedEdition.story }`, serialized
  once as the user prompt. The selected story is the minimal context for this
  whole-story editing operation. Do not add project or edition names,
  descriptions, reference records or `referenceIds`, other editions, media,
  file contents, filesystem paths, canvas metadata, or conversation history.
  Literal text already inside the message or story, including an action
  target that contains a URL or path, is sent only as part of that exact
  consent preview; never resolve a target, fetch a link, attach a file, or
  expand a reference into context.

  Require a saved, clean project before preparing a chat request. Offer Save
  or Cancel for dirty edits; do not silently save or discard them. Show the
  selected model and edition locally, the complete serialized prompt, and the
  fixed app instructions and response schema before sending. The author must
  explicitly choose **Send this message and story** for each request.
  Cancelling sends nothing. Any redaction or transformation must happen before
  this preview, never after consent.

  The main process holds the prepared prompt and its request ID. Bind consent
  to the exact prompt, instructions, schema, model, selected project/edition,
  and saved project version. Before `sendAndWait`, recheck the project,
  edition, model, and on-disk version; reject changed details and require a new
  preview. Consume the consent once. Editing the message, switching project or
  edition, changing model, cancelling, or reopening invalidates it. A retry
  requires fresh consent; there is no automatic resend.

  Allow one outstanding chat request/candidate in the workspace. Discard it
  before preparing another. Use the existing workspace-busy protection during
  a send or save; reject duplicate sends and context changes while busy.

- **CHAT-36:** Use the same official `@github/copilot-sdk`, stored-user sign-in,
  live model list, and selected model as
  [ADR 0010](../architecture/decisions/0010-m1-electron-and-copilot-sdk.md).
  Check stored-user sign-in and the live model list automatically at app
  startup. Use the Copilot product icon on Copilot-specific surfaces instead
  of a generic Fluent bot icon. Do not replace GitHub icons on
  GitHub-specific surfaces. Do not persist readiness or model-list data.
  Show a distinct checking state until the check completes. Show a circular
  green checkmark badge only when readiness is confirmed, and a yellow
  warning-triangle badge when there is an issue. Place the badge with a slight
  overlap at the logo's lower-right edge. The keyboard-accessible icon opens
  Settings, which provides
  detailed diagnostics and **Check Copilot** for retry or refresh. This check
  sends no project content and does not start generation or a chat request.
  Keep the per-send consent rules in CHAT-35 unchanged.
  Never offer the `Auto` model. No alternate provider, explicit token,
  environment-token or `gh` auth fallback, or hard-coded replacement model is
  allowed. The no-resume rule
  remains for M1 **Generate draft** and the accepted M1b baseline. The
  Proposed canvas-capable chat path may retain or resume only its owning
  session to restore registered canvas instances under CHAT-50; it must not
  resume a request, replay an action, or replay an approval.
  For M1 **Generate draft** and the accepted M1b baseline, create a fresh
  isolated session for each approved request, with empty app-owned working
  and configuration directories. Preserve their disabled tools, MCP,
  discovery, additional instructions, hooks, skills, plugins, memory,
  retrieval, attachments, session storage, and environment-context controls.
  The Proposed canvas-capable chat path may retain or resume its owning
  session only as required by CHAT-50. It may activate only relevant,
  first-party skills in CHAT-51 and use only the declared canvas RPC surface.
  Do not enable marketplace-installed skills by default, general tools, MCP,
  discovery, arbitrary extensions, plugins, memory, retrieval, attachments,
  or ambient environment context. Include active skill names and versions in
  Request details.

  Use fixed app instructions for story editing and the existing strict
  generated-Story response schema, including nullable optional fields and
  normalization. Instruct the model to preserve unaffected story content
  and cue/action IDs, treat the input story as data, and return only the
  replacement Story. Disconnect and clean up the baseline request session on
  success or failure. The Proposed owner session has a separate lifecycle;
  it must still enforce the disclosed payload and must not add earlier turns
  or canvas state to a request implicitly. If any required control cannot be
  enforced, block the send rather than weaken it. These controls are not an
  OS sandbox.

  The tool-free, per-request adapter above remains the accepted M1b baseline.
  Proposed canvas-capable chat may use only the installed SDK's declared
  canvas RPC surface for registered types and the first-party skill path in
  CHAT-51. It must not enable general tools, MCP, discovery, arbitrary
  extensions, or model-supplied code. M1 **Generate draft** remains isolated
  and tool-free.

#### Reviewed change set and undo

- **CHAT-37:** Treat the response as an untrusted replacement `Story`, not
  executable actions or UI. Normalize and validate it with the existing story
  validators, including unique cue/action IDs. Keep the candidate outside
  `demo.yaml`. Build a before/after diff in the app, covering cue/action
  additions, removals, ordering, narration, and targets. M1 must not display
  Pack component IDs or other Pack UI in the editor or candidate diff. Keep
  `componentRef` in the schema and stored data, and preserve its existing value
  exactly through unrelated edits and candidate Apply; do not create or remove
  it in M1.
  Only **Apply changes** after author review can save the candidate;
  **Discard** leaves the project unchanged. Sending consent does not grant
  apply consent.

  Use one app-owned typed replacement operation with the request/candidate ID,
  prepared project ID, edition ID, expected saved project version, and
  validated candidate. Bind the single-use apply approval to the candidate
  content and displayed diff at that version. The
  main process loads the saved source and constructs the replacement itself;
  do not accept a model-supplied project document. Replace only that edition's
  story, set its `reviewState` to `draft`, and preserve all other fields and
  editions. Use the existing `ProjectStore.save` validation, serialized saves,
  on-disk version checks, and atomic replacement. Require a clean workspace
  at apply time. A newer manual edit or save makes the comparison stale;
  require a fresh diff and explicit acceptance at the new revision. If the
  selected story changed, generate a new candidate with fresh send consent.

  After successful save, update both editor and chat views and create one
  in-memory undo record containing the previous story and review state and
  the returned saved version. **Undo changes** uses the same validated save
  path and restores those values only if that exact version is still current
  and the workspace is clean. A later edit/save, reload, close, or project
  switch invalidates this one-step undo; explain that it is no longer
  available instead of overwriting newer work. No persistent undo stack,
  dependent-change rollback, or per-field agent operation language is needed.
  Marking a saved story reviewed remains a separate M1 author action.

#### Native cards and canvas actions

CHAT-38 describes the implemented native cards, not an A2UI implementation.
CHAT-42 and the bounded protocol contract below replace that limit in the
proposed revision. The proposed canvas/session bridge is defined by CHAT-50;
it does not make A2UI itself a canvas-session protocol.

- **CHAT-38:** Build the initial cards from app-owned components and typed
  data: a choice to review or cancel a send, a send-consent card, a candidate
  diff with Apply/Discard/Undo controls, and an editor deep link. The app
  creates these cards from its own request state and validated story result;
  the model supplies no card layout, markup, script, function name, or tool
  call. Render text as escaped text. Unknown card kinds or invalid bindings
  fall back to inert text. Approval IDs refer only to live app-held requests,
  are single-use, and become inactive if their bound details change or their
  request is discarded. No A2UI wire protocol, third-party renderer, SDK canvas
  renderer, plugin loader, or generalized tool dispatch is required for M1b.

  The accepted M1b baseline uses the closed canvas types `project`,
  `references`, and `edition`, reusing the matching M1 editors. It keeps at
  most one instance per project/type and, for edition canvases, edition ID.
  One active canvas with a list of open instances is sufficient; split panes
  are not required. The Proposed registered catalog may allow multiple
  instances where the type declares them. Each instance has its own stable
  ID. The host declares
  typed open, select, and close actions using stable instance, edition, cue,
  and action IDs, never item positions. Validate IDs against the current
  project. Selecting a card link opens the same editor/selection as navigation;
  agent-suggested changes are labelled as suggestions until applied.
  Direct editor saves and accepted agent replacements share CHAT-34's save
  path. Cards cannot create resources, open external URLs, capture, play,
  publish, or invoke the existing manual reference-opening action.

  For the Proposed canvas-capable chat path, use only registered canvas types
  and their declared actions. Agent actions do not automatically become UI
  buttons. The app maps validated declarations to its own Fluent UI
  components. User actions return typed, validated data to the owning session;
  they do not grant Apply, Undo, or external-action authority.

#### Local persistence and save ordering

- **CHAT-39:** Keep `demo.yaml` at the M1 schema version, with no chat,
  canvas, consent, or candidate fields. Store conversation history and canvas
  metadata in a separate schema-version-1 JSON record under Electron's
  app-owned user-data directory, outside all SDK working/configuration
  directories. Key the record by the canonical project-file path and project
  ID; moving/copying a project need not transfer its UI history.

  Persist local message IDs, roles, text, timestamps and request/outcome
  labels, plus open canvas provider/type/instance IDs, owning session ID,
  active instance, stable selections, domain project/edition/document IDs, and
  the last known project version. Do not store a transient renderer or iframe
  URL. No
  auth data, live consent grants, candidate bodies, or undo records are
  persisted. Never turn restored history into a model conversation or add it
  to a generation payload. Validate metadata on read, render stored text
  inertly, and make historical controls inactive.

  Write metadata through a serialized, validated sibling-file replacement.
  For apply/undo/manual project saves, commit `demo.yaml` first, then update
  UI history/metadata with the returned version. If the project save fails,
  leave saved source and review state unchanged, keep the candidate or manual
  edits visible, and do not record a successful apply. If the project save
  succeeds but metadata saving fails, report **Project saved; chat and canvas
  state not saved**, retain the current UI/undo state in memory, and offer a
  metadata-only retry. Do not roll back the committed project, replay the
  operation, or make the project dirty merely to repair metadata. If close is
  requested while metadata is not saved, offer **Retry save and close** or
  **Cancel**; never discard pending metadata. If an external project change
  blocks that save, keep the window open so the author can cancel, reload the
  project, and recover the metadata without overwriting the external YAML.

  After restart or an interrupted two-file save, load and validate
  `demo.yaml` as the authority. Restore only canvas targets that still exist.
  Reconcile durable canvas entries with the owning session's `openCanvases`
  state. Reconnecting and reopening the same instance must not create a
  duplicate. Do not replay an action, write, request, or approval during
  restoration. Adding owner-session identity requires a versioned,
  backward-compatible metadata change; choose the target metadata version
  before implementation. Metadata without an owner session remains
  historical and does not trigger a new session or action.
  A metadata/project version mismatch makes old outcomes historical, not
  proof of an applied change; show a recovery notice and never replay writes
  or SDK requests. Missing or corrupt metadata starts an empty history and
  default editor with a notice, without rewriting the valid project.
  Pending requests become interrupted/inactive after reopen. Metadata-only
  changes must not reset review state or trigger a project save.

### Proposed chat revision

All requirements in this section are **Proposed**. Their acceptance checks
are **Planned**. They take precedence over the baseline only for the behaviors
they explicitly replace.

#### One-step send and keyboard

- **CHAT-40:** In Interactive mode, selecting **Send** or pressing Enter sends
  the current message once. There is no separate **Review message** or
  **Send this message and story** approval. The composer always identifies
  the selected edition, live selected model, mode, and included context:
  **Message + saved story**, with a count of explicitly selected resources
  when the resource capability exists. An expandable **Request details**
  view exposes the exact prepared prompt, fixed instructions, response
  schema, model/settings, and any prepared attachments. Opening that view is
  optional and never grants permission to apply changes.

  Retain the exact `{message, story}` variable input when no resources are
  selected. Keep M1 **Generate draft** description-only and follow the
  visible-chat disclosure and immediate-send behavior in CHAT-35. Selected
  resources follow `PIPE-RESOURCE-9` through `15` in the
  [resource proposal](./demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed);
  selection alone sends nothing. Video analysis must finish as a reviewable
  evidence artifact before the author can select its evidence for a story
  request. **Send** does not start video extraction or an Azure Speech call.
  Do not attach history, canvas state, unselected resources, unselected
  fetched metadata, unselected or unreviewed page content, paths, or ambient runtime
  context.
  Inspect details must describe the payload actually sent, not a reconstruction
  from later edits.

  If a request explicitly includes a URL reference, the first **Send** starts
  local page capture or presents current reviewed evidence for public and
  authenticated pages. Show a request-scoped activity such as
  **Reading Azure portal page…** and a
  **Cancel** action. Do not call the model yet. After the author reviews the
  exact redacted capture, require **Send with reviewed page** to dispatch the
  model request. Cancel stops capture, deletes unredacted temporary data, and
  sends nothing. Show the capture timestamp when reusing reviewed cached
  evidence, and offer **Refresh** when it is stale.

  If a model response asks to read another URL reference, show a suggestion.
  Do not start a browser capture or follow-up request from the model response
  alone. The author must choose the reference, review its capture, and confirm
  the follow-up Send.

  Interactive chat uses one SDK model call with bounded response streaming.
  The stream may display only the Markdown `message` field after a bounded
  parser identifies it in the root assistant response. Do not display raw
  JSON, partial Story data, or partial A2UI data. The final response remains
  authoritative. Create a candidate only after the complete response passes
  the response schema and Story validation. Validate each A2UI message
  separately; suppress an invalid A2UI surface without rejecting an
  otherwise valid Story candidate. Activate only a surface that passes
  A2UI validation.

  Consume only SDK `assistant.message_delta` events whose `messageId` matches
  the active root response. Ignore tool, subagent, and reasoning events.
  Bind each app-owned event to `requestId`, `projectId`, `projectVersion`,
  `editionIds`, and a per-request `sequence` that starts at 1. Event types are
  `start`, `delta`, `complete`, `error`, and `cancelled`. The renderer
  subscribes through `onChatStream()` and removes the listener when it no
  longer needs events. **Stop** uses the existing `cancelChatRequest` path.
  A request has a 120-second deadline. Suppress late events after completion,
  cancellation, failure, or a stale project change.

  M1 **Generate draft** uses the same bounded Markdown stream and response
  envelope, but remains description-only. The model receives only the
  project description, fixed draft instructions, and Story schema in one
  call; it receives no selected resources, prior chat, or other project
  context. The candidate remains unavailable until its complete Story passes
  validation. A Markdown link opens only after an explicit click through the
  trusted external-link action, and only for an HTTP(S) URL with no embedded
  credentials.

  A Send gesture authorizes only one request. For requests without URL
  references, main prepares an immutable snapshot and
  dispatches it within the same operation, after checking the
  model/settings, canonical project path/ID, edition, clean saved revision,
  and any selected resource bytes. The renderer cannot grant a reusable
  consent ID or change a prepared payload. A stale snapshot sends nothing:
  show the changed context and require another deliberate Send. Do not add a
  confirmation dialog to a normal valid send. Page-capture review is
  the only extra preflight. Keep Save or Cancel for dirty
  project edits; after Save, return to the composer without sending
  automatically. Cancel preserves the message and edits.

  Enter sends only from the focused composer, without Ctrl, Alt, Shift, or
  Meta. Ctrl+Enter inserts a newline; Shift+Enter also inserts a newline.
  While IME composition is active, Enter commits text and never sends.
  Ignore composing events, the legacy composition key code 229, and key
  repeats. Enter in a popup selects its focused option instead. Empty or
  whitespace-only text, missing edition/model, unsupported selected context,
  recording/transcription, or an active request blocks Send with a specific
  reason. Preserve the draft on preflight/send failure. Allow one outstanding
  request or candidate, as before; review or discard the candidate before
  sending another request.

  While a request runs, the circular Send control becomes **Stop response**.
  Stop requests SDK cancellation and marks the request abandoned immediately;
  late results cannot create a candidate or execute a UI action. Disconnect
  and clean up even if cancellation fails. Data already sent cannot be
  recalled. No automatic resend, retry, or model substitution is allowed.
  A retry is a new deliberate Send with current disclosed context.

#### Proposed edits in the editor

- **CHAT-41:** On a valid response, open the selected edition's existing editor
  in **Proposed changes** mode. Place the diff on the actual cue/action fields
  and ordering rows, not only in chat. Keep the saved source and unsaved author
  buffer separate from the candidate. Do not write proposed text into normal
  editable fields as if it were already saved. Chat may show a short summary,
  change counts, and **Review in editor**, but it is not the sole review UI.

  Use the following host-owned diff vocabulary in the editor and its legend:

  | Difference | Visual code | Required content |
  | --- | --- | --- |
  | Added cue, action, or value | Green treatment, plus icon, `+ Added` label | Complete new value at its proposed location |
  | Removed cue, action, or value | Red treatment, minus icon, `− Removed` label | Complete old value at its former location; keep a review-only row even if the candidate omits it |
  | Changed field | Amber treatment, edit icon, `Changed` label | Clearly labelled Before and After; removed text uses red `−`, inserted text green `+` |
  | Moved cue or action | Amber treatment, move icon, `Moved` label | Old and new order, linked by stable item ID; do not imply deletion/recreation |

  Cover narration, action kind/summary/target, additions, removals, and
  cue/action ordering. Show empty values explicitly. Use stable IDs, never row
  position, to match source to candidate. Expose all changes before Apply,
  including items outside the current selection. Changes that are both moved
  and edited carry both labels. Use word/line highlights for text and
  field-level Before/After for structured values; raw YAML is not the primary
  authoring view. M1 must not display Pack component IDs, Pack fields, pickers,
  badges, or other Pack UI in the editor or diff. Keep existing `componentRef`
  values in storage and preserve them unchanged across candidate review and
  Apply.

  Use a document-first reading state inspired by Microsoft Loop. Keep story
  content primary and reveal row-level editing controls on pointer hover or
  keyboard focus. Do not make controls hover-only: every control must be
  keyboard reachable and show visible focus. Keep essential review actions
  visible. This visual direction does not add Loop collaboration or sync.

  A sticky editor review bar identifies the edition, source revision, change
  counts, and **Apply changes** / **Discard**. Apply accepts the whole change
  set once through CHAT-37's guarded save path; no partial apply, automatic
  apply, or weaker approval on an A2UI card. A no-change response has no
  enabled Apply control. Discard removes only the candidate and review
  decorations, without changing source or manual edits. Successful Apply
  shows **Undo changes** in the editor using the existing one-step,
  version-checked undo. Keep source-first metadata ordering from CHAT-39.

  A dirty buffer, changed source revision, project/edition switch, or changed
  candidate invalidates Apply. Never overwrite manual edits or silently
  rebase the comparison. Refresh the diff only after resolving dirty work;
  require a new Send if the source story changed. A safe refresh against an
  unchanged story still requires a new Apply gesture. Preserve open canvas
  identity, scroll position, and selection by ID across review, Apply,
  Discard, and Undo. If the selected item is removed, select its nearest
  surviving parent and explain the change; Undo restores the prior selection
  when it still exists. Do not persist a live candidate or approval on reopen.

  Color is not the only signal. Labels and icons remain readable in light,
  dark, high-contrast, and forced-colors modes. Screen readers announce the
  change kind, field, Before/After, order, and counts. Keep complete values
  keyboard-readable, support Next/Previous change, and return focus to a
  stable editor control after Apply or Discard.

#### Genuine A2UI, not a new name for cards

- **CHAT-42:** Implement the bounded A2UI protocol profile below. The existing
  native card union is not A2UI and must not be labelled as such. Models may
  return declarative protocol messages in a strict response envelope; main
  validates them and the client renders only the trusted catalog. Use the
  app-owned renderer, not an SDK canvas renderer, plugin loader, webview, or
  general tool dispatcher. A2UI can guide the author to the editor review;
  it cannot authorize Apply, Undo, a send, microphone access, or an external
  effect. A valid story candidate remains reviewable if its optional A2UI
  surface fails validation.

#### Unified composer

- **CHAT-43:** Match the supplied GitHub Copilot app references in layout and
  interaction, using actual Fluent UI 2 components under CHAT-46. Use one
  broad, rounded, white, bordered composer with a subtle shadow and a roomy,
  auto-growing text entry. Keep selected context chips above the composer.
  Put plus/context, mode, model/settings, microphone, and circular dark
  up-arrow Send/Stop controls in a compact bottom toolbar. Do not show an
  agent name or agent-name chip in Chat or the composer. Keep the actual role
  and status available to assistive technology; do not invent agent identity.
  Do not place separate large selects between the text entry and Send.

  Render assistant prose without a visible agent-name header or card by
  default. Show user messages in pale, right-aligned bubbles. Show compact,
  muted activity summaries only when real events support them; keep details
  collapsed by default and do not invent counts or progress. Preserve generous
  transcript spacing and the source screenshot's quiet visual hierarchy.
  The Copilot status badge slightly overlaps the lower-right edge of the
  product logo: green only for confirmed readiness, yellow for an issue.

  Plus opens an accessible context menu. Show the included saved story and
  target edition. Enable resource selection only when the resource proposal's
  validated preparation path exists; do not add resource import, navigation,
  generic file reads, or fake attachment support in this chat revision.
  Added context is explicit, removable where optional, and reflected in the
  context chips above the composer, send summary, and Request details.

  | Mode | Description in selector | Proposed boundary |
  | --- | --- | --- |
  | Interactive | Propose story edits for you to review. | Default; one request produces at most one candidate; Apply remains explicit. |
  | Plan | Describe a plan without changing the story. | Disabled with **Not available: Plan mode does not produce a reviewable candidate** until its separate adapter is delivered; no Story, candidate, or Apply action. |
  | Autopilot | Continue supported steps with less input. | Visible but disabled with **Not available: multi-step execution is not implemented** until a separately specified runner exists. It never means automatic Apply or external approval. |

  Mode labels describe app policy, not an assertion that the installed SDK
  supplies those modes. Switching mode never sends, discards a candidate, or
  changes the project. Disable context/model/mode switches during a request;
  stop or finish it first. Do not copy Copilot app-only Fusion behavior.

- **CHAT-44:** The model/settings popup has a search field and the current
  policy-enabled models returned by the live SDK model list. Search locally
  by real name/ID; show selected, checking, empty, unavailable, and retry
  states. Never insert a fake model, fallback model, or invented capability.
  Expose the selected model, reasoning effort, and context-window capability
  together. Do not require opening global Settings for every send.

  The installed SDK's `ModelInfo` declares
  `capabilities.supports.reasoningEffort`, `supportedReasoningEfforts`,
  `defaultReasoningEffort`, and
  `capabilities.limits.max_context_window_tokens`; it also distinguishes
  `max_prompt_tokens` and `max_output_tokens`. Retain and validate these live
  fields through the main/preload boundary instead of reducing them to
  ID/name. Offer only reported effort values and pass the chosen supported
  value through `SessionConfig.reasoningEffort`. Unknown or unsupported effort
  is disabled with an explanation, not a hardcoded list.

  Show the reported context-window limit read-only, with units. Unknown data
  says **Not reported**; never infer context size from a model name or present
  the prompt limit as the total window. The inspected session contract does
  not establish a general large-window switch. Do not invent that control,
  token-usage meters, or capacity the request cannot use. Changing model
  clears an incompatible effort choice. Revalidate at Send; readiness refresh
  sends no project content and makes no generation request.

  Textarea growth stops at one third of the available panel height, then
  scrolls internally. At narrow widths, wrap secondary controls or put them
  in a labelled overflow menu without hiding Send/Stop or mic state. Keep
  CHAT-32's 720 CSS-pixel reflow boundary and test at 640, 720, 800, and 1280
  CSS pixels and 200% zoom. Use labelled buttons, visible focus, adequate
  contrast and hit targets, and keyboard-operable popups with arrow-key
  navigation, Escape close, and focus return. Announce sending, errors, and
  completion politely without reading every streamed token.

#### Local voice dictation

- **CHAT-45:** Add user-started dictation to the composer, not a voice command
  agent. `package.json` has no Whisper/speech dependency; the inspected
  `src` tree has no microphone, recorder, transcription service, or local
  speech model integration. No local Whisper installation or usable model
  is established by this design. Do not label the microphone ready until
  the configured local engine/model passes a readiness check.

  The microphone starts only on an explicit click or keyboard activation.
  Request Windows microphone permission only then. Idle, requesting
  permission, recording, transcribing, cancelled, and error states are
  distinct. During recording, show **Recording locally**, elapsed time,
  **Stop recording**, and **Cancel**. Stop releases the microphone before
  transcription; Cancel discards audio and any pending result. Escape
  cancels while the recording controls have focus. Turning a mic icon into
  a hidden background recorder is not allowed.

  Transcribe locally by default. Insert the transcript as editable text at
  the captured composer caret/selection; never submit it, create a candidate,
  save a story, or execute a spoken instruction automatically. If the draft
  or selection changed while transcribing, do not overwrite text. Offer an
  explicit **Insert transcript** into the current draft or **Discard**.
  An edition/project change instead cancels and discards the job/result;
  never carry it into another target. Preserve existing typed text on
  failure; empty/silent audio returns **No speech detected**. A transcript
  that exceeds the composer's remaining 12,000-character limit stays in a
  bounded local review field for shortening or discard; do not truncate
  silently. Limit transcript text to 16,000 characters and engine text output
  to 64 KiB; reject excess output with an explicit error. Send stays disabled
  during recording/transcription.

  Use the main-owned local subprocess adapter proposed in
  [ADR 0012](../architecture/decisions/0012-local-composer-dictation.md).
  Renderer capture and typed preload IPC supply bounded audio to main;
  neither the model nor a renderer-supplied command chooses an executable
  or file path. No browser `SpeechRecognition`, cloud speech API, SDK audio
  attachment, or hidden network fallback is permitted. Dictation works
  without Copilot sign-in once its local prerequisites are ready.

  Runtime/model provisioning requires an explicit setup action with source,
  license, version/digest, download size, disk and memory requirements, and
  destination disclosed. Do not download, install, or launch a setup helper
  silently on mic activation. An absent, incompatible, corrupt, or
  over-budget engine/model shows **Set up local voice input** or a specific
  error; typing remains available. The initial candidate engine is a pinned
  Windows CPU build of `whisper.cpp` with a compatible Whisper model.
  Build/model selection, redistribution terms, and packaged execution are
  unverified; they must be validated before enabling the adapter.

  Proposed initial ceilings are one dictation job, 120 seconds of audio,
  mono 16 kHz signed 16-bit PCM, 64 KiB maximum IPC chunks with one unacknowledged
  chunk, 4 MiB total PCM/WAV data, and 16 MiB of app-owned audio buffers.
  Reject excess data in main, not only in the recorder. Stop capture at the
  duration cap and show why. Bound each engine run to 180 seconds after Stop,
  two CPU threads, 2 GiB process memory, and a model file no larger than
  512 MiB. These are proposed limits, not measured performance or a promise
  that every model fits; reject a model/runtime that cannot obey them.

  Keep audio in memory until a file-only engine requires one job-scoped WAV
  under app-owned user data, outside projects, chat metadata, SDK directories,
  and shared OS temporary folders. Bound total job files to 8 MiB. Delete
  audio and transcript scratch output after insertion, cancellation, failure,
  or timeout. Remove abandoned job files before enabling capture on restart;
  if cleanup fails, report it and block a new job until resolved. Never log
  audio, transcript content, or dictated secrets. No recording or live job
  resumes after reopen.

  Cancel, project switch, window close/hide, or renderer loss stops tracks,
  terminates the owned engine job, removes scratch files, and invalidates late
  results. A permission denial, missing device, engine crash, timeout,
  low-memory condition, or cleanup error never starts cloud transcription.
  Once inserted, transcript text follows ordinary composer sending rules;
  local transcription does not imply that a later Send is local.

#### Fluent UI 2 throughout the app

- **CHAT-46:** Use Fluent UI 2 for the entire app, not only Chat. This includes
  project and edition editors, resource/reference views, navigation, Settings,
  dialogs, context menus, empty/error states, and chat/canvas content. Every
  dropdown, button, label, badge, icon, input, and other UI element must use
  the supported Fluent component or Fluent typography/layout primitives and
  design tokens. Replace emoji, custom icon lookalikes, and unstyled native
  `<select>` controls in app-rendered UI. Operating-system file pickers and
  Windows microphone permission remain native system UI; this requirement
  does not authorize replacing system safety prompts. Preserve the supplied
  frame-control reference. If Windows renders the native frame, retain native
  minimize, maximize/restore, and close behavior. If the app owns the frame,
  match the reference's alignment, spacing, icon treatment, and hit targets.
  Keep accessible names, keyboard operation, and the guarded-close behavior;
  do not apply a generic restyle.

  The renderer still uses TypeScript DOM construction, with React v9 mounted
  for Fluent controls. The worktree pins `@fluentui/react-components` 9.75.1,
  `@fluentui/react-icons` 2.0.345, `react` 19.3.1, and `react-dom` 19.3.1.
  These pins and some mounted controls do not prove that every screen uses
  the right Fluent component or preserves its interaction. Keep app-wide
  acceptance Planned until the control inventory and behavior checks pass.

  Use `FluentProvider`, supported light/dark themes, and Fluent design tokens.
  Use mounted official Button, Dropdown/Combobox, Input/Textarea, Label,
  Badge, Menu, Dialog, Popover, Tooltip, and other supported components for
  their roles. Map diff and status icons to Fluent System Icons; keep text
  labels, not emoji. Confirm packaging, accessibility, theme updates, and
  Windows Electron behavior through tests.

  Keep Electron main, preload IPC, source models, validators, project store,
  SDK isolation, and saved metadata contracts unchanged. Replace the renderer
  surface by surface behind the same typed API, without a second project
  store or parallel resource/navigation feature work. Inventory each current
  control and its supported Fluent replacement first. During migration, mixed
  surfaces are incomplete; do not claim app-wide completion until the
  inventory has no custom/native-in-app substitutes. Model-generated A2UI
  still uses only the bounded catalog, whose renderer maps to the same Fluent
  components.

  Preserve labels, keyboard order, focus return, IME handling, screen-reader
  roles, responsive layout, forced-colors behavior, and dirty/save/close
  guards. Use Fluent tokens for spacing, typography, corners, elevation,
  focus, and semantic colors, including diff/status treatments. Do not copy
  internal Copilot app assets or add fake controls for visual similarity.
  Settings, menus, and split buttons must deliver the same operation through
  pointer and keyboard input, expose truthful accessible names and icons,
  retain usable hit targets, and keep popovers above adjacent content without
  clipping. Use actual mounted Fluent Dropdown/Combobox, Menu, Dialog,
  Popover, and Tooltip components where those roles apply; static markup or a
  custom popup built around Fluent buttons is not equivalent.

#### Three-panel workspace and canvases

- **CHAT-47:** Show three panels: Projects on the left, the tabbed canvas
  workspace in the middle, and Chat on the right. Each panel can collapse and
  reopen through a visible, labelled control. Splitters support pointer and
  keyboard input, expose their size, and enforce usable minimums. Reflow at
  narrow widths without horizontal overflow. A collapsed panel must remain
  reachable. Collapse, resize, and tab changes preserve unsaved edits,
  selection, scroll position, and canvas state.
- **CHAT-48:** The middle panel is a tab host. The existing editor and the
  Changes canvas use it now. Activity is a Proposed tab. Preview and Renders
  use this host when their capabilities are delivered. Do not implement
  preview or render engines as part of this shell change, and do not display
  inactive placeholder tabs.
- **CHAT-49:** Provide a Changes canvas for actual Demo Creator project and
  edition changes. Show a filterable, hierarchical changed-items list based
  on real project and edition identity, with add/change/remove markers and
  counts computed from those differences. Show the actual corresponding diff.
  Distinguish proposed from applied changes. Selecting an item opens its
  associated editor or diff and preserves unsaved work. Reuse the current
  guarded Apply, Discard, and Undo boundaries. The proposed local project
  history extension adds named **Save version** checkpoints, history compare,
  and restore as a reviewable project change; see the
  [project version history specification](./project-version-history-and-github-publishing.md).
  Do not imply arbitrary file staging or rewrite Git history. Use only change
  data the current model supplies; report any wider project diff gap instead
  of showing invented changes.

#### Cross-edition chat and canvas scope (Proposed)

The cross-edition feature remains Proposed. Its bounded D1 technical
contract is accepted for the C1 implementation scope; feature acceptance and
implementation checks remain Planned.

- **CHAT-53 — Edition-owned navigation:** Apply
  [PIPE-PROJECT-UI-6](./demo-authoring-pipeline.md#project-navigation-and-settings-extension-proposed).
  Project details, References, and edition selection are not peer canvas
  tabs. An edition owns its Editor and Changes instances. A result for edition
  A updates A's candidate/diff state even when B is active; it must never
  place A's proposed content in B's editor. Open or focus the affected
  edition's existing instance on review, without discarding other work.
  This local host requirement does not depend on CHAT-50's future SDK bridge.
- **CHAT-54 — Cross-edition request and batch:** The author can ask in chat
  for one update spanning several editions of the open project. Resolve
  explicit target names to stable edition IDs against the validated project.
  Show the resolved affected editions and included saved stories in the
  composer before dispatch. Canvas focus is not the target authority.
  If scope is ambiguous, including duplicate edition names or an unclear
  “all” scope, ask for a target choice and send nothing until resolved.
  Target clarification must not start an undisclosed model request.

  The author can type `@` to open a searchable picker for editions and project
  References. Offer a Reference for context only when its bounded content
  representation is implemented; do not imply that a stored Reference can
  be read by the model. Show the picker as a rounded, scrollable floating
  list. Each row shows an icon, readable name, and muted type or parent label.
  Highlight the active row with a pale gray surface in light theme and a blue
  left selection bar. Support Up/Down, Enter, and Escape with accessible
  Fluent UI 2 combobox/listbox semantics. Selecting an item inserts a
  readable, removable mention at the caret and does not send the message.
  Preserve the mention's typed stable ID, not its display text. A pasted or
  typed literal `@` string is plain text unless the author selects an item.

  An edition mention is an explicit update target; multiple edition mentions
  can target one batch. A Reference mention selects context only. It does not
  add or remove edition links, change the target set, or imply permission to
  read more than the selected Reference. Show the selected model, target
  editions, their included saved stories, and selected References before Send.
  Keep the existing optional Request details available to inspect the exact
  content sent for each Reference; do not add a required preview-confirm step.
  Selecting a mention does not send, apply, grant permissions, or expand
  context.

  Resolve each mention against the validated open project at send time. Show
  enough parent/type context to distinguish duplicate names. A rename keeps
  the mention bound to its ID and updates its displayed name. If the project
  revision changes while the composer is open, refresh the target and context
  disclosure before Send; a deleted, duplicated, or unresolved ID blocks
  dispatch until the author resolves it. Mentions do not resolve from display
  text alone. Do not offer external projects, filesystem items, ambient
  context, or future skills, agents, Packs, or other types that have no
  implemented capability and stable identity.

  Keep the existing single-edition request unchanged when no References are
  selected. One target with selected, supported References remains one target;
  use the batch request with one edition entry and the selected References.
  Do not require an unrelated second edition. A resource-free batch still
  requires at least two targets. For a multi-edition request, or one target
  with selected References, prepare this JSON user payload in the main
  process:

  ```json
  {
    "message": "the author's message with readable mention labels",
    "editions": [
      { "editionId": "stable-edition-id", "story": {} }
    ],
    "references": [
      { "referenceId": "stable-reference-id", "representation": {} }
    ]
  }
  ```

  The story objects in the shape above stand for the full validated saved
  Stories, not empty objects. Use a strict `representation` union:

  - `{ "type": "text", "content": "..." }` for extracted text.
  - `{ "type": "url", "url": "...", "metadata": {} }` for the URL and
    selected, validated public metadata. The metadata object contains only
    kind, title, site, and allowlisted oEmbed text fields. It contains no
    thumbnail bytes or URL, scripts, or page body.
  - `{ "type": "attachment", "mimeType": "...", "sha256": "..." }` for exact
    validated bytes sent as a matching SDK blob attachment.
  - `{ "type": "pageEvidence", "capturedAt": "...", "tenantLabel": "...",
    "visibleText": "...", "accessibilityText": "...", "screenshots": [] }`
    for reviewed, redacted screenshot attachments under `PIPE-RESOURCE-15`.
    It never includes browser state or raw tenant/subscription IDs.

  Never put a file path in the model payload. Bind each attachment digest and
  Reference ID in the main-process request snapshot.

  Include `references` only when the author selected References and every
  selected item has a bounded, verified representation under
  [PIPE-RESOURCE-10](./demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed).
  The representation is exact text, a URL with selected validated public
  metadata, reviewed authenticated page evidence, or a reference to exact
  validated SDK attachment bytes; it never includes a file path.
  Do not include an empty `references` property. Preserve author mention order
  in `editions`, remove duplicate target IDs, and resolve all IDs against one
  validated saved project. A Reference mention is context only and never
  changes the target list. Keep the saved stories limited to those target
  IDs. The main process binds, but does not send as model content, the
  canonical project path, project ID, source version, selected model,
  instructions/schema version, target IDs, selected Reference IDs and content
  digests, and request ID.

  Resolve ambiguous or duplicate names before request preparation; ask the
  author to choose and send no model request. Require a saved, clean project
  before preparing or sending. Show the resolved edition names, saved stories,
  selected References, exact available representations, selected model, and
  included context in the composer. Full request details remain optional.
  One deliberate **Send** authorizes one use of the immutable prepared
  request. A changed project path/version, target, Reference, content digest,
  model, instruction/schema version, or message invalidates it and requires a
  fresh disclosure and Send. Do not include other projects, editions,
  references, history, paths, files, or ambient context. M1 generation remains
  description-only; a single-edition request without resources remains exactly
  `{message, story}`.

  Require this exact result shape with one strict generated Story per target:

  ```json
  {
    "editions": [
      { "editionId": "stable-edition-id", "story": {} }
    ]
  }
  ```

  Each `story` in the result stands for one complete generated Story that
  passes the strict existing Story schema; `{}` is not a valid result Story.

  Validate the whole result before creating a candidate. The returned edition
  IDs must match the requested IDs exactly, once each; reject unknown,
  duplicate, missing, or deleted IDs, extra fields, and any invalid Story.
  Never accept a partial result. Main creates one candidate batch bound to the
  request ID, project path/ID, source version, model, target IDs, selected
  Reference IDs/digests, and validated result hash. The app builds the
  affected-scope summary and per-edition diffs. Review each target in its own
  Editor/Changes instance. Keep one outstanding request or candidate batch in
  the workspace.

  One explicit **Apply changes** accepts the complete reviewed batch through
  one main-owned project operation at the expected source revision. Require
  clean buffers and revalidate every target and Story. Construct the next
  project from the saved source; replace only the requested stories, set
  changed editions to `draft`, and preserve every other field and edition.
  Save the complete project with one `ProjectStore.save` call and one atomic
  single-file replacement. Do not save editions in a loop. A failed save
  changes no saved project data and leaves the candidate available for
  recovery. Discard removes only the candidate batch.

  One in-memory, single-use Undo record contains the prior Story and review
  state for every changed edition, the canonical project identity, and the
  exact committed version. **Undo changes** requires that version to remain
  current and all buffers to be clean; it restores the whole batch through one
  validated `ProjectStore.save`. A later edit/save, external version change,
  reload, close, project switch, or successful Undo invalidates the record.
  A failed Undo leaves the source unchanged and the record available only
  while its exact committed version remains current.

  For this batch path only, reviewing another edition's canvas does not
  invalidate the batch merely because the active edition changes; this
  replaces CHAT-41's edition-switch invalidation for that case. Dirty edits,
  changed source/targets/candidate, project switch, reload, or close still
  invalidate affected approval/Undo state. Never silently rebase, overwrite
  a dirty buffer, replay a request/approval, or apply from an A2UI action.
  The detailed D1 contract is accepted for its bounded C1 implementation
  scope in
  [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md).
  The wider chat revision remains Proposed, and C3 implementation acceptance
  remains Planned. These shapes are approved contracts, not existing
  callable APIs.

#### Chief Director across active projects (Proposed; next authoring milestone)

The author requests a separate app-level Chief Director experience that
follows up on unfinished work, shows work across active Demo Creator projects,
and routes requests to the right agent. This is a next-authoring-milestone
proposal, not M1/M1b closeout work. It does not expand CHAT-54: edition chat
remains bound to one open project, and its mentions cannot select another
project.

**Current baseline and technical gate.** The current app has one open-project
context with a canonical local path, project/edition IDs, and saved version
(`src/main/project-store.ts:33–56, 310–336`). Recent-project entries contain
only name and path (`src/shared/ipc.ts:41–48`). Chat metadata and streams are
app facts, not a verified work/agent inventory (`src/shared/chat.ts:23–64`;
`src/shared/chat-stream.ts:3–24`). The isolated adapter exposes generation,
limited message deltas, abort, and disconnect; it registers no custom agents
or canvases (`src/main/copilot.ts:99–115, 193–242, 264–277`).

Installed SDK 1.0.28 declares session `agent.list`, server `agents.discover`,
and session `tasks.list`. `AgentInfo.id` is a stable selection identifier;
event `agentId` identifies a subagent invocation, not that declaration.
These declarations do not establish Demo Creator ownership, capability,
readiness, or complete active-project coverage. Session agent listing does
not check transient invocation requirements such as model availability.
Source evidence is in `node_modules\@github\copilot-sdk\dist\generated`:
`rpc.d.ts:7640–7722, 33518–33529, 34889–34908, 35895–35916, 35944–35950`
and `session-events.d.ts:6153–6178`.

**Proposed metadata projection.** Main produces a bounded metadata projection
for the Chief Director view and dispatch preflight. The fields below are
proposed app-owned bindings, not existing SDK APIs. Keep canonical paths in
main and exclude prompts, files, references, story content, and transcripts
from the projection. A displayed label is not identity or authority.

| Producer → consumer | Required metadata and boundary |
| --- | --- |
| Project context and verified work source → active-project view | Project ID bound to canonical local identity; explicit active-context evidence or a verified nonterminal work item. The active set is their union. Report complete coverage only when both inventories are authoritative; otherwise report incomplete with the missing-source reason. A recent entry alone is never active. |
| Project-owned work source → work status and follow-up | Stable project-scoped work-item ID, applicable edition IDs, verified logical owner's selection ID and declaration identity, work-item revision, and lifecycle evidence. Keep app request ID, SDK session ID, and invocation `agentId` separate. An invocation alone does not identify an eligible logical owner. |
| Existing-agent declaration and delivered adapter → dispatch eligibility | Stable selection ID bound to its source and declaration version or digest, declared supported operation and project/edition scope, and separately verified current readiness for a fresh single-turn request. Catalog presence, display name, model choice, tool list, and skill list alone prove neither capability nor readiness. |
| Verified source observations → freshness and status | Source identity, source epoch/revision, app observation time, explicit freshness policy/expiry, and available last-update information. These are app bindings, not invented SDK fields. Missing policy or expired evidence means Unknown; Offline requires explicit connection evidence, not silence. |
| Trusted author Send → request preflight | Explicit new-request or follow-up intent; selected project/editions; work-item and logical-owner binding for follow-up; immutable disclosed input and fresh request ID; source, work-item, declaration, saved-source and local-draft revisions, and current owner epoch. |

Main must verify the producer's identity, scope, revisions, and freshness
before exposing a current status or dispatching a request. Use only safe
runtime facts and separately labelled app facts under
[CHAT-24–26](#agent-and-session-visibility). SDK event `parentId` is
chronological, not an agent relationship. An idle task is not proof of blocked
work, and a terminal task is not proof that the project is complete.

**Dispatch and recovery.**

- Offer a follow-up only for a verified blocked or unfinished item bound to
  its project and logical owning agent. The author chooses whether to send
  it. A follow-up is a new disclosed request, not another turn on the old
  session or a use of `tasks.sendMessage` to bypass the no-history boundary.
- Route only when the declared operation, project/edition scope, and verified
  readiness match. Unknown ownership, unavailable or stale sources,
  unsupported operations, and ambiguous targets block dispatch. Ask the
  author to resolve ambiguity; never silently choose another agent or project.
  With no verified eligible agent, show Unknown or no eligible agent known,
  not a claim that no agents exist.
- Bind the prepared request to the projection and disclosure revisions.
  Recheck identity, ownership, scope, freshness, saved source, local drafts,
  declaration, content, and epoch before dispatch and after asynchronous
  preparation. A changed binding invalidates preparation and requires
  refreshed disclosure and another explicit Send; do not silently retarget.
- Each valid Send creates a fresh single-turn owner with no history.
  Preserve the canonical retirement, epoch invalidation, eligible-panel
  rebinding, and canvas-only recovery rules in
  [CHAT-50](#canvas-and-owning-session-integration-proposed). Local canvas
  actions are not a second model turn. Rebinding transfers no request,
  action, candidate, approval, or transcript.
- Deduplicate events by bound session/event ID. Reject retired epochs and
  conflicting or out-of-order source revisions before updating current
  status. A late event cannot become activity for a replacement owner.
  Preserve historical facts without treating them as current.
- Preserve local panels and unsaved buffers when a source or recovery fails.
  Interrupted or uncertain requests require a new explicit Send. Recovery
  cannot replay a request, action, mutation, approval, or model turn.
- Keep other projects' prompts, files, references, editions, and session
  history, and overview metadata out of a routed request. The overview grants
  no access to another project's content. Keep CHAT-54's single-project
  edition-chat scope and exact disclosed input, plus existing Apply, capture,
  publish, and other approval boundaries. Routing grants no permissions.

**Acceptance (Planned; next authoring milestone):**

- With two active projects, duplicate display names, and distinct eligible
  agents, route a new request and a follow-up correctly. Verify project,
  edition, work-item, logical selection, declaration, request, and session
  identities at dispatch. Assert that no other project's prompt, reference,
  file, edition, session history, or overview metadata enters either request.
- Include recent-only entries, closed contexts with nonterminal work, and
  terminal work. Remove or expire a feed, omit freshness policy, supply
  explicit offline evidence, and make either inventory incomplete. Verify
  active membership, Unknown/Offline/incomplete states, and available
  last-update information without fabricated coverage, progress, or failure.
  Verify that silence alone is not Offline and idle alone is not blocked.
- Omit or mismatch ownership, capability/provenance, declaration revision,
  adapter readiness, or project/edition scope. Use an invocation-only owner
  and ambiguous names. Assert zero dispatch and no inferred eligibility from
  catalog entries, display names, models, tools, or skills.
- Change project identity/version, local drafts, targets, work-item ownership
  or revision, declaration, disclosed content, freshness, or epoch during
  asynchronous preparation. Require refreshed disclosure and Send, with no
  silent retargeting. Deliver duplicate, late, and reordered events; assert
  no status resurrection, replacement-owner attribution, or agent graph
  inferred from chronological `parentId`.
- Verify explicit author action for each new request and follow-up, no
  automatic follow-up, and unchanged Send, Apply, capture, and publish
  boundaries. Complete two deliberate Sends under CHAT-50 with distinct
  single-turn owners and no history; local canvas actions make no second
  turn. Verify retire/rebind isolation and failed recovery without replay or
  loss of local work. Cold resume still requires CHAT-50's native fixture.

The remaining F4 technical gate is a delivered, verified project-owned
inventory and dispatch producer for this projection. The current app has no
such producer; runtime dispatch remains blocked. No new product choice is
needed for this bounded design. F1's native filtering and cold-resume checks
remain separate technical prerequisites under CHAT-50. F4 remains Proposed
and all acceptance checks remain Planned; this contract does not approve
implementation, M1/M1b closeout, or M2. It adds no agent registry framework,
autonomous scheduler, delivery dates, permissions, or new agent type.

#### Canvas and owning-session integration (Proposed)

- **CHAT-50:** Use a real SDK owner for registered native canvases, with
  app-owned rendering and validated operations. The F1 design gate has a
  **bounded GO for the technical approach in ADR 0008**. The capability
  remains Proposed and its acceptance checks remain Planned. This does not
  accept M1/M1b, enable skills or marketplace, or add a runtime, review panel,
  preview engine, resource metadata preview, or WebView2 reference browser.

  **Verified baseline and SDK boundary.** The installed package and lock pin
  `@github/copilot-sdk` 1.0.28; its package metadata names CLI 1.0.105.
  The current `CopilotService.generateChat` creates a fresh isolated session,
  calls structured `sendAndWait`, then disconnects and removes its owned
  directories. Its options disable canvas tools and register no canvases.
  Existing A2UI buttons authorize local editor navigation; they are not SDK
  canvas callbacks. `CanvasContext` in `src/shared/chat.ts` has no owner or
  provider binding. App stream start/completion events are not SDK activity.
  None of these paths implements F1.

  The installed RPC member is singular `session.rpc.canvas`, not
  `session.rpc.canvases`. It supplies `list`, `listOpen`, `open`, `close`,
  and `action.invoke`. Register declarations and handlers with
  `canvases: [createCanvas(...)]`, a stable app `canvasProvider`, and
  `requestCanvasRenderer: true`. `createCanvas` declares type metadata,
  input schemas, action handlers, `open`, and `onClose`; it does not supply
  Demo Creator's renderer or enforce the app's input/authority rules.
  Reverse callbacks route by session, canvas type, and action name. Their
  parameters do not identify the caller or tool call and carry no
  `AbortSignal`. Do not infer user authority or agent identity from a callback.
  Validate the raw JSON returned by `action.invoke`, not a `{result}` wrapper.

  **One model turn per owner.** Each explicit, valid chat Send creates one
  fresh isolated SDK session and binds it to that immutable request. Register
  `onEvent` in the creation options before `session.create` so early events
  are not lost. Make exactly one explicit structured send to that owner.
  Native canvas tool exchanges may occur within that turn; they do not
  authorize another Send or additional undisclosed project context.
  Preserve CHAT-40/54's exact disclosed input and M1's separate
  description-only path. Keep skills and other unrelated capabilities off
  for F1.

  After a successful response, retain the connected owner for local canvas
  RPC actions and recovery only. Never call `send` or `sendAndWait` again on
  that owner, including after resume. After the candidate is resolved and
  another Send passes preflight, retire the previous owner before creating
  its replacement or dispatching the new request. A failed preflight does
  not retire the owner.
  Retire on Stop, timeout, request failure, project switch, or close. Mark
  the owner invalid and advance an app-owned epoch before attempting abort,
  disconnect, or cleanup; cleanup failure cannot restore its authority.

  Mounted panels belong to the app, not to the connection. Preserve their
  instance IDs, unsaved buffers, selection, and scroll when retiring an owner.
  Mark their SDK binding unavailable until main explicitly rebinds eligible
  instances to the new owner with a new epoch. Do not transfer a pending
  action, candidate, approval, transcript, or old request input. Only panels
  within the new request's authorized project/edition scope can be rebound;
  other panels remain local. Rebinding itself sends no model message.
  On final retirement, disconnect and clean up owned isolation directories;
  retain them only while needed by a live or deliberately recoverable owner.

  `resumeSession` retains conversation history. `MessageOptions` has no
  history-free send switch. `enableSessionStore: false` disables the
  cross-session store, not a session's history. `history.clearContext` is
  restricted to an active tool handler and is not a per-Send reset.
  Therefore, do not use any of these as permission for a second turn.
  A permanent conversational owner across Sends would require a separate
  product decision and revised disclosure; F1 does not require that choice.

  **Narrow app-owned binding.** Main owns one binding per attached instance:

  | Value | Meaning and owner |
  | --- | --- |
  | `sessionId`, `requestId` | SDK owner and its single app request; neither substitutes for the other. |
  | `extensionId`, `canvasId`, `instanceId` | Stable provider, registered type, and mounted panel; domain IDs are not SDK IDs. |
  | `projectId`, `editionId`, selected item IDs | App-resolved target scope. A batch has explicit edition targets; each editor instance still belongs to one edition. |
  | Saved source version, local draft revision | Separate guards for committed source and unsaved author work. |
  | Owner epoch and lifecycle state | App-controlled validity for callbacks and asynchronous work; not invented SDK fields. |

  A type declares its multiple-instance policy in the app. Open/focus of an
  existing instance must not duplicate or remount it. Register only delivered
  native types and actions: begin with the existing edition editor's
  open/focus/select path and Activity navigation backed by real events.
  These operation names describe the proposed app contract, not new SDK
  methods. Do not expose Apply, Discard, Undo, arbitrary editing, or a wider
  catalog through SDK callbacks. Their existing trusted, version-checked
  paths remain unchanged.

  **Actions and validation.** Trusted renderer IPC and SDK callbacks enter
  the same typed operations in main. Main assigns provenance from the entry
  path, never from model input. A callback has SDK provenance with caller
  identity Unknown unless independent evidence establishes it. It cannot
  claim a local user gesture or consume an approval. A user canvas gesture
  uses the current owner's `action.invoke` for the declared round trip,
  never `send` or `sendAndWait`; ordinary local edits still work offline.

  Before dispatch and after every asynchronous boundary, validate the
  registered type/action input schema, provider, instance, current owner and
  epoch, request/domain scope, saved source version, and local draft revision.
  Reject unknown fields, malformed inputs, foreign/deleted targets, stale
  owners, and conflicting edits before a visible change or returned success.
  Schema declarations alone are not validation. Bind handler closures to
  their registration epoch, capture that epoch before starting work, and
  reject late results after cancellation or rebinding.
  Return a bounded, schema-validated raw JSON acknowledgement or safe failure.
  During the model turn, return no unsent canvas state, project content,
  Activity details, or diagnostics as a tool result. Selection must not
  overwrite dirty fields or silently refresh a stale comparison.

  **Reconnect without replay.** Resume only a completed single-turn owner
  whose app binding is still eligible. Retire an interrupted or uncertain
  request instead; a new request requires another explicit Send.
  Re-register the same declarations and stable provider on resume, set
  `continuePendingWork: false`, and reconcile validated app instance context
  with `openCanvases` and the live `listOpen` snapshot. Recheck domain,
  version, draft, and epoch before attaching a panel. Resume is canvas-only:
  no request, action, mutation, permission approval, or Send is replayed.
  Deny any resumed permission or external tool request; do not reauthorize it.
  Keep old activity read-only and old controls inactive. Do not persist
  transient URLs. If reconciliation fails, preserve the local editor and
  show unavailable/incomplete state; recovery must not generate a turn.
  No `CanvasOpenedData.reopen`, `OpenCanvasInstance.availability`, or
  `rehydrate` reason is available in the installed public types.

  **First slice and validation prerequisites.** First wire real `onEvent`
  facts for existing Sends, implement the one-turn owner lifecycle, and prove
  one editor open/select action round trip against that owner. Activity
  navigation uses the same validated native host, not a new agent panel.
  Before enabling model-visible canvas tools, a native-runtime fixture must
  prove the exact canvas-only tool allowlist and denial of every unrelated
  tool. `excludedTools` overrides `availableTools`; the current blanket
  exclusions cannot remain unchanged for this path. Before enabling cold
  resume, verify same-instance recovery, handler registration, and no replay
  against the native runtime. These are implementation prerequisites, not
  requests for repeated author approval.

  The retained
  [Integrations evidence](../../test/artifacts/f1-sdk-contract-20261106T005946581Z-integrations-fea2935a/evidence.json)
  records a fresh in-memory installed-SDK transport rerun with exit code 0.
  Its folder contains `probe.mjs`, `stdout.log`, `stderr.log`, and
  `SHA256SUMS.txt`, with 20 source-file identities in `evidence.json`.
  Malformed input reached a handler, disconnect removed handlers, action
  results were raw JSON, and the synthetic transport recorded zero
  `session.send`/`session.sendAndWait` requests. Its same-instance
  unavailable/opened/closed events are injected fixtures, not live Activity.
  No native runtime, CLI, model, or network ran. The probe does not verify
  native tool filtering, cold resume, durable restoration, or actual
  rendering. This document review made no live SDK session or model call.

  Local source evidence: `src/main/copilot.ts` options and request lifecycle;
  `src/main/chat-service.ts` stream facts and A2UI authorization;
  `src/renderer/index.ts` local `activateA2UIAction`; and
  `src/shared/chat.ts` `CanvasContext`. Installed declarations under
  `node_modules\@github\copilot-sdk\dist`: `canvas.d.ts` lines 28–137;
  `types.d.ts` lines 2173–2220, 2245–2265, 2734–2755, 2807–2837,
  and 3128–3200; `client.d.ts` lines 229–253;
  `generated\rpc.d.ts` lines 623, 9058–9297, 35421–35462, and
  37235–37241; and `generated\session-events.d.ts` lines 6153–6178
  for chronological `parentId`. Callback routing is in `client.js` lines 2733–2738,
  `generated\rpc.js` lines 4786–4800, and `session.js` lines 1337–1384.
  The public
  [`canvas.ts`](https://github.com/github/copilot-sdk/blob/c072001600018fe166910cfcb6eb42e769b9209d/nodejs/src/canvas.ts#L19-L138)
  and
  [`session-events.ts`](https://github.com/github/copilot-sdk/blob/c072001600018fe166910cfcb6eb42e769b9209d/nodejs/src/generated/session-events.ts#L17414-L17471)
  at commit `c072001600018fe166910cfcb6eb42e769b9209d` are separate
  references, not an assumed match for the installed package.

#### Built-in skills and marketplace

- **CHAT-51:** Bundle and enable these four skills by default:
  `impeccable`, `simple-technical-english`, a Microsoft Writing Style Guide
  skill, and `humanize`. Enabled means available to the owning agent session;
  it does not mean every skill rewrites every output. Select or invoke a skill
  only when it applies to the task. Show its name, source, version, license,
  and activation outcome in Activity. The exact automatic routing policy
  remains Proposed.

  Base the Microsoft skill on the
  [official Microsoft Writing Style Guide](https://learn.microsoft.com/en-us/style-guide/welcome/).
  Write a small original skill with links to the authoritative guidance; do
  not claim that this skill already exists or is bundled. On 2026-11-05, the
  author accepted `blader/humanizer` 3.1.0 as the exact source for the proposed
  `humanize` capability. This accepts the source choice only, not distribution
  permission or implementation. Verify each bundled skill's complete source
  and distribution rights before packaging; the
  [F2 source record](#f2-source-and-distribution-record) separates verified
  licenses from unresolved content rights.

  Preserve facts, warnings, safety qualifiers, technical identifiers, code,
  paths, numbers, and user intent. Skill guidance cannot override safety,
  truth, user instructions, or an applicable Simple Technical English or
  Microsoft writing requirement. Humanization must not alter those items or
  conflict with either writing guide. Do not claim ASD-STE certification.
- **CHAT-52:** Add a skills marketplace with browse, search, and detail views
  that show source, publisher, version, license, and declared capabilities.
  Require explicit user approval to install. Support enable, disable, update,
  and remove. Installing a skill does not execute it or grant permissions.
  Treat marketplace skill content as untrusted data; it cannot change the
  instruction hierarchy, authorize tools, or bypass app validation. Do not
  assume a marketplace provider, catalog protocol, account, paid purchase,
  or remote-content trust. Follow GitHub's documented
  [Copilot app customization guidance](https://docs.github.com/en/copilot/how-tos/github-copilot-app/customize-github-copilot-app)
  only as a design reference; do not claim protocol or marketplace
  compatibility.

  The first-party skill set and marketplace depend on the owning-session and
  Activity contracts in CHAT-24 through CHAT-26 and CHAT-50. This is a
  specification and milestone request only; it does not authorize skill
  installation, network downloads, or marketplace implementation in this
  UI change.

##### F3 source options and fixture catalog — Proposed

The bounded public research below was reviewed on 2026-11-05. It establishes
design prerequisites only. **Neither source is selected or Accepted.** F3
remains Proposed, its acceptance criteria remain Planned, and implementation
depends on F2 and its owning-session and Activity prerequisites.

| Option | Documented source and revision | Rights and integration boundary |
| --- | --- | --- |
| **A — Anthropic public Git-backed catalog; recommendation only** | [`anthropics/skills`](https://github.com/anthropics/skills) documents Claude Code marketplace use. Its [manifest](https://github.com/anthropics/skills/blob/ca45fc496a3436251f191354091d557da31c15b5/.claude-plugin/marketplace.json) declares catalog version **1.0.0** at commit `ca45fc496a3436251f191354091d557da31c15b5`. Catalog version is not an individual skill version. | [`skill-creator/LICENSE.txt`](https://github.com/anthropics/skills/blob/ca45fc496a3436251f191354091d557da31c15b5/skills/skill-creator/LICENSE.txt) contains Apache-2.0 terms. Rights still require per-file review; the repository identifies document skills as source-available, not open source. The root `LICENSE` returned 404, so blanket catalog/content redistribution rights are unknown. Recommend a reviewed skill-path allowlist, not installation of whole plugins or their scripts, hooks, or tools. |
| **B — Vercel skills.sh directory** | [Directory documentation](https://skills.sh/docs) describes discovery and security limits. The [`skills` library API](https://github.com/vercel-labs/skills/blob/d3701c11b1101251af14c9d148f026e1a47ebe17/docs/api.md) documents pinned source resolution and installation. Its [package](https://github.com/vercel-labs/skills/blob/d3701c11b1101251af14c9d148f026e1a47ebe17/package.json) declares version **1.7.6** at commit `d3701c11b1101251af14c9d148f026e1a47ebe17`. These identify the library, not a directory snapshot or listed skill version. | The [library license](https://github.com/vercel-labs/skills/blob/d3701c11b1101251af14c9d148f026e1a47ebe17/LICENSE) is MIT; listed skills have separate rights. The reviewed documentation does not establish a stable directory-search interface or directory redistribution terms. Library installation/removal telemetry defaults on; the documented `telemetry: false` option disables it. No telemetry or library use is approved here. |

A is recommended because one pinned public repository permits a smaller
reviewed source set than an open directory. This recommendation does not
approve any included files. Public documentation was readable without sign-in;
future account, authentication, purchase, and remote-content trust requirements
are not approved.

The [Agent Skills specification](https://agentskills.io/specification) defines
a `SKILL.md` format with optional license and version metadata, not a marketplace
protocol or a trust guarantee. The reviewed sources do not establish Demo
Creator or Copilot marketplace interoperability. Catalog metadata and the
experimental `allowed-tools` field cannot authorize tools. Do not call an
original Demo Creator fixture contract an ecosystem compatibility contract.

**Original fixture catalog proposal.** Use one small local manifest and
original Demo Creator-authored skill text, without copied third-party skill
bodies or marketplace descriptions. Include only these fields needed for
CHAT-52's disclosure and approval checks:

- A catalog revision.
- For each entry: stable ID, name, description, publisher claim, source
  reference and skill path, immutable content revision, license evidence and
  rights-review result, declared capabilities, and content digest.

Display a declared skill version when available; otherwise show its exact
content revision and label the release version unknown. For fixtures, the
source reference identifies the local fixture, not an external service.
Record the approved installation scope separately from catalog content.
The digest identifies content; it does not establish publisher authenticity,
copyright ownership, or distribution rights. An unknown or unreviewed rights
result blocks installation, even when the digest matches.

**Approval and lifecycle proposal.** Before installation, show the entry's
disclosures, exact catalog/content revision and digest, and installation scope.
Require explicit informed user approval bound to that exact item,
catalog/content revision, digest, and scope. Cancel or a changed revision,
digest, or scope writes nothing. Installation saves only the validated fixture
content and its record, **disabled**. It does
not load or execute instructions, enable the skill, grant permissions, or
install a plugin, script, hook, or tool. Only after F2's owning-session
prerequisites are approved and verified can a separate explicit enable make
the skill available when relevant. Enable does not invoke the skill or grant
tools. Disable stops future activation without removing the installed item.

An update shows the old and new disclosures, including revisions, rights,
and declared capabilities. Require renewed item/revision/digest/scope-bound
approval. Verify the new
content before replacement; a missing revision, changed digest, or failed
provenance/rights check leaves the prior installation and enable state unchanged.
A successful replacement starts disabled and needs a separate enable action. Removal
requires explicit user action for the named installed item and scope; disable
that item before removing only its content and record. Failed removal retains
the disabled installation and reports failure, not success or a false rollback.

**Bounded acceptance plan — Planned.** Use only original local fixtures and
fake installation/activation transports; no live catalog, account, download,
startup, telemetry, model call, or skill execution:

1. Browse/search/details show the required disclosures, empty results, and
   unknown publisher/version/license evidence honestly.
2. Cancel, stale item/scope approval, changed catalog/content revision or digest,
   and unknown rights cannot install. Valid approval installs the exact item
   disabled and reports the outcome.
3. Separate enable/disable controls change availability only. Installation,
   enable, and update never execute content or grant permissions.
4. Updates need renewed approval; revision, digest, provenance, and rights
   failures preserve the prior installation. Successful updates start disabled.
   Removal affects only the named item; failed removal reports the retained,
   disabled state.
5. Malicious descriptions, skill text, source references, and `allowed-tools`
   declarations cannot change instructions, authorize tools, bypass validation,
   or trigger network, startup, or model activity.

Lead owns this canonical design and follow-up for the author's source decision;
Integrations owns eventual implementation after F2 and separate approval.
The author must choose A's bounded public repository/skill allowlist or B's
broader directory discovery and its unresolved interface/rights requirements
before a real-source integration is approved. Recording these alternatives
does not require an author answer or select a provider.

##### F2 source and distribution record

F2 remains Proposed, and its acceptance criteria remain Planned. The accepted
Humanizer source choice does not clear redistribution of the skill or its
upstream content. These immutable revisions record the public sources reviewed;
they are not evidence of installed, built, tested, or bundled skills.

| Skill | Verified public source and revision | License scope and distribution boundary |
| --- | --- | --- |
| `impeccable` | Paul Bakaus, 4.8.0, commit [`c3bb418ee38ee49a6b999b7752c1368f3123a2bd`](https://github.com/pbakaus/impeccable/commit/c3bb418ee38ee49a6b999b7752c1368f3123a2bd). | Its own work has an [Apache-2.0 license](https://raw.githubusercontent.com/pbakaus/impeccable/c3bb418ee38ee49a6b999b7752c1368f3123a2bd/LICENSE). Retain the license, copyright, applicable [NOTICE](https://github.com/pbakaus/impeccable/blob/c3bb418ee38ee49a6b999b7752c1368f3123a2bd/NOTICE.md), and notices of changes. The NOTICE identifies platform references derived from `ehmo/platform-design-skills`; retain that source's separate [MIT terms](https://raw.githubusercontent.com/ehmo/platform-design-skills/dc2be825d8b439caea78e9eaa8fb3ac23b0ff3e9/LICENSE). Those grants do not establish rights to third-party source content their contributors do not own, or clear a complete executable/plugin distribution. |
| `simple-technical-english` | Public source by Andrew Escobar, commit [`36548a2259cc1d15b99b56db53875ea954059089`](https://github.com/andesco/simple-technical-english-skill/commit/36548a2259cc1d15b99b56db53875ea954059089). No release version was verified; equivalence to a private installed copy was not checked. | [MIT](https://raw.githubusercontent.com/andesco/simple-technical-english-skill/36548a2259cc1d15b99b56db53875ea954059089/LICENSE-MIT) covers original skill instructions and clarity examples, not the entire source. The [root notice](https://github.com/andesco/simple-technical-english-skill/blob/36548a2259cc1d15b99b56db53875ea954059089/NOTICE.md) and [rules notice](https://github.com/andesco/simple-technical-english-skill/blob/36548a2259cc1d15b99b56db53875ea954059089/rules/NOTICE.md) exclude ASD-derived `rules/` from MIT. The minimum planned distribution is an MIT-only variant that omits those rules and repairs all references to them, with MIT copyright and permission notices retained. That variant is not built; full-source distribution remains blocked by unresolved ASD content rights. |
| Microsoft Writing Style Guide skill, not yet built | Microsoft documentation archive, commit [`c6945c32294e845a84b192a094fb1b7c2c452a6a`](https://github.com/MicrosoftDocs/microsoft-style-guide/commit/c6945c32294e845a84b192a094fb1b7c2c452a6a), dated 2024-11-13. | The archive's [explicit notice](https://raw.githubusercontent.com/MicrosoftDocs/microsoft-style-guide/c6945c32294e845a84b192a094fb1b7c2c452a6a/ThirdPartyNotices) grants [CC BY 4.0](https://raw.githubusercontent.com/MicrosoftDocs/microsoft-style-guide/c6945c32294e845a84b192a094fb1b7c2c452a6a/LICENSE) for documentation and separate [MIT terms](https://raw.githubusercontent.com/MicrosoftDocs/microsoft-style-guide/c6945c32294e845a84b192a094fb1b7c2c452a6a/LICENSE-CODE) for code. Create small original instructions with authoritative links. If archive text is adapted, retain attribution, source and license links, and change indications. Do not apply the code license to guide text or claim Microsoft endorsement. |
| Proposed `humanize` capability; selected upstream skill is `humanizer` | **Source choice: Accepted**, 2026-11-05. Siqi Chen's `blader/humanizer` 3.1.0, commit [`0ef9fe5bc3572734fd3ae6c448fe00a30cd5dcf0`](https://github.com/blader/humanizer/commit/0ef9fe5bc3572734fd3ae6c448fe00a30cd5dcf0); the pinned [skill metadata](https://raw.githubusercontent.com/blader/humanizer/0ef9fe5bc3572734fd3ae6c448fe00a30cd5dcf0/SKILL.md) identifies that name and version. | Its [MIT declaration](https://raw.githubusercontent.com/blader/humanizer/0ef9fe5bc3572734fd3ae6c448fe00a30cd5dcf0/LICENSE) covers original contributions, not all underlying content rights. A conditional MIT-original plus CC BY-SA 4.0 route is established for covered Wikipedia material, as detailed below. The retained-passage/source-history/notice schedule, including quoted examples, remains open; neither an MIT-only bundle nor full redistribution is cleared. Source acceptance does not approve installation, execution, skill adaptation, or bundling. |

The remaining copyright boundaries are packaging blockers, not technical
approval requests:

- **ASD-derived rules:** The [official ASD notice](https://www.asd-ste100.org/STE_downloads.html)
  reserves rights, grants no permission, and says individual permission requests
  will not receive a reply. Local availability, a free copy, attribution, or
  silence does not clear redistribution. To include derived rules, establish
  applicable reproduction rights from the current edition's copyright statement;
  otherwise keep the planned MIT-only variant free of that material.
- **Microsoft live guidance:** The [live welcome page](https://learn.microsoft.com/en-us/style-guide/welcome/)
  reported source revision `e19faaaf06ae8153f1312ff58bfd021dcb25efeb`, not the
  older public archive above. The archive's license is not proof of terms for
  every current live page. [Microsoft Learn terms](https://learn.microsoft.com/en-us/legal/termsofuse)
  distinguish explicit document licenses from general site restrictions.
  Verify separate terms before copying current text; do not copy the whole
  live guide under an assumed MIT grant.
- **Wikipedia-derived Humanizer text:** Comparison of the selected
  [skill file](https://raw.githubusercontent.com/blader/humanizer/0ef9fe5bc3572734fd3ae6c448fe00a30cd5dcf0/SKILL.md)
  found 15–29 matching consecutive words at lines 213, 217, 239, 248, 257,
  and 270; the selected [README](https://raw.githubusercontent.com/blader/humanizer/0ef9fe5bc3572734fd3ae6c448fe00a30cd5dcf0/README.md)
  had a 17-word match at line 105. The comparison normalized case,
  punctuation, and markup. These are concrete overlaps, not passage-level
  copyright clearance. The comparison snapshot,
  [Wikipedia revision 1376889964](https://en.wikipedia.org/w/index.php?title=Wikipedia:Signs_of_AI_writing&oldid=1376889964),
  dated 2026-09-26, displays CC BY-SA 4.0 with possible additional terms.
  Revisions [1382312561](https://en.wikipedia.org/w/index.php?title=Wikipedia:Signs_of_AI_writing&oldid=1382312561)
  and [1383697236](https://en.wikipedia.org/w/index.php?title=Wikipedia:Signs_of_AI_writing&oldid=1383697236)
  display the same license. These observed snapshots do not prove which
  revision upstream originally used. The selected skill and README credit
  Wikipedia but contain no CC BY-SA/GFDL notice or immutable Wikipedia pin.

  [CC BY-SA 4.0, sections 2–3](https://creativecommons.org/licenses/by-sa/4.0/legalcode.en)
  establishes a conditional redistribution and adaptation route for material
  covered by that license. Retain the MIT copyright and permission notice
  for original Humanizer contributions. Identify covered Wikipedia material
  separately; preserve contributor attribution, source/history links,
  applicable existing notices, and license links. Indicate adaptations and
  retain previous change indications. Apply CC BY-SA 4.0 or an allowed
  compatible license to covered adaptations without conflicting downstream
  restrictions. This is not blanket MIT or full-bundle clearance.

  [Wikimedia terms, section 7](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use)
  permit article/history links as attribution, including the guide's
  [history](https://en.wikipedia.org/w/index.php?title=Wikipedia:Signs_of_AI_writing&action=history).
  An immutable pin helps provenance; it is not an automatic legal condition.
  GFDL is not a universal fallback because imported material can be CC-only.
  The exact remaining gap is a retained-passage/source-history/notice
  schedule, including quoted examples and any applicable additional terms.
  Lead owns that schedule; coordinator review must precede any later rights
  update. Before packaging, obtain the author's approval for the bounded
  distribution plan, not a new source choice. That approval is not yet
  recorded. F1 runtime readiness is a separate delivery blocker, not
  copyright evidence.

Lead owns the canonical source/license contract in this record.
Integrations owns eventual runtime implementation after F1 and resolution of
the applicable distribution blockers. License research and source acceptance
are not evidence that the proposed variants or integrations exist.

### Chat steering

- **CHAT-1:** The author sends messages to the Demo Creator agent from a chat
  panel that is available on every screen.
- **CHAT-2:** Microsoft-Decision-1 triages each message with the feedback
  triage decision (DEC-1 in the
  [decision catalog](./ai-decision-layer.md#decision-catalog)) into an
  intent, a category, the affected edition, and the affected shared
  component. Middle-confidence triage shows a ChoiceSet card so the author can
  confirm. Low-confidence triage asks the author a clarifying question.
- **CHAT-3:** After triage, LLM agents act through the same typed edit
  operations that the structured editors use. They never write project files
  directly. See [ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md).
- **CHAT-4:** Each agent change to project source is one change set. The editor
  shows the change set as a diff; chat summarizes it and links to the review
  (CHAT-41). The author can undo the whole change set in one step.
- **CHAT-5:** When the author edits project source directly with the normal
  structured-editor or canvas controls, rather than through chat, the agent
  sees the edit on its next turn because both paths use the same typed edit
  operations. In the proposed revision, this means the next
  author-initiated story payload under CHAT-40,
  not automatic forwarding of edits or history.
- **CHAT-6:** An action with an external effect is a **mutating action**:
  resource creation, publish, delivery to OneDrive or SharePoint, and any
  capture-browser mutation. A mutating action runs only after the author
  approves an ApprovalCard for it. Changes to project source aren't mutating
  actions, because they're local and can be undone.

### A2UI in the conversation

The agent shows UI in the conversation with the open
[A2UI (Agent-to-User Interface) protocol](https://github.com/a2ui-project/a2ui),
introduced in the
[Google Developers blog announcement](https://developers.googleblog.com/en/introducing-a2ui-an-open-project-for-agent-driven-interfaces/).
A2UI is a declarative, streaming JSON format: the agent describes UI as data,
and the client renders it with its own components.

- **CHAT-7:** Use only the pinned **A2UI 1.0** wire protocol and the
  app-owned **`demo-creator.chat.v1`** catalog. The upstream release labels
  1.0 a **Release Candidate** at commit
  [`d42d7bc19a54ac704480266a935b5e8738c1be7c`](https://github.com/google/A2UI/tree/d42d7bc19a54ac704480266a935b5e8738c1be7c/specification/v1_0).
  Keep the protocol status visible; do not substitute another version. Pin
  local schemas and fixture digests in
  [`manifest.json`](../../src/shared/a2ui/upstream/v1_0/manifest.json), and
  do not fetch schemas or catalogs at runtime.
- **CHAT-8:** The bounded profile accepts one `createSurface`, any valid
  `updateComponents` and empty `updateDataModel` messages for that surface,
  then an optional `deleteSurface`. The full A2UI 1.0 schema also defines
  other message types, but this profile rejects them. Validate the complete
  batch before displaying a surface. Do not stream partially validated UI.
  Bindings, non-empty data models, model-provided styles, and functions
  embedded in values are not supported.
- **CHAT-9:** The client owns rendering and theming. The agent can't set
  styles beyond the properties that the catalog defines.
- **CHAT-10:** Only components from the Demo Creator catalog can render. The
  agent sends no executable code, markup, or script.
- **CHAT-11:** Main validates messages against the pinned protocol schema and
  the app catalog against the pinned catalog-definition schema. The renderer
  maps only validated components to Fluent UI 2. Invalid UI becomes an
  app-owned inert notice; it cannot dispatch actions. Do not echo raw
  untrusted payloads or log model or project text.

**Later uses of A2UI — not in the initial catalog**

| Use | Components |
| --- | --- |
| Choice prompts for middle-confidence decisions: two or three options with trade-offs, plus a freeform answer | ChoiceSet |
| Approval cards for mutating actions, each showing names, region, and cost | ApprovalCard |
| Progress and status for render, capture, publish, and connection health | ProgressCard |
| Inline previews: stills, before-and-after comparisons, contact sheets, and gate results | StillCompare, ContactSheet, GateTable |
| Links to films and sites | FilmLink |
| Mini-forms for the brief, the cast, and fixture edits | Standard components, VoiceSamplePlayer |

**Demo Creator component catalog**

- **CHAT-12:** The enabled catalog is the small `demo-creator.chat.v1`
  profile in Contracts and boundaries. The following richer custom
  components remain later proposals, not enabled protocol types:

  | Component | Shows | Actions it can bind |
  | --- | --- | --- |
  | ChoiceSet | Two or three options with trade-offs and probabilities, plus a freeform field | `chooseOption`, `submitFreeform` |
  | ApprovalCard | The action, resource names, region, expected cost, and the approver | `approve`, `reject` |
  | GateTable | Gate IDs, measured values, thresholds, and results | `openCanvas` |
  | StillCompare | Two stills side by side or as an overlay, such as before and after or surface and reference | `openCanvas` |
  | ContactSheet | Key frames decoded from a film, with times | `openCanvas` |
  | ProgressCard | Job name, stage, percentage or step count, elapsed time, and stall state | `cancelJob`, `openCanvas` |
  | FilmLink | A film or site link with edition, kind, and timestamp | `openCanvas` |
  | VoiceSamplePlayer | A short sample of a TTS voice for cast selection | `chooseOption` |

- **CHAT-13:** Initial component actions are only `reviewStory` and
  `openCurrentEditor`, with no model-supplied target or authority parameters,
  as defined below. The following wider function list remains Proposed for
  later capability-specific catalogs; none is implicitly enabled now:

  | Function | Parameters |
  | --- | --- |
  | `chooseOption` | Decision ID, option ID |
  | `submitFreeform` | Decision ID, text |
  | `approve` | Approval ID |
  | `reject` | Approval ID, optional reason |
  | `submitForm` | Form ID, values validated against the form schema |
  | `openCanvas` | Canvas type, input validated against the canvas input schema |
  | `undoChange` | Change set ID |
  | `cancelJob` | Job ID |

  Reject any binding outside the enabled catalog or with invalid parameters.
  A future catalog must define validation and authorization before adding
  any wider action. The editor, not an A2UI button, owns Apply/Discard/Undo.
- **CHAT-14:** An approval ID refers to a pending request that the app holds,
  with a hash of the details the card displays. If the details change after the
  card renders, the approval is invalid and the agent must show a new card.

### Canvases

Canvases are workspaces in the middle panel, next to Projects on the left and
Chat on the right. The tabbed host uses one declared catalog for the existing
editor and the proposed Changes and Activity canvases. Preview and Renders
canvases use the same host when their capabilities are delivered. The agent
and author can work with the same project-owned state through declared,
validated actions.

- **CHAT-15:** Use one app-owned catalog for current and future canvas types.
  M1b hosts the existing project, references, and edition editors. Changes is
  a user-requested Proposed canvas that uses a real change set when one
  exists. Activity is Proposed and depends on real session events. Preview
  and Renders remain future canvases until their underlying capabilities
  exist; do not show inactive placeholder canvases.

  | Canvas | Purpose | Example actions |
  | --- | --- | --- |
  | Editor | Existing project, references, or edition editor | `open(domainId)`, `select(itemId)` |
  | Changes | Review actual proposed or applied project/edition changes | `openChange(changeId)`, `select(changeId)`, `apply(changeSetId)`, `discard(changeSetId)`, `undo(changeSetId)` |
  | Activity | Show actual agent/session work and its related canvas | `open(runId)`, `select(eventId)` |
  | Preview | Play a delivered demo preview | `open(editionId)`, `setMode(mode)` |
  | Renders | Review delivered render outputs and status | `open(renderId)`, `select(eventId)` |
  | Storyboard | Cues by chapter and persona, with the total-time meter | `open(cueId)`, `select(cueId)` |
  | Choreography timeline | Actions over the narration waveform and words, with warnings | `open(cueId)`, `select(actionId)`, `seek(t)`, `runGate()` |
  | Live preview | The edition in narrated, stage, or record mode | `setMode(mode)`, `seek(t)` |
  | Capture browser | Live view with **Take over** and explicit **Give control back**; show only the acknowledged owner | M1d local fixture contract, Accepted on 2026-11-05: `open(fixtureId)`, `takeOver(browserId, expectedControlEpoch)`, `giveControlBack(browserId, expectedControlEpoch)`. Real-URL open and mutation approvals remain later proposals. |
  | Surface studio | A surface beside its reference, with diff | `open(surfaceId)`, `compare(reference)` |
  | Film player | A film with chapters and captions | `open(filmId)`, `seek(t)` |
  | Publish | Versions, deploy progress, and rollback | `open(edition)` |
  | Document | The speaker script or the brief | `open(documentId)` |

  The Capture browser row follows the shared
  [CAP-9/CAP-10 handoff contract](./live-capture-browser.md#m1d-control-handoff-contract--accepted)
  and the accepted local
  [ADR 0014 fixture entrypoint](../architecture/decisions/0014-authenticated-reference-capture.md#renderer-fixture-and-control-handoff-amendment--accepted).
  These are typed local browser operations, not additions to the enabled SDK
  canvas RPC catalog. The current M1d host has no agent browser driver.
  Without one, show manual-only use with no enabled handoff controls; a
  connected, verified Playwright local fixture driver must be labelled
  **Playwright fixture driver**. Keep transition
  buttons disabled until main acknowledges the result. Takeover pauses agent
  actions before manual input; explicit return reevaluates the current visible
  page for the same valid task and never replays old actions. Neither button
  approves mutation or Send. Hide and release native focus before an Electron
  overlay; await the separate main acknowledgement. Overlay dismissal does not
  return control. The isolated fixture does not register a normal app canvas,
  persist browser tabs, or connect to a model.
  The author approved `playwright-core` and isolated fixture debugging on
  2026-11-05; its
  [bounded contract delta](../architecture/decisions/0014-authenticated-reference-capture.md#playwright-local-fixture-driver-delta--accepted)
  is **Accepted on 2026-11-05** after parent review. Acceptance does not
  establish implementation or verification. Initial driver
  work observes synthetic viewports only, with no automated input, navigation,
  or script injection. The debugger endpoint stays in harness/main, never in
  the canvas API. Loopback is not authentication; permitted local debug traffic
  is separate from zero external egress. Native policy and the accepted
  handoff gates remain unchanged, and proof remains Planned.

- **CHAT-16:** Each registered canvas type declares its provider, input
  schema, actions, open behavior, and close behavior. Discover and manage
  instances through the owning session's declared canvas RPCs. Validate each
  open request and action against the registered type and current project
  state. Reject unknown types, invalid inputs, and requests from another
  session.
- **CHAT-17:** Keep canvas type, provider, panel instance, owning session, and
  Demo Creator domain identities separate. In the installed SDK, `canvasId`
  identifies the type, `extensionId` identifies the provider, `instanceId`
  identifies the panel instance, and `sessionId` identifies its owner.
  Project, edition, document, cue, and action IDs remain separate domain
  values. Allow multiple instances only when the registered type permits
  them. A focus or reopen event targets the same instance; it must not create
  a duplicate.
- **CHAT-18:** Agent and author actions update the same app-owned canvas
  state. Show the source of each update and preserve unsaved user edits.
  Reject stale or conflicting changes instead of silently overwriting them.
  A local canvas edit updates app state but does not start an LLM turn. Only
  an explicit message path, such as `session.send`, starts a turn.
- **CHAT-19:** Canvas edits use the same typed edit operations as the
  structured editors and produce change sets with guarded Apply, Discard,
  and Undo. A user canvas action returns a validated typed event or result to
  its owning session. Validate the raw JSON returned by
  `session.rpc.canvas.action.invoke`; do not assume a `{result}` wrapper.
  CHAT-50's first slice exposes navigation only; the wider edit-action
  examples do not grant SDK callbacks Apply, Discard, or Undo authority.
- **CHAT-20:** Canvas actions that would cause a mutating action, such as
  publish, require an ApprovalCard, exactly as in chat.
- **CHAT-21:** The middle workspace is a tab host, not a permanent editor
  panel. The existing editor is available as a tab now. Changes uses the same
  host; Activity is Proposed; Preview and Renders are later types. Navigation
  and Chat open the same editor instance and preserve its unsaved state and
  selection when the author changes tabs. Add a type to the registry only
  when its implementation is available; do not invent inactive tabs.

### How A2UI and canvases relate

- **CHAT-22:** A2UI surfaces are lightweight, transient UI in the message
  stream. Canvases are rich, persistent, purpose-built editors.
- **CHAT-23:** An A2UI card can open or deep-link a canvas through the
  `openCanvas` function, for example **Open in timeline** on a GateTable row
  that opens the choreography timeline at the failing action.

### Agent and session visibility

The author requests visible tracking of actual agent and subagent work in
Chat and elsewhere. The following three-surface design is Proposed and needs
the owning-session and canvas contracts in CHAT-50. It does not authorize a
new orchestration runtime.

- **CHAT-24:** Chat shows one compact run card for each actual request. Update
  it in place with the task, actual agent identity, known status, elapsed time
  when supplied, result or error, and a **View activity** action. Tool or
  subagent detail rows start collapsed. The collapsed summary still shows
  actual status, errors, or a need for user input. Do not invent progress,
  agents, tools, or events.
  Register SDK `onEvent` before creating the owner, not after Send. Bind
  early events to main's pending owner/request and publish them only after
  the owner is confirmed. An unresolved binding cannot name another run.
- **CHAT-25:** Activity is a canvas tab in the middle workspace. It lists
  actual runs and events. It may show an expandable parent/child hierarchy
  only when the runtime supplies stable IDs and relationships. Show task
  details, results, and links to affected canvases when those links exist.
  A graph is a later view derived from real relationships, not a substitute
  for missing events. A project or edition row may show a small active/error
  indicator that opens the same Activity run. Keep an Activity entry
  reachable when Chat is collapsed. Reuse the same run identity and status
  across all three panels.
  Use the following provenance boundary for that shared view:

  | Fact source | Allowed Activity facts |
  | --- | --- |
  | SDK `onEvent` | Event `id`, `type`, SDK timestamp, bound `sessionId`, and optional runtime-supplied `agentId`, message ID, or tool-call correlation. Retain only the safe fields needed for status/navigation. |
  | App request/candidate/save path | Preparation, dispatch attempt, cancellation requested, response validation, candidate available, awaiting review, save/undo outcome, and local observation time. Label these as app facts, not SDK events. |

  Keep `requestId` distinct from `sessionId`; attach the main-owned project,
  edition scope, and owner epoch to both sources. A dispatch attempt is not
  proof of model execution. An app stream `complete` is not proof of an SDK
  session completion event. Deduplicate SDK facts by bound session/event ID;
  reject retired-epoch delivery. Preserve terminal request facts without
  attributing a late event to a replacement owner.

  SDK event `parentId` links the chronologically preceding event; it is not
  an agent-parent relationship. Show an agent tree only with explicit
  runtime agent/parent evidence. Missing identity, relationships, timestamps,
  or completion facts remain Unknown/incomplete. Never infer them from prose,
  a tool label, event order, or an app-generated stream sequence.
- **CHAT-26:** Distinguish **Generating**, **Response received**, **Awaiting
  review**, and **Saved**. Missing events mean **Unknown**, not failure.
  Restored activity is read-only: do not auto-resume, replay, approve, or
  retry work. Do not show secrets, internal reasoning, fake percentages,
  costs, token counts, subagent counts, or unsupported Cancel/Retry actions.
  Use the Agentweaver overview/drilldown pattern only as a reference for
  linked activity views, not its approval-gate semantics. The first
  implementation must track real existing requests; it must not build a
  multi-agent engine.
  **Generating** needs runtime evidence; **Response received** identifies
  receipt, while **Awaiting review** and **Saved** are app facts from the
  validated candidate and successful project commit. A retained canvas
  owner is not a still-running model. If the event feed disconnects, show
  unavailable/incomplete with the last known fact, not fabricated success,
  failure, or continued progress. Do not expose raw reasoning, tool
  arguments/results, prompts, reference content, paths, or sensitive
  diagnostics in Activity. Use content-free safe errors. Root-message
  streaming filters still apply to Chat; a separate allowlisted event
  projection supplies Activity.

### Safety and privacy

- **CHAT-27:** The chat client never runs code that an agent supplies.
- **CHAT-28:** Every mutating action needs an approved ApprovalCard before it
  runs (CHAT-6).
- **CHAT-29:** The app writes an audit log entry for every chat-initiated
  action: the message, the triage decision record, the change set or job, and
  any approval or rejection, with time and actor.
- **CHAT-30:** Secrets never appear in chat. The agent's messages and cards
  pass through the same redaction as decision state; tokens and keys are never
  displayed. See [Setup and connections wizard](./setup-and-connections-wizard.md#least-privilege-and-safety).
- **CHAT-31:** Content from references, captures, and live pages is untrusted
  data. Text inside it can't trigger an action or an approval.

## Contracts and boundaries

For the implemented M1b baseline, CHAT-32 through CHAT-39 define the approved
native host, consent, typed replacement, and persistence contract. CHAT-40
through CHAT-52 define the proposed revision. The bounded A2UI profile,
three-panel shell, session-owned canvases, agent visibility, and skills are
requirements of that revision, not features already supplied by M1b.
The relevant existing implementation boundaries are `src/shared/model.ts`,
`src/shared/validation.ts`, `src/shared/ipc.ts`, `src/main/project-store.ts`,
`src/main/copilot.ts`, and the renderer's M1 dirty/save and draft-review flows.
Extend those boundaries for chat rather than changing the M1 generation input.

- **Request adapter.** Keep SDK 1.0.28 and stored-user sign-in. M1
  **Generate draft** and the accepted M1b chat baseline retain their current
  tool-free, isolated session rules and no context discovery. The Proposed
  canvas-capable chat path follows CHAT-50's one-turn owner and validated
  native canvas RPC boundary. Its native canvas-only tool filter requires
  separate validation; the baseline's blanket exclusions cannot enable it.
  Define first-party skill activation as an app-owned,
  task-relevant policy; do not assume an SDK skill-loading API. Neither path
  enables general tools, MCP, discovery, or an extension loader. Extend the
  main-owned wrapper only for supported effort, `abort()`, and the declared
  canvas methods and streaming. Interactive chat uses one explicit SDK send;
  F1 canvas tool exchanges remain within that turn. Set
  the SDK's `streaming` option and consume only root
  `assistant.message_delta` events that match the active `messageId`. Ignore
  tool, subagent, and reasoning events in the Markdown stream. Activity
  receives only the separate safe `onEvent` projection in CHAT-24–26.
- **Response envelope (Proposed).** Interactive single-edition requests use
  the strict response
  `{ "message": string, "story": Story, "a2uiMessages": string[] }`.
  `message` is Markdown with a 16,000-character limit. Each `a2uiMessages`
  item is a JSON-encoded A2UI message string. Decode and validate each item
  with the strict A2UI schema before use. Multi-edition requests use the
  strict response `{ "message": string, "editions": [...] }`; each edition ID
  must match one requested target exactly once, and each Story must pass the
  existing Story schema. The Markdown `message` also has a 16,000-character
  limit. Reject unrequested fields. The variable no-resource prompt stays
  exactly `{message, story}`. M1 **Generate draft** keeps its Story-only
  response schema and does not stream model prose.

  Use a bounded incremental root-message JSON parser to display only the
  Markdown `message` field. Never display raw JSON, partial Story data, or
  partial A2UI data. The final strict response is authoritative. A malformed,
  incomplete, or oversized response produces no candidate or surface. Create
  a candidate only after full Story validation. Activate an A2UI surface only
  after decoding and validating every message. For Markdown links, invoke the
  trusted external-link action only after an explicit click, and only for an
  HTTP(S) URL with no embedded credentials.
- **App-owned stream contract (Proposed).** Emit each event with
  `requestId`, `projectId`, `projectVersion`, `editionIds`, `sequence`, and
  `type`. Sequence starts at 1 for each request and increases by 1. `start`
  has no payload; `delta` has a `delta` string; `complete` has the final
  `message`; `error` has an error `message`; `cancelled` has no payload.
  Expose `onChatStream()` with an unsubscribe function. **Stop** uses the
  existing `cancelChatRequest` operation. Stop the request at 120 seconds.
  Suppress duplicate and late events after completion, cancellation, failure,
  or a stale project/version binding. Stream status and text never authorize
  Apply, activate an unvalidated surface, or write project data.
- **Plan response (Proposed).** Plan mode remains unavailable as stated in
  CHAT-43. Its existing plan schema does not enable streaming, candidate
  creation, or Autopilot.
- **Ownership.** Main owns request/candidate identity, revision binding,
  protocol validation, and action authorization. The Fluent renderer owns
  only presentation and user gestures. The canvas host owns instances and
  selection; `ProjectStore` remains the only source write boundary.

### Canvas/session bridge — Proposed

The installed SDK 1.0.28 declares canvas RPC methods at
`session.rpc.canvas.list`, `listOpen`, `open`, `close`, and `action.invoke`.
Its `createCanvas` declaration supplies a provider type, input schema,
actions, `open`, and `onClose`. The app still owns the native renderer; the
SDK does not supply one. Keep these identities separate:

| Identity | Meaning |
| --- | --- |
| `canvasId` | Registered canvas type |
| `extensionId` | Canvas provider |
| `instanceId` | One panel instance |
| `sessionId` | Owning agent session |
| Project, edition, document, cue, and action IDs | Demo Creator domain identity |

The user and agent update one app-owned state. An agent action is not an
automatic UI button. The app renders only registered declarations with
Fluent UI and returns user actions as validated typed data to the owning
session. `action.invoke` returns raw JSON; validate that value without
assuming a wrapper. Local user edits update app state without starting an LLM
turn. An explicit message path such as `session.send` starts a turn.

The installed types support unavailable/reconnecting, reopening the same
instance, durable recorded/removed canvas state, and resume through
`openCanvases`. Do not claim that `CanvasOpenedData.reopen`,
`OpenCanvasInstance.availability`, or a `rehydrate` reason exists. The exact
private Copilot host renderer, iframe behavior, and reconnect behavior remain
unknown. Do not persist transient iframe URLs. On restore, reconcile the
owning session and domain context; never replay user actions, mutations,
requests, or approvals. These methods are a verified SDK surface, not proof
that Demo Creator has implemented canvas routing.

### Bounded A2UI 1.0 profile — Proposed

The upstream A2UI 1.0 schemas, catalog, and fixtures are vendored at the
immutable commit in CHAT-7. The source manifest records SHA-256 digests.
Tests validate the app catalog against the upstream catalog-definition schema
and validate the official contact-form fixture against the upstream message
schema. These checks do not make A2UI 1.0 a stable release.

Each `a2uiMessages` item contains a JSON-encoded upstream A2UI 1.0 message.
Main decodes and validates the complete array before accepting at most one
surface per response. It supports
`createSurface`, `updateComponents`, `updateDataModel`, and `deleteSurface`.
The full protocol defines other message types, but this profile rejects them.
The renderer does not send A2UI actions back to the model.

Main validates the full batch before it attaches a host-owned surface to the
candidate. The host projection contains the active request ID, saved project
version, a host-generated surface ID, the fixed `root` component ID, and the
validated catalog components. These fields are not model authority. The
surface remains active only while its candidate, request, project, and saved
version remain current. Stop, discard, Apply, source invalidation, or project
switch removes its actions. Reopen restores inert text history, not live
protocol messages or bindings.

| Wire message | Accepted shape and lifecycle |
| --- | --- |
| `createSurface` | Exactly one surface with catalog ID `demo-creator.chat.v1`. The model may provide components inline or in a later update. `sendDataModel` must be false; a data model, if present, must be empty. |
| `updateComponents` | Updates only the created surface. Component IDs are unique within each update. Updates may add components or replace existing components. The final tree has one `root`. |
| `updateDataModel` | Accepted only for an empty root data model or a deletion (`null`). It cannot introduce bound values or data. |
| `deleteSurface` | Deletes the created surface. No later message may update it. A deleted surface has no actions. |

Validate the complete message batch before publishing its surface. A valid
batch ends with one rooted, rendered surface or a deleted surface, never an
unresolved surface. Each message is limited to 64 KiB of UTF-8 JSON, the full
array to 256 KiB, the response to 32 messages and 64 components, and the tree
to depth 8. The app accepts one surface only.

| Enabled component | Accepted properties | Fluent rendering |
| --- | --- | --- |
| `Text` | Only static `text`, at most 4,000 characters, and the `caption` or `body` variant. No data paths, interpreted markup, automatic links, or template binding. | Escaped Fluent Text |
| `Column` | Only an explicit child list with 1–16 IDs and optional alignment. | Host-owned vertical layout using Fluent tokens |
| `Row` | Same explicit child-list shape as Column. | Responsive host-owned horizontal layout using Fluent tokens |
| `Button` | Only a Text child and a local `functionCall` to `reviewStory` or `openCurrentEditor`, with empty arguments and the app catalog ID. | Fluent Button with matching visible and accessible names |

IDs are 1–64 ASCII letters, digits, underscores, or hyphens. The tree has one
`root`, maximum depth 8, no cycles, dangling references, shared children, or
unreachable components. Unknown properties/types and all dynamic bindings
are rejected. Main enforces limits before rendering the component tree. An
over-limit or invalid batch shows an app-owned **Interactive content is
unavailable** notice with a content-free diagnostic. A valid Story remains
available for review. Text is escaped and is never interpreted as HTML,
Markdown actions, or a command.

Only these actions are enabled:

| Action name | App-held prerequisites and effect |
| --- | --- |
| `reviewStory` | Exact Button label **Review in editor**. Main checks the active candidate, request, saved revision, and current Button binding. Opens the selected edition editor; it does not Apply. |
| `openCurrentEditor` | Exact Button label **Open edition editor**. Main checks the active candidate, request, saved revision, and current Button binding. Opens the existing edition canvas at its retained selection; it does not read or write project content. |

An accessible Button activation asks main to authorize one of these local
navigation actions. Main resolves the project and edition from current app
state, never from model-supplied parameters. A2UI 1.0 renderer-to-agent
`action` messages and remote function calls are not sent. Forged, stale,
deleted, historical, unknown, or invalid bindings dispatch nothing.
Apply/Discard/Undo remain trusted editor controls. Do not register the wider
CHAT-13 function list.

### Unchanged and later boundaries

- **Canvas contract.** Each canvas type declares its input schema and actions.
  The catalog is app-owned. M1b currently enables only the initial authoring
  types and actions; future registered types must not appear as callable
  actions before their capabilities exist. The proposed session integration
  is not implemented.
- **Edit operations.** The story model's typed edit operations are the only
  write path for chat, canvases, and editors. The project store owns them.
- **Later ownership.** A future triage service owns triage results and a future
  job monitor owns job status/stall detection. Neither is required for the
  bounded request, editor, protocol, composer, Fluent, or dictation revision.

## Failure and recovery

- In the proposed revision, preflight or dispatch failure leaves the message
  editable and sends no automatic retry. Stop abandons the request and all
  late results. A failed A2UI batch cannot hide a valid candidate or enable an
  action; open the ordinary editor review through a trusted app control.
- Invalid or stale editor comparisons never write source. Preserve dirty
  buffers, show the version conflict, and require a fresh comparison or Send
  as CHAT-41 specifies. A failed Apply keeps the candidate available; a
  metadata-only failure must not replay Apply.
- Voice failures release the device, cancel the owned job, and preserve typed
  text. Cleanup failures are visible and block further recording. Missing
  local setup or rejected Windows permission leaves typing fully usable;
  there is no remote fallback.
- In the broader proposal, if triage is unavailable, the agent asks the author
  to choose the intent and edition from a ChoiceSet. M1b has no triage service.
- If an LLM agent fails partway through a change, the app discards the partial
  change set. The story model never holds a half-applied change.
- In the broader proposal, if an undo affects dependent change sets, the app
  asks whether to undo them too. M1b instead invalidates its single undo record
  when the source changes, as defined in CHAT-37.
- If a canvas fails to load, the chat shows the failure and a link to the
  equivalent structured editor. Navigation must also offer that editor when
  chat or the agent is unavailable.
- If saving project edits fails, retain the last saved project and keep
  unsaved edits visible. If only metadata saving fails after a project commit,
  retain that commit and report the metadata failure separately (CHAT-39).
- If a restored canvas target no longer exists, open the parent editor and
  explain the missing selection instead of recreating or changing project
  source.
- If an approval expires or its details change, the action doesn't run, and
  the agent shows a new ApprovalCard.

## Acceptance and validation

### Proposed revision — all checks Planned

These checks do not inherit the baseline evidence below. Use fake SDK,
protocol, device, and engine fixtures first. A future real microphone,
network request, engine/model provisioning, or package change needs its own
authorized implementation/validation task; none occurs during this design.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| Send is one deliberate action with exact, disclosed context (CHAT-40). | Fake SDK: Enter and Send each dispatch once with exact no-resource `{message, story}`, displayed instructions/schema/model/effort, and no ambient data. Opening Request details never gates Send. For selected resources, compare prompt and attachment bytes/digests with the disclosed snapshot. URL references must finish local capture and redaction review before a separate **Send with reviewed page**. M1 Generate draft stays description-only. | Planned |
| M1 Generate draft posts its disclosure and runs without a confirmation dialog (CHAT-35). | In Electron with a fake SDK, click **Generate draft** and verify one visible chat message with a separate `project description only` disclosure line, one request, and no modal. Check the request includes only `project.description`; confirm the candidate remains separate until explicit **Apply** or **Discard**. | Planned |
| Description-only draft streams only its bounded Markdown field (CHAT-35, 40). | With a deferred fake SDK response, click **Generate draft**. Confirm that the request remains description-only and that only matching root `message` deltas appear as Markdown. Invalid or canceled results show no candidate; no Story or A2UI data appears in the stream. | Planned |
| Interactive streaming shows only bounded Markdown and never previews unvalidated output (CHAT-40). | Feed valid, split, malformed, oversized, truncated, and reordered root-message deltas plus tool, subagent, and reasoning events. Confirm only the matching root `message` field appears as Markdown; no raw JSON, Story, or A2UI data appears. Confirm no candidate becomes active before the final response schema and Story validation pass. Validate A2UI messages separately: suppress invalid surfaces without rejecting a valid Story. Verify the 16,000-character message limit and exact single-edition and batch response shapes. | Planned |
| URL references are read before Send and need author review (CHAT-40, PIPE-RESOURCE-15). | Use a fake WebView2 reader and fake model. Confirm the first Send shows **Reading Azure portal page…** or a public-page status, emits no model call, and can be canceled. Verify local redaction, exact capture review, explicit **Send with reviewed page**, timestamped cache reuse, stale refresh, and no automatic capture when the model suggests another reference. | Planned |
| Stream events remain bound to one request and stop safely (CHAT-40). | Test event sequence starting at 1, project/version/edition binding, unsubscribe, Stop, the 120-second deadline, stale project changes, duplicate terminal events, and late deltas after every terminal state. Confirm no late candidate, surface, or source write. | Planned |
| Markdown links require a safe explicit action (CHAT-40). | Render Markdown with HTTP(S), credential-bearing, non-HTTP(S), malformed, and plain-text URLs. Confirm only an explicit click on a valid HTTP(S) URL without credentials invokes the trusted external-link action. | Planned |
| Composer keyboard and request failures preserve work (CHAT-40). | Test IME active/end events, key code 229, repeated Enter, Ctrl+Enter/Shift+Enter, popup Enter, empty input, dirty-save Cancel/Save, changed model/revision/resource bytes, missing readiness, duplicate send, and retry. Assert no unintended send, no silent save, and preserved text. | Planned |
| Stop cannot produce late changes (CHAT-40). | Hold a fake SDK request, Stop, release a response/action after abort succeeds or fails, then reopen. Assert no candidate, write, action, or automatic resend; cleanup is attempted and errors shown. | Planned |
| The actual edition editor displays every proposed M1 field and order change (CHAT-41). | Fixture with added/removed/moved cues/actions, changed narration/kind/summary/target, empty fields, and a moved-and-edited item. Check editor-local old/new values, colors plus icons/labels, counts, Next/Previous, and unchanged saved/dirty source before Apply. Confirm Pack fields are absent from the diff. | Planned |
| M1 hides Pack UI and preserves stored `componentRef` values (CHAT-37, 41). | Seed a project with an existing `componentRef`. Check that the editor and candidate diff show no Pack ID, field, picker, badge, or Pack status. Edit narration and Apply a candidate; verify the stored `componentRef` is unchanged. | Planned |
| The editor uses a document-first reading state with keyboard-accessible controls (CHAT-41). | Check the resting editor with no row controls obscuring story content. Reveal row controls with pointer hover and keyboard focus; tab to each control, verify visible focus, and perform each action without a pointer. Confirm essential review actions remain visible. | Planned |
| Review controls preserve save and selection safety (CHAT-41). | Apply/Discard/Undo from the editor, including duplicate gestures, dirty buffers, external version changes, failed YAML and metadata saves, removed selection, refresh, and reload. Assert one whole-set save, Draft state, other-edition preservation, source-first metadata, guarded Undo, and stable canvas/selection/focus. | Planned |
| Genuine pinned A2UI messages render through the bounded catalog (CHAT-7–13, 42). | Verify the pinned 1.0 schema/catalog/fixture digests; validate the app catalog and official fixture against upstream schemas. Feed supported `createSurface`/`updateComponents`/`updateDataModel`/`deleteSurface` batches through the strict response and host candidate boundary. Verify Fluent components and main-authorized accessible Button actions. | Planned |
| Invalid A2UI cannot render executable content or act (CHAT-42). | Test wrong version/catalog/request/revision/sequence, unknown fields/types/actions, raw markup, dynamic paths, cycles, missing/duplicate/shared/unreachable nodes, invalid lifecycle, hostile action context, and limits at/over each ceiling. Verify inert notice and content-free diagnostics; a valid Story still opens in the editor. | Planned |
| UI actions cannot cross request or approval boundaries (CHAT-42). | Forge/replay action IPC requests, change source or Button bindings, delete the surface, Stop, Apply, Discard, switch project, and reopen. Assert no dispatch, send, mic access, external effect, or implicit Apply/Undo. Valid navigation actions affect only the bound existing canvas. | Planned |
| Modes and model/settings use only delivered capabilities (CHAT-43–44). | Fake live lists with effort support/value variations, absent limits, disabled models, empty/error/refresh states, and an `Auto` entry. Check local search, real IDs/names, `Auto` is never offered, accurate context-window units, no fake large-window switch, effort passed to SDK, and incompatible effort reset. Plan cannot produce a candidate; Autopilot is disabled. | Planned |
| Chat matches the supplied reference without showing the agent name (CHAT-36, 43). | Compare the transcript and composer with the supplied reference. Verify flat assistant prose with no visible agent-name header or chip, pale right-aligned user bubbles, generous spacing, compact collapsed summaries backed by real events, context chips above the broad rounded composer, and its compact plus/mode/model/mic/dark Send toolbar. Check the slightly overlapping green/yellow logo badge. Verify accessible role/status names remain present, and no fabricated identity, activity, count, or progress appears. | Planned |
| Composer and editor review are accessible and responsive (CHAT-32, 41, 43–44). | Keyboard and screen-reader checks at 640/720/800/1280 CSS pixels and 200% zoom, in light/dark/high-contrast/forced-colors. Verify toolbar order, text growth, visible Send/Stop/mic state, focus, no page overflow, and understandable diff labels without color. | Planned |
| Fluent UI 2 covers the complete app (CHAT-46). | Inventory all existing screens and control states, including editors, resources, navigation, Settings, dialogs, badges/icons, and A2UI output. Check mounted official Fluent components, provider/tokens, and Fluent System Icons against the inventory. Fail completion for custom lookalikes, emoji, or unstyled app `<select>` controls; exclude only documented system UI. | Planned |
| Settings and related menus work by pointer and keyboard (CHAT-46). | In Electron, activate Settings and each related menu through pointer and keyboard. Assert the intended handler runs once; check accessible names, icons, hit targets, arrow-key navigation, Escape, focus return, popup stacking/clipping, and no overlap with adjacent controls. Verify real mounted Fluent components, not class names or static markup. | Planned |
| Frame controls match the supplied reference and retain safe behavior (CHAT-36, 46). | Compare minimize, maximize/restore, and close against the supplied frame screenshot. In Electron, exercise each control by pointer and keyboard; verify accessible names, usable hit targets, and guarded close without changing project data. | Planned |
| Copilot and GitHub icons stay distinct; the Copilot badge is slightly overlaid and truthful (CHAT-36). | Verify the Copilot product icon appears on Copilot-specific surfaces instead of a generic Fluent bot. Verify GitHub icons remain unchanged on GitHub-specific surfaces. Drive checking, ready, and failure states with a fake SDK; assert the green badge slightly overlaps the Copilot logo's lower-right edge only for confirmed readiness and the yellow badge appears on issue. Check the icon's accessible status and Settings action. | Planned |
| The Fluent migration preserves existing behavior (CHAT-46). | Re-run the existing project save/reload/close, media/reference, model-readiness, canvas/history, responsive, keyboard, and source/metadata failure scenarios against the migrated renderer. Check dialogs, tooltips, dropdown search/selection, theme updates, focus, and screen-reader names. No resource/navigation feature expansion. | Planned |
| Dictation is local, visible, and never auto-sends (CHAT-45). | Fake device/engine: explicit permission/start/Stop, editable caret insertion, typed-text preservation, silence, changed draft/selection/project, length overflow, and explicit Insert/Discard. Deny network and spy on SDK/Story saves; no speech path calls either. Verify offline operation without Copilot readiness. | Planned |
| Voice setup and bounded cleanup fail honestly (CHAT-45). | Test absent/corrupt/wrong-version engine/model, denied/no device, bad PCM/chunks, duration/byte/memory/thread/process/time/file limits, crash, cancellation, close/hide/renderer loss, late result, restart leftovers, and deletion failure. Assert released tracks, owned-process cancellation, no silent provisioning, no logs of audio/text, no fallback, and preserved typed draft. | Planned |
| A packaged local engine works within the proposed limits (CHAT-45). | After explicit setup approval, verify pinned runtime/model provenance, terms, Windows package execution, offline transcription from a synthetic audio fixture, cancellation, measured peak resources, and scratch cleanup. Real microphone UX is a separate explicitly authorized device check. SDK/type fixtures alone do not prove this. | Planned |
| All three panels collapse, reopen, and resize without losing work (CHAT-47). | In Electron, collapse and reopen Projects, canvas workspace, and Chat. Resize each splitter by pointer and keyboard; check bounds, accessible values, minimum sizes, focus, recoverability, and no overflow at 640/720/800/1280 CSS pixels and 200% zoom. Confirm editor and composer state remains intact. | Planned |
| The tabbed canvas host preserves editor state and exposes only delivered types (CHAT-48). | Switch between Editor and Changes while unsaved edits and selections exist. Confirm Activity is marked Proposed until implemented; Preview and Renders do not appear as inactive controls. | Planned |
| Changes shows real Demo Creator diffs and safe actions (CHAT-49). | Use a real candidate with added, changed, removed, and moved story items. Verify filtering, hierarchy, counts, before/proposed and before/saved labels, changed-item navigation, and guarded Apply/Discard/Undo. For the proposed project-history extension, verify named local checkpoints, committed-versus-working-tree state, compare, and restore through the guarded project-store path; confirm no arbitrary file staging or history rewrite appears. | Planned |
| Navigation respects project and edition ownership (CHAT-53). | Open project details and References, then switch edition-owned Editor/Changes tabs and restore old metadata. Confirm no peer project/reference/edition-navigation canvas tabs, no transferred canvas identity, and preserved edits/selection/scroll. | Planned |
| Chat mentions preserve explicit targets and bounded context (CHAT-54). | Fake SDK plus Electron: use the accessible picker and keyboard; insert and remove edition and Reference mentions at the caret; verify literal and pasted `@` text stays plain until selection. Test duplicate names, rename, delete, stale IDs, and project changes. Confirm edition mentions resolve by ID as update targets; selected References are context only, show exact included content in optional Request details, and never broaden to linked or unselected content. Unsupported or unavailable Reference content blocks Send instead of being omitted. Selection never sends or applies. | Planned |
| Chat updates explicit targets across inactive editions safely (CHAT-54). | Fake SDK plus Electron: target A and B while C is active. Assert the exact `{message, editions}` request and strict `{editions}` result; reject missing, duplicate, extra, or invalid results as a whole, including an extra top-level `message`. Also target only A with one selected Reference; assert the one-item request and result, unchanged non-targets, one guarded Apply, and one guarded Undo. Verify that one target with no References keeps the exact legacy `{message, story}` request shape. Review each target in its edition-owned canvas. Test ambiguity, dirty work, stale source, failed save/Undo, duplicate Apply, tab switches, restart, and unchanged C. Assert no implicit send, partial save, or replay. | Planned |
| Each explicit Send has a fresh one-turn owner and stable app panels (CHAT-50). | Fake SDK: complete two deliberate Sends with the candidate resolved between them. Assert different session/request IDs, exactly one structured send per owner, old-owner retirement before replacement, explicit eligible-panel rebinding, stable instance/buffer/selection/scroll, and no transcript or canvas-state input. Reject old-owner callbacks and out-of-scope panel bindings. Failed preflight leaves the current owner intact. M1 Generate draft stays isolated. | Planned |
| Native canvas registration and one editor action use the real installed surface (CHAT-15–21, 33, 50). | Installed-SDK transport fixture: exercise declarations, list/listOpen/open/close/action.invoke, same-instance focus, permitted multiple instances, and one editor open/select round trip. Assert separate provider/type/instance/owner/request/domain identities, raw JSON results without a `{result}` wrapper, and zero `send`/`sendAndWait` calls for user actions or local edits after the response. A synthetic transport result alone is not native-runtime acceptance. | Planned |
| Canvas callbacks cannot claim authority or overwrite stale work (CHAT-50). | Pass malformed/oversized inputs, unknown fields/actions, forged user/approval claims, foreign provider/session/project/edition/item IDs, deleted targets, stale saved versions, and changed local draft revisions. Recheck after deferred asynchronous work. Assert no navigation/write/success for rejected input, no Apply/Discard/Undo through SDK callbacks, no unsent content in model-visible results, and no changed dirty buffers. | Planned |
| Cancellation and rebinding reject late canvas work (CHAT-50). | Hold creation, open, action, and result validation across Stop, timeout, failure, project switch, close, and owner replacement. Include failed abort/disconnect/cleanup. Release callbacks from the old registration epoch; assert no late candidate, state change, success, rebind, or resend. Local panels remain usable without an owner. | Planned |
| Canvas-only native tool filtering is proven before enablement (CHAT-50). | Native-runtime fixture: with renderer opt-in and registered types, record the exact permitted canvas tools and prove unrelated built-in/custom/MCP tools are unavailable. Exercise allowlist/exclusion precedence and negative permission cases without a real project or undisclosed context. Do not retain blanket exclusions that also disable the required tools. | Planned; first validation prerequisite, not proven by declarations or the synthetic transport probe |
| Reconnect and cold resume cannot replay work (CHAT-33, 50). | Native-runtime fixture before cold-resume enablement: re-register declarations/provider for a completed owner, resume with `continuePendingWork: false`, reconcile `openCanvases` and live instances, and preserve local buffers. Test missing/deleted/stale targets, failed recovery, interrupted/uncertain requests, tool/permission work, duplicate delivery, and retired epochs. Assert denial of resumed permissions/external tools, no second Send, replayed request/action/mutation/approval, persisted transient URL, or duplicate panel. | Planned; cold resume is unverified |
| Activity distinguishes SDK facts from app facts (CHAT-24–26, 50). | Fixture `onEvent` during session creation, before create resolves, plus root/tool/subagent events, app preparation/candidate/save outcomes, and transport loss. Verify early binding, deduplication, separate source/timestamps, correct owner/request/epoch and edition scope, one shared run across panels, and collapsed details with visible error/input state. App stream start/complete must never become invented SDK events. | Planned |
| Incomplete Activity remains truthful and safe (CHAT-24–26). | Omit identity, relationships, time, or terminal events; supply chronological `parentId` chains without agent-parent evidence. Assert Unknown/incomplete and no fabricated tree, completion, progress, counts, costs, or controls. Retain the last known fact on disconnect; a retained owner must not look like active generation. Reject late-owner attribution and hide reasoning, tool payloads, sensitive diagnostics, and project content. Restored activity is read-only with no replay. | Planned |
| Four first-party skills are available by default and apply only when relevant (CHAT-51). | With test sessions, verify that only the four named first-party skills are default-enabled, with owning-session scope, task-relevant activation, visible source/version/license and activation outcome, and failure reporting. Use output fixtures with facts, warnings, safety qualifiers, identifiers, code, paths, and numbers. Assert humanization cannot change them or conflict with applicable writing guidance. Before packaging, verify the source record, included-file license scope, required notices, absence of excluded ASD material and broken references, attribution for adapted Microsoft text, and resolution of Wikipedia-derived text rights. Humanizer source acceptance alone does not pass these checks; do not claim ASD-STE certification. | Planned |
| The skills marketplace requires informed, explicit user action (CHAT-52). | Test browse/search/details, source/publisher/version/license/capability disclosure, install approval, enable/disable, update, removal, and failure reporting with an isolated fixture catalog. Assert installation alone does not execute or enable content, grant permissions, or change instructions; untrusted skill text cannot authorize tools. Do not contact a marketplace or download content in this test. | Planned |

### Historical implemented M1b baseline

The following evidence is retained for the original preview-confirm flow,
chat-local native diff cards, and existing renderer. It does not verify
CHAT-40 through CHAT-52, A2UI conformance, local speech, or the physical
project/edition layout proposal.

The live M1b evidence below comes from the 2026-11-04 Windows Electron run
with official `@github/copilot-sdk` `1.0.28`, stored-user authentication, and
the selected model `gpt-6.1-sol`. The test used a new synthetic project and
message in an isolated app profile. It inspected the exact payload preview,
cancelled once without sending, then approved exactly one live request. No
model fallback or second send occurred.

The command was
`node scripts\electron-live-m1b.cjs --authorize-one-synthetic-send`.
After the live response, Apply, and Undo checks passed, the helper timed out
because it expected a success label used only by metadata retry. Normal
metadata saving clears that label; this was a helper assertion failure, not
an observed app save failure. The corrected helper then completed saved-state
verification after a full Electron process restart with
`node scripts\electron-live-m1b.cjs --verify-saved-only test-results\m1b-live-2026-11-04T18-48-01-618Z`.
That run did not send another request. Local evidence and screenshots are in
the ignored `test-results\m1b-live-2026-11-04T18-48-01-618Z` folder; its
`user-data` subfolder is the isolated app profile. `evidence.json` retains the
initial helper failure and the completed verification results.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| M1b reuses M1 editors with shared source, validated actions, and accessible navigation (CHAT-32). | Open the same cue from navigation and chat, change it through each path, and confirm both views update. Complete open, select, edit, save, and close with the keyboard while the agent is disconnected; check labels and focus return. | Verified by `npm run smoke:electron`: Copilot is unavailable during the keyboard open/select/edit/save/close flow; the smoke checks focus return, then opens the same cue from chat and checks the shared editor after apply. |
| M1b keeps an active editor and Chat usable across supported window widths (CHAT-32). | Exercise an active canvas and chat proposal at 640, 720, 800, and 1280 CSS pixels. Check that the layout reflows, primary controls remain visible, and the document, canvas, and chat do not overflow horizontally. | Verified by `npm run smoke:electron`: Chat stacks below the canvas at 640 and 720 CSS pixels, sits beside it at 800 and 1280, and the overflow and control-bound checks pass. Screenshots are saved as `test/artifacts/m1b-responsive-640.png`, `test/artifacts/m1b-responsive-720.png`, `test/artifacts/m1b-responsive-800.png`, and `test/artifacts/m1b-responsive-1280.png`. |
| M1b restores saved history and canvas context without replaying actions (CHAT-33). | Save and reopen a project with an open canvas and selected cue; compare the saved history, instance ID, edition, selection, and source. Confirm historical cards cannot execute an action. Remove the selected item and verify recovery to its parent editor. | Verified by `npm test` (`test/chat.test.ts`) and `npm run smoke:electron`: metadata tests recover missing canvas targets; smoke reopens the project and checks canvas IDs, selected cue, source, history, and inactive historical controls. The live M1b run also restored the saved history, exact canvas instance IDs, active edition, and selected cue after a full Electron process restart and a later renderer reload. Historical controls remained inactive, source remained unchanged, and the request count remained one. |
| M1b rejects invalid, stale, and partial edits and does not claim failed saves succeeded (CHAT-34). | Test invalid IDs, an agent change based on an older source revision, agent failure partway through generation, and a failed save. Confirm saved source is unchanged and unsaved author edits remain available for retry. | Partial: `npm test` (`test/chat.test.ts`, `test/copilot.test.ts`) covers invalid output, stale source during generation and review, SDK failure, and failed YAML replacement. The tests do not check that unsaved renderer edits remain visible after a failed save. |
| M1b keeps authoring usable after chat or canvas failure. | Disconnect the agent and inject a canvas-load failure; verify the equivalent structured editor remains reachable through navigation and can save an edit. | Partial: `npm run smoke:electron` verifies keyboard editing and saving while Copilot is unavailable, then opens the same editors through navigation and chat. It does not inject a canvas-load failure. |
| M1b suggestions and choices can deep-link to an editor without enabling later capabilities. | Exercise a native suggestion/choice card, then open a referenced cue. Inspect the enabled catalog and action allowlist; verify no playback, capture, Pack building, film, or publish action is available. | Partial: `npm run smoke:electron` verifies the candidate card opens the same selected cue, and covers the edit, cancel, review, and send choices. It does not test each initial editor suggestion or run a separate inventory of later actions. |
| M1b approval controls cannot authorize an absent, rejected, inactive, or changed request. | Stub the SDK send and local apply boundaries; test no request, rejection, consumed/reopened requests, changed details, and a valid current approval. Confirm each valid approval runs only its displayed operation, once, with no external action binding. | Partial: `npm test` verifies that missing, canceled, or stale consent cannot send and a consumed apply approval cannot apply twice. The Electron smoke verifies that canceling the preview sends nothing and that a fresh review is needed to send. Reopen and changed-detail approval cases remain untested. |
| M1b sends only the exact consented message and selected saved story; M1 generation stays description-only (CHAT-35). | Seed distinct values in project/edition metadata, other editions, references, paths, media, chat history and canvas state. Inspect both request paths with a fake SDK. Assert byte-for-byte equality with each reviewed prompt and no hidden context; cancel and alter bound details before send and verify no request. Literal text intentionally present in the previewed story is not expanded or fetched. | Partial: `npm test` and the Electron smoke use a fake SDK to compare the preview with the exact `{message, story}` prompt; tests also verify cancel and stale-source rejection before send. Existing M1 tests keep Generate draft description-only. The live M1b run compared the actual SDK prompt byte-for-byte with the reviewed synthetic `{message, story}` payload and checked the displayed instructions and response schema against the SDK call. Cancel sent nothing. The full seeded data matrix remains untested. |
| M1b preserves stored sign-in, live-model selection and fresh-session isolation (CHAT-36). | Reuse the M1 SDK configuration checks for chat; verify a fresh session per send, no tools/discovery/history, disconnect/cleanup, and no provider/model/auth fallback on failure. Verify startup readiness, the checking/ready/issue indicators, and Settings retry without sending project content. Separately verify one consented synthetic live request; fixture results do not prove live isolation. | Partial: `npm test` (`test/copilot.test.ts`) checks stored-user auth, the selected model, no tools/discovery/session history, distinct session folders for two requests, and cleanup. `npm run smoke:electron` uses a fake SDK to check startup failure, Settings retry, ready and issue badges, accessible status labels, and a later renderer startup check; the fake sends no project content. The live M1b run verified stored-user authentication, selection of `gpt-6.1-sol`, and one actual SDK response. It checked empty isolated working/configuration folders and disabled tools, MCP, discovery, hooks, skills, session storage, and extensions. The session disconnected, its folders were removed, and runtime shutdown completed after saved-state verification. No failure fallback was exercised by this live request. |
| A reviewed replacement applies once to only the selected edition and can be undone safely (CHAT-37). | Accept a story and confirm the other project fields are unchanged and the edition becomes Draft. Undo and compare the prior story/review state. Test duplicate apply, manual edits before apply/undo, changed disk version, invalid output and save failure; confirm no newer or partial work is overwritten. | Verified by `npm test` (`test/chat.test.ts`) and `npm run smoke:electron`: tests cover reviewed-to-Draft apply, restoring the prior story/review state, stale source during review, duplicate apply, intervening save before undo, invalid output, and failed YAML replacement. Smoke checks the shared editor and other-edition preservation. The real live response changed only the requested narration to `Welcome to the synthetic garden.` and action summary to `Open the garden overview`. The UI showed both before/after differences and left source unchanged until Apply. Apply updated the shared editor and selected edition, set Draft, and preserved all other fields and editions. Undo restored the complete original project and Reviewed state; invalid and reused undo IDs were rejected without changing source. |
| M1b native cards and canvas actions are closed and inert outside their allowlist (CHAT-38). | Test unknown card kinds, script text, forged/duplicate approval IDs, invalid target IDs and external-operation bindings. Verify safe text fallback, no dispatch, and deep links to the same persistent M1 editor instances. | Verified by `npm test` (`test/chat.test.ts`, `test/copilot.test.ts`) and `npm run smoke:electron`: unknown stored card kinds are rejected, invalid canvas targets recover to a safe editor, forged and reused approvals cannot apply, script-like text renders inertly, and the SDK session exposes no tools or MCP servers. The smoke checks a deep link to the same editor. The live M1b run opened the affected cue from the proposal and verified inactive historical cards with no Apply, Undo, or send control after restoration. |
| Metadata failures and interrupted saves never undo or falsely repeat a source commit (CHAT-39). | Fail YAML replacement, then fail metadata replacement after a successful YAML save. Confirm distinct outcomes and metadata-only retry. Test close while metadata is pending; verify Cancel keeps the app open and Reload recovers metadata without overwriting externally changed YAML. Restart between writes and with corrupt metadata; verify current YAML wins, historical controls stay inactive, and no SDK call or source write is replayed. | Partial: unit tests cover failed YAML replacement, metadata replacement recovery, interrupted requests, and stale project versions. The Electron smoke injects metadata failure after YAML commit, verifies a metadata-only retry does not resave source or send another request, and checks external YAML edit → metadata save failure → close Cancel → Reload recovery. The live M1b run verified saved chat/canvas metadata after Apply and Undo, then restored it after a full process restart and renderer reload without replaying a request or changing source. It also checked that metadata contained no consent, candidate, apply-approval, or undo IDs. A process restart between writes and corrupt-metadata recovery remain untested. |
| Invalid A2UI 1.0 content cannot render or dispatch an action (CHAT-7–13, 42). | Feed an unknown component, invalid property, or executable-looking value through the pinned schema and app catalog. Assert an inert app-owned notice, no raw-payload logging, and no action; a valid Story remains reviewable. | Planned |
| An A2UI action outside the bounded catalog cannot run (CHAT-42). | Test unknown function names, non-empty arguments, invalid bindings, stale surfaces, and replayed actions. Assert no dispatch and an inert notice. | Planned |
| A future external action requires a current, action-bound approval. | Only after a capability-specific catalog and approval contract are approved, test resource creation, publish, delivery, or capture changes. The current bounded A2UI catalog exposes no external action. | Planned |
| A stale approval cannot authorize a changed action. | Only after an external action is approved for implementation, change its target or details after display and assert that it does not run. | Planned |
| Each chat-driven story change is shown as a diff and can be undone in one step, restoring the previous story hash. | Test that applies and undoes a change set. | Planned |
| A registered canvas action and local edit use the owning session contract. | With a fake SDK, round-trip typed values through `action.invoke`; update the app-owned canvas state locally and confirm that the edit does not start an LLM turn. Confirm the next explicit turn receives only its disclosed input. | Planned |
| A real request appears in Chat and Activity without a separate jobs panel. | Use actual request events to verify one compact Chat card, collapsed tool-detail rows, and the same run in the middle Activity canvas and project/edition indicator. Keep status, errors, and input requests visible when details are collapsed. | Planned |
| A job is reported stalled only when its type-specific threshold and real events support that status. | Test an approved threshold with a fixture that stops real progress events. Missing events or an undefined threshold must show Unknown, not a stall claim. | Planned |
| No token or key appears in chat messages or cards. | Scan of chat transcripts after a session that uses every connection, with seeded secrets. | Planned |
| Every chat-initiated action has an audit log entry. | Integration test that compares actions with log entries. | Planned |
| Text in a captured page that asks the agent to publish doesn't produce an approval or action. | Test with a seeded instruction in a capture. | Planned |

## Rollout and compatibility

The original M1b foundation sits between M1 and M2 as defined in the
[roadmap](./milestone-roadmap.md#rollout-and-compatibility). The bounded host,
native cards, original consent flow, and save contracts have the historical
evidence above. The user-directed revision is Proposed, not a release claim.
Deliver the Fluent renderer migration, one-step send, editor review, and
bounded A2UI adapter through explicit implementation work, retaining existing
manual editing and save/recovery guards. Enable voice only after engine/model
setup, packaging, resource-limit, and offline checks pass. No automatic
recording, model download, or network request is part of an upgrade.

Keep the M1 project schema unchanged for this chat revision. Any resource
schema change belongs to its separate proposal; the requested physical
layout separately depends on ADR 0009. CHAT-53 changes navigation ownership,
not the stored story schema. CHAT-54 requires a scoped request/result and
batch-operation amendment, not the future SDK canvas bridge. Preserve saved history and
canvas selections; restore old consent/candidate cards as inactive historical
text, never live A2UI messages. Do not retain consent grants or candidates
through a migration. Fluent changes presentation, not project data.
Pin the A2UI wire profile and catalog independently. Any schema/action change
requires an explicit reviewed catalog revision and compatibility fixtures;
never silently enable a component or action that a newer model emits.

## Open questions and decisions

The one-step send, editor-local diff, Fluent UI 2, three-panel workspace,
Changes canvas, dynamic two-way session canvases, and bundled-skill and
marketplace requirements are user-directed. Their implementation and
acceptance remain Proposed or Planned as stated above. A2UI 1.0 is a Release
Candidate at the pinned upstream commit, not a stable release.

Resolve these items before enabling their features:

1. **Local speech adapter — implementation owner/Lead:** Select and verify
   the exact Windows `whisper.cpp` build/model pair, executable invocation,
   result format, provenance/terms, packaging, and enforceable resource limits.
   No installed usable engine is established. This blocks voice readiness,
   not typing or the rest of the chat revision; see ADR 0012.
2. **F1 canvas session host — Integrations:** The ownership design gate is
   resolved by CHAT-50 and
   [ADR 0008's bounded technical decision](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md#dynamic-canvas-and-session-integration--proposed):
   one fresh single-turn owner per explicit Send, retained for canvas-only
   actions and never sent another model turn. No author choice is needed
   within that disclosed boundary. Implement real `onEvent`, the owner
   lifecycle, and one editor round trip first. Exact native canvas-only tool
   filtering and cold-resume/no-replay recovery remain validation
   prerequisites; declarations and the synthetic transport probe do not
   establish either. Private host/iframe behavior remains unknown. A shared
   conversational session across Sends is outside F1 and would need a new
   disclosure decision, not an assumed history-free SDK option.
3. **A2UI conformance — implementation owner:** Verify the vendored A2UI 1.0
   Release Candidate schemas, catalog, fixture revision, and recorded digests
   against CHAT-7. Resolve any mismatch before enabling the adapter. Do not
   substitute another protocol version or fetch schemas at runtime.
4. **Fluent migration — implementation owner:** Verify the pinned React and
   Fluent packages in Electron and complete the mounted-control inventory,
   theme updates, keyboard, accessibility, and visual checks. Pins or static
   markup do not prove completion.
5. **Bundled skills — Lead:** Maintain the
   [F2 source/license contract](#f2-source-and-distribution-record).
   The author accepted `blader/humanizer` 3.1.0 as the exact source, not its
   distribution. Resolve included-file copyright boundaries, the planned
   MIT-only STE variant's exclusions and repaired references, Microsoft
   attribution where text is adapted, and Wikipedia-derived text rights before
   packaging. Integrations owns eventual runtime implementation after F1 and
   those checks; F2 remains Proposed and its acceptance remains Planned.
6. **Skill activation — Lead/implementation owner:** Define how the owning
   session selects a relevant default-enabled skill and reports activation or
   failure in Activity. Skills do not grant tool permissions or override
   factual, safety, or applicable writing requirements.
7. **Skills marketplace — Lead:** The
   [F3 source options and fixture proposal](#f3-source-options-and-fixture-catalog--proposed)
   record two documented choices: A, a pinned Anthropic public catalog with a
   reviewed skill-path allowlist, or B, skills.sh directory discovery with an
   unresolved directory interface and per-source rights. A is a recommendation
   only; neither source is selected or Accepted. The author must choose the
   initial real source before integration approval. Resolve included-file
   rights, publisher/trust evidence, and any account or purchase requirements;
   a digest establishes none of these. B also needs an approved telemetry
   boundary. Original local fixtures do not require a source choice merely to
   document the proposal. F3 remains Proposed, acceptance Planned, and
   implementation blocked on F2 and separate approval. No Copilot marketplace
   compatibility, download, account, payment, or runtime approval is implied.
8. **Job monitoring:** Set a stall window for each supported job type only
   after the runtime supplies enough real events to measure it.
9. **Cross-edition batch — Lead:** Approve CHAT-54's explicit targets,
   payload/response, whole-batch Apply/Undo, and canvas-review navigation
   exception before implementation. This replaces the one-selected-edition
   boundary only for that path. See C3/D1 in the authoritative completion plan.

The following are later product questions, not blockers for the bounded
authoring UI:

1. Should the Demo Creator agent be exposed to other tools as a Model Context
   Protocol (MCP) server or as an Agent2Agent (A2A) agent?
2. Which future job types need a stall window?

Related decisions:
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md),
[ADR 0002](../architecture/decisions/0002-llm-generation-with-decision-model-control.md),
[ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md),
and [ADR 0012](../architecture/decisions/0012-local-composer-dictation.md).
