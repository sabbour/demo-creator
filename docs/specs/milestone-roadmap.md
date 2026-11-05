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
All new acceptance checks remain **Planned**. No dates or effort estimates
are assigned.

#### Scope and evidence at this planning checkpoint

| Area | Actual status and evidence gap |
| --- | --- |
| M1 project/edition/story persistence and generation | Implemented in this worktree. The [pipeline acceptance table](demo-authoring-pipeline.md#acceptance-and-validation) separates fixture, Electron, older-package, and live evidence. Remaining interruption, isolation, native-shell, and final-package checks are not complete. |
| M1b reviewed replacement, guarded Undo, and metadata | Implemented baseline with historical fixture and live evidence in the [chat acceptance table](chat-and-agent-ui.md#historical-implemented-m1b-baseline). The baseline addresses one selected edition, not multiple editions. |
| Recent-project catalog | Implemented and previously targeted-verified. The full `npm run smoke:electron` passed recent-list startup, explicit open, non-destructive removal, missing-target recovery, persistence, and write failures. Focused C4 lifecycle checks also passed; remaining catalog cases listed in the pipeline table still need evidence. |
| Fluent/composer/A2UI/editor revision | C0 and C2 implementation evidence is recorded below. The full Electron smoke passed Settings keyboard focus, context-menu resize, editor-diff, narrow-layout, theme-cycle, responsive-width, 200% zoom, and forced-colors checks. The C2 visual-only smoke passed its mixed Changes review, picker, token, keyboard, accessibility, and navigation checks. Coordinator bounded reviews passed; @sabbour's author acceptance at C8 remains open. |
| Cross-edition chat (C3) | Coordinator bounded review passed. The focused chat suite passed 40/40 tests, and the C3 Electron segment passed. The later full `npm run smoke:electron` run also passed. C3 acceptance remains open; this full-run evidence does not close its remaining acceptance criteria. |
| Project lifecycle and settings (C4) | C4's planned store, IPC, renderer, and Electron acceptance checks now pass. The focused lifecycle smoke covers Settings and project actions. The full Electron runner also passed the complete recent-list recovery path. The Windows directory package was created; packaged reopen/save remains a C7 check. |
| Resources intake and model supply (C5) | Core and probe gaps remain. Selected-model DOCX and video transport/support are not verified; C5 is not complete. |
| Physical folders (C6) and closeout (C7–C8) | C6 implementation and acceptance checks remain pending. C7 final-build checks and C8 author acceptance remain pending. |
| Dynamic session-owned canvases, full agent tracking, four skills, marketplace | Specification-only follow-on proposals. The current tool-free isolated chat adapter is not an SDK-owned canvas/session bridge. |

This checkpoint preserves partial implementation, not milestone completion.
Evidence must identify the exact tested source or package; an older successful
smoke does not verify the current renderer. There is no Git remote in this
worktree, so issue-artifact publication is blocked. The plan is preserved here,
not in a second document.

#### Ordered work packages

Each package has one accountable owner. Dependencies below are prerequisites,
not an instruction to start all work now. C0 and C2 passed coordinator bounded
implementation review. @sabbour's author acceptance at C8 remains open. Any
new assignment requires a separate kickoff.

| Order / package | Accountable owner | Prerequisites | Change surfaces and required result | Pass/fail gate; current state |
| --- | --- | --- | --- | --- |
| C0 — Repair the current candidate | Experience | None | Complete the remaining C0 regression coverage in `src\renderer\index.ts`, `fluent.ts`, and `styles.css`, with coverage in `src\main\electron-smoke.ts` and the existing smoke runner. Retain the editor-diff and narrow-layout regression checks, real Fluent components, and existing save semantics. | Pass Settings keyboard focus, the context-menu resize check, editor-diff and narrow-layout assertions, and the full smoke through `scripts\electron-smoke.mjs` without removing checks. Targeted results alone fail this gate. **`npm run smoke:electron` passed through the full runner in `test\artifacts\smoke-11696-1793864096302` after aligning the Default-edition assertion and focusing the window before the theme cycle. Settings focus, context-menu resize, editor-diff, narrow-layout, theme-cycle, responsive-width, 200% zoom, and forced-colors checks passed. Coordinator bounded implementation review passed; @sabbour's author acceptance at C8 remains open.** |
| C1 — Resolve bounded contracts | Lead | None; do not interrupt C0 | Review and accept only the detailed D1 request/result/batch contract in ADR 0008 and D6 schema/recovery/migration contract in ADR 0009 for their bounded implementation scopes. Record the author's D2 dedicated-folder, D3 selected-model video, and D4 `.docx`-only choices in the existing specifications and ADR 0011. | D1/D6 detailed contracts are accepted for their stated scopes; the wider ADR/design proposals remain Proposed, and C3/C6 implementation acceptance remains Planned. D2–D4 evidence is open. Resource implementation and route verification remain open. **Complete for bounded D1/D6 review; product choices recorded; evidence and implementation checks remain open.** |
| C2 — Complete the authoring shell | Experience | C0; C1 hierarchy contract | Complete CHAT-40–49 in `src\renderer\index.ts`, `fluent.ts`, `icons.ts`, `styles.css`, and existing main/preload request/A2UI boundaries. Use actual Fluent UI 2 components/tokens/icons throughout; A2UI **1.0**, not 0.8. Deliver one-step Send, exact keyboard behavior, compact composer, searchable live model settings, and truthful modes. Deliver Projects → editions → edition-owned Editor/Changes tabs, three collapsible/reopenable panels, and pointer/keyboard splitters. References and project details are project navigation, not peer canvas tabs. | Execute the chat revision acceptance cases: add/change/remove/move diffs at real fields, complete before/after, counts/tree/filter, proposed/applied labels, Apply/Discard/guarded Undo, state-preserving tab/panel changes, popup focus, Settings/frame/status behavior, themes, forced colors, 640/720/800/1280 widths and 200% zoom. Include the CHAT-54 rounded floating picker, readable/removable tokens, caret insertion, keyboard operation, and accessible selection state. Fail for lookalike controls, hidden changes, lost work, overflow, or fake Activity/Preview/Renders. **`npm run smoke:electron -- --c2-visual-only` passed the remaining mixed add/change/remove/move proposal, before/after, count/group/filter, Discard/Apply/Undo, tab/panel state, and CHAT-54 picker/token/caret/keyboard/accessibility checks. The keyboard-active option is visible in `test\artifacts\smoke-83208-1793863863422\c2-mention-picker-1280.png`; the mixed review is in `test\artifacts\smoke-83208-1793863863422\c2-changes-mixed-review-1280.png`. It also passed the long-name navigation and narrow composer checks. The full runner passed the theme cycle, 640/720/800/1280 widths, 200% zoom, and forced colors in `test\artifacts\smoke-11696-1793864096302`. Coordinator bounded implementation review passed; C2 remains Planned pending @sabbour's author acceptance at C8.** |
| C3 — Route one chat update across editions | Pipeline | C1 accepted D1 detailed contract; C2 host/review contracts | Extend `src\shared\chat.ts`, `ipc.ts`, `src\main\chat-service.ts`, `copilot.ts`, and preload/renderer integration for the [cross-edition contract](chat-and-agent-ui.md#cross-edition-chat-and-canvas-scope-proposed). Resolve stable targets, disclose affected scope, route results to each edition's canvas even when inactive, and validate one project-revision-bound batch. Keep single-edition requests unchanged. | Fake SDK plus Electron: update A and B while C is active; assert the exact `{message, editions}` request, optional selected-reference representation, and strict `{editions}` response. Reject incomplete/invalid result as a whole. Confirm one save changes only approved targets; one Undo restores all. Test mention insertion/removal, ID binding, rename/delete/stale IDs, literal and pasted `@`, exact disclosure, ambiguity, dirty buffers, stale revision, failed save/Undo, duplicate Apply, and C unchanged. Any partial save, guessed target, implicit context expansion, or auto-Apply fails. **The earlier A/B Electron run is in `test\artifacts\smoke-89340-1793867129356` and predates this correction. `npx tsx --test test/chat.test.ts test/chat-ipc.test.ts test/copilot.test.ts` passed 40/40, including one-target Reference payload/result, IPC forwarding, one-item rejection, and one-save Apply/Undo. The C3 segment of `npm run smoke:electron` passed through the fake SDK and Electron flow: one target plus selected Reference, legacy no-Reference shape, A/B batch review, unchanged non-targets, guarded Apply/Undo, C isolation, and inert reopened history. Evidence: `test\artifacts\smoke-51648-1793868995658`. The later full `npm run smoke:electron` run passed, including the C3 flow and C4 recent-list recovery. Coordinator bounded review passed; C3 acceptance remains open.** |
| C4 — Add project lifecycle and settings | Pipeline | C1 D2 ownership/settings contract; C2 navigation host | Extend `src\shared\model.ts`, `validation.ts`, main-owned settings/catalog/store services, IPC/preload, and renderer bindings for PIPE-PROJECT-UI-1–4 and DELETE-1–3. Create Default edition/`defaultEditionId`, preserve legacy selection, rename through normal Save, and store per-project enrichment policy separately. Keep Remove from list distinct from confirmed Recycle Bin Delete. Only dedicated app-owned folders are eligible for folder Delete; explicit copy migration is required for shared/legacy projects. | Store/IPC fixtures plus Electron: inactive settings reads no project, missing valid policy defaults ON, saved OFF survives restart, failed OFF write suspends sends, rename does not reorder/re-add catalog entries, default changes/deletion are valid, Cancel preserves edits, and folder Delete refuses unowned or changed targets. Test migration and trash failures; no permanent fallback or false rollback. **Complete for the stated C4 acceptance checks: `npx tsx --test test\project-lifecycle-store.test.ts test\project-lifecycle-ipc.test.ts test\project-settings-store.test.ts test\project-store.test.ts` passed 41/41; `npm test` passed 122/122; `npm run typecheck` passed. `npm run smoke:electron -- --c4-lifecycle-only` verified Settings search and saved OFF, list-only removal, copy migration without source changes, dirty Save/Discard/Cancel, default changes and replacement on deletion, rename without catalog reordering, Recycle Bin failure recovery, and owned-project Delete. Store and IPC tests cover inactive settings reads, restart persistence, failed OFF writes, stale or unowned targets, migration cancellation, and trash failure. The full `npm run smoke:electron` passed, including recent-list startup, explicit open, non-destructive removal, missing-target recovery, persistence, and write failures. `npm run package:win -- --config.directories.output=test\artifacts\package-check-C4-20261105` passed and produced `win-unpacked\Demo Creator.exe`; the output override kept the five release directories untouched. This verifies package creation, not packaged reopen/save, which remains a C7 check.** |
| C5 — Add bounded Resources intake and model supply | Integrations | C1 D3–D4; C4 durable policy; C2 one-step Send | Extend `src\main\safe-media.ts`, project import/clipboard services, `copilot.ts` model capabilities/attachments, IPC/preload, and References UI under PIPE-RESOURCE-1–11 and ADR 0011. Reuse `DemoProject.references`; add native selected-model interpretation of original `.docx` files, paste/drop/files, URL-only links without classification, editable titles/descriptions default ON with per-project OFF, and explicit resource-aware story context. Reject `.doc`; no local DOCX parsing/extraction/conversion or parser dependencies. Supply `.docx` and video content only through verified SDK and selected-model representations. | Use synthetic files/fake transport first: exact original `.docx` attachment bytes/MIME/count/digest matching retained copies and disclosure, exact text/URL disclosure, no local DOCX parsing/conversion or parser dependencies, no URL fetch, supported and unsupported formats, paste precedence, batch partial intake, retained copies, unsafe SVG, attachment failure, clear `.doc` error, stale/cancelled enrichment, OFF, metadata-only labelling, model failure, and no story mutation from intake/enrichment. Video must use exact original bytes through a verified SDK/model contract; unsupported or unverified `.docx`/video input blocks relevant Send without model switching or still-frame substitution. Synthetic transport tests prove submission only; SDK/model support and comprehension need separate evidence. No live sends are authorized. **Planned; core and probe gaps remain, and native DOCX and selected-model video transport/support verification are open.** |
| C6 — Add physical project/edition folders safely | Pipeline | C1 accepted D6 detailed contract; C3 batch-save and C4 schema contracts | Amend `src\main\project-store.ts` and shared validation/version contracts under ADR 0009: manifest plus edition files, one save authority, staged validation, interruption recovery, and explicit non-destructive migration. Use the same visible tree for old and new storage. | Inject failure before/during each multi-file commit and restart recovery; verify a complete recoverable revision, never an acknowledged partial project. Open/save old nested YAML without conversion; cancel/fail migration and compare all source bytes. Unsupported older versions refuse writes. **Planned; implementation and acceptance checks remain open.** |
| C7 — Verify the closeout build | Quality | C0, C2–C6 gates complete; C1 blockers resolved for enabled scope | Update the existing tests and `scripts\electron-smoke.mjs`; collect evidence against the final source and Windows package. Reconcile every open M1/M1b acceptance row instead of copying historical success. | Run targeted tests per package, then `npm test`, `npm run typecheck`, `npm run smoke:electron`, and `npm run package:win` once against the integrated candidate. Check packaged reopen/save and native drag/Snap/double-click/Alt+F4. Label stub, package, live, and manual results separately. Unrun live/isolation checks remain open, not passed. **Planned.** |
| C8 — Obtain author acceptance and hand off to M2 | Lead | C7 evidence; checklist below | Present the exact tested candidate, unresolved checks, and any proposed scope exception to @sabbour. Update criterion states only from evidence and record the explicit closeout decision. | All current-scope checks pass, or the author explicitly accepts a named scope exception. No implicit deferral, inherited approval, or release claim. **Planned.** |

Tests for a package are part of that package, not work postponed until C7.
C7 checks their integration and the final package. A decision may unblock
one route without unblocking another: for example, safe text intake does not
establish Word or video comprehension.

#### Decisions that block specific steps

| Decision | Accountable owner | Required resolution and blocked step |
| --- | --- | --- |
| D1 — Cross-edition request and Apply boundary | Lead | The detailed payload/result, whole-batch Apply/Undo, mention binding, and dirty/stale contract is accepted for the bounded C1 scope. The wider ADR 0008 and chat revision remain Proposed; C3 implementation acceptance remains Planned. |
| D2 — Project deletion ownership | Lead | Author choice recorded: recycle only dedicated app-owned project folders. Review and implement exclusive folder creation, durable ownership proof, identity rechecks, explicit copy migration for shared/legacy projects, and partial-trash recovery. Until then, folder Delete remains disabled for unproved targets; a `demo.yaml` file alone proves no ownership. |
| D3 — Video meaning | Lead / Integrations | Author choice recorded: let the selected underlying model interpret video only through a verified SDK/model representation. Verify original MP4/WebM transport and selected-model support; do not use still-frame substitution, auto-switch models, fetch URLs, or claim comprehension from transport alone. Unsupported input blocks the content-aware request. |
| D4 — Document formats | Lead / Integrations | Author choice recorded: support `.docx` only, let the selected model interpret the original file natively, and show a clear error for `.doc`. No local DOCX parsing, text extraction/conversion, parser dependencies, other Word format, Office automation, model switching, or URL fetch. Integrations is independently verifying SDK 1.0.28 native attachment and selected-model support; unsupported or unverified representation blocks relevant Send while retaining imports. Require synthetic exact-original-attachment/disclosure tests and separate SDK/model support and comprehension evidence. Author choice does not prove capability; verification remains Planned and no live sends are authorized. |
| D6 — Multi-file recovery and migration | Lead | The detailed version-2 schemas, journaled save, guarded restart recovery, explicit migration, and old-reader contract is accepted for the bounded C1 scope. The wider physical-layout architecture remains Proposed; C6 implementation acceptance remains Planned. |

#### Explicit follow-on boundary

The earlier M1b revision grouped CHAT-50–52 with the UI work. Keep those
requirements recorded as **M1b follow-on proposals** rather than silently
moving them to M2 or claiming they are delivered. The bounded current
closeout above does not implement that future platform. C8 must make this
boundary visible to the author; a request to include it in the closeout
requires an explicit scope revision, not fabricated completion.

| Follow-on order | Accountable owner | Dependency and acceptance boundary |
| --- | --- | --- |
| F1 — Real session-owned canvases and activity | Integrations | First resolve ADR 0008's isolated-request versus owner-session boundary without implicit history. Then implement the registered SDK bridge and real event/identity tracking. Test type/provider/instance/owner/domain separation, typed bidirectional actions, reconnect/restore, conflicts, no LLM turn on local edits, and no fabricated graph/progress. Activity appears only with real delivered event data. |
| F2 — Four bundled, default-enabled skills | Integrations | Depends on F1 and Lead-verified source/version/distribution rights for `impeccable`, `simple-technical-english`, the new Microsoft Writing Style Guide skill, and the exact still-unselected `humanize`. Build the Microsoft skill from authoritative guidance. Test relevant activation, provenance/outcomes, and preservation of facts and safety qualifiers. Default-enabled does not mean always invoked. |
| F3 — Skills marketplace | Integrations | Depends on F2 and Lead's provider/catalog/trust/account decision. Test browse/search/details, explicit install approval, enable/disable, update/remove, and untrusted-content isolation with a fixture catalog before any real integration. Installation does not execute content or grant permissions. No GitHub marketplace compatibility is assumed. |
| F4 — [Chief Director across active projects](chat-and-agent-ui.md#chief-director-across-active-projects-proposed-next-authoring-milestone) (next authoring milestone proposal) | Lead | Separate from M1/M1b closeout. Depends on F1's verified project-owned session/event identities and a scoped project/agent routing contract. Define the active-project source, agent capability and availability, status freshness, and dispatch/recovery rules before implementation. Propose an app-level view of verified work across active Demo Creator projects, with user-initiated follow-up and routing to an eligible existing agent. Acceptance must prove correct project/edition routing and isolation with multiple active projects; no prompt, file, reference, edition, or session-history leakage across projects; no dispatch when the agent or scope is unknown; and honest Unknown/Offline/incomplete status when events or the active-project inventory are missing or stale. Preserve existing Send, Apply, capture, publish, and other approval boundaries. No autonomous schedule, delivery dates, new permissions, or new agent type. **Proposed; acceptance Planned.** |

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
| The proposed physical folder layout preserves legacy projects. | After ADR 0009 approval, create and reopen projects with edition subfolders; inject save interruption and migration cancellation/failure; compare source files and verify no partial write or automatic conversion. | Planned |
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
