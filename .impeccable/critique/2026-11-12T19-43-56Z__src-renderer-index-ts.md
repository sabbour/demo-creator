---
target: Chat experience
total_score: 22
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
timestamp: 2026-11-12T19-43-56Z
slug: src-renderer-index-ts
---
Method: dual-agent (A: `critique-a-design` · B: `critique-b-detector`)

## Chat experience: 22/40 - Acceptable

**Chat looks like a conversation, but story chat does not behave like one.** The composer is close to the Copilot desktop app. The conversation layer behind it is not. Fix memory, proposal flow, and streaming accessibility before visual polish.

Line numbers refer to the working tree on 2026-11-12. `src\renderer\index.ts` has uncommitted changes, so the numbers can move.

### Design specificity

The cards are authored for this product. The proposal summary counts cues and changes for an edition. The batch card links each edition to its own review. The undo card names a story change (`src\renderer\index.ts:4334`). The `@` mentions for editions and references fit the story model (`index.ts:276-281`).

The conversation layer is generic and below the category baseline. Message rendering, markdown, message actions, sessions, and scrolling could belong to any chat product. They are also thinner than the products the author compares this app to.

The deterministic scan returned **zero findings** for `src\renderer\index.ts`, `src\renderer\fluent.ts`, and `src\renderer\index.html`. Its rules inspect text patterns. They do not detect conversation, live-region, or focus problems. There were no false positives.

Live inspection used a separate Electron profile at 1280 px and 700 px on Welcome (no project open). It confirmed the composer layout, the model chip in the composer, auto-grow to several lines, and the stacked layout at 700 px. Project chat, streaming, and proposals come from source. Browser overlay injection was skipped: the target is an Electron renderer with no localhost URL. **No visual overlay was produced.**

### Design health

All ten measures apply to this task-oriented surface.

| # | Measure | Score | Main issue |
|---|---|---:|---|
| 1 | System status | 3/4 | Clear stages and Stop; no step or tool detail |
| 2 | Match with the author's task | 2/4 | "Historical candidate diff. Controls are inactive." and disabled "Plan / Autopilot" leak internal terms |
| 3 | Control and freedom | 2/4 | Stop and Undo exist; no edit-and-resend, no new chat, Send blocked while a proposal is open |
| 4 | Consistency | 2/4 | Multi-turn look with single-turn behavior; "Review changes" on a proposal the app applies at once |
| 5 | Error prevention | 3/4 | Strong stale-proposal guards and a reason for every disabled Send |
| 6 | Recognition over recall | 2/4 | The author must restate earlier turns; Welcome has no suggested prompts |
| 7 | Efficiency | 1/4 | No Esc to stop, no focus shortcut, no Up to edit, no copy or regenerate, no typing while streaming |
| 8 | Minimalist design | 2/4 | Story empty state stacks one primary action, two examples, and three gray notes |
| 9 | Error recovery | 3/4 | Error bar with Retry and request ID; Retry does nothing visible if the draft changed |
| 10 | Help | 2/4 | Honest scope disclosure; no guidance on what Chat can do |
| | **Total** | **22/40** | **Acceptable; the conversation layer needs work** |

### Overall impression

The composer is the strongest part. Enter sends, Shift+Enter adds a line, the input grows, and the model and effort picker sits inside the composer. That matches the Copilot desktop app. Behind it, story chat forgets every earlier turn, blocks the next message while a proposal is open, and rebuilds the whole transcript on each streamed token. The biggest opportunity is to make story chat a real conversation that refines one open proposal.

**Cognitive load is high: four of eight checks fail.** Single focus, chunking, visual hierarchy, and working memory fail. Grouping, one decision at a time, minimal choices, and progressive disclosure pass. The composer toolbar shows six controls: context, mode, model and effort, usage ring, Mic, and Send.

**Emotional journey:** Welcome opens with a privacy notice instead of an invitation: "Copilot receives only your message. This setup request has no tools or project history." (`index.ts:3954`). Sending feels good: stages are clear and Stop replaces Send. The proposal return is the high-stakes moment, and it is confusing. The app starts to apply the change at once, while the message still offers **Review changes**. A follow-up such as "make cue 2 shorter" is the low point: Send is blocked, and the next turn forgets the last one. The **Story change applied** card with Undo ends the flow well.

### What works

- **The composer matches the benchmark.** Enter sends, Shift+Enter adds a line, IME composition is respected, and the input grows (`index.ts:12135-12165`). The model and effort menu is in the composer, grouped and searchable (`src\renderer\composer-settings.ts:56-92`). Stop replaces Send while a request runs.
- **Status and disabled reasons are honest.** Every disabled Send has a reason (`index.ts:2969-3011`). Stop text states what was already sent (`index.ts:6296`). A cut-off stream shows "Incomplete response." (`index.ts:3932`).
- **Cards fit story editing.** Proposal, batch, and undo cards speak in cues, changes, and editions (`index.ts:3860-3872`, `4249-4300`, `4334`).

