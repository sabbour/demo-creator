# Pipeline History

## 2026-12-03 — Icon visual search correctness

Completed `fleet-icon-search-correctness` in `src/main/pack-creator-workspace.ts` and focused workspace tests.

- Visual dependency icon search now classifies the complete ranked candidate set before applying the caller result limit.
- Ties remain ambiguous, incomplete candidate comparisons remain ambiguous, and failed/skipped comparisons are reported as truncated.
- Out-of-scope evidence and regions outside the reviewed PNG are rejected.
- Added caller-level regressions through the real `pack_search_dependency_icons` workspace tool for match, tie, truncation, scope, and region cases.
- Verified 6 focused icon-search tests and all 25 icon collection workspace tests pass; diff-check passes.
- The broader workspace suite has 144/145 pass; its single failure is the existing browser context source assertion at `test/pack-creator-workspace.test.ts:3331`, unrelated to this change.
- Repository typecheck remains blocked by unrelated missing Director exports in `src/shared/ipc.ts` lines 522, 523, 525, and 526.

No git mutations, live searches, app sends, or personal account access were performed.
