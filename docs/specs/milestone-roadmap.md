# Specification: Demo Creator milestone roadmap

**Status:** Approved.

This roadmap is for the Demo Creator team. It defines the proposed order and outcomes for the minimum lovable product. Keep a criterion Planned until the full criterion has been verified. Record partial evidence without claiming that the criterion is complete.

The approved sequence includes M1b for chat and canvas authoring. The bounded M1b contract in the [chat and agent UI specification](chat-and-agent-ui.md) is approved for implementation, with scoped decisions accepted in [ADR 0008](../architecture/decisions/0008-chat-with-a2ui-surfaces-and-canvases.md). The broader design remains Proposed. On 2026-11-16, Ahmed Sabbour accepted C8 with named known gaps and explicitly authorized M2. The remaining M1/M1b checks stay open for later retest. See [the C8 decision](#c8-acceptance-actions). The original implementation has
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

### Milestone status and specification index

Use this index to find all milestone work, not only blocked authoring tasks.
C0-C8 identify authoring work packages, not product milestones. The author
deferred C7 to M4/M5 delivery on 2026-11-13; the remaining in-scope packages
stay in M1/M1b closeout.
F1-F3 are M1b follow-on proposals; F4 is a separate next-authoring-milestone
proposal without a numbered milestone. Do not rename those packages as
milestones or silently move them to M2.

The status below summarizes the detailed plan in this document. Keep
verification evidence in the existing package and acceptance rows, not in an
inbox copy. An inbox item must name its milestone or explicit unassigned
boundary, link its specification and roadmap section, and state its next
action and any actual prerequisite. **Planned** future work is not automatically
**Blocked**. For blocked work, distinguish an unfinished dependency, a failed
check, a product decision, and permission for a specific action. A request
waiting for author acceptance needs completed prerequisite checks or the
author's explicit acceptance of named remaining gaps.

| Milestone or work boundary | Capability and canonical specifications | Current status and remaining work |
| --- | --- | --- |
| [M1](#m1--authoring-workspace) | Authoring workspace; [Demo pipeline](demo-authoring-pipeline.md) | Implemented baseline; the author accepted C8 with known gaps on 2026-11-16. Resources, save/recovery/Undo, and remaining integrated authoring checks stay open for later retest. Final package verification remains deferred to M4/M5 delivery. |
| [M1b](#m1b--chat-and-canvas-authoring), C0-C8 | Chat, local editor canvases, Changes, cross-edition editing, project lifecycle, and physical folders; [Chat and agent UI](chat-and-agent-ui.md), [Demo pipeline](demo-authoring-pipeline.md) | Baseline implemented. Ahmed Sabbour accepted C8 with named known gaps and explicitly authorized M2 on 2026-11-16; see [the C8 decision](#c8-acceptance-actions). Voice, save/recovery/Undo, integrated authoring, non-video resource/model checks, and user retest of the Resources fixes stay open. SDK-owned canvas integration remains in F1. C7 final package verification remains deferred. |
| M1/M1b, C5 | Resources intake and critique; [resource requirements](demo-authoring-pipeline.md), [quality gates](quality-gates.md) | The selected-Sonnet image-compatibility source implementation is Done. Parent directly reviewed all gates and preservation; 4 injected CopilotService fixtures and 13 pure renderer fixtures passed independently (17 total). Earlier owner copilot/resource runs loaded Resvg and do not count as non-native evidence. Actual selected-model, resource, and native acceptance remain open. The Resources Impeccable critique is current closeout work. The author deferred video intake, quality/rights, and end-to-end story use to M2.4b/M4.1; local extraction does not complete that work. |
| M1/M1b, save and Undo gates | Autosave, reopen, recovery, and guarded Undo; [save contract](demo-authoring-pipeline.md), [chat persistence](chat-and-agent-ui.md#local-persistence-and-save-ordering) | Focused checks passed 102/102. The isolated build passed the native close-dialog, save-during-close, crash-recovery, and guarded-Undo checks. The physical Alt+F4 keypress during Saving remains open; see [current evidence and remaining manual step](#save-and-undo-gate-evidence-for-2026-11-13). This is separate from M1c version checkpoints. |
| M1b, CHAT-45 | Local voice input; [voice contract](chat-and-agent-ui.md#local-voice-dictation), [ADR 0012](../architecture/decisions/0012-local-composer-dictation.md) | Source implementation now includes a consent-bound Settings installer, pinned download and file verification, safe archive extraction, cancellation, and supervised transcription. `npm run typecheck`, 41 focused voice tests, `npm run test:voice-supervisor`, and harmless-child checks for the 2 GiB Job Object limit and process-tree cleanup pass. Production download and execution remain disabled because all four runtime approval flags are false. The first-microphone flow now opens Voice Settings and refreshes the current status. Redirect hosts beyond the pinned source origins need an author-approved allowlist. Isolated installation, recorded-audio transcription, packaged offline run, and device checks remain open. Acceptance remains Planned. |
| [M1b follow-on F1](#explicit-follow-on-boundary), CHAT-50 | Real session-owned canvases and Activity; [owning-session contract](chat-and-agent-ui.md#canvas-and-owning-session-integration-proposed) | Source candidate, not native-accepted integration. Acknowledgement handling, owner/tool boundaries, real event wiring, round trips, and recovery verification remain open. Keep local editors usable without this integration. |
| M1b follow-on F2, CHAT-51 | Four built-in skills; [source and distribution record](chat-and-agent-ui.md#f2-source-and-distribution-record) | Proposed; acceptance Planned. Depends on F1 and remaining source/distribution-rights checks, then runtime implementation and verification. |
| M1b follow-on F3, CHAT-52 | Skills marketplace; [catalog and trust proposal](chat-and-agent-ui.md#f3-source-options-and-fixture-catalog--proposed) | Proposed; acceptance Planned. Depends on F2 and a provider/catalog/trust/account decision. No marketplace source is selected. |
| F4, next authoring milestone proposal; no numbered milestone assigned | Chief Director across projects; [routing and inventory contract](chat-and-agent-ui.md#chief-director-across-active-projects-proposed-next-authoring-milestone) | Proposed; acceptance Planned. Depends on verified F1 identities and a real active-project inventory/routing producer. A producer-contract handoff is not an implemented dashboard. |
| [M1c](#m1c--project-version-history-and-github-publishing-proposed) | Local version checkpoints, history compare/restore, then GitHub publishing; [version history](project-version-history-and-github-publishing.md) | Proposed; acceptance Planned. Bounded initialization policy accepted, not full implementation. Autosave and C6 acceptance remain prerequisites; GitHub transfer is a separate stage with separate permissions. |
| [M1d](#m1d--authenticated-reference-reading-proposed) | Authenticated reference browser; [live capture browser](live-capture-browser.md), [ADR 0014](../architecture/decisions/0014-authenticated-reference-capture.md) | Native evidence recorded for the synthetic-fixture handoff. This is not M1d acceptance. On 2026-11-11 at 10:14 Pacific, a user-approved native self-test passed Open, Takeover, and Return to `agent` at epoch 2. Return produced one fresh 1235×480 local viewport PNG, which was held in memory and then discarded. Local capture and closure also passed. The run recorded 0 external requests, 0 model calls, and 0 SDK calls. All 12 owned PIDs exited, and the 24 input hashes were unchanged. This run supersedes the 2026-11-06 Return failure at epoch 2; that failure record stays below. Physical input proof is still false. Full reference-reading/Send acceptance and explicit M1d acceptance remain open. Normal-app, real-web, and model access remain disabled. |
| [M2.1](#m21--approve-production-contracts) | Pack/Demo schemas, compatibility, recipe/lock, runtime controls, and Preview feedback; [Pack format](product-pack-format.md), [Demo pipeline](demo-authoring-pipeline.md), [runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed) | Partially approved; acceptance Planned. Ahmed Sabbour approved standalone local v1 on 2026-11-16 and the local icon-only v2 design on 2026-11-19; see the contract table. The remaining Pack format scope and four downstream contracts remain Proposed. Approve each contract before dependent work starts. M2.2 does not wait for all five. M2.1 remains incomplete until all five are approved. |
| [M2.2](#m22--build-the-standalone-pack-creator-and-local-library) | Standalone Pack Creator / Pack Builder, Pack-owned references, isolated component preview, and local immutable library; [Product Packs](product-packs.md#pack-builder), [library format](product-pack-format.md#local-library-and-later-pack-exchange) | Planned; no implementation acceptance recorded. User priority is Pack Creator, focused on creating the Azure portal Pack for testing. Requested direction: LLM-powered adaptive navigation through the existing app browser, with reusable structured output in the canonical Pack schema. Ahmed Sabbour accepted C8 with known gaps and explicitly authorized M2 on 2026-11-16. Each part depends on the M2.1 contract that it uses; approve that contract before the part is implemented. Pack creation must work without an open Demo project; component preview and exact-version acceptance are part of this checkpoint. |
| [M2.3](#m23--capture-the-first-selected-azure-portal-pack) | First selected Azure portal Pack and read-only capture; [Pack capture/fidelity](product-packs.md#reference-captures-and-fidelity-tests), [browser safety](live-capture-browser.md) | Planned; no accepted first Pack recorded. Depends on M2.2 and on the M2.1 contracts that capture uses; selected screens, provenance, rights, fidelity, and author acceptance remain required. M1d browser work does not complete this Pack. |
| [M2.4a](#m24a--save-a-reference-grounded-recipe-and-compile-the-demo) | Saved production recipe/lock and compiled Demo; [production pipeline](demo-authoring-pipeline.md#repeatable-demo-production-proposed) | Planned. Depends on M2.1-M2.3 and an accepted exact Pack version. Implement provenance, typed stage outputs, invalidation, reset, and seek. |
| [M2.4b](#m24b--produce-a-review-only-video-draft-and-timing-manifest) | Review-only video generation and timing manifest; deferred C5 video intake, quality/rights, and end-to-end story use; [video evidence](demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed), [render profiles](render-and-delivery.md#render-profiles-proposed), [production evidence](quality-gates.md#production-evidence-and-output-profiles-proposed) | Planned. Depends on M2.4a and a verified FFmpeg/FFprobe pair. Complete the deferred video checks before using video evidence in production. Final video generation and output acceptance stay in M4.1/M4.2; a draft does not satisfy final film acceptance. |
| [M2.4c](#m24c--deliver-one-dual-mode-demo-preview-canvas) | One SDK Demo Preview canvas with interactive and video-draft modes; [Preview feedback](demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed) | Planned. Depends on M2.4a, M2.4b, the accepted F1 adapter, and approved Preview registration/schema. This is neither the local authoring editor nor Pack Builder's component preview. |
| [M2.4d](#m24d--verify-repeat-resume-invalidation-and-cross-mode-state) | Repeat/resume/invalidation and cross-mode verification; [pipeline gates](quality-gates.md#pipeline-gates), [runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed) | Planned. Depends on M2.4a-M2.4c. Verify actual transition logs and state, not only planned actions. |
| [Pack Exchange](#pack-exchange--follow-on-milestone) | ZIP import and export, approved publishing to GitHub, and import from an exact commit; [Pack Exchange contract](product-pack-format.md#pack-exchange-accepted) | Design accepted on 2026-11-27; acceptance Planned. Follows M2 and is required before M5a for repository-backed Packs. |
| [M3.1](#m31--deliver-safe-stage-playback-and-matching-help) | Live Presenter Stage and matching help; [playback and Stage](playback-and-stage-mode.md) | Planned. Depends on M2 and approved shared runtime controls. Verify real handlers, safe recovery, and presenter-key compatibility. |
| [SET-31-35](#set-3135--extend-verified-ffmpeg-setup-separate-queued-prerequisite), shared prerequisite | Automatic FFmpeg detection/recheck; [setup contract](setup-and-connections-wizard.md#local-ffmpeg-prerequisite-proposed) | Proposed; FF441 source implementation is Done after direct review and 35/35 focused tests (w25-ff-source). The native helper has not been compiled, loaded, or run; real relative-alias, root-pair, install-later, and native guard acceptance remain open. Preserve the accepted manual verified-pair route; automatic detection is optional for M2.4b and M4.1. Acceptance remains Planned; no install or download is implied. |
| [M4.1](#m41--render-native-final-profiles-and-sidecars) | Final films, captions, chapters, metadata, and decoded contact sheets; [films](render-and-delivery.md#films) | Planned. Depends on accepted M2 production, exact Pack/profile locks, and a verified FFmpeg/FFprobe pair. Review drafts do not complete this checkpoint. |
| [M4.2](#m42--accept-decoded-film-timing-and-fidelity) | Decoded film timing, fidelity, and profile acceptance; [quality gates](quality-gates.md#production-evidence-and-output-profiles-proposed) | Planned. Depends on M4.1; measured output and timing evidence are required before final acceptance. |
| [M5a.1](#m5a1--host-the-published-runtime-and-control-sdk) | Hosted site, access lifecycle, and published runtime SDK; [hosted site](render-and-delivery.md#hosted-site), [runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed) | Planned. Depends on M2/M3, M4.2 when films are included, and Pack Exchange only when repository-backed Packs are used. The runtime SDK is separate from authoring Canvas integration. |
| [M5b.1](#m5b1--deliver-verified-immutable-outputs) | Immutable local outputs, deferred C7 final package verification, and verified OneDrive/SharePoint copies; [delivery](render-and-delivery.md#delivery-to-onedrive-or-sharepoint) | Planned. C7 remains incomplete and is scheduled with M4/M5 delivery, before final delivery acceptance. Depends on applicable artifact acceptance, a verified destination connection, and approval for each destination action. |
| Shared requirements; no separate milestone assigned | Model/decision roles, confidence routing, preference rules, and citations; [AI decision layer](ai-decision-layer.md) | Proposed; the specification records no implementation. Milestone allocation for these requirements is not defined here. Keep this planning gap visible; do not silently add an AI runtime to M1b or mark the specification covered by basic chat. |
| Shared requirements across affected milestones | Setup/connections and deterministic acceptance; [setup wizard](setup-and-connections-wizard.md), [quality gates](quality-gates.md) | Track each connection and gate with the capability that uses it. Basic Copilot readiness does not establish Foundry, Azure, Microsoft 365, or publishing readiness. Dependency warnings are maintenance work, not a product milestone. |

### Content-model specifications

The [demo authoring pipeline specification](demo-authoring-pipeline.md#data-model) defines the proposed Demo model and schema. It represents the Demo, its components, fields, and relationships, including the project and edition boundary, references, story, actions, and authoring and playback components. It defines how a Demo refers to reusable Pack components. Keep the new production capabilities Proposed and acceptance Planned until approved.

The template-based [Pack format specification](product-pack-format.md#package-and-manifest) defines the Pack manifest, required fields, stable identifiers and version rules, reusable components and assets, fixtures and stable targets, captures and provenance, tests and fidelity results, license and source references, validation and compatibility rules, and ZIP/Git import and export rules. It links to the [product Packs specification](product-packs.md). Approve the format and the Demo-to-Pack compatibility contract before implementation depends on them.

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

#### Author-directed scope and M2 entry gate — 2026-11-13

The author moved final package verification and video work out of M1/M1b
closeout. This scope decision changes the execution order, not acceptance:

- **Active closeout work:** voice input (CHAT-45), save/recovery/Undo checks, and an
  Impeccable critique of Resources. These stay in M1/M1b closeout.
  Voice still needs its own engine/setup and device checks; deferring final
  application-package verification does not complete voice acceptance.
- **Video later:** the video parts of C5, including intake, quality, rights,
  and end-to-end story use, move alongside
  [M2.4b](#m24b--produce-a-review-only-video-draft-and-timing-manifest).
  Video generation belongs in that review-draft checkpoint and
  [M4.1](#m41--render-native-final-profiles-and-sidecars), with final film
  acceptance in M4.2. These checks remain Planned.
- **Final package later:** C7 moves to M4/M5 delivery, tracked at
  [M5b.1](#m5b1--deliver-verified-immutable-outputs). Keep its existing row
  and historical evidence; do not mark it complete or create a duplicate.

**C8 accepted with known gaps — 2026-11-16.** Ahmed Sabbour accepted the
named remaining M1/M1b gaps and explicitly authorized M2. The
[C8 decision](#c8-acceptance-actions) lists the open checks and later retest.
C7 and video retain their deferred milestones. Other acceptance states,
F1–F4 boundaries, and separate action permissions are unchanged.

#### Scope and evidence at this planning checkpoint

| Area | Actual status and evidence gap |
| --- | --- |
| M1 project/edition/story persistence and generation | Implemented in this worktree. The [pipeline acceptance table](demo-authoring-pipeline.md#acceptance-and-validation) separates fixture, Electron, older-package, and live evidence. Remaining interruption, isolation, native-shell, and final-package checks are not complete. |
| M1b reviewed replacement, guarded Undo, and metadata | Implemented baseline with historical fixture and live evidence in the [chat acceptance table](chat-and-agent-ui.md#historical-implemented-m1b-baseline). The baseline addresses one selected edition, not multiple editions. |
| Recent-project catalog | Implemented and previously targeted-verified. The full `npm run smoke:electron` passed recent-list startup, explicit open, non-destructive removal, missing-target recovery, persistence, and write failures. Focused C4 lifecycle checks also passed; remaining catalog cases listed in the pipeline table still need evidence. |
| Fluent/composer/A2UI/editor revision | C0 and C2 implementation evidence is recorded below. The full Electron smoke passed Settings keyboard focus, context-menu resize, editor-diff, narrow-layout, theme-cycle, responsive-width, 200% zoom, and forced-colors checks. The C2 visual-only smoke passed its mixed Changes review, picker, token, keyboard, accessibility, and navigation checks. Parent-verified source and focused fixture results: the parent accepted the sidebar/cue/control and within-cue action-drag fix for the HTML DnD pointercancel bug: `dragstart` → `pointercancel` → `over`/`drop` succeeds; canceled `dragend`, duplicate drops, and cross-cue drops do not mutate source (7/7; `node --import tsx --test test\renderer-sidebar-cue.test.ts`, shell 2878). The parent accepted shared image-viewer/annotation/resource-preview source changes for compact markup, exact Save/Chat, and overflow; focused tests passed 19/19 (shell 2851). The parent accepted hiding the legacy-migration Settings row unless layout version 1, snapshot metadata, and the guard are present; tests passed 43/43 (shell 2830). The parent accepted Copy for review source: it freezes the active working edition, including unsaved edits, and copies inert escaped HTML/plain text through the trusted main clipboard, reports status, and does not mutate authoring data (14/14; shell 2892). These are source/fixture checks, not current-app visual, physical-drag, or native-clipboard acceptance. Root typecheck passed after the image typing fix, before later features. The first Account auto-check/quota candidate previously passed 57 focused fixtures and scoped typecheck. Account7df's corrected source, including the six corrections and pending-refresh fix, passed direct review and 44 focused fixtures; source implementation is Done. App, SDK, account, live-billing, and integrated acceptance remain open. The reviewed CHAT-55 Welcome design is specified and approved. Parent accepted the source after the Stop-race fix and independently passed 2 pure metadata fixtures plus 8 AST/VM IPC/renderer fixtures (10 safe total). Main sets the request to cancelled before abort and rejects late successful responses before creating hidden intents; explicit creation/recovery is unchanged. Source implementation is Done; native picker/UI acceptance remains open. Coordinator bounded reviews passed; @sabbour accepted C8 with known gaps on 2026-11-16. |
| Cross-edition chat (C3) | The response-contract selector passed 19/19 at the earlier source, where the batch result allowed only `{editions}`; that historical result and typecheck do not prove the amended contract. D1 now requires the strict `{message, editions}` batch result, with a Markdown `message` limited to 16,000 characters; the CHAT-54 acceptance row matches it. The exact history-free request and whole-batch validation and atomic Apply/Undo rules are unchanged. Parent review accepted the current smoke source and bounded fixture checks. The one integrated run stopped before the cross-edition batch assertions; current-run evidence and remaining gaps are recorded below. C3 acceptance remains Planned. The prior run at HEAD `ac2d182c75a814a95978918788ac3bab0ddd8673` ended with `[Error: UnknownVizError]`. On HEAD `97591022425b919df8f3dc98a6639880a2cef7c4`, all seven saved `dist` hashes matched, but the one References renderer run failed at `#nav-references` with `Obscured control`; failure-screenshot capture then failed with `[Error: UnknownVizError]`. On HEAD `ae4ae1bf35a1c7c485b16a6d87e86dc632902278`, all seven saved `dist` hashes matched and the References renderer scenario passed. The full Electron smoke then failed while waiting for enabled `Add screenshot` in the References step, before reaching C3 assertions. Evidence: `test\artifacts\c3-validation-20261105-2130-ae4ae1b\` and `test\artifacts\renderer-references-1793943053020\`. The current harness replaces the old `Add screenshot` locator with `Browse` and uses the current Changes controls. At HEAD `96f317d549f5545ccf62c5ea18da91f7a06fdd73`, `npm run build` passed once, then `node scripts\renderer-shell-smoke.cjs --scenario=references` exited 1 with `[Error: UnknownVizError]`. The run saved `failure.png` in `test\artifacts\renderer-references-1793945703071\`; the runner did not report a named subphase. Exact stdout, stderr, exit, and seven-file `dist` identity are in `test\artifacts\c3-validation-20261105-2213-96f317d\`. The later full Electron run at HEAD `33b69f94c4b5efb2e0d380fc60e73fed34359c2b` matched the saved seven-file `dist` hashes, passed the Add edition icon check, and saved `c2-navigation-1280.png`. It then exited 1 in the sidebar typography metrics check: the smoke queried the removed `#sidebar .sidebar-header h2` elements at lines 1135–1136, so `getComputedStyle` received a non-Element. This was stale smoke coverage, not an Add edition icon failure. The smoke had opened References, imported media, and saved the initial reference; C3 UI assertions were not reached. Logs and identity are in `test\artifacts\c3-electron-validation-20261105-2224-33b69f9\`; screenshots are in `test\artifacts\smoke-32552-1793946298483\`. A subsequent single References-only run at the same HEAD used the reviewed harness (`scripts\renderer-shell-smoke.cjs` SHA-256 `C88B743CB4367F51B47B24D5DD80B83C7E583F5866C5BFAE7D46AC74B6CD9E14`) and matched all seven saved `dist` hashes without rebuilding. It exited 1 at the required `references-empty-input` capture with `[Error: UnknownVizError]`. The window was visible, not minimized, and focused; no process-loss diagnostic or renderer error was reported. Evidence: `test\artifacts\c3-references-20261105-2230-33b69f9\` and `test\artifacts\renderer-references-1793946687017\failure.png`. Record this as an upstream compositor/capture blocker, not as evidence that the desktop was locked. The References gate and C3 acceptance remain open. Earlier typecheck and chat tests passed 27/27; logs are in `test\artifacts\c3-description-refresh-20261105-2241-96f317d\`. The prior one-shot build at HEAD `267f8175b9c213fd23ec28d77a54a0db57e30bf7` passed, but the full Electron smoke stopped at a pre-C3 project-name fade-mask assertion. No C3 or C5 acceptance assertions ran; see the C3 acceptance row for the exact result. The RCA found a stale smoke assertion, not a product or query bug. Fitting names have no mask; overflowing names use a conditional 28px gradient. The smoke now checks both states for project and edition names. Typecheck passed; direct review accepted the correction. The later one-shot build at HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3` passed; the full Electron smoke exited 1 at the pre-C3 edition-tooltip assertion. The fitting-name mask checks passed, but the long-name gradient checks and all C3/C5 acceptance assertions were not reached. A later smoke-only correction checks the fitting edition row's accessible label and the existing Fluent-tooltip verifier for the long edition. Typecheck and diff-check passed at unchanged HEAD. An earlier one-shot build and full Electron run at this HEAD passed the corrected fitting-edition accessible-label assertion, then stopped at the stale C5 unsafe-SVG assertion before C3. An earlier one-shot build and full Electron run on the same frozen source passed the corrected C5 rejection check, then stopped at cue reordering before C3 and the later C2 long-edition tooltip. The newest full Electron smoke on source SHA `0A8AB88DFC93F578E44A4B677A60652C2EBFC125D6A8C4A7CC8CAAB00AC9210F` at unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa` passed the C5 external-SVG rejection/no-network/no-retention checkpoint, M1 Pack-UI and saved-cue checks, and keyboard open/select/edit/save/close checks. It then stopped before the first mark-reviewed helper completed, with `[electron-smoke renderer] SyntaxError: Unexpected token 'const'`; the wrapper exited 1 at `scripts\electron-smoke.mjs:245`. The description-generation and cross-edition C3 assertions did not run; later C5 preview checks did not run. See the detailed C3 row. C3/C5 acceptance remains open. |
| Project lifecycle and settings (C4) | C4's planned store, IPC, renderer, and Electron acceptance checks now pass. The focused lifecycle smoke covers Settings and project actions. The full Electron runner also passed the complete recent-list recovery path. The Windows directory package was created; packaged reopen/save remains a C7 check. |
| Resources intake and model supply (C5) | Backend and renderer fixture/build reports are preserved in C5 below. An earlier source snapshot passed 30 targeted tests, all 261 tests, typecheck, build, and dependency-tree validation; see the source evidence below. The References recheck at HEAD `ac2d182c75a814a95978918788ac3bab0ddd8673` exited 1 with `[Error: UnknownVizError]`; log: `test\artifacts\c3-validation-20261105-1651-ac2d182\renderer-references.log`; artifacts: `test\artifacts\renderer-references-1793926337343`. The later no-build run at HEAD `97591022425b919df8f3dc98a6639880a2cef7c4` failed before resource-preview assertions while clicking `#nav-references` (`Obscured control`). The failure-screenshot capture error was `[Error: UnknownVizError]`. Run artifacts: `test\artifacts\renderer-references-1793942076095\`; validation record: `test\artifacts\c3-validation-20261105-2114-9759102\validation-record.txt`. Those runs did not complete preview assertions. On HEAD `ae4ae1bf35a1c7c485b16a6d87e86dc632902278`, all seven saved `dist` hashes matched and the References renderer scenario passed, including the saved metadata-preview fixture. It produced `reference-saved-metadata-preview.png` and `calls.json` in `test\artifacts\renderer-references-1793943053020\`; its log records the injected annotation-stage failure used by the failure-retention check. The full Electron smoke stopped at enabled `Add screenshot` before C3. Logs and identity are in `test\artifacts\c3-validation-20261105-2130-ae4ae1b\`; full C5 acceptance remains open. The latest current-source References run exited 1 with `[Error: UnknownVizError]`; its phase was not reported, so it adds no C5 pass. A later single full Electron run at HEAD `33b69f94c4b5efb2e0d380fc60e73fed34359c2b` passed the Add edition icon check and saved `c2-navigation-1280.png`, then exited 1 in the following sidebar typography metrics check before C5 preview assertions. Logs and identity are in `test\artifacts\c3-electron-validation-20261105-2224-33b69f9\`; full C5 acceptance remains open. A subsequent References-only run on the same HEAD and unchanged seven-file `dist` exited 1 at the required `references-empty-input` capture with `[Error: UnknownVizError]`; it completed no C5 preview assertions. See the C3 row for the window diagnostics and exact artifacts. Full C5 acceptance remains open. The source has a `gpt-6.1-sol` native DOCX transport allowlist, not new live comprehension evidence. The authenticated-page reader is still an unsupported stub; M1d owns that feature. Native Explorer clipboard/drop, real annotation-dialog behavior, high-fidelity video quality, current packaging, and live model/network checks remain open. See the [pipeline acceptance table](demo-authoring-pipeline.md#acceptance-and-validation). A prior full Electron smoke at HEAD `267f8175b9c213fd23ec28d77a54a0db57e30bf7` stopped at the pre-C3 project-name fade-mask check before C5 preview assertions; see the C3 row. No C5 Resources or autosave acceptance work is active. The bounded offline task is complete; unresolved size/count limits, separate authorization, human and OS validation, and final integrated gates block C5 closeout. The bounded Playwright contract is Accepted after parent review. Integrations returned the source-stable screenshot-only driver/main handoff with 39 focused tests, typecheck, and syntax check passing at `test\artifacts\reference-browser-playwright-validation-20261106-002545`; the parent verified all 15 hashes and log exits. The three direct-review native corrections passed 41 focused tests (exit 0) on coherent freeze manifest `181C366D` at `test\artifacts\reference-browser-freeze-20261106T0044`. The first native source compilation succeeded, but linking failed with `LNK1104`: `--nodedir` selected `Cache26.13.0\Release\node.lib` instead of cached `x64\node.lib`. The rebuild removed the old binary. The failure manifest is `test\artifacts\reference-browser-native-build-20261106T0048` (`F12CBE21`). The corrected offline configure and MSBuild both exited 0. Parent verified all retained hashes and exits for one default synthetic no-CDP fixture attempt at `test\artifacts\reference-browser-native-fixture-20261106T0102`: manifest `65C55C82`, addon `968ACEF8`. The prior fixture failed at initialization, produced no PNG or final cleanup/egress counts, and identified no cause. Its `closed` result alone does not prove full cleanup. The bounded RCA found that the main catch lost the exact open stage; it did not establish the failure cause. The later `EA666026` diagnostic below identifies the gate rejection that stopped open. The source-only main/native diagnostics and target regression are now recorded under manifest `EA666026` below; they do not relax the existing gate. The corrected offline build used no source or policy change, library copy, or download workaround. Source and unit results do not prove the actual native handoff. Experience completed four new files and parent review, including the `cleanupPending` copy and focus fix. Its parent-reviewed component hash is `3A038FDE`; seven focused tests and root typecheck passed (exit 0), retained at `test\artifacts\reference-browser-renderer-handoff-20261106-010021-8d51d094\handoff.txt`. The source-only harness rewire to the parent-reviewed Experience entry, HTML, and shared CSS is complete (hash `008ECD0E`); it removes the inline UI. The actual renderer/CDP handoff and GUI run remain unrun and held. Normal-app activation stays off; normal browser use, real sites, and model access remain disabled. All M1d acceptance criteria remain Planned; C5 acceptance remains open and separate. An earlier one-shot full Electron run at HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3` stopped before C5 preview assertions. An earlier run at HEAD `2ec4ca871ef6717e5d8e14b0549598d52074bc95` stopped at the stale C5 unsafe-SVG assertion. An earlier one-shot build and full Electron smoke on the same frozen source passed the corrected external-SVG rejection/no-network/no-retention check, then stopped at cue reordering before C3. The newest full Electron smoke on source SHA `0A8AB88DFC93F578E44A4B677A60652C2EBFC125D6A8C4A7CC8CAAB00AC9210F` passed the C5 external-SVG rejection/no-network/no-retention checkpoint, M1 Pack-UI and saved-cue checks, and keyboard open/select/edit/save/close checks. It then stopped with `[electron-smoke renderer] SyntaxError: Unexpected token 'const'` (`scripts\electron-smoke.mjs:245`), before C5 preview checks; full C5 acceptance remains open. See the C3 row. |
| Physical folders (C6) | Implementation and automated C6 acceptance are complete, including interrupted-save recovery, third-hash refusal, legacy compatibility, and explicit migration. Final package and native-shell checks remain in C7. |
| Final package verification (C7; deferred to M4/M5 delivery) | Historical source, Electron, and packaged-candidate checks passed as recorded below. They do not verify the latest source. The current Resources checks below add no Electron, package, native Windows, or live evidence. C7 remains open. |
| Author acceptance and handoff (C8) | Accepted with known gaps by Ahmed Sabbour on 2026-11-16. He explicitly authorized M2 and plans to retest later. The [C8 decision](#c8-acceptance-actions) lists the checks that stay open. |
| Dynamic session-owned canvases, full agent tracking, four skills, marketplace | Specification-only follow-on proposals. The current tool-free isolated chat adapter is not an SDK-owned canvas/session bridge. |

#### Save and Undo gate evidence for 2026-11-13

- **Source identity:** Base Git revision `c5cf8a106bd011d58b3fef1e5564ed6f63ad0645`.
  The isolated build output SHA-256 values were main
  `5DD89CDE1649E2AA8127FD9CAFBD9FD74865E0277848CBEC342296ADCB15F13E`,
  preload `30F39DF4673FE09A8370CAFA04957B4F07DFA7B8C9D3DF569C3BA438B55D4812`,
  and renderer `B5A8B3A4BCAC0025DD8D0BF7CDFF09E28521A5ED25F097FA312FE8D9E374B47A`.
  Save-path source SHA-256 values: `src/main/project-store.ts`
  `BB482B2A1FE55FA6F0665A76A75B9C0B3BF3209739D5F93E9A79E52131EFEF0F`,
  `src/main/project-transaction.ts`
  `7F6E62D11D772B80422EECB0E56153BC087E2B5D04E67CD0B59EA6D56671A0DB`,
  `src/preload/index.ts`
  `FADDB5E50E09C781212672106CF2E60F87DA9CEB1F4340792FAB59339AA9DD4E`,
  `src/renderer/index.ts`
  `36E71C9B5E48E05709F9B53984A3F238171357CECAFF26B18F8BAA1359F2C2F8`,
  and `src/main/electron-smoke.ts`
  `E41ED4C52B45D49EA6180D7407B86DD30041A4607E24F31BC08DB4D0B163E69F`.
  The current `src/main/index.ts` SHA-256 is
  `E24E8272242760D877484F288AF6E0E2779199F73D4BD71668FAAA577AF4F788`.
  Later edits added Voice and Pack wiring. The save handlers match the tested
  version. The focused tests and typecheck ran against the current worktree.
- **Automated checks:** The focused command
  `node --experimental-test-module-mocks --import tsx --test test\project-autosave.test.ts test\project-store.test.ts test\project-layout.test.ts test\project-history-menu.test.ts test\chat.test.ts test\chat-ipc.test.ts`
  passed 102/102. `npm run typecheck` passed after the Resources fixes.
- **Autosave and native close dialog:** The isolated Electron smoke passed
  save flush on close, failed-flush Cancel/Retry, external-edit refusal and
  confirmed Reload, successful close, and Quit without saving. On isolated
  PID `37832`, a real `WM_CLOSE` opened the native dialog with **Retry**,
  **Quit without saving**, and **Cancel**. Cancel kept the app open; Quit
  closed it. Project-file hashes stayed unchanged after both choices.
- **Close during Saving and reopen:** On isolated PID `43200`, the app showed
  **Saving…** while saving the 8 MiB project. The automation host could not
  foreground the isolated window, so it did not send the physical Alt+F4
  keystroke. It posted `WM_SYSCOMMAND/SC_CLOSE` to verified HWND `15736724`
  during **Saving…**. The app closed after the save. Relaunching with the same
  user-data directory and opening the project showed the saved name
  `Save Gate SC_CLOSE During Saving`; `demo.yaml` SHA-256 was
  `44CCB9BF073031CEB17667B766C51FBBEFA8B5AE46FB578789AFCC023C8FAF64`.
  This verifies the Windows close-request flush path. A physical Alt+F4
  keystroke remains manual: launch the isolated build with a disposable
  user-data directory, open a disposable project, edit its name, press
  **Alt+F4** while the status reads **Saving…**, then reopen the project with
  the same user-data directory and check that `demo.yaml` contains the new
  name.
- **Crash and clean recovery:** On isolated PID `66984`, the process stopped
  during a staged save at `2026-11-13T15:53:28.6084108-08:00`. Transaction
  `a3f9384a-1871-40f9-9ca5-b28d8cdc9ebc` had journal SHA-256
  `830C1242BE63D685E10AF6E6A81C1EA56A84B1956D35E1936D27CDB4EC845154`.
  Opening the project after relaunch recovered the complete old revision:
  `demo.yaml` SHA-256 `E0785BBD7ED78F489D460A4355AEEF3CC940E8F7B00D6834EFEF1FB16F577C4B`,
  `edition.yaml` SHA-256
  `43E0E60BFB3D881812EF9E5308E332F42ED4039CADA16E6685CE4482DC99DE21`;
  staged `new-0` had SHA-256
  `13B72D87D80C283298013B8F7DFDDE7FF36CC4A74C589D9B0A2A53EA51DC7A53`.
  The transaction directory was removed. The files were not mixed.
- **Unexpected revision preservation:** On isolated PID `65848`, the process
  stopped after journal publication at `2026-11-13T16:04:48.1767037-08:00`.
  Transaction `1ba64ccd-b316-4b7a-8322-9d841efad6ab` had journal SHA-256
  `F696AC0B8067E8AD337C548012362F7B73CF6344DCF1D6CDB149353B2271ED9E`.
  After the stop, the test changed the live `edition.yaml` from hash
  `43E0E60BFB3D881812EF9E5308E332F42ED4039CADA16E6685CE4482DC99DE21` to
  `263CBF793BDBDB811FD55301F08191E9B9AB0370798B041C06271E280DC8B114`.
  Opening the project refused recovery with
  `Recovery blocked: "editions/edition-1/edition.yaml" changed outside Demo Creator. All files were preserved.`
  After refusal, live `demo.yaml` remained
  `53A733EB794B5F86D5E9CA2AC2A1C5CB0CBEADFDB999F3CE66066041ADEDC27B`,
  live `edition.yaml` remained
  `263CBF793BDBDB811FD55301F08191E9B9AB0370798B041C06271E280DC8B114`,
  and the journal and all four staged files retained their pre-recovery hashes:
  `old-0` `53A733EB794B5F86D5E9CA2AC2A1C5CB0CBEADFDB999F3CE66066041ADEDC27B`,
  `new-0` `0C4F7739220CC6EC0894DDCB76551C419ACD246C19D175FABEAEABCA6C6863C9`,
  `old-1` and `new-1`
  `43E0E60BFB3D881812EF9E5308E332F42ED4039CADA16E6685CE4482DC99DE21`.
- **Guarded Undo:** The focused tests passed the saved-value Undo and
  guarded-Undo paths. In the isolated UI run, an external edit changed
  `edition.yaml` from hash
  `43E0E60BFB3D881812EF9E5308E332F42ED4039CADA16E6685CE4482DC99DE21` to
  `CAB7C8D3CA96220B6C33964916771A28EA26E07CF845A70AAC81BBBF37697512`,
  and the isolated UI run refused Undo with
  `ExternalProjectEditError: This project changed outside Demo Creator. Reload it before you save.`
  The app preserved the external file hash.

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
implementation review. @sabbour accepted C8 with known gaps on 2026-11-16. Any
new assignment requires a separate kickoff.

Apply the 2026-11-13 scope decision above to this table. C5's video
instructions now belong to M2.4b/M4.1, and C7's final-package gates belong to
M4/M5 delivery. Historical evidence and activity statements describe their
recorded runs, not the current work order. Current in-scope authoring tests
stay with their owning packages.

| Order / package | Accountable owner | Prerequisites | Change surfaces and required result | Pass/fail gate; current state |
| --- | --- | --- | --- | --- |
| C0 — Repair the current candidate | Experience | None | Complete the remaining C0 regression coverage in `src\renderer\index.ts`, `fluent.ts`, and `styles.css`, with coverage in `src\main\electron-smoke.ts` and the existing smoke runner. Retain the editor-diff and narrow-layout regression checks, real Fluent components, and existing save semantics. | Pass Settings keyboard focus, the context-menu resize check, editor-diff and narrow-layout assertions, and the full smoke through `scripts\electron-smoke.mjs` without removing checks. Targeted results alone fail this gate. **`npm run smoke:electron` passed through the full runner in `test\artifacts\smoke-11696-1793864096302` after aligning the Default-edition assertion and focusing the window before the theme cycle. Settings focus, context-menu resize, editor-diff, narrow-layout, theme-cycle, responsive-width, 200% zoom, and forced-colors checks passed. Coordinator bounded implementation review passed; @sabbour accepted C8 with known gaps on 2026-11-16.** |
| C1 — Resolve bounded contracts | Lead | None; do not interrupt C0 | Review and accept only the detailed D1 request/result/batch contract in ADR 0008 and D6 schema/recovery/migration contract in ADR 0009 for their bounded implementation scopes. Record the author's D2 dedicated-folder, D3 high-fidelity video-evidence plan, and D4 `.docx`-only choices in the existing specifications and ADR 0011. | D1/D6 detailed contracts are accepted for their stated scopes; the wider ADR/design proposals remain Proposed. C4 D2 ownership implementation and acceptance are complete. D3 architecture was approved 2026-11-05; implementation and acceptance evidence remain open. D4 native DOCX support remains open. **Complete for the bounded D1/D6 decisions and recorded product choices. C3 acceptance remains open.** |
| C2 — Complete the authoring shell | Experience | C0; C1 hierarchy contract | Complete CHAT-40–49 in `src\renderer\index.ts`, `fluent.ts`, `icons.ts`, `styles.css`, and existing main/preload request/A2UI boundaries. Use actual Fluent UI 2 components/tokens/icons throughout; A2UI **1.0**, not 0.8. Deliver one-step Send, exact keyboard behavior, compact composer, searchable live model settings, and truthful modes. Deliver bounded Markdown streaming, a visible pending-response indicator before the first delta, local transcript history, and safe, request-scoped activity that separates app facts from SDK events under CHAT-40. Deliver Projects → editions → edition-owned Editor/Changes tabs, three collapsible/reopenable panels, and pointer/keyboard splitters. References and project details are project navigation, not peer canvas tabs. | Execute the chat revision acceptance cases: add/change/remove/move diffs at real fields, complete before/after, counts/tree/filter, proposed/applied labels, Apply/Discard/guarded Undo, state-preserving tab/panel changes, popup focus, Settings/frame/status behavior, themes, forced colors, 640/720/800/1280 widths and 200% zoom. Include CHAT-40 checks for bounded Markdown streaming, a visible pending-response indicator before the first delta, saved transcript restore, safe request-scoped activity with app facts separate from SDK events, and incomplete status after error or Stop. Include the CHAT-54 small, scrollable mention list (not a dropdown or select), removable tags, caret insertion, keyboard operation, and accessible selection state; selecting an item adds its tag and sends nothing. Fail for lookalike controls, hidden changes, lost work, overflow, or fake Activity/Preview/Renders. **`npm run smoke:electron -- --c2-visual-only` passed the remaining mixed add/change/remove/move proposal, before/after, count/group/filter, Discard/Apply/Undo, tab/panel state, and CHAT-54 picker/token/caret/keyboard/accessibility checks. The keyboard-active option is visible in `test\artifacts\smoke-83208-1793863863422\c2-mention-picker-1280.png`; the mixed review is in `test\artifacts\smoke-83208-1793863863422\c2-changes-mixed-review-1280.png`. It also passed the long-name navigation and narrow composer checks. The full runner passed the theme cycle, 640/720/800/1280 widths, 200% zoom, and forced colors in `test\artifacts\smoke-11696-1793864096302`. Coordinator bounded implementation review passed; C2 remains Planned with integrated checks open under the 2026-11-16 C8 acceptance with known gaps. The earlier picker evidence predates the user-directed direct-list change. Experience's source-reviewed direct-list and CHAT-49 navigation updates passed the combined UI/error/browser-renderer tests (23/23), and root typecheck passed. Current renderer SHA-256 `817C91BF20A4AF42FFE1F4C6601EE7E30379245EEADD9A97B483F7DF4EEBF934`; UI test SHA-256 `62ED2A0816774B98337CD6701BC6CB3A7B9AFE32F8C8D2AFF420B1B869F1416A`. The focused `npx tsx --test test\chat-stream.test.ts` run passed 10/10. These are source and fixture checks, not current full Electron evidence. The revised mention-list experience and CHAT-40 streaming, saved history, and request-scoped activity remain without current integrated Electron evidence. The prior full Electron run at HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3` stopped at the C2 edition-tooltip assertion: it returned an empty title instead of `Default`. A prior full Electron run at HEAD `2ec4ca871ef6717e5d8e14b0549598d52074bc95` passed the corrected fitting-edition accessible-label and C5 external-SVG rejection/no-network/no-retention checks, then stopped at cue reordering before the later C2 long-edition Fluent-tooltip check. See the C3 row for exact evidence.** |
| C3 — Route one chat update across editions | Pipeline | C1 accepted D1 detailed contract; C2 host/review contracts | Extend `src\shared\chat.ts`, `ipc.ts`, `src\main\chat-service.ts`, `copilot.ts`, and preload/renderer integration for the [cross-edition contract](chat-and-agent-ui.md#cross-edition-chat-and-canvas-scope-proposed). Resolve stable targets, disclose affected scope, route results to each edition's canvas even when inactive, and validate one project-revision-bound batch. Keep single-edition requests unchanged. | Fake SDK plus Electron: update A and B while C is active; assert the exact `{message, editions}` request, optional selected-reference representation, and strict batch `{message, editions}` result with Markdown `message` limited to 16,000 characters. Reject a missing or oversized message, unknown top-level or edition-entry fields, and any missing, duplicate, unknown, or invalid edition IDs or Stories as a whole. Confirm one save changes only approved targets; one Undo restores all. Test mention insertion/removal, ID binding, rename/delete/stale IDs, literal and pasted `@`, exact disclosure, ambiguity, dirty buffers, stale revision, failed save/Undo, duplicate Apply, and C unchanged. Any partial save, guessed target, implicit context expansion, or auto-Apply fails. **Historical pre-amendment response-contract evidence at HEAD `fd6f821980abe599098e0d9a0c7146e250a62ff6`: the batch model result accepts only `{editions}` and rejects extra top-level fields, including `message`. The request remains `{message, editions}`, the legacy no-Reference single-edition request remains `{message, story}`, and the app creates the internal candidate summary from the target count. The focused selector passed 19/19, including stable target IDs and Stories, extra-field rejection, one-target Reference context, replay, stale Apply/Undo, and resource-backed batch fixtures; typecheck passed. Evidence: `test-results\c3-response-contract-20261105-fd6f821\` and its `source-identity.txt`. Earlier failed Electron attempts on that pre-correction candidate did not reach C3; their logs and artifacts remain in the same results folder and `test\artifacts\smoke-17344-1793920689422` and `test\artifacts\smoke-20656-1793920775403`. Historical C3 Electron evidence at `test\artifacts\smoke-51648-1793868995658` passed, but does not verify the current candidate. On the later candidate at HEAD `d760051b2dd940d7d96030bb2e054fc1ed169555`, `npm run build` passed, but the References renderer smoke timed out at line 772 waiting for `.resource-preview-state` text to include `different link`; see `test\artifacts\c3-validation-20261105-1549\` and `test\artifacts\renderer-references-1793922671602`. On the candidate at HEAD `ac2d182c75a814a95978918788ac3bab0ddd8673`, `npm run build` passed once. `node scripts\renderer-shell-smoke.cjs --scenario=references` exited 1 with `[Error: UnknownVizError]`; its log is `test\artifacts\c3-validation-20261105-1651-ac2d182\renderer-references.log`, and run artifacts are in `test\artifacts\renderer-references-1793926337343`. The exact source identity and `dist` file hashes are in `test\artifacts\c3-validation-20261105-1651-ac2d182\`. The no-build preflight on HEAD `c3b8806fc30acebe83ee747e54d5a4146a2f92b6` matched all seven current `dist` hashes, but the interactive desktop could not be verified and no smoke ran; its record is `test\artifacts\c3-validation-preflight-20261105-c3b8806\preflight.txt`. After the user's readiness confirmation, a no-build run on HEAD `97591022425b919df8f3dc98a6639880a2cef7c4` matched all seven saved `dist` hashes and ran `node scripts\renderer-shell-smoke.cjs --scenario=references` once. The References scenario failed at line 701 while clicking `#nav-references`, with `Obscured control`; the failure-screenshot capture then failed with `[Error: UnknownVizError]`. No resource-preview assertions completed. Run artifacts are in `test\artifacts\renderer-references-1793942076095\`; the command, phase, source/dist identity, and errors are recorded in `test\artifacts\c3-validation-20261105-2114-9759102\validation-record.txt`. That References attempt was not followed by a full Electron run; a later run is recorded below. At HEAD `96f317d549f5545ccf62c5ea18da91f7a06fdd73`, `npm run typecheck` passed and `npx tsx --test test\chat.test.ts` passed 27/27; logs are in `test\artifacts\c3-description-refresh-20261105-2241-96f317d\`. The description-only stale-Apply change binds each candidate to its project file and exact saved description. The first stale Apply writes nothing; the renderer refreshes the comparison and approval, keeps saved manual edits, drops old A2UI actions, and requires a second explicit Apply. Tests reject a changed description or project file and confirm ordinary-chat/batch stale rejection. The reviewed smoke harness uses the current `Browse`, `Review changes`, `Discard`, and `Apply changes` controls and tests stale refresh, save failure, and second Apply. `npm run build` passed once; exact output and the seven new `dist` hashes are in `test\artifacts\c3-validation-20261105-2213-96f317d\`. The single `node scripts\renderer-shell-smoke.cjs --scenario=references` run exited 1 with `[Error: UnknownVizError]`; stdout contained only CRLF. Stderr records no named subphase, `Markup calls: []`, three visible Cancel controls, and `Renderer errors: []`. The runner saved `failure.png` in `test\artifacts\renderer-references-1793945703071\` and logged no separate screenshot-capture error. At that time, the full Electron smoke had not run after the References failure. The later one-shot `node scripts\electron-smoke.mjs` run at HEAD `33b69f94c4b5efb2e0d380fc60e73fed34359c2b` matched the saved seven-file `dist` hashes and passed the Add edition icon check and saved `c2-navigation-1280.png`, then exited 1 in the following sidebar typography metrics check after References import/save. The renderer reported a TypeError because the sidebar metrics query passed a non-Element to getComputedStyle. The earlier `project:open-recent` `ENOENT` was logged during the missing-project recovery check, which the smoke reported as passed; it was not the stopping failure. No C3 UI assertions ran. Stdout, stderr, exit, pre/post-run identities, and command summary are in `test\artifacts\c3-electron-validation-20261105-2224-33b69f9\`; the run's ordinary screenshots are in `test\artifacts\smoke-32552-1793946298483\`. A subsequent single References-only run at the same HEAD used the reviewed harness (`scripts\renderer-shell-smoke.cjs` SHA-256 `C88B743CB4367F51B47B24D5DD80B83C7E583F5866C5BFAE7D46AC74B6CD9E14`) and matched all seven saved `dist` hashes from `test\artifacts\c3-validation-20261105-2213-96f317d\`; no rebuild ran. It exited 1 at the required `references-empty-input` capture with `[Error: UnknownVizError]`. The window was visible, not minimized, and focused, with content bounds `{x: 0, y: 115, width: 2000, height: 1125}`. The harness emitted no process-loss diagnostic or renderer error; it recorded `Markup calls: []` and three visible Cancel controls. The failure screenshot is `test\artifacts\renderer-references-1793946687017\failure.png`; stdout, stderr, exit code, pre/post-run identities, and summary are in `test\artifacts\c3-references-20261105-2230-33b69f9\`. Record this as an upstream compositor/capture blocker, not as evidence that the desktop was locked. No References assertions after this required capture completed. The References gate and C3 Electron acceptance remain open. No live model call, author acceptance, or M2 approval is claimed. The later one-shot `npm run build` at HEAD `267f8175b9c213fd23ec28d77a54a0db57e30bf7` exited 0. `node scripts\electron-smoke.mjs` then exited 1 on `Long project names must fade over the final 36 pixels.` The observed `maskImage` was `none`; the assertion expected `calc(100% - 36px)`. This pre-C3 navigation check stopped the run before any C3 or C5 acceptance assertions. The run did log References open, media import, and initial reference save. The stderr `project:open-recent` `ENOENT` came from the missing-target recovery check; stdout reports that check passed. Screenshots are in `test\artifacts\smoke-43152-1793947590247\`. Exact stdout, stderr, exits, and pre/post source and seven-file `dist` hashes are in `test\artifacts\c3-final-20261105-2245-5117b0b\`; source hashes and HEAD were unchanged. This run does not pass the separate References gate; its `UnknownVizError` remains open. The RCA confirmed the fade failure was not a product or query bug: `.is-truncated` is set only for overflowing labels, and its CSS uses a 28px gradient. The fitting `Electron Smoke Project` and `Default` labels should have `maskImage: none`. The smoke now checks no mask for fitting project and edition names and a linear gradient for both long names in the existing fixture. `npm run typecheck` passed (exit 0); logs and source identity are in `test\artifacts\c3-fade-mask-fix-20261105-2255-0d681d4\`. Source SHA-256: `C385745545DAC6F38FA50CDC88C35421DD16EE192EF961BF0ED26CA95C8174AD`. HEAD advanced from `0d681d43ed1e837f0dc07c42c3045ccc5ac82ab6` to `5b2afb73962d02838bee5c4934ed6b30f95e3e6b` during typecheck; source hash stayed unchanged. A later one-shot build and full Electron run are recorded below. C3 and C5 acceptance remain open. On HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3`, `npm run build` exited 0. `node scripts\electron-smoke.mjs` ran once and exited 1 in the C2 navigation phase at `Edition names must remain available as tooltips.` The assertion read an empty title; expected `Default`. The preceding fitting-name `maskImage: none` assertions passed. The later long-name gradient checks were not reached, and no C3 or C5 acceptance assertions ran. The run logged References open, media import, and initial reference save. The stderr `project:open-recent` `ENOENT` came from the expected missing-target recovery check; stdout reports that check passed. Screenshots are in `test\artifacts\smoke-28076-1793948594613\`. Commands, stdout, stderr, exits, pre/post HEAD/source/seven-file `dist` hashes, and post-run runtime identity are in `test\artifacts\c3-final-20261105-2302-1935298b\`. No pre-run executable hash was captured; no install ran, and package-lock/source hashes stayed unchanged. This full run does not pass the separate References gate; its `UnknownVizError` remains open. A later smoke-only correction reads the first edition button's `aria-label` from the same first row as `editionName` and calls the existing `verifyFluentTooltip` helper on the long edition fixture. `npm run typecheck` and `git diff --check` exited 0 at unchanged HEAD `1935298b8cc86fca2232e4835b11fc9c1bff37b3`; smoke source SHA-256: `2AFD694A6223AAD2C732DC3CC9EA5591CBBDCFFCDC083A61EC94EA9D8EFC27AF`. Evidence: `test\artifacts\c3-tooltip-selector-20261105-233043-1935298b\`. A later one-shot `npm run build` at HEAD `2ec4ca871ef6717e5d8e14b0549598d52074bc95` exited 0; one `node scripts\electron-smoke.mjs` run exited 1. The first stopping assertion was the C5 unsafe-SVG DOM check at `src\main\electron-smoke.ts:1292` (`dist\main\index.js:45753:25`): after the rejection notice appeared, the check expected two `.reference-row` elements and no `<svg` in `.reference-list`, but returned false. The expected missing-target `ENOENT` recovery passed; stderr also recorded two action-summary validation errors before the stop. C5 reached this negative-intake check but not the following network/persistence checks; the later C3 block was not reached. The corrected fitting-edition accessible-label assertion passed before this stop. The later C2 long-edition Fluent-tooltip check was not reached. Evidence, exact identities, logs, and checkpoints are in `test\artifacts\c3-full-run-20261105-233616-2ec4ca87\`; screenshots are in `test\artifacts\smoke-25504-1793950581087\`. The uncommitted `playwright-core` 1.64.1 pin in `package.json` and `package-lock.json` was not installed; no restore ran. The retained combined assertion returned false but did not report the row count separately. It therefore does not show whether reference rows changed or whether unsafe content remained. The no-`<svg` condition was stale because legitimate reference thumbnails include Fluent `fui-Icon` decorations (`src\renderer\index.ts:4949`, `src\renderer\fluent.ts:488`). The smoke-only correction now captures ordered IDs and separately checks the expected count of two, ID stability, the fixture marker, forbidden elements, and Fluent-only SVGs. A harmless raw SVG/path check on a detached clone has no `href` and verifies that the local predicate rejects non-Fluent SVG without connecting the clone. The recorded typecheck used smoke-source SHA-256 `243182CC1E4142844C1034D45A29AE5C7727359171BFF184672C15C5DD2C1A28` and failed on parallel Reference Browser files; see `test\artifacts\c3-svg-assertion-fix-20261105-2ec4ca87\typecheck.log`. No error named `electron-smoke.ts`, but that check is not a pass for the current smoke candidate. The parent-reviewed candidate remains SHA-256 `D2FD927F9A87C7F004A3C19B3C22768CC06E11562AB023576B6DD3A8A8CAD55F`; no typecheck has run on this candidate. The harness rewire to the reviewed Experience fixture is complete and parent-reviewed; the actual renderer/CDP handoff remains unrun. Under the parent-authorized one-run lease, `npm run build` exited 0 and the single `node scripts\electron-smoke.mjs` run exited 1 at the cue-reorder assertion in `src\main\electron-smoke.ts:1376–1379`: actual array `["Second cue narration.", ""]`, expected array `["Second cue narration.", "First cue narration."]`. The corrected fitting-edition accessible-label check and C5 external-SVG rejection/no-network/no-reference-retention check passed first. The approved `playwright-core@1.64.1` was already installed before the run; no install or restore ran. The run did not reach C3 chat assertions or the later C2 long-edition tooltip. Stderr also records action-summary validation errors and a trusted-window error; no cause was established. Commands, stdout/stderr, exits, and pre/post HEAD, source, package/lock, Electron, and seven-file `dist` identities are in `test\artifacts\c3-parent-serialized-full-20261106-0135-2ec4ca87`; screenshots are in `test\artifacts\smoke-39764-1793957789989`. C3/C5 acceptance remains open. Read-only cue-reorder RCA `1478a967` is complete: the smoke selected the first “Add cue” button, which inserted the new cue before the existing cue; the later edit then changed the original cue. The observed reorder did not show a product defect. The smoke now selects the last button for this nonempty-list case and checks the saved cue order before reorder. `npm run typecheck` and targeted `git diff --check -- src\main\electron-smoke.ts docs\specs\milestone-roadmap.md` passed (exit 0). Parent review passed. On source SHA `9BABA571191EFC8E0853281F67BD12C5E5AC257918FA9F93D303B60D88C07822` at HEAD `028ff6d75f816c614e4542188eacc2b5c96827b0`, `npm run build` exited 0 and the single `node scripts\electron-smoke.mjs` run exited 1 at `src\main\electron-smoke.ts:1420` with "The second action remove control is missing." The smoke passed the external-SVG rejection/no-network/no-retention checkpoint, the saved cue-order assertion, renderer cue/action reorder checks, and persisted reorder assertions before it stopped. The second-action removal assertion failed, so cue removal, second-edition component-reference checks, and later smoke checks did not run. Evidence: `test\artifacts\c3-cue-reorder-full-run-20261106-0200-028ff6d`; pre/post identities and stdout/stderr are retained there. No retry or repair occurred during that run; no install or commit occurred. The bounded RCA `ac6` found stale smoke selectors for the action/cue Remove menu actions; it did not identify a product defect. The smoke now calls `clickDocumentMenuAction` for `Action 2 actions` / `Remove action` and `Cue 2 actions` / `Remove cue`; the existing count and saved-story assertions are unchanged. `npm run typecheck` and `git diff --check -- src\main\electron-smoke.ts` passed (exit 0). Parent review passed on smoke source SHA `17C1BFDB1FC2574BE3EA8459C944ADAC0286D18D3B23731C30496894433E57AF`. At HEAD `5354cc9a16f5f5dc77e552cbb34e68e813e2f6ff`, `npm run build` exited 0 and the one `node scripts\electron-smoke.mjs` run exited 1 when `clickButton(window, "Mark reviewed")` timed out at line 1427. Both menu-based Remove calls worked; the action/cue count checks and saved remaining cue/action assertions passed. The smoke had passed the C5 external-SVG rejection/no-network/no-retention checkpoint. Review-state checks after the timeout, second-edition component-reference checks, and later smoke assertions did not run. Evidence: `test\artifacts\c3-menu-fix-full-run-20261106T0213-5354cc9a` with pre/post identities and logs. No retry, repair, install, or commit occurred. C3 and full C5 acceptance remain open.** |
| C4 — Add project lifecycle and settings | Pipeline | C1 D2 ownership/settings contract; C2 navigation host | Extend `src\shared\model.ts`, `validation.ts`, main-owned settings/catalog/store services, IPC/preload, and renderer bindings for PIPE-PROJECT-UI-1–4 and DELETE-1–3. Create Default edition/`defaultEditionId`, preserve legacy selection, rename through normal Save, and store per-project enrichment policy separately. Keep Remove from list distinct from confirmed Recycle Bin Delete. Only dedicated app-owned folders are eligible for folder Delete; explicit copy migration is required for shared/legacy projects. | Store/IPC fixtures plus Electron: inactive settings reads no project, missing valid policy defaults ON, saved OFF survives restart, failed OFF write suspends sends, rename does not reorder/re-add catalog entries, default changes/deletion are valid, Cancel preserves edits, and folder Delete refuses unowned or changed targets. Test migration and trash failures; no permanent fallback or false rollback. **Complete for the stated C4 acceptance checks: `npx tsx --test test\project-lifecycle-store.test.ts test\project-lifecycle-ipc.test.ts test\project-settings-store.test.ts test\project-store.test.ts` passed 41/41; `npm test` passed 122/122; `npm run typecheck` passed. `npm run smoke:electron -- --c4-lifecycle-only` verified Settings search and saved OFF, list-only removal, copy migration without source changes, dirty Save/Discard/Cancel, default changes and replacement on deletion, rename without catalog reordering, Recycle Bin failure recovery, and owned-project Delete. Store and IPC tests cover inactive settings reads, restart persistence, failed OFF writes, stale or unowned targets, migration cancellation, and trash failure. The full `npm run smoke:electron` passed, including recent-list startup, explicit open, non-destructive removal, missing-target recovery, persistence, and write failures. `npm run package:win -- --config.directories.output=test\artifacts\package-check-C4-20261105` passed and produced `win-unpacked\Demo Creator.exe`; the output override kept the five release directories untouched. This verifies package creation, not packaged reopen/save, which remains a C7 check.** |
| C5 — Add bounded Resources intake and model supply | Integrations | C1 D3–D4; C4 durable policy; C2 one-step Send | Keep the prior safe import, metadata, enrichment, and selected-content contracts under PIPE-RESOURCE-1–12. Implement the approved two-stage link flow: anonymous metadata and sign-in detection at add time (`PIPE-RESOURCE-13`), source-bound image annotations (`PIPE-RESOURCE-14`), and the capture contract in `PIPE-RESOURCE-15` only after its spike gate. Do not implement the WebView2 host as part of C5; M1d owns request-time page capture. Continue accepted PIPE-RESOURCE-12 as a staged local video-evidence pipeline with separate story Send/Apply. Keep `.docx` checks separate. Do not send original video, create Azure resources/storage, add a general provider framework, change microphone behavior, or implement M2 consumption. | Use synthetic media, fake Speech/model/network transports, and the approved local recording only for local tests. Test anonymous-fetch SSRF, timeout, response-size, redirect and sign-in detection; metadata no-login notice; annotation sidecar/hash/render behavior; exact model payloads; resource save/delete and stale-result handling. Keep video quality, model-support, and release evidence planned as listed in the [pipeline acceptance table](demo-authoring-pipeline.md#acceptance-and-validation). No live Azure Speech, author-media model calls, private-site access, or Azure resource changes without separate authorization. **Integrations reports the final focused backend suite passed 117/117 with typecheck; the shared log is `test-results\references-20261105\tests.log`. The suite includes registration and retirement of exact-owned staged annotation files outside the write lock, pinning by current/Undo/shared staged data, and recovery-file preservation. Experience reports the final `npm run typecheck && npm run build` passed (shell 416) and the renderer shell/draft/References matrix passed (shell 414), with evidence at `test\artifacts\renderer-shell-1793914535585` and `test\artifacts\renderer-references-1793914551457`. References fixtures cover all six markup tools, review-before-binding autosave, no pre-review YAML binding, Send locking with composer preservation, Undo/Redo, failure retention, clear-all original-image behavior, and stale-source restaging without rewriting the primary source. These are fixture and build results, not native annotation-dialog acceptance or live model/network evidence. Full C5 acceptance remains open: packaged behavior, live fetches, and request-time page reading remain unverified; page reading is still an unsupported stub. Native video Send remains blocked, and video quality acceptance remains open. C8 acceptance with known gaps is recorded below for 2026-11-16. Every new C5 acceptance criterion is Planned. The four-file metadata-preview update was saved in commit `6c14aab5e65037b962f6abe2adb12bd8ce104cc4` after the last build; no rebuild followed. On HEAD `ae4ae1bf35a1c7c485b16a6d87e86dc632902278`, the unchanged seven-file `dist` passed the References renderer scenario, including saved metadata-preview fixture assertions; it produced `reference-saved-metadata-preview.png` and `calls.json` in `test\artifacts\renderer-references-1793943053020\`. The logged annotation-stage error was injected to test failure retention. The full Electron smoke stopped while waiting for enabled `Add screenshot`, before C3. Offline C5 task `b21` completed 21/21 resource-intake/service tests and typecheck, with no test edits; evidence is in `test\artifacts\c5-docx-offline-20261105-2128\`. The current contract has no DOCX byte-size or attachment-count limits, so exact-limit tests would invent thresholds. The public SDK v1.0.28 reference is commit `fa108e71ee3025663e0dac20f2a071055d3a6b14`. The reviewed official session-limit material covers the AI-credit soft budget and VISION image-input limits; neither source establishes DOCX caps. This does not claim that no limits exist elsewhere. Maximum DOCX byte size and attachment count, complex native content, live, and package acceptance remain open. The native reference-capture evidence `test\artifacts\native-reference-capture-crash-c9d71165a9a343ad91742da392ea32cd\evidence.json` records capture failure followed by access violation `0xC0000005`; no PNG or close acknowledgment was produced, and cleanup confirmation is unavailable. A bounded native default-capture fixture later passed, as recorded in M1d below. This does not establish full M1d or native video acceptance. The earlier current-source References run at HEAD `96f317d549f5545ccf62c5ea18da91f7a06fdd73` exited 1 with `[Error: UnknownVizError]`; the runner did not report its subphase, so that run added no C5 acceptance evidence. At that time, the full Electron smoke had not yet run after that References failure. The later one-shot full smoke at HEAD `33b69f94c4b5efb2e0d380fc60e73fed34359c2b` logged References open, media import, and initial reference save, passed the Add edition icon check and saved `c2-navigation-1280.png`, then exited 1 in the following sidebar typography metrics check before C5 preview assertions. The renderer reported a TypeError because the sidebar metrics query passed a non-Element to getComputedStyle. Logs and identity are in `test\artifacts\c3-electron-validation-20261105-2224-33b69f9\`; the run's ordinary screenshots are in `test\artifacts\smoke-32552-1793946298483\`. The subsequent one-shot References-only run used the same HEAD and unchanged seven-file `dist`; it exited 1 at the required `references-empty-input` capture with `[Error: UnknownVizError]` and completed no C5 preview assertions. See the C3 row for its window diagnostics and artifacts. An earlier one-shot full Electron smoke at HEAD `267f8175b9c213fd23ec28d77a54a0db57e30bf7` stopped at the pre-C3 project-name fade-mask check and completed no C5 preview assertions; see the C3 row. No C5 Resources or autosave acceptance implementation is active. The bounded offline task `b21` is complete. Remaining C5 acceptance is blocked by unresolved size/count limits, separate authorization, human and OS validation, and final integrated gates. The bounded Playwright contract is Accepted after parent review. The latest native diagnostic is manifest `EA666026` in `test\artifacts\reference-browser-open-diagnostic-20261106T0123\`: native build exited 0, the source check reported 44, and typecheck exited 0. The one default no-CDP fixture exited 2. The diagnostic reported `input-gate/foreign-tree` with `foreignChildMatchesBrowserProcess: true`, followed by `open/hide`. This confirms that the current gate rejected a legitimate browser-process child window and stopped open at the hide step; it does not prove a safe replacement gate or successful handoff. It produced no PNG, renderer/CDP handoff, or final cleanup/egress counts. The final Lead record (`07968BD3`) and specification (`227D2FFD`) keep native M1d correction readiness **Blocked**, not implementable yet. See the M1d status below. No new implementation or GUI run is authorized. Normal browser use, real-site access, and model access remain disabled. All M1d acceptance criteria remain Planned. This browser work is separate from C5 and does not make C5 active or accepted. An earlier full Electron smoke at HEAD `5354cc9a16f5f5dc77e552cbb34e68e813e2f6ff` passed the external-SVG rejection/no-network/no-retention checkpoint, then stopped at the C3 `Mark reviewed` enablement timeout before second-edition component-reference checks. See the C3 row for that historical result. The latest full smoke result is in the C3 review-state follow-up below. Full C5 acceptance remains open.** |
| C6 — Add physical project/edition folders safely | Pipeline | C1 accepted D6 detailed contract; C3 batch-save and C4 schema contracts | Amend `src\main\project-store.ts` and shared validation/version contracts under ADR 0009: manifest plus edition files, one save authority, staged validation, interruption recovery, and explicit non-destructive migration. Use the same visible tree for old and new storage. | Inject failure before/during each multi-file commit and restart recovery; verify a complete recoverable revision, never an acknowledged partial project. Open/save old nested YAML without conversion; cancel/fail migration and compare all source bytes. Unsupported older versions refuse writes. **Complete for the C6 implementation and automated acceptance scope: physical-layout tests passed 26/26, including staging and pre-manifest ENOSPC failures, unchanged source bytes, recovery, and retry. Focused Electron checks confirmed Cancel leaves source bytes unchanged; Confirm preserves stories and saved OFF policy, and adds the required first `defaultEditionId` only when a legacy project lacks one. No migration occurs on open or save. Final package and native-shell checks remain in C7.** |
| C7 — Verify the final package (deferred to M4/M5 delivery) | Quality | Applicable M4/M5 candidate and current enabled-scope checks; no longer a C8 prerequisite | At M5b.1, update the existing tests and `scripts\electron-smoke.mjs`; collect evidence against the final source and Windows package. Reconcile applicable acceptance rows instead of copying historical success. | At delivery, run targeted tests per package, then `npm test`, `npm run typecheck`, `npm run smoke:electron`, and `npm run package:win` once against the integrated candidate. Check packaged reopen/save and native drag/Snap/double-click/Alt+F4. Label stub, package, live, and manual results separately. Unrun live/isolation checks remain open, not passed. **Partial; historical candidate evidence, not verification of source `238d902`.** Source `npm test` passed 161/161; `npm run typecheck` and `npm run build` passed. Full Electron smoke: `test\artifacts\smoke-8640-1793897789678`; focused C4/C5/C6 smoke: `test\artifacts\smoke-16412-1793897862671`. The packaged candidate is `release-c7-candidate-20261105\win-unpacked\Demo Creator.exe` (SHA-256 `D1157610A6C5A22BA65335F31A556412FFE27E0FC639CBB88CF07F0DC2BA4522`). Its packaged smoke passed migration Cancel/Confirm and project reopen/save/reopen at `test\artifacts\smoke-29968-1793899152914`. Physical Windows drag/Snap/double-click/Alt+F4 and native Explorer clipboard/drop checks remain unverified. C5 full selected-model DOCX support/comprehension, packaged local video/OCR processing, Azure Speech integration, selected-image-model evidence, and end-to-end video analysis remain unverified. No live Azure or model request was authorized. These are not C7 completion or C8 acceptance.** |
| C8 — Obtain author acceptance and hand off to M2 | Lead | Remaining in-scope C0–C6 checks, CHAT-45, save/recovery/Undo, and Resources critique; checklist below | Present the exact authoring candidate and remaining in-scope gaps to @sabbour under the 2026-11-13 scope decision. Update criterion states only from evidence and record the explicit closeout decision and M2 authorization. | **Accepted with known gaps on 2026-11-16.** Ahmed Sabbour explicitly authorized M2. The [C8 decision](#c8-acceptance-actions) names the checks that remain open for later retest. C7 and video retain their deferred milestones. |

**C3 review-state follow-up:** Quality's `6d75` review found that the smoke used a button selector for “Mark reviewed” and identified two renderer state issues: marking an edition Reviewed saved a replacement project without rerendering, and changing a Reviewed edition back to Draft did not re-enable Edition actions. Parent review passed on Experience renderer SHA `F2FD3B8FE3F86D085BC81E519DACEE5767EA7AA241AC715BAD2C414BA7859193` (handoff `DEEA80D2`). The first full run and the later corrected rerun are recorded below; neither completes the C3 contract.

Parent review passed on smoke SHA `3E1307ED40AC9C88F8EFA65DC68B6800E087C7EF4CF033DFEDB36E78A8B433DE` at unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`. One `npm run build` exited 0. The single `node scripts\electron-smoke.mjs` run exited 1 at `src\main\electron-smoke.ts:1470` (`dist\main\index.js:45942:25`): the “Reviewed” menu item was present, but the disabled-state assertion received `undefined`. `evaluate()` wraps its body in a function; the new body had no `return`, so the assertion did not measure the item's `aria-disabled` state. The saved `reviewState` check and visible review-note check passed. The run also passed the C5 external-SVG rejection/no-network/no-retention checkpoint. It did not reach menu close, reference/story reset checks, second-edition checks, or C3 cross-edition assertions. Commands, timestamps, logs, exits, and pre/post source, package, Electron, and seven-file `dist` identities are in `test\artifacts\c3-review-state-full-run-20261106T0239-391e53b9`; smoke screenshots are in `test\artifacts\smoke-18068-1793961651120`. No source patch or retry followed that first run; the later approved correction is recorded below. C3 and full C5 acceptance remain open; native, package, C8, M1, and M1b status stays separate.

After parent approval of the one-token `return ` correction, the source-extracted wrapper check showed that the old body returns `undefined` and the corrected body returns `{ ariaDisabled: "true", disabled: false }` under a minimal fake DOM. This checks wrapper return behavior only. Syntax, typecheck, diff-check, and exact-token reconstruction passed. One `npm run build` on smoke SHA `AE61373F89C6EF8FFA66C3316265083034E70907595FAF7E13277AEEA5D70006` at unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa` exited 0. The one full `node scripts\electron-smoke.mjs` run exited 1 while waiting for “Edition actions menu close” (`src\main\electron-smoke.ts:1477`; bundled `dist\main\index.js:45949:3`). The menu-state assertion passed with `aria-disabled="true"` and native disabled `false`; the saved review state and visible review note passed. The run also passed the C5 external-SVG rejection/no-network/no-retention checkpoint. It did not reach reference/story reset checks, second-edition checks, or C3 cross-edition assertions. Commands, exits, timestamps, identities, and wrapper self-check are in `test\artifacts\c3-review-state-return-fix-20261106T0246-391e53b9`; screenshots are in `test\artifacts\smoke-14112-1793962194510`. No retry or source patch followed this run. C3 and full C5 acceptance remain open; native, package, C7, C8, M1, and M1b status stays separate.
After approval of the menu-dismissal test correction, source reconstruction from prior SHA `AE61373F89C6EF8FFA66C3316265083034E70907595FAF7E13277AEEA5D70006` passed; typecheck and source diff-check passed. Installed Fluent `@fluentui/react-menu` 9.25.8 sets `open: !open` on trigger click and includes `triggerRef` in its click-outside refs. This static source evidence is not live dismissal proof. One `npm run build` on smoke SHA `348142EB037D81FB227C83D3E5DAD152EC293551F6F98195ABE67AFCF5502E4F` at unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa` exited 0. The one full `node scripts\electron-smoke.mjs` run exited 1 while waiting for enabled `.component-ref-details summary` at `src\main\electron-smoke.ts:1584` (`dist\main\index.js:46057:3`) during the second-edition reference-details step. The run passed the live Edition actions menu-close wait, saved review-state and disabled-menu-item checks, reference unlink/relink and action-edit review-reset checks, and the C5 external-SVG rejection/no-network/no-retention checkpoint. It did not reach the cross-edition C3 assertions or later C5 preview checks. Logs, exits, timestamps, source manifests, and hashes are in `test\artifacts\c3-reviewed-menu-dismissal-20261106T0255-391e53b9`; smoke screenshots are in `test\artifacts\smoke-3336-1793962751722`. No retry or source patch followed. C3 and full C5 acceptance remain open; native, package, C7, C8, M1, and M1b status stays separate.

After parent review of smoke SHA `154DCA965849B99C390564BF6BF162F7DD82AA38779BDDB0EA05C5DECB5BB315`, the frozen-source check passed. One `npm run build` exited 0; one full `node scripts\electron-smoke.mjs` run exited 1. The run passed the C5 external-SVG rejection/no-network/no-retention checkpoint and the M1 checks: Pack detail/status UI was absent, the saved second-edition narration matched, and its fresh cue had no `componentRef`. It then timed out waiting for `edition cue selection control` at `src\main\electron-smoke.ts:1628` (`dist\main\index.js:46099:3`). The cross-edition C3 assertions and later C5 preview checks did not run. Commands, exits, timestamps, pre/post source, package, Electron, and seven-file `dist` identities, and matching source manifests are in `test\artifacts\c3-pack-ui-smoke-run-20261106T0311-391e53b9`; screenshots are in `test\artifacts\smoke-41716-1793963530233`. No source patch or retry followed. C3 and full C5 acceptance remain open; native, package, C8, M1, and M1b status stays separate.

After the parent-approved smoke correction (source SHA
`71EB8737886A5208CB9AD2178BDE8D2AFB20777798F881DD641A454BD6FD1C44`; HEAD
remained `391e53b9d3318270af85db4f1891d5372faaeffa`), the source-extracted
check confirmed that both old `waitFor` conditions raised `SyntaxError`
through the actual `waitFor`/`evaluate` wrapper. The corrected conditions, all
seven current `waitFor` conditions, and four `evaluate` bodies parsed with
representative IDs. The check did not run DOM code. `npm run build` exited 0.
The single `node scripts\electron-smoke.mjs` run exited 1 while waiting for
`description-only chat message` (`dist\main\index.js:46271:3`). It passed the
C5 external-SVG rejection/no-network/no-retention checkpoint, M1 Pack-UI
absence and saved-cue checks, and keyboard open/select/edit/save/close checks.
It did not reach cross-edition C3 assertions or later C5 preview checks.
Runtime, source, package, Electron, and seven-file `dist` identities, command
logs, and the embedded-script check are in
`test\artifacts\c3-keyboard-cue-embedded-return-correction-20261106T0325-391e53b9`;
the screenshot output is in
`test\artifacts\smoke-11548-1793964594674`. No retry or patch followed. C3
and full C5 acceptance remain open; native, package, C7, C8, M1, and M1b
status stays separate.

After the parent-approved description-only progress-count correction (smoke
source SHA `4501FA60B0E6C665EC9F6AE8A6BCFD6695CC0B5ACDAE3C66FAFE679D5A36F41E`;
HEAD remained `391e53b9d3318270af85db4f1891d5372faaeffa`), the source-extracted
check used the actual `waitFor` and `evaluate` wrappers. With synthetic counts
(8 total messages, 7 non-progress messages, 4 user messages, 1 progress
status), the old condition was false and the corrected condition was true.
This was not GUI evidence. One `npm run build` exited 0. The single
`node scripts\electron-smoke.mjs` run exited 1 with
`AssertionError [ERR_ASSERTION]` (`false !== true`) at
`dist\main\index.js:46290:25`. It passed the C5 external-SVG rejection,
no-network, and no-retention checkpoint; the M1 Pack-UI absence and saved-cue
checks; and keyboard open/select/edit/save/close checks. It progressed beyond
the description-only message wait and stopped before the cross-edition C3
assertions and later C5 preview checks. No cause was established. Commands,
logs, exits, timestamps, and pre/post source, package, Electron/Playwright, and
seven-file `dist` identities are in
`test\artifacts\c3-description-progress-count-full-run-20261106T0340-391e53b9`;
the wrapper check is in
`test\artifacts\c3-description-progress-count-fix-20261106T0340-391e53b9`;
the smoke output is in `test\artifacts\smoke-28816-1793965258402`. No retry or
source patch followed. C3 and full C5 acceptance remain open.

After parent review of the five smoke-only lock and empty-state corrections,
the frozen source SHA was `E10E3F56049C025D2FA9E5AC16F2F1EE458D5C692473648BFC4A60EB2E4F2C8A`;
HEAD remained `391e53b9d3318270af85db4f1891d5372faaeffa`. One `npm run build`
exited 0. The single `node scripts\electron-smoke.mjs` run exited 1 with
`Timed out while waiting for deferred generation.` (`dist\main\index.js:46251:3`; wait helper
`dist\main\index.js:49849:9`). The reported state was
`{"notice":"Edition marked as reviewed and saved.","project":"Electron Smoke Project","save":"Saved at 4:09:45 AM","dialogs":[],"sidebarInert":true}`.
Before that stop, the run passed the C5 external-SVG rejection/no-network/no-
retention checkpoint, M1 Pack-UI absence and saved-cue checks, and keyboard
open/select/edit/save/close checks. It did not reach any of the five corrected
generation lock/empty-state assertions or cross-edition C3 assertions, and it
did not run later C5 preview checks. The earlier targeted response-contract
selector remains 19/19 historical evidence and was not rerun; this run adds no
evidence for the C3 payload, ID-bound mention, ambiguity, dirty/stale/failure/
replay, or single/whole-batch Apply/Undo cases. The stop cause is unknown.
Pre/post source, test, package, Electron/Playwright, and seven-file `dist`
identities and run logs are in
`test\artifacts\c3-description-progress-assertions-full-run-20261106T0408-391e53b9`;
the smoke output is in `test\artifacts\smoke-42852-1793966966531`. No retry or
source patch followed. C3 and full C5 acceptance remain open.

After parent review of smoke SHA
`B4E493150221FD052375FB81BC241512F7278A8C77C66A5C125DCDBCEE85133A` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, one `npm run build`
exited 0. The single `node scripts\electron-smoke.mjs` run exited 1 with
`Timed out while waiting for draft ready to review.` (`dist\main\index.js:46320:3`;
wait helper `dist\main\index.js:49839:9`). Before that stop, the first
`markEditionReviewed` call completed its success-notice, badge, save-state,
retry-hidden, and saved/non-pending autosave checks. The run also passed the
description-only pending-lock and blocked-edit checks, the C5 external-SVG
rejection/no-network/no-retention checkpoint, M1 Pack-UI and saved-cue checks,
and keyboard open/select/edit/save/close checks. It did not reach the later
discard/failure/late-result/Apply checks or the second review helper. It did
not reach cross-edition C3 assertions or later C5 preview checks. The earlier
targeted response-contract selector remains 19/19 historical evidence and
was not rerun; this run adds no evidence for cross-edition payloads,
ID-bound mentions, ambiguity, dirty/stale/failure/replay, or single/whole-batch
Apply/Undo. The timeout cause is unknown. Pre/post source, test, package,
Electron/Playwright, and seven-file `dist` identities and logs are in
`test\artifacts\c3-mark-reviewed-save-boundary-full-run-20261106T0423-391e53b9`;
the smoke output is in `test\artifacts\smoke-29060-1793967828885`. No retry or
source patch followed. C3 and full C5 acceptance remain open.

After parent review of smoke source SHA
`0A8AB88DFC93F578E44A4B677A60652C2EBFC125D6A8C4A7CC8CAAB00AC9210F` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The one `node scripts\electron-smoke.mjs` run exited 1
at `[electron-smoke renderer] SyntaxError: Unexpected token 'const'`;
the wrapper reported `Electron smoke exited with code 1` at
`scripts\electron-smoke.mjs:245`. Before the stop, the run passed the
external-SVG rejection/no-network/no-retention checkpoint, M1 Pack-UI and
saved-cue checks, and keyboard open/select/edit/save/close checks. It did not
complete the first review-save helper or reach description-generation or
cross-edition C3 assertions. Later C5 preview checks did not run. The existing
targeted response-contract selector remains 19/19 historical evidence and
was not rerun. The offline source-extracted fixture proof at
`test\artifacts\c3-description-fixture-schema-source-20261106T0430-391e53b9`
confirmed the baseline's two missing-field errors and that the corrected
response passes the strict schema and real normalizer while preserving the
stored story. This is fixture evidence, not GUI or C3 acceptance. Pre/post
source, runtime, package, test, and seven-file `dist` identities, logs, and
the actual smoke output are in
`test\artifacts\c3-description-fixture-schema-full-run-20261106T0436-391e53b9`
and `test\artifacts\smoke-36036-1793968656075`. No retry or source patch
followed. C3 and full C5 acceptance remain open.

The source SHA `0A8AB88DFC93F578E44A4B677A60652C2EBFC125D6A8C4A7CC8CAAB00AC9210F`
run above was the latest at the time of that note. After parent approval of
the two IIFE wrappers, the next run used smoke SHA
`5E22580A0BFB2EC3801E3E4B1975B168B34A033892366A48F047F605B10D2FFB` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`. The source-extracted
proof parsed all 88 embedded scripts: the baseline had exactly two syntax
errors in those conditions, and the corrected source had none. Six semantic
cases for each condition passed. TypeScript parsing, `npm run typecheck`, and
`git diff --check -- src\main\electron-smoke.ts` passed.

The one `npm run build` exited 0. The one
`node scripts\electron-smoke.mjs` run exited 1 at the first recorded assertion,
`false !== true` in `runElectronSmoke` (`dist\main\index.js:46390:25`); the
wrapper exited at `scripts\electron-smoke.mjs:245`. The smoke had logged
`Smoke generation failure.` No cause analysis or retry followed. Before the
stop, it passed the C5 external-SVG rejection checkpoint, M1 Pack-UI and
saved-cue checks, and the keyboard open/select/edit/save/close flow while
Copilot was unavailable. It also passed the first corrected draft-proposal
review condition. The keyboard flow is the only named C3 acceptance case
logged as passed. The stale-candidate review condition and cross-edition
assertions did not run. The historical 19/19 response-contract selector was not rerun;
this run adds no evidence for cross-edition request/result and optional-
reference payloads, ID-bound mentions, ambiguity, dirty/stale/failure/replay,
or single/whole-batch Apply/Undo. Commands, exits, pre/post identities, and
tool hashes are in
`test\artifacts\c3-embedded-script-parse-full-run-20261106T0445-391e53b9`;
the actual smoke output is in
`test\artifacts\smoke-14808-1793969572158`. No source patch followed. C3 and
full C5 acceptance remain open. This does not claim native, package, author,
or milestone acceptance.

After parent review of provider-error smoke SHA
`E3A4DA193299B44ED1CB88286E07365651A368BFC0C1286F101C94E5B1EADC9D` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:1986` (`dist\main\index.js:46482:25`): the
assertion “The refreshed comparison must show the saved manual edit as Before.”
returned false. The wrapper exited at `scripts\electron-smoke.mjs:245`.
Before the stop, the description-provider failure notice checks passed with
the generic message, error state, and no raw cause. The smoke also passed the
C5 external-SVG rejection checkpoint, M1 Pack-UI and saved-cue checks, and
the keyboard open/select/edit/save/close flow while Copilot was unavailable.
It did not reach the chat-send provider-error notice or failed-card checks, or
the cross-edition C3 assertions. The historical 19/19 response-contract
selector was not rerun. Commands, exits, timestamps, three identity
snapshots, and logs are in
`test\artifacts\c3-provider-error-full-run-20261106T0510-391e53b9`; the
actual smoke output is in `test\artifacts\smoke-15616-1793970637815`. No
retry or source patch followed. C3 and full C5 acceptance remain open. No
native, package, author, or milestone acceptance is claimed.

After parent review of smoke source SHA
`3427E928BD23C3A7E26FD2B92E5945D27F53AD11873DD7115E2E073BAF3ED456` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:2040` (`dist\main\index.js:46538:25`), where the
post-Apply view assertion received `undefined` instead of `true` after the
smoke observed “Story changes applied and saved.” The runner exited at
`scripts\electron-smoke.mjs:245`. Before the stop, the exact refreshed
two-row comparison and no-write-after-first-stale-Apply checks passed. The
failed-candidate-save recovery checks passed, and the second Apply reached its
saved notice. The later review-state, Undo, chat-send, and cross-edition
assertions did not run. The historical 19/19 response-contract selector was
not rerun. Commands, exits, timestamps, three 24-entry identity snapshots,
identity comparison, and logs are in
`test\artifacts\c3-stale-comparison-full-run-20261106T0524-391e53b9`; the
actual smoke output is in
`test\artifacts\smoke-16892-1793971726411`. No retry or source patch
followed. C3 and full C5 acceptance remain open. No native, package, author,
or milestone acceptance is claimed.

After parent approval of smoke source SHA
`3CD20AA5FAC8B0CE3486A886629B7FD8F4E9577DB214B65838B15A5352A2ECE4` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:2120` (`dist\main\index.js:46613:3`): it timed out
while waiting for `reference removal`, with diagnostic
`{"notice":"","project":"Electron Smoke Project","save":"Saved at 5:39:55 AM","dialogs":[],"sidebarInert":false}`.
The runner exited at `scripts\electron-smoke.mjs:245`. Before the stop, the
smoke logged that deferred generation, discard/failure safety, stale
comparison refresh, second Apply, and review-state saves passed. It reopened
saved YAML and reopened a saved Draft. The later cross-edition batch and
single-target Apply/Undo assertions did not run. The historical 19/19
response-contract selector was not rerun. Commands, exits, timestamps, three
24-entry identity snapshots, identity comparison, and logs are in
`test\artifacts\c3-post-apply-return-smoke-correction-20261106T0536-391e53b9`;
the actual smoke output is in
`test\artifacts\smoke-29796-1793972370232`. No retry or source patch
followed. C3 and full C5 acceptance remain open. No native, package, author,
or milestone acceptance is claimed.

After parent approval of smoke source SHA
`0CCB83CD42A8935BE33E3B9E857D46EF02E1A1BB12F7237A5C760262D8FCDD7A` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:2145` (`dist\main\index.js:46647:3`) while
waiting for the `Project actions` → `Undo` menu item. The diagnostic showed
notice `Reference removed. Changes are saved automatically.`, project
`Electron Smoke Project`, save state `Saved at 6:11:37 AM`, no dialogs, and
`sidebarInert=false`.
Before the stop, the smoke logged that deferred generation, discard/failure
safety, stale comparison refresh, explicit second Apply, and review-state
saves passed; it reopened saved YAML and a saved Draft. The later
cross-edition batch and single-target Apply/Undo assertions did not run. The
historical 19/19 response-contract selector was not rerun, so this run adds
no cross-edition acceptance pass. Commands, exits, timestamps, three
27-entry identity snapshots, identity comparison, and logs are in
`test\artifacts\c3-reference-removal-harness-fix-20261106T0550-391e53b9\integrated-run-20261106T0606-391e53b9`;
the actual smoke output is in
`test\artifacts\smoke-16168-1793974270074`. Post-build and post-run
identities match; the run recorded zero owned smoke processes and zero
workspace Electron processes. No retry or source patch followed. C3 and full
C5 acceptance remain open. No native, package, author, or milestone
acceptance is claimed.

After parent approval of renderer source SHA
`3BA11D11D65711AE988DA1D6122FBE5AC050500E87DB2C8F77984339A668754A` and
history-menu test SHA
`0EDBF9396BCE682896C01C15626906C68A250BF1FFB7A403CCD7ABDC1CFAD020`, with
smoke source SHA
`0CCB83CD42A8935BE33E3B9E857D46EF02E1A1BB12F7237A5C760262D8FCDD7A` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the single
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:2151` (`dist\main\index.js:46650:25`).
The held-save checks passed: the saved metadata and exact media bytes stayed
intact while the save was held; after save, metadata no longer named the
reference and the bytes remained intact. The smoke then opened the real
`Project actions` → `Undo` menu item and saved, but the saved-project check
returned `undefined` instead of the expected imported-media reference
(`445b97e3-e022-4430-996c-0c24e20881b4`). The editor Undo assertion failed;
Redo did not run. The later cross-edition batch and single-target Apply/Undo
assertions did not run, and the historical 19/19 response-contract selector
was not rerun. This run adds no cross-edition acceptance pass.
Commands, exits, timestamps, three 28-entry identity snapshots, and logs are
in `test\artifacts\c3-project-menu-integrated-run-20261106T0627-391e53b9`;
the actual smoke output is in
`test\artifacts\smoke-21204-1793975368262`. The workspace screenshot
`m1-authoring-workspace.png` predates the failure and shows the separate chat
`Undo changes` control; it does not show Project actions or prove editor Undo.
No failure-time screenshot was produced. Source hashes stayed fixed from
pre-build through post-run; only `dist\renderer\index.js` changed in the
build, and all 28 post-build and post-run hashes match. The run ended with
zero owned smoke processes and zero workspace Electron processes; its
fixture workspace is absent. No retry or source patch followed. C3 and full
C5 acceptance remain open. No native, package, author, or milestone
acceptance is claimed.

After parent approval of smoke source SHA
`1E0F8BAE9CBEFC6D92AF1B4698D7C708529C33F88CCF7877DDC760A29248CCD4` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:2249` (`dist\main\index.js:46762:3`), while
waiting for `late-result proposal review`; `waitFor` timed out at
`dist\main\index.js:49947:9`. After the real **Review changes** click, the
smoke did not observe a Changes summary that starts with `Proposed` and a
`Discard` action. The final diagnostic was notice `""`, project
`Electron Smoke Project`, save state `Saved at 6:52:44 AM`, no dialogs, and
`sidebarInert=false`. No cause was inferred.

Before the stop, the smoke passed saved-story and review-state checks, the
linked-reference deletion guard, exact imported-media bytes through real
editor Undo/Redo, and final-link removal. The C3 cross-edition assertions did
not run. This run adds no evidence for the exact `{message, editions}` request
and `{editions}` result, the legacy single-edition request, selected-Reference
payloads, ID-bound mentions, ambiguity, C3-specific dirty/stale/failure/
replay cases, or guarded single- and whole-batch Apply/Undo. The historical
19/19 response-contract selector was not rerun. Commands, exits, timestamps,
three 28-entry identity snapshots, identity comparison, and logs are in
`test\artifacts\c3-reference-removal-undo-polling-full-run-20261106T0649-391e53b9`;
the actual smoke output is in
`test\artifacts\smoke-35064-1793976736949`. All 28 post-build and post-run
hashes match; only `dist\main\index.js` changed from pre-build to post-build.
The run ended with zero owned smoke processes and zero workspace Electron
processes, and its fixture workspace is absent. No failure-time screenshot
was produced. No retry or source patch followed. C3 and full C5 acceptance
remain open. No native, package, author, or milestone acceptance is claimed.

After parent approval of smoke source SHA
`F5F58CBB99DD8F61A12DC8227082B745441EA54B466DA593DAC8E69C66C8FFFD` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:2532` while waiting for `chat send failure`; the
mock rejection began at line 2529. The runner reported
`dist\main\index.js:47064:3`, and `waitFor` reported
`dist\main\index.js:49977:9`. The final diagnostic was notice
`"Sending the message and saved story…"`, project `Electron Smoke Project`,
save state `Saved at 7:21:18 AM`, no dialogs, and `sidebarInert=false`. The
expected failure notice did not appear. No cause was inferred.

Before the stop, the smoke passed the C5 external-SVG rejection check, M1
Pack-UI and saved-cue checks, keyboard editor checks, deferred generation and
Apply/Undo checks, saved-story and review-state checks, and exact imported
media bytes through editor Undo/Redo. The corrected late-result check also
passed: Edition 2 was the saved target; the real diff was non-empty; an
Edition 3 navigation attempt during the held request kept Edition 2 active;
the proposal card and Review changes view named Edition 2; and Discard left
the saved project unchanged.

The run stopped before the C3 cross-edition fixture at
`src\main\electron-smoke.ts:2935`. It adds no evidence for the exact
then-current request `{message, editions}` and result `{editions}`, the legacy single-
edition request, selected-Reference payloads, ID-bound mentions, ambiguity,
C3 dirty/stale/failure/replay checks, or guarded single- and whole-batch
Apply/Undo. The historical 19/19 response-contract selector was not rerun.
The later C5 preview checks did not run. C3 and full C5 acceptance remain
open; no milestone or author acceptance is claimed.

Commands, exits, timestamps, three 28-entry identity snapshots, identity
comparisons, and logs are in
`test\artifacts\c3-late-result-full-run-20261106T0718-391e53b9`; the actual
smoke output is in `test\artifacts\smoke-19140-1793978449436`. All 28
post-build and post-run hashes match; only `dist\main\index.js` changed from
pre-build to post-build. The run ended with zero owned smoke processes and
zero workspace Electron processes, and its fixture workspace is absent. No
failure-time screenshot was produced. No retry or source patch followed.

After parent approval of renderer source SHA
`88B7BF92D410046ADD7EBA516BFE51CF423D05B87C97D801BCF65D1011A4CD9F` and
renderer error-test SHA
`05EB7703276CC4A949AA245BDE09E5BC5CEC46FED78CB6886D898F0641B26501`, with
smoke source SHA
`F5F58CBB99DD8F61A12DC8227082B745441EA54B466DA593DAC8E69C66C8FFFD` at
unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:2658` (`dist\main\index.js:47143:25`). The
earlier wait for `chat send failure` completed. The next chat visual
assertion failed: it expected the local Copilot mark and a flat transcript,
but found no Copilot icon, a visible user-message background, and
right-aligned text. No cause was inferred.

Before the stop, the smoke passed deferred-generation discard/failure safety,
stale comparison refresh, explicit second Apply, and review-state saves. It
reopened saved YAML and a saved Draft. The linked-reference guard passed;
editor Undo/Redo retained the exact imported-media bytes, and final-link
removal passed. The corrected late-result check also passed: the saved target
was Edition 2, the real diff was non-empty, the held request kept Edition 2
selected despite an Edition 3 navigation attempt, the proposal and Review
changes view named Edition 2, and Discard left the saved project unchanged.

The run stopped before the C3 cross-edition fixture at
`src\main\electron-smoke.ts:2935`. It adds no evidence for the exact
then-current request `{message, editions}` and result `{editions}`, the legacy
single-edition request, selected-Reference payloads, ID-bound mentions,
ambiguity, C3 dirty/stale/failure/replay checks, or guarded single- and
whole-batch Apply/Undo. The historical 19/19 response-contract selector was
not rerun. The later C5 preview checks did not run. Commands, exits,
timestamps, three 28-entry identity snapshots, identity comparison, and
logs are in
`test\artifacts\c3-renderer-send-notice-full-run-20261106T0740-391e53b9`;
the actual smoke output is in
`test\artifacts\smoke-33592-1793979672569`. Only
`dist\renderer\index.js` changed from pre-build to post-build; all 28
post-build and post-run hashes match. The run ended with zero owned smoke
processes and zero workspace Electron processes, and its fixture workspace
is absent. No retry or source patch followed. C3 and full C5 acceptance
remain open. No native, package, author, or milestone acceptance is claimed.

After parent approval of smoke source SHA
`55F21B2B3BE271A595CC0F5C8DFF96AA1D20C4C42D3F81658562A2E21DDB23EF`,
renderer SHA
`88B7BF92D410046ADD7EBA516BFE51CF423D05B87C97D801BCF65D1011A4CD9F`,
renderer error-test SHA
`05EB7703276CC4A949AA245BDE09E5BC5CEC46FED78CB6886D898F0641B26501`,
and chat UI spec SHA
`83F04943199864C0D875DFAD7388C008FF012549FF90040FDF4E09351F3C2C32`,
at unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`, the one
`npm run build` exited 0. The single full
`node scripts\electron-smoke.mjs` run exited 1 at
`src\main\electron-smoke.ts:2661` (`dist\main\index.js:47218:3`), while
waiting for `editor-local story diff`. `waitFor` reported at
`dist\main\index.js:49973:9`. The diagnostic was
`{"notice":"Review the proposed changes in the edition editor.","project":"Electron Smoke Project","save":"Saved at 8:07:23 AM","dialogs":[],"sidebarInert":false}`.
No cause was inferred.

The corrected chat visual assertion at line 2654 passed. It found no
per-message mark or generic bot, a transparent assistant message with no
border, and a visible right-aligned user bubble. The unavailable-microphone
label and compact composer also matched. The separate local Copilot
status-mark and readiness check earlier in the smoke remained unchanged and
passed.

Before the stop, the smoke passed deferred-generation discard/failure safety,
stale comparison refresh, explicit second Apply, review-state saves, saved
YAML and Draft reopen, linked-reference protection, exact media bytes through
editor Undo/Redo, final-link removal, and the corrected late-result target
binding and Discard check. The C3 cross-edition fixture at
`src\main\electron-smoke.ts:2935` did not run. Exact cross-edition request
and result payloads, the legacy single-edition request, selected-Reference
payloads, ID-bound mentions, ambiguity, C3 dirty/stale/failure/replay checks,
and guarded single- and whole-batch Apply/Undo remain without evidence from
this run. The historical 19/19 response-contract selector was not rerun.
C3 and full C5 acceptance remain open; no author or milestone acceptance is
claimed.

Commands, exits, times, and three 29-entry identity snapshots are in
`test\artifacts\c3-chat-visual-integrated-run-20261106T0803-391e53b9`; the
smoke output is in `test\artifacts\smoke-23420-1793981208782`. The 29 entries
cover 22 frozen inputs and 7 emitted files. All 29 hashes matched across the
three snapshots, and repository status was unchanged. Run-owned process IDs
and cleanup evidence are in
`test\artifacts\c3-chat-visual-integrated-run-20261106T0803-391e53b9\process-lifecycle-verification.txt`.
The fixture
`test\.electron-smoke-workspace-23420-1793981208782` is absent, and all
run-owned process IDs ended. Four same-runtime Electron PIDs were present
before and after build but absent after the run. No process was manually
stopped; the cause is unknown. No retry or source patch followed.

**Source-only fixture update since that run:** From the reviewed smoke source SHA-256 `55F21B2B3BE271A595CC0F5C8DFF96AA1D20C4C42D3F81658562A2E21DDB23EF`, `src\main\electron-smoke.ts` now covers the exact fake batch `{message, editions}` result, deterministic top-level message deltas, pending/partial/completed and reopened history, visible Changes review, saved-item navigation, and the direct scrollable mention list. Its current SHA-256 is `49453A8578FCD83C60A36433F56D549765EE2C9D3054D57E8E204DA1312999BB`. The offline proof at `test\artifacts\c3-smoke-sourceproof-20261106T091947-391e53b9\proof-output.txt` parsed 92 embedded `evaluate`/`waitFor` scripts in the C3/chat-review/mention groups. It ran the actual wrappers with deterministic DOM fixtures and positive and negative controls for exact Changes data, saved editor selection, stream states and reopened history, mention selection and list bounds, focus, active-pane Apply, and responsive overflow. `npm run typecheck -- --pretty false` passed. `npx tsx --test test\chat-stream.test.ts` passed 10/10. `git diff --check` passed. Parent review accepted the current smoke source and roadmap. One `npm run build` ran at 2026-11-06T09:43:12-08:00 and exited 0. One full `node scripts\electron-smoke.mjs` run ran at 2026-11-06T09:46:59-08:00 and exited 1. It stopped at `src\main\electron-smoke.ts:2792` (`dist\main\index.js:47326`): the selected tab was `Changes2`, but the smoke expected `Changes`; the target edition, Changes page, summary, and both before/proposed entries matched. Later Open in editor/focus return, single chat Apply/Undo, whole-batch and one-target Reference Apply/Undo, direct mention-list, and responsive assertions did not run. The 37-entry capture (30 inputs, 7 emitted files) passed before build, after build, and after run; inputs were unchanged, and emitted files were unchanged after build. Evidence: `test\artifacts\c3-cross-edition-frozen-run-20261106T0938-391e53b9`. The fixture marker was valid and the fixture is absent; all six run-owned PIDs exited. No retry or patch followed. C3 and all cross-edition acceptance criteria remain open. CHAT-41 inline/order differences and Next/Previous remain unmet.

**Source-only Changes badge correction (parent-accepted; run evidence follows):** The current smoke source SHA-256 is `6B63A40A78247833548C285D4878A678DC185B5C61796EC77E712B15928F7774`. The Changes review reads its label from `.canvas-tab-label` and its separate badge from `.changes-count`. The two-change review expects `2`; the four-change C2 review expects `4`, including after canvas reopen. The new proof at `test\artifacts\c3-smoke-badge-sourceproof-20261106T0954-391e53b9\proof-output.txt` ran 95 extracted `evaluate` and `waitFor` scripts. It modeled buttons with full text `Changes2` and `Changes4`, and separate label and count elements. Wrong labels, wrong counts, and the old full-button-text read failed as expected. The proof, targeted typecheck of `src\main\electron-smoke.ts`, and `git diff --check` passed. The full `npm run typecheck -- --pretty false` run failed at `test\reference-browser-renderer.test.ts:365` with a `setTimeout` type mismatch; that file is outside this change. The parent accepted this correction. The frozen build and single full fixture run are recorded below; the run failed before the later cross-edition assertions. C3 and cross-edition acceptance remain open.

**Integrated fixture run after the accepted badge correction (C3 remains Planned):** The candidate used smoke source SHA-256 `6B63A40A78247833548C285D4878A678DC185B5C61796EC77E712B15928F7774`, renderer SHA-256 `817C91BF20A4AF42FFE1F4C6601EE7E30379245EEADD9A97B483F7DF4EEBF934`, Fluent SHA-256 `AD3BB29B27D9DD7F120E977FCAE7E296B90FBC103983CF8E205F96D7CF852908`, and chat-spec SHA-256 `8AAD600314B90445B00AA6F4F0F0A97BBC0628F589166F5E82716C36999288DD`, at unchanged HEAD `391e53b9d3318270af85db4f1891d5372faaeffa`. One `npm run build` exited 0 at 10:14:30–10:14:32 Pacific. The accepted freeze held 37 entries (30 inputs and 7 emitted files). The one full `node scripts\electron-smoke.mjs` run at 10:21:22–10:22:02 exited 1. Before the stop, the fake single-edition chat request and streaming/completed response checks passed. The smoke also verified the exact Edition 2 Changes view: target edition, `Changes` label, count `2`, summary, and both saved/proposed fields. The first failure was `src\main\electron-smoke.ts:2804` (`dist\main\index.js:47362:3`): the pointer helper measured the Open in editor target at `117.53125x31.33333396911621`, below its `32x32` minimum, and stopped before the click. The strict cross-edition `{message, editions}` request/result, ID-bound mentions, later Apply/Undo checks, reopened history, and direct scrollable mention-list assertions did not run. The separate post-run freeze check passed: all 37 entries match the post-build snapshot, with HEAD, branch, and Git status unchanged. Cleanup passed: all six run-owned PIDs exited; the owned fixture and all fixture paths are absent. Build evidence is in `test\artifacts\c3-cross-edition-build-20261106T1011-391e53b9`; run logs, identities, analysis, and cleanup are in `test\artifacts\c3-cross-edition-full-run-20261106T1019-391e53b9`; 12 screenshots are in `test\artifacts\smoke-26636-1793989282873`. `run-result.txt` and `identities-after-run.txt` include the smoke exit in their combined FAIL; `postrun-freeze-verification.json` records the separate identity-only PASS. No retry or patch followed. C3 and all cross-edition acceptance remain open. CHAT-41 inline/order differences and Next/Previous remain unmet.

#### C8 acceptance actions

**Author decision — 2026-11-16:** Ahmed Sabbour accepted C8 with the following
known gaps and explicitly authorized the team to start M2:

- **Save/recovery/Undo OS-level check:** Alt+F4 while the status reads
  **Saving…** remains open.
- **CHAT-45 voice retest:** The voice retest remains open.
- **Integrated authoring and Resources:** The remaining integrated authoring
  and non-video resource/model checks remain open.
- **Resources fixes:** User retest of the 10 Resources-screen fixes saved at
  `e8c2462` remains open. The app has not been rebuilt for that retest.

The author plans to retest later. These gaps remain open, not passed checks.
All M2 acceptance criteria remain **Planned**. Apply the M2.1 contract gates
to each dependent part of M2.

Keep the following actions with their owning packages for the later retest:

1. Complete CHAT-45 voice engine/setup, cleanup, and device checks. Voice
   stays in this closeout; a disabled microphone does not complete it.
2. Verify current save/recovery/Undo behavior and the remaining in-scope
   authoring checks against the exact candidate. Keep older results tied to
   the source they tested.
3. Run the Resources Impeccable critique and present its findings. Resolve
   the findings or obtain the author's acceptance of the remaining gaps.
   Keep non-video intake/model checks, native Explorer clipboard/drop, and
   annotation-dialog checks in scope. Obtain separate authorization for any
   live selected-model DOCX checks; a scope exception does not verify support
   or authorize Send.
4. Present the current authoring evidence and the deferred C7/video boundary
   during retest. Keep session-owned canvases/activity, skills, and marketplace
   at their existing follow-on boundaries.

C7 final package verification, including packaged reopen/save and
drag/Snap/double-click/Alt+F4, now belongs to M4/M5 delivery. C5 video intake,
quality/rights, and end-to-end story use now belong alongside M2.4b/M4.1.
These deferred checks remain open and are not C8 prerequisites.

The author's C8 acceptance and M2 authorization are recorded above. Package
and fixture evidence retain their recorded scope.

Tests for a work package remain part of that package. Final application-package
verification in C7 is deferred to delivery. A decision may unblock
one route without unblocking another: for example, safe text intake does not
establish Word or video comprehension.

#### Decisions that block specific steps

| Decision | Accountable owner | Required resolution and blocked step |
| --- | --- | --- |
| D1 — Cross-edition request and Apply boundary | Lead | The accepted bounded D1 contract now requires a strict batch `{message, editions}` result, with Markdown `message` limited to 16,000 characters. The exact history-free request, whole-batch validation and atomic Apply/Undo, mention binding, and dirty/stale rules are unchanged. The wider ADR 0008 and chat revision remain Proposed; C3 implementation acceptance remains Planned. |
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
| F1 — Real session-owned canvases and activity | Integrations | First resolve ADR 0008's isolated-request versus owner-session boundary without implicit history. Then implement the registered SDK bridge and real event/identity tracking. Test type/provider/instance/owner/domain separation, typed bidirectional actions, reconnect/restore, conflicts, no LLM turn on local edits, and no fabricated graph/progress. Activity appears only with real delivered event data. **Proposed; Lead's read-only SDK audit `cf61` verified that installed SDK 1.0.28 provides `createCanvas`/Canvas registration and `session.rpc.canvas` list, listOpen, open, close, and action.invoke APIs, plus events and recovery for the existing CHAT-50 transport. The audit found no parallel custom Canvas transport. Renderer/IPC/metadata/approval/save remain app-owned boundaries. The current F1 adapter is a source candidate undergoing acknowledgment correction, not a native-accepted adapter; `requestCanvasRenderer:false` and blanket tool exclusions disconnect the owner session. F1 remains Proposed, acceptance Planned, and runtime work blocked and unverified.** |
| F2 — Four bundled, default-enabled skills | Integrations | Depends on F1 and Lead-verified source/version/distribution rights for `impeccable`, `simple-technical-english`, the new Microsoft Writing Style Guide skill, and the author-selected `blader/humanizer` 3.1.0 source for `humanize`. Build the Microsoft skill from authoritative guidance. Test relevant activation, provenance/outcomes, and preservation of facts and safety qualifiers. Default-enabled does not mean always invoked. **The source choices, version pins, and rights boundaries are recorded in the [F2 source and distribution record](chat-and-agent-ui.md#f2-source-and-distribution-record) and ADR 0008. `blader/humanizer` 3.1.0 is accepted as a source choice only; unresolved content rights remain. F2 remains Proposed, acceptance Planned, and runtime implementation blocked on F1 and the remaining source/rights checks.** |
| F3 — Skills marketplace | Integrations | Depends on F2 and Lead's provider/catalog/trust/account decision. Test browse/search/details, explicit install approval, enable/disable, update/remove, and untrusted-content isolation with a fixture catalog before any real integration. Installation does not execute content or grant permissions. No GitHub marketplace compatibility is assumed. **The source/catalog/approval proposal was saved in commit `65741f49de7a6d0795ff5a9cc672d6013c5b4a98`; it selects no source. F3 remains Proposed, acceptance Planned, and runtime implementation blocked on F2 and the pending catalog/approval decision.** |
| F4 — [Chief Director across active projects](chat-and-agent-ui.md#chief-director-across-active-projects-proposed-next-authoring-milestone) (next authoring milestone proposal) | Lead | Separate from M1/M1b closeout. Depends on F1's verified project-owned session/event identities and a scoped project/agent routing contract. Define the active-project source, agent capability and availability, status freshness, and dispatch/recovery rules before implementation. Propose an app-level view of verified work across active Demo Creator projects, with user-initiated follow-up and routing to an eligible existing agent. Acceptance must prove correct project/edition routing and isolation with multiple active projects; no prompt, file, reference, edition, or session-history leakage across projects; no dispatch when the agent or scope is unknown; and honest Unknown/Offline/incomplete status when events or the active-project inventory are missing or stale. Preserve existing Send, Apply, capture, publish, and other approval boundaries. No autonomous schedule, delivery dates, new permissions, or new agent type. **Lead (`ac642`) completed the read-only producer-contract handoff. The canonical contract update remains Proposed, acceptance Planned, and no verified inventory producer exists. Do not infer a provider or capability, or add GUI Activity, from this work.** |

Voice stays in M1/M1b closeout under CHAT-45 and ADR 0012, not in the follow-on
boundary. Its current implementation and acceptance gaps remain open. C2 must
show an honest disabled microphone when no verified local engine is
configured. Main wires the Windows Job Object supervisor and the
`userData/local-voice` setup resolver. Typecheck and 34 focused voice tests
pass. A static recheck matched the pinned archive and five selected runtime
files; all 41 archive PE files are AMD64, and the archive has no license or
notice entries. The selected files import Microsoft VCOMP140, MSVCP140,
VCRUNTIME140, and VCRUNTIME140_1 libraries plus Windows Universal CRT
API-set DLLs. The inspected host has the four Microsoft DLLs at version
14.51.36247.0 and supports AVX2. The exact runtime subset includes only
`ggml-cpu-x64.dll`; the controlled environment blocks `GGML_BACKEND_PATH`.
The pinned `ggml-impl.h` cites Maratyszcza/FP16, whose MIT notice must ship
with any distributed runtime. The pinned release workflow leaves llamafile
disabled.

The build now stages the x64 helper and writes its byte count and SHA-256 to a
manifest. Main checks that manifest before each launch and rejects a missing
or mismatched helper. A harmless test child confirmed the 2 GiB Job Object
memory cap and process-tree cleanup. The local helper has no Authenticode
signature. The author approved a Settings-led, consent-bound install flow and
isolated recorded-audio test, but the installer, installed runtime/model,
packaged offline run, and recorded-audio transcription remain open. All four
runtime approval flags remain false, so Ready and engine execution stay
disabled. No microphone was used. Keep real speech acceptance Planned.

M2 still begins with the approved Pack format/compatibility work, followed by
Pack Builder/library, capture and first accepted Pack, then playable preview.
It does not absorb unfinished in-scope authoring requests. The author
explicitly moved the C5 video work alongside M2.4b/M4.1.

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
implementation slice. The bounded Playwright fixture contract is Accepted
after parent review. The C5 row above records the historical 2026-11-06
fixture failure, native diagnosis, and source-only corrections. The earlier
native run below verified Open and Takeover, but Return failed before the first
CDP operation; the full native handoff and GUI acceptance remain unverified.
The author separately accepted the live-browser Playwright tool path in
[CAP-25](live-capture-browser.md#cap-25-live-agent-control-of-a-shared-page--accepted-on-2026-11-11).
CAP-25 allows live page reads and approved actions only after explicit sharing.
It does not accept or enable the broader M1d reference-reading and Send flow.
All M1d acceptance criteria remain Planned.

The 2026-11-06 failed Return check is historical. The 2026-11-11 synthetic-fixture native self-test passed under the user's bounded authorization; see the native evidence below. That run is not M1d acceptance. Physical-input testing, the screenshot-fixture evidence, the full reference-reading/Send flow, and explicit M1d acceptance remain open.

**Native gate run (separate from C3):** `test\artifacts\browser-input-gate-renderer-run-20261106T101516348-final\run-result.json` records that Open and Takeover passed. Return failed before the first Return CDP operation, so focus-capture rejection remains unproven. The same record confirms controller closure, an absent root and process tree, and exit of all 12 owned PIDs. Lead accepted the bounded ordering decision: the existing explicit Giveback intent authorizes `host.releaseFocus()` before `setManualInput(false)`. The current `src\main\reference-browser.ts` implements that ordering; this source change does not verify native Return behavior. Keep ownership, focus, capture, and readback checks unchanged. Parent accepted the ordering source after 43/43 focused Reference Browser tests (shell 2883). The historical approved native run on 2026-11-06 at 12:55 Pacific passed Open/CDP and Takeover, then failed Return at epoch 2; no agent, fresh viewport, or PNG was produced. Cleanup reports all 13 owned PIDs exited; the parent verified 24 input hashes and unchanged HEAD and branch. Evidence: `test\artifacts\browser-input-gate-renderer-run-20261106T125437973-final\run-result.json` and `test\artifacts\browser-input-gate-renderer-run-20261106T125437973-final\stderr.log`. That run permission was consumed.

**Native evidence recorded (2026-11-11):** The user approved bounded native retries of `node_modules\electron\dist\electron.exe test\native\reference-browser-renderer-harness.cjs --self-test-handoff` with the synthetic local fixture only. Four root causes were found and fixed in separate local commits:

1. A re-entrant fixture identity request failed during Return (`85b6081`).
2. At display scale 1.5, the Return viewport PNG was 1236×480 for 1235×480 bounds (`3d5ccac`).
3. Fixture-driver capture rejected the same one-axis excess (`3d5ccac`).
4. The harness did not report its result when the window closed without a `close` event (`78bc476`).

The run at `test\artifacts\browser-input-gate-renderer-run-20261111T101400425-fix4\` (`run-result.json`, `stdout.log`, `stderr.log`, `pre-run.json`) reports self-test status `passed`. It activated Open, Take over, Give control back, Capture, Close browser, and Close fixture window. The control epochs were 0, 1, and 2; the state reached `agent` at epoch 2. The fresh Return viewport was a valid 1235×480 PNG of 12,832 bytes, held in memory only. External requests, model calls, and SDK calls were 0. All 12 owned PIDs exited, and the 24 input hashes were unchanged. The run's input hashes for `addon.cc`, `src\main\reference-browser.ts`, and the harness match the source at commit `78bc476`. Physical input proof is false. This is native evidence, not M1d acceptance.

Commit `93b5217` changed the harness so that it awaits the real browser cleanup result before it reports or exits, also when the window is already destroyed. The run at `test\artifacts\browser-input-gate-renderer-run-20261111T102452286-fix5-harness-close\` used that harness and reports the same results: self-test `passed`, epochs 0, 1, and 2 with `agent` at epoch 2, one valid 1235×480 PNG of 12,832 bytes held in memory only, browser close and cleanup `closed`, 0 external requests, 0 model calls, 0 SDK calls, all 12 owned PIDs exited, and 24 unchanged input hashes. Its input hashes match the source at commit `93b5217`. Physical input proof is false. This is native evidence, not M1d acceptance.

The fixture uses the physically owned ancestor gate, captures focus and reads its ancestry back, then takes a new screenshot. It does not claim or require a cross-process queue-purge acknowledgment and does not drive app controls. A late input can make the local capture stale, so keep it unreviewed and set `maySend=false`. Ownership, egress, context, the 8 MiB limit, the Send block, and cleanup rules are unchanged. Earlier fixture results remain distinct. This amendment has not produced its own PNG/CDP or physical-evidence result; the native run above does not prove that capture path. Keep those gates open. The full M1d flow remains **Proposed**, and its acceptance criteria remain **Planned**.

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

M2 is Proposed. Its ordered child checkpoints are not separate releases or
implementation approval. All M2 acceptance criteria remain Planned. The minimal
video draft precedes the first Demo Preview that supports both interactive and
video modes. Final films remain in M4.

**Authorization — 2026-11-16:** Ahmed Sabbour explicitly authorized M2 after
accepting C8 with the [named known gaps](#c8-acceptance-actions). Pack Creator
is the first priority. Each dependent part still requires its M2.1 contract
approval.

#### M2.1 — Approve production contracts

**Owner:** Lead. **Prerequisite:** Review each contract before the
implementation that depends on it.
**Output:** Approved Pack format, Demo-schema compatibility, published runtime
controls, production recipe/lock, and Demo Preview feedback contracts.
**Acceptance (Planned):** Record approval for all five contracts. Together,
the contracts must define version and compatibility rules, exact Pack pins,
typed runtime controls, recipe provenance and invalidation, and the review-only
Preview boundary.
**Sequencing rule (user decision, 2026-11-11):** Approve each contract when
the work needs it. Work that depends on a contract must not start before that
contract is approved. Work that does not depend on an unapproved contract can
start. M2.2 does not wait for all five approvals. This rule sets order only.
It approves none of the five contracts. It grants no native-app, live-web, or
model authority.
**Canonical contracts:** [Product Packs](product-packs.md#pack-contents);
[Pack manifest](product-pack-format.md#package-and-manifest) and
[exact pins](product-pack-format.md#exact-pins-and-compatibility);
[Demo schema](demo-authoring-pipeline.md#data-model);
[production recipe and lock](demo-authoring-pipeline.md#repeatable-demo-production-proposed);
[Preview feedback](demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed);
[published runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed);
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md);
[ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).

**Contract review, updated 2026-11-19:** M2.1 is not complete. Under the
sequencing rule, M2.2 work can proceed within approved contract scope.
The table records the approved scope for each contract:

| Contract | Recorded approval and remaining scope |
| --- | --- |
| [Pack format](product-pack-format.md#structured-creation-and-minimum-v1-bundle-proposed) | Approved for standalone local v1: PACKFMT-1–4, 6, 8, 13 and 14, by Ahmed Sabbour on 2026-11-16 (Option 1: full standalone local v1 scope). PACKFMT-11/12 and ADR 0017 remain Accepted. On 2026-11-19 Ahmed Sabbour approved the [local icon-only v2 design](product-pack-format.md#icon-only-collection-extension): PACKFMT-15–18, local [PACK-43](product-packs.md#pack-43--standalone-icon-only-collections), and local [ADR 0021](../architecture/decisions/0021-icon-only-pack-collections.md). PACKFMT-19, Demo asset bindings, and other downstream compatibility remain Proposed. [Pack Exchange](product-pack-format.md#pack-exchange-accepted) has separate approval. |
| [Demo-schema compatibility](demo-authoring-pipeline.md#data-model) | The future M2 Pack compatibility contract remains Proposed. Accepted M1 authoring and PIPE-RESOURCE-12 do not approve it. |
| [Published runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed) | Proposed. The accepted local Pack preview controls do not approve compiled-Demo or published-runtime controls. |
| [Production recipe/lock](demo-authoring-pipeline.md#repeatable-demo-production-proposed) | Proposed. Approval for recipe provenance and invalidation is not recorded. |
| [Demo Preview feedback](demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed) | Proposed. Selecting interactive and draft-video modes did not authorize implementation. |

The standalone local v1 approval resolves
[Product Packs question 3](product-packs.md#open-questions-and-decisions).
It unblocks shared validators, candidate save and reopen, immutable library
installation, and exact-version acceptance records. Questions 7, 8 and 9
remain open for source discovery, non-isolated library validation, and
first-Pack rights evidence.
The local icon-only approval covers creation, draft save and reopen,
full-library intake, asset validation, and exact-version library acceptance.
The author still decides on source agreements, Pack rights, and model Send.
The [IconCloud access, budget, and rights questions](product-packs.md#open-questions-and-decisions)
remain open. Implementation, tests, live acceptance, and deployment remain
Planned.

Under the sequencing rule above, approve the remaining contract scope when
the work needs it. Demo pins, the production recipe/lock, published runtime
controls, and Demo Preview feedback remain Proposed.
Keep existing accepted amendments accepted; do not request approval
for them again. M2.1 and M2 remain incomplete. Acceptance criteria remain
Planned.

Ahmed Sabbour accepted C8 with named known gaps and explicitly authorized M2
on 2026-11-16. Pack Creator is the first priority.
These M1, M1b, and M1d items remain open:

- M1/M1b: the [C8 known gaps](#c8-acceptance-actions) stay open for later
  retest: Alt+F4 during Saving, CHAT-45 voice retest, remaining integrated
  authoring and non-video resource/model checks, and user retest of the
  Resources fixes.
- Deferred, not complete: C7 final package verification belongs to M4/M5
  delivery; C5 video intake, quality/rights, and end-to-end story use belong
  alongside M2.4b/M4.1.
- M1d: native evidence is recorded for the synthetic-fixture handoff. On
  2026-11-11, Return reached `agent` at epoch 2 with one fresh local viewport
  PNG. Physical input proof, full reference-reading/Send acceptance, and
  explicit M1d acceptance remain open.

Normal-app, real-web, and model access remain disabled.

#### M2.2 — Build the standalone Pack Creator and local library

**Owner:** Pipeline. **Prerequisite:** Each M2.1 contract that a part of M2.2
uses is approved before that part is implemented.
**Output:** A standalone Pack Creator and local immutable library, with
Pack-owned references and an isolated component preview. Prompt-led creation
from Pack-owned references is the primary workflow.
**Acceptance (Planned):** Create and review a Pack without an open demo project.
Preview component controls without a live service action or source-system
mutation. Bind author acceptance to the exact Pack version and content hash.
Reject failed fidelity checks, changed bytes, or unaccepted versions from the
library. For the [local icon-only design](product-packs.md#pack-43--standalone-icon-only-collections),
verify save, validation, exact-version acceptance, and offline library
reopen with the 1,466-icon fixture. Live IconCloud acceptance is separate.
**Canonical contracts:** [Pack Builder](product-packs.md#pack-builder);
[fixtures and stable targets](product-packs.md#fixture-schema-and-stable-targets);
[Pack preview and fidelity](product-packs.md#reference-captures-and-fidelity-tests);
[local library](product-pack-format.md#local-library-and-later-pack-exchange).

**Partial recovery evidence, 2026-11-11:** Local commit `4d86f65` recovered
the 41-path Pack authoring and session-only preview-mode slice. Its recorded
validation passed typecheck and 117 controlled fixture tests. It did not
verify native preview, live creation, capture, or full M2.2 acceptance.
The recovery excluded Create changes and reference staging.

The 24 preserved WIP paths remain separate from that commit. They include
mixed source, tests, and documentation; they are not an accepted delivery.
The recovery record confirms that all 55 original WIP file hashes were
preserved; this was rechecked during the contract review. In particular,
browser ownership guards and reference-flow tests remain available to reuse.
Other mixed hunks reverse committed review fixes or describe older preview
behavior, so copying whole WIP files would lose reviewed work. Reconcile
individual hunks rather than replacing files. No preserved WIP was changed
by this review. M2.2 acceptance remains Planned.

On 2026-11-18, isolated Pack preview production runtime was accepted after 8
packaged Windows native tests and 71 focused preview checks passed. This
acceptance does not complete M2.2 or M2.3 and does not approve an Azure Pack.

#### M2.3 — Capture the first selected Azure portal Pack

**Owner:** Integrations. **Prerequisite:** The M2.1 contracts that capture
uses are approved, and M2.2 provides the local library and isolated preview.
**Output:** An app-owned, read-only capture path and a Pack for the
author-selected Azure portal screens, with exact source provenance and rights
evidence.
**Acceptance (Planned):** Keep capture read-only by default and limit it to the
selected screens. Do not copy a personal browser profile. Retain the source,
capture, license, and version evidence. Require deterministic fidelity results
and author acceptance bound to the exact bytes before the Pack version enters
the library.
**Canonical contracts:** [reference captures and fidelity tests](product-packs.md#reference-captures-and-fidelity-tests);
[licensing](product-packs.md#licensing);
[live capture approval](live-capture-browser.md);
[ADR 0004](../architecture/decisions/0004-packs-built-from-live-product-captures.md).

#### M2.4a — Save a reference-grounded recipe and compile the Demo

**Owner:** Pipeline. **Prerequisite:** M2.1–M2.3 are complete and the selected
Pack version is accepted.
**Output:** A saved, reference-grounded production recipe and lock, plus a
compiled runtime that reuses the exact Pack version.
**Acceptance (Planned):** Record the source-reference and Pack hashes in the
lock. Validate typed stage inputs and outputs. A reset or seek must restore the
specified state and reject stale callbacks or actions. A changed input must
invalidate dependent results.
**Canonical contracts:** [references in production](demo-authoring-pipeline.md#references-in-demo-production-proposed);
[repeatable production](demo-authoring-pipeline.md#repeatable-demo-production-proposed);
[pipeline stages](demo-authoring-pipeline.md#pipeline-stages);
[Pack compatibility](product-pack-format.md#exact-pins-and-compatibility);
[runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed).

#### M2.4b — Produce a review-only video draft and timing manifest

The author assigned the remaining C5 video intake, quality/rights, and
end-to-end story-use checks alongside this checkpoint on 2026-11-13. Retain the
accepted video-evidence architecture and its existing evidence in the
[pipeline specification](demo-authoring-pipeline.md#resource-intake-and-copilot-context-proposed).
Before using video evidence in production, complete those checks and verify
the full story Send/Apply flow separately from local extraction. Video
generation starts with the review draft here and continues with final
profiles in M4.1.

**Owner:** Pipeline. **Prerequisite:** M2.4a is complete and a current,
verified FFmpeg/FFprobe pair is available. The separate SET-31–35 setup
extension below remains review-blocked; it does not change the accepted manual
verification boundary.
**Output:** A review-only video draft and a timing manifest with decoded image
hashes, actual presentation timestamps (PTS), and verified cue/action links.
**Acceptance (Planned):** Bind each selected image to its decoded PTS and hash.
Link a frame to a cue or action only when the manifest verifies that mapping;
otherwise record **Unknown**. A draft stays review-only and cannot pass final
film gates.
**Canonical contracts:** [repeatable production](demo-authoring-pipeline.md#repeatable-demo-production-proposed);
[render profiles](render-and-delivery.md#render-profiles-proposed);
[draft feedback mapping](render-and-delivery.md#render-profiles-proposed);
[production evidence](quality-gates.md#production-evidence-and-output-profiles-proposed);
[FFmpeg prerequisite](setup-and-connections-wizard.md#local-ffmpeg-prerequisite-proposed).

#### M2.4c — Deliver one dual-mode Demo Preview canvas

**Owner:** Experience. **Prerequisite:** M2.4a and M2.4b are complete; the F1
SDK adapter has passed its acknowledgement correction and required review;
Preview registration and schema are approved. The current F1 adapter is a
source candidate, not an accepted SDK adapter.
**Output:** One real SDK Demo Preview canvas that supports both the interactive
compiled Demo and the generated video draft at first acceptance.
**Acceptance (Planned):** In either mode, pause, add an annotation or text, and
send exactly one explicit Chat request. Review proposed changes and use guarded
Undo; regenerate only after an explicit author action. Retain notes and stale
snapshots. Do not let Preview perform live service actions.
**Canonical contracts:** [Demo Preview](demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed);
[published runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed);
[draft feedback mapping](render-and-delivery.md#render-profiles-proposed).

#### M2.4d — Verify repeat, resume, invalidation, and cross-mode state

**Owner:** Quality. **Prerequisite:** M2.4a–M2.4c are complete.
**Output:** Repeatable fixtures for run, resume, invalidation, and actual
transition order and state across interactive, narrated, record, and stage
modes.
**Acceptance (Planned):** Compare actual transition logs and state snapshots,
not only planned action lists. Verify that reset, seek, or a stale callback
cannot duplicate a committed action. Change each locked input and confirm that
dependent results become stale and cannot be reused.
**Canonical contracts:** [repeatable production](demo-authoring-pipeline.md#repeatable-demo-production-proposed);
[pipeline gates](quality-gates.md#pipeline-gates);
[production evidence](quality-gates.md#production-evidence-and-output-profiles-proposed);
[runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed).

Each Pack must have its own preview in Pack Builder. The author must be able to inspect component appearance and try its controls and interactions before accepting a component or Pack version. This Pack preview is separate from previewing a complete demo. Pack preview must not perform live service actions or mutate a source system.

Keep live capture read-only by default. Require approval for mutations and preserve source provenance and redaction rules. The Azure portal Pack is limited to the selected screens.

### Pack Exchange — follow-on milestone

The Pack Exchange design was accepted on 2026-11-27. It follows M2 and is not
required for the local M2 library or Preview. Complete it before M5a for a
hosted site that uses repository-backed Packs.

**Owner:** Integrations, with Pipeline owning Pack validation.
**Prerequisite:** M2 is complete.
**Output:** Export any accepted Pack version to ZIP or publish it to GitHub
after separate approval. Restore ZIPs and exact GitHub revisions into the
local library. Authors can move the saved Azure and Fluent icon Packs
without downloading the source icons again. Use one shared repository for
many Packs at `packs/<packId>/<version>/`. New repositories default to
private. Each publish adds a commit, not a GitHub Release.
**Acceptance (Planned):** Check every import against the applicable format,
compatibility, provenance, fidelity, and safety rules before installation.
Reject scripts outside the Pack format and do not execute Pack content.
Verify that publishing requires permission to share the files and separate
author approval before any remote write. Verify that a publish adds
one commit and leaves existing versions unchanged.
**Canonical contracts:** [Pack Exchange format](product-pack-format.md#pack-exchange-accepted);
[Pack library actions](product-packs.md#pack-exchange-in-the-library-accepted);
[GitHub connection](setup-and-connections-wizard.md#github-and-github-copilot);
[ADR 0033](../architecture/decisions/0033-exchange-immutable-pack-versions.md).

### M3 — Live Presenter

M3 is Proposed; its acceptance criteria remain Planned.

#### M3.1 — Deliver safe Stage playback and matching help

**Owner:** Experience. **Prerequisite:** M2 is complete and the shared runtime
and typed controls are approved.
**Output:** Live Presenter Stage mode with safe navigation, recovery, and help
that matches the handlers in the published build.
**Acceptance (Planned):** Test the real handlers and the help declaration
against the same build. Preserve the current `C` behavior (clear all
rectangles) and `Esc` behavior (no effect). Do not add a help overlay or change
`C`, `X`, `P`, or `H` unless a separate amendment is approved. Verify Stage
hides narration, captions, player controls, HUD, and Alt+Tab, runs no scripted
zoom, and does not show runtime errors to the audience. Help must not send
Chat requests or dispatch controls.
**Canonical contracts:** [Stage mode](playback-and-stage-mode.md#stage-mode);
[published runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed);
[presenter-key compatibility](playback-and-stage-mode.md#presenter-key-compatibility).

### M4 — Films

M4 is Proposed; its acceptance criteria remain Planned.

#### SET-31–35 — Extend verified FFmpeg setup (separate queued prerequisite)

**Status:** Proposed; acceptance remains Planned.
**Owner:** Integrations. **Prerequisite:** Keep the accepted manual trust
boundary unchanged. FF441 source implementation is Done. Direct review
accepted three fixes: WinGet relative-target resolution preserves `Users`;
the parent of `C:\ffmpeg.exe` preserves `C:\`; and Detect existing uses
one manual row and the correct `selectVideoTools` API. Parent ran `node --import tsx --test test\video-tools.test.ts test\video-tools-settings-ui.test.ts test\video-context.test.ts test\resource-preview.test.ts`
(w25-ff-source): 35/35, exit 0, and completed the guard pre-use/caller review.
The native helper has not been compiled, loaded, or run. Real relative-alias,
root-pair, install-later, and native guard acceptance remain open. Automatic
detection is optional; M2.4b and M4.1 can use the accepted manual path when it
provides a verified pair.
**Output:** A bounded automatic-detection and recheck path for FFmpeg/FFprobe,
with explicit manual override and verified executable identities. Do not
install or download tools.
**Acceptance (Planned):** In a running fixture instance, add a valid supported
pair after startup while inherited PATH stays unchanged; **Check again** must
find and verify it without restart or path entry. Resolve a known WinGet alias
only to a recognized local package with its matching adjacent FFprobe. Unknown,
ambiguous, escaping, or unsafe targets must fail closed and must not run.
Verify that a manual path becomes active only after explicit save and pair
verification. Do not fall back to automatic discovery after manual failure.
Preserve exact pair hashes, stale-result rejection, and the existing
no-install/no-download boundary.
**Canonical contracts:** [SET-31–35 FFmpeg prerequisite](setup-and-connections-wizard.md#local-ffmpeg-prerequisite-proposed);
[setup acceptance](setup-and-connections-wizard.md#acceptance-and-validation).

#### M4.1 — Render native final profiles and sidecars

Final video generation belongs here, after the review-only draft in M2.4b.
The deferred C5 video checks remain required for any video evidence used in
production. Final package verification is tracked once under C7 at M5b.1;
neither work item is completed by the M1/M1b scope decision.

**Owner:** Pipeline. **Prerequisite:** M2's saved recipe and compiled runtime
are accepted, the exact Pack and profile are locked, and a verified
FFmpeg/FFprobe pair is available.
**Output:** Final native-profile films, caption, chapter, and review-metadata
sidecars, and contact sheets decoded from the finished films.
**Acceptance (Planned):** Preserve the current default of 2560 × 1440 at
50 fps. Keep 3840 × 2160, 16:9 at 50 fps an explicit proposed profile, not a
new default. A 30.000 s 4K output must contain exactly 1500 native frames.
Reject an upscale-only result. Record the actual capture dimensions, profile,
frame clock, Pack, source lock, and sidecar hashes.
**Canonical contracts:** [films and sidecars](render-and-delivery.md#films);
[render profiles](render-and-delivery.md#render-profiles-proposed);
[production output gates](quality-gates.md#production-evidence-and-output-profiles-proposed);
[ADR 0001](../architecture/decisions/0001-single-source-story-compiles-to-site-and-film.md).

#### M4.2 — Accept decoded film timing and fidelity

**Owner:** Quality. **Prerequisite:** M4.1 produces candidate outputs and
sidecars from a current production lock.
**Output:** Decoded-output evidence for actual PTS, audio and caption timing,
Pack fidelity, and selected-profile conformance.
**Acceptance (Planned):** Decode the output and verify native dimensions,
constant frame rate, monotonic actual PTS, frame count, and the 1500-frame
30.000 s case. Check audio, captions, and chapter timing against the approved
timing thresholds; keep unresolved thresholds open and do not claim final
acceptance. Seed upscale-only input, missing frames, shifted audio, stale
fidelity, and unsupported viewport; each must block final acceptance.
**Canonical contracts:** [production gates](quality-gates.md#pipeline-gates);
[profile and output evidence](quality-gates.md#production-evidence-and-output-profiles-proposed);
[render profiles](render-and-delivery.md#render-profiles-proposed);
[film outputs](render-and-delivery.md#films).

### M5a — Hosted Site

M5a is Proposed; its acceptance criteria remain Planned.

#### M5a.1 — Host the published runtime and control SDK

**Owner:** Integrations. **Prerequisite:** M2 and M3 are complete. M4.2 is
required if the site includes films. Pack Exchange is required only if the site
uses repository-backed Packs.
**Output:** A hosted demo site with agreed sign-in, access lifecycle, and a
published runtime control SDK, types, and example. This API is separate from
the authoring session Canvas API.
**Acceptance (Planned):** Verify the published SDK example against the same
approved state transitions and readiness contract as the compiled runtime.
Test sign-in, access, revocation, and site lifecycle. Confirm the published
runtime does not depend on an authoring session, authoring Canvas registration,
or authoring-only permissions.
**Canonical contracts:** [hosted site](render-and-delivery.md#hosted-site);
[published runtime controls](playback-and-stage-mode.md#published-demo-control-contract-proposed);
[Demo Preview boundary](demo-authoring-pipeline.md#demo-preview-canvas-and-feedback-proposed);
[setup and access](setup-and-connections-wizard.md#acceptance-and-validation).

### M5b — Delivery

M5b is Proposed; its acceptance criteria remain Planned.

#### M5b.1 — Deliver verified immutable outputs

C7 final package verification is scheduled with M4/M5 delivery by the
2026-11-13 author decision. Use the existing C7 row and evidence record for
the current Windows package, packaged reopen/save, and native shell checks.
Complete C7 before final delivery acceptance. C7 is not an M1/M1b closeout
or M2-start prerequisite and remains incomplete.

**Owner:** Integrations. **Prerequisite:** Required artifacts have passed the
applicable M4/M5a checks; M4.2 is required when the delivery includes films.
The destination connection and action scope are verified.
**Output:** Immutable local artifacts and verified cloud copies with explicit
destination-action approval.
**Acceptance (Planned):** Preserve the local artifact and its hash. Verify the
cloud copy against the local hash before reporting success. A mismatch or
unverified copy must never appear verified. Do not overwrite an existing
destination file. Require approval for each destination action; a denial or
failure keeps the local output intact.
**Canonical contracts:** [OneDrive and SharePoint delivery](render-and-delivery.md#delivery-to-onedrive-or-sharepoint);
[Microsoft 365 connection](setup-and-connections-wizard.md#microsoft-365);
[production output gates](quality-gates.md#production-evidence-and-output-profiles-proposed).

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

Ahmed Sabbour accepted C8 with named known gaps and explicitly authorized M2
on 2026-11-16. The [C8 decision](#c8-acceptance-actions) records that
acceptance. Every check below remains **Planned**; record passing evidence
before adding a check mark.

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
- [ ] Add non-video Resources through paste/drop/files/URL without downloads or manual
  link classification; verify disclosed runtime content, editable generated
  metadata, default ON, durable per-project OFF, and honest unsupported cases.
- [ ] Complete the Resources Impeccable critique; resolve its findings or
  record the author's acceptance of named remaining gaps.
- [ ] Complete local voice input and its CHAT-45 setup/engine/device checks.
- [ ] Use project settings/default edition and distinguish Remove from list
  from ownership-checked, confirmed Recycle Bin Delete.
- [ ] Use the approved physical layout and explicit legacy migration without
  loss; pass interrupted-save and migration failure/cancellation checks.
- [ ] Present current in-scope authoring evidence and remaining gaps. Track
  C7 final package verification and C5 video checks at their later milestones;
  obtain separate authorization for any current checks that require it.
- [ ] Explicitly accept or reject the stated follow-on boundary for
  session-owned canvases/activity, skills, and marketplace. Record the
  author's closeout decision and explicit M2 authorization after the
  remaining in-scope checks pass or the author accepts named gaps. A disabled
  control does not count as a delivered capability.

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
| An accepted Pack can power the first Demo Preview in both interactive compiled and generated video-draft modes. | Add the accepted Pack to a project and open each mode in the registered Preview canvas; verify pause, annotation or text, one explicit Chat request, review, guarded Undo, and explicit regeneration. | Planned |
| ZIP/Git import and export and repository publishing follow the approved Pack format. | Test valid and invalid archives and Git sources; confirm invalid imports are rejected and publishing needs approval. | Planned |
| Later milestones keep their defined boundaries and dependencies. | Verify each milestone against its linked specifications before release. | Planned |

## Rollout and compatibility

Deliver M1, then M1b, then M2; preserve all M2 and later milestone identifiers.
Use C0–C8 above for the remaining authoring closeout, not the historical
implementation sequence as a second plan. The bounded M1b baseline is
approved and implemented; its historical native-card and preview-confirm
contracts do not prove the requested revision. Approve each scoped amendment
before its dependent implementation. Keep F1–F3 separate from closeout.
Ahmed Sabbour accepted C8 with named known gaps and explicitly authorized M2
on 2026-11-16. Voice, save/recovery/Undo, integrated authoring, non-video
resource/model checks, and user retest of the Resources fixes stay open for
later retest. C7 final package verification and C5 video checks follow the
later milestones assigned above.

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