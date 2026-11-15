---
target: Resources / References UI
total_score: 28
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
timestamp: 2026-11-14T08-33-18Z
slug: src-renderer-index-ts
---
Method: dual-agent (A: f2aa85fb-414b-4958-8054-609049f10bb3 · B: 15d787f6-e656-4d07-b66b-a917b7d3f811)

# Critique: Resources / References

**Target:** `src/renderer/index.ts` — References intake, library rows, metadata previews, and image markup.  
**Surface mode:** Operate.

## Design Health Score

| # | Heuristic | Score | Key issue |
|---|---|---:|---|
| 1 | Visibility of System Status | 3 | Intake, enrichment, and preview states are visible. |
| 2 | Match Between System and Real World | 3 | “Enrichment” and “resource request details” need context. |
| 3 | User Control and Freedom | 3 | Edit, remove, cancel, and Chat selection exist; row actions vary by type. |
| 4 | Consistency and Standards | 2 | Images use an overflow menu; other rows show direct Edit and Remove buttons. |
| 5 | Error Prevention | 3 | Busy states block intake, but Enter submits from the multiline field. |
| 6 | Recognition Rather Than Recall | 3 | Rows show titles, types, URLs, notes, and edition links. |
| 7 | Flexibility and Efficiency | 3 | Paste, drop, Browse, URL entry, previews, and Chat selection are available. |
| 8 | Aesthetic and Minimalist Design | 3 | Intake, policy, status, and library have separate sections; policy also hides an action. |
| 9 | Error Recovery | 3 | Failed enrichment keeps imports and reports the failure. |
| 10 | Help and Documentation | 2 | Labels do not explain every action where it appears. |
| **Total** | | **28/40** | **Good — address weak areas; the structure is sound.** |

## Design Specificity Verdict

**Moderately specific.** The workflow connects references to editions, sending policy, saved link metadata, and Chat selection. The generic intake prompt, uneven row controls, and hidden manual enrichment weaken that product focus.

**LLM assessment:** The page supports authoring tasks rather than a generic upload flow. The References page screenshot shows a clear page title, intake area, sending-policy disclosure, empty state, and adjacent Chat panel. The screenshot came from the isolated renderer smoke, which stopped on missing inter-process communication (IPC) handlers in its fixture. The page showed `Cannot read properties of undefined (reading 'find')`, and the intake stayed disabled. This blocked interaction checks in that run.

**Deterministic scan:** `node "C:\Users\asabbour\AppData\Roaming\com.github.githubapp\app-skills\impeccable\scripts\detect.mjs" --json src\renderer\index.ts` exited 0 with 0 findings, 0 rule names, and 0 locations. It found no additional issues or false positives. The CLI detector did not inject a browser overlay. No reliable user-visible overlay is available.

**Browser evidence:** The isolated renderer smoke saved `test\artifacts\renderer-references-1794644877425\failure.png`. It rendered the References page, but the missing fixture handlers produced the visible error and disabled the intake. The screenshot supports review of page structure and copy, not resource interactions.

## Overall Impression

The page gives references a clear place in the authoring flow and shows how they connect to editions and Chat. The biggest opportunity is to make intake behavior and row actions predictable across resource types.

## Cognitive Load

- **Clear next step:** Pass — Browse and Add are visible.
- **Recognition over recall:** Pass — rows expose titles, types, URLs, and edition links.
- **Choices grouped by task:** Pass — intake, policy, and the library have separate sections.
- **Consequences visible before action:** Fail — manual enrichment is inside “Sending policy.”
- **Consistent action placement:** Fail — image and non-image rows use different action patterns.
- **Input behavior predictable:** Fail — Enter submits from the multiline intake field.
- **Failure and recovery visible:** Pass — import and enrichment failures have status messages.
- **Decision count:** The visible intake has three actions; no visible choice group exceeds four options.

## Emotional Journey

