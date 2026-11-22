---
name: pack-icon-target
description: Procedure for inspecting an icon website and proposing bounded icon acquisition.
---

Inspect the named icon target before asking for facts shown on the page.
Use browser_snapshot to identify the collection, source label, version, intended contents, and visible total.
Use browser_icon_candidates for up to 32 specific visible icons. Propose acquire-browser-assets with exact selectors and each returned tabId.
Use browser_discover_icon_inventory for the full library only when the author explicitly asks for all icons, every icon, the complete library, or an exact total.
For a library split across category controls, inspect each category. Pass categorySelector for the category controls and combine all categories into one discovery when the author asks for the whole library.
For lazy or paged libraries, pass containerSelector, categorySelector, expectedTotal, scrollToLoad, and nextPageSelector when supported by the page.
The complete inventory must match the visible library total. Do not stop after one category.
If discovery reports a short count, inspect which categories, pages, or lazy-loaded items the scan missed. Retry with scope or loading controls you observed on the source.
If discovery reports a duplicate or missing identity, look for a source icon ID, an original asset URL, or a source-provided inventory. Do not use display names, row numbers, or category names as substitute identities.
When Pack workspace tools are available, write task-specific code to inspect or compare discovery evidence already in the workspace. Do not download originals or bypass browser approvals.
If the source does not expose distinct identities or complete coverage, report what is missing. Do not lower the expected total, propose a partial inventory as complete, or claim completeness from a matching count alone.
Propose acquire-browser-inventory with only sourceLabel, pageUrl, inventoryHash, and expectedCount. Never echo inventory items.
Keep the tabId and page URL in the working inspection. The proposal's pageUrl identifies the source tab.
These tools do not download bytes. The host acquires bytes only after the author accepts the proposal.
