---
target: pack creation
total_score: 14
max_score: 40
na_heuristics: 
p0_count: 1
p1_count: 4
timestamp: 2026-11-12T18-15-36Z
slug: src-renderer-pack-creator-ts
---
Method: dual-agent (A: 50cd4db1-56f3-420f-94aa-932cdfb3c07b · B: 0fa943bc-6c3d-43e4-982d-801ef07baf7e)

# Pack creation critique

## Design specificity

**Pack creation is an engineering console, not an authoring experience.** Its vocabulary is product-specific, but its structure is generic: configuration forms, JSON editors, build controls and status panels. The product surfaces that authors need to see and refine are secondary.

The strongest direction is already in the accepted Product Packs specification and ADR 0018: a brief, visible creation progress, a component gallery and a separate Pack conversation. This needs workflow implementation, not cosmetic polish.

**Detector:** 0 findings in `src\renderer\pack-creator.ts` and `src\renderer\index.html`. The latter contains the static shell; Pack controls are created at runtime. No rule locations or false positives were reported.

**Live form:** Screenshot and accessibility-tree evidence show nine inputs before creation, a form extending below the viewport, substantial unused space to its right, and creation actions below the captured area. The Electron inspection provided no page-script injection or console access, so there is no detector overlay.

## Design health: 14/40 - Poor

All ten heuristics apply to this task-oriented surface.

| # | Heuristic | Score | Main issue |
|---|---|---:|---|
| 1 | System status | 2/4 | Busy and stale states exist; save messages contradict backend behavior |
| 2 | Match with the author's task | 1/4 | IDs, JSON and build operations lead the workflow |
| 3 | Control and freedom | 2/4 | Stop and cancel exist; refinement and exit protection are inconsistent |
| 4 | Consistency | 1/4 | Pack mode removes familiar Chat and introduces a different interaction model |
| 5 | Error prevention | 2/4 | Revision guards help; raw editing and inconsistent exits create risk |
| 6 | Recognition over recall | 1/4 | Reopening a draft requires its workspace ID |
| 7 | Efficiency | 1/4 | Authors manually coordinate generation, saving, building and preview |
| 8 | Minimalist design | 1/4 | Technical panels compete with the product artifact |
| 9 | Error recovery | 2/4 | Several failures preserve text, but recovery actions are incomplete |
| 10 | Help | 1/4 | Hints explain API limits instead of the next author action |
| | **Total** | **14/40** | **Major workflow changes required** |

## Overall impression

The implementation protects revisions and accepted versions better than it helps an author finish a Pack. The main opportunity is to organize the workspace around a useful result: inspectable product surfaces that the author can refine and accept.

**Cognitive load is high:** seven of eight checklist items fail. Nine initial inputs, more than four build/preview controls, and source, evidence, activity, findings and library panels compete for attention.

**Emotional journey:** the promise of reusable product surfaces drops into ID entry and schema editing. Generation ends in source, not a useful visual result. Returning to work then requires administrative knowledge.

## What works

- **Revision protection:** stale results do not overwrite newer local work (`pack-creator.ts:124-138,420-468`).
- **Exact-version acceptance:** a candidate remains distinct from an accepted Pack (`pack-creator.ts:630-666,1835-1855`).
- **Accessibility foundations:** labels, status announcements, focus styles and responsive rules provide a base to preserve (`pack-creator.ts:200-234`; `pack-creator.css:323-389`).

## Priority issues

### 1. P0 - The complete acceptance journey has dead ends

**What:** Adding and opening a product URL does not produce reviewed capture evidence. Preview and controls, rights and fidelity checks still have blocked or not-run states.

**Why it matters:** The author cannot follow this flow from a reference to an accepted, reusable Pack.

**Fix:** Define and implement each transition from reference to capture, review, selected evidence and exact-version acceptance. Give every blocker a reachable next action.

**Evidence:** `src\renderer\index.ts:7968-8008`; `pack-creator.ts:1503-1560`; `src\main\pack-creator-service.ts:301-308`.

**Suggested command:** `/impeccable shape` for the complete reference-to-acceptance journey.

### 2. P1 - Authors must operate the Pack implementation

**What:** Product ID, Surface ID, dimensions and scale arrive before a useful result. Full brief and candidate JSON become the editing surface.

**Why it matters:** A demo author must understand schemas to describe the product experience they want.

**Fix:** Start with product name, intended surfaces and references. Derive IDs and use defaults. Put technical structure in advanced inspection.

**Evidence:** `pack-creator.ts:989-1064,1193-1349`. The live New Pack form confirms the field order and nine-input burden.

**Suggested command:** `/impeccable distill` for the creation form and technical controls.

### 3. P1 - Create does not deliver the expected creation task

**What:** Create workspace is followed by separate Send preparation, a declaration, generation, save, build and preview operations. Pack mode hides normal Chat.

**Why it matters:** The author must infer the pipeline and loses the natural place to request refinements.

**Fix:** Present one stoppable creation task with real activity and contextual review pauses. Keep a separate Pack conversation beside the result.

**Evidence:** `pack-creator.ts:1382-1499,1614-1708,1976-2003`; `src\renderer\index.ts:1899-1908`.

**Suggested command:** `/impeccable shape` for creation states and Pack refinement.

### 4. P1 - Draft recovery depends on memory; exits disagree

**What:** Reopening requires a workspace ID. Save copy contradicts current backend capabilities. Host Back bypasses the editor's close-confirmation path.

**Why it matters:** Authors cannot reliably find unfinished work or predict whether leaving will preserve local edits.

**Fix:** Provide a visible draft inventory, accurate save states and the same save/discard/close decision on every exit.

**Evidence:** `pack-creator.ts:1070-1138,1160-1189`; `src\renderer\index.ts:7823-7846,8022`; `src\main\pack-creator-ipc.ts:30-48`.

**Suggested command:** `/impeccable harden` for draft persistence and exit recovery.

### 5. P1 - Control panels displace the product artifact

**What:** Source editors lead the canvas. Preview selection and status compete with evidence, findings, build and library controls.

**Why it matters:** Inspecting surfaces and trying controls is the main review task, yet it receives the weakest spatial priority.

**Fix:** Make the component gallery the primary canvas. Keep findings and refinement context beside the selected component. Move source and hashes to inspection.

**Evidence:** `pack-creator.ts:1142-1155,1243-1349,1654-1701`; `pack-preview.ts:128-174`.

**Suggested command:** `/impeccable layout` for the gallery-first workspace.

## Persona red flags

- **First-time author:** Product and Surface IDs are required before the author sees a surface. After creation, JSON replaces the brief. The evidence empty state provides no clear capture route.
- **Experienced demo author:** Manual pipeline steps, missing Pack refinement Chat and reopening by ID slow every iteration.
- **Keyboard or screen-reader author:** A long form and source-first reading order push review actions later. The live tree exposes Back, Editor and References as buttons without an announced selected state.

## Minor observations

- The creation form uses a small part of the wide canvas while actions fall below the initial viewport.
- Initial schema errors appear in a page-level notice instead of beside the field to correct.
- Evidence copy does not explain the difference between an added URL, an open page and reviewed capture evidence.
- Preview isolation copy needs to match the selected preview mode.

## Questions to consider

- Why should an author see a schema before seeing a product surface?
- What useful result does Create promise, and when does the interface deliver it?
- Can an author resolve each acceptance blocker without understanding the implementation?
