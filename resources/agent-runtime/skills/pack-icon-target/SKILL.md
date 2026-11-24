---
name: pack-icon-target
description: Procedure for inspecting an icon website and proposing bounded icon acquisition.
---

Inspect the named icon target before asking for facts shown on the page.
Use browser_snapshot to identify the collection, source label, version, intended contents, and visible total.
Use browser_icon_candidates for up to 32 specific visible icons. Propose acquire-browser-assets with exact selectors and each returned tabId.
Use browser_discover_icon_inventory for the full library only when the author explicitly asks for all icons, every icon, the complete library, or an exact total.
For a library split across category controls, inspect each category only when the root grid does not already expose the source total. Pass categorySelector for the category controls and combine all categories into one discovery when the author asks for the whole library.
Do not stop after one category when the root grid is incomplete. Inspect every category in the disclosed full-library scope.
For lazy or paged libraries, pass containerSelector, categorySelector, expectedTotal, scrollToLoad, and nextPageSelector when supported by the page.
Use the inventory identity from the tool. For inline SVGs without a source ID, the tool derives an identity from the observed page URL, category and section path, display name, position, and SVG content hash. This evidence traces the icon to the source.
Use the unique Pack names from the tool. The tool adds a category or number when names collide and preserves the original display name. It preserves separate tiles even when their SVG markup is identical and reports unique content separately.
Compare the deduplicated count with the source total. Report the duplicate count and any exact count gap. Compare the observed category counts with the source category counts and name the categories that differ. If the source gives no category totals, report the observed counts without assigning the gap to a category.
Inspect missing categories, pages, and lazy-loaded items. Retry discovery with the observed scope and loading controls. Keep the source total unchanged and include all categories in the inventory for acquisition.
When Pack workspace tools are available, write task-specific code to inspect or compare discovery evidence already in the workspace. Do not download originals or bypass browser approvals.
If a gap remains, state that the inventory is partial and propose acquisition of the icons found. Do not ask for a new source or export because icons share names or lack source IDs. Do not claim completeness from a matching count alone.
Call `pack_request_download` after discovery. The host resolves the latest inventory and creates the approval card without a model-supplied hash. Set `changeSet: null` in the final JSON and explain that card.
Keep the tabId and page URL in the working inspection. The proposal's pageUrl identifies the source tab.
These tools do not download bytes. The host acquires bytes only after the author accepts the proposal.
The host creates the acquisition approval card. Never replace `pack_request_download` with a model-authored `changeSet` or ask the author to type "Approved."
After acquisition, continue the original requested task once with the actual operation result and run `pack_build` when the author requested a build.
