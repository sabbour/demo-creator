---
target: Post-creation onboarding, Home navigation, and Default edition nesting
total_score: 16
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
timestamp: 2026-11-12T22-56-42Z
slug: src-renderer-index-ts
---
Method: dual-agent (A: cacf8014-e4ce-4c86-b9de-fa67b1d9ddf8 · B: 35f5b5b1-68b4-404a-bc88-d7a81e584fa8)

**The main problem is location and state, not styling.** Home, the loaded project, the selected page, and Chat disagree about where you are.

## Design specificity

The story, edition, and reference model fits Demo Creator. Keep the quiet Fluent shell. Make the navigation express that model consistently.

The source detector returned **0 findings**. Its TypeScript scan did not catch the state mismatch or misleading indentation. Native Electron observation supplied visual evidence; DOM overlay injection was unavailable.

## Design health: 16/40

Higher scores are better; 4 is excellent.

| Heuristic | Score | Main issue |
|---|---:|---|
| System status | 1 | Welcome contradicts the loaded project |
| Familiar language | 2 | Raw IPC error reaches the author |
| Control and freedom | 2 | Project entrance changes behavior |
| Consistency | 1 | Canvas, Chat, and navigation disagree |
| Error prevention | 2 | Startup permits incompatible contexts |
| Recognition over recall | 2 | Current location is unclear |
| Efficiency | 2 | Useful manual and Chat paths |
| Minimalist design | 2 | Repeated onboarding controls |
| Error recovery | 0 | Error provides no recovery action |
| Contextual help | 2 | Useful hints compete with request details |
| **Total** | **16/40** | **Poor: fix state and navigation first** |

## What works

- The saved project description gives drafting a useful starting point.
- Review-before-apply keeps authors in control of generated stories.
- Collapsible navigation and a restrained shell suit sustained editing.

## Priority issues

1. **P1 - Welcome is shown while the backend holds an open project.** The screenshot's error confirms the contradiction; Chat offers project setup instead of the current project. Reconcile project state before choosing the canvas and Chat context. Provide **Return to Bing.com Advanced Search** rather than exposing the remote-method error. Sources: `src/renderer/index.ts:13358-13361`, `src/main/welcome-chat-ipc.ts:168-171`. Suggested command: `/impeccable harden`.

2. **P1 - The project needs a stable entrance.** A recent project's name opens its overview, but the active project's name becomes a non-clickable label. Add a persistent **Home** node. Make the project name open its overview and reserve the arrow for expansion. Highlight the selected destination. Home must remain a valid destination even when a project is loaded; its Chat context must follow that destination. Sources: `src/renderer/index.ts:8501-8531,8690-8703`. Suggested command: `/impeccable shape`.

   Proposed hierarchy:

   ```text
   Home
   Projects
     Bing.com Advanced Search
       Project details
       References
       Editions
         Default
   ```

3. **P2 - Default is structurally nested but visually misaligned.** Its list adds only 8px indentation, while the Editions heading adds 32px left padding. Align disclosure headings and give children a full indentation step beyond their parent. Keep the existing DOM nesting. Sources: `src/renderer/styles.css:448-454,4209-4213`; `src/renderer/index.ts:8724-8750`. Suggested command: `/impeccable layout`.

4. **P2 - Creation ends with competing entry points.** Project details repeats draft actions and examples already present in Chat. Make **Draft your first story** the single prominent next action. Keep manual editing secondary, references optional, and examples in Chat. Sources: `src/renderer/index.ts:4143-4149,9201-9236,12486-12489`. Suggested command: `/impeccable onboard`.

5. **P2 - Successful creation sounds like failed recovery.** A new project has no previous Chat state, yet creation surfaces "No saved chat and canvas state was found." Show **Project created and saved** after successful creation. Reserve recovery notices for an actual restoration problem. Sources: `src/main/chat-metadata-store.ts:102-105`; `src/renderer/index.ts:12490-12498`. Suggested command: `/impeccable clarify`.

## Cognitive load and emotional journey

**Six of eight checklist items fail:** single focus, grouping, hierarchy, one decision at a time, minimal choices, and working-memory demands. Chunking and progressive disclosure work. The project page exposes six next-step controls, then repeats choices in Chat.

Creation should end with confidence and the first useful action. Instead, the details form slows momentum, Default's placement creates doubt, and Welcome plus a raw error makes a saved project feel lost.

## Persona red flags

- **First-time author:** Welcome offers creation again, raising doubt that the project saved.
- **Experienced author:** The project name stops working as a navigation destination after activation.
- **Keyboard or screen-reader user:** The active project title has no overview action. Navigation needs a clear selected destination as well as disclosure controls.

## Smaller observations

Project names clip without an ellipsis. "Default" identifies a version but says nothing about its audience or purpose. Keep request-sending details subordinate to the next authoring action.

## Direction

Create a project -> confirm it is saved -> open its overview with one clear drafting action -> enter the first story. Home remains a separate, explicit destination.

The design decision is whether project creation ends in container administration or the first story. Recommend the first story, with project details still available.

**Verdict: fix the context mismatch and stable navigation first, then indentation and onboarding.**
