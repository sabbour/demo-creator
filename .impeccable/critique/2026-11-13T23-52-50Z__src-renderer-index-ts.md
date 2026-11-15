---
target: settings
total_score: 22
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
timestamp: 2026-11-13T23-52-50Z
slug: src-renderer-index-ts
---
Method: dual-agent (A: 00c204c9-f131-4ece-b348-8b8390540f94 · B: 49e6d541-d90f-4b69-8f3a-9d4447708379)

# Critique: Settings dialog

**Target:** `src/renderer/index.ts` Settings dialog: Copilot, diagnostics, voice input, Pack preview, Video tools, Permissions, and project settings.

**Evidence boundary:** Assessment A reviewed the source. Assessment B ran the detector and opened Settings in an isolated Electron fixture. The compiled CSS in that fixture differs from the current source, so the screenshots show an older build. Fixture errors from missing IPC handlers are not app defects. The Content Security Policy blocked the detector overlay script. The detector found 0 issues; static rules cannot find the interaction problems below. The live app was not touched.

## Design specificity verdict

The functions are specific to Demo Creator: project defaults, resource enrichment, narration input, and preview isolation. The shell is a conventional desktop settings dialog with compact Fluent controls. That shell suits an authoring tool. The main problem is organization: the **Copilot** category holds settings that authors do not connect with Copilot. Keep the visual language. Fix findability and recovery.

## Design health: 22/40 (Acceptable)

| # | Heuristic | Score | Reason |
|---|---|---:|---|
| 1 | Visibility of system status | 2 | Search can falsely report no matches. Video failures hide their cause. |
| 2 | Match with the real world | 2 | Voice and Pack preview sit under Copilot. |
| 3 | User control and freedom | 2 | A failed enrichment save blocks exit, and the offered reversal is rejected. |
| 4 | Consistency and standards | 2 | Save rules and focus handling differ between sections. |
| 5 | Error prevention | 3 | Project deletion has confirmation and Recycle Bin wording. |
| 6 | Recognition rather than recall | 2 | Users must remember which category owns a setting. |
| 7 | Flexibility and efficiency | 2 | Search does not move to the category that matches. |
| 8 | Aesthetic and minimalist design | 3 | The shell is restrained. Category scope is too broad. |
| 9 | Error recovery | 2 | Enrichment reversal is blocked. Video failure details are discarded. |
| 10 | Help and documentation | 2 | Voice help is technical and has no short recovery action. |
| | **Total** | **22/40** | Fix navigation and failure recovery first. |

## What works

1. **The shell supports scanning.** A stable category rail, a separate content scroll area, and a persistent Close control are good desktop patterns (`styles.css:4162-4449`). At desktop width, B measured no horizontal overflow.
2. **Project deletion explains the result.** It separates "remove from recent" from "move to Recycle Bin" and shows the folder and its contents before confirmation (`index.ts:8660-8679`, `8750-8780`).
3. **Technical detail is partly hidden.** Voice provenance and licensing are in a disclosure. Video tools offers Browse and automatic discovery.

## Priority issues

### 1. [P1] Search reports "No settings match" when another category matches

An author opens Video tools and searches "voice". Copilot stays in the navigation as a match, but the content pane says no settings match. `hasResults` checks only the selected category (`index.ts:8492-8523`).

**Fix:** When the selected category has no match, select the first category that matches. Base the empty state on all categories.

**Command:** `/impeccable harden settings search`

### 2. [P1] A failed enrichment save offers a reversal that cannot run

An author turns enrichment off and the save stays `pending`. The status says to retry or turn it back on. `saveProjectEnrichmentSetting()` rejects every change while pending. Close, Escape, and project changes are also blocked (`index.ts:8451-8465`, `8682-8689`, `8992-8995`, `9113-9118`, `14130-14135`).

**Fix:** Give a working reversal for the pending change. Show the error and recovery actions in the dialog. Make the actions match the status text.

**Command:** `/impeccable harden project settings`

### 3. [P2] Copilot holds settings that authors do not connect with Copilot

Microphone setup and preview isolation do not appear in the navigation. Copilot shows account status, diagnostics, voice input, and Pack preview together (`index.ts:385-440`). At 640 px, B saw the project navigation stack above the content and push Voice and Pack preview below the fold. That screenshot used older CSS, so treat the narrow layout as a risk to test.

**Fix:** Add "Voice input" and "Pack preview" as navigation entries. Reuse the existing section content. Keep diagnostics with Copilot.

**Command:** `/impeccable distill settings`

### 4. [P2] Video failure messages discard the reason

The controller keeps `state.reason`, but the interface always says "Could not verify video tools. Choose another file." A temporary read failure and an invalid executable get the same instruction (`video-tools-settings.ts:20-39`, `105-113`).

**Fix:** Show the specific reason near the path. Add a retry for the current file. Keep Browse.

**Command:** `/impeccable harden video tools settings`

### 5. [P2] Permission updates remove the focused control

Refresh and Revoke render again and replace every child, including the focused button. Focus is not restored (`permissions-settings.ts:16-46`). Pack preview has the same problem (`pack-preview.ts:56-66`, `99-114`). Video tools already restores focus.

**Fix:** Keep the clicked control mounted during loading, or restore focus: Refresh after refresh, the next grant after revocation.

**Command:** `/impeccable harden permissions settings`

## Cognitive load: moderate (3 failures)

- **Single focus: fails.** Copilot combines connection, diagnostics, voice setup, and preview policy.
- **Working memory: fails.** Enrichment saves at once, preview isolation lasts one session, and default-edition help refers to a Save action.
- **Visual hierarchy: fails.** Category names do not show two large settings groups.
- **Grouping, progressive disclosure, one decision at a time: pass.**
- **Minimal choices: fails at 6 or more editions.** Default edition shows one button per alternative, so 6 editions give 5 competing buttons (`index.ts:8468-8490`, `8637-8648`).

## Persona red flags

**Jordan, first-time demo author:** Looks for "Voice input" and finds only Copilot. Reads "source commit", hashes, and memory limits when trying to fix the microphone. Reads "use the project Save action", but the change saves automatically.

**Alex, experienced author:** Must change category by hand to escape a false empty search result. Gets a row of edition buttons instead of a selector. Cannot reverse a pending enrichment change.

**Sam, keyboard and screen-reader user:** Refresh, Revoke, and the Pack preview checkbox lose focus. A blocked Close reports in the workspace notice, not in the dialog.

## Minor observations

- **Save instructions conflict.** `index.ts:8652` says to use Save; `8714-8721` saves automatically. Correct the help text.
- **Headings repeat.** Video tools and Permissions show the panel heading and the same internal heading. Remove one.
- **Voice recovery.** The unavailable download and load-error states have no direct retry. Lead with the action; keep the technical details in the disclosure.

## Questions for the next pass

1. Why should authors know that microphone setup and preview isolation belong under Copilot?
2. Can each setting state its scope and saved state in one consistent line?
3. When a save fails, what safe action lets the author leave without losing the choice?