### Priority issues

1. **[P1] Story chat forgets every earlier turn.**

   **Problem:** The transcript reads as a conversation. Each Send carries only the new message and the saved story. The author types "Shorten cue 2", then "Now cue 3 too". The second request does not know what "too" means.

   **Evidence:** The main process rejects any payload that is not exactly `message` and `story` (`src\main\copilot.ts:1099-1106`). The renderer sends only the current message (`index.ts:6212-6217`). Welcome chat already sends earlier turns (`copilot.ts:136-140`). The spec puts a story-chat session out of scope (`docs\specs\chat-and-agent-ui.md:3323`).

   **Fix:** Send the last N story-chat turns with the story, as Welcome does. Mark them as untrusted history in the instructions. Until that ships, show a fixed hint above the composer: "Each message starts fresh. Copilot sees this message and the saved story."

   **Benchmark:** The Copilot desktop app and VS Code Copilot Chat keep the conversation in context for each session.

   **Suggested command:** `/impeccable shape`, then `/impeccable clarify`

2. **[P1] An open proposal blocks the conversation.**

   **Problem:** The author cannot refine a proposal by chatting. Send stays disabled until the author applies or discards it.

   **Evidence:** `canSend` requires `!chatCandidate && !chatBatchCandidate` (`index.ts:2942-2948`). The tooltip says "Review or discard the current proposal first" (`index.ts:3011`).

   **Fix:** Let a new message refine the open proposal. Replace the candidate and show the new diff against the saved story. Keep **Discard** on the card.

   **Benchmark:** VS Code agent mode lets the user keep chatting while edits wait for Keep or Undo.

   **Suggested command:** `/impeccable shape`

3. **[P1] Streaming rebuilds the whole transcript inside a live region.**

   **Problem:** Each streamed delta re-renders all messages. A screen reader can announce the transcript again or in fragments. Keyboard focus on a message control, such as **Review changes**, is lost on every token.

   **Evidence:** `#chat-history` has `role="log" aria-live="polite" aria-relevant="additions text"` (`index.ts:246`). Each stream event calls `renderChatHistory()` (`index.ts:4186`), which calls `chatHistory.replaceChildren()` (`index.ts:3812`).

   **Fix:** Append and patch only the streaming node. Set `aria-busy="true"` on the log during the stream. Announce completion once in a separate status region. Keep stable DOM nodes for finished messages.

   **Benchmark:** VS Code Copilot Chat signals progress and completion with accessibility signals and offers an accessible view of the response.

   **Suggested command:** `/impeccable harden`

4. **[P2] The apply flow contradicts its own controls.**

   **Problem:** PRODUCT.md says the author applies or undoes chat changes. The renderer starts to apply a returned proposal at once. The message still shows **Review changes**, and the notice says the app is checking permission. The author cannot tell if the story already changed.

   **Evidence:** `applyReturnedProposal = hasStoryChanges` (`index.ts:6251`), then `await applyReturnedChatProposal(...)` (`index.ts:6284`, `6601-6620`). The message button is built at `index.ts:3860`.

   **Fix:** Use one card with one state. Proposed: **Review** and **Apply**. Applied: "Applied", **View diff**, and **Undo**. Remove the duplicate button from the message bubble.

   **Benchmark:** VS Code shows a single Keep or Undo bar for pending edits.

   **Suggested command:** `/impeccable clarify`

5. **[P2] Messages have no actions.**

   **Problem:** The author cannot copy a reply, regenerate it, or edit and resend the last message. Retry exists only in the error bar. If the draft changed, Retry only moves focus to the composer, with no message.

   **Evidence:** Message rendering adds no action row (`index.ts:3809-3935`). Retry logic is at `index.ts:6269`; the error bar is in `src\renderer\fluent.ts:404-413`.

   **Fix:** Add a hover and focus action row on assistant messages: **Copy** and **Retry**. Add **Edit** on the last user message. Open it with the Up arrow in an empty composer.

   **Benchmark:** VS Code Copilot Chat offers copy, retry, and edit on requests.

   **Suggested command:** `/impeccable harden`

6. **[P2] No sessions, no new chat, no jump to latest.**

   **Problem:** Each project has one endless chat. Old cards pile up as "Historical … Controls are inactive." (`index.ts:3916-3924`). Auto-scroll stops after the author scrolls 20 px up, and nothing brings them back.

   **Evidence:** Scroll threshold at `index.ts:3811`. The chat header has no new-chat or history control (`index.ts:230-245`).

   **Fix:** Add **New chat** and a history list to the chat header. Add a **Jump to latest** button that appears when the author scrolls up during a response.

   **Benchmark:** The Copilot desktop app lists sessions and starts a new one from the header. VS Code has New Chat and a history picker.

   **Suggested command:** `/impeccable layout`