- **Arrive:** The page frames references as optional context, which keeps the task low-pressure.
- **Add:** Paste, drop, and Browse support flexible intake, but the field prompt does not name all supported routes.
- **Wait:** Status text and the sending-policy disclosure provide some reassurance about enrichment.
- **Review:** Rows expose metadata and edition links; image and non-image previews use different action patterns.
- **Recover or edit:** Error notices and edit/remove controls support recovery, but varied action placement increases search effort.

## What's Working

- References link to editions without changing their stories (`src/renderer/index.ts:10242–10250`).
- Import and enrichment outcomes are visible. Failed enrichment says that imports remain (`src/renderer/index.ts:12364–12384`).
- Link previews distinguish metadata from opening or reading a page (`src/renderer/index.ts:11743–11759`, `11900–11961`).

## Priority Issues

1. **[P1] Enter submits from the multiline intake field.**
   - **Why it matters:** Type a URL list into the two-row field and press Enter. The handler runs Add instead of inserting a newline, which interrupts the supported multi-line URL workflow.
   - **Evidence:** `src/renderer/index.ts:10301–10318`; URL-list support is in `docs/specs/demo-authoring-pipeline.md:331–340`.
   - **Fix:** Keep Enter for a newline. Submit with Ctrl+Enter or the Add button.
   - **Suggested command:** `/impeccable harden src/renderer/index.ts`

2. **[P2] Resource row actions change by resource type.**
   - **Why it matters:** An image uses “Add to Chat” and an overflow menu. A document or link uses “Include content in chat Send” and direct Edit/Remove buttons. Authors must search for actions again when they switch resource types.
   - **Evidence:** `src/renderer/index.ts:11770–11820`.
   - **Fix:** Use one row-action pattern and consistent names, while keeping image-specific preview actions.
   - **Suggested command:** `/impeccable polish src/renderer/index.ts`

3. **[P2] Manual enrichment is inside “Sending policy.”**
   - **Why it matters:** With automatic enrichment off, an author who wants reference details must open a disclosure about data handling to find the action.
   - **Evidence:** `src/renderer/index.ts:10355–10368`.
   - **Fix:** Put manual enrichment in a visible post-import status or action area. Keep the disclosure focused on what data is sent.
   - **Suggested command:** `/impeccable layout src/renderer/index.ts`

4. **[P2] The intake prompt does not name the supported routes.**
   - **Why it matters:** “Add a file or link” does not tell a new author that they can paste text or an image, drop a file, or enter a URL.
   - **Evidence:** `src/renderer/index.ts:10298–10306`, `10314–10352`; the spec calls for a labelled Add reference input at `docs/specs/demo-authoring-pipeline.md:310–319`.
   - **Fix:** Label the field “Add reference” and list paste, drop, Browse, and URL entry as ways to add one.
   - **Suggested command:** `/impeccable clarify src/renderer/index.ts`

## Persona Red Flags

- **Alex (Power User):** Pressing Enter submits while entering a multiline URL list. Different row controls also slow down mixed-media work.
- **Jordan (First-Timer):** “Add a file or link” does not show all intake methods. Manual enrichment sits inside “Sending policy.”
- **Sam (Accessibility-Dependent User):** The multiline field consumes Enter rather than inserting a line, which blocks standard keyboard entry of a multiline URL list.

## Minor Observations

- The intake region is labelled “Add a file or link,” not “Add reference” (`src/renderer/index.ts:10298–10305`).
- The link preview says it does not open the link or read its page (`src/renderer/index.ts:11900–11961`).
- Reference thumbnails use fixed 88×66px dimensions (`src/renderer/styles.css:5233–5253`).
- The References renderer smoke failed its wait for `#resource-intake-input` to become enabled. The fixture lacked startup handlers, including `welcome-chat:load` and `app-settings:get-chat-model`.

## Questions to Consider

1. Should manual enrichment appear as a post-import action when automatic enrichment is off?
2. Should Enter submit intake, or should the multiline field keep standard newline behavior?
3. Should Edit and Remove stay in the same place across image, document, and link rows?
