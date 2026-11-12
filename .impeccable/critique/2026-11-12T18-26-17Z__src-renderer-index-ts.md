---
target: Project creation
total_score: 24
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
timestamp: 2026-11-12T18-26-17Z
slug: src-renderer-index-ts
---
Method: dual-agent (A: `2969069a-c257-4527-b5e8-e889b5e78a23` · B: `dbb5fa77-013c-46a3-9588-a241af9ed353`)

## Project creation: 24/40 - Acceptable

**Project creation has a clear form, but the assisted setup does not behave like the conversation it presents.** Fix continuity and interrupted setup before visual polish.

### Design specificity

The story language and Fluent controls fit a Windows demo-authoring tool. The composition still resembles a general project editor. Creation should lead into the first story, rather than end at another metadata screen.

The deterministic scan returned **zero findings** for `src\renderer\index.ts`. Its TypeScript rules inspect text patterns; they do not detect the conversation, recovery, or focus problems below. There were no false positives.

Live Electron inspection covered Welcome and the empty creation dialog. The form had clear labels, a prominent primary action, visible focus, and Cancel. Proposal, recovery, and post-create findings come from source. Assessment B found no live target to load in its fresh browser tab. **No visual overlay was produced.**

### Design health

All ten measures apply to this task-oriented interface.

| # | Measure | Score | Main issue |
|---|---|---:|---|
| 1 | System status | 3/4 | Progress exists; recovery needs its own visible state |
| 2 | Match with the author's task | 3/4 | Story language works; folder behavior is unclear |
| 3 | Control and freedom | 2/4 | Cancel and Back work; saved setup has no clear return path |
| 4 | Consistency | 2/4 | Manual and assisted creation differ in labels and recovery |
| 5 | Error prevention | 3/4 | Required fields and review protect creation |
| 6 | Recognition over recall | 2/4 | Saved proposal details are hidden after restart |
| 7 | Efficiency | 2/4 | Two creation routes exist; review and landing add friction |
| 8 | Minimalist design | 3/4 | Calm layout; too many overlapping next steps |
| 9 | Error recovery | 2/4 | Preserved work lacks a complete continuation action |
| 10 | Help | 2/4 | Sending boundaries are explained; writing the brief is not |
| | **Total** | **24/40** | **Acceptable; important workflow gaps remain** |

### Overall impression

The strongest parts are familiar desktop controls and explicit author approval. The largest opportunity is a continuous path: describe the demo, review the details, choose a location, and start the first story.

**Cognitive load is moderate: three of eight checks fail.** Single focus, chunking, grouping, one decision at a time, and progressive disclosure pass. Visual hierarchy, minimal choices, and working-memory support fail. The post-create page exposes six actions across references, the default edition, drafting, Chat, and prompt examples.

**Emotional journey:** Welcome feels calm. The required blank description slows the start. Chat suggests continuity, then loses earlier context. Review restores control. An interrupted setup is the lowest point because stored details lack a clear continuation action. Completion reassures, then presents several competing ways to begin.

### What works

- **Creation works without Copilot.** The manual form keeps a basic task available and explains when its description is sent (`src\renderer\index.ts:461-478`).
- **The author controls generated details.** Review, editable fields, Back, and Discard separate a suggestion from project creation (`index.ts:3982-4064`).
- **The visual foundation fits Windows authoring.** Restrained colors, labeled fields, visible focus, and a clear primary action support practical work.

### Priority issues

1. **[P1] Setup looks conversational but sends isolated messages.**

   **Problem:** The author gives the demo topic, receives a clarification, then answers "For platform engineers." The next request contains that answer without the original topic. The transcript implies a memory the request does not have.

   **Evidence:** The UI asks for missing details "in another message" (`src\renderer\index.ts:5848-5850`). The request sends only the current message and explicitly excludes history (`src\main\copilot.ts:134-141`, `1049-1067`).

   **Fix:** Make the interaction contract explicit. If setup remains single-message, keep an editable brief that retains earlier details and ask the author to update it. If setup is conversational, carry its conversation context into follow-up requests.

   **Suggested command:** `/impeccable shape` to resolve the interaction, then `/impeccable clarify` for its copy.

2. **[P1] Saved setup cannot resume after restart.**

   **Problem:** An author edits proposal details, closes the app, and returns. The name and description remain stored, but the actionable proposal disappears. Manual creation starts empty. Preserving data without a return path still forces repeated work.

   **Evidence:** Welcome state stores the name and description (`src\shared\welcome-chat.ts:30-36`). Loading clears `welcomeProposal` (`src\renderer\index.ts:5668-5680`); the card requires that active proposal (`3963-3965`). Manual creation clears both fields (`11260-11263`).

   **Fix:** Show **Continue project setup** when saved details exist. Restore them for review, then require a fresh creation action. Give uncertain creation attempts a dedicated **Retry creation** state.

   **Suggested command:** `/impeccable harden`

3. **[P2] Opening proposal review loses keyboard focus.**

   **Problem:** **Review project** removes its own focused button and rebuilds Chat. No field receives focus, so keyboard users must find the new form again.

   **Evidence:** History replacement removes the controls (`src\renderer\index.ts:3799-3805`). The review handler rebuilds it without a focus handoff (`3991-3995`).

   **Fix:** Focus Project name when review opens. Return focus to Review project after Back. Preserve the active field and selection through subsequent updates.

   **Suggested command:** `/impeccable harden`

4. **[P2] "Choose folder" hides the actual save structure.**

   **Problem:** The action sounds like selecting the final project folder. The app creates a child directory using the project name and a UUID instead. Authors cannot predict the resulting destination from the dialog.

   **Evidence:** Dialog label (`src\renderer\index.ts:465-478`), native picker (`src\main\index.ts:1170-1176`), and child-directory construction (`src\main\project-lifecycle-store.ts:186-200`).

   **Fix:** Use **Choose parent folder** and explain that the app creates a project folder inside it. Show the resulting location after creation with **Open folder**.

   **Suggested command:** `/impeccable clarify`

5. **[P2] Completion delays the first story.**

   **Problem:** Creation ends at editable project metadata. Optional references, the empty edition, and several drafting routes then compete for attention. The author must decide how to begin after already completing setup.

   **Evidence:** Landing selection (`src\renderer\index.ts:5908-5909`, `11299-11301`), page order (`8130-8194`), and the existing empty default edition (`src\main\project-store.ts:78-94`).

   **Fix:** Lead with **Start your first story**. Provide one primary drafting action and one manual-writing alternative. Put optional references and prompt examples behind secondary disclosure.

   **Suggested command:** `/impeccable onboard`

### Persona red flags

- **First-time author:** The required description has no example of a useful brief. A short Chat clarification then loses the earlier topic.
- **Keyboard or screen-reader user:** Proposal review replaces the active control without moving focus into the new form. Recovery relies on notices rather than a dedicated region.
- **Repeat author:** Saved setup cannot reopen the edited proposal. Six overlapping next-step actions slow entry into the first story.

### Minor observations

- Canceling and reopening manual creation clears the brief. Retain it until successful creation or explicit discard (`index.ts:11260-11263`, `11780`).
- An uncertain creation attempt leaves fields editable, although changed details cause retry to fail. Keep the saved attempt visible and separate retry from editing (`src\main\welcome-chat-ipc.ts:231-235`).
- **Open Default** names an edition rather than an outcome. **Write the first story** is clearer.

### Design questions

- Should assisted setup be a conversation or an editable brief?
- Should creation end at project metadata or at the first story?

**Verdict: fix continuity and interrupted setup first.**
