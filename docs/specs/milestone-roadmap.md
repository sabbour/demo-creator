# Specification: Demo Creator milestone roadmap

**Status:** Approved.

This roadmap is for the Demo Creator team. It defines the proposed order and outcomes for the minimum lovable product. Keep a criterion Planned until the full criterion has been verified. Record partial evidence without claiming that the criterion is complete.

The approved sequence includes M1b for chat and canvas authoring. The bounded M1b contract in the [chat and agent UI specification](chat-and-agent-ui.md) is approved for implementation, with scoped decisions accepted in [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md). The broader design remains Proposed. M1b completion and acceptance remain open. The original implementation has
historical evidence; the requested revision does not inherit that evidence.

The [M1/M1b completion plan](#m1m1b-completion-plan) below is the authoritative
work tracker and execution order for remaining authoring work. Track package
status and verification evidence here, not in a separate tracker. Detailed
behavior stays in the linked specifications. The approved milestone sequence does not imply
approval of every proposed amendment in this plan.

## Problem and goals

The product has several connected capabilities: demo authoring, reusable Packs, playback, films, hosted sites, and delivery. A milestone roadmap gives the team a clear order for these capabilities and their dependencies.

The roadmap must support a working authoring experience first. It must also define the Demo and Pack data contracts before implementation depends on them.

## Non-goals

- This roadmap does not set dates or estimate effort.
- It does not claim that any planned capability is implemented, tested, released, or deployed.
- It does not expand the first Pack beyond selected screens in the real Azure portal.
- It does not require a remote Pack registry or team synchronization service.
- It does not define detailed behavior that belongs in the linked specifications.

## Intended behavior and requirements

### Content-model specifications

Before M1 implementation, update the [demo authoring pipeline specification](demo-authoring-pipeline.md) to define the Demo model and schema. The schema must represent a demo and its components, their fields, and their relationships. It must cover the project and edition boundary, references, story, actions, and the component model used by authoring and playback. It must define how a Demo refers to reusable Pack components.

Before M2 Pack implementation, create a template-based Pack format specification linked to the [product Packs specification](product-packs.md). Define the Pack manifest, required fields, stable identifiers and version rules, reusable components and assets, fixtures and stable targets, captures and provenance, tests and fidelity results, license and source references, validation and compatibility rules, and ZIP/Git import and export rules.

The Demo and Pack schemas must define how a Demo component refers to a compatible Pack component, including version and validation behavior. Record unresolved product decisions as open questions in the relevant specifications. Approve each specification before implementation relies on its contract.

### M1 — Authoring workspace

M1 delivers project and edition authoring. Users can describe a demo, add source references, and review the planned story and actions. A project has one References area. Editions can link to project references. References guide visual fidelity; they do not add story content or actions. M1 does not include playback.

### M1b — Chat and canvas authoring

M1b is the next milestone after M1 and before M2. It adds chat steering and a persistent canvas host. Reuse the M1 structured editors for project and edition details, references, and planned story, cues, and actions as canvas contents. A canvas has a stable instance identity, declared typed actions, and saved context; placing an unchanged form beside chat is not sufficient.

Direct author edits and agent edits must use the same validated, typed project operations and saved source. Show agent change sets as reviewable diffs with undo. Use transient cards for suggestions, choices, pending approvals, and deep links to the persistent editors. Keep the editors available through navigation and keyboard access without requiring chat or an agent connection.

Save and restore authoring and canvas context. Reject invalid or stale edits without overwriting saved work. A failed canvas must offer the equivalent structured editor. The [M1b scope in the chat and agent UI specification](chat-and-agent-ui.md#m1b-foundation-and-later-capabilities) defines state, card, and recovery behavior.

M1b does not include playback, capture, Pack building, film players, or publishing. Add each later canvas only when its underlying capability exists. M2 remains the first milestone with a playable demo preview.

#### User-directed M1b revision — Proposed

The author requests a wider revision to the accepted M1b foundation. This
proposal does not change the accepted M1 baseline or make the new scope
complete. Keep each requirement Proposed and each acceptance check Planned
until its design is approved and evidence exists.

The revision adds the Projects tree with editions beneath projects, a
collapsible and resizable three-panel layout, a middle tab host, an editor-local
Changes canvas, and a compact Copilot-style composer. The canvas host uses the
existing editor and Changes now; Activity is a proposed surface. Preview and
Renders use the same host only when their capabilities are delivered. Do not
build preview/render engines or show inactive placeholder tabs. Use the actual
Fluent UI 2 components, reliable Settings/menu behavior, reference-matched
frame controls, and the incumbent Copilot mark with truthful status.

The author also requires dynamic canvases that exchange typed actions and
state with their owning agent session. Resolve the isolated-request versus
long-lived-session boundary and verify the installed SDK contract before
implementation. The first activity view tracks only real existing requests;
it must not create a multi-agent runtime or invent subagents or progress.
Changes covers only actual Demo Creator proposed/saved changes and does not
add Git operations. See CHAT-47 through CHAT-50 in the
[chat specification](chat-and-agent-ui.md).

Keep these skill capabilities as Proposed M1b follow-on work, not as evidence
that the bounded authoring closeout includes a working skill runtime:

1. Verify and package the four first-party skills in CHAT-51. Make them
   available by default to the owning session, activate them only when
   relevant, and show truthful activation and provenance in Activity.
2. Research a marketplace source and catalog contract. Add the user-approved
   browse, detail, approval, install, enable, disable, update, and remove
   flows in CHAT-52 only after source, license, trust, and account requirements
   are known. Installing a skill does not execute it or grant permissions.

The exact `humanize` source and all distribution licenses remain open. The
Microsoft Writing Style Guide skill must be built from its authoritative
source; do not claim it already exists. The marketplace provider and protocol
are not chosen. Do not install skills, download marketplace content, or claim
GitHub Copilot marketplace compatibility as part of this proposal.

The physical project/edition folder layout in
[PIPE-PROJECT-UI-5](demo-authoring-pipeline.md#project-navigation-and-settings-extension-proposed)
is a separate Proposed storage revision. It depends on a reviewed amendment
to [ADR 0009](../architecture/decisions/0009-m1-project-file-layout.md),
including multi-file save recovery and a non-destructive legacy migration
plan. The visual Projects tree can be implemented independently, but it must
not silently convert existing projects.

### M1/M1b completion plan

This plan covers the current authoring closeout, including the requested
navigation, cross-edition editing, Resources, settings, and physical folders.
Do not silently reassign those requests to M2. Their detailed proposals and
blocking decisions must be resolved before the affected step is enabled.
Keep each acceptance check **Planned** until the full check passes. Record
partial evidence without marking the check complete. No dates or effort
estimates are assigned.

#### Scope and evidence at this planning checkpoint

| Area | Actual status and evidence gap |
| --- | --- |
| M1 project/edition/story persistence and generation | Implemented in this worktree. The [pipeline acceptance table](demo-authoring-pipeline.md#acceptance-and-validation) separates fixture, Electron, older-package, and live evidence. Remaining interruption, isolation, native-shell, and final-package checks are not complete. |
| M1b reviewed replacement, guarded Undo, and metadata | Implemented baseline with historical fixture and live evidence in the [chat acceptance table](chat-and-agent-ui.md#historical-implemented-m1b-baseline). The baseline addresses one selected edition, not multiple editions. |
| Recent-project catalog | Implemented and previously targeted-verified. The full `npm run smoke:electron` passed recent-list startup, explicit open, non-destructive removal, missing-target recovery, persistence, and write failures. Focused C4 lifecycle checks also passed; remaining catalog cases listed in the pipeline table still need evidence. |
| Fluent/composer/A2UI/editor revision | C0 and C2 implementation evidence is recorded below. The full Electron smoke passed Settings keyboard focus, context-menu resize, editor-diff, narrow-layout, theme-cycle, responsive-width, 200% zoom, and forced-colors checks. The C2 visual-only smoke passed its mixed Changes review, picker, token, keyboard, accessibility, and navigation checks. Coordinator bounded reviews passed; @sabbour's author acceptance at C8 remains open. |
| Cross-edition chat (C3) | The response-contract selector passed 19/19, and typecheck passed. The accepted D1 `{editions}` result is enforced, and the CHAT-54 acceptance row matches it. The prior run at HEAD `ac2d182c75a814a95978918788ac3bab0ddd8673` ended with `[Error: UnknownVizError]`. On HEAD `97591022425b919df8f3dc98a6639880a2cef7c4`, all seven saved `dist` hashes matched, but the one References renderer run failed at `#nav-references` with `Obscured control`; failure-screenshot capture then failed with `[Error: UnknownVizError]`. On HEAD `ae4ae1bf35a1c7c485b16a6d87e86dc632902278`, all seven saved `dist` hashes matched and the References renderer scenario passed. The full Electron smoke then failed while waiting for enabled `Add screenshot` in the References step, before reaching C3 assertions. Evidence: `test\artifacts\c3-validation-20261105-2130-ae4ae1b\` and `test\artifacts\renderer-references-1793943053020\`. The current harness replaces the old `Add screenshot` locator with `Browse` and uses the current Changes controls. At HEAD `96f317d549f5545ccf62c5ea18da91f7a06fdd73`, `npm run build` passed once, then `node scripts\renderer-shell-smoke.cjs --scenario=references` exited 1 with `[Error: UnknownVizError]`. The run saved `failure.png` in `test\artifacts\renderer-references-1793945703071\`; the runner did not report a named subphase. Exact stdout, stderr, exit, and seven-file `dist` identity are in `test\artifacts\c3-validation-20261105-2213-96f317d\`. The later full Electron run at HEAD `33b69f94c4b5efb2e0d380fc60e73fed34359c2b` matched the saved seven-file `dist` hashes, passed the Add edition icon check, and saved `c2-navigation-1280.png`. It then exited 1 in the sidebar typography metrics check: the smoke queried the removed `#sidebar .sidebar-header h2` elements at lines 1135–1136, so `getComputedStyle` received a non-Element. This was stale smoke coverage, not an Add edition icon failure. The smoke had opened References, imported media, and saved the initial reference; C3 UI assertions were not reached. Logs and identity are in `test\artifacts\c3-electron-validation-20261105-2224-33b69f9\`; screenshots are in `test\artifacts\smoke-32552-1793946298483\`. A subsequent single References-only run at the same HEAD used the reviewed harness (`scripts\renderer-shell-smoke.cjs` SHA-256 `C88B743CB4367F51B47B24D5DD80B83C7E583F5866C5BFAE7D46AC74B6CD9E14`) and matched all seven saved `dist` hashes without rebuilding. It exited 1 at the required `references-empty-input` capture with `[Error: UnknownVizError]`. The window was visible, not minimized, and focused; no process-loss diagnostic or renderer error was reported. Evidence: `test\artifacts\c3-references-20261105-2230-33b69f9\` and `test\artifacts\renderer-references-1793946687017\failure.png`. Record this as an upstream compositor/capture blocker, not as evidence that the desktop was locked. The References gate and C3 acceptance remain open. Earlier typecheck and chat tests passed 27/27; logs are in `test\artifacts\c3-description-refresh-20261105-2241-96f317d\`. The prior one-shot build at HEAD `267f8175b9c213fd23ec28d77a54a0db57e30bf7` passed, but the full Electron smoke stopped at a pre-C3 project-name fade-mask assertion. No C3 or C5 acceptance assertions ran; see the C3 acceptance row for the exact result. The RCA found a stale smoke assertion, not a product or query bug. Fitting names have no mask; overflowing names use a conditional 28px gradient. The smoke now checks both states for project and edition names. Typecheck passed; direct review accepted the correction. The later one-shot build at HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3` passed; the full Electron smoke exited 1 at the pre-C3 edition-tooltip assertion. The fitting-name mask checks passed, but the long-name gradient checks and all C3/C5 acceptance assertions were not reached. A later smoke-only correction checks the fitting edition row's accessible label and the existing Fluent-tooltip verifier for the long edition. Typecheck and diff-check passed at unchanged HEAD. An earlier one-shot build and full Electron run at this HEAD passed the corrected fitting-edition accessible-label assertion, then stopped at the stale C5 unsafe-SVG assertion before C3. The latest one-shot build and full Electron run on the same frozen source passed the corrected C5 rejection check, then stopped at cue reordering before C3 and the later C2 long-edition tooltip. See the detailed C3 row. C3/C5 acceptance remains open. |
| Project lifecycle and settings (C4) | C4's planned store, IPC, renderer, and Electron acceptance checks now pass. The focused lifecycle smoke covers Settings and project actions. The full Electron runner also passed the complete recent-list recovery path. The Windows directory package was created; packaged reopen/save remains a C7 check. |
| Resources intake and model supply (C5) | Backend and renderer fixture/build reports are preserved in C5 below. An earlier source snapshot passed 30 targeted tests, all 261 tests, typecheck, build, and dependency-tree validation; see the source evidence below. The References recheck at HEAD `ac2d182c75a814a95978918788ac3bab0ddd8673` exited 1 with `[Error: UnknownVizError]`; log: `test\artifacts\c3-validation-20261105-1651-ac2d182\renderer-references.log`; artifacts: `test\artifacts\renderer-references-1793926337343`. The later no-build run at HEAD `97591022425b919df8f3dc98a6639880a2cef7c4` failed before resource-preview assertions while clicking `#nav-references` (`Obscured control`). The failure-screenshot capture error was `[Error: UnknownVizError]`. Run artifacts: `test\artifacts\renderer-references-1793942076095\`; validation record: `test\artifacts\c3-validation-20261105-2114-9759102\validation-record.txt`. Those runs did not complete preview assertions. On HEAD `ae4ae1bf35a1c7c485b16a6d87e86dc632902278`, all seven saved `dist` hashes matched and the References renderer scenario passed, including the saved metadata-preview fixture. It produced `reference-saved-metadata-preview.png` and `calls.json` in `test\artifacts\renderer-references-1793943053020\`; its log records the injected annotation-stage failure used by the failure-retention check. The full Electron smoke stopped at enabled `Add screenshot` before C3. Logs and identity are in `test\artifacts\c3-validation-20261105-2130-ae4ae1b\`; full C5 acceptance remains open. The latest current-source References run exited 1 with `[Error: UnknownVizError]`; its phase was not reported, so it adds no C5 pass. A later single full Electron run at HEAD `33b69f94c4b5efb2e0d380fc60e73fed34359c2b` passed the Add edition icon check and saved `c2-navigation-1280.png`, then exited 1 in the following sidebar typography metrics check before C5 preview assertions. Logs and identity are in `test\artifacts\c3-electron-validation-20261105-2224-33b69f9\`; full C5 acceptance remains open. A subsequent References-only run on the same HEAD and unchanged seven-file `dist` exited 1 at the required `references-empty-input` capture with `[Error: UnknownVizError]`; it completed no C5 preview assertions. See the C3 row for the window diagnostics and exact artifacts. Full C5 acceptance remains open. The source has a `gpt-6.1-sol` native DOCX transport allowlist, not new live comprehension evidence. The authenticated-page reader is still an unsupported stub; M1d owns that feature. Native Explorer clipboard/drop, real annotation-dialog behavior, high-fidelity video quality, current packaging, and live model/network checks remain open. See the [pipeline acceptance table](demo-authoring-pipeline.md#acceptance-and-validation). The latest full Electron smoke at HEAD `267f8175b9c213fd23ec28d77a54a0db57e30bf7` stopped at the pre-C3 project-name fade-mask check before C5 preview assertions; see the C3 row. No C5 Resources or autosave acceptance work is active. The bounded offline task is complete; unresolved size/count limits, separate authorization, human and OS validation, and final integrated gates block C5 closeout. The bounded Playwright contract is Accepted after parent review. Integrations returned the source-stable screenshot-only driver/main handoff with 39 focused tests, typecheck, and syntax check passing at `test\artifacts\reference-browser-playwright-validation-20261106-002545`; the parent verified all 15 hashes and log exits. The three direct-review native corrections passed 41 focused tests (exit 0) on coherent freeze manifest `181C366D` at `test\artifacts\reference-browser-freeze-20261106T0044`. The first native source compilation succeeded, but linking failed with `LNK1104`: `--nodedir` selected `Cache26.13.0\Release\node.lib` instead of cached `x64\node.lib`. The rebuild removed the old binary. The failure manifest is `test\artifacts\reference-browser-native-build-20261106T0048` (`F12CBE21`). The corrected offline configure and MSBuild both exited 0. Parent verified all retained hashes and exits for one default synthetic no-CDP fixture attempt at `test\artifacts\reference-browser-native-fixture-20261106T0102`: manifest `65C55C82`, addon `968ACEF8`. The prior fixture failed at initialization, produced no PNG or final cleanup/egress counts, and identified no cause. Its `closed` result alone does not prove full cleanup. The bounded RCA found that the main catch lost the exact open stage; it did not establish the failure cause. The later `EA666026` diagnostic below identifies the gate rejection that stopped open. The source-only main/native diagnostics and target regression are now recorded under manifest `EA666026` below; they do not relax the existing gate. The corrected offline build used no source or policy change, library copy, or download workaround. Source and unit results do not prove the actual native handoff. Experience completed four new files and parent review, including the `cleanupPending` copy and focus fix. Its parent-reviewed component hash is `3A038FDE`; seven focused tests and root typecheck passed (exit 0), retained at `test\artifacts\reference-browser-renderer-handoff-20261106-010021-8d51d094\handoff.txt`. The source-only harness rewire to the parent-reviewed Experience entry, HTML, and shared CSS is complete (hash `008ECD0E`); it removes the inline UI. The actual renderer/CDP handoff and GUI run remain unrun and held. Normal-app activation stays off; normal browser use, real sites, and model access remain disabled. All M1d acceptance criteria remain Planned; C5 acceptance remains open and separate. An earlier one-shot full Electron run at HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3` stopped before C5 preview assertions. An earlier run at HEAD `2ec4ca871ef6717e5d8e14b0549598d52074bc95` stopped at the stale C5 unsafe-SVG assertion. The latest one-shot build and full Electron smoke on the same frozen source passed the corrected external-SVG rejection/no-network/no-retention check, then stopped at cue reordering before C3. C3 and full C5 acceptance remain open. See the C3 row. |
| Physical folders (C6) | Implementation and automated C6 acceptance are complete, including interrupted-save recovery, third-hash refusal, legacy compatibility, and explicit migration. Final package and native-shell checks remain in C7. |
| Closeout build (C7) | Historical source, Electron, and packaged-candidate checks passed as recorded below. They do not verify the latest source. The current Resources checks below add no Electron, package, native Windows, or live evidence. C7 remains open. |
| Author acceptance and handoff (C8) | Open. No author acceptance, scope exception, release claim, or M2 authorization has been recorded. The checklist below names the remaining decisions. |
| Dynamic session-owned canvases, full agent tracking, four skills, marketplace | Specification-only follow-on proposals. The current tool-free isolated chat adapter is not an SDK-owned canvas/session bridge. |

This checkpoint preserves partial implementation, not milestone completion.
Evidence must identify the exact tested source or package; an older successful
smoke does not verify the current renderer. There is no Git remote in this
worktree, so issue-artifact publication is blocked. The plan is preserved here,
not in a second document.

**Current Resources source evidence (2026-11-05).** Preservation commits are
`f0df3cd` (runtime), `db5507f` (specifications/ADRs), and `4a4ccf0` (standalone
spike). Correction `238d9023b3f05b5cab2f2ea4d6329d4baa7606d7` binds
enrichment to the exact saved intake revision and lets independent reference
previews run concurrently. The local archive
`validation-resources-20261105-1415-4c1273da` contains
`baseline-regressions.log` (both regressions failed before correction),
`targeted-tests.log` (30/30), `npm-test-final.log` (261/261),
`typecheck-final.log`, `build.log`, and `npm-ls-final.log` (all passed).
`source-identity.txt` records base `4a4ccf0` plus corrected-file hashes that
match `238d902`; it is not a claim that the base alone passed. The root
`package.json` and lockfile are unchanged. These are source/fixture results,
not C7/package or C8/author acceptance. No new Electron smoke, package,
native Windows, live model/network, or real annotation-dialog checks ran.

#### Ordered work packages

Each package has one accountable owner. Dependencies below are prerequisites,
not an instruction to start all work now. C0 and C2 passed coordinator bounded
implementation review. @sabbour's author acceptance at C8 remains open. Any
new assignment requires a separate kickoff.

| Order / package | Accountable owner | Prerequisites | Change surfaces and required result | Pass/fail gate; current state |
| --- | --- | --- | --- | --- |
| C0 — Repair the current candidate | Experience | None | Complete the remaining C0 regression coverage in `src\renderer\index.ts`, `fluent.ts`, and `styles.css`, with coverage in `src\main\electron-smoke.ts` and the existing smoke runner. Retain the editor-diff and narrow-layout regression checks, real Fluent components, and existing save semantics. | Pass Settings keyboard focus, the context-menu resize check, editor-diff and narrow-layout assertions, and the full smoke through `scripts\electron-smoke.mjs` without removing checks. Targeted results alone fail this gate. **`npm run smoke:electron` passed through the full runner in `test\artifacts\smoke-11696-1793864096302` after aligning the Default-edition assertion and focusing the window before the theme cycle. Settings focus, context-menu resize, editor-diff, narrow-layout, theme-cycle, responsive-width, 200% zoom, and forced-colors checks passed. Coordinator bounded implementation review passed; @sabbour's author acceptance at C8 remains open.** |
| C1 — Resolve bounded contracts | Lead | None; do not interrupt C0 | Review and accept only the detailed D1 request/result/batch contract in ADR 0008 and D6 schema/recovery/migration contract in ADR 0009 for their bounded implementation scopes. Record the author's D2 dedicated-folder, D3 high-fidelity video-evidence plan, and D4 `.docx`-only choices in the existing specifications and ADR 0011. | D1/D6 detailed contracts are accepted for their stated scopes; the wider ADR/design proposals remain Proposed. C4 D2 ownership implementation and acceptance are complete. D3 architecture was approved 2026-11-05; implementation and acceptance evidence remain open. D4 native DOCX support remains open. **Complete for the bounded D1/D6 decisions and recorded product choices. C3 acceptance remains open.** |
| C2 — Complete the authoring shell | Experience | C0; C1 hierarchy contract | Complete CHAT-40–49 in `src\renderer\index.ts`, `fluent.ts`, `icons.ts`, `styles.css`, and existing main/preload request/A2UI boundaries. Use actual Fluent UI 2 components/tokens/icons throughout; A2UI **1.0**, not 0.8. Deliver one-step Send, exact keyboard behavior, compact composer, searchable live model settings, and truthful modes. Deliver Projects → editions → edition-owned Editor/Changes tabs, three collapsible/reopenable panels, and pointer/keyboard splitters. References and project details are project navigation, not peer canvas tabs. | Execute the chat revision acceptance cases: add/change/remove/move diffs at real fields, complete before/after, counts/tree/filter, proposed/applied labels, Apply/Discard/guarded Undo, state-preserving tab/panel changes, popup focus, Settings/frame/status behavior, themes, forced colors, 640/720/800/1280 widths and 200% zoom. Include the CHAT-54 rounded floating picker, readable/removable tokens, caret insertion, keyboard operation, and accessible selection state. Fail for lookalike controls, hidden changes, lost work, overflow, or fake Activity/Preview/Renders. **`npm run smoke:electron -- --c2-visual-only` passed the remaining mixed add/change/remove/move proposal, before/after, count/group/filter, Discard/Apply/Undo, tab/panel state, and CHAT-54 picker/token/caret/keyboard/accessibility checks. The keyboard-active option is visible in `test\artifacts\smoke-83208-1793863863422\c2-mention-picker-1280.png`; the mixed review is in `test\artifacts\smoke-83208-1793863863422\c2-changes-mixed-review-1280.png`. It also passed the long-name navigation and narrow composer checks. The full runner passed the theme cycle, 640/720/800/1280 widths, 200% zoom, and forced colors in `test\artifacts\smoke-11696-1793864096302`. Coordinator bounded implementation review passed; C2 remains Planned pending @sabbour's author acceptance at C8. The prior full Electron run at HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3` stopped at the C2 edition-tooltip assertion: it returned an empty title instead of `Default`. The latest full Electron run at HEAD `2ec4ca871ef6717e5d8e14b0549598d52074bc95` passed the corrected fitting-edition accessible-label and C5 external-SVG rejection/no-network/no-retention checks, then stopped at cue reordering before the later C2 long-edition Fluent-tooltip check. See the C3 row for exact evidence.** |
| C3 — Route one chat update across editions | Pipeline | C1 accepted D1 detailed contract; C2 host/review contracts | Extend `src\shared\chat.ts`, `ipc.ts`, `src\main\chat-service.ts`, `copilot.ts`, and preload/renderer integration for the [cross-edition contract](chat-and-agent-ui.md#cross-edition-chat-and-canvas-scope-proposed). Resolve stable targets, disclose affected scope, route results to each edition's canvas even when inactive, and validate one project-revision-bound batch. Keep single-edition requests unchanged. | Fake SDK plus Electron: update A and B while C is active; assert the exact `{message, editions}` request, optional selected-reference representation, and strict `{editions}` response. Reject incomplete/invalid result as a whole. Confirm one save changes only approved targets; one Undo restores all. Test mention insertion/removal, ID binding, rename/delete/stale IDs, literal and pasted `@`, exact disclosure, ambiguity, dirty buffers, stale revision, failed save/Undo, duplicate Apply, and C unchanged. Any partial save, guessed target, implicit context expansion, or auto-Apply fails. **Prior response-contract evidence at HEAD `fd6f821980abe599098e0d9a0c7146e250a62ff6`: the batch model result accepts only `{editions}` and rejects extra top-level fields, including `message`. The request remains `{message, editions}`, the legacy no-Reference single-edition request remains `{message, story}`, and the app creates the internal candidate summary from the target count. The focused selector passed 19/19, including stable target IDs and Stories, extra-field rejection, one-target Reference context, replay, stale Apply/Undo, and resource-backed batch fixtures; typecheck passed. Evidence: `test-results\c3-response-contract-20261105-fd6f821\` and its `source-identity.txt`. Earlier failed Electron attempts on that pre-correction candidate did not reach C3; their logs and artifacts remain in the same results folder and `test\artifacts\smoke-17344-1793920689422` and `test\artifacts\smoke-20656-1793920775403`. Historical C3 Electron evidence at `test\artifacts\smoke-51648-1793868995658` passed, but does not verify the current candidate. On the later candidate at HEAD `d760051b2dd940d7d96030bb2e054fc1ed169555`, `npm run build` passed, but the References renderer smoke timed out at line 772 waiting for `.resource-preview-state` text to include `different link`; see `test\artifacts\c3-validation-20261105-1549\` and `test\artifacts\renderer-references-1793922671602`. On the candidate at HEAD `ac2d182c75a814a95978918788ac3bab0ddd8673`, `npm run build` passed once. `node scripts\renderer-shell-smoke.cjs --scenario=references` exited 1 with `[Error: UnknownVizError]`; its log is `test\artifacts\c3-validation-20261105-1651-ac2d182\renderer-references.log`, and run artifacts are in `test\artifacts\renderer-references-1793926337343`. The exact source identity and `dist` file hashes are in `test\artifacts\c3-validation-20261105-1651-ac2d182\`. The no-build preflight on HEAD `c3b8806fc30acebe83ee747e54d5a4146a2f92b6` matched all seven current `dist` hashes, but the interactive desktop could not be verified and no smoke ran; its record is `test\artifacts\c3-validation-preflight-20261105-c3b8806\preflight.txt`. After the user's readiness confirmation, a no-build run on HEAD `97591022425b919df8f3dc98a6639880a2cef7c4` matched all seven saved `dist` hashes and ran `node scripts\renderer-shell-smoke.cjs --scenario=references` once. The References scenario failed at line 701 while clicking `#nav-references`, with `Obscured control`; the failure-screenshot capture then failed with `[Error: UnknownVizError]`. No resource-preview assertions completed. Run artifacts are in `test\artifacts\renderer-references-1793942076095\`; the command, phase, source/dist identity, and errors are recorded in `test\artifacts\c3-validation-20261105-2114-9759102\validation-record.txt`. That References attempt was not followed by a full Electron run; a later run is recorded below. At HEAD `96f317d549f5545ccf62c5ea18da91f7a06fdd73`, `npm run typecheck` passed and `npx tsx --test test\chat.test.ts` passed 27/27; logs are in `test\artifacts\c3-description-refresh-20261105-2241-96f317d\`. The description-only stale-Apply change binds each candidate to its project file and exact saved description. The first stale Apply writes nothing; the renderer refreshes the comparison and approval, keeps saved manual edits, drops old A2UI actions, and requires a second explicit Apply. Tests reject a changed description or project file and confirm ordinary-chat/batch stale rejection. The reviewed smoke harness uses the current `Browse`, `Review changes`, `Discard`, and `Apply changes` controls and tests stale refresh, save failure, and second Apply. `npm run build` passed once; exact output and the seven new `dist` hashes are in `test\artifacts\c3-validation-20261105-2213-96f317d\`. The single `node scripts\renderer-shell-smoke.cjs --scenario=references` run exited 1 with `[Error: UnknownVizError]`; stdout contained only CRLF. Stderr records no named subphase, `Markup calls: []`, three visible Cancel controls, and `Renderer errors: []`. The runner saved `failure.png` in `test\artifacts\renderer-references-1793945703071\` and logged no separate screenshot-capture error. At that time, the full Electron smoke had not run after the References failure. The later one-shot `node scripts\electron-smoke.mjs` run at HEAD `33b69f94c4b5efb2e0d380fc60e73fed34359c2b` matched the saved seven-file `dist` hashes and passed the Add edition icon check and saved `c2-navigation-1280.png`, then exited 1 in the following sidebar typography metrics check after References import/save. The renderer reported a TypeError because the sidebar metrics query passed a non-Element to getComputedStyle. The earlier `project:open-recent` `ENOENT` was logged during the missing-project recovery check, which the smoke reported as passed; it was not the stopping failure. No C3 UI assertions ran. Stdout, stderr, exit, pre/post-run identities, and command summary are in `test\artifacts\c3-electron-validation-20261105-2224-33b69f9\`; the run's ordinary screenshots are in `test\artifacts\smoke-32552-1793946298483\`. A subsequent single References-only run at the same HEAD used the reviewed harness (`scripts\renderer-shell-smoke.cjs` SHA-256 `C88B743CB4367F51B47B24D5DD80B83C7E583F5866C5BFAE7D46AC74B6CD9E14`) and matched all seven saved `dist` hashes from `test\artifacts\c3-validation-20261105-2213-96f317d\`; no rebuild ran. It exited 1 at the required `references-empty-input` capture with `[Error: UnknownVizError]`. The window was visible, not minimized, and focused, with content bounds `{x: 0, y: 115, width: 2000, height: 1125}`. The harness emitted no process-loss diagnostic or renderer error; it recorded `Markup calls: []` and three visible Cancel controls. The failure screenshot is `test\artifacts\renderer-references-1793946687017\failure.png`; stdout, stderr, exit code, pre/post-run identities, and summary are in `test\artifacts\c3-references-20261105-2230-33b69f9\`. Record this as an upstream compositor/capture blocker, not as evidence that the desktop was locked. No References assertions after this required capture completed. The References gate and C3 Electron acceptance remain open. No live model call, author acceptance, or M2 approval is claimed. The later one-shot `npm run build` at HEAD `267f8175b9c213fd23ec28d77a54a0db57e30bf7` exited 0. `node scripts\electron-smoke.mjs` then exited 1 on `Long project names must fade over the final 36 pixels.` The observed `maskImage` was `none`; the assertion expected `calc(100% - 36px)`. This pre-C3 navigation check stopped the run before any C3 or C5 acceptance assertions. The run did log References open, media import, and initial reference save. The stderr `project:open-recent` `ENOENT` came from the missing-target recovery check; stdout reports that check passed. Screenshots are in `test\artifacts\smoke-43152-1793947590247\`. Exact stdout, stderr, exits, and pre/post source and seven-file `dist` hashes are in `test\artifacts\c3-final-20261105-2245-5117b0b\`; source hashes and HEAD were unchanged. This run does not pass the separate References gate; its `UnknownVizError` remains open. The RCA confirmed the fade failure was not a product or query bug: `.is-truncated` is set only for overflowing labels, and its CSS uses a 28px gradient. The fitting `Electron Smoke Project` and `Default` labels should have `maskImage: none`. The smoke now checks no mask for fitting project and edition names and a linear gradient for both long names in the existing fixture. `npm run typecheck` passed (exit 0); logs and source identity are in `test\artifacts\c3-fade-mask-fix-20261105-2255-0d681d4\`. Source SHA-256: `C385745545DAC6F38FA50CDC88C35421DD16EE192EF961BF0ED26CA95C8174AD`. HEAD advanced from `0d681d43ed1e837f0dc07c42c3045ccc5ac82ab6` to `5b2afb73962d02838bee5c4934ed6b30f95e3e6b` during typecheck; source hash stayed unchanged. A later one-shot build and full Electron run are recorded below. C3 and C5 acceptance remain open. On HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3`, `npm run build` exited 0. `node scripts\electron-smoke.mjs` ran once and exited 1 in the C2 navigation phase at `Edition names must remain available as tooltips.` The assertion read an empty title; expected `Default`. The preceding fitting-name `maskImage: none` assertions passed. The later long-name gradient checks were not reached, and no C3 or C5 acceptance assertions ran. The run logged References open, media import, and initial reference save. The stderr `project:open-recent` `ENOENT` came from the expected missing-target recovery check; stdout reports that check passed. Screenshots are in `test\artifacts\smoke-28076-1793948594613\`. Commands, stdout, stderr, exits, pre/post HEAD/source/seven-file `dist` hashes, and post-run runtime identity are in `test\artifacts\c3-final-20261105-2302-1935298b\`. No pre-run executable hash was captured; no install ran, and package-lock/source hashes stayed unchanged. This full run does not pass the separate References gate; its `UnknownVizError` remains open. A later smoke-only correction reads the first edition button's `aria-label` from the same first row as `editionName` and calls the existing `verifyFluentTooltip` helper on the long edition fixture. `npm run typecheck` and `git diff --check` exited 0 at unchanged HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3`; smoke source SHA-256: `2AFD694A6223AAD2C732DC3CC9EA5591CBBDCFFCDC083A61EC94EA9D8EFC27AF`. Evidence: `test\artifacts\c3-tooltip-selector-20261105-233043-1935298b\`. A later one-shot `npm run build` at HEAD `2ec4ca871ef6717e5d8e14b0549598d52074bc95` exited 0; one `node scripts\electron-smoke.mjs` run exited 1. The first stopping assertion was the C5 unsafe-SVG DOM check at `src\main\electron-smoke.ts:1292` (`dist\main\index.js:45753:25`): after the rejection notice appeared, the check expected two `.reference-row` elements and no `<svg` in `.reference-list`, but returned false. The expected missing-target `ENOENT` recovery passed; stderr also recorded two action-summary validation errors before the stop. C5 reached this negative-intake check but not the following network/persistence checks; the later C3 block was not reached. The corrected fitting-edition accessible-label assertion passed before this stop. The later C2 long-edition Fluent-tooltip check was not reached. Evidence, exact identities, logs, and checkpoints are in `test\artifacts\c3-full-run-20261105-233616-2ec4ca87\`; screenshots are in `test\artifacts\smoke-25504-1793950581087\`. The uncommitted `playwright-core` 1.64.1 pin in `package.json` and `package-lock.json` was not installed; no restore ran. The retained combined assertion returned false but did not report the row count separately. It therefore does not show whether reference rows changed or whether unsafe content remained. The no-`<svg` condition was stale because legitimate reference thumbnails include Fluent `fui-Icon` decorations (`src\renderer\index.ts:4949`, `src\renderer\fluent.ts:488`). The smoke-only correction now captures ordered IDs and separately checks the expected count of two, ID stability, the fixture marker, forbidden elements, and Fluent-only SVGs. A harmless raw SVG/path check on a detached clone has no `href` and verifies that the local predicate rejects non-Fluent SVG without connecting the clone. The recorded typecheck used smoke-source SHA-256 `243182CC1E4142844C1034D45A29AE5C7727359171BFF184672C15C5DD2C1A28` and failed on parallel Reference Browser files; see `test\artifacts\c3-svg-assertion-fix-20261105-2ec4ca87\typecheck.log`. No error named `electron-smoke.ts`, but that check is not a pass for the current smoke candidate. The parent-reviewed candidate remains SHA-256 `D2FD927F9A87C7F004A3C19B3C22768CC06E11562AB023576B6DD3A8A8CAD55F`; no typecheck has run on this candidate. The harness rewire to the reviewed Experience fixture is complete and parent-reviewed; the actual renderer/CDP handoff remains unrun. Under the parent-authorized one-run lease, `npm run build` exited 0 and the single `node scripts\electron-smoke.mjs` run exited 1 at the cue-reorder assertion in `src\main\electron-smoke.ts:1376–1379`: actual array `["Second cue narration.", ""]`, expected array `["Second cue narration.", "First cue narration."]`. The corrected fitting-edition accessible-label check and C5 external-SVG rejection/no-network/no-reference-retention check passed first. The approved `playwright-core@1.64.1` was already installed before the run; no install or restore ran. The run did not reach C3 chat assertions or the later C2 long-edition tooltip. Stderr also records action-summary validation errors and a trusted-window error; no cause was established. Commands, stdout/stderr, exits, and pre/post HEAD, source, package/lock, Electron, and seven-file `dist` identities are in `test\artifacts\c3-parent-serialized-full-20261106-0135-2ec4ca87`; screenshots are in `test\artifacts\smoke-39764-1793957789989`. C3/C5 acceptance remains open. Read-only cue-reorder RCA `1478a967` is complete: the smoke selected the first “Add cue” button, which inserted the new cue before the existing cue; the later edit then changed the original cue. The observed reorder did not show a product defect. The smoke now selects the last button for this nonempty-list case and checks the saved cue order before reorder. `npm run typecheck` and targeted `git diff --check -- src\main\electron-smoke.ts docs\specs\milestone-roadmap.md` passed (exit 0). Parent review passed. On source SHA `9BABA571191EFC8E0853281F67BD12C5E5AC257918FA9F93D303B60D88C07822` at HEAD `028ff6d75f816c614e4542188eacc2b5c96827b0`, `npm run build` exited 0 and the single `node scripts\electron-smoke.mjs` run exited 1 at `src\main\electron-smoke.ts:1420` with "The second action remove control is missing." The smoke passed the external-SVG rejection/no-network/no-retention checkpoint, the saved cue-order assertion, renderer cue/action reorder checks, and persisted reorder assertions before it stopped. The second-action removal assertion failed, so cue removal, second-edition component-reference checks, and later smoke checks did not run. Evidence: `test\artifacts\c3-cue-reorder-full-run-20261106-0200-028ff6d`; pre/post identities and stdout/stderr are retained there. No retry or repair occurred during that run; no install or commit occurred. The bounded RCA `ac6` found stale smoke selectors for the action/cue Remove menu actions; it did not identify a product defect. The smoke now calls `clickDocumentMenuAction` for `Action 2 actions` / `Remove action` and `Cue 2 actions` / `Remove cue`; the existing count and saved-story assertions are unchanged. `npm run typecheck` and `git diff --check -- src\main\electron-smoke.ts` passed (exit 0). Parent review passed on smoke source SHA `17C1BFDB1FC2574BE3EA8459C944ADAC0286D18D3B23731C30496894433E57AF`. At HEAD `5354cc9a16f5f5dc77e552cbb34e68e813e2f6ff`, `npm run build` exited 0 and the one `node scripts\electron-smoke.mjs` run exited 1 when `clickButton(window, "Mark reviewed")` timed out at line 1427. Both menu-based Remove calls worked; the action/cue count checks and saved remaining cue/action assertions passed. The smoke had passed the C5 external-SVG rejection/no-network/no-retention checkpoint. Review-state checks after the timeout, second-edition component-reference checks, and later smoke assertions did not run. Evidence: `test\artifacts\c3-menu-fix-full-run-20261106T0213-5354cc9a` with pre/post identities and logs. No retry, repair, install, or commit occurred. C3 and full C5 acceptance remain open.** |
| C4 — Add project lifecycle and settings | Pipeline | C1 D2 ownership/settings contract; C2 navigation host | Extend `src\shared\model.ts`, `validation.ts`, main-owned settings/catalog/store services, IPC/preload, and renderer bindings for PIPE-PROJECT-UI-1–4 and DELETE-1–3. Create Default edition/`defaultEditionId`, preserve legacy selection, rename through normal Save, and store per-project enrichment policy separately. Keep Remove from list distinct from confirmed Recycle Bin Delete. Only dedicated app-owned folders are eligible for folder Delete; explicit copy migration is required for shared/legacy projects. | Store/IPC fixtures plus Electron: inactive settings reads no project, missing valid policy defaults ON, saved OFF survives restart, failed OFF write suspends sends, rename does not reorder/re-add catalog entries, default changes/deletion are valid, Cancel preserves edits, and folder Delete refuses unowned or changed targets. Test migration and trash failures; no permanent fallback or false rollback. **Complete for the stated C4 acceptance checks: `npx tsx --test test\project-lifecycle-store.test.ts test\project-lifecycle-ipc.test.ts test\project-settings-store.test.ts test\project-store.test.ts` passed 41/41; `npm test` passed 122/122; `npm run typecheck` passed. `npm run smoke:electron -- --c4-lifecycle-only` verified Settings search and saved OFF, list-only removal, copy migration without source changes, dirty Save/Discard/Cancel, default changes and replacement on deletion, rename without catalog reordering, Recycle Bin failure recovery, and owned-project Delete. Store and IPC tests cover inactive settings reads, restart persistence, failed OFF writes, stale or unowned targets, migration cancellation, and trash failure. The full `npm run smoke:electron` passed, including recent-list startup, explicit open, non-destructive removal, missing-target recovery, persistence, and write failures. `npm run package:win -- --config.directories.output=test\artifacts\package-check-C4-20261105` passed and produced `win-unpacked\Demo Creator.exe`; the output override kept the five release directories untouched. This verifies package creation, not packaged reopen/save, which remains a C7 check.** |
| C5 — Add bounded Resources intake and model supply | Integrations | C1 D3–D4; C4 durable policy; C2 one-step Send | Keep the prior safe import, metadata, enrichment, and selected-content contracts under PIPE-RESOURCE-1–12. Implement the approved two-stage link flow: anonymous metadata and sign-in detection at add time (`PIPE-RESOURCE-13`), source-bound image annotations (`PIPE-RESOURCE-14`), and the capture contract in `PIPE-RESOURCE-15` only after its spike gate. Do not implement the WebView2 host as part of C5; M1d owns request-time page capture. Continue accepted PIPE-RESOURCE-12 as a staged local video-evidence pipeline with separate story Send/Apply. Keep `.docx` checks separate. Do not send original video, create Azure resources/storage, add a general provider framework, change microphone behavior, or implement M2 consumption. | Use synthetic media, fake Speech/model/network transports, and the approved local recording only for local tests. Test anonymous-fetch SSRF, timeout, response-size, redirect and sign-in detection; metadata no-login notice; annotation sidecar/hash/render behavior; exact model payloads; resource save/delete and stale-result handling. Keep video quality, model-support, and release evidence planned as listed in the [pipeline acceptance table](demo-authoring-pipeline.md#acceptance-and-validation). No live Azure Speech, author-media model calls, private-site access, or Azure resource changes without separate authorization. **Integrations reports the final focused backend suite passed 117/117 with typecheck; the shared log is `test-results\references-20261105\tests.log`. The suite includes registration and retirement of exact-owned staged annotation files outside the write lock, pinning by current/Undo/shared staged data, and recovery-file preservation. Experience reports the final `npm run typecheck && npm run build` passed (shell 416) and the renderer shell/draft/References matrix passed (shell 414), with evidence at `test\artifacts\renderer-shell-1793914535585` and `test\artifacts\renderer-references-1793914551457`. References fixtures cover all six markup tools, review-before-binding autosave, no pre-review YAML binding, Send locking with composer preservation, Undo/Redo, failure retention, clear-all original-image behavior, and stale-source restaging without rewriting the primary source. These are fixture and build results, not native annotation-dialog acceptance or live model/network evidence. Full C5 acceptance remains open: packaged behavior, live fetches, and request-time page reading remain unverified; page reading is still an unsupported stub. Native video Send remains blocked, and video quality acceptance remains open. No C8 approval is recorded. Every new C5 acceptance criterion is Planned. The four-file metadata-preview update was saved in commit `6c14aab5e65037b962f6abe2adb12bd8ce104cc4` after the last build; no rebuild followed. On HEAD `ae4ae1bf35a1c7c485b16a6d87e86dc632902278`, the unchanged seven-file `dist` passed the References renderer scenario, including saved metadata-preview fixture assertions; it produced `reference-saved-metadata-preview.png` and `calls.json` in `test\artifacts\renderer-references-1793943053020\`. The logged annotation-stage error was injected to test failure retention. The full Electron smoke stopped while waiting for enabled `Add screenshot`, before C3. Offline C5 task `b21` completed 21/21 resource-intake/service tests and typecheck, with no test edits; evidence is in `test\artifacts\c5-docx-offline-20261105-2128\`. The current contract has no DOCX byte-size or attachment-count limits, so exact-limit tests would invent thresholds. The public SDK v1.0.28 reference is commit `fa108e71ee3025663e0dac20f2a071055d3a6b14`. The reviewed official session-limit material covers the AI-credit soft budget and VISION image-input limits; neither source establishes DOCX caps. This does not claim that no limits exist elsewhere. Maximum DOCX byte size and attachment count, complex native content, live, and package acceptance remain open. The native reference-capture evidence `test\artifacts\native-reference-capture-crash-c9d71165a9a343ad91742da392ea32cd\evidence.json` records capture failure followed by access violation `0xC0000005`; no PNG or close acknowledgment was produced, and cleanup confirmation is unavailable. A bounded native default-capture fixture later passed, as recorded in M1d below. This does not establish full M1d or native video acceptance. The earlier current-source References run at HEAD `96f317d549f5545ccf62c5ea18da91f7a06fdd73` exited 1 with `[Error: UnknownVizError]`; the runner did not report its subphase, so that run added no C5 acceptance evidence. At that time, the full Electron smoke had not yet run after that References failure. The later one-shot full smoke at HEAD `33b69f94c4b5efb2e0d380fc60e73fed34359c2b` logged References open, media import, and initial reference save, passed the Add edition icon check and saved `c2-navigation-1280.png`, then exited 1 in the following sidebar typography metrics check before C5 preview assertions. The renderer reported a TypeError because the sidebar metrics query passed a non-Element to getComputedStyle. Logs and identity are in `test\artifacts\c3-electron-validation-20261105-2224-33b69f9\`; the run's ordinary screenshots are in `test\artifacts\smoke-32552-1793946298483\`. The subsequent one-shot References-only run used the same HEAD and unchanged seven-file `dist`; it exited 1 at the required `references-empty-input` capture with `[Error: UnknownVizError]` and completed no C5 preview assertions. See the C3 row for its window diagnostics and artifacts. An earlier one-shot full Electron smoke at HEAD `267f8175b9c213fd23ec28d77a54a0db57e30bf7` stopped at the pre-C3 project-name fade-mask check and completed no C5 preview assertions; see the C3 row. No C5 Resources or autosave acceptance implementation is active. The bounded offline task `b21` is complete. Remaining C5 acceptance is blocked by unresolved size/count limits, separate authorization, human and OS validation, and final integrated gates. The bounded Playwright contract is Accepted after parent review. The latest native diagnostic is manifest `EA666026` in `test\artifacts\reference-browser-open-diagnostic-20261106T0123\`: native build exited 0, the source check reported 44, and typecheck exited 0. The one default no-CDP fixture exited 2. The diagnostic reported `input-gate/foreign-tree` with `foreignChildMatchesBrowserProcess: true`, followed by `open/hide`. This confirms that the current gate rejected a legitimate browser-process child window and stopped open at the hide step; it does not prove a safe replacement gate or successful handoff. It produced no PNG, renderer/CDP handoff, or final cleanup/egress counts. The final Lead record (`07968BD3`) and specification (`227D2FFD`) keep native M1d correction readiness **Blocked**, not implementable yet. See the M1d status below. No new implementation or GUI run is authorized. Normal browser use, real-site access, and model access remain disabled. All M1d acceptance criteria remain Planned. This browser work is separate from C5 and does not make C5 active or accepted. The latest full Electron smoke at HEAD `5354cc9a16f5f5dc77e552cbb34e68e813e2f6ff` passed the external-SVG rejection/no-network/no-retention checkpoint, then stopped at the C3 `Mark reviewed` enablement timeout before second-edition component-reference checks. See the C3 row for exact results and logs. Full C5 acceptance remains open.** |
| C6 — Add physical project/edition folders safely | Pipeline | C1 accepted D6 detailed contract; C3 batch-save and C4 schema contracts | Amend `src\main\project-store.ts` and shared validation/version contracts under ADR 0009: manifest plus edition files, one save authority, staged validation, interruption recovery, and explicit non-destructive migration. Use the same visible tree for old and new storage. | Inject failure before/during each multi-file commit and restart recovery; verify a complete recoverable revision, never an acknowledged partial project. Open/save old nested YAML without conversion; cancel/fail migration and compare all source bytes. Unsupported older versions refuse writes. **Complete for the C6 implementation and automated acceptance scope: physical-layout tests passed 26/26, including staging and pre-manifest ENOSPC failures, unchanged source bytes, recovery, and retry. Focused Electron checks confirmed Cancel leaves source bytes unchanged; Confirm preserves stories and saved OFF policy, and adds the required first `defaultEditionId` only when a legacy project lacks one. No migration occurs on open or save. Final package and native-shell checks remain in C7.** |
| C7 — Verify the closeout build | Quality | C0, C2–C6 gates complete; C1 blockers resolved for enabled scope | Update the existing tests and `scripts\electron-smoke.mjs`; collect evidence against the final source and Windows package. Reconcile every open M1/M1b acceptance row instead of copying historical success. | Run targeted tests per package, then `npm test`, `npm run typecheck`, `npm run smoke:electron`, and `npm run package:win` once against the integrated candidate. Check packaged reopen/save and native drag/Snap/double-click/Alt+F4. Label stub, package, live, and manual results separately. Unrun live/isolation checks remain open, not passed. **Partial; historical candidate evidence, not verification of source `238d902`.** Source `npm test` passed 161/161; `npm run typecheck` and `npm run build` passed. Full Electron smoke: `test\artifacts\smoke-8640-1793897789678`; focused C4/C5/C6 smoke: `test\artifacts\smoke-16412-1793897862671`. The packaged candidate is `release-c7-candidate-20261105\win-unpacked\Demo Creator.exe` (SHA-256 `D1157610A6C5A22BA65335F31A556412FFE27E0FC639CBB88CF07F0DC2BA4522`). Its packaged smoke passed migration Cancel/Confirm and project reopen/save/reopen at `test\artifacts\smoke-29968-1793899152914`. Physical Windows drag/Snap/double-click/Alt+F4 and native Explorer clipboard/drop checks remain unverified. C5 full selected-model DOCX support/comprehension, packaged local video/OCR processing, Azure Speech integration, selected-image-model evidence, and end-to-end video analysis remain unverified. No live Azure or model request was authorized. These are not C7 completion or C8 acceptance.** |
| C8 — Obtain author acceptance and hand off to M2 | Lead | C7 evidence; checklist below | Present the exact tested candidate, unresolved checks, and any proposed scope exception to @sabbour. Update criterion states only from evidence and record the explicit closeout decision. | All current-scope checks pass, or the author explicitly accepts a named scope exception. No implicit deferral, inherited approval, or release claim. **Open; no author acceptance, scope exception, or M2 authorization has been recorded.** |

#### C8 acceptance actions

The author must make these decisions before C8 can close:

1. Review the historical packaged candidate at
   `release-c7-candidate-20261105\win-unpacked\Demo Creator.exe`, its
   SHA-256 hash in the C7 row, and the packaged smoke evidence. It predates
   `238d902` and does not verify the latest source; a current package check
   remains open.
2. Verify native Windows Explorer clipboard/drop behavior and the package's
   drag, Snap, double-click, and Alt+F4 behavior. These checks are not yet
   verified.
3. Decide whether to obtain separate authorization for selected-model DOCX
   support checks. Video follows the Proposed local extraction and evidence
   plan; packaged tools/OCR, Azure Speech readiness, selected-model image
   support, accuracy, and end-to-end use remain open. No live SDK or Azure
   request is authorized. Keep DOCX Send blocked unless support is verified.
   A scope exception does not verify support or authorize a send.
4. Explicitly accept or reject the follow-on boundary for voice,
   session-owned canvases/activity, skills, and marketplace. Explicitly
   authorize or decline the move to M2.

Do not treat package or fixture evidence as author acceptance. Record the
author's closeout decision only after the author makes it.

Tests for a package are part of that package, not work postponed until C7.
C7 checks their integration and the final package. A decision may unblock
one route without unblocking another: for example, safe text intake does not
establish Word or video comprehension.

#### Decisions that block specific steps

| Decision | Accountable owner | Required resolution and blocked step |
| --- | --- | --- |
| D1 — Cross-edition request and Apply boundary | Lead | The detailed payload/result, whole-batch Apply/Undo, mention binding, and dirty/stale contract is accepted for the bounded C1 scope. The wider ADR 0008 and chat revision remain Proposed; C3 implementation acceptance remains Planned. |
| D2 — Project deletion ownership | Lead | Author choice recorded: recycle only dedicated app-owned project folders. Review and implement exclusive folder creation, durable ownership proof, identity rechecks, explicit copy migration for shared/legacy projects, and partial-trash recovery. Until then, folder Delete remains disabled for unproved targets; a `demo.yaml` file alone proves no ownership. |
| D3 — High-fidelity video evidence | Lead / Integrations | Architecture approved 2026-11-05 at 11:02 Pacific Time. Integrations reports the backend Phase A–B handoff and decoder Settings slice complete; the author's screen recording is approved for local tests only. The current work includes decoder manifest/hash verification, adaptive and uniform frame evidence, Windows local OCR, and conservative full-channel audio classification. Latest local author-clip run: 27.466633 seconds, source SHA-256 `75cd9fe7a9eeb038ed50f889402f83183edbf45b03d34a2badb5c259dd961096`, 65 candidates, readable Windows `en-US` OCR with null confidence, exact digital zero in both stereo channels, and 38.426-second runtime. The strongest events near 6.783 and 10.783 seconds are browser pointer-lock overlay appearance/fade, not verified product actions. Sampled Node RSS was 154,415,104 bytes; process-tree sampled working set was 259,596,288 bytes; child peak memory is unknown. Artifacts: `test-results\high-fidelity-video-local-20261105-measured\evidence.json`, `quality-summary.json`, `quality-review.json`, `capability-check.json`, and `memory-samples.json`. Synthetic OCR matched 3 known strings exactly. With a nonzero source clock, adaptive extraction found both labelled ALPHA→BETA→GAMMA transitions at 0-second error; uniform sampling at the same 8-frame budget had errors of 0.375 and 0.125 seconds. Actual FFprobe presentation timestamps and absolute seeking fixed a synthetic low-frame-rate end-frame failure. Audible material is `unclear`, not claimed as speech or omitted. Selection, held-out two-reviewer targets, broad OCR/language quality, semantic near-duplicate grouping, and child peak memory remain open. Integrations reports 77/77 focused backend tests and typecheck/build passing. The final Settings tool-provider slice reports 86/86 affected tests, typecheck/build, an isolated renderer/preload/IPC/store Electron smoke, and isolated installed-pair verification passing. Evidence: `test-results\video-tools-settings-smoke-1793911254222\handoff.json`, `result.json`, and screenshots; installed-pair check: `test-results\external-video-tools-real-verification\verification.json`. The reported distribution has no decoder executables. No actual network download, app restart, release-package rebuild, or cloud/model request occurred. The 65-candidate author-clip events do not establish that the 6.783- and 10.783-second overlays are complete before/change/after triplets. These focused results do not meet the held-out two-reviewer target; no overall transition-recall rate is reported. The unfinished direct video model transport was removed; story Send stays hard-blocked, and local extraction does not run during automatic enrichment. The author chose Settings-configured FFmpeg/FFprobe instead of a bundled decoder. Settings explicitly detects PATH or WinGet candidates without executing or selecting them. The author must choose Use detected or browse, then verify the pair before save. The bounded check runs adjacent binaries, confirms the same build and unchanged before/after SHA-256 hashes, and saves versions/hashes in userData. Runtime extraction never uses implicit PATH execution. Download guidance opens a browser; no automatic download/install occurs. The reported FFmpeg 9.0.2 pair is GPLv3 and 455,444,480 bytes; THIRD_PARTY_NOTICES.md is included, but exact distribution compliance remains a release review item. Azure Speech access does not prove a configured service. No cloud requests were made. Live Azure Speech calls, model calls with author media, and Azure resource changes need separate authorization. Release-package behavior, Azure Speech integration, the renderer/review/story flow, and app-level end-to-end analysis remain unverified. Keep all acceptance criteria Planned until evidence exists. M2 use remains a separate decision. |
| D4 — Document formats | Lead / Integrations | Author choice recorded: support `.docx` only, let the selected model interpret the original file natively, and show a clear error for `.doc`. No local DOCX parsing, text extraction/conversion, parser dependencies, other Word format, Office automation, model switching, or URL fetch. Current source allowlists native DOCX transport only for available `gpt-6.1-sol`; synthetic fixtures verify exact original attachment bytes and disclosure. They do not establish live comprehension. Unsupported or unverified representation blocks relevant Send while retaining imports. Full support/comprehension acceptance remains Planned; no new live sends are authorized. |
| D6 — Multi-file recovery and migration | Lead | The detailed version-2 schemas, journaled save, guarded restart recovery, explicit migration, and old-reader contract is accepted for the bounded C1 scope. The wider physical-layout architecture remains Proposed; C6 implementation and automated acceptance are complete. Final package and native-shell checks remain in C7. |

#### Explicit follow-on boundary

The earlier M1b revision grouped CHAT-50–52 with the UI work. Keep those
requirements recorded as **M1b follow-on proposals** rather than silently
moving them to M2 or claiming they are delivered. The bounded current
closeout above does not implement that future platform. C8 must make this
boundary visible to the author; a request to include it in the closeout
requires an explicit scope revision, not fabricated completion.

| Follow-on order | Accountable owner | Dependency and acceptance boundary |
| --- | --- | --- |
| F1 — Real session-owned canvases and activity | Integrations | First resolve ADR 0008's isolated-request versus owner-session boundary without implicit history. Then implement the registered SDK bridge and real event/identity tracking. Test type/provider/instance/owner/domain separation, typed bidirectional actions, reconnect/restore, conflicts, no LLM turn on local edits, and no fabricated graph/progress. Activity appears only with real delivered event data. **Proposed; Integrations' read-only SDK/current-flow review `a961a680` is in progress. The technical contract is not accepted or implemented.** |
| F2 — Four bundled, default-enabled skills | Integrations | Depends on F1 and Lead-verified source/version/distribution rights for `impeccable`, `simple-technical-english`, the new Microsoft Writing Style Guide skill, and the author-selected `blader/humanizer` 3.1.0 source for `humanize`. Build the Microsoft skill from authoritative guidance. Test relevant activation, provenance/outcomes, and preservation of facts and safety qualifiers. Default-enabled does not mean always invoked. **The source choices, version pins, and rights boundaries are recorded in the [F2 source and distribution record](chat-and-agent-ui.md#f2-source-and-distribution-record) and ADR 0008. `blader/humanizer` 3.1.0 is accepted as a source choice only; unresolved content rights remain. F2 remains Proposed, acceptance Planned, and runtime implementation blocked on F1 and the remaining source/rights checks.** |
| F3 — Skills marketplace | Integrations | Depends on F2 and Lead's provider/catalog/trust/account decision. Test browse/search/details, explicit install approval, enable/disable, update/remove, and untrusted-content isolation with a fixture catalog before any real integration. Installation does not execute content or grant permissions. No GitHub marketplace compatibility is assumed. **The source/catalog/approval proposal was saved in commit `65741f49de7a6d0795ff5a9cc672d6013c5b4a98`; it selects no source. F3 remains Proposed, acceptance Planned, and runtime implementation blocked on F2 and the pending catalog/approval decision.** |
| F4 — [Chief Director across active projects](chat-and-agent-ui.md#chief-director-across-active-projects-proposed-next-authoring-milestone) (next authoring milestone proposal) | Lead | Separate from M1/M1b closeout. Depends on F1's verified project-owned session/event identities and a scoped project/agent routing contract. Define the active-project source, agent capability and availability, status freshness, and dispatch/recovery rules before implementation. Propose an app-level view of verified work across active Demo Creator projects, with user-initiated follow-up and routing to an eligible existing agent. Acceptance must prove correct project/edition routing and isolation with multiple active projects; no prompt, file, reference, edition, or session-history leakage across projects; no dispatch when the agent or scope is unknown; and honest Unknown/Offline/incomplete status when events or the active-project inventory are missing or stale. Preserve existing Send, Apply, capture, publish, and other approval boundaries. No autonomous schedule, delivery dates, new permissions, or new agent type. **Lead (`ac642`) completed the read-only producer-contract handoff. The canonical contract update remains Proposed, acceptance Planned, and no verified inventory producer exists. Do not infer a provider or capability, or add GUI Activity, from this work.** |

Voice is a separate blocked capability under CHAT-45 and ADR 0012. C2 must
show an honest disabled microphone when no verified local engine is
configured. Local Whisper remains the desired route, not a delivered feature
or a permission to download/run a new speech runtime or use a microphone.
Keep real speech acceptance Planned until setup and device checks are
separately authorized. Plan and Autopilot also remain truthfully unavailable
until their own adapters exist.

M2 still begins with the approved Pack format/compatibility work, followed by
Pack Builder/library, capture and first accepted Pack, then playable preview.
It does not absorb unfinished current authoring requests.

### M1c — Project version history and GitHub publishing (Proposed)

This proposed milestone adds a local Git repository for each project, named
version checkpoints, history compare and restore in the Changes canvas, and
explicit GitHub repository creation and transfer. It is separate from the
accepted M1/M1b sequence; approval of this proposal does not add Git behavior
to the current app.

M1c depends on the version 2 physical project folders delivered in C6 and the
author-approved autosave direction. The bounded autosave tests passed 81/81,
and the lifecycle IPC test passed 11/11. The autosave-only Electron run is
recorded at `test\artifacts\autosave-acceptance-20261105-1558`; it used
injected dialog choices. The renderer source changed after that run, so it
does not verify the latest integrated UI. It did not test a human using the
visible native dialog, OS-shutdown recovery, or guarded Apply/Undo in the
current UI. Keep M1c implementation gated on autosave and C6 acceptance, not
only their implementation reports. Keep existing version 1 projects
unchanged unless the author explicitly migrates them.

The author accepted the bounded Stage 1 initialization policy recorded in the
[M1c specification](project-version-history-and-github-publishing.md), saved
in commit `dcff80854659aa6cc7010a9952b46874317cfd7d`. It allows automatic
initialization only for new dedicated version-2 projects, without a first
content commit. Existing projects still need explicit **Enable version
history**. This decision grants no Stage 2 account or publishing permission
and does not establish implementation or C8 acceptance. The regression test
for implicit commits passed 1/1, and typecheck passed. The test confirms that
project creation, autosave, guarded Apply, and guarded Undo leave a synthetic
repository with zero commits. Its source hash is
`20717A38D52607D3CDD6926A9F3A789F23EF6EC5AF375B5627376583CA0B667B`;
commands, logs, and source identity are in
`test\artifacts\autosave-acceptance-20261105-1558`. Human acceptance,
OS-level checks, and final UI gates remain open. Keep all M1c acceptance
criteria **Planned**.

Deliver in two stages:

1. Add local project repositories, allowlisted checkpoints, and history
   compare/restore through the existing project store. Autosave, Apply, Mark
   reviewed, and Undo must not create commits automatically.
2. Add explicit GitHub account/host selection, public or private repository
   creation, push, pull, and conflict review. Local history must work without
   a GitHub connection. Public repository creation needs a separate
   confirmation that identifies the exact content.

Keep all M1c acceptance criteria **Planned** in the
[project version history specification](project-version-history-and-github-publishing.md).
This milestone does not add Git LFS, per-edition branches, automatic commits,
or Pack repository publishing. Pack Exchange remains a post-M2 capability.

### M1d — Authenticated reference reading (Proposed)

M1d adds request-time reading of selected public or authenticated web
references. Stage 1 stays in C5: adding a link retrieves only safe anonymous
metadata. Stage 2 reads page content only when the author includes a reference
in a request or explicitly accepts a model suggestion to read it.

ADR 0014 accepts the Windows native host boundary and the fixture-only first
implementation slice. The bounded Playwright contract is Accepted after parent review. The C5 row above records the current fixture failure, native diagnosis, and source-only corrections. The actual native handoff and GUI acceptance remain unverified. Normal-app activation, real-web access, and model access remain disabled. All M1d acceptance criteria remain Planned.

Current native correction readiness is **Blocked**, not implementable yet.

The official Windows API sources checked so far do not establish a supported cross-process fence
for queued input. This does not prove that no such fence is possible. A disabled,
app-owned ancestor may gate new physical input, but it cannot by itself prove
that prequeued input was denied. No PID bypass or composition selection is approved.
The correction remains **Proposed**; all proof remains **Planned**, and
the accepted scopes in ADR 0014 and its linked specification remain unchanged.
Next, document and review a supported fence ordering and rejection contract. If
that cannot be established, conduct a separate contract review. No new
implementation or GUI run is authorized. Lead is idle; the source freeze
remains unchanged.

The recovered
Integrations final report records a completed spike with **conditional GO on
this machine**: fresh isolated
profiles stopped at login without SSO, while both the undocumented flag and
documented `AllowSingleSignOnUsingOSPrimaryAccount` setting reached signed-in
Azure portal. The report recommends the documented API. See
[ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md#decision)
for provenance, host limitations, and the missing formal result artifact.
The earlier `PIPE-RESOURCE-15` start-work gate is resolved only for this
slice. This does not approve the full authenticated-reference flow or normal
app enablement. Keep the full flow Proposed and product acceptance Planned.
Native privacy review, reviewed Send, normal app enablement, and packaging and
release gates remain open.
The first native fixture initialization attempt failed. It produced no PNG
and did not prove cleanup. A later one-invocation callback fixture at
`test\artifacts\native-callback-fixture-20261105T221058408-d440082d\manifest.json`
(SHA-256 `397EF98250D06E5636D5EF23060A635EAEFFCB42FFAA225F6B1F95129482C0B8`)
exited 1 during `capture` with `capture-viewport-mismatch`. It reported expected
and controller bounds of 1281 × 1173, but PNG dimensions of 1283 × 1175.
`scaleFactor` and `rasterizationScale` were 2.25; `captureDpi` was 216; both
native getter HRESULTs were `0x00000000` (`S_OK`). The public close result was
`closed`, and fresh-profile cleanup was confirmed under the accepted close
contract. That callback run accepted no PNG. It did not establish the numeric cause of the size mismatch. A later bounded default-layout fixture passed; see the result below. Keep this failed callback run distinct from the earlier crash and initialization failure.
At that point, Integrations was
doing sanitized diagnostics, and no shared Native fixture lease was active.
The later default-layout fixture at
`test\artifacts\native-reference-default-capture-20261105T223725729-e89b9345\manifest.json`
(SHA-256 `ED299A4610F0BAC53FC81F1B4151E1353B3ED4FBFC1F19A671FA3BD04216C64E`)
exited 0. It captured a decoded, nonblank, local-only PNG at 1281 × 1173
(25,413 bytes; SHA-256
`cde453f155b5f9e119d6f66a89865984d335f5d8d9e98ea62a40614d661b36a7`).
The capture was unreviewed, `maySend` was false, and `modelConnections` was 0.
The host acknowledged close, and cleanup was confirmed. This result covers
only the bounded fixture. M1d and the product flow remain open; normal UX,
real-site behavior, privacy review, reviewed Send, and distribution gates are
not complete.
App-owned Edge remains a fallback proposal, not an automatic launch. Preserve
isolated profiles, local
PRT-session protection, no cookie export or injection, user sign-in, no
permission changes, and explicit disconnect/sign-out cleanup.

Before any model call, M1d captures the requested page, redacts it locally,
and shows the exact evidence for author review. The author then confirms
**Send with reviewed page**. Chat shows a request-scoped reading activity and
allows Cancel. The app caches reviewed evidence with a timestamp and offers
explicit Refresh. If a model suggests another URL reference, the
author must accept the suggestion and review the capture before a separate
follow-up Send. No model response can start a browser read or another request
by itself.

M1d depends on the C5 metadata and annotation contracts and the chat activity
and send boundary. It does not depend on M1c. It precedes M2 so the app can
reuse safe page-readiness and evidence-review rules, but it does not replace
the M2 Edge/Playwright decision in ADR 0005 or share session state without a
separate security review. Keep all M1d acceptance criteria **Planned** in the
[pipeline specification](demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed).

### M2 — Capture, Packs, and preview

M2 delivers a standalone Pack Builder and shared Pack library, the first generated Azure portal Pack, and the first playable demo preview. Build the capture agent and Pack Builder before creating the first Pack. Treat the following as ordered internal checkpoints, not separate releases:

1. Approve the Pack format specification and its compatibility contract with the Demo schema.
2. Build the standalone Pack Builder and shared library. Prompt-led creation from Pack-owned references is the primary workflow.
3. Build the capture agent and create the first Pack for selected screens in the real Azure portal. Require deterministic fidelity tests and author acceptance before the Pack version is available in the library.
4. Add the accepted Pack to a project as a reference and create the first playable demo preview.

Each Pack must have its own preview in Pack Builder. The author must be able to inspect component appearance and try its controls and interactions before accepting a component or Pack version. This Pack preview is separate from previewing a complete demo. Pack preview must not perform live service actions or mutate a source system.

Keep live capture read-only by default. Require approval for mutations and preserve source provenance and redaction rules. The Azure portal Pack is limited to the selected screens.

### Pack Exchange — follow-on milestone

After M2, add ZIP import and export, Git import, and publishing a Pack as a Git repository. Validate imported Packs against the approved Pack format and fidelity rules. Require approval before publishing a repository. If hosted delivery needs repository-backed Packs, complete Pack Exchange before that hosted milestone.

### M3 — Live Presenter

Add live, interactive playback of the approved demo flow, with safe navigation, recovery, and clear behavior when a target page differs from the Pack.

### M4 — Films

Let users create, review, and export a film from an approved demo flow.

### M5a — Hosted Site

Let users host and share a demo site with agreed sign-in and access controls. Define the site lifecycle and ownership before release. If the hosted build uses repository-backed Packs, it depends on Pack Exchange.

### M5b — Delivery

Support remaining delivery routes, such as downloadable artifacts and connected destinations. Require explicit connection setup and per-action approval where needed.

## Contracts and boundaries

- The Demo schema is the contract for a demo and its components. The Pack schema is the contract for reusable Pack content. The linked specifications define their compatibility.
- M1b adds a shared host for M1 editors, not a second project model or a separate agent write path. Chat, cards, and canvases follow the bounded contract in the [chat and agent UI specification](chat-and-agent-ui.md); the broader design in that specification and ADR 0008 remains Proposed.
- A Pack Builder is a standalone workspace. It does not require an open demo project.
- A Pack owns its references. The project References area remains separate, and editions link to project references. Adding a Pack to a project does not move or replace project references.
- Pack preview is for isolated review of Pack components. Demo preview is for the complete demo flow.
- Pack preview does not authorize actions on a live service. Capture and other actions that can change data use the approval rules in the [live capture browser specification](live-capture-browser.md).
- Detailed playback, film, delivery, connection, and quality rules remain in the [playback and stage mode](playback-and-stage-mode.md), [render and delivery](render-and-delivery.md), [setup and connections](setup-and-connections-wizard.md), and [quality gates](quality-gates.md) specifications.

## Failure and recovery

- If a Pack fails a deterministic test or author review, do not add that version to the shared library.
- If chat or a canvas fails, keep saved project source unchanged and the structured editors reachable. M1b must not report a rejected edit as saved or replay an approval when a project reopens.
- If an imported Pack fails format or fidelity validation, do not add it to the library.
- If a Pack or Demo does not meet its approved schema, report the validation failure and do not accept it as valid input to the next milestone.
- Do not perform live service actions from Pack preview.
- An approval for an external action applies only to the action and resource shown to the user. If either changes, request approval again.

## Acceptance and validation

### Final author acceptance checklist

The Lead records the tested source/package and evidence for each item before
asking @sabbour to accept the closeout. Every item below is **Planned**; a
check mark requires actual evidence, not this plan.

- [ ] Create, save, reopen, edit, review, and recover a project without data loss.
- [ ] See Projects → editions → edition-owned canvases; reach project details
  and References outside peer canvas tabs.
- [ ] Collapse/reopen all three panels and resize with pointer and keyboard
  without losing drafts, selection, scroll, or focus; pass narrow/zoom checks.
- [ ] Use actual Fluent controls throughout, working Settings/popups, the
  truthful Copilot mark, and the compact composer with supported model settings.
- [ ] Send once with Enter; add a newline with Ctrl+Enter; stop safely.
  Inspect exact context optionally, with no preview-confirm barrier.
- [ ] Review add/change/remove/move diffs at the actual editor fields and in
  Changes; Apply once, Discard safely, and Undo only at the valid version.
- [ ] Request one update across named editions, including inactive canvases;
  clarify ambiguity and review all affected editions before saving.
- [ ] Add Resources through paste/drop/files/URL without downloads or manual
  link classification; verify disclosed runtime content, editable generated
  metadata, default ON, durable per-project OFF, and honest unsupported cases.
- [ ] Use project settings/default edition and distinguish Remove from list
  from ownership-checked, confirmed Recycle Bin Delete.
- [ ] Use the approved physical layout and explicit legacy migration without
  loss; pass interrupted-save and migration failure/cancellation checks.
- [ ] Recheck the final Windows package and disclose any unrun live, isolation,
  or native-shell checks. Obtain separate authorization where required.
- [ ] Explicitly accept or reject the stated follow-on boundary for voice,
  session-owned canvases/activity, skills, and marketplace, and authorize
  moving to M2. A disabled control does not count as a delivered capability.

| Criterion | How to verify | State or evidence |
| --- | --- | --- |
| The Demo schema represents a demo and its components, fields, and relationships. | Validate representative Demo examples against the approved schema. | Planned |
| The Pack schema defines reusable components and how Demos refer to compatible Pack versions. | Validate Pack and Demo examples, including incompatible versions and missing components. | Planned |
| M1 supports project references linked to editions without adding story or actions. | Create and edit project references; confirm story and actions stay unchanged. | Partial; the Electron smoke adds a screenshot, links it to two editions, and confirms that linking does not change the saved story. Editing a reference after a story exists remains unverified. See the [M1 acceptance evidence](demo-authoring-pipeline.md#acceptance-and-validation). |
| M1 supports authoring and review without playback. | Create a project and edition, then inspect the planned story and actions. | Verified by `npm run smoke:electron`: the Electron UI creates a project and editions, saves and reopens ordered cues and actions, marks a saved plan reviewed, then edits narration and reopens it in Draft state. See the [M1 acceptance evidence](demo-authoring-pipeline.md#acceptance-and-validation). |
| M1b hosts the M1 editors as persistent canvases reachable from chat and navigation. | Open the same edition and cue from navigation and a chat deep link; confirm the same saved content and selection. Repeat with keyboard-only navigation and chat disconnected. | Planned |
| M1b uses one typed edit path for direct and agent changes, with diffs and undo. | Edit a cue directly, confirm the agent sees it on its next turn, then apply and undo an agent change set. Confirm the original story hash is restored; reject invalid and stale edits without changing saved source. | Planned |
| M1b cards remain transient controls, not separate editors or approval authority. | Test a suggestion, choice, and canvas deep link. Stub SDK send and local apply; verify that rejection, inactive requests, or changed approval details prevents execution. Reopening chat must not replay an action, and no card may bind an external operation. | Planned |
| M1b restores saved context and recovers without losing committed edits. | Save edits and reopen the project; verify conversation history, project/edition context, open canvas identities, and selection. Inject agent, canvas-load, and save failures; verify no partial source changes, no false save confirmation, and access to the structured editor. | Planned |
| M1b adds no playback or later-capability actions. | Inspect the enabled canvas catalog and action allowlist; verify that capture, Pack building, playback, film, and publish actions are unavailable. | Planned |
| The proposed three-panel workspace collapses, reopens, and resizes without losing work. | Test Projects, canvas workspace, and Chat with pointer and keyboard splitters; verify minimum sizes, recovery controls, responsive widths, focus, and preserved unsaved state. | Planned |
| The proposed Changes canvas reviews only real project/edition changes. | Compare added, changed, removed, and moved data; verify counts, navigation to the editor, and existing guarded Apply/Discard/Undo. Assert no Git stage/commit/revert controls. | Planned |
| Proposed canvas instances exchange validated data with the owning session. | Use a fake SDK to test registered types and actions, identity separation, user/agent round trips, stale conflict handling, reconnect, restore, and no LLM turn on local edits. | Planned |
| Proposed activity surfaces show only real run events. | Feed known and incomplete fixtures; verify one identity across Chat, Activity, and Projects, collapsed details, visible error/input state, and Unknown for missing events. | Planned |
| The four proposed first-party skills are available by default and activate only when relevant. | Verify source/version/license, owning-session activation, visible outcomes, failure reporting, and preservation of facts, warnings, safety qualifiers, and technical identifiers. | Planned |
| The proposed skills marketplace requires explicit approval and grants no permissions. | Use an isolated catalog fixture to test browse, details, approval, install, enable/disable, update, remove, and failures. Verify untrusted skill content cannot execute or authorize tools. | Planned |
| The bounded physical folder layout preserves legacy projects. | Create and reopen projects with edition subfolders; inject save interruption and migration cancellation/failure; compare source files and verify no partial write or automatic conversion. | Verified for C6 automated scope: physical-layout tests passed 26/26, including recovery and third-hash refusal. The focused Electron smoke confirmed migration Cancel preserves source bytes, Confirm preserves stories and saved OFF policy, and open/save does not migrate. Final package and native-shell checks remain open in C7. |
| Pack Builder works without an open demo project and uses prompts and Pack-owned references as its primary creation path. | Create a Pack from the app without creating or opening a demo project. | Planned |
| Authors can preview Pack appearance and exercise component controls and interactions in isolation. | Preview a Pack component and verify that no live service action or mutation occurs. | Planned |
| The first Azure portal Pack passes deterministic tests and author acceptance before it is added to the library. | Run the Pack's fidelity tests and confirm that failed or unaccepted versions are not available for projects. | Planned |
| A project can use an accepted Pack and create a playable demo preview. | Add a Pack to a project and run the first complete preview. | Planned |
| ZIP/Git import and export and repository publishing follow the approved Pack format. | Test valid and invalid archives and Git sources; confirm invalid imports are rejected and publishing needs approval. | Planned |
| Later milestones keep their defined boundaries and dependencies. | Verify each milestone against its linked specifications before release. | Planned |

## Rollout and compatibility

Deliver M1, then M1b, then M2; preserve all M2 and later milestone identifiers.
Use C0–C8 above for the remaining authoring closeout, not the historical
implementation sequence as a second plan. The bounded M1b baseline is
approved and implemented; its historical native-card and preview-confirm
contracts do not prove the requested revision. Approve each scoped amendment
before its dependent implementation. Keep F1–F3 and blocked speech separate,
and obtain the author's explicit boundary decision at C8.

Approve the Pack format and the Demo-to-Pack compatibility contract before M2 implementation depends on them. Keep M2's internal checkpoints in order and release M2 only after the first playable demo preview.

Deliver Pack Exchange after M2. It may proceed separately from live presentation and film work. If hosted delivery needs repository-backed Packs, complete Pack Exchange before M5a. Do not add a schedule or date estimate until dependencies and acceptance criteria are agreed.

## Open questions and decisions

- Which Azure portal screens are in the first Pack?
- What exact component and version compatibility rules will the Demo and Pack schemas use?
- What schema and format versioning rules will the Pack specification require?
- What detailed fidelity and interaction checks will determine Pack acceptance?
- Does hosted delivery require repository-backed Packs, or can it use another approved source?
- What connection and approval details are required for later delivery routes?

The linked specifications must resolve these questions before implementation depends on the affected behavior.