7. **[P2] Markdown is minimal.**

   **Problem:** Replies support only code spans, bold, links, lists, and bare code blocks. There is no copy button on code, and no italics, tables, or quotes. Cue lists and narration scripts suit tables and copyable blocks.

   **Evidence:** `src\renderer\chat-markdown.ts:15-17`, `43-47`, `60-68` (78 lines in total).

   **Fix:** Use a sanitizing GitHub-flavored markdown renderer. Add **Copy** to each code block.

   **Benchmark:** Both reference products render GitHub-flavored markdown with copy on code blocks.

   **Suggested command:** `/impeccable polish`

8. **[P3] Empty states and the composer carry noise.**

   **Problem:** Welcome offers no prompts. The story empty state shows one primary action, two examples, and three gray notes with equal weight (`index.ts:4200-4246`). The Mode menu offers one choice and two disabled ones (`composer-settings.ts:38-43`). Request details sit above the composer instead of on the reply they describe (`index.ts:248`).

   **Fix:** Add two or three prompt chips to Welcome. Reduce the story empty state to one action, two chips, and one note. Hide Mode until a second mode works. Attach request details to the related assistant message.

   **Suggested command:** `/impeccable distill`

### Persona red flags

- **Alex (power user):** Esc does not stop a response; Esc only closes the mention picker, context menu, and usage popover (`index.ts:3419`, `12242`, `11857`). No shortcut focuses the composer. Up does not edit the last message. Ctrl+Enter adds a line instead of sending (`index.ts:12148-12155`). The input is disabled while a reply streams (`index.ts:2965`), so Alex cannot draft the next message.
- **Sam (screen reader or keyboard only):** The live region announces full-history rebuilds (P1 above). Focus inside the transcript is lost on each token. Timestamps exist only in `title` attributes. The model trigger is always announced as "Model settings", not the current model (`composer-settings.ts:33`).
- **Repeat demo author:** Must restate context on every turn. Cannot refine an open proposal. Has no saved prompts for recurring edits. Scrolls past inactive historical cards in one long chat.

### Minor observations

- At 700 px, live inspection showed the Welcome chat history shrunk to one short row between the header and a five-line composer. The stacked layout lets the composer take most of the panel. Cap the composer at about 40% of the chat panel height.
- The disabled Send button is light gray on white at 1280 px. It reads as missing rather than disabled.
- The streaming node has no `aria-label`, but finished messages do (`index.ts:3928-3934`).
- `chat-message-avatar` and `chat-message-mark` styles exist in `styles.css` but rendering does not use them. Remove them or use them to tell the author from Copilot.
- The visible text "Mic" differs from its accessible name, "Set up local voice input".

### Gap to the Copilot desktop app

| Capability | Copilot desktop app / VS Code Copilot Chat | Demo Creator today | Gap |
|---|---|---|---|
| Memory across turns | Yes | Welcome: yes (`copilot.ts:136-140`). Story: no (`copilot.ts:1099-1106`) | Large |
| New chat and history list | Yes | No | Large |
| Copy, retry, edit on messages | Yes | Retry on error only (`fluent.ts:404-413`) | Large |
| Keep chatting with pending edits | Yes | Send blocked (`index.ts:2947-2948`) | Large |
| Accessible streaming | Progress signals, accessible view | Full rebuild in a live region (`index.ts:246`, `3812`) | Large |
| Tool and step visibility | Collapsible steps | One stage label | Medium |
| GitHub-flavored markdown, code copy | Yes | Minimal (`chat-markdown.ts`) | Medium |
| Jump to latest | Yes | No (`index.ts:3811`) | Medium |
| Esc to stop, Up to edit | Yes | No | Medium |
| Type while a reply streams | Yes | Input disabled (`index.ts:2965`) | Medium |
| Suggested prompts in empty state | Yes | Story: two examples. Welcome: none | Small |
| Context chips and `@` mentions | Yes | Yes (`index.ts:267-281`) | Small |
| Stop replaces Send | Yes | Yes | None |
| Enter sends, Shift+Enter new line, auto-grow | Yes | Yes (`index.ts:12135-12165`) | None |
| Model and effort picker in composer | Yes | Yes (`composer-settings.ts`) | None |

### Design questions

- Is story chat a conversation or a command bar that produces diffs? Today it looks like the first and behaves like the second.
- Why must the author dispose of a proposal before speaking again, when refining a diff is the main job?
- Does applying at once match "the author applies or undoes"? If yes, why does the message still say **Review changes**?

**Verdict: make story chat remember, let it refine an open proposal, and fix streaming accessibility first.**